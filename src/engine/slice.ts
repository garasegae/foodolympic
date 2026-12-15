import { z } from 'zod';
import { makeRng } from './rng';

/**
 * 재료 썰기(Slice Cut) — 결정론 엔진.
 *
 * 코어 축: "스와이프 — 목표 컷선 위치 정밀도 + 칼질 각도(똑바름)".
 *  - 초밥(조준/궤적)·버거(균형/전복)·음료(단일 멈춤)·리듬(박자 시퀀스)과 다른 다섯 번째 축.
 *  - 재료가 가로로 놓여 있고, 목표 컷선(target, 재료 길이의 0..1 지점)이 표시된다.
 *  - 플레이어가 재료를 가로질러 스와이프(썰기)하면 두 값이 나온다:
 *      cutPos  = 실제로 칼이 지난 위치(재료 길이의 0..1)
 *      angleErr = 수직(똑바른 칼질)에서 벗어난 각(라디안, 0=완벽히 수직)
 *  - 목표선에 가깝고(위치) 똑바를수록(각) 고득점. 둘 다 창 이내면 퍼펙트(콤보).
 *  - 위치가 허용(posTol)을 벗어나거나 칼질이 너무 비뚤면(angleMax 초과) 실패(botch)
 *    → 그 재료 0점, 콤보 리셋. 재료는 서로 독립(한 번 망쳐도 라운드는 계속 — 음료 잔과 동일).
 *
 * 설계 원칙(CLAUDE.md 절대 금지선 준수):
 *  - 물리 없음. 판정은 주입된 (cutPos, angleErr)의 순수 함수.
 *  - Date.now() 금지. 모든 무작위성은 시드 RNG(xorshift32)에서. 스와이프 측정은 씬이 주입(렌더 입력).
 *  - 렌더는 상태를 바꾸지 않음(sim/render 분리). 이 파일은 상태만 다룬다.
 *  - 텍스트/밸런스/수치는 전부 content JSON(SSOT). 여기엔 하드코딩 상수 없음.
 *
 * cutPos·target 은 재료 길이에 대한 분수(0..1). angleErr 은 라디안(절댓값으로 쓴다).
 */

export const SliceContentSchema = z.object({
  world: z.object({ width: z.number().positive(), height: z.number().positive() }),
  windows: z.object({
    perfectPos: z.number().positive(), // 위치 퍼펙트 창(분수)
    perfectAngle: z.number().positive(), // 각도 퍼펙트 창(라디안)
  }),
  scoring: z.object({
    base: z.number().nonnegative(),
    accuracyBonus: z.number().nonnegative(), // 위치 정확도(0..1)에 곱하는 가산점
    angleBonus: z.number().nonnegative(), // 각도 정확도(0..1)에 곱하는 가산점
    perfectBonus: z.number().nonnegative(),
    comboStep: z.number().nonnegative(),
    comboMax: z.number().nonnegative(),
  }),
  statMods: z
    .object({
      perfectPosSpan: z.number().nonnegative(),
      graceSpan: z.number().nonnegative(), // 위치 허용(posTol) 가산
      scoreMultSpan: z.number().nonnegative(),
    })
    .optional(),
  medals: z
    .object({ gold: z.number(), silver: z.number(), bronze: z.number() })
    .optional(),
  rounds: z.object({
    count: z.number().int().positive(),
    cutsPerRound: z.number().int().positive(),
    tiers: z
      .array(
        z.object({
          posTol: z.number().positive(), // 위치 허용 반폭(분수) — 넘으면 실패
          angleMax: z.number().positive(), // 칼질 허용 각(라디안) — 넘으면 실패
          targetMin: z.number().positive(), // 목표선 하한(분수)
          targetMax: z.number().positive(), // 목표선 상한(분수)
        }),
      )
      .min(1),
  }),
});

export type SliceContent = z.infer<typeof SliceContentSchema>;

