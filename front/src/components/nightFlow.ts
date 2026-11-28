import { getDeskAmbient, getWindowAmbient } from "./flyStage";

/*
 * 夜になる流れの「絵」の側。封筒が飛んでいったあと、見上げた窓の外が昼から夜になり、机も夜になる。
 * 「もう一度」では、机の上で、夜の机から昼の机へじわっと戻る。
 * いつ・どの長さで進めるかは、呼ぶ側（FlyAway.tsx と WritePage.tsx）が決める。ここは進み具合から絵を作るだけ。
 *
 * 仕組み（背景を作った側の見本どおり）:
 *   窓 … 昼・夕方・夜・町の明かり・明かりのにじみ・星を 2D の canvas で重ね、窓のそよ風の部品へ
 *        「動かす元の絵」として渡す（setImageSource）。だから夜の間も、窓の外の葉は揺れる。
 *   机 … 夜の机と昼の机を 2D の canvas で重ねて、机のそよ風の部品へ渡す。夜の机では、光の筋と塵の層を切る
 *        （昼の色で足してしまうため）。昼へ戻るときは、その強さも 0 → 1 へ戻す。
 * 絵の大きさは、どれも 1536×1024（そよ風の部品が、元の絵と同じ大きさを求めるため）。
 * そよ風の部品が無い（WebGL が使えない）ときは、何もしない。昼のまま進む。
 */

const SIZE = { width: 1536, height: 1024 };

/** 町の明かりの場所 [x, y, 幅, 高さ, 点く順番 0〜1]（1536×1024 の絵での値。背景を作った側の lights.js） */
const LIGHTS: [number, number, number, number, number][] = [
  [1498, 432, 24, 26, 0.539], [1274, 447, 62, 32, 0.398], [1430, 446, 40, 25, 0.857], [1212, 456, 21, 22, 0.014],
  [1415, 485, 24, 23, 0.645], [926, 488, 22, 22, 0.729], [1297, 489, 37, 24, 0.477], [690, 495, 21, 22, 0.585],
  [735, 498, 27, 23, 0.063], [765, 503, 30, 24, 0.91], [799, 504, 36, 24, 0.166], [939, 507, 23, 23, 0.972],
  [582, 511, 24, 23, 0.338], [1171, 510, 53, 47, 0.124], [557, 513, 21, 22, 0.43], [984, 513, 40, 36, 0.208],
  [756, 549, 29, 28, 0.292], [902, 557, 24, 25, 0.266], [1399, 586, 42, 37, 0.817], [1126, 634, 34, 39, 0.685],
  [1068, 637, 25, 28, 0.776],
];

const SOURCES = {
  day: "/window/open/view_open.png",
  dusk: "/night/dusk.png",
  night: "/night/night.png",
  lights: "/night/lights.png",
  glow: "/night/lights_glow.png",
  stars: "/night/stars.png",
  deskDay: "/desk-bg.png",
  deskNight: "/night/desk_night.png",
} as const;

type Images = Record<keyof typeof SOURCES, HTMLImageElement>;

let loading: Promise<Images> | null = null;
let images: Images | null = null;
let windowCanvas: HTMLCanvasElement | null = null;
let deskCanvas: HTMLCanvasElement | null = null;
let deskIsNight = false;
let dayRaf = 0;

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`絵を読めません: ${src}`));
    image.src = src;
  });
}

function makeCanvas() {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE.width;
  canvas.height = SIZE.height;
  return canvas;
}

/**
 * 重ねるのに使った canvas を手放す（そよ風の部品へ渡した絵は、部品の側へ写してあるので、もう要らない）。
 * 1536×1024 の canvas は 1 枚で約 6MB。スマホ・iPad では、残しておくと結果の画面でメモリが足りなくなる。
 * 大きさを 0 にすると、ブラウザ（特に Safari）が中身をすぐ捨てる。次に要るときは、また作る。
 */
function releaseCanvas(canvas: HTMLCanvasElement | null): null {
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
  return null;
}

