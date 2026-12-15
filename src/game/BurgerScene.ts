import Phaser from 'phaser';
import {
  validateBurgerContent,
  makeBurgerRound,
  sliderX,
  resolveDrop,
  burgerMedal,
  NEUTRAL_BURGER_MODS,
  type BurgerContent,
  type BurgerRound,
  type StackLayer,
  type MedalTier,
} from '../engine/burgerstack';
import { BURGER_PROTO, MENU_COLOR, PAL } from './palette';
import { FONT, toInt } from './art';
import rawBurger from '../content/burger-stack.json';
import menu from '../content/menu.json';

const BEST_KEY = 'foodolympic.burger.best.v1';
const SLIDER_Y = 230; // 떨어뜨리기 전 재료가 왕복하는 높이(월드 y)

const D = {
  bg: 0,
  guide: 5,
  base: 10,
  layer: 20,
  active: 30,
  scrap: 35,
  fx: 60,
  hud: 100,
  done: 200,
} as const;

type Phase = 'playing' | 'resolving' | 'rounddone' | 'done';

const BURGER_TEXT = menu.burger;

/**
 * 햄버거 쌓기 — 코어 검증용 프로토타입 씬(임시 도형).
 * 상태/판정은 전부 engine/burgerstack.ts 순수 함수. 이 씬은 렌더·입력만.
 * 확정 재미 검증 후 워홀 아트로 도형을 교체한다.
 */
export class BurgerScene extends Phaser.Scene {
  private content!: BurgerContent;
  private best = 0;
  private seed = 0;
  private reduceMotion = false;

  private phase: Phase = 'playing';
  private roundIndex = 0;
  private round!: BurgerRound;
  private stack: StackLayer[] = [];
  private placed: Phaser.GameObjects.Rectangle[] = [];
  private combo = 0;
  private totalScore = 0;
  private roundStartMs = 0;

  private active?: Phaser.GameObjects.Rectangle;
  private guide!: Phaser.GameObjects.Graphics;
  private hudText!: Phaser.GameObjects.Text;
  private hintText!: Phaser.GameObjects.Text;
  private doneObjects: Phaser.GameObjects.GameObject[] = [];

  constructor() {
    super('burger');
  }

  init() {
    this.content = validateBurgerContent(rawBurger);
    this.best = this.readBest();
    this.seed = (Date.now() & 0xffffffff) >>> 0; // 앱 레이어 시드(엔진 밖 입력)
    this.reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.phase = 'playing';
    this.roundIndex = 0;
    this.totalScore = 0;
    this.combo = 0;
  }

  private readBest(): number {
    try {
      return Number(localStorage.getItem(BEST_KEY) ?? '0') || 0;
    } catch {
      return 0;
    }
  }

  private writeBest(v: number) {
    try {
      localStorage.setItem(BEST_KEY, String(v));
    } catch {
      /* 저장 실패는 무시(세션 내 진행에는 영향 없음) */
    }
  }

  create() {
    this.buildBackground();
    this.guide = this.add.graphics().setDepth(D.guide);
    this.buildHud();
    this.buildBackButton();

    this.hintText = this.add
      .text(this.content.world.width / 2, SLIDER_Y - 120, BURGER_TEXT.drop, {
        fontFamily: FONT,
        fontSize: '34px',
        color: PAL.text,
        align: 'center',
      })
      .setOrigin(0.5)
      .setDepth(D.hud);

    // UI가 아닌 곳을 탭하면 재료를 떨어뜨린다.
    this.input.on(
      'pointerdown',
      (_p: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) => {
        if (this.phase !== 'playing') return;
        if (over.length > 0) return; // 뒤로 버튼 등 UI 위면 무시
        this.dropNow();
      },
    );

    this.startRound(0);
  }

  private buildBackground() {
    const w = this.content.world.width;
    const h = this.content.world.height;
    const g = this.add.graphics().setDepth(D.bg);
    g.fillGradientStyle(
      BURGER_PROTO.sky,
      BURGER_PROTO.sky,
      BURGER_PROTO.skyBottom,
      BURGER_PROTO.skyBottom,
      1,
    );
    g.fillRect(0, 0, w, h);
  }

