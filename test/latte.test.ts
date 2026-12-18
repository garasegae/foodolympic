import { describe, it, expect } from 'vitest';
import rawContent from '../src/content/latte-art.json';
import {
  validateLatteContent,
  resampleStroke,
  makeLatteRound,
  resolveDesign,
  simulateRound,
  latteMedal,
  lattePointsToNext,
  latteModsFromStats,
  hashLatte,
  designMaxScore,
  designGrade,
  NEUTRAL_LATTE_MODS,
  type LatteContent,
  type Vec,
} from '../src/engine/latte';

const content: LatteContent = validateLatteContent(rawContent);

/** 라운드가 낸 각 디자인을 "가이드 그대로" 그린 완벽 입력(= 각 디자인의 strokes 원본). */
function perfectInput(seed: number, roundIndex: number): Vec[][][] {
  const round = makeLatteRound(content, seed, roundIndex);
  return round.designIds.map((id) => content.designs[id].strokes.map((s) => s.map((p) => [p[0], p[1]] as Vec)));
}

function perfectCeiling(seed: number): number {
  let total = 0;
  for (let r = 0; r < content.rounds.count; r++) total += simulateRound(content, seed, r, perfectInput(seed, r)).score;
  return total;
}

describe('latte content', () => {
  it('스키마 통과 + 디자인/티어 수', () => {
    expect(content.designs.length).toBeGreaterThanOrEqual(6);
    expect(content.rounds.tiers.length).toBe(content.rounds.count);
    expect(content.sampleCount).toBeGreaterThanOrEqual(4);
  });
});

describe('resampleStroke (순수)', () => {
  it('길이 n, 끝점 보존', () => {
    const pts: Vec[] = [[0.1, 0.1], [0.5, 0.9], [0.9, 0.2]];
    const rs = resampleStroke(pts, 24);
    expect(rs.length).toBe(24);
    expect(rs[0][0]).toBeCloseTo(0.1, 6);
    expect(rs[0][1]).toBeCloseTo(0.1, 6);
    expect(rs[23][0]).toBeCloseTo(0.9, 6);
    expect(rs[23][1]).toBeCloseTo(0.2, 6);
  });
  it('퇴화(단일점)도 n개 복제', () => {
    const rs = resampleStroke([[0.3, 0.3]], 10);
    expect(rs.length).toBe(10);
    expect(rs.every((p) => p[0] === 0.3 && p[1] === 0.3)).toBe(true);
  });
});

describe('makeLatteRound 결정론', () => {
  it('동일 시드·라운드 → 동일 designIds·해시', () => {
    for (let r = 0; r < content.rounds.count; r++) {
      const a = makeLatteRound(content, 12345, r);
      const b = makeLatteRound(content, 12345, r);
      expect(a.designIds).toEqual(b.designIds);
      expect(hashLatte(a)).toBe(hashLatte(b));
    }
  });
  it('라운드별 디자인 수 = 티어 designs(팔레트 clamp)', () => {
    for (let r = 0; r < content.rounds.count; r++) {
      const tier = content.rounds.tiers[r];
      const round = makeLatteRound(content, 777, r);
      expect(round.designIds.length).toBe(Math.min(tier.designs, Math.min(tier.palette, content.designs.length)));
      expect(new Set(round.designIds).size).toBe(round.designIds.length); // 비복원
    }
  });
  it('시드가 다르면 선택이 달라질 수 있다(최소 한 라운드)', () => {
    let differs = false;
    for (let r = 0; r < content.rounds.count; r++) {
      if (JSON.stringify(makeLatteRound(content, 1, r).designIds) !== JSON.stringify(makeLatteRound(content, 2, r).designIds)) differs = true;
    }
    expect(differs).toBe(true);
  });
});

describe('resolveStroke/Design 판정', () => {
  it('가이드 그대로 그리면 퍼펙트·coverage≈1·meanDev≈0', () => {
    const round = makeLatteRound(content, 42, 0);
    const design = content.designs[round.designIds[0]];
    const res = resolveDesign(content, round, 0, design.strokes.map((s) => s.map((p) => [p[0], p[1]] as Vec)));
    expect(res.perfect).toBe(true);
    expect(res.score).toBeGreaterThan(0);
    for (const st of res.strokes) {
      expect(st.coverage).toBeCloseTo(1, 5);
      expect(st.meanDev).toBeLessThan(1e-9);
      expect(st.overshoot).toBeCloseTo(0, 5);
    }
  });
  it('방향을 뒤집어 그려도 동등(양방향 허용)', () => {
    const round = makeLatteRound(content, 42, 0);
    const design = content.designs[round.designIds[0]];
    const fwd = resolveDesign(content, round, 0, design.strokes.map((s) => s.map((p) => [p[0], p[1]] as Vec)));
    const rev = resolveDesign(content, round, 0, design.strokes.map((s) => [...s].reverse().map((p) => [p[0], p[1]] as Vec)));
    expect(rev.perfect).toBe(true);
    expect(rev.score).toBe(fwd.score);
  });
  it('크게 빗나가면 0점·퍼펙트 아님', () => {
    const round = makeLatteRound(content, 42, 0);
    const design = content.designs[round.designIds[0]];
    const off = design.strokes.map((s) => s.map((p) => [p[0] + 0.5, p[1] + 0.5] as Vec));
    const res = resolveDesign(content, round, 0, off);
    expect(res.perfect).toBe(false);
    expect(res.score).toBe(0);
  });
  it('안 그리면(빈 입력) 0점', () => {
    const round = makeLatteRound(content, 42, 0);
    const res = resolveDesign(content, round, 0, []);
    expect(res.score).toBe(0);
    expect(res.perfect).toBe(false);
  });
});

