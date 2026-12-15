import { describe, it, expect } from 'vitest';
import rawContent from '../src/content/slice-cut.json';
import {
  validateSliceContent,
  makeSliceRound,
  resolveSlice,
  simulateRound,
  sliceMedal,
  slicePointsToNext,
  sliceModsFromStats,
  NEUTRAL_SLICE_MODS,
  type SliceContent,
  type SliceInput,
} from '../src/engine/slice';

const content: SliceContent = validateSliceContent(rawContent);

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

function outcomeHash(seed: number, scripts: SliceInput[][]): number {
  const flat: number[] = [];
  for (let r = 0; r < scripts.length; r++) {
    const o = simulateRound(content, seed, r, scripts[r]);
    flat.push(o.score, o.perfects, o.botches, o.maxCombo, o.results.length);
    for (const res of o.results) flat.push(res.cutPos, res.angleOff, res.perfect ? 2 : res.botch ? 0 : 1);
  }
  return hashNumbers(flat);
}

// 고정 입력 스크립트(라운드 5개 × 각 cut). 의도적으로 불규칙한 위치/각 오차.
const SCRIPT: SliceInput[][] = Array.from({ length: content.rounds.count }, (_, r) =>
  Array.from({ length: content.rounds.cutsPerRound }, (_, i) => ({
    cutPos: 0.5 + (((i * 7 + r * 3) % 11) * 0.01 - 0.05),
    angleErr: (((i * 5 + r) % 7) * 0.02),
  })),
);

/** 한 라운드의 완벽 입력(목표선 정확 + 수직). */
function perfectInputs(seed: number, r: number): SliceInput[] {
  return makeSliceRound(content, seed, r).targets.map((t) => ({ cutPos: t, angleErr: 0 }));
}

