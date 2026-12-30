import { describe, it, expect } from 'vitest';
import {
  validateGrillContent,
  makeGrillRound,
  resolveGrill,
  simulateRound,
  grillMedal,
  grillPointsToNext,
  grillModsFromStats,
  hashGrill,
  NEUTRAL_GRILL_MODS,
  type GrillContent,
  type GrillRound,
  type GrillTap,
} from '../src/engine/grill';
import rawGrill from '../src/content/grill-flip.json';

const content: GrillContent = validateGrillContent(rawGrill);

/** 모든 칸을 양면 퍼펙트(익힘도=창 중앙)로 뒤집는 탭열. */
function perfectTaps(round: GrillRound): GrillTap[] {
  const center = (round.perfectLo + round.perfectHi) / 2;
  const taps: GrillTap[] = [];
  round.slots.forEach((sl, i) => {
    const t1 = sl.start + center / sl.rate;
    const t2 = t1 + center / sl.rate;
    taps.push({ slot: i, tick: t1 }, { slot: i, tick: t2 });
  });
  return taps;
}

describe('grill content/schema', () => {
  it('content가 스키마를 통과한다', () => {
    expect(content.rounds.tiers.length).toBe(content.rounds.count);
    expect(content.windows.perfectHi).toBeGreaterThan(content.windows.perfectLo);
  });
});

describe('makeGrillRound 결정론', () => {
  it('동일 시드 → 동일 해시·칸 구성', () => {
    const a = makeGrillRound(content, 123, 0);
    const b = makeGrillRound(content, 123, 0);
    expect(hashGrill(a)).toBe(hashGrill(b));
    expect(a.slots).toEqual(b.slots);
  });
  it('라운드가 오르면 칸 수 증가·퍼펙트 창 축소', () => {
    const r0 = makeGrillRound(content, 1, 0);
    const r4 = makeGrillRound(content, 1, 4);
    expect(r4.slots.length).toBeGreaterThan(r0.slots.length);
    const w0 = r0.perfectHi - r0.perfectLo;
    const w4 = r4.perfectHi - r4.perfectLo;
    expect(w4).toBeLessThan(w0);
  });
  it('뒤집을 순간이 서로 떨어져 있고 칸마다 빠르기가 다르다(D-047)', () => {
    for (let seed = 1; seed <= 300; seed++) {
      content.rounds.tiers.forEach((tier, index) => {
        const round = makeGrillRound(content, seed, index);
        const ticks = perfectTaps(round).map((t) => t.tick).sort((a, b) => a - b);
        for (let i = 1; i < ticks.length; i++) expect(ticks[i] - ticks[i - 1]).toBeGreaterThanOrEqual(tier.gapMin - 1e-6);
        expect(ticks[ticks.length - 1]).toBeLessThan(tier.maxTick - 1000); // 늦게 눌러도 시간이 남는다
        expect(Math.min(...round.slots.map((s) => s.start))).toBe(0);
        const rates = round.slots.map((s) => s.rate);
        if (rates.length > 1) expect(Math.max(...rates) / Math.min(...rates)).toBeGreaterThan(1.5);
      });
    }
  });
  it('다른 시드 → 칸 start/rate 달라짐', () => {
    const a = makeGrillRound(content, 1, 0);
    const b = makeGrillRound(content, 2, 0);
    expect(hashGrill(a)).not.toBe(hashGrill(b));
  });
});