  private buildBase() {
    const cx = this.content.base.cx;
    const topY = this.content.base.topY;
    const baseHalf = this.content.base.halfWidth;
    const g = this.add.graphics().setDepth(D.base);
    // 접시
    g.fillStyle(toInt(MENU_COLOR.shadow), 0.25);
    g.fillEllipse(cx, topY + 54, baseHalf * 2 + 150, 56);
    g.fillStyle(BURGER_PROTO.plate);
    g.fillEllipse(cx, topY + 46, baseHalf * 2 + 130, 48);
    g.lineStyle(3, BURGER_PROTO.plateRim, 0.9);
    g.strokeEllipse(cx, topY + 46, baseHalf * 2 + 130, 48);
    // 아래 번(받침)
    const bunH = 54;
    g.fillStyle(BURGER_PROTO.base);
    g.fillRoundedRect(cx - baseHalf, topY, baseHalf * 2, bunH, 18);
    g.lineStyle(3, BURGER_PROTO.baseRim, 1);
    g.strokeRoundedRect(cx - baseHalf, topY, baseHalf * 2, bunH, 18);
  }

  private layerCenterY(index: number): number {
    const topY = this.content.base.topY;
    const lh = this.content.layerHeight;
    return topY - index * lh - lh / 2;
  }

  private buildHud() {
    this.hudText = this.add
      .text(28, 34, '', { fontFamily: FONT, fontSize: '34px', color: PAL.text })
      .setOrigin(0, 0)
      .setDepth(D.hud);
    this.refreshHud();
  }

  private refreshHud() {
    const t = BURGER_TEXT;
    const r = Math.min(this.roundIndex + 1, this.content.rounds.count);
    this.hudText.setText(
      `${t.title}\n${t.round} ${r}/${this.content.rounds.count}   ${t.score} ${this.fmt(
        this.totalScore,
      )}\n${t.best} ${this.fmt(this.best)}`,
    );
  }

  private fmt(v: number): string {
    return v.toLocaleString('ko-KR');
  }

  private buildBackButton() {
    const label = this.add
      .text(this.content.world.width - 28, 40, `‹ ${BURGER_TEXT.hub}`, {
        fontFamily: FONT,
        fontSize: '30px',
        color: MENU_COLOR.white,
      })
      .setOrigin(1, 0)
      .setDepth(D.hud + 1);
    const zone = this.add
      .zone(this.content.world.width - 110, 52, 220, 88)
      .setDepth(D.hud + 1)
      .setInteractive({ useHandCursor: true });
    zone.setData('ui', true);
    zone.on('pointerup', () => this.scene.start('hub'));
    label.setData('ui', true);
  }

  private startRound(index: number) {
    this.roundIndex = index;
    this.round = makeBurgerRound(this.content, this.seed, index);
    this.stack = [];
    this.combo = 0;
    for (const rect of this.placed) rect.destroy();
    this.placed = [];
    // 베이스를 매 라운드 새로 그린다(이전 타워 제거).
    this.buildBase();
    this.roundStartMs = this.time.now;
    this.phase = 'playing';
    this.refreshHud();
    this.spawnActive();
  }

  private spawnActive() {
    const w = this.round.halfWidth * 2;
    const rect = this.add
      .rectangle(this.content.base.cx, SLIDER_Y, w, this.content.layerHeight, this.layerColor())
      .setDepth(D.active);
    rect.setStrokeStyle(3, BURGER_PROTO.activeRim, 1);
    this.active = rect;
  }

  private layerColor(): number {
    const palette = BURGER_PROTO.layers;
    return palette[this.stack.length % palette.length];
  }

  private roundTime(): number {
    return (this.time.now - this.roundStartMs) / 1000;
  }

  update() {
    if (this.phase === 'playing' && this.active) {
      const x = sliderX(this.round, this.roundTime());
      this.active.x = x;
      this.drawGuide(x);
    }
  }

  private drawGuide(x: number) {
    this.guide.clear();
    if (this.reduceMotion) return;
    const topStackY =
      this.stack.length > 0 ? this.layerCenterY(this.stack.length - 1) - this.content.layerHeight / 2 : this.content.base.topY;
    this.guide.lineStyle(2, BURGER_PROTO.ghost, 0.35);
    this.guide.beginPath();
    this.guide.moveTo(x, SLIDER_Y + this.content.layerHeight / 2);
    this.guide.lineTo(x, topStackY);
    this.guide.strokePath();
  }

