import { squeezeForAspect, squeezeX } from "../ambient/desk_ambient.js";

/*
 * 机の絵（1536×1024）の座標を、画面の位置に直す所。背景（DeskBackground.tsx）、見上げて飛ばす演出
 * （FlyAway.tsx）、封筒が束の下から出てくる所（SendAnimation.tsx）が、同じ関数を使う。
 *
 * 背景は「絵で画面を覆う」。3:2 以上の横長の画面では、絵をそのまま広げて、上下を切る。
 * 3:2 より細い画面では、絵の中央（x=300〜1100 のあたり）だけを横に詰めて、左右の端の小物（便箋の束・封筒・
 * インク瓶・万年筆・押し花）を切らずに残す（背景を作った側の仕組み。desk_ambient.js の squeezeX）。
 * 詰める量 s は画面の縦横比で決まり、0.72 倍より詰めない（それより細い画面では、左右が切れる）。
 * 詰めても、絵の縦の位置と大きさは変わらない。横の位置だけが、x によって違う量だけ動く。
 */

export const DESK_IMAGE_SIZE = { width: 1536, height: 1024 } as const;

export type DeskLayout = {
  /** 中央の幅の縮め方（1 = 詰めない） */
  squeeze: number;
  /** 画面を覆う絵の箱の大きさと、左上（画面の px。箱は画面の中央に置く） */
  width: number;
  height: number;
  left: number;
  top: number;
  /** 絵の 1 画素の、画面での高さ（px）。詰めない所では、幅も同じ */
  pixel: number;
  /** 絵の x（0〜1536）の、箱の左端からの位置（px） */
  boxX(imageX: number): number;
  /** 絵の x（0〜1536）の、箱の幅に対する割合（%） */
  percentX(imageX: number): number;
};

/** 画面の大きさ（px）から、絵の置き方を決める */
export function deskLayout(viewWidth: number, viewHeight: number): DeskLayout {
  const squeeze = viewHeight > 0 ? squeezeForAspect(viewWidth / viewHeight) : 1;
  // 詰めたあとの絵の幅（絵の画素）。高さは 1024 のまま
  const imageWidth = squeezeX(DESK_IMAGE_SIZE.width, squeeze);
  const aspect = imageWidth / DESK_IMAGE_SIZE.height;
  const width = Math.max(viewWidth, viewHeight * aspect);
  const height = width / aspect;
  const pixel = height / DESK_IMAGE_SIZE.height;
  return {
    squeeze,
    width,
    height,
    left: (viewWidth - width) / 2,
    top: (viewHeight - height) / 2,
    pixel,
    boxX: (imageX) => squeezeX(imageX, squeeze) * pixel,
    percentX: (imageX) => (squeezeX(imageX, squeeze) / imageWidth) * 100,
  };
}

/** いまの画面の置き方 */
export function currentDeskLayout(): DeskLayout {
  return deskLayout(window.innerWidth, window.innerHeight);
}

/** 便箋のいちばん上の 1 枚の右の縁（絵の x）。封筒が束の下から出てくる所で、ここまで封筒を描かない */
export const SHEET_RIGHT_X = 220;
/** 開く窓（2 本の太い柱の間）の左右（絵の x）。詰める範囲の「一定」の所に入るので、一様に縮む */
export const OPENING_X = { left: 309, right: 849 } as const;

/**
 * 机の場面（.start-scene）に、絵の置き方を CSS の変数として渡す。
 *   --bg-w / --bg-h  … 画面を覆う絵の箱の大きさ
 *   --open-left / --open-width … 開く窓の位置（箱の幅に対する %）
 *   --sheet-right    … 便箋の右の縁（同上）
 * 詰めないとき（3:2 以上）は、変数を外して、CSS の側の既定の式（画面の大きさから直接決まる）に任せる。
 */
export function applyDeskLayout(scene: HTMLElement, layout: DeskLayout) {
  const names = ["--bg-w", "--bg-h", "--open-left", "--open-width", "--sheet-right"];
  if (layout.squeeze >= 1) {
    names.forEach((name) => scene.style.removeProperty(name));
    return;
  }
  // 箱の大きさは、px で固定せず、CSS の画面の単位（vw・dvh）で渡す。スマホでは、アドレスバーが出たり引っ込んだりして、
  // JS で測った高さ（innerHeight）と、場面の高さ（100dvh）が食い違うことがある。px で渡すと箱が場面より低くなり、
  // 上の端に、詰めていない下の絵が帯のように見えて、窓の桟が食い違う
  const aspect = layout.width / layout.height;
  scene.style.setProperty("--bg-w", `max(100vw, calc(100dvh * ${aspect}))`);
  scene.style.setProperty("--bg-h", `max(100dvh, calc(100vw / ${aspect}))`);
  scene.style.setProperty("--open-left", `${layout.percentX(OPENING_X.left)}%`);
  scene.style.setProperty(
    "--open-width",
    `${layout.percentX(OPENING_X.right) - layout.percentX(OPENING_X.left)}%`,
  );
  scene.style.setProperty("--sheet-right", `${layout.percentX(SHEET_RIGHT_X)}%`);
}
