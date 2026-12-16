import { ContentSchema, type Content, type PlateRuntime, type RoundState, type ThrowResult, type Vec2 } from './types';
import { obstaclePos, plateCenterX } from './level';
import { NEUTRAL_MODS, type CharacterMods } from './characters';

// 드래그 벡터(초밥 → 포인터, 아래로 당김)를 발사 속도로 변환.
// 반대 방향으로 날아간다. 순수 함수 — 입력 같으면 출력 같다. mods.speed = 캐릭터 파워.
export function aimToVelocity(content: Content, drag: Vec2, mods: CharacterMods = NEUTRAL_MODS): { velocity: Vec2; power01: number } {
  const { minDrag, maxDrag, powerScale, maxSpeed, horizontalScale } = content.aim;
  const len = Math.hypot(drag.x, drag.y);
  if (len < minDrag) return { velocity: { x: 0, y: 0 }, power01: 0 };
  const clamped = Math.min(len, maxDrag);
  const nx = drag.x / len;
  const ny = drag.y / len;
  let speed = clamped * powerScale * mods.speed;
  if (speed > maxSpeed) speed = maxSpeed;
  const power01 = (clamped - minDrag) / (maxDrag - minDrag);
  // 당긴 반대 방향으로 발사. 가로 성분은 horizontalScale로 눌러 수직 파워 위주로 만든다
  // (세기=점수대, 각도=미세조정). 세로 성분은 그대로라 도달 높이(점수대)는 세기만 지배한다.
  return { velocity: { x: -nx * speed * horizontalScale, y: -ny * speed }, power01 };
}

function scoreFor(content: Content, plate: PlateRuntime, plateCx: number, landX: number, perfectMult: number): { perfect: boolean; score: number } {
  const perfectRadius = plate.halfWidth * content.scoring.perfectRadiusRatio * perfectMult;
  const perfect = Math.abs(landX - plateCx) <= perfectRadius;
  const mult = plate.multiplier * (perfect ? content.scoring.perfectMultiplier : 1);
  return { perfect, score: Math.round(content.scoring.baseScore * mult) };
}

// 결정론 시뮬: 고정 dt, 세미-임플리싯 오일러. Date.now() 없음.
// round: 바람/이동접시/장애물. t0: 발사 순간 월드시간. mods: 캐릭터 보정. 입력 같으면 출력 같다.
export function simulateThrow(content: Content, round: RoundState, velocity: Vec2, t0 = 0, mods: CharacterMods = NEUTRAL_MODS): ThrowResult {
  const { dt, maxSteps, sushiRadius } = content.sim;
  const g = content.gravity;
  const W = content.world.width;
  const H = content.world.height;
  const wind = round.wind * mods.wind; // 캐릭터 안정성이 바람 영향을 줄임

  let x = content.launch.x;
  let y = content.launch.y;
  let vx = velocity.x;
  let vy = velocity.y;
  let t = 0; // 발사 이후 경과(초)

  const points: Vec2[] = [{ x, y }];

  if (velocity.x === 0 && velocity.y === 0) {
    return { points, landing: { kind: 'miss', reason: 'none', score: 0, point: { x, y } } };
  }

  for (let i = 0; i < maxSteps; i++) {
    const px = x, py = y;
    vx += wind * dt; // 바람(가로 가속, 캐릭터 안정성 반영)
    vy += g * dt;
    x += vx * dt;
    y += vy * dt;
    t += dt;
    const worldT = t0 + t;
    points.push({ x, y });

    // 장애물 충돌 → 미스 (이동 장애물 포함, worldT 기준)
    for (const o of round.obstacles) {
      const op = obstaclePos(o, worldT);
      const dx = x - op.x, dy = y - op.y;
      const rr = sushiRadius + o.r;
      if (dx * dx + dy * dy <= rr * rr) {
        const landPoint = { x, y };
        points.push(landPoint);
        return { points, landing: { kind: 'miss', reason: 'obstacle', score: 0, point: landPoint } };
      }
    }

    // 하강 중 접시 윗면 접촉 판정 (이동 접시: worldT 시점 중심)
    if (vy > 0) {
      for (const plate of round.plates) {
        const surface = plate.cy;
        const prevBottom = py + sushiRadius;
        const curBottom = y + sushiRadius;
        if (prevBottom <= surface && curBottom >= surface) {
          const f = (surface - prevBottom) / (curBottom - prevBottom || 1);
          const landX = px + (x - px) * f;
          const plateCx = plateCenterX(plate, worldT);
          if (Math.abs(landX - plateCx) <= plate.halfWidth) {
            const landPoint = { x: landX, y: surface - sushiRadius };
            points.push(landPoint);
            const { perfect, score } = scoreFor(content, plate, plateCx, landX, mods.perfect);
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
      return { points, landing: { kind: 'miss', reason: 'out', score: 0, point: { x, y } } };
    }
  }

  return { points, landing: { kind: 'miss', reason: 'out', score: 0, point: { x, y } } };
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
