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
