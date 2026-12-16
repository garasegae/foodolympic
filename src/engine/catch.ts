import { z } from 'zod';
import { makeRng } from './rng';
import type { MedalTier } from './medal';

/**
 * 떨어지는 재료 받기(Catch) — 결정론 엔진.
 *
 * 코어 축: "좌우 이동 + 반응/추적 정확도".
 *  - 햄버거(균형), 음료(멈춤), 리듬(박자), 썰기(스와이프)와 다른 다섯 번째 축.
 *  - 재료가 위에서 일정 속도로 수직 낙하한다(x 고정, y = spawnY + fallSpeed·tau).
 *  - 플레이어는 접시(바구니)를 좌우로 움직여, 재료가 받이선(catchY)을 지날 때 그 아래에
 *    있으면 받는다. 좋은 재료 = 득점(가운데로 받을수록 퍼펙트+콤보), 폭탄/상한 것 = 감점·콤보 리셋.
 *  - 재료는 서로 독립(하나 놓쳐도 라운드는 계속). 나쁜 재료는 "안 받는" 게 정답.
 *
 * 설계 원칙(CLAUDE.md 절대 금지선 준수):
 *  - 중력 적분 없음. 낙하는 등속(fallSpeed)의 순수 선형. 받이선 통과 시각은 결정론으로 계산된다.
 *  - Date.now() 금지. 모든 무작위성은 시드 RNG(xorshift32)에서. 바구니 위치는 주입값.
 *  - 렌더는 상태를 바꾸지 않음(sim/render 분리). 이 파일은 상태만 다룬다.
 *  - 텍스트/밸런스/수치는 전부 content JSON(SSOT). 여기엔 하드코딩 상수 없음.
 */

export const CatchContentSchema = z.object({
  world: z.object({ width: z.number().positive(), height: z.number().positive() }),
  physics: z.object({
    spawnY: z.number(), // 재료가 나타나는 y(화면 위, 보통 음수)
    catchY: z.number().positive(), // 받이선 y(바구니가 선 높이)
    itemRadius: z.number().positive(),
    basketHalfWidth: z.number().positive(), // 기본 바구니 반폭(티어가 덮어쓸 수 있음)
    /** 동시 낙하 쌍의 최소 중심 간격(px). 한 쌍은 바구니로 둘 다 받을 수 없게 떨어뜨린다. */
    pairMinGap: z.number().positive().optional(),
  }),
  /** 스폰 x 범위를 안쪽으로 당기는 비율(0=가장자리까지, 0.1=양쪽 10% 안쪽). */
  spawnMarginRatio: z.number().min(0).max(0.4),
  scoring: z.object({
    base: z.number().nonnegative(),
    perfectBonus: z.number().nonnegative(),
    comboStep: z.number().nonnegative(),
    comboMax: z.number().nonnegative(),
    /** |offset| ≤ basketHalfWidth·ratio 이면 퍼펙트(가운데로 받음). */
    perfectReachRatio: z.number().positive(),
    badPenalty: z.number().nonnegative(),
  }),
  statMods: z
    .object({
      reachSpan: z.number().nonnegative(), // 바구니 유효폭 가감(안정)
      perfectReachSpan: z.number().nonnegative(), // 퍼펙트 창 가감(정밀)
      scoreMultSpan: z.number().nonnegative(), // 점수 배수 가감(파워)
    })
    .optional(),
  medals: z.object({ gold: z.number(), silver: z.number(), bronze: z.number() }).optional(),
  rounds: z.object({
    count: z.number().int().positive(),
    tiers: z
      .array(
        z.object({
          fallSpeed: z.number().positive(), // px/s(월드 단위)
          gapMin: z.number().positive(), // 스폰 간격 하한(초)
          gapMax: z.number().positive(), // 스폰 간격 상한(초)
          badChance: z.number().min(0).max(1), // 폭탄/상한 재료 확률
          count: z.number().int().positive(), // 라운드당 낙하 슬롯 수(동시낙하면 슬롯당 2개)
          /** 이 라운드의 바구니 반폭(px). 생략 시 physics.basketHalfWidth. 후반일수록 좁혀 난이도↑. */
          basketHalfWidth: z.number().positive().optional(),
          /** 이 슬롯이 '동시 낙하 쌍'(멀리 떨어져 동시 낙하)이 될 확률. */
          doubleChance: z.number().min(0).max(1).optional(),
          /**
           * 동시 낙하 쌍이 '둘 다 좋은 재료'일 확률(기본 0 = 항상 좋은1+폭탄1).
           * 둘 다 좋으면 바구니는 한 곳에만 있을 수 있어 반드시 하나는 포기해야 한다
           *  → 즉시추적으로도 못 푸는 '희생 선택' 난이도 축(후반일수록↑).
           */
          pairBothGood: z.number().min(0).max(1).optional(),
        }),
      )
      .min(1),
  }),
});

