/**
 * 手元に届いた靴下（図鑑で解放されている靴下）を覚えておく。
 * ブラウザの保存場所に、靴下の id の並びとして残す。
 */

const STORAGE_KEY = "ito.ownedSocks";

/**
 * デモ用: はじめて開いたときから、図鑑をこの割合だけ埋めた状態で見せる（0 で無効）。
 * レアリティごとに、この割合ずつ埋める（いまの 34 足だと、19 足 = 半分強が埋まる）。
 * 埋める靴下は id から決まるので、開くたびに変わらない。保存はしない（実際に届いた靴下は、これに足される）。
 */
const TEST_FILL_RATIO = 0.5;

// ブラウザの保存場所が使えないときは、ページを開いている間だけ覚える
let fallback: string[] = [];

function loadStored(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === "string");
    }
  } catch {
    // 下の fallback を使う
  }
  return fallback;
}

/** 届いた靴下を 1 足、図鑑に加える */
export function addOwnedSock(id: string): void {
  const ids = loadStored();
  if (ids.includes(id)) return;
  const next = [...ids, id];
  fallback = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 保存できなくても、このページを開いている間は fallback で動く
  }
}

/**
 * id から決まる 0〜1 の数（テスト用の埋め方を、毎回同じにする）。
 * 似た id（HEIR-01、HEIR-02 …）でも散らばるよう、最後によく混ぜる。
 */
function hash01(id: string): number {
  let h = 2166136261;
  for (const ch of id) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * 図鑑で解放されている靴下の id。socks は図鑑に載っている全部の靴下（id とレアリティ）。
 * 靴下のデータが入れ替わって、もう無い靴下の id が残っていても、それは数えない。
 */
export function loadOwnedSocks(socks: { id: string; rarity: string }[]): Set<string> {
  const known = new Set(socks.map((s) => s.id));
  const owned = new Set(loadStored().filter((id) => known.has(id)));
  if (TEST_FILL_RATIO > 0) {
    // レアリティごとに、同じ割合ずつ埋める（一部の段だけが埋まったり空いたりしないように）
    const byRarity = new Map<string, string[]>();
    for (const s of socks) byRarity.set(s.rarity, [...(byRarity.get(s.rarity) ?? []), s.id]);
    for (const ids of byRarity.values()) {
      ids
        .sort((a, b) => hash01(a) - hash01(b))
        .slice(0, Math.round(ids.length * TEST_FILL_RATIO))
        .forEach((id) => owned.add(id));
    }
  }
  return owned;
}
