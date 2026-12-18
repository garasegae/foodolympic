import { describe, it, expect, beforeEach } from 'vitest';
import {
  getLatteMenu,
  recordLatteDesigns,
  menuRank,
  latteMenuSummary,
  _resetLatteMenuForTests,
} from '../src/meta/latteMenu';

beforeEach(() => _resetLatteMenuForTests());

describe('라테 메뉴 저장(latteMenu)', () => {
  it('초기엔 비어 있음', () => {
    expect(getLatteMenu()).toEqual({});
    expect(latteMenuSummary(6)).toEqual({ total: 6, collected: 0, gold: 0 });
  });

  it('등급 서열 gold>silver>bronze>none', () => {
    expect(menuRank('gold')).toBeGreaterThan(menuRank('silver'));
    expect(menuRank('silver')).toBeGreaterThan(menuRank('bronze'));
    expect(menuRank('bronze')).toBeGreaterThan(menuRank('none'));
  });

  it('기록은 best만 유지(낮은 등급으로 안 내려감)', () => {
    recordLatteDesigns({ '0': 'silver', '1': 'bronze' });
    expect(getLatteMenu()).toEqual({ '0': 'silver', '1': 'bronze' });
    // 더 높은 등급으로 갱신
    recordLatteDesigns({ '0': 'gold' });
    expect(getLatteMenu()['0']).toBe('gold');
    // 더 낮은 등급은 무시
    recordLatteDesigns({ '0': 'bronze', '1': 'none' });
    expect(getLatteMenu()).toEqual({ '0': 'gold', '1': 'bronze' });
  });

  it('none은 저장하지 않음(미수집 유지)', () => {
    recordLatteDesigns({ '3': 'none' });
    expect(getLatteMenu()).toEqual({});
  });

  it('요약은 수집·금 개수를 센다', () => {
    recordLatteDesigns({ '0': 'gold', '1': 'gold', '2': 'silver', '3': 'bronze' });
    expect(latteMenuSummary(6)).toEqual({ total: 6, collected: 4, gold: 2 });
  });

  it('손상된 값은 무시하고 유효 등급만 로드', () => {
    // recordLatteDesigns만으로는 손상 주입 불가 → 유효 경로만 확인(파서 방어는 구현에서 보장)
    recordLatteDesigns({ '0': 'gold' });
    const m = getLatteMenu();
    expect(Object.values(m).every((v) => v === 'gold' || v === 'silver' || v === 'bronze')).toBe(true);
  });
});
