import type { SavedDrawing } from "./api/drawings";

/**
 * 結果の手紙に出す文を、どこから取るか。
 *   sample … 長さを見るための仮の文（下の SAMPLE_MESSAGE）
 *   api    … 確定の応答で届いた文（result.message。分析の AI が書いた文、または AI が使えないときのテンプレートの文）
 *
 * 切り替え:
 *   - ビルド時の環境変数 VITE_RESULT_MESSAGE（"sample" か "api"）。無いときは api（分析が作った文を、そのまま出す）。
 *     本番のビルドは、この変数を渡していないので、api になる。
 *     仮の文で長さを見たいときは、front/.env.local に VITE_RESULT_MESSAGE=sample と書く（書き換えたら npm run dev を起動し直す）。
 *   - 開発中（npm run dev）だけ、アドレスの ?message=api / ?message=sample でも切り替えられる（環境変数より優先）。
 */
export type MessageSource = "sample" | "api";

/**
 * 文の長さの目安（字）。分析の側は 150 字以内にそろえているが、念のため 180 字まで崩れずに出せるようにしてある。
 * これを超える文は、字を少し小さくして出す（index.css の .result-items__letter-msg--long）。
 */
export const MESSAGE_LONG_FROM = 150;
export const MESSAGE_MAX = 180;

/** 長さを見るための、仮の文（150 字） */
const SAMPLE_MESSAGE =
  "あなたの「と」を、たしかに受け取りました。はじめの一画はまっすぐで迷いがなく、二画目はやわらかく弧を描いて、最後にそっと筆を止めています。急がず、けれど立ち止まりもしない人の字ですね。夜の港町を歩く郵便屋のように、静かに、遠くまで届く力を、感じました。この靴下が、あなたの足もとをあたためますように。";

function asSource(value: unknown): MessageSource | null {
  return value === "sample" || value === "api" ? value : null;
}

export function messageSource(): MessageSource {
  if (import.meta.env.DEV) {
    const fromAddress = asSource(new URLSearchParams(window.location.search).get("message"));
    if (fromAddress) return fromAddress;
  }
  return asSource(import.meta.env.VITE_RESULT_MESSAGE) ?? "api";
}

/**
 * 手紙に出す文を決める。
 * 届いた文は、改行や続いた空白を 1 つの空白にまとめて、前後の空白を落とす（手紙は 1 段落で組むため）。
 * 届いた文が空なら、靴下の名前から短い文を作る（手紙が空にならないように）。
 */
export function letterMessage(result: SavedDrawing, source: MessageSource = messageSource()): string {
  if (source === "sample") return SAMPLE_MESSAGE;
  const text = (result.message ?? "").replace(/\s+/g, " ").trim();
  return text || `あなたの「と」から、くつした「${result.sock.name}」が編み上がりました。`;
}

/** 長い文か（字を少し小さくして出す）。字数は、絵文字などの 2 つ組の文字も 1 字と数える */
export function isLongMessage(message: string): boolean {
  return Array.from(message).length > MESSAGE_LONG_FROM;
}
