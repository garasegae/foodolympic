import { describe, it, expect } from 'vitest';
import rawContent from '../src/content/slice-cut.json';
import {
  validateSliceContent,
  makeSliceRound,
  objectPos,
  segHitsCircle,
  produceScore,
  hazardPenalty,
  simulateRound,
  sliceMedal,
  slicePointsToNext,
  sliceModsFromStats,
  NEUTRAL_SLICE_MODS,
  type SliceContent,
  type SliceAction,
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

/** 라운드 스케줄 전체를 해시(스폰 파라미터 모두 포함). */
function scheduleHash(seed: number): number {
  const flat: number[] = [];
  for (let r = 0; r < content.rounds.count; r++) {
    const round = makeSliceRound(content, seed, r);
    flat.push(round.spawns.length, round.gravity, round.duration);
    for (const s of round.spawns) {
      flat.push(s.id, s.kind === 'produce' ? 1 : 0, s.produceIndex, s.side, s.t0, s.x0, s.y0, s.vx, s.vy, s.airtime, s.spin);
    }
  }
  return hashNumbers(flat);
}

/** 라운드의 모든 재료를 가르고 하자는 피하는 "완벽 플레이" 행동열. */
function perfectActions(seed: number, r: number): SliceAction[] {
  return makeSliceRound(content, seed, r).spawns.map((s) => ({ sliced: s.kind === 'produce' }));
}

describe('slice-cut content', () => {
  it('스키마를 통과한다', () => {
    expect(content.rounds.tiers.length).toBeGreaterThanOrEqual(1);
    expect(content.rounds.count).toBeGreaterThan(0);
    expect(content.medals).toBeDefined();
  });

  it('후반 라운드가 더 많고 빠르다(재료↑·체공↓·간격↓)', () => {
    const t = content.rounds.tiers;
    expect(t[t.length - 1].produce).toBeGreaterThanOrEqual(t[0].produce);
    expect(t[t.length - 1].airtime).toBeLessThan(t[0].airtime);
    expect(t[t.length - 1].interval).toBeLessThan(t[0].interval);
    expect(t[0].hazards).toBe(0); // 첫 라운드는 학습(하자 없음)
  });

  it('금메달컷은 전-재료 완벽 천장보다 낮다(도달 가능해야 한다)', () => {
    let ceiling = 0;
    for (let r = 0; r < content.rounds.count; r++) {
      ceiling += simulateRound(content, 2024, r, perfectActions(2024, r)).score;
    }
    expect(content.medals!.gold).toBeLessThan(ceiling);
    expect(content.medals!.bronze).toBeLessThan(content.medals!.silver);
    expect(content.medals!.silver).toBeLessThan(content.medals!.gold);
  });
});

describe('결정론 — 스폰 스케줄', () => {
  it('같은 시드 → 같은 스케줄 해시 (run1 == run2)', () => {
    expect(scheduleHash(12345)).toBe(scheduleHash(12345));
  });

  it('다른 시드 → 다른 스케줄(거의 확실히)', () => {
    expect(scheduleHash(12345)).not.toBe(scheduleHash(54321));
  });

  it('makeSliceRound는 시드·라운드의 순수 함수', () => {
    const a = makeSliceRound(content, 999, 2);
    const b = makeSliceRound(content, 999, 2);
    expect(a.spawns).toEqual(b.spawns);
  });

  it('재료·하자 수가 티어와 일치, 첫 객체는 재료', () => {
    for (let r = 0; r < content.rounds.count; r++) {
      const tier = content.rounds.tiers[Math.min(r, content.rounds.tiers.length - 1)];
      const round = makeSliceRound(content, 42, r);
      const produce = round.spawns.filter((s) => s.kind === 'produce').length;
      const hazards = round.spawns.filter((s) => s.kind === 'hazard').length;
      expect(produce).toBe(tier.produce);
      expect(hazards).toBe(tier.hazards);
      expect(round.spawns[0].kind).toBe('produce');
    }
  });

  it('스폰은 시간순 비감소(t0 오름차순)', () => {
    const round = makeSliceRound(content, 7, 3);
    for (let i = 1; i < round.spawns.length; i++) {
      expect(round.spawns[i].t0).toBeGreaterThanOrEqual(round.spawns[i - 1].t0);
    }
  });
});

describe('비행 궤적(objectPos) — 레이아웃 불변식', () => {
  it('모든 객체의 정점이 화면 안(HUD 아래~바닥 위)에 든다', () => {
    for (let r = 0; r < content.rounds.count; r++) {
      const round = makeSliceRound(content, 3, r);
      for (const s of round.spawns) {
        const apexT = s.airtime / 2;
        const apex = objectPos(s, apexT, round.gravity);
        expect(apex.y).toBeGreaterThan(250); // HUD 영역 아래
        expect(apex.y).toBeLessThan(content.physics.spawnY); // 발사점보다 위(실제로 떠오른다)
        expect(apex.x).toBeGreaterThan(0);
        expect(apex.x).toBeLessThan(content.world.width);
      }
    }
  });

  it('등장·소멸 시점엔 발사 높이(화면 밖 근처)로 돌아온다', () => {
    const round = makeSliceRound(content, 9, 2);
    const s = round.spawns[0];
    expect(objectPos(s, 0, round.gravity).y).toBeCloseTo(s.y0, 3);
    // 체공시간엔 다시 발사 높이로(2*apexT 대칭)
    expect(objectPos(s, s.airtime, round.gravity).y).toBeCloseTo(s.y0, 1);
  });
});

describe('스와이프 교차(segHitsCircle) — 순수 기하', () => {
  it('원을 관통하는 선분은 적중', () => {
    expect(segHitsCircle(0, 100, 200, 100, 100, 100, 40)).toBe(true);
  });
  it('원을 비껴가는 선분은 미적중', () => {
    expect(segHitsCircle(0, 0, 200, 0, 100, 100, 40)).toBe(false);
  });
  it('선분 끝이 원에 못 미치면 미적중', () => {
    expect(segHitsCircle(0, 100, 40, 100, 100, 100, 40)).toBe(false);
  });
  it('반경을 키우면(정밀 보정) 비껴가던 선분도 적중', () => {
    expect(segHitsCircle(0, 0, 200, 0, 100, 60, 40)).toBe(false);
    expect(segHitsCircle(0, 0, 200, 0, 100, 60, 72)).toBe(true);
  });
});

describe('점수 규칙', () => {
  it('콤보가 재료 점수를 키운다(상한까지)', () => {
    const c1 = produceScore(content, 1, 1);
    const c3 = produceScore(content, 3, 1);
    expect(c3).toBeGreaterThan(c1);
  });
  it('멀티컷(한 스와이프 여럿)이 보너스를 더한다', () => {
    const single = produceScore(content, 1, 1);
    const triple = produceScore(content, 1, 3);
    expect(triple).toBe(single + content.scoring.multiCutBonus * 2);
  });
  it('scoreMult(파워)는 점수를 비례 증가', () => {
    const base = produceScore(content, 2, 1, NEUTRAL_SLICE_MODS);
    const strong = produceScore(content, 2, 1, { radius: 0, hazardGrace: 0, scoreMult: 2 });
    expect(strong).toBe(Math.round(base * 2));
  });
  it('hazardGrace(안정)는 하자 감점을 줄인다', () => {
    const neutral = hazardPenalty(content, NEUTRAL_SLICE_MODS);
    const calm = hazardPenalty(content, { radius: 0, hazardGrace: 0.5, scoreMult: 1 });
    expect(calm).toBeLessThan(neutral);
    expect(calm).toBeGreaterThanOrEqual(0);
  });
});

describe('선수 스탯 보정(sliceModsFromStats)', () => {
  it('밸런스(0.5/0.5/0.5)는 중립', () => {
    const m = sliceModsFromStats({ power: 0.5, precision: 0.5, stability: 0.5 }, content);
    expect(m.radius).toBeCloseTo(0);
    expect(m.hazardGrace).toBeCloseTo(0);
    expect(m.scoreMult).toBeCloseTo(1);
  });
  it('정밀↑ → 반경↑ / 파워↑ → 배수↑ / 안정↓ → 하자경감↓', () => {
    const tech = sliceModsFromStats({ power: 0.35, precision: 0.85, stability: 0.3 }, content);
    expect(tech.radius).toBeGreaterThan(0);
    expect(tech.scoreMult).toBeLessThan(1);
    expect(tech.hazardGrace).toBeLessThan(0);
    const powerType = sliceModsFromStats({ power: 0.85, precision: 0.4, stability: 0.25 }, content);
    expect(powerType.scoreMult).toBeGreaterThan(1);
  });
  it('statMods가 없으면 중립', () => {
    const bare = { ...content, statMods: undefined };
    expect(sliceModsFromStats({ power: 1, precision: 1, stability: 0 }, bare)).toBe(NEUTRAL_SLICE_MODS);
  });
});

describe('라운드 시뮬레이션(simulateRound)', () => {
  it('모든 재료를 가르면 전부 콤보·실패 0', () => {
    const r = 1;
    const o = simulateRound(content, 5, r, perfectActions(5, r));
    const tier = content.rounds.tiers[r];
    expect(o.sliced).toBe(tier.produce);
    expect(o.missed).toBe(0);
    expect(o.maxCombo).toBe(tier.produce);
    expect(o.hazardsHit).toBe(0);
  });

  it('재료를 놓치면 콤보가 끊긴다', () => {
    const r = 4;
    const round = makeSliceRound(content, 5, r);
    const actions = perfectActions(5, r);
    // 첫 재료를 일부러 놓침
    const firstProduce = round.spawns.findIndex((s) => s.kind === 'produce');
    actions[firstProduce] = { sliced: false };
    const o = simulateRound(content, 5, r, actions);
    expect(o.missed).toBe(1);
    expect(o.sliced).toBe(content.rounds.tiers[r].produce - 1);
  });

  it('하자를 가르면 감점·콤보 리셋', () => {
    const r = 3; // 하자 있는 라운드
    const round = makeSliceRound(content, 11, r);
    const hazardIdx = round.spawns.findIndex((s) => s.kind === 'hazard');
    expect(hazardIdx).toBeGreaterThanOrEqual(0);
    const dodge = perfectActions(11, r); // 하자 피함
    const cutBomb = dodge.map((a, i) => (i === hazardIdx ? { sliced: true } : a));
    const dodgeOut = simulateRound(content, 11, r, dodge);
    const bombOut = simulateRound(content, 11, r, cutBomb);
    expect(dodgeOut.hazardsDodged).toBeGreaterThan(0);
    expect(bombOut.hazardsHit).toBe(1);
    expect(bombOut.score).toBeLessThan(dodgeOut.score);
  });

  it('아무 것도 안 하면 0점(재료 전부 놓침, 감점 바닥은 0)', () => {
    const o = simulateRound(content, 5, 0, []);
    expect(o.score).toBe(0);
    expect(o.sliced).toBe(0);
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
