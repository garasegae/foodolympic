import Phaser from 'phaser';
import {
  validateServeContent,
  makeServeRound,
  orderSeconds,
  resolveOrder,
  serveMedal,
  servePointsToNext,
  NEUTRAL_SERVE_MODS,
  type ServeContent,
  type ServeRound,
  type ServeMods,
} from '../engine/serve';
import { MENU_COLOR, SERVE_FEEDBACK, TRIAL_FEEDBACK } from './palette';
import { FONT, TEX, toInt } from './art';
import { mountKitchenBackdrop, type KitchenBackdrop } from './kitchenBackdrop';
import { CounterAthlete, preloadCounterAthlete } from './counterAthlete';
import { paintTexture, preloadShelfPlate, shelveItem, showCounterResult } from './counterResult';
import { loadFestivalArt, serveFeedback } from './festivalEventArt';
import { DISH_SIZE, dishTop, drawDish } from './serveDish';
import { EVENT_HEADER, preloadEventHeader, createEventHeaderControls } from './pause';
import rawServe from '../content/serve-order.json';
import { preloadShelfArt } from './shelfArt';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { getActiveAthlete, recordAthleteResults } from '../meta/economy';
import { JUICE } from './juice';

const BEST_KEY = 'foodolympic.serve.best.v1';
const COUNTER_Y = 860;       // 조리대 끝선
const ATHLETE_HEIGHT = 372;  // 원화 한 변의 표시 크기
const D = { athlete: 2, dish: 12, chip: 16, order: 20, fx: 60, hud: 100, done: 200 };
const COPY = menu.serve;
const TICKET = { width: 648, top: 286, height: 214, inset: 28, chipY: 429, chipGap: 9 };
const PALETTE_BUTTON = { height: 128, gap: 22, bottom: 1248 };
const ROW_WIDTH = 632; // 재료 버튼 한 줄의 폭
const DISH = { x: 430, y: 960, scale: 0.6, step: 480, lanes: 3, slide: 240, fade: 140 } as const; // 조립 중인 접시(그림 아랫변). step: 앞뒤 접시 간격

const SWAP_NOTICE_Y = 716; // 등급·점수(540~603)와 접시 사이
const LATE_AT = 0.25; // 시간이 이 비율 밑으로 남으면 빨갛게 알린다

type Phase = 'playing' | 'rounddone' | 'done';
interface IngredientButton {
  idx: number;
  cx: number;
  cy: number;
  width: number;
  box: Phaser.GameObjects.Container;
  frame: Phaser.GameObjects.Graphics;
  release?: Phaser.Time.TimerEvent;
}

/** 주문 순서대로 재료를 탭해 요리를 완성·서빙한다. 제한시간 안에 못 하면 실패. */
export class ServeScene extends Phaser.Scene {
  private content!: ServeContent;
  private best = 0;
  private seed = 0;
  private reduceMotion = false;
  private phase: Phase = 'playing';
  private roundIndex = 0;
  private round!: ServeRound;
  private combo = 0;
  private totalScore = 0;
  private judged = 0; // 서빙한 주문 수(피날레 조건)
  private flawed = false;
  private athleteId = 'gimbap';
  private tournament?: TournamentCtx;
  private made: number[][] = []; // 라운드마다 마지막으로 완성한 주문(결과 진열용)
  private dish?: Phaser.GameObjects.Image;
  private dishSerial = 0;
  private dishBounce?: Phaser.Tweens.Tween;
  private dishEntry: number = DISH.x - DISH.step; // 다음 접시가 출발할 자리
  private kitchen!: KitchenBackdrop;
  private athlete!: CounterAthlete;
  private mods: ServeMods = NEUTRAL_SERVE_MODS;

  private orderIndex = 0;
  private taps: number[] = []; // 현재 주문에 누른 재료열
  private matched = 0; // 레시피에서 맞춘 칸 수(= pointer)
  private timeLeft = 0;
  private orderTime = 0;
  private grace = 0; // 새 주문 직후 앞 주문의 남은 탭을 무시하는 시간(초)
  private swapLeft = 0; // 버튼이 자리를 바꾸는 중이면 남은 시간(초)

  private readonly fb = serveFeedback;
  private roundText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private comboText!: Phaser.GameObjects.Text;
  private progress!: Phaser.GameObjects.Graphics;
  private hud!: Phaser.GameObjects.Container;
  private orderLabel!: Phaser.GameObjects.Text;
  private ticket!: Phaser.GameObjects.Graphics;
  private orderLayer!: Phaser.GameObjects.Container;
  private timerBar!: Phaser.GameObjects.Graphics;
  private buttons: IngredientButton[] = [];
  private buttonLayer!: Phaser.GameObjects.Container;
  private gradeLabel?: Phaser.GameObjects.Text;

