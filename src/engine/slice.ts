import { z } from 'zod';
import { makeRng } from './rng';

/**
 * 재료 썰기(Airborne Slice) — 결정론 엔진.
 *
 * 코어 축: "좌우에서 포물선으로 날아오는 재료를 공중에서 스와이프로 가른다"(프루트닌자 계열).
 *  - 초밥(조준/궤적)·버거(균형)·음료(멈춤)·리듬(박자)과 다른 다섯 번째 축: 동체시력 + 연속 처리.
 *  - 재료(produce)는 가르면 득점, 연속으로 가르면 콤보. 한 번의 스와이프로 여럿 가르면 멀티컷 보너스.
 *  - 하자(hazard, 폭탄/상한 것)는 가르면 감점 + 콤보 리셋 — 긋지 말고 피해야 한다.
 *  - 재료를 못 긋고 떨어뜨리면(miss) 콤보만 끊긴다(감점은 content가 정함, 기본 0 — 캐주얼).
 *
 * 설계 원칙(CLAUDE.md 절대 금지선 준수):
 *  - 스폰 스케줄(언제·어느 쪽·무엇·궤적)은 전부 시드 RNG(xorshift32)의 순수 함수 → 동일 시드 동일 스케줄.
 *  - 각 객체의 비행은 결정론 포물선(시간 tau의 순수 함수). Date.now() 금지.
 *  - 썰기 판정은 (스와이프 선분 × 객체 위치/반경)의 순수 기하 함수(segHitsCircle) — 씬/테스트/봇 공유.
 *  - 렌더는 상태를 바꾸지 않음(sim/render 분리). 텍스트/밸런스/수치는 전부 content JSON(SSOT).
 *
 * 좌표는 월드 픽셀. 시간은 초. apexX 비율은 월드 폭 분수(0..1).
 */

export const SliceContentSchema = z.object({
  world: z.object({ width: z.number().positive(), height: z.number().positive() }),
  physics: z.object({
    gravity: z.number().positive(), // px/s^2 (아래 방향 +)
    spawnMargin: z.number().nonnegative(), // 화면 바깥 가로 여유(발사점)
    spawnY: z.number().positive(), // 발사/복귀 y(화면 하단 근처)
    radius: z.number().positive(), // 기본 썰기 히트 반경(px)
    objectWidth: z.number().positive(), // 날아가는 재료 표시 폭(px)
    apexXMin: z.number().min(0).max(1), // 정점 x 하한(폭 분수)
    apexXMax: z.number().min(0).max(1), // 정점 x 상한(폭 분수)
  }),
  scoring: z.object({
    base: z.number().nonnegative(),
    comboStep: z.number().nonnegative(),
    comboMax: z.number().nonnegative(),
    multiCutBonus: z.number().nonnegative(), // 한 스와이프로 여럿 가를 때 추가(1개 초과분당)
    hazardPenalty: z.number().nonnegative(),
    missPenalty: z.number().nonnegative(),
  }),
  statMods: z
    .object({
      radiusSpan: z.number().nonnegative(), // 정밀 → 히트 반경 ±
      hazardGraceSpan: z.number().nonnegative(), // 안정 → 하자 감점 경감 ±
      scoreMultSpan: z.number().nonnegative(), // 파워 → 점수 배수 ±
    })
    .optional(),
  medals: z.object({ gold: z.number(), silver: z.number(), bronze: z.number() }).optional(),
  rounds: z.object({
    count: z.number().int().positive(),
    tiers: z
      .array(
        z.object({
          produce: z.number().int().positive(), // 이 라운드 재료 수
          hazards: z.number().int().nonnegative(), // 이 라운드 하자 수
          airtime: z.number().positive(), // 체공 시간(초) — 작을수록 낮고 빠름
          interval: z.number().positive(), // 스폰 간격(초)
          jitter: z.number().min(0).max(1), // 간격 흔들림(±비율)
          salvoChance: z.number().min(0).max(1), // 다음 객체와 동시 투입될 확률(연타)
        }),
      )
      .min(1),
  }),
});

export type SliceContent = z.infer<typeof SliceContentSchema>;

export function validateSliceContent(raw: unknown): SliceContent {
  return SliceContentSchema.parse(raw);
}

export type ObjKind = 'produce' | 'hazard';

/** 날아오는 한 객체(시드로 결정). 렌더/판정이 공유하는 비행 파라미터. */
export interface SliceSpawn {
  id: number;
  kind: ObjKind;
  produceIndex: number; // 몇 번째 재료인가(아트 선택용). 하자는 0.
  side: -1 | 1; // -1 좌측에서, +1 우측에서 투입
  t0: number; // 라운드 시작 후 등장 시각(초)
  x0: number;
  y0: number;
  vx: number;
  vy: number; // 초기 속도(px/s)
  airtime: number; // 체공 시간(초)
  spin: number; // 렌더 전용 회전 속도(rad/s)
}

