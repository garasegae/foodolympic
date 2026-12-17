import type Phaser from 'phaser';
import { TEX } from './art';
import { MENU_COLOR } from './palette';

// FOOD-H001: the frame stays shared, with the crop centred on each costume's face.
const FACE = {
  gimbap: [289, 215, 290],
  hotdog: [253, 166, 292],
  macaron: [251, 248, 330],
} as const;
const DIAMETER = 76;
const FACE_DIAMETER = 62;

function costume(id: string) {
  return Object.hasOwn(FACE, id) ? id as keyof typeof FACE : 'gimbap';
}

export function preloadAthleteBadge(scene: Phaser.Scene, athleteId: string) {
  const key = `char_${costume(athleteId)}`;
  if (!scene.textures.exists(key)) scene.load.image(key, TEX[key]);
}

export function createAthleteBadge(scene: Phaser.Scene, athleteId: string, x: number, y: number) {
  const id = costume(athleteId);
  const key = `event_athlete_badge_${id}`;
  if (!scene.textures.exists(key)) {
    const atlas = scene.textures.createCanvas(key, DIAMETER * 2, (DIAMETER + 4) * 2)!;
    const ctx = atlas.getContext();
    const middle = DIAMETER / 2;
    const faceRadius = FACE_DIAMETER / 2;
    ctx.scale(2, 2);

    function circle(radius: number, color: string, offsetY = 0) {
      ctx.beginPath();
      ctx.arc(middle, middle + offsetY, radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }

    circle(middle, `${MENU_COLOR.shadow}40`, 3);
    circle(middle, MENU_COLOR.primaryEdge);
    circle(middle - 3, MENU_COLOR.white);
    circle(middle - 5, MENU_COLOR.brass);
    const tint = ctx.createRadialGradient(34, 16, 0, middle, middle, faceRadius);
    tint.addColorStop(0, MENU_COLOR.white);
    tint.addColorStop(1, MENU_COLOR.courtTint);
    circle(faceRadius, MENU_COLOR.courtTint);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, DIAMETER, DIAMETER);
    const source = scene.textures.get(`char_${id}`).getSourceImage();
    if (source instanceof HTMLImageElement || source instanceof HTMLCanvasElement) {
      const [faceX, faceY, size] = FACE[id];
      const inset = (DIAMETER - FACE_DIAMETER) / 2;
      ctx.drawImage(source, faceX - size / 2, faceY - size / 2, size, size,
        inset, inset, FACE_DIAMETER, FACE_DIAMETER);
    }
    ctx.restore();
    atlas.refresh();
  }
  return scene.add.image(x, y, key)
    .setOrigin(0.5, DIAMETER / (DIAMETER + 4) / 2)
    .setDisplaySize(DIAMETER, DIAMETER + 4);
}
