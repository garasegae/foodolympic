import Phaser from 'phaser';
import {
  validateSortContent, makeSortRound, startSortRun, tapSort, canSort, swapsBy, isSwapping, sortMedal, sortPointsToNext,
  type SortContent, type SortItem, type SortRound, type SortRun, type SortSide,
} from '../engine/sort';
import { MENU_COLOR, TRIAL_FEEDBACK } from './palette';
import { toInt } from './art';
import { mountKitchenBackdrop, type KitchenBackdrop } from './kitchenBackdrop';
import { CounterAthlete, preloadCounterAthlete } from './counterAthlete';
import { shelveItem, showCounterResult } from './counterResult';
import { loadFestivalArt, sortFeedback } from './festivalEventArt';
import { preloadEventHeader } from './pause';
import { preloadTrialArt } from './trialArt';
import { StageHud, preloadStageShared, readBestScore, stageLabel, writeBestScore } from './eventStage';
import { JUICE } from './juice';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import rawSort from '../content/sort-rush.json';
import menu from '../content/menu.json';
import { getActiveAthlete, recordAthleteResults } from '../meta/economy';

const BEST_KEY = 'foodolympic.sort.best.v1';
const COPY = menu.sort;
const COUNTER_Y = 575;
const CENTER = 360;
const D = { athlete: 2, belt: 10, slat: 11, crate: 20, item: 30, fly: 40, pad: 50, fx: 60, done: 200 };
const BELT = { y: 588, w: 190, h: 440, inset: 16 } as const;
const FRONT = { y: 938, size: 134 } as const;
const LINE = [0, 118, 202, 280] as const;   // 줄에 선 순서별로 맨 앞에서 떨어진 거리
const LINE_SIZE = [FRONT.size, 98, 88, 78] as const;
const SLAT_GAP = 44;
const CRATE = { x: { left: 126, right: 594 }, y: 1036, w: 240, h: 200 } as const; // y = 바닥
const PAD = { x: { left: 188, right: 532 }, y: 1130, w: 320, h: 118 } as const;
// 상자에 쌓이는 자리(상자 그림 좌표: 가운데 x, 위에서부터 y). 뒤에서부터 그린다.
const HEAP = [[-62, 28], [0, 32], [62, 28], [-34, 0], [32, 0], [0, -26]] as const;
const HEAP_SIZE = 76;
const FLY_MS = 170;
const NOTICE_Y = 636;         // 다음에 올 재료를 가리지 않게 줄 끝 쪽에 띄운다
const SIDES = ['left', 'right'] as const;
const SIGN_Y = -60;           // 상자 앞 라벨의 가운데 높이
const signSize = (kinds: number) => (kinds > 2 ? 58 : 72);
const itemKey = (kind: string) => `catch_item_${kind}`;

interface Crate { root: Phaser.GameObjects.Container; heap: Phaser.GameObjects.Image[]; front: Phaser.GameObjects.Image; count: number }

/** 줄지어 오는 재료를 왼쪽·오른쪽 상자로 바로바로 나눠 담는다(D-046). */
export class SortScene extends Phaser.Scene {
  private content!: SortContent;
  private round!: SortRound;
  private run!: SortRun;
  private best = 0;
  private seed = 0;
  private reduceMotion = false;
  private phase: 'playing' | 'rounddone' | 'done' = 'playing';
  private flawed = false;
  private total = 0;
  private athleteId = 'gimbap';
  private made: string[][] = [];
  private kitchen!: KitchenBackdrop;
  private athlete!: CounterAthlete;
  private hud!: StageHud;
  private readonly fb = sortFeedback;

  private tournament?: TournamentCtx;

  private clock = 0;
  private swaps = 0;
  private warned = 0;
  private slide = 0;          // 줄이 당겨지는 중인 정도(1=막 보냄, 0=제자리)
  private line: { item: SortItem; image: Phaser.GameObjects.Image; shine?: Phaser.GameObjects.Image }[] = [];
  private slats: Phaser.GameObjects.Image[] = [];
  private travel = 0;
  private crates: Crate[] = []; // [라운드의 left 묶음, right 묶음]
  private pads!: Record<SortSide, Phaser.GameObjects.Container>;
  private notice?: Phaser.GameObjects.Text;

  constructor() { super('sort'); }

