import type { Content } from './types';

// 메달 등급. 'none' = 미수여.
export type MedalTier = 'gold' | 'silver' | 'bronze' | 'none';

// 대회 총점 → 메달. 고정 점수컷(content.medals, SSOT)만으로 결정하는 순수 함수.
// 엔진/렌더 무관, 결정론적. content.medals가 없으면 항상 'none'.
export function medalFor(content: Content, totalScore: number): MedalTier {
  const m = content.medals;
  if (!m) return 'none';
  if (totalScore >= m.gold) return 'gold';
  if (totalScore >= m.silver) return 'silver';
  if (totalScore >= m.bronze) return 'bronze';
  return 'none';
}

// 다음 상위 메달까지 남은 점수(동기부여용). 최고 등급이면 0.
export function pointsToNextMedal(content: Content, totalScore: number): { tier: MedalTier; remaining: number } {
  const m = content.medals;
  if (!m) return { tier: 'none', remaining: 0 };
  if (totalScore < m.bronze) return { tier: 'bronze', remaining: m.bronze - totalScore };
  if (totalScore < m.silver) return { tier: 'silver', remaining: m.silver - totalScore };
  if (totalScore < m.gold) return { tier: 'gold', remaining: m.gold - totalScore };
  return { tier: 'gold', remaining: 0 };
}
