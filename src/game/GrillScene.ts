import Phaser from 'phaser';
import {
  validateGrillContent,
  makeGrillRound,
  resolveGrill,
  grillMedal,
  grillPointsToNext,
  NEUTRAL_GRILL_MODS,
  type GrillContent,
  type GrillRound,
  type GrillTap,
  type SlotOutcome,
} from '../engine/grill';
import { MENU_COLOR, GRILL_FEEDBACK, TRIAL_FEEDBACK } from './palette';
import { FONT, TEX, toInt } from './art';
import { mountKitchenBackdrop, type KitchenBackdrop } from './kitchenBackdrop';
import { CounterAthlete, preloadCounterAthlete } from './counterAthlete';
import { preloadShelfPlate, shelveItem, showCounterResult } from './counterResult';
import { loadFestivalArt, grillFeedback } from './festivalEventArt';
import { showKitchenStamp } from './kitchenStamp';
import { EVENT_HEADER, preloadEventHeader, createEventHeaderControls } from './pause';
import rawGrill from '../content/grill-flip.json';
import { preloadShelfArt } from './shelfArt';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { getActiveAthlete, recordAthleteResults } from '../meta/economy';

const BEST_KEY = 'foodolympic.grill.best.v1';
const COUNTER_Y = 575;       // 조리대 끝선
const ATHLETE_HEIGHT = 330;  // 원화 한 변의 표시 크기
const ONBOARD_KEY = 'foodolympic.grill.onboarded.v1';
const D = { athlete: 2, grill: 10, slot: 20, gauge: 24, fx: 60, hud: 100, done: 200 };
const COPY = menu.grill;
const AREA = { x: 84, y: 628, w: 552, h: 582 };
const PLATE = { w: 640, h: 650, frame: 120 } as const; // 그릴판 표시 크기와 늘이지 않을 테두리(원화 px)
const TIMER = { x: 58, y: 218, w: 604, h: 14 } as const; // 남은 시간(점수판 안)
const ITEM = { raw: 'grill_item_raw', cooking: 'grill_item_cooking', done: 'grill_item_done', burned: 'grill_item_burned' } as const;
const GRILL_ART = ['grill_plate', ...Object.values(ITEM), 'grill_fx_flip', 'grill_fx_perfect', 'grill_fx_burn', 'hub_thumb_grill'];

const SOON_MS = 550;          // 뒤집을 때가 이만큼 남으면 테두리가 밝아지기 시작한다
const DONE_ALPHA = 0.5;
const GAUGE_H = 20;            // 익힘 막대 높이
const DROP = { rise: 90, ms: 170 } as const; // 차례가 된 재료가 그릴에 놓이는 움직임

type Phase = 'playing' | 'grading' | 'done';

interface SlotView {
  i: number;
  cx: number;
  cy: number;
  size: number;
  start: number;
  rate: number;
  flips: number;
  t1: number;
  done: boolean;
  burned: boolean;
  placed: boolean;           // 차례가 되어 그릴에 놓였는지
  outcome?: SlotOutcome;
  food: Phaser.GameObjects.Image;
  g: Phaser.GameObjects.Graphics;
  zone: Phaser.GameObjects.Zone;
}

/** 그릴 N칸을 각자 적정에 뒤집어 양면 완성. 동시 다중 타이밍 저글링(종목 9, D-035). */
export class GrillScene extends Phaser.Scene {
  private content!: GrillContent;
  private best = 0;
  private seed = 0;
  private reduceMotion = false;
  private phase: Phase = 'playing';
  private roundIndex = 0;
  private round!: GrillRound;
  private totalScore = 0;
  private athleteId = 'gimbap';
  private tournament?: TournamentCtx;
  private made: SlotOutcome[][] = []; // 라운드마다 구운 결과(결과 진열용)
  private kitchen!: KitchenBackdrop;
  private athlete!: CounterAthlete;

  private tick = 0;
  private taps: GrillTap[] = [];
  private slots: SlotView[] = [];

