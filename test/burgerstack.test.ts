import { describe, it, expect } from 'vitest';
import rawContent from '../src/content/burger-stack.json';
import {
  validateBurgerContent,
  makeBurgerRound,
  sliderX,
  resolveDrop,
  stackCollapsed,
  canReturnToCenter,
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

function outcomeHash(seed: number, dropTimes: number[][]): number {
  const flat: number[] = [];
  for (let r = 0; r < dropTimes.length; r++) {
    const o = simulateRound(content, seed, r, dropTimes[r]);
    flat.push(o.score, o.perfects, o.toppled ? 1 : 0, o.maxCombo, o.stack.length);
    for (const layer of o.stack) flat.push(layer.cx, layer.halfW);
  }
  return hashNumbers(flat);
}

// 고정 입력 스크립트(라운드 5개 × 각 8드롭). 의도적으로 불규칙한 시각.
const SCRIPT: number[][] = Array.from({ length: content.rounds.count }, (_, r) =>
  Array.from({ length: content.rounds.layersPerRound }, (_, i) => 0.17 + i * 0.31 + r * 0.05),
);

/** 라운드에서 |sliderX-cx|<=eps(중앙 퍼펙트)인 첫 시각을 찾는다. */
function perfectTime(seed: number, ri: number): number {
  const round = makeBurgerRound(content, seed, ri);
  for (let k = 0; k <= 4000; k++) {
    const t = k * 0.001;
    if (Math.abs(sliderX(round, t) - content.base.cx) <= content.perfectEps) return t;
  }
  return 0;
}

/** 라운드에서 한 층만으로도 무게중심이 베이스를 벗어나는(=즉시 쓰러짐) 첫 시각. */
function toppleTime(seed: number, ri: number): number {
  const round = makeBurgerRound(content, seed, ri);
  for (let k = 0; k <= 4000; k++) {
    const t = k * 0.001;
    if (Math.abs(sliderX(round, t) - content.base.cx) > content.base.halfWidth + 2) return t;
  }
  return -1;
}

describe('burger-stack content', () => {
  it('스키마를 통과한다', () => {
    expect(content.rounds.tiers.length).toBeGreaterThanOrEqual(1);
    expect(content.rounds.count).toBeGreaterThan(0);
    expect(content.medals).toBeDefined();
  });

  it('슬라이더 움직임은 예측 가능 — 전 라운드 사인 흔들림 0(일정 속도 왕복)', () => {
    for (const tier of content.rounds.tiers) {
      expect(tier.sway).toBe(0);
      expect(tier.swayFreq).toBe(0);
    }
  });

  it('후반일수록 빠르고 조각이 좁다(난이도=속도↑·폭↓, 예고 없는 흔들림 아님)', () => {
    const t = content.rounds.tiers;
    for (let i = 1; i < t.length; i++) {
      expect(t[i].speed).toBeGreaterThan(t[i - 1].speed);
      expect(t[i].halfWidth).toBeLessThanOrEqual(t[i - 1].halfWidth);
    }
    expect(t[t.length - 1].halfWidth).toBeLessThan(t[0].halfWidth);
  });

  it('sway=0이면 슬라이더는 순수 삼각파(일정 속도) — 속도 일정 구간 확인', () => {
    const round = makeBurgerRound(content, 7, 4);
    expect(round.sway).toBe(0);
    // 삼각파는 꺾이는 지점을 빼면 |속도|가 일정하다. 꺾임을 피한 창에서 연속 속도가 같다.
    const period = (4 * round.travelHalf) / round.speed;
    const dt = 0.001;
    const t0 = period * 0.3; // 상승 구간 내부(꺾임 회피)
    const speeds: number[] = [];
    for (let i = 0; i < 5; i++) {
      const a = sliderX(round, t0 + i * dt);
      const b = sliderX(round, t0 + (i + 1) * dt);
      speeds.push(Math.abs(b - a) / dt);
    }
    for (const v of speeds) expect(v).toBeCloseTo(round.speed, 1);
  });
});

describe('결정론', () => {
  it('같은 시드·입력 → 같은 해시 (run1 == run2)', () => {
    expect(outcomeHash(12345, SCRIPT)).toBe(outcomeHash(12345, SCRIPT));
  });

  it('다른 시드 → 다른 결과(슬라이더 위상 분기)', () => {
    expect(outcomeHash(12345, SCRIPT)).not.toBe(outcomeHash(67890, SCRIPT));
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
        expect(Math.abs(sliderX(round, t) - round.cx)).toBeLessThanOrEqual(limit);
      }
    }
  });
});