  constructor() { super('serve'); }

  init(data: { athleteId?: string; seed?: number; tournament?: TournamentCtx } = {}) {
    this.content = validateServeContent(rawServe);
    this.best = this.readBest();
    this.seed = data.seed ?? (Date.now() >>> 0);
    this.tournament = data.tournament;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? getActiveAthlete();
    this.fb.refreshPreferences();
    this.made = [];
    this.dish = undefined;
    this.dishBounce = undefined;
    this.dishEntry = DISH.x - DISH.step;
    this.dishSerial = 0;
    this.totalScore = 0;
    this.combo = 0;
    this.judged = 0;
    this.flawed = false;
    this.orderIndex = 0;
    this.taps = [];
    this.matched = 0;
    this.buttons = [];
    this.gradeLabel = undefined;
  }

  preload() {
    const shared = ['bg_clean', 'medal_gold', 'medal_silver', 'medal_bronze'];
    for (const key of shared) {
      if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    }
    preloadEventHeader(this, this.athleteId);
    preloadCounterAthlete(this, this.athleteId);
    preloadShelfPlate(this);
    preloadShelfArt(this, 'serve_');
    loadFestivalArt(this, [
      ...this.content.ingredients.map((_, index) => this.ingredientTexture(index)),
      'serve_check', 'serve_fx_perfect', 'serve_fx_mistake', 'hub_thumb_serve',
    ]);
  }

