// 수집·성장 메타 레이어 (D-034 최소 증명).
// 서버 0: 저장은 localStorage(없으면 메모리 폴백, 테스트/노드 환경).
// 결정론 엔진과 분리 — 코인/해금은 능력에 영향 없음(코스메틱/진행 마커).
import collection from '../content/collection.json';

export type Medal = 'gold' | 'silver' | 'bronze' | 'none';

const WALLET_KEY = 'foodolympic.wallet.v1';
const COLLECTION_KEY = 'foodolympic.collection.v1';
const ACTIVE_KEY = 'foodolympic.active.v1';
const ROSTER_KEY = 'foodolympic.roster.v1';

type Wallet = { coins: number };
type Collection = { unlocked: string[] };

// --- 저장 백엔드 (localStorage | 메모리 폴백) ---
const mem = new Map<string, string>();
const hasLS = (() => {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null;
  } catch {
    return false;
  }
})();

export function readRaw(key: string): string | null {
  const pending = mem.get(key);
  if (pending !== undefined) return pending;
  if (hasLS) {
    try {
      return localStorage.getItem(key);
    } catch {
      return mem.get(key) ?? null;
    }
  }
  return mem.get(key) ?? null;
}

export function writeRaw(key: string, value: string): void {
  if (hasLS) {
    try {
      localStorage.setItem(key, value);
      mem.delete(key);
      return;
    } catch {
      /* fall through to memory */
    }
  }
  mem.set(key, value);
}

function parse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return { ...fallback, ...(JSON.parse(raw) as object) } as T;
  } catch {
    return fallback;
  }
}

// --- 지갑 ---
export function getCoins(): number {
  const w = parse<Wallet>(readRaw(WALLET_KEY), { coins: 0 });
  return count(w.coins);
}

export function addCoins(n: number): number {
  if (!Number.isFinite(n) || n <= 0) return getCoins();
  const next = getCoins() + Math.floor(n);
  writeRaw(WALLET_KEY, JSON.stringify({ coins: next }));
  return next;
}

export function coinsForMedal(medal: Medal): number {
  const r = collection.coinReward as Record<string, number>;
  return r[medal] ?? r.none ?? 0;
}

// --- 수집(해금) ---
function readUnlocked(): string[] {
  const c = parse<Collection>(readRaw(COLLECTION_KEY), { unlocked: [] });
  return Array.isArray(c.unlocked) ? c.unlocked : [];
}

export function isAthleteUnlocked(id: string): boolean {
  if ((collection.defaultUnlocked as string[]).includes(id)) return true;
  return readUnlocked().includes(id);
}

type ShopItem = { id: string; type: string; name: string; price: number };

export function shopItem(id: string): ShopItem | undefined {
  return (collection.shop as ShopItem[]).find((s) => s.id === id);
}

export function priceOf(id: string): number {
  return shopItem(id)?.price ?? Infinity;
}

export type BuyResult =
  | { ok: true; coins: number }
  | { ok: false; reason: 'already' | 'notfound' | 'insufficient'; coins: number };

export function buyAthlete(id: string): BuyResult {
  if (isAthleteUnlocked(id)) return { ok: false, reason: 'already', coins: getCoins() };
  const item = shopItem(id);
  if (!item) return { ok: false, reason: 'notfound', coins: getCoins() };
  const coins = getCoins();
  if (coins < item.price) return { ok: false, reason: 'insufficient', coins };
  const next = coins - item.price;
  writeRaw(WALLET_KEY, JSON.stringify({ coins: next }));
  const unlocked = readUnlocked();
  if (!unlocked.includes(id)) unlocked.push(id);
  writeRaw(COLLECTION_KEY, JSON.stringify({ unlocked }));
  saveAthleteProgress(id, { ...getAthleteProgress(id), acquiredAt: new Date().toISOString() });
  return { ok: true, coins: next };
}

export interface AthleteProgress {
  xp: number;
  medals: Record<Exclude<Medal, 'none'>, number>;
  plays: number;
  best: Record<string, number>;
  acquiredAt?: string;
  firstPlayedAt?: string;
  ownedCostumes: string[];
  costume?: string;
  title?: string;
}

export interface AthleteResult { event: string; score: number; medal: Medal }
export const COSTUMES = collection.costumes;
export const ATHLETE_TITLES = collection.titles;

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

export function getActiveAthlete(): string {
  const { athleteId } = parse(readRaw(ACTIVE_KEY), { athleteId: collection.defaultAthlete });
  return typeof athleteId === 'string' && isAthleteUnlocked(athleteId) ? athleteId : collection.defaultAthlete;
}

