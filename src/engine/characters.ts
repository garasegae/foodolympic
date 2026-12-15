import { z } from 'zod';

// 캐릭터 스탯은 수평 트레이드오프(합 일정) — 상위호환/페이투윈 없음.
export const CharacterSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  tagline: z.string().optional(),
  stats: z.object({
    power: z.number().min(0).max(1),
    precision: z.number().min(0).max(1),
    stability: z.number().min(0).max(1),
  }),
  locked: z.boolean(),
});

export const CharactersSchema = z.object({
  effect: z.object({
    powerSpan: z.number().nonnegative(),
    precisionSpan: z.number().nonnegative(),
    stabilitySpan: z.number().nonnegative(),
  }),
  roster: z.array(CharacterSchema).min(1),
});

export type Character = z.infer<typeof CharacterSchema>;
export type CharactersConfig = z.infer<typeof CharactersSchema>;

// 스탯 → 조작 보정값. 0.5 기준(=보정 없음), 위아래로 트레이드오프.
export interface CharacterMods {
  speed: number;   // 발사 속도 배수
  wind: number;    // 바람 영향 배수
  perfect: number; // 퍼펙트 창 배수
}

export const NEUTRAL_MODS: CharacterMods = { speed: 1, wind: 1, perfect: 1 };

export function resolveMods(cfg: CharactersConfig, character: Character): CharacterMods {
  const s = character.stats;
  return {
    speed: 1 + (s.power - 0.5) * cfg.effect.powerSpan,
    wind: 1 - (s.stability - 0.5) * cfg.effect.stabilitySpan,
    perfect: 1 + (s.precision - 0.5) * cfg.effect.precisionSpan,
  };
}

export function validateCharacters(raw: unknown): CharactersConfig {
  return CharactersSchema.parse(raw);
}
