import type { Sock } from "./api/drawings";

/** シェアする画像の大きさ（Instagram の縦長の投稿と同じ 4:5） */
export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;

/**
 * X のカード用の画像の大きさ。X の大きなカード（summary_large_image）に合う横長。
 * バックエンド（back/src/share.py の CARD_WIDTH と CARD_HEIGHT）と同じ値にする。
 */
export const X_CARD_WIDTH = 1200;
export const X_CARD_HEIGHT = 630;

/** 字の書体。アプリと同じ（英字は ITO のロゴの書体、ほかは Komorebi Gothic） */
const FONT = "'ITO Latin', 'Komorebi Gothic', serif";
const INK = "#2a1808";
const INK_SOFT = "rgba(58, 32, 16, 0.7)";
const SEAL = "#7d2630";

/** 机の絵（靴下が届く、夜の机）と、手紙の紙の絵（アプリと同じ物） */
const DESK_IMAGE = "/pic/result-desk-bg-night.jpg";
const PAPER_IMAGE = "/letter-bg-soft.png";

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`画像を読めません: ${src}`));
    image.src = src;
  });
}

/** 画像に使う書体を読み込んでおく（読み込む前に描くと、別の書体で描かれる） */
async function loadFonts() {
  try {
    await Promise.all([
      document.fonts.load(`40px 'Komorebi Gothic'`, "靴下"),
      document.fonts.load(`40px 'ITO Latin'`, "ITO"),
    ]);
  } catch {
    // 読めなければ、代わりの書体で描く
  }
}

/** 幅に収まるよう、1 文字ずつ見て行を分ける（日本語は単語の切れ目がないため） */
function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const lines: string[] = [];
  let line = "";
  for (const ch of text) {
    // 句読点や閉じかっこは、行の頭に送らない
    if (
      line !== "" &&
      !"。、」".includes(ch) &&
      ctx.measureText(line + ch).width > maxWidth
    ) {
      lines.push(line);
      line = ch;
    } else {
      line += ch;
    }
  }
  if (line !== "") lines.push(line);
  return lines;
}

function toBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("画像を作れません"))),
      type,
      quality,
    );
  });
}

/** 字の間隔（使えるブラウザだけ。使えなければ詰めたまま） */
function setSpacing(ctx: CanvasRenderingContext2D, px: number) {
  if ("letterSpacing" in ctx) ctx.letterSpacing = `${px}px`;
}

/** 机の絵を、カードいっぱいに（はみ出す所は切って）敷く */
function drawDesk(ctx: CanvasRenderingContext2D, desk: HTMLImageElement, w: number, h: number) {
  const scale = Math.max(w / desk.width, h / desk.height);
  const dw = desk.width * scale;
  const dh = desk.height * scale;
  ctx.drawImage(desk, (w - dw) / 2, (h - dh) / 2, dw, dh);
  // 紙を目立たせるよう、机を少し沈める（夜の絵はもともと暗いので、ほんの少しだけ）
  ctx.fillStyle = "rgba(8, 6, 20, 0.1)";
  ctx.fillRect(0, 0, w, h);
}

/**
 * 手紙の紙を敷く。ちぎれた縁の形がつぶれないよう、絵を 9 つに切って、四隅はそのまま、
 * 辺と中は伸ばして並べる（CSS の border-image と同じ）。影は紙の輪郭に沿って落とす。
 */
function drawPaper(
  ctx: CanvasRenderingContext2D,
  paper: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
  edge: number,
) {
  // 絵の側の切り方（index.css の border-image-slice と同じ）と、置く側の縁の幅
  const [st, sr, sb, sl] = [110, 90, 120, 90];
  const [dt, dr, db, dl] = [edge * 1.1, edge * 0.9, edge * 1.2, edge * 0.9];
  const sx = [0, sl, paper.width - sr, paper.width];
  const sy = [0, st, paper.height - sb, paper.height];
  const dx = [x, x + dl, x + w - dr, x + w];
  const dy = [y, y + dt, y + h - db, y + h];
  const layer = document.createElement("canvas");
  layer.width = ctx.canvas.width;
  layer.height = ctx.canvas.height;
  const lctx = layer.getContext("2d");
  if (!lctx) return;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      lctx.drawImage(
        paper,
        sx[c], sy[r], sx[c + 1] - sx[c], sy[r + 1] - sy[r],
        dx[c], dy[r], dx[c + 1] - dx[c], dy[r + 1] - dy[r],
      );
    }
  }
  ctx.save();
  ctx.shadowColor = "rgba(20, 8, 2, 0.5)";
  ctx.shadowBlur = edge * 0.6;
  ctx.shadowOffsetX = edge * 0.08;
  ctx.shadowOffsetY = edge * 0.22;
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
}

/**
 * 書いた「と」（白地に黒）を、白を透かしてインクの色にした絵にする。紙の上にじかに書いたように見せる。
 */
