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
import { mountKitchenBackdrop, type KitchenBackdrop } from './kitchenBackdrop';
import { CounterAthlete, preloadCounterAthlete } from './counterAthlete';
import { preloadShelfPlate, shelveItem, showCounterResult } from './counterResult';
import { loadFestivalArt, noodleFeedback } from './festivalEventArt';
import { showKitchenStamp } from './kitchenStamp';
import { EVENT_HEADER, preloadEventHeader, createEventHeaderControls } from './pause';
import rawNoodle from '../content/noodle-stretch.json';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { getActiveAthlete, recordAthleteResults } from '../meta/economy';

const BEST_KEY = 'foodolympic.noodle.best.v1';
const COUNTER_Y = 1018;       // 조리대 끝선
const ATHLETE_HEIGHT = 372;  // 원화 한 변의 표시 크기
const ONBOARD_KEY = 'foodolympic.noodle.onboarded.v1';
const D = { athlete: 2, dough: 10, strand: 14, guide: 18, fx: 60, hud: 100, done: 200 };
const COPY = menu.noodle;
const Y0 = 432; // 반죽 아래 기준점
const SPAN = 600; // 길이 1.0 = 600px
const STRAND_LANES = [500, 530, 560, 590, 620, 650] as const; // 다 뽑은 면을 건조대 오른쪽에 건다
const RACK = { left: 236, right: 676, y: Y0 - 12, bar: 18, post: 16 } as const;
const DANGER_FRAC = 0.78; // 이 비율부터 긴장 연출(흔들림·붉은기) — 한계선 자체는 숨김
const NOODLE_ART = ['noodle_dough', 'noodle_strand', 'noodle_handle', 'noodle_fx_perfect',
  'noodle_fx_good', 'noodle_fx_break', 'noodle_bundle', 'hub_thumb_noodle'];

