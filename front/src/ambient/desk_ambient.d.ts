/** desk_ambient.js（机の絵に控えめな動きを付ける部品）の型。使う分だけを書く。 */
export type DeskAmbientLayer = "leaf" | "light" | "shaft" | "dust" | "window";

export type DeskAmbientOptions = {
  /** 机の絵。省くと assetsBase + 'desk.png' */
  imageUrl?: string;
  /** shade.png, mask_a.png, mask_b.png の置き場所 */
  assetsBase?: string;
  assetUrls?: { shade?: string; maskA?: string; maskB?: string };
  /** 全体の強さ。0 = 確定した絵そのもの、1 = 既定、上限 2 */
  intensity?: number;
  layers?: Partial<Record<DeskAmbientLayer, boolean>>;
  strength?: Partial<Record<DeskAmbientLayer, number>>;
  fadeSeconds?: number;
  maxScale?: number;
  maxDpr?: number;
  dustCount?: number;
  respectReducedMotion?: boolean;
  autoPause?: boolean;
  /** 中央の幅の縮め方（1 = そのまま）。細い画面で、左右の端の物を残して中央だけを横に詰める */
  squeeze?: number;
  /** 縮める範囲（幅 1536 の絵の x）: [縮め始め, ここから一定, ここまで一定, 縮め終わり] */
  squeezeZone?: number[];
};

export type DeskAmbient = {
  /** 絵と素材を読み終えて、最初の 1 コマを描いたら解決する */
  ready: Promise<void>;
  start(options?: { immediate?: boolean }): void;
  stop(options?: { immediate?: boolean }): void;
  setIntensity(value: number): void;
  setLayers(layers: Partial<Record<DeskAmbientLayer, boolean>>): void;
  setStrength(strength: Partial<Record<DeskAmbientLayer, number>>): void;
  setSpeed(value: number): void;
  /** 中央の幅の縮め方（1 = そのまま）。canvas の CSS の幅も、同じ比で狭めておくこと */
  setSqueeze(value: number): void;
  /** 絵や素材を入れ替える（時刻と動きはそのまま続く）。渡した物だけ替える。切り替わったときに解決する */
  setAssets(assets: {
    imageUrl?: string;
    assetUrls?: { shade?: string; maskA?: string; maskB?: string };
  }): Promise<void>;
  /** 絵を、canvas や読み込み済みの画像から、その場で差し替える（毎コマ呼んでよい） */
  setImageSource(source: TexImageSource): boolean;
  /** GPU に載せた絵と描く場所を手放す（止まった写しを重ねるので、見た目は変わらない）。手放せたら true */
  release(options?: { still?: boolean }): boolean;
  /** release() で手放した物を作り直す。作り直して 1 コマ描いたら解決する */
  restore(): Promise<void>;
  destroy(): void;
};

export const SQUEEZE_ZONE: number[];
/** 元の絵の x（幅 1536 の画素）を、縮めたあとの x にする */
export function squeezeX(x: number, s: number, zone?: number[]): number;
/** 縦横比（幅 ÷ 高さ）に絵の幅を合わせるための縮め方 */
export function squeezeForAspect(aspect: number, minS?: number, zone?: number[]): number;

export function createDeskAmbient(
  canvas: HTMLCanvasElement,
  options?: DeskAmbientOptions,
): DeskAmbient;

export default createDeskAmbient;
