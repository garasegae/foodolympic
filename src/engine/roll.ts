import { z } from 'zod';
import { makeRng } from './rng';
import type { MedalTier } from './medal';

/**
 * 김밥 말기(Roll) — 결정론 엔진. (종목 8, D-035 / D-036 밀기 재설계)
 *
 * 코어 축: "반복 밀기(progress)".
 *  - 김발을 위로 야무지게 밀어(반복 스와이프) 목표 말림량을 '고른 밀기'로 채우면 완성.
 *  - 너무 큰 한 방(튐)=옆구리 터짐, 되돌림(아래로)=되감김 감점. 밀기 크기가 균일할수록 고득점.
 *  - 썰기(직선 순간 1획)·음료(시간 홀드)와 다른 축: 여러 번 미는 누적 진행량·균일성.
 *
 * 엔진은 입력 기구에 중립이다: 1D "누적 진행 스트림"만 채점한다(델타=밀기 1회 크기).
 * 씬이 밀기 스와이프를 누적해 넘기므로(D-036) 엔진 산술·밸런스는 원 제스처 때와 동일.
 * cumulativeAngle/resampleAngles 는 순수 유틸로 남겨 둠(테스트·원형 변환 재사용 가능).
 *
 * 설계 원칙(CLAUDE.md 절대 금지선 준수):
 *  - Date.now() 금지. 무작위원은 시드 RNG(xorshift32)뿐(라운드 파라미터·코스메틱).
 *  - 연속 포인터는 씬이 "누적 진행 N 스텝"으로 변환해 넘긴다 → 엔진 완전 결정론.
 *  - 점수는 진행량 산술만. 시간/연출은 렌더 전용(sim/render 분리). 텍스트·수치는 content JSON(SSOT).
 *  - 캐릭터 스탯 무영향(D-029): mods 는 구조 일관성용 기본 NEUTRAL. content 에 statMods 없음.
 */

export type Vec = [number, number];

const TWO_PI = Math.PI * 2;

export const RollContentSchema = z.object({
  world: z.object({ width: z.number().positive(), height: z.number().positive() }),
  /** 씬이 누적각 스트림을 리샘플해 넘기는 샘플 수(프레임레이트 무관 결정론). */
  sampleCount: z.number().int().min(4),
  scoring: z.object({
    base: z.number().nonnegative(), // 완성 기본점
    evenBonus: z.number().nonnegative(), // 각속도 균일성 보너스 최대
    evenCvRef: z.number().positive(), // 균일성 정규화 기준(변동계수² — 이 값이면 보너스 0)
    burstPenalty: z.number().nonnegative(), // 튐(과속 스텝) 1회당 감점
    rewindPenalty: z.number().nonnegative(), // 역방향 스텝 1회당 감점
    partialWeight: z.number().min(0).max(1), // 미완성 시 부분점 가중(base·완주율에 곱)
    perfectEven: z.number().min(0).max(1), // 퍼펙트 최소 균일성(0..1)
  }),
  statMods: z.object({ scoreMultSpan: z.number().nonnegative() }).optional(),
  medals: z.object({ gold: z.number(), silver: z.number(), bronze: z.number() }).optional(),
  rounds: z.object({
    count: z.number().int().positive(),
    tiers: z
      .array(
        z.object({
          targetTurns: z.number().positive(), // 목표 회전수(바퀴)
          burstMult: z.number().positive(), // |Δ| > 기대스텝·burstMult 이면 튐(라운드마다 축소)
          fillCount: z.number().int().min(1), // 재료량(코스메틱, 점수 무관)
        }),
      )
      .min(1),
  }),
});

export type RollContent = z.infer<typeof RollContentSchema>;

export function validateRollContent(raw: unknown): RollContent {
  return RollContentSchema.parse(raw);
}

/* ── 순수 유틸 ─────────────────────────────────────────────── */

