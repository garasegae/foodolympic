import { z } from 'zod';
import { makeRng } from './rng';
import type { MedalTier } from './medal';

/**
 * 그릴 뒤집기(Grill Flip) — 결정론 엔진. (종목 9, D-035)
 *
 * 코어 축: "동시 다중 타이밍 관리(juggle)".
 *  - 그릴 N칸이 각자 다른 시점·속도로 익는다. 각 칸을 적정 창에 '탭해 뒤집기' → 양면 완성.
 *  - 놓치면 탐(태움), 너무 일찍이면 덜 익음. 여러 타이머를 병렬로 저글링.
 *  - 버거(단일 슬라이더 1탭)·리듬(공통 박자 동기)과 다른 축: 비동기 독립 스케줄 병렬 판단.
 *
 * 설계 원칙(CLAUDE.md 절대 금지선 준수):
 *  - Date.now() 금지. 틱은 씬이 고정 틱으로 누적해 탭 {slot,tick}을 주입. 무작위원은 시드 RNG뿐(칸 start·rate).
 *  - 판정은 주입 탭의 산술(순수 상태기계). 렌더는 상태를 바꾸지 않음(sim/render 분리).
 *  - 텍스트·수치는 content JSON(SSOT). 캐릭터 스탯 무영향(D-029): mods 기본 NEUTRAL, statMods 없음.
 */

export const GrillContentSchema = z.object({
  world: z.object({ width: z.number().positive(), height: z.number().positive() }),
  scoring: z.object({
    base: z.number().nonnegative(), // 칸 완성(양면 ok 이상) 기본점
    perfectBonus: z.number().nonnegative(), // 양면 퍼펙트 보너스
    comboStep: z.number().nonnegative(), // 연속 퍼펙트 1칸당 콤보 가산
    comboMax: z.number().nonnegative(), // 라운드 콤보 상한
    burnPenalty: z.number().nonnegative(), // 탐(태움) 1칸당 감점
  }),
  /** 익힘도(0..1+) 기준 창. 1.0 ≈ 알맞게 익음. */
  windows: z.object({
    okLo: z.number().min(0), // 이 미만이면 덜 익음
    perfectLo: z.number().min(0),
    perfectHi: z.number().min(0),
    burnAt: z.number().positive(), // 초과하면 탐(실패)
  }),
  statMods: z.object({ scoreMultSpan: z.number().nonnegative() }).optional(),
  medals: z.object({ gold: z.number(), silver: z.number(), bronze: z.number() }).optional(),
  rounds: z.object({
    count: z.number().int().positive(),
    tiers: z
      .array(
        z.object({
          slots: z.number().int().min(1), // 그릴 칸 수
          gapMin: z.number().positive(), // 뒤집을 순간과 다음 뒤집을 순간의 간격(ms) 범위. 칸이 달라도 이만큼은 떨어진다
          gapMax: z.number().positive(),
          cookMin: z.number().positive(), // 한 면이 알맞게 익는 데 걸리는 시간(ms) 범위
          cookMax: z.number().positive(),
          maxTick: z.number().positive(), // 라운드 길이(틱) — 이후 미완성 면은 익힘 종료 판정
          windowScale: z.number().positive(), // 퍼펙트 창 폭 배수(라운드마다 축소)
        }),
      )
      .min(1),
  }),
});

export type GrillContent = z.infer<typeof GrillContentSchema>;

export function validateGrillContent(raw: unknown): GrillContent {
  return GrillContentSchema.parse(raw);
}

/* ── 라운드 ───────────────────────────────────────────────── */

export interface GrillSlot {
  start: number; // 익기 시작 틱
  rate: number; // 틱당 익힘도
}

export interface GrillRound {
  index: number;
  slots: GrillSlot[];
  okLo: number;
  perfectLo: number; // windowScale 적용된 유효 창
  perfectHi: number;
  burnAt: number;
  maxTick: number;
}

const GOLDEN = 2654435761;

function roundSeed(seed: number, roundIndex: number): number {
  return (seed ^ Math.imul(roundIndex + 1, GOLDEN)) >>> 0;
}

/** 0..2n-1번째 순간을 둘씩 짝짓는 모든 방법. 짝 하나가 한 칸의 (첫 뒤집기, 둘째 뒤집기)다. */
function pairings(points: number[]): [number, number][][] {
  if (points.length === 0) return [[]];
  const [first, ...rest] = points;
  return rest.flatMap((second) =>
    pairings(rest.filter((p) => p !== second)).map((pairs): [number, number][] => [[first, second], ...pairs]));
}

