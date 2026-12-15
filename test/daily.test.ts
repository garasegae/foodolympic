import { beforeEach, describe, expect, it } from 'vitest';
import { dayNumber, prettyDay, todayKey, readStreak, recordDailyCompletion } from '../src/game/daily';

// node 환경엔 localStorage가 없으므로 인메모리 셰임을 주입(스트릭 로직 검증용).
class MemStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

beforeEach(() => {
  (globalThis as unknown as { localStorage: MemStorage }).localStorage = new MemStorage();
});

describe('날짜 유틸', () => {
  it('todayKey는 YYYYMMDD 8자리(월/일 0패딩)', () => {
    expect(todayKey(new Date(2026, 0, 5))).toBe('20260105');
    expect(todayKey(new Date(2026, 11, 31))).toBe('20261231');
  });

  it('dayNumber는 인접일이 1 차이, 잘못된 키는 NaN', () => {
    expect(dayNumber('20261231') - dayNumber('20261230')).toBe(1);
    expect(dayNumber('20260101') - dayNumber('20251231')).toBe(1); // 연 경계
    expect(Number.isNaN(dayNumber('bad'))).toBe(true);
    expect(Number.isNaN(dayNumber(''))).toBe(true);
  });

  it('prettyDay는 점 구분 형식', () => {
    expect(prettyDay('20261215')).toBe('2026.12.15');
  });
});

describe('스트릭', () => {
  it('첫 완료는 연속 1 · 최장 1', () => {
    const r = recordDailyCompletion('20261215');
    expect(r.count).toBe(1);
    expect(r.best).toBe(1);
    expect(r.advanced).toBe(true);
  });

  it('같은 날 재완료는 카운트 불변 · advanced=false', () => {
    recordDailyCompletion('20261215');
    const r = recordDailyCompletion('20261215');
    expect(r.count).toBe(1);
    expect(r.advanced).toBe(false);
  });

  it('연속일은 +1, 최장은 단조 증가', () => {
    recordDailyCompletion('20261215');
    recordDailyCompletion('20261216');
    const r = recordDailyCompletion('20261217');
    expect(r.count).toBe(3);
    expect(r.best).toBe(3);
  });

  it('하루 건너뛰면 1로 리셋하되 최장은 보존', () => {
    recordDailyCompletion('20261215');
    recordDailyCompletion('20261216'); // count 2, best 2
    const r = recordDailyCompletion('20261218'); // gap 2 → reset
    expect(r.count).toBe(1);
    expect(r.best).toBe(2);
  });

  it('손상된 저장값은 기본값으로 폴백', () => {
    localStorage.setItem('foodolympic.tourney.streak.v1', '{not json');
    expect(readStreak()).toEqual({ lastDay: '', count: 0, best: 0 });
    const r = recordDailyCompletion('20261215');
    expect(r.count).toBe(1);
  });
});
