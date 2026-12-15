import { z } from 'zod';
import { makeRng } from './rng';

/**
 * 리듬 떡메치기(Rhythm Pound) — 결정론 엔진.
 *
 * 코어 축: "박자 타이밍 시퀀스"(초밥=조준/궤적·햄버거=균형/전복·음료=단일 멈춤과 구별).
 *  - 한 라운드에 일정 간격 박자(beat)가 줄지어 온다. 플레이어는 박자에 맞춰 탭(떡메).
 *  - 각 박자에서 탭이 박자 시각에 가까울수록 고득점(퍼펙트/굿/미스).
 *  - 퍼펙트 연속이 콤보. 미스/굿은 콤보를 끊는다.
 *
 * 설계 원칙(CLAUDE.md 절대 금지선 준수):
 *  - 박자 시각은 시드로 만든 고정 스케줄(순수). Date.now() 금지 — 탭 오차(초)는 주입값.
 *  - 렌더는 상태를 바꾸지 않음(sim/render 분리). 이 파일은 상태만 다룬다.
 *  - 텍스트/밸런스/수치는 전부 content JSON(SSOT). 하드코딩 상수 없음.
 *
 * 입력 규약: 박자별 오차 offset(초) = 탭시각 − 박자시각. 음수=빠름, 양수=느림.
 *            |offset|이 굿 창을 넘으면(또는 탭 없음) 미스.
 */

export const RhythmContentSchema = z.object({
  world: z.object({ width: z.number().positive(), height: z.number().positive() }),
  windows: z.object({
    perfect: z.number().positive(), // 퍼펙트 창 반폭(초)
    good: z.number().positive(), // 굿 창 반폭(초, perfect보다 넓어야)
  }),
  scoring: z.object({
    base: z.number().nonnegative(),
    perfectBonus: z.number().nonnegative(),
    goodFactor: z.number().nonnegative(), // 굿 점수 = round(base × goodFactor)
    comboStep: z.number().nonnegative(),
    comboMax: z.number().nonnegative(),
  }),
  statMods: z
    .object({
      perfectWindowSpan: z.number().nonnegative(),
      goodWindowSpan: z.number().nonnegative(),
      scoreMultSpan: z.number().nonnegative(),
    })
    .optional(),
  medals: z
    .object({ gold: z.number(), silver: z.number(), bronze: z.number() })
    .optional(),
  rounds: z.object({
    count: z.number().int().positive(),
    beatsPerRound: z.number().int().positive(),
    leadIn: z.number().nonnegative(), // 라운드 시작 후 첫 박자까지 대기(초)
    tiers: z
      .array(z.object({ bpm: z.number().positive() }))
      .min(1),
  }),
});

export type RhythmContent = z.infer<typeof RhythmContentSchema>;

export function validateRhythmContent(raw: unknown): RhythmContent {
  return RhythmContentSchema.parse(raw);
}

/** 한 라운드의 고정 파라미터(시드로 결정). */
export interface RhythmRound {
  index: number;
  bpm: number;
  beatInterval: number; // 60/bpm (초)
  beats: number[]; // 라운드 시작 기준 각 박자 시각(초). 길이 = beatsPerRound
  count: number;
}

/** 캐릭터 능력치가 바꾸는 플레이 보정값. */
export interface RhythmMods {
  perfectEps: number; // 퍼펙트 창 가산(초)
  grace: number; // 굿 창 가산(초) — 미스 관용을 넓힌다
  scoreMult: number; // 점수 배수
}

export const NEUTRAL_RHYTHM_MODS: RhythmMods = {
  perfectEps: 0,
  grace: 0,
  scoreMult: 1,
};

/** 선수 능력치(0..1, 0.5=중립). */
export interface AthleteStats {
  power: number;
  precision: number;
  stability: number;
}

/**
 * 선수 스탯 → 리듬 보정값(순수). 0.5 기준 트레이드오프(세 종목 동일 철학).
 *  - 정밀 precision → 퍼펙트 창(perfectEps) ±
 *  - 안정 stability → 굿 창/미스 관용(grace) ±
 *  - 파워 power      → 점수 배수(scoreMult) ±
 */
export function rhythmModsFromStats(stats: AthleteStats, content: RhythmContent): RhythmMods {
  const m = content.statMods;
  if (!m) return NEUTRAL_RHYTHM_MODS;
  return {
    perfectEps: (stats.precision - 0.5) * m.perfectWindowSpan,
    grace: (stats.stability - 0.5) * m.goodWindowSpan,
    scoreMult: 1 + (stats.power - 0.5) * m.scoreMultSpan,
  };
}

const GOLDEN = 2654435761;

/** 라운드별 독립 시드 분기(세 종목 엔진과 동일 패턴). */
function roundSeed(seed: number, roundIndex: number): number {
  return (seed ^ Math.imul(roundIndex + 1, GOLDEN)) >>> 0;
}

