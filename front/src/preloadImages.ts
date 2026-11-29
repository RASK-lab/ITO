/**
 * 絵を先に読んで、描ける状態（デコード済み）にしておく。
 * 演出が始まった瞬間に絵を読みはじめると、スマホでは、絵が遅れて出たり、デコードで動きが止まったりするため。
 * 同じ絵は 1 回だけ読む。読めなかったら、次に呼ばれたときにもう一度試す。失敗しても投げない。
 */

const loading = new Map<string, Promise<void>>();
/** 読んだ絵を手放さないように持っておく（手放すと、デコードした中身が捨てられやすい） */
const kept = new Map<string, HTMLImageElement>();

export function preloadImage(src: string, high = false): Promise<void> {
  const known = loading.get(src);
  if (known) return known;
  const image = new Image();
  if (high) image.fetchPriority = "high";
  image.decoding = "async";
  image.src = src;
  kept.set(src, image);
  const done = image.decode().catch(() => {
    loading.delete(src);
    kept.delete(src);
  });
  loading.set(src, done);
  return done;
}

/**
 * 手紙を畳んで封筒に入れる演出（SendAnimation）と、封筒を飛ばす演出（FlyAway）で使う絵。
 * SendAnimation.tsx・SendAnimation.css・FlyAway.tsx で使っている物と合わせる。
 * 最初の読み込みの幕（front/index.html の IMAGES）でも同じ絵を読んでいるので、変えたらそちらも合わせる。
 */
const SEND_IMAGES = [
  "/letter-bg-soft.png",
  "/send/env_side.png",
  "/send/env_body_soft.png",
  "/send/env_front_soft.png",
  "/send/env_flap_closed_shadow.png",
  "/send/env_flap_closed_soft.png",
  "/send/env_flap.png",
  "/send/seal.png",
];

/** 封筒の演出の絵を、ほかの絵より先に読む（書く画面にいる間に呼ぶ） */
export function preloadSendImages(): Promise<void> {
  return Promise.all(SEND_IMAGES.map((src) => preloadImage(src, true))).then(() => undefined);
}
