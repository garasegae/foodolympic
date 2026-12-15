import { z } from 'zod';
import { makeRng } from './rng';

/**
 * 햄버거 쌓기(Burger Stack) — 결정론 엔진.
 *
 * 설계 원칙(CLAUDE.md 절대 금지선 준수):
 *  - 물리 적분 없음. 슬라이더 위치는 시간 t의 순수 함수(sliderX)로만 계산.
 *  - Date.now() 금지. 모든 무작위성은 시드 RNG(xorshift32)에서.
 *  - 렌더는 상태를 바꾸지 않음(sim/render 분리). 이 파일은 상태만 다룬다.
 *  - 텍스트/밸런스/수치는 전부 content JSON(SSOT). 여기엔 하드코딩 상수 없음.
 *
 * 같은 (content, seed, 드롭 입력열) → 항상 같은 결과(해시 동일).
 */

export const BurgerContentSchema = z.object({
  world: z.object({ width: z.number().positive(), height: z.number().positive() }),
  base: z.object({
    cx: z.number(),
    topY: z.number(),
    halfWidth: z.number().positive(),
  }),
  layerHeight: z.number().positive(),
  perfectEps: z.number().positive(),
  travelHalf: z.number().positive(),
  minHalfWidth: z.number().positive(),
  scoring: z.object({
    base: z.number().nonnegative(),
    heightBonus: z.number().nonnegative(),
    perfectBonus: z.number().nonnegative(),
    comboStep: z.number().nonnegative(),
    comboMax: z.number().nonnegative(),
  }),
  statMods: z
    .object({
      perfectEpsSpan: z.number().nonnegative(),
      graceSpan: z.number().nonnegative(),
      scoreMultSpan: z.number().nonnegative(),
    })
    .optional(),
  medals: z
    .object({ gold: z.number(), silver: z.number(), bronze: z.number() })
    .optional(),
  rounds: z.object({
    count: z.number().int().positive(),
    layersPerRound: z.number().int().positive(),
    tiers: z
      .array(
        z.object({
          speed: z.number().positive(), // 왕복 속도(px/s)
          sway: z.number().nonnegative(), // 보조 사인 흔들림 진폭(px)
          swayFreq: z.number().nonnegative(), // 보조 사인 주파수(Hz)
          halfWidth: z.number().positive(), // 떨어뜨리는 재료 반폭(px)
        }),
      )
      .min(1),
  }),
});

export type BurgerContent = z.infer<typeof BurgerContentSchema>;

export function validateBurgerContent(raw: unknown): BurgerContent {
  return BurgerContentSchema.parse(raw);
}

/** 쌓인 한 층(또는 베이스). cx=중심 x, halfW=반폭. */
export interface StackLayer {
  cx: number;
  halfW: number;
}

/** 한 라운드의 고정 파라미터(시드로 결정). */
export interface BurgerRound {
  index: number;
  speed: number;
  sway: number;
  swayFreq: number;
  halfWidth: number;
  travelHalf: number;
  cx: number;
  phase: number; // 삼각파 시작 위상 0..1
  dir: 1 | -1; // 초기 진행 방향
  layers: number; // 이 라운드에서 쌓을 재료 수
}

/** 캐릭터 능력치가 바꾸는 플레이 보정값. */
export interface BurgerMods {
  perfectEps: number; // 퍼펙트 창 가산(px)
  grace: number; // 가장자리 관용(px)
  scoreMult: number; // 점수 배수
}

export const NEUTRAL_BURGER_MODS: BurgerMods = {
  perfectEps: 0,
  grace: 0,
  scoreMult: 1,
};

/** 선수 능력치(0..1, 0.5=중립)의 트레이드오프 출처. */
export interface AthleteStats {
  power: number;
  precision: number;
  stability: number;
}

/**
 * 선수 스탯 → 햄버거 보정값(순수).
 * 0.5 기준(=보정 없음)에서 위아래로 트레이드오프(초밥 resolveMods와 동일 철학).
 *  - 정밀 precision → 퍼펙트 창(perfectEps) ±
 *  - 안정 stability → 가장자리 관용(grace) ±
 *  - 파워 power      → 점수 배수(scoreMult) ±
 * statMods가 없으면 중립.
 */
