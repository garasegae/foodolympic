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
} from '../engine/grill';
import { MENU_COLOR, GRILL_FEEDBACK } from './palette';
import { FONT, TEX, toInt } from './art';
import { burgerFeedback } from './burgerArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { loadFestivalArt, sliceFeedback } from './festivalEventArt';
import { bindMenuPress } from './menuPress';
import { EVENT_HEADER, preloadEventHeader, createEventHeaderControls } from './pause';
import rawGrill from '../content/grill-flip.json';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { getActiveAthlete, recordAthleteResults } from '../meta/economy';

const BEST_KEY = 'foodolympic.grill.best.v1';
const ONBOARD_KEY = 'foodolympic.grill.onboarded.v1';
const D = { grill: 10, slot: 20, gauge: 24, fx: 60, hud: 100, done: 200 };
const COPY = menu.grill;
const AREA = { x: 60, y: 372, w: 600, h: 788 };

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

  private tick = 0;
  private taps: GrillTap[] = [];
  private slots: SlotView[] = [];

  private readonly fb = sliceFeedback;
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
    this.totalScore = 0;
    this.tick = 0;
    this.taps = [];
    this.slots = [];
    this.gradeLabel = undefined;
  }

  preload() {
    const shared = ['bg_clean', 'medal_gold', 'medal_silver', 'medal_bronze'];
    for (const key of shared) if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    preloadEventHeader(this, this.athleteId);
    loadFestivalArt(this, ['hub_thumb_slice']); // 임시 썸네일(정식 FOOD-L001 전)
  }

  create() {
    mountFestivalBackdrop(this, 'bg_clean');
    this.add.graphics().setDepth(D.grill)
      .fillStyle(toInt(GRILL_FEEDBACK.grill), 1).fillRoundedRect(AREA.x - 12, AREA.y - 12, AREA.w + 24, AREA.h + 24, 30)
      .lineStyle(5, toInt(GRILL_FEEDBACK.grillEdge), 1).strokeRoundedRect(AREA.x - 12, AREA.y - 12, AREA.w + 24, AREA.h + 24, 30);
    this.timerBar = this.add.graphics().setDepth(D.hud);
    this.buildHud();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => document.body.classList.remove('game-overlay'));
    this.maybeOnboard();
    this.startRound(0);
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
    });
    const infoPanel = this.panel(x, 198, 656, 106, D.hud);
    this.roundText = this.label(57, 198, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 198, '', 39, D.hud + 1).setOrigin(1, 0.5);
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
    this.taps = [];
    this.slots.forEach((s) => { s.g.destroy(); s.zone.destroy(); });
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
      const g = this.add.graphics().setDepth(D.slot);
      const zone = this.add.zone(cx, cy, size, size).setDepth(D.slot + 1).setInteractive({ useHandCursor: true });
      const view: SlotView = { i, cx, cy, size, start: def.start, rate: def.rate, flips: 0, t1: 0, done: false, g, zone };
      bindMenuPress(zone, () => this.tapSlot(view));
      this.slots.push(view);
    }
  }

  private tapSlot(s: SlotView) {
    if (this.phase !== 'playing' || s.done) return;
    if (this.fb.isSoundOn()) this.fb.unlock();
    this.taps.push({ slot: s.i, tick: this.tick });
    s.flips += 1;
    if (s.flips === 1) s.t1 = this.tick;
    if (s.flips >= 2) s.done = true;
    this.fb.fire('slice_swipe');
    if (!this.reduceMotion) {
      this.tweens.add({ targets: s.g, scaleX: 1.12, scaleY: 1.12, yoyo: true, duration: 90,
        onStart: () => { s.g.setPosition(s.cx, s.cy); }, onComplete: () => s.g.setPosition(0, 0) });
    }
    if (this.slots.every((v) => v.done)) this.time.delayedCall(220, () => this.endRound());
  }

  private doneness(s: SlotView): number {
    if (s.done) return (s.t1 > 0 ? (s.t1 - s.start) : 0) * s.rate; // 완료된 칸은 정지 표시
    if (s.flips === 0) return Math.max(0, (this.tick - s.start) * s.rate);
    return Math.max(0, (this.tick - s.t1) * s.rate);
  }

  private slotColor(d: number): number {
    const w = this.round;
    if (d > w.burnAt) return toInt(GRILL_FEEDBACK.burned);
    if (d >= w.perfectLo && d <= w.perfectHi) return toInt(GRILL_FEEDBACK.done);
    if (d >= this.content.windows.okLo) return toInt(GRILL_FEEDBACK.cooking);
    return toInt(GRILL_FEEDBACK.raw);
  }

  update(_t: number, delta: number) {
    if (this.phase !== 'playing') return;
    this.tick += delta;
    const half = 0;
    for (const s of this.slots) {
      const d = this.doneness(s);
      const g = s.g.clear();
      const left = s.cx - s.size / 2;
      const top = s.cy - s.size / 2;
      g.fillStyle(this.slotColor(d), 1).fillRoundedRect(left, top, s.size, s.size, 20);
      g.lineStyle(4, toInt(MENU_COLOR.paperEdge), 1).strokeRoundedRect(left, top, s.size, s.size, 20);
      // 뒤집음 표시(색맹 대비 — 점 개수로 면 표시)
      for (let k = 0; k < s.flips && k < 2; k++) {
        g.fillStyle(toInt(MENU_COLOR.white), 1).fillCircle(left + 18 + k * 20, top + 18, 7);
      }
      // 적정 창 하이라이트 링
      const inPerfect = !s.done && d >= this.round.perfectLo && d <= this.round.perfectHi;
      if (inPerfect) g.lineStyle(6, toInt(MENU_COLOR.primary), 1).strokeRoundedRect(left - 5, top - 5, s.size + 10, s.size + 10, 24);
      // 익힘 게이지(색 외 보조 지표)
      const gw = s.size - 24;
      const gaugeFrac = Math.min(1, d / this.round.burnAt);
      g.fillStyle(toInt(MENU_COLOR.overlay), 0.35).fillRoundedRect(left + 12, top + s.size - 20, gw, 10, 5);
      g.fillStyle(toInt(d > this.round.burnAt ? GRILL_FEEDBACK.burn : MENU_COLOR.white), 0.95)
        .fillRoundedRect(left + 12, top + s.size - 20, gw * gaugeFrac, 10, 5);
    }
    void half;
    // 라운드 타이머 바
    const tb = this.timerBar.clear();
    const frac = Math.min(1, this.tick / this.round.maxTick);
    tb.fillStyle(toInt(MENU_COLOR.overlay), 0.3).fillRoundedRect(60, 328, 600, 10, 5);
    tb.fillStyle(toInt(frac > 0.85 ? GRILL_FEEDBACK.burn : MENU_COLOR.primary), 1).fillRoundedRect(60, 328, 600 * (1 - frac), 10, 5);
    if (this.tick >= this.round.maxTick) this.endRound();
  }

  private endRound() {
    if (this.phase !== 'playing') return;
    this.phase = 'grading';
    this.timerBar.clear();
    const res = resolveGrill(this.content, this.round, this.taps, NEUTRAL_GRILL_MODS);
    this.totalScore += res.score;
    const cx = this.content.world.width / 2;
    const cy = 348;
    const txt = res.perfects > 0 ? COPY.perfectCount.replace('{n}', String(res.perfects)) : res.burned > 0 ? COPY.burn : COPY.cooked;
    const color = res.perfects > 0 ? GRILL_FEEDBACK.perfect : res.burned > 0 ? GRILL_FEEDBACK.burn : GRILL_FEEDBACK.cooked;
    this.flashGrade(txt, color, cx, cy);
    this.floatScore(res.score, cx, cy + 54);
    this.fb.fire(res.perfects > 0 ? 'slice_clean' : res.burned > 0 ? 'slice_botch' : 'slice_ok');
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
    this.slots.forEach((s) => { s.g.destroy(); s.zone.destroy(); });
    this.slots = [];
    const newBest = this.totalScore > this.best;
    if (newBest) {
      this.best = this.totalScore;
      try { localStorage.setItem(BEST_KEY, String(this.best)); } catch { /* 유지 */ }
    }
    const { width, height } = this.content.world;
    const x = width / 2;
    const medal = grillMedal(this.content, this.totalScore);
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, medal); return; }
    recordAthleteResults(this.athleteId, [{ event: 'grill', score: this.totalScore, medal }]);
    const next = grillPointsToNext(this.content, this.totalScore);
    const depth = D.done + 2;
    const copy = menu.result;
    document.body.classList.add('game-overlay');
    this.add.zone(x, height / 2, width, height).setDepth(D.done).setInteractive();
    this.panel(x, 640, 648, 948, D.done + 1);
    this.label(x, 242, copy.title, 58, depth);
    this.label(x, 303, COPY.title, 32, depth, MENU_COLOR.secondary);
    this.add.circle(x, 418, 87, toInt(MENU_COLOR.courtTint)).setDepth(depth);
    if (medal === 'none') this.label(x, 418, COPY.title, 30, depth + 1, MENU_COLOR.primaryEdge);
    else this.add.image(x, 418, `medal_${medal}`).setDisplaySize(157, 157).setDepth(depth + 1);
    this.label(x, 529, COPY.medal[medal], 38, depth, MENU_COLOR.primaryEdge);
    this.label(x, 590, copy.score, 32, depth, MENU_COLOR.secondary);
    this.label(x, 656, this.totalScore.toLocaleString('ko-KR'), 91, depth);
    const recordLabel = newBest ? COPY.newBest : copy.best;
    const record = this.best.toLocaleString('ko-KR');
    if (next) {
      this.resultStat(x - 148, recordLabel, record, depth);
      this.resultStat(x + 148, COPY.untilMedal.replace('{medal}', COPY.medal[next.tier]), `${next.remaining.toLocaleString('ko-KR')}점`, depth);
    } else {
      this.resultStat(x, recordLabel, record, depth, 568);
    }
    this.action(x, 916, 568, 106, COPY.retry, depth, true, () => this.scene.restart({ athleteId: this.athleteId }));
    this.action(x - 148, 1032, 272, 104, copy.back, depth, false, () => this.scene.start('game', { event: 'grill' }));
    this.action(x + 148, 1032, 272, 104, COPY.hub, depth, false, () => this.scene.start('hub'));
  }

  private resultStat(x: number, label: string, value: string, depth: number, width = 272) {
    this.add.graphics().setDepth(depth).fillStyle(toInt(MENU_COLOR.courtTint)).fillRoundedRect(x - width / 2, 733, width, 106, 24);
    this.label(x, 764, label, 29, depth + 1, MENU_COLOR.secondary);
    const number = this.label(x, 807, value, 43, depth + 1);
    number.setScale(Math.min(1, (width - 32) / number.width));
  }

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
    const t1 = this.label(x, height / 2 - 70, COPY.title, 46, depth + 1);
    const t2 = this.label(x, height / 2, COPY.flip, 28, depth + 1, MENU_COLOR.secondary);
    const start = this.panel(x, height / 2 + 74, 290, 74, depth + 1, true);
    const startLabel = this.label(x, height / 2 + 74, menu.selection.start, 32, depth + 2, MENU_COLOR.white);
    const dismiss = () => {
      try { localStorage.setItem(ONBOARD_KEY, '1'); } catch { /* 무시 */ }
      document.body.classList.remove('game-overlay');
      zone.destroy(); panel.destroy(); t1.destroy(); t2.destroy(); start.destroy(); startLabel.destroy();
      this.tick = 0; // 온보딩 읽는 동안 익지 않도록 리셋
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

  private action(x: number, y: number, width: number, height: number, text: string, depth: number, primary: boolean, run: () => void) {
    const panel = this.panel(x, y, width, height, depth, primary);
    const label = this.label(x, y, text, 35, depth + 1, primary ? MENU_COLOR.white : MENU_COLOR.primaryEdge);
    const zone = this.add.zone(x, y, width, height).setDepth(depth + 2).setInteractive({ useHandCursor: true });
    zone.setData('ui', true);
    bindMenuPress(zone, () => { burgerFeedback.unlock(); burgerFeedback.fire('select'); run(); });
    return [panel, label, zone];
  }
}
