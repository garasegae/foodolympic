import Phaser from 'phaser';
import {
  validatePuddingContent, startPuddingRound, stepPudding, puddingMedal, puddingPointsToNext,
  type PuddingContent, type PuddingEvent, type PuddingOutcome, type PuddingRun,
} from '../engine/pudding';
import { MENU_COLOR, TRIAL_FEEDBACK } from './palette';
import { toInt } from './art';
import { BURGER_ASSETS } from './burgerArt';
import { mountKitchenBackdrop, type KitchenBackdrop } from './kitchenBackdrop';
import { CounterAthlete, preloadCounterAthlete } from './counterAthlete';
import { preloadShelfPlate, shelveItem, showCounterResult } from './counterResult';
import { puddingFeedback } from './festivalEventArt';
import { preloadEventHeader } from './pause';
import { preloadTrialArt } from './trialArt';
import { StageHud, preloadStageShared, readBestScore, writeBestScore } from './eventStage';
import { JUICE } from './juice';
import rawPudding from '../content/pudding-carry.json';
import menu from '../content/menu.json';
import { getActiveAthlete, recordAthleteResults } from '../meta/economy';

const BEST_KEY = 'foodolympic.pudding.best.v1';
const COPY = menu.pudding;
const COUNTER_Y = 960;       // 조리대 끝선
const PLATE_Y = 1108;        // 접시 바닥
const ATHLETE_HEIGHT = 470;
const GRADE_Y = 566;         // 판정 글자: 선수 머리 위
const D = { athlete: 2, mat: 10, shadow: 11, plate: 12, pudding: 14, fx: 60, done: 200 };
const PLATE_W = 205;
const MAT_BASE = 150;        // 매트 폭 = 이 값 + 도착 허용 폭(접시가 거의 다 올라오면 도착)
const PLATE_H = PLATE_W * BURGER_ASSETS.burger_plate.frameWorld[1] / BURGER_ASSETS.burger_plate.frameWorld[0];
const PLATE_TOP = PLATE_H * 0.42; // 접시 바닥에서 푸딩이 놓이는 높이까지
const LAYER = { width: 172, shrink: 0.84, overlap: 0.09, strips: 90 } as const;
const BEND = 0.62;           // 다 기울었을 때 꼭대기가 밀리는 거리(높이 대비)
const ALARM = 0.66;          // 이보다 기울면 위태로운 표정과 소리
const MAX_TICKS = 30;        // 한 프레임에 따라잡는 최대 틱
const SHELF_ROWS = [3, 2, 1] as const;

interface Strip { image: Phaser.GameObjects.Image; y: number }

/** 푸딩을 접시에 얹어 선수에게 나른다. 급히 움직이면 휘청이다 쓰러진다(시험 종목, D-044). */
export class PuddingScene extends Phaser.Scene {
  private content!: PuddingContent;
  private run!: PuddingRun;
  private best = 0;
  private seed = 0;
  private reduceMotion = false;
  private phase: 'playing' | 'rounddone' | 'done' = 'playing';
  private totalScore = 0;
  private flawed = false;
  private served = 0;
  private athleteId = 'gimbap';
  private made: PuddingOutcome[][] = [];
  private kitchen!: KitchenBackdrop;
  private athlete!: CounterAthlete;
  private hud!: StageHud;
  private readonly fb = puddingFeedback;

  private lag = 0;      // 아직 엔진에 넣지 않은 시간(초)
  private drag = 0;     // 아직 엔진에 넣지 않은 손가락 이동량
  private grip?: { id: number; x: number };
  private alarmed = false;
  private shown = -1;   // 화면에 놓인 푸딩 번호

  private plate!: Phaser.GameObjects.Image;
  private shadow!: Phaser.GameObjects.Ellipse;
  private mat!: Phaser.GameObjects.Image;
  private strips: Strip[] = [];
  private cherry!: Phaser.GameObjects.Image;
  private stackHeight = 0;
  private squash = { v: 1 };

  constructor() { super('pudding'); }