function inkDrawing(drawing: HTMLImageElement, size: number): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = out.height = size;
  const ctx = out.getContext("2d");
  if (!ctx) return out;
  ctx.drawImage(drawing, 0, 0, size, size);
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const dark = 255 - (d[i] + d[i + 1] + d[i + 2]) / 3;
    d[i] = 0x2a;
    d[i + 1] = 0x18;
    d[i + 2] = 0x08;
    d[i + 3] = dark;
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

/**
 * 書いた「と」を、切手のような小さな紙に載せて貼る。縁はミシン目のぎざぎざ、内側に封蝋の赤の細い枠。
 * (cx, cy) は切手の中心、size は一辺、angle は傾き（度）。
 */
function drawStamp(
  ctx: CanvasRenderingContext2D,
  drawing: HTMLImageElement,
  cx: number,
  cy: number,
  size: number,
  angle: number,
) {
  const stamp = document.createElement("canvas");
  stamp.width = stamp.height = Math.ceil(size);
  const sctx = stamp.getContext("2d");
  if (!sctx) return;
  sctx.fillStyle = "#f6ecd6";
  sctx.fillRect(0, 0, size, size);
  // ミシン目（縁に並べた半円を抜く）
  const holes = 12;
  const r = size / holes / 2.6;
  sctx.globalCompositeOperation = "destination-out";
  for (let i = 0; i <= holes; i++) {
    const t = (i / holes) * size;
    for (const [hx, hy] of [[t, 0], [t, size], [0, t], [size, t]]) {
      sctx.beginPath();
      sctx.arc(hx, hy, r, 0, Math.PI * 2);
      sctx.fill();
    }
  }
  sctx.globalCompositeOperation = "source-over";
  const inset = size * 0.09;
  sctx.strokeStyle = SEAL;
  sctx.lineWidth = Math.max(1.5, size * 0.012);
  sctx.strokeRect(inset, inset, size - inset * 2, size - inset * 2);
  const pad = size * 0.13;
  sctx.drawImage(inkDrawing(drawing, 512), pad, pad, size - pad * 2, size - pad * 2);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.shadowColor = "rgba(30, 12, 2, 0.35)";
  ctx.shadowBlur = size * 0.05;
  ctx.shadowOffsetY = size * 0.02;
  ctx.drawImage(stamp, -size / 2, -size / 2, size, size);
  ctx.restore();
}

/** くつしたを紙の上に置く（紙に落ちる影つき） */
function drawSock(ctx: CanvasRenderingContext2D, sock: HTMLImageElement, x: number, y: number, size: number) {
  ctx.save();
  ctx.shadowColor = "rgba(40, 20, 8, 0.3)";
  ctx.shadowBlur = size * 0.025;
  ctx.shadowOffsetX = size * 0.006;
  ctx.shadowOffsetY = size * 0.018;
  ctx.drawImage(sock, x, y, size, size);
  ctx.restore();
}

/** レアリティを、紙に押した印のように（赤い細い枠の中の字、少し傾ける） */
function drawRarity(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, fontSize: number) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((-2 * Math.PI) / 180);
  ctx.font = `${fontSize}px ${FONT}`;
  setSpacing(ctx, fontSize * 0.3);
  const w = ctx.measureText(text).width + fontSize * 1.6;
  const h = fontSize * 1.6;
  ctx.strokeStyle = SEAL;
  ctx.lineWidth = Math.max(1.5, fontSize * 0.05);
  ctx.strokeRect(-w / 2, -h / 2, w, h);
  ctx.fillStyle = SEAL;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, fontSize * 0.15, fontSize * 0.04);
  ctx.restore();
}

/** 名前を 1 行で。長い名前は、幅に収まるまで字を小さくする */
function drawName(ctx: CanvasRenderingContext2D, name: string, cx: number, y: number, size: number, maxWidth: number) {
  let s = size;
  ctx.font = `${s}px ${FONT}`;
  setSpacing(ctx, s * 0.08);
  while (s > size * 0.6 && ctx.measureText(name).width > maxWidth) {
    s -= 2;
    ctx.font = `${s}px ${FONT}`;
    setSpacing(ctx, s * 0.08);
  }
  ctx.fillStyle = INK;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(name, cx, y, maxWidth);
}

