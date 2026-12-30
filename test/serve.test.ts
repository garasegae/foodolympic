import { describe, it, expect } from 'vitest';
import rawContent from '../src/content/serve-order.json';
import {
  validateServeContent,
  makeServeRound,
  resolveOrder,
  simulateRound,
  serveMedal,
  servePointsToNext,
  serveModsFromStats,
  hashServe,
  NEUTRAL_SERVE_MODS,
  type ServeContent,
  type ServeRound,
} from '../src/engine/serve';

const content: ServeContent = validateServeContent(rawContent);

/** 라운드의 "완벽 플레이" 탭열: 각 주문의 레시피를 그대로 탭. */
function perfectTaps(round: ServeRound): number[][] {
  return round.orders.map((o) => [...o.recipe]);
}

function perfectCeiling(seed: number): number {
  let total = 0;
  for (let r = 0; r < content.rounds.count; r++) {
    const round = makeServeRound(content, seed, r);
    // 실수 없이, 모든 주문을 번개 기준보다 조금 일찍 끝낸 점수(D-048: 속도가 점수에 들어간다)
    total += simulateRound(content, seed, r, perfectTaps(round), { timeLeft: round.orders.map(() => content.fastAt + 0.1) }).score;
  }
  return total;
}

describe('serve-order content', () => {
  it('스키마를 통과한다', () => {
    expect(content.ingredients.length).toBeGreaterThanOrEqual(2);
    expect(content.rounds.count).toBeGreaterThan(0);
    expect(content.medals).toBeDefined();
  });

  it('후반 라운드가 더 길고 많고 재료가 다양하다', () => {
    const t = content.rounds.tiers;
    const first = t[0];
    const last = t[t.length - 1];
    expect(last.orders).toBeGreaterThanOrEqual(first.orders);
    expect(last.lenMax).toBeGreaterThanOrEqual(first.lenMax);
    expect(last.palette).toBeGreaterThan(first.palette);
  });

  it('팔레트는 재료 목록 범위 안', () => {
    for (const tier of content.rounds.tiers) {
      expect(tier.palette).toBeLessThanOrEqual(content.ingredients.length);
      expect(tier.lenMin).toBeLessThanOrEqual(tier.lenMax);
    }
  });

  it('금메달컷은 완벽 플레이 천장보다 낮다(도달 가능)', () => {
    const ceiling = perfectCeiling(2024);
    expect(content.medals!.gold).toBeLessThan(ceiling);
    expect(content.medals!.bronze).toBeLessThan(content.medals!.silver);
    expect(content.medals!.silver).toBeLessThan(content.medals!.gold);
  });
});

describe('결정론 — 주문 레시피', () => {
  it('같은 시드 → 같은 해시 (run1 == run2)', () => {
    const h = (seed: number) =>
      Array.from({ length: content.rounds.count }, (_, r) => hashServe(makeServeRound(content, seed, r))).join(',');
    expect(h(12345)).toBe(h(12345));
  });
  it('다른 시드 → 다른 레시피(거의 확실히)', () => {
    expect(hashServe(makeServeRound(content, 12345, 2))).not.toBe(hashServe(makeServeRound(content, 54321, 2)));
  });
  it('makeServeRound는 시드·라운드의 순수 함수', () => {
    expect(makeServeRound(content, 999, 2).orders).toEqual(makeServeRound(content, 999, 2).orders);
  });
  it('주문 수·레시피 길이·재료 인덱스가 티어 범위 안', () => {
    for (let r = 0; r < content.rounds.count; r++) {
      const tier = content.rounds.tiers[Math.min(r, content.rounds.tiers.length - 1)];
      const round = makeServeRound(content, 42, r);
      expect(round.orders.length).toBe(tier.orders);
      expect(round.palette).toBe(tier.palette);
      for (const o of round.orders) {
        expect(o.recipe.length).toBeGreaterThanOrEqual(tier.lenMin);
        expect(o.recipe.length).toBeLessThanOrEqual(tier.lenMax);
        for (const step of o.recipe) {
          expect(step).toBeGreaterThanOrEqual(0);
          expect(step).toBeLessThan(tier.palette);
        }
      }
    }
  });
});