/**
 * 뒤집을 순간들을 먼저 띄워 놓고 칸에 나눠 준다(D-047).
 * 칸마다 빠르기가 뚜렷이 다르도록, 익는 시간의 종류가 가장 많은 짝짓기 중 하나를 시드로 고른다.
 */
function scheduleSlots(rng: ReturnType<typeof makeRng>, tier: GrillContent['rounds']['tiers'][number], center: number): GrillSlot[] {
  const times = [0];
  while (times.length < tier.slots * 2) times.push(times[times.length - 1] + rng.range(tier.gapMin, tier.gapMax));
  const all = pairings(times.map((_, i) => i));
  const fits = all.filter((pairs) => pairs.every(([a, b]) => {
    const cook = times[b] - times[a];
    return cook >= tier.cookMin && cook <= tier.cookMax;
  }));
  const pool = fits.length ? fits : all;
  const variety = (pairs: [number, number][]) => new Set(pairs.map(([a, b]) => b - a)).size;
  const best = Math.max(...pool.map(variety));
  const picks = pool.filter((pairs) => variety(pairs) === best);
  const slots = picks[rng.int(picks.length)].map(([a, b]) => {
    const cook = times[b] - times[a];
    return { start: times[a] - cook, rate: center / cook };
  });
  for (let i = slots.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [slots[i], slots[j]] = [slots[j], slots[i]];
  }
  const first = Math.min(...slots.map((s) => s.start));
  return slots.map((s) => ({ start: s.start - first, rate: s.rate }));
}

export function makeGrillRound(content: GrillContent, seed: number, roundIndex: number): GrillRound {
  const tiers = content.rounds.tiers;
  const tier = tiers[Math.min(roundIndex, tiers.length - 1)];
  const rng = makeRng(roundSeed(seed, roundIndex));
  const w = content.windows;
  const center = (w.perfectLo + w.perfectHi) / 2;
  const half = ((w.perfectHi - w.perfectLo) / 2) * tier.windowScale;
  return {
    index: roundIndex,
    slots: scheduleSlots(rng, tier, center),
    okLo: w.okLo,
    perfectLo: center - half,
    perfectHi: center + half,
    burnAt: w.burnAt,
    maxTick: tier.maxTick,
  };
}

/* ── 판정 ─────────────────────────────────────────────────── */

export interface GrillMods {
  scoreMult: number;
}
export const NEUTRAL_GRILL_MODS: GrillMods = { scoreMult: 1 };

export interface AthleteStats {
  power: number;
  precision: number;
  stability: number;
}

export function grillModsFromStats(stats: AthleteStats, content: GrillContent): GrillMods {
  const m = content.statMods;
  if (!m) return NEUTRAL_GRILL_MODS;
  return { scoreMult: 1 + (stats.power - 0.5) * m.scoreMultSpan };
}

export type FaceGrade = 'under' | 'ok' | 'perfect' | 'burn';
export type SlotOutcome = 'perfect' | 'cooked' | 'undercooked' | 'burned' | 'incomplete';

export interface GrillTap {
  slot: number;
  tick: number;
}

export interface SlotResult {
  slot: number;
  front: FaceGrade;
  back: FaceGrade | null; // 2번째 뒤집기 없으면 null
  outcome: SlotOutcome;
  perfect: boolean;
  score: number; // 콤보 전(기본+퍼펙트보너스 or 0), 탐 감점 포함
}

function faceGrade(doneness: number, round: GrillRound): FaceGrade {
  if (doneness > round.burnAt) return 'burn';
  if (doneness >= round.perfectLo && doneness <= round.perfectHi) return 'perfect';
  if (doneness >= round.okLo) return 'ok';
  return 'under';
}