  init(data: { athleteId?: string; seed?: number; tournament?: TournamentCtx } = {}) {
    this.tournament = data.tournament;
    this.content = validateSortContent(rawSort);
    this.best = readBestScore(BEST_KEY);
    this.seed = data.seed ?? (Date.now() >>> 0);
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? getActiveAthlete();
    this.fb.refreshPreferences();
    this.phase = 'playing';
    this.run = startSortRun(this.content);
    this.flawed = false;
    this.total = 0;
    this.made = [];
    this.line = [];
    this.slats = [];
    this.crates = [];
    this.travel = 0;
    this.notice = undefined;
  }

  preload() {
    preloadStageShared(this);
    preloadEventHeader(this, this.athleteId);
    preloadCounterAthlete(this, this.athleteId);
    preloadTrialArt(this, 'sort_', 'hub_sort');
    loadFestivalArt(this, [...new Set(this.content.rounds.tiers.flatMap((t) => [...t.left, ...t.right]))].map(itemKey));
  }

  create() {
    if (this.input.manager.pointersTotal < 3) this.input.addPointer(3 - this.input.manager.pointersTotal); // 양손 엄지로 번갈아 탭
    this.kitchen = mountKitchenBackdrop(this, 'bg_clean', COUNTER_Y, 'table');
    this.athlete = new CounterAthlete(this, this.athleteId, {
      edgeY: COUNTER_Y, height: 330, depth: D.athlete, reduceMotion: this.reduceMotion, x: CENTER,
    });
    this.add.image(CENTER, BELT.y, 'sort_belt').setOrigin(0.5, 0).setDisplaySize(BELT.w, BELT.h).setDepth(D.belt);
    const inner = BELT.h - BELT.inset * 2 - 20;
    for (let i = 0; i < Math.floor(inner / SLAT_GAP); i++) this.slats.push(this.add.image(CENTER, 0, 'sort_slat').setDepth(D.slat));
    this.pads = { left: this.buildPad('left'), right: this.buildPad('right') };
    // 화면 절반 전체가 버튼이다. 반응 게임이라 누르는 순간 판정한다.
    for (const side of SIDES) {
      const w = this.scale.width / 2;
      this.add.zone(side === 'left' ? w / 2 : w * 1.5, (COUNTER_Y + this.scale.height) / 2, w, this.scale.height - COUNTER_Y)
        .setInteractive({ useHandCursor: true }).on('pointerdown', () => this.tap(side));
    }
    this.hud = new StageHud(this, {
      event: 'sort', copy: COPY, rounds: this.content.rounds.count, fb: this.fb, athleteId: this.athleteId,
      canPause: () => this.phase === 'playing', tournament: this.tournament,
    });
    this.startRound(0);
  }

  private buildPad(side: SortSide) {
    const { w, h } = PAD;
    const dir = side === 'left' ? -1 : 1;
    const g = this.add.graphics();
    g.fillStyle(toInt(MENU_COLOR.primaryEdge)).fillRoundedRect(-w / 2, -h / 2 + 8, w, h, 34);
    g.fillStyle(toInt(MENU_COLOR.primary)).fillRoundedRect(-w / 2, -h / 2, w, h, 34);
    g.fillStyle(toInt(MENU_COLOR.white));
    g.fillTriangle(dir * 46, 0, dir * 2, -32, dir * 2, 32).fillRoundedRect(dir > 0 ? -44 : -4, -12, 48, 24, 6);
    return this.add.container(PAD.x[side], PAD.y, [g]).setDepth(D.pad);
  }

  private startRound(index: number) {
    this.round = makeSortRound(this.content, this.seed, index);
    this.run = startSortRun(this.content, this.run.combo, this.run.score);
    this.phase = 'playing';
    this.clock = 0;
    this.swaps = 0;
    this.warned = 0;
    this.slide = 0;
    this.made[index] = [];
    this.athlete.setMood('focus');
    this.notice?.destroy();
    this.crates.forEach((c) => { this.tweens.killTweensOf(c.root); c.root.destroy(); });
    this.crates = [this.buildCrate(this.round.tier.left, 'sort_crate_a', 'left'), this.buildCrate(this.round.tier.right, 'sort_crate_b', 'right')];
    this.line.forEach((l) => { l.image.destroy(); l.shine?.destroy(); });
    this.line = [];
    this.fillLine();
    this.hud.showHint(COPY.hints[index]);
    this.refreshHud();
  }

