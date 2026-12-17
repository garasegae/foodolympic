import { describe, it, expect, beforeEach } from 'vitest';
import {
  getCoins, addCoins, coinsForMedal,
  isAthleteUnlocked, priceOf, buyAthlete, _resetForTests,
  getActiveAthlete, setActiveAthlete, getAthleteProgress, recordAthleteResults,
  equippedCostume, equipCostume, equippedTitle, equipTitle, athleteLevel,
} from '../src/meta/economy';
import collection from '../src/content/collection.json';

beforeEach(() => _resetForTests());

describe('coins', () => {
  it('지갑은 0에서 시작한다', () => {
    expect(getCoins()).toBe(0);
  });

  it('addCoins는 누적되고 음수/0은 무시한다', () => {
    expect(addCoins(30)).toBe(30);
    expect(addCoins(18)).toBe(48);
    expect(addCoins(0)).toBe(48);
    expect(addCoins(-5)).toBe(48);
    expect(getCoins()).toBe(48);
  });

  it('coinsForMedal은 콘텐츠 표를 따른다', () => {
    const r = collection.coinReward as Record<string, number>;
    expect(coinsForMedal('gold')).toBe(r.gold);
    expect(coinsForMedal('silver')).toBe(r.silver);
    expect(coinsForMedal('bronze')).toBe(r.bronze);
    expect(coinsForMedal('none')).toBe(r.none);
  });
});

describe('라커룸 기록과 장착', () => {
  it('잠긴 선수는 현재 선수로 지정할 수 없고 해금 후 지정된다', () => {
    expect(getActiveAthlete()).toBe('gimbap');
    expect(setActiveAthlete('macaron')).toBe(false);
    addCoins(priceOf('macaron'));
    expect(buyAthlete('macaron').ok).toBe(true);
    expect(setActiveAthlete('macaron')).toBe(true);
    expect(getActiveAthlete()).toBe('macaron');
    expect(getAthleteProgress('macaron').acquiredAt).toBeDefined();
  });

  it('출전한 선수 앞으로 단일 경기와 대회 종목별 기록을 누적한다', () => {
    const at = '2026-12-17T12:00:00Z';
    recordAthleteResults('hotdog', [{ event: 'burger', score: 2_000, medal: 'gold' }], at);
    setActiveAthlete('gimbap');
    recordAthleteResults('hotdog', [
      { event: 'burger', score: 1_000, medal: 'silver' },
      { event: 'serve', score: 750, medal: 'none' },
    ]);
    expect(getAthleteProgress('gimbap').plays).toBe(0);
    const record = getAthleteProgress('hotdog');
    expect(record).toMatchObject({ plays: 3, best: { burger: 2_000, serve: 750 }, medals: { gold: 1, silver: 1, bronze: 0 }, firstPlayedAt: at });
    expect(athleteLevel(record.xp).level).toBe(2);
    expect(getCoins()).toBe(coinsForMedal('gold') + coinsForMedal('silver') + coinsForMedal('none'));
  });

  it('구매한 코스튬 재장착에는 비용이 없고 다른 선수에게는 장착되지 않는다', () => {
    const outfit = collection.costumes.find(({ athleteId }) => athleteId === 'hotdog')!;
    expect(equipCostume('hotdog', outfit.id)).toMatchObject({ ok: false, reason: 'insufficient' });
    addCoins(outfit.price);
    expect(equipCostume('gimbap', outfit.id).ok).toBe(false);
    expect(equipCostume('hotdog', outfit.id).ok).toBe(true);
    expect(equippedCostume('hotdog')?.id).toBe(outfit.id);
    expect(equipCostume('hotdog', outfit.id).ok).toBe(true);
    expect(equippedCostume('hotdog')).toBeUndefined();
    expect(equipCostume('hotdog', outfit.id).ok).toBe(true);
    expect(getCoins()).toBe(0);
  });

  it('칭호 조건은 선수별로 체크하고 장착과 해제를 저장한다', () => {
    expect(equipTitle('gimbap', 'gold-debut')).toBe(false);
    recordAthleteResults('gimbap', [{ event: 'burger', score: 2000, medal: 'gold' }]);
    expect(equipTitle('gimbap', 'gold-debut')).toBe(true);
    expect(equippedTitle(getAthleteProgress('gimbap'))?.id).toBe('gold-debut');
    expect(equipTitle('hotdog', 'gold-debut')).toBe(false);
    expect(equipTitle('gimbap', 'gold-debut')).toBe(true);
    expect(equippedTitle(getAthleteProgress('gimbap'))).toBeUndefined();
  });
});

describe('unlock', () => {
  it('기본 해금 선수는 처음부터 열려 있다', () => {
    for (const id of collection.defaultUnlocked as string[]) {
      expect(isAthleteUnlocked(id)).toBe(true);
    }
  });

  it('상점 선수는 처음엔 잠겨 있다', () => {
    const shopId = (collection.shop as { id: string }[])[0].id;
    expect(isAthleteUnlocked(shopId)).toBe(false);
  });

  it('코인이 부족하면 구매 실패하고 잠금 유지', () => {
    const item = (collection.shop as { id: string; price: number }[])[0];
    addCoins(item.price - 1);
    const res = buyAthlete(item.id);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe('insufficient');
    expect(isAthleteUnlocked(item.id)).toBe(false);
    expect(getCoins()).toBe(item.price - 1);
  });

  it('코인이 충분하면 구매 성공 → 차감 + 해금', () => {
    const item = (collection.shop as { id: string; price: number }[])[0];
    addCoins(item.price + 10);
    const res = buyAthlete(item.id);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.coins).toBe(10);
    expect(isAthleteUnlocked(item.id)).toBe(true);
    expect(getCoins()).toBe(10);
  });

  it('이미 해금된 선수는 다시 사지 않는다(코인 불변)', () => {
    const item = (collection.shop as { id: string; price: number }[])[0];
    addCoins(item.price + 100);
    buyAthlete(item.id);
    const before = getCoins();
    const res = buyAthlete(item.id);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe('already');
    expect(getCoins()).toBe(before);
  });

  it('priceOf는 콘텐츠 가격을 돌려준다', () => {
    const item = (collection.shop as { id: string; price: number }[])[0];
    expect(priceOf(item.id)).toBe(item.price);
    expect(priceOf('없는선수')).toBe(Infinity);
  });
});
