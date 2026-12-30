import { z } from 'zod';
import { makeRng } from './rng';
import type { MedalTier } from './medal';

/**
 * 리듬 떡메 — 결정론 엔진(D-049).
 *
 * 장구 구음대로 두 손을 나눠 친다: 쿵(왼손, 떡 치기) / 덕(오른손, 떡 뒤집기) / 덩(두 손 함께).
 *  - 라운드의 장단은 한 마디짜리 무늬(patterns)를 시드로 골라 잇고, 마지막 마디는 finish로 맺는다.
 *  - 무늬 한 글자가 한 칸(step): K=쿵, D=덕, T=덩(쿵+덕), .=쉼.
 *  - 탭은 같은 손의 아직 안 친 박자 가운데 가장 가까운 것과 견준다. 창 밖의 탭은 헛손질(감점·콤보 끊김).
 *
 * Date.now() 금지. 탭 시각(라운드 시작 기준 초)은 주입값이고, 이 파일은 상태만 다룬다.
 */

export const BEAT_LANES = ['kung', 'deok'] as const;
export type BeatLane = (typeof BEAT_LANES)[number];

const Pattern = z.string().regex(/^[KDT.]+$/);

export const RhythmContentSchema = z.object({
  world: z.object({ width: z.number().positive(), height: z.number().positive() }),
  windows: z.object({
    perfect: z.number().positive(), // 퍼펙트 창 반폭(초)
    good: z.number().positive(), // 굿 창 반폭(초)
  }).refine((w) => w.good > w.perfect, 'good 창은 perfect보다 넓어야 한다'),
  scoring: z.object({
    perfect: z.number().nonnegative(),
    good: z.number().nonnegative(),
    comboStep: z.number().nonnegative(), // 이어 친 수 1당 가산
    comboMax: z.number().nonnegative(),
    strayPenalty: z.number().nonnegative(), // 헛손질 1회당 감점
  }),
  medals: z.object({ gold: z.number(), silver: z.number(), bronze: z.number() }).optional(),
  rounds: z.object({
    count: z.number().int().positive(),
    countInBeats: z.number().int().nonnegative(), // 첫 마디 앞의 예비 박
    approachSec: z.number().positive(), // 떡이 나타나 치는 자리까지 오는 시간(초)
    tiers: z.array(z.object({
      bpm: z.number().positive(),
      beatsPerBar: z.number().int().positive(),
      stepsPerBeat: z.number().int().positive(),
      bars: z.number().int().min(2), // 맺는 마디 포함
      patterns: z.array(Pattern).min(2),
      finish: Pattern,
    }).refine((t) => [...t.patterns, t.finish].every((p) => p.length === t.beatsPerBar * t.stepsPerBeat), '무늬 길이는 한 마디의 칸 수와 같아야 한다')).min(1),
  }),
});

export type RhythmContent = z.infer<typeof RhythmContentSchema>;

export function validateRhythmContent(raw: unknown): RhythmContent {
  return RhythmContentSchema.parse(raw);
}

export interface RhythmHit {
  t: number; // 라운드 시작 기준 시각(초)
  lane: BeatLane;
  pair: boolean; // 덩의 한쪽
  bar: number;
}

export interface RhythmRound {
  index: number;
  beatSec: number;
  barSec: number;
  leadIn: number; // 첫 마디가 시작하는 시각
  bars: string[];
  hits: RhythmHit[]; // 시각순. 덩은 쿵·덕 두 개가 같은 시각에 이어 나온다
  length: number; // 마지막 마디가 끝나는 시각
}

const GOLDEN = 2654435761;

function roundSeed(seed: number, roundIndex: number): number {
  return (seed ^ Math.imul(roundIndex + 1, GOLDEN)) >>> 0;
}

export function makeRhythmRound(content: RhythmContent, seed: number, roundIndex: number): RhythmRound {
  const { tiers, countInBeats } = content.rounds;
  const tier = tiers[Math.min(roundIndex, tiers.length - 1)];
  const rng = makeRng(roundSeed(seed, roundIndex));
  const beatSec = 60 / tier.bpm;
  const barSec = beatSec * tier.beatsPerBar;
  const leadIn = beatSec * countInBeats;
  const bars: string[] = [];
  let last = -1;
  for (let b = 0; b < tier.bars - 1; b++) {
    // 같은 무늬가 잇달아 나오지 않게 직전 것을 빼고 뽑는다
    let pick = rng.int(tier.patterns.length - (last < 0 ? 0 : 1));
    if (last >= 0 && pick >= last) pick += 1;
    last = pick;
    bars.push(tier.patterns[pick]);
  }
  bars.push(tier.finish);
  const hits: RhythmHit[] = [];
  bars.forEach((pattern, bar) => {
    [...pattern].forEach((mark, step) => {
      const t = leadIn + bar * barSec + (step * beatSec) / tier.stepsPerBeat;
      if (mark === 'K' || mark === 'T') hits.push({ t, lane: 'kung', pair: mark === 'T', bar });
      if (mark === 'D' || mark === 'T') hits.push({ t, lane: 'deok', pair: mark === 'T', bar });
    });
  });
  return { index: roundIndex, beatSec, barSec, leadIn, bars, hits, length: leadIn + tier.bars * barSec };
}

