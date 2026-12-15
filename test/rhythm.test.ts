import { describe, it, expect } from 'vitest';
import rawContent from '../src/content/rhythm-pound.json';
import {
  validateRhythmContent,
  makeRhythmRound,
  resolveBeat,
  simulateRound,
  rhythmMedal,
  rhythmPointsToNext,
  rhythmModsFromStats,
  NEUTRAL_RHYTHM_MODS,
  type RhythmContent,
} from '../src/engine/rhythm';

const content: RhythmContent = validateRhythmContent(rawContent);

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

function outcomeHash(seed: number, offsets: number[][]): number {
  const flat: number[] = [];
  for (let r = 0; r < offsets.length; r++) {
    const o = simulateRound(content, seed, r, offsets[r]);
    flat.push(o.score, o.perfects, o.goods, o.misses, o.maxCombo, o.results.length);
    for (const res of o.results) flat.push(res.offset, res.grade === 'perfect' ? 2 : res.grade === 'good' ? 1 : 0);
  }
  return hashNumbers(flat);
}

// 고정 입력 스크립트(라운드 5개 × 각 8박자). 의도적으로 불규칙한 오차.
const SCRIPT: number[][] = Array.from({ length: content.rounds.count }, (_, r) =>
  Array.from({ length: content.rounds.beatsPerRound }, (_, i) => ((i * 7 + r * 3) % 11) * 0.01 - 0.05),
);

describe('rhythm-pound content', () => {
  it('스키마를 통과한다', () => {
    expect(content.rounds.tiers.length).toBeGreaterThanOrEqual(1);
    expect(content.rounds.count).toBeGreaterThan(0);
    expect(content.medals).toBeDefined();
    expect(content.windows.good).toBeGreaterThan(content.windows.perfect);
  });

  it('금메달컷은 전-퍼펙트 천장보다 낮다(도달 가능해야 한다)', () => {
    let ceiling = 0;
    for (let r = 0; r < content.rounds.count; r++) {
      const round = makeRhythmRound(content, 2024, r);
      const offsets = round.beats.map(() => 0); // 모든 박자 정확(offset 0)
      ceiling += simulateRound(content, 2024, r, offsets).score;
    }
    expect(content.medals!.gold).toBeLessThan(ceiling);
    expect(content.medals!.bronze).toBeLessThan(content.medals!.silver);
    expect(content.medals!.silver).toBeLessThan(content.medals!.gold);
  });
});

describe('결정론', () => {
  it('같은 시드·입력 → 같은 해시 (run1 == run2)', () => {
    expect(outcomeHash(12345, SCRIPT)).toBe(outcomeHash(12345, SCRIPT));
  });

  it('makeRhythmRound는 시드·라운드의 순수 함수 — 같은 박자열', () => {
    const a = makeRhythmRound(content, 999, 2);
    const b = makeRhythmRound(content, 999, 2);
    expect(a.beats).toEqual(b.beats);
    expect(a.bpm).toBe(b.bpm);
  });

  it('박자는 bpm 간격으로 leadIn 뒤부터 균등 배치', () => {
    for (let r = 0; r < content.rounds.count; r++) {
      const tier = content.rounds.tiers[Math.min(r, content.rounds.tiers.length - 1)];
      const round = makeRhythmRound(content, 42, r);
      expect(round.beats.length).toBe(content.rounds.beatsPerRound);
      expect(round.beats[0]).toBeCloseTo(content.rounds.leadIn);
      expect(round.beats[1] - round.beats[0]).toBeCloseTo(60 / tier.bpm);
    }
  });

  it('후반 라운드가 더 빠르다(bpm 상승)', () => {
    const r0 = makeRhythmRound(content, 1, 0);
    const r4 = makeRhythmRound(content, 1, 4);
    expect(r4.bpm).toBeGreaterThan(r0.bpm);
    expect(r4.beatInterval).toBeLessThan(r0.beatInterval);
  });
});

describe('박자 판정(resolveBeat)', () => {
  const round = makeRhythmRound(content, 1, 0);

  it('오차 0은 퍼펙트', () => {
    const r = resolveBeat(content, round, 0, 0, 0);
    expect(r.grade).toBe('perfect');
    expect(r.score).toBeGreaterThan(0);
  });

  it('퍼펙트 창 안쪽(빠름/느림 모두) 퍼펙트', () => {
    expect(resolveBeat(content, round, 0, content.windows.perfect - 0.005, 0).grade).toBe('perfect');
    expect(resolveBeat(content, round, 0, -(content.windows.perfect - 0.005), 0).grade).toBe('perfect');
  });

  it('퍼펙트 밖·굿 안은 굿(부분 점수, 퍼펙트보다 낮음)', () => {
    const mid = (content.windows.perfect + content.windows.good) / 2;
    const good = resolveBeat(content, round, 0, mid, 0);
    const perfect = resolveBeat(content, round, 0, 0, 0);
    expect(good.grade).toBe('good');
    expect(good.score).toBeGreaterThan(0);
    expect(good.score).toBeLessThan(perfect.score);
  });

  it('굿 창 밖은 미스(0점)', () => {
    const r = resolveBeat(content, round, 0, content.windows.good + 0.05, 0);
    expect(r.grade).toBe('miss');
    expect(r.score).toBe(0);
  });

  it('콤보가 퍼펙트 점수를 키운다', () => {
    const noCombo = resolveBeat(content, round, 0, 0, 0);
    const bigCombo = resolveBeat(content, round, 0, 0, 5);
    expect(bigCombo.score).toBeGreaterThan(noCombo.score);
  });
});