export function burgerModsFromStats(stats: AthleteStats, content: BurgerContent): BurgerMods {
  const m = content.statMods;
  if (!m) return NEUTRAL_BURGER_MODS;
  return {
    perfectEps: (stats.precision - 0.5) * m.perfectEpsSpan,
    grace: (stats.stability - 0.5) * m.graceSpan,
    scoreMult: 1 + (stats.power - 0.5) * m.scoreMultSpan,
  };
}

const GOLDEN = 2654435761;

/** 라운드별 독립 시드 분기(초밥 엔진 level.ts와 동일 패턴). */
function roundSeed(seed: number, roundIndex: number): number {
  return (seed ^ Math.imul(roundIndex + 1, GOLDEN)) >>> 0;
}

export function makeBurgerRound(
  content: BurgerContent,
  seed: number,
  roundIndex: number,
): BurgerRound {
  const tiers = content.rounds.tiers;
  const tier = tiers[Math.min(roundIndex, tiers.length - 1)];
  const rng = makeRng(roundSeed(seed, roundIndex));
  const phase = rng.next(); // 0..1
  const dir: 1 | -1 = rng.next() < 0.5 ? -1 : 1;
  return {
    index: roundIndex,
    speed: tier.speed,
    sway: tier.sway,
    swayFreq: tier.swayFreq,
    halfWidth: tier.halfWidth,
    travelHalf: content.travelHalf,
    cx: content.base.cx,
    phase,
    dir,
    layers: content.rounds.layersPerRound,
  };
}

/** 주기 1, 치역 [-1,1] 삼각파. */
function triangle(u: number): number {
  const f = u - Math.floor(u);
  return f < 0.5 ? 4 * f - 1 : 3 - 4 * f;
}

/**
 * 시각 t(초)에서 슬라이더(떨어뜨리기 전 재료)의 중심 x.
 * 순수 함수 — 상태·Date.now() 없음.
 */
export function sliderX(round: BurgerRound, t: number): number {
  const period = (4 * round.travelHalf) / round.speed; // 한 왕복(초)
  const bounce = round.dir * triangle(t / period + round.phase) * round.travelHalf;
  const wobble =
    round.sway > 0
      ? round.sway * Math.sin(2 * Math.PI * round.swayFreq * t + round.phase * 2 * Math.PI)
      : 0;
  return round.cx + bounce + wobble;
}

export interface DropResult {
  placed: StackLayer | null;
  offset: number; // dropX - 윗층 중심
  overlap: number; // 겹침 폭(px); <=0 이면 miss
  perfect: boolean;
  miss: boolean;
  score: number;
}

/** 현재 스택의 맨 위(없으면 베이스)를 받침으로 돌려준다. */
function topOf(content: BurgerContent, stack: StackLayer[]): StackLayer {
  if (stack.length > 0) return stack[stack.length - 1];
  return { cx: content.base.cx, halfW: content.base.halfWidth };
}

/**
 * 재료를 dropX 위치에서 떨어뜨렸을 때의 판정.
 * - 두 재료의 좌우 끝을 비교해 실제로 겹친 구간을 구한다.
 * - 겹친 구간이 없으면 미스다.
 * - 퍼펙트면 더 좁은 재료의 폭으로 받침 중앙에 맞춘다.
 * - 그 외는 겹친 구간에 두고, 최소 폭이 필요하면 받침 안쪽으로 보정한다.
 */