  create() {
    if (this.input.manager.pointersTotal < 3) this.input.addPointer(3 - this.input.manager.pointersTotal); // 양손 엄지로 번갈아 탭
    this.kitchen = mountKitchenBackdrop(this, 'bg_clean', COUNTER_Y);
    this.athlete = new CounterAthlete(this, this.athleteId, {
      edgeY: COUNTER_Y, height: ATHLETE_HEIGHT, depth: D.athlete, reduceMotion: this.reduceMotion,
    });
    const x = this.content.world.width / 2;
    this.ticket = this.panel(x, TICKET.top + TICKET.height / 2, TICKET.width, TICKET.height, D.order);
    this.timerBar = this.add.graphics().setDepth(D.order + 1);
    this.orderLayer = this.add.container(0, 0).setDepth(D.order + 2);
    this.buttonLayer = this.add.container(0, 0).setDepth(D.chip);
    this.buildHud();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      document.body.classList.remove('game-overlay');
    });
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
      event: 'serve', fb: this.fb,
      athleteId: () => this.athleteId, tournament: this.tournament, canPause: () => this.phase === 'playing',
      badge: false,
    });
    const matchPanel = this.panel(x, 198, 656, 106, D.hud);
    this.roundText = this.label(57, 175, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 175, '', 39, D.hud + 1).setOrigin(1, 0.5);
    this.comboText = this.label(57, 222, '', 28, D.hud + 1, MENU_COLOR.secondary).setOrigin(0, 0.5);
    this.progress = this.add.graphics().setDepth(D.hud + 1);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...controls, matchPanel,
      this.roundText, this.scoreText, this.comboText, this.progress]).setDepth(D.hud);
    this.orderLabel = this.label(x, 325, '', 31, D.order + 1, MENU_COLOR.primaryEdge);
  }

  private refreshHud() {
    this.roundText.setText(`${COPY.round} ${this.roundIndex + 1}/${this.content.rounds.count}`);
    this.scoreText.setText(`${COPY.score} ${this.totalScore.toLocaleString('ko-KR')}`);
    this.comboText.setText(this.combo > 1 ? `${COPY.combo} ${this.combo}` : '');
    const count = this.round.orders.length;
    const step = Math.min(55, 374 / Math.max(1, count));
    const start = 658 - count * step;
    this.progress.clear();
    for (let i = 0; i < count; i++) {
      const filled = i < this.orderIndex;
      this.progress.fillStyle(toInt(filled ? MENU_COLOR.primary : MENU_COLOR.inactive))
        .fillRoundedRect(start + i * step, 215, step - Math.min(7, step * 0.25), 14, 6);
    }
  }

  private startRound(index: number) {
    this.roundIndex = index;
    this.combo = 0;
    this.orderIndex = 0;
    this.swapLeft = 0;
    this.round = makeServeRound(this.content, this.seed, index);
    this.made[index] = [];
    this.phase = 'playing';
    this.buildButtons();
    this.refreshHud();
    this.beginOrder();
  }

  // 하단 재료 버튼(팔레트). 라운드마다 재구성(팔레트 크기 변동).
  private buildButtons() {
    this.buttons.forEach((button) => button.release?.remove());
    this.buttonLayer.removeAll(true);
    this.buttons = [];
    this.round.buttonOrder.forEach((id, p) => {
      const { x: cx, y: cy, width: bw } = this.buttonSlot(p);
      const button = { idx: id, cx, cy, width: bw, box: this.add.container(cx, cy), frame: this.add.graphics() };
      this.drawButton(button, false);
      // 표시 위치가 바뀌어도 주문표와 버튼은 같은 재료 id의 그림을 쓴다.
      const icon = this.add.image(0, 0, this.ingredientTexture(id)).setDisplaySize(96, 96);
      const zone = this.add.zone(0, 0, bw, PALETTE_BUTTON.height).setInteractive({ useHandCursor: true });
      zone.setData('ui', true);
      zone.on('pointerdown', () => this.onTap(id)); // 속도 종목이라 손을 뗄 때가 아니라 누르는 순간 담는다
      button.box.add([button.frame, icon, zone]);
      this.buttonLayer.add(button.box);
      this.buttons.push(button);
    });
  }

  /** 버튼 자리 p의 중심과 폭. */
  private buttonSlot(p: number) {
    const palette = this.round.palette;
    const x = this.content.world.width / 2;
    const perRow = palette > 6 ? 4 : Math.min(3, palette); // 접시를 가리지 않게 두 줄까지만
    const rows = Math.ceil(palette / perRow);
    const { height: bh, gap, bottom } = PALETTE_BUTTON;
    const bw = perRow > 3 ? (ROW_WIDTH - gap * 3) / 4 : (ROW_WIDTH - gap * 2) / 3;
    const topY = bottom - rows * bh - (rows - 1) * gap;
    const row = Math.floor(p / perRow);
    const inRow = Math.min(perRow, palette - row * perRow);
    const rowW = inRow * bw + (inRow - 1) * gap;
    return { x: x - rowW / 2 + bw / 2 + (p % perRow) * (bw + gap), y: topY + bh / 2 + row * (bh + gap), width: bw };
  }

  /** 라운드 중 버튼 자리를 바꾼다. 움직이는 동안 시간은 멈추고 탭은 받지 않는다. */
  private swapButtons() {
    const layout = this.round.layouts[this.orderIndex];
    if (layout === this.round.layouts[this.orderIndex - 1]) return;
    this.swapLeft = this.content.swapSec;
    this.grace = 0; // 자리를 바꾸는 동안 이미 걸러졌다. 멈추면 바로 누를 수 있다
    const duration = this.reduceMotion ? 0 : this.swapLeft * 1000 - 80;
    this.fb.fire('serve_swap');
    layout.forEach((id, p) => {
      const button = this.buttons.find((b) => b.idx === id)!;
      const { x, y } = this.buttonSlot(p);
      button.cx = x;
      button.cy = y;
      if (duration) this.tweens.add({ targets: button.box, x, y, duration, ease: 'Sine.easeInOut' });
      else button.box.setPosition(x, y);
    });
    const label = this.label(this.content.world.width / 2, SWAP_NOTICE_Y, COPY.swap, 50, D.fx + 3, TRIAL_FEEDBACK.gold)
      .setStroke(MENU_COLOR.paper, 12);
    this.time.delayedCall(this.swapLeft * 1000 + 150, () => label.destroy());
  }

  private ingredientTexture(index: number): string {
    return `serve_ingredient_${this.content.ingredients[index]}`;
  }

  private drawButton({ frame, width: w }: Pick<IngredientButton, 'frame' | 'width'>, pressed: boolean) {
    const { height: h } = PALETTE_BUTTON;
    const left = -w / 2;
    const top = -h / 2;
    frame.clear();
    frame.fillStyle(toInt(MENU_COLOR.shadow), 0.28).fillRoundedRect(left, top + 6, w, h, 22);
    frame.fillStyle(toInt(pressed ? MENU_COLOR.courtTint : MENU_COLOR.paper)).fillRoundedRect(left, top, w, h, 22);
    frame.lineStyle(4, toInt(pressed ? MENU_COLOR.primary : MENU_COLOR.paperEdge))
      .strokeRoundedRect(left, top, w, h, 22);
  }

  private beginOrder(dishDelay = 0) {
    this.taps = [];
    this.matched = 0;
    this.grace = this.content.graceSec;
    this.orderTime = orderSeconds(this.content, this.round, this.orderIndex);
    this.timeLeft = this.orderTime;
    this.orderLabel.setText(`${COPY.orderLabel} ${this.orderIndex + 1}/${this.round.orders.length} · ${this.roundIndex + this.orderIndex === 0 ? COPY.tap : COPY.fastHint}`);
    this.drawOrder();
    this.freshDish(dishDelay);
    if (this.orderIndex > 0) this.swapButtons();
  }

  // 현재 주문의 레시피를 재료 칩 행으로 그린다(맞춘 칸은 체크 표시).
  private drawOrder() {
    this.orderLayer.removeAll(true);
    const recipe = this.round.orders[this.orderIndex].recipe;
    const x = this.content.world.width / 2;
    const { chipY: y, chipGap: gap, width, inset } = TICKET;
    const size = Math.min(80, Math.floor((width - inset * 2 - (recipe.length - 1) * gap) / recipe.length));
    const total = recipe.length * size + (recipe.length - 1) * gap;
    const startX = x - total / 2 + size / 2;
    recipe.forEach((ing, i) => {
      const cx = startX + i * (size + gap);
      const done = i < this.matched;
      const g = this.add.graphics();
      const next = i === this.matched;
      g.fillStyle(toInt(done ? MENU_COLOR.courtTint : MENU_COLOR.white))
        .fillRoundedRect(cx - size / 2, y - size / 2, size, size, 14);
      g.lineStyle(next ? 5 : 2, toInt(next ? MENU_COLOR.primary : MENU_COLOR.paperEdge))
        .strokeRoundedRect(cx - size / 2, y - size / 2, size, size, 14);
      const icon = this.add.image(cx, y, this.ingredientTexture(ing))
        .setDisplaySize(size * 0.87, size * 0.87).setAlpha(done ? 0.5 : 1);
      this.orderLayer.add([g, icon]);
      if (done) {
        const badge = this.add.image(cx + size * 0.28, y + size * 0.28, 'serve_check')
          .setDisplaySize(size * 0.4, size * 0.4);
        this.orderLayer.add(badge);
      }
    });
  }

  private onTap(idx: number) {
    if (this.fb.isSoundOn()) this.fb.unlock();
    if (this.phase !== 'playing' || this.swapLeft > 0 || this.orderTime - this.timeLeft < this.grace) return;
    const recipe = this.round.orders[this.orderIndex].recipe;
    this.taps.push(idx);
    const btn = this.buttons.find((b) => b.idx === idx);
    if (btn) {
      btn.release?.remove();
      this.drawButton(btn, true);
      btn.release = this.time.delayedCall(90, () => this.drawButton(btn, false));
    }

    if (idx === recipe[this.matched]) {
      this.matched += 1;
      this.paintDish(recipe.slice(0, this.matched));
      if (this.matched >= recipe.length) this.completeOrder();
      else {
        this.fb.firePitched('serve_tap', this.matched);
        this.drawOrder();
      }
    } else {
      // 틀린 재료 — 실수(진행은 안 함). 깜빡 경고.
      this.flashGrade(COPY.mistake, SERVE_FEEDBACK.mistake, 40, this.content.world.width / 2, 540);
      this.athlete.react('sad', 480);
      this.fb.fire('serve_mistake');
      this.orderFx('serve_fx_mistake');
      if (btn && !this.reduceMotion) this.cameras.main.shake(90, 0.004);
    }
  }

  private completeOrder() {
    const res = resolveOrder(this.content, this.round, this.orderIndex, this.taps, this.combo, this.mods, this.timeLeft / this.orderTime);
    this.totalScore += res.score;
    this.made[this.roundIndex] = [...this.round.orders[this.orderIndex].recipe];
    this.clearDish(true);
    this.athlete.react('happy', 520);
    if (res.perfect) {
      this.combo += 1;
      this.judged += 1;
      this.flashGrade(res.fast ? COPY.fast : COPY.perfect, res.fast ? TRIAL_FEEDBACK.gold : SERVE_FEEDBACK.perfect, res.fast ? 60 : 50, this.content.world.width / 2, 540);
      this.fb.firePitched('serve_perfect', this.combo);
      this.orderFx('serve_fx_perfect');
    } else {
      this.combo = 0;
      this.flawed = true;
      this.judged += 1;
      this.flashGrade(COPY.served, SERVE_FEEDBACK.good, 46, this.content.world.width / 2, 540);
      this.fb.fire('serve_complete');
    }
    this.floatScore(res.score, this.content.world.width / 2, 603);
    this.advanceOrder();
  }

  private failOrder() {
    // 시간 초과 — 미완성 제출(엔진이 0점·콤보 리셋 처리).
    this.combo = 0;
    this.flawed = true;
    this.flashGrade(COPY.timeout, SERVE_FEEDBACK.mistake, 46, this.content.world.width / 2, 540);
    this.clearDish(false);
    this.athlete.react('sad', 640);
    this.fb.fire('serve_timeout');
    this.orderFx('serve_fx_mistake');
    this.advanceOrder(DISH.fade); // 치우는 접시가 사라진 뒤 들어온다
  }

  private advanceOrder(dishDelay = 0) {
    this.orderIndex += 1;
    this.refreshHud();
    if (this.orderIndex >= this.round.orders.length) {
      this.orderLayer.removeAll(true);
      this.timerBar.clear();
      this.endRound();
    } else {
      this.beginOrder(dishDelay);
    }
  }

  update(_t: number, delta: number) {
    if (this.phase !== 'playing') return;
    if (this.swapLeft > 0) this.swapLeft = Math.max(0, this.swapLeft - delta / 1000);
    else this.timeLeft = Math.max(0, this.timeLeft - delta / 1000);
    this.drawTimer();
    this.athlete.setMood(this.timeLeft < this.orderTime * LATE_AT ? 'sad' : 'focus');
    if (this.timeLeft <= 0) this.failOrder();
  }

  private drawTimer() {
    const x = this.content.world.width / 2;
    const w = TICKET.width - TICKET.inset * 2;
    const y = 359;
    const frac = this.orderTime > 0 ? this.timeLeft / this.orderTime : 0;
    const g = this.timerBar.clear();
    g.fillStyle(toInt(MENU_COLOR.inactive)).fillRoundedRect(x - w / 2, y, w, 18, 9);
    const { fastAt } = this.content;
    const col = frac < LATE_AT ? SERVE_FEEDBACK.mistake : frac >= fastAt ? MENU_COLOR.brass : MENU_COLOR.primary;
    g.fillStyle(toInt(col)).fillRoundedRect(x - w / 2, y, Math.max(0, w * frac), 18, 9);
    // 번개 서빙 경계: 막대가 이 눈금까지 줄기 전에 완성하면 보너스
    g.fillStyle(toInt(MENU_COLOR.ink)).fillRoundedRect(x - w / 2 + w * fastAt - 3, y - 6, 6, 30, 3);
  }

  private orderFx(key: 'serve_fx_perfect' | 'serve_fx_mistake') {
    const fx = this.add.image(this.content.world.width / 2 - 144, 540, key)
      .setDisplaySize(64, 64).setDepth(D.fx);
    if (this.reduceMotion) this.time.delayedCall(230, () => fx.destroy());
    else this.tweens.add({ targets: fx, y: 506, alpha: 0, duration: 330, onComplete: () => fx.destroy() });
  }

  private flashGrade(text: string, color: string | number, size: number, x: number, y: number) {
    this.gradeLabel?.destroy();
    const c = typeof color === 'number' ? `#${color.toString(16).padStart(6, '0')}` : color;
    const label = this.label(x, y, text, size, D.fx + 2, c).setStroke(MENU_COLOR.paper, 9);
    this.gradeLabel = label;
    if (!this.reduceMotion) {
      label.setScale(0.7);
      this.tweens.add({ targets: label, scale: 1, duration: 150, ease: 'Back.easeOut' });
    }
    this.time.delayedCall(440, () => label.destroy());
  }

  private floatScore(score: number, x: number, y: number) {
    const sign = score < 0 ? '' : '+';
    const t = this.label(x, y, `${sign}${score.toLocaleString('ko-KR')}`, 34, D.fx,
      score <= 0 ? SERVE_FEEDBACK.mistake : MENU_COLOR.ink).setStroke(MENU_COLOR.paper, 8);
    if (this.reduceMotion) this.time.delayedCall(360, () => t.destroy());
    else this.tweens.add({ targets: t, y: y - 46, alpha: 0, duration: 460, ease: 'Quad.easeIn', onComplete: () => t.destroy() });
  }

  private endRound() {
    this.phase = 'rounddone';
    this.athlete.setMood('focus');
    const next = this.roundIndex + 1;
    const delay = this.reduceMotion ? 260 : 520;
    this.time.delayedCall(delay, () => {
      if (next >= this.content.rounds.count) this.showDone();
      else this.startRound(next);
    });
  }

  private showDone() {
    this.phase = 'done';
    this.hud.setVisible(false);
    this.ticket.setVisible(false);
    this.dish?.destroy();
    this.dish = undefined;
    this.buttons.forEach((button) => button.release?.remove());
    this.buttonLayer.removeAll(true);
    this.orderLayer.removeAll(true);
    this.timerBar.clear();
    this.orderLabel.setVisible(false);
    const newBest = this.totalScore > this.best;
    if (newBest) {
      this.best = this.totalScore;
      try { localStorage.setItem(BEST_KEY, String(this.best)); } catch { /* 세션 기록 유지 */ }
    }
    const medal = serveMedal(this.content, this.totalScore);
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, medal); return; }
    recordAthleteResults(this.athleteId, [{ event: 'serve', score: this.totalScore, medal }]);
    const next = servePointsToNext(this.content, this.totalScore);
    showCounterResult(this, {
      event: 'serve', copy: COPY, athleteId: this.athleteId, athlete: this.athlete, kitchen: this.kitchen,
      score: this.totalScore, best: this.best, newBest, medal, next,
      thumb: { key: 'hub_thumb_serve', width: 184, height: 184 },
      depth: D.done, fb: this.fb,
      finaleCue: !this.flawed && this.judged >= JUICE.finale.minJudgments ? 'serve_perfect' : undefined,
    });
    this.made.forEach((made, i) => this.shelve(made, i));
  }

  private dishKey() { return `serve_dish_${this.dishSerial % DISH.lanes}`; } // 화면에 함께 있는 접시끼리 그림을 나눠 쓴다

  /** 빈 접시를 왼쪽에서 들여온다. 나가는 접시와 같은 속도로 움직여 간격이 유지된다. */
  private freshDish(delay = 0) {
    this.dishSerial += 1;
    this.paintDish([]);
    this.dish = this.add.image(DISH.x, DISH.y, this.dishKey()).setOrigin(0.5, 1)
      .setDisplaySize(DISH_SIZE.width * DISH.scale, DISH_SIZE.height * DISH.scale).setDepth(D.dish);
    if (this.reduceMotion) return;
    this.dish.x = this.dishEntry;
    this.dishEntry = DISH.x - DISH.step;
    this.tweens.add({ targets: this.dish, x: DISH.x, delay, duration: DISH.slide, ease: 'Sine.easeInOut' });
  }

  private paintDish(layers: readonly number[]) {
    paintTexture(this, this.dishKey(), DISH_SIZE, DISH.scale * 2, (pen) => drawDish(pen, layers.map((i) => this.ingredientTexture(i))));
    if (!layers.length || !this.dish || this.reduceMotion) return;
    const { dish } = this;
    const height = DISH_SIZE.height * DISH.scale / dish.height;
    this.dishBounce?.remove(); // 들어오는 움직임은 멈추지 않는다
    dish.scaleY = height;
    this.dishBounce = this.tweens.add({ targets: dish, scaleY: height * 0.94, duration: 60, yoyo: true });
  }

  /** 완성한 접시는 손님 쪽으로 나가고, 시간이 지난 접시는 치운다. */
  private clearDish(served: boolean) {
    const { dish } = this;
    this.dish = undefined;
    if (!dish) return;
    this.tweens.killTweensOf(dish);
    if (this.reduceMotion) { dish.destroy(); return; }
    if (served) this.dishEntry = dish.x - DISH.step; // 아직 들어오는 중에 완성해도 간격을 지킨다
    this.tweens.add({ targets: dish, ...(served ? { x: DISH.x + DISH.step } : { alpha: 0 }),
      duration: served ? DISH.slide : DISH.fade, ease: 'Sine.easeInOut', onComplete: () => dish.destroy() });
  }

  /** 라운드마다 마지막으로 완성한 주문을 올린다. */
  private shelve(recipe: number[], index: number) {
    const slot = { event: 'serve', index, count: this.content.rounds.count, depth: D.done + 2, reduceMotion: this.reduceMotion };
    shelveItem(this, slot, DISH_SIZE, (pen) => {
      drawDish(pen, recipe.map((i) => this.ingredientTexture(i)));
      if (recipe.length) pen.draw('shelf_serve_flag', 28, dishTop(recipe.length), 104, 156, { up: 150 }); // 완성 표시
    });
  }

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
}