/**
 * 포인터 경로를 중심 기준 "누적(언랩) 각도" 배열로 변환(순수). 씬·테스트 공유.
 *  - 각 스텝의 각도 차를 [-π,π]로 접어 누적 → 여러 바퀴를 연속값으로 표현.
 *  - 점이 2개 미만이면 [0].
 */
export function cumulativeAngle(points: Vec[], center: Vec): number[] {
  if (points.length === 0) return [];
  const out: number[] = [0];
  let acc = 0;
  let prev = Math.atan2(points[0][1] - center[1], points[0][0] - center[0]);
  for (let i = 1; i < points.length; i++) {
    const a = Math.atan2(points[i][1] - center[1], points[i][0] - center[0]);
    let d = a - prev;
    while (d > Math.PI) d -= TWO_PI;
    while (d < -Math.PI) d += TWO_PI;
    acc += d;
    prev = a;
    out.push(acc);
  }
  return out;
}

/** 호길이(값) 균등 n 리샘플(1D 누적각 스트림용, 순수). 끝점 보존. */
export function resampleAngles(angles: number[], n: number): number[] {
  if (angles.length === 0) return Array.from({ length: n }, () => 0);
  if (angles.length === 1) return Array.from({ length: n }, () => angles[0]);
  const out: number[] = [];
  const last = angles.length - 1;
  for (let i = 0; i < n; i++) {
    const t = (last * i) / (n - 1);
    const s = Math.min(last - 1, Math.floor(t));
    const f = t - s;
    out.push(angles[s] + (angles[s + 1] - angles[s]) * f);
  }
  return out;
}

/* ── 라운드 ───────────────────────────────────────────────── */

export interface RollRound {
  index: number;
  targetTurns: number;
  targetRotation: number; // targetTurns·2π
  burstMult: number;
  fillCount: number;
  startAngle: number; // 코스메틱(시작 손잡이 각도) — 점수 무관
  clockwise: boolean; // 코스메틱 기대 방향 — 점수 무관(양방향 모두 인정)
  sampleCount: number;
}

const GOLDEN = 2654435761;

function roundSeed(seed: number, roundIndex: number): number {
  return (seed ^ Math.imul(roundIndex + 1, GOLDEN)) >>> 0;
}

export function makeRollRound(content: RollContent, seed: number, roundIndex: number): RollRound {
  const tiers = content.rounds.tiers;
  const tier = tiers[Math.min(roundIndex, tiers.length - 1)];
  const rng = makeRng(roundSeed(seed, roundIndex));
  const startAngle = rng.range(0, TWO_PI); // 코스메틱
  const clockwise = rng.next() < 0.5; // 코스메틱
  return {
    index: roundIndex,
    targetTurns: tier.targetTurns,
    targetRotation: tier.targetTurns * TWO_PI,
    burstMult: tier.burstMult,
    fillCount: tier.fillCount,
    startAngle,
    clockwise,
    sampleCount: content.sampleCount,
  };
}

/* ── 판정 ─────────────────────────────────────────────────── */

export interface RollMods {
  scoreMult: number;
}
export const NEUTRAL_ROLL_MODS: RollMods = { scoreMult: 1 };

export interface AthleteStats {
  power: number;
  precision: number;
  stability: number;
}

export function rollModsFromStats(stats: AthleteStats, content: RollContent): RollMods {
  const m = content.statMods;
  if (!m) return NEUTRAL_ROLL_MODS;
  return { scoreMult: 1 + (stats.power - 0.5) * m.scoreMultSpan };
}