  init(data: { athleteId?: string; seed?: number } = {}) {
    this.content = validatePuddingContent(rawPudding);
    this.best = readBestScore(BEST_KEY);
    this.seed = data.seed ?? (Date.now() >>> 0);
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? getActiveAthlete();
    this.fb.refreshPreferences();
    this.phase = 'playing';
    this.totalScore = 0;
    this.flawed = false;
    this.served = 0;
    this.made = [];
    this.strips = [];
    this.grip = undefined;
    this.alarmed = false;
    this.squash = { v: 1 };
  }

  preload() {
    preloadStageShared(this);
    preloadEventHeader(this, this.athleteId);
    preloadCounterAthlete(this, this.athleteId);
    preloadShelfPlate(this);
    preloadTrialArt(this, 'pudding_', 'hub_pudding');
  }

  create() {
    this.kitchen = mountKitchenBackdrop(this, 'bg_clean', COUNTER_Y);
    this.athlete = new CounterAthlete(this, this.athleteId, {
      edgeY: COUNTER_Y, height: ATHLETE_HEIGHT, depth: D.athlete, reduceMotion: this.reduceMotion,
    });
    this.mat = this.add.image(0, PLATE_Y - 8, 'pudding_mat').setDepth(D.mat);
    this.shadow = this.add.ellipse(0, PLATE_Y - 4, PLATE_W * 0.95, 24, toInt(MENU_COLOR.shadow), 0.24).setDepth(D.shadow);
    this.plate = this.add.image(0, PLATE_Y, 'burger_plate').setOrigin(0.5, 1).setDisplaySize(PLATE_W, PLATE_H).setDepth(D.plate);
    this.cherry = this.add.image(0, 0, 'pudding_cherry').setOrigin(0.5, 0.86).setDepth(D.pudding + 1);
    this.hud = new StageHud(this, {
      event: 'pudding', copy: COPY, rounds: this.content.rounds.count, fb: this.fb, athleteId: this.athleteId,
      canPause: () => this.phase === 'playing',
    });
    this.input.on('pointerdown', this.onDown, this);
    this.input.on('pointermove', this.onMove, this);
    this.input.on('pointerup', this.onUp, this);
    this.input.on('pointerupoutside', this.onUp, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input.off('pointerdown', this.onDown, this);
      this.input.off('pointermove', this.onMove, this);
      this.input.off('pointerup', this.onUp, this);
      this.input.off('pointerupoutside', this.onUp, this);
    });
    this.startRound(0);
  }

  // ---- 입력: 어디를 잡든 손가락이 움직인 만큼만 접시가 따라간다 ----
  private onDown(p: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) {
    if (over.some((o) => o.getData?.('ui'))) return;
    if (this.fb.isSoundOn()) this.fb.unlock();
    // 놓는 신호를 놓쳤어도(화면 밖·일시정지) 다시 잡은 자리부터 새로 잰다
    if (!this.grip || this.grip.id === p.id) this.grip = { id: p.id, x: p.worldX };
  }

  private onMove(p: Phaser.Input.Pointer) {
    if (this.grip?.id !== p.id) return;
    if (!p.isDown) { this.grip = undefined; return; }
    this.drag += p.worldX - this.grip.x;
    this.grip.x = p.worldX;
  }

  private onUp(p: Phaser.Input.Pointer) {
    if (this.grip?.id === p.id) this.grip = undefined;
  }

  private startRound(index: number) {
    this.run = startPuddingRound(this.content, this.seed, index, this.run && index > 0 ? this.run.combo : 0);
    this.phase = 'playing';
    this.lag = 0;
    this.drag = 0;
    this.made[index] = [];
    this.buildStack(this.run.tier.layers);
    this.placeNext();
    this.hud.showHint(COPY.hints[index === 0 ? 0 : index === 1 ? 1 : this.run.tier.layers > 1 && index === 2 ? 2 : -1]);
  }

  /** 푸딩 그림을 가로로 얇게 잘라 쌓아, 줄마다 조금씩 밀어 휘는 모습을 만든다. */
  private buildStack(layers: number) {
    this.strips.forEach((s) => s.image.destroy());
    this.strips = [];
    const src = this.textures.get('pudding_body').getSourceImage();
    let base = 0;
    for (let k = 0; k < layers; k++) {
      const scale = LAYER.width * LAYER.shrink ** k / src.width;
      const rows = src.height / LAYER.strips;
      for (let i = 0; i < LAYER.strips; i++) {
        const top = Math.round(i * rows);
        const image = this.add.image(0, 0, 'pudding_body').setOrigin(0.5, 1).setScale(scale).setDepth(D.pudding + k * 0.01)
          .setCrop(0, top, src.width, Math.min(src.height - top, Math.ceil(rows) + 1));
        // y = 이 줄 가운데의 높이, 그림 바닥은 층 바닥에 둔다
        this.strips.push({ image, y: base + (src.height - top - rows / 2) * scale });
        image.setData('base', base).setData('scale', scale);
      }
      base += src.height * scale * (1 - LAYER.overlap);
    }
    this.stackHeight = base;
    this.cherry.setScale(66 * LAYER.shrink ** (layers - 1) / this.cherry.width);
  }

  /** 새 푸딩이 접시에 놓이고 도착 자리가 바뀐다. */
  private placeNext() {
    const run = this.run;
    this.shown = run.index;
    this.drag = 0;
    this.alarmed = false;
    this.athlete.setMood('focus');
    this.setStackVisible(true);
    const width = MAT_BASE + run.tier.spotHalf * 2;
    this.mat.setX(run.spot).setDisplaySize(width, 72).setAlpha(1);
    this.fb.fire('pudding_place');
    this.squash.v = 1;
    this.tweens.killTweensOf([this.squash, this.mat]);
    if (!this.reduceMotion) {
      this.squash.v = 0.55;
      this.tweens.add({ targets: this.squash, v: 1, duration: 360, ease: 'Back.easeOut', easeParams: [3] });
      const { scaleX, scaleY } = this.mat;
      this.mat.setScale(scaleX * 0.5, scaleY * 0.5);
      this.tweens.add({ targets: this.mat, scaleX, scaleY, duration: 240, ease: 'Back.easeOut' });
    }
    this.refreshHud();
  }

  private setStackVisible(visible: boolean) {
    this.strips.forEach((s) => s.image.setVisible(visible));
    this.cherry.setVisible(visible);
  }

  private refreshHud() {
    const { roundIndex, combo, outcomes, tier } = this.run;
    this.hud.refresh({ round: roundIndex, score: this.totalScore, combo, done: outcomes.length, total: tier.puddings });
  }

  update(_t: number, delta: number) {
    if (this.phase === 'done') return;
    this.athlete.follow(this.run.spot, delta);
    if (this.phase === 'playing') this.advance(delta / 1000);
    this.drawStack();
  }

  private advance(sec: number) {
    const { tickHz } = this.content;
    this.lag = Math.min(this.lag + sec, MAX_TICKS / tickHz);
    const ticks = Math.floor(this.lag * tickHz + 1e-9);
    if (ticks === 0) return;
    this.lag -= ticks / tickHz;
    const dx = this.drag / ticks;
    this.drag = 0;
    for (let i = 0; i < ticks; i++) {
      const event = stepPudding(this.content, this.run, dx);
      if (event) this.finish(event);
      if (this.run.phase === 'over') { this.endRound(); return; }
      if (this.run.index !== this.shown) { this.placeNext(); break; } // 새 푸딩은 새로 끈 만큼만 움직인다
    }
    const run = this.run;
    if (run.phase !== 'carry') return;
    const { parSec, slowSec } = run.tier;
    const left = (slowSec - run.carried / tickHz) / (slowSec - parSec);
    this.hud.setBar(left, left >= 1);
    const alarmed = Math.abs(run.lean) > this.content.wobble.limit * ALARM;
    if (alarmed && !this.alarmed) this.fb.fire('pudding_wobble');
    if (alarmed !== this.alarmed) this.athlete.setMood(alarmed ? 'sad' : 'focus');
    this.alarmed = alarmed;
  }

  private drawStack() {
    const { x, lean } = this.run;
    this.plate.setX(x);
    this.shadow.setX(x);
    if (!this.cherry.visible) return;
    const bend = Phaser.Math.Clamp(lean / this.content.wobble.limit, -1.1, 1.1);
    const reach = bend * BEND * this.stackHeight;
    const floor = PLATE_Y - PLATE_TOP;
    const v = this.squash.v;
    const wide = 1 + (1 - v) * 0.5;
    const at = (h: number) => x + reach * (h / this.stackHeight) ** 1.7;
    const dip = 1 - bend * bend * 0.1;
    for (const { image, y } of this.strips) {
      const scale = image.getData('scale') as number;
      image.setPosition(at(y), floor - (image.getData('base') as number) * v * dip).setScale(scale * wide, scale * v * dip);
    }
    this.cherry.setPosition(at(this.stackHeight), floor - this.stackHeight * v * dip + 8).setAngle(bend * 40);
  }

  private finish(event: PuddingEvent) {
    const { outcome, score, x } = event;
    const ok = outcome === 'perfect' || outcome === 'good';
    this.totalScore += score;
    this.made[this.run.roundIndex].push(outcome);
    if (ok) this.served += 1;
    else this.flawed = true;
    const color = outcome === 'perfect' ? TRIAL_FEEDBACK.perfect : ok ? TRIAL_FEEDBACK.good : TRIAL_FEEDBACK.bad;
    this.hud.flash(this.run.spot, GRADE_Y, COPY.outcome[outcome], color, outcome === 'perfect' ? 54 : 44, score, this.reduceMotion);
    this.hud.showHint();
    if (outcome === 'perfect') this.fb.firePitched('pudding_perfect', this.run.combo);
    else this.fb.fire(`pudding_${outcome}`);
    this.athlete.setMood('focus');
    this.athlete.react(ok ? 'happy' : 'sad', ok ? 560 : 900);
    this.refreshHud();
    this.setStackVisible(false);
    if (outcome === 'fell') this.collapse(x, event.dir);
    else this.whisk(x, ok);
  }

  /** 다 나른 푸딩은 선수 쪽으로 올라가 사라진다(늦으면 그냥 흐려진다). */
  private whisk(x: number, ok: boolean) {
    this.tweens.add({ targets: this.mat, alpha: 0, duration: 220 });
    if (this.reduceMotion) return;
    const floor = PLATE_Y - PLATE_TOP;
    const pieces = Array.from({ length: this.run.tier.layers }, (_, k) => {
      const w = LAYER.width * LAYER.shrink ** k;
      const h = w * 0.75;
      return this.add.image(x, floor - k * h * 0.95 - h / 2, 'pudding_body').setDisplaySize(w, h).setDepth(D.fx - 1);
    });
    for (const [k, piece] of pieces.entries()) {
      this.tweens.add({
        targets: piece, alpha: 0, duration: ok ? 300 : 260, delay: (pieces.length - 1 - k) * 60, ease: 'Quad.easeIn',
        ...(ok ? { y: COUNTER_Y - 190, scaleX: piece.scaleX * 0.3, scaleY: piece.scaleY * 0.3 } : {}),
        onComplete: () => piece.destroy(),
      });
    }
  }

  /** 기운 쪽으로 넘어가 조리대에 퍼진다. */
  private collapse(x: number, dir: number) {
    const w = 150 + this.run.tier.layers * 46;
    const goal = Phaser.Math.Clamp(x + dir * (70 + this.stackHeight * 0.4), w / 2, this.scale.width - w / 2);
    const splat = this.add.image(goal, PLATE_Y + 6, 'pudding_splat').setOrigin(0.5, 0.9).setDisplaySize(w, w * 0.37).setDepth(D.pudding + 2);
    this.time.delayedCall(this.content.delivery.fallGapSec * 1000 - 60, () => splat.destroy());
    this.tweens.add({ targets: this.mat, alpha: 0, delay: 300, duration: 220 });
    if (this.reduceMotion) return;
    const { scaleX, scaleY } = splat;
    splat.setScale(scaleX * 0.3, scaleY * 1.6).setAlpha(0);
    this.tweens.add({ targets: splat, scaleX, scaleY, alpha: 1, delay: 130, duration: 260, ease: 'Back.easeOut' });
    // 넘어가는 몸통
    const floor = PLATE_Y - PLATE_TOP;
    for (let k = 0; k < this.run.tier.layers; k++) {
      const pw = LAYER.width * LAYER.shrink ** k;
      const h = pw * 0.75;
      const body = this.add.image(x + dir * (30 + k * 46), floor - k * h * 0.8, 'pudding_body').setOrigin(0.5, 1)
        .setDisplaySize(pw, h).setAngle(dir * 24).setDepth(D.pudding + 1);
      this.tweens.add({ targets: body, x: goal + dir * k * 14, y: PLATE_Y, angle: dir * (90 + k * 12), alpha: 0.2,
        duration: 170 + k * 45, ease: 'Quad.easeIn', onComplete: () => body.destroy() });
    }
    for (let i = 0; i < 7; i++) {
      const a = -Math.PI / 2 + (i - 3) * 0.36;
      const drop = this.add.circle(goal, PLATE_Y - 16, 6 + (i % 3) * 3, toInt(i % 2 ? TRIAL_FEEDBACK.caramel : TRIAL_FEEDBACK.custard)).setDepth(D.fx).setAlpha(0);
      this.tweens.add({ targets: drop, x: goal + Math.cos(a) * 130, y: PLATE_Y - 16 + Math.sin(a) * 90, alpha: { from: 1, to: 0 },
        delay: 150, duration: 380, ease: 'Quad.easeOut', onComplete: () => drop.destroy() });
    }
    this.cameras.main.shake(130, 0.005);
  }

  private endRound() {
    this.phase = 'rounddone';
    this.fb.fire('pudding_round');
    const next = this.run.roundIndex + 1;
    this.time.delayedCall(this.reduceMotion ? 260 : 420, () => {
      if (next >= this.content.rounds.count) this.showDone();
      else this.startRound(next);
    });
  }

  private showDone() {
    this.phase = 'done';
    this.hud.hide();
    this.setStackVisible(false);
    for (const o of [this.plate, this.shadow, this.mat]) o.setVisible(false);
    const newBest = this.totalScore > this.best;
    if (newBest) { this.best = this.totalScore; writeBestScore(BEST_KEY, this.best); }
    const medal = puddingMedal(this.content, this.totalScore);
    recordAthleteResults(this.athleteId, [{ event: 'pudding', score: this.totalScore, medal }]);
    showCounterResult(this, {
      event: 'pudding', copy: COPY, athleteId: this.athleteId, athlete: this.athlete, kitchen: this.kitchen,
      score: this.totalScore, best: this.best, newBest, medal, next: puddingPointsToNext(this.content, this.totalScore),
      thumb: { key: 'hub_pudding', width: 197, height: 184 }, depth: D.done, fb: this.fb,
      finaleCue: !this.flawed && this.served >= JUICE.finale.minJudgments ? 'pudding_perfect' : undefined,
    });
    this.made.forEach((made, i) => this.shelve(made.filter((o) => o === 'perfect' || o === 'good').length, i));
  }

  /** 라운드마다 무사히 나른 푸딩을 접시에 쌓아 올린다. 하나도 없으면 퍼진 푸딩만 남는다. */
  private shelve(count: number, index: number) {
    const slot = { event: 'pudding', index, count: this.content.rounds.count, depth: D.done + 2, reduceMotion: this.reduceMotion };
    shelveItem(this, slot, { width: 480, height: 420, below: 60 }, (pen) => {
      pen.plate();
      if (count === 0) { pen.draw('pudding_splat', 0, -4, 330, 121, { up: 100 }); return; }
      let left = count;
      const cells = SHELF_ROWS.flatMap((max, row) => {
        const n = Math.min(max, left);
        left -= n;
        return Array.from({ length: n }, (_, i) => ({ x: (i - (n - 1) / 2) * 124, row }));
      });
      for (const { x, row } of cells) pen.draw('pudding_body', x, -4 - row * 92, 142, 107, { up: 107 });
      const top = cells[cells.length - 1];
      if (left === 0) pen.draw('pudding_cherry', cells.length === 1 || top.row > 0 ? top.x : 0, -4 - top.row * 92 - 90, 66, 66, { up: 57 });
    });
  }
}
