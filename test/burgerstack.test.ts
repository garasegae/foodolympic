import { describe, it, expect } from 'vitest';
import rawContent from '../src/content/burger-stack.json';
import {
  validateBurgerContent,
  makeBurgerRound,
  sliderX,
  resolveDrop,
  simulateRound,
  burgerMedal,
  burgerPointsToNext,
  burgerModsFromStats,
  NEUTRAL_BURGER_MODS,
  type BurgerContent,
  type StackLayer,
} from '../src/engine/burgerstack';

const content: BurgerContent = validateBurgerContent(rawContent);

/** 결과를 단일 정수 해시(FNV-1a 변형)로 접는다. */
function hashNumbers(nums: number[]): number {
  let h = 0x811c9dc5;
  for (const n of nums) {
    // 소수점 유지를 위해 1000배 반올림 후 정수화
    const q = Math.round(n * 1000) | 0;
    h ^= q & 0xffffffff;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function outcomeHash(
  seed: number,
  dropTimes: number[][],
): number {
  const flat: number[] = [];
  for (let r = 0; r < dropTimes.length; r++) {
    const o = simulateRound(content, seed, r, dropTimes[r]);
    flat.push(o.score, o.perfects, o.misses, o.maxCombo, o.stack.length);
    for (const layer of o.stack) flat.push(layer.cx, layer.halfW);
  }
  return hashNumbers(flat);
}

// 고정 입력 스크립트(라운드 5개 × 각 8드롭). 의도적으로 불규칙한 시각.
const SCRIPT: number[][] = Array.from({ length: content.rounds.count }, (_, r) =>
  Array.from({ length: content.rounds.layersPerRound }, (_, i) => 0.17 + i * 0.31 + r * 0.05),
);

describe('burger-stack content', () => {
  it('스키마를 통과한다', () => {
    expect(content.rounds.tiers.length).toBeGreaterThanOrEqual(1);
    expect(content.rounds.count).toBeGreaterThan(0);
    expect(content.medals).toBeDefined();
  });
});

describe('결정론', () => {
  it('같은 시드·입력 → 같은 해시 (run1 == run2)', () => {
    const run1 = outcomeHash(12345, SCRIPT);
    const run2 = outcomeHash(12345, SCRIPT);
    expect(run1).toBe(run2);
  });

  it('다른 시드 → 다른 결과(슬라이더 위상 분기)', () => {
    const a = outcomeHash(12345, SCRIPT);
    const b = outcomeHash(67890, SCRIPT);
    expect(a).not.toBe(b);
  });

  it('stopOnMiss=true는 첫 미스에서 라운드를 끝낸다', () => {
    // 후반 라운드(재료 반폭<베이스)라 극단 타이밍은 베이스를 벗어나 miss 가능.
    const ri = 4;
    const round = makeBurgerRound(content, 5, ri);
    const sum = content.base.halfWidth + round.halfWidth;
    const perfectT = (() => {
      for (let k = 0; k <= 2000; k++) {
        const t = k * 0.002;
        if (Math.abs(sliderX(round, t) - content.base.cx) <= content.perfectEps) return t;
      }
      return 0;
    })();
    const missT = (() => {
      for (let k = 0; k <= 2000; k++) {
        const t = k * 0.002;
        if (Math.abs(sliderX(round, t) - content.base.cx) >= sum + 2) return t;
      }
      return -1;
    })();
    expect(missT).toBeGreaterThanOrEqual(0); // 이 라운드는 미스가 도달 가능해야 한다

    const times = [perfectT, missT, perfectT, perfectT];
    const stopped = simulateRound(content, 5, ri, times, { stopOnMiss: true });
    const open = simulateRound(content, 5, ri, times, { stopOnMiss: false });
    expect(stopped.endedOnMiss).toBe(true);
    expect(stopped.drops.length).toBeLessThan(times.length);
    expect(open.endedOnMiss).toBe(false);
    expect(open.drops.length).toBe(times.length);
  });

  it('sliderX는 시간의 순수 함수 — 같은 입력 같은 출력', () => {
    const round = makeBurgerRound(content, 999, 2);
    for (const t of [0, 0.123, 0.75, 1.4, 3.3]) {
      expect(sliderX(round, t)).toBe(sliderX(round, t));
    }
  });

  it('슬라이더는 왕복 범위를 벗어나지 않는다(sway 포함 경계)', () => {
    for (let r = 0; r < content.rounds.count; r++) {
      const round = makeBurgerRound(content, 42, r);
      const limit = round.travelHalf + round.sway + 0.001;
      for (let k = 0; k <= 200; k++) {
        const t = (k / 200) * 8;
        const dx = sliderX(round, t) - round.cx;
        expect(Math.abs(dx)).toBeLessThanOrEqual(limit);
      }
    }
  });
});

describe('낙하 판정', () => {
  const round = makeBurgerRound(content, 1, 0);
  const baseStack: StackLayer[] = [];

  it('정중앙 드롭은 퍼펙트 — 폭 유지', () => {
    const r = resolveDrop(content, round, baseStack, content.base.cx, 0);
    expect(r.perfect).toBe(true);
    expect(r.miss).toBe(false);
    // 퍼펙트는 받침(베이스) 폭을 유지
    expect(r.placed?.halfW).toBe(content.base.halfWidth);
    expect(r.placed?.cx).toBe(content.base.cx);
  });

  it('빗나간 드롭은 폭이 줄고 중심이 드롭쪽으로 이동', () => {
    const off = content.perfectEps + 40;
    const r = resolveDrop(content, round, baseStack, content.base.cx + off, 0);
    expect(r.perfect).toBe(false);
    expect(r.miss).toBe(false);
    expect(r.placed!.halfW).toBeLessThan(content.base.halfWidth);
    expect(r.placed!.cx).toBeGreaterThan(content.base.cx);
  });

  it('넓은 재료가 좁아진 받침을 덮으면 받침의 양쪽 끝 안에 안착한다', () => {
    const support = { cx: 380, halfW: 90 };
    const r = resolveDrop(content, round, [support], 410, 0);
    expect(r.perfect).toBe(false);
    expect(r.overlap).toBe(180);
    expect(r.placed).toEqual(support);
  });

  it('후반 라운드 퍼펙트에서도 떨어뜨린 재료의 폭이 늘지 않는다', () => {
    const later = makeBurgerRound(content, 1, 4);
    const r = resolveDrop(content, later, baseStack, content.base.cx, 0);
    expect(r.perfect).toBe(true);
    expect(r.placed).toEqual({ cx: content.base.cx, halfW: later.halfWidth });
  });

  it('가장자리 최소 폭 보정은 받침 안쪽을 향한다', () => {
    const support = { cx: 375, halfW: 50 };
    for (const dir of [-1, 1]) {
      const x = support.cx + dir * (support.halfW + round.halfWidth - 2);
      const r = resolveDrop(content, round, [support], x, 0);
      expect(r.overlap).toBe(2);
      expect(r.placed).toEqual({
        cx: support.cx + dir * (support.halfW - content.minHalfWidth),
        halfW: content.minHalfWidth,
      });
    }
  });

  it('받침을 완전히 벗어나면 miss', () => {
    const off = content.base.halfWidth + round.halfWidth + 10;
    const r = resolveDrop(content, round, baseStack, content.base.cx + off, 0);
    expect(r.miss).toBe(true);
    expect(r.placed).toBeNull();
    expect(r.score).toBe(0);
  });

  it('남은 층은 항상 받침 폭 안에 들어온다', () => {
    const off = 60;
    const r = resolveDrop(content, round, baseStack, content.base.cx + off, 0);
    const left = r.placed!.cx - r.placed!.halfW;
    const right = r.placed!.cx + r.placed!.halfW;
    expect(left).toBeGreaterThanOrEqual(content.base.cx - content.base.halfWidth - 0.001);
    expect(right).toBeLessThanOrEqual(content.base.cx + content.base.halfWidth + 0.001);
  });
});

describe('캐릭터 보정(BurgerMods)', () => {
  const round = makeBurgerRound(content, 7, 0);
  it('precision(perfectEps 가산)은 퍼펙트 창을 넓힌다', () => {
    const off = content.perfectEps + 8;
    const x = content.base.cx + off;
    const neutral = resolveDrop(content, round, [], x, 0, NEUTRAL_BURGER_MODS);
    const precise = resolveDrop(content, round, [], x, 0, { perfectEps: 20, grace: 0, scoreMult: 1 });
    expect(neutral.perfect).toBe(false);
    expect(precise.perfect).toBe(true);
  });

  it('stability(grace)는 가장자리에서 살아남게 한다', () => {
    const off = content.base.halfWidth + round.halfWidth + 6; // 중립이면 miss
    const x = content.base.cx + off;
    const neutral = resolveDrop(content, round, [], x, 0, NEUTRAL_BURGER_MODS);
    const stable = resolveDrop(content, round, [], x, 0, { perfectEps: 0, grace: 20, scoreMult: 1 });
    expect(neutral.miss).toBe(true);
    expect(stable.miss).toBe(false);
  });

  it('scoreMult는 점수를 비례 증가(퍼펙트 기준)', () => {
    const x = content.base.cx; // 퍼펙트
    const a = resolveDrop(content, round, [], x, 0, NEUTRAL_BURGER_MODS);
    const b = resolveDrop(content, round, [], x, 0, { perfectEps: 0, grace: 0, scoreMult: 2 });
    expect(b.score).toBe(Math.round(a.score * 2));
  });
});

describe('선수 스탯 보정(burgerModsFromStats)', () => {
  it('밸런스(0.5/0.5/0.5)는 중립', () => {
    const m = burgerModsFromStats({ power: 0.5, precision: 0.5, stability: 0.5 }, content);
    expect(m.perfectEps).toBeCloseTo(0);
    expect(m.grace).toBeCloseTo(0);
    expect(m.scoreMult).toBeCloseTo(1);
  });

  it('정밀↑ → 퍼펙트 창 확대 / 파워↑ → 점수 배수↑ / 안정↓ → 관용↓', () => {
    const tech = burgerModsFromStats({ power: 0.35, precision: 0.85, stability: 0.3 }, content);
    expect(tech.perfectEps).toBeGreaterThan(0);
    expect(tech.scoreMult).toBeLessThan(1);

    const powerType = burgerModsFromStats({ power: 0.85, precision: 0.4, stability: 0.25 }, content);
    expect(powerType.scoreMult).toBeGreaterThan(1);
    expect(powerType.grace).toBeLessThan(0);
  });

  it('statMods가 없으면 중립', () => {
    const bare = { ...content, statMods: undefined };
    expect(burgerModsFromStats({ power: 1, precision: 1, stability: 0 }, bare)).toBe(NEUTRAL_BURGER_MODS);
  });
});

describe('메달', () => {
  it('구간을 올바르게 가른다', () => {
    const m = content.medals!;
    expect(burgerMedal(content, m.gold)).toBe('gold');
    expect(burgerMedal(content, m.silver)).toBe('silver');
    expect(burgerMedal(content, m.bronze)).toBe('bronze');
    expect(burgerMedal(content, m.bronze - 1)).toBe('none');
  });

  it('다음 메달까지 남은 점수', () => {
    const m = content.medals!;
    expect(burgerPointsToNext(content, 0)).toEqual({ tier: 'bronze', remaining: m.bronze });
    expect(burgerPointsToNext(content, m.gold)).toBeNull();
  });
});
