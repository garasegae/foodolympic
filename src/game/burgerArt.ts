import Phaser from 'phaser';
import manifest from '../../art/_inbox/FOOD-B001/assets.json';
import burgerAudio from '../content/burger-audio.json';
import sushi from '../content/sushi-toss.json';
import { AUDIO, AUDIO_MIX } from './art';
import { FeedbackBus } from './audio';

type BurgerTexture = keyof typeof manifest.items;
const delivery = '../../art/_inbox/FOOD-B001/';
const images = import.meta.glob<string>('../../art/_inbox/FOOD-B001/assets/*.png', {
  eager: true, import: 'default', query: '?url',
});
const sounds = import.meta.glob<string>('../../art/_inbox/FOOD-B001/sfx/*.{ogg,mp3}', {
  eager: true, import: 'default', query: '?url',
});
const samples = Object.fromEntries(Object.entries(manifest.audio).map(([key, paths]) => [
  key, { ogg: sounds[delivery + paths.ogg], mp3: sounds[delivery + paths.mp3] },
]));

export const BURGER_ASSETS = manifest.items;
export function burgerTexture(key: BurgerTexture): string {
  return images[delivery + BURGER_ASSETS[key].file];
}

export const burgerFeedback = new FeedbackBus({
  cues: { select: { ...sushi.audio.cues.select, type: 'sine' }, ...burgerAudio.cues },
  haptics: { select: sushi.audio.haptics.select, ...burgerAudio.haptics },
}, { ...samples, select: AUDIO.select }, AUDIO_MIX);

type Ingredient = keyof { [K in BurgerTexture as K extends `burger_layer_${string}` ? K : never]: true };
export const INGREDIENTS = manifest.layers as Ingredient[];

// Preserve rounded caps and scale only the center until the scrap is too narrow for both caps.
export class BurgerLayerSprite extends Phaser.GameObjects.Container {
  private readonly parts: Phaser.GameObjects.Image[];
  private readonly capWidth: number;

  constructor(scene: Phaser.Scene, readonly ingredient: Ingredient, x: number, y: number, width: number, height: number) {
    super(scene, x, y);
    const item = BURGER_ASSETS[ingredient];
    const [frameW, frameH] = item.framePx;
    const { left, right } = item.nineSlicePx;
    const texture = scene.textures.get(ingredient);
    const slices = [[0, left], [left, frameW - left - right], [frameW - right, right]];
    this.parts = slices.map(([start, count], index) => {
      const frame = `cap-slice-${index}`;
      if (!texture.has(frame)) texture.add(frame, 0, start, 0, count, frameH);
      return new Phaser.GameObjects.Image(scene, 0, 0, ingredient, frame).setOrigin(0, 0.5);
    });
    this.capWidth = height * left / frameH;
    this.add(this.parts);
    scene.add.existing(this);
    this.resizeLayer(width, height);
  }

  resizeLayer(width: number, height: number) {
    const cap = Math.min(this.capWidth, width / 3);
    const widths = [cap, width - 2 * cap, cap];
    let left = -width / 2;
    for (const [index, part] of this.parts.entries()) {
      part.setX(left).setDisplaySize(widths[index], height);
      left += widths[index];
    }
    this.setSize(width, height);
  }
}
