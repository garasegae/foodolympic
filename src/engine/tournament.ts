import { z } from 'zod';
import { makeRng } from './rng';
import type { MedalTier } from './medal';

// 대회 메타 엔진 — 전부 순수 함수, 결정론.
// 플레이어 성적과 라이벌 성적은 서로 참조하지 않는다(공정). Date.now() 없음.

const GOLDEN = 2654435761;

// 32비트 최종 믹서(강한 애벌런치). 작은 정수 시드도 고르게 퍼뜨린다.
export function mix32(x: number): number {
  let h = x >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}

// (seed, index) → 종목별 독립 시드. 믹서로 저비트 차이까지 퍼뜨린다.
export function eventSeed(seed: number, index: number): number {
  return mix32((seed ^ Math.imul(index + 1, GOLDEN)) >>> 0);
}

// 문자열 id → uint32 (결정론 FNV-1a). 라이벌마다 다른 시드 축을 주기 위함.
export function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const MedalPointsSchema = z.object({
  gold: z.number().nonnegative(),
  silver: z.number().nonnegative(),
  bronze: z.number().nonnegative(),
  none: z.number().nonnegative(),
});

export const TournamentConfigSchema = z
  .object({
    pool: z.array(z.string()).min(1), // 대회에 등장 가능한 전체 종목 풀(10종)
    count: z.number().int().positive(), // 한 대회에서 치르는 종목 수(풀에서 시드 발췌)
    medalPoints: MedalPointsSchema,
    rivalSim: z.object({
      skillWeight: z.number().min(0).max(1),
      cuts: z.object({
        gold: z.number().min(0).max(1),
        silver: z.number().min(0).max(1),
        bronze: z.number().min(0).max(1),
      }),
    }),
  })
  .refine((c) => c.count <= c.pool.length, { message: 'count는 pool 길이 이하여야 한다' });

export const RivalSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  skill: z.number().min(0).max(1),
});

export const RivalsConfigSchema = z.object({
  roster: z.array(RivalSchema).min(1),
});

export type TournamentConfig = z.infer<typeof TournamentConfigSchema>;
export type Rival = z.infer<typeof RivalSchema>;
export type RivalsConfig = z.infer<typeof RivalsConfigSchema>;

export function validateTournament(raw: unknown): TournamentConfig {
  return TournamentConfigSchema.parse(raw);
}
export function validateRivals(raw: unknown): RivalsConfig {
  return RivalsConfigSchema.parse(raw);
}

// 메달 → 포인트 (content SSOT).
export function medalPoints(cfg: TournamentConfig, medal: MedalTier): number {
  return cfg.medalPoints[medal];
}

// 한 종목에서 skill(0~1)과 시드로 라이벌 메달을 결정. 순수.
// v = roll*(1-w) + skill*w. 높을수록 좋은 메달. 플레이어 성적 참조 없음.
export function rivalMedalForEvent(cfg: TournamentConfig, skill: number, seed: number): MedalTier {
  const rng = makeRng(seed);
  const roll = rng.next();
  const w = cfg.rivalSim.skillWeight;
  const v = roll * (1 - w) + skill * w;
  const c = cfg.rivalSim.cuts;
  if (v >= c.gold) return 'gold';
  if (v >= c.silver) return 'silver';
  if (v >= c.bronze) return 'bronze';
  return 'none';
}

export interface RivalResult {
  id: string;
  name: string;
  kind: string;
  perEvent: MedalTier[];
  points: number;
}

// 대회 시드로 pool에서 count개 종목을 결정론 추출(부분 Fisher–Yates). 추출 순서를 유지해 대진 순서도 시드마다 달라진다.
// 오늘의 대회는 날짜 시드 → 전 세계 동일 발췌. 자유 대회는 시작 시 뽑은 시드로 동일 세트를 치른다.
export function selectEventOrder(cfg: TournamentConfig, seed: number): string[] {
  const pool = [...cfg.pool];
  const n = Math.min(cfg.count, pool.length);
  const rng = makeRng(mix32((seed ^ 0x9e3779b9) >>> 0));
  for (let i = 0; i < n; i++) {
    const j = i + rng.int(pool.length - i);
    const t = pool[i];
    pool[i] = pool[j];
    pool[j] = t;
  }
  return pool.slice(0, n);
}

// 라이벌 한 명의 대회 전체 성적(종목별 메달 + 합산 포인트). 결정론.
// 라이벌은 "어떤 종목인지"가 아니라 "몇 종목인지(count)"에만 의존 — 발췌가 바뀌어도 밸런스 불변.
export function simulateRival(cfg: TournamentConfig, rival: Rival, seed: number): RivalResult {
  const base = mix32((seed ^ hashId(rival.id)) >>> 0);
  const perEvent = Array.from({ length: cfg.count }, (_, i) => rivalMedalForEvent(cfg, rival.skill, eventSeed(base, i)));
  const points = perEvent.reduce((sum, m) => sum + medalPoints(cfg, m), 0);
  return { id: rival.id, name: rival.name, kind: rival.kind, perEvent, points };
}

export function simulateRivals(cfg: TournamentConfig, rivals: RivalsConfig, seed: number): RivalResult[] {
  return rivals.roster.map((r) => simulateRival(cfg, r, seed));
}

export interface StandingEntry {
  id: string;
  name: string;
  points: number;
  isPlayer: boolean;
}

export interface Standing extends StandingEntry {
  rank: number; // 1-based, 동점은 같은 순위
}

// 포인트 내림차순 정렬 + 결정론 타이브레이크(id 오름차순). 동점은 같은 rank.
// 플레이어도 동일 규칙으로 섞인다(공정).
export function rankStandings(entries: StandingEntry[]): Standing[] {
  const sorted = [...entries].sort((a, b) => (b.points - a.points) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  let lastPoints = Number.NaN;
  let lastRank = 0;
  return sorted.map((e, i) => {
    const rank = e.points === lastPoints ? lastRank : i + 1;
    lastPoints = e.points;
    lastRank = rank;
    return { ...e, rank };
  });
}

// 플레이어 성적 + 라이벌을 합쳐 순위표 생성. 플레이어 포인트는 이미 계산된 값을 받는다.
export function buildStandings(
  cfg: TournamentConfig,
  rivals: RivalsConfig,
  seed: number,
  player: { id: string; name: string; points: number },
): Standing[] {
  const entries: StandingEntry[] = simulateRivals(cfg, rivals, seed)
    .map((r) => ({ id: r.id, name: r.name, points: r.points, isPlayer: false }));
  entries.push({ id: player.id, name: player.name, points: player.points, isPlayer: true });
  return rankStandings(entries);
}

export const NEUTRAL_MEDALS: MedalTier[] = [];

// 대회 전체에서 가능한 최대 포인트(종목 수 × 금메달).
export function maxTournamentPoints(cfg: TournamentConfig): number {
  return cfg.count * cfg.medalPoints.gold;
}