describe('무게중심 쓰러짐 판정(stackCollapsed)', () => {
  it('받침 안에 쌓인 탑은 안 무너진다', () => {
    const stable: StackLayer[] = [
      { cx: 360, halfW: 150 },
      { cx: 372, halfW: 150 },
      { cx: 350, halfW: 150 },
    ];
    expect(stackCollapsed(content, stable)).toBe(false);
  });

  it('위쪽 무게중심이 받침 밑면을 벗어나면 무너진다', () => {
    // 한 층만 크게 옆으로: 무게중심(=그 층 중심)이 베이스 우측 끝 밖.
    const over: StackLayer[] = [{ cx: content.base.cx + content.base.halfWidth + 5, halfW: 150 }];
    expect(stackCollapsed(content, over)).toBe(true);
  });

  it('받침과 접촉이 전혀 없으면 무너진다(공중 부양 불가)', () => {
    const floating: StackLayer[] = [
      { cx: 360, halfW: 150 },
      { cx: 360 + 320, halfW: 150 }, // 아래 층과 겹침 0
    ];
    expect(stackCollapsed(content, floating)).toBe(true);
  });

  it('grace(안정)는 경계 전복을 관용한다', () => {
    const edge: StackLayer[] = [{ cx: content.base.cx + content.base.halfWidth + 8, halfW: 150 }];
    expect(stackCollapsed(content, edge, 0)).toBe(true);
    expect(stackCollapsed(content, edge, 20)).toBe(false);
  });
});

describe('낙하 판정(resolveDrop) — 폭 유지·쓰러짐', () => {
  const round = makeBurgerRound(content, 1, 0);

  it('정중앙 드롭은 퍼펙트 — 폭 유지, 베이스 중심에 안착', () => {
    const r = resolveDrop(content, round, [], content.base.cx, 0);
    expect(r.perfect).toBe(true);
    expect(r.toppled).toBe(false);
    expect(r.placed).toEqual({ cx: content.base.cx, halfW: round.halfWidth });
  });

  it('재료는 잘리지 않는다 — 빗나가도 폭은 그대로, 중심은 드롭 위치', () => {
    const dropX = content.base.cx + content.perfectEps + 40;
    const r = resolveDrop(content, round, [], dropX, 0);
    expect(r.perfect).toBe(false);
    expect(r.toppled).toBe(false);
    expect(r.placed).toEqual({ cx: dropX, halfW: round.halfWidth }); // 폭 유지, cx=dropX
  });

  it('한 층만으로 무게중심이 베이스를 벗어나면 즉시 쓰러짐', () => {
    const dropX = content.base.cx + content.base.halfWidth + 6;
    const r = resolveDrop(content, round, [], dropX, 0);
    expect(r.toppled).toBe(true);
    expect(r.placed).toBeNull();
    expect(r.score).toBe(0);
  });

  it('같은 방향으로 계속 빗나가면 결국 무너진다(누적 균형)', () => {
    // 매번 +40px 씩 같은 방향으로 얹으면 아래쪽 관절의 무게중심이 서서히 밀려 붕괴.
    const stack: StackLayer[] = [];
    let toppledAt = -1;
    for (let i = 0; i < 20; i++) {
      const dropX = content.base.cx + i * 40;
      const r = resolveDrop(content, round, stack, dropX, 0);
      if (r.toppled) { toppledAt = i; break; }
      stack.push(r.placed as StackLayer);
    }
    expect(toppledAt).toBeGreaterThan(0); // 즉시(0층)는 아니고, 쌓다가 무너진다
    expect(toppledAt).toBeLessThan(20);
  });

  it('퍼펙트는 윗층이 아니라 처음 중심 기준이다', () => {
    const { cx } = content.base;
    const skewed: StackLayer[] = [{ cx: cx + 60, halfW: round.halfWidth }];
    expect(resolveDrop(content, round, skewed, cx + 60, 0).perfect).toBe(false); // 삐뚤어진 윗층에 맞춤
    expect(resolveDrop(content, round, skewed, cx, 0).perfect).toBe(true); // 중심으로 되돌림
  });

  it('조금씩 한쪽으로 밀리면 퍼펙트가 이어지지 않는다', () => {
    const stack: StackLayer[] = [];
    const step = content.perfectEps - 1;
    const perfects = [1, 2, 3, 4].map((n) => {
      const r = resolveDrop(content, round, stack, content.base.cx + step * n, 0);
      stack.push(r.placed as StackLayer);
      return r.perfect;
    });
    expect(perfects).toEqual([true, false, false, false]);
  });

  it('중심으로 되돌리면 쏠림이 줄어든다', () => {
    const { cx } = content.base;
    const first = resolveDrop(content, round, [], cx + 90, 0);
    const back = resolveDrop(content, round, [first.placed as StackLayer], cx, 0);
    expect(Math.abs(back.lean)).toBeLessThan(Math.abs(first.lean));
  });

  it('무너질 때 관절과 방향을 알려준다', () => {
    const { cx, halfWidth } = content.base;
    expect(resolveDrop(content, round, [], cx - halfWidth - 6, 0).collapse).toEqual({ joint: 0, dir: -1 });
    // 1층은 버티고, 그 위 층만 1층의 오른쪽 끝을 벗어난다.
    const narrow: StackLayer[] = [{ cx, halfW: 60 }];
    expect(resolveDrop(content, round, narrow, cx + 80, 0).collapse).toEqual({ joint: 1, dir: 1 });
    expect(resolveDrop(content, round, [], cx, 0).collapse).toBeNull();
  });

  it('버티는 탑의 쏠림과 위태로움은 한계(1)를 넘지 않는다', () => {
    const stack: StackLayer[] = [];
    for (let i = 1; i <= 20; i++) {
      const r = resolveDrop(content, round, stack, content.base.cx + i * 34, 0);
      if (r.toppled) break;
      stack.push(r.placed as StackLayer);
      expect(Math.abs(r.lean)).toBeLessThanOrEqual(1);
      expect(r.lean).toBeGreaterThan(0);
      expect(r.danger).toBeLessThanOrEqual(1);
      expect(r.danger).toBeGreaterThanOrEqual(r.lean);
    }
  });

  it('lean은 쌓인 탑의 쏠림 방향·정도를 나타낸다', () => {
    const centered = resolveDrop(content, round, [], content.base.cx, 0);
    expect(centered.lean).toBeCloseTo(0);
    const right = resolveDrop(content, round, [{ cx: 400, halfW: 150 }], 420, 0);
    expect(right.lean).toBeGreaterThan(0); // 오른쪽으로 쏠림
  });
});

