import type Phaser from 'phaser';
import { MENU_COLOR } from './palette';
import { FONT, toInt } from './art';
import { BURGER_ASSETS, burgerFeedback, burgerTexture } from './burgerArt';
import { bindMenuPress } from './menuPress';
import type { FeedbackBus } from './audio';
import type { CounterAthlete } from './counterAthlete';
import type { KitchenBackdrop } from './kitchenBackdrop';
import { flawlessFinale } from './juice';
import menu from '../content/menu.json';

type Medal = 'gold' | 'silver' | 'bronze' | 'none';

/** 결과 화면의 조리대. 그 판에 만든 것을 라운드 순서로 늘어놓는다(월드 단위). */
export const SHELF = { edgeY: 846, plateY: 976, spacing: 139, scale: 0.31, athleteHeight: 520 } as const;
const [PLATE_W, PLATE_H] = BURGER_ASSETS.burger_plate.frameWorld;

export function preloadShelfPlate(scene: Phaser.Scene) {
  if (!scene.textures.exists('burger_plate')) scene.load.image('burger_plate', burgerTexture('burger_plate'));
}

export interface ShelfPen {
  ctx: CanvasRenderingContext2D;
  /** 그림의 (가운데, 위에서 up만큼)을 (x, y)에 놓는다. 원점은 접시 바닥 가운데, 위쪽이 음수. */
  draw(texture: string, x: number, y: number, width: number, height: number, opts?: { up?: number; deg?: number; alpha?: number }): void;
  plate(): void;
  /** 접시 없이 놓는 물건의 바닥 그림자. */
  shadow(x: number, y: number, width: number, height: number): void;
}

type ItemSize = { width: number; height: number; below: number };

