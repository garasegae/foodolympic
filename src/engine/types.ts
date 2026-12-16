import { z } from 'zod';

// content/sushi-toss.json 스키마 (SSOT 검증)
export const PlateSchema = z.object({
  id: z.string(),
  cx: z.number(),
  cy: z.number(),
  halfWidth: z.number().positive(),
  multiplier: z.number().int().positive(),
});

export const ContentSchema = z.object({
  world: z.object({ width: z.number().positive(), height: z.number().positive() }),
  gravity: z.number().positive(),
  launch: z.object({ x: z.number(), y: z.number() }),
  aim: z.object({
    minDrag: z.number().nonnegative(),
    maxDrag: z.number().positive(),
    powerScale: z.number().positive(),
    maxSpeed: z.number().positive(),
  }),
  sim: z.object({
    dt: z.number().positive(),
    maxSteps: z.number().int().positive(),
    sushiRadius: z.number().positive(),
  }),
  scoring: z.object({
    baseScore: z.number().positive(),
    perfectRadiusRatio: z.number().positive(),
    perfectMultiplier: z.number().positive(),
  }),
  // 고정 점수컷 메달(SSOT). 대회 총점이 이 값 이상이면 해당 메달. 없으면 메달 없음.
  medals: z.object({
    gold: z.number().nonnegative(),
    silver: z.number().nonnegative(),
    bronze: z.number().nonnegative(),
  }).optional(),
  round: z.object({ sushiPerThrowSet: z.number().int().positive() }),
  // 렌더 표시 크기(월드 px). 물리와 무관 — 아트만 키운다.
  render: z.object({
    sushiWorld: z.number().positive(),   // 초밥 표시 한 변(가까울 때 기준)
    athleteWorld: z.number().positive(), // 발사대 옆 선수 표시 한 변
    // 원근: y가 nearY(발사대쪽)면 1배, farY(먼쪽)면 farScale배로 초밥을 줄인다.
    perspective: z.object({
      nearY: z.number(),
      farY: z.number(),
      farScale: z.number().positive(),
    }).optional(),
    // 착지 시 초밥을 '접시폭 × 이 비율'에 맞게 줄여 접시에 담기게(작게만, 키우지 않음).
    landedFitRatio: z.number().positive().optional(),
    // 조준 예고선(렌더 전용·엔진 불변). 전체 궤적/착지 마커를 그리지 않고
    // '무풍' 궤적의 앞부분만 그린다 → 바람은 플레이어가 직접 리드, 착지는 비노출(난이도↑).
    aimPreview: z.object({
      frac: z.number().positive().max(1).default(0.55),   // 전체 궤적길이의 이 비율까지만(세기↑=길이↑ 자동)
      stepEvery: z.number().int().positive().default(3),  // 샘플 간격(점 밀도)
    }).optional(),
    // 바람 세기 표시: |wind| 구간별 라벨. 윈드삭(FOOD-A003) 세기 그림 선택에도 사용.
    windDisplay: z.object({
      // 깃대 밑동 월드 좌표 [x,y](배치 SSOT). 없으면 에셋 기본 앵커 사용. 라벨 칩은 이 기준 상대 배치.
      anchor: z.array(z.number()).length(2).optional(),
      tiers: z.array(z.object({
        maxAbs: z.number().positive(), // 이 값 이하면 이 등급
        label: z.string(),             // 세기 라벨(약/보통/강 등)
        scale: z.number().positive(),  // 아이콘 배율(세기 시각화)
      })).min(1),
    }).optional(),
  }).optional(),
  // 피드백(사운드/햅틱) — 렌더 전용. 값은 여기(SSOT). 없으면 무음/무진동.
  audio: z.object({
    cues: z.record(z.string(), z.object({
      type: z.enum(['sine', 'triangle', 'square', 'sawtooth']).optional(),
      freq: z.number().positive(),
      freqTo: z.number().positive().optional(),
      dur: z.number().positive(),
      gain: z.number().positive().optional(),
      attack: z.number().nonnegative().optional(),
      sampleGain: z.number().positive().optional(), // 실제 샘플(파일) 재생 음량 배수
    })),
    haptics: z.record(z.string(), z.union([z.number(), z.array(z.number())])).optional(),
  }).optional(),
  plates: z.object({
    surfaceInset: z.number().nonnegative(),
    layout: z.array(PlateSchema).min(1),
  }),
  rounds: z.object({
    count: z.number().int().positive(),
    sushiPerRound: z.number().int().positive(),
    tiers: z.array(z.object({
      wind: z.number().nonnegative(),      // 바람 세기(0=없음), 방향은 시드로
      moving: z.boolean(),                 // 접시 이동
      obstacles: z.number().int().nonnegative(),
    })).min(1),
    motion: z.object({                     // 접시 이동 파라미터 범위
      ampMin: z.number().nonnegative(), ampMax: z.number().positive(),
      freqMin: z.number().positive(), freqMax: z.number().positive(),
    }),
    obstacle: z.object({
      radius: z.number().positive(),
      ampMin: z.number().nonnegative(), ampMax: z.number().positive(),
      freqMin: z.number().positive(), freqMax: z.number().positive(),
      yBand: z.tuple([z.number(), z.number()]),
      xBand: z.tuple([z.number(), z.number()]),
    }),
  }),
});

export type Plate = z.infer<typeof PlateSchema>;
export type Content = z.infer<typeof ContentSchema>;

export interface Vec2 { x: number; y: number; }

// 결정론 사인 운동 파라미터
export interface Motion { amp: number; freq: number; phase: number; }

export interface PlateRuntime {
  id: string;
  cx: number; cy: number;
  halfWidth: number;
  multiplier: number;
  motion?: Motion; // 가로 이동(있으면)
}

export interface ObstacleRuntime {
  x: number; y: number; r: number;
  motion?: Motion; // 가로 이동(있으면)
}

// 한 라운드의 구체 상태 (시드로 결정론 생성)
export interface RoundState {
  index: number;
  wind: number; // 가로 가속(부호 있음)
  plates: PlateRuntime[];
  obstacles: ObstacleRuntime[];
}

export type MissReason = 'out' | 'obstacle' | 'none';

export interface Landing {
  kind: 'hit' | 'miss';
  reason?: MissReason;
  plateId?: string;
  multiplier?: number;
  perfect?: boolean;
  score: number;
  point: Vec2; // 착지 지점
}

export interface ThrowResult {
  points: Vec2[]; // 궤적 샘플 (렌더/프리뷰용)
  landing: Landing;
}