type Phase = 'playing' | 'grading' | 'done';

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/** 반죽을 꾹 눌러 늘이되 숨은 한계선 넘기 직전에 뗀다. 배짱 홀드릴리스(종목 10, D-036). */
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
  private made: { length: number; broke: boolean }[][] = []; // 라운드마다 뽑은 면(결과 진열용)
  private rack!: Phaser.GameObjects.Graphics;
  private kitchen!: KitchenBackdrop;
  private athlete!: CounterAthlete;

  private strandIndex = 0;
  private pulls: number[] = [];
  private pull = 0; // 현재 가닥의 늘인 길이(정규화)
  private pulling = false;
  private committing = false;
  private danger = false;

  private readonly fb = noodleFeedback;
  private dough!: Phaser.GameObjects.Image;
  private liveStrand!: Phaser.GameObjects.Image;
  private brokenPiece!: Phaser.GameObjects.Image;
  private handle!: Phaser.GameObjects.Image;
  private priorStrands: Phaser.GameObjects.Image[] = [];
  private nextPullCue = 0;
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
    this.made = [];
    this.totalScore = 0;
    this.strandIndex = 0;
    this.pulls = [];
    this.pull = 0;
    this.pulling = false;
    this.committing = false;
    this.danger = false;
    this.gradeLabel = undefined;
    this.priorStrands = [];
  }

  preload() {
    const shared = ['bg_clean', 'medal_gold', 'medal_silver', 'medal_bronze'];
    for (const key of shared) if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    preloadEventHeader(this, this.athleteId);
    preloadCounterAthlete(this, this.athleteId);
    preloadShelfPlate(this);
    loadFestivalArt(this, NOODLE_ART);
  }

  create() {
    this.kitchen = mountKitchenBackdrop(this, 'bg_clean', COUNTER_Y);
    this.athlete = new CounterAthlete(this, this.athleteId, {
      edgeY: COUNTER_Y, height: ATHLETE_HEIGHT, depth: D.athlete, reduceMotion: this.reduceMotion,
    });
    const x = this.content.world.width / 2;
    this.rack = this.add.graphics().setDepth(D.dough);
    this.drawRack();
    this.gfx = this.add.graphics().setDepth(D.guide);
    this.liveStrand = this.add.image(x, Y0, 'noodle_strand').setOrigin(0.5, 0).setDepth(D.strand);
    this.brokenPiece = this.add.image(x, Y0, 'noodle_strand').setOrigin(0.5, 0).setDepth(D.strand);
    this.dough = this.add.image(x, Y0 - 46, 'noodle_dough').setDisplaySize(240, 142).setDepth(D.strand + 1);
    this.handle = this.add.image(x, Y0, 'noodle_handle').setDisplaySize(60, 49).setDepth(D.guide + 1);
    this.buildHud();
    this.bindInput();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => document.body.classList.remove('game-overlay'));
    this.maybeOnboard();
    this.startRound(0);
  }

  /** 조리대 위에 선 건조대. 반죽 그릇을 받치고 다 뽑은 면을 건다. */
  private drawRack() {
    const { left, right, y, bar, post } = RACK;
    const foot = COUNTER_Y + 44;
    const g = this.rack;
    for (const x of [left, right]) {
      g.fillStyle(toInt(MENU_COLOR.shadow), 0.22).fillEllipse(x, foot + 4, 92, 20);
      g.fillStyle(toInt(MENU_COLOR.woodEdge)).fillRoundedRect(x - post / 2 - 3, y - 3, post + 6, foot - y, 6)
        .fillRoundedRect(x - 40, foot - 14, 80, 18, 8);
      g.fillStyle(toInt(MENU_COLOR.wood)).fillRoundedRect(x - post / 2, y, post, foot - y - 4, 5)
        .fillRoundedRect(x - 37, foot - 11, 74, 12, 6);
      g.fillStyle(toInt(MENU_COLOR.woodLight), 0.8).fillRect(x - post / 2 + 3, y + 6, 4, foot - y - 24);
    }
    g.fillStyle(toInt(MENU_COLOR.woodEdge)).fillRoundedRect(left - 24, y - 3, right - left + 36, bar + 6, 11);
    g.fillStyle(toInt(MENU_COLOR.wood)).fillRoundedRect(left - 21, y, right - left + 30, bar, 9);
    g.fillStyle(toInt(MENU_COLOR.woodLight), 0.8).fillRoundedRect(left - 14, y + 3, right - left + 16, 5, 2);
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
      badge: false,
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
    this.made[index] = [];
    this.priorStrands.forEach((s) => s.destroy());
    this.priorStrands = Array.from({ length: this.round.strands }, (_, i) =>
      this.add.image(STRAND_LANES[i], Y0, 'noodle_strand').setDepth(D.strand)
        .setOrigin(0.5, 0).setVisible(false));
    this.beginStrand();
  }

  private beginStrand() {
    this.pull = 0;
    this.pulling = false;
    this.committing = false;
    this.danger = false;
    this.nextPullCue = 0;
    this.liveStrand.clearTint();
    this.refreshHud();
    this.draw();
  }

  /** 홀드 중 시간에 따라 늘어남(점점 저항 → 한계 근처에서 느려지며 긴장). */
  update(_time: number, delta: number) {
    if (!this.pulling || this.committing || this.phase !== 'playing') return;
    const bp = this.round.breakpoint;
    const resistance = 1 - 0.5 * clamp01(this.pull / bp); // 한계 근처일수록 느리게(저항↑)
    this.pull += this.round.stretchRate * resistance * (delta / 1000);
    const frac = this.pull / bp;
    if (!this.danger && frac >= DANGER_FRAC) {
      this.danger = true;
      this.athlete.setMood('sad');
      this.fb.fire('noodle_stretch');
    } else if (this.time.now >= this.nextPullCue) {
      this.fb.fire('noodle_pull');
      this.nextPullCue = this.time.now + 240;
    }
    if (this.pull > bp) { this.draw(); this.commit(); return; } // 한계 초과 → 즉시 끊김
    this.draw();
  }

  private draw() {
    const bp = this.round.breakpoint;
    const broke = this.pull > bp;
    const capped = Math.min(this.pull, bp);
    const length = capped * SPAN;
    const frac = capped / bp;
    const cx = this.content.world.width / 2;
    const shake = this.danger && !broke && !this.reduceMotion
      ? Math.sin(this.time.now / 26) * (clamp01((frac - DANGER_FRAC) / (1 - DANGER_FRAC)) * 7) : 0;
    const width = Phaser.Math.Linear(25, 10, frac);
    if (this.danger && !broke) this.liveStrand.setTint(0xffb0a0); else this.liveStrand.clearTint();
    this.liveStrand.setX(cx + shake).setDisplaySize(width, Math.max(1, length * (broke ? 0.57 : 1))).setVisible(length > 0);
    this.brokenPiece.setX(cx + shake).setY(Y0 + length * 0.64).setDisplaySize(width * 0.86, Math.max(1, length * 0.36))
      .setAlpha(0.8).setVisible(broke);
    this.handle.setX(cx + shake).setY(Y0 + length).setDisplaySize(28 + width * 1.1, 30 + width * 0.65).setVisible(!this.committing);
  }

  private bindInput() {
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (this.phase !== 'playing' || this.committing) return;
      if (this.fb.isSoundOn()) this.fb.unlock();
      void p;
      this.pulling = true;
      this.pull = 0;
      this.danger = false;
      this.nextPullCue = 0;
      this.draw();
    });
    const release = () => {
      if (!this.pulling || this.committing || this.phase !== 'playing') return;
      this.commit();
    };
    this.input.on('pointerup', release);
    this.input.on('pointerupoutside', release);
  }

  private commit() {
    if (this.committing) return;
    this.committing = true;
    this.pulling = false;
    this.liveStrand.clearTint();
    const pull = this.pull;
    this.pulls.push(pull);
    const bp = this.round.breakpoint;
    const broke = pull > bp;
    const cx = this.content.world.width / 2;
    const length = Math.min(pull, bp) * SPAN;
    this.made[this.roundIndex].push({ length: length * (broke ? 0.57 : 1), broke });
    this.athlete.setMood('focus');
    this.athlete.react(broke ? 'sad' : pull / bp >= this.content.scoring.boldFrac ? 'happy' : 'focus', 560);
    const filed = this.priorStrands[this.strandIndex];
    filed.setVisible(length > 0).setDisplaySize(12, Math.max(1, length * (broke ? 0.57 : 1)))
      .setAlpha(broke ? 0.62 : 1);
    const cy = Math.min(Math.max(Y0 + length + 52, 486), 1110);
    if (broke) {
      this.flashGrade(COPY.broke, NOODLE_FEEDBACK.broke, cx + 34, cy);
      showKitchenStamp(this, 'noodle_fx_break', cx - 118, cy, 72, D.fx, this.reduceMotion, 290);
      this.fb.fire('noodle_break');
    } else {
      const closeness = pull / bp;
      const bold = closeness >= this.content.scoring.boldFrac;
      const good = closeness >= 0.62;
      const text = bold ? COPY.perfect : good ? COPY.good : COPY.short;
      const color = bold ? NOODLE_FEEDBACK.perfect : good ? NOODLE_FEEDBACK.good : NOODLE_FEEDBACK.short;
      this.flashGrade(text, color, good ? cx + 34 : cx, cy);
      if (good) showKitchenStamp(this, bold ? 'noodle_fx_perfect' : 'noodle_fx_good', cx - 117, cy,
        70, D.fx, this.reduceMotion, 290);
      this.fb.fire(bold ? 'noodle_perfect' : 'noodle_stretch');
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
    for (const sprite of [this.rack, this.dough, this.liveStrand, this.brokenPiece, this.handle,
      ...this.priorStrands]) sprite.setVisible(false);
    const newBest = this.totalScore > this.best;
    if (newBest) {
      this.best = this.totalScore;
      try { localStorage.setItem(BEST_KEY, String(this.best)); } catch { /* 유지 */ }
    }
    const medal = noodleMedal(this.content, this.totalScore);
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, medal); return; }
    recordAthleteResults(this.athleteId, [{ event: 'noodle', score: this.totalScore, medal }]);
    const next = noodlePointsToNext(this.content, this.totalScore);
    showCounterResult(this, {
      event: 'noodle', copy: COPY, athleteId: this.athleteId, athlete: this.athlete, kitchen: this.kitchen,
      score: this.totalScore, best: this.best, newBest, medal, next,
      thumb: { key: 'hub_thumb_noodle', width: 184, height: 184 },
      depth: D.done, fb: this.fb,
    });
    this.made.forEach((made, i) => this.shelve(made, i));
  }

  /** 라운드마다 뽑은 면을 작은 건조대에 실제 길이대로 걸어 올린다. */
  private shelve(strands: { length: number; broke: boolean }[], index: number) {
    const slot = { event: 'noodle', index, count: this.content.rounds.count, depth: D.done + 2, reduceMotion: this.reduceMotion, shadow: 104 };
    const [half, tall] = [178, 600];
    shelveItem(this, slot, { width: 420, height: tall + 60, below: 10, scale: 0.29 }, ({ ctx, draw }) => {
      const beam = (x: number, y: number, w: number, h: number) => {
        ctx.fillStyle = MENU_COLOR.woodEdge;
        ctx.beginPath(); ctx.roundRect(x - 6, y - 6, w + 12, h + 12, 12); ctx.fill();
        ctx.fillStyle = MENU_COLOR.wood;
        ctx.beginPath(); ctx.roundRect(x, y, w, h, 8); ctx.fill();
      };
      for (const side of [-1, 1]) {
        beam(side * half - 9, -tall, 18, tall - 12);
        beam(side * half - 26, -20, 52, 14);
      }
      strands.forEach(({ length, broke }, i) => {
        const x = (i - (strands.length - 1) / 2) * Math.min(56, 290 / Math.max(1, strands.length - 1));
        if (length > 1) draw('noodle_strand', x, -tall + 10, 24, length, { up: 0, alpha: broke ? 0.62 : 1 });
      });
      beam(-half - 22, -tall, half * 2 + 44, 24);
    });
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
}