describe('slice-cut content', () => {
  it('스키마를 통과한다', () => {
    expect(content.rounds.tiers.length).toBeGreaterThanOrEqual(1);
    expect(content.rounds.count).toBeGreaterThan(0);
    expect(content.medals).toBeDefined();
  });

  it('모든 티어 posTol·angleMax는 퍼펙트 창보다 넓다(비퍼펙트 구간 존재)', () => {
    for (const tier of content.rounds.tiers) {
      expect(tier.posTol).toBeGreaterThan(content.windows.perfectPos);
      expect(tier.angleMax).toBeGreaterThan(content.windows.perfectAngle);
    }
  });

  it('금메달컷은 전-퍼펙트 천장보다 낮다(도달 가능해야 한다)', () => {
    let ceiling = 0;
    for (let r = 0; r < content.rounds.count; r++) {
      ceiling += simulateRound(content, 2024, r, perfectInputs(2024, r)).score;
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

  it('makeSliceRound는 시드·라운드의 순수 함수 — 같은 목표열', () => {
    const a = makeSliceRound(content, 999, 2);
    const b = makeSliceRound(content, 999, 2);
    expect(a.targets).toEqual(b.targets);
    expect(a.posTol).toBe(b.posTol);
  });

  it('목표선은 티어 범위 안', () => {
    for (let r = 0; r < content.rounds.count; r++) {
      const tier = content.rounds.tiers[Math.min(r, content.rounds.tiers.length - 1)];
      const round = makeSliceRound(content, 42, r);
      expect(round.targets.length).toBe(content.rounds.cutsPerRound);
      for (const t of round.targets) {
        expect(t).toBeGreaterThanOrEqual(tier.targetMin);
        expect(t).toBeLessThanOrEqual(tier.targetMax);
      }
    }
  });

  it('후반 라운드가 더 빡빡하다(posTol·angleMax 축소)', () => {
    const r0 = makeSliceRound(content, 1, 0);
    const r4 = makeSliceRound(content, 1, 4);
    expect(r4.posTol).toBeLessThan(r0.posTol);
    expect(r4.angleMax).toBeLessThan(r0.angleMax);
  });
});

describe('썰기 판정(resolveSlice)', () => {
  const round = makeSliceRound(content, 1, 0);
  const target = round.targets[0];

  it('목표선 정확 + 수직은 퍼펙트', () => {
    const r = resolveSlice(content, round, 0, { cutPos: target, angleErr: 0 }, 0);
    expect(r.perfect).toBe(true);
    expect(r.botch).toBe(false);
    expect(r.score).toBeGreaterThan(0);
  });

  it('위치 퍼펙트 창 안쪽(양방향) 퍼펙트', () => {
    expect(resolveSlice(content, round, 0, { cutPos: target + content.windows.perfectPos - 0.005, angleErr: 0 }, 0).perfect).toBe(true);
    expect(resolveSlice(content, round, 0, { cutPos: target - (content.windows.perfectPos - 0.005), angleErr: 0 }, 0).perfect).toBe(true);
  });

  it('위치가 조금 어긋나면 비퍼펙트·부분점수(퍼펙트보다 낮음)', () => {
    const off = resolveSlice(content, round, 0, { cutPos: target + (content.windows.perfectPos + round.posTol) / 2, angleErr: 0 }, 0);
    const perfect = resolveSlice(content, round, 0, { cutPos: target, angleErr: 0 }, 0);
    expect(off.perfect).toBe(false);
    expect(off.botch).toBe(false);
    expect(off.score).toBeGreaterThan(0);
    expect(off.score).toBeLessThan(perfect.score);
  });

  it('칼질이 비뚤면(각도 창 밖·퍼펙트 창 안) 비퍼펙트지만 득점', () => {
    const r = resolveSlice(content, round, 0, { cutPos: target, angleErr: content.windows.perfectAngle + 0.05 }, 0);
    expect(r.perfect).toBe(false);
    expect(r.botch).toBe(false);
    expect(r.score).toBeGreaterThan(0);
  });

  it('위치 허용 밖이면 실패(botch, 0점)', () => {
    const r = resolveSlice(content, round, 0, { cutPos: target + round.posTol + 0.05, angleErr: 0 }, 0);
    expect(r.botch).toBe(true);
    expect(r.score).toBe(0);
  });

  it('각도 허용 밖이면 실패(botch, 0점)', () => {
    const r = resolveSlice(content, round, 0, { cutPos: target, angleErr: round.angleMax + 0.1 }, 0);
    expect(r.botch).toBe(true);
    expect(r.score).toBe(0);
  });

  it('콤보가 퍼펙트 점수를 키운다', () => {
    const noCombo = resolveSlice(content, round, 0, { cutPos: target, angleErr: 0 }, 0);
    const bigCombo = resolveSlice(content, round, 0, { cutPos: target, angleErr: 0 }, 5);
    expect(bigCombo.score).toBeGreaterThan(noCombo.score);
  });
});

describe('캐릭터 보정(SliceMods)', () => {
  const round = makeSliceRound(content, 7, 0);
  const target = round.targets[0];

  it('precision(perfectEps)은 위치 퍼펙트 창을 넓힌다', () => {
    const pos = target + content.windows.perfectPos + 0.02;
    expect(resolveSlice(content, round, 0, { cutPos: pos, angleErr: 0 }, 0, NEUTRAL_SLICE_MODS).perfect).toBe(false);
    expect(resolveSlice(content, round, 0, { cutPos: pos, angleErr: 0 }, 0, { perfectEps: 0.04, grace: 0, scoreMult: 1 }).perfect).toBe(true);
  });

  it('stability(grace)는 위치 허용을 넓혀 실패를 구제한다', () => {
    const pos = target + round.posTol + 0.03;
    expect(resolveSlice(content, round, 0, { cutPos: pos, angleErr: 0 }, 0, NEUTRAL_SLICE_MODS).botch).toBe(true);
    expect(resolveSlice(content, round, 0, { cutPos: pos, angleErr: 0 }, 0, { perfectEps: 0, grace: 0.06, scoreMult: 1 }).botch).toBe(false);
  });

  it('scoreMult는 점수를 비례 증가(퍼펙트 기준)', () => {
    const a = resolveSlice(content, round, 0, { cutPos: target, angleErr: 0 }, 0, NEUTRAL_SLICE_MODS);
    const b = resolveSlice(content, round, 0, { cutPos: target, angleErr: 0 }, 0, { perfectEps: 0, grace: 0, scoreMult: 2 });
    expect(b.score).toBe(Math.round(a.score * 2));
  });
});

describe('선수 스탯 보정(sliceModsFromStats)', () => {
  it('밸런스(0.5/0.5/0.5)는 중립', () => {
    const m = sliceModsFromStats({ power: 0.5, precision: 0.5, stability: 0.5 }, content);
    expect(m.perfectEps).toBeCloseTo(0);
    expect(m.grace).toBeCloseTo(0);
    expect(m.scoreMult).toBeCloseTo(1);
  });

  it('정밀↑ → 퍼펙트창↑ / 파워↑ → 점수배수↑ / 안정↓ → 허용↓', () => {
    const tech = sliceModsFromStats({ power: 0.35, precision: 0.85, stability: 0.3 }, content);
    expect(tech.perfectEps).toBeGreaterThan(0);
    expect(tech.scoreMult).toBeLessThan(1);
    expect(tech.grace).toBeLessThan(0);

    const powerType = sliceModsFromStats({ power: 0.85, precision: 0.4, stability: 0.25 }, content);
    expect(powerType.scoreMult).toBeGreaterThan(1);
  });

  it('statMods가 없으면 중립', () => {
    const bare = { ...content, statMods: undefined };
    expect(sliceModsFromStats({ power: 1, precision: 1, stability: 0 }, bare)).toBe(NEUTRAL_SLICE_MODS);
  });
});

describe('라운드 시뮬레이션(simulateRound)', () => {
  it('모두 정확하면 전부 퍼펙트·콤보 최대·실패 0', () => {
    const o = simulateRound(content, 5, 0, perfectInputs(5, 0));
    expect(o.perfects).toBe(content.rounds.cutsPerRound);
    expect(o.botches).toBe(0);
    expect(o.maxCombo).toBe(content.rounds.cutsPerRound);
  });

  it('실패는 콤보를 끊는다', () => {
    const inputs = perfectInputs(5, 1);
    inputs[2] = { cutPos: 0.5, angleErr: 9 }; // 2번만 실패
    const o = simulateRound(content, 5, 1, inputs);
    expect(o.botches).toBe(1);
    expect(o.maxCombo).toBe(content.rounds.cutsPerRound - 3);
  });

  it('입력이 모자라면 남은 재료는 실패', () => {
    const o = simulateRound(content, 5, 0, perfectInputs(5, 0).slice(0, 2));
    expect(o.results.length).toBe(content.rounds.cutsPerRound);
    expect(o.botches).toBe(content.rounds.cutsPerRound - 2);
  });
});

describe('메달', () => {
  it('구간을 올바르게 가른다', () => {
    const m = content.medals!;
    expect(sliceMedal(content, m.gold)).toBe('gold');
    expect(sliceMedal(content, m.silver)).toBe('silver');
    expect(sliceMedal(content, m.bronze)).toBe('bronze');
    expect(sliceMedal(content, m.bronze - 1)).toBe('none');
  });

  it('다음 메달까지 남은 점수', () => {
    const m = content.medals!;
    expect(slicePointsToNext(content, 0)).toEqual({ tier: 'bronze', remaining: m.bronze });
    expect(slicePointsToNext(content, m.gold)).toBeNull();
  });
});
