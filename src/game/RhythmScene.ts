import Phaser from 'phaser';
import {
  validateRhythmContent, makeRhythmRound, startRhythmRun, tapRhythm, sweepRhythm, rhythmMedal, rhythmPointsToNext, BEAT_LANES,
  type BeatLane, type RhythmContent, type RhythmRound, type RhythmRun,
} from '../engine/rhythm';
import { MENU_COLOR, RHYTHM_FEEDBACK } from './palette';
import { TEX, toInt } from './art';
import { applyFestivalPivot, loadFestivalArt, rhythmFeedback } from './festivalEventArt';
import { mountKitchenBackdrop, type KitchenBackdrop } from './kitchenBackdrop';
import { CounterAthlete, preloadCounterAthlete } from './counterAthlete';
import { preloadShelfPlate, shelveItem, showCounterResult } from './counterResult';
import { attachPlayClock, type PlayClock } from './playClock';
import { preloadEventHeader } from './pause';
import { preloadShelfArt } from './shelfArt';
import { preloadTrialArt } from './trialArt';
import { StageHud, preloadStageShared, readBestScore, stageLabel, writeBestScore } from './eventStage';
import { RHYTHM_MUSIC, RhythmPlayer, scoreRound } from './rhythmMusic';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { getActiveAthlete, recordAthleteResults } from '../meta/economy';
import { JUICE } from './juice';
import rawRhythm from '../content/rhythm-pound.json';
import menu from '../content/menu.json';

const BEST_KEY = 'foodolympic.rhythm.best.v1';
const COPY = menu.rhythm;
const COUNTER_Y = 1018;
const CENTER = 360;
const D = { athlete: 2, tap: 3, board: 8, grid: 9, mortar: 12, socket: 13, link: 15, note: 16, mallet: 20, pad: 30, fx: 60, done: 200 };
const LANE_X: Record<BeatLane, number> = { kung: 308, deok: 412 };
const BOARD = { x: 361, y: 286, w: 250, h: 712 } as const;
const TOP_Y = 330;            // 떡이 나타나는 높이
const HIT_Y = 936;            // 떡이 절구에 닿는 높이
const NOTE = 94;
const MORTAR = { y: 978, w: 300, h: 284 } as const;
const PAD = { x: { kung: 108, deok: 612 }, y: 1136, w: 184, h: 132 } as const;
const MALLET = { w: 139, h: 286, rest: { x: 186, y: 960, angle: -5 }, hit: { x: 74, y: 946, angle: 90 } } as const;
const JUDGE = { x: 600, y: 800 } as const;
const TAP_TOP = 290;          // 이 아래 화면 절반 전체가 버튼
const MAX_EVENT_LAG = 0.05;   // 누른 순간과 마지막 프레임의 시차 보정 한도(초)
const NOTE_TEX: Record<BeatLane, string> = { kung: 'rhythm_note', deok: 'rhythm_deok' };
const KEYS: Record<string, BeatLane> = { ArrowLeft: 'kung', KeyF: 'kung', ArrowRight: 'deok', KeyJ: 'deok' };
// 결과 접시에 쌓는 삼색 찹쌀떡. 아래 줄부터, 맞닿은 떡끼리 색이 겹치지 않게 둔다.
const CAKE_ROWS = [
  ['cake_white', 'cake_pink', 'cake_green', 'cake_white'],
  ['cake_green', 'cake_white', 'cake_pink'],
  ['cake_pink'],
] as const;
const CAKES = CAKE_ROWS.flat().length;
const CAKE = { w: 126, h: 98, gapX: 86, rise: 58, baseY: -14 };

