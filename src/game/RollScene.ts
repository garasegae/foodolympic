import Phaser from 'phaser';
import {
  validateRollContent,
  makeRollRound,
  resolveRoll,
  cumulativeAngle,
  resampleAngles,
  rollMedal,
  rollPointsToNext,
  NEUTRAL_ROLL_MODS,
  type RollContent,
  type RollRound,
  type Vec,
} from '../engine/roll';
import { MENU_COLOR, ROLL_FEEDBACK } from './palette';
import { FONT, TEX, toInt } from './art';
import { burgerFeedback } from './burgerArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { loadFestivalArt, rollFeedback } from './festivalEventArt';
import { showKitchenStamp } from './kitchenStamp';
import { bindMenuPress } from './menuPress';
import { EVENT_HEADER, preloadEventHeader, createEventHeaderControls } from './pause';
import rawRoll from '../content/roll-up.json';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { getActiveAthlete, recordAthleteResults } from '../meta/economy';

const BEST_KEY = 'foodolympic.roll.best.v1';
const ONBOARD_KEY = 'foodolympic.roll.onboarded.v1';
const D = { mat: 10, roll: 14, dial: 18, fx: 60, hud: 100, done: 200 };
const COPY = menu.roll;
const CENTER: Vec = [360, 792];
const RADIUS = 250;
const TWO_PI = Math.PI * 2;
const ROLL_ART = ['roll_mat', 'roll_roll_early', 'roll_roll', 'roll_guide',
  'roll_fx_perfect', 'roll_fx_good', 'roll_fx_burst', 'hub_thumb_roll'] as const;

type Phase = 'playing' | 'grading' | 'done';

/** 김발을 손가락으로 돌려(원 제스처) 균일하게 말기. 회전량·균일성으로 판정(종목 8, D-035). */
export class RollScene extends Phaser.Scene {
  private content!: RollContent;
  private best = 0;
  private seed = 0;
  private reduceMotion = false;
  private phase: Phase = 'playing';
  private roundIndex = 0;
  private round!: RollRound;
  private totalScore = 0;
  private athleteId = 'gimbap';
  private tournament?: TournamentCtx;

  private points: Vec[] = [];
  private spinning = false;
  private liveNet = 0; // 라이브 누적각(표시용)
  private prevAngle = 0;

  private readonly fb = rollFeedback;
  private mat!: Phaser.GameObjects.Image;
  private roll!: Phaser.GameObjects.Image;
  private guide!: Phaser.GameObjects.Image;
  private turnPlate!: Phaser.GameObjects.Graphics;
  private nextSpinCue = 0;
  private roundText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private turnsText!: Phaser.GameObjects.Text;
  private hud!: Phaser.GameObjects.Container;
  private dial!: Phaser.GameObjects.Graphics;
  private gradeLabel?: Phaser.GameObjects.Text;

  constructor() { super('roll'); }

  init(data: { athleteId?: string; seed?: number; tournament?: TournamentCtx } = {}) {
    this.content = validateRollContent(rawRoll);
    this.best = this.readBest();
    this.seed = data.seed ?? (Date.now() >>> 0);
    this.tournament = data.tournament;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? getActiveAthlete();
    this.fb.refreshPreferences();
    this.totalScore = 0;
    this.points = [];
    this.spinning = false;
    this.liveNet = 0;
    this.gradeLabel = undefined;
  }

  preload() {
    const shared = ['bg_clean', 'medal_gold', 'medal_silver', 'medal_bronze'];
    for (const key of shared) if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    preloadEventHeader(this, this.athleteId);
    loadFestivalArt(this, ROLL_ART);
  }