  private buildCrate(kinds: readonly string[], texture: string, side: SortSide): Crate {
    const { w, h, x, y } = CRATE;
    const back = this.add.image(0, 0, 'sort_crate_back').setOrigin(0.5, 1).setDisplaySize(w, h);
    const front = this.add.image(0, 0, texture).setOrigin(0.5, 1).setDisplaySize(w, h);
    const shadow = this.add.ellipse(0, -4, w * 0.94, 26, toInt(MENU_COLOR.shadow), 0.24);
    const size = signSize(kinds.length);
    const signs = kinds.map((kind, i) => this.add.image((i - (kinds.length - 1) / 2) * (size + 2), SIGN_Y, itemKey(kind)).setDisplaySize(size, size));
    const root = this.add.container(x[side], y, [shadow, back, front, ...signs]).setDepth(D.crate);
    if (!this.reduceMotion) {
      root.setScale(0.8);
      this.tweens.add({ targets: root, scale: 1, duration: 260, ease: 'Back.easeOut' });
    }
    return { root, heap: [], front, count: 0 };
  }

  private fillLine() {
    while (this.line.length < LINE.length) {
      const item = this.round.items[this.run.cursor + this.line.length];
      if (!item) return;
      const image = this.add.image(CENTER, 0, itemKey(item.kind)).setDepth(D.item);
      const shine = item.gold ? this.add.image(CENTER, 0, 'sort_shine').setDepth(D.item - 1) : undefined;
      this.line.push({ item, image, shine });
    }
  }

  private refreshHud() {
    this.hud.refresh({ round: this.round.index, score: this.run.score, combo: this.run.combo, done: 0, total: 0 });
  }

  update(_t: number, delta: number) {
    if (this.phase === 'done') return;
    if (this.phase === 'playing') {
      this.clock += delta / 1000;
      this.watchSwap();
      const { sec } = this.round.tier;
      const left = 1 - this.clock / sec;
      this.hud.setBar(left, left > 0.25);
      if (this.clock >= sec) this.endRound();
    }
    this.slide = this.reduceMotion ? 0 : Math.max(0, this.slide - delta / 90);
    this.drawLine();
  }

  private drawLine() {
    const stunned = this.clock < this.run.stunUntil;
    this.line.forEach(({ image, shine }, i) => {
      const next = Math.min(LINE.length - 1, i + 1);
      const extra = i === LINE.length - 1 ? 70 : LINE[next] - LINE[i];
      const y = FRONT.y - LINE[i] - extra * this.slide;
      const size = Phaser.Math.Linear(LINE_SIZE[i], LINE_SIZE[next], this.slide);
      image.setPosition(CENTER, y).setDisplaySize(size, size).setAlpha(i === LINE.length - 1 ? 1 - this.slide : 1);
      shine?.setPosition(CENTER, y).setDisplaySize(size * 1.5, size * 1.5).setAlpha(image.alpha);
    });
    const top = BELT.y + BELT.inset + 14;
    const span = this.slats.length * SLAT_GAP;
    this.slats.forEach((slat, i) => slat.setY(top + 14 + ((i * SLAT_GAP + this.travel - this.slide * LINE[1]) % span + span) % span));
    const ready = this.phase === 'playing' && !stunned && !isSwapping(this.content, this.round, this.clock);
    for (const side of SIDES) this.pads[side].setAlpha(ready || this.clock < this.content.leadSec ? 1 : 0.45);
  }

  // ---- 상자 자리 바꾸기 ----
  private watchSwap() {
    const { swapWarnSec, swapSec } = this.content;
    const { swapAt } = this.round.tier;
    if (this.warned < swapAt.length && this.clock >= swapAt[this.warned] - swapWarnSec) {
      this.warned += 1;
      this.fb.fire('sort_warn');
      this.notice?.destroy();
      const label = stageLabel(this, CENTER, NOTICE_Y, COPY.swap, 56, D.fx + 5, TRIAL_FEEDBACK.gold).setStroke(MENU_COLOR.paper, 12);
      this.notice = label;
      if (!this.reduceMotion) {
        label.setScale(0.6);
        this.tweens.add({ targets: label, scale: 1, duration: 180, ease: 'Back.easeOut' });
        this.tweens.add({ targets: this.crates.map((c) => c.root), angle: { from: -3, to: 3 }, duration: 75, yoyo: true, repeat: 5,
          onComplete: () => this.crates.forEach((c) => c.root.setAngle(0)) });
      }
      this.time.delayedCall((swapWarnSec + swapSec) * 1000, () => label.destroy());
    }
    const swaps = swapsBy(this.round, this.clock);
    if (swaps === this.swaps) return;
    this.swaps = swaps;
    this.fb.fire('sort_swap');
    this.crates.forEach(({ root }, i) => {
      const to = CRATE.x[(i === 0) === (swaps % 2 === 0) ? 'left' : 'right'];
      this.tweens.killTweensOf(root);
      root.setAngle(0).setScale(1);
      if (this.reduceMotion) { root.setX(to); return; }
      // 한 상자는 앞으로, 다른 상자는 뒤로 돌아 서로 비켜 간다
      const from = root.x;
      const lift = i === 0 ? 70 : -190;
      root.setDepth(i === 0 ? D.fly + 1 : D.item + 2);
      this.tweens.addCounter({ from: 0, to: 1, duration: swapSec * 1000 - 60, ease: 'Sine.easeInOut', onUpdate: (tw) => {
        const k = tw.getValue() ?? 0;
        if (root.active) root.setPosition(Phaser.Math.Linear(from, to, k), CRATE.y + Math.sin(k * Math.PI) * lift);
      }, onComplete: () => { if (root.active) root.setPosition(to, CRATE.y).setDepth(D.crate); } });
    });
  }