  private dropNow() {
    if (!this.active) return;
    const dropX = this.active.x;
    const index = this.stack.length;
    const res = resolveDrop(this.content, this.round, this.stack, dropX, this.combo, NEUTRAL_BURGER_MODS);
    this.phase = 'resolving';
    this.hintText.setVisible(false);
    this.guide.clear();
    const falling = this.active;
    this.active = undefined;

    if (res.miss) {
      this.combo = 0;
      this.animateFall(falling, dropX < this.content.base.cx ? -1 : 1);
      this.flash(BURGER_TEXT.miss, BURGER_PROTO.textMiss, dropX);
      this.afterDelay(this.reduceMotion ? 120 : 620, () => this.endRound());
      return;
    }

    const placedLayer = res.placed as StackLayer;
    this.stack.push(placedLayer);
    this.totalScore += res.score;
    if (res.perfect) this.combo += 1;
    else this.combo = 0;

    const targetY = this.layerCenterY(index);
    const finalW = placedLayer.halfW * 2;

    // 잘려나가는 조각(퍼펙트가 아니면)
    if (!res.perfect) {
      this.spawnScrap(falling, placedLayer, index);
    }

    const settle = () => {
      falling.setPosition(placedLayer.cx, targetY);
      falling.setSize(finalW, this.content.layerHeight);
      falling.setStrokeStyle(3, BURGER_PROTO.layerRim, 1);
      falling.setFillStyle(this.placedColor(index));
      this.placed.push(falling);
      this.onPlaced(res.perfect, res.score, placedLayer.cx, targetY);
    };

    if (this.reduceMotion) {
      settle();
    } else {
      this.tweens.add({
        targets: falling,
        x: placedLayer.cx,
        y: targetY,
        duration: 140,
        ease: 'Quad.easeIn',
        onComplete: settle,
      });
    }
  }

  private placedColor(index: number): number {
    const palette = BURGER_PROTO.layers;
    return palette[index % palette.length];
  }

  private spawnScrap(source: Phaser.GameObjects.Rectangle, placedLayer: StackLayer, index: number) {
    const activeHalf = this.round.halfWidth;
    const scrapHalf = Math.max(0, activeHalf - placedLayer.halfW);
    if (scrapHalf < 2) return;
    const dir = source.x >= placedLayer.cx ? 1 : -1;
    const scrapX = placedLayer.cx + dir * (placedLayer.halfW + scrapHalf);
    const scrap = this.add
      .rectangle(scrapX, this.layerCenterY(index), scrapHalf * 2, this.content.layerHeight, this.placedColor(index))
      .setDepth(D.scrap)
      .setAlpha(0.95);
    if (this.reduceMotion) {
      scrap.destroy();
      return;
    }
    this.tweens.add({
      targets: scrap,
      y: this.content.world.height + 120,
      angle: dir * 60,
      alpha: 0,
      duration: 520,
      ease: 'Quad.easeIn',
      onComplete: () => scrap.destroy(),
    });
  }

  private onPlaced(perfect: boolean, score: number, x: number, y: number) {
    this.refreshHud();
    this.floatScore(score, x, y, perfect);
    if (perfect) this.flash(BURGER_TEXT.perfect, BURGER_PROTO.textDrop, x);

    if (this.stack.length >= this.content.rounds.layersPerRound) {
      this.afterDelay(this.reduceMotion ? 120 : 420, () => this.endRound());
    } else {
      this.phase = 'playing';
      this.spawnActive();
    }
  }

  private floatScore(score: number, x: number, y: number, perfect: boolean) {
    const t = this.add
      .text(x, y - 20, `+${this.fmt(score)}`, {
        fontFamily: FONT,
        fontSize: perfect ? '40px' : '32px',
        color: perfect ? BURGER_PROTO.textDrop : PAL.text,
      })
      .setOrigin(0.5)
      .setDepth(D.fx);
    if (this.reduceMotion) {
      this.afterDelay(400, () => t.destroy());
      return;
    }
    this.tweens.add({
      targets: t,
      y: y - 90,
      alpha: 0,
      duration: 700,
      ease: 'Quad.easeOut',
      onComplete: () => t.destroy(),
    });
  }

  private flash(text: string, color: string, x: number) {
    const t = this.add
      .text(x, SLIDER_Y + 40, text, { fontFamily: FONT, fontSize: '48px', color })
      .setOrigin(0.5)
      .setDepth(D.fx + 1);
    if (this.reduceMotion) {
      this.afterDelay(400, () => t.destroy());
      return;
    }
    t.setScale(0.6);
    this.tweens.add({ targets: t, scale: 1, duration: 160, ease: 'Back.easeOut' });
    this.tweens.add({ targets: t, alpha: 0, delay: 360, duration: 260, onComplete: () => t.destroy() });
  }