  private readonly fb = grillFeedback;
  private plateArt!: Phaser.GameObjects.Image | Phaser.GameObjects.NineSlice;
  private plateShadow!: Phaser.GameObjects.Graphics;
  private nextSizzle = 0;
  private waitingForStart = false;
  private roundText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private hud!: Phaser.GameObjects.Container;
  private timerBar!: Phaser.GameObjects.Graphics;
  private gradeLabel?: Phaser.GameObjects.Text;

  constructor() { super('grill'); }

  init(data: { athleteId?: string; seed?: number; tournament?: TournamentCtx } = {}) {
    this.content = validateGrillContent(rawGrill);
    this.best = this.readBest();
    this.seed = data.seed ?? (Date.now() >>> 0);
    this.tournament = data.tournament;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? getActiveAthlete();
    this.fb.refreshPreferences();
    this.made = [];
    this.totalScore = 0;
    this.tick = 0;
    this.waitingForStart = false;
    this.taps = [];
    this.slots = [];
    this.gradeLabel = undefined;
  }

  preload() {
    const shared = ['bg_clean', 'medal_gold', 'medal_silver', 'medal_bronze'];
    for (const key of shared) if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    preloadEventHeader(this, this.athleteId);
    preloadCounterAthlete(this, this.athleteId);
    preloadShelfPlate(this);
    preloadShelfArt(this, 'patty_');
    loadFestivalArt(this, GRILL_ART);
  }

