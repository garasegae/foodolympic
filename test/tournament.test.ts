import { EVENT_THUMB } from '../src/game/eventThumbs';
import { describe, it, expect } from 'vitest';
import rawTournament from '../src/content/tournament.json';
import rawRivals from '../src/content/rivals.json';
import {
  validateTournament,
  validateRivals,
  medalPoints,
  rivalMedalForEvent,
  simulateRivals,
  rankStandings,
  buildStandings,
  maxTournamentPoints,
  selectEventOrder,
  eventSeed,
  hashId,
  type TournamentConfig,
  type RivalsConfig,
} from '../src/engine/tournament';

const cfg: TournamentConfig = validateTournament(rawTournament);
const rivals: RivalsConfig = validateRivals(rawRivals);

describe('content 검증', () => {
  it('tournament.json/rivals.json 스키마 통과', () => {
    expect(cfg.count).toBe(6);
    expect(cfg.pool.length).toBe(10);
    expect(cfg.count).toBeLessThanOrEqual(cfg.pool.length);
    expect(rivals.roster.length).toBeGreaterThanOrEqual(2);
  });
  it('cuts는 gold>silver>bronze 순으로 내려간다', () => {
    expect(cfg.rivalSim.cuts.gold).toBeGreaterThan(cfg.rivalSim.cuts.silver);
    expect(cfg.rivalSim.cuts.silver).toBeGreaterThan(cfg.rivalSim.cuts.bronze);
  });
  it('medalPoints는 gold>=silver>=bronze>=none', () => {
    const m = cfg.medalPoints;
    expect(m.gold).toBeGreaterThanOrEqual(m.silver);
    expect(m.silver).toBeGreaterThanOrEqual(m.bronze);
    expect(m.bronze).toBeGreaterThanOrEqual(m.none);
  });
});

describe('결정론', () => {
  it('같은 시드 → 같은 라이벌 성적(run1==run2)', () => {
    const a = simulateRivals(cfg, rivals, 12345);
    const b = simulateRivals(cfg, rivals, 12345);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
  it('다른 시드 → 대체로 다른 성적', () => {
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
    const totals = seeds.map((s) => simulateRivals(cfg, rivals, s).map((r) => r.points).join(','));
    expect(new Set(totals).size).toBeGreaterThan(1);
  });
  it('eventSeed/hashId는 순수(동일 입력 동일 출력)', () => {
    expect(eventSeed(99, 3)).toBe(eventSeed(99, 3));
    expect(hashId('pizza')).toBe(hashId('pizza'));
    expect(hashId('pizza')).not.toBe(hashId('taco'));
  });
});

describe('포인트/메달', () => {
  it('medalPoints 매핑 정확', () => {
    expect(medalPoints(cfg, 'gold')).toBe(cfg.medalPoints.gold);
    expect(medalPoints(cfg, 'none')).toBe(cfg.medalPoints.none);
  });
  it('라이벌 포인트는 [0, 종목수*gold] 범위', () => {
    const max = maxTournamentPoints(cfg);
    for (const r of simulateRivals(cfg, rivals, 777)) {
      expect(r.points).toBeGreaterThanOrEqual(0);
      expect(r.points).toBeLessThanOrEqual(max);
      expect(r.perEvent.length).toBe(cfg.count);
    }
  });
  it('skill=1은 skill=0보다 평균 포인트가 높다(대수의 법칙)', () => {
    let hi = 0; let lo = 0;
    const slots = Array.from({ length: cfg.count });
    for (let s = 1; s <= 400; s++) {
      hi += slots.reduce((a: number, _, i) => a + medalPoints(cfg, rivalMedalForEvent(cfg, 1, eventSeed(s, i))), 0);
      lo += slots.reduce((a: number, _, i) => a + medalPoints(cfg, rivalMedalForEvent(cfg, 0, eventSeed(s, i))), 0);
    }
    expect(hi).toBeGreaterThan(lo);
  });
});

describe('종목 발췌(selectEventOrder)', () => {
  it('같은 시드 → 같은 종목 세트(결정론)', () => {
    expect(selectEventOrder(cfg, 12345)).toEqual(selectEventOrder(cfg, 12345));
  });
  it('count개·중복 없음·모두 pool 안', () => {
    const ev = selectEventOrder(cfg, 777);
    expect(ev.length).toBe(cfg.count);
    expect(new Set(ev).size).toBe(cfg.count);
    for (const e of ev) expect(cfg.pool).toContain(e);
  });
  it('다른 시드 → 대체로 다른 세트', () => {
    const sets = [1, 2, 3, 4, 5, 6, 7, 8].map((s) => selectEventOrder(cfg, s).join(','));
    expect(new Set(sets).size).toBeGreaterThan(1);
  });
  it('여러 시드에 걸쳐 풀 전 종목이 등장(발췌 편향 없음)', () => {
    const seen = new Set<string>();
    for (let s = 1; s <= 200; s++) for (const e of selectEventOrder(cfg, s)) seen.add(e);
    expect(seen.size).toBe(cfg.pool.length);
  });
});

describe('순위표', () => {
  it('포인트 내림차순 + 동점 같은 rank', () => {
    const st = rankStandings([
      { id: 'a', name: 'A', points: 5, isPlayer: false },
      { id: 'b', name: 'B', points: 8, isPlayer: false },
      { id: 'c', name: 'C', points: 8, isPlayer: true },
      { id: 'd', name: 'D', points: 2, isPlayer: false },
    ]);
    expect(st[0].points).toBe(8);
    expect(st[1].points).toBe(8);
    expect(st[0].rank).toBe(1);
    expect(st[1].rank).toBe(1);
    expect(st[2].rank).toBe(3); // 동점 2명 뒤는 3위
    expect(st[3].rank).toBe(4);
  });
  it('동점 타이브레이크는 id 오름차순(결정론)', () => {
    const st = rankStandings([
      { id: 'zeta', name: 'Z', points: 8, isPlayer: false },
      { id: 'alpha', name: 'A', points: 8, isPlayer: true },
    ]);
    expect(st[0].id).toBe('alpha');
  });
  it('buildStandings는 플레이어를 포함하고 결정론', () => {
    const s1 = buildStandings(cfg, rivals, 42, { id: 'me', name: '나', points: 12 });
    const s2 = buildStandings(cfg, rivals, 42, { id: 'me', name: '나', points: 12 });
    expect(JSON.stringify(s1)).toBe(JSON.stringify(s2));
    expect(s1.some((e) => e.isPlayer)).toBe(true);
    expect(s1.length).toBe(rivals.roster.length + 1);
  });
  it('플레이어 만점이면 1위, 0점이면 꼴찌 근처', () => {
    const max = maxTournamentPoints(cfg);
    const top = buildStandings(cfg, rivals, 42, { id: 'me', name: '나', points: max });
    expect(top.find((e) => e.isPlayer)!.rank).toBe(1);
    const bot = buildStandings(cfg, rivals, 42, { id: 'me', name: '나', points: 0 });
    expect(bot.find((e) => e.isPlayer)!.rank).toBeGreaterThanOrEqual(rivals.roster.length);
  });
});

describe('대회 종목 그림', () => {
  it('대회에 나오는 모든 종목은 준비 화면 그림이 있다', () => {
    expect(cfg.pool.filter((event) => !EVENT_THUMB[event])).toEqual([]);
  });
});
