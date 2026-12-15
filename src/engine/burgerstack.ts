import { z } from 'zod';
import { makeRng } from './rng';

/**
 * 햄버거 쌓기(Burger Stack) — 결정론 엔진.
 *
 * 쌓기 방식: "잘림(trim)"이 아니라 "무게중심 쓰러짐(topple)".
 *  - 떨어뜨린 재료는 잘리지 않는다. 폭을 유지한 채 떨어뜨린 위치 그대로 얹힌다.
 *  - 삐뚤게 쌓이다가, 위쪽 재료들의 합성 무게중심이 받침(아래 층/베이스)의
 *    지지 구간을 벗어나는 순간 그 관절에서 탑이 무너진다 → 라운드 종료.
 *  - 물리 엔진(적분)을 쓰지 않는다. 무게중심은 산술 평균(순수 함수)으로만 구해
 *    결정론을 지킨다. 같은 (content, seed, 드롭 입력열) → 항상 같은 결과.
 *
 * 설계 원칙(CLAUDE.md 절대 금지선 준수):
 *  - 물리 적분 없음. 슬라이더 위치는 시간 t의 순수 함수(sliderX)로만 계산.
 *  - Date.now() 금지. 모든 무작위성은 시드 RNG(xorshift32)에서.
 *  - 렌더는 상태를 바꾸지 않음(sim/render 분리). 이 파일은 상태만 다룬다.
 *  - 텍스트/밸런스/수치는 전부 content JSON(SSOT). 여기엔 하드코딩 상수 없음.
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
  grace: number; // 무게중심 전복 관용(px) — 받침 지지 구간을 좌우로 넓힌다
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
 *  - 안정 stability → 무게중심 전복 관용(grace) ±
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
  /** 얹힌 재료(폭 유지, 떨어뜨린 그대로). 이 드롭으로 탑이 무너지면 null. */
  placed: StackLayer | null;
  offset: number; // dropX - 받침(윗층) 중심
  perfect: boolean; // |offset| 이 퍼펙트 창 이내
  toppled: boolean; // 이 드롭으로 탑이 쓰러졌다(라운드 종료)
  /** 쌓인 뒤 전체 무게중심이 베이스 중심에서 벗어난 양(px). 연출의 기울기 신호. 쓰러지면 0. */
  lean: number;
  score: number;
}

/** 현재 스택의 맨 위(없으면 베이스)를 받침으로 돌려준다. */
function topOf(content: BurgerContent, stack: StackLayer[]): StackLayer {
  if (stack.length > 0) return stack[stack.length - 1];
  return { cx: content.base.cx, halfW: content.base.halfWidth };
}

/** 층 목록의 산술 무게중심(모든 층 질량 동일). 빈 목록이면 0. */
function centerOfMass(layers: StackLayer[]): number {
  if (layers.length === 0) return 0;
  let sum = 0;
  for (const l of layers) sum += l.cx;
  return sum / layers.length;
}

/**
 * 탑이 무너지는가? (순수 판정)
 * 아래→위 각 관절에서, 그 위에 얹힌 모든 층(자기 포함)의 합성 무게중심이
 * 받침(아래 층 또는 베이스)의 지지 구간을 벗어나면 그 관절에서 전복한다.
 * 또한 어떤 층이 받침과 전혀 닿지 않으면(접촉 겹침 0) 지탱할 수 없어 무너진다.
 * grace(안정 스탯)는 지지 구간을 좌우로 넓혀 무게중심 전복만 관용한다.
 */
export function stackCollapsed(
  content: BurgerContent,
  layers: StackLayer[],
  grace = 0,
): boolean {
  const base: StackLayer = { cx: content.base.cx, halfW: content.base.halfWidth };
  for (let i = 0; i < layers.length; i++) {
    const support = i === 0 ? base : layers[i - 1];
    const here = layers[i];
    // 받침과의 접촉(물리적으로 닿아야 얹힌다 — 관용 없음).
    const contactL = Math.max(support.cx - support.halfW, here.cx - here.halfW);
    const contactR = Math.min(support.cx + support.halfW, here.cx + here.halfW);
    if (contactR - contactL <= 0) return true;
    // 이 관절 위쪽(자기 포함) 전부의 무게중심이 받침 밑면을 벗어나면 전복.
    const com = centerOfMass(layers.slice(i));
    if (com < support.cx - support.halfW - grace) return true;
    if (com > support.cx + support.halfW + grace) return true;
  }
  return false;
}

/**
 * 재료를 dropX 위치에서 떨어뜨렸을 때의 판정.
 * - 재료는 잘리지 않는다: 폭을 유지한 채 떨어뜨린 위치 그대로 얹힌다.
 * - 얹은 뒤 탑의 무게중심이 받침을 벗어나면 쓰러진다(toppled) → 아무것도 안 쌓이고 종료.
 * - |offset| 이 퍼펙트 창 이내면 퍼펙트(콤보·보너스).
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
  const newLayer: StackLayer = { cx: dropX, halfW: activeHalf };
  const tentative = [...stack, newLayer];

  if (stackCollapsed(content, tentative, mods.grace)) {
    return { placed: null, offset, perfect: false, toppled: true, lean: 0, score: 0 };
  }

  const perfect = absOffset <= content.perfectEps + mods.perfectEps;
  const s = content.scoring;
  const height = stack.length; // 이번에 올라가는 층의 높이(0부터)
  const comboBonus = perfect ? Math.min(s.comboMax, combo * s.comboStep) : 0;
  const perfectBonus = perfect ? s.perfectBonus : 0;
  const raw = s.base + height * s.heightBonus + perfectBonus + comboBonus;
  const score = Math.round(raw * mods.scoreMult);
  const lean = centerOfMass(tentative) - content.base.cx;

  return { placed: newLayer, offset, perfect, toppled: false, lean, score };
}

export interface RoundOutcome {
  round: BurgerRound;
  stack: StackLayer[];
  drops: DropResult[];
  score: number;
  perfects: number;
  /** 탑이 쓰러졌으면 true(그 라운드는 종료). */
  toppled: boolean;
  maxCombo: number;
}

export interface SimOptions {
  mods?: BurgerMods;
}

/**
 * 한 라운드를 "드롭 시각 입력열"로 결정론 시뮬레이션.
 * 씬/리플레이/셀프테스트/봇 밸런싱이 공유하는 순수 시뮬레이터.
 * dropTimes[i] = i번째 재료를 떨어뜨린 시각(초).
 * 탑이 쓰러지면(toppled) 그 즉시 라운드가 끝난다 — 쓰러진 탑 위엔 더 쌓을 수 없다.
 */
export function simulateRound(
  content: BurgerContent,
  seed: number,
  roundIndex: number,
  dropTimes: number[],
  opts: SimOptions = {},
): RoundOutcome {
  const mods = opts.mods ?? NEUTRAL_BURGER_MODS;
  const round = makeBurgerRound(content, seed, roundIndex);
  const stack: StackLayer[] = [];
  const drops: DropResult[] = [];
  let score = 0;
  let combo = 0;
  let perfects = 0;
  let maxCombo = 0;
  let toppled = false;

  for (const t of dropTimes) {
    const x = sliderX(round, t);
    const r = resolveDrop(content, round, stack, x, combo, mods);
    drops.push(r);
    if (r.toppled) {
      toppled = true;
      break;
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

  return { round, stack, drops, score, perfects, toppled, maxCombo };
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
