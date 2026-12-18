import Phaser from 'phaser';
import {
  validateNoodleContent,
  makeNoodleRound,
  resolveNoodle,
  noodleMedal,
  noodlePointsToNext,
  NEUTRAL_NOODLE_MODS,
  type NoodleContent,
  type NoodleRound,
} from '../engine/noodle';
import { MENU_COLOR, NOODLE_FEEDBACK } from './palette';
import { FONT, TEX, toInt } from './art';
import { burgerFeedback } from './burgerArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { loadFestivalArt, sliceFeedback } from './festivalEventArt';
import { bindMenuPress } from './menuPress';
import { EVENT_HEADER, preloadEventHeader, createEventHeaderControls } from './pause';
import rawNoodle from '../content/noodle-stretch.json';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { getActiveAthlete, recordAthleteResults } from '../meta/economy';

const BEST_KEY = 'foodolympic.noodle.best.v1';
const ONBOARD_KEY = 'foodolympic.noodle.onboarded.v1';
const D = { dough: 10, strand: 14, guide: 18, fx: 60, hud: 100, done: 200 };
const COPY = menu.noodle;
const Y0 = 432; // 반죽 아래 기준점
const SPAN = 600; // 길이 1.0 = 600px

type Phase = 'playing' | 'grading' | 'done';

/** 반죽을 당겨 목표 길이에 맞추되 한계선을 넘으면 끊긴다. 드래그 정밀(종목 10, D-035). */
export class NoodleScene extends Phaser.Scene {
  private content!: NoodleContent;
  private best = 0;
  private seed = 0;
  private reduceMotion = false;
  private phase: Phase = 'playing';
  private roundIndex = 0;
  private round!: NoodleRound;
  private totalScore = 0;
  private athleteId = 'gimbap';
  private tournament?: TournamentCtx;

  private strandIndex = 0;
  private pulls: number[] = [];
  private pull = 0;
  private pulling = false;
  private committing = false;

  private readonly fb = sliceFeedback;
  private roundText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private strandText!: Phaser.GameObjects.Text;
  private hud!: Phaser.GameObjects.Container;
  private gfx!: Phaser.GameObjects.Graphics;
  private gradeLabel?: Phaser.GameObjects.Text;

  constructor() { super('noodle'); }

  init(data: { athleteId?: string; seed?: number; tournament?: TournamentCtx } = {}) {
    this.content = validateNoodleContent(rawNoodle);
    this.best = this.readBest();
    this.seed = data.seed ?? (Date.now() >>> 0);
    this.tournament = data.tournament;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? getActiveAthlete();
    this.fb.refreshPreferences();
    this.totalScore = 0;
    this.strandIndex = 0;
    this.pulls = [];
    this.pull = 0;
    this.pulling = false;
    this.committing = false;
    this.gradeLabel = undefined;
  }

  preload() {
    const shared = ['bg_clean', 'medal_gold', 'medal_silver', 'medal_bronze'];
    for (const key of shared) if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    preloadEventHeader(this, this.athleteId);
    loadFestivalArt(this, ['hub_thumb_slice']); // 임시 썸네일(정식 FOOD-M001 전)
  }

