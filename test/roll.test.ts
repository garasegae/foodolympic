import { describe, it, expect } from 'vitest';
import {
  validateRollContent,
  cumulativeAngle,
  resampleAngles,
  makeRollRound,
  resolveRoll,
  simulateRound,
  rollMedal,
  rollPointsToNext,
  rollModsFromStats,
  hashRoll,
  NEUTRAL_ROLL_MODS,
  type RollContent,
  type Vec,
} from '../src/engine/roll';
import rawRoll from '../src/content/roll-up.json';

const content: RollContent = validateRollContent(rawRoll);

/** 목표 T바퀴를 완벽히 균일하게 도는 누적각 배열(샘플 n). */
function evenSpin(turns: number, n: number): number[] {
  const total = turns * Math.PI * 2;
  return Array.from({ length: n }, (_, i) => (total * i) / (n - 1));
}

describe('roll content/schema', () => {
  it('content가 스키마를 통과한다', () => {
    expect(content.rounds.tiers.length).toBeGreaterThan(0);
    expect(content.sampleCount).toBeGreaterThanOrEqual(4);
  });
});

describe('cumulativeAngle (순수)', () => {
  it('한 바퀴 원을 돌면 누적각이 약 ±2π', () => {
    const pts: Vec[] = [];
    for (let i = 0; i <= 64; i++) {
      const a = (Math.PI * 2 * i) / 64;
      pts.push([360 + Math.cos(a) * 200, 640 + Math.sin(a) * 200]);
    }
    const ang = cumulativeAngle(pts, [360, 640]);
    expect(Math.abs(ang[ang.length - 1])).toBeCloseTo(Math.PI * 2, 1);
  });

  it('두 바퀴면 누적각이 약 4π', () => {
    const pts: Vec[] = [];
    for (let i = 0; i <= 128; i++) {
      const a = (Math.PI * 2 * 2 * i) / 128;
      pts.push([360 + Math.cos(a) * 200, 640 + Math.sin(a) * 200]);
    }
    const ang = cumulativeAngle(pts, [360, 640]);
    expect(Math.abs(ang[ang.length - 1])).toBeCloseTo(Math.PI * 4, 1);
  });

  it('점 1개 이하는 길이 0/1 방어', () => {
    expect(cumulativeAngle([], [0, 0])).toEqual([]);
    expect(cumulativeAngle([[1, 1]], [0, 0])).toEqual([0]);
  });
});

describe('resampleAngles (순수)', () => {
  it('요청한 길이로, 끝점을 보존한다', () => {
    const r = resampleAngles([0, 1, 2, 3, 10], 9);
    expect(r.length).toBe(9);
    expect(r[0]).toBeCloseTo(0, 6);
    expect(r[8]).toBeCloseTo(10, 6);
  });
  it('퇴화 입력 방어', () => {
    expect(resampleAngles([], 4)).toEqual([0, 0, 0, 0]);
    expect(resampleAngles([5], 3)).toEqual([5, 5, 5]);
  });
});

describe('makeRollRound 결정론', () => {
  it('동일 시드 → 동일 파라미터·해시', () => {
    const a = makeRollRound(content, 777, 0);
    const b = makeRollRound(content, 777, 0);
    expect(hashRoll(a)).toBe(hashRoll(b));
    expect(a.targetTurns).toBe(b.targetTurns);
    expect(a.startAngle).toBe(b.startAngle);
  });
  it('라운드별 목표 회전수 상승', () => {
    const r0 = makeRollRound(content, 1, 0);
    const r4 = makeRollRound(content, 1, 4);
    expect(r4.targetTurns).toBeGreaterThan(r0.targetTurns);
  });
  it('다른 시드 → 코스메틱 시작각 달라짐(점수 무관)', () => {
    const a = makeRollRound(content, 1, 0);
    const b = makeRollRound(content, 2, 0);
    expect(a.startAngle).not.toBe(b.startAngle);
    expect(hashRoll(a)).toBe(hashRoll(b)); // 해시는 코스메틱 무관
  });
});