describe('캐릭터 보정(BurgerMods)', () => {
  const round = makeBurgerRound(content, 7, 0);

  it('precision(perfectEps 가산)은 퍼펙트 창을 넓힌다', () => {
    const x = content.base.cx + content.perfectEps + 8;
    expect(resolveDrop(content, round, [], x, 0, NEUTRAL_BURGER_MODS).perfect).toBe(false);
    expect(resolveDrop(content, round, [], x, 0, { perfectEps: 20, grace: 0, scoreMult: 1 }).perfect).toBe(true);
  });

  it('stability(grace)는 경계에서 쓰러지지 않게 한다', () => {
    const x = content.base.cx + content.base.halfWidth + 10; // 중립이면 쓰러짐
    expect(resolveDrop(content, round, [], x, 0, NEUTRAL_BURGER_MODS).toppled).toBe(true);
    expect(resolveDrop(content, round, [], x, 0, { perfectEps: 0, grace: 24, scoreMult: 1 }).toppled).toBe(false);
  });

  it('scoreMult는 점수를 비례 증가(퍼펙트 기준)', () => {
    const x = content.base.cx;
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

describe('라운드 시뮬레이션(simulateRound)', () => {
  it('탑이 쓰러지면 그 즉시 라운드가 끝난다', () => {
    const seed = 5;
    const ri = 4;
    const pT = perfectTime(seed, ri);
    const tT = toppleTime(seed, ri);
    expect(tT).toBeGreaterThanOrEqual(0); // 이 라운드는 쓰러짐이 도달 가능해야 한다
    const o = simulateRound(content, seed, ri, [pT, tT, pT, pT]);
    expect(o.toppled).toBe(true);
    expect(o.drops.length).toBeLessThan(4); // 쓰러진 뒤 입력은 처리되지 않는다
    expect(o.stack.length).toBe(1); // 첫 퍼펙트 1층만 남는다
    expect(o.drops.at(-1)?.toppled).toBe(true);
  });

  it('안 쓰러지면 입력 끝까지 쌓는다', () => {
    const seed = 5;
    const ri = 0;
    const pT = perfectTime(seed, ri);
    const times = Array.from({ length: content.rounds.layersPerRound }, () => pT);
    const o = simulateRound(content, seed, ri, times);
    expect(o.toppled).toBe(false);
    expect(o.stack.length).toBe(times.length);
    expect(o.perfects).toBe(times.length);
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

describe('가운데로 되돌릴 수 있는지(안내 문구의 근거)', () => {
  const round = makeBurgerRound(content, 1, 3);
  const at = (xs: number[]): StackLayer[] => xs.map((cx) => ({ cx, halfW: round.halfWidth }));

  it('조금 밀린 탑은 가운데가 안전하다', () => {
    expect(canReturnToCenter(content, round, at([380, 400, 420]))).toBe(true);
  });

  it('너무 밀린 탑은 가운데에 놓으면 미끄러지므로 안전하지 않다', () => {
    const tower = at([372, 404, 438, 470, 500, 528]);
    expect(stackCollapsed(content, tower)).toBe(false);
    expect(canReturnToCenter(content, round, tower)).toBe(false);
    expect(resolveDrop(content, round, tower, content.base.cx, 0).toppled).toBe(true);
  });

  it('빈 탑은 항상 안전하고 입력을 바꾸지 않는다', () => {
    const empty: StackLayer[] = [];
    expect(canReturnToCenter(content, round, empty)).toBe(true);
    expect(empty).toHaveLength(0);
  });
});