describe('캐릭터 보정(RhythmMods)', () => {
  const round = makeRhythmRound(content, 7, 0);

  it('precision(perfectEps)은 퍼펙트 창을 넓힌다', () => {
    const off = content.windows.perfect + 0.02;
    expect(resolveBeat(content, round, 0, off, 0, NEUTRAL_RHYTHM_MODS).grade).not.toBe('perfect');
    expect(
      resolveBeat(content, round, 0, off, 0, { perfectEps: 0.04, grace: 0, scoreMult: 1 }).grade,
    ).toBe('perfect');
  });

  it('stability(grace)는 굿 창을 넓혀 미스를 구제한다', () => {
    const off = content.windows.good + 0.03;
    expect(resolveBeat(content, round, 0, off, 0, NEUTRAL_RHYTHM_MODS).grade).toBe('miss');
    expect(
      resolveBeat(content, round, 0, off, 0, { perfectEps: 0, grace: 0.06, scoreMult: 1 }).grade,
    ).toBe('good');
  });

  it('scoreMult는 점수를 비례 증가(퍼펙트 기준)', () => {
    const a = resolveBeat(content, round, 0, 0, 0, NEUTRAL_RHYTHM_MODS);
    const b = resolveBeat(content, round, 0, 0, 0, { perfectEps: 0, grace: 0, scoreMult: 2 });
    expect(b.score).toBe(Math.round(a.score * 2));
  });
});

describe('선수 스탯 보정(rhythmModsFromStats)', () => {
  it('밸런스(0.5/0.5/0.5)는 중립', () => {
    const m = rhythmModsFromStats({ power: 0.5, precision: 0.5, stability: 0.5 }, content);
    expect(m.perfectEps).toBeCloseTo(0);
    expect(m.grace).toBeCloseTo(0);
    expect(m.scoreMult).toBeCloseTo(1);
  });

  it('정밀↑ → 퍼펙트창↑ / 파워↑ → 점수배수↑ / 안정↓ → 굿창↓', () => {
    const tech = rhythmModsFromStats({ power: 0.35, precision: 0.85, stability: 0.3 }, content);
    expect(tech.perfectEps).toBeGreaterThan(0);
    expect(tech.scoreMult).toBeLessThan(1);
    expect(tech.grace).toBeLessThan(0);

    const powerType = rhythmModsFromStats({ power: 0.85, precision: 0.4, stability: 0.25 }, content);
    expect(powerType.scoreMult).toBeGreaterThan(1);
  });

  it('statMods가 없으면 중립', () => {
    const bare = { ...content, statMods: undefined };
    expect(rhythmModsFromStats({ power: 1, precision: 1, stability: 0 }, bare)).toBe(
      NEUTRAL_RHYTHM_MODS,
    );
  });
});

describe('라운드 시뮬레이션(simulateRound)', () => {
  it('모두 정확하면 전부 퍼펙트·콤보 최대·미스 0', () => {
    const round = makeRhythmRound(content, 5, 0);
    const offsets = round.beats.map(() => 0);
    const o = simulateRound(content, 5, 0, offsets);
    expect(o.perfects).toBe(round.count);
    expect(o.misses).toBe(0);
    expect(o.maxCombo).toBe(round.count);
  });

  it('굿/미스는 콤보를 끊는다', () => {
    const round = makeRhythmRound(content, 5, 1);
    const offsets = round.beats.map((_, i) =>
      i === 2 ? content.windows.good + 0.1 : 0, // 2번 박자만 미스
    );
    const o = simulateRound(content, 5, 1, offsets);
    // 0,1 퍼펙트(콤보 2) → 2 미스(리셋) → 3..7 퍼펙트. maxCombo는 뒤 구간이 더 길어 5.
    expect(o.misses).toBe(1);
    expect(o.maxCombo).toBe(round.count - 3);
  });

  it('입력이 모자라면 남은 박자는 미스', () => {
    const round = makeRhythmRound(content, 5, 0);
    const o = simulateRound(content, 5, 0, [0, 0]); // 8박자 중 2개만 입력
    expect(o.results.length).toBe(round.count);
    expect(o.misses).toBe(round.count - 2);
  });
});

describe('메달', () => {
  it('구간을 올바르게 가른다', () => {
    const m = content.medals!;
    expect(rhythmMedal(content, m.gold)).toBe('gold');
    expect(rhythmMedal(content, m.silver)).toBe('silver');
    expect(rhythmMedal(content, m.bronze)).toBe('bronze');
    expect(rhythmMedal(content, m.bronze - 1)).toBe('none');
  });

  it('다음 메달까지 남은 점수', () => {
    const m = content.medals!;
    expect(rhythmPointsToNext(content, 0)).toEqual({ tier: 'bronze', remaining: m.bronze });
    expect(rhythmPointsToNext(content, m.gold)).toBeNull();
  });
});