export type Grade = 'perfect' | 'good' | 'miss';

export interface RhythmRun {
  grades: (Grade | undefined)[]; // 박자별 판정(undefined=아직)
  score: number;
  combo: number;
  maxCombo: number;
  strays: number;
}

export function startRhythmRun(round: RhythmRound, score = 0, combo = 0): RhythmRun {
  return { grades: round.hits.map(() => undefined), score, combo, maxCombo: combo, strays: 0 };
}

export interface TapResult {
  run: RhythmRun;
  hit?: number; // 맞은 박자(없으면 헛손질)
  grade: Grade | 'stray';
  gained: number;
  offset: number; // 탭 시각 − 박자 시각(초). 헛손질은 0
}

/** 한 손의 탭을 판정한다(순수). */
export function tapRhythm(content: RhythmContent, round: RhythmRound, run: RhythmRun, lane: BeatLane, t: number): TapResult {
  const { windows, scoring: s } = content;
  const last = round.hits[round.hits.length - 1].t;
  let hit = -1;
  let near = Infinity;
  round.hits.forEach((h, i) => {
    if (h.lane !== lane || run.grades[i]) return;
    const d = Math.abs(t - h.t);
    if (d < near) { near = d; hit = i; }
  });
  if (hit < 0 || near > windows.good) {
    // 예비 박과 맺은 뒤에는 칠 박자가 없으니 벌하지 않는다
    if (t < round.leadIn - windows.good || t > last + windows.good) return { run, grade: 'stray', gained: 0, offset: 0 };
    const score = Math.max(0, run.score - s.strayPenalty);
    return { run: { ...run, score, combo: 0, strays: run.strays + 1 }, grade: 'stray', gained: score - run.score, offset: 0 };
  }
  const grade: Grade = near <= windows.perfect ? 'perfect' : 'good';
  const gained = s[grade] + Math.min(s.comboMax, run.combo * s.comboStep);
  const combo = run.combo + 1;
  const grades = [...run.grades];
  grades[hit] = grade;
  return {
    run: { ...run, grades, score: run.score + gained, combo, maxCombo: Math.max(run.maxCombo, combo) },
    hit, grade, gained, offset: t - round.hits[hit].t,
  };
}

/** 시각 t까지 치지 못하고 지나간 박자를 놓침으로 처리한다(순수). */
export function sweepRhythm(content: RhythmContent, round: RhythmRound, run: RhythmRun, t: number): { run: RhythmRun; missed: number[] } {
  const missed: number[] = [];
  round.hits.forEach((h, i) => { if (!run.grades[i] && t > h.t + content.windows.good) missed.push(i); });
  if (!missed.length) return { run, missed };
  const grades = [...run.grades];
  for (const i of missed) grades[i] = 'miss';
  return { run: { ...run, grades, combo: 0 }, missed };
}

export interface RhythmTap { t: number; lane: BeatLane }

/** 한 라운드를 탭 열로 끝까지 돌린다. 씬·봇·테스트가 같은 판정을 쓴다. */
export function simulateRound(content: RhythmContent, seed: number, roundIndex: number, taps: readonly RhythmTap[], from?: { score: number; combo: number }): RhythmRun {
  const round = makeRhythmRound(content, seed, roundIndex);
  let run = startRhythmRun(round, from?.score, from?.combo);
  for (const tap of [...taps].sort((a, b) => a.t - b.t)) {
    run = sweepRhythm(content, round, run, tap.t).run;
    run = tapRhythm(content, round, run, tap.lane, tap.t).run;
  }
  return sweepRhythm(content, round, run, Infinity).run;
}

export function rhythmMedal(content: RhythmContent, totalScore: number): MedalTier {
  const m = content.medals;
  if (!m) return 'none';
  if (totalScore >= m.gold) return 'gold';
  if (totalScore >= m.silver) return 'silver';
  if (totalScore >= m.bronze) return 'bronze';
  return 'none';
}

/** 다음 메달까지 남은 점수(없으면 null). */
export function rhythmPointsToNext(content: RhythmContent, totalScore: number): { tier: MedalTier; remaining: number } | null {
  const m = content.medals;
  if (!m) return null;
  if (totalScore < m.bronze) return { tier: 'bronze', remaining: m.bronze - totalScore };
  if (totalScore < m.silver) return { tier: 'silver', remaining: m.silver - totalScore };
  if (totalScore < m.gold) return { tier: 'gold', remaining: m.gold - totalScore };
  return null;
}

/** 라운드 장단의 결정론 해시. */
export function hashRhythm(round: RhythmRound): number {
  let h = 0x811c9dc5 >>> 0;
  const push = (v: number) => { h = Math.imul(h ^ (v >>> 0), 0x01000193) >>> 0; };
  push(round.bars.length);
  for (const hit of round.hits) { push(Math.round(hit.t * 1e6)); push(hit.lane === 'kung' ? 1 : 2); push(hit.pair ? 1 : 0); }
  return h;
}
