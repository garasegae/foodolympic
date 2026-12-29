import { z } from 'zod';
import { makeRng } from './rng';
import type { MedalTier } from './medal';

/**
 * 푸딩 나르기(Pudding) — 결정론 엔진.
 *
 * 코어 축: "가속 조절(균형)". 손가락을 옆으로 끌면 접시가 따라가고, 푸딩은 접시가
 * 빨라지거나 멈출 때 반대로 휘청인다. 너무 휘청이면 쓰러진다. 도착 자리에서 흔들림이
 * 가라앉으면 배달 완료 — 빨리 가면 점수가 높지만 멈출 때 위험하다.
 *
 * 설계 원칙: 고정 틱(tickHz) 적분, 모든 무작위성은 시드 RNG, Date.now() 금지.
 * 입력은 틱마다의 손가락 이동량(월드 px) 하나뿐이라 그대로 재생하면 같은 결과가 나온다.
 */
const Tier = z.object({
  puddings: z.number().int().positive(), // 이 라운드에 나르는 개수(쓰러뜨려도 한 개로 센다)
  layers: z.number().int().min(1).max(3), // 쌓인 층수(렌더 + 흔들림 값과 짝)
  omega: z.number().positive(), // 흔들림의 빠르기(rad/s). 작을수록 크게 천천히 휘청인다
  gain: z.number().positive(), // 접시 가속이 기울기로 바뀌는 비율
  spotHalf: z.number().positive(), // 도착 자리의 반폭
  parSec: z.number().positive(), // 이보다 빠르면 퍼펙트
  slowSec: z.number().positive(), // 속도 점수가 0이 되는 시간
  limitSec: z.number().positive(), // 이보다 늦으면 놓친 것
});

export const PuddingContentSchema = z.object({
  world: z.object({ width: z.number().positive(), height: z.number().positive() }),
  tickHz: z.number().int().positive(),
  plate: z.object({
    minX: z.number(), maxX: z.number(), startX: z.number(),
    dragGain: z.number().positive(),
    stiffness: z.number().positive(), damping: z.number().positive(), maxAccel: z.number().positive(),
  }),
  wobble: z.object({
    zeta: z.number().positive(),
    softening: z.number().min(0).max(1), // 많이 기울수록 되돌아오는 힘이 약해진다
    limit: z.number().positive(), // 이만큼 기울면 쓰러진다
    kick: z.number().nonnegative(), // 새 푸딩이 놓일 때의 작은 출렁임
  }),
  delivery: z.object({
    minDistance: z.number().positive(),
    settleLean: z.number().positive(), settleSpeed: z.number().positive(), holdSec: z.number().positive(),
    gapSec: z.number().positive(), fallGapSec: z.number().positive(),
  }),
  scoring: z.object({
    base: z.number(), speedBonus: z.number(), perfectBonus: z.number(), comboStep: z.number(), comboMax: z.number(),
  }),
  medals: z.object({ gold: z.number(), silver: z.number(), bronze: z.number() }),
  rounds: z.object({ count: z.number().int().positive(), tiers: z.array(Tier).min(1) }),
}).refine((c) => c.delivery.minDistance * 2 <= c.plate.maxX - c.plate.minX, {
  message: 'minDistance가 너무 커서 접시가 가운데 있을 때 도착 자리를 놓을 곳이 없다',
});
export type PuddingContent = z.infer<typeof PuddingContentSchema>;
export type PuddingTier = z.infer<typeof Tier>;
export const validatePuddingContent = (raw: unknown): PuddingContent => PuddingContentSchema.parse(raw);

export type PuddingOutcome = 'perfect' | 'good' | 'fell' | 'late';
export interface PuddingEvent { outcome: PuddingOutcome; score: number; combo: number; x: number; dir: number }

export interface PuddingRun {
  roundIndex: number;
  tier: PuddingTier;
  rng: ReturnType<typeof makeRng>;
  tick: number;
  index: number; // 지금 나르는 푸딩 번호
  phase: 'carry' | 'gap' | 'over';
  gapLeft: number; // 틱
  spot: number; // 도착 자리 x
  target: number; // 손가락이 끌어 놓은 자리
  x: number; v: number;
  lean: number; leanV: number; // 기울기(+ = 오른쪽), limit에서 쓰러진다
  carried: number; // 이번 푸딩을 나른 틱
  held: number; // 도착 자리에서 얌전히 있던 틱
  combo: number;
  score: number;
  outcomes: PuddingOutcome[];
}

const GOLDEN = 2654435761;

export function startPuddingRound(content: PuddingContent, seed: number, roundIndex: number, combo = 0): PuddingRun {
  const { tiers } = content.rounds;
  const run: PuddingRun = {
    roundIndex, tier: tiers[Math.min(roundIndex, tiers.length - 1)],
    rng: makeRng((seed ^ Math.imul(roundIndex + 1, GOLDEN)) >>> 0),
    tick: 0, index: 0, phase: 'carry', gapLeft: 0, spot: 0,
    target: content.plate.startX, x: content.plate.startX, v: 0, lean: 0, leanV: 0,
    carried: 0, held: 0, combo, score: 0, outcomes: [],
  };
  placePudding(content, run);
  return run;
}

