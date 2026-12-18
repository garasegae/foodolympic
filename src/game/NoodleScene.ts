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
import { loadFestivalArt, noodleFeedback } from './festivalEventArt';
import { showKitchenStamp } from './kitchenStamp';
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
const STRAND_LANES = [145, 207, 268, 452, 513, 575] as const;
const NOODLE_ART = ['noodle_dough', 'noodle_strand', 'noodle_handle', 'noodle_fx_perfect',
  'noodle_fx_good', 'noodle_fx_break', 'noodle_bundle', 'hub_thumb_noodle'];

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

  private readonly fb = noodleFeedback;
  private dough!: Phaser.GameObjects.Image;
  private liveStrand!: Phaser.GameObjects.Image;
  private brokenPiece!: Phaser.GameObjects.Image;
  private handle!: Phaser.GameObjects.Image;
  private priorStrands: Phaser.GameObjects.Image[] = [];
  private targetLabel!: Phaser.GameObjects.Text;
  private limitLabel!: Phaser.GameObjects.Text;
  private nextPullCue = 0;
  private nearLimit = false;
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
    this.priorStrands = [];
  }

  preload() {
    const shared = ['bg_clean', 'medal_gold', 'medal_silver', 'medal_bronze'];
    for (const key of shared) if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    preloadEventHeader(this, this.athleteId);
    loadFestivalArt(this, NOODLE_ART);
  }

  create() {
    mountFestivalBackdrop(this, 'bg_clean');
    const x = this.content.world.width / 2;
    this.gfx = this.add.graphics().setDepth(D.guide);
    this.liveStrand = this.add.image(x, Y0, 'noodle_strand').setOrigin(0.5, 0).setDepth(D.strand);
    this.brokenPiece = this.add.image(x, Y0, 'noodle_strand').setOrigin(0.5, 0).setDepth(D.strand);
    this.dough = this.add.image(x, Y0 - 46, 'noodle_dough').setDisplaySize(240, 142).setDepth(D.strand + 1);
    this.handle = this.add.image(x, Y0, 'noodle_handle').setDisplaySize(60, 49).setDepth(D.guide + 1);
    this.targetLabel = this.label(590, Y0, COPY.target, 23, D.guide + 1, MENU_COLOR.primaryEdge);
    this.limitLabel = this.label(590, Y0, COPY.limit, 23, D.guide + 1, NOODLE_FEEDBACK.broke);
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
    const strandPlate = this.add.graphics().fillStyle(toInt(MENU_COLOR.courtTint))
      .fillRoundedRect(x - 69, 173, 138, 50, 18);
    this.strandText = this.label(x, 198, '', 29, D.hud + 1, MENU_COLOR.primaryEdge);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...controls, infoPanel, this.roundText, this.scoreText,
      strandPlate, this.strandText, promptPanel, prompt]).setDepth(D.hud);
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
    this.priorStrands.forEach((s) => s.destroy());
    this.priorStrands = Array.from({ length: this.round.strands }, (_, i) =>
      this.add.image(STRAND_LANES[i], Y0, 'noodle_strand').setDepth(D.strand)
        .setOrigin(0.5, 0).setVisible(false));
    this.drawGuides();
    this.beginStrand();
  }

  private beginStrand() {
    this.pull = 0;
    this.pulling = false;
    this.committing = false;
    this.nextPullCue = 0;
    this.nearLimit = false;
    this.refreshHud();
    this.draw();
  }

  private drawGuides() {
    const g = this.gfx.clear();
    const targetY = Y0 + this.round.target * SPAN;
    const limitY = Y0 + this.round.breakpoint * SPAN;
    g.lineStyle(7, toInt(MENU_COLOR.white), 0.9).lineBetween(92, targetY, 542, targetY);
    g.lineStyle(3, toInt(NOODLE_FEEDBACK.target)).lineBetween(92, targetY, 542, targetY);
    for (let x = 92; x < 539; x += 26) {
      const end = Math.min(x + 14, 542);
      g.lineStyle(7, toInt(MENU_COLOR.white), 0.92).lineBetween(x, limitY, end, limitY);
      g.lineStyle(3, toInt(NOODLE_FEEDBACK.limit)).lineBetween(x, limitY, end, limitY);
    }
    g.fillStyle(toInt(MENU_COLOR.paper)).fillRoundedRect(547, targetY - 18, 86, 36, 15)
      .fillRoundedRect(547, limitY - 18, 86, 36, 15);
    this.targetLabel.setY(targetY);
    this.limitLabel.setY(limitY);
  }

  private draw() {
    const length = Math.min(this.pull, this.round.breakpoint) * SPAN;
    const broke = this.pull > this.round.breakpoint;
    const width = Phaser.Math.Linear(25, 10, length / (this.round.breakpoint * SPAN));
    this.liveStrand.setDisplaySize(width, Math.max(1, length * (broke ? 0.57 : 1))).setVisible(length > 0);
    this.brokenPiece.setY(Y0 + length * 0.64).setDisplaySize(width * 0.86, Math.max(1, length * 0.36))
      .setAlpha(0.8).setVisible(broke);
    this.handle.setY(Y0 + length).setDisplaySize(28 + width * 1.1, 30 + width * 0.65).setVisible(!this.committing);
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
      if (this.pull > this.round.breakpoint) {
        this.commit();
      } else if (!this.nearLimit && this.pull >= this.round.breakpoint * 0.92) {
        this.nearLimit = true;
        this.fb.fire('noodle_stretch');
      } else if (this.time.now >= this.nextPullCue) {
        this.fb.fire('noodle_pull');
        this.nextPullCue = this.time.now + 240;
      }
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
    const length = Math.min(pull, this.round.breakpoint) * SPAN;
    const filed = this.priorStrands[this.strandIndex];
    filed.setVisible(length > 0).setDisplaySize(12, Math.max(1, length * (broke ? 0.57 : 1)))
      .setAlpha(broke ? 0.62 : 1);
    const cy = Math.min(Math.max(Y0 + length + 52, 486), 1110);
    if (broke) {
      this.flashGrade(COPY.broke, NOODLE_FEEDBACK.broke, cx + 34, cy);
      showKitchenStamp(this, 'noodle_fx_break', cx - 118, cy, 72, D.fx, this.reduceMotion, 290);
      this.fb.fire('noodle_break');
    } else {
      const deviation = Math.abs(pull - this.round.target);
      const near = deviation <= this.round.tolBand * 0.5;
      const close = deviation <= this.round.tolBand;
      const text = near ? COPY.perfect : close ? COPY.good : pull > this.round.target ? COPY.long : COPY.short;
      const color = near ? NOODLE_FEEDBACK.perfect : close ? NOODLE_FEEDBACK.good : NOODLE_FEEDBACK.short;
      this.flashGrade(text, color, close ? cx + 34 : cx, cy);
      if (close) showKitchenStamp(this, near ? 'noodle_fx_perfect' : 'noodle_fx_good', cx - 117, cy,
        70, D.fx, this.reduceMotion, 290);
      this.fb.fire(near ? 'noodle_perfect' : 'noodle_stretch');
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
    this.fb.fire('noodle_round_clear');
    if (res.perfect) {
      showKitchenStamp(this, 'noodle_bundle', this.content.world.width / 2, 455, 112,
        D.fx, this.reduceMotion, this.reduceMotion ? 245 : 440);
    }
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
    for (const sprite of [this.dough, this.liveStrand, this.brokenPiece, this.handle,
      this.targetLabel, this.limitLabel, ...this.priorStrands]) sprite.setVisible(false);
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
    if (medal === 'none') this.add.image(x, 418, 'hub_thumb_noodle').setDisplaySize(144, 144).setDepth(depth + 1);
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
