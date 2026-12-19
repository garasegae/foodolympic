import { z } from 'zod';
import { makeRng } from './rng';
import type { MedalTier } from './medal';

/**
 * 라테아트 데코(Latte / Deco Trace) — 결정론 엔진. (종목 7, D-035)
 *
 * 코어 축: "경로 추적(freehand trace)".
 *  - 가이드 선(디자인)을 손가락으로 따라 긋는다 → 경로 이탈·완주율·오버슈트로 판정.
 *  - 받기(쫓는 위치반응)·썰기(직선 1획)와 다른 축: 내가 곡선 궤적을 '생성'하는 정확도.
 *
 * 설계 원칙(CLAUDE.md 절대 금지선 준수):
 *  - Date.now() 금지. 무작위원은 시드 RNG(xorshift32)뿐(디자인 선택·라운드 파라미터).
 *  - 연속 입력은 씬이 "호길이 균등 N 샘플"로 리샘플(resampleStroke, 순수)해 넘긴다 → 엔진은 완전 결정론.
 *  - 좌표는 0..1 정규화. 모든 편차/허용치도 같은 스케일. 렌더는 상태를 바꾸지 않음(sim/render 분리).
 *  - 텍스트/밸런스/수치는 전부 content JSON(SSOT). 여기엔 하드코딩 상수 없음.
 *  - 캐릭터 스탯 무영향(D-029): mods 는 구조 일관성용, 기본 NEUTRAL. content 에 statMods 없음.
 */

export type Vec = [number, number];

const VecSchema = z.tuple([z.number(), z.number()]);

export const LatteContentSchema = z.object({
  world: z.object({ width: z.number().positive(), height: z.number().positive() }),
  /** 디자인 풀(SSOT). 각 디자인은 1~N개의 스트로크(획), 좌표 0..1 정규화. */
  designs: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        strokes: z.array(z.array(VecSchema).min(2)).min(1),
      }),
    )
    .min(1),
  /** 가이드·플레이어 획을 맞출 때 쓰는 리샘플 샘플 수(짝 비교). */
  sampleCount: z.number().int().min(4),
  scoring: z.object({
    base: z.number().nonnegative(), // 스트로크당 완주(coverage=1) 기본점
    wMean: z.number().nonnegative(), // 평균 편차 1(정규화)당 감점
    wMax: z.number().nonnegative(), // 최대 편차 1당 감점
    overshootPenalty: z.number().nonnegative(), // 가이드 밖 샘플 비율 1당 감점
    perfectBonus: z.number().nonnegative(), // 스트로크 퍼펙트 보너스
    perfectDevEps: z.number().positive(), // 퍼펙트 평균편차 상한
    perfectCoverage: z.number().min(0).max(1), // 퍼펙트 최소 완주율
    perfectOvershoot: z.number().min(0).max(1), // 퍼펙트 최대 오버슈트 비율
  }),
  statMods: z.object({ scoreMultSpan: z.number().nonnegative() }).optional(),
  medals: z.object({ gold: z.number(), silver: z.number(), bronze: z.number() }).optional(),
  /** 라테 메뉴판(수집) 전용 디자인별 등급 컷. 점수 대비 비율(0..1). 메달 밸런스와 무관(표시용). */
  menu: z.object({
    grade: z.object({
      gold: z.number().min(0).max(1),
      silver: z.number().min(0).max(1),
      bronze: z.number().min(0).max(1),
    }),
  }).optional(),
  rounds: z.object({
    count: z.number().int().positive(),
    tiers: z
      .array(
        z.object({
          designs: z.number().int().positive(), // 이 라운드가 내는 디자인 수
          palette: z.number().int().min(1), // 뽑는 디자인 풀 크기(designs 앞에서부터)
          tolerance: z.number().positive(), // 완주/오버슈트 판정 허용 거리(정규화)
          minCoverage: z.number().min(0).max(1), // 완주율 기준(렌더 가이드/별점용, 점수는 coverage 비례)
          timeLimit: z.number().positive(), // 디자인 1장당 제한시간(ms). 씬 연출·압박 전용(엔진 점수 무관). 라운드마다 단축.
        }),
      )
      .min(1),
  }),
});

