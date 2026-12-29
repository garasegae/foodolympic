import { describe, it, expect } from 'vitest';
import {
  validatePopcornContent, makePopcornRound, simulatePopcornRound, judgePopTap, popScore, nextCombo, popcornMedal, popcornPointsToNext, hashPopcorn,
  type PopcornRound, type PopTap,
} from '../src/engine/popcorn';
import raw from '../src/content/popcorn-pop.json';

const content = validatePopcornContent(raw);
const rounds = (seed: number) => Array.from({ length: content.rounds.count }, (_, r) => makePopcornRound(content, seed, r));
const react = (round: PopcornRound, sec: number): PopTap[] =>
  round.pops.filter((p) => p.kind !== 'burnt').map((p) => ({ slot: p.slot, t: p.popAt + sec }));
const game = (seed: number, taps: (round: PopcornRound) => PopTap[]) =>
  rounds(seed).reduce((st, round) => simulatePopcornRound(content, round, taps(round), st), { score: 0, combo: 0 }).score;

describe('팝콘 잡기', () => {
  it('동일 시드 → 동일 해시, 다른 시드 → 다른 배치', () => {
    expect(rounds(5).map(hashPopcorn)).toEqual(rounds(5).map(hashPopcorn));
    expect(rounds(5).map(hashPopcorn)).not.toEqual(rounds(6).map(hashPopcorn));
  });
  it('같은 칸에서 겹쳐 터지지 않고, 한꺼번에 살아 있는 수를 넘지 않는다', () => {
    for (let seed = 1; seed <= 60; seed++) for (const round of rounds(seed)) {
      expect(round.pops).toHaveLength(round.tier.pops);
      for (const p of round.pops) {
        expect(p.slot).toBeGreaterThanOrEqual(0);
        expect(p.slot).toBeLessThan(content.slots);
        const alive = round.pops.filter((q) => q.warnAt <= p.warnAt && q.endAt > p.warnAt + 1e-9);
        expect(alive.length).toBeLessThanOrEqual(round.tier.maxActive);
        expect(alive.filter((q) => q.slot === p.slot)).toHaveLength(1);
      }
    }
  });
  it('가운데로 갈수록 몰아서 터진다', () => {
    let [middle, edges] = [0, 0];
    for (let seed = 1; seed <= 40; seed++) {
      const { pops } = makePopcornRound(content, seed, 4);
      const [a, b] = [pops[0].popAt, pops[pops.length - 1].popAt];
      for (const p of pops) {
        const u = (p.popAt - a) / (b - a);
        if (u > 1 / 3 && u < 2 / 3) middle += 1; else edges += 1;
      }
    }
    expect(middle).toBeGreaterThan(edges * 0.7); // 고르면 절반(0.5)
  });
  it('시각에 따라 불발·퍼펙트·나이스, 탄 것은 감점', () => {
    const round = makePopcornRound(content, 3, 0);
    const pop = round.pops[0];
    expect(judgePopTap(round, pop, pop.popAt - 0.01)).toBe('early');
    expect(judgePopTap(round, pop, pop.popAt + round.tier.perfectSec)).toBe('perfect');
    expect(judgePopTap(round, pop, pop.popAt + round.tier.perfectSec + 0.01)).toBe('good');
    expect(judgePopTap(round, { ...pop, kind: 'burnt' }, pop.popAt + 0.1)).toBe('burnt');
    expect(popScore(content, { ...pop, kind: 'burnt' }, 'burnt', 5)).toBe(-content.scoring.burntPenalty);
    expect(popScore(content, { ...pop, kind: 'gold' }, 'perfect', 0)).toBe(popScore(content, pop, 'perfect', 0) * content.scoring.goldMult);
    expect(['perfect', 'missed', 'avoided', 'early', 'burnt'].map((o) => nextCombo(4, o as 'perfect'))).toEqual([5, 0, 4, 0, 0]);
  });
  it('빠른 반응은 금메달, 아무 데나 두드리면 메달이 없다', () => {
    for (let seed = 1; seed <= 20; seed++) {
      expect(popcornMedal(content, game(seed, (r) => react(r, 0.3)))).toBe('gold');
      const mash = game(seed, (r) => Array.from({ length: Math.floor(r.duration * 10) }, (_, i) => ({ slot: (i * 7) % content.slots, t: i / 10 })));
      expect(popcornMedal(content, mash)).toBe('none');
      expect(game(seed, () => [])).toBe(0);
    }
  });
  it('늦게 눌러도 담기지만 점수가 낮다', () => {
    expect(game(9, (r) => react(r, 0.6))).toBeLessThan(game(9, (r) => react(r, 0.3)));
  });
  it('메달까지 남은 점수', () => {
    const { gold, silver } = content.medals;
    expect(popcornPointsToNext(content, silver)).toEqual({ tier: 'gold', remaining: gold - silver });
    expect(popcornPointsToNext(content, gold)).toBeNull();
  });
});