/** 장단에 맞춰 왼손으로 떡을 치고(쿵) 오른손으로 뒤집는다(덕). 판정은 엔진이 한다(D-049). */
export class RhythmScene extends Phaser.Scene {
  private content!: RhythmContent;
  private round!: RhythmRound;
  private run!: RhythmRun;
  private best = 0;
  private seed = 0;
  private reduceMotion = false;
  private phase: 'playing' | 'rounddone' | 'done' = 'playing';
  private athleteId = 'gimbap';
  private tournament?: TournamentCtx;
  private made: number[] = [];  // 라운드마다 친 떡의 비율(결과 진열용)
  private judged = 0;
  private flawed = false;
  private playClock!: PlayClock;
  private roundStartMs = 0;
  private beat = -1;            // 라운드 시작부터 센 박
  private music!: RhythmPlayer;
  private kitchen!: KitchenBackdrop;
  private athlete!: CounterAthlete;
  private hud!: StageHud;
  private notes: Phaser.GameObjects.Container[] = [];
  private grid!: Phaser.GameObjects.Graphics;
  private links!: Phaser.GameObjects.Graphics;
  private sockets!: Record<BeatLane, Phaser.GameObjects.Graphics>;
  private pads!: Record<BeatLane, Phaser.GameObjects.Container>;
  private mortar!: Phaser.GameObjects.Image;
  private dough!: Phaser.GameObjects.Image;
  private mallet!: Phaser.GameObjects.Image;
  private malletTimer?: Phaser.Time.TimerEvent;
  private count?: Phaser.GameObjects.Text;

  constructor() { super('rhythm'); }

  init(data: { athleteId?: string; seed?: number; tournament?: TournamentCtx } = {}) {
    this.content = validateRhythmContent(rawRhythm);
    this.best = readBestScore(BEST_KEY);
    this.seed = data.seed ?? (Date.now() >>> 0); // 씬 시드(렌더 입력 — 엔진 밖). 대회는 고정 시드 주입.
    this.tournament = data.tournament;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? getActiveAthlete();
    rhythmFeedback.refreshPreferences();
    this.phase = 'playing';
    this.made = [];
    this.judged = 0;
    this.flawed = false;
    this.notes = [];
    this.malletTimer = undefined;
    this.count = undefined;
  }

  preload() {
    preloadStageShared(this);
    if (!this.textures.exists('fx_spark_01')) this.load.image('fx_spark_01', TEX.fx_spark_01);
    preloadEventHeader(this, this.athleteId);
    preloadCounterAthlete(this, this.athleteId);
    preloadShelfPlate(this);
    preloadShelfArt(this, 'cake_');
    loadFestivalArt(this, ['rhythm_hitring', 'rhythm_mallet', 'rhythm_note', 'rhythm_fx_pound', 'hub_thumb_rhythm']);
    preloadTrialArt(this, 'rhythm_');
  }

  create() {
    if (this.input.manager.pointersTotal < 3) this.input.addPointer(3 - this.input.manager.pointersTotal); // 두 손을 함께 쓴다
    this.playClock = attachPlayClock(this);
    this.music = new RhythmPlayer(rhythmFeedback, RHYTHM_MUSIC);
    if (rhythmFeedback.isSoundOn()) rhythmFeedback.unlock();
    this.kitchen = mountKitchenBackdrop(this, 'bg_clean', COUNTER_Y);
    this.athlete = new CounterAthlete(this, this.athleteId, {
      edgeY: COUNTER_Y, height: 330, depth: D.athlete, reduceMotion: this.reduceMotion,
    });
    this.add.image(BOARD.x, BOARD.y, 'rhythm_board').setOrigin(0.5, 0).setDisplaySize(BOARD.w, BOARD.h).setDepth(D.board);
    this.grid = this.add.graphics().setDepth(D.grid);
    this.links = this.add.graphics().setDepth(D.link);
    this.add.ellipse(CENTER, MORTAR.y + MORTAR.h * 0.46, MORTAR.w, 40, toInt(MENU_COLOR.shadow), 0.26).setDepth(D.board - 1);
    this.mortar = this.add.image(CENTER, MORTAR.y, 'rhythm_hitring').setDisplaySize(MORTAR.w, MORTAR.h).setDepth(D.mortar);
    this.dough = this.add.image(CENTER, HIT_Y, 'shelf_cake_white').setDisplaySize(118, 92).setDepth(D.socket + 1).setVisible(false);
    this.sockets = { kung: this.buildSocket('kung'), deok: this.buildSocket('deok') };
    this.mallet = applyFestivalPivot(this.add.image(MALLET.rest.x, MALLET.rest.y, 'rhythm_mallet'), 'rhythm_mallet')
      .setDisplaySize(MALLET.w, MALLET.h).setAngle(MALLET.rest.angle).setDepth(D.mallet);
    this.pads = { kung: this.buildPad('kung'), deok: this.buildPad('deok') };
    this.hud = new StageHud(this, {
      event: 'rhythm', copy: COPY, rounds: this.content.rounds.count, fb: rhythmFeedback, athleteId: this.athleteId,
      canPause: () => this.phase === 'playing', tournament: this.tournament,
    });
    this.bindInput();
    this.run = startRhythmRun(makeRhythmRound(this.content, this.seed, 0));
    this.startRound(0);
  }

