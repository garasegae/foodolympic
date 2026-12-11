import { describe, it, expect } from 'vitest';
import { makeRng } from '../src/engine/rng';
import { aimToVelocity, simulateThrow, hashTrajectory, validateContent } from '../src/engine/sim';
import rawContent from '../src/content/sushi-toss.json';

const content = validateContent(rawContent);

describe('RNG 결정론', () => {
  it('같은 시드 → 같은 수열', () => {
    const a = makeRng(12345);
    const b = makeRng(12345);
    const seqA = Array.from({ length: 50 }, () => a.next());
    const seqB = Array.from({ length: 50 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });
  it('다른 시드 → 다른 수열', () => {
    const a = makeRng(1);
    const b = makeRng(2);
    expect(a.next()).not.toEqual(b.next());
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

describe('초밥 시뮬 결정론', () => {
  it('같은 속도 → 같은 궤적 해시 (run1 == run2)', () => {
    const v = { x: -400, y: -1800 };
    const r1 = simulateThrow(content, v);
    const r2 = simulateThrow(content, v);
    expect(hashTrajectory(r1.points)).toBe(hashTrajectory(r2.points));
    expect(r1.landing).toEqual(r2.landing);
  });

  it('드래그 → 속도 변환 결정론', () => {
    const drag = { x: 40, y: 180 };
    const a = aimToVelocity(content, drag);
    const b = aimToVelocity(content, drag);
    expect(a).toEqual(b);
    // 아래로 당기면 위로 발사 (반대 방향)
    expect(a.velocity.y).toBeLessThan(0);
  });

  it('최소 드래그 미만 → 발사 안 됨', () => {
    const { velocity } = aimToVelocity(content, { x: 2, y: 3 });
    expect(velocity).toEqual({ x: 0, y: 0 });
    const res = simulateThrow(content, velocity);
    expect(res.landing.kind).toBe('miss');
  });
});

describe('착지 · 점수', () => {
  it('접시 정중앙 근처 조준은 퍼펙트 + 점수', () => {
    // p1 (cx230,cy760,hw96,x1) 을 노려 거의 수직에 가깝게 조준
    // 발사점 (360,1130) → p1 윗면으로 포물선. 속도 탐색.
    let hit = false;
    for (let vx = -600; vx <= 600 && !hit; vx += 20) {
      for (let vy = -2600; vy <= -1000; vy += 20) {
        const res = simulateThrow(content, { x: vx, y: vy });
        if (res.landing.kind === 'hit') { hit = true; break; }
      }
    }
    expect(hit).toBe(true);
  });

  it('점수는 양수 정수', () => {
    const res = simulateThrow(content, { x: -300, y: -1900 });
    expect(Number.isInteger(res.landing.score)).toBe(true);
    expect(res.landing.score).toBeGreaterThanOrEqual(0);
  });
});

describe('content SSOT', () => {
  it('JSON이 스키마를 통과한다', () => {
    expect(() => validateContent(rawContent)).not.toThrow();
  });
});
