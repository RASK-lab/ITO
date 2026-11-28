/**
 * 「と」を書くブラシ。色はインクの一色だけ、塗りはべた塗りだけ（送る画像は白黒の 1 チャネルなので、
 * かすれや粒のようなテクスチャは入れない）。
 * ブラシの違いは、筆圧と速さに対する線の形（太さ、入りと抜き、ペン先の向き）だけで出す。
 * 線の形は perfect-freehand（getStroke）で作る。
 */
import { getStroke } from "perfect-freehand";
import type { StrokeOptions } from "perfect-freehand";

export type Brush = {
  id: string;
  name: string;
  /** ひとことの紹介 */
  note: string;
  /** 太さの倍率（万年筆を 1 とする。1 で、枠の一辺の 2%） */
  width: number;
  /**
   * perfect-freehand に渡す書き味（size と last はこちらで決める）。
   * thinning は筆圧で太さが変わる幅（負の値なら、強く押すほど細い）。
   */
  feel: Omit<StrokeOptions, "size" | "last" | "simulatePressure">;
  /** 平たいペン先のときだけ、その向き（度。0 で横向き）。無ければ丸いペン先 */
  nibAngle?: number;
};

const PEN_FEEL = { thinning: 0.6, smoothing: 0.5, streamline: 0.5 };

/** 選べるブラシ。先頭が、はじめに選ばれているブラシ */
export const BRUSHES: Brush[] = [
  { id: "fountain", name: "万年筆", note: "いつものインク", width: 1, feel: PEN_FEEL },
  { id: "fine", name: "細字のペン", note: "細く、きっちり", width: 0.55, feel: { thinning: 0.3, smoothing: 0.6, streamline: 0.55 } },
  { id: "bold", name: "太字のペン", note: "どっしり太く", width: 1.8, feel: { thinning: 0.45, smoothing: 0.55, streamline: 0.5 } },
  { id: "ballpoint", name: "ボールペン", note: "どこも同じ太さ", width: 0.6, feel: { thinning: 0, smoothing: 0.5, streamline: 0.5 } },
  { id: "marker", name: "マーカー", note: "太さの変わらない太線", width: 2, feel: { thinning: 0, smoothing: 0.6, streamline: 0.55 } },
  { id: "maru", name: "丸ペン", note: "筆圧で細くも太くも", width: 1.2, feel: { thinning: 0.95, smoothing: 0.5, streamline: 0.45 } },
  { id: "glass", name: "ガラスペン", note: "入りと抜きが細い", width: 0.8, feel: { thinning: 0.5, smoothing: 0.6, streamline: 0.5, start: { taper: 25 }, end: { taper: 25 } } },
  { id: "brush", name: "毛筆", note: "とめ・はらいが出る", width: 2.3, feel: { thinning: 0.85, smoothing: 0.6, streamline: 0.45, start: { taper: 40 }, end: { taper: 60 } } },
  { id: "fudepen", name: "筆ペン", note: "抜きだけ細くなる", width: 1.5, feel: { thinning: 0.7, smoothing: 0.55, streamline: 0.5, end: { taper: 70 } } },
  { id: "bamboo", name: "竹ペン", note: "強く押すほど細い", width: 1.4, feel: { thinning: -0.6, smoothing: 0.5, streamline: 0.5 } },
  { id: "nib", name: "平ペン", note: "斜めのペン先", width: 2, feel: { smoothing: 0.6, streamline: 0.55 }, nibAngle: -45 },
  { id: "nib-flat", name: "横平ペン", note: "横線は細く、縦線は太く", width: 2, feel: { smoothing: 0.6, streamline: 0.55 }, nibAngle: 0 },
  // ここから極太。枠をほとんど塗りつぶせる太さ（枠の 95% を埋めると届く靴下のため）
  { id: "extra-bold", name: "極太ペン", note: "ふつうの 5 倍の太さ", width: 5, feel: { thinning: 0.3, smoothing: 0.55, streamline: 0.5 } },
  { id: "hake", name: "刷毛", note: "枠の 4 分の 1 ほどの太さ", width: 12, feel: { thinning: 0.2, smoothing: 0.6, streamline: 0.5 } },
  { id: "roller", name: "ローラー", note: "数本で枠が埋まる", width: 22, feel: { thinning: 0, smoothing: 0.6, streamline: 0.5 } },
];

