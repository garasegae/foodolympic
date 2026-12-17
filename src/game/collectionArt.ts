import type Phaser from 'phaser';
import manifest from '../../art/_inbox/FOOD-I001/assets.json';
import { ART, TEX } from './art';

const files = import.meta.glob<string>('../../art/_inbox/FOOD-I001/assets/*', {
  eager: true, query: '?url', import: 'default',
});

type ArtItem = {
  file: string;
  framePx: number[];
  slicePx?: number;
  podiumAnchorPx?: number[];
  characterAnchorPx?: number[];
  accessoryAnchorPx?: number[];
  characterWidthPx?: number;
};

export const COLLECTION_ART: Readonly<Record<string, ArtItem>> = manifest.items;

export function loadCollectionArt(scene: Phaser.Scene, names = Object.keys(COLLECTION_ART)) {
  for (const key of names) {
    if (scene.textures.exists(key)) continue;
    const path = `../../art/_inbox/FOOD-I001/${COLLECTION_ART[key].file}`;
    scene.load.image(key, files[path]);
  }
}

export function loadPortrait(scene: Phaser.Scene, id: string) {
  const key = `char_${id}`;
  if (!scene.textures.exists(key)) scene.load.image(key, TEX[key]);
}

export function portrait(scene: Phaser.Scene, id: string, centerX: number, feetY: number, height: number, depth: number, silhouette?: string) {
  const spec = ART[`char_${id}_idle`];
  const [left, top, right, bottom] = spec.inkBoundsPx;
  const scale = height / (bottom - top);
  const originX = centerX - (left + right) / 2 * scale;
  const originY = feetY - bottom * scale;
  const key = `char_${id}`;
  const maskKey = `collection_silhouette_${id}`;
  if (silhouette && !scene.textures.exists(maskKey)) {
    const source = scene.textures.get(key).getSourceImage();
    if (source instanceof HTMLImageElement || source instanceof HTMLCanvasElement) {
      const mask = scene.textures.createCanvas(maskKey, ...spec.framePx)!;
      const ctx = mask.getContext();
      ctx.drawImage(source, 0, 0);
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = silhouette;
      ctx.fillRect(0, 0, ...spec.framePx);
      mask.refresh();
    }
  }
  const texture = silhouette && scene.textures.exists(maskKey) ? maskKey : key;
  return scene.add.image(originX, originY, texture).setOrigin(0).setScale(scale).setDepth(depth);
}

export function costumeRect(key: string) {
  const art = COLLECTION_ART[key];
  if (!art?.characterAnchorPx || !art.accessoryAnchorPx || !art.characterWidthPx) return undefined;
  const [ax, ay] = art.characterAnchorPx;
  const [px, py] = art.accessoryAnchorPx;
  const [w, h] = art.framePx;
  const scale = art.characterWidthPx / w;
  return { x: ax - px * scale, y: ay - py * scale, width: w * scale, height: h * scale };
}

export function displayCostume(scene: Phaser.Scene, model: Phaser.GameObjects.Image, id: string) {
  const key = `costume_${id}`;
  const rect = costumeRect(key);
  if (!rect) return;
  return scene.add.image(model.x + rect.x * model.scaleX, model.y + rect.y * model.scaleY, key).setOrigin(0)
    .setDisplaySize(rect.width * model.scaleX, rect.height * model.scaleY).setDepth(model.depth + 1);
}

export function collectionFrame(scene: Phaser.Scene, key: string, x: number, y: number, w: number, h: number, depth: number) {
  const a = COLLECTION_ART[key];
  const slice = a.slicePx ?? 0;
  const cached = `collection_frame_${key}_${w}_${h}`;
  if (!scene.textures.exists(cached)) {
    const source = scene.textures.get(key).getSourceImage();
    if (!(source instanceof HTMLImageElement || source instanceof HTMLCanvasElement)) {
      return scene.add.image(x, y, key).setDisplaySize(w, h).setDepth(depth);
    }
    const texture = scene.textures.createCanvas(cached, w, h)!;
    const ctx = texture.getContext();
    const [sw, sh] = a.framePx;
    const sy = Math.min(slice, Math.floor((sh - 1) / 2));
    const dx = Math.min(slice, Math.floor((w - 1) / 2));
    const dy = Math.min(sy, Math.floor((h - 1) / 2));
    const sourceX = [0, slice, sw - slice, sw];
    const sourceY = [0, sy, sh - sy, sh];
    const destX = [0, dx, w - dx, w];
    const destY = [0, dy, h - dy, h];
    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 3; col += 1) {
        ctx.drawImage(source, sourceX[col], sourceY[row], sourceX[col + 1] - sourceX[col], sourceY[row + 1] - sourceY[row],
          destX[col], destY[row], destX[col + 1] - destX[col], destY[row + 1] - destY[row]);
      }
    }
    texture.refresh();
  }
  return scene.add.image(x, y, cached).setDepth(depth);
}
