import Phaser from 'phaser';
import {
  validateLatteContent,
  makeLatteRound,
  resolveDesign,
  latteMedal,
  lattePointsToNext,
  NEUTRAL_LATTE_MODS,
  type LatteContent,
  type LatteRound,
  type Vec,
} from '../engine/latte';
import { MENU_COLOR, LATTE_FEEDBACK } from './palette';
import { FONT, TEX, toInt } from './art';
import { burgerFeedback } from './burgerArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { loadFestivalArt, sliceFeedback } from './festivalEventArt';
import { bindMenuPress } from './menuPress';
import { EVENT_HEADER, preloadEventHeader, createEventHeaderControls } from './pause';
import rawLatte from '../content/latte-art.json';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { getActiveAthlete, recordAthleteResults } from '../meta/economy';

const BEST_KEY = 'foodolympic.latte.best.v1';
const ONBOARD_KEY = 'foodolympic.latte.onboarded.v1';
const D = { guide: 16, trail: 24, fx: 60, hud: 100, done: 200 };
const COPY = menu.latte;
const AREA = { x: 48, y: 318, w: 624, h: 624 }; // 그리는 정사각 영역
const MIN_POINT_GAP = 0.01; // 정규화 좌표 최소 간격(샘플 과밀 방지)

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

  private slot = 0; // 라운드 내 디자인 인덱스
  private collected: Vec[][] = []; // 이번 디자인에서 끝낸 스트로크들
  private current: Vec[] = []; // 그리는 중 스트로크
  private drawing = false;

  private readonly fb = sliceFeedback;
  private roundText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private designLabel!: Phaser.GameObjects.Text;
  private hud!: Phaser.GameObjects.Container;
  private guideGfx!: Phaser.GameObjects.Graphics;
  private trailGfx!: Phaser.GameObjects.Graphics;
  private gradeLabel?: Phaser.GameObjects.Text;

  constructor() { super('latte'); }

  init(data: { athleteId?: string; seed?: number; tournament?: TournamentCtx } = {}) {
    this.content = validateLatteContent(rawLatte);
    this.best = this.readBest();
    this.seed = data.seed ?? (Date.now() >>> 0);
    this.tournament = data.tournament;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? getActiveAthlete();
    this.fb.refreshPreferences();
    this.totalScore = 0;
    this.perfectCount = 0;
    this.slot = 0;
    this.collected = [];
    this.current = [];
    this.drawing = false;
    this.gradeLabel = undefined;
  }

  preload() {
    const shared = ['bg_clean', 'medal_gold', 'medal_silver', 'medal_bronze'];
    for (const key of shared) {
      if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    }
    preloadEventHeader(this, this.athleteId);
    loadFestivalArt(this, ['hub_thumb_slice']); // done 화면 placeholder 썸네일(정식 FOOD-J001 전)
  }

  create() {
    mountFestivalBackdrop(this, 'bg_clean');
    this.guideGfx = this.add.graphics().setDepth(D.guide);
    this.trailGfx = this.add.graphics().setDepth(D.trail);
    this.buildHud();
    this.bindInput();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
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
    });
    const infoPanel = this.panel(x, 198, 656, 106, D.hud);
    this.roundText = this.label(57, 198, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 198, '', 39, D.hud + 1).setOrigin(1, 0.5);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...controls, infoPanel, this.roundText, this.scoreText]).setDepth(D.hud);
    this.designLabel = this.label(x, 285, '', 30, D.guide + 1, MENU_COLOR.primaryEdge);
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
    this.trailGfx.clear();
    const design = this.content.designs[this.round.designIds[this.slot]];
    this.designLabel.setText(`${COPY.designLabel} ${this.slot + 1}/${this.round.designIds.length} · ${design.name} · ${COPY.trace}`);
    this.drawGuide();
  }

  // 가이드: 영역 배경 + 디자인 폴리라인(연함) + 시작점 표식.
  private drawGuide() {
    const design = this.content.designs[this.round.designIds[this.slot]];
    const g = this.guideGfx.clear();
    g.fillStyle(toInt(MENU_COLOR.paper), 0.55).fillRoundedRect(AREA.x, AREA.y, AREA.w, AREA.h, 28);
    g.lineStyle(3, toInt(MENU_COLOR.paperEdge), 0.9).strokeRoundedRect(AREA.x, AREA.y, AREA.w, AREA.h, 28);
    for (const stroke of design.strokes) {
      g.lineStyle(16, toInt(LATTE_FEEDBACK.guide), 0.55);
      g.beginPath();
      stroke.forEach((p, i) => {
        const [sx, sy] = this.toScreen(p);
        if (i === 0) g.moveTo(sx, sy); else g.lineTo(sx, sy);
      });
      g.strokePath();
      const [hx, hy] = this.toScreen(stroke[0]);
      g.fillStyle(toInt(MENU_COLOR.primary), 0.9).fillCircle(hx, hy, 14);
      g.fillStyle(toInt(MENU_COLOR.white), 1).fillCircle(hx, hy, 5);
    }
  }

  private bindInput() {
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (this.phase !== 'playing') return;
      if (!this.inArea(p.x, p.y)) return;
      if (this.fb.isSoundOn()) this.fb.unlock();
      this.drawing = true;
      this.current = [this.toNorm(p.x, p.y)];
      this.fb.fire('slice_swipe');
      this.redrawTrail();
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (!this.drawing || this.phase !== 'playing') return;
      const n = this.toNorm(p.x, p.y);
      const last = this.current[this.current.length - 1];
      if (!last || Math.hypot(n[0] - last[0], n[1] - last[1]) >= MIN_POINT_GAP) {
        this.current.push(n);
        this.redrawTrail();
      }
    });
    this.input.on('pointerup', () => {
      if (!this.drawing) return;
      this.drawing = false;
      if (this.current.length >= 2) this.collected.push(this.current);
      this.current = [];
      const need = this.content.designs[this.round.designIds[this.slot]].strokes.length;
      if (this.collected.length >= need) this.evaluateDesign();
    });
  }

  private redrawTrail() {
    const g = this.trailGfx.clear();
    const drawOne = (stroke: Vec[]) => {
      if (stroke.length < 2) return;
      g.lineStyle(14, toInt(LATTE_FEEDBACK.stroke), 0.95);
      g.beginPath();
      stroke.forEach((p, i) => {
        const [sx, sy] = this.toScreen(p);
        if (i === 0) g.moveTo(sx, sy); else g.lineTo(sx, sy);
      });
      g.strokePath();
    };
    this.collected.forEach(drawOne);
    drawOne(this.current);
  }

  private evaluateDesign() {
    this.phase = 'grading';
    const res = resolveDesign(this.content, this.round, this.slot, this.collected, NEUTRAL_LATTE_MODS);
    this.totalScore += res.score;
    const cx = AREA.x + AREA.w / 2;
    const cy = AREA.y + AREA.h / 2;
    if (res.perfect) {
      this.perfectCount += 1;
      this.flashGrade(COPY.perfect, LATTE_FEEDBACK.perfect, 52, cx, cy);
      this.fb.fire('slice_clean');
    } else if (res.score > 0) {
      this.flashGrade(COPY.good, LATTE_FEEDBACK.good, 46, cx, cy);
      this.fb.fire('slice_ok');
    } else {
      this.flashGrade(COPY.miss, LATTE_FEEDBACK.miss, 44, cx, cy);
      this.fb.fire('slice_botch');
    }
    this.floatScore(res.score, cx, cy + 70);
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
    this.trailGfx.clear();
    this.guideGfx.clear();
    this.fb.fire('slice_round_clear');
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
    this.guideGfx.clear();
    this.trailGfx.clear();
    this.designLabel.setVisible(false);
    const newBest = this.totalScore > this.best;
    if (newBest) {
      this.best = this.totalScore;
      try { localStorage.setItem(BEST_KEY, String(this.best)); } catch { /* 세션 기록 유지 */ }
    }
    const { width, height } = this.content.world;
    const x = width / 2;
    const medal = latteMedal(this.content, this.totalScore);
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, medal); return; }
    recordAthleteResults(this.athleteId, [{ event: 'latte', score: this.totalScore, medal }]);
    const next = lattePointsToNext(this.content, this.totalScore);
    const depth = D.done + 2;
    const copy = menu.result;
    document.body.classList.add('game-overlay');
    this.add.zone(x, height / 2, width, height).setDepth(D.done).setInteractive();
    this.panel(x, 640, 648, 948, D.done + 1);
    this.label(x, 242, copy.title, 58, depth);
    this.label(x, 303, COPY.title, 32, depth, MENU_COLOR.secondary);

    this.add.circle(x, 418, 87, toInt(MENU_COLOR.courtTint)).setDepth(depth);
    if (medal === 'none') {
      this.label(x, 418, COPY.title, 34, depth + 1, MENU_COLOR.primaryEdge);
    } else {
      this.add.image(x, 418, `medal_${medal}`).setDisplaySize(157, 157).setDepth(depth + 1);
    }
    this.label(x, 529, COPY.medal[medal], 38, depth, MENU_COLOR.primaryEdge);
    this.label(x, 590, copy.score, 32, depth, MENU_COLOR.secondary);
    this.label(x, 656, this.totalScore.toLocaleString('ko-KR'), 91, depth);

    const recordLabel = newBest ? COPY.newBest : copy.best;
    const record = this.best.toLocaleString('ko-KR');
    if (next) {
      this.resultStat(x - 148, recordLabel, record, depth);
      this.resultStat(x + 148, COPY.untilMedal.replace('{medal}', COPY.medal[next.tier]),
        `${next.remaining.toLocaleString('ko-KR')}점`, depth);
    } else {
      this.resultStat(x, recordLabel, record, depth, 568);
    }

    this.action(x, 916, 568, 106, COPY.retry, depth, true,
      () => this.scene.restart({ athleteId: this.athleteId }));
    this.action(x - 148, 1032, 272, 104, copy.back, depth, false,
      () => this.scene.start('game', { event: 'latte' }));
    this.action(x + 148, 1032, 272, 104, COPY.hub, depth, false, () => this.scene.start('hub'));
  }

  private resultStat(x: number, label: string, value: string, depth: number, width = 272) {
    this.add.graphics().setDepth(depth).fillStyle(toInt(MENU_COLOR.courtTint))
      .fillRoundedRect(x - width / 2, 733, width, 106, 24);
    this.label(x, 764, label, 29, depth + 1, MENU_COLOR.secondary);
    const number = this.label(x, 807, value, 43, depth + 1);
    number.setScale(Math.min(1, (width - 32) / number.width));
  }

  /* ── 온보딩 ── */
  private maybeOnboard() {
    let done = false;
    try { done = localStorage.getItem(ONBOARD_KEY) === '1'; } catch { /* 무시 */ }
    if (done || this.tournament) return;
    const { width, height } = this.content.world;
    const x = width / 2;
    const depth = D.done + 40;
    document.body.classList.add('game-overlay');
    const zone = this.add.zone(x, height / 2, width, height).setDepth(depth - 1).setInteractive();
    const panel = this.panel(x, height / 2, 600, 300, depth);
    const t1 = this.label(x, height / 2 - 60, COPY.title, 46, depth + 1);
    const t2 = this.label(x, height / 2 + 10, COPY.trace, 32, depth + 1, MENU_COLOR.secondary);
    const t3 = this.label(x, height / 2 + 74, COPY.hub, 26, depth + 1, MENU_COLOR.primaryEdge).setAlpha(0);
    void t3;
    const dismiss = () => {
      try { localStorage.setItem(ONBOARD_KEY, '1'); } catch { /* 무시 */ }
      document.body.classList.remove('game-overlay');
      zone.destroy(); panel.destroy(); t1.destroy(); t2.destroy(); t3.destroy();
    };
    zone.once('pointerdown', dismiss);
  }

  /* ── FX ── */
  private flashGrade(text: string, color: string | number, size: number, x: number, y: number) {
    this.gradeLabel?.destroy();
    const c = typeof color === 'number' ? `#${color.toString(16).padStart(6, '0')}` : color;
    const label = this.label(x, y, text, size, D.fx + 2, c).setStroke(MENU_COLOR.paper, 9);
    this.gradeLabel = label;
    if (!this.reduceMotion) {
      label.setScale(0.7);
      this.tweens.add({ targets: label, scale: 1, duration: 150, ease: 'Back.easeOut' });
    }
    this.time.delayedCall(560, () => label.destroy());
  }

  private floatScore(score: number, x: number, y: number) {
    const sign = score < 0 ? '' : '+';
    const t = this.label(x, y, `${sign}${score.toLocaleString('ko-KR')}`, 34, D.fx,
      score <= 0 ? LATTE_FEEDBACK.miss : MENU_COLOR.ink).setStroke(MENU_COLOR.paper, 8);
    if (this.reduceMotion) this.time.delayedCall(360, () => t.destroy());
    else this.tweens.add({ targets: t, y: y - 46, alpha: 0, duration: 520, ease: 'Quad.easeIn', onComplete: () => t.destroy() });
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

  private action(x: number, y: number, width: number, height: number, text: string, depth: number, primary: boolean, run: () => void) {
    const panel = this.panel(x, y, width, height, depth, primary);
    const label = this.label(x, y, text, 35, depth + 1, primary ? MENU_COLOR.white : MENU_COLOR.primaryEdge);
    const zone = this.add.zone(x, y, width, height).setDepth(depth + 2).setInteractive({ useHandCursor: true });
    zone.setData('ui', true);
    bindMenuPress(zone, () => {
      burgerFeedback.unlock();
      burgerFeedback.fire('select');
      run();
    });
    return [panel, label, zone];
  }
}