export type LatteContent = z.infer<typeof LatteContentSchema>;

export function validateLatteContent(raw: unknown): LatteContent {
  return LatteContentSchema.parse(raw);
}

/* ── 순수 기하 유틸 ─────────────────────────────────────────── */

function dist(a: Vec, b: Vec): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * 폴리라인을 호길이 균등 n 샘플로 리샘플(순수). 씬·테스트·엔진이 공유.
 *  - 점이 1개뿐이거나 전체 길이 0이면 그 점을 n번 복제.
 *  - 끝점은 보존(i=0 → 시작, i=n-1 → 끝).
 */
export function resampleStroke(points: Vec[], n: number): Vec[] {
  if (points.length === 0) return Array.from({ length: n }, () => [0, 0] as Vec);
  if (points.length === 1) return Array.from({ length: n }, () => [points[0][0], points[0][1]] as Vec);
  const seg: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const d = dist(points[i - 1], points[i]);
    seg.push(d);
    total += d;
  }
  if (total === 0) return Array.from({ length: n }, () => [points[0][0], points[0][1]] as Vec);
  const out: Vec[] = [];
  for (let i = 0; i < n; i++) {
    const target = (total * i) / (n - 1);
    let acc = 0;
    let s = 0;
    while (s < seg.length - 1 && acc + seg[s] < target) {
      acc += seg[s];
      s += 1;
    }
    const segLen = seg[s];
    const t = segLen > 0 ? (target - acc) / segLen : 0;
    const a = points[s];
    const b = points[s + 1];
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

function meanDist(a: Vec[], b: Vec[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += dist(a[i], b[i]);
  return sum / a.length;
}

function minDistToSet(p: Vec, set: Vec[]): number {
  let m = Infinity;
  for (const q of set) {
    const d = dist(p, q);
    if (d < m) m = d;
  }
  return m;
}

/* ── 라운드 ────────────────────────────────────────────────── */

export interface LatteRound {
  index: number;
  designIds: number[]; // content.designs 인덱스(이 라운드가 낸 디자인들)
  tolerance: number;
  minCoverage: number;
  timeLimit: number; // 디자인 1장당 제한시간(ms) — 씬 전용
  sampleCount: number;
}

const GOLDEN = 2654435761;

function roundSeed(seed: number, roundIndex: number): number {
  return (seed ^ Math.imul(roundIndex + 1, GOLDEN)) >>> 0;
}

export function makeLatteRound(content: LatteContent, seed: number, roundIndex: number): LatteRound {
  const tiers = content.rounds.tiers;
  const tier = tiers[Math.min(roundIndex, tiers.length - 1)];
  const rng = makeRng(roundSeed(seed, roundIndex));
  const palette = Math.min(tier.palette, content.designs.length);
  const want = Math.min(tier.designs, palette);
  // 팔레트에서 want개를 부분 Fisher–Yates로 비복원 추출(시드 결정론).
  const pool = [...Array(palette).keys()];
  for (let i = 0; i < want; i++) {
    const j = i + rng.int(palette - i);
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  const designIds = pool.slice(0, want);
  return {
    index: roundIndex,
    designIds,
    tolerance: tier.tolerance,
    minCoverage: tier.minCoverage,
    timeLimit: tier.timeLimit,
    sampleCount: content.sampleCount,
  };
}

/* ── 판정 ──────────────────────────────────────────────────── */

export interface LatteMods {
  scoreMult: number;
}
export const NEUTRAL_LATTE_MODS: LatteMods = { scoreMult: 1 };

export interface AthleteStats {
  power: number;
  precision: number;
  stability: number;
}

export function latteModsFromStats(stats: AthleteStats, content: LatteContent): LatteMods {
  const m = content.statMods;
  if (!m) return NEUTRAL_LATTE_MODS;
  return { scoreMult: 1 + (stats.power - 0.5) * m.scoreMultSpan };
}

export interface StrokeResult {
  meanDev: number;
  maxDev: number;
  coverage: number; // 가이드를 덮은 비율(0..1)
  overshoot: number; // 가이드 밖으로 벗어난 플레이어 샘플 비율(0..1)
  perfect: boolean;
  score: number;
}

export interface DesignResult {
  index: number; // 라운드 내 슬롯
  designId: number; // content.designs 인덱스
  strokes: StrokeResult[];
  perfect: boolean; // 모든 스트로크 퍼펙트
  score: number;
}

/**
 * 한 스트로크를 판정(순수). 가이드/플레이어를 동일 N 샘플로 리샘플해 비교.
 *  - 방향 무관: 플레이어 획을 정·역 둘 다 보고 평균편차가 작은 쪽을 채택(선을 따라갔으면 인정).
 *  - 안 그린(빈/1점) 스트로크 = 0점·coverage 0.
 */
export function resolveStroke(
  content: LatteContent,
  guide: Vec[],
  player: Vec[],
  tolerance: number,
  n: number,
): StrokeResult {
  const s = content.scoring;
  const gr = resampleStroke(guide, n);
  if (player.length < 2) {
    return { meanDev: Infinity, maxDev: Infinity, coverage: 0, overshoot: 1, perfect: false, score: 0 };
  }
  const prF = resampleStroke(player, n);
  const prR = [...prF].reverse();
  const pr = meanDist(gr, prF) <= meanDist(gr, prR) ? prF : prR;

  let sum = 0;
  let maxDev = 0;
  for (let i = 0; i < n; i++) {
    const d = dist(gr[i], pr[i]);
    sum += d;
    if (d > maxDev) maxDev = d;
  }
  const meanDev = sum / n;

  let covered = 0;
  for (let i = 0; i < n; i++) if (minDistToSet(gr[i], pr) <= tolerance) covered += 1;
  const coverage = covered / n;

  let out = 0;
  for (let i = 0; i < n; i++) if (minDistToSet(pr[i], gr) > tolerance) out += 1;
  const overshoot = out / n;

  const perfect =
    meanDev <= s.perfectDevEps && coverage >= s.perfectCoverage && overshoot <= s.perfectOvershoot;

  let raw = s.base * coverage - meanDev * s.wMean - maxDev * s.wMax - overshoot * s.overshootPenalty;
  if (perfect) raw += s.perfectBonus;
  const score = Math.max(0, Math.round(raw));
  return { meanDev, maxDev, coverage, overshoot, perfect, score };
}

export function resolveDesign(
  content: LatteContent,
  round: LatteRound,
  slot: number,
  playerStrokes: Vec[][],
  mods: LatteMods = NEUTRAL_LATTE_MODS,
): DesignResult {
  const designId = round.designIds[slot];
  const design = content.designs[designId];
  const strokes: StrokeResult[] = [];
  let sum = 0;
  let allPerfect = true;
  for (let k = 0; k < design.strokes.length; k++) {
    const r = resolveStroke(content, design.strokes[k], playerStrokes[k] ?? [], round.tolerance, round.sampleCount);
    strokes.push(r);
    sum += r.score;
    if (!r.perfect) allPerfect = false;
  }
  const score = Math.max(0, Math.round(sum * mods.scoreMult));
  return { index: slot, designId, strokes, perfect: allPerfect, score };
}

/* ── 시뮬레이션 ────────────────────────────────────────────── */

export interface RoundOutcome {
  round: LatteRound;
  results: DesignResult[];
  score: number;
  perfects: number; // 퍼펙트 디자인 수
  drawn: number; // 1획 이상 그린 디자인 수
}

export interface SimOptions {
  mods?: LatteMods;
}

/**
 * 한 라운드를 "디자인별 플레이어 스트로크 묶음"으로 결정론 시뮬레이션.
 * strokesPerDesign[slot][strokeIndex] = 리샘플 전 플레이어 획(점열). 씬/리플레이/셀프테스트 공유.
 */
export function simulateRound(
  content: LatteContent,
  seed: number,
  roundIndex: number,
  strokesPerDesign: Vec[][][],
  opts: SimOptions = {},
): RoundOutcome {
  const mods = opts.mods ?? NEUTRAL_LATTE_MODS;
  const round = makeLatteRound(content, seed, roundIndex);
  const results: DesignResult[] = [];
  let score = 0;
  let perfects = 0;
  let drawn = 0;
  for (let slot = 0; slot < round.designIds.length; slot++) {
    const strokes = strokesPerDesign[slot] ?? [];
    const r = resolveDesign(content, round, slot, strokes, mods);
    results.push(r);
    score += r.score;
    if (r.perfect) perfects += 1;
    if (r.strokes.some((st) => st.score > 0)) drawn += 1;
  }
  return { round, results, score, perfects, drawn };
}

export type { MedalTier };

export function latteMedal(content: LatteContent, totalScore: number): MedalTier {
  const m = content.medals;
  if (!m) return 'none';
  if (totalScore >= m.gold) return 'gold';
  if (totalScore >= m.silver) return 'silver';
  if (totalScore >= m.bronze) return 'bronze';
  return 'none';
}

/** 한 디자인이 낼 수 있는 이론 최고점(스트로크마다 coverage=1·편차0·퍼펙트보너스). 순수. */
export function designMaxScore(content: LatteContent, designId: number): number {
  const s = content.scoring;
  const design = content.designs[designId];
  if (!design) return 0;
  return design.strokes.length * (s.base + s.perfectBonus);
}

/**
 * 메뉴판(수집)용 디자인 단위 등급(순수). 메달 밸런스와 별개의 표시 등급.
 *  - 퍼펙트(모든 획 퍼펙트)면 무조건 gold.
 *  - 아니면 이론 최고점 대비 비율로 content.menu.grade 컷 적용.
 *  - content.menu 없으면 점수>0은 bronze, 아니면 none(폴백).
 */
export function designGrade(content: LatteContent, result: DesignResult): MedalTier {
  if (result.perfect) return 'gold';
  const g = content.menu?.grade;
  const max = designMaxScore(content, result.designId);
  const ratio = max > 0 ? result.score / max : 0;
  if (!g) return result.score > 0 ? 'bronze' : 'none';
  if (ratio >= g.gold) return 'gold';
  if (ratio >= g.silver) return 'silver';
  if (ratio >= g.bronze) return 'bronze';
  return 'none';
}

export function lattePointsToNext(
  content: LatteContent,
  totalScore: number,
): { tier: MedalTier; remaining: number } | null {
  const m = content.medals;
  if (!m) return null;
  if (totalScore < m.bronze) return { tier: 'bronze', remaining: m.bronze - totalScore };
  if (totalScore < m.silver) return { tier: 'silver', remaining: m.silver - totalScore };
  if (totalScore < m.gold) return { tier: 'gold', remaining: m.gold - totalScore };
  return null;
}

/** 라운드가 낸 디자인/허용치의 결정론 해시(동일 시드 → 동일 해시 셀프테스트용). */
export function hashLatte(round: LatteRound): number {
  let h = 0x811c9dc5 >>> 0;
  const push = (v: number) => {
    h ^= v >>> 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  push(round.sampleCount);
  push(round.designIds.length);
  for (const id of round.designIds) push(id + 1);
  push(Math.round(round.tolerance * 1000));
  push(Math.round(round.minCoverage * 1000));
  return h >>> 0;
}
