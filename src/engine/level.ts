import { makeRng } from './rng';
import type { Content, Motion, ObstacleRuntime, PlateRuntime, RoundState } from './types';

// 라운드 상태를 시드로 결정론 생성. 같은 (seed, roundIndex) → 같은 RoundState.
export function generateRound(content: Content, seed: number, roundIndex: number): RoundState {
  const clampIdx = Math.min(roundIndex, content.rounds.tiers.length - 1);
  const tier = content.rounds.tiers[clampIdx];
  // roundIndex를 섞어 라운드마다 다른 수열
  const rng = makeRng((seed ^ Math.imul(roundIndex + 1, 2654435761)) >>> 0);

  const wind = tier.wind === 0 ? 0 : (rng.next() < 0.5 ? -1 : 1) * tier.wind;

  const m = content.rounds.motion;
  const plates: PlateRuntime[] = content.plates.layout.map((p) => {
    let motion: Motion | undefined;
    if (tier.moving) {
      motion = {
        amp: rng.range(m.ampMin, m.ampMax),
        freq: rng.range(m.freqMin, m.freqMax),
        phase: rng.range(0, Math.PI * 2),
      };
    }
    return { id: p.id, cx: p.cx, cy: p.cy, halfWidth: p.halfWidth, multiplier: p.multiplier, motion };
  });

  const ob = content.rounds.obstacle;
  const obstacles: ObstacleRuntime[] = [];
  for (let i = 0; i < tier.obstacles; i++) {
    const x = rng.range(ob.xBand[0], ob.xBand[1]);
    const y = rng.range(ob.yBand[0], ob.yBand[1]);
    const motion: Motion = {
      amp: rng.range(ob.ampMin, ob.ampMax),
      freq: rng.range(ob.freqMin, ob.freqMax),
      phase: rng.range(0, Math.PI * 2),
    };
    obstacles.push({ x, y, r: ob.radius, motion });
  }

  return { index: roundIndex, wind, plates, obstacles };
}

// 결정론 위치 함수 (시간 t초 기준). 렌더와 sim이 동일하게 쓴다.
export function motionOffset(motion: Motion | undefined, t: number): number {
  if (!motion) return 0;
  return motion.amp * Math.sin(Math.PI * 2 * motion.freq * t + motion.phase);
}

export function plateCenterX(plate: PlateRuntime, t: number): number {
  return plate.cx + motionOffset(plate.motion, t);
}

export function obstaclePos(o: ObstacleRuntime, t: number): { x: number; y: number } {
  return { x: o.x + motionOffset(o.motion, t), y: o.y };
}
