import { describe, it, expect } from 'vitest';
import { makeRng } from '../src/engine/rng';
import { aimToVelocity, simulateThrow, hashTrajectory, validateContent } from '../src/engine/sim';
import { generateRound, plateCenterX, obstaclePos } from '../src/engine/level';
import { validateCharacters, resolveMods } from '../src/engine/characters';
import { medalFor, pointsToNextMedal } from '../src/engine/medal';
import rawContent from '../src/content/sushi-toss.json';
import rawChars from '../src/content/characters.json';

const content = validateContent(rawContent);
const chars = validateCharacters(rawChars);
const byId = (id: string) => chars.roster.find((c) => c.id === id)!;
const SEED = 20261212;
const r0 = generateRound(content, SEED, 0); // 정적
const r4 = generateRound(content, SEED, 4); // 바람+이동+장애물

describe('RNG 결정론', () => {
  it('같은 시드 → 같은 수열', () => {
    const a = makeRng(12345), b = makeRng(12345);
    const seqA = Array.from({ length: 50 }, () => a.next());
    const seqB = Array.from({ length: 50 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });
  it('출력은 [0,1) 범위', () => {
    const r = makeRng(999);
    for (let i = 0; i < 1000; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('라운드 생성 결정론', () => {
  it('같은 (seed, index) → 같은 RoundState', () => {
    expect(generateRound(content, SEED, 4)).toEqual(generateRound(content, SEED, 4));
  });
  it('tier 0은 정적(바람0·이동없음·장애물0)', () => {
    expect(r0.wind).toBe(0);
    expect(r0.plates.every((p) => !p.motion)).toBe(true);
    expect(r0.obstacles.length).toBe(0);
  });
  it('tier 4는 바람≠0·이동접시 (장애물은 현재 비활성)', () => {
    expect(r4.wind).not.toBe(0);
    expect(r4.plates.some((p) => !!p.motion)).toBe(true);
    expect(r4.obstacles.length).toBe(0); // 장애물 요소 비활성(난이도는 바람·이동으로)
  });
  it('이동 위치 함수도 결정론 (같은 t → 같은 값)', () => {
    expect(plateCenterX(r4.plates[0], 1.23)).toBe(plateCenterX(r4.plates[0], 1.23));
    // 장애물 위치 함수 결정론(엔진 로직은 유지 — 합성 장애물로 검증)
    const ob = { x: 300, y: 600, r: 28, motion: { amp: 100, freq: 0.3, phase: 1.1 } };
    expect(obstaclePos(ob, 2.0)).toEqual(obstaclePos(ob, 2.0));
  });
});

describe('초밥 시뮬 결정론', () => {
  it('같은 속도·라운드·t0 → 같은 궤적 해시 (run1 == run2)', () => {
    const v = { x: -400, y: -1800 };
    const a = simulateThrow(content, r4, v, 0.5);
    const b = simulateThrow(content, r4, v, 0.5);
    expect(hashTrajectory(a.points)).toBe(hashTrajectory(b.points));
    expect(a.landing).toEqual(b.landing);
  });
  it('드래그 → 속도 변환 결정론, 아래로 당기면 위로 발사', () => {
    const drag = { x: 40, y: 180 };
    expect(aimToVelocity(content, drag)).toEqual(aimToVelocity(content, drag));
    expect(aimToVelocity(content, drag).velocity.y).toBeLessThan(0);
  });
  it('최소 드래그 미만 → 발사 안 됨', () => {
    const { velocity } = aimToVelocity(content, { x: 2, y: 3 });
    expect(velocity).toEqual({ x: 0, y: 0 });
    expect(simulateThrow(content, r0, velocity).landing.kind).toBe('miss');
  });
});

describe('난이도 요소 효과', () => {
  it('바람은 궤적을 바꾼다 (정적 r0 vs 바람 r4 비교용 가짜 라운드)', () => {
    const v = { x: 0, y: -1900 };
    const noWind = simulateThrow(content, { ...r0, wind: 0 }, v, 0);
    const wind = simulateThrow(content, { ...r0, wind: 600 }, v, 0);
    expect(hashTrajectory(noWind.points)).not.toBe(hashTrajectory(wind.points));
  });
  it('경로를 막는 장애물에 맞으면 obstacle 미스', () => {
    // 발사점 바로 위에 큰 장애물을 둬서 반드시 충돌
    const blocked = {
      ...r0,
      obstacles: [{ x: content.launch.x, y: content.launch.y - 220, r: 120 }],
    };
    const res = simulateThrow(content, blocked, { x: 0, y: -1900 }, 0);
    expect(res.landing.kind).toBe('miss');
    expect(res.landing.reason).toBe('obstacle');
  });
  it('정적 라운드에서 명중이 가능하다', () => {
    let hit = false;
    for (let vx = -500; vx <= 500 && !hit; vx += 20)
      for (let vy = -2400; vy <= -1200; vy += 20) {
        if (simulateThrow(content, r0, { x: vx, y: vy }).landing.kind === 'hit') { hit = true; break; }
      }
    expect(hit).toBe(true);
  });
});

describe('조준 느낌 — 세기=점수대, 각도=미세조정 (D-022 회귀)', () => {
  // r0: 정적(바람0). 똑바로 당긴 길이(세기)만 바꿔 점수대를 본다.
  const tierUp = (len: number) => {
    const { velocity } = aimToVelocity(content, { x: 0, y: len }); // 아래로 당김 → 위로 발사
    const l = simulateThrow(content, r0, velocity, 0).landing;
    return l.kind === 'hit' ? (l.multiplier ?? 0) : 0;
  };

  it('horizontalScale 가로 민감도 knob이 있고 1보다 작다', () => {
    expect(content.aim.horizontalScale).toBeLessThan(1);
    expect(content.aim.horizontalScale).toBeGreaterThan(0);
  });

  it('똑바로 세게 던지면 중앙 코리더에서 반드시 잡힌다 (옛 빈틈 MISS 재발 방지)', () => {
    const { velocity } = aimToVelocity(content, { x: 0, y: content.aim.maxDrag });
    const res = simulateThrow(content, r0, velocity, 0);
    expect(res.landing.kind).toBe('hit');
  });

  it('세기가 오르면 점수대는 단조 증가 (중간 하락·MISS 없음), ×1·×2·×3 모두 도달', () => {
    const tiers: number[] = [];
    let prev = -1;
    for (let len = 165; len <= content.aim.maxDrag; len += 10) {
      const t = tierUp(len);
      expect(t).toBeGreaterThanOrEqual(prev); // 중간 하락·MISS 없음
      tiers.push(t);
      prev = t;
    }
    expect(Math.min(...tiers)).toBe(1); // 약하면 ×1
    expect(Math.max(...tiers)).toBe(3); // 세면 ×3
    expect(tiers).toContain(2);         // 중간 ×2 구간 존재
  });

  it('고파워에서 각도가 조금 틀려도 같은 점수대 — 중앙 밴드에 MISS 절벽이 없다', () => {
    const len = 250;
    for (const ax of [-15, 0, 15]) {
      const ay = Math.sqrt(len * len - ax * ax);
      const { velocity } = aimToVelocity(content, { x: ax, y: ay });
      expect(simulateThrow(content, r0, velocity, 0).landing.kind).toBe('hit');
    }
  });

  it('knob은 가로만 누른다 — 세로(도달 높이=점수대)는 그대로', () => {
    const hs1 = validateContent({ ...rawContent, aim: { ...rawContent.aim, horizontalScale: 1 } });
    const drag = { x: 60, y: 200 };
    const a = aimToVelocity(content, drag).velocity; // hs<1
    const b = aimToVelocity(hs1, drag).velocity;     // hs=1
    expect(Math.abs(a.x)).toBeLessThan(Math.abs(b.x)); // 가로는 눌림
    expect(a.y).toBeCloseTo(b.y);                      // 세로는 동일
  });
});

describe('캐릭터 스탯', () => {
  it('JSON 스키마 통과 + 스탯 수평(합 일정)', () => {
    expect(() => validateCharacters(rawChars)).not.toThrow();
    const sums = chars.roster.map((c) => c.stats.power + c.stats.precision + c.stats.stability);
    expect(new Set(sums.map((s) => Math.round(s * 100))).size).toBe(1); // 모두 같은 합
  });
  it('밸런스(김밥)는 중립 보정(1,1,1)', () => {
    const m = resolveMods(chars, byId('gimbap'));
    expect(m.speed).toBeCloseTo(1); expect(m.wind).toBeCloseTo(1); expect(m.perfect).toBeCloseTo(1);
  });
  it('파워형(핫도그)은 같은 드래그로 더 빠르게 발사', () => {
    const drag = { x: 0, y: 180 };
    const hp = aimToVelocity(content, drag, resolveMods(chars, byId('hotdog'))).velocity;
    const mp = aimToVelocity(content, drag, resolveMods(chars, byId('macaron'))).velocity;
    expect(Math.abs(hp.y)).toBeGreaterThan(Math.abs(mp.y)); // 핫도그 > 마카롱 속도
  });
  it('안정성 높은 캐릭터는 바람에 덜 밀린다', () => {
    const v = { x: 0, y: -1900 };
    // 정적 접시 + 강풍 합성 라운드 — 착지 지점 차이에 흔들리지 않게 비행 중 공통 인덱스에서 비교.
    const windy = { ...r0, wind: 600 };
    const low = simulateThrow(content, windy, v, 0, resolveMods(chars, byId('hotdog')));  // stability .25
    const high = simulateThrow(content, windy, v, 0, resolveMods(chars, byId('gimbap'))); // stability .5
    const i = Math.min(low.points.length, high.points.length) - 1; // 두 비행이 공유하는 마지막 틱
    const driftLow = Math.abs(low.points[i].x - content.launch.x);
    const driftHigh = Math.abs(high.points[i].x - content.launch.x);
    expect(driftLow).toBeGreaterThan(driftHigh);
  });
  it('캐릭터 보정 포함해도 결정론 (run1==run2)', () => {
    const v = { x: -300, y: -1800 };
    const m = resolveMods(chars, byId('macaron'));
    const a = simulateThrow(content, r4, v, 0.3, m);
    const b = simulateThrow(content, r4, v, 0.3, m);
    expect(hashTrajectory(a.points)).toBe(hashTrajectory(b.points));
    expect(a.landing).toEqual(b.landing);
  });
});

describe('content SSOT', () => {
  it('JSON이 스키마를 통과한다', () => {
    expect(() => validateContent(rawContent)).not.toThrow();
  });
});

describe('메달 수여(고정 점수컷)', () => {
  const m = content.medals!;
  it('content에 점수컷이 있고 금>은>동>0', () => {
    expect(m).toBeDefined();
    expect(m.gold).toBeGreaterThan(m.silver);
    expect(m.silver).toBeGreaterThan(m.bronze);
    expect(m.bronze).toBeGreaterThan(0);
  });
  it('점수컷 경계에서 정확히 승급 (이상이면 수여)', () => {
    expect(medalFor(content, m.gold)).toBe('gold');
    expect(medalFor(content, m.gold - 1)).toBe('silver');
    expect(medalFor(content, m.silver)).toBe('silver');
    expect(medalFor(content, m.silver - 1)).toBe('bronze');
    expect(medalFor(content, m.bronze)).toBe('bronze');
    expect(medalFor(content, m.bronze - 1)).toBe('none');
    expect(medalFor(content, 0)).toBe('none');
  });
  it('medals 없으면 항상 none', () => {
    const noMedal = { ...content, medals: undefined };
    expect(medalFor(noMedal, 999999)).toBe('none');
  });
  it('다음 메달까지 남은 점수(동기부여)', () => {
    expect(pointsToNextMedal(content, 0)).toEqual({ tier: 'bronze', remaining: m.bronze });
    expect(pointsToNextMedal(content, m.bronze)).toEqual({ tier: 'silver', remaining: m.silver - m.bronze });
    expect(pointsToNextMedal(content, m.gold)).toEqual({ tier: 'gold', remaining: 0 });
  });
});
