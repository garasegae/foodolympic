import { z } from 'zod';
import { makeRng } from './rng';
import type { MedalTier } from './medal';

/**
 * 주문 조립 서빙(Serve) — 결정론 엔진.
 *
 * 코어 축: "기억 + 속도 매칭(순서 정확도)".
 *  - 받기(이동/반응), 썰기(스와이프), 음료(멈춤), 리듬(박자), 버거(균형)와 다른 축.
 *  - 주문표에 재료 아이콘이 순서대로 뜬다(레시피). 플레이어는 하단 재료 버튼을 그 순서대로 탭해
 *    요리를 완성·서빙한다. 틀린 재료를 탭하면 실수(mistake) — 완성은 되지만 깔끔함/콤보가 깎인다.
 *  - 주문은 서로 독립(한 번 망쳐도 다음 주문은 계속). 제한시간 안에 완성 못 하면 그 주문 실패.
 *
 * 설계 원칙(CLAUDE.md 절대 금지선 준수):
 *  - Date.now() 금지. 모든 무작위성은 시드 RNG(xorshift32)에서. 입력(탭열)은 주입값.
 *  - 빠를수록 점수가 크다(D-048). 완성했을 때 남은 시간의 비율(0..1)을 씬이 주입하고, 엔진은 그 값만 쓴다(순수).
 *    시간 초과는 씬이 "미완성(빈/부분 탭열) 제출"로 모델링해 엔진에 넘긴다.
 *  - 렌더는 상태를 바꾸지 않음(sim/render 분리). 이 파일은 상태만 다룬다.
 *  - 텍스트/밸런스/수치는 전부 content JSON(SSOT). 여기엔 하드코딩 상수 없음.
 */

export const ServeContentSchema = z.object({
  world: z.object({ width: z.number().positive(), height: z.number().positive() }),
  /** 재료 id 목록(SSOT). 팔레트 크기(티어 palette)는 이 목록의 앞에서부터 쓴다. */
  ingredients: z.array(z.string()).min(2),
  scoring: z.object({
    base: z.number().nonnegative(), // 완성 시 주문당 기본점
    perRecipe: z.number().nonnegative(), // 레시피 길이 1당 가산(긴 주문일수록 ↑)
    perfectBonus: z.number().nonnegative(), // 실수 0으로 완성 시 보너스
    comboStep: z.number().nonnegative(),
    comboMax: z.number().nonnegative(),
    mistakePenalty: z.number().nonnegative(), // 잘못 탭 1회당 감점
    speedPerRecipe: z.number().nonnegative(), // 남은 시간 비율 1일 때 레시피 1칸당 속도 점수
    fastBonus: z.number().nonnegative(), // 번개 서빙(실수 0 + fastAt 이상 남기고 완성) 보너스
  }),
  statMods: z
    .object({
      perfectBonusSpan: z.number().nonnegative(), // 정밀
      forgiveSpan: z.number().nonnegative(), // 안정 — 실수 감점 경감(0..1 비율)
      scoreMultSpan: z.number().nonnegative(), // 파워
    })
    .optional(),
  medals: z.object({ gold: z.number(), silver: z.number(), bronze: z.number() }).optional(),
  fastAt: z.number().min(0).max(1), // 시간이 이 비율 이상 남았을 때 완성하면 번개 서빙
  readSec: z.number().nonnegative(), // 주문표를 읽는 시간(주문마다 제한시간에 더한다)
  graceSec: z.number().nonnegative(), // 새 주문이 뜬 직후 앞 주문의 남은 탭을 무시하는 시간
  swapSec: z.number().nonnegative(), // 버튼 자리 바꾸기에 걸리는 시간(이 동안 시간은 멈추고 탭은 무시)
  /** 레시피 1칸당 제한시간 기본값(초). */
  timePerRecipe: z.number().positive().optional(),
  /** 이 라운드(0-base) 이상부터 재료 버튼 위치를 셔플한다(근육기억 봉인 → 기억+탐색 난이도). */
  shuffleFromRound: z.number().int().nonnegative().optional(),
  rounds: z.object({
    count: z.number().int().positive(),
    tiers: z
      .array(
        z.object({
          orders: z.number().int().positive(), // 라운드당 주문 수
          lenMin: z.number().int().positive(), // 레시피 길이 하한
          lenMax: z.number().int().positive(), // 레시피 길이 상한
          palette: z.number().int().min(2), // 쓰는 재료 버튼 수(ingredients 앞에서부터)
          swapEvery: z.number().int().nonnegative(), // 주문 이만큼마다 버튼 자리를 바꾼다(0=라운드 내내 고정)
          /** 이 라운드의 레시피 1칸당 제한시간(초). 생략 시 content.timePerRecipe. 후반일수록 짧혀 압박↑. */
          timePerRecipe: z.number().positive().optional(),
        }),
      )
      .min(1),
  }),
});

export type ServeContent = z.infer<typeof ServeContentSchema>;

export function validateServeContent(raw: unknown): ServeContent {
  return ServeContentSchema.parse(raw);
}