describe('resolveRoll 판정', () => {
  it('완벽 균일 스핀 = 완성·균일성≈1·퍼펙트', () => {
    const round = makeRollRound(content, 5, 0);
    const res = resolveRoll(content, round, evenSpin(round.targetTurns, content.sampleCount));
    expect(res.completed).toBe(true);
    expect(res.evenness).toBeGreaterThan(0.95);
    expect(res.bursts).toBe(0);
    expect(res.rewinds).toBe(0);
    expect(res.perfect).toBe(true);
    expect(res.score).toBeGreaterThan(content.scoring.base);
  });

  it('미완성(절반만 회전) = 부분점·미완성', () => {
    const round = makeRollRound(content, 5, 0);
    const res = resolveRoll(content, round, evenSpin(round.targetTurns / 2, content.sampleCount));
    expect(res.completed).toBe(false);
    expect(res.completion).toBeCloseTo(0.5, 1);
    expect(res.score).toBeGreaterThan(0);
    expect(res.score).toBeLessThan(content.scoring.base);
  });

  it('튐(한 스텝 급가속)이 있으면 bursts 감점', () => {
    const round = makeRollRound(content, 5, 0);
    const even = evenSpin(round.targetTurns, content.sampleCount);
    // 중간 한 스텝을 크게 점프(튐) + 마지막 보정으로 총량 유지
    const jerky = [...even];
    const bump = round.targetRotation * 0.5;
    for (let i = 10; i < jerky.length; i++) jerky[i] += bump;
    const resEven = resolveRoll(content, round, even);
    const resJerk = resolveRoll(content, round, jerky);
    expect(resJerk.bursts).toBeGreaterThan(0);
    expect(resJerk.score).toBeLessThan(resEven.score);
  });

  it('역방향 스텝이 섞이면 rewinds 감점', () => {
    const round = makeRollRound(content, 5, 0);
    const even = evenSpin(round.targetTurns, content.sampleCount);
    const back = [...even];
    // 몇 스텝 되감아 역방향 발생(총 회전은 더 채워 완성 유지)
    back[20] = back[19] - 0.2;
    back[21] = back[20] - 0.2;
    for (let i = 22; i < back.length; i++) back[i] += round.targetRotation * 0.3;
    const res = resolveRoll(content, round, back);
    expect(res.rewinds).toBeGreaterThan(0);
    expect(res.perfect).toBe(false);
  });

  it('입력 없음(샘플<2) = 0점', () => {
    const round = makeRollRound(content, 5, 0);
    expect(resolveRoll(content, round, []).score).toBe(0);
    expect(resolveRoll(content, round, [0]).score).toBe(0);
  });
});

describe('simulateRound 결정론', () => {
  it('동일 시드·입력 → run1==run2', () => {
    const round = makeRollRound(content, 42, 2);
    const angles = evenSpin(round.targetTurns, content.sampleCount);
    const r1 = simulateRound(content, 42, 2, angles);
    const r2 = simulateRound(content, 42, 2, angles);
    expect(r1.score).toBe(r2.score);
    expect(r1.perfect).toBe(r2.perfect);
    expect(hashRoll(r1.round)).toBe(hashRoll(r2.round));
  });
});

describe('메달/점수컷', () => {
  it('5라운드 완벽 합이 금컷 이상', () => {
    let total = 0;
    for (let i = 0; i < content.rounds.count; i++) {
      const round = makeRollRound(content, 9, i);
      total += resolveRoll(content, round, evenSpin(round.targetTurns, content.sampleCount)).score;
    }
    const m = content.medals!;
    expect(total).toBeGreaterThanOrEqual(m.gold);
    expect(rollMedal(content, total)).toBe('gold');
  });

  it('메달 경계', () => {
    const m = content.medals!;
    expect(rollMedal(content, m.gold)).toBe('gold');
    expect(rollMedal(content, m.silver)).toBe('silver');
    expect(rollMedal(content, m.bronze)).toBe('bronze');
    expect(rollMedal(content, m.bronze - 1)).toBe('none');
  });

  it('pointsToNext', () => {
    const m = content.medals!;
    expect(rollPointsToNext(content, 0)).toEqual({ tier: 'bronze', remaining: m.bronze });
    expect(rollPointsToNext(content, m.gold)).toBeNull();
  });
});

describe('캐릭터 스탯 무영향(D-029)', () => {
  it('스탯을 바꿔도 mods=NEUTRAL, 동일 점수', () => {
    const round = makeRollRound(content, 3, 1);
    const angles = evenSpin(round.targetTurns, content.sampleCount);
    const weak = rollModsFromStats({ power: 0, precision: 0, stability: 0 }, content);
    const strong = rollModsFromStats({ power: 1, precision: 1, stability: 1 }, content);
    expect(weak).toEqual(NEUTRAL_ROLL_MODS);
    expect(strong).toEqual(NEUTRAL_ROLL_MODS);
    const a = resolveRoll(content, round, angles, weak).score;
    const b = resolveRoll(content, round, angles, strong).score;
    expect(a).toBe(b);
  });
});