describe('난이도 축 — 버튼 셔플 + 제한시간 단축', () => {
  it('shuffleFromRound 이전 라운드는 버튼 배치가 그대로(0..palette-1)', () => {
    const from = content.shuffleFromRound ?? Number.POSITIVE_INFINITY;
    for (let r = 0; r < Math.min(from, content.rounds.count); r++) {
      const round = makeServeRound(content, 7, r);
      expect(round.buttonOrder).toEqual([...Array(round.palette).keys()]);
    }
  });
  it('shuffleFromRound 이후 라운드는 buttonOrder가 팔레트의 순열', () => {
    const from = content.shuffleFromRound ?? 0;
    expect(from).toBeLessThan(content.rounds.count); // 셔플이 실제로 켜지긴 해야 함
    for (let r = from; r < content.rounds.count; r++) {
      const round = makeServeRound(content, 7, r);
      expect([...round.buttonOrder].sort((a, b) => a - b)).toEqual([...Array(round.palette).keys()]);
      expect(round.buttonOrder.length).toBe(round.palette);
    }
  });
  it('라운드 중 자리 바꾸기: 정한 주문마다 모든 버튼이 옮겨지고, 그 사이에는 그대로다', () => {
    expect(content.rounds.tiers.some((t) => t.swapEvery > 0)).toBe(true);
    for (let seed = 1; seed <= 50; seed++) {
      for (let r = 0; r < content.rounds.count; r++) {
        const { swapEvery } = content.rounds.tiers[r];
        const round = makeServeRound(content, seed, r);
        expect(round.layouts.length).toBe(round.orders.length);
        expect(round.layouts[0]).toEqual(round.buttonOrder);
        for (let o = 1; o < round.layouts.length; o++) {
          const [before, after] = [round.layouts[o - 1], round.layouts[o]];
          if (swapEvery > 0 && o % swapEvery === 0) {
            expect([...after].sort((a, b) => a - b)).toEqual([...Array(round.palette).keys()]);
            after.forEach((id, p) => expect(id).not.toBe(before[p]));
          } else expect(after).toEqual(before);
        }
      }
    }
  });
  it('buttonOrder는 시드의 순수 함수(같은 시드 → 같은 셔플)', () => {
    const r = content.rounds.count - 1;
    expect(makeServeRound(content, 321, r).buttonOrder).toEqual(makeServeRound(content, 321, r).buttonOrder);
  });
  it('라운드별 제한시간이 티어값과 일치하고 후반이 더 짧다(비증가)', () => {
    const times = Array.from({ length: content.rounds.count }, (_, r) => makeServeRound(content, 1, r).timePerRecipe);
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeLessThanOrEqual(times[i - 1]);
    expect(times[times.length - 1]).toBeLessThan(times[0]);
  });
});

describe('판정(resolveOrder) — 순수', () => {
  const round = makeServeRound(content, 1, 2);

  it('레시피를 정확히 탭하면 완성+퍼펙트', () => {
    const recipe = round.orders[0].recipe;
    const r = resolveOrder(content, round, 0, [...recipe], 0);
    expect(r.completed).toBe(true);
    expect(r.perfect).toBe(true);
    expect(r.mistakes).toBe(0);
    expect(r.score).toBeGreaterThan(0);
  });

  it('잘못 끼운 탭은 실수로 집계되고 점수가 깎인다(완성은 됨)', () => {
    const recipe = round.orders[0].recipe;
    const wrong = (recipe[0] + 1) % round.palette;
    const clean = resolveOrder(content, round, 0, [...recipe], 0);
    const dirty = resolveOrder(content, round, 0, [wrong, ...recipe], 0);
    expect(dirty.completed).toBe(true);
    expect(dirty.perfect).toBe(false);
    expect(dirty.mistakes).toBe(1);
    expect(dirty.score).toBeLessThan(clean.score);
  });

  it('레시피를 끝까지 못 맞추면 미완성(0점)', () => {
    const recipe = round.orders[0].recipe;
    const r = resolveOrder(content, round, 0, recipe.slice(0, recipe.length - 1), 0);
    expect(r.completed).toBe(false);
    expect(r.score).toBe(0);
  });

  it('콤보가 완성 점수를 키운다(상한까지)', () => {
    const recipe = round.orders[0].recipe;
    const c0 = resolveOrder(content, round, 0, [...recipe], 0).score;
    const c5 = resolveOrder(content, round, 0, [...recipe], 5).score;
    expect(c5).toBeGreaterThan(c0);
  });
});