/** 새 푸딩을 지금 접시 자리에 올리고, 충분히 떨어진 곳에 도착 자리를 정한다. */
function placePudding(content: PuddingContent, run: PuddingRun) {
  const { minX, maxX } = content.plate;
  const far = content.delivery.minDistance;
  const left = Math.max(0, run.x - far - minX);
  const right = Math.max(0, maxX - run.x - far);
  const at = run.rng.range(0, left + right);
  run.spot = at < left ? minX + at : run.x + far + (at - left);
  run.target = run.x;
  run.v = 0;
  run.lean = 0;
  run.leanV = run.rng.range(-1, 1) * content.wobble.kick;
  run.carried = 0;
  run.held = 0;
  run.phase = 'carry';
}

/** 한 틱 진행. dx = 이 틱 동안 손가락이 옆으로 움직인 거리(월드 px). 푸딩 하나가 끝나면 결과를 돌려준다. */
export function stepPudding(content: PuddingContent, run: PuddingRun, dx: number): PuddingEvent | undefined {
  if (run.phase === 'over') return undefined;
  const dt = 1 / content.tickHz;
  run.tick += 1;
  if (run.phase === 'gap') {
    if (--run.gapLeft > 0) return undefined;
    if (run.index + 1 >= run.tier.puddings) { run.phase = 'over'; return undefined; }
    run.index += 1;
    placePudding(content, run);
    return undefined;
  }
  const { plate, wobble, delivery } = content;
  run.target = Math.min(plate.maxX, Math.max(plate.minX, run.target + dx * plate.dragGain));
  const wanted = plate.stiffness * (run.target - run.x) - plate.damping * run.v;
  const accel = Math.min(plate.maxAccel, Math.max(-plate.maxAccel, wanted));
  run.v += accel * dt;
  run.x += run.v * dt;

  const { omega, gain } = run.tier;
  const bend = run.lean / wobble.limit;
  const restore = omega * omega * run.lean * (1 - wobble.softening * bend * bend);
  run.leanV += (-restore - 2 * wobble.zeta * omega * run.leanV - gain * accel) * dt;
  run.lean += run.leanV * dt;
  run.carried += 1;

  if (Math.abs(run.lean) >= wobble.limit) return finish(content, run, 'fell');
  const calm = Math.abs(run.x - run.spot) <= run.tier.spotHalf
    && Math.abs(run.lean) <= delivery.settleLean && Math.abs(run.leanV) <= delivery.settleSpeed;
  run.held = calm ? run.held + 1 : 0;
  const sec = run.carried * dt;
  if (run.held * dt >= delivery.holdSec) return finish(content, run, sec <= run.tier.parSec ? 'perfect' : 'good');
  if (sec >= run.tier.limitSec) return finish(content, run, 'late');
  return undefined;
}

function finish(content: PuddingContent, run: PuddingRun, outcome: PuddingOutcome): PuddingEvent {
  const s = content.scoring;
  const { parSec, slowSec } = run.tier;
  const dir = Math.sign(run.lean) || 1;
  let score = 0;
  if (outcome === 'perfect' || outcome === 'good') {
    const left = Math.min(1, Math.max(0, (slowSec - run.carried / content.tickHz) / (slowSec - parSec)));
    score = Math.round(s.base + s.speedBonus * left + (outcome === 'perfect' ? s.perfectBonus : 0)
      + Math.min(s.comboMax, run.combo * s.comboStep));
    run.combo += 1;
  } else run.combo = 0;
  run.score += score;
  run.outcomes.push(outcome);
  run.phase = 'gap';
  run.gapLeft = Math.round((outcome === 'fell' ? content.delivery.fallGapSec : content.delivery.gapSec) * content.tickHz);
  run.v = 0;
  return { outcome, score, combo: run.combo, x: run.x, dir };
}

/** 한 라운드를 끝까지 돌린다. input은 매 틱의 손가락 이동량을 정한다(봇·리플레이 공용). */
export function simulatePuddingRound(
  content: PuddingContent, seed: number, roundIndex: number, input: (run: Readonly<PuddingRun>) => number, combo = 0,
): PuddingRun {
  const run = startPuddingRound(content, seed, roundIndex, combo);
  while (run.phase !== 'over') stepPudding(content, run, input(run));
  return run;
}

export function puddingMedal(content: PuddingContent, total: number): MedalTier {
  const m = content.medals;
  return total >= m.gold ? 'gold' : total >= m.silver ? 'silver' : total >= m.bronze ? 'bronze' : 'none';
}

export function puddingPointsToNext(content: PuddingContent, total: number): { tier: MedalTier; remaining: number } | null {
  for (const tier of ['bronze', 'silver', 'gold'] as const) {
    if (total < content.medals[tier]) return { tier, remaining: content.medals[tier] - total };
  }
  return null;
}

/** 라운드 결과의 결정론 해시(동일 시드·입력 → 동일 해시). */
export function hashPudding(run: PuddingRun): number {
  let h = 0x811c9dc5 >>> 0;
  for (const v of [run.tick, run.score, Math.round(run.x * 1000), Math.round(run.spot * 1000), ...run.outcomes.map((o) => o.length)]) {
    h = Math.imul(h ^ (v >>> 0), 0x01000193) >>> 0;
  }
  return h;
}
