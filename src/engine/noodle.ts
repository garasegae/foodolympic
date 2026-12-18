import { z } from 'zod';
import { makeRng } from './rng';
import type { MedalTier } from './medal';

/**
 * 면 뽑기·늘이기(Noodle Stretch) — 결정론 엔진. (종목 10, D-035)
 *
 * 코어 축: "드래그 정밀(공간 거리)".
 *  - 반죽 가닥을 당겨 '목표 길이'에 맞춘다. 단 '안전 한계선(breakpoint)'을 넘으면 즉시 끊김(0점).
 *  - 한 라운드 여러 가닥 → 가닥 길이가 균일할수록 보너스.
 *  - 음료(시간 홀드)와 다른 축: 공간 드래그 거리 + 파단 임계(과함=즉사). 차별 레버 = ① 끊김 즉사 ② 균일성 ③ 후반 안전여유 급축소.
 *
 * 설계 원칙(CLAUDE.md 절대 금지선 준수):
 *  - Date.now() 금지. 무작위원은 시드 RNG뿐(목표·한계·가닥). 입력은 가닥별 당긴 길이 pulls[] 주입.
 *  - 판정은 주입 pulls 산술(순수). 렌더는 상태를 바꾸지 않음(sim/render 분리).
 *  - 텍스트·수치는 content JSON(SSOT). 캐릭터 스탯 무영향(D-029): mods 기본 NEUTRAL, statMods 없음.
 */

export const NoodleContentSchema = z.object({
  world: z.object({ width: z.number().positive(), height: z.number().positive() }),
  scoring: z.object({
    base: z.number().nonnegative(), // 가닥당 목표 적중(closeness=1) 기본점
    tolBand: z.number().positive(), // closeness 밴드 폭(|pull-target| 이 밴드면 0점)
    evenBonus: z.number().nonnegative(), // 다가닥 균일성 보너스 최대
    evenVarRef: z.number().positive(), // 균일성 정규화 기준 분산(이 값이면 보너스 0)
    perfectEps: z.number().positive(), // 퍼펙트 가닥 목표 편차 상한
    perfectEven: z.number().min(0).max(1), // 퍼펙트 최소 균일성
  }),
  statMods: z.object({ scoreMultSpan: z.number().nonnegative() }).optional(),
  medals: z.object({ gold: z.number(), silver: z.number(), bronze: z.number() }).optional(),
  rounds: z.object({
    count: z.number().int().positive(),
    tiers: z
      .array(
        z.object({
          strands: z.number().int().min(1), // 가닥 수
          targetMin: z.number().positive(), // 목표 길이(정규화) 범위 — 라운드당 단일 목표를 뽑음
          targetMax: z.number().positive(),
          safeMargin: z.number().positive(), // 목표~끊김 여유(breakpoint=target+safeMargin), 라운드마다 축소
        }),
      )
      .min(1),
  }),
});

export type NoodleContent = z.infer<typeof NoodleContentSchema>;

export function validateNoodleContent(raw: unknown): NoodleContent {
  return NoodleContentSchema.parse(raw);
}

/* ── 라운드 ───────────────────────────────────────────────── */

export interface NoodleRound {
  index: number;
  strands: number;
  target: number; // 라운드 단일 목표 길이(가닥 공통)
  breakpoint: number; // target + safeMargin (초과 시 끊김)
  tolBand: number;
}

const GOLDEN = 2654435761;

function roundSeed(seed: number, roundIndex: number): number {
  return (seed ^ Math.imul(roundIndex + 1, GOLDEN)) >>> 0;
}

export function makeNoodleRound(content: NoodleContent, seed: number, roundIndex: number): NoodleRound {
  const tiers = content.rounds.tiers;
  const tier = tiers[Math.min(roundIndex, tiers.length - 1)];
  const rng = makeRng(roundSeed(seed, roundIndex));
  const target = rng.range(tier.targetMin, tier.targetMax);
  return {
    index: roundIndex,
    strands: tier.strands,
    target,
    breakpoint: target + tier.safeMargin,
    tolBand: content.scoring.tolBand,
  };
}

/* ── 판정 ─────────────────────────────────────────────────── */

export interface NoodleMods {
  scoreMult: number;
}
export const NEUTRAL_NOODLE_MODS: NoodleMods = { scoreMult: 1 };

export interface AthleteStats {
  power: number;
  precision: number;
  stability: number;
}

export function noodleModsFromStats(stats: AthleteStats, content: NoodleContent): NoodleMods {
  const m = content.statMods;
  if (!m) return NEUTRAL_NOODLE_MODS;
  return { scoreMult: 1 + (stats.power - 0.5) * m.scoreMultSpan };
}

export type StrandOutcome = 'hit' | 'short' | 'broken' | 'empty';

export interface StrandResult {
  pull: number | null;
  closeness: number; // 0..1
  outcome: StrandOutcome;
  score: number;
}