/** 한 칸을 판정(순수). taps = 그 칸의 탭(틱 오름차순 정렬 전/후 무관 — 내부 정렬). */
function resolveSlot(content: GrillContent, round: GrillRound, slotIndex: number, taps: number[]): SlotResult {
  const s = content.scoring;
  const slot = round.slots[slotIndex];
  const sorted = [...taps].sort((a, b) => a - b);
  const t1 = sorted[0];
  const t2 = sorted[1];

  let front: FaceGrade;
  let back: FaceGrade | null = null;

  if (t1 === undefined) {
    // 0회 뒤집기 — 앞면이 라운드 끝까지 익음
    const d = (round.maxTick - slot.start) * slot.rate;
    front = d > round.burnAt ? 'burn' : 'under'; // 안 뒤집었으면 미완성(탐 아니면 덜 익음)
  } else {
    front = faceGrade(Math.max(0, (t1 - slot.start) * slot.rate), round);
    if (t2 === undefined) {
      // 1회만 뒤집기 — 뒷면이 라운드 끝까지 익음
      const d = (round.maxTick - t1) * slot.rate;
      back = d > round.burnAt ? 'burn' : null; // 탐이면 실패, 아니면 미완성
    } else {
      back = faceGrade(Math.max(0, (t2 - t1) * slot.rate), round);
    }
  }

  // 결과 판정
  let outcome: SlotOutcome;
  const burned = front === 'burn' || back === 'burn';
  if (burned) outcome = 'burned';
  else if (t1 === undefined || t2 === undefined) outcome = 'incomplete';
  else if (front === 'under' || back === 'under') outcome = 'undercooked';
  else if (front === 'perfect' && back === 'perfect') outcome = 'perfect';
  else outcome = 'cooked';

  const perfect = outcome === 'perfect';
  let score = 0;
  if (outcome === 'perfect') score = s.base + s.perfectBonus;
  else if (outcome === 'cooked') score = s.base;
  else if (outcome === 'burned') score = -s.burnPenalty;
  // undercooked·incomplete = 0
  return { slot: slotIndex, front, back, outcome, perfect, score };
}

export interface GrillResult {
  slots: SlotResult[];
  perfects: number;
  cooked: number; // 완성(퍼펙트 포함)
  burned: number;
  comboBonus: number;
  score: number;
}

/** 라운드 전체 판정(순수). taps 는 모든 칸의 {slot,tick} 주입열. */
export function resolveGrill(
  content: GrillContent,
  round: GrillRound,
  taps: GrillTap[],
  mods: GrillMods = NEUTRAL_GRILL_MODS,
): GrillResult {
  const s = content.scoring;
  const perSlot: number[][] = round.slots.map(() => []);
  for (const t of taps) {
    if (t.slot >= 0 && t.slot < perSlot.length) perSlot[t.slot].push(t.tick);
  }
  const slots = round.slots.map((_, i) => resolveSlot(content, round, i, perSlot[i]));

  let raw = 0;
  let perfects = 0;
  let cooked = 0;
  let burned = 0;
  let streak = 0;
  let comboRaw = 0;
  for (const r of slots) {
    raw += r.score;
    if (r.outcome === 'burned') burned += 1;
    if (r.outcome === 'perfect' || r.outcome === 'cooked') cooked += 1;
    if (r.perfect) {
      if (streak > 0) comboRaw += s.comboStep; // 연속 퍼펙트(첫 칸 이후)
      streak += 1;
      perfects += 1;
    } else {
      streak = 0;
    }
  }
  const comboBonus = Math.min(s.comboMax, comboRaw);
  const score = Math.max(0, Math.round((raw + comboBonus) * mods.scoreMult));
  return { slots, perfects, cooked, burned, comboBonus, score };
}

/* ── 시뮬레이션 ───────────────────────────────────────────── */

export interface RoundOutcome {
  round: GrillRound;
  result: GrillResult;
  score: number;
  perfects: number;
}

export interface SimOptions {
  mods?: GrillMods;
}

export function simulateRound(
  content: GrillContent,
  seed: number,
  roundIndex: number,
  taps: GrillTap[],
  opts: SimOptions = {},
): RoundOutcome {
  const mods = opts.mods ?? NEUTRAL_GRILL_MODS;
  const round = makeGrillRound(content, seed, roundIndex);
  const result = resolveGrill(content, round, taps, mods);
  return { round, result, score: result.score, perfects: result.perfects };
}

export type { MedalTier };

export function grillMedal(content: GrillContent, totalScore: number): MedalTier {
  const m = content.medals;
  if (!m) return 'none';
  if (totalScore >= m.gold) return 'gold';
  if (totalScore >= m.silver) return 'silver';
  if (totalScore >= m.bronze) return 'bronze';
  return 'none';
}

export function grillPointsToNext(
  content: GrillContent,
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
export function hashGrill(round: GrillRound): number {
  let h = 0x811c9dc5 >>> 0;
  const push = (v: number) => {
    h ^= v >>> 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  push(round.slots.length);
  for (const sl of round.slots) {
    push(Math.round(sl.start * 1000));
    push(Math.round(sl.rate * 1e9));
  }
  push(Math.round(round.perfectLo * 1000));
  push(Math.round(round.perfectHi * 1000));
  push(Math.round(round.burnAt * 1000));
  push(Math.round(round.maxTick));
  return h >>> 0;
}