export type CatchContent = z.infer<typeof CatchContentSchema>;

export function validateCatchContent(raw: unknown): CatchContent {
  return CatchContentSchema.parse(raw);
}

export type CatchKind = 'good' | 'bad';

export interface CatchSpawn {
  index: number;
  t0: number; // 등장 시각(초)
  x: number; // 낙하 x(고정)
  kind: CatchKind;
}

export interface CatchRound {
  index: number;
  fallSpeed: number;
  basketHalfWidth: number; // 이 라운드의 유효 바구니 반폭(난이도 축)
  duration: number; // 라운드 길이(초) — 마지막 재료가 받이선을 지나고 여유까지
  spawns: CatchSpawn[];
}

/** 캐릭터 능력치가 바꾸는 플레이 보정값. */
export interface CatchMods {
  reach: number; // 바구니 유효폭 가산(월드 px)
  perfectReach: number; // 퍼펙트 창 가산(월드 px)
  scoreMult: number; // 점수 배수
}

export const NEUTRAL_CATCH_MODS: CatchMods = { reach: 0, perfectReach: 0, scoreMult: 1 };

/** 선수 능력치(0..1, 0.5=중립). */
export interface AthleteStats {
  power: number;
  precision: number;
  stability: number;
}

/**
 * 선수 스탯 → 받기 보정값(순수). 0.5 기준(=보정 없음) 트레이드오프(타 종목과 동일 철학).
 *  - 안정 stability → 바구니 유효폭(reach) ±
 *  - 정밀 precision → 퍼펙트 창(perfectReach) ±
 *  - 파워 power     → 점수 배수(scoreMult) ±
 */
export function catchModsFromStats(stats: AthleteStats, content: CatchContent): CatchMods {
  const m = content.statMods;
  if (!m) return NEUTRAL_CATCH_MODS;
  return {
    reach: (stats.stability - 0.5) * m.reachSpan,
    perfectReach: (stats.precision - 0.5) * m.perfectReachSpan,
    scoreMult: 1 + (stats.power - 0.5) * m.scoreMultSpan,
  };
}

const GOLDEN = 2654435761;

function roundSeed(seed: number, roundIndex: number): number {
  return (seed ^ Math.imul(roundIndex + 1, GOLDEN)) >>> 0;
}

