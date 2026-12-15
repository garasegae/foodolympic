import Phaser from 'phaser';
import {
  validateBurgerContent,
  makeBurgerRound,
  sliderX,
  resolveDrop,
  burgerMedal,
  burgerPointsToNext,
  burgerModsFromStats,
  NEUTRAL_BURGER_MODS,
  type BurgerContent,
  type BurgerRound,
  type BurgerMods,
  type StackLayer,
} from '../engine/burgerstack';
import { validateCharacters } from '../engine/characters';
import rawChars from '../content/characters.json';
import { MENU_COLOR } from './palette';
import { ART, FONT, MOTION, TEX, toInt } from './art';
import { BURGER_ASSETS, INGREDIENTS, burgerFeedback, burgerTexture } from './burgerArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { bindMenuPress } from './menuPress';
import { installPauseButton } from './pause';
import rawBurger from '../content/burger-stack.json';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { JUICE, flawlessFinale } from './juice';

const BEST_KEY = 'foodolympic.burger.best.v1';
const SLIDER_Y = 328;
const PLATE_LIFT = 94;
const LAYER_OVERLAP = 16;
const D = { guide: 5, base: 10, layer: 20, active: 30, scrap: 35, fx: 60, hud: 100, done: 200 };
const COPY = menu.burger;
type Phase = 'playing' | 'resolving' | 'rounddone' | 'done';
type Pose = 'idle' | 'happy' | 'sad';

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
  private athleteId = 'gimbap';
  private tournament?: TournamentCtx;
  private mods: BurgerMods = NEUTRAL_BURGER_MODS;
  private athlete!: Phaser.GameObjects.Image;
  private athleteTimer?: Phaser.Time.TimerEvent;
  private active?: Phaser.GameObjects.Image;
  private topBun?: Phaser.GameObjects.Image;
  private guide!: Phaser.GameObjects.Graphics;
  private roundText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private progress!: Phaser.GameObjects.Graphics;
  private hud!: Phaser.GameObjects.Container;
  private base!: Phaser.GameObjects.Container;
  private hintText!: Phaser.GameObjects.Text;
  private hintPanel!: Phaser.GameObjects.Graphics;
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
    this.athleteId = data.athleteId ?? 'gimbap';
    // 선택 선수의 스탯 → 햄버거 보정(정밀=퍼펙트창, 안정=관용, 파워=점수배수).
    const roster = validateCharacters(rawChars).roster;
    const athlete = roster.find((c) => c.id === this.athleteId) ?? roster[0];
    this.mods = burgerModsFromStats(athlete.stats, this.content);
    this.athleteTimer = undefined;
    this.active = undefined;
    this.topBun = undefined;
    this.perfectBadge = undefined;
    this.placed = [];
    this.totalScore = 0;
    this.judged = 0;
    this.flawed = false;
    burgerFeedback.refreshPreferences();
  }

  preload() {
    for (const key of Object.keys(BURGER_ASSETS) as (keyof typeof BURGER_ASSETS)[]) {
      if (!this.textures.exists(key)) this.load.image(key, burgerTexture(key));
    }
    const id = this.athleteId;
    const shared = ['bg_clean', 'fx_perfect', 'fx_spark_01', 'medal_gold', 'medal_silver', 'medal_bronze',
      `char_${id}_face_happy`, `char_${id}_face_sad`];
    for (const key of shared) {
      if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    }
    if (!this.textures.exists(`char_${id}`)) this.load.image(`char_${id}`, TEX[`char_${id}`]);
    if (!this.textures.exists('icon_pause')) this.load.svg('icon_pause', TEX.icon_pause, { width: 64, height: 64 });
  }

  create() {
    mountFestivalBackdrop(this, 'bg_clean');
    this.guide = this.add.graphics().setDepth(D.guide);
    this.buildBase();
    this.athlete = this.add.image(0, 0, `char_${this.athleteId}`).setDepth(D.base + 1);
    this.setAthlete('idle');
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
    const titlePanel = this.panel(242, 79, 420, 100, D.hud);
    const title = this.label(56, 79, COPY.title, 44, D.hud + 1).setOrigin(0, 0.5);
    const pause = installPauseButton(this, {
      event: 'burger', fb: burgerFeedback,
      athleteId: () => this.athleteId, canPause: () => this.phase === 'playing',
    });
    const matchPanel = this.panel(x, 198, 656, 106, D.hud);
    this.roundText = this.label(57, 175, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 175, '', 39, D.hud + 1).setOrigin(1, 0.5);
    const layers = this.label(57, 222, COPY.layers, 28, D.hud + 1, MENU_COLOR.secondary).setOrigin(0, 0.5);
    this.progress = this.add.graphics().setDepth(D.hud + 1);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...pause, matchPanel, this.roundText, this.scoreText, layers, this.progress])
      .setDepth(D.hud);
    this.hintText = this.label(x, this.plateY + 162, COPY.drop, 34, D.fx + 1);
    this.hintPanel = this.panel(x, this.plateY + 162, this.hintText.width + 48, 66, D.fx);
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
    this.topBun?.destroy();
    this.topBun = undefined;
    this.placed = [];
    this.stack = [];
    this.combo = 0;
    this.roundIndex = index;
    this.round = makeBurgerRound(this.content, this.seed, index);
    this.roundStartMs = this.time.now;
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
    return sliderX(this.round, (this.time.now - this.roundStartMs) / 1000);
  }

  update() {
    if (this.phase !== 'playing' || !this.active) return;
    const x = this.sliderPosition();
    this.active.x = x;
    this.guide.clear();
    const y = this.plateY - this.stack.length * this.content.layerHeight;
    const topLayer = this.stack.at(-1);
    const cx = topLayer?.cx ?? this.content.base.cx;
    const halfWidth = topLayer?.halfW ?? this.content.base.halfWidth;
    this.guide.lineStyle(3, toInt(MENU_COLOR.primaryEdge), 0.32);
    for (let lineY = SLIDER_Y + this.content.layerHeight / 2 + 9; lineY < y - 6; lineY += 32) {
      this.guide.lineBetween(x, lineY, x, Math.min(y - 6, lineY + 11));
    }
    const left = cx - halfWidth;
    const right = cx + halfWidth;
    this.guide.fillStyle(toInt(MENU_COLOR.primaryEdge), 0.7)
      .fillRoundedRect(left, y - 15, right - left, 4, 2)
      .fillCircle(left + 2, y - 13, 4)
      .fillCircle(right - 2, y - 13, 4);
  }

  private dropNow() {
    const falling = this.active;
    if (!falling) return;
    this.active = undefined;
    this.phase = 'resolving';
    this.hintText.setVisible(false);
    this.hintPanel.setVisible(false);
    this.guide.clear();
    const { layerHeight } = this.content;
    const y = this.plateY - (this.stack.length + 0.5) * layerHeight;
    const dropX = falling.x;
    const res = resolveDrop(this.content, this.round, this.stack, dropX, this.combo, this.mods);
    const placedLayer = res.placed;
    const impact = () => {
      if (!placedLayer) {
        this.topple(falling, y);
        return;
      }
      const width = placedLayer.halfW * 2;
      const x = placedLayer.cx;
      falling.setX(x).setDepth(D.layer + this.stack.length / 10);
      falling.setDisplaySize(width, layerHeight + LAYER_OVERLAP);
      this.placed.push(falling);
      this.stack.push(placedLayer);
      this.totalScore += res.score;
      this.judged += 1;
      this.combo = res.perfect ? this.combo + 1 : 0;
      if (!res.perfect) this.flawed = true;
      this.refreshHud();
      burgerFeedback.fire('drop_place');
      if (res.perfect) {
        burgerFeedback.firePitched('perfect', this.combo);
        this.perfect(x, y - 62, width);
        this.reactAthlete('happy');
      }
      this.floatScore(res.score, x, y);
      if (this.stack.length === this.content.rounds.layersPerRound) {
        this.time.delayedCall(290, () => this.completeBurger(placedLayer, y - layerHeight / 2 + 2));
      } else {
        this.phase = 'playing';
        this.spawnActive();
      }
    };
    if (this.reduceMotion) {
      falling.setY(y);
      impact();
    } else {
      this.tweens.add({ targets: falling, y, duration: 140, ease: 'Quad.easeIn', onComplete: impact });
    }
  }

  private topple(falling: Phaser.GameObjects.Image, y: number) {
    this.combo = 0;
    this.judged += 1;
    this.flawed = true;
    this.hidePerfect();
    burgerFeedback.fire('miss_topple');
    this.reactAthlete('sad');
    const { cx } = this.content.base;
    this.showReaction(COPY.miss, cx, Math.min(y - 92, 780));
    if (!this.reduceMotion) {
      this.fall(falling, Math.sign(falling.x - cx) || 1, 0, 380);
      this.placed.slice().reverse().forEach((layer, index) => {
        this.fall(layer, index % 2 ? -1 : 1, 22 * index, 390);
      });
      this.burst(cx, this.plateY - 35, 165, false);
    } else {
      falling.destroy();
    }
    this.time.delayedCall(this.reduceMotion ? 360 : 620, () => this.endRound());
  }

  private fall(sprite: Phaser.GameObjects.Image, direction: number, delay: number, duration: number) {
    this.tweens.add({
      targets: sprite, x: sprite.x + direction * 175,
      y: this.content.world.height + 80, angle: direction * 70, alpha: 0.5,
      delay, duration, ease: 'Quad.easeIn', onComplete: () => sprite.destroy(),
    });
  }

  private completeBurger(layer: StackLayer, y: number) {
    this.phase = 'rounddone';
    this.hidePerfect();
    const [width, height] = BURGER_ASSETS.burger_topbun.frameWorld;
    const visibleWidth = layer.halfW * 2;
    const visibleHeight = height * (0.40 + 0.60 * visibleWidth / width);
    const bun = this.add.image(layer.cx, this.reduceMotion ? y : y - 96, 'burger_topbun')
      .setOrigin(0.5, 1).setDisplaySize(visibleWidth, visibleHeight).setDepth(D.active);
    this.topBun = bun;
    const settle = () => {
      burgerFeedback.fire('round_clear');
      this.reactAthlete('happy');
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

  private setAthlete(pose: Pose) {
    const id = this.athleteId;
    const reaction = `char_${id}_face_${pose}`;
    const useReaction = pose !== 'idle' && this.textures.exists(reaction) && ART[reaction];
    const art = useReaction ? ART[reaction] : ART[`char_${id}_idle`];
    if (!art) return;
    this.athlete.setTexture(useReaction ? reaction : `char_${id}`)
      .setOrigin(art.pivotPx[0] / art.framePx[0], art.pivotPx[1] / art.framePx[1])
      .setDisplaySize(158, 158).setPosition(105, this.plateY + 107);
  }

  private reactAthlete(pose: 'happy' | 'sad') {
    this.athleteTimer?.remove();
    this.setAthlete(pose);
    this.athleteTimer = this.time.delayedCall(
      pose === 'happy' ? MOTION.athlete.happyMs : MOTION.athlete.sadMs,
      () => this.setAthlete('idle'),
    );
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
    this.athlete.setVisible(false);
    if (this.topBun) this.topBun.setVisible(false);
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
    const next = burgerPointsToNext(this.content, this.totalScore);
    const depth = D.done + 2;
    const copy = menu.result;
    document.body.classList.add('game-overlay');
    this.add.zone(x, height / 2, width, height).setDepth(D.done).setInteractive();
    this.panel(x, 640, 648, 948, D.done + 1);
    this.label(x, 242, copy.title, 58, depth);
    this.label(x, 303, COPY.title, 32, depth, MENU_COLOR.secondary);

    this.add.circle(x, 418, 87, toInt(MENU_COLOR.courtTint)).setDepth(depth);
    if (medal === 'none') {
      this.add.image(x, 418, 'hub_thumb_burger').setDisplaySize(170, 133).setDepth(depth + 1);
    } else {
      this.add.image(x, 418, `medal_${medal}`).setDisplaySize(157, 157).setDepth(depth + 1);
    }
    this.label(x, 529, COPY.medal[medal], 38, depth, MENU_COLOR.primaryEdge);
    this.label(x, 590, copy.score, 32, depth, MENU_COLOR.secondary);
    this.label(x, 656, this.totalScore.toLocaleString('ko-KR'), 91, depth);

    const recordLabel = newBest ? COPY.newBest : copy.best;
    const record = this.best.toLocaleString('ko-KR');
    if (next) {
      this.resultStat(x - 148, recordLabel, record, depth);
      this.resultStat(x + 148, COPY.untilMedal.replace('{medal}', COPY.medal[next.tier]),
        `${next.remaining.toLocaleString('ko-KR')}점`, depth);
    } else {
      this.resultStat(x, recordLabel, record, depth, 568);
    }

    this.action(x, 916, 568, 106, COPY.retry, depth, true,
      () => this.scene.restart({ athleteId: this.athleteId }));
    this.action(x - 148, 1032, 272, 104, copy.back, depth, false,
      () => this.scene.start('game', { event: 'burger' }));
    this.action(x + 148, 1032, 272, 104, COPY.hub, depth, false, () => this.scene.start('hub'));

    if (!this.flawed && this.judged >= JUICE.finale.minJudgments) {
      flawlessFinale(this, { x, y: 418, depth: depth + 20, label: menu.juice.flawless, fb: burgerFeedback, cue: 'perfect' });
    }
  }

  private resultStat(x: number, label: string, value: string, depth: number, width = 272) {
    this.add.graphics().setDepth(depth).fillStyle(toInt(MENU_COLOR.courtTint))
      .fillRoundedRect(x - width / 2, 733, width, 106, 24);
    this.label(x, 764, label, 29, depth + 1, MENU_COLOR.secondary);
    const number = this.label(x, 807, value, 43, depth + 1);
    number.setScale(Math.min(1, (width - 32) / number.width));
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