/** 夜の絵を先に読んでおく（書く画面にいる間に呼ぶ）。何度呼んでも、読むのは 1 回 */
export function preloadNight(): Promise<void> {
  if (!loading) {
    const keys = Object.keys(SOURCES) as (keyof typeof SOURCES)[];
    loading = Promise.all(keys.map((key) => loadImage(SOURCES[key]))).then((list) => {
      images = Object.fromEntries(keys.map((key, i) => [key, list[i]])) as Images;
      return images;
    });
    // 読めなかったら、次に呼ばれたときにもう一度試す
    loading.catch(() => {
      loading = null;
    });
  }
  return loading.then(() => undefined);
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * 窓の外を、進み具合 p（0 = 昼、1 = 夜。時間に比例）の絵にする。
 *   夕方 0〜0.34 → 夜 0.26〜0.66 → 町の明かりが 1 か所ずつ（0.50〜0.81）→ 明かりのにじみ 0.56〜0.86 → 星 0.70〜0.97
 * preloadNight が済んでいること。
 */
export function drawNightWindow(progress: number) {
  const ambient = getWindowAmbient();
  if (!images || !ambient) return;
  const p = Math.min(1, Math.max(0, progress));
  if (p === 0) {
    ambient.setImageSource(images.day);
    ambient.setStrength({ light: 1.3 });
    return;
  }
  windowCanvas ??= makeCanvas();
  const ctx = windowCanvas.getContext("2d");
  if (!ctx) return;
  const dusk = smooth(0, 0.34, p);
  const night = smooth(0.26, 0.66, p);
  // 上に重ねる絵が透けなくなったら、下の絵は描かない（毎コマ描くので、少しでも軽く）
  ctx.globalAlpha = 1;
  if (night >= 1) {
    ctx.drawImage(images.night, 0, 0);
  } else {
    if (dusk < 1) ctx.drawImage(images.day, 0, 0);
    if (dusk > 0) {
      ctx.globalAlpha = dusk;
      ctx.drawImage(images.dusk, 0, 0);
    }
    if (night > 0) {
      ctx.globalAlpha = night;
      ctx.drawImage(images.night, 0, 0);
    }
  }
  // 町の明かりは、1 か所ずつ順番に点く
  for (const [x, y, w, h, order] of LIGHTS) {
    const a = smooth(0.5 + 0.26 * order, 0.55 + 0.26 * order, p);
    if (a > 0) {
      ctx.globalAlpha = a;
      ctx.drawImage(images.lights, x, y, w, h, x, y, w, h);
    }
  }
  // 明かりのにじみ（1 枚で、明かりが増えるのに合わせて濃くなる）と、星
  const glow = smooth(0.56, 0.86, p);
  if (glow > 0) {
    ctx.globalAlpha = glow;
    ctx.drawImage(images.glow, 0, 0);
  }
  const stars = smooth(0.7, 0.97, p);
  if (stars > 0) {
    ctx.globalAlpha = stars;
    ctx.drawImage(images.stars, 0, 0);
  }
  ambient.setImageSource(windowCanvas);
  // 夜は、光のゆらぎを弱める
  ambient.setStrength({ light: 1.3 - 0.8 * night });
  // 夜になりきったら、これ以上は描き替えないので、重ねるのに使った canvas を手放す
  if (p >= 1) windowCanvas = releaseCanvas(windowCanvas);
}

/** 夜の進み具合のうち、空が夜の色になる分（0〜1）。障子の桟などを、同じ調子で暗くするのに使う */
export const NIGHT_SKY = { from: 0.26, to: 0.66 } as const;
/** 開いた窓から入る昼の光が、消えきる進み具合 */
export const NIGHT_DUSK_END = 0.34;

/** 机を、夜（k = 0）から昼（k = 1）の間の絵にする。光の筋と塵も、昼へ戻るのに合わせて戻す */
function mixDesk(k: number) {
  const ambient = getDeskAmbient();
  if (!images || !ambient) return;
  if (k >= 1) {
    ambient.setImageSource(images.deskDay);
    deskCanvas = releaseCanvas(deskCanvas);
  } else if (k <= 0) {
    ambient.setImageSource(images.deskNight);
    deskCanvas = releaseCanvas(deskCanvas);
  } else {
    deskCanvas ??= makeCanvas();
    const ctx = deskCanvas.getContext("2d");
    if (!ctx) return;
    ctx.globalAlpha = 1;
    ctx.drawImage(images.deskNight, 0, 0);
    ctx.globalAlpha = k;
    ctx.drawImage(images.deskDay, 0, 0);
    ambient.setImageSource(deskCanvas);
  }
  ambient.setLayers({ shaft: k > 0, dust: k > 0 });
  ambient.setStrength({ shaft: k, dust: k });
}

/** 机を夜にする（窓の外が夜になりきって、机が画面に映っていない間に呼ぶ） */
export function setDeskNight() {
  if (!images || !getDeskAmbient()) return;
  cancelAnimationFrame(dayRaf);
  mixDesk(0);
  deskIsNight = true;
}

/** いま机が夜か */
export function isDeskNight() {
  return deskIsNight;
}

/**
 * 机の上で、夜から昼へ、決めた長さでじわっと戻る。窓の外（画面には映っていない）も昼に戻す。
 * 夜でなければ、何もしない。
 */
export function returnDeskToDay(ms: number): Promise<void> {
  if (!deskIsNight) return Promise.resolve();
  deskIsNight = false;
  cancelAnimationFrame(dayRaf);
  drawNightWindow(0);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const start = performance.now();
  return new Promise((resolve) => {
    const step = (now: number) => {
      const k = ms > 0 && !reduced ? Math.min(1, (now - start) / ms) : 1;
      mixDesk(k * k * (3 - 2 * k));
      if (k < 1 && !deskIsNight) dayRaf = requestAnimationFrame(step);
      else resolve();
    };
    dayRaf = requestAnimationFrame(step);
  });
}