export function makeCatchRound(content: CatchContent, seed: number, roundIndex: number): CatchRound {
  const tiers = content.rounds.tiers;
  const tier = tiers[Math.min(roundIndex, tiers.length - 1)];
  const rng = makeRng(roundSeed(seed, roundIndex));
  const { width } = content.world;
  const margin = width * content.spawnMarginRatio;
  const lo = margin;
  const hi = width - margin;

  const half = tier.basketHalfWidth ?? content.physics.basketHalfWidth;
  const doubleChance = tier.doubleChance ?? 0;
  // 쌍 최소 간격: 명시값 없으면 '유효폭+재료반경'의 2.5배(한 위치에서 둘 다 못 받는 거리).
  const pairGap = content.physics.pairMinGap ?? (half + content.physics.itemRadius) * 2.5;

  const spawns: CatchSpawn[] = [];
  let idx = 0;
  let t = tier.gapMin; // 첫 재료는 살짝 뒤에
  for (let slot = 0; slot < tier.count; slot++) {
    // ⚠ 드로우 순서 보존: doubleChance가 0이면 rng.next()를 호출하지 않아(단축평가)
    //    동시낙하 없는 라운드의 스폰은 이전 버전과 완전히 동일하다.
    const isDouble = doubleChance > 0 && rng.next() < doubleChance;
    if (isDouble) {
      const a = rng.range(lo, hi);
      const leftRoom = a - lo;
      const rightRoom = hi - a;
      let b: number;
      if (rightRoom >= pairGap && (leftRoom < pairGap || rng.next() < 0.5)) {
        b = rng.range(a + pairGap, hi);
      } else if (leftRoom >= pairGap) {
        b = rng.range(lo, a - pairGap);
      } else {
        b = a + pairGap <= hi ? a + pairGap : a - pairGap; // 범위가 좁으면 끝으로 강제
      }
      // ⚠ 드로우 순서 보존: pairBothGood가 0/미설정이면 rng.next()를 호출하지 않아
      //    기존 '좋은1+폭탄1' 쌍의 스폰 스트림이 그대로 유지된다.
      const pairBothGood = tier.pairBothGood ?? 0;
      const bothGood = pairBothGood > 0 && rng.next() < pairBothGood;
      if (bothGood) {
        // 둘 다 좋은 재료(멀리) → 한 번에 하나만 받을 수 있어 하나는 포기(콤보 끊김).
        spawns.push({ index: idx++, t0: t, x: a, kind: 'good' });
        spawns.push({ index: idx++, t0: t, x: b, kind: 'good' });
      } else {
        // 한 쌍 = 좋은 재료 1 + 폭탄 1(멀리). 어느 쪽이 좋은지 랜덤 → "골라 받고 피하기".
        const goodIsA = rng.next() < 0.5;
        spawns.push({ index: idx++, t0: t, x: goodIsA ? a : b, kind: 'good' });
        spawns.push({ index: idx++, t0: t, x: goodIsA ? b : a, kind: 'bad' });
      }
    } else {
      const x = rng.range(lo, hi);
      const kind: CatchKind = rng.next() < tier.badChance ? 'bad' : 'good';
      spawns.push({ index: idx++, t0: t, x, kind });
    }
    t += rng.range(tier.gapMin, tier.gapMax);
  }
  const crossTau = (content.physics.catchY - content.physics.spawnY) / tier.fallSpeed;
  const duration = t + crossTau + 0.4;
  return { index: roundIndex, fallSpeed: tier.fallSpeed, basketHalfWidth: half, duration, spawns };
}

/** 모든 재료 공통: 받이선을 지나기까지 걸리는 시간(등속이므로 상수). */
export function catchCrossTau(round: CatchRound, content: CatchContent): number {
  return (content.physics.catchY - content.physics.spawnY) / round.fallSpeed;
}

/** 한 재료의 받이선 통과 시각(초). */
export function spawnCrossTime(round: CatchRound, content: CatchContent, spawn: CatchSpawn): number {
  return spawn.t0 + catchCrossTau(round, content);
}

/** tau(등장 후 경과초) 시점의 재료 위치. 렌더용(상태 불변). */
export function catchItemPos(
  round: CatchRound,
  content: CatchContent,
  spawn: CatchSpawn,
  tau: number,
): { x: number; y: number } {
  return { x: spawn.x, y: content.physics.spawnY + round.fallSpeed * Math.max(0, tau) };
}

export interface CatchResult {
  index: number;
  kind: CatchKind;
  x: number;
  basketX: number;
  offset: number; // basketX - x (받은 중심 오차)
  caught: boolean;
  perfect: boolean; // 좋은 재료를 가운데로 받음
  score: number; // 이 재료의 점수 기여(감점은 음수일 수 있음, 총점에서 하한 0)
}

/**
 * 한 재료가 받이선을 지날 때 바구니 중심이 basketX 였을 때의 판정(순수).
 *  - caught = |basketX - x| ≤ basketHalfWidth + itemRadius + mods.reach
 *  - 좋은 재료 받음: 득점(+콤보). 가운데(perfectReach)면 퍼펙트 보너스.
 *  - 좋은 재료 놓침: 0. 폭탄 받음: 감점. 폭탄 피함: 0(중립).
 */