describe('resolveGrill 판정', () => {
  it('모든 칸 양면 퍼펙트 → 전부 perfect·콤보·고득점', () => {
    const round = makeGrillRound(content, 7, 4); // 콤보는 연속 퍼펙트 2칸+ 필요 → 다칸 라운드(4칸, D-037 A안)
    expect(round.slots.length).toBeGreaterThan(1);
    const res = resolveGrill(content, round, perfectTaps(round));
    expect(res.perfects).toBe(round.slots.length);
    expect(res.burned).toBe(0);
    expect(res.comboBonus).toBeGreaterThan(0);
    const perSlotMax = content.scoring.base + content.scoring.perfectBonus;
    expect(res.score).toBeGreaterThan(perSlotMax * round.slots.length);
  });

  it('안 뒤집으면(탭 없음) 전부 탐 → 감점', () => {
    const round = makeGrillRound(content, 7, 0);
    const res = resolveGrill(content, round, []);
    expect(res.burned).toBe(round.slots.length);
    expect(res.perfects).toBe(0);
    expect(res.score).toBe(0); // 감점은 0으로 clamp
  });

  it('너무 일찍 뒤집으면 덜 익음 → 완성/퍼펙트 아님', () => {
    const round = makeGrillRound(content, 7, 0);
    const taps: GrillTap[] = [];
    round.slots.forEach((sl, i) => {
      const early = sl.start + (round.okLo * 0.3) / sl.rate; // okLo 미만
      taps.push({ slot: i, tick: early }, { slot: i, tick: early + 1 });
    });
    const res = resolveGrill(content, round, taps);
    expect(res.perfects).toBe(0);
    expect(res.slots.every((s) => s.outcome === 'undercooked')).toBe(true);
  });

  it('1번만 뒤집으면 미완성(완성 아님)', () => {
    const round = makeGrillRound(content, 7, 0);
    const center = (round.perfectLo + round.perfectHi) / 2;
    const taps: GrillTap[] = round.slots.map((sl, i) => ({ slot: i, tick: sl.start + center / sl.rate }));
    const res = resolveGrill(content, round, taps);
    expect(res.cooked).toBe(0);
    // 뒷면이 maxTick까지 타면 탐, 아니면 미완성 — 어느 쪽이든 퍼펙트 0
    expect(res.perfects).toBe(0);
  });

  it('일부 칸만 퍼펙트 → 콤보가 끊긴다', () => {
    const round = makeGrillRound(content, 7, 2);
    const taps = perfectTaps(round);
    // 두 번째 칸을 덜 익힘으로 망가뜨려 콤보 분절
    const bad = taps.filter((t) => t.slot !== 1);
    const sl = round.slots[1];
    bad.push({ slot: 1, tick: sl.start + (round.okLo * 0.2) / sl.rate });
    bad.push({ slot: 1, tick: sl.start + (round.okLo * 0.2) / sl.rate + 1 });
    const full = resolveGrill(content, round, perfectTaps(round));
    const broken = resolveGrill(content, round, bad);
    expect(broken.score).toBeLessThan(full.score);
    expect(broken.perfects).toBe(round.slots.length - 1);
  });
});

describe('simulateRound 결정론', () => {
  it('동일 시드·입력 → run1==run2', () => {
    const round = makeGrillRound(content, 55, 3);
    const taps = perfectTaps(round);
    const r1 = simulateRound(content, 55, 3, taps);
    const r2 = simulateRound(content, 55, 3, taps);
    expect(r1.score).toBe(r2.score);
    expect(r1.perfects).toBe(r2.perfects);
    expect(hashGrill(r1.round)).toBe(hashGrill(r2.round));
  });
});

describe('메달/점수컷', () => {
  it('5라운드 완벽 합이 금컷 이상', () => {
    let total = 0;
    for (let i = 0; i < content.rounds.count; i++) {
      const round = makeGrillRound(content, 9, i);
      total += resolveGrill(content, round, perfectTaps(round)).score;
    }
    const m = content.medals!;
    expect(total).toBeGreaterThanOrEqual(m.gold);
    expect(grillMedal(content, total)).toBe('gold');
  });
  it('메달 경계', () => {
    const m = content.medals!;
    expect(grillMedal(content, m.gold)).toBe('gold');
    expect(grillMedal(content, m.silver)).toBe('silver');
    expect(grillMedal(content, m.bronze)).toBe('bronze');
    expect(grillMedal(content, m.bronze - 1)).toBe('none');
  });
  it('pointsToNext', () => {
    const m = content.medals!;
    expect(grillPointsToNext(content, 0)).toEqual({ tier: 'bronze', remaining: m.bronze });
    expect(grillPointsToNext(content, m.gold)).toBeNull();
  });
});

describe('캐릭터 스탯 무영향(D-029)', () => {
  it('스탯을 바꿔도 mods=NEUTRAL, 동일 점수', () => {
    const round = makeGrillRound(content, 3, 1);
    const taps = perfectTaps(round);
    const weak = grillModsFromStats({ power: 0, precision: 0, stability: 0 }, content);
    const strong = grillModsFromStats({ power: 1, precision: 1, stability: 1 }, content);
    expect(weak).toEqual(NEUTRAL_GRILL_MODS);
    expect(strong).toEqual(NEUTRAL_GRILL_MODS);
    expect(resolveGrill(content, round, taps, weak).score).toBe(resolveGrill(content, round, taps, strong).score);
  });
});
