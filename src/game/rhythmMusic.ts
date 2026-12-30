import { z } from 'zod';
import type { RhythmContent, RhythmRound } from '../engine/rhythm';
import raw from '../content/rhythm-music.json';

/** 리듬 떡메의 반주(렌더 전용). 판정은 엔진이 하고, 여기서는 소리를 낼 시각만 정한다. */
const Drum = z.string().regex(/^[Xx.]+$/); // X=세게, x=약하게
export const RhythmMusicSchema = z.object({
  lookAheadSec: z.number().positive(), // 이만큼 앞의 소리를 미리 예약한다
  lateSec: z.number().nonnegative(),   // 이보다 늦은 소리는 건너뛴다
  scale: z.array(z.number()).min(1).max(10), // 가락 숫자 → 반음
  countGain: z.number().positive(),
  guideGain: z.number().nonnegative(), // 칠 박자를 들려주는 장구의 음량 배수
  tiers: z.array(z.object({ buk: Drum, rim: Drum, melody: z.array(z.string().regex(/^[0-9.]+$/)).min(1) })).min(1),
});
export type RhythmMusic = z.infer<typeof RhythmMusicSchema>;
export const RHYTHM_MUSIC = RhythmMusicSchema.parse(raw);

export interface MusicNote { t: number; cue: string; pitch: number; gain: number }

/** 한 라운드의 반주를 시각순으로 편다. */
export function scoreRound(music: RhythmMusic, content: RhythmContent, round: RhythmRound): MusicNote[] {
  const tier = music.tiers[Math.min(round.index, music.tiers.length - 1)];
  const notes: MusicNote[] = [];
  const add = (t: number, cue: string, gain = 1, pitch = 1) => notes.push({ t, cue, pitch, gain });
  for (let i = 0; i < content.rounds.countInBeats; i++) add(i * round.beatSec, 'rhythm_beat', music.countGain);
  round.bars.forEach((_, bar) => {
    const at = (line: string, step: number) => round.leadIn + (bar + step / line.length) * round.barSec;
    for (const [line, cue] of [[tier.buk, 'rhythm_buk'], [tier.rim, 'rhythm_rim']] as const) {
      [...line].forEach((mark, step) => { if (mark !== '.') add(at(line, step), cue, mark === 'X' ? 1 : 0.6); });
    }
    const melody = tier.melody[bar % tier.melody.length];
    [...melody].forEach((mark, step) => {
      if (mark !== '.') add(at(melody, step), 'rhythm_pluck', 1, 2 ** (music.scale[Number(mark)] / 12));
    });
  });
  for (const h of round.hits) add(h.t, `rhythm_${h.lane}`, music.guideGain);
  add(round.leadIn, 'rhythm_jing', 0.6);
  add(round.hits[round.hits.length - 1].t, 'rhythm_jing');
  return notes.sort((a, b) => a.t - b.t);
}

export interface MusicOutput {
  readonly audioNow: number | undefined;
  readonly audioLatency: number;
  playAt(name: string, at: number, pitch?: number, gain?: number): void;
}

const RESYNC_SEC = 0.04;  // 이보다 어긋나면 바로 다시 맞춘다(일시정지·앱 전환 뒤)
const SMOOTH = 0.08;      // 프레임마다 흔들리는 두 시계의 차이를 고르게 한다
const MAX_LATENCY = 0.3;

/** 플레이 시계에 맞춰 반주를 조금씩 앞당겨 예약한다. */
export class RhythmPlayer {
  private notes: MusicNote[] = [];
  private next = 0;
  private anchor?: number; // 오디오 시각 − 플레이 시각

  constructor(private readonly out: MusicOutput, private readonly music: RhythmMusic) {}

  start(notes: MusicNote[]) {
    this.notes = notes;
    this.next = 0;
    this.anchor = undefined;
  }

  tick(elapsed: number) {
    const now = this.out.audioNow;
    if (now === undefined) {
      // 소리를 켜는 순간 밀린 소리가 한꺼번에 나지 않게 지나간 것은 넘긴다
      this.anchor = undefined;
      while (this.next < this.notes.length && this.notes[this.next].t < elapsed) this.next += 1;
      return;
    }
    const gap = now - elapsed;
    this.anchor = this.anchor === undefined || Math.abs(gap - this.anchor) > RESYNC_SEC ? gap : this.anchor + (gap - this.anchor) * SMOOTH;
    const latency = Math.min(MAX_LATENCY, this.out.audioLatency);
    while (this.next < this.notes.length) {
      const note = this.notes[this.next];
      if (note.t > elapsed + this.music.lookAheadSec + latency) return;
      this.next += 1;
      const at = this.anchor + note.t - latency;
      if (at >= now - this.music.lateSec) this.out.playAt(note.cue, Math.max(now, at), note.pitch, note.gain);
    }
  }
}
