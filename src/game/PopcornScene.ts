import Phaser from 'phaser';
import {
  validatePopcornContent, makePopcornRound, judgePopTap, popScore, nextCombo, expirePop, popcornMedal, popcornPointsToNext,
  type Pop, type PopcornContent, type PopcornRound, type PopOutcome,
} from '../engine/popcorn';
import { MENU_COLOR, TRIAL_FEEDBACK } from './palette';
import { toInt } from './art';
import { mountKitchenBackdrop, type KitchenBackdrop } from './kitchenBackdrop';
import { CounterAthlete, preloadCounterAthlete } from './counterAthlete';
import { shelveItem, showCounterResult } from './counterResult';
import { popcornFeedback } from './festivalEventArt';
import { preloadEventHeader } from './pause';
import { preloadTrialArt } from './trialArt';
import { StageHud, preloadStageShared, readBestScore, writeBestScore } from './eventStage';
import { JUICE } from './juice';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import rawPopcorn from '../content/popcorn-pop.json';
import menu from '../content/menu.json';
import { getActiveAthlete, recordAthleteResults } from '../meta/economy';

const BEST_KEY = 'foodolympic.popcorn.best.v1';
const COPY = menu.popcorn;
const COUNTER_Y = 575;
const ATHLETE = { x: 236, height: 330 } as const;
const D = { athlete: 2, tubBack: 6, tubPop: 7, tubFront: 9, pan: 10, kernel: 20, pop: 24, fly: 40, fx: 60, done: 200 };
const PAN = { x: 360, y: 905, w: 700, h: 620 } as const;
const PAN_CENTER_Y = 899;    // 그림 안에서 팬 바닥의 가운데
const ROWS = [3, 4, 3] as const;
const CELL = 140;
const POP = { w: 142, h: 125 } as const;
const KERNEL = 62;
const TUB = { x: 540, y: 606, w: 168, h: 176 } as const; // y = 바닥
// 통에 담기는 자리(통 그림 좌표: 가운데 x, 위에서부터 y). 앞에서부터 채운다.
const HEAP = [[-50, 34], [0, 38], [50, 34], [-28, 6], [28, 6], [-58, 2], [58, 2], [0, -22], [-34, -28], [36, -28], [0, -54]] as const;
const FULL = 0.95;           // 이만큼 담으면 통이 가득 찬다
const TUB_ART = { w: 200, h: 210 } as const;

interface Cell { x: number; y: number; kernel: Phaser.GameObjects.Image; pop: Phaser.GameObjects.Image; shadow: Phaser.GameObjects.Ellipse; live?: Pop; burst: boolean }

/** 팬에서 여기저기 터지는 팝콘을 바로바로 탭해 통에 담는다(D-045). */
export class PopcornScene extends Phaser.Scene {
  private content!: PopcornContent;
  private round!: PopcornRound;
  private best = 0;
  private seed = 0;
  private reduceMotion = false;
  private phase: 'playing' | 'rounddone' | 'done' = 'playing';
  private totalScore = 0;
  private combo = 0;
  private caught = 0;
  private flawed = false;
  private athleteId = 'gimbap';
  private made: { got: Pop['kind'][]; wanted: number }[] = [];
  private kitchen!: KitchenBackdrop;
  private athlete!: CounterAthlete;
  private hud!: StageHud;
  private readonly fb = popcornFeedback;

  private tournament?: TournamentCtx;

  private clock = 0;
  private cursor = 0;
  private settled = 0;
  private cells: Cell[] = [];
  private heap: Phaser.GameObjects.Image[] = [];
  private tub: Phaser.GameObjects.Image[] = [];

  constructor() { super('popcorn'); }

  init(data: { athleteId?: string; seed?: number; tournament?: TournamentCtx } = {}) {
    this.tournament = data.tournament;
    this.content = validatePopcornContent(rawPopcorn);
    this.best = readBestScore(BEST_KEY);
    this.seed = data.seed ?? (Date.now() >>> 0);
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? getActiveAthlete();
    this.fb.refreshPreferences();
    this.phase = 'playing';
    this.totalScore = 0;
    this.combo = 0;
    this.caught = 0;
    this.flawed = false;
    this.made = [];
    this.cells = [];
    this.heap = [];
  }

