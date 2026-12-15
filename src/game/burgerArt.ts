import manifest from '../../art/_inbox/FOOD-B001/assets.json';
import burgerAudio from '../content/burger-audio.json';
import sushi from '../content/sushi-toss.json';
import { AUDIO, AUDIO_MIX } from './art';
import { FeedbackBus } from './audio';
import { COMBO_MIX } from './juice';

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
}, { ...samples, select: AUDIO.select }, { ...AUDIO_MIX, ...COMBO_MIX });

type Ingredient = keyof { [K in BurgerTexture as K extends `burger_layer_${string}` ? K : never]: true };
export const INGREDIENTS = manifest.layers as Ingredient[];