  create() {
    this.kitchen = mountKitchenBackdrop(this, 'bg_clean', COUNTER_Y, 'table');
    this.athlete = new CounterAthlete(this, this.athleteId, {
      edgeY: COUNTER_Y, height: ATHLETE_HEIGHT, depth: D.athlete, reduceMotion: this.reduceMotion, x: this.content.world.width / 2,
    });
    const px = AREA.x + AREA.w / 2;
    const py = AREA.y + AREA.h / 2;
    this.plateShadow = this.add.graphics().setDepth(D.grill - 1);
    this.plateShadow.fillStyle(toInt(MENU_COLOR.shadow), 0.2)
      .fillRoundedRect(px - PLATE.w / 2 + 4, py - PLATE.h / 2 + 14, PLATE.w - 4, PLATE.h - 4, 64);
    this.plateArt = this.makePlate(px, py).setDepth(D.grill);
    this.timerBar = this.add.graphics().setDepth(D.hud + 2);
    this.buildHud();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => document.body.classList.remove('game-overlay'));
    this.maybeOnboard();
    this.startRound(0);
  }

  /** 그릴판을 테두리 모양은 그대로 두고 가운데만 줄여 낮게 놓는다. */
  private makePlate(x: number, y: number) {
    const { width } = this.textures.get('grill_plate').getSourceImage();
    if (this.game.renderer.type !== Phaser.WEBGL) return this.add.image(x, y, 'grill_plate').setDisplaySize(PLATE.w, PLATE.h);
    const scale = PLATE.w / width;
    const f = PLATE.frame;
    return this.add.nineslice(x, y, 'grill_plate', undefined, width, PLATE.h / scale, f, f, f, f).setScale(scale);
  }

  private readBest(): number {
    try {
      const v = Number(localStorage.getItem(BEST_KEY));
      return Number.isFinite(v) && v > 0 ? v : 0;
    } catch { return 0; }
  }

  private buildHud() {
    const x = this.content.world.width / 2;
    const titlePanel = this.panel(x, EVENT_HEADER.y, EVENT_HEADER.width, EVENT_HEADER.height, D.hud);
    const title = this.label(56, EVENT_HEADER.y, COPY.title, 44, D.hud + 1).setOrigin(0, 0.5);
    const controls = createEventHeaderControls(this, {
      event: 'grill', fb: this.fb,
      athleteId: () => this.athleteId, tournament: this.tournament, canPause: () => this.phase === 'playing',
      badge: false,
    });
    const infoPanel = this.panel(x, 198, 656, 106, D.hud);
    this.roundText = this.label(57, 180, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 180, '', 39, D.hud + 1).setOrigin(1, 0.5);
    const promptPanel = this.panel(x, 285, 584, 52, D.hud);
    const prompt = this.label(x, 285, COPY.flip, 27, D.hud + 1, MENU_COLOR.primaryEdge);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...controls, infoPanel, this.roundText, this.scoreText, promptPanel, prompt]).setDepth(D.hud);
  }

  private refreshHud() {
    this.roundText.setText(`${COPY.round} ${this.roundIndex + 1}/${this.content.rounds.count}`);
    this.scoreText.setText(`${COPY.score} ${this.totalScore.toLocaleString('ko-KR')}`);
  }

  private startRound(index: number) {
    this.roundIndex = index;
    this.round = makeGrillRound(this.content, this.seed, index);
    this.phase = 'playing';
    this.tick = 0;
    this.nextSizzle = 0;
    this.taps = [];
    this.slots.forEach((s) => { s.g.destroy(); s.food.destroy(); s.zone.destroy(); });
    this.slots = [];
    this.layoutSlots();
    this.refreshHud();
  }

  private layoutSlots() {
    const n = this.round.slots.length;
    const cols = n <= 2 ? n : n <= 4 ? 2 : 3;
    const rows = Math.ceil(n / cols);
    const cellW = AREA.w / cols;
    const cellH = AREA.h / rows;
    const size = Math.min(cellW, cellH) - 26;
    for (let i = 0; i < n; i++) {
      const r = Math.floor(i / cols);
      const c = i % cols;
      const rowCount = r === rows - 1 ? n - cols * (rows - 1) : cols; // 마지막 행 가운데 정렬
      const rowW = rowCount * cellW;
      const offsetX = AREA.x + (AREA.w - rowW) / 2;
      const cx = offsetX + cellW * (c + 0.5);
      const cy = AREA.y + cellH * (r + 0.5);
      const def = this.round.slots[i];
      const g = this.add.graphics().setDepth(D.gauge);
      const food = this.add.image(cx, cy - size * 0.075, ITEM.raw).setDisplaySize(size * 0.82, size * 0.82).setDepth(D.slot);
      const zone = this.add.zone(cx, cy, size, size).setDepth(D.slot + 1).setInteractive({ useHandCursor: true });
      const view: SlotView = { i, cx, cy, size, start: def.start, rate: def.rate, flips: 0, t1: 0, done: false, burned: false, placed: def.start <= 0, food, g, zone };
      // 타이밍 판정이라 손을 뗄 때가 아니라 누르는 순간 뒤집는다.
      zone.on('pointerdown', () => this.tapSlot(view));
      food.setVisible(view.placed);
      this.slots.push(view);
      this.paintSlot(view);
    }
  }

  private tapSlot(s: SlotView) {
    if (this.phase !== 'playing' || s.done || !s.placed) return;
    if (this.fb.isSoundOn()) this.fb.unlock();
    this.taps.push({ slot: s.i, tick: this.tick });
    s.flips += 1;
    if (s.flips === 1) s.t1 = this.tick;
    this.fb.fire('grill_flip');
    if (s.flips >= 2) {
      s.done = true;
      s.outcome = resolveGrill(this.content, this.round, this.taps).slots[s.i].outcome;
    }
    const key = s.outcome === 'perfect' ? 'grill_fx_perfect'
      : s.outcome === 'burned' ? 'grill_fx_burn' : 'grill_fx_flip';
    showKitchenStamp(this, key, s.cx + s.size * 0.28, s.cy - s.size * 0.30, s.size * 0.37,
      D.fx, this.reduceMotion, 280);
    if (s.outcome === 'perfect') this.fb.fire('grill_perfect');
    if (s.outcome) this.athlete.react(s.outcome === 'perfect' ? 'happy' : s.outcome === 'cooked' ? 'focus' : 'sad', 560);
    if (!this.reduceMotion) {
      const width = s.size * 0.82 / s.food.width;
      this.tweens.killTweensOf(s.food);
      s.food.setScale(width);
      this.tweens.add({ targets: s.food, scaleX: width * 0.6, duration: 90, yoyo: true,
        onComplete: () => s.food.setScale(width) });
    }
    this.paintSlot(s);
    if (this.slots.every((v) => v.done)) this.time.delayedCall(220, () => this.endRound());
  }

  /** 차례가 된 재료를 그릴에 올린다. 그 전에는 빈자리라 볼 것이 적다. */
  private place(s: SlotView) {
    s.placed = true;
    s.food.setVisible(true);
    this.fb.fire('grill_sizzle');
    this.nextSizzle = this.tick + 920;
    if (this.reduceMotion) return;
    const y = s.food.y;
    s.food.setY(y - DROP.rise).setAlpha(0.3);
    this.tweens.add({ targets: s.food, y, alpha: 1, duration: DROP.ms, ease: 'Quad.easeIn' });
  }

  private doneness(s: SlotView): number {
    if (s.done) return (s.t1 > 0 ? (s.t1 - s.start) : 0) * s.rate; // 완료된 칸은 정지 표시
    if (s.flips === 0) return Math.max(0, (this.tick - s.start) * s.rate);
    return Math.max(0, (this.tick - s.t1) * s.rate);
  }

  private itemTexture(s: SlotView, doneness: number) {
    if (s.outcome === 'burned' || (!s.done && doneness > this.round.burnAt)) return ITEM.burned;
    if (s.outcome === 'undercooked') return ITEM.raw;
    if (s.done || doneness >= this.round.perfectLo) return ITEM.done;
    return doneness >= this.round.okLo * 0.55 ? ITEM.cooking : ITEM.raw;
  }

  private paintSlot(s: SlotView) {
    if (!s.placed) { s.g.clear(); return; }
    const d = this.doneness(s);
    const key = this.itemTexture(s, d);
    if (s.food.texture.key !== key) {
      const { scaleX, scaleY } = s.food;
      s.food.setTexture(key).setScale(scaleX, scaleY);
    }
    const g = s.g.clear();
    const left = s.cx - s.size / 2;
    const top = s.cy - s.size / 2;
    const inPerfect = !s.done && d >= this.round.perfectLo && d <= this.round.perfectHi;
    const soon = s.done ? 0 : 1 - (this.round.perfectLo - d) / s.rate / SOON_MS; // 0→1로 차오르면 뒤집을 때
    if (inPerfect) {
      g.lineStyle(22, toInt(TRIAL_FEEDBACK.gold), 0.35).strokeRoundedRect(left, top, s.size, s.size, 26);
      g.lineStyle(12, toInt(TRIAL_FEEDBACK.gold)).strokeRoundedRect(left, top, s.size, s.size, 26);
      g.lineStyle(4, toInt(MENU_COLOR.white)).strokeRoundedRect(left, top, s.size, s.size, 26);
    } else if (soon > 0 && soon < 1) {
      g.lineStyle(4, toInt(MENU_COLOR.white), 0.15 + soon * 0.55).strokeRoundedRect(left, top, s.size, s.size, 26);
    }
    if (s.done) { s.food.setAlpha(DONE_ALPHA); if (key !== ITEM.burned) return; } // 다 구운 칸은 물러나 남은 칸만 보이게
    for (let k = 0; k < 2; k++) {
      g.fillStyle(toInt(s.flips > k ? MENU_COLOR.white : MENU_COLOR.overlay), 0.95)
        .fillCircle(left + 16 + k * 21, top + 16, 7);
      g.lineStyle(1.5, toInt(MENU_COLOR.white), 0.8).strokeCircle(left + 16 + k * 21, top + 16, 7);
    }
    const gw = s.size - 30;
    const gx = left + 15;
    const gy = top + s.size - GAUGE_H - 13;
    const frac = Math.min(1, d / this.round.burnAt);
    const windowStart = gw * this.round.perfectLo / this.round.burnAt;
    const windowWidth = gw * (this.round.perfectHi - this.round.perfectLo) / this.round.burnAt;
    g.fillStyle(toInt(MENU_COLOR.overlay), 0.95).fillRoundedRect(gx, gy, gw, GAUGE_H, GAUGE_H / 2);
    if (frac > 0) g.fillStyle(toInt(key === ITEM.burned ? GRILL_FEEDBACK.burn : MENU_COLOR.brass))
      .fillRoundedRect(gx, gy, Math.max(GAUGE_H, gw * frac), GAUGE_H, GAUGE_H / 2);
    g.lineStyle(4, toInt(MENU_COLOR.white))
      .strokeRoundedRect(gx + windowStart, gy - 4, windowWidth, GAUGE_H + 8, 6);
    if (key === ITEM.burned && !s.burned) {
      s.burned = true;
      this.athlete.react('sad', 640);
      this.fb.fire('grill_burn');
      showKitchenStamp(this, 'grill_fx_burn', s.cx + s.size * 0.24, s.cy - s.size * 0.26,
        s.size * 0.37, D.fx, this.reduceMotion, 340);
    } else if (key !== ITEM.burned) {
      s.burned = false;
    }
  }

  update(_t: number, delta: number) {
    if (this.phase !== 'playing' || this.waitingForStart) return;
    this.tick += delta;
    for (const s of this.slots) {
      if (!s.placed && this.tick >= s.start) this.place(s);
      this.paintSlot(s);
    }
    // 뒤집을 때를 놓쳐 타기 직전인 칸이 있으면 진땀을 흘린다.
    const late = this.slots.some((s) => !s.done && !s.burned && this.doneness(s) > this.round.perfectHi);
    this.athlete.setMood(late ? 'sad' : 'focus');
    if (this.tick >= this.nextSizzle &&
      this.slots.some((s) => !s.done && !s.burned && this.doneness(s) > 0)) {
      this.fb.fire('grill_sizzle');
      this.nextSizzle = this.tick + 920;
    }
    // 라운드 타이머 바
    const tb = this.timerBar.clear();
    const frac = Math.min(1, this.tick / this.round.maxTick);
    tb.fillStyle(toInt(MENU_COLOR.overlay), 0.3).fillRoundedRect(TIMER.x, TIMER.y, TIMER.w, TIMER.h, TIMER.h / 2);
    tb.fillStyle(toInt(frac > 0.85 ? GRILL_FEEDBACK.burn : MENU_COLOR.primary), 1).fillRoundedRect(TIMER.x, TIMER.y, TIMER.w * (1 - frac), TIMER.h, TIMER.h / 2);
    if (this.tick >= this.round.maxTick) this.endRound();
  }

  private endRound() {
    if (this.phase !== 'playing') return;
    this.phase = 'grading';
    const res = resolveGrill(this.content, this.round, this.taps, NEUTRAL_GRILL_MODS);
    this.totalScore += res.score;
    this.made.push(res.slots.map((s) => s.outcome));
    this.athlete.setMood('focus');
    this.athlete.react(res.perfects > 0 ? 'happy' : res.burned > 0 ? 'sad' : 'focus', 700);
    const cx = this.content.world.width / 2;
    const cy = 602;
    const txt = res.perfects > 0 ? COPY.perfectCount.replace('{n}', String(res.perfects)) : res.burned > 0 ? COPY.burn : res.cooked > 0 ? COPY.cooked : COPY.under;
    const color = res.perfects > 0 ? GRILL_FEEDBACK.perfect : res.burned > 0 ? GRILL_FEEDBACK.burn : GRILL_FEEDBACK.cooked;
    this.flashGrade(txt, color, cx, cy);
    this.floatScore(res.score, cx, cy + 54);
    this.fb.fire('grill_round_clear');
    this.refreshHud();
    const delay = this.reduceMotion ? 520 : 900;
    this.time.delayedCall(delay, () => {
      const next = this.roundIndex + 1;
      if (next >= this.content.rounds.count) this.showDone();
      else this.startRound(next);
    });
  }

  private showDone() {
    this.phase = 'done';
    this.hud.setVisible(false);
    this.timerBar.clear();
    this.plateArt.setVisible(false);
    this.plateShadow.setVisible(false);
    this.slots.forEach((s) => { s.g.destroy(); s.food.destroy(); s.zone.destroy(); });
    this.slots = [];
    const newBest = this.totalScore > this.best;
    if (newBest) {
      this.best = this.totalScore;
      try { localStorage.setItem(BEST_KEY, String(this.best)); } catch { /* 유지 */ }
    }
    const medal = grillMedal(this.content, this.totalScore);
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, medal); return; }
    recordAthleteResults(this.athleteId, [{ event: 'grill', score: this.totalScore, medal }]);
    const next = grillPointsToNext(this.content, this.totalScore);
    showCounterResult(this, {
      event: 'grill', copy: COPY, athleteId: this.athleteId, athlete: this.athlete, kitchen: this.kitchen,
      score: this.totalScore, best: this.best, newBest, medal, next,
      thumb: { key: 'hub_thumb_grill', width: 184, height: 184 },
      depth: D.done, fb: this.fb,
    });
    this.made.forEach((made, i) => this.shelve(made, i));
  }

  /** 라운드마다 구운 패티를 접시에 포개 올린다. 탄 것과 덜 익은 것도 그대로 보인다. */
  private shelve(outcomes: SlotOutcome[], index: number) {
    const slot = { event: 'grill', index, count: this.content.rounds.count, depth: D.done + 2, reduceMotion: this.reduceMotion };
    shelveItem(this, slot, { width: 432, height: 320, below: 94 }, (pen) => {
      pen.plate();
      outcomes.forEach((outcome, i) => {
        const alone = i === outcomes.length - 1 && i % 2 === 0; // 짝이 없는 마지막 한 장은 가운데
        const look = outcome === 'burned' || outcome === 'perfect' || outcome === 'cooked' ? outcome : 'raw';
        pen.draw(`shelf_patty_${look}`, alone ? 0 : i % 2 ? 90 : -90, -14 - Math.floor(i / 2) * 58, 192, 127);
      });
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
    const t1 = this.label(x, height / 2 - 70, COPY.title, 46, depth + 1);
    const t2 = this.label(x, height / 2, COPY.flip, 28, depth + 1, MENU_COLOR.secondary);
    const start = this.panel(x, height / 2 + 74, 290, 74, depth + 1, true);
    const startLabel = this.label(x, height / 2 + 74, menu.selection.start, 32, depth + 2, MENU_COLOR.white);
    const dismiss = () => {
      try { localStorage.setItem(ONBOARD_KEY, '1'); } catch { /* 무시 */ }
      document.body.classList.remove('game-overlay');
      zone.destroy(); panel.destroy(); t1.destroy(); t2.destroy(); start.destroy(); startLabel.destroy();
      this.waitingForStart = false;
    };
    zone.once('pointerdown', (_p: Phaser.Input.Pointer, _x: number, _y: number, e: Phaser.Types.Input.EventData) => { e.stopPropagation(); dismiss(); });
  }

  private flashGrade(text: string, color: string, x: number, y: number) {
    this.gradeLabel?.destroy();
    const label = this.label(x, y, text, 46, D.fx + 2, color).setStroke(MENU_COLOR.paper, 9);
    this.gradeLabel = label;
    if (!this.reduceMotion) {
      label.setScale(0.7);
      this.tweens.add({ targets: label, scale: 1, duration: 150, ease: 'Back.easeOut' });
    }
    this.time.delayedCall(820, () => label.destroy());
  }

  private floatScore(score: number, x: number, y: number) {
    const sign = score < 0 ? '' : '+';
    const t = this.label(x, y, `${sign}${score.toLocaleString('ko-KR')}`, 34, D.fx, MENU_COLOR.ink).setStroke(MENU_COLOR.paper, 8);
    if (this.reduceMotion) this.time.delayedCall(420, () => t.destroy());
    else this.tweens.add({ targets: t, y: y - 40, alpha: 0, duration: 620, ease: 'Quad.easeIn', onComplete: () => t.destroy() });
  }

  private label(x: number, y: number, text: string, size: number, depth: number, color: string = MENU_COLOR.ink) {
    return this.add.text(x, y, text, { fontFamily: FONT, fontSize: `${size}px`, color }).setOrigin(0.5).setDepth(depth);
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