export interface ServeOrder {
  index: number;
  recipe: number[]; // 재료 인덱스(0..palette-1) 시퀀스
}

export interface ServeRound {
  index: number;
  palette: number;
  orders: ServeOrder[];
  /** 화면 버튼 배치 → 재료 id 매핑. 표시 위치 p 의 버튼은 재료 buttonOrder[p]. 셔플 난이도 축. */
  buttonOrder: number[];
  /** 주문별 버튼 배치. layouts[0]은 buttonOrder이고, 자리를 바꾸는 주문부터 달라진다. */
  layouts: number[][];
  /** 이 라운드 레시피 1칸당 제한시간(초). */
  timePerRecipe: number;
}

/** 캐릭터 능력치가 바꾸는 플레이 보정값. */
export interface ServeMods {
  perfectBonus: number; // 퍼펙트 보너스 가산(정밀)
  forgive: number; // 실수 감점 경감 비율(0..1, 안정)
  scoreMult: number; // 점수 배수(파워)
}

export const NEUTRAL_SERVE_MODS: ServeMods = { perfectBonus: 0, forgive: 0, scoreMult: 1 };

export interface AthleteStats {
  power: number;
  precision: number;
  stability: number;
}

export function serveModsFromStats(stats: AthleteStats, content: ServeContent): ServeMods {
  const m = content.statMods;
  if (!m) return NEUTRAL_SERVE_MODS;
  return {
    perfectBonus: (stats.precision - 0.5) * m.perfectBonusSpan,
    forgive: Math.max(0, (stats.stability - 0.5) * m.forgiveSpan),
    scoreMult: 1 + (stats.power - 0.5) * m.scoreMultSpan,
  };
}

const GOLDEN = 2654435761;

function roundSeed(seed: number, roundIndex: number): number {
  return (seed ^ Math.imul(roundIndex + 1, GOLDEN)) >>> 0;
}

export function makeServeRound(content: ServeContent, seed: number, roundIndex: number): ServeRound {
  const tiers = content.rounds.tiers;
  const tier = tiers[Math.min(roundIndex, tiers.length - 1)];
  const rng = makeRng(roundSeed(seed, roundIndex));
  const palette = Math.min(tier.palette, content.ingredients.length);
  const orders: ServeOrder[] = [];
  for (let o = 0; o < tier.orders; o++) {
    const len = tier.lenMin + rng.int(tier.lenMax - tier.lenMin + 1);
    const recipe: number[] = [];
    for (let k = 0; k < len; k++) recipe.push(rng.int(palette));
    orders.push({ index: o, recipe });
  }
  // ⚠ 레시피 드로우를 먼저 끝낸 뒤 셔플을 뽑는다 → 셔플을 켜도 레시피 수열은 이전과 동일(결정론 보존).
  const buttonOrder = [...Array(palette).keys()];
  const shuffleFrom = content.shuffleFromRound ?? Number.POSITIVE_INFINITY;
  if (roundIndex >= shuffleFrom) {
    for (let i = palette - 1; i > 0; i--) {
      const j = rng.int(i + 1); // Fisher–Yates(시드 결정론)
      const tmp = buttonOrder[i];
      buttonOrder[i] = buttonOrder[j];
      buttonOrder[j] = tmp;
    }
  }
  // 라운드 중 자리 바꾸기: 한 바퀴 도는 순열(Sattolo)이라 모든 버튼이 반드시 자리를 옮긴다.
  const layouts = [buttonOrder];
  for (let o = 1; o < tier.orders; o++) {
    let layout = layouts[o - 1];
    if (tier.swapEvery > 0 && o % tier.swapEvery === 0) {
      layout = [...layout];
      for (let i = palette - 1; i > 0; i--) {
        const j = rng.int(i);
        [layout[i], layout[j]] = [layout[j], layout[i]];
      }
    }
    layouts.push(layout);
  }
  const timePerRecipe = tier.timePerRecipe ?? content.timePerRecipe ?? 1.6;
  return { index: roundIndex, palette, orders, buttonOrder, layouts, timePerRecipe };
}

/** 주문 하나의 제한시간(초). */
export function orderSeconds(content: ServeContent, round: ServeRound, orderIndex: number): number {
  return content.readSec + round.orders[orderIndex].recipe.length * round.timePerRecipe;
}

export interface ServeResult {
  index: number;
  recipeLen: number;
  mistakes: number; // 잘못 탭한 횟수
  completed: boolean; // 레시피를 끝까지 맞췄는가(시간 초과/중단이면 false)
  perfect: boolean; // 완성 + 실수 0
  fast: boolean; // 번개 서빙(퍼펙트 + 시간을 fastAt 이상 남김)
  score: number;
}

/**
 * 한 주문을 탭열로 판정(순수).
 *  - taps 를 앞에서부터 보며, 현재 기대 재료와 같으면 전진, 다르면 mistake(+1, 전진 안 함).
 *  - 레시피 끝까지 전진하면 완성(completed). 완성 못 하면 0점·콤보 리셋.
 *  - 완성 점수 = (base + perRecipe·len + 속도 점수 + perfect?bonus + fast?bonus + comboBonus) × scoreMult − mistake 감점(경감 반영). 하한 0.
 */
