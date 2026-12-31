import type Phaser from 'phaser';
import pour from '../../art/_inbox/FOOD-C001/assets.json';
import rhythm from '../../art/_inbox/FOOD-D001/assets.json';
import slice from '../../art/_inbox/FOOD-E001/assets.json';
import catchDrop from '../../art/_inbox/FOOD-F001/assets.json';
import serve from '../../art/_inbox/FOOD-G001/assets.json';
import latte from '../../art/_inbox/FOOD-J001/assets.json';
import roll from '../../art/_inbox/FOOD-K001/assets.json';
import grill from '../../art/_inbox/FOOD-L001/assets.json';
import noodle from '../../art/_inbox/FOOD-M001/assets.json';
import feedback from '../content/festival-event-audio.json';
import { AUDIO_MIX } from './art';
import { FeedbackBus } from './audio';
import { COMBO_MIX } from './juice';

const MIX = { ...AUDIO_MIX, ...COMBO_MIX };

const items = { ...pour.items, ...rhythm.items, ...slice.items, ...catchDrop.items, ...serve.items, ...latte.items, ...roll.items, ...grill.items, ...noodle.items };
const batches = { C001: pour, D001: rhythm, E001: slice, F001: catchDrop, G001: serve, J001: latte, K001: roll, L001: grill, M001: noodle };
const batchByKey = Object.fromEntries(Object.entries(batches).flatMap(
  ([batch, manifest]) => Object.keys(manifest.items).map((key) => [key, batch]),
));
export const pourArt = pour.geometry;
export const rhythmArt = rhythm.geometry;
export const sliceArt = slice.geometry;
export const catchArt = catchDrop.geometry;
const artUrls = import.meta.glob<string>('../../art/_inbox/FOOD-{C001,D001,E001,F001,G001,J001,K001,L001,M001}/assets/*.png', {
  eager: true, import: 'default', query: '?url',
});
const sampleUrls = import.meta.glob<string>('../../art/_inbox/FOOD-{C001,D001,E001,F001,G001,J001,K001,L001,M001,N001}/sfx/*.{ogg,mp3}', {
  eager: true, import: 'default', query: '?url',
});

export function loadFestivalArt(scene: Phaser.Scene, keys: readonly string[]) {
  for (const key of keys) {
    if (scene.textures.exists(key)) continue;
    const entry = items[key as keyof typeof items];
    scene.load.image(key, artUrls[`../../art/_inbox/FOOD-${batchByKey[key]}/${entry.file}`]);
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
export const catchFeedback = new FeedbackBus(feedback.catch, Object.fromEntries(
  Object.keys(feedback.catch.cues).map((cue) => [cue, samples('F001', cue)]),
), MIX);
export const serveFeedback = new FeedbackBus(feedback.serve, Object.fromEntries(
  Object.keys(feedback.serve.cues).map((cue) => [cue, samples('G001', cue)]),
), MIX);

export const latteFeedback = new FeedbackBus(feedback.latte, Object.fromEntries(
  Object.keys(feedback.latte.cues).map((cue) => [cue, samples('J001', cue)]),
), MIX);

export const rollFeedback = new FeedbackBus(feedback.roll, Object.fromEntries(
  Object.keys(feedback.roll.cues).map((cue) => [cue, samples('K001', cue)]),
), MIX);
export const grillFeedback = new FeedbackBus(feedback.grill, Object.fromEntries(
  Object.keys(feedback.grill.cues).map((cue) => [cue, samples('L001', cue)]),
), MIX);
export const noodleFeedback = new FeedbackBus(feedback.noodle, Object.fromEntries(
  Object.keys(feedback.noodle.cues).map((cue) => [cue, samples('M001', cue)]),
), MIX);

// 푸딩(보관 중)은 전용 녹음이 없어 다른 종목의 소리를 빌려 쓰고, 나머지는 합성음으로 낸다.
const borrow = (map: Record<string, [batch: string, cue: string]>) =>
  Object.fromEntries(Object.entries(map).map(([cue, [batch, source]]) => [cue, samples(batch, source)]));
export const puddingFeedback = new FeedbackBus(feedback.pudding, borrow({
  pudding_place: ['G001', 'serve_tap'], pudding_good: ['G001', 'serve_complete'], pudding_perfect: ['G001', 'serve_perfect'],
  pudding_fell: ['G001', 'serve_mistake'], pudding_late: ['G001', 'serve_timeout'], pudding_round: ['F001', 'catch_round_clear'],
}), MIX);
export const popcornFeedback = new FeedbackBus(feedback.popcorn, {
  ...Object.fromEntries(Object.keys(feedback.popcorn.cues).map((cue) => [cue, samples('N001', cue)])),
  popcorn_burst: [1, 2, 3].map((n) => samples('N001', `popcorn_burst_${n}`)), // 종류와 상관없이 차례로 낸다(소리로 정답을 알리지 않는다)
}, MIX);
export const sortFeedback = new FeedbackBus(feedback.sort, Object.fromEntries(
  Object.keys(feedback.sort.cues).map((cue) => [cue, samples('N001', cue)]),
), MIX);

export function applyFestivalPivot(image: Phaser.GameObjects.Image, key: keyof typeof items) {
  const { framePx, pivotPx } = items[key];
  return image.setOrigin(pivotPx[0] / framePx[0], pivotPx[1] / framePx[1]);
}
