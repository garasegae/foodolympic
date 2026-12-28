import Phaser from 'phaser';
import {
  validateBurgerContent,
  makeBurgerRound,
  sliderX,
  resolveDrop,
  burgerMedal,
  burgerPointsToNext,
  canReturnToCenter,
  stackLean,
  NEUTRAL_BURGER_MODS,
  type BurgerContent,
  type BurgerRound,
  type BurgerMods,
  type Collapse,
  type StackLayer,
} from '../engine/burgerstack';
import { MENU_COLOR } from './palette';
import { FONT, TEX, toInt } from './art';
import { BURGER_ASSETS, INGREDIENTS, burgerFeedback, burgerTexture } from './burgerArt';
import { mountKitchenBackdrop, type KitchenBackdrop } from './kitchenBackdrop';
import { CounterAthlete, preloadCounterAthlete } from './counterAthlete';
import { bindMenuPress } from './menuPress';
import { attachPlayClock, type PlayClock } from './playClock';
import { EVENT_HEADER, preloadEventHeader, createEventHeaderControls } from './pause';
import rawBurger from '../content/burger-stack.json';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { getActiveAthlete, recordAthleteResults } from '../meta/economy';
import { JUICE, flawlessFinale } from './juice';

const BEST_KEY = 'foodolympic.burger.best.v1';
const SLIDER_Y = 328;
const PLATE_LIFT = 94;
const LAYER_OVERLAP = 16;
const COUNTER_Y = 1018;       // 조리대 끝선
const HINT_Y = 1236;          // 조리대 앞면
const ATHLETE_HEIGHT = 372;   // 원화 한 변의 표시 크기
const DODGE_LEAN = 0.18;      // 이만큼 쏠리면 선수가 반대쪽으로 비킨다
const HAPPY_MS = 720;
// 결과 화면: 조리대를 올리고 만든 버거를 진열한다.
const SHELF = { edgeY: 846, plateY: 976, spacing: 139, scale: 0.31, athleteHeight: 520 } as const;
const D = { athlete: 2, guide: 5, base: 10, layer: 20, active: 30, scrap: 35, fx: 60, hud: 100, done: 200 };
const COPY = menu.burger;
/** 한 라운드에서 남은 버거(결과 진열용). */
interface MadeBurger { layers: StackLayer[]; complete: boolean }
type Phase = 'playing' | 'resolving' | 'rounddone' | 'done';

/** 폭이 좁아져도 납작해 보이지 않게 줄인 윗빵 높이. */
function topBunHeight(halfW: number): number {
  const [width, height] = BURGER_ASSETS.burger_topbun.frameWorld;
  return height * (0.40 + 0.60 * halfW * 2 / width);
}

/** 입력과 연출을 연결하고, 판정·점수·메달은 햄버거 엔진의 결과를 표시한다. */
export class BurgerScene extends Phaser.Scene {
  private content!: BurgerContent;
  private best = 0;
  private seed = 0;
  private reduceMotion = false;
  private phase: Phase = 'playing';
  private roundIndex = 0;
  private round!: BurgerRound;
  private stack: StackLayer[] = [];
  private placed: Phaser.GameObjects.Image[] = [];
  private combo = 0;
  private totalScore = 0;
  private judged = 0;      // 손맛: 판정한 드롭 수
  private flawed = false;  // 손맛: 퍼펙트가 아닌 판정이 하나라도 있었는가
  private roundStartMs = 0;
  private playClock!: PlayClock;
  private lean = 0;     // 엔진이 알려준 현재 쏠림(-1..1)
  private danger = 0;   // 엔진이 알려준 위태로움(0..1)
  private tiltDeg = 0;  // 화면에 적용 중인 맨 윗층 기울기
  private falling?: Phaser.GameObjects.Container; // 쓰러지는 윗부분
  private athleteId = 'gimbap';
  private tournament?: TournamentCtx;
  private mods: BurgerMods = NEUTRAL_BURGER_MODS;
  private active?: Phaser.GameObjects.Image;
  private topBun?: Phaser.GameObjects.Image;
  private guide!: Phaser.GameObjects.Graphics;
  private roundText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private progress!: Phaser.GameObjects.Graphics;
  private hud!: Phaser.GameObjects.Container;
  private base!: Phaser.GameObjects.Container;
  private kitchen!: KitchenBackdrop;
  private athlete!: CounterAthlete;
  private hints: Record<'drop' | 'recover' | 'recoverSlow', Phaser.GameObjects.Container> = {} as never;
  private marks!: Phaser.GameObjects.Graphics; // 무너지기 직전 떨림 표시
  private made: MadeBurger[] = [];
  private perfectBadge?: Phaser.GameObjects.Image;