/** 캔버스 텍스처를 만들거나, 같은 크기로 이미 있으면 그 자리에서 다시 그린다. */
export function paintTexture(scene: Phaser.Scene, key: string, size: ItemSize, crisp: number, paint: (pen: ShelfPen) => void) {
  const [w, h] = [Math.ceil(size.width * crisp), Math.ceil(size.height * crisp)];
  const old = scene.textures.exists(key) ? scene.textures.get(key) as Phaser.Textures.CanvasTexture : undefined;
  if (old && (old.width !== w || old.height !== h)) scene.textures.remove(key);
  const canvas = scene.textures.exists(key) ? old : scene.textures.createCanvas(key, w, h);
  if (!canvas) return;
  const ctx = canvas.getContext();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.setTransform(crisp, 0, 0, crisp, size.width / 2 * crisp, (size.height - size.below) * crisp);
  const draw: ShelfPen['draw'] = (texture, x, y, width, height, { up = height / 2, deg = 0, alpha = 1 } = {}) => {
    const source = scene.textures.get(texture).getSourceImage();
    if (!(source instanceof HTMLImageElement || source instanceof HTMLCanvasElement)) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(deg * Math.PI / 180);
    ctx.globalAlpha = alpha;
    ctx.drawImage(source, -width / 2, -up, width, height);
    ctx.restore();
  };
  paint({ ctx, draw, plate: () => draw('burger_plate', 0, 49, PLATE_W, PLATE_H), shadow: (x, y, width, height) => {
    ctx.save();
    ctx.globalAlpha = 0.24;
    ctx.fillStyle = MENU_COLOR.shadow;
    ctx.beginPath();
    ctx.ellipse(x, y, width / 2, height / 2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } });
  canvas.refresh();
}

/** 만든 것 하나를 구워 조리대에 올린다. 화면 크기의 2배로 그려 선명하게 둔다. */
export function shelveItem(
  scene: Phaser.Scene,
  slot: { event: string; index: number; count: number; depth: number; reduceMotion: boolean; y?: number; shadow?: number },
  size: ItemSize & { scale?: number },
  paint: (pen: ShelfPen) => void,
) {
  const scale = size.scale ?? SHELF.scale;
  const key = `${slot.event}_shelf_${slot.index}`;
  paintTexture(scene, key, size, scale * 2, paint);
  const x = scene.scale.width / 2 + (slot.index - (slot.count - 1) / 2) * SHELF.spacing;
  const y = slot.y ?? SHELF.plateY;
  scene.add.ellipse(x, y - 3, slot.shadow ?? PLATE_W * scale * 0.95, 16, toInt(MENU_COLOR.shadow), 0.24).setDepth(slot.depth);
  const image = scene.add.image(x, y, key).setOrigin(0.5, 1)
    .setDisplaySize(size.width * scale, size.height * scale).setDepth(slot.depth + 1 + slot.index / 10);
  if (slot.reduceMotion) return;
  const { scaleX, scaleY } = image;
  image.setScale(scaleX * 0.6, 0).setAlpha(0);
  scene.tweens.add({ targets: image, scaleX, scaleY, alpha: 1, delay: 160 + slot.index * 110, duration: 260, ease: 'Back.easeOut' });
}

/** 밝은 테두리를 두른 폭탄. 어두운 선수 앞을 지나도 보이게 한다. */
export const LIT_BOMB_GROW = 1.24; // 테두리 자리만큼 넓힌 비율
export function paintLitBomb(scene: Phaser.Scene, texture: string, rim = 11) {
  const box = 200;
  const key = `${texture}_lit`;
  paintTexture(scene, key, { width: box * LIT_BOMB_GROW, height: box * LIT_BOMB_GROW, below: box * LIT_BOMB_GROW / 2 }, 1, ({ ctx, draw }) => {
    ctx.shadowColor = MENU_COLOR.white;
    ctx.shadowBlur = rim;
    for (let i = 0; i < 6; i++) draw(texture, 0, 0, box, box); // 겹쳐 그릴수록 테두리가 또렷해진다
    ctx.shadowBlur = 0;
    draw(texture, 0, 0, box, box);
  });
  return key;
}

export interface CounterResult {
  event: string;
  copy: { title: string; retry: string; hub: string; newBest: string; untilMedal: string; medal: Record<Medal, string> };
  athleteId: string;
  athlete: CounterAthlete;
  kitchen: KitchenBackdrop;
  score: number;
  best: number;
  newBest: boolean;
  medal: Medal;
  next: { tier: Medal; remaining: number } | null | undefined;
  thumb: { key: string; width: number; height: number };
  depth: number;
  fb: FeedbackBus;
  /** 전부 퍼펙트였을 때 울릴 소리. 없으면 축하 연출을 하지 않는다. */
  finaleCue?: string;
  extra?: { text: string; run: () => void };
}

/** 모든 종목이 함께 쓰는 결과 화면: 위에는 점수판, 가운데는 선수, 조리대에는 만든 것. */
export function showCounterResult(scene: Phaser.Scene, r: CounterResult) {
  const { width, height } = scene.scale;
  const x = width / 2;
  const depth = r.depth + 2;
  const copy = menu.result;
  const won = r.medal !== 'none';
  r.kitchen.setEdge(SHELF.edgeY, 'counter');
  r.athlete.setVisible(true);
  r.athlete.present(SHELF.edgeY, SHELF.athleteHeight, won ? 'happy' : 'focus');
  scene.add.zone(x, height / 2, width, height).setDepth(r.depth).setInteractive();

  const label = (lx: number, ly: number, text: string, size: number, color: string = MENU_COLOR.ink, max = 340) => {
    const t = scene.add.text(lx, ly, text, { fontFamily: FONT, fontSize: `${size}px`, color }).setOrigin(0.5).setDepth(depth);
    return t.setScale(Math.min(1, max / t.width));
  };
  const panel = (px: number, py: number, w: number, h: number, d: number, primary = false) => {
    const radius = Math.min(32, h / 2);
    const left = px - w / 2;
    const top = py - h / 2;
    scene.add.graphics().setDepth(d)
      .fillStyle(toInt(MENU_COLOR.shadow), 0.25).fillRoundedRect(left, top + 5, w, h, radius)
      .fillStyle(toInt(primary ? MENU_COLOR.primary : MENU_COLOR.paper)).fillRoundedRect(left, top, w, h, radius)
      .lineStyle(3, toInt(primary ? MENU_COLOR.primaryEdge : MENU_COLOR.paperEdge)).strokeRoundedRect(left, top, w, h, radius);
  };
  const action = (ax: number, ay: number, w: number, h: number, text: string, primary: boolean, run: () => void) => {
    panel(ax, ay, w, h, depth, primary);
    label(ax, ay, text, 35, primary ? MENU_COLOR.white : MENU_COLOR.primaryEdge, w - 28).setDepth(depth + 1);
    const zone = scene.add.zone(ax, ay, w, h).setDepth(depth + 2).setInteractive({ useHandCursor: true });
    zone.setData('ui', true);
    bindMenuPress(zone, () => {
      burgerFeedback.unlock();
      burgerFeedback.fire('select');
      if (r.fb.isSoundOn()) r.fb.unlock();
      run();
    });
  };

  panel(x, 232, 656, 384, r.depth + 1);
  label(x, 82, r.copy.title, 38, MENU_COLOR.secondary);
  if (won) scene.add.image(178, 230, `medal_${r.medal}`).setDisplaySize(204, 204).setDepth(depth);
  else scene.add.image(178, 230, r.thumb.key).setDisplaySize(r.thumb.width, r.thumb.height).setDepth(depth);
  label(178, 370, r.copy.medal[r.medal], 36, MENU_COLOR.primaryEdge);
  label(474, 144, copy.score, 30, MENU_COLOR.secondary);
  label(474, 212, r.score.toLocaleString('ko-KR'), 88);
  label(474, 296, r.newBest ? r.copy.newBest : `${copy.best} ${r.best.toLocaleString('ko-KR')}`, 32,
    r.newBest ? MENU_COLOR.primary : MENU_COLOR.ink);
  label(474, 350, r.next
    ? `${r.copy.untilMedal.replace('{medal}', r.copy.medal[r.next.tier])} ${r.next.remaining.toLocaleString('ko-KR')}점`
    : copy.topMedal, 30, MENU_COLOR.secondary);

  action(x, 1088, 600, 98, r.copy.retry, true, () => scene.scene.restart({ athleteId: r.athleteId }));
  const row = [
    { text: copy.back, run: () => { scene.scene.start('game', { event: r.event }); } },
    ...(r.extra ? [r.extra] : []),
    { text: r.copy.hub, run: () => { scene.scene.start('hub'); } },
  ];
  const w = (600 - 16 * (row.length - 1)) / row.length;
  row.forEach(({ text, run }, i) => action(x - 300 + w / 2 + i * (w + 16), 1196, w, 92, text, false, run));

  if (r.finaleCue) {
    flawlessFinale(scene, { x, y: 560, depth: depth + 20, label: menu.juice.flawless, fb: r.fb, cue: r.finaleCue });
  }
}
