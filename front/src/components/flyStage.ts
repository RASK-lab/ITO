import type { DeskAmbient } from "../ambient/desk_ambient.js";

/**
 * 「見上げて飛ばす」演出（FlyAway.tsx）と、背景（DeskBackground.tsx / WindowView.tsx）の間で共有する物。
 * 演出は背景の部品を id で探して動かす（SendAnimation が #send-root へ出すのと同じやり方）。
 */

/** 机の絵・窓の絵をまとめて動かす箱。見上げる動きは、この箱の transform で作る */
export const DESK_PAN_ID = "desk-pan";
/** 窓の層（開く障子、光）の箱 */
export const WINDOW_ID = "sky-window";
/** 夜の間、見上げた画面より上を覆う層 */
export const NIGHT_CAP_ID = "sky-night-cap";
/** 夜の机の上に置いておく、止まった小包（WindowView が置く。下の showDeskParcel で出し入れする） */
export const DESK_PARCEL_ID = "desk-parcel";
const DESK_PARCEL_ON = "is-on";

/**
 * 夜の机の上の、止まった小包を出す・外す。
 * 出すのは、机が夜の絵に替わって、まだ画面の外にある間（FlyAway.tsx）。視点が机へ戻るとき、机と一緒に画面へ入ってくる。
 * 外すのは、結果の画面（ResultPage の小包が、同じ位置・同じ見た目で引き継ぐ）が出た時（WritePage.tsx）。
 */
export function showDeskParcel(on: boolean) {
  document.getElementById(DESK_PARCEL_ID)?.classList.toggle(DESK_PARCEL_ON, on);
}
/** 演出の間だけ DESK_PAN_ID の箱に付けるクラス（窓の層を見せる） */
export const FLYING_CLASS = "is-flying";
/** 細い画面で、見上げながら少し引くときに DESK_PAN_ID の箱に付けるクラス（見上げた画面より上の絵も映る） */
export const PULLED_CLASS = "is-pulled";

/*
 * 縦長の絵（public/window/tall.png、1536×2304）の中の位置。単位は絵の画素。
 * 下端の 1024 行（1280〜2304 行目）が机の絵。見上げた画面は 328〜1352 行目（机の面は 1353 行目から。
 * 机がぎりぎり映らない位置）。開く窓は、2 本の太い柱の間（x=309〜849。deskLayout.ts の OPENING_X）で、
 * 見上げた画面の上から 1000 行。
 */
export const TALL = {
  deskRows: 1024,
  /** 机を見ている画面の上端の行 */
  deskTop: 1280,
  /** 見上げた画面の上端の行 */
  upTop: 328,
} as const;

let windowAmbient: DeskAmbient | null = null;
let deskAmbient: DeskAmbient | null = null;

/** 机のそよ風（DeskBackground が作る）を預かる。夜の机の絵を渡すのに使う（nightFlow.ts） */
export function registerDeskAmbient(ambient: DeskAmbient | null) {
  deskAmbient = ambient;
}

export function getDeskAmbient() {
  return deskAmbient;
}

export function getWindowAmbient() {
  return windowAmbient;
}

/** 窓の景色のそよ風（WindowView が作る）を、演出から動かせるように預かる */
export function registerWindowAmbient(ambient: DeskAmbient | null) {
  windowAmbient = ambient;
}

/** 窓の景色のそよ風を動かす・止める。机を見ている間は画面に映らないので、止めておく */
export function runWindowAmbient(on: boolean) {
  if (!windowAmbient) return;
  if (on) windowAmbient.start({ immediate: true });
  else windowAmbient.stop({ immediate: true });
}
