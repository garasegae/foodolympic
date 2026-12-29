import { z } from 'zod';
import { makeRng } from './rng';
import type { MedalTier } from './medal';

/**
 * 팝콘 잡기(Popcorn) — 결정론 엔진.
 *
 * 코어 축: "여러 곳을 보는 반응 + 참기". 팬 위의 옥수수가 들썩이다 펑 터지면 바로 탭해 담는다.
 * 터지기 전에 누르면 불발, 늦으면 떨어지고, 탄 것은 누르면 감점이다.
 * 라운드마다 진짜 팝콘처럼 드문드문 → 쏟아짐 → 잦아듦으로 이어진다.
 *
 * 설계 원칙: 판정은 (칸, 시각) 순수 함수, 무작위성은 시드 RNG, Date.now() 금지.
 */
const Tier = z.object({
  pops: z.number().int().positive(),
  sec: z.number().positive(), // 첫 팝콘부터 마지막 팝콘까지의 길이
  warnSec: z.number().positive(), // 터지기 전 들썩이는 시간
  windowSec: z.number().positive(), // 터진 뒤 담을 수 있는 시간
  perfectSec: z.number().positive(),
  burntChance: z.number().min(0).max(1),
  goldChance: z.number().min(0).max(1),
  maxActive: z.number().int().positive(), // 한꺼번에 살아 있을 수 있는 수
});

export const PopcornContentSchema = z.object({
  world: z.object({ width: z.number().positive(), height: z.number().positive() }),
  slots: z.number().int().positive(),
  crescendo: z.number().min(0).max(0.95), // 가운데로 몰리는 정도(0=고르게)
  jitter: z.number().min(0).max(1),
  slotRestSec: z.number().nonnegative(), // 같은 칸이 다시 쓰이기까지
  leadSec: z.number().nonnegative(),
  tailSec: z.number().nonnegative(),
  scoring: z.object({
    base: z.number(), perfectBonus: z.number(), goldMult: z.number(), comboStep: z.number(), comboMax: z.number(), burntPenalty: z.number(),
  }),
  medals: z.object({ gold: z.number(), silver: z.number(), bronze: z.number() }),
  rounds: z.object({ count: z.number().int().positive(), tiers: z.array(Tier).min(1) }),
});
export type PopcornContent = z.infer<typeof PopcornContentSchema>;
export type PopcornTier = z.infer<typeof Tier>;
export const validatePopcornContent = (raw: unknown): PopcornContent => PopcornContentSchema.parse(raw);

export type PopKind = 'plain' | 'gold' | 'burnt';
export interface Pop { index: number; slot: number; kind: PopKind; warnAt: number; popAt: number; endAt: number }
export interface PopcornRound { index: number; tier: PopcornTier; pops: Pop[]; duration: number }
export type PopOutcome = 'perfect' | 'good' | 'early' | 'burnt' | 'missed' | 'avoided';

const GOLDEN = 2654435761;

export function makePopcornRound(content: PopcornContent, seed: number, roundIndex: number): PopcornRound {
  const { tiers } = content.rounds;
  const tier = tiers[Math.min(roundIndex, tiers.length - 1)];
  const rng = makeRng((seed ^ Math.imul(roundIndex + 1, GOLDEN)) >>> 0);
  const pops: Pop[] = [];
  const freeAt = Array.from({ length: content.slots }, () => 0);
  let last = 0;
  for (let i = 0; i < tier.pops; i++) {
    // u를 가운데로 몰아 "드문드문 → 쏟아짐 → 잦아듦"을 만든다.
    const u = (i + 0.5 + (rng.next() - 0.5) * content.jitter) / tier.pops;
    const spread = u + content.crescendo * Math.sin(2 * Math.PI * u) / (2 * Math.PI);
    let warnAt = Math.max(last, content.leadSec + tier.sec * spread - tier.warnSec);
    // 한꺼번에 살아 있는 수가 넘치면 가장 먼저 끝나는 것까지 미룬다.
    const alive = pops.map((p) => p.endAt).filter((end) => end > warnAt).sort((a, b) => a - b);
    if (alive.length >= tier.maxActive) warnAt = alive[alive.length - tier.maxActive];
    const open = freeAt.map((at, slot) => ({ at, slot })).filter(({ at }) => at <= warnAt);
    const pick = open.length > 0
      ? open[Math.min(open.length - 1, Math.floor(rng.next() * open.length))]
      : freeAt.map((at, slot) => ({ at, slot })).sort((a, b) => a.at - b.at)[0];
    warnAt = Math.max(warnAt, pick.at);
    const roll = rng.next();
    const kind: PopKind = i < 2 ? 'plain'
      : roll < tier.burntChance ? 'burnt' : roll < tier.burntChance + tier.goldChance ? 'gold' : 'plain';
    const popAt = warnAt + tier.warnSec;
    const endAt = popAt + tier.windowSec;
    freeAt[pick.slot] = endAt + content.slotRestSec;
    last = warnAt;
    pops.push({ index: i, slot: pick.slot, kind, warnAt, popAt, endAt });
  }
  return { index: roundIndex, tier, pops, duration: Math.max(...pops.map((p) => p.endAt)) + content.tailSec };
}