export function resolveOrder(
  content: ServeContent,
  round: ServeRound,
  orderIndex: number,
  taps: number[],
  combo: number,
  mods: ServeMods = NEUTRAL_SERVE_MODS,
  timeLeft = 0, // 완성 순간 남은 시간 비율(0..1)
): ServeResult {
  const recipe = round.orders[orderIndex].recipe;
  const s = content.scoring;
  let ptr = 0;
  let mistakes = 0;
  for (const tap of taps) {
    if (ptr < recipe.length && tap === recipe[ptr]) ptr += 1;
    else mistakes += 1;
    if (ptr >= recipe.length) break; // 완성되면 이후 탭은 무시
  }
  const completed = ptr >= recipe.length;
  if (!completed) {
    return { index: orderIndex, recipeLen: recipe.length, mistakes, completed: false, perfect: false, fast: false, score: 0 };
  }
  const perfect = mistakes === 0;
  const comboBonus = Math.min(s.comboMax, combo * s.comboStep);
  const left = Math.min(1, Math.max(0, timeLeft));
  const fast = perfect && left >= content.fastAt;
  const gross = s.base + (s.perRecipe + s.speedPerRecipe * left) * recipe.length
    + (perfect ? s.perfectBonus + mods.perfectBonus : 0) + (fast ? s.fastBonus : 0) + comboBonus;
  const penalty = mistakes * s.mistakePenalty * (1 - mods.forgive);
  const score = Math.max(0, Math.round(gross * mods.scoreMult - penalty));
  return { index: orderIndex, recipeLen: recipe.length, mistakes, completed: true, perfect, fast, score };
}

export interface RoundOutcome {
  round: ServeRound;
  results: ServeResult[];
  score: number;
  served: number; // 완성한 주문 수
  perfects: number;
  failed: number; // 미완성(시간초과 등) 주문 수
  maxCombo: number;
}

export interface SimOptions {
  mods?: ServeMods;
  timeLeft?: number[]; // 주문별 완성 순간의 남은 시간 비율(생략 시 0)
}

/**
 * 한 라운드를 "주문별 탭열"로 결정론 시뮬레이션.
 * tapsPerOrder[i] = i번째 주문에 플레이어가 누른 재료 인덱스 열. 씬/리플레이/셀프테스트 공유.
 * 콤보: 퍼펙트(실수0 완성) 시 +1, 그 외(실수 완성/미완성) 리셋.
 */
export function simulateRound(
  content: ServeContent,
  seed: number,
  roundIndex: number,
  tapsPerOrder: number[][],
  opts: SimOptions = {},
): RoundOutcome {
  const mods = opts.mods ?? NEUTRAL_SERVE_MODS;
  const round = makeServeRound(content, seed, roundIndex);
  const results: ServeResult[] = [];
  let score = 0;
  let combo = 0;
  let served = 0;
  let perfects = 0;
  let failed = 0;
  let maxCombo = 0;

  const n = round.orders.length;
  for (let i = 0; i < n; i++) {
    const taps = tapsPerOrder[i] ?? [];
    const r = resolveOrder(content, round, i, taps, combo, mods, opts.timeLeft?.[i] ?? 0);
    results.push(r);
    score += r.score;
    if (!r.completed) {
      failed += 1;
      combo = 0;
    } else {
      served += 1;
      if (r.perfect) {
        perfects += 1;
        combo += 1;
        if (combo > maxCombo) maxCombo = combo;
      } else {
        combo = 0;
      }
    }
  }

  return { round, results, score, served, perfects, failed, maxCombo };
}

export type { MedalTier };

export function serveMedal(content: ServeContent, totalScore: number): MedalTier {
  const m = content.medals;
  if (!m) return 'none';
  if (totalScore >= m.gold) return 'gold';
  if (totalScore >= m.silver) return 'silver';
  if (totalScore >= m.bronze) return 'bronze';
  return 'none';
}

export function servePointsToNext(
  content: ServeContent,
  totalScore: number,
): { tier: MedalTier; remaining: number } | null {
  const m = content.medals;
  if (!m) return null;
  if (totalScore < m.bronze) return { tier: 'bronze', remaining: m.bronze - totalScore };
  if (totalScore < m.silver) return { tier: 'silver', remaining: m.silver - totalScore };
  if (totalScore < m.gold) return { tier: 'gold', remaining: m.gold - totalScore };
  return null;
}

/** 라운드 주문 레시피의 결정론 해시(동일 시드 → 동일 해시 셀프테스트용). */
export function hashServe(round: ServeRound): number {
  let h = 0x811c9dc5 >>> 0;
  const push = (v: number) => {
    h ^= v >>> 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  push(round.palette);
  push(round.orders.length);
  for (const o of round.orders) {
    push(o.recipe.length);
    for (const step of o.recipe) push(step + 1);
  }
  for (const layout of round.layouts) for (const b of layout) push(b + 1); // 버튼 배치도 결정론 상태의 일부
  return h >>> 0;
}