export interface SliceRound {
  index: number;
  spawns: SliceSpawn[];
  gravity: number;
  duration: number; // 마지막 객체가 사라질 때까지(초)
}

/** 캐릭터 능력치가 바꾸는 플레이 보정값. */
export interface SliceMods {
  radius: number; // 히트 반경 가산(px) — 정밀
  hazardGrace: number; // 하자 감점 경감 비율(0..) — 안정
  scoreMult: number; // 점수 배수 — 파워
}

export const NEUTRAL_SLICE_MODS: SliceMods = { radius: 0, hazardGrace: 0, scoreMult: 1 };

/** 선수 능력치(0..1, 0.5=중립). */
export interface AthleteStats {
  power: number;
  precision: number;
  stability: number;
}

/**
 * 선수 스탯 → 썰기 보정값(순수). 0.5 기준 트레이드오프(다섯 종목 동일 철학).
 *  - 정밀 precision → 히트 반경(radius) ±  (동체시력/손끝)
 *  - 안정 stability → 하자 감점 경감(hazardGrace) ±  (침착하게 하자를 피함)
 *  - 파워 power      → 점수 배수(scoreMult) ±
 */
export function sliceModsFromStats(stats: AthleteStats, content: SliceContent): SliceMods {
  const m = content.statMods;
  if (!m) return NEUTRAL_SLICE_MODS;
  return {
    radius: (stats.precision - 0.5) * m.radiusSpan,
    hazardGrace: (stats.stability - 0.5) * m.hazardGraceSpan,
    scoreMult: 1 + (stats.power - 0.5) * m.scoreMultSpan,
  };
}

const GOLDEN = 2654435761;

/** 라운드별 독립 시드 분기(다른 종목 엔진과 동일 패턴). */
function roundSeed(seed: number, roundIndex: number): number {
  return (seed ^ Math.imul(roundIndex + 1, GOLDEN)) >>> 0;
}

/**
 * 한 라운드의 스폰 스케줄을 시드로 생성(순수).
 * 재료/하자를 섞되 첫 객체는 항상 재료(학습), 각 객체는 좌우 중 하나에서 포물선으로 투입.
 */
export function makeSliceRound(content: SliceContent, seed: number, roundIndex: number): SliceRound {
  const tiers = content.rounds.tiers;
  const tier = tiers[Math.min(roundIndex, tiers.length - 1)];
  const rng = makeRng(roundSeed(seed, roundIndex));
  const P = content.physics;
  const g = P.gravity;

  // 종류 배열 → 결정론 셔플(Fisher–Yates). 첫 객체가 하자면 첫 재료와 교환.
  const kinds: ObjKind[] = [];
  for (let i = 0; i < tier.produce; i++) kinds.push('produce');
  for (let i = 0; i < tier.hazards; i++) kinds.push('hazard');
  for (let i = kinds.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const tmp = kinds[i];
    kinds[i] = kinds[j];
    kinds[j] = tmp;
  }
  if (kinds[0] === 'hazard') {
    const p = kinds.indexOf('produce');
    if (p > 0) {
      kinds[0] = 'produce';
      kinds[p] = 'hazard';
    }
  }

  const spawns: SliceSpawn[] = [];
  const apexT = tier.airtime / 2;
  const vy = -g * apexT; // 정점에서 vy=0 이 되도록
  let t = 0.6; // 첫 등장 지연
  let produceSeen = 0;
  let prevSide: -1 | 1 = rng.next() < 0.5 ? -1 : 1;

  for (let i = 0; i < kinds.length; i++) {
    const kind = kinds[i];
    const side: -1 | 1 = prevSide === -1 ? 1 : prevSide === 1 && rng.next() < 0.6 ? -1 : (rng.next() < 0.5 ? -1 : 1);
    prevSide = side;
    const x0 = side < 0 ? -P.spawnMargin : content.world.width + P.spawnMargin;
    const apexX = content.world.width * (P.apexXMin + rng.next() * (P.apexXMax - P.apexXMin));
    const vx = (apexX - x0) / apexT;
    const spin = (rng.next() * 2 - 1) * 3.2;
    const produceIndex = kind === 'produce' ? produceSeen : 0;
    if (kind === 'produce') produceSeen += 1;

    spawns.push({ id: i, kind, produceIndex, side, t0: t, x0, y0: P.spawnY, vx, vy, airtime: tier.airtime, spin });

    // 다음 등장 시각: 간격±지터. 가끔 다음 객체를 동시 투입(연타 — 멀티컷 유도).
    const salvo = i + 1 < kinds.length && rng.next() < tier.salvoChance;
    if (salvo) {
      // 다음 객체는 같은 t0(동시). 반대쪽에서 오도록 prevSide를 반대로 둔다.
      prevSide = (side * -1) as -1 | 1;
      continue;
    }
    const step = tier.interval * (1 + (rng.next() * 2 - 1) * tier.jitter);
    t += Math.max(0.2, step);
  }

  let duration = 0;
  for (const s of spawns) duration = Math.max(duration, s.t0 + s.airtime);
  return { index: roundIndex, spawns, gravity: g, duration: duration + 0.4 };
}