describe('simulateRound 결정론 (run1==run2)', () => {
  it('동일 시드·입력 → 동일 점수·해시', () => {
    const seed = 2026;
    for (let r = 0; r < content.rounds.count; r++) {
      const input = perfectInput(seed, r);
      const a = simulateRound(content, seed, r, input);
      const b = simulateRound(content, seed, r, input);
      expect(a.score).toBe(b.score);
      expect(hashLatte(a.round)).toBe(hashLatte(b.round));
      expect(a.perfects).toBe(b.perfects);
    }
  });
  it('완벽 플레이 천장이 금메달컷 이상(컷 도달 가능)', () => {
    const ceil = perfectCeiling(2026);
    expect(ceil).toBeGreaterThanOrEqual(content.medals!.gold);
  });
});

describe('메달/다음컷', () => {
  it('점수컷 경계', () => {
    expect(latteMedal(content, content.medals!.gold)).toBe('gold');
    expect(latteMedal(content, content.medals!.silver)).toBe('silver');
    expect(latteMedal(content, content.medals!.bronze)).toBe('bronze');
    expect(latteMedal(content, 0)).toBe('none');
  });
  it('다음 컷 남은 점수', () => {
    expect(lattePointsToNext(content, 0)?.tier).toBe('bronze');
    expect(lattePointsToNext(content, content.medals!.gold)).toBeNull();
  });
});

describe('캐릭터 스탯 무영향 (D-029)', () => {
  it('content에 statMods 없음 → 어떤 스탯이든 NEUTRAL·동일 점수', () => {
    expect(content.statMods).toBeUndefined();
    const weak = latteModsFromStats({ power: 0.1, precision: 0.1, stability: 0.1 }, content);
    const strong = latteModsFromStats({ power: 0.9, precision: 0.9, stability: 0.9 }, content);
    expect(weak).toEqual(NEUTRAL_LATTE_MODS);
    expect(strong).toEqual(NEUTRAL_LATTE_MODS);
    const seed = 55;
    const input = perfectInput(seed, 2);
    const base = simulateRound(content, seed, 2, input).score;
    const withWeak = simulateRound(content, seed, 2, input, { mods: weak }).score;
    const withStrong = simulateRound(content, seed, 2, input, { mods: strong }).score;
    expect(withWeak).toBe(base);
    expect(withStrong).toBe(base);
  });
});

describe('메뉴판 디자인 등급(designGrade/designMaxScore)', () => {
  it('designMaxScore = 획수 × (base + perfectBonus)', () => {
    const s = content.scoring;
    for (let i = 0; i < content.designs.length; i++) {
      const expected = content.designs[i].strokes.length * (s.base + s.perfectBonus);
      expect(designMaxScore(content, i)).toBe(expected);
    }
  });

  it('가이드 그대로 그리면(퍼펙트) 모든 디자인 gold', () => {
    const seed = 4242;
    for (let r = 0; r < content.rounds.count; r++) {
      const round = makeLatteRound(content, seed, r);
      round.designIds.forEach((id, slot) => {
        const strokes = content.designs[id].strokes.map((st) => st.map((p) => [p[0], p[1]] as Vec));
        const res = resolveDesign(content, round, slot, strokes, NEUTRAL_LATTE_MODS);
        expect(res.perfect).toBe(true);
        expect(designGrade(content, res)).toBe('gold');
      });
    }
  });

  it('안 그린 디자인(빈 입력)은 none', () => {
    const seed = 99;
    const round = makeLatteRound(content, seed, 0);
    const res = resolveDesign(content, round, 0, [], NEUTRAL_LATTE_MODS);
    expect(res.score).toBe(0);
    expect(designGrade(content, res)).toBe('none');
  });

  it('등급은 비율 컷을 단조 반영(gold⊇silver⊇bronze 경계)', () => {
    const g = content.menu!.grade;
    expect(g.gold).toBeGreaterThanOrEqual(g.silver);
    expect(g.silver).toBeGreaterThanOrEqual(g.bronze);
    // 합성 결과로 경계 확인: score=ratio×max (퍼펙트 아님)
    const max = designMaxScore(content, 0);
    const mk = (ratio: number) => ({ index: 0, designId: 0, strokes: [], perfect: false, score: Math.round(ratio * max) });
    expect(designGrade(content, mk(g.gold + 0.01))).toBe('gold');
    expect(designGrade(content, mk((g.gold + g.silver) / 2))).toBe('silver');
    expect(designGrade(content, mk((g.silver + g.bronze) / 2))).toBe('bronze');
    expect(designGrade(content, mk(g.bronze - 0.05))).toBe('none');
  });
});