  preload() {
    preloadStageShared(this);
    preloadEventHeader(this, this.athleteId);
    preloadCounterAthlete(this, this.athleteId);
    preloadTrialArt(this, 'pop_', 'hub_popcorn');
  }

  create() {
    if (this.input.manager.pointersTotal < 3) this.input.addPointer(3 - this.input.manager.pointersTotal); // 두 손가락 동시 탭
    this.kitchen = mountKitchenBackdrop(this, 'bg_clean', COUNTER_Y, 'table');
    this.athlete = new CounterAthlete(this, this.athleteId, {
      edgeY: COUNTER_Y, height: ATHLETE.height, depth: D.athlete, reduceMotion: this.reduceMotion, x: ATHLETE.x,
    });
    this.add.image(PAN.x, PAN.y, 'pop_pan').setDisplaySize(PAN.w, PAN.h).setDepth(D.pan);
    const tubShadow = this.add.ellipse(TUB.x, TUB.y - 4, TUB.w * 0.86, 20, toInt(MENU_COLOR.shadow), 0.24).setDepth(D.tubBack - 1);
    this.tub = (['back', 'front'] as const).map((side) => this.add.image(TUB.x, TUB.y, `pop_tub_${side}`).setOrigin(0.5, 1)
      .setDisplaySize(TUB.w, TUB.h).setDepth(side === 'back' ? D.tubBack : D.tubFront));
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => tubShadow.destroy());
    this.buildCells();
    this.hud = new StageHud(this, {
      event: 'popcorn', copy: COPY, rounds: this.content.rounds.count, fb: this.fb, athleteId: this.athleteId,
      canPause: () => this.phase === 'playing', tournament: this.tournament,
    });
    this.startRound(0);
  }

  private buildCells() {
    ROWS.forEach((n, row) => {
      for (let i = 0; i < n; i++) {
        const x = PAN.x + (i - (n - 1) / 2) * CELL;
        const y = PAN_CENTER_Y + (row - 1) * CELL;
        const slot = this.cells.length;
        const shadow = this.add.ellipse(x, y + 34, 96, 30, 0x000000, 0.35).setDepth(D.kernel - 1).setVisible(false);
        const kernel = this.add.image(x, y, 'pop_kernel').setDisplaySize(KERNEL, KERNEL * 0.9).setAngle((slot * 67) % 90 - 45).setDepth(D.kernel);
        const pop = this.add.image(x, y, 'pop_plain_a').setDepth(D.pop).setVisible(false);
        const zone = this.add.zone(x, y, CELL - 2, CELL - 2).setDepth(D.pop + 1).setInteractive({ useHandCursor: true });
        zone.on('pointerdown', () => this.tap(slot)); // 반응 판정이라 누르는 순간 잰다
        this.cells.push({ x, y, kernel, pop, shadow, burst: false });
      }
    });
  }

  private startRound(index: number) {
    this.round = makePopcornRound(this.content, this.seed, index);
    this.phase = 'playing';
    this.clock = 0;
    this.cursor = 0;
    this.settled = 0;
    this.made[index] = { got: [], wanted: this.round.pops.filter((p) => p.kind !== 'burnt').length };
    this.heap.forEach((o) => o.destroy());
    this.heap = [];
    this.cells.forEach((cell) => this.resetCell(cell));
    this.hud.showHint(COPY.hints[index]);
    this.refreshHud();
  }

  private resetCell(cell: Cell) {
    cell.live = undefined;
    cell.burst = false;
    cell.pop.setVisible(false);
    cell.shadow.setVisible(false);
    cell.kernel.setPosition(cell.x, cell.y).setDisplaySize(KERNEL, KERNEL * 0.9).setAlpha(1).setVisible(true).clearTint();
  }

  private refreshHud() {
    this.hud.refresh({ round: this.round.index, score: this.totalScore, combo: this.combo, done: this.settled, total: this.round.pops.length });
    this.hud.setBar(1 - this.clock / this.round.duration, true);
  }

  update(_t: number, delta: number) {
    if (this.phase !== 'playing') return;
    this.clock += delta / 1000;
    const { pops, duration } = this.round;
    while (this.cursor < pops.length && pops[this.cursor].warnAt <= this.clock) {
      const pop = pops[this.cursor++];
      const cell = this.cells[pop.slot];
      if (cell.live) this.settle(cell, expirePop(cell.live), 0);
      this.resetCell(cell);
      cell.live = pop;
    }
    for (const cell of this.cells) this.animate(cell);
    this.hud.setBar(1 - this.clock / duration, true);
    if (this.settled >= pops.length && this.cursor >= pops.length) this.endRound();
  }

  private animate(cell: Cell) {
    const live = cell.live;
    if (!live) return;
    const t = this.clock;
    if (t >= live.endAt) { this.settle(cell, expirePop(live), 0); return; }
    if (t < live.popAt) { // 들썩이며 부푼다
      const k = (t - live.warnAt) / (live.popAt - live.warnAt);
      const size = KERNEL * (1 + 0.42 * k);
      const shake = this.reduceMotion ? 0 : Math.sin(t * 62 + cell.x) * 5 * k;
      cell.kernel.setDisplaySize(size, size * 0.9).setPosition(cell.x + shake, cell.y - Math.abs(shake) * 0.6);
      return;
    }
    if (!cell.burst) this.burst(cell, live);
    // 튀어 올랐다가 내려오며, 끝날 무렵 작아진다
    const k = (t - live.popAt) / (live.endAt - live.popAt);
    const rise = Math.min(1, (t - live.popAt) / 0.09);
    const fade = k > 0.68 ? 1 - (k - 0.68) / 0.32 * 0.5 : 1;
    const swell = this.reduceMotion ? 1 : 1 + 0.16 * Math.exp(-(t - live.popAt) * 11) * Math.cos((t - live.popAt) * 32);
    const size = (this.reduceMotion ? 1 : 0.45 + 0.55 * rise) * fade * swell;
    cell.pop.setDisplaySize(POP.w * size, POP.h * size)
      .setPosition(cell.x, cell.y - (this.reduceMotion ? 12 : Math.sin(Math.min(1, k * 1.15) * Math.PI) * 30 + 6));
    cell.shadow.setScale(size);
  }

  private burst(cell: Cell, live: Pop) {
    cell.burst = true;
    cell.kernel.setVisible(false);
    const key = live.kind === 'gold' ? 'pop_gold' : live.kind === 'burnt' ? 'pop_burnt' : live.index % 2 ? 'pop_plain_a' : 'pop_plain_b';
    cell.pop.setTexture(key).setVisible(true).setAlpha(1).setAngle((live.index * 47) % 50 - 25);
    cell.shadow.setVisible(true);
    this.fb.fire('popcorn_burst');
    if (this.reduceMotion) return;
    const ring = this.add.circle(cell.x, cell.y, 44).setStrokeStyle(7, toInt(MENU_COLOR.white), 0.8).setDepth(D.kernel - 1);
    this.tweens.add({ targets: ring, scale: 1.7, alpha: 0, duration: 200, ease: 'Quad.easeOut', onComplete: () => ring.destroy() });
  }

  private tap(slot: number) {
    if (this.fb.isSoundOn()) this.fb.unlock();
    const cell = this.cells[slot];
    if (this.phase !== 'playing' || !cell.live) return;
    const outcome = judgePopTap(this.round, cell.live, this.clock);
    this.settle(cell, outcome, popScore(this.content, cell.live, outcome, this.combo));
  }

  private settle(cell: Cell, outcome: PopOutcome, score: number) {
    const live = cell.live!;
    this.settled += 1;
    this.combo = nextCombo(this.combo, outcome);
    this.totalScore = Math.max(0, this.totalScore + score);
    cell.live = undefined;
    const { x, y } = cell;
    const good = outcome === 'perfect' || outcome === 'good';
    if (good) {
      this.caught += 1;
      this.made[this.round.index].got.push(live.kind);
      const label = live.kind === 'gold' ? COPY.outcome.gold : COPY.outcome[outcome];
      this.hud.flash(x, y - 84, label, live.kind === 'gold' ? TRIAL_FEEDBACK.gold : TRIAL_FEEDBACK[outcome], outcome === 'perfect' ? 46 : 38, score, this.reduceMotion);
      if (live.kind === 'gold') this.fb.fire('popcorn_gold');
      else if (outcome === 'perfect') this.fb.firePitched('popcorn_perfect', this.combo);
      else this.fb.fire('popcorn_good');
      if (live.kind === 'gold' || this.combo % 8 === 0) this.athlete.react('happy', 480);
      this.flyToTub(cell.pop, live);
      cell.pop.setVisible(false);
    } else if (outcome === 'early' || outcome === 'burnt') {
      this.flawed = true;
      this.hud.flash(x, y - 84, COPY.outcome[outcome], TRIAL_FEEDBACK.bad, 40, score, this.reduceMotion);
      this.fb.fire(`popcorn_${outcome}`);
      this.athlete.react('sad', 600);
      if (outcome === 'burnt') { this.made[this.round.index].got.push('burnt'); this.smoke(x, y); cell.pop.setVisible(false); }
      else cell.kernel.setTint(toInt(TRIAL_FEEDBACK.smoke)).setPosition(x, y); // 불발: 까맣게 식는다
    } else {
      if (outcome === 'missed') this.flawed = true;
      cell.pop.setVisible(false);
    }
    cell.shadow.setVisible(false);
    this.hud.showHint(this.settled >= 4 ? undefined : COPY.hints[this.round.index]);
    this.refreshHud();
  }

  private flyToTub(from: Phaser.GameObjects.Image, live: Pop) {
    const { got, wanted } = this.made[this.round.index];
    const goods = got.filter((k) => k !== 'burnt').length;
    const fill = Math.min(HEAP.length, Math.round(goods / (wanted * FULL) * HEAP.length));
    const scale = TUB.w / TUB_ART.w;
    const land = () => {
      if (this.phase === 'done' || !this.scene.isActive()) return;
      while (this.heap.length < fill) {
        const [hx, hy] = HEAP[this.heap.length];
        const gold = live.kind === 'gold';
        this.heap.push(this.add.image(TUB.x + hx * scale, TUB.y - TUB.h + hy * scale, gold ? 'pop_gold' : this.heap.length % 2 ? 'pop_plain_b' : 'pop_plain_a')
          .setDisplaySize(72, 63).setAngle(this.heap.length * 53 % 60 - 30).setDepth(D.tubPop + (HEAP.length - this.heap.length) * 0.05));
      }
      if (this.reduceMotion) return;
      this.tweens.killTweensOf(this.tub);
      this.tub.forEach((o) => o.setDisplaySize(TUB.w, TUB.h));
      const { scaleX, scaleY } = this.tub[0];
      this.tweens.add({ targets: this.tub, scaleX: scaleX * 1.05, scaleY: scaleY * 0.95, duration: 60, yoyo: true });
    };
    if (this.reduceMotion) { land(); return; }
    const flyer = this.add.image(from.x, from.y, from.texture.key).setScale(from.scaleX, from.scaleY).setAngle(from.angle).setDepth(D.fly);
    const start = { x: from.x, y: from.y, s: from.scaleX };
    const goal = { x: TUB.x, y: TUB.y - TUB.h };
    this.tweens.addCounter({ from: 0, to: 1, duration: 260, ease: 'Sine.easeIn', onUpdate: (tw) => {
      const k = tw.getValue() ?? 0;
      flyer.setPosition(Phaser.Math.Linear(start.x, goal.x, k), Phaser.Math.Linear(start.y, goal.y, k) - Math.sin(k * Math.PI) * 90)
        .setScale(start.s * (1 - 0.5 * k)).setAngle(from.angle + k * 200);
    }, onComplete: () => { flyer.destroy(); land(); } });
  }

  private smoke(x: number, y: number) {
    if (this.reduceMotion) return;
    for (let i = 0; i < 5; i++) {
      const puff = this.add.circle(x + (i - 2) * 22, y, 20 + (i % 2) * 8, toInt(TRIAL_FEEDBACK.smoke), 0.6).setDepth(D.fx - 2);
      this.tweens.add({ targets: puff, y: y - 80 - (i % 3) * 22, scale: 1.6, alpha: 0, duration: 420 + i * 30, ease: 'Quad.easeOut', onComplete: () => puff.destroy() });
    }
    this.cameras.main.shake(130, 0.005);
  }

  private endRound() {
    this.phase = 'rounddone';
    this.fb.fire('popcorn_round');
    this.athlete.react('happy', 600);
    const next = this.round.index + 1;
    this.time.delayedCall(this.reduceMotion ? 400 : 720, () => {
      if (next >= this.content.rounds.count) this.showDone();
      else this.startRound(next);
    });
  }

  private showDone() {
    this.phase = 'done';
    this.hud.hide();
    this.children.list.filter((o) => 'depth' in o && (o.depth as number) >= D.tubBack - 1 && (o.depth as number) <= D.fly)
      .forEach((o) => (o as Phaser.GameObjects.Image).setVisible(false));
    const newBest = this.totalScore > this.best;
    if (newBest) { this.best = this.totalScore; writeBestScore(BEST_KEY, this.best); }
    const medal = popcornMedal(this.content, this.totalScore);
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, medal); return; }
    recordAthleteResults(this.athleteId, [{ event: 'popcorn', score: this.totalScore, medal }]);
    showCounterResult(this, {
      event: 'popcorn', copy: COPY, athleteId: this.athleteId, athlete: this.athlete, kitchen: this.kitchen,
      score: this.totalScore, best: this.best, newBest, medal, next: popcornPointsToNext(this.content, this.totalScore),
      thumb: { key: 'hub_popcorn', width: 197, height: 184 }, depth: D.done, fb: this.fb,
      finaleCue: !this.flawed && this.caught >= JUICE.finale.minJudgments ? 'popcorn_perfect' : undefined,
    });
    this.made.forEach((made, i) => this.shelve(made, i));
  }

  /** 라운드마다 담은 만큼 통을 채워 올린다. 잘못 누른 탄 팝콘도 섞여 보인다. */
  private shelve({ got, wanted }: { got: Pop['kind'][]; wanted: number }, index: number) {
    const slot = { event: 'popcorn', index, count: this.content.rounds.count, depth: D.done + 2, reduceMotion: this.reduceMotion, shadow: 96 };
    const goods = got.filter((k) => k !== 'burnt').length;
    const fill = Math.min(HEAP.length, Math.round(goods / (wanted * FULL) * HEAP.length));
    const golds = got.filter((k) => k === 'gold').length;
    const burnts = got.filter((k) => k === 'burnt').length;
    shelveItem(this, slot, { width: 260, height: 330, below: 4, scale: 0.5 }, (pen) => {
      const { w, h } = TUB_ART;
      pen.draw('pop_tub_back', 0, 0, w, h, { up: h });
      for (let i = fill - 1; i >= 0; i--) {
        const fromTop = fill - 1 - i; // 황금과 탄 것은 위쪽에 보이게 한다
        const key = fromTop < golds ? 'pop_gold' : fromTop < golds + burnts ? 'pop_burnt' : i % 2 ? 'pop_plain_b' : 'pop_plain_a';
        pen.draw(key, HEAP[i][0], HEAP[i][1] - h, 86, 76, { deg: i * 53 % 60 - 30 });
      }
      pen.draw('pop_tub_front', 0, 0, w, h, { up: h });
    });
  }
}