/** 객체의 시각 tau(초, 등장 후 경과)에서의 월드 위치(순수). */
export function objectPos(sp: SliceSpawn, tau: number, gravity: number): { x: number; y: number } {
  return { x: sp.x0 + sp.vx * tau, y: sp.y0 + sp.vy * tau + 0.5 * gravity * tau * tau };
}

/** 선분 AB와 원(center, r)의 교차(순수). 스와이프 한 조각이 객체를 지났는가. */
export function segHitsCircle(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  r: number,
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((cx - ax) * dx + (cy - ay) * dy) / len2 : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const px = ax + t * dx;
  const py = ay + t * dy;
  const ex = cx - px;
  const ey = cy - py;
  return ex * ex + ey * ey <= r * r;
}

/** 재료 한 번 썰기의 점수(순수). combo는 이번 것 포함 1-기반 체인 길이. */
export function produceScore(
  content: SliceContent,
  combo: number,
  multiCut: number,
  mods: SliceMods = NEUTRAL_SLICE_MODS,
): number {
  const s = content.scoring;
  const comboBonus = Math.min(s.comboMax, Math.max(0, combo - 1) * s.comboStep);
  const multi = s.multiCutBonus * Math.max(0, multiCut - 1);
  return Math.round((s.base + comboBonus + multi) * mods.scoreMult);
}

/** 하자를 가른 감점(순수, 양수). 안정(hazardGrace)이 감점을 줄인다. */
export function hazardPenalty(content: SliceContent, mods: SliceMods = NEUTRAL_SLICE_MODS): number {
  const grace = Math.min(0.9, Math.max(-0.9, mods.hazardGrace));
  return Math.round(content.scoring.hazardPenalty * (1 - grace));
}

/** 객체별 플레이어 행동. actions[i] ↔ round.spawns[i]. */
export interface SliceAction {
  sliced: boolean;
  multiCut?: number; // 이 객체가 포함된 스와이프가 동시에 가른 객체 수(기본 1)
}

export interface RoundOutcome {
  round: SliceRound;
  score: number;
  sliced: number; // 가른 재료 수
  missed: number; // 놓친 재료 수
  hazardsHit: number; // 잘못 가른 하자 수
  hazardsDodged: number; // 잘 피한 하자 수
  maxCombo: number;
}

export interface SimOptions {
  mods?: SliceMods;
}

/**
 * 한 라운드를 "객체별 행동열"로 결정론 시뮬레이션(순수).
 * 씬이 실시간으로 쓰는 것과 동일한 점수 규칙을 스폰 순서로 접어 셀프테스트/봇/천장 계산에 쓴다.
 *  - 재료 가름: 콤보++, 점수+. 놓침: 콤보 리셋(+missPenalty 감점).
 *  - 하자 가름: 콤보 리셋 + 감점. 하자 피함: 무사(가점 없음, 감점 없음).
 */
export function simulateRound(
  content: SliceContent,
  seed: number,
  roundIndex: number,
  actions: SliceAction[],
  opts: SimOptions = {},
): RoundOutcome {
  const mods = opts.mods ?? NEUTRAL_SLICE_MODS;
  const round = makeSliceRound(content, seed, roundIndex);
  let score = 0;
  let combo = 0;
  let sliced = 0;
  let missed = 0;
  let hazardsHit = 0;
  let hazardsDodged = 0;
  let maxCombo = 0;

  for (let i = 0; i < round.spawns.length; i++) {
    const sp = round.spawns[i];
    const a = actions[i] ?? { sliced: false };
    if (sp.kind === 'produce') {
      if (a.sliced) {
        combo += 1;
        sliced += 1;
        score += produceScore(content, combo, a.multiCut ?? 1, mods);
        if (combo > maxCombo) maxCombo = combo;
      } else {
        combo = 0;
        missed += 1;
        score -= Math.round(content.scoring.missPenalty);
      }
    } else {
      if (a.sliced) {
        combo = 0;
        hazardsHit += 1;
        score -= hazardPenalty(content, mods);
      } else {
        hazardsDodged += 1;
      }
    }
  }

  return { round, score: Math.max(0, score), sliced, missed, hazardsHit, hazardsDodged, maxCombo };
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
