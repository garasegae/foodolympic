import { describe, it, expect } from 'vitest';
import rawContent from '../src/content/pour-fill.json';
import {
  validatePourContent,
  makePourRound,
  resolvePour,
  pourFillAt,
  pourHoldTimeFor,
  simulateRound,
  pourMedal,
  pourPointsToNext,
  pourModsFromStats,
  NEUTRAL_POUR_MODS,
  type PourContent,
} from '../src/engine/pour';

const content: PourContent = validatePourContent(rawContent);

/** 결과를 단일 정수 해시(FNV-1a 변형)로 접는다. */
function hashNumbers(nums: number[]): number {
  let h = 0x811c9dc5;
  for (const n of nums) {
    const q = Math.round(n * 1000) | 0;
    h ^= q & 0xffffffff;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function outcomeHash(seed: number, holdTimes: number[][]): number {
  const flat: number[] = [];
  for (let r = 0; r < holdTimes.length; r++) {
    const o = simulateRound(content, seed, r, holdTimes[r]);
    flat.push(o.score, o.perfects, o.overflows, o.maxCombo, o.results.length);
    for (const res of o.results) flat.push(res.fill, res.target, res.overflow ? 1 : 0);
  }
  return hashNumbers(flat);
}

// 고정 입력 스크립트(라운드 5개 × 각 5잔). 의도적으로 불규칙한 보유 시간.
const SCRIPT: number[][] = Array.from({ length: content.rounds.count }, (_, r) =>
  Array.from({ length: content.rounds.glassesPerRound }, (_, i) => 0.6 + i * 0.23 + r * 0.04),
);

/** 라운드의 glassIndex 잔을 정확히 목표선까지 채우는 보유 시간(순수 역산 — 가변 유속 반영). */
function perfectHold(seed: number, ri: number, gi: number): number {
  const round = makePourRound(content, seed, ri);
  return pourHoldTimeFor(round, round.targets[gi]);
}

describe('pour-fill content', () => {
  it('스키마를 통과한다', () => {
    expect(content.rounds.tiers.length).toBeGreaterThanOrEqual(1);
    expect(content.rounds.count).toBeGreaterThan(0);
    expect(content.medals).toBeDefined();
  });

  it('금메달컷은 전-퍼펙트 천장보다 낮다(도달 가능해야 한다)', () => {
    // 모든 잔을 목표선 정확히 맞춘 이상적 플레이의 총점을 결정론으로 계산.
    let ceiling = 0;
    for (let r = 0; r < content.rounds.count; r++) {
      const round = makePourRound(content, 2024, r);
      const times = round.targets.map((tg) => pourHoldTimeFor(round, tg));
      ceiling += simulateRound(content, 2024, r, times).score;
    }
    expect(content.medals!.gold).toBeLessThan(ceiling);
    expect(content.medals!.bronze).toBeLessThan(content.medals!.silver);
    expect(content.medals!.silver).toBeLessThan(content.medals!.gold);
  });

  it('모든 tier의 목표선+넘침관용이 1.0 근방을 넘지 않는다(잔 밖 과도 설정 방지)', () => {
    for (const t of content.rounds.tiers) {
      expect(t.targetMax + content.glass.overflowMargin).toBeLessThanOrEqual(1.02);
      expect(t.targetMin).toBeLessThan(t.targetMax);
    }
  });
});

describe('결정론', () => {
  it('같은 시드·입력 → 같은 해시 (run1 == run2)', () => {
    expect(outcomeHash(12345, SCRIPT)).toBe(outcomeHash(12345, SCRIPT));
  });

  it('다른 시드 → 다른 결과(목표선 분기)', () => {
    expect(outcomeHash(12345, SCRIPT)).not.toBe(outcomeHash(67890, SCRIPT));
  });

  it('makePourRound는 시드의 순수 함수 — 같은 목표선 배열', () => {
    const a = makePourRound(content, 999, 2);
    const b = makePourRound(content, 999, 2);
    expect(a.targets).toEqual(b.targets);
  });

  it('목표선은 tier 범위 안에서 생성된다', () => {
    for (let r = 0; r < content.rounds.count; r++) {
      const tier = content.rounds.tiers[Math.min(r, content.rounds.tiers.length - 1)];
      const round = makePourRound(content, 42, r);
      expect(round.targets.length).toBe(content.rounds.glassesPerRound);
      for (const tg of round.targets) {
        expect(tg).toBeGreaterThanOrEqual(tier.targetMin);
        expect(tg).toBeLessThanOrEqual(tier.targetMax);
      }
    }
  });
});

describe('따르기 판정(resolvePour)', () => {
  const round = makePourRound(content, 1, 0);

  it('목표선에 정확히 멈추면 퍼펙트 — 넘침 아님', () => {
    const t = perfectHold(1, 0, 0);
    const r = resolvePour(content, round, 0, t, 0);
    expect(r.perfect).toBe(true);
    expect(r.overflow).toBe(false);
    expect(Math.abs(r.offset)).toBeLessThanOrEqual(content.perfectEps + 1e-9);
    expect(r.score).toBeGreaterThan(0);
  });

  it('모자라게 멈추면 넘침 아님, 점수는 낮다(정확도 비례)', () => {
    const tPerfect = perfectHold(1, 0, 0);
    const tShort = tPerfect * 0.6;
    const perfect = resolvePour(content, round, 0, tPerfect, 0);
    const short = resolvePour(content, round, 0, tShort, 0);
    expect(short.overflow).toBe(false);
    expect(short.offset).toBeLessThan(0); // 모자람
    expect(short.score).toBeLessThan(perfect.score);
    expect(short.score).toBeGreaterThan(0);
  });

  it('목표선+관용을 넘기면 넘침 → 0점', () => {
    const target = round.targets[0];
    // fill 이 target + overflowMargin 을 확실히 초과하도록(가변 유속이면 역함수로 시각 산출).
    const tOver = pourHoldTimeFor(round, target + content.glass.overflowMargin + 0.05);
    const r = resolvePour(content, round, 0, tOver, 0);
    expect(r.overflow).toBe(true);
    expect(r.score).toBe(0);
    expect(r.perfect).toBe(false);
  });

  it('목표선 바로 위 관용 안쪽은 아직 안 넘친다', () => {
    const target = round.targets[0];
    const tEdge = pourHoldTimeFor(round, target + content.glass.overflowMargin * 0.5);
    const r = resolvePour(content, round, 0, tEdge, 0);
    expect(r.overflow).toBe(false);
    expect(r.offset).toBeGreaterThan(0); // 목표선 초과지만 잔 안
  });
});

describe('캐릭터 보정(PourMods)', () => {
  const round = makePourRound(content, 7, 0);

  it('precision(perfectEps 가산)은 퍼펙트 창을 넓힌다', () => {
    const target = round.targets[0];
    const tJustOver = pourHoldTimeFor(round, target + content.perfectEps + 0.01);
    expect(resolvePour(content, round, 0, tJustOver, 0, NEUTRAL_POUR_MODS).perfect).toBe(false);
    expect(
      resolvePour(content, round, 0, tJustOver, 0, { perfectEps: 0.03, grace: 0, scoreMult: 1 })
        .perfect,
    ).toBe(true);
  });

  it('stability(grace)는 넘침을 관용한다', () => {
    const target = round.targets[0];
    const tOver = pourHoldTimeFor(round, target + content.glass.overflowMargin + 0.02);
    expect(resolvePour(content, round, 0, tOver, 0, NEUTRAL_POUR_MODS).overflow).toBe(true);
    expect(
      resolvePour(content, round, 0, tOver, 0, { perfectEps: 0, grace: 0.05, scoreMult: 1 })
        .overflow,
    ).toBe(false);
  });

  it('scoreMult는 점수를 비례 증가(퍼펙트 기준)', () => {
    const t = perfectHold(7, 0, 0);
    const a = resolvePour(content, round, 0, t, 0, NEUTRAL_POUR_MODS);
    const b = resolvePour(content, round, 0, t, 0, { perfectEps: 0, grace: 0, scoreMult: 2 });
    expect(b.score).toBe(Math.round(a.score * 2));
  });
});

describe('선수 스탯 보정(pourModsFromStats)', () => {
  it('밸런스(0.5/0.5/0.5)는 중립', () => {
    const m = pourModsFromStats({ power: 0.5, precision: 0.5, stability: 0.5 }, content);
    expect(m.perfectEps).toBeCloseTo(0);
    expect(m.grace).toBeCloseTo(0);
    expect(m.scoreMult).toBeCloseTo(1);
  });

  it('정밀↑ → 퍼펙트 창 확대 / 파워↑ → 점수 배수↑ / 안정↓ → 관용↓', () => {
    const tech = pourModsFromStats({ power: 0.35, precision: 0.85, stability: 0.3 }, content);
    expect(tech.perfectEps).toBeGreaterThan(0);
    expect(tech.scoreMult).toBeLessThan(1);
    expect(tech.grace).toBeLessThan(0);

    const powerType = pourModsFromStats({ power: 0.85, precision: 0.4, stability: 0.25 }, content);
    expect(powerType.scoreMult).toBeGreaterThan(1);
  });

  it('statMods가 없으면 중립', () => {
    const bare = { ...content, statMods: undefined };
    expect(pourModsFromStats({ power: 1, precision: 1, stability: 0 }, bare)).toBe(
      NEUTRAL_POUR_MODS,
    );
  });
});

describe('라운드 시뮬레이션(simulateRound)', () => {
  it('넘쳐도 라운드는 끝나지 않고 다음 잔으로 간다(잔 독립)', () => {
    const seed = 5;
    const ri = 2;
    const round = makePourRound(content, seed, ri);
    const times = round.targets.map((tg, i) =>
      // 두 번째 잔만 일부러 넘치게.
      pourHoldTimeFor(round, i === 1 ? tg + content.glass.overflowMargin + 0.1 : tg),
    );
    const o = simulateRound(content, seed, ri, times);
    expect(o.results.length).toBe(round.targets.length); // 끝까지 처리
    expect(o.overflows).toBe(1);
    expect(o.results[1].overflow).toBe(true);
    expect(o.results[1].score).toBe(0);
  });

  it('모두 퍼펙트면 콤보가 쌓이고 넘침 0', () => {
    const seed = 5;
    const ri = 0;
    const round = makePourRound(content, seed, ri);
    const times = round.targets.map((tg) => pourHoldTimeFor(round, tg));
    const o = simulateRound(content, seed, ri, times);
    expect(o.overflows).toBe(0);
    expect(o.perfects).toBe(round.targets.length);
    expect(o.maxCombo).toBe(round.targets.length);
  });

  it('넘침은 콤보를 리셋한다', () => {
    const seed = 9;
    const ri = 1;
    const round = makePourRound(content, seed, ri);
    const times = round.targets.map((tg, i) =>
      pourHoldTimeFor(round, i === 2 ? tg + content.glass.overflowMargin + 0.1 : tg),
    );
    const o = simulateRound(content, seed, ri, times);
    // 0,1 퍼펙트 → combo 2까지, 2에서 넘쳐 리셋, 3,4 퍼펙트 → maxCombo는 2 유지.
    expect(o.maxCombo).toBe(2);
  });
});

describe('가변 유속(rateProfile)', () => {
  it('프로파일 있는 tier만 round.profile 을 가진다(하위호환)', () => {
    expect(makePourRound(content, 1, 0).profile).toBeUndefined(); // R1 상수
    expect(makePourRound(content, 1, 2).profile).toBeDefined();   // R3 가변
    const p = makePourRound(content, 1, 4).profile!;              // R5
    expect(p[p.length - 1].hiFill).toBe(Infinity);               // 마지막 구간은 상한 없음
  });

  it('pourFillAt ↔ pourHoldTimeFor 왕복 일치(프로파일 라운드)', () => {
    const round = makePourRound(content, 7, 4);
    for (const f of [0.1, 0.3, 0.5, 0.62, 0.8, 0.93]) {
      const t = pourHoldTimeFor(round, f);
      expect(pourFillAt(round, t)).toBeCloseTo(f, 9);
    }
  });

  it('pourFillAt 은 보유 시간에 단조 증가', () => {
    const round = makePourRound(content, 3, 3);
    let prev = -1;
    for (let t = 0; t <= 2; t += 0.05) {
      const f = pourFillAt(round, t);
      expect(f).toBeGreaterThanOrEqual(prev);
      prev = f;
    }
  });

  it('프로파일 라운드는 비선형(구간마다 속도가 다르다)', () => {
    const round = makePourRound(content, 3, 4);
    const f1 = pourFillAt(round, 0.3);
    const f2 = pourFillAt(round, 0.6);
    // 선형이라면 f2 == 2*f1. 가변 유속이면 어긋난다.
    expect(Math.abs(f2 - 2 * f1)).toBeGreaterThan(1e-6);
  });

  it('resolvePour 의 fill 은 pourFillAt 과 정확히 일치', () => {
    const round = makePourRound(content, 11, 3);
    for (const t of [0.2, 0.5, 0.9, 1.3]) {
      const r = resolvePour(content, round, 0, t, 0);
      expect(r.fill).toBeCloseTo(pourFillAt(round, t), 9);
    }
  });

  it('상수 라운드는 fill = pourRate × holdTime 유지(회귀 방지)', () => {
    const round = makePourRound(content, 1, 0);
    expect(pourFillAt(round, 1.234)).toBeCloseTo(round.pourRate * 1.234, 9);
  });
});

describe('메달', () => {
  it('구간을 올바르게 가른다', () => {
    const m = content.medals!;
    expect(pourMedal(content, m.gold)).toBe('gold');
    expect(pourMedal(content, m.silver)).toBe('silver');
    expect(pourMedal(content, m.bronze)).toBe('bronze');
    expect(pourMedal(content, m.bronze - 1)).toBe('none');
  });

  it('다음 메달까지 남은 점수', () => {
    const m = content.medals!;
    expect(pourPointsToNext(content, 0)).toEqual({ tier: 'bronze', remaining: m.bronze });
    expect(pourPointsToNext(content, m.gold)).toBeNull();
  });
});