export function validateSliceContent(raw: unknown): SliceContent {
  return SliceContentSchema.parse(raw);
}

/** 한 라운드의 고정 파라미터(시드로 결정). */
export interface SliceRound {
  index: number;
  posTol: number;
  angleMax: number;
  /** 이 라운드 재료들의 목표 컷선(분수). 길이 = cutsPerRound. */
  targets: number[];
  cuts: number;
}

/** 캐릭터 능력치가 바꾸는 플레이 보정값(세 종목 동일 인터페이스). */
export interface SliceMods {
  perfectEps: number; // 위치 퍼펙트 창 가산(분수)
  grace: number; // 위치 허용(posTol) 가산 — 실패 관용을 넓힌다
  scoreMult: number; // 점수 배수
}

export const NEUTRAL_SLICE_MODS: SliceMods = {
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
 * 선수 스탯 → 썰기 보정값(순수). 0.5 기준 트레이드오프(네 종목 동일 철학).
 *  - 정밀 precision → 위치 퍼펙트 창(perfectEps) ±
 *  - 안정 stability → 위치 허용/실패 관용(grace) ±
 *  - 파워 power      → 점수 배수(scoreMult) ±
 * (칼질 각도 창은 순수 실력 영역 — 스탯 보정 없음.)
 */
export function sliceModsFromStats(stats: AthleteStats, content: SliceContent): SliceMods {
  const m = content.statMods;
  if (!m) return NEUTRAL_SLICE_MODS;
  return {
    perfectEps: (stats.precision - 0.5) * m.perfectPosSpan,
    grace: (stats.stability - 0.5) * m.graceSpan,
    scoreMult: 1 + (stats.power - 0.5) * m.scoreMultSpan,
  };
}

const GOLDEN = 2654435761;

/** 라운드별 독립 시드 분기(네 종목 엔진과 동일 패턴). */
function roundSeed(seed: number, roundIndex: number): number {
  return (seed ^ Math.imul(roundIndex + 1, GOLDEN)) >>> 0;
}

export function makeSliceRound(
  content: SliceContent,
  seed: number,
  roundIndex: number,
): SliceRound {
  const tiers = content.rounds.tiers;
  const tier = tiers[Math.min(roundIndex, tiers.length - 1)];
  const rng = makeRng(roundSeed(seed, roundIndex));
  const cuts = content.rounds.cutsPerRound;
  const targets: number[] = [];
  const span = tier.targetMax - tier.targetMin;
  for (let i = 0; i < cuts; i++) {
    targets.push(tier.targetMin + rng.next() * span);
  }
  return { index: roundIndex, posTol: tier.posTol, angleMax: tier.angleMax, targets, cuts };
}

/** 한 번 스와이프의 측정값(씬이 기하로 계산해 주입). */
export interface SliceInput {
  cutPos: number; // 칼이 지난 위치(분수)
  angleErr: number; // 수직에서 벗어난 각(라디안)
}

export interface SliceResult {
  cutPos: number;
  target: number;
  posOff: number; // |cutPos - target|
  angleOff: number; // |angleErr|
  perfect: boolean; // 위치·각도 모두 퍼펙트 창 이내
  botch: boolean; // 위치 허용 밖 or 각도 허용 밖 → 0점
  score: number;
}

/**
 * 한 번 썰기의 판정(순수).
 * - posOff > posTol+grace 또는 angleOff > angleMax 이면 실패(botch) → 0점, 콤보 리셋.
 * - 아니면 위치·각도 정확도 비례 득점. 둘 다 퍼펙트 창 이내면 보너스+콤보.
 */
export function resolveSlice(
  content: SliceContent,
  round: SliceRound,
  cutIndex: number,
  input: SliceInput,
  combo: number,
  mods: SliceMods = NEUTRAL_SLICE_MODS,
): SliceResult {
  const target = round.targets[cutIndex];
  const posOff = Math.abs(input.cutPos - target);
  const angleOff = Math.abs(input.angleErr);
  const posTol = round.posTol + mods.grace;

  if (posOff > posTol || angleOff > round.angleMax) {
    return { cutPos: input.cutPos, target, posOff, angleOff, perfect: false, botch: true, score: 0 };
  }

  const perfect =
    posOff <= content.windows.perfectPos + mods.perfectEps &&
    angleOff <= content.windows.perfectAngle;
  const s = content.scoring;
  const posAcc = Math.max(0, 1 - posOff / posTol);
  const angleAcc = Math.max(0, 1 - angleOff / round.angleMax);
  const comboBonus = perfect ? Math.min(s.comboMax, combo * s.comboStep) : 0;
  const perfectBonus = perfect ? s.perfectBonus : 0;
  const raw = s.base + posAcc * s.accuracyBonus + angleAcc * s.angleBonus + perfectBonus + comboBonus;
  const score = Math.round(raw * mods.scoreMult);

  return { cutPos: input.cutPos, target, posOff, angleOff, perfect, botch: false, score };
}

export interface RoundOutcome {
  round: SliceRound;
  results: SliceResult[];
  score: number;
  perfects: number;
  botches: number;
  maxCombo: number;
}

export interface SimOptions {
  mods?: SliceMods;
}

/**
 * 한 라운드를 "스와이프 입력열"로 결정론 시뮬레이션.
 * 씬/리플레이/셀프테스트/봇 밸런싱이 공유하는 순수 시뮬레이터.
 * inputs[i] = i번째 재료의 스와이프 측정값. 재료는 서로 독립(실패해도 라운드는 계속).
 * 입력이 모자라면 남은 재료는 실패(각도 큰 값 주입)로 본다.
 */
export function simulateRound(
  content: SliceContent,
  seed: number,
  roundIndex: number,
  inputs: SliceInput[],
  opts: SimOptions = {},
): RoundOutcome {
  const mods = opts.mods ?? NEUTRAL_SLICE_MODS;
  const round = makeSliceRound(content, seed, roundIndex);
  const results: SliceResult[] = [];
  let score = 0;
  let combo = 0;
  let perfects = 0;
  let botches = 0;
  let maxCombo = 0;
  const missInput: SliceInput = { cutPos: 0.5, angleErr: 9 }; // 입력 없는 재료 = 확정 실패

  for (let i = 0; i < round.cuts; i++) {
    const inp = i < inputs.length ? inputs[i] : missInput;
    const r = resolveSlice(content, round, i, inp, combo, mods);
    results.push(r);
    score += r.score;
    if (r.botch) {
      botches += 1;
      combo = 0;
    } else if (r.perfect) {
      combo += 1;
      perfects += 1;
      if (combo > maxCombo) maxCombo = combo;
    } else {
      combo = 0;
    }
  }

  return { round, results, score, perfects, botches, maxCombo };
}

export type MedalTier = 'gold' | 'silver' | 'bronze' | 'none';

/** 총점 → 메달. */
export function sliceMedal(content: SliceContent, totalScore: number): MedalTier {
  const m = content.medals;
  if (!m) return 'none';
  if (totalScore >= m.gold) return 'gold';
  if (totalScore >= m.silver) return 'silver';
  if (totalScore >= m.bronze) return 'bronze';
  return 'none';
}

/** 다음 메달까지 남은 점수(없으면 null). */
export function slicePointsToNext(
  content: SliceContent,
  totalScore: number,
): { tier: MedalTier; remaining: number } | null {
  const m = content.medals;
  if (!m) return null;
  if (totalScore < m.bronze) return { tier: 'bronze', remaining: m.bronze - totalScore };
  if (totalScore < m.silver) return { tier: 'silver', remaining: m.silver - totalScore };
  if (totalScore < m.gold) return { tier: 'gold', remaining: m.gold - totalScore };
  return null;
}
