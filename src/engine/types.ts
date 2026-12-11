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
  round: z.object({ sushiPerThrowSet: z.number().int().positive() }),
  plates: z.object({
    surfaceInset: z.number().nonnegative(),
    layout: z.array(PlateSchema).min(1),
  }),
});

export type Plate = z.infer<typeof PlateSchema>;
export type Content = z.infer<typeof ContentSchema>;

export interface Vec2 { x: number; y: number; }

export interface Landing {
  kind: 'hit' | 'miss';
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
