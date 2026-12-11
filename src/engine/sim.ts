import { ContentSchema, type Content, type ThrowResult, type Vec2 } from './types';

// 드래그 벡터(초밥 → 포인터, 아래로 당김)를 발사 속도로 변환.
// 반대 방향으로 날아간다. 순수 함수 — 입력 같으면 출력 같다.
export function aimToVelocity(content: Content, drag: Vec2): { velocity: Vec2; power01: number } {
  const { minDrag, maxDrag, powerScale, maxSpeed } = content.aim;
  const len = Math.hypot(drag.x, drag.y);
  if (len < minDrag) return { velocity: { x: 0, y: 0 }, power01: 0 };
  const clamped = Math.min(len, maxDrag);
  const nx = drag.x / len;
  const ny = drag.y / len;
  let speed = clamped * powerScale;
  if (speed > maxSpeed) speed = maxSpeed;
  const power01 = (clamped - minDrag) / (maxDrag - minDrag);
  // 당긴 반대 방향으로 발사
  return { velocity: { x: -nx * speed, y: -ny * speed }, power01 };
}

function scoreFor(content: Content, plate: { halfWidth: number; multiplier: number; cx: number }, landX: number): { perfect: boolean; score: number } {
  const perfectRadius = plate.halfWidth * content.scoring.perfectRadiusRatio;
  const perfect = Math.abs(landX - plate.cx) <= perfectRadius;
  const mult = plate.multiplier * (perfect ? content.scoring.perfectMultiplier : 1);
  return { perfect, score: Math.round(content.scoring.baseScore * mult) };
}

// 결정론 시뮬: 고정 dt, 세미-임플리싯 오일러. Date.now() 없음.
export function simulateThrow(content: Content, velocity: Vec2): ThrowResult {
  const { dt, maxSteps, sushiRadius } = content.sim;
  const g = content.gravity;
  const W = content.world.width;
  const H = content.world.height;

  let x = content.launch.x;
  let y = content.launch.y;
  let vx = velocity.x;
  let vy = velocity.y;

  const points: Vec2[] = [{ x, y }];

  if (velocity.x === 0 && velocity.y === 0) {
    return { points, landing: { kind: 'miss', score: 0, point: { x, y } } };
  }

  for (let i = 0; i < maxSteps; i++) {
    const px = x, py = y;
    vy += g * dt;
    x += vx * dt;
    y += vy * dt;
    points.push({ x, y });

    // 하강 중 접시 윗면 접촉 판정 (초밥 바닥 = 중심 + 반지름)
    if (vy > 0) {
      for (const plate of content.plates.layout) {
        const surface = plate.cy; // 접시 윗면 y
        const prevBottom = py + sushiRadius;
        const curBottom = y + sushiRadius;
        if (prevBottom <= surface && curBottom >= surface) {
          // 접촉 순간 x 보간
          const t = (surface - prevBottom) / (curBottom - prevBottom || 1);
          const landX = px + (x - px) * t;
          if (Math.abs(landX - plate.cx) <= plate.halfWidth) {
            const landPoint = { x: landX, y: surface - sushiRadius };
            points.push(landPoint);
            const { perfect, score } = scoreFor(content, plate, landX);
            return {
              points,
              landing: { kind: 'hit', plateId: plate.id, multiplier: plate.multiplier, perfect, score, point: landPoint },
            };
          }
        }
      }
    }

    // 화면 이탈 → 미스
    if (x < -sushiRadius || x > W + sushiRadius || y > H + sushiRadius) {
      return { points, landing: { kind: 'miss', score: 0, point: { x, y } } };
    }
  }

  return { points, landing: { kind: 'miss', score: 0, point: { x, y } } };
}

// 결정론 검증용: 궤적을 정수 해시로.
export function hashTrajectory(points: Vec2[]): number {
  let h = 2166136261 >>> 0;
  for (const p of points) {
    const xi = Math.round(p.x * 1000) | 0;
    const yi = Math.round(p.y * 1000) | 0;
    h = (h ^ (xi & 0xffffffff)) >>> 0; h = Math.imul(h, 16777619) >>> 0;
    h = (h ^ (yi & 0xffffffff)) >>> 0; h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

// content JSON을 부팅 시 1회 검증 (SSOT 신뢰).
export function validateContent(raw: unknown): Content {
  return ContentSchema.parse(raw);
}
