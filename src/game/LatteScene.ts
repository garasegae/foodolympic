import Phaser from 'phaser';
import {
  validateLatteContent,
  makeLatteRound,
  resolveDesign,
  resampleStroke,
  latteMedal,
  lattePointsToNext,
  designGrade,
  NEUTRAL_LATTE_MODS,
  type LatteContent,
  type LatteRound,
  type MedalTier,
  type Vec,
} from '../engine/latte';
import { MENU_COLOR, LATTE_FEEDBACK } from './palette';
import { FONT, TEX, toInt } from './art';
import { mountKitchenBackdrop, type KitchenBackdrop } from './kitchenBackdrop';
import { CounterAthlete, preloadCounterAthlete } from './counterAthlete';
import { preloadShelfPlate, shelveItem, showCounterResult } from './counterResult';
import { applyFestivalPivot, latteFeedback, loadFestivalArt } from './festivalEventArt';
import { attachPlayClock, type PlayClock } from './playClock';
import { EVENT_HEADER, preloadEventHeader, createEventHeaderControls } from './pause';
import rawLatte from '../content/latte-art.json';
import { preloadShelfArt } from './shelfArt';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { getActiveAthlete, recordAthleteResults } from '../meta/economy';
import { recordLatteDesigns, menuRank, latteMenuSummary } from '../meta/latteMenu';

const BEST_KEY = 'foodolympic.latte.best.v1';
const COUNTER_Y = 575;       // 조리대 끝선
const ATHLETE_HEIGHT = 330;  // 원화 한 변의 표시 크기
const ONBOARD_KEY = 'foodolympic.latte.onboarded.v1';
const D = { athlete: 2, surface: 12, guide: 16, trail: 24, fx: 60, hud: 100, done: 200 };
const COPY = menu.latte;
const AREA = { x: 48, y: 592, w: 624, h: 624 }; // 그리는 정사각 영역
// 진열용 잔 그림의 크기와 커피 윗면(타원). coffee: 그리는 영역에서 커피가 차지하는 비율
const CUP = { width: 270, height: 206, x: 126, y: 61, rx: 88, ry: 42, coffee: 0.88 } as const;
const MIN_POINT_GAP = 0.01; // 정규화 좌표 최소 간격(샘플 과밀 방지)
const GUIDE_STEP = 22;
const CREAM_SIZE = 23;
const POUR_CUE_INTERVAL = 360;
const TIMER = { x: 58, y: 216, w: 604, h: 16 }; // 제한시간 바(점수판 안, 손에 가리지 않게)
const ACC_Y = AREA.y + AREA.h + 28; // 실시간 정확도 표시
const GUIDE_SAMPLES = 64; // 실시간 정확도용 가이드 리샘플 밀도
const TRAIL_KEY = 'latte-trail';
const FX = { perfect: 'latte_fx_perfect', good: 'latte_fx_good', miss: 'latte_fx_miss' } as const;
type Grade = keyof typeof FX;

type Phase = 'playing' | 'grading' | 'rounddone' | 'done';

/** 가이드 선을 손가락으로 따라 그린다. 경로 이탈·완주율로 판정(종목 7, D-035). */
export class LatteScene extends Phaser.Scene {
  private content!: LatteContent;
  private best = 0;
  private seed = 0;
  private reduceMotion = false;
  private phase: Phase = 'playing';
  private roundIndex = 0;
  private round!: LatteRound;
  private totalScore = 0;
  private perfectCount = 0;
  private athleteId = 'gimbap';
  private tournament?: TournamentCtx;
  private made: { art: HTMLCanvasElement; score: number }[] = []; // 라운드마다 가장 잘 그린 잔(결과 진열용)
  private cupShadow!: Phaser.GameObjects.Ellipse;
  private kitchen!: KitchenBackdrop;
  private athlete!: CounterAthlete;
  private designGrades: Record<string, MedalTier> = {}; // 이번 판 디자인별 최고 등급(메뉴판 수집용)

