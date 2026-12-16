import { z } from 'zod';
import { makeRng } from './rng';

/**
 * 음료 따르기(Pour Fill) — 결정론 엔진.
 *
 * 코어 축: "1D 게이지에서의 멈춤 타이밍 정밀도".
 *  - 초밥(조준/궤적), 버거(균형/전복)와 다른 세 번째 축.
 *  - 탭을 누르고 있으면 잔이 차오른다(fill = pourRate × holdTime).
 *  - 목표선(target)에 가깝게 멈출수록 고득점. 목표선을 지나쳐 과하게 부으면
 *    넘침(overflow) → 그 잔은 0점, 콤보 리셋. (라운드는 끝나지 않는다 — 초밥 샷처럼 잔마다 독립)
 *  - 넘침 전까지는 모자라도 점수가 나온다(정확도 비례). 과하면 넘친다.
 *
 * 설계 원칙(CLAUDE.md 절대 금지선 준수):
 *  - 물리 적분 없음. fill 은 보유 시간 holdTime 의 순수 선형 함수.
 *  - Date.now() 금지. 모든 무작위성은 시드 RNG(xorshift32)에서. holdTime 은 주입값.
 *  - 렌더는 상태를 바꾸지 않음(sim/render 분리). 이 파일은 상태만 다룬다.
 *  - 텍스트/밸런스/수치는 전부 content JSON(SSOT). 여기엔 하드코딩 상수 없음.
 *
 * fill·target 은 잔 높이에 대한 분수(0..1 근방). overflow 한계만 넘으면 넘친다.
 */

export const PourContentSchema = z.object({
  world: z.object({ width: z.number().positive(), height: z.number().positive() }),
  glass: z.object({
    /** 목표선 위로 이만큼까지는 아직 안 넘친 것(fill ≤ target+margin). 분수. */
    overflowMargin: z.number().nonnegative(),
  }),
  /** 퍼펙트 창: |fill - target| 이 이내면 퍼펙트. 분수. */
  perfectEps: z.number().positive(),
  scoring: z.object({
    base: z.number().nonnegative(),
    accuracyBonus: z.number().nonnegative(), // 정확도(0..1)에 곱하는 가산점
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
    glassesPerRound: z.number().int().positive(),
    tiers: z
      .array(
        z.object({
          pourRate: z.number().positive(), // 초당 차오르는 분수(fill/s) — 프로파일의 기준 속도
          targetMin: z.number().positive(), // 목표선 하한(분수)
          targetMax: z.number().positive(), // 목표선 상한(분수)
          // 가변 유속(선택): fill 구간별 속도 배수. 없으면 전 구간 상수(pourRate).
          // 구간은 fill 0에서 시작해 upTo 까지 pourRate×mult 로 차오른다(upTo 오름차순).
          // 마지막 구간은 upTo 와 무관하게 상한 없이 적용(넘침 영역까지 커버).
          rateProfile: z
            .array(z.object({ upTo: z.number().positive(), mult: z.number().positive() }))
            .min(1)
            .optional(),
        }),
      )
      .min(1),
  }),
});

export type PourContent = z.infer<typeof PourContentSchema>;

export function validatePourContent(raw: unknown): PourContent {
  return PourContentSchema.parse(raw);
}

/** 유속 프로파일의 한 구간(fill [loFill, hiFill) 에서 초당 rate 로 차오름). */
export interface PourRateBand {
  loFill: number;
  hiFill: number; // 마지막 구간은 Infinity
  rate: number; // fill/s = pourRate × mult
}

/** 한 라운드의 고정 파라미터(시드로 결정). */
export interface PourRound {
  index: number;
  pourRate: number;
  /** 이 라운드 잔들의 목표선(분수). 길이 = glassesPerRound. */
  targets: number[];
  glasses: number;
  /** 가변 유속 구간(없으면 전 구간 상수 pourRate). */
  profile?: PourRateBand[];
}

/**
 * 보유 시간(초) → 채운 양(분수). 순수·결정론.
 * 프로파일이 없으면 fill = pourRate × holdTime(기존 선형). 있으면 구간별 선형 적분.
 */