export interface RollResult {
  totalRotation: number; // 순회전량 |Σ Δ| (라디안)
  completion: number; // min(1, total/target)
  completed: boolean;
  bursts: number; // 과속(튐) 스텝 수
  rewinds: number; // 역방향 스텝 수
  evenness: number; // 각속도 균일성 0..1
  perfect: boolean;
  score: number;
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/**
 * 한 번의 롤 말기를 판정(순수). angles = 중심 기준 누적각 샘플열(씬이 리샘플해 주입).
 *  - 방향 무관: 순회전량의 부호를 주방향으로 보고, 반대 스텝만 되감김 감점.
 *  - 균일성: 주방향 스텝 크기의 변동계수²(프레임·목표 무관).
 *  - 튐: |Δ| > 기대스텝·burstMult.
 */
export function resolveRoll(
  content: RollContent,
  round: RollRound,
  angles: number[],
  mods: RollMods = NEUTRAL_ROLL_MODS,
): RollResult {
  const s = content.scoring;
  if (angles.length < 2) {
    return { totalRotation: 0, completion: 0, completed: false, bursts: 0, rewinds: 0, evenness: 0, perfect: false, score: 0 };
  }
  const deltas: number[] = [];
  for (let i = 1; i < angles.length; i++) deltas.push(angles[i] - angles[i - 1]);
  const net = deltas.reduce((a, b) => a + b, 0);
  const total = Math.abs(net);
  const dir = net >= 0 ? 1 : -1;
  const expectedStep = round.targetRotation / (angles.length - 1);

  let rewinds = 0;
  let bursts = 0;
  const fwdMags: number[] = [];
  for (const d of deltas) {
    if (d * dir < 0) rewinds += 1;
    else if (d !== 0) fwdMags.push(Math.abs(d));
    if (Math.abs(d) > expectedStep * round.burstMult) bursts += 1;
  }

  // 균일성: 주방향 스텝 크기의 변동계수²
  let evenness = 0;
  if (fwdMags.length >= 2) {
    const mu = fwdMags.reduce((a, b) => a + b, 0) / fwdMags.length;
    if (mu > 1e-6) {
      const varc = fwdMags.reduce((a, b) => a + (b - mu) * (b - mu), 0) / fwdMags.length;
      const cv2 = varc / (mu * mu);
      evenness = clamp01(1 - cv2 / s.evenCvRef);
    }
  }

  const completion = clamp01(total / round.targetRotation);
  const completed = total >= round.targetRotation;

  let raw: number;
  if (completed) {
    raw = s.base + s.evenBonus * evenness - s.burstPenalty * bursts - s.rewindPenalty * rewinds;
  } else {
    raw = s.partialWeight * s.base * completion;
  }
  const score = Math.max(0, Math.round(raw * mods.scoreMult));
  const perfect = completed && bursts === 0 && rewinds === 0 && evenness >= s.perfectEven;
  return { totalRotation: total, completion, completed, bursts, rewinds, evenness, perfect, score };
}

/* ── 시뮬레이션 ───────────────────────────────────────────── */

export interface RoundOutcome {
  round: RollRound;
  result: RollResult;
  score: number;
  perfect: boolean;
  completed: boolean;
}

export interface SimOptions {
  mods?: RollMods;
}

/** 한 라운드(롤 1회)를 누적각 샘플열로 결정론 시뮬레이션. 씬/리플레이/셀프테스트 공유. */
export function simulateRound(
  content: RollContent,
  seed: number,
  roundIndex: number,
  angles: number[],
  opts: SimOptions = {},
): RoundOutcome {
  const mods = opts.mods ?? NEUTRAL_ROLL_MODS;
  const round = makeRollRound(content, seed, roundIndex);
  const result = resolveRoll(content, round, angles, mods);
  return { round, result, score: result.score, perfect: result.perfect, completed: result.completed };
}

export type { MedalTier };

export function rollMedal(content: RollContent, totalScore: number): MedalTier {
  const m = content.medals;
  if (!m) return 'none';
  if (totalScore >= m.gold) return 'gold';
  if (totalScore >= m.silver) return 'silver';
  if (totalScore >= m.bronze) return 'bronze';
  return 'none';
}

export function rollPointsToNext(
  content: RollContent,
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
export function hashRoll(round: RollRound): number {
  let h = 0x811c9dc5 >>> 0;
  const push = (v: number) => {
    h ^= v >>> 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  push(round.sampleCount);
  push(Math.round(round.targetTurns * 1000));
  push(Math.round(round.burstMult * 1000));
  push(round.fillCount);
  return h >>> 0;
}
