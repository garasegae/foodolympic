// 라테 메뉴판(수집) 저장 레이어 (D-035 Q2).
// 서버 0: economy와 같은 localStorage(메모리 폴백) 백엔드 재사용.
// 결정론 엔진과 분리 — 디자인별 "최고 등급"만 보관하는 표시용 진행 마커(능력·밸런스 무관).
import { readRaw, writeRaw, type Medal } from './economy';

const LATTE_MENU_KEY = 'foodolympic.latte.menu.v1';

/** designId(문자열) → 지금까지 받은 최고 등급. none은 저장하지 않음(미수집=키 없음). */
export type LatteMenuSave = Record<string, Exclude<Medal, 'none'>>;

const RANK: Record<Medal, number> = { none: 0, bronze: 1, silver: 2, gold: 3 };

/** 등급 서열(비교·병합용). gold>silver>bronze>none. */
export function menuRank(m: Medal): number {
  return RANK[m] ?? 0;
}

export function getLatteMenu(): LatteMenuSave {
  const raw = readRaw(LATTE_MENU_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: LatteMenuSave = {};
    for (const [id, v] of Object.entries(parsed)) {
      if (v === 'gold' || v === 'silver' || v === 'bronze') out[id] = v;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * 이번 플레이의 디자인별 등급을 기존 최고와 병합(best 유지)해 저장. 반환: 병합 후 전체 맵.
 *  - none은 무시(미수집 유지). 더 낮은 등급으로 내려가지 않음.
 */
export function recordLatteDesigns(grades: Record<string, Medal>): LatteMenuSave {
  const current = getLatteMenu();
  let changed = false;
  for (const [id, g] of Object.entries(grades)) {
    if (g === 'none') continue;
    if (menuRank(g) > menuRank(current[id] ?? 'none')) {
      current[id] = g;
      changed = true;
    }
  }
  if (changed) {
    try { writeRaw(LATTE_MENU_KEY, JSON.stringify(current)); } catch { /* 세션 기록 유지 */ }
  }
  return current;
}

/** 수집 요약: 전체 디자인 수 대비 수집(등급 보유)·금메달 수. */
export function latteMenuSummary(totalDesigns: number, save = getLatteMenu()) {
  const grades = Object.values(save);
  return {
    total: totalDesigns,
    collected: grades.length,
    gold: grades.filter((g) => g === 'gold').length,
  };
}

/** 테스트 전용 초기화. */
export function _resetLatteMenuForTests(): void {
  try { writeRaw(LATTE_MENU_KEY, JSON.stringify({})); } catch { /* 무시 */ }
}
