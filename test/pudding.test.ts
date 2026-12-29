import { describe, it, expect } from 'vitest';
import {
  validatePuddingContent, startPuddingRound, stepPudding, simulatePuddingRound, puddingMedal, puddingPointsToNext, hashPudding, type PuddingRun,
} from '../src/engine/pudding';
import raw from '../src/content/pudding-carry.json';

const content = validatePuddingContent(raw);
const none = () => 0;

/** 일정 시간(sec)에 걸쳐 부드럽게(시작·끝을 천천히) 도착 자리까지 끈다. */
function glide(sec: number) {
  let index = -1;
  let t = 0;
  let from = 0;
  let sent = 0;
  return (run: Readonly<PuddingRun>) => {
    if (run.phase !== 'carry') return 0;
    if (run.index !== index) { index = run.index; t = 0; sent = 0; from = run.x; }
    t += 1 / content.tickHz;
    const u = Math.min(1, t / sec);
    const goal = (run.spot - from) / content.plate.dragGain * (10 * u ** 3 - 15 * u ** 4 + 6 * u ** 5);
    const dx = goal - sent;
    sent = goal;
    return dx;
  };
}
const play = (sec: number, seed = 7) => Array.from({ length: content.rounds.count }, (_, r) => simulatePuddingRound(content, seed, r, glide(sec)));
const total = (runs: PuddingRun[]) => runs.reduce((sum, r) => sum + r.score, 0);

describe('푸딩 나르기', () => {
  it('라운드 수와 단계 수가 같고, 뒤로 갈수록 높이 쌓이고 천천히 크게 휘청인다', () => {
    const { tiers, count } = content.rounds;
    expect(tiers).toHaveLength(count);
    expect(tiers[4].layers).toBeGreaterThan(tiers[0].layers);
    expect(tiers[4].omega).toBeLessThan(tiers[0].omega);
    for (const t of tiers) expect(t.parSec < t.slowSec && t.slowSec < t.limitSec).toBe(true);
  });
  it('동일 시드·입력 → 동일 해시(run1==run2), 다른 시드 → 다른 결과', () => {
    const run = (seed: number) => hashPudding(simulatePuddingRound(content, seed, 2, glide(1.3)));
    expect(run(11)).toBe(run(11));
    expect(run(11)).not.toBe(run(12));
  });
  it('도착 자리를 놓을 수 없는 최소 거리는 데이터 검증에서 막는다', () => {
    expect(() => validatePuddingContent({ ...raw, delivery: { ...raw.delivery, minDistance: 265 } })).toThrow();
  });
  it('도착 자리는 늘 접시가 갈 수 있는 곳이고 충분히 떨어져 있다', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const run = startPuddingRound(content, seed, 0);
      let index = -1;
      const drive = glide(1.4);
      while (run.phase !== 'over') {
        if (run.phase === 'carry' && run.index !== index) {
          index = run.index;
          expect(Math.abs(run.spot - run.x)).toBeGreaterThanOrEqual(content.delivery.minDistance - 1e-6);
          expect(run.spot).toBeGreaterThanOrEqual(content.plate.minX);
          expect(run.spot).toBeLessThanOrEqual(content.plate.maxX);
        }
        stepPudding(content, run, drive(run));
      }
    }
  });
  it('부드럽게 끌면 모두 배달되고, 확 끌면 쓰러진다', () => {
    expect(play(1.4).flatMap((r) => r.outcomes).every((o) => o === 'perfect' || o === 'good')).toBe(true);
    const yank = [7, 8, 9, 10].flatMap((seed) => play(0.12, seed));
    const outcomes = yank.flatMap((r) => r.outcomes);
    expect(outcomes.filter((o) => o === 'fell').length).toBeGreaterThan(outcomes.length / 5);
    expect(total(yank)).toBeLessThan(total([7, 8, 9, 10].flatMap((seed) => play(1.4, seed))) * 0.7);
  });
  it('적당히 빠른 것이 너무 느린 것보다, 또 너무 급한 것보다 점수가 높다', () => {
    expect(total(play(1.4))).toBeGreaterThan(total(play(2.6)));
    expect(total(play(1.4))).toBeGreaterThan(total(play(0.4)));
  });
  it('가만히 두면 쓰러지지 않고 시간이 지나 놓친다', () => {
    const run = simulatePuddingRound(content, 3, 4, none);
    expect(run.outcomes).toEqual(Array(content.rounds.tiers[4].puddings).fill('late'));
    expect(run.score).toBe(0);
  });
  it('쓰러지면 콤보가 끊기고 다음 푸딩으로 이어진다', () => {
    const run = simulatePuddingRound(content, 5, 0, (r) => (r.index === 1 ? (r.carried % 80 < 40 ? 12 : -12) : 0), 3);
    expect(run.outcomes).toHaveLength(content.rounds.tiers[0].puddings);
    expect(run.outcomes[1]).toBe('fell');
    expect(run.combo).toBe(0);
  });
  it('메달 경계와 남은 점수', () => {
    const { gold, silver, bronze } = content.medals;
    expect([gold, gold - 1, silver - 1, bronze - 1].map((s) => puddingMedal(content, s))).toEqual(['gold', 'silver', 'bronze', 'none']);
    expect(puddingPointsToNext(content, gold)).toBeNull();
    expect(puddingPointsToNext(content, silver)).toEqual({ tier: 'gold', remaining: gold - silver });
  });
});
