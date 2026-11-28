/**
 * 手元に届いた靴下（図鑑で解放されている靴下）を覚えておく。
 * ブラウザの保存場所に、靴下の id の並びとして残す。
 */

const STORAGE_KEY = "ito.ownedSocks";

/**
 * テスト用: 図鑑をこの割合だけ埋めた状態で見せる（0 で無効）。
 * 埋める靴下は id から決まるので、開くたびに変わらない。保存はしない。
 */
const TEST_FILL_RATIO = 0.6;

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

/** id から決まる 0〜1 の数（テスト用の埋め方を、毎回同じにする） */
function hash01(id: string): number {
  let h = 2166136261;
  for (const ch of id) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

/** 図鑑で解放されている靴下の id。allIds は図鑑に載っている全部の靴下 */
export function loadOwnedSocks(allIds: string[]): Set<string> {
  const owned = new Set(loadStored());
  if (TEST_FILL_RATIO > 0) {
    const count = Math.round(allIds.length * TEST_FILL_RATIO);
    [...allIds]
      .sort((a, b) => hash01(a) - hash01(b))
      .slice(0, count)
      .forEach((id) => owned.add(id));
  }
  return owned;
}