export function resolveCatch(
  content: CatchContent,
  round: CatchRound,
  spawn: CatchSpawn,
  basketX: number,
  combo: number,
  mods: CatchMods = NEUTRAL_CATCH_MODS,
): CatchResult {
  const p = content.physics;
  const s = content.scoring;
  const half = round.basketHalfWidth; // 라운드별 유효 반폭(난이도 축)
  const offset = basketX - spawn.x;
  const reach = half + p.itemRadius + mods.reach;
  const caught = Math.abs(offset) <= reach;
  const perfectReach = half * s.perfectReachRatio + mods.perfectReach;

  if (spawn.kind === 'bad') {
    const score = caught ? -s.badPenalty : 0;
    return { index: spawn.index, kind: 'bad', x: spawn.x, basketX, offset, caught, perfect: false, score };
  }

  if (!caught) {
    return { index: spawn.index, kind: 'good', x: spawn.x, basketX, offset, caught: false, perfect: false, score: 0 };
  }
  const perfect = Math.abs(offset) <= perfectReach;
  const comboBonus = Math.min(s.comboMax, combo * s.comboStep);
  const raw = s.base + (perfect ? s.perfectBonus : 0) + comboBonus;
  const score = Math.round(raw * mods.scoreMult);
  return { index: spawn.index, kind: 'good', x: spawn.x, basketX, offset, caught: true, perfect, score };
}

export interface RoundOutcome {
  round: CatchRound;
  results: CatchResult[];
  score: number;
  perfects: number;
  goodCaught: number;
  goodMissed: number;
  badHits: number;
  maxCombo: number;
}

export interface SimOptions {
  mods?: CatchMods;
}

/**
 * 한 라운드를 "재료별 바구니 위치 입력열"로 결정론 시뮬레이션.
 * basketXs[i] = i번째 재료가 받이선을 지날 때의 바구니 중심 x. 씬/리플레이/셀프테스트 공유.
 */
export function simulateRound(
  content: CatchContent,
  seed: number,
  roundIndex: number,
  basketXs: number[],
  opts: SimOptions = {},
): RoundOutcome {
  const mods = opts.mods ?? NEUTRAL_CATCH_MODS;
  const round = makeCatchRound(content, seed, roundIndex);
  const results: CatchResult[] = [];
  let score = 0;
  let combo = 0;
  let perfects = 0;
  let goodCaught = 0;
  let goodMissed = 0;
  let badHits = 0;
  let maxCombo = 0;

  const n = Math.min(basketXs.length, round.spawns.length);
  for (let i = 0; i < n; i++) {
    const r = resolveCatch(content, round, round.spawns[i], basketXs[i], combo, mods);
    results.push(r);
    score = Math.max(0, score + r.score);
    if (r.kind === 'bad') {
      if (r.caught) { badHits += 1; combo = 0; }
    } else if (r.caught) {
      goodCaught += 1;
      combo += 1;
      if (r.perfect) perfects += 1;
      if (combo > maxCombo) maxCombo = combo;
    } else {
      goodMissed += 1;
      combo = 0;
    }
  }

  return { round, results, score, perfects, goodCaught, goodMissed, badHits, maxCombo };
}

export type { MedalTier };

export function catchMedal(content: CatchContent, totalScore: number): MedalTier {
  const m = content.medals;
  if (!m) return 'none';
  if (totalScore >= m.gold) return 'gold';
  if (totalScore >= m.silver) return 'silver';
  if (totalScore >= m.bronze) return 'bronze';
  return 'none';
}

export function catchPointsToNext(
  content: CatchContent,
  totalScore: number,
): { tier: MedalTier; remaining: number } | null {
  const m = content.medals;
  if (!m) return null;
  if (totalScore < m.bronze) return { tier: 'bronze', remaining: m.bronze - totalScore };
  if (totalScore < m.silver) return { tier: 'silver', remaining: m.silver - totalScore };
  if (totalScore < m.gold) return { tier: 'gold', remaining: m.gold - totalScore };
  return null;
}

/** 라운드 스폰 레이아웃의 결정론 해시(동일 시드 → 동일 해시 셀프테스트용). */
export function hashCatch(round: CatchRound): number {
  let h = 0x811c9dc5 >>> 0;
  const push = (v: number) => {
    h ^= v >>> 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  push(round.spawns.length);
  for (const sp of round.spawns) {
    push(Math.round(sp.t0 * 1000));
    push(Math.round(sp.x * 100));
    push(sp.kind === 'bad' ? 2 : 1);
  }
  return h >>> 0;
}