  private slot = 0; // 라운드 내 디자인 인덱스
  private collected: Vec[][] = []; // 이번 디자인에서 끝낸 스트로크들
  private current: Vec[] = []; // 그리는 중 스트로크
  private drawing = false;
  private drawPointer?: Phaser.Input.Pointer; // 그리고 있는 손가락

  private readonly fb = latteFeedback;
  private roundText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private designLabel!: Phaser.GameObjects.Text;
  private hud!: Phaser.GameObjects.Container;
  private surface!: Phaser.GameObjects.Image;
  private offLine = false; // 지금 획이 선에서 많이 벗어났는가(표정용)
  private guide!: Phaser.GameObjects.Container;
  private trail!: Phaser.Textures.CanvasTexture;
  private trailImage!: Phaser.GameObjects.Image;
  private cream!: HTMLImageElement;
  private trailDirty = false;
  private nextDrawCue = 0;

  // ── 제한시간 · 실시간 정확도 ──
  private timerBar!: Phaser.GameObjects.Graphics;
  private accuracyText!: Phaser.GameObjects.Text;
  private designDeadline = 0;
  private playClock!: PlayClock;
  private waitingForStart = false;
  private activeGuide: Vec[] = []; // 현재 그리는 획의 가이드 리샘플(정확도용)
  private liveDevSum = 0;
  private liveDevN = 0;

  constructor() { super('latte'); }

  init(data: { athleteId?: string; seed?: number; tournament?: TournamentCtx } = {}) {
    this.content = validateLatteContent(rawLatte);
    this.best = this.readBest();
    this.seed = data.seed ?? (Date.now() >>> 0);
    this.tournament = data.tournament;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? getActiveAthlete();
    this.fb.refreshPreferences();
    this.made = [];
    this.totalScore = 0;
    this.perfectCount = 0;
    this.designGrades = {};
    this.slot = 0;
    this.collected = [];
    this.current = [];
    this.drawing = false;
    this.trailDirty = false;
    this.nextDrawCue = 0;
    this.waitingForStart = false;
  }

  preload() {
    const shared = ['bg_clean', 'medal_gold', 'medal_silver', 'medal_bronze'];
    for (const key of shared) {
      if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    }
    preloadEventHeader(this, this.athleteId);
    preloadCounterAthlete(this, this.athleteId);
    preloadShelfPlate(this);
    preloadShelfArt(this, 'latte_');
    loadFestivalArt(this, ['latte_canvas', 'latte_guide', 'latte_start', 'latte_cream', ...Object.values(FX), 'hub_thumb_latte']);
  }

