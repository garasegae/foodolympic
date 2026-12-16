import { describe, it, expect } from 'vitest';
import rawContent from '../src/content/catch-drop.json';
import {
  validateCatchContent,
  makeCatchRound,
  catchCrossTau,
  catchItemPos,
  resolveCatch,
  simulateRound,
  catchMedal,
  catchPointsToNext,
  catchModsFromStats,
  hashCatch,
  NEUTRAL_CATCH_MODS,
  type CatchContent,
  type CatchRound,
} from '../src/engine/catch';

const content: CatchContent = validateCatchContent(rawContent);

/** 라운드의 "완벽 플레이" 바구니 위치열: 좋은 재료는 정중앙에서 받고, 폭탄은 멀리 피한다. */
function perfectBasketXs(round: CatchRound): number[] {
  return round.spawns.map((s) => (s.kind === 'good' ? s.x : s.x + 1e6));
}

function perfectCeiling(seed: number): number {
  let total = 0;
  for (let r = 0; r < content.rounds.count; r++) {
    const round = makeCatchRound(content, seed, r);
    total += simulateRound(content, seed, r, perfectBasketXs(round)).score;
  }
  return total;
}

describe('catch-drop content', () => {
  it('스키마를 통과한다', () => {
    expect(content.rounds.tiers.length).toBeGreaterThanOrEqual(1);
    expect(content.rounds.count).toBeGreaterThan(0);
    expect(content.medals).toBeDefined();
  });

  it('후반 라운드가 더 빠르고 많고 위험하다', () => {
    const t = content.rounds.tiers;
    const first = t[0];
    const last = t[t.length - 1];
    expect(last.fallSpeed).toBeGreaterThan(first.fallSpeed);
    expect(last.count).toBeGreaterThanOrEqual(first.count);
    expect(last.badChance).toBeGreaterThan(first.badChance);
    expect(first.badChance).toBe(0); // 첫 라운드는 학습(폭탄 없음)
  });

  it('금메달컷은 전-재료 완벽 천장보다 낮다(도달 가능해야 한다)', () => {
    const ceiling = perfectCeiling(2024);
    expect(content.medals!.gold).toBeLessThan(ceiling);
    expect(content.medals!.bronze).toBeLessThan(content.medals!.silver);
    expect(content.medals!.silver).toBeLessThan(content.medals!.gold);
  });
});

describe('결정론 — 스폰 스케줄', () => {
  it('같은 시드 → 같은 해시 (run1 == run2)', () => {
    const h = (seed: number) =>
      Array.from({ length: content.rounds.count }, (_, r) => hashCatch(makeCatchRound(content, seed, r))).join(',');
    expect(h(12345)).toBe(h(12345));
  });
  it('다른 시드 → 다른 스케줄(거의 확실히)', () => {
    expect(hashCatch(makeCatchRound(content, 12345, 2))).not.toBe(hashCatch(makeCatchRound(content, 54321, 2)));
  });
  it('makeCatchRound는 시드·라운드의 순수 함수', () => {
    expect(makeCatchRound(content, 999, 2).spawns).toEqual(makeCatchRound(content, 999, 2).spawns);
  });
  it('재료 수가 티어와 일치(동시낙하면 슬롯당 최대 2), t0 비감소, x는 안쪽 범위', () => {
    const margin = content.world.width * content.spawnMarginRatio;
    for (let r = 0; r < content.rounds.count; r++) {
      const tier = content.rounds.tiers[Math.min(r, content.rounds.tiers.length - 1)];
      const round = makeCatchRound(content, 42, r);
      if ((tier.doubleChance ?? 0) > 0) {
        expect(round.spawns.length).toBeGreaterThanOrEqual(tier.count);
        expect(round.spawns.length).toBeLessThanOrEqual(tier.count * 2);
      } else {
        expect(round.spawns.length).toBe(tier.count);
      }
      for (let i = 1; i < round.spawns.length; i++) {
        expect(round.spawns[i].t0).toBeGreaterThanOrEqual(round.spawns[i - 1].t0);
      }
      for (const s of round.spawns) {
        expect(s.x).toBeGreaterThanOrEqual(margin - 1e-6);
        expect(s.x).toBeLessThanOrEqual(content.world.width - margin + 1e-6);
      }
    }
  });
});