export function pourFillAt(round: PourRound, holdTime: number): number {
  let t = Math.max(0, holdTime);
  if (!round.profile) return round.pourRate * t;
  for (const seg of round.profile) {
    const bandTime = (seg.hiFill - seg.loFill) / seg.rate; // 마지막 구간은 Infinity
    if (t <= bandTime) return seg.loFill + t * seg.rate;
    t -= bandTime;
  }
  return round.profile[round.profile.length - 1].hiFill; // 도달 불가(마지막=Infinity)
}

/**
 * 채운 양(분수) → 그 양에 도달하는 보유 시간(초). pourFillAt 의 정확한 역함수.
 * 봇/셀프테스트가 "목표선에 정확히 멈추는 시각"을 구할 때 쓴다.
 */
export function pourHoldTimeFor(round: PourRound, fill: number): number {
  const f = Math.max(0, fill);
  if (!round.profile) return f / round.pourRate;
  let t = 0;
  for (const seg of round.profile) {
    if (f <= seg.hiFill) return t + (f - seg.loFill) / seg.rate;
    t += (seg.hiFill - seg.loFill) / seg.rate;
  }
  return t; // 도달 불가
}

/** 캐릭터 능력치가 바꾸는 플레이 보정값. */
export interface PourMods {
  perfectEps: number; // 퍼펙트 창 가산(분수)
  grace: number; // 넘침 관용(분수) — 목표선 위 허용 폭을 넓힌다
  scoreMult: number; // 점수 배수
}