export function setActiveAthlete(athleteId: string): boolean {
  if (!isAthleteUnlocked(athleteId)) return false;
  writeRaw(ACTIVE_KEY, JSON.stringify({ athleteId }));
  return true;
}

export function getAthleteProgress(id: string): AthleteProgress {
  const stored = parse<Record<string, Partial<AthleteProgress>>>(readRaw(ROSTER_KEY), {})[id];
  return {
    xp: count(stored?.xp),
    medals: { gold: count(stored?.medals?.gold), silver: count(stored?.medals?.silver), bronze: count(stored?.medals?.bronze) },
    plays: count(stored?.plays),
    best: Object.fromEntries(Object.entries(stored?.best ?? {}).map(([event, score]) => [event, count(score)])),
    acquiredAt: stored?.acquiredAt,
    firstPlayedAt: stored?.firstPlayedAt,
    ownedCostumes: Array.isArray(stored?.ownedCostumes) ? stored.ownedCostumes : [],
    costume: stored?.costume,
    title: stored?.title,
  };
}

function saveAthleteProgress(id: string, progress: AthleteProgress) {
  const roster = parse<Record<string, AthleteProgress>>(readRaw(ROSTER_KEY), {});
  writeRaw(ROSTER_KEY, JSON.stringify({ ...roster, [id]: progress }));
}

export function athleteLevel(xp: number) {
  return { level: Math.floor(xp / collection.xpPerLevel) + 1, xp: xp % collection.xpPerLevel, goal: collection.xpPerLevel };
}

export function recordAthleteResults(id: string, results: readonly AthleteResult[], at = new Date().toISOString()) {
  if (!isAthleteUnlocked(id) || results.length === 0) return;
  const progress = getAthleteProgress(id);
  progress.firstPlayedAt ??= at;
  let coins = 0;
  for (const { event, score, medal } of results) {
    progress.plays += 1;
    progress.xp += collection.xpReward[medal];
    progress.best[event] = Math.max(progress.best[event] ?? 0, count(score));
    if (medal !== 'none') progress.medals[medal] += 1;
    coins += coinsForMedal(medal);
  }
  saveAthleteProgress(id, progress);
  addCoins(coins);
}

export function equippedCostume(id: string, progress = getAthleteProgress(id)) {
  return COSTUMES.find((item) => item.id === progress.costume && item.athleteId === id && progress.ownedCostumes.includes(item.id));
}

export function equipCostume(id: string, costumeId: string): BuyResult {
  const item = COSTUMES.find((entry) => entry.id === costumeId && entry.athleteId === id);
  const coins = getCoins();
  if (!item || !isAthleteUnlocked(id)) return { ok: false, reason: 'notfound', coins };
  const progress = getAthleteProgress(id);
  if (progress.ownedCostumes.includes(costumeId)) {
    progress.costume = progress.costume === costumeId ? undefined : costumeId;
    saveAthleteProgress(id, progress);
    return { ok: true, coins };
  }
  if (coins < item.price) return { ok: false, reason: 'insufficient', coins };
  const next = coins - item.price;
  progress.ownedCostumes.push(costumeId);
  progress.costume = costumeId;
  writeRaw(WALLET_KEY, JSON.stringify({ coins: next }));
  saveAthleteProgress(id, progress);
  return { ok: true, coins: next };
}

export function titleUnlocked(title: typeof ATHLETE_TITLES[number], progress: AthleteProgress) {
  return progress.plays >= title.plays && progress.medals.gold >= title.gold;
}

export function equippedTitle(progress: AthleteProgress) {
  return ATHLETE_TITLES.find((title) => title.id === progress.title && titleUnlocked(title, progress));
}

export function equipTitle(id: string, titleId: string): boolean {
  const progress = getAthleteProgress(id);
  const title = ATHLETE_TITLES.find((item) => item.id === titleId);
  if (!isAthleteUnlocked(id) || !title || !titleUnlocked(title, progress)) return false;
  progress.title = progress.title === titleId ? undefined : titleId;
  saveAthleteProgress(id, progress);
  return true;
}

// 테스트 전용: 저장 초기화.
export function _resetForTests(): void {
  mem.clear();
  if (hasLS) {
    try {
      localStorage.removeItem(WALLET_KEY);
      localStorage.removeItem(COLLECTION_KEY);
      localStorage.removeItem(ACTIVE_KEY);
      localStorage.removeItem(ROSTER_KEY);
    } catch {
      /* ignore */
    }
  }
}