  constructor() {
    super('burger');
  }

  init(data: { athleteId?: string; seed?: number; tournament?: TournamentCtx } = {}) {
    this.content = validateBurgerContent(rawBurger);
    this.best = this.readBest();
    this.seed = data.seed ?? (Date.now() >>> 0); // 대회는 고정 시드 주입.
    this.tournament = data.tournament;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? getActiveAthlete();
    this.active = undefined;
    this.topBun = undefined;
    this.falling = undefined;
    this.perfectBadge = undefined;
    this.placed = [];
    this.made = [];
    this.totalScore = 0;
    this.judged = 0;
    this.flawed = false;
    burgerFeedback.refreshPreferences();
  }

  preload() {
    for (const key of Object.keys(BURGER_ASSETS) as (keyof typeof BURGER_ASSETS)[]) {
      if (!this.textures.exists(key)) this.load.image(key, burgerTexture(key));
    }
    const shared = ['bg_clean', 'fx_perfect', 'fx_spark_01', 'medal_gold', 'medal_silver', 'medal_bronze'];
    for (const key of shared) {
      if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    }
    preloadEventHeader(this, this.athleteId);
    preloadCounterAthlete(this, this.athleteId);
  }

  create() {
    this.playClock = attachPlayClock(this);
    this.kitchen = mountKitchenBackdrop(this, 'bg_clean', COUNTER_Y);
    this.athlete = new CounterAthlete(this, this.athleteId, {
      edgeY: COUNTER_Y, height: ATHLETE_HEIGHT, depth: D.athlete, reduceMotion: this.reduceMotion,
    });
    this.marks = this.add.graphics().setDepth(D.fx);
    this.guide = this.add.graphics().setDepth(D.guide);
    this.buildBase();
    this.buildHud();
    this.input.on('pointerdown', this.handleDrop, this);
    const surface = this.game.canvas.parentElement;
    const dropOutsideCanvas = (event: PointerEvent) => {
      if (event.target === surface && event.isPrimary && event.button === 0) this.tryDrop();
    };
    surface?.addEventListener('pointerdown', dropOutsideCanvas);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input.off('pointerdown', this.handleDrop, this);
      surface?.removeEventListener('pointerdown', dropOutsideCanvas);
      document.body.classList.remove('game-overlay');
    });
    this.startRound(0);
  }

  private handleDrop(_pointer: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) {
    if (!over.length) this.tryDrop();
  }

  private tryDrop() {
    if (this.phase !== 'playing') return;
    burgerFeedback.unlock();
    this.dropNow();
  }

  private readBest(): number {
    try {
      const best = Number(localStorage.getItem(BEST_KEY));
      return Number.isFinite(best) && best > 0 ? best : 0;
    } catch {
      return 0;
    }
  }

  private get plateY(): number {
    return this.content.base.topY - PLATE_LIFT;
  }

  private buildBase() {
    const { cx, halfWidth } = this.content.base;
    const topY = this.plateY;
    const [plateW, plateH] = BURGER_ASSETS.burger_plate.frameWorld;
    const shadow = this.add.ellipse(cx, topY + 81, plateW * 0.96, 56, toInt(MENU_COLOR.shadow), 0.22);
    const plate = this.add.image(cx, topY + 49, 'burger_plate').setDisplaySize(plateW, plateH);
    const bun = this.add.image(cx, topY, 'burger_base').setOrigin(0.5, 0)
      .setDisplaySize(halfWidth * 2, BURGER_ASSETS.burger_base.frameWorld[1]);
    this.base = this.add.container(0, 0, [shadow, plate, bun]).setDepth(D.base);
  }

  private buildHud() {
    const x = this.content.world.width / 2;
    const titlePanel = this.panel(x, EVENT_HEADER.y, EVENT_HEADER.width, EVENT_HEADER.height, D.hud);
    const title = this.label(56, EVENT_HEADER.y, COPY.title, 44, D.hud + 1).setOrigin(0, 0.5);
    const controls = createEventHeaderControls(this, {
      event: 'burger', fb: burgerFeedback,
      athleteId: () => this.athleteId, tournament: this.tournament, canPause: () => this.phase === 'playing',
      badge: false,
    });
    const matchPanel = this.panel(x, 198, 656, 106, D.hud);
    this.roundText = this.label(57, 175, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 175, '', 39, D.hud + 1).setOrigin(1, 0.5);
    const layers = this.label(57, 222, COPY.layers, 28, D.hud + 1, MENU_COLOR.secondary).setOrigin(0, 0.5);
    this.progress = this.add.graphics().setDepth(D.hud + 1);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...controls, matchPanel, this.roundText, this.scoreText, layers, this.progress])
      .setDepth(D.hud);
    for (const key of ['drop', 'recover', 'recoverSlow'] as const) {
      const text = this.label(x, HINT_Y, COPY[key], 34, 1);
      const plate = this.panel(x, HINT_Y, text.width + 48, 62, 0);
      this.hints[key] = this.add.container(0, 0, [plate, text]).setDepth(D.fx).setVisible(key === 'drop');
    }
  }

  private showHint(shown?: keyof typeof this.hints) {
    for (const [key, hint] of Object.entries(this.hints)) hint.setVisible(key === shown);
  }

  private refreshHud() {
    this.roundText.setText(`${COPY.round} ${this.roundIndex + 1}/${this.content.rounds.count}`);
    this.scoreText.setText(`${COPY.score} ${this.totalScore.toLocaleString('ko-KR')}`);
    const count = this.round.layers;
    const step = Math.min(55, 470 / count);
    this.progress.clear();
    for (let i = 0; i < count; i++) {
      const filled = i < this.stack.length;
      this.progress.fillStyle(toInt(filled ? MENU_COLOR.primary : MENU_COLOR.inactive))
        .fillRoundedRect(168 + i * step, 214, step - Math.min(7, step * 0.25), 17, 6);
    }
  }

  private startRound(index: number) {
    for (const layer of this.placed) {
      if (layer.active) layer.destroy();
    }
    this.falling?.destroy();
    this.falling = undefined;
    this.topBun?.destroy();
    this.topBun = undefined;
    this.placed = [];
    this.stack = [];
    this.lean = 0;
    this.danger = 0;
    this.tiltDeg = 0;
    this.combo = 0;
    this.athlete.setMood('focus');
    this.roundIndex = index;
    this.round = makeBurgerRound(this.content, this.seed, index);
    this.roundStartMs = this.playClock.now;
    this.phase = 'playing';
    this.refreshHud();
    this.spawnActive();
  }

  private spawnActive() {
    const ingredient = INGREDIENTS[this.stack.length % INGREDIENTS.length];
    this.active = this.add.image(this.sliderPosition(), SLIDER_Y, ingredient)
      .setDisplaySize(this.round.halfWidth * 2, this.content.layerHeight).setDepth(D.active);
  }

  private sliderPosition(): number {
    return sliderX(this.round, (this.playClock.now - this.roundStartMs) / 1000);
  }

  update(_time: number, delta: number) {
    this.updateTilt(delta);
    if (this.phase !== 'playing' || !this.active) return;
    const x = this.sliderPosition();
    this.active.x = x;
    this.guide.clear();
    const y = this.plateY - this.stack.length * this.content.layerHeight;
    // 세로 점선 정렬 가이드만 유지: 떨어지는 재료가 어디에 떨어질지(x) 표시.
    // (이전의 가로 폭 바는 맨 윗장이 이미 보여 중복 + 떠 보여서 제거)
    // 처음 중심선: 퍼펙트의 기준이라 항상 같은 자리에 보인다.
    const { cx } = this.content.base;
    this.guide.lineStyle(6, toInt(MENU_COLOR.paper), 0.9)
      .lineBetween(cx, SLIDER_Y + this.content.layerHeight, cx, y - 6);
    this.guide.lineStyle(3, toInt(MENU_COLOR.primaryEdge), 0.32);
    for (let lineY = SLIDER_Y + this.content.layerHeight / 2 + 9; lineY < y - 6; lineY += 32) {
      this.guide.lineBetween(x, lineY, x, Math.min(y - 6, lineY + 11));
    }
  }

  /** 쏠린 만큼 위층일수록 더 기울인다. x는 판정 위치 그대로 둔다(렌더 전용). */
  private updateTilt(delta: number) {
    if (this.falling || !this.placed.length) return;
    const { maxDeg, warnAt, wobbleDeg, wobbleHz } = this.content.tilt;
    this.tiltDeg += (this.lean * maxDeg - this.tiltDeg) * Math.min(1, delta / 110);
    const shake = Math.max(0, (this.danger - warnAt) / (1 - warnAt));
    const wobble = this.reduceMotion ? 0
      : shake * wobbleDeg * Math.sin(this.playClock.now / 1000 * wobbleHz * Math.PI * 2);
    const top = this.tiltDeg + wobble;
    const count = this.placed.length;
    this.placed.forEach((layer, i) => layer.setAngle(top * (i + 1) / count));
    this.topBun?.setAngle(top);
    this.drawMarks(shake);
  }

  /** 맨 윗층 양옆의 떨림 표시. 위태로울수록 진해진다. */
  private drawMarks(shake: number) {
    this.marks.clear();
    const top = this.stack[this.stack.length - 1];
    if (shake <= 0 || !top || this.phase !== 'playing') return;
    const y = this.plateY - (this.stack.length - 0.5) * this.content.layerHeight;
    const pulse = this.reduceMotion ? 1 : 0.75 + 0.25 * Math.sin(this.playClock.now / 70);
    for (const side of [-1, 1]) {
      for (const [gap, radius] of [[-24, 48], [2, 38]]) {
        const from = side > 0 ? -0.62 : Math.PI - 0.62;
        for (const [width, color, alpha] of [[13, MENU_COLOR.primaryEdge, 0.35], [8, MENU_COLOR.paper, 1]] as const) {
          this.marks.lineStyle(width, toInt(color), alpha * Math.min(1, 0.7 + shake) * pulse).beginPath()
            .arc(top.cx + side * (top.halfW + gap), y, radius, from, from + 1.24).strokePath();
        }
      }
    }
  }

  private dropNow() {
    const falling = this.active;
    if (!falling) return;
    this.active = undefined;
    this.phase = 'resolving';
    this.showHint();
    this.guide.clear();
    this.marks.clear();
    const { layerHeight } = this.content;
    const y = this.plateY - (this.stack.length + 0.5) * layerHeight;
    const dropX = falling.x;
    const res = resolveDrop(this.content, this.round, this.stack, dropX, this.combo, this.mods);
    const placedLayer = res.placed;
    const impact = () => {
      if (!placedLayer) {
        this.topple(falling, y, res.collapse as Collapse);
        return;
      }
      const width = placedLayer.halfW * 2;
      const x = placedLayer.cx;
      falling.setX(x).setDepth(D.layer + this.stack.length / 10);
      falling.setDisplaySize(width, layerHeight + LAYER_OVERLAP);
      this.placed.push(falling);
      this.stack.push(placedLayer);
      this.lean = res.lean;
      this.danger = res.danger;
      const alarmed = res.danger > this.content.tilt.warnAt;
      this.athlete.setMood(alarmed ? 'sad' : 'focus');
      if (Math.abs(res.lean) >= DODGE_LEAN) this.athlete.dodge(res.lean < 0 ? -1 : 1);
      this.totalScore += res.score;
      this.judged += 1;
      this.combo = res.perfect ? this.combo + 1 : 0;
      if (!res.perfect) {
        this.flawed = true;
        this.hidePerfect(); // 앞 재료의 PERFECT가 탑 중간에 남지 않게
      }
      this.refreshHud();
      burgerFeedback.fire('drop_place');
      if (res.perfect) {
        burgerFeedback.firePitched('perfect', this.combo);
        this.perfect(x, y - 62, width);
        this.athlete.react('happy', HAPPY_MS);
      }
      this.floatScore(res.score, x, y);
      if (this.stack.length === this.content.rounds.layersPerRound) {
        this.time.delayedCall(290, () => this.completeBurger(placedLayer, y - layerHeight / 2 + 2));
      } else {
        this.phase = 'playing';
        this.spawnActive();
        if (alarmed) {
          this.showHint(canReturnToCenter(this.content, this.round, this.stack, this.mods.grace) ? 'recover' : 'recoverSlow');
        }
      }
    };
    if (this.reduceMotion) {
      falling.setY(y);
      impact();
    } else {
      this.tweens.add({ targets: falling, y, duration: 140, ease: 'Quad.easeIn', onComplete: impact });
    }
  }

  /** 받침을 벗어난 관절부터 위쪽이 한 덩어리로, 기운 쪽으로 쓰러진다. */
  private topple(dropped: Phaser.GameObjects.Image, y: number, { joint, dir }: Collapse) {
    this.combo = 0;
    this.judged += 1;
    this.flawed = true;
    this.hidePerfect();
    this.made.push({ layers: this.stack.slice(0, joint), complete: false });
    this.athlete.setMood('sad');
    this.athlete.react('sad', HAPPY_MS);
    burgerFeedback.fire('miss_topple');
    const { cx, halfWidth } = this.content.base;
    this.showReaction(COPY.miss, cx, Math.min(y - 92, 780));
    if (this.reduceMotion) {
      dropped.destroy();
    } else {
      const support = joint === 0 ? { cx, halfW: halfWidth } : this.stack[joint - 1];
      const pivotX = support.cx + dir * support.halfW;
      const pivotY = this.plateY - joint * this.content.layerHeight;
      dropped.setY(y);
      const pieces = [...this.placed.splice(joint), dropped];
      for (const piece of pieces) piece.setPosition(piece.x - pivotX, piece.y - pivotY);
      this.falling = this.add.container(pivotX, pivotY, pieces).setDepth(D.scrap);
      this.tweens.add({ targets: this.falling, angle: dir * 96, duration: 620, ease: 'Quad.easeIn' });
      this.tweens.add({
        targets: this.falling, x: pivotX + dir * 90, y: this.content.world.height + 260,
        duration: 460, delay: 380, ease: 'Quad.easeIn',
      });
      this.burst(pivotX, pivotY, 90, false);
    }
    this.time.delayedCall(this.reduceMotion ? 360 : 880, () => this.endRound());
  }

  private completeBurger(layer: StackLayer, y: number) {
    this.phase = 'rounddone';
    this.hidePerfect();
    this.made.push({ layers: [...this.stack], complete: true });
    const visibleWidth = layer.halfW * 2;
    const visibleHeight = topBunHeight(layer.halfW);
    const bun = this.add.image(layer.cx, this.reduceMotion ? y : y - 96, 'burger_topbun')
      .setOrigin(0.5, 1).setDisplaySize(visibleWidth, visibleHeight).setDepth(D.active);
    this.topBun = bun;
    const settle = () => {
      burgerFeedback.fire('round_clear');
      this.athlete.react('happy', HAPPY_MS);
      this.showReaction(COPY.clear, this.content.world.width / 2, y - visibleHeight - 48);
      this.burst(layer.cx, y - visibleHeight / 2, 120, true);
      this.time.delayedCall(740, () => this.endRound());
    };
    if (this.reduceMotion) settle();
    else this.tweens.add({ targets: bun, y, duration: 210, ease: 'Bounce.easeOut', onComplete: settle });
  }

  private floatScore(score: number, x: number, y: number) {
    const scoreText = this.label(Phaser.Math.Clamp(x, 80, 640), y + 27, `+${score.toLocaleString('ko-KR')}`, 36, D.fx)
      .setStroke(MENU_COLOR.paper, 8);
    if (this.reduceMotion) this.time.delayedCall(400, () => scoreText.destroy());
    else this.tweens.add({
      targets: scoreText, y: y - 18, alpha: 0, delay: 170, duration: 420,
      ease: 'Quad.easeOut', onComplete: () => scoreText.destroy(),
    });
  }

  private hidePerfect() {
    if (!this.perfectBadge) return;
    this.tweens.killTweensOf(this.perfectBadge);
    this.perfectBadge.destroy();
    this.perfectBadge = undefined;
  }

  private perfect(x: number, y: number, width: number) {
    this.hidePerfect();
    const pop = this.add.image(Phaser.Math.Clamp(x, 132, 588), y, 'fx_perfect').setDepth(D.fx + 2);
    this.perfectBadge = pop;
    const scale = Math.min(244 / pop.width, 80 / pop.height);
    pop.setScale(this.reduceMotion ? scale : scale * 0.76);
    this.burst(x, y + 62, Math.min(150, width / 2), true);
    if (!this.reduceMotion) this.tweens.add({ targets: pop, scale, duration: 150, ease: 'Back.easeOut' });
    this.time.delayedCall(510, () => { if (this.perfectBadge === pop) this.hidePerfect(); });
  }

  private burst(x: number, y: number, width: number, celebration: boolean) {
    if (this.reduceMotion) return;
    const ring = this.add.ellipse(x, y, Math.max(36, width * 2), 30)
      .setStrokeStyle(5, toInt(celebration ? MENU_COLOR.brass : MENU_COLOR.white), 0.86).setDepth(D.fx);
    this.tweens.add({
      targets: ring, scale: 1.45, alpha: 0, duration: 350,
      ease: 'Quad.easeOut', onComplete: () => ring.destroy(),
    });
    for (let i = 0; i < 6; i++) {
      const angle = i * Math.PI / 3;
      const particle = celebration
        ? this.add.image(x, y, 'fx_spark_01').setDisplaySize(26, 26)
        : this.add.circle(x, y, 11, toInt(MENU_COLOR.paper), 0.76);
      particle.setDepth(D.fx);
      this.tweens.add({
        targets: particle, x: x + Math.cos(angle) * (width + 38),
        y: y + Math.sin(angle) * 63, alpha: 0, duration: 300 + 32 * i,
        ease: 'Quad.easeOut', onComplete: () => particle.destroy(),
      });
    }
  }

  private showReaction(text: string, x: number, y: number) {
    const label = this.label(x, y, text, 62, D.fx + 2, MENU_COLOR.primaryEdge).setStroke(MENU_COLOR.paper, 10);
    if (!this.reduceMotion) {
      label.setScale(0.72);
      this.tweens.add({ targets: label, scale: 1, duration: 160, ease: 'Back.easeOut' });
    }
    this.time.delayedCall(590, () => label.destroy());
  }

  private endRound() {
    const next = this.roundIndex + 1;
    if (next >= this.content.rounds.count) this.showDone();
    else this.startRound(next);
  }

  private showDone() {
    this.phase = 'done';
    this.hud.setVisible(false);
    this.base.setVisible(false);
    this.showHint();
    this.marks.clear();
    if (this.topBun) this.topBun.setVisible(false);
    this.falling?.setVisible(false);
    for (const layer of this.placed) layer.setVisible(false);
    const newBest = this.totalScore > this.best;
    if (newBest) {
      this.best = this.totalScore;
      try { localStorage.setItem(BEST_KEY, String(this.best)); } catch { /* 세션 기록은 유지 */ }
    }
    const { width, height } = this.content.world;
    const x = width / 2;
    const medal = burgerMedal(this.content, this.totalScore);
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, medal); return; }
    recordAthleteResults(this.athleteId, [{ event: 'burger', score: this.totalScore, medal }]);
    const next = burgerPointsToNext(this.content, this.totalScore);
    const copy = menu.result;
    const won = medal !== 'none';
    this.kitchen.setEdge(SHELF.edgeY);
    this.athlete.present(SHELF.edgeY, SHELF.athleteHeight, won ? 'happy' : 'focus');
    this.add.zone(x, height / 2, width, height).setDepth(D.done).setInteractive();

    const depth = D.done + 2;
    this.panel(x, 232, 656, 384, D.done + 1);
    this.label(x, 82, COPY.title, 38, depth, MENU_COLOR.secondary);
    if (won) this.add.image(178, 230, `medal_${medal}`).setDisplaySize(204, 204).setDepth(depth);
    else this.add.image(178, 230, 'hub_thumb_burger').setDisplaySize(196, 153).setDepth(depth);
    this.label(178, 370, COPY.medal[medal], 36, depth, MENU_COLOR.primaryEdge);
    this.label(474, 144, copy.score, 30, depth, MENU_COLOR.secondary);
    this.label(474, 212, this.totalScore.toLocaleString('ko-KR'), 88, depth);
    this.label(474, 296, newBest ? COPY.newBest : `${copy.best} ${this.best.toLocaleString('ko-KR')}`, 32, depth,
      newBest ? MENU_COLOR.primary : MENU_COLOR.ink);
    this.label(474, 350, next
      ? `${COPY.untilMedal.replace('{medal}', COPY.medal[next.tier])} ${next.remaining.toLocaleString('ko-KR')}점`
      : COPY.topMedal, 30, depth, MENU_COLOR.secondary);

    this.made.forEach((burger, i) => this.shelveBurger(burger, i));
    this.action(x, 1088, 600, 98, COPY.retry, depth, true,
      () => this.scene.restart({ athleteId: this.athleteId }));
    this.action(x - 154, 1196, 292, 92, copy.back, depth, false,
      () => this.scene.start('game', { event: 'burger' }));
    this.action(x + 154, 1196, 292, 92, COPY.hub, depth, false, () => this.scene.start('hub'));

    if (!this.flawed && this.judged >= JUICE.finale.minJudgments) {
      flawlessFinale(this, { x, y: 560, depth: depth + 20, label: menu.juice.flawless, fb: burgerFeedback, cue: 'perfect' });
    }
  }

  /** 만든 버거를 쌓은 모양 그대로 작게 그려 조리대에 올린다. */
  private shelveBurger({ layers, complete }: MadeBurger, index: number) {
    const { base, layerHeight, tilt } = this.content;
    const [plateW, plateH] = BURGER_ASSETS.burger_plate.frameWorld;
    const [, baseH] = BURGER_ASSETS.burger_base.frameWorld;
    const crisp = SHELF.scale * 2; // 화면 크기의 2배로 그려 선명하게
    const w = plateW + 160;
    const plateBottom = 94;
    const h = plateBottom + this.content.rounds.layersPerRound * layerHeight + BURGER_ASSETS.burger_topbun.frameWorld[1] + 30;
    const key = `burger_shelf_${index}`;
    if (this.textures.exists(key)) this.textures.remove(key);
    const canvas = this.textures.createCanvas(key, Math.ceil(w * crisp), Math.ceil(h * crisp));
    if (!canvas) return;
    const ctx = canvas.getContext();
    ctx.imageSmoothingQuality = 'high';
    const floor = h - plateBottom; // 빵이 놓이는 높이
    const draw = (texture: string, cx: number, pivotY: number, dw: number, dh: number, up: number, deg = 0) => {
      const source = this.textures.get(texture).getSourceImage();
      if (!(source instanceof HTMLImageElement || source instanceof HTMLCanvasElement)) return;
      ctx.setTransform(crisp, 0, 0, crisp, (w / 2 + cx - base.cx) * crisp, pivotY * crisp);
      ctx.rotate(deg * Math.PI / 180);
      ctx.drawImage(source, -dw / 2, -up, dw, dh);
    };
    draw('burger_plate', base.cx, floor + 49, plateW, plateH, plateH / 2);
    draw('burger_base', base.cx, floor, base.halfWidth * 2, baseH, 0);
    const top = stackLean(this.content, layers) * tilt.maxDeg;
    layers.forEach((layer, i) => {
      const dh = layerHeight + LAYER_OVERLAP;
      draw(INGREDIENTS[i % INGREDIENTS.length], layer.cx, floor - (i + 0.5) * layerHeight,
        layer.halfW * 2, dh, dh / 2, top * (i + 1) / layers.length);
    });
    const last = layers[layers.length - 1];
    if (complete && last) {
      const bunH = topBunHeight(last.halfW);
      draw('burger_topbun', last.cx, floor - layers.length * layerHeight + 2, last.halfW * 2, bunH, bunH, top);
    }
    canvas.refresh();
    const x = this.content.world.width / 2 + (index - (this.content.rounds.count - 1) / 2) * SHELF.spacing;
    this.add.ellipse(x, SHELF.plateY - 3, plateW * SHELF.scale * 0.95, 16, toInt(MENU_COLOR.shadow), 0.24).setDepth(D.done + 2);
    const image = this.add.image(x, SHELF.plateY, key).setOrigin(0.5, 1)
      .setDisplaySize(w * SHELF.scale, h * SHELF.scale).setDepth(D.done + 3 + index / 10);
    if (this.reduceMotion) return;
    const { scaleX, scaleY } = image;
    image.setScale(scaleX * 0.6, 0).setAlpha(0);
    this.tweens.add({ targets: image, scaleX, scaleY, alpha: 1, delay: 160 + index * 110, duration: 260, ease: 'Back.easeOut' });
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
    g.lineStyle(3, toInt(primary ? MENU_COLOR.primaryEdge : MENU_COLOR.paperEdge))
      .strokeRoundedRect(left, top, width, height, radius);
    return g;
  }

  private action(x: number, y: number, width: number, height: number, text: string, depth: number, primary: boolean, run: () => void) {
    const panel = this.panel(x, y, width, height, depth, primary);
    const label = this.label(x, y, text, 35, depth + 1, primary ? MENU_COLOR.white : MENU_COLOR.primaryEdge);
    const zone = this.add.zone(x, y, width, height).setDepth(depth + 2).setInteractive({ useHandCursor: true });
    bindMenuPress(zone, () => {
      burgerFeedback.unlock();
      burgerFeedback.fire('select');
      run();
    });
    return [panel, label, zone];
  }
}
