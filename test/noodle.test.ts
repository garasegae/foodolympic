import { describe, it, expect } from 'vitest';
import {
  validateNoodleContent,
  makeNoodleRound,
  resolveNoodle,
  simulateRound,
  noodleMedal,
  noodlePointsToNext,
  noodleModsFromStats,
  hashNoodle,
  NEUTRAL_NOODLE_MODS,
  type NoodleContent,
  type NoodleRound,
} from '../src/engine/noodle';
import rawNoodle from '../src/content/noodle-stretch.json';

const content: NoodleContent = validateNoodleContent(rawNoodle);

/** 모든 가닥을 목표 길이에 정확히 맞춘 pulls. */
function perfectPulls(round: NoodleRound): number[] {
  return Array.from({ length: round.strands }, () => round.target);
}

describe('noodle content/schema', () => {
  it('content가 스키마를 통과한다', () => {
    expect(content.rounds.tiers.length).toBe(content.rounds.count);
    expect(content.scoring.tolBand).toBeGreaterThan(0);
  });
});

describe('makeNoodleRound 결정론', () => {
  it('동일 시드 → 동일 해시·목표·한계', () => {
    const a = makeNoodleRound(content, 321, 0);
    const b = makeNoodleRound(content, 321, 0);
    expect(hashNoodle(a)).toBe(hashNoodle(b));
    expect(a.target).toBe(b.target);
    expect(a.breakpoint).toBe(b.breakpoint);
  });
  it('breakpoint = target + safeMargin, 라운드 오르면 여유 축소', () => {
    const r0 = makeNoodleRound(content, 1, 0);
    const r4 = makeNoodleRound(content, 1, 4);
    expect(r0.breakpoint).toBeGreaterThan(r0.target);
    const m0 = r0.breakpoint - r0.target;
    const m4 = r4.breakpoint - r4.target;
    expect(m4).toBeLessThan(m0);
    expect(r4.strands).toBeGreaterThan(r0.strands);
  });
  it('다른 시드 → 목표 달라짐', () => {
    expect(makeNoodleRound(content, 1, 0).target).not.toBe(makeNoodleRound(content, 2, 0).target);
  });
});

describe('resolveNoodle 판정', () => {
  it('전 가닥 목표 적중 → 퍼펙트·균일성 보너스', () => {
    const round = makeNoodleRound(content, 7, 2);
    const res = resolveNoodle(content, round, perfectPulls(round));
    expect(res.broken).toBe(0);
    expect(res.completed).toBe(round.strands);
    expect(res.evenness).toBeGreaterThan(0.99);
    expect(res.perfect).toBe(true);
    expect(res.score).toBeGreaterThan(content.scoring.base * round.strands);
  });

  it('한계선 초과 = 끊김(0점, 부분점 없음)', () => {
    const round = makeNoodleRound(content, 7, 2);
    const over = Array.from({ length: round.strands }, () => round.breakpoint + 0.05);
    const res = resolveNoodle(content, round, over);
    expect(res.broken).toBe(round.strands);
    expect(res.score).toBe(0);
    expect(res.strands.every((s) => s.outcome === 'broken')).toBe(true);
  });

  it('모자라게 당기면 저점(끊김 아님)', () => {
    const round = makeNoodleRound(content, 7, 2);
    const shortPulls = Array.from({ length: round.strands }, () => Math.max(0, round.target - round.tolBand * 0.6));
    const res = resolveNoodle(content, round, shortPulls);
    expect(res.broken).toBe(0);
    expect(res.perfect).toBe(false);
    expect(res.score).toBeGreaterThan(0);
    expect(res.score).toBeLessThan(resolveNoodle(content, round, perfectPulls(round)).score);
  });

  it('길이 편차가 크면 균일성 보너스 감소', () => {
    const round = makeNoodleRound(content, 7, 4);
    const even = perfectPulls(round);
    const uneven = even.map((t, i) => (i % 2 === 0 ? Math.max(0, t - round.tolBand * 0.4) : Math.min(round.breakpoint, t + round.tolBand * 0.4)));
    const rEven = resolveNoodle(content, round, even);
    const rUneven = resolveNoodle(content, round, uneven);
    expect(rUneven.evenness).toBeLessThan(rEven.evenness);
    expect(rUneven.score).toBeLessThan(rEven.score);
  });

  it('안 당긴 가닥 = empty(0점)', () => {
    const round = makeNoodleRound(content, 7, 2);
    const res = resolveNoodle(content, round, []);
    expect(res.completed).toBe(0);
    expect(res.score).toBe(0);
    expect(res.strands.every((s) => s.outcome === 'empty')).toBe(true);
  });
});

describe('simulateRound 결정론', () => {
  it('동일 시드·입력 → run1==run2', () => {
    const round = makeNoodleRound(content, 88, 3);
    const pulls = perfectPulls(round);
    const r1 = simulateRound(content, 88, 3, pulls);
    const r2 = simulateRound(content, 88, 3, pulls);
    expect(r1.score).toBe(r2.score);
    expect(r1.perfect).toBe(r2.perfect);
    expect(hashNoodle(r1.round)).toBe(hashNoodle(r2.round));
  });
});

describe('메달/점수컷', () => {
  it('5라운드 완벽 합이 금컷 이상', () => {
    let total = 0;
    for (let i = 0; i < content.rounds.count; i++) {
      const round = makeNoodleRound(content, 9, i);
      total += resolveNoodle(content, round, perfectPulls(round)).score;
    }
    const m = content.medals!;
    expect(total).toBeGreaterThanOrEqual(m.gold);
    expect(noodleMedal(content, total)).toBe('gold');
  });
  it('메달 경계', () => {
    const m = content.medals!;
    expect(noodleMedal(content, m.gold)).toBe('gold');
    expect(noodleMedal(content, m.silver)).toBe('silver');
    expect(noodleMedal(content, m.bronze)).toBe('bronze');
    expect(noodleMedal(content, m.bronze - 1)).toBe('none');
  });
  it('pointsToNext', () => {
    const m = content.medals!;
    expect(noodlePointsToNext(content, 0)).toEqual({ tier: 'bronze', remaining: m.bronze });
    expect(noodlePointsToNext(content, m.gold)).toBeNull();
  });
});

describe('캐릭터 스탯 무영향(D-029)', () => {
  it('스탯을 바꿔도 mods=NEUTRAL, 동일 점수', () => {
    const round = makeNoodleRound(content, 3, 1);
    const pulls = perfectPulls(round);
    const weak = noodleModsFromStats({ power: 0, precision: 0, stability: 0 }, content);
    const strong = noodleModsFromStats({ power: 1, precision: 1, stability: 1 }, content);
    expect(weak).toEqual(NEUTRAL_NOODLE_MODS);
    expect(strong).toEqual(NEUTRAL_NOODLE_MODS);
    expect(resolveNoodle(content, round, pulls, weak).score).toBe(resolveNoodle(content, round, pulls, strong).score);
  });
});