export function makeRhythmRound(
  content: RhythmContent,
  seed: number,
  roundIndex: number,
): RhythmRound {
  const tiers = content.rounds.tiers;
  const tier = tiers[Math.min(roundIndex, tiers.length - 1)];
  // 시드는 (현재) 균등 박자에 영향을 주지 않지만, 라운드별 분기를 소비해 둔다(향후 싱코페이션 확장 여지).
  const rng = makeRng(roundSeed(seed, roundIndex));
  rng.next();
  const beatInterval = 60 / tier.bpm;
  const count = content.rounds.beatsPerRound;
  const beats: number[] = [];
  for (let i = 0; i < count; i++) {
    beats.push(content.rounds.leadIn + i * beatInterval);
  }
  return { index: roundIndex, bpm: tier.bpm, beatInterval, beats, count };
}

export type Grade = 'perfect' | 'good' | 'miss';

export interface BeatResult {
  offset: number; // 탭시각 − 박자시각(초). 미스여도 측정값 유지(연출용)
  grade: Grade;
  score: number;
}

/**
 * 한 박자의 판정(순수).
 * - |offset| ≤ perfect창 → 퍼펙트(보너스+콤보)
 * - ≤ good창 → 굿(부분 점수, 콤보 끊김)
 * - 그 밖 → 미스(0점, 콤보 리셋)
 */
export function resolveBeat(
  content: RhythmContent,
  _round: RhythmRound,
  _beatIndex: number,
  offset: number,
  combo: number,
  mods: RhythmMods = NEUTRAL_RHYTHM_MODS,
): BeatResult {
  const absOff = Math.abs(offset);
  const perfectW = content.windows.perfect + mods.perfectEps;
  const goodW = content.windows.good + mods.grace;
  const s = content.scoring;

  if (absOff <= perfectW) {
    const comboBonus = Math.min(s.comboMax, combo * s.comboStep);
    const score = Math.round((s.base + s.perfectBonus + comboBonus) * mods.scoreMult);
    return { offset, grade: 'perfect', score };
  }
  if (absOff <= goodW) {
    const score = Math.round(s.base * s.goodFactor * mods.scoreMult);
    return { offset, grade: 'good', score };
  }
  return { offset, grade: 'miss', score: 0 };
}

export interface RoundOutcome {
  round: RhythmRound;
  results: BeatResult[];
  score: number;
  perfects: number;
  goods: number;
  misses: number;
  maxCombo: number;
}

export interface SimOptions {
  mods?: RhythmMods;
}

/**
 * 한 라운드를 "박자별 오차 입력열"로 결정론 시뮬레이션.
 * 씬/리플레이/셀프테스트/봇 밸런싱이 공유하는 순수 시뮬레이터.
 * offsets[i] = i번째 박자의 탭 오차(초). 길이가 모자라면 남은 박자는 미스(관용 밖 큰 값).
 */
export function simulateRound(
  content: RhythmContent,
  seed: number,
  roundIndex: number,
  offsets: number[],
  opts: SimOptions = {},
): RoundOutcome {
  const mods = opts.mods ?? NEUTRAL_RHYTHM_MODS;
  const round = makeRhythmRound(content, seed, roundIndex);
  const results: BeatResult[] = [];
  let score = 0;
  let combo = 0;
  let perfects = 0;
  let goods = 0;
  let misses = 0;
  let maxCombo = 0;
  const missOffset = content.windows.good + 999; // 입력 없는 박자 = 확정 미스

  for (let i = 0; i < round.count; i++) {
    const off = i < offsets.length ? offsets[i] : missOffset;
    const r = resolveBeat(content, round, i, off, combo, mods);
    results.push(r);
    score += r.score;
    if (r.grade === 'perfect') {
      combo += 1;
      perfects += 1;
      if (combo > maxCombo) maxCombo = combo;
    } else if (r.grade === 'good') {
      goods += 1;
      combo = 0;
    } else {
      misses += 1;
      combo = 0;
    }
  }

  return { round, results, score, perfects, goods, misses, maxCombo };
}

export type MedalTier = 'gold' | 'silver' | 'bronze' | 'none';

/** 총점 → 메달. */
export function rhythmMedal(content: RhythmContent, totalScore: number): MedalTier {
  const m = content.medals;
  if (!m) return 'none';
  if (totalScore >= m.gold) return 'gold';
  if (totalScore >= m.silver) return 'silver';
  if (totalScore >= m.bronze) return 'bronze';
  return 'none';
}

/** 다음 메달까지 남은 점수(없으면 null). */
export function rhythmPointsToNext(
  content: RhythmContent,
  totalScore: number,
): { tier: MedalTier; remaining: number } | null {
  const m = content.medals;
  if (!m) return null;
  if (totalScore < m.bronze) return { tier: 'bronze', remaining: m.bronze - totalScore };
  if (totalScore < m.silver) return { tier: 'silver', remaining: m.silver - totalScore };
  if (totalScore < m.gold) return { tier: 'gold', remaining: m.gold - totalScore };
  return null;
}
