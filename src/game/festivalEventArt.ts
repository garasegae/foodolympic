import type Phaser from 'phaser';
import pour from '../../art/_inbox/FOOD-C001/assets.json';
import rhythm from '../../art/_inbox/FOOD-D001/assets.json';
import slice from '../../art/_inbox/FOOD-E001/assets.json';
import feedback from '../content/festival-event-audio.json';
import { AUDIO_MIX } from './art';
import { FeedbackBus } from './audio';
import { COMBO_MIX } from './juice';

const MIX = { ...AUDIO_MIX, ...COMBO_MIX };

const items = { ...pour.items, ...rhythm.items, ...slice.items };
export const pourArt = pour.geometry;
export const rhythmArt = rhythm.geometry;
export const sliceArt = slice.geometry;
const artUrls = import.meta.glob<string>('../../art/_inbox/FOOD-{C001,D001,E001}/assets/*.png', {
  eager: true, import: 'default', query: '?url',
});
const sampleUrls = import.meta.glob<string>('../../art/_inbox/FOOD-{C001,D001,E001}/sfx/*.{ogg,mp3}', {
  eager: true, import: 'default', query: '?url',
});

export function loadFestivalArt(scene: Phaser.Scene, keys: readonly string[]) {
  for (const key of keys) {
    if (scene.textures.exists(key)) continue;
    const entry = items[key as keyof typeof items];
    const batch = key in pour.items ? 'C001' : key in rhythm.items ? 'D001' : 'E001';
    scene.load.image(key, artUrls[`../../art/_inbox/FOOD-${batch}/${entry.file}`]);
  }
}

function samples(batch: string, cue: string) {
  const path = `../../art/_inbox/FOOD-${batch}/sfx/${cue}`;
  return { ogg: sampleUrls[`${path}.ogg`], mp3: sampleUrls[`${path}.mp3`] };
}

export function preloadPourLoop(scene: Phaser.Scene) {
  if (scene.cache.audio.exists('pour_loop')) return;
  const { ogg, mp3 } = samples('C001', 'pour_loop');
  scene.load.audio('pour_loop', [ogg, mp3]);
}

export const pourLoopGain = feedback.pour.loopGain * (AUDIO_MIX.masterGain ?? 0.9);
export const pourFeedback = new FeedbackBus(feedback.pour, Object.fromEntries(
  Object.keys(feedback.pour.cues).map((cue) => [cue, samples('C001', cue)]),
), MIX);
export const rhythmFeedback = new FeedbackBus(feedback.rhythm, Object.fromEntries(
  Object.keys(feedback.rhythm.cues).map((cue) => [cue, samples('D001', cue)]),
), MIX);
export const sliceFeedback = new FeedbackBus(feedback.slice, Object.fromEntries(
  Object.keys(feedback.slice.cues).map((cue) => [cue, samples('E001', cue)]),
), MIX);

export function applyFestivalPivot(image: Phaser.GameObjects.Image, key: keyof typeof items) {
  const { framePx, pivotPx } = items[key];
  return image.setOrigin(pivotPx[0] / framePx[0], pivotPx[1] / framePx[1]);
}