  create() {
    mountFestivalBackdrop(this, 'bg_clean');
    this.gfx = this.add.graphics().setDepth(D.strand);
    this.buildHud();
    this.bindInput();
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
      event: 'noodle', fb: this.fb,
      athleteId: () => this.athleteId, tournament: this.tournament, canPause: () => this.phase === 'playing',
    });
    const infoPanel = this.panel(x, 198, 656, 106, D.hud);
    this.roundText = this.label(57, 198, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 198, '', 39, D.hud + 1).setOrigin(1, 0.5);
    const promptPanel = this.panel(x, 285, 620, 52, D.hud);
    const prompt = this.label(x, 285, COPY.pull, 24, D.hud + 1, MENU_COLOR.primaryEdge);
    this.strandText = this.label(x, 352, '', 30, D.hud + 1, MENU_COLOR.secondary);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...controls, infoPanel, this.roundText, this.scoreText, promptPanel, prompt, this.strandText]).setDepth(D.hud);
  }

  private refreshHud() {
    this.roundText.setText(`${COPY.round} ${this.roundIndex + 1}/${this.content.rounds.count}`);
    this.scoreText.setText(`${COPY.score} ${this.totalScore.toLocaleString('ko-KR')}`);
    this.strandText.setText(`${COPY.strand} ${Math.min(this.strandIndex + 1, this.round.strands)}/${this.round.strands}`);
  }

  private startRound(index: number) {
    this.roundIndex = index;
    this.round = makeNoodleRound(this.content, this.seed, index);
    this.phase = 'playing';
    this.strandIndex = 0;
    this.pulls = [];
    this.beginStrand();
  }

  private beginStrand() {
    this.pull = 0;
    this.pulling = false;
    this.committing = false;
    this.refreshHud();
    this.draw();
  }

  // 임시 도형: 반죽(상단 타원) + 가닥(아래로 늘어나는 띠) + 목표선/한계선.
  private draw() {
    const x = this.content.world.width / 2;
    const g = this.gfx.clear();
    // 목표선(초록)·한계선(빨강)
    const targetY = Y0 + this.round.target * SPAN;
    const limitY = Y0 + this.round.breakpoint * SPAN;
    g.lineStyle(5, toInt(NOODLE_FEEDBACK.target), 0.95);
    g.beginPath(); g.moveTo(90, targetY); g.lineTo(630, targetY); g.strokePath();
    g.lineStyle(5, toInt(NOODLE_FEEDBACK.limit), 0.9);
    g.beginPath(); g.moveTo(120, limitY); g.lineTo(600, limitY); g.strokePath();
    // 이미 완성한 가닥들(왼쪽에 작게 쌓기)
    this.pulls.forEach((p, i) => {
      const broke = p > this.round.breakpoint;
      const sx = 150 + i * 60;
      g.lineStyle(14, toInt(broke ? NOODLE_FEEDBACK.limit : NOODLE_FEEDBACK.strand), broke ? 0.5 : 1);
      g.beginPath(); g.moveTo(sx, Y0); g.lineTo(sx, Y0 + Math.min(p, this.round.breakpoint) * SPAN); g.strokePath();
    });
    // 현재 가닥
    const endY = Y0 + this.pull * SPAN;
    const over = this.pull > this.round.breakpoint;
    g.lineStyle(26, toInt(over ? NOODLE_FEEDBACK.limit : NOODLE_FEEDBACK.strand), 1);
    g.beginPath(); g.moveTo(x, Y0); g.lineTo(x, endY); g.strokePath();
    // 반죽 덩이
    g.fillStyle(toInt(NOODLE_FEEDBACK.dough), 1).fillEllipse(x, Y0 - 20, 220, 120);
    g.lineStyle(5, toInt(NOODLE_FEEDBACK.doughEdge), 1).strokeEllipse(x, Y0 - 20, 220, 120);
    // 잡는 손잡이(현재 가닥 끝)
    if (!this.committing) g.fillStyle(toInt(over ? NOODLE_FEEDBACK.limit : NOODLE_FEEDBACK.doughEdge), 1).fillCircle(x, Math.max(Y0, endY), 22);
    // 라벨
    this.label(0, 0, '', 1, 0).destroy();
  }

  private bindInput() {
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (this.phase !== 'playing' || this.committing) return;
      if (this.fb.isSoundOn()) this.fb.unlock();
      this.pulling = true;
      this.pull = Math.max(0, (p.y - Y0) / SPAN);
      this.draw();
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (!this.pulling || this.committing || this.phase !== 'playing') return;
      this.pull = Math.max(0, (p.y - Y0) / SPAN);
      this.draw();
      if (this.pull > this.round.breakpoint) this.commit(); // 당기는 중 한계 초과 → 즉시 끊김
    });
    this.input.on('pointerup', () => {
      if (!this.pulling || this.committing || this.phase !== 'playing') return;
      this.commit();
    });
  }

  private commit() {
    if (this.committing) return;
    this.committing = true;
    this.pulling = false;
    const pull = this.pull;
    this.pulls.push(pull);
    const broke = pull > this.round.breakpoint;
    const cx = this.content.world.width / 2;
    const cy = Y0 + Math.min(pull, this.round.breakpoint) * SPAN + 48;
    if (broke) {
      this.flashGrade(COPY.broke, NOODLE_FEEDBACK.broke, cx, 392);
      this.fb.fire('slice_botch');
    } else {
      const near = Math.abs(pull - this.round.target) <= this.round.tolBand * 0.5;
      this.flashGrade(near ? COPY.perfect : COPY.short, near ? NOODLE_FEEDBACK.perfect : NOODLE_FEEDBACK.short, cx, Math.min(cy, 980));
      this.fb.fire(near ? 'slice_clean' : 'slice_ok');
    }
    this.draw();
    const delay = this.reduceMotion ? 300 : 520;
    this.time.delayedCall(delay, () => {
      this.strandIndex += 1;
      if (this.strandIndex >= this.round.strands) this.endRound();
      else this.beginStrand();
    });
  }

  private endRound() {
    this.phase = 'grading';
    const res = resolveNoodle(this.content, this.round, this.pulls, NEUTRAL_NOODLE_MODS);
    this.totalScore += res.score;
    this.refreshHud();
    const delay = this.reduceMotion ? 260 : 460;
    this.time.delayedCall(delay, () => {
      const next = this.roundIndex + 1;
      if (next >= this.content.rounds.count) this.showDone();
      else this.startRound(next);
    });
  }

  private showDone() {
    this.phase = 'done';
    this.hud.setVisible(false);
    this.gfx.clear();
    const newBest = this.totalScore > this.best;
    if (newBest) {
      this.best = this.totalScore;
      try { localStorage.setItem(BEST_KEY, String(this.best)); } catch { /* 유지 */ }
    }
    const { width, height } = this.content.world;
    const x = width / 2;
    const medal = noodleMedal(this.content, this.totalScore);
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, medal); return; }
    recordAthleteResults(this.athleteId, [{ event: 'noodle', score: this.totalScore, medal }]);
    const next = noodlePointsToNext(this.content, this.totalScore);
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
    this.action(x - 148, 1032, 272, 104, copy.back, depth, false, () => this.scene.start('game', { event: 'noodle' }));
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
    const panel = this.panel(x, height / 2, 600, 310, depth);
    const t1 = this.label(x, height / 2 - 76, COPY.title, 46, depth + 1);
    const t2 = this.label(x, height / 2 - 6, COPY.pull, 26, depth + 1, MENU_COLOR.secondary);
    const start = this.panel(x, height / 2 + 78, 290, 74, depth + 1, true);
    const startLabel = this.label(x, height / 2 + 78, menu.selection.start, 32, depth + 2, MENU_COLOR.white);
    const dismiss = () => {
      try { localStorage.setItem(ONBOARD_KEY, '1'); } catch { /* 무시 */ }
      document.body.classList.remove('game-overlay');
      zone.destroy(); panel.destroy(); t1.destroy(); t2.destroy(); start.destroy(); startLabel.destroy();
    };
    zone.once('pointerdown', (_p: Phaser.Input.Pointer, _x: number, _y: number, e: Phaser.Types.Input.EventData) => { e.stopPropagation(); dismiss(); });
  }

  private flashGrade(text: string, color: string, x: number, y: number) {
    this.gradeLabel?.destroy();
    const label = this.label(x, y, text, 44, D.fx + 2, color).setStroke(MENU_COLOR.paper, 9);
    this.gradeLabel = label;
    if (!this.reduceMotion) {
      label.setScale(0.7);
      this.tweens.add({ targets: label, scale: 1, duration: 150, ease: 'Back.easeOut' });
    }
    this.time.delayedCall(560, () => label.destroy());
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
