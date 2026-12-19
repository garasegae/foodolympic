import { z } from 'zod';
import { makeRng } from './rng';
import type { MedalTier } from './medal';

/**
 * 면 뽑기·늘이기(Noodle Stretch) — 결정론 엔진. (종목 10, D-035 / D-036 홀드릴리스 재설계)
 *
 * 코어 축: "배짱 홀드릴리스(push-your-luck)".
 *  - 반죽 가닥을 꾹 눌러 늘인다. 누를수록 길어지고(점점 저항↑) **길수록 고득점**.
 *  - 단 **숨은 한계선(breakpoint)** 을 넘으면 즉시 끊김(0점). "끊기 직전"에 떼는 배짱 싸움.
 *  - 한 라운드 여러 가닥 → 가닥 길이가 균일할수록 보너스.
 *  - 음료(보이는 목표선까지 시간 홀드)와 다른 축: **한계가 숨겨져 있고 많이 늘일수록 이득** = 욕심 vs 안전.
 *
 * 엔진은 입력 기구에 중립이다: 가닥별 "늘인 길이 pull" 만 채점한다(씬이 홀드 시간을 길이로 적분해 주입).
 * closeness = pull/breakpoint (한계에 가까울수록 1), 초과=끊김 0 → 균일성 보너스는 가닥 길이비율 분산 기반.
 *
 * 설계 원칙(CLAUDE.md 절대 금지선 준수):
 *  - Date.now() 금지. 무작위원은 시드 RNG뿐(한계선·가닥). 입력은 가닥별 pull[] 주입.
 *  - 판정은 주입 pull 산술(순수). 렌더는 상태를 바꾸지 않음(sim/render 분리) — 홀드 시간은 씬 전용.
 *  - 텍스트·수치는 content JSON(SSOT). 캐릭터 스탯 무영향(D-029): mods 기본 NEUTRAL, statMods 없음.
 */

export const NoodleContentSchema = z.object({
  world: z.object({ width: z.number().positive(), height: z.number().positive() }),
  scoring: z.object({
    base: z.number().nonnegative(), // 가닥당 최대점(끊기 직전 완벽 스트레치 = closeness 1)
    boldFrac: z.number().min(0).max(1), // pull/breakpoint ≥ 이 값이면 "끊기 직전"(퍼펙트 후보)
    evenBonus: z.number().nonnegative(), // 다가닥 균일성 보너스 최대
    evenVarRef: z.number().positive(), // 균일성 정규화 기준 분산(길이비율 분산이 이 값이면 보너스 0)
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
          breakMin: z.number().positive(), // 숨은 한계선(정규화 길이) 범위 — 라운드당 단일 한계 추첨
          breakMax: z.number().positive(),
          stretchRate: z.number().positive(), // 씬 연출용: 홀드 시 초당 늘어나는 정규화 길이(라운드마다 증가=긴장↑). 엔진 점수 무관.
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
  breakpoint: number; // 숨은 한계선(초과 시 끊김) — 씬은 표시하지 않음
  stretchRate: number; // 씬 연출(초당 길이) — 점수 무관
  boldFrac: number;
}

const GOLDEN = 2654435761;

function roundSeed(seed: number, roundIndex: number): number {
  return (seed ^ Math.imul(roundIndex + 1, GOLDEN)) >>> 0;
}

export function makeNoodleRound(content: NoodleContent, seed: number, roundIndex: number): NoodleRound {
  const tiers = content.rounds.tiers;
  const tier = tiers[Math.min(roundIndex, tiers.length - 1)];
  const rng = makeRng(roundSeed(seed, roundIndex));
  const breakpoint = rng.range(tier.breakMin, tier.breakMax);
  return {
    index: roundIndex,
    strands: tier.strands,
    breakpoint,
    stretchRate: tier.stretchRate,
    boldFrac: content.scoring.boldFrac,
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

export type StrandOutcome = 'bold' | 'good' | 'short' | 'broken' | 'empty';

export interface StrandResult {
  pull: number | null;
  closeness: number; // 0..1 (pull/breakpoint)
  outcome: StrandOutcome;
  score: number;
}

export interface NoodleResult {
  strands: StrandResult[];
  broken: number;
  completed: number; // 끊기지 않고 늘인 가닥 수
  evenness: number; // 완성 가닥 길이비율 균일성 0..1
  evenBonus: number;
  perfect: boolean;
  score: number;
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/**
 * 한 라운드를 판정(순수). pulls[i] = 가닥 i의 늘인 길이(정규화). undefined=안 늘림.
 *  - pull > breakpoint → 끊김, 0점(부분점 없음 = 욕심의 대가).
 *  - else closeness = pull/breakpoint (한계에 가까울수록 1), 점수 = base·closeness.
 *  - 균일성 = 완성 가닥 길이비율(pull/breakpoint) 분산 기반 보너스.
 */
export function resolveNoodle(
  content: NoodleContent,
  round: NoodleRound,
  pulls: number[],
  mods: NoodleMods = NEUTRAL_NOODLE_MODS,
): NoodleResult {
  const s = content.scoring;
  const strands: StrandResult[] = [];
  const completedFracs: number[] = [];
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
    const closeness = clamp01(pull / round.breakpoint);
    const score = s.base * closeness;
    sum += score;
    completedFracs.push(closeness);
    const outcome: StrandOutcome = closeness >= s.boldFrac ? 'bold' : closeness >= 0.62 ? 'good' : 'short';
    strands.push({ pull, closeness, outcome, score });
  }

  let evenness = 0;
  if (completedFracs.length >= 2) {
    const mu = completedFracs.reduce((a, b) => a + b, 0) / completedFracs.length;
    const varc = completedFracs.reduce((a, b) => a + (b - mu) * (b - mu), 0) / completedFracs.length;
    evenness = clamp01(1 - varc / s.evenVarRef);
  }
  const evenBonus = s.evenBonus * evenness;

  const perfect =
    broken === 0 &&
    completedFracs.length === round.strands &&
    completedFracs.every((f) => f >= s.boldFrac) &&
    evenness >= s.perfectEven;

  const score = Math.max(0, Math.round((sum + evenBonus) * mods.scoreMult));
  return { strands, broken, completed: completedFracs.length, evenness, evenBonus, perfect, score };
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
  push(Math.round(round.breakpoint * 1000));
  push(Math.round(round.stretchRate * 1000));
  return h >>> 0;
}
