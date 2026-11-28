import type { StrokeOptions } from "perfect-freehand";

/**
 * 書くときに選べるペンの種類と太さ（書く画面の BrushPicker で選ぶ）。
 *
 * 線 1 本ごとに、書きはじめたときのペンを覚える（途中で変えると、それ以降の線だけが変わる）。
 * 送る線のデータにも、線ごとのペン（brush）を入れる（back/src/drawings.py の Stroke.brush）。
 * 分類のモデルは、このペンで描いた画像そのものを見る（front で描いた PNG をバックエンドへ送る）。
 *
 * 種類や太さを足す・変えるときは、バックエンドの受け入れ（back/src/drawings.py の BrushIn）も合わせる。
 */

export type BrushType = "pen" | "marker" | "brush";
export type BrushSize = "thin" | "normal" | "thick";
export type Brush = { type: BrushType; size: BrushSize };

/** はじめに選ばれているペン（ペンを選べるようにする前と同じ書き味） */
export const DEFAULT_BRUSH: Brush = { type: "pen", size: "normal" };

export const BRUSH_TYPES: { id: BrushType; label: string; note: string }[] = [
  { id: "pen", label: "ペン", note: "筆圧や速さで、太さが少し変わる" },
  { id: "marker", label: "マーカー", note: "太さが変わらない" },
  { id: "brush", label: "筆", note: "太さが大きく変わり、書きはじめと終わりが細い" },
];

/** 太さは、枠の一辺に対する線の太さ（筆圧が真ん中のとき） */
export const BRUSH_SIZES: { id: BrushSize; label: string; ratio: number }[] = [
  { id: "thin", label: "細い", ratio: 0.012 },
  { id: "normal", label: "ふつう", ratio: 0.02 },
  { id: "thick", label: "太い", ratio: 0.035 },
];

export function widthRatio(brush: Brush) {
  return BRUSH_SIZES.find((s) => s.id === brush.size)?.ratio ?? 0.02;
}

/**
 * 線の書き味（perfect-freehand に渡す値）。size は枠の一辺のピクセル数。
 * thinning: 筆圧で太さが変わる幅（0.6 なら 0.4〜1.6 倍）。smoothing: ふちのなめらかさ。
 * streamline: 手ぶれの補正。start / end の taper: 書きはじめ・終わりを細くする長さ（ピクセル）。
 * ペン（スタイラス）以外は筆圧を測れないので、書く速さから筆圧を作る（simulatePressure）。
 */
export function strokeOptions(brush: Brush, size: number, isPen: boolean): StrokeOptions {
  const width = size * widthRatio(brush);
  switch (brush.type) {
    case "marker":
      return { size: width, thinning: 0, smoothing: 0.5, streamline: 0.5, simulatePressure: false };
    case "brush":
      return {
        size: width * 1.3,
        thinning: 0.85,
        smoothing: 0.6,
        streamline: 0.45,
        simulatePressure: !isPen,
        start: { taper: width * 4 },
        end: { taper: width * 6 },
      };
    default:
      return { size: width, thinning: 0.6, smoothing: 0.5, streamline: 0.5, simulatePressure: !isPen };
  }
}

const STORAGE_KEY = "ito.brush";

/** 前に選んだペン（このブラウザだけで覚える。読めなければ DEFAULT_BRUSH） */
export function loadBrush(): Brush {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Brush | null;
    if (
      saved &&
      BRUSH_TYPES.some((t) => t.id === saved.type) &&
      BRUSH_SIZES.some((s) => s.id === saved.size)
    ) {
      return { type: saved.type, size: saved.size };
    }
  } catch {
    // 読めなくても、はじめのペンで続ける
  }
  return DEFAULT_BRUSH;
}

export function saveBrush(brush: Brush) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(brush));
  } catch {
    // 覚えられなくても続ける
  }
}
