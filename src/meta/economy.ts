// 수집·성장 메타 레이어 (D-034 최소 증명).
// 서버 0: 저장은 localStorage(없으면 메모리 폴백, 테스트/노드 환경).
// 결정론 엔진과 분리 — 코인/해금은 능력에 영향 없음(코스메틱/진행 마커).
import collection from '../content/collection.json';

export type Medal = 'gold' | 'silver' | 'bronze' | 'none';

const WALLET_KEY = 'foodolympic.wallet.v1';
const COLLECTION_KEY = 'foodolympic.collection.v1';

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

function readRaw(key: string): string | null {
  if (hasLS) {
    try {
      return localStorage.getItem(key);
    } catch {
      return mem.get(key) ?? null;
    }
  }
  return mem.get(key) ?? null;
}

function writeRaw(key: string, value: string): void {
  if (hasLS) {
    try {
      localStorage.setItem(key, value);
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
  return Math.max(0, Math.floor(w.coins));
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
  return { ok: true, coins: next };
}

// 테스트 전용: 저장 초기화.
export function _resetForTests(): void {
  mem.clear();
  if (hasLS) {
    try {
      localStorage.removeItem(WALLET_KEY);
      localStorage.removeItem(COLLECTION_KEY);
    } catch {
      /* ignore */
    }
  }
}