  // ---- 나누기 ----
  private tap(side: SortSide) {
    if (this.fb.isSoundOn()) this.fb.unlock();
    if (this.phase !== 'playing' || !canSort(this.content, this.round, this.run, this.clock)) return;
    const pad = this.pads[side];
    this.tweens.killTweensOf(pad);
    pad.setScale(1);
    if (!this.reduceMotion) this.tweens.add({ targets: pad, scale: 0.93, duration: 45, yoyo: true });
    const result = tapSort(this.content, this.round, this.run, side, this.clock)!;
    const { outcome, item, score } = result;
    const front = this.line.shift()!;
    front.shine?.destroy();
    this.fillLine();
    this.slide = 1;
    this.travel += LINE[1];
    const x = CRATE.x[side];
    const flashY = CRATE.y - CRATE.h - 78;
    this.hud.showHint(this.run.cursor >= 6 ? undefined : COPY.hints[this.round.index]);
    if (outcome === 'wrong') {
      this.flawed = true;
      this.fb.fire('sort_wrong');
      this.athlete.react('sad', this.content.stunSec * 1000 + 200);
      this.hud.flash(x, flashY, COPY.outcome.wrong, TRIAL_FEEDBACK.bad, 42, score, this.reduceMotion);
      this.bounceOff(front.image, side);
    } else {
      this.total += 1;
      this.made[this.round.index].push(item.kind);
      if (item.gold) this.fb.fire('sort_gold');
      else if (outcome === 'perfect') this.fb.firePitched('sort_perfect', this.run.combo);
      else this.fb.fire('sort_good');
      this.hud.flash(x, flashY, item.gold ? COPY.outcome.gold : COPY.outcome[outcome], item.gold ? TRIAL_FEEDBACK.gold : TRIAL_FEEDBACK[outcome],
        outcome === 'perfect' ? 42 : 36, score, this.reduceMotion);
      if (item.gold || this.run.combo % 10 === 0) this.athlete.react('happy', 480);
      this.flyIn(front.image, this.crates[this.round.tier.left.includes(item.kind) ? 0 : 1], item);
    }
    this.refreshHud();
  }

  private flyIn(image: Phaser.GameObjects.Image, crate: Crate, item: SortItem) {
    const land = () => {
      image.destroy();
      if (!crate.root.active) return;
      const [hx, hy] = HEAP[crate.count % HEAP.length];
      crate.count += 1;
      const piece = this.add.image(hx, hy - CRATE.h + 34, itemKey(item.kind)).setDisplaySize(HEAP_SIZE, HEAP_SIZE).setAngle((item.index * 47) % 50 - 25);
      // 뒤판과 앞판 사이에, 위쪽 자리일수록 뒤에 놓는다. 자리가 다 차면 오래된 것과 바꾼다.
      if (crate.heap.length >= HEAP.length) crate.heap.shift()!.destroy();
      crate.heap.push(piece);
      crate.root.addAt(piece, 2);
      [...crate.heap].sort((a, b) => b.y - a.y).forEach((p) => crate.root.moveTo(p, 2));
      if (this.reduceMotion || this.tweens.isTweening(crate.root)) return;
      this.tweens.add({ targets: crate.root, scaleX: 1.05, scaleY: 0.94, duration: 55, yoyo: true, onComplete: () => crate.root.active && crate.root.setScale(1) });
    };
    if (this.reduceMotion) { land(); return; }
    image.setDepth(D.fly);
    const [sx, sy, scale] = [image.x, FRONT.y, image.scaleX];
    this.tweens.addCounter({ from: 0, to: 1, duration: FLY_MS, ease: 'Quad.easeOut', onUpdate: (tw) => {
      const k = tw.getValue() ?? 0;
      image.setPosition(Phaser.Math.Linear(sx, crate.root.x, k), Phaser.Math.Linear(sy, CRATE.y - CRATE.h + 40, k) - Math.sin(k * Math.PI) * 70)
        .setScale(scale * (1 - 0.4 * k)).setAngle(k * (crate.root.x < CENTER ? -140 : 140)).setAlpha(1);
    }, onComplete: land });
  }