/** 罫線（中央に、封蝋の赤の小さなひし形） */
function drawRule(ctx: CanvasRenderingContext2D, cx: number, y: number, half: number) {
  ctx.save();
  ctx.strokeStyle = "rgba(90, 55, 20, 0.4)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - half, y);
  ctx.lineTo(cx - 16, y);
  ctx.moveTo(cx + 16, y);
  ctx.lineTo(cx + half, y);
  ctx.stroke();
  ctx.fillStyle = SEAL;
  ctx.beginPath();
  ctx.moveTo(cx, y - 7);
  ctx.lineTo(cx + 7, y);
  ctx.lineTo(cx, y + 7);
  ctx.lineTo(cx - 7, y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** ITO のロゴ（アプリと同じ筆記体） */
function drawLogo(ctx: CanvasRenderingContext2D, cx: number, y: number, size: number) {
  ctx.save();
  ctx.font = `${size}px ${FONT}`;
  setSpacing(ctx, size * 0.04);
  ctx.fillStyle = INK;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillText("ITO", cx, y);
  ctx.restore();
}

async function loadAll(sock: Sock, drawingImage: string) {
  const [sockImage, drawing, desk, paper] = await Promise.all([
    loadImage(sock.image),
    loadImage(drawingImage),
    loadImage(DESK_IMAGE),
    loadImage(PAPER_IMAGE),
    loadFonts(),
  ]);
  return { sockImage, drawing, desk, paper };
}

/**
 * シェアする画像（PNG。縦長 4:5）を作る。机の上に手紙の紙を広げ、その上に、くつした、
 * 切手にした書いた「と」、レアリティの印、名前、説明を並べる（アプリの画面と同じ紙・インク・封蝋の赤）。
 *
 * @param drawingImage 書いた「と」の画像（白地に黒の正方形。data URL）
 */
export async function makeShareCard(
  sock: Sock,
  drawingImage: string,
): Promise<Blob> {
  const { sockImage, drawing, desk, paper } = await loadAll(sock, drawingImage);

  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas を使えません");
  const center = CARD_WIDTH / 2;

  drawDesk(ctx, desk, CARD_WIDTH, CARD_HEIGHT);
  drawPaper(ctx, paper, 64, 56, CARD_WIDTH - 128, CARD_HEIGHT - 112, 56);

  drawLogo(ctx, center, 196, 76);

  drawSock(ctx, sockImage, center - 330, 210, 600);
  drawStamp(ctx, drawing, 830, 330, 210, 6);
  ctx.save();
  ctx.translate(830, 470);
  ctx.rotate((6 * Math.PI) / 180);
  ctx.font = `24px ${FONT}`;
  setSpacing(ctx, 3);
  ctx.fillStyle = INK_SOFT;
  ctx.textAlign = "center";
  ctx.fillText("書いた「と」", 0, 0);
  ctx.restore();

  drawRule(ctx, center, 850, 300);
  drawRarity(ctx, sock.rarity, center, 918, 30);
  drawName(ctx, sock.name, center, 1022, 66, 780);

  ctx.font = `32px ${FONT}`;
  setSpacing(ctx, 1.5);
  ctx.fillStyle = INK_SOFT;
  ctx.textAlign = "center";
  wrap(ctx, sock.comment, 760)
    .slice(0, 3)
    .forEach((line, i) => ctx.fillText(line, center, 1090 + i * 52));

  return toBlob(canvas, "image/png");
}

/**
 * X のカード用の画像（JPEG。100〜200KB ほど）を作る。makeShareCard の横長版。
 * 机の上の紙の左にくつした、右に切手にした書いた「と」、レアリティの印、名前、ロゴを並べる。
 *
 * X の小さな表示でも読めるよう、文字を大きくし、説明は載せない（説明は、ページの
 * カードの指定のほうに入る）。X は画像を中央寄りで切り抜くことがあり、左下には題の札を
 * 重ねるので、端と左下には大事なものを置かない。
 *
 * @param drawingImage 書いた「と」の画像（白地に黒の正方形。data URL）
 */
export async function makeXCard(
  sock: Sock,
  drawingImage: string,
): Promise<Blob> {
  const { sockImage, drawing, desk, paper } = await loadAll(sock, drawingImage);

  const canvas = document.createElement("canvas");
  canvas.width = X_CARD_WIDTH;
  canvas.height = X_CARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas を使えません");

  // JPEG は透明を持てないので、机の絵で全体を塗ってから描く
  drawDesk(ctx, desk, X_CARD_WIDTH, X_CARD_HEIGHT);
  drawPaper(ctx, paper, 44, 30, X_CARD_WIDTH - 88, X_CARD_HEIGHT - 60, 40);

  // 左にくつした
  drawSock(ctx, sockImage, 90, 70, 490);

  // 右の列。上から、書いた「と」の切手、レアリティの印、名前、ロゴ
  const center = 870;
  drawStamp(ctx, drawing, center, 165, 190, 5);
  drawRarity(ctx, sock.rarity, center, 330, 30);
  drawName(ctx, sock.name, center, 430, 64, 500);
  drawLogo(ctx, center, 535, 60);

  return toBlob(canvas, "image/jpeg", 0.85);
}

/**
 * シェア用のアドレスの末尾に付ける番号。
 * X は、一度読んだアドレスのカードを 1 週間ほど覚えている。カードの画像や文を直したのに
 * 古いカードが出続けるときは、この番号を上げる（別のアドレスとして読み直される）。
 */
const SHARE_PAGE_VERSION = 2;

/**
 * くつしたごとのシェア用のアドレス（例: https://…/s/worn-01/?v=2）。
 * このページには、X などがカードとして出す画像の指定（OGP）が書いてある。
 * 人が開くと、最初の画面に移る。ページは scripts/build-share.py が作る。
 */
export function sharePageUrl(sock: Sock): string {
  return `${window.location.origin}/s/${sock.id.toLowerCase()}/?v=${SHARE_PAGE_VERSION}`;
}