  private animateFall(rect: Phaser.GameObjects.Rectangle, dir: number) {
    if (this.reduceMotion) {
      rect.destroy();
      return;
    }
    this.tweens.add({
      targets: rect,
      y: this.content.world.height + 160,
      x: rect.x + dir * 120,
      angle: dir * 70,
      alpha: 0,
      duration: 560,
      ease: 'Quad.easeIn',
      onComplete: () => rect.destroy(),
    });
  }

  private afterDelay(ms: number, fn: () => void) {
    this.time.delayedCall(ms, fn);
  }

  private endRound() {
    this.phase = 'rounddone';
    const next = this.roundIndex + 1;
    if (next >= this.content.rounds.count) {
      this.showDone();
    } else {
      this.startRound(next);
    }
  }

  private showDone() {
    this.phase = 'done';
    if (this.totalScore > this.best) {
      this.best = this.totalScore;
      this.writeBest(this.best);
    }
    const medal = burgerMedal(this.content, this.totalScore);
    const cx = this.content.world.width / 2;

    const dim = this.add
      .rectangle(cx, this.content.world.height / 2, this.content.world.width, this.content.world.height, toInt(MENU_COLOR.overlay), 0.78)
      .setDepth(D.done);
    dim.setData('ui', true);
    this.doneObjects.push(dim);

    this.doneObjects.push(this.panelText(cx, 360, BURGER_TEXT.resultTitle, 56, MENU_COLOR.white));
    this.doneObjects.push(this.medalBadge(cx, 500, medal));
    this.doneObjects.push(
      this.panelText(cx, 640, `${BURGER_TEXT.score}  ${this.fmt(this.totalScore)}`, 44, PAL.text),
    );
    this.doneObjects.push(
      this.panelText(cx, 710, `${BURGER_TEXT.best}  ${this.fmt(this.best)}`, 34, PAL.textDim),
    );

    this.doneButton(cx, 850, BURGER_TEXT.retry, MENU_COLOR.primary, () => {
      this.clearDone();
      this.scene.restart();
    });
    this.doneButton(cx, 980, BURGER_TEXT.hub, MENU_COLOR.secondary, () => {
      this.clearDone();
      this.scene.start('hub');
    });
  }

  private panelText(x: number, y: number, text: string, size: number, color: string) {
    return this.add
      .text(x, y, text, { fontFamily: FONT, fontSize: `${size}px`, color })
      .setOrigin(0.5)
      .setDepth(D.done + 1);
  }

  private medalBadge(x: number, y: number, medal: MedalTier): Phaser.GameObjects.Graphics {
    const g = this.add.graphics().setDepth(D.done + 1);
    const color =
      medal === 'gold'
        ? PAL.medalGold
        : medal === 'silver'
          ? PAL.medalSilver
          : medal === 'bronze'
            ? PAL.medalBronze
            : toInt(MENU_COLOR.inactive);
    g.fillStyle(color, 1);
    g.fillCircle(x, y, 62);
    g.lineStyle(5, PAL.medalRim, 1);
    g.strokeCircle(x, y, 62);
    return g;
  }

  private doneButton(x: number, y: number, label: string, fill: string, action: () => void) {
    const w = 420;
    const h = 108;
    const g = this.add.graphics().setDepth(D.done + 1);
    g.fillStyle(toInt(fill), 1);
    g.fillRoundedRect(x - w / 2, y - h / 2, w, h, 28);
    g.lineStyle(3, toInt(MENU_COLOR.white), 0.6);
    g.strokeRoundedRect(x - w / 2, y - h / 2, w, h, 28);
    const text = this.add
      .text(x, y, label, { fontFamily: FONT, fontSize: '40px', color: MENU_COLOR.white })
      .setOrigin(0.5)
      .setDepth(D.done + 2);
    const zone = this.add
      .zone(x, y, w, h)
      .setDepth(D.done + 3)
      .setInteractive({ useHandCursor: true });
    zone.setData('ui', true);
    zone.on('pointerup', action);
    this.doneObjects.push(g, text, zone);
  }

  private clearDone() {
    for (const o of this.doneObjects) o.destroy();
    this.doneObjects = [];
  }
}