export const DEFAULT_BRUSH = BRUSHES[0];

const STORAGE_KEY = "ito.brush";
let fallback = DEFAULT_BRUSH.id;

export function loadBrush(): Brush {
  let id = fallback;
  try {
    id = localStorage.getItem(STORAGE_KEY) ?? id;
  } catch {
    // fallback を使う
  }
  return BRUSHES.find((b) => b.id === id) ?? DEFAULT_BRUSH;
}

export function saveBrush(brush: Brush): void {
  fallback = brush.id;
  try {
    localStorage.setItem(STORAGE_KEY, brush.id);
  } catch {
    // このページを開いている間は fallback で動く
  }
}

// ─────────────── 描く ───────────────

/** 描く点（画素の位置と筆圧 0〜1） */
export type InkPoint = { x: number; y: number; pressure: number };

/** 1 本の線の形（べた塗りする形）。枠の大きさが変わるまで、作り直さずに使い回せる */
export type InkShape = Path2D;

/** 線の基本の太さ（枠の一辺に対する割合。万年筆のとき） */
const LINE_WIDTH_RATIO = 0.02;

/** ふちの点を、角が出ないよう曲線でつないだ形にする */
function outlinePath(outline: number[][]): Path2D {
  const path = new Path2D();
  if (outline.length === 0) return path;
  path.moveTo(outline[0][0], outline[0][1]);
  outline.forEach(([x, y], i) => {
    const [nx, ny] = outline[(i + 1) % outline.length];
    path.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
  });
  path.closePath();
  return path;
}

/** 傾けた平たいペン先を、点から点へ引きずった形 */
function nibPath(points: InkPoint[], width: number, angleDeg: number): Path2D {
  const angle = (angleDeg * Math.PI) / 180;
  const nx = Math.cos(angle) * width * 0.5;
  const ny = Math.sin(angle) * width * 0.5;
  const path = new Path2D();
  const quad = (a: InkPoint, b: InkPoint) => {
    const q = [
      [a.x + nx, a.y + ny],
      [b.x + nx, b.y + ny],
      [b.x - nx, b.y - ny],
      [a.x - nx, a.y - ny],
    ];
    // 向きをそろえる（そろえないと、重なった所が抜ける）
    const cross = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]);
    if (cross < 0) q.reverse();
    path.moveTo(q[0][0], q[0][1]);
    q.slice(1).forEach(([x, y]) => path.lineTo(x, y));
    path.closePath();
  };
  if (points.length === 1) quad(points[0], { ...points[0], x: points[0].x + 0.5 });
  for (let i = 1; i < points.length; i++) quad(points[i - 1], points[i]);
  return path;
}

/**
 * 1 本の線の形を作る。
 * @param size 枠の一辺（画素）。線の太さの基準
 * @param simulatePressure 筆圧を測れない入力（マウス、指）なら true。書く速さから太さを作る
 * @param finished 書き終えた線なら true
 */
export function buildInk(
  points: InkPoint[],
  brush: Brush,
  size: number,
  simulatePressure: boolean,
  finished: boolean,
): InkShape {
  const width = size * LINE_WIDTH_RATIO * brush.width;
  if (brush.nibAngle !== undefined) return nibPath(points, width, brush.nibAngle);
  return outlinePath(
    getStroke(
      points.map((p) => [p.x, p.y, p.pressure]),
      { ...brush.feel, size: width, simulatePressure, last: finished },
    ),
  );
}

/** 線を塗る。インクの一色で、べた塗り */
export function paintInk(ctx: CanvasRenderingContext2D, shape: InkShape, color: string) {
  ctx.fillStyle = color;
  ctx.fill(shape);
}

/**
 * ブラシ選びの見本。小さな枠に、筆圧が強弱する波の線を 1 本描く。
 * 太さは、書く枠に描いたときと同じ割合（見本の幅を、書く枠の一辺とみなす）。
 */
export function paintSample(canvas: HTMLCanvasElement, brush: Brush) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const points: InkPoint[] = [];
  const n = 60;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    points.push({
      x: w * (0.1 + 0.8 * t),
      y: h * (0.52 - 0.22 * Math.sin(t * Math.PI * 2.2)),
      pressure: 0.25 + 0.65 * Math.sin(t * Math.PI),
    });
  }
  paintInk(ctx, buildInk(points, brush, w, false, true), getComputedStyle(canvas).color);
}
