// 오늘의 대회 · 스트릭 — 서버 0, localStorage. Date는 렌더 레이어(엔진 시드로만 전달).
// 세이브 스키마: 키별 .v1, 추가 전용(기존 필드 보존), 손상 시 기본값 폴백.

const STREAK_KEY = 'foodolympic.tourney.streak.v1';

export interface StreakState {
  lastDay: string; // 마지막 완료 날짜키(YYYYMMDD)
  count: number;   // 현재 연속 일수
  best: number;    // 최장 연속 일수
}

const EMPTY: StreakState = { lastDay: '', count: 0, best: 0 };

// 로컬 날짜(YYYYMMDD). 하루 경계는 기기 로컬 타임존 기준.
export function todayKey(d: Date = new Date()): string {
  const mm = `${d.getMonth() + 1}`.padStart(2, '0');
  const dd = `${d.getDate()}`.padStart(2, '0');
  return `${d.getFullYear()}${mm}${dd}`;
}

// YYYYMMDD → epoch 기준 일수(인접일 판정용). 잘못된 키는 NaN.
export function dayNumber(key: string): number {
  if (!/^\d{8}$/.test(key)) return NaN;
  const y = Number(key.slice(0, 4));
  const m = Number(key.slice(4, 6));
  const d = Number(key.slice(6, 8));
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function readStreak(): StreakState {
  try {
    const raw = localStorage.getItem(STREAK_KEY);
    if (!raw) return { ...EMPTY };
    const o = JSON.parse(raw) as Partial<StreakState>;
    return {
      lastDay: typeof o.lastDay === 'string' ? o.lastDay : '',
      count: Number.isFinite(o.count) ? Number(o.count) : 0,
      best: Number.isFinite(o.best) ? Number(o.best) : 0,
    };
  } catch { return { ...EMPTY }; }
}

export interface StreakResult extends StreakState {
  advanced: boolean; // 이번 완료로 연속이 늘었는가(오늘 첫 완료)
}

// 오늘의 대회 완료 1회 반영. 같은 날 재완료는 카운트 불변.
// 어제 완료 → +1, 그 외(공백 이상) → 1로 리셋. best는 단조 증가.
export function recordDailyCompletion(key: string = todayKey()): StreakResult {
  const prev = readStreak();
  if (prev.lastDay === key) {
    return { ...prev, advanced: false }; // 오늘 이미 완료
  }
  const gap = dayNumber(key) - dayNumber(prev.lastDay);
  const count = gap === 1 ? prev.count + 1 : 1;
  const best = Math.max(prev.best, count);
  const next: StreakState = { lastDay: key, count, best };
  try { localStorage.setItem(STREAK_KEY, JSON.stringify(next)); } catch { /* 세션 내 유지 */ }
  return { ...next, advanced: true };
}

// YYYYMMDD → 사람이 읽는 날짜(예: 2026.12.15).
export function prettyDay(key: string): string {
  if (!/^\d{8}$/.test(key)) return key;
  return `${key.slice(0, 4)}.${key.slice(4, 6)}.${key.slice(6, 8)}`;
}
