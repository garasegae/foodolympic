import { z } from 'zod';
import { makeRng } from './rng';
import type { MedalTier } from './medal';

/**
 * 재료 나누기(Sort) — 결정론 엔진.
 *
 * 코어 축: "보고 바로 고르기 + 속도". 맨 앞 재료를 왼쪽·오른쪽 중 맞는 상자로 보내면 곧바로 다음 재료가 온다.
 * 시간이 정해져 있어 빠를수록 많이 담는다. 틀리면 감점에 잠깐 멈추므로 마구 누르면 손해다.
 * 뒤 라운드에서는 상자끼리 자리를 바꿔 손에 익은 방향을 뒤집는다.
 *
 * 설계 원칙: 판정은 (쪽, 시각) 함수, 무작위성은 시드 RNG, Date.now() 금지.
 */
export type SortSide = 'left' | 'right';
const Tier = z.object({
  sec: z.number().positive(),
  left: z.array(z.string()).min(1),
  right: z.array(z.string()).min(1),
  swapAt: z.array(z.number().positive()), // 상자가 자리를 바꾸는 시각(오름차순)
  perfectSec: z.number().positive(), // 재료가 앞에 온 뒤 이 안에 보내면 퍼펙트
  goldChance: z.number().min(0).max(1),
}).refine((t) => !t.left.some((k) => t.right.includes(k)), { message: '한 재료가 양쪽 상자에 있다' });

export const SortContentSchema = z.object({
  world: z.object({ width: z.number().positive(), height: z.number().positive() }),
  queue: z.number().int().positive(), // 라운드마다 준비하는 재료 수(시간 안에 다 못 담을 만큼)
  sameSideMax: z.number().int().positive(), // 같은 쪽이 이어지는 최대 수
  leadSec: z.number().nonnegative(),
  stunSec: z.number().nonnegative(),
  swapSec: z.number().nonnegative(), // 자리를 바꾸는 동안에는 입력을 받지 않는다
  swapWarnSec: z.number().nonnegative(),
  scoring: z.object({
    base: z.number(), perfectBonus: z.number(), goldMult: z.number(), comboStep: z.number(), comboMax: z.number(), wrongPenalty: z.number(),
  }),
  medals: z.object({ gold: z.number(), silver: z.number(), bronze: z.number() }),
  rounds: z.object({ count: z.number().int().positive(), tiers: z.array(Tier).min(1) }),
});
export type SortContent = z.infer<typeof SortContentSchema>;
export type SortTier = z.infer<typeof Tier>;
export const validateSortContent = (raw: unknown): SortContent => SortContentSchema.parse(raw);

export interface SortItem { index: number; kind: string; gold: boolean }
export interface SortRound { index: number; tier: SortTier; items: SortItem[] }
export interface SortRun { cursor: number; frontAt: number; stunUntil: number; combo: number; score: number; sorted: number }
export type SortOutcome = 'perfect' | 'good' | 'wrong';

const GOLDEN = 2654435761;

export function makeSortRound(content: SortContent, seed: number, roundIndex: number): SortRound {
  const { tiers } = content.rounds;
  const tier = tiers[Math.min(roundIndex, tiers.length - 1)];
  const rng = makeRng((seed ^ Math.imul(roundIndex + 1, GOLDEN)) >>> 0);
  const items: SortItem[] = [];
  let side: SortSide = 'left';
  let streak = 0;
  for (let index = 0; index < content.queue; index++) {
    const flip = streak >= content.sameSideMax || rng.next() < 0.5;
    if (flip) side = side === 'left' ? 'right' : 'left';
    streak = flip ? 1 : streak + 1;
    const kinds = tier[side];
    const kind = kinds[Math.min(kinds.length - 1, Math.floor(rng.next() * kinds.length))];
    items.push({ index, kind, gold: rng.next() < tier.goldChance });
  }
  return { index: roundIndex, tier, items };
}

export const startSortRun = (content: SortContent, combo = 0, score = 0): SortRun =>
  ({ cursor: 0, frontAt: content.leadSec, stunUntil: 0, combo, score, sorted: 0 });

/** t까지 상자가 자리를 바꾼 횟수. */
export const swapsBy = (round: SortRound, t: number) => round.tier.swapAt.filter((s) => t >= s).length;
export const isSwapping = (content: SortContent, round: SortRound, t: number) =>
  round.tier.swapAt.some((s) => t >= s && t < s + content.swapSec);

export function sideOf(round: SortRound, kind: string, t: number): SortSide {
  const home = round.tier.left.includes(kind);
  return home === (swapsBy(round, t) % 2 === 0) ? 'left' : 'right';
}

/** 지금 입력을 받을 수 있는가. */
export function canSort(content: SortContent, round: SortRound, run: SortRun, t: number): boolean {
  return run.cursor < round.items.length && t >= content.leadSec && t < round.tier.sec && t >= run.stunUntil && !isSwapping(content, round, t);
}

/** 맨 앞 재료를 side로 보낸다. 받을 수 없는 때면 undefined. run을 갱신한다. */
export function tapSort(content: SortContent, round: SortRound, run: SortRun, side: SortSide, t: number):
{ outcome: SortOutcome; item: SortItem; score: number } | undefined {
  if (!canSort(content, round, run, t)) return undefined;
  const item = round.items[run.cursor];
  const { base, perfectBonus, goldMult, comboStep, comboMax, wrongPenalty } = content.scoring;
  // 자리를 바꾸는 동안은 기다린 시간에 넣지 않는다
  const lastSwap = Math.max(0, ...round.tier.swapAt.filter((s) => t >= s).map((s) => s + content.swapSec));
  const waited = t - Math.max(run.frontAt, lastSwap);
  run.cursor += 1;
  run.frontAt = t;
  if (sideOf(round, item.kind, t) !== side) {
    run.combo = 0;
    run.stunUntil = t + content.stunSec;
    run.frontAt = run.stunUntil;
    const score = -Math.min(wrongPenalty, run.score);
    run.score += score;
    return { outcome: 'wrong', item, score };
  }
  const perfect = waited <= round.tier.perfectSec + 1e-9;
  const score = (base + (perfect ? perfectBonus : 0) + Math.min(comboMax, run.combo * comboStep)) * (item.gold ? goldMult : 1);
  run.combo += 1;
  run.sorted += 1;
  run.score += score;
  return { outcome: perfect ? 'perfect' : 'good', item, score };
}

export function sortMedal(content: SortContent, total: number): MedalTier {
  const { gold, silver, bronze } = content.medals;
  return total >= gold ? 'gold' : total >= silver ? 'silver' : total >= bronze ? 'bronze' : 'none';
}

export function sortPointsToNext(content: SortContent, total: number): { tier: Exclude<MedalTier, 'none'>; remaining: number } | null {
  const tier = ({ none: 'bronze', bronze: 'silver', silver: 'gold', gold: null } as const)[sortMedal(content, total)];
  return tier && { tier, remaining: content.medals[tier] - total };
}

export function hashSort(round: SortRound): string {
  let h = 2166136261;
  for (const ch of JSON.stringify(round)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h.toString(16).padStart(8, '0');
}