  create() {
    this.playClock = attachPlayClock(this);
    this.kitchen = mountKitchenBackdrop(this, 'bg_clean', COUNTER_Y, 'table');
    this.athlete = new CounterAthlete(this, this.athleteId, {
      edgeY: COUNTER_Y, height: ATHLETE_HEIGHT, depth: D.athlete, reduceMotion: this.reduceMotion, x: this.content.world.width / 2,
    });
    const cx = AREA.x + AREA.w / 2;
    const cy = AREA.y + AREA.h / 2;
    this.surface = applyFestivalPivot(this.add.image(cx, cy, 'latte_canvas'), 'latte_canvas')
      .setDisplaySize(AREA.w, AREA.h).setDepth(D.surface);
    this.cupShadow = this.add.ellipse(cx + 6, cy + 12, AREA.w * 0.99, AREA.h * 0.99, toInt(MENU_COLOR.shadow), 0.26).setDepth(D.surface - 1);
    this.guide = this.add.container(0, 0).setDepth(D.guide);
    this.trail = this.textures.createCanvas(TRAIL_KEY, AREA.w, AREA.h)!;
    this.trailImage = this.add.image(AREA.x, AREA.y, TRAIL_KEY).setOrigin(0).setDepth(D.trail);
    this.cream = this.textures.get('latte_cream').getSourceImage() as HTMLImageElement;
    this.timerBar = this.add.graphics().setDepth(D.hud + 2);
    this.accuracyText = this.label(AREA.x + AREA.w / 2, ACC_Y, '', 26, D.hud, MENU_COLOR.secondary);
    this.buildHud();
    this.bindInput();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.textures.remove(TRAIL_KEY);
      document.body.classList.remove('game-overlay');
    });
    this.maybeOnboard();
    this.startRound(0);
  }

  private readBest(): number {
    try {
      const best = Number(localStorage.getItem(BEST_KEY));
      return Number.isFinite(best) && best > 0 ? best : 0;
    } catch { return 0; }
  }

  private buildHud() {
    const x = this.content.world.width / 2;
    const titlePanel = this.panel(x, EVENT_HEADER.y, EVENT_HEADER.width, EVENT_HEADER.height, D.hud);
    const title = this.label(56, EVENT_HEADER.y, COPY.title, 44, D.hud + 1).setOrigin(0, 0.5);
    const controls = createEventHeaderControls(this, {
      event: 'latte', fb: this.fb,
      athleteId: () => this.athleteId, tournament: this.tournament, canPause: () => this.phase === 'playing',
      badge: false,
    });
    const infoPanel = this.panel(x, 198, 656, 106, D.hud);
    this.roundText = this.label(57, 180, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 180, '', 39, D.hud + 1).setOrigin(1, 0.5);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...controls, infoPanel, this.roundText, this.scoreText]).setDepth(D.hud);
    const prompt = this.panel(x, 285, 584, 52, D.hud);
    this.designLabel = this.label(x, 285, '', 28, D.hud + 1, MENU_COLOR.primaryEdge);
    this.hud.add([prompt, this.designLabel]);
  }

  private refreshHud() {
    this.roundText.setText(`${COPY.round} ${this.roundIndex + 1}/${this.content.rounds.count}`);
    this.scoreText.setText(`${COPY.score} ${this.totalScore.toLocaleString('ko-KR')}`);
  }

  /* ── 좌표 변환 ── */
  private toScreen(p: Vec): Vec {
    return [AREA.x + p[0] * AREA.w, AREA.y + p[1] * AREA.h];
  }
  private toNorm(px: number, py: number): Vec {
    return [(px - AREA.x) / AREA.w, (py - AREA.y) / AREA.h];
  }
  private inArea(px: number, py: number): boolean {
    return px >= AREA.x && px <= AREA.x + AREA.w && py >= AREA.y && py <= AREA.y + AREA.h;
  }

  private startRound(index: number) {
    this.roundIndex = index;
    this.slot = 0;
    this.round = makeLatteRound(this.content, this.seed, index);
    this.phase = 'playing';
    this.refreshHud();
    this.beginDesign();
  }

  private beginDesign() {
    this.collected = [];
    this.current = [];
    this.drawing = false;
    this.phase = 'playing';
    this.clearTrail();
    const design = this.content.designs[this.round.designIds[this.slot]];
    this.designLabel.setText(`${COPY.designLabel} ${this.slot + 1}/${this.round.designIds.length} · ${design.name}`);
    this.drawGuide();
    this.designDeadline = this.playClock.now + this.round.timeLimit;
    this.resetAccuracy();
    this.drawTimer(1);
  }

  private resetAccuracy() {
    this.activeGuide = [];
    this.liveDevSum = 0;
    this.liveDevN = 0;
    this.offLine = false;
    this.accuracyText.setText('').setColor(MENU_COLOR.secondary);
  }

  /** 현재 획 점이 가이드에서 얼마나 가까운지 실시간 정확도(0..100%). */
  private updateAccuracy(p: Vec) {
    if (this.activeGuide.length === 0) return;
    let m = Infinity;
    for (const q of this.activeGuide) {
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (d < m) m = d;
    }
    this.liveDevSum += m;
    this.liveDevN += 1;
    const avg = this.liveDevSum / this.liveDevN;
    const acc = Phaser.Math.Clamp(1 - avg / this.round.tolerance, 0, 1);
    const pct = Math.round(acc * 100);
    const color = acc >= 0.8 ? LATTE_FEEDBACK.good : acc >= 0.5 ? LATTE_FEEDBACK.perfect : LATTE_FEEDBACK.miss;
    this.accuracyText.setText(`${COPY.accuracy} ${pct}%`).setColor(color);
    this.offLine = acc < 0.5;
  }

  private drawTimer(frac: number) {
    const f = Phaser.Math.Clamp(frac, 0, 1);
    const g = this.timerBar.clear();
    const r = TIMER.h / 2;
    g.fillStyle(toInt(MENU_COLOR.courtTint)).fillRoundedRect(TIMER.x, TIMER.y, TIMER.w, TIMER.h, r);
    const color = f > 0.5 ? LATTE_FEEDBACK.good : f > 0.25 ? LATTE_FEEDBACK.perfect : LATTE_FEEDBACK.miss;
    const w = Math.max(TIMER.h, TIMER.w * f);
    g.fillStyle(toInt(color)).fillRoundedRect(TIMER.x, TIMER.y, w, TIMER.h, r);
  }

  private drawGuide() {
    this.guide.removeAll(true);
    const design = this.content.designs[this.round.designIds[this.slot]];
    for (const stroke of design.strokes) {
      let nextDot = GUIDE_STEP;
      for (let i = 1; i < stroke.length; i++) {
        const [x, y] = this.toScreen(stroke[i - 1]);
        const [endX, endY] = this.toScreen(stroke[i]);
        const dx = endX - x;
        const dy = endY - y;
        const length = Math.hypot(dx, dy);
        for (; nextDot <= length; nextDot += GUIDE_STEP) {
          this.guide.add(this.add.image(x + dx * nextDot / length, y + dy * nextDot / length, 'latte_guide')
            .setDisplaySize(15, 15));
        }
        nextDot -= length;
      }
      const [x, y] = this.toScreen(stroke[0]);
      const [toX, toY] = this.toScreen(stroke[1]);
      this.guide.add(this.add.image(x, y, 'latte_start').setDisplaySize(44, 44)
        .setRotation(Math.atan2(toY - y, toX - x)));
    }
  }

  private bindInput() {
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (this.phase !== 'playing') return;
      if (this.drawing && this.drawPointer !== p && this.drawPointer?.isDown) return; // 다른 손가락은 무시
      if (!this.inArea(p.x, p.y)) return;
      this.drawPointer = p;
      if (this.fb.isSoundOn()) this.fb.unlock();
      this.drawing = true;
      const start = this.toNorm(p.x, p.y);
      this.current = [start];
      this.nextDrawCue = 0;
      // 이번에 그릴 획의 가이드를 리샘플해 실시간 정확도 기준으로
      const design = this.content.designs[this.round.designIds[this.slot]];
      const stroke = design.strokes[Math.min(this.collected.length, design.strokes.length - 1)];
      this.activeGuide = resampleStroke(stroke, GUIDE_SAMPLES);
      this.liveDevSum = 0;
      this.liveDevN = 0;
      this.updateAccuracy(start);
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (!this.drawing || p !== this.drawPointer || this.phase !== 'playing') return;
      const n = this.toNorm(p.x, p.y);
      const last = this.current[this.current.length - 1];
      if (last && Math.hypot(n[0] - last[0], n[1] - last[1]) >= MIN_POINT_GAP) {
        this.current.push(n);
        this.drawCream(last, n);
        this.updateAccuracy(n);
        if (this.time.now >= this.nextDrawCue) {
          this.fb.fire('latte_draw');
          this.nextDrawCue = this.time.now + POUR_CUE_INTERVAL;
        }
      }
    });
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      if (!this.drawing || p !== this.drawPointer) return;
      this.drawing = false;
      if (this.current.length >= 2) this.collected.push(this.current);
      this.current = [];
      const need = this.content.designs[this.round.designIds[this.slot]].strokes.length;
      if (this.collected.length >= need) this.evaluateDesign();
    });
  }

  private drawCream(from: Vec, to: Vec) {
    const x = from[0] * AREA.w;
    const y = from[1] * AREA.h;
    const dx = (to[0] - from[0]) * AREA.w;
    const dy = (to[1] - from[1]) * AREA.h;
    const steps = Math.ceil(Math.hypot(dx, dy) / 4);
    const ctx = this.trail.context;
    ctx.save();
    ctx.beginPath();
    ctx.arc(AREA.w / 2, AREA.h / 2, AREA.w * 0.434, 0, Math.PI * 2);
    ctx.clip();
    for (let i = 0; i <= steps; i++) {
      const sx = x + dx * i / steps - CREAM_SIZE / 2;
      const sy = y + dy * i / steps - CREAM_SIZE / 2;
      ctx.drawImage(this.cream, sx, sy, CREAM_SIZE, CREAM_SIZE);
    }
    ctx.restore();
    this.trailDirty = true;
  }

  private clearTrail() {
    this.trail.context.clearRect(0, 0, AREA.w, AREA.h);
    this.trail.refresh();
    this.trailDirty = false;
  }

  update() {
    if (this.trailDirty) {
      this.trail.refresh();
      this.trailDirty = false;
    }
    if (this.phase !== 'playing' || this.waitingForStart) return;
    const remain = this.designDeadline - this.playClock.now;
    this.drawTimer(remain / this.round.timeLimit);
    this.athlete.setMood(this.offLine || remain < this.round.timeLimit * 0.25 ? 'sad' : 'focus');
    if (remain <= 0) this.timeUp();
  }

  /** 제한시간 종료 → 그린 만큼으로 자동 채점. */
  private timeUp() {
    if (this.phase !== 'playing') return;
    this.drawing = false;
    if (this.current.length >= 2) this.collected.push(this.current);
    this.current = [];
    this.drawTimer(0);
    this.flashTimeout();
    this.evaluateDesign();
  }

  private flashTimeout() {
    const t = this.label(AREA.x + AREA.w / 2, AREA.y + AREA.h / 2, COPY.timeout, 46, D.fx + 1, LATTE_FEEDBACK.miss)
      .setStroke(MENU_COLOR.paper, 10);
    this.fb.fire('latte_miss');
    this.time.delayedCall(this.reduceMotion ? 300 : 520, () => t.destroy());
  }

  private evaluateDesign() {
    this.phase = 'grading';
    this.drawing = false;
    this.accuracyText.setText('');
    const res = resolveDesign(this.content, this.round, this.slot, this.collected, NEUTRAL_LATTE_MODS);
    this.totalScore += res.score;
    if (res.perfect) this.perfectCount += 1;
    // 메뉴판 수집: 디자인별 최고 등급 누적
    const designKey = String(res.designId);
    const gradeTier = designGrade(this.content, res);
    if (menuRank(gradeTier) > menuRank(this.designGrades[designKey] ?? 'none')) {
      this.designGrades[designKey] = gradeTier;
    }
    const grade = res.perfect ? 'perfect' : res.score > 0 ? 'good' : 'miss';
    this.flashGrade(grade, res.score);
    this.athlete.setMood('focus');
    this.athlete.react(grade === 'miss' ? 'sad' : 'happy', 620);
    const kept = this.made[this.roundIndex];
    if (!kept || res.score > kept.score) {
      const art = document.createElement('canvas');
      art.width = AREA.w;
      art.height = AREA.h;
      art.getContext('2d')?.drawImage(this.trail.canvas, 0, 0);
      this.made[this.roundIndex] = { art, score: res.score };
    }
    this.fb.fire(`latte_${grade}`);
    this.refreshHud();
    const delay = this.reduceMotion ? 340 : 640;
    this.time.delayedCall(delay, () => this.advance());
  }

  private advance() {
    this.slot += 1;
    if (this.slot >= this.round.designIds.length) this.endRound();
    else this.beginDesign();
  }

  private endRound() {
    this.phase = 'rounddone';
    this.clearTrail();
    this.guide.removeAll(true);
    this.fb.fire('latte_round_clear');
    const next = this.roundIndex + 1;
    const delay = this.reduceMotion ? 280 : 520;
    this.time.delayedCall(delay, () => {
      if (next >= this.content.rounds.count) this.showDone();
      else this.startRound(next);
    });
  }

  private showDone() {
    this.phase = 'done';
    this.hud.setVisible(false);
    this.surface.setVisible(false);
    this.cupShadow.setVisible(false);
    this.guide.setVisible(false);
    this.trailImage.setVisible(false);
    this.timerBar.clear();
    this.accuracyText.setVisible(false);
    const newBest = this.totalScore > this.best;
    if (newBest) {
      this.best = this.totalScore;
      try { localStorage.setItem(BEST_KEY, String(this.best)); } catch { /* 세션 기록 유지 */ }
    }
    const medal = latteMedal(this.content, this.totalScore);
    recordLatteDesigns(this.designGrades); // 메뉴판 수집 반영(대회 플레이 포함)
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, medal); return; }
    recordAthleteResults(this.athleteId, [{ event: 'latte', score: this.totalScore, medal }]);
    const menuSummary = latteMenuSummary(this.content.designs.length);
    const next = lattePointsToNext(this.content, this.totalScore);
    showCounterResult(this, {
      event: 'latte', copy: COPY, athleteId: this.athleteId, athlete: this.athlete, kitchen: this.kitchen,
      score: this.totalScore, best: this.best, newBest, medal, next,
      thumb: { key: 'hub_thumb_latte', width: 184, height: 184 },
      depth: D.done, fb: this.fb,
      extra: {
        text: `${COPY.menuButton} ${menuSummary.collected}/${menuSummary.total}`,
        run: () => { this.scene.start('latteMenu', { route: { target: 'hub' } }); },
      },
    });
    this.made.forEach((made, i) => this.shelve(made, i));
  }

  /* ── 온보딩 ── */
  /** 라운드마다 가장 잘 그린 잔을 직접 그린 그림 그대로 올린다. */
  private shelve({ art }: { art: HTMLCanvasElement }, index: number) {
    const slot = { event: 'latte', index, count: this.content.rounds.count, depth: D.done + 2, reduceMotion: this.reduceMotion, y: 984, shadow: 0 };
    shelveItem(this, slot, { width: CUP.width, height: CUP.height + 12, below: 12, scale: 0.49 }, (pen) => {
      const { ctx } = pen;
      pen.shadow(CUP.x - CUP.width / 2, -12, 240, 40);
      pen.draw('shelf_latte_cup', 0, 0, CUP.width, CUP.height, { up: CUP.height });
      // 위에서 그린 그림을 커피 윗면 타원에 눕힌다. 작아져도 보이게 조금씩 밀어 겹쳐 그린다.
      ctx.save();
      ctx.translate(CUP.x - CUP.width / 2, CUP.y - CUP.height);
      ctx.beginPath();
      ctx.ellipse(0, 0, CUP.rx, CUP.ry, 0, 0, Math.PI * 2);
      ctx.clip();
      const [w, h] = [CUP.rx * 2 / CUP.coffee, CUP.ry * 2 / CUP.coffee];
      for (const [dx, dy] of [[-1.5, 0], [1.5, 0], [0, -1.5], [0, 1.5], [0, 0]]) ctx.drawImage(art, dx - w / 2, dy - h / 2, w, h);
      ctx.restore();
    });
  }

  private maybeOnboard() {
    let done = false;
    try { done = localStorage.getItem(ONBOARD_KEY) === '1'; } catch { /* 무시 */ }
    if (done || this.tournament) return;
    this.waitingForStart = true;
    const { width, height } = this.content.world;
    const x = width / 2;
    const depth = D.done + 40;
    document.body.classList.add('game-overlay');
    const zone = this.add.zone(x, height / 2, width, height).setDepth(depth - 1).setInteractive();
    const panel = this.panel(x, height / 2, 600, 300, depth);
    const t1 = this.label(x, height / 2 - 78, COPY.title, 46, depth + 1);
    const t2 = this.label(x, height / 2 - 21, COPY.trace, 32, depth + 1, MENU_COLOR.secondary);
    const start = this.panel(x, height / 2 + 66, 290, 74, depth + 1, true);
    const startLabel = this.label(x, height / 2 + 66, menu.selection.start, 32, depth + 2, MENU_COLOR.white);
    const dismiss = () => {
      try { localStorage.setItem(ONBOARD_KEY, '1'); } catch { /* 무시 */ }
      document.body.classList.remove('game-overlay');
      zone.destroy(); panel.destroy(); t1.destroy(); t2.destroy(); start.destroy(); startLabel.destroy();
      this.waitingForStart = false;
      this.designDeadline = this.playClock.now + this.round.timeLimit;
    };
    zone.once('pointerdown', (_pointer: Phaser.Input.Pointer, _x: number, _y: number, event: Phaser.Types.Input.EventData) => {
      event.stopPropagation();
      dismiss();
    });
  }

  /* ── FX ── */
  private flashGrade(grade: Grade, score: number) {
    const x = AREA.x + AREA.w / 2;
    const y = AREA.y + AREA.h + 76;
    const size = grade === 'miss' ? 376 : 326;
    const plate = this.panel(0, 0, size, 108, 0);
    const stamp = this.add.image(-size / 2 + 56, 0, FX[grade]).setDisplaySize(92, 92);
    const title = this.label(-size / 2 + 112, -20, COPY[grade], 32, 0, LATTE_FEEDBACK[grade]).setOrigin(0, 0.5);
    const points = this.label(-size / 2 + 112, 22, `+${score.toLocaleString('ko-KR')}`, 31, 0).setOrigin(0, 0.5);
    const notice = this.add.container(x, y, [plate, stamp, title, points]).setDepth(D.fx);
    if (this.reduceMotion) {
      this.time.delayedCall(330, () => notice.destroy());
    } else {
      notice.setAlpha(0).setY(y + 12);
      this.tweens.add({ targets: notice, y, alpha: 1, duration: 120, ease: 'Quad.easeOut' });
      this.tweens.add({ targets: notice, alpha: 0, delay: 460, duration: 150, onComplete: () => notice.destroy() });
    }
  }

  /* ── 공용 UI 헬퍼(serve/catch와 동형) ── */
  private label(x: number, y: number, text: string, size: number, depth: number, color: string = MENU_COLOR.ink) {
    return this.add.text(x, y, text, { fontFamily: FONT, fontSize: `${size}px`, color })
      .setOrigin(0.5).setDepth(depth);
  }

  private panel(x: number, y: number, width: number, height: number, depth: number, primary = false) {
    const radius = Math.min(32, height / 2);
    const left = x - width / 2;
    const top = y - height / 2;
    const g = this.add.graphics().setDepth(depth);
    g.fillStyle(toInt(MENU_COLOR.shadow), 0.25).fillRoundedRect(left, top + 5, width, height, radius);
    g.fillStyle(toInt(primary ? MENU_COLOR.primary : MENU_COLOR.paper)).fillRoundedRect(left, top, width, height, radius);
    g.lineStyle(3, toInt(primary ? MENU_COLOR.primaryEdge : MENU_COLOR.paperEdge)).strokeRoundedRect(left, top, width, height, radius);
    return g;
  }
}