describe('속도 점수(D-048)', () => {
  const round = makeServeRound(content, 1, 2);
  const recipe = round.orders[0].recipe;
  const at = (left: number, taps = [...recipe]) => resolveOrder(content, round, 0, taps, 0, NEUTRAL_SERVE_MODS, left);

  it('빨리 완성할수록 점수가 크다', () => {
    expect(at(0.3).score).toBeGreaterThan(at(0.1).score);
    expect(at(0.9).score).toBeGreaterThan(at(0.6).score);
    expect(at(5)).toEqual(at(1)); // 비율은 0..1로 자른다
  });
  it('번개 서빙은 실수 없이 기준보다 일찍 끝냈을 때만', () => {
    expect(at(content.fastAt).fast).toBe(true);
    expect(at(content.fastAt - 0.01).fast).toBe(false);
    expect(at(1, [(recipe[0] + 1) % round.palette, ...recipe]).fast).toBe(false);
    expect(at(1, recipe.slice(1)).score).toBe(0);
  });
  it('버튼을 차례로 난타하면 아무리 빨라도 동메달을 못 딴다', () => {
    for (let seed = 1; seed <= 100; seed++) {
      let total = 0;
      for (let r = 0; r < content.rounds.count; r++) {
        const target = makeServeRound(content, seed, r);
        const taps = target.orders.map((o) => Array.from({ length: o.recipe.length * target.palette }, (_, i) => target.buttonOrder[i % target.palette]));
        total += simulateRound(content, seed, r, taps, { timeLeft: taps.map(() => 0.9) }).score;
      }
      expect(serveMedal(content, total)).toBe('none');
    }
  });
});

describe('선수 스탯 보정(serveModsFromStats)', () => {
  it('밸런스(0.5)는 중립', () => {
    const m = serveModsFromStats({ power: 0.5, precision: 0.5, stability: 0.5 }, content);
    expect(m.perfectBonus).toBeCloseTo(0);
    expect(m.forgive).toBeCloseTo(0);
    expect(m.scoreMult).toBeCloseTo(1);
  });
  it('정밀↑→퍼펙트보너스↑ / 안정↑→실수경감↑ / 파워↑→배수↑', () => {
    const m = serveModsFromStats({ power: 0.85, precision: 0.85, stability: 0.85 }, content);
    expect(m.perfectBonus).toBeGreaterThan(0);
    expect(m.forgive).toBeGreaterThan(0);
    expect(m.scoreMult).toBeGreaterThan(1);
  });
  it('안정이 낮아도 forgive는 음수가 되지 않는다', () => {
    const m = serveModsFromStats({ power: 0.5, precision: 0.5, stability: 0.1 }, content);
    expect(m.forgive).toBeGreaterThanOrEqual(0);
  });
  it('statMods가 없으면 중립', () => {
    const bare = { ...content, statMods: undefined };
    expect(serveModsFromStats({ power: 1, precision: 1, stability: 0 }, bare)).toBe(NEUTRAL_SERVE_MODS);
  });
});

describe('라운드 시뮬레이션(simulateRound)', () => {
  it('완벽 플레이: 전 주문 완성+퍼펙트, 콤보=주문 수', () => {
    const r = 3;
    const round = makeServeRound(content, 5, r);
    const o = simulateRound(content, 5, r, perfectTaps(round));
    expect(o.served).toBe(round.orders.length);
    expect(o.perfects).toBe(round.orders.length);
    expect(o.failed).toBe(0);
    expect(o.maxCombo).toBe(round.orders.length);
    expect(o.score).toBeGreaterThan(0);
  });
  it('한 주문을 실수하면 콤보가 끊긴다', () => {
    const r = 1;
    const round = makeServeRound(content, 5, r);
    const taps = perfectTaps(round);
    taps[0] = [(round.orders[0].recipe[0] + 1) % round.palette, ...round.orders[0].recipe];
    const o = simulateRound(content, 5, r, taps);
    expect(o.perfects).toBe(round.orders.length - 1);
  });
  it('아무 것도 안 하면 0점(전 주문 미완성)', () => {
    const r = 2;
    const round = makeServeRound(content, 5, r);
    const o = simulateRound(content, 5, r, []);
    expect(o.score).toBe(0);
    expect(o.failed).toBe(round.orders.length);
  });
});

describe('메달', () => {
  it('구간을 올바르게 가른다', () => {
    const m = content.medals!;
    expect(serveMedal(content, m.gold)).toBe('gold');
    expect(serveMedal(content, m.silver)).toBe('silver');
    expect(serveMedal(content, m.bronze)).toBe('bronze');
    expect(serveMedal(content, m.bronze - 1)).toBe('none');
  });
  it('다음 메달까지 남은 점수', () => {
    const m = content.medals!;
    expect(servePointsToNext(content, 0)).toEqual({ tier: 'bronze', remaining: m.bronze });
    expect(servePointsToNext(content, m.gold)).toBeNull();
  });
});