export const NEUTRAL_POUR_MODS: PourMods = {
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
 * 선수 스탯 → 음료 보정값(순수).
 * 0.5 기준(=보정 없음)에서 위아래로 트레이드오프(초밥·버거와 동일 철학).
 *  - 정밀 precision → 퍼펙트 창(perfectEps) ±
 *  - 안정 stability → 넘침 관용(grace) ±
 *  - 파워 power      → 점수 배수(scoreMult) ±
 * statMods가 없으면 중립.
 */
export function pourModsFromStats(stats: AthleteStats, content: PourContent): PourMods {
  const m = content.statMods;
  if (!m) return NEUTRAL_POUR_MODS;
  return {
    perfectEps: (stats.precision - 0.5) * m.perfectEpsSpan,
    grace: (stats.stability - 0.5) * m.graceSpan,
    scoreMult: 1 + (stats.power - 0.5) * m.scoreMultSpan,
  };
}

const GOLDEN = 2654435761;

/** 라운드별 독립 시드 분기(초밥·버거 엔진과 동일 패턴). */
function roundSeed(seed: number, roundIndex: number): number {
  return (seed ^ Math.imul(roundIndex + 1, GOLDEN)) >>> 0;
}

export function makePourRound(
  content: PourContent,
  seed: number,
  roundIndex: number,
): PourRound {
  const tiers = content.rounds.tiers;
  const tier = tiers[Math.min(roundIndex, tiers.length - 1)];
  const rng = makeRng(roundSeed(seed, roundIndex));
  const glasses = content.rounds.glassesPerRound;
  const targets: number[] = [];
  const span = tier.targetMax - tier.targetMin;
  for (let i = 0; i < glasses; i++) {
    targets.push(tier.targetMin + rng.next() * span);
  }
  let profile: PourRateBand[] | undefined;
  if (tier.rateProfile && tier.rateProfile.length > 0) {
    profile = [];
    let lo = 0;
    tier.rateProfile.forEach((seg, i) => {
      const last = i === tier.rateProfile!.length - 1;
      profile!.push({ loFill: lo, hiFill: last ? Infinity : seg.upTo, rate: tier.pourRate * seg.mult });
      lo = seg.upTo;
    });
  }
  return { index: roundIndex, pourRate: tier.pourRate, targets, glasses, profile };
}

export interface PourResult {
  fill: number; // 채운 양(분수)
  target: number; // 목표선(분수)
  offset: number; // fill - target (음수=모자람, 양수=초과)
  perfect: boolean; // |offset| 이 퍼펙트 창 이내
  overflow: boolean; // 목표선+관용을 넘겨 쏟음 → 0점
  score: number;
}

/**
 * 한 잔을 holdTime(초) 동안 부었을 때의 판정(순수).
 * - fill = pourRate × holdTime.
 * - fill > target + overflowMargin + grace 이면 넘침 → 0점, 콤보 리셋.
 * - 넘치지 않으면 정확도(목표선에 가까울수록 1)에 비례해 득점. 퍼펙트면 보너스+콤보.
 */
export function resolvePour(
  content: PourContent,
  round: PourRound,
  glassIndex: number,
  holdTime: number,
  combo: number,
  mods: PourMods = NEUTRAL_POUR_MODS,
): PourResult {
  const target = round.targets[glassIndex];
  const fill = pourFillAt(round, holdTime);
  const offset = fill - target;
  const overflowLimit = target + content.glass.overflowMargin + mods.grace;

  if (fill > overflowLimit) {
    return { fill, target, offset, perfect: false, overflow: true, score: 0 };
  }

  const perfect = Math.abs(offset) <= content.perfectEps + mods.perfectEps;
  const s = content.scoring;
  // 정확도: 목표선에서 멀수록 0으로 수렴(목표선 기준 상대 오차).
  const accuracy = Math.max(0, 1 - Math.abs(offset) / target);
  const comboBonus = perfect ? Math.min(s.comboMax, combo * s.comboStep) : 0;
  const perfectBonus = perfect ? s.perfectBonus : 0;
  const raw = s.base + accuracy * s.accuracyBonus + perfectBonus + comboBonus;
  const score = Math.round(raw * mods.scoreMult);

  return { fill, target, offset, perfect, overflow: false, score };
}

export interface RoundOutcome {
  round: PourRound;
  results: PourResult[];
  score: number;
  perfects: number;
  overflows: number;
  maxCombo: number;
}

export interface SimOptions {
  mods?: PourMods;
}

/**
 * 한 라운드를 "보유 시간 입력열"로 결정론 시뮬레이션.
 * 씬/리플레이/셀프테스트/봇 밸런싱이 공유하는 순수 시뮬레이터.
 * holdTimes[i] = i번째 잔을 부은 시간(초). 잔은 서로 독립(넘쳐도 라운드는 계속).
 */
export function simulateRound(
  content: PourContent,
  seed: number,
  roundIndex: number,
  holdTimes: number[],
  opts: SimOptions = {},
): RoundOutcome {
  const mods = opts.mods ?? NEUTRAL_POUR_MODS;
  const round = makePourRound(content, seed, roundIndex);
  const results: PourResult[] = [];
  let score = 0;
  let combo = 0;
  let perfects = 0;
  let overflows = 0;
  let maxCombo = 0;

  const n = Math.min(holdTimes.length, round.glasses);
  for (let i = 0; i < n; i++) {
    const r = resolvePour(content, round, i, holdTimes[i], combo, mods);
    results.push(r);
    score += r.score;
    if (r.overflow) {
      overflows += 1;
      combo = 0;
    } else if (r.perfect) {
      combo += 1;
      perfects += 1;
      if (combo > maxCombo) maxCombo = combo;
    } else {
      combo = 0;
    }
  }

  return { round, results, score, perfects, overflows, maxCombo };
}

export type MedalTier = 'gold' | 'silver' | 'bronze' | 'none';

/** 총점 → 메달. */
export function pourMedal(content: PourContent, totalScore: number): MedalTier {
  const m = content.medals;
  if (!m) return 'none';
  if (totalScore >= m.gold) return 'gold';
  if (totalScore >= m.silver) return 'silver';
  if (totalScore >= m.bronze) return 'bronze';
  return 'none';
}

/** 다음 메달까지 남은 점수(없으면 null). */
export function pourPointsToNext(
  content: PourContent,
  totalScore: number,
): { tier: MedalTier; remaining: number } | null {
  const m = content.medals;
  if (!m) return null;
  if (totalScore < m.bronze) return { tier: 'bronze', remaining: m.bronze - totalScore };
  if (totalScore < m.silver) return { tier: 'silver', remaining: m.silver - totalScore };
  if (totalScore < m.gold) return { tier: 'gold', remaining: m.gold - totalScore };
  return null;
}
