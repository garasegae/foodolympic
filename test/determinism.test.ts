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
    // 사이드뷰: 좌하단 발사대에서 우상향 포물선 → 접시는 오른쪽. vx>0 위주로 스윕.
    let hit = false;
    for (let vx = 0; vx <= 1800 && !hit; vx += 20)
      for (let vy = -2200; vy <= -300; vy += 20) {
        if (simulateThrow(content, r0, { x: vx, y: vy }).landing.kind === 'hit') { hit = true; break; }
      }
    expect(hit).toBe(true);
  });
});

describe('캐릭터(코스메틱 — 스탯은 플레이에 영향 없음)', () => {
  it('JSON 스키마 통과', () => {
    expect(() => validateCharacters(rawChars)).not.toThrow();
  });
  it('모든 선수가 중립 보정(1,1,1) — 스탯 비활성', () => {
    for (const c of chars.roster) {
      const m = resolveMods(chars, c);
      expect(m.speed).toBeCloseTo(1); expect(m.wind).toBeCloseTo(1); expect(m.perfect).toBeCloseTo(1);
    }
  });
  it('선수를 바꿔도 발사 속도가 동일하다', () => {
    const drag = { x: 0, y: 180 };
    const hp = aimToVelocity(content, drag, resolveMods(chars, byId('hotdog'))).velocity;
    const mp = aimToVelocity(content, drag, resolveMods(chars, byId('macaron'))).velocity;
    expect(Math.abs(hp.y)).toBeCloseTo(Math.abs(mp.y));
  });
  it('선수를 바꿔도 바람 반응이 동일하다', () => {
    const v = { x: 0, y: -1900 };
    const windy = { ...r0, wind: 600 };
    const a = simulateThrow(content, windy, v, 0, resolveMods(chars, byId('hotdog')));
    const b = simulateThrow(content, windy, v, 0, resolveMods(chars, byId('gimbap')));
    const i = Math.min(a.points.length, b.points.length) - 1;
    expect(a.points[i].x).toBeCloseTo(b.points[i].x);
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