/** 그 칸에서 지금 살아 있는(들썩이거나 터진) 것. */
export function popAtSlot(round: PopcornRound, resolved: ReadonlySet<number>, slot: number, t: number): Pop | undefined {
  return round.pops.find((p) => p.slot === slot && t >= p.warnAt && t < p.endAt && !resolved.has(p.index));
}

/** 탭 한 번의 판정(순수). */
export function judgePopTap(round: PopcornRound, pop: Pop, t: number): PopOutcome {
  if (t < pop.popAt) return 'early';
  if (pop.kind === 'burnt') return 'burnt';
  return t - pop.popAt <= round.tier.perfectSec ? 'perfect' : 'good';
}

export function popScore(content: PopcornContent, pop: Pop, outcome: PopOutcome, combo: number): number {
  const s = content.scoring;
  if (outcome === 'burnt') return -s.burntPenalty;
  if (outcome !== 'perfect' && outcome !== 'good') return 0;
  const raw = s.base + (outcome === 'perfect' ? s.perfectBonus : 0) + Math.min(s.comboMax, combo * s.comboStep);
  return raw * (pop.kind === 'gold' ? s.goldMult : 1);
}

/** 콤보는 담으면 늘고, 불발·놓침·탄 것에 끊긴다. 탄 것을 피한 것은 그대로다. */
export const nextCombo = (combo: number, outcome: PopOutcome): number =>
  outcome === 'perfect' || outcome === 'good' ? combo + 1 : outcome === 'avoided' ? combo : 0;

/** 아무도 누르지 않고 끝난 것의 결과. */
export const expirePop = (pop: Pop): PopOutcome => (pop.kind === 'burnt' ? 'avoided' : 'missed');

export interface PopTap { slot: number; t: number }
export interface PopcornSim { score: number; combo: number; outcomes: PopOutcome[] }

/** 탭 목록으로 한 라운드를 끝까지 판정한다(봇·리플레이·셀프테스트 공용). */
export function simulatePopcornRound(content: PopcornContent, round: PopcornRound, taps: readonly PopTap[], start = { score: 0, combo: 0 }): PopcornSim {
  const resolved = new Set<number>();
  const outcomes: PopOutcome[] = Array.from({ length: round.pops.length }, () => 'missed');
  let { score, combo } = start;
  const settle = (pop: Pop, outcome: PopOutcome) => {
    resolved.add(pop.index);
    outcomes[pop.index] = outcome;
    score = Math.max(0, score + popScore(content, pop, outcome, combo));
    combo = nextCombo(combo, outcome);
  };
  const expire = (t: number) => {
    for (const p of [...round.pops].sort((a, b) => a.endAt - b.endAt)) {
      if (p.endAt <= t && !resolved.has(p.index)) settle(p, expirePop(p));
    }
  };
  for (const tap of [...taps].sort((a, b) => a.t - b.t)) {
    expire(tap.t);
    const pop = popAtSlot(round, resolved, tap.slot, tap.t);
    if (pop) settle(pop, judgePopTap(round, pop, tap.t));
  }
  expire(Infinity);
  return { score, combo, outcomes };
}

export function popcornMedal(content: PopcornContent, total: number): MedalTier {
  const m = content.medals;
  return total >= m.gold ? 'gold' : total >= m.silver ? 'silver' : total >= m.bronze ? 'bronze' : 'none';
}

export function popcornPointsToNext(content: PopcornContent, total: number): { tier: MedalTier; remaining: number } | null {
  for (const tier of ['bronze', 'silver', 'gold'] as const) {
    if (total < content.medals[tier]) return { tier, remaining: content.medals[tier] - total };
  }
  return null;
}

export function hashPopcorn(round: PopcornRound): number {
  let h = 0x811c9dc5 >>> 0;
  for (const p of round.pops) {
    for (const v of [p.slot, p.kind.length, Math.round(p.popAt * 1000)]) h = Math.imul(h ^ (v >>> 0), 0x01000193) >>> 0;
  }
  return h;
}