export interface NoodleResult {
  strands: StrandResult[];
  broken: number;
  completed: number; // 끊기지 않고 당긴 가닥 수
  evenness: number; // 완성 가닥 길이 균일성 0..1
  evenBonus: number;
  perfect: boolean;
  score: number;
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/**
 * 한 라운드를 판정(순수). pulls[i] = 가닥 i의 당긴 길이(정규화). undefined=안 당김.
 *  - pull > breakpoint → 끊김, 0점(부분점 없음 = 음료 대비 가혹).
 *  - else closeness = 1 − |pull−target|/tolBand (하한 0).
 *  - 균일성 = 완성 가닥 길이 분산 기반 보너스.
 */
export function resolveNoodle(
  content: NoodleContent,
  round: NoodleRound,
  pulls: number[],
  mods: NoodleMods = NEUTRAL_NOODLE_MODS,
): NoodleResult {
  const s = content.scoring;
  const strands: StrandResult[] = [];
  const completedPulls: number[] = [];
  let broken = 0;
  let sum = 0;

  for (let i = 0; i < round.strands; i++) {
    const pull = pulls[i];
    if (pull === undefined) {
      strands.push({ pull: null, closeness: 0, outcome: 'empty', score: 0 });
      continue;
    }
    if (pull > round.breakpoint) {
      broken += 1;
      strands.push({ pull, closeness: 0, outcome: 'broken', score: 0 });
      continue;
    }
    const closeness = clamp01(1 - Math.abs(pull - round.target) / round.tolBand);
    const score = s.base * closeness;
    sum += score;
    completedPulls.push(pull);
    strands.push({
      pull,
      closeness,
      outcome: Math.abs(pull - round.target) <= round.tolBand * 0.5 ? 'hit' : 'short',
      score,
    });
  }

  let evenness = 0;
  if (completedPulls.length >= 2) {
    const mu = completedPulls.reduce((a, b) => a + b, 0) / completedPulls.length;
    const varc = completedPulls.reduce((a, b) => a + (b - mu) * (b - mu), 0) / completedPulls.length;
    evenness = clamp01(1 - varc / s.evenVarRef);
  } else if (completedPulls.length === 1) {
    evenness = 0; // 한 가닥으로는 균일성 보너스 없음
  }
  const evenBonus = s.evenBonus * evenness;

  const perfect =
    broken === 0 &&
    completedPulls.length === round.strands &&
    strands.every((st) => st.pull !== null && Math.abs(st.pull - round.target) <= s.perfectEps) &&
    evenness >= s.perfectEven;

  const score = Math.max(0, Math.round((sum + evenBonus) * mods.scoreMult));
  return { strands, broken, completed: completedPulls.length, evenness, evenBonus, perfect, score };
}

/* ── 시뮬레이션 ───────────────────────────────────────────── */

export interface RoundOutcome {
  round: NoodleRound;
  result: NoodleResult;
  score: number;
  perfect: boolean;
}

export interface SimOptions {
  mods?: NoodleMods;
}

export function simulateRound(
  content: NoodleContent,
  seed: number,
  roundIndex: number,
  pulls: number[],
  opts: SimOptions = {},
): RoundOutcome {
  const mods = opts.mods ?? NEUTRAL_NOODLE_MODS;
  const round = makeNoodleRound(content, seed, roundIndex);
  const result = resolveNoodle(content, round, pulls, mods);
  return { round, result, score: result.score, perfect: result.perfect };
}

export type { MedalTier };

export function noodleMedal(content: NoodleContent, totalScore: number): MedalTier {
  const m = content.medals;
  if (!m) return 'none';
  if (totalScore >= m.gold) return 'gold';
  if (totalScore >= m.silver) return 'silver';
  if (totalScore >= m.bronze) return 'bronze';
  return 'none';
}

export function noodlePointsToNext(
  content: NoodleContent,
  totalScore: number,
): { tier: MedalTier; remaining: number } | null {
  const m = content.medals;
  if (!m) return null;
  if (totalScore < m.bronze) return { tier: 'bronze', remaining: m.bronze - totalScore };
  if (totalScore < m.silver) return { tier: 'silver', remaining: m.silver - totalScore };
  if (totalScore < m.gold) return { tier: 'gold', remaining: m.gold - totalScore };
  return null;
}

/** 라운드 파라미터의 결정론 해시(동일 시드 → 동일 해시 셀프테스트용). */
export function hashNoodle(round: NoodleRound): number {
  let h = 0x811c9dc5 >>> 0;
  const push = (v: number) => {
    h ^= v >>> 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  push(round.strands);
  push(Math.round(round.target * 1000));
  push(Math.round(round.breakpoint * 1000));
  push(Math.round(round.tolBand * 1000));
  return h >>> 0;
}