  /** 틀린 상자에 부딪혀 튕겨 나간다. */
  private bounceOff(image: Phaser.GameObjects.Image, side: SortSide) {
    if (this.reduceMotion) { image.destroy(); return; }
    const dir = side === 'left' ? -1 : 1;
    image.setDepth(D.fly);
    this.tweens.add({ targets: image, x: CENTER + dir * 130, y: FRONT.y - 30, duration: 110, ease: 'Quad.easeOut', onComplete: () => {
      this.tweens.add({ targets: image, x: CENTER + dir * 40, y: this.scale.height + 90, angle: -dir * 220, duration: 380, ease: 'Quad.easeIn', onComplete: () => image.destroy() });
    } });
    this.cameras.main.shake(130, 0.006);
  }

  private endRound() {
    this.phase = 'rounddone';
    this.fb.fire('sort_round');
    this.athlete.react('happy', 600);
    const next = this.round.index + 1;
    this.time.delayedCall(this.reduceMotion ? 500 : 900, () => {
      if (next >= this.content.rounds.count) this.showDone();
      else this.startRound(next);
    });
  }

  private showDone() {
    this.phase = 'done';
    this.hud.hide();
    this.notice?.destroy();
    this.children.list.filter((o) => 'depth' in o && (o.depth as number) >= D.belt && (o.depth as number) <= D.pad)
      .forEach((o) => (o as Phaser.GameObjects.Image).setVisible(false));
    const { score } = this.run;
    const newBest = score > this.best;
    if (newBest) { this.best = score; writeBestScore(BEST_KEY, score); }
    const medal = sortMedal(this.content, score);
    if (this.tournament) { reportTournamentResult(this, this.tournament, score, medal); return; }
    recordAthleteResults(this.athleteId, [{ event: 'sort', score, medal }]);
    showCounterResult(this, {
      event: 'sort', copy: COPY, athleteId: this.athleteId, athlete: this.athlete, kitchen: this.kitchen,
      score, best: this.best, newBest, medal, next: sortPointsToNext(this.content, score),
      thumb: { key: 'hub_sort', width: 197, height: 184 }, depth: D.done, fb: this.fb,
      finaleCue: !this.flawed && this.total >= JUICE.finale.minJudgments ? 'sort_perfect' : undefined,
    });
    this.made.forEach((kinds, i) => this.shelve(kinds, i));
  }

  /** 라운드마다 한쪽 상자를 담은 만큼 채워 올린다(빨강·파랑 번갈아). */
  private shelve(kinds: string[], index: number) {
    const slot = { event: 'sort', index, count: this.content.rounds.count, depth: D.done + 2, reduceMotion: this.reduceMotion, shadow: 110 };
    const tier = this.content.rounds.tiers[index];
    const labels = index % 2 ? tier.right : tier.left;
    const mine = kinds.filter((k) => labels.includes(k));
    const fill = Math.min(HEAP.length, Math.ceil(mine.length / tier.sec * HEAP.length)); // 한쪽에 1초당 하나꼴이면 가득
    shelveItem(this, slot, { width: 260, height: 300, below: 4, scale: 0.5 }, (pen) => {
      const { w, h } = CRATE;
      pen.draw('sort_crate_back', 0, 0, w, h, { up: h });
      for (let i = fill - 1; i >= 0; i--) {
        const [x, y] = HEAP[i];
        pen.draw(itemKey(mine[mine.length - 1 - i]), x, y - h + 34 + HEAP_SIZE / 2, HEAP_SIZE, HEAP_SIZE, { up: HEAP_SIZE, deg: (i * 47) % 40 - 20 });
      }
      pen.draw(index % 2 ? 'sort_crate_b' : 'sort_crate_a', 0, 0, w, h, { up: h });
      const size = signSize(labels.length);
      labels.forEach((kind, i) => pen.draw(itemKey(kind), (i - (labels.length - 1) / 2) * (size + 2), SIGN_Y + size / 2, size, size, { up: size }));
    });
  }
}
