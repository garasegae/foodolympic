import { describe, it, expect } from 'vitest';
import {
  validateSortContent, makeSortRound, startSortRun, tapSort, canSort, sideOf, sortMedal, sortPointsToNext, hashSort, type SortRound, type SortSide,
} from '../src/engine/sort';
import raw from '../src/content/sort-rush.json';

const content = validateSortContent(raw);
const rounds = (seed: number) => Array.from({ length: content.rounds.count }, (_, r) => makeSortRound(content, seed, r));
const opposite = (s: SortSide): SortSide => (s === 'left' ? 'right' : 'left');

/** react초마다 하나씩 보낸다. pick이 어느 쪽인지 정한다. */
function play(seed: number, react: number, pick: (round: SortRound, cursor: number, t: number) => SortSide) {
  let run = startSortRun(content);
  for (const round of rounds(seed)) {
    run = startSortRun(content, run.combo, run.score);
    for (let i = 1; content.leadSec + i * react < round.tier.sec; i++) {
      const t = content.leadSec + i * react;
      if (canSort(content, round, run, t)) tapSort(content, round, run, pick(round, run.cursor, t), t);
    }
  }
  return run.score;
}
const right = (round: SortRound, cursor: number, t: number) => sideOf(round, round.items[cursor].kind, t);

describe('재료 나누기', () => {
  it('동일 시드 → 동일 해시·점수(run1==run2), 다른 시드 → 다른 줄', () => {
    expect(rounds(4).map(hashSort)).toEqual(rounds(4).map(hashSort));
    expect(rounds(4).map(hashSort)).not.toEqual(rounds(5).map(hashSort));
    expect(play(4, 0.4, right)).toBe(play(4, 0.4, right));
  });
  it('같은 쪽이 정해진 수를 넘겨 이어지지 않고, 모든 재료가 나온다', () => {
    for (let seed = 1; seed <= 40; seed++) for (const round of rounds(seed)) {
      let streak = 0;
      let last = '';
      for (const item of round.items) {
        const side = sideOf(round, item.kind, 0);
        streak = side === last ? streak + 1 : 1;
        last = side;
        expect(streak).toBeLessThanOrEqual(content.sameSideMax);
      }
      expect(new Set(round.items.map((i) => i.kind)).size).toBe(round.tier.left.length + round.tier.right.length);
    }
  });
  it('자리를 바꾸면 방향이 뒤집히고, 바꾸는 동안과 시작 전·끝난 뒤에는 입력을 받지 않는다', () => {
    const round = makeSortRound(content, 3, 2);
    const [swap] = round.tier.swapAt;
    const { kind } = round.items[0];
    expect(sideOf(round, kind, swap)).toBe(opposite(sideOf(round, kind, swap - 0.01)));
    const run = startSortRun(content);
    expect([0, swap + 0.1, round.tier.sec].map((t) => canSort(content, round, run, t))).toEqual([false, false, false]);
    expect(canSort(content, round, run, swap + content.swapSec + 0.01)).toBe(true);
  });
  it('자리를 바꾸느라 기다린 시간은 퍼펙트 판정에서 뺀다', () => {
    const round = makeSortRound(content, 3, 2);
    const run = startSortRun(content);
    const [swap] = round.tier.swapAt;
    tapSort(content, round, run, right(round, 0, swap - 0.1), swap - 0.1);
    const t = swap + content.swapSec + 0.3;
    expect(tapSort(content, round, run, right(round, 1, t), t)?.outcome).toBe('perfect');
  });
  it('틀리면 감점·콤보 끊김·잠깐 멈춤, 점수는 0 아래로 내려가지 않는다', () => {
    const round = makeSortRound(content, 3, 0);
    const run = startSortRun(content, 5, 30);
    const t = content.leadSec + 0.2;
    expect(tapSort(content, round, run, opposite(right(round, 0, t)), t)).toMatchObject({ outcome: 'wrong', score: -30 });
    expect(run).toMatchObject({ combo: 0, score: 0, cursor: 1 });
    expect(canSort(content, round, run, t + content.stunSec - 0.01)).toBe(false);
    expect(canSort(content, round, run, t + content.stunSec + 0.01)).toBe(true);
  });
  it('빠르고 정확하면 금, 마구 누르거나 가만히 있으면 메달이 없다', () => {
    for (let seed = 1; seed <= 20; seed++) {
      expect(sortMedal(content, play(seed, 0.4, right))).toBe('gold');
      expect(play(seed, 0.4, right)).toBeGreaterThan(play(seed, 0.7, right));
      expect(sortMedal(content, play(seed, 0.12, (_r, cursor) => (cursor % 2 ? 'left' : 'right')))).toBe('none');
    }
  });
  it('한 재료가 양쪽 상자에 있는 데이터는 막는다', () => {
    const tiers = raw.rounds.tiers.map((t) => ({ ...t, right: [...t.right, t.left[0]] }));
    expect(() => validateSortContent({ ...raw, rounds: { ...raw.rounds, tiers } })).toThrow();
  });
  it('시간 안에 줄이 바닥나지 않는다(아주 빨라도)', () => {
    for (const t of content.rounds.tiers) expect(content.queue).toBeGreaterThan(t.sec / 0.1);
  });
  it('메달까지 남은 점수', () => {
    const { gold, silver } = content.medals;
    expect(sortPointsToNext(content, silver)).toEqual({ tier: 'gold', remaining: gold - silver });
    expect(sortPointsToNext(content, gold)).toBeNull();
  });
});