describe('난이도 축 — 바구니 폭 축소 + 동시낙하', () => {
  it('라운드가 올라갈수록 바구니 반폭이 좁아진다(비증가)', () => {
    const widths = Array.from({ length: content.rounds.count }, (_, r) => makeCatchRound(content, 7, r).basketHalfWidth);
    for (let i = 1; i < widths.length; i++) expect(widths[i]).toBeLessThanOrEqual(widths[i - 1]);
    expect(widths[widths.length - 1]).toBeLessThan(widths[0]); // 실제로 좁아지긴 해야 함
  });
  it('동시낙하 쌍은 같은 t0·좋은1+폭탄1·간격이 pairMinGap 이상', () => {
    const tiers = content.rounds.tiers;
    const dblRound = tiers.findIndex((t) => (t.doubleChance ?? 0) > 0);
    expect(dblRound).toBeGreaterThanOrEqual(0);
    const pairGap = content.physics.pairMinGap ?? 0;
    expect(pairGap).toBeGreaterThan(0);
    // 여러 시드를 돌려 적어도 한 번은 동시낙하 쌍이 생기는지 + 생겼다면 규칙을 지키는지 확인.
    let sawPair = false;
    for (let seed = 1; seed <= 40; seed++) {
      const round = makeCatchRound(content, seed * 101, dblRound);
      const byT0 = new Map<number, typeof round.spawns>();
      for (const s of round.spawns) {
        const key = Math.round(s.t0 * 1000);
        (byT0.get(key) ?? byT0.set(key, []).get(key)!).push(s);
      }
      for (const group of byT0.values()) {
        if (group.length < 2) continue;
        sawPair = true;
        expect(group.length).toBe(2);
        const kinds = group.map((g) => g.kind).sort();
        expect(kinds).toEqual(['bad', 'good']);
        expect(Math.abs(group[0].x - group[1].x)).toBeGreaterThanOrEqual(pairGap - 1e-6);
      }
    }
    expect(sawPair).toBe(true);
  });
});

describe('낙하 위치(catchItemPos) — 등속 선형', () => {
  it('받이선 통과 시각(crossTau)에 y가 catchY에 닿는다', () => {
    const round = makeCatchRound(content, 7, 3);
    const tau = catchCrossTau(round, content);
    const pos = catchItemPos(round, content, round.spawns[0], tau);
    expect(pos.y).toBeCloseTo(content.physics.catchY, 3);
    expect(pos.x).toBe(round.spawns[0].x); // x는 고정
  });
  it('등장 시점 y는 spawnY', () => {
    const round = makeCatchRound(content, 7, 0);
    expect(catchItemPos(round, content, round.spawns[0], 0).y).toBeCloseTo(content.physics.spawnY, 6);
  });
});

describe('판정(resolveCatch) — 순수', () => {
  const round = makeCatchRound(content, 1, 2);
  const good = { ...round.spawns[0], kind: 'good' as const, x: 360 };
  const bad = { ...round.spawns[0], kind: 'bad' as const, x: 360 };

  it('좋은 재료를 정중앙으로 받으면 퍼펙트+득점', () => {
    const r = resolveCatch(content, round, good, 360, 0);
    expect(r.caught).toBe(true);
    expect(r.perfect).toBe(true);
    expect(r.score).toBeGreaterThan(0);
  });
  it('가장자리로 받으면 명중이지만 퍼펙트는 아니다', () => {
    const edge = 360 + round.basketHalfWidth + content.physics.itemRadius - 1;
    const r = resolveCatch(content, round, good, edge, 0);
    expect(r.caught).toBe(true);
    expect(r.perfect).toBe(false);
  });
  it('유효폭 밖이면 놓침(0점)', () => {
    const far = 360 + round.basketHalfWidth + content.physics.itemRadius + 5;
    const r = resolveCatch(content, round, good, far, 0);
    expect(r.caught).toBe(false);
    expect(r.score).toBe(0);
  });
  it('좁은 라운드가 넓은 라운드보다 받기 창이 좁다', () => {
    const wide = makeCatchRound(content, 1, 0); // R1(가장 넓음)
    const narrow = makeCatchRound(content, 1, content.rounds.count - 1); // 마지막(가장 좁음)
    const off = (wide.basketHalfWidth + content.physics.itemRadius + narrow.basketHalfWidth + content.physics.itemRadius) / 2;
    const g = { ...good, x: 360 };
    // 넓은 라운드에선 잡히고 좁은 라운드에선 놓치는 오프셋이 존재한다.
    expect(resolveCatch(content, wide, g, 360 + off, 0).caught).toBe(true);
    expect(resolveCatch(content, narrow, g, 360 + off, 0).caught).toBe(false);
  });
  it('콤보가 좋은 재료 점수를 키운다(상한까지)', () => {
    const c0 = resolveCatch(content, round, good, 360, 0).score;
    const c5 = resolveCatch(content, round, good, 360, 5).score;
    expect(c5).toBeGreaterThan(c0);
  });
  it('폭탄을 받으면 감점, 피하면 0', () => {
    expect(resolveCatch(content, round, bad, 360, 0).score).toBe(-content.scoring.badPenalty);
    expect(resolveCatch(content, round, bad, 10000, 0).score).toBe(0);
  });
});