  private bindInput() {
    const { width, height } = this.scale;
    for (const lane of BEAT_LANES) {
      this.add.zone(lane === 'kung' ? width / 4 : width * 0.75, (TAP_TOP + height) / 2, width / 2, height - TAP_TOP).setDepth(D.tap)
        .setInteractive().on('pointerdown', (p: Phaser.Input.Pointer) => this.tap(lane, p.event?.timeStamp));
    }
    // 화면 비율 때문에 생긴 바깥 여백에서도 엄지가 먹히게 한다
    const surface = this.game.canvas.parentElement;
    const outside = (e: PointerEvent) => {
      if (!this.scene.isActive() || e.target !== surface || e.button !== 0) return;
      this.tap(e.clientX < window.innerWidth / 2 ? 'kung' : 'deok', e.timeStamp);
    };
    const key = (e: KeyboardEvent) => {
      const lane = KEYS[e.code];
      if (lane && !e.repeat && this.scene.isActive()) this.tap(lane, e.timeStamp);
    };
    surface?.addEventListener('pointerdown', outside);
    window.addEventListener('keydown', key);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      surface?.removeEventListener('pointerdown', outside);
      window.removeEventListener('keydown', key);
      document.body.classList.remove('game-overlay');
    });
  }

  private buildSocket(lane: BeatLane) {
    return this.add.graphics({ x: LANE_X[lane], y: HIT_Y }).setDepth(D.socket)
      .fillStyle(toInt(RHYTHM_FEEDBACK[lane]), 0.22).fillEllipse(0, 0, NOTE + 8, NOTE * 0.86)
      .lineStyle(6, toInt(RHYTHM_FEEDBACK[lane])).strokeEllipse(0, 0, NOTE + 8, NOTE * 0.86);
  }

  private buildPad(lane: BeatLane) {
    const { w, h } = PAD;
    const plate = this.add.graphics()
      .fillStyle(toInt(RHYTHM_FEEDBACK[`${lane}Edge`])).fillRoundedRect(-w / 2, -h / 2 + 9, w, h, 36)
      .fillStyle(toInt(RHYTHM_FEEDBACK[lane])).fillRoundedRect(-w / 2, -h / 2, w, h, 36);
    const name = stageLabel(this, 0, -18, COPY.lane[lane], 62, 0, MENU_COLOR.white);
    const action = stageLabel(this, 0, 38, COPY.action[lane], 27, 0, MENU_COLOR.white);
    return this.add.container(PAD.x[lane], PAD.y, [plate, name, action]).setDepth(D.pad);
  }

  private get elapsed(): number {
    return (this.playClock.now - this.roundStartMs) / 1000;
  }

  private startRound(index: number) {
    this.round = makeRhythmRound(this.content, this.seed, index);
    this.run = startRhythmRun(this.round, this.run.score, this.run.combo);
    this.notes.forEach((n) => n.destroy());
    this.notes = this.round.hits.map(({ lane }) => {
      const cake = this.add.image(0, 0, NOTE_TEX[lane]).setDisplaySize(NOTE, NOTE);
      const word = stageLabel(this, 0, -1, COPY.lane[lane], 36, 0, RHYTHM_FEEDBACK[`${lane}Edge`]);
      return this.add.container(LANE_X[lane], TOP_Y, [cake, word]).setDepth(D.note).setVisible(false);
    });
    this.beat = -1;
    this.roundStartMs = this.playClock.now;
    this.music.start(scoreRound(RHYTHM_MUSIC, this.content, this.round));
    this.music.tick(0);
    this.phase = 'playing';
    this.athlete.setMood('focus');
    this.hud.showHint(COPY.hints[index]);
    this.refreshHud();
  }

  private refreshHud() {
    this.hud.refresh({ round: this.round.index, score: this.run.score, combo: this.run.combo, done: 0, total: 0 });
  }

  private noteY(t: number, e: number) {
    return HIT_Y - (t - e) * (HIT_Y - TOP_Y) / this.content.rounds.approachSec;
  }

  update() {
    if (this.phase !== 'playing') return;
    const e = this.elapsed;
    this.music.tick(e);
    const { run, missed } = sweepRhythm(this.content, this.round, this.run, e);
    this.run = run;
    if (missed.length) this.miss(missed);
    this.onBeat(Math.floor(e / this.round.beatSec));
    this.drawTrack(e);
    this.hud.setBar((e - this.round.leadIn) / (this.round.length - this.round.leadIn), true);
    if (e >= this.round.length) this.endRound();
  }

  private drawTrack(e: number) {
    this.grid.clear();
    const { beatSec, leadIn, length, barSec } = this.round;
    const last = Math.round(length / beatSec);
    for (let b = Math.max(this.content.rounds.countInBeats, Math.ceil(e / beatSec)); b < last; b++) {
      const y = this.noteY(b * beatSec, e);
      if (y < TOP_Y) break;
      const down = Math.abs((b * beatSec - leadIn) / barSec % 1) < 0.01;
      this.grid.lineStyle(down ? 5 : 2, toInt(MENU_COLOR.paper), down ? 0.6 : 0.28).lineBetween(LANE_X.kung - 44, y, LANE_X.deok + 44, y);
    }
    this.links.clear();
    this.round.hits.forEach((h, i) => {
      if (this.run.grades[i]) return;
      const y = this.noteY(h.t, e);
      this.notes[i].setY(y).setVisible(y >= TOP_Y);
      if (h.pair && h.lane === 'kung' && y >= TOP_Y) {
        this.links.fillStyle(toInt(MENU_COLOR.brassEdge)).fillRect(LANE_X.kung, y - 17, LANE_X.deok - LANE_X.kung, 34)
          .fillStyle(toInt(MENU_COLOR.brass)).fillRect(LANE_X.kung, y - 12, LANE_X.deok - LANE_X.kung, 24);
      }
    });
  }

  /** 박마다 절구가 들썩인다. 첫 마디 앞에서는 박을 세어 준다. */
  private onBeat(beat: number) {
    if (beat === this.beat) return;
    this.beat = beat;
    this.count?.destroy();
    this.count = undefined;
    if (beat < this.content.rounds.countInBeats) {
      this.count = stageLabel(this, JUDGE.x, JUDGE.y, COPY.count[beat % COPY.count.length], 60, D.fx, MENU_COLOR.primary).setStroke(MENU_COLOR.paper, 12);
    } else if (beat === this.content.rounds.countInBeats + 2 && this.round.index > 0) this.hud.showHint();
    if (this.reduceMotion) return;
    this.tweens.killTweensOf(this.mortar);
    this.mortar.setDisplaySize(MORTAR.w * 1.03, MORTAR.h * 0.98);
    this.tweens.add({ targets: this.mortar, displayWidth: MORTAR.w, displayHeight: MORTAR.h, duration: 150, ease: 'Quad.easeOut' });
  }

  // ---- 치기 ----
  private tap(lane: BeatLane, stamp?: number) {
    if (rhythmFeedback.isSoundOn()) rhythmFeedback.unlock();
    if (this.phase !== 'playing') return;
    // 입력은 프레임 사이에 들어온다. 누른 순간의 시각으로 판정한다.
    const lag = stamp === undefined ? 0 : (stamp - this.game.loop.now) / 1000;
    const t = this.elapsed + (Math.abs(lag) <= MAX_EVENT_LAG ? lag : 0);
    const { run, hit, grade, gained, offset } = tapRhythm(this.content, this.round, this.run, lane, t);
    const free = run === this.run;
    this.run = run;
    this.pressPad(lane);
    this.strike(lane);
    if (hit === undefined) {
      if (free) { rhythmFeedback.fire(`rhythm_${lane}`); return; } // 예비 박에는 마음껏 두드려 본다
      this.flawed = true;
      rhythmFeedback.fire('rhythm_miss');
      this.judge(COPY.grade.stray, RHYTHM_FEEDBACK.miss, 38, gained);
    } else {
      this.judged += 1;
      rhythmFeedback.fire(`rhythm_${lane}`);
      if (grade === 'perfect') this.judge(COPY.grade.perfect, RHYTHM_FEEDBACK.perfect, 46);
      else {
        this.flawed = true;
        this.judge(offset < 0 ? COPY.grade.early : COPY.grade.late, RHYTHM_FEEDBACK.good, 36);
      }
      this.popNote(hit, true);
      this.burst(lane, grade === 'perfect');
      if (run.combo % 10 === 0) this.athlete.react('happy', 480);
    }
    this.refreshHud();
  }

  private miss(missed: number[]) {
    this.judged += missed.length;
    this.flawed = true;
    missed.forEach((i) => this.popNote(i, false));
    this.athlete.react('sad', 420);
    this.judge(COPY.grade.miss, RHYTHM_FEEDBACK.miss, 38);
    this.refreshHud();
  }

  private judge(text: string, color: string, size: number, score = 0) {
    this.hud.flash(JUDGE.x, JUDGE.y, text, color, size, score, this.reduceMotion);
  }

  private pressPad(lane: BeatLane) {
    const pad = this.pads[lane];
    const socket = this.sockets[lane];
    this.tweens.killTweensOf([pad, socket]);
    pad.setScale(1);
    socket.setScale(1);
    if (this.reduceMotion) return;
    this.tweens.add({ targets: pad, scale: 0.92, duration: 45, yoyo: true });
    this.tweens.add({ targets: socket, scale: 1.12, duration: 50, yoyo: true });
  }

  /** 쿵은 떡메를 내리치고, 덕은 떡을 뒤집는다. */
  private strike(lane: BeatLane) {
    if (lane === 'kung') {
      this.malletTimer?.remove();
      this.tweens.killTweensOf(this.mallet);
      this.mallet.setPosition(MALLET.hit.x, MALLET.hit.y).setAngle(MALLET.hit.angle);
      const back = () => this.mallet.setPosition(MALLET.rest.x, MALLET.rest.y).setAngle(MALLET.rest.angle);
      if (this.reduceMotion) this.malletTimer = this.time.delayedCall(110, back);
      else this.tweens.add({ targets: this.mallet, ...MALLET.rest, delay: 55, duration: 150, ease: 'Cubic.easeOut' });
      return;
    }
    if (this.reduceMotion) return;
    this.tweens.killTweensOf(this.dough);
    this.dough.setPosition(LANE_X.deok, HIT_Y).setAngle(0).setVisible(true);
    this.tweens.add({ targets: this.dough, y: HIT_Y - 74, duration: 95, yoyo: true, ease: 'Quad.easeOut' });
    this.tweens.add({ targets: this.dough, angle: 180, x: LANE_X.deok + 26, duration: 190, onComplete: () => this.dough.setVisible(false) });
  }

  private popNote(index: number, hit: boolean) {
    const note = this.notes[index];
    if (this.reduceMotion) { note.setVisible(false); return; }
    if (hit) note.setY(HIT_Y);
    this.tweens.add({ targets: note, scale: hit ? 1.3 : 0.6, alpha: 0, duration: hit ? 170 : 240, ease: 'Quad.easeOut', onComplete: () => note.setVisible(false) });
  }

  private burst(lane: BeatLane, perfect: boolean) {
    const x = LANE_X[lane];
    if (lane === 'kung') {
      const puff = this.add.image(x, HIT_Y - 20, 'rhythm_fx_pound').setDisplaySize(perfect ? 150 : 108, perfect ? 102 : 74).setDepth(D.fx);
      if (this.reduceMotion) this.time.delayedCall(150, () => puff.destroy());
      else this.tweens.add({ targets: puff, y: puff.y - 30, alpha: 0, duration: 260, onComplete: () => puff.destroy() });
    }
    if (this.reduceMotion) return;
    const ring = this.add.ellipse(x, HIT_Y, NOTE, NOTE * 0.86).setStrokeStyle(6, toInt(perfect ? RHYTHM_FEEDBACK.hot : RHYTHM_FEEDBACK[lane]), 0.95).setDepth(D.fx);
    this.tweens.add({ targets: ring, scale: 1.55, alpha: 0, duration: 260, ease: 'Quad.easeOut', onComplete: () => ring.destroy() });
    if (!perfect) return;
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
      const p = this.add.image(x, HIT_Y, 'fx_spark_01').setDisplaySize(24, 24).setDepth(D.fx);
      this.tweens.add({ targets: p, x: x + Math.cos(a) * 84, y: HIT_Y + Math.sin(a) * 60, alpha: 0, duration: 280, ease: 'Quad.easeOut', onComplete: () => p.destroy() });
    }
  }

  // ---- 끝 ----
  private endRound() {
    this.phase = 'rounddone';
    const { grades } = this.run;
    const share = grades.filter((g) => g !== 'miss').length / grades.length;
    this.made.push(share);
    rhythmFeedback.fire('rhythm_round');
    if (share > 0.8) this.athlete.react('happy', 600);
    const next = this.round.index + 1;
    this.time.delayedCall(this.reduceMotion ? 300 : 600, () => {
      if (next >= this.content.rounds.count) this.showDone();
      else this.startRound(next);
    });
  }

  private showDone() {
    this.phase = 'done';
    this.hud.hide();
    this.children.list.filter((o) => 'depth' in o && (o.depth as number) > D.athlete && (o.depth as number) <= D.pad)
      .forEach((o) => (o as Phaser.GameObjects.Image).setVisible(false));
    const { score } = this.run;
    const newBest = score > this.best;
    if (newBest) { this.best = score; writeBestScore(BEST_KEY, score); }
    const medal = rhythmMedal(this.content, score);
    if (this.tournament) { reportTournamentResult(this, this.tournament, score, medal); return; }
    recordAthleteResults(this.athleteId, [{ event: 'rhythm', score, medal }]);
    showCounterResult(this, {
      event: 'rhythm', copy: COPY, athleteId: this.athleteId, athlete: this.athlete, kitchen: this.kitchen,
      score, best: this.best, newBest, medal, next: rhythmPointsToNext(this.content, score),
      thumb: { key: 'hub_thumb_rhythm', width: 176, height: 188 }, depth: D.done, fb: rhythmFeedback,
      finaleCue: !this.flawed && this.judged >= JUICE.finale.minJudgments ? 'rhythm_perfect' : undefined,
    });
    this.made.forEach((share, i) => this.shelve(Math.round(share * CAKES), i));
  }

  /** 라운드마다 친 만큼 떡을 접시에 쌓는다. */
  private shelve(count: number, index: number) {
    const slot = { event: 'rhythm', index, count: this.content.rounds.count, depth: D.done + 2, reduceMotion: this.reduceMotion };
    shelveItem(this, slot, { width: 432, height: 420, below: 94 }, (pen) => {
      pen.plate();
      let left = count;
      CAKE_ROWS.forEach((cells, row) => {
        const n = Math.min(cells.length, left);
        left -= n;
        for (let i = 0; i < n; i++) {
          pen.draw(`shelf_${cells[i]}`, (i - (n - 1) / 2) * CAKE.gapX, CAKE.baseY - row * CAKE.rise, CAKE.w, CAKE.h);
        }
      });
    });
  }
}
