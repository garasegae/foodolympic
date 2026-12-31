import { afterEach, describe, expect, it, vi } from 'vitest';
import feedback from '../src/content/festival-event-audio.json';
import { FeedbackBus } from '../src/game/audio';

const FILES = Object.keys(import.meta.glob('../art/_inbox/FOOD-N001/sfx/*.{ogg,mp3}'));

describe('FOOD-N001 효과음', () => {
  it('팝콘·나누기의 모든 큐에 OGG와 MP3가 있다', () => {
    const names = [...Object.keys(feedback.popcorn.cues), ...Object.keys(feedback.sort.cues)]
      .flatMap((cue) => (cue === 'popcorn_burst' ? [1, 2, 3].map((n) => `${cue}_${n}`) : [cue]));
    expect(names).toHaveLength(16);
    for (const name of names) for (const ext of ['ogg', 'mp3']) {
      expect(FILES).toContain(`../art/_inbox/FOOD-N001/sfx/${name}.${ext}`);
    }
  });
});

describe('샘플 변형 재생', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('여러 개면 차례로 돌려 내고, 읽지 못하면 합성음으로 낸다', async () => {
    const played: unknown[] = [];
    const param = { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} };
    const node = () => ({ gain: param, frequency: param, connect: (to: unknown) => to, disconnect() {}, stop() {} });
    vi.stubGlobal('window', { AudioContext: class {
      state = 'running'; currentTime = 0; destination = {};
      createGain() { return node(); }
      createOscillator() { return { ...node(), start: () => played.push('합성') }; }
      createBufferSource() { return { ...node(), buffer: undefined, playbackRate: param, start() { played.push(this.buffer); } }; }
      decodeAudioData(data: string) { return Promise.resolve(data); }
    } });
    vi.stubGlobal('document', { createElement: () => ({ canPlayType: () => 'probably' }) });
    vi.stubGlobal('fetch', (url: string) => (url === 'x' ? Promise.reject(new Error('없음')) : Promise.resolve({ arrayBuffer: () => url })));
    const bus = new FeedbackBus({ cues: { pop: { freq: 1, dur: 0.1 }, one: { freq: 1, dur: 0.1 }, lost: { freq: 1, dur: 0.1 } } },
      { pop: [{ ogg: 'a' }, { ogg: 'x' }, { ogg: 'b' }], one: { ogg: 'c' }, lost: { ogg: 'x' } });
    bus.unlock();
    await new Promise((r) => setTimeout(r, 20));
    for (const cue of ['pop', 'pop', 'one', 'pop', 'lost', 'one']) bus.fire(cue);
    expect(played).toEqual(['a', 'b', 'c', 'a', '합성', 'c']);
  });
});