describe('선수 스탯 보정(catchModsFromStats)', () => {
  it('밸런스(0.5)는 중립', () => {
    const m = catchModsFromStats({ power: 0.5, precision: 0.5, stability: 0.5 }, content);
    expect(m.reach).toBeCloseTo(0);
    expect(m.perfectReach).toBeCloseTo(0);
    expect(m.scoreMult).toBeCloseTo(1);
  });
  it('안정↑→유효폭↑ / 정밀↑→퍼펙트창↑ / 파워↑→배수↑', () => {
    const m = catchModsFromStats({ power: 0.85, precision: 0.85, stability: 0.85 }, content);
    expect(m.reach).toBeGreaterThan(0);
    expect(m.perfectReach).toBeGreaterThan(0);
    expect(m.scoreMult).toBeGreaterThan(1);
  });
  it('statMods가 없으면 중립', () => {
    const bare = { ...content, statMods: undefined };
    expect(catchModsFromStats({ power: 1, precision: 1, stability: 0 }, bare)).toBe(NEUTRAL_CATCH_MODS);
  });
});

describe('라운드 시뮬레이션(simulateRound)', () => {
  it('완벽 플레이: 좋은 재료 전부 받고 폭탄 0, 콤보=좋은 재료 수', () => {
    const r = 3;
    const round = makeCatchRound(content, 5, r);
    const goodCount = round.spawns.filter((s) => s.kind === 'good').length;
    const o = simulateRound(content, 5, r, perfectBasketXs(round));
    expect(o.goodMissed).toBe(0);
    expect(o.badHits).toBe(0);
    expect(o.goodCaught).toBe(goodCount);
    expect(o.maxCombo).toBe(goodCount);
    expect(o.score).toBeGreaterThan(0);
  });
  it('좋은 재료를 놓치면 콤보가 끊긴다', () => {
    const r = 1;
    const round = makeCatchRound(content, 5, r);
    const xs = perfectBasketXs(round);
    const firstGood = round.spawns.findIndex((s) => s.kind === 'good');
    xs[firstGood] = round.spawns[firstGood].x + 1e6; // 일부러 놓침
    const o = simulateRound(content, 5, r, xs);
    expect(o.goodMissed).toBe(1);
  });
  it('폭탄을 받으면 완벽 플레이보다 점수가 낮다', () => {
    const r = 4;
    const round = makeCatchRound(content, 11, r);
    const firstBad = round.spawns.findIndex((s) => s.kind === 'bad');
    expect(firstBad).toBeGreaterThanOrEqual(0);
    const clean = simulateRound(content, 11, r, perfectBasketXs(round));
    const xs = perfectBasketXs(round);
    xs[firstBad] = round.spawns[firstBad].x; // 폭탄을 받아버림
    const dirty = simulateRound(content, 11, r, xs);
    expect(dirty.badHits).toBe(1);
    expect(dirty.score).toBeLessThan(clean.score);
  });
  it('아무 것도 안 받으면 0점', () => {
    expect(simulateRound(content, 5, 0, []).score).toBe(0);
  });
});

describe('메달', () => {
  it('구간을 올바르게 가른다', () => {
    const m = content.medals!;
    expect(catchMedal(content, m.gold)).toBe('gold');
    expect(catchMedal(content, m.silver)).toBe('silver');
    expect(catchMedal(content, m.bronze)).toBe('bronze');
    expect(catchMedal(content, m.bronze - 1)).toBe('none');
  });
  it('다음 메달까지 남은 점수', () => {
    const m = content.medals!;
    expect(catchPointsToNext(content, 0)).toEqual({ tier: 'bronze', remaining: m.bronze });
    expect(catchPointsToNext(content, m.gold)).toBeNull();
  });
});