export function resolveDrop(
  content: BurgerContent,
  round: BurgerRound,
  stack: StackLayer[],
  dropX: number,
  combo: number,
  mods: BurgerMods = NEUTRAL_BURGER_MODS,
): DropResult {
  const top = topOf(content, stack);
  const activeHalf = round.halfWidth;
  const offset = dropX - top.cx;
  const absOffset = Math.abs(offset);
  const effectiveX = top.cx + Math.sign(offset) * Math.max(0, absOffset - mods.grace);
  const supportLeft = top.cx - top.halfW;
  const supportRight = top.cx + top.halfW;
  const overlapLeft = Math.max(supportLeft, effectiveX - activeHalf);
  const overlapRight = Math.min(supportRight, effectiveX + activeHalf);
  const overlap = overlapRight - overlapLeft;

  if (overlap <= 0) {
    return { placed: null, offset, overlap, perfect: false, miss: true, score: 0 };
  }

  const perfect = absOffset <= content.perfectEps + mods.perfectEps;
  const maxHalf = Math.min(top.halfW, activeHalf);
  const newHalf = perfect ? maxHalf : Math.min(maxHalf, Math.max(content.minHalfWidth, overlap / 2));
  const overlapCenter = (overlapLeft + overlapRight) / 2;
  const newCx = perfect ? top.cx : Math.max(supportLeft + newHalf, Math.min(supportRight - newHalf, overlapCenter));

  const s = content.scoring;
  const height = stack.length; // 이번에 올라가는 층의 높이(0부터)
  const comboBonus = perfect ? Math.min(s.comboMax, combo * s.comboStep) : 0;
  const perfectBonus = perfect ? s.perfectBonus : 0;
  const raw = s.base + height * s.heightBonus + perfectBonus + comboBonus;
  const score = Math.round(raw * mods.scoreMult);

  return {
    placed: { cx: newCx, halfW: newHalf },
    offset,
    overlap,
    perfect,
    miss: false,
    score,
  };
}

export interface RoundOutcome {
  round: BurgerRound;
  stack: StackLayer[];
  drops: DropResult[];
  score: number;
  perfects: number;
  misses: number;
  maxCombo: number;
  endedOnMiss: boolean;
}

export interface SimOptions {
  mods?: BurgerMods;
  /** true면 첫 미스에서 라운드 조기 종료(타워 붕괴). 씬 기본 규칙. */
  stopOnMiss?: boolean;
}

/**
 * 한 라운드를 "드롭 시각 입력열"로 결정론 시뮬레이션.
 * 씬/리플레이/셀프테스트/봇 밸런싱이 공유하는 순수 시뮬레이터.
 * dropTimes[i] = i번째 재료를 떨어뜨린 시각(초).
 * stopOnMiss=false(기본): miss여도 다음 재료로 진행.
 * stopOnMiss=true: 첫 miss에서 즉시 종료.
 */
export function simulateRound(
  content: BurgerContent,
  seed: number,
  roundIndex: number,
  dropTimes: number[],
  opts: SimOptions = {},
): RoundOutcome {
  const mods = opts.mods ?? NEUTRAL_BURGER_MODS;
  const stopOnMiss = opts.stopOnMiss ?? false;
  const round = makeBurgerRound(content, seed, roundIndex);
  const stack: StackLayer[] = [];
  const drops: DropResult[] = [];
  let score = 0;
  let combo = 0;
  let perfects = 0;
  let misses = 0;
  let maxCombo = 0;
  let endedOnMiss = false;

  for (const t of dropTimes) {
    const x = sliderX(round, t);
    const r = resolveDrop(content, round, stack, x, combo, mods);
    drops.push(r);
    if (r.miss) {
      combo = 0;
      misses += 1;
      if (stopOnMiss) {
        endedOnMiss = true;
        break;
      }
      continue;
    }
    stack.push(r.placed as StackLayer);
    score += r.score;
    if (r.perfect) {
      combo += 1;
      perfects += 1;
      if (combo > maxCombo) maxCombo = combo;
    } else {
      combo = 0;
    }
  }

  return { round, stack, drops, score, perfects, misses, maxCombo, endedOnMiss };
}

export type MedalTier = 'gold' | 'silver' | 'bronze' | 'none';

/** 총점 → 메달(초밥 medal.ts와 동일 의미, 콘텐츠 분리를 위해 로컬 구현). */
export function burgerMedal(content: BurgerContent, totalScore: number): MedalTier {
  const m = content.medals;
  if (!m) return 'none';
  if (totalScore >= m.gold) return 'gold';
  if (totalScore >= m.silver) return 'silver';
  if (totalScore >= m.bronze) return 'bronze';
  return 'none';
}

/** 다음 메달까지 남은 점수(없으면 null). */
export function burgerPointsToNext(
  content: BurgerContent,
  totalScore: number,
): { tier: MedalTier; remaining: number } | null {
  const m = content.medals;
  if (!m) return null;
  if (totalScore < m.bronze) return { tier: 'bronze', remaining: m.bronze - totalScore };
  if (totalScore < m.silver) return { tier: 'silver', remaining: m.silver - totalScore };
  if (totalScore < m.gold) return { tier: 'gold', remaining: m.gold - totalScore };
  return null;
}