  create() {
    mountFestivalBackdrop(this, 'bg_clean');
    const [x, y] = CENTER;
    this.mat = this.add.image(x, y, 'roll_mat').setDisplaySize(584, 568).setDepth(D.mat);
    this.roll = this.add.image(x, y, 'roll_roll_early').setDepth(D.roll);
    this.guide = this.add.image(x, y, 'roll_guide').setDisplaySize(542, 542).setDepth(D.dial);
    this.dial = this.add.graphics().setDepth(D.dial + 1);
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
      event: 'roll', fb: this.fb,
      athleteId: () => this.athleteId, tournament: this.tournament, canPause: () => this.phase === 'playing',
    });
    const infoPanel = this.panel(x, 198, 656, 106, D.hud);
    this.roundText = this.label(57, 198, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 198, '', 39, D.hud + 1).setOrigin(1, 0.5);
    const promptPanel = this.panel(x, 285, 584, 52, D.hud);
    const prompt = this.label(x, 285, COPY.spin, 27, D.hud + 1, MENU_COLOR.primaryEdge);
    const turnsY = CENTER[1] + RADIUS + 56;
    this.turnPlate = this.panel(x, turnsY, 320, 66, D.dial + 1);
    this.turnsText = this.label(x, turnsY, '', 37, D.dial + 2, MENU_COLOR.primaryEdge);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...controls, infoPanel, this.roundText, this.scoreText, promptPanel, prompt]).setDepth(D.hud);
  }

  private refreshHud() {
    this.roundText.setText(`${COPY.round} ${this.roundIndex + 1}/${this.content.rounds.count}`);
    this.scoreText.setText(`${COPY.score} ${this.totalScore.toLocaleString('ko-KR')}`);
  }

  private startRound(index: number) {
    this.roundIndex = index;
    this.round = makeRollRound(this.content, this.seed, index);
    this.phase = 'playing';
    this.roll.setVisible(true);
    this.points = [];
    this.spinning = false;
    this.liveNet = 0;
    this.nextSpinCue = 0;
    this.refreshHud();
    this.drawDial();
  }

  private drawDial() {
    const total = Math.abs(this.liveNet);
    const frac = Math.min(1, total / this.round.targetRotation);
    const key = frac >= 0.5 ? 'roll_roll' : 'roll_roll_early';
    if (this.roll.texture.key !== key) this.roll.setTexture(key);
    const size = 210 + 222 * frac;
    this.roll.setDisplaySize(size, size).setRotation(this.reduceMotion ? 0 : this.liveNet);
    const g = this.dial.clear();
    if (frac > 0) {
      g.lineStyle(13, toInt(MENU_COLOR.primaryEdge), 0.9);
      g.beginPath();
      const start = -Math.PI / 2;
      const direction = this.liveNet < 0 ? -1 : 1;
      g.arc(CENTER[0], CENTER[1], RADIUS, start, start + direction * TWO_PI * frac, direction < 0);
      g.strokePath();
    }
    this.turnsText.setText(`${COPY.turns} ${(total / TWO_PI).toFixed(1)} / ${this.round.targetTurns.toFixed(1)}`);
  }

  private bindInput() {
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (this.phase !== 'playing') return;
      if (this.fb.isSoundOn()) this.fb.unlock();
      this.spinning = true;
      this.points = [[p.x, p.y]];
      this.prevAngle = Math.atan2(p.y - CENTER[1], p.x - CENTER[0]);
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (!this.spinning || this.phase !== 'playing') return;
      this.points.push([p.x, p.y]);
      const a = Math.atan2(p.y - CENTER[1], p.x - CENTER[0]);
      let d = a - this.prevAngle;
      while (d > Math.PI) d -= TWO_PI;
      while (d < -Math.PI) d += TWO_PI;
      const previousTurn = Math.floor(Math.abs(this.liveNet) / TWO_PI);
      this.liveNet += d;
      const turn = Math.floor(Math.abs(this.liveNet) / TWO_PI);
      this.prevAngle = a;
      this.drawDial();
      if (turn > previousTurn) {
        this.fb.fire('roll_wind');
      } else if (Math.abs(d) > 0.02 && this.time.now >= this.nextSpinCue) {
        this.fb.fire('roll_spin');
        this.nextSpinCue = this.time.now + 275;
      }
    });
    this.input.on('pointerup', () => {
      if (!this.spinning || this.phase !== 'playing') return;
      this.spinning = false;
      this.evaluate();
    });
  }

  private evaluate() {
    this.phase = 'grading';
    const angles = resampleAngles(cumulativeAngle(this.points, CENTER), this.content.sampleCount);
    const res = resolveRoll(this.content, this.round, angles, NEUTRAL_ROLL_MODS);
    this.totalScore += res.score;
    const cx = CENTER[0] + 36;
    const cy = 426;
    const burst = res.bursts > 0;
    const success = res.completed && !burst;
    const stamp = res.perfect ? 'roll_fx_perfect' : success ? 'roll_fx_good' : burst ? 'roll_fx_burst' : 'roll_roll_early';
    const text = res.perfect ? COPY.perfect : success ? COPY.good : burst ? COPY.burst : COPY.partial;
    const color = res.perfect ? ROLL_FEEDBACK.perfect : success ? ROLL_FEEDBACK.good : ROLL_FEEDBACK.partial;
    showKitchenStamp(this, stamp, 174, cy + 14, 86, D.fx + 1, this.reduceMotion, this.reduceMotion ? 410 : 700);
    this.flashGrade(text, color, cx, cy);
    this.floatScore(res.score, cx, cy + 53);
    if (res.perfect) this.fb.fire('roll_perfect');
    else if (burst) this.fb.fire('roll_burst');
    else if (success) this.fb.fire('roll_wind');
    if (success) {
      this.roll.setVisible(false);
      const cuts = this.add.container(CENTER[0], CENTER[1], [
        this.add.image(-64, 27, 'roll_roll').setDisplaySize(224, 224),
        this.add.image(75, -40, 'roll_roll').setDisplaySize(224, 224),
      ]).setDepth(D.roll);
      this.time.delayedCall(this.reduceMotion ? 410 : 740, () => cuts.destroy());
    }
    this.refreshHud();
    const delay = this.reduceMotion ? 420 : 760;
    if (success) this.time.delayedCall(285, () => this.fb.fire('roll_round_clear'));
    this.time.delayedCall(delay, () => {
      const next = this.roundIndex + 1;
      if (next >= this.content.rounds.count) this.showDone();
      else this.startRound(next);
    });
  }

  private showDone() {
    this.phase = 'done';
    this.hud.setVisible(false);
    this.dial.clear();
    this.mat.setVisible(false);
    this.roll.setVisible(false);
    this.guide.setVisible(false);
    this.turnPlate.setVisible(false);
    this.turnsText.setVisible(false);
    const newBest = this.totalScore > this.best;
    if (newBest) {
      this.best = this.totalScore;
      try { localStorage.setItem(BEST_KEY, String(this.best)); } catch { /* 유지 */ }
    }
    const { width, height } = this.content.world;
    const x = width / 2;
    const medal = rollMedal(this.content, this.totalScore);
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, medal); return; }
    recordAthleteResults(this.athleteId, [{ event: 'roll', score: this.totalScore, medal }]);
    const next = rollPointsToNext(this.content, this.totalScore);
    const depth = D.done + 2;
    const copy = menu.result;
    document.body.classList.add('game-overlay');
    this.add.zone(x, height / 2, width, height).setDepth(D.done).setInteractive();
    this.panel(x, 640, 648, 948, D.done + 1);
    this.label(x, 242, copy.title, 58, depth);
    this.label(x, 303, COPY.title, 32, depth, MENU_COLOR.secondary);
    this.add.circle(x, 418, 87, toInt(MENU_COLOR.courtTint)).setDepth(depth);
    if (medal === 'none') this.add.image(x, 418, 'hub_thumb_roll').setDisplaySize(144, 144).setDepth(depth + 1);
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
    this.action(x - 148, 1032, 272, 104, copy.back, depth, false, () => this.scene.start('game', { event: 'roll' }));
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
    const t2 = this.label(x, height / 2, COPY.spin, 29, depth + 1, MENU_COLOR.secondary);
    const start = this.panel(x, height / 2 + 74, 290, 74, depth + 1, true);
    const startLabel = this.label(x, height / 2 + 74, menu.selection.start, 32, depth + 2, MENU_COLOR.white);
    const dismiss = () => {
      try { localStorage.setItem(ONBOARD_KEY, '1'); } catch { /* 무시 */ }
      document.body.classList.remove('game-overlay');
      zone.destroy(); panel.destroy(); t1.destroy(); t2.destroy(); start.destroy(); startLabel.destroy();
    };
    zone.once('pointerdown', (_p: Phaser.Input.Pointer, _x: number, _y: number, e: Phaser.Types.Input.EventData) => { e.stopPropagation(); dismiss(); });
  }

  private flashGrade(text: string, color: string, x: number, y: number) {
    this.gradeLabel?.destroy();
    const label = this.label(x, y, text, 48, D.fx + 2, color).setStroke(MENU_COLOR.paper, 9);
    this.gradeLabel = label;
    if (!this.reduceMotion) {
      label.setScale(0.7);
      this.tweens.add({ targets: label, scale: 1, duration: 150, ease: 'Back.easeOut' });
    }
    this.time.delayedCall(680, () => label.destroy());
  }

  private floatScore(score: number, x: number, y: number) {
    const sign = score < 0 ? '' : '+';
    const t = this.label(x, y, `${sign}${score.toLocaleString('ko-KR')}`, 34, D.fx, score <= 0 ? ROLL_FEEDBACK.partial : MENU_COLOR.ink).setStroke(MENU_COLOR.paper, 8);
    if (this.reduceMotion) this.time.delayedCall(420, () => t.destroy());
    else this.tweens.add({ targets: t, y: y - 46, alpha: 0, duration: 560, ease: 'Quad.easeIn', onComplete: () => t.destroy() });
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
