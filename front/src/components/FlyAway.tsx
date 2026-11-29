import { useEffect, useRef } from "react";
import type { CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";
import { SEND_ROOT_ID } from "./SendAnimation";
import { OPENING_X, currentDeskLayout } from "./deskLayout";
import {
  DESK_PAN_ID,
  FLYING_CLASS,
  NIGHT_CAP_ID,
  PULLED_CLASS,
  TALL,
  WINDOW_ID,
  runWindowAmbient,
  showDeskParcel,
} from "./flyStage";
import {
  NIGHT_DUSK_END,
  NIGHT_SKY,
  drawNightWindow,
  preloadNight,
  setDeskNight,
} from "./nightFlow";
import "./FlyAway.css";

/*
 * 「封をした封筒を、見上げた窓から遥か彼方へ飛ばす」演出と、そのあとの「夜になる」流れ。
 * SendAnimation（封蝋まで）のあとに続ける。
 *
 *   1. 封筒を机から手に取る（少し浮く・影が机に残って離れる）
 *   2. 視線が上がる（机の絵が下へ流れ、窓が見えてくる）。窓が画面に入ってくる頃から、左右の障子が外へ回って開きはじめる。
 *      封筒は、視線と一緒に窓の下のほう（窓台のすぐ上）へ流れていき、止まらずに、開いていく障子の間を上へ・奥へ出ていく。
 *      見上げる・窓が開く・封筒が進む、の 3 つは、順番に並べず、重ねたまま進める（封筒が画面の中で止まる時間を作らない）
 *   3. 視線が上がるのと同じ緩急で、封筒を見る角度も変わる: 机の上では真上から見ていた面が、窓を正面に見る頃には、
 *      ほとんど横から見えるようになり、手前と右の辺に沿って、側面（厚み）が見えてくる
 *   4. 窓を抜けたら、空の中の 1 点（消える点）へ向かって、どんどん小さくなる。途中で消さず、点になるまで見せて、
 *      点が空に溶ける。位置も、消える点からのずれが大きさと同じ割合で縮むので、遠くなるほど動かなくなる。
 *      飛んでいる間、紙はわずかにしなる（硬い板にしない）
 *   5. 封筒が遠ざかっている間に、窓の外が 6.5 秒かけて夜になる（夕方 → 夜 → 町の明かり → 星）。これがローディングに当たる。
 *      封筒には、そのときの空の色（夕方は橙、夜は藍）を控えめに移す（暗くなった空で、明るく浮かないように）
 *   6. 町の明かりが全部点いたら、眺めて待たずに、すぐ机へ戻る。記録（until）がまだなら、終わるまで夜の窓を見たまま待つ
 *   7. 視点が机へ戻る（見上げる動きの逆）。同時に、左右の障子が閉じていく（桟だけ。夜の景色が向こうに見える）。机は夜になっている
 *   8. onDone を呼ぶ。このあと呼ぶ側（WritePage.tsx）が、この部品を外して、夜の机の上に結果を出す。
 *      机へ戻る前に、夜の机の上に小包を置いておく（flyStage.ts の showDeskParcel）。結果の画面の小包が、それを引き継ぐ
 *
 * ■ 作り方
 * すでに画面にある物を、Web Animations API で動かす。
 *   - 封筒   … SendAnimation が #send-root に出した部品（終わりの状態で止まっている）を、そのまま動かす。
 *              引き継ぎで絵を出し直さないので、継ぎ目で絵が跳ねない・色が変わらない。
 *              SendAnimation の側は、部品の作りが変わっても、「.send-anim の直下に .send-env / .send-letter が
 *              並び、胴が .send-env--body」であれば、こちらは直さなくてよい。
 *   - 背景   … 机の絵と窓の絵を入れた箱（#desk-pan。DeskBackground.tsx）の transform を動かす。
 *   - 窓     … #sky-window の中の障子・光（WindowView.tsx）を動かす。
 *   - 夜     … 窓の外の絵は nightFlow.ts が作って、窓のそよ風の canvas へ毎コマ渡す。進み具合は、ここで作る
 *              動き（id が "fly:night-clock"）の時刻から読む。障子の桟・入る光・細い画面の上の覆いも、同じ時刻で動かす。
 * この部品が自分で出すのは、封筒に添える物だけ（FlyAway.css）: 机に残る影、手前と右の側面（厚み）、空の色を移す重ね。
 * 外すと（unmount）、動きを全部取り消すので、机の視点・閉じた窓に戻る（机と窓の絵の昼・夜は nightFlow.ts が持つ）。
 *
 * 動きは、机へ戻りはじめる前まで、1 本の時間の上に全部並べてある（どの動きも、この部品が出た時刻から数える）。
 * 机へ戻る動き（と、障子が閉じる動き）だけ、記録の結果を待つので、時刻が決まってから作る。
 *
 * ■ 演出の箱の置き場所と、封筒の部品を 1 つずつ動かす理由
 * 演出の箱（.send-stage > .send-paper > .send-anim）は、背景を動かす箱（#desk-pan）の外に置いたまま、
 * 画面に対して動かさない。背景だけがその下を流れるので、封筒は「手に持っていて、視線についてくる」ように見える
 * （中へ入れると、封筒が机と一緒に流れていってしまう）。
 * 封筒をまとめる箱（.send-anim）は動かさず、封筒の部品（.send-env と .send-letter）を 1 つずつ動かす。
 * 箱には封筒のほかの物（束の下からすべってくる封筒の入れ物 .send-out）も入っていて、箱ごと回せないため。
 * 部品はそれぞれ、SendAnimation の終わりの transform と、回す中心（transform-origin）を持っている。
 * そこで「封筒の中心のまわりに、傾ける・回す・縮める（遠近つき）」行列を 1/60 秒きざみで計算し、
 * 部品ごとに「その部品の中心から見た行列 × もとの transform」に直して、transform のコマとして渡す
 * （buildPieceFrames）。はじめのコマは、もとの transform と同じになる。
 *
 * ■ 軽さ
 * 封筒と背景で、動いている間に変えるのは transform と opacity だけ。ぼかしや色の重ねは、動かない絵として
 * あらかじめ用意した層の opacity で作る。例外は 2 つ: 封筒の胴に付いている机への影（filter）を、手に取る
 * はじめの 0.3 秒で消す所と、夜になる間、開いた障子の桟を暗くする所（filter。障子は柱に沿った細い帯）。
 * 夜になる間は、毎コマ 1536×1024 の 2D の canvas を描き直して WebGL へ渡す（nightFlow.ts）。ここがいちばん重い。
 *
 * ■ 重なりの順
 * 下から: 縦長の絵 → 窓の景色のそよ風 → 机の絵・机のそよ風 → 開く窓の層（ここまで #desk-pan の中）→ 封筒。
 * 封筒は終わりまで、窓の層より手前に描く。遠ざかりはじめる時、障子はまだ開ききっていないが、封筒はまだ
 * 部屋の中（窓より手前）にあるので、障子に重なって見えてよい。窓を抜ける大きさ（半分）になる頃には、
 * 障子はほぼ開ききっていて、そのあとは開いた窓の中（2 本の柱の間）から外へ出ない道すじにしてある。
 *
 * ■ 机の絵の上端
 * 机の絵と窓の canvas は 72 行ぶん重なっている（ふだんは机が上で、閉じた窓の下の端が映っている）。
 * 動き出す前（warmFlight）から、机の絵と机の canvas の上端 72 行を切って、窓の canvas を見せる
 * （見上げている途中で切ると、そこで背景を描き直すので、動きが一瞬止まる）。窓が開いたあと・夜になっていく間、画面の下の帯も一緒に変わるようにするため。
 * 夜の机の絵は、上端が夜の窓になっているので、この部品を外して切るのをやめても、見え方は変わらない。
 *
 * ■ 時間の割り振り（秒。この部品が出てから）
 *   0.00〜0.60   封筒を手に取る
 *   0.30〜3.30   見上げる（3.0 秒。確定値）。封筒は同じ緩急で 72° まで寝ていく
 *   0.15〜3.60   封筒が、窓の下のほうへ流れていく（運ぶ動き。下の「遠ざかる」と 1.1 秒重なる）
 *   1.20〜4.20   窓が開く（3.0 秒・88°。確定値）。窓が画面に入ってくる頃に開きはじめる
 *   2.50〜4.00   遠ざかりはじめて、窓を抜ける（1.5 秒。大きさは 1 → 0.5）。2.5 で窓の開きは 6 割ほど、4.0 でほぼ開ききる
 *   4.00〜8.00   消える点へ遠ざかる（4.0 秒。大きさは 0.5 → 0.02。ほぼ同じ割合で縮み続ける）。淡くするのは、大きさが 0.08 を切る 6.2 頃から
 *   4.10〜10.60  窓の外が夜になる（6.5 秒。確定値）。町の明かりが点きはじめるのは 7.35 から。その頃、封筒は点になっている
 *   9.82         町の明かりが全部点いて、にじみも出そろった所（夜の進み 0.88）。記録がまだなら、ここで待つ
 *   9.82〜12.82  机へ戻る（3.0 秒）。同時に、障子が閉じる（3.0 秒・88° → 0°）
 *   12.82        onDone
 */

/** 見上げ始め・見上げる長さ（ミリ秒） */
const LOOK_AT = 300;
const LOOK_MS = 3000;
/** 窓が開き始める時刻・開く長さ（ミリ秒）と、開く角度 */
const OPEN_AT = 1200;
const OPEN_MS = 3000;
const OPEN_DEG = 88;
/** 手を離れる（遠ざかりはじめる）時刻（秒）。窓の開きが半分を過ぎた頃。運ぶ動きは、このあとも 0.9 秒続いて重なる */
const RELEASE_AT = 2.5;
/** 手を離れてから窓を抜けるまで・抜けてから点になって消えるまでの長さ（秒） */
const PASS_S = 1.5;
const DRIFT_S = 4.0;
const FLIGHT = PASS_S + DRIFT_S;
/** 窓の外が夜になり始める時刻（秒）と、夜になる長さ（ミリ秒。確定値） */
const NIGHT_AT = 4.1;
const NIGHT_MS = 6500;
/**
 * 机へ戻りはじめる時の、夜の進み具合（0〜1）。町の明かりの最後の 1 つが点ききるのが 0.81、明かりのにじみが
 * 出そろうのが 0.86。全部点いたのが目に入る短い間（約 0.4 秒）だけ置いて、すぐ戻る。眺めて待つ時間は取らない。
 * 星と夜の残りは、戻る動きの間に、そのまま進む。
 */
const BACK_AT_NIGHT = 0.88;
/** 机へ戻りはじめる時刻（ミリ秒）。ここまでの動きは、はじめに全部作ってある。記録がまだなら、ここで待つ */
const BACK_AT_MS = NIGHT_AT * 1000 + NIGHT_MS * BACK_AT_NIGHT;
/** 記録の結果を待たずに進んだ場合の、演出の長さ（ミリ秒） */
export const FLY_TOTAL_MS = BACK_AT_MS + LOOK_MS;

/** 見上げきったときの、封筒の寝かた（度）。0 = 真上から見た面、90 = 真横（線になる） */
const TILT_UP = 72;
/** 窓を抜けるときと、点になって消えるときの大きさ（置いてあったときを 1 として） */
const SCALE_PASS = 0.5;
const SCALE_END = 0.02;
/** この大きさより小さくなってから、淡くしはじめる（それまでは、はっきり見せる） */
const SCALE_FADE = 0.08;
/** 封筒を持つ高さ・飛び立つ高さ（画面の高さに対する割合。封筒の中心）。窓台のすぐ上 */
const HOLD_Y = 0.86;
/** 消える点（開く部分の幅に対する横の位置と、見上げた画面の上端からの行数）。町と水平線より上の空 */
const FAR_X = 0.62;
const FAR_ROW = 265;
/** 遠近の強さ（視点までの距離。単位は u = 紙の高さの 1%） */
const PERSPECTIVE_U = 170;
/**
 * 封筒の厚み（u）。上の面と同じ輪郭の、側面の色の板を、この深さまで面の真下に重ねる（押し出し）。
 * 真上からは隠れていて、封筒が寝るほど、輪郭に沿って（角を回り込んで）のぞく。色は FlyAway.css の --fly-side。
 */
const THICK_U = 1.5;
/** 押し出しの板の枚数（上の面との間を埋める）と、いちばん下の板の大きさ（上の面に対する比。小さいほど、角へ向かって側面が細くなる） */
const PLATES = 3;
const PLATE_SHRINK = 0.99;
/** 見上げきったときの、封筒の左右の向き（度）。少し斜めに持つので、手前の側面に加えて、右の側面も見える */
const YAW_UP = 9;
/** 紙の反り。封筒を横に並べた帯（STRIPS 本）の、隣どうしの角度の差（度）のいちばん大きい値。0 で、硬い板 */
const BEND_DEG = 5;
/** 持っている間の反り（度。帯 1 本あたり）。ごく弱く */
const BEND_HELD = 0.8;
const STRIPS = 5;

/*
 * 封筒の絵。SendAnimation が最後に見せているのと同じ絵を、同じ順に重ねる（front/src/components/SendAnimation.tsx の
 * Pieces と封蝋）。SendAnimation の側で絵や重ね方が変わったら、ここと、FlyAway.css の .fly-seal（封蝋の位置）・
 * .fly-contact（机への影）を合わせ直す。
 */
const FACE_IMAGES = [
  "/send/env_body_soft.png",
  "/send/env_front_soft.png",
  "/send/env_flap_closed_shadow.png",
  "/send/env_flap_closed_soft.png",
];
/** 入れ替える前に、SendAnimation の封筒を隠すために #send-root に付けるクラス（FlyAway.css） */
const SWAPPED_CLASS = "is-fly-swapped";

type Props = {
  /**
   * 記録の結果が決まったら解決する物（失敗でも解決すること）。机へ戻りはじめる前に、これを待つ。
   * 待っている間が「ローディング」に当たる。
   */
  until: Promise<{ ok: boolean }>;
  /** 机へ戻りきったときに 1 回だけ呼ばれる。呼んだあとも、外すまで画面は止まったまま（夜の机） */
  onDone: () => void;
};

/* ---------------------------------------------------------------- 動きの部品 */

/** CSS の cubic-bezier と同じ緩急 */
function bezier(x1: number, y1: number, x2: number, y2: number) {
  const at = (a: number, b: number, s: number) =>
    3 * a * s * (1 - s) * (1 - s) + 3 * b * s * s * (1 - s) + s * s * s;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (at(x1, x2, mid) < x) lo = mid;
      else hi = mid;
    }
    return at(y1, y2, (lo + hi) / 2);
  };
}

/** 見上げる動きの緩急（手本の確定値）。封筒の寝かたも、これで進める */
const LOOK_EASE = bezier(0.45, 0, 0.2, 1);
const EASE_OUT = bezier(0.2, 0.7, 0.3, 1);
const EASE_SOFT = bezier(0.4, 0, 0.6, 1);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/**
 * 窓を抜けてからの、縮む割合のゆるめ方（1/秒）。小さいほど、同じ割合で縮み続ける。
 * 抜けた瞬間の縮む割合が、抜けるまでの終わり（ln 2 × 1.8 / 1.5 = 0.83/秒）とほぼ同じになる値にしてある
 * （ln(0.5 / 0.02) × k / (1 − e^(−4k)) ≒ 0.83）。途中で縮む速さが急に変わらない。
 */
const DRIFT_K = 0.02;
const TAU = Math.PI * 2;

/** 見上げる動きの進み（0 = 机、1 = 見上げきった） */
const lookAt = (t: number) => LOOK_EASE((t * 1000 - LOOK_AT) / LOOK_MS);

/** 画面の形から決まる、位置と大きさ（画素） */
type Layout = {
  /** 紙の高さの 1%（SendAnimation.css の --u） */
  u: number;
  /** 封筒を窓の前で持つ位置（置いてあった位置からのずれ） */
  hold: { x: number; y: number };
  /** 飛んでいく先（同上） */
  far: { x: number; y: number };
  /** 机が下へ流れる量（影が机と一緒に動く） */
  panY: number;
};

/**
 * 時刻 t（秒）の封筒の姿。
 *   x, y  … 置いてあった位置からの、中心のずれ
 *   tilt  … 寝かた（奥の辺が向こうへ倒れる）。roll は画面の中での回り、yaw は左右の向き
 *   alpha … 封筒の濃さ。tint は空の色の重ねの濃さ（色は dusk・night で混ぜる）
 */
function envelopePose(t: number, L: Layout) {
  const { u, hold, far } = L;
  const pick = EASE_OUT(t / 0.6);
  const look = lookAt(t);
  // 運ぶ動きは、視線より少し早く動き出して、少し遅れて着く（手で持っている物の遅れ）
  const carry = bezier(0.4, 0, 0.3, 1)((t - 0.15) / 3.45);

  // 封筒は、手の中で止まらない。運ぶ動きが終わる前に、遠ざかる動きが始まって重なる（下の RELEASE_AT から）
  let x = hold.x * carry + 0.4 * u * pick * (1 - carry);
  let y = -2.4 * u * pick * (1 - carry) + hold.y * carry;
  let scale = 1 + 0.05 * pick * (1 - look);
  let tilt = TILT_UP * look;
  let roll = -2.4 * pick * (1 - carry);
  let yaw = YAW_UP * look;
  // 紙の反り（帯 1 本あたりの角度）。持っている間は、ごく弱く
  let bend = BEND_HELD * look;
  let alpha = 1;
  let tint = 0;
  // 窓の外の夜の進み（空の色。封筒を染める色を、これに合わせる）
  const nightP = clamp01((t - NIGHT_AT) / (NIGHT_MS / 1000));
  const dusk = smoothstep(0, NIGHT_DUSK_END, nightP);
  const night = smoothstep(NIGHT_SKY.from, NIGHT_SKY.to, nightP);

  if (t > RELEASE_AT) {
    const tau = Math.min(FLIGHT, t - RELEASE_AT);
    const p = tau / FLIGHT;
    // 大きさ（遠ざかり方）は 2 段。対数で考える（同じ割合で縮むと、同じ速さで遠ざかって見える）。
    //   窓を抜けるまで … はじめはほとんど動かず、じわっと速さが乗る
    //   抜けてから     … 抜けたときの速さから始めて、さらにゆるめ続ける（後半に一気に縮まない）
    const passLog = Math.log(SCALE_PASS);
    let logScale: number;
    if (tau <= PASS_S) {
      logScale = passLog * (tau / PASS_S) ** 1.8;
    } else {
      const rest = Math.log(SCALE_PASS / SCALE_END);
      logScale = passLog - rest * (1 - Math.exp(-DRIFT_K * (tau - PASS_S))) / (1 - Math.exp(-DRIFT_K * DRIFT_S));
    }
    const g = Math.exp(logScale);
    const on = EASE_SOFT(p / 0.14);   // 風に乗りはじめる（揺れの立ち上がり）
    // 道すじは、消える点へ向かう 1 本。遠近どおり、消える点からのずれが、大きさと同じ割合で縮む
    // （だから、遠くなるほど位置も動かなくなる）。その上に、風のゆるい揺れを 1 回半だけ乗せる（これも大きさに比例）
    const sway = Math.sin(TAU * 1.5 * p ** 0.8);
    x = far.x + (x - far.x) * g - 3.2 * u * g * sway * on;
    y = far.y + (y - far.y) * g - 2.2 * u * g * Math.sin(Math.PI * clamp01(p / 0.5)) * on;
    scale = g;
    // 面は、進む向きへゆっくり起きていく（風に持ち上げられて、こちらを向く）。返る動きは、揺れと同じ調子で控えめに
    tilt = TILT_UP - on * (5 + 7 * sway) - 20 * EASE_SOFT(p / 0.9);
    roll += on * (-3.5 * Math.sin(TAU * 1.5 * p ** 0.8 + 0.9) + 5 * p);
    yaw += on * 8 * Math.sin(TAU * 0.75 * p + 0.3);
    // 紙の反り。風を受けた所でいちばん大きく反り、揺れと同じ調子でゆっくり戻る。小さくなったら、反らせない
    const soft = clamp01((g - 0.2) / 0.5);
    bend = BEND_HELD * (1 - on) + BEND_DEG * on * Math.sin(TAU * 1.5 * p ** 0.8 + 0.9) * soft;
    // 封筒は、点になるまで封筒として見せる。空の色は、暗くなった空で浮かない分だけ、控えめに移す
    tint = Math.min(0.6, 0.3 * dusk + 0.45 * night);
    // 淡くするのは、十分に小さくなってから、最後のひと押しだけ（大きさの対数で、なめらかに）
    alpha = 1 - EASE_SOFT(Math.log(SCALE_FADE / g) / Math.log(SCALE_FADE / SCALE_END));
  }
  return { x, y, scale, tilt, roll, yaw, bend, alpha, tint, dusk, night };
}
type Pose = ReturnType<typeof envelopePose>;

/** 封筒の中心のまわりの行列（位置・大きさ・遠近・回り）。原点は封筒の中心 */
function poseMatrix(p: Pose, L: Layout) {
  const perspective = new DOMMatrix();
  perspective.m34 = -1 / (PERSPECTIVE_U * L.u);   // 遠近（CSS の perspective() と同じ）
  return new DOMMatrix()
    .translateSelf(p.x, p.y)
    .scaleSelf(p.scale, p.scale, 1)
    .multiplySelf(perspective)
    .rotateSelf(0, 0, p.roll)
    .rotateSelf(p.tilt, 0, 0)
    .rotateSelf(0, p.yaw, 0);
}

/** 封筒が見えなくなる時刻（ミリ秒）。封筒の動きは、ここまで */
const ENVELOPE_MS = (RELEASE_AT + FLIGHT) * 1000;

/** 封筒のコマの時刻（秒）。1/60 秒きざみ */
function sampleTimes() {
  const steps = Math.round((ENVELOPE_MS / 1000) * 60);
  return Array.from({ length: steps + 1 }, (_, i) => (i / steps) * (ENVELOPE_MS / 1000));
}

type Extra = {
  /** 机に残る影 */
  shadow: HTMLElement | null;
  /** 封筒（この部品が持つ。上の面・側面・封蝋をまとめた入れ物） */
  envelope: HTMLElement | null;
};

/**
 * 夜になりきるまでの動きを、全部作って始める。戻り値:
 *   lookDown … 窓を開けたまま、机へ視点を戻す（戻りきったら解決する）
 *   cancel   … 全部取り消す
 */
/** 机の絵と机の canvas の上端 72 行を切る（冒頭の「机の絵の上端」）。下の窓の canvas が見える */
const DESK_CLIP = "inset(7.04% 0 0 0)";

/**
 * 動き出す前の下ごしらえ。見上げる動きの頭で一瞬止まらないように、重い準備を、まだ何も動いていない間に済ませる。
 *   - 窓の絵（縦長の絵は 4MB）を、描ける状態（デコード済み）にする
 *   - 窓の層と窓の canvas を見せ（.is-flying）、背景の箱を動かす層として用意させる（will-change。WindowView.css）
 *   - 机の絵の上端を切っておく（もとは、見上げている途中の 1.2 秒に切っていた。そこで背景を描き直すので、止まって見えた）
 * どれも、机を見ている間の見た目は変わらない（窓の層は閉じた窓そのもの。切った上端の下には、同じ絵の窓の canvas がある）。
 * 済んだら、画面に 2 コマ出してから（準備したものを 1 度描かせてから）解決する。戻り値の関数で元に戻す。
 */
function warmFlight(): { ready: Promise<void>; undo: () => void } {
  const pan = document.getElementById(DESK_PAN_ID);
  if (!pan) return { ready: Promise.resolve(), undo: () => {} };
  const images = Array.from(pan.querySelectorAll("img"));
  const desk = Array.from(pan.querySelectorAll<HTMLElement>(":scope > .start-bg, :scope > .start-amb"));
  pan.classList.add(FLYING_CLASS);
  desk.forEach((el) => (el.style.clipPath = DESK_CLIP));
  runWindowAmbient(true);
  const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  const ready = Promise.all(images.map((image) => image.decode().catch(() => undefined)))
    .then(nextFrame)
    .then(nextFrame);
  return {
    ready,
    undo: () => {
      pan.classList.remove(FLYING_CLASS);
      desk.forEach((el) => (el.style.clipPath = ""));
      runWindowAmbient(false);
    },
  };
}

function startFlight(extra: Extra): { lookDown: () => Promise<void>; cancel: () => void } {
  const pan = document.getElementById(DESK_PAN_ID);
  const win = document.getElementById(WINDOW_ID);
  const root = document.getElementById(SEND_ROOT_ID);
  const anim = root?.querySelector<HTMLElement>(".send-anim");
  if (!pan) return { lookDown: () => Promise.resolve(), cancel: () => {} };

  const running: Animation[] = [];
  const play = (
    el: Element | null | undefined,
    name: string,
    frames: Keyframe[],
    options: KeyframeAnimationOptions,
  ) => {
    if (!el) return null;
    const animation = el.animate(frames, { fill: "forwards", ...options, id: `fly:${name}` });
    running.push(animation);
    return animation;
  };

  // ---- 画面の形。背景は「絵で画面を覆う」。細い画面では、絵の中央が横に詰まっている（deskLayout.ts）
  const layout = currentDeskLayout();
  const vw = pan.clientWidth;
  const vh = pan.clientHeight;
  const bgH = layout.height;
  const bgLeft = layout.left;
  const bgTop = layout.top;
  const row = layout.pixel;   // 絵の 1 行の高さ

  // ---- 見上げる。机の箱の上端を、縦長の絵の 1280 行目から 328 行目へ（952 行ぶん、絵を下へ）。
  // 開く窓（柱の間）が画面の幅に収まらない細い画面では、見上げながら少し引いて（縮めて）、窓を画面の中央へ寄せる。
  // 縮める中心は「見上げた画面の下端（1352 行目）」。そこが机の箱の下端に来るので、縮めても机は映らない。
  // 縮めすぎると絵の上が足りなくなるので、0.77 倍まで（それより細い画面では、窓の左右が少し切れる）。
  const openW = layout.boxX(OPENING_X.right) - layout.boxX(OPENING_X.left);
  const openCx = bgLeft + (layout.boxX(OPENING_X.left) + layout.boxX(OPENING_X.right)) / 2;
  const upBottom = bgTop + (TALL.upTop + TALL.deskRows - TALL.deskTop) * row;   // 動かす前の、1352 行目の位置
  const zoom = Math.max(0.77, Math.min(1, (vw * 0.94) / openW));
  const margin = vw * 0.03;
  const x0 = openCx - (openW * zoom) / 2;
  const x1 = openCx + (openW * zoom) / 2;
  const panX = openW * zoom > vw - margin * 2 ? vw / 2 - openCx : x0 < margin ? margin - x0 : x1 > vw - margin ? vw - margin - x1 : 0;
  const panY = (TALL.deskTop - TALL.upTop) * row;
  const origin = `${openCx}px ${upBottom}px`;
  const atDesk = { transformOrigin: origin, transform: "translate(0px, 0px) scale(1)" };
  const atWindow = { transformOrigin: origin, transform: `translate(${panX}px, ${panY}px) scale(${zoom})` };
  play(pan, "pan", [atDesk, atWindow], { delay: LOOK_AT, duration: LOOK_MS, easing: "cubic-bezier(0.45, 0, 0.2, 1)" });
  // 机へ戻る動きは、見上げる動きの逆（緩急も裏返す）。同時に、左右の障子を閉じていく（開く動きの逆を、同じ長さに重ねる）。
  // 閉じる障子は、桟だけ。ガラス越しの絵は昼の景色なので、戻さない（桟の向こうに、夜の景色がそのまま見える）。
  // 桟の暗さ・消した光は、夜のまま（下の「夜になる」の動きが残っている）
  const lookDown = () => {
    const back = play(pan, "pan-back", [atWindow, atDesk], { duration: LOOK_MS, easing: "cubic-bezier(0.8, 0, 0.55, 1)" });
    const closing = { duration: LOOK_MS, easing: "cubic-bezier(0.85, 0, 0.5, 1)" };
    play(win?.querySelector(".sky-sash--l"), "sash-l-close", [{ transform: `rotateY(${OPEN_DEG}deg)` }, { transform: "rotateY(0deg)" }], closing);
    play(win?.querySelector(".sky-sash--r"), "sash-r-close", [{ transform: `rotateY(${-OPEN_DEG}deg)` }, { transform: "rotateY(0deg)" }], closing);
    return back ? back.finished.then(() => undefined, () => undefined) : Promise.resolve();
  };
  // 引くときは、見上げた画面より上の絵も映る（WindowView.css の .is-pulled）
  const pulled = zoom < 1;

  // 机の絵と机の canvas の上端 72 行を切る所は、動き出す前に warmFlight が済ませてある

  // ---- 窓が開く（手本の確定値どおり）
  if (win) {
    const open = { delay: OPEN_AT, duration: OPEN_MS };
    const swing = { ...open, easing: "cubic-bezier(0.5, 0, 0.15, 1)" };
    play(win.querySelector(".sky-sash--l"), "sash-l", [
      { transform: "rotateY(0deg)", filter: "brightness(1)" },
      { transform: `rotateY(${OPEN_DEG}deg)`, filter: "brightness(0.9)" },
    ], swing);
    play(win.querySelector(".sky-sash--r"), "sash-r", [
      { transform: "rotateY(0deg)", filter: "brightness(1)" },
      { transform: `rotateY(${-OPEN_DEG}deg)`, filter: "brightness(0.9)" },
    ], swing);
    // 開き始めに、ガラス越しの絵をすぐ消す（桟だけが外へ回る）
    win.querySelectorAll(".sky-glass").forEach((el, i) =>
      play(el, `glass-${i}`, [{ opacity: 1 }, { opacity: 0 }], { delay: OPEN_AT, duration: OPEN_MS * 0.2 }));
    win.querySelectorAll(".sky-rail").forEach((el, i) =>
      play(el, `rail-${i}`, [{ opacity: 0 }, { opacity: 1 }], { delay: OPEN_AT, duration: OPEN_MS * 0.3, easing: "ease" }));
    win.querySelectorAll(".sky-sheen").forEach((el, i) =>
      play(el, `sheen-${i}`, [{ opacity: 0 }, { opacity: 1 }], { ...open, easing: "ease" }));
    play(win.querySelector(".sky-glow"), "window-glow", [
      { opacity: 0 },
      { opacity: 0.85, offset: 0.45 },
      { opacity: 0.28 },
    ], { ...open, easing: "ease-out" });
  }

  // ---- 夜になる。窓の外の絵は、下の loop が毎コマ描く。ここは、それに合わせて動かす物
  const nightTiming = { delay: NIGHT_AT * 1000, duration: NIGHT_MS };
  const sky = [NIGHT_SKY.from, NIGHT_SKY.to];
  // 進み具合を読む時計を兼ねて、細い画面の上の覆い（夜空の色）を、空が夜になるのに合わせて濃くする
  const clock = play(document.getElementById(NIGHT_CAP_ID) ?? pan, "night-clock", [
    { opacity: 0 },
    { opacity: 0, offset: sky[0], easing: "ease-in-out" },
    { opacity: 1, offset: sky[1] },
    { opacity: 1 },
  ], nightTiming);
  if (win) {
    // 開いた障子の桟を暗くする
    win.querySelectorAll(".sky-sash").forEach((el, i) =>
      play(el, `night-sash-${i}`, [
        { filter: "brightness(0.9) saturate(1)" },
        { filter: "brightness(0.9) saturate(1)", offset: sky[0], easing: "ease-in-out" },
        { filter: "brightness(0.28) saturate(0.28)", offset: sky[1] },
        { filter: "brightness(0.28) saturate(0.28)" },
      ], nightTiming));
    win.querySelectorAll(".sky-sheen").forEach((el, i) =>
      play(el, `night-sheen-${i}`, [
        { opacity: 1 },
        { opacity: 1, offset: sky[0], easing: "ease-in-out" },
        { opacity: 0, offset: sky[1] },
        { opacity: 0 },
      ], nightTiming));
    // 開いた窓から入る光のにじみは、夕方までに消える
    play(win.querySelector(".sky-glow"), "night-window-glow", [
      { opacity: 0.28, easing: "ease-in-out" },
      { opacity: 0, offset: NIGHT_DUSK_END },
      { opacity: 0 },
    ], nightTiming);
  }
  // 窓の外の絵。時計の時刻から進み具合を出して、変わったコマだけ描く
  let raf = 0;
  let drawn = 0;
  const loop = () => {
    const time = Number(clock?.currentTime ?? 0) - NIGHT_AT * 1000;
    const progress = clamp01(time / NIGHT_MS);
    if (progress !== drawn) {
      drawn = progress;
      drawNightWindow(progress);
    }
    raf = requestAnimationFrame(loop);
  };
  preloadNight().then(() => {
    raf = requestAnimationFrame(loop);
  }, () => {});

  // ---- 封筒。SendAnimation の封筒が置いてある所に、この部品の封筒を同じ大きさで出して、入れ替える
  const body = anim?.querySelector<HTMLElement>(".send-env--body");
  const envelope = extra.envelope;
  if (anim && body && envelope && root) {
    const box = anim.getBoundingClientRect();
    const u = box.height / 100;
    // 封筒が置いてある所（紙の左上から）。胴の箱に、SendAnimation の終わりの位置のずれ（下へ --env-drop）を足す
    const drop = new DOMMatrixReadOnly(getComputedStyle(body).transform);
    const rect = {
      left: body.offsetLeft + drop.e,
      top: body.offsetTop + drop.f,
      width: body.offsetWidth,
      height: body.offsetHeight,
    };
    const center = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    // 見上げきったときの、開いた窓の位置（画面の画素）
    const openLeft = openCx + panX - (openW * zoom) / 2;
    const rowY = (r: number) => bgTop + bgH - (TALL.upTop + TALL.deskRows - r) * row * zoom;
    const L: Layout = {
      u,
      // 窓の前、開く部分の中央の少し右・窓の下のほう（窓台に近い高さ）へ運ぶ。ここから遠ざかっていく
      hold: {
        x: openLeft + openW * zoom * 0.52 - (box.left + center.x),
        y: vh * HOLD_Y - (box.top + center.y),
      },
      // 消える点は、開く部分の右寄りの空（町と水平線より上）
      far: {
        x: openLeft + openW * zoom * FAR_X - (box.left + center.x),
        y: Math.max(vh * 0.14, rowY(TALL.upTop + FAR_ROW)) - (box.top + center.y),
      },
      panY,
    };
    const poses = sampleTimes().map((t) => envelopePose(t, L));
    const whole = { duration: ENVELOPE_MS };
    const offset = (i: number) => i / (poses.length - 1);
    const place = (el: HTMLElement | null, r: { left: number; top: number; width: number; height: number }) => {
      if (!el) return;
      el.style.left = `${r.left}px`;
      el.style.top = `${r.top}px`;
      el.style.width = `${r.width}px`;
      el.style.height = `${r.height}px`;
    };

    // 入れ替え。同じ位置・同じ大きさ・同じ絵なので、跳ねない。SendAnimation の封筒は、外すまで隠しておく
    place(envelope, rect);
    envelope.style.setProperty("--fly-thick", `${THICK_U * u}px`);
    root.classList.add(SWAPPED_CLASS);

    // 封筒まるごとの動き（位置・大きさ・遠近・傾き）。回す中心は、封筒の中心。
    // 濃さは、外の箱で変える（立体を持つ箱そのものの濃さを変えると、中の板が面に押しつぶされて、厚みが消えるため）
    play(
      envelope.querySelector(".fly-body"),
      "env",
      poses.map((p, i) => ({ offset: offset(i), transform: poseMatrix(p, L).toString() })),
      whole,
    );
    play(envelope, "env-alpha", poses.map((p, i) => ({ offset: offset(i), opacity: p.alpha })), whole);
    // 封蝋の下の影は、机の上（入れ替えの瞬間）では出さず、持ち上げて寝ていく間に出す
    envelope.querySelectorAll(".fly-seal-shadow").forEach((el, i) =>
      play(el, `seal-shadow-${i}`, [{ opacity: 0 }, { opacity: 1 }], { delay: 200, duration: 1200, easing: "ease-in-out" }));
    // 紙の反り。帯は、中央の帯から左右へ入れ子になっていて、境目を軸に、隣の帯に対して少しずつ折れる。
    // 全部の境目を同じ角度で折ると、全体がゆるい弧になる
    envelope.querySelectorAll<HTMLElement>(".fly-strip[data-side]").forEach((el, i) => {
      const sign = el.dataset.side === "left" ? -1 : 1;
      play(
        el,
        `bend-${i}`,
        poses.map((p, k) => ({ offset: offset(k), transform: `rotateY(${(sign * p.bend).toFixed(3)}deg)` })),
        whole,
      );
    });
    // 机への影（SendAnimation.css の --send-shadow と同じ影を、この部品の封筒にも付けてある）。手に取ったら消し、
    // 下の「机に残る影」に任せる
    play(envelope.querySelector(".fly-contact"), "contact-shadow", [{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: "ease-out" });
    // 空の色を移す重ね。昼・夕方・夜の色の 3 枚を、そのときの空に合わせて混ぜる。
    // 下から 昼 → 夕方 → 夜 の順に重ねてあるので、上の色が濃くなると、下の色は隠れる
    const tints: [string, (p: Pose) => number][] = [
      [".fly-tint--day", () => 1],
      [".fly-tint--dusk", (p) => p.dusk],
      [".fly-tint--night", (p) => p.night],
    ];
    for (const [selector, weight] of tints) {
      play(
        envelope.querySelector(selector),
        `tint${selector.slice(10)}`,
        poses.map((p, i) => ({ offset: offset(i), opacity: p.tint * weight(p) })),
        whole,
      );
    }

    // 机に残る影。手に取ると封筒から離れ、机と一緒に下へ流れながら消える
    place(extra.shadow, rect);
    const shadowS = 1.6;
    play(
      extra.shadow,
      "shadow",
      Array.from({ length: 97 }, (_, i) => {
        const t = (i / 96) * shadowS;
        const pick = EASE_OUT(t / 0.5);
        return {
          offset: i / 96,
          transform: `translate(${(0.9 * u * pick).toFixed(2)}px, ${(2.6 * u * pick + panY * lookAt(t)).toFixed(2)}px) scale(${(1 + 0.04 * pick).toFixed(4)})`,
          opacity: 0.3 * pick * (1 - EASE_SOFT((t - 0.5) / 1.0)),
        };
      }),
      { duration: shadowS * 1000 },
    );
  }

  pan.classList.add(FLYING_CLASS);
  pan.classList.toggle(PULLED_CLASS, pulled);
  runWindowAmbient(true);

  return {
    lookDown,
    cancel: () => {
      cancelAnimationFrame(raf);
      running.forEach((a) => a.cancel());
      pan.classList.remove(FLYING_CLASS, PULLED_CLASS);
      root?.classList.remove(SWAPPED_CLASS);
      runWindowAmbient(false);
    },
  };
}

/** 封筒の上の面の絵（胴・手前の面・閉じた蓋・封蝋）。帯ごとに、同じ物を置いて、見せる範囲だけ変える */
function Face() {
  return (
    <>
      {FACE_IMAGES.map((src) => (
        <img key={src} src={src} alt="" />
      ))}
      {/* 封蝋が面へ落とす、小さな影（光と反対の側）と、封蝋 */}
      <div className="fly-seal-shadow" />
      <img className="fly-seal" src="/send/seal.png" alt="" />
    </>
  );
}

/**
 * 封筒の帯 1 本。帯の幅の窓から、封筒の絵の自分の範囲だけを見せる。
 * 上の面の真下に、同じ輪郭の側面の色の板を、深さを変えて重ねる（押し出し）。
 * 隣の帯（children）は、この帯の中に入れ子で置く。こうすると、境目で少し折るだけで、先の帯も一緒に付いてくる。
 */
function Strip({ index, side, children }: { index: number; side?: "left" | "right"; children?: ReactNode }) {
  const slice = { "--i": index } as CSSProperties;
  return (
    <div className="fly-strip" data-side={side}>
      {Array.from({ length: PLATES }, (_, k) => {
        const depth = (PLATES - k) / PLATES;   // 深い板から先に置く
        const plate = { "--depth": depth, "--shrink": 1 - (1 - PLATE_SHRINK) * depth } as CSSProperties;
        return (
          <div key={k} className="fly-clip fly-clip--plate" style={plate}>
            <div className="fly-slice" style={slice}>
              <div className="fly-plate" />
            </div>
          </div>
        );
      })}
      <div className="fly-clip">
        <div className="fly-slice fly-face" style={slice}>
          <Face />
        </div>
      </div>
      {children}
    </div>
  );
}

/** 中央の帯から、左右へ入れ子にした帯の並び */
function Strips() {
  const middle = (STRIPS - 1) / 2;
  const chain = (index: number, side: "left" | "right"): ReactNode =>
    index < 0 || index >= STRIPS ? null : (
      <Strip index={index} side={side}>
        {chain(index + (side === "left" ? -1 : 1), side)}
      </Strip>
    );
  return (
    <Strip index={middle}>
      {chain(middle - 1, "left")}
      {chain(middle + 1, "right")}
    </Strip>
  );
}

export function FlyAway({ until, onDone }: Props) {
  const shadowRef = useRef<HTMLDivElement>(null);
  const envelopeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // 「動きを減らす」設定のときは、夜の流れも含めて、演出を飛ばす（昼の机のまま）
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const timer = window.setTimeout(onDone, 0);
      return () => window.clearTimeout(timer);
    }
    let alive = true;
    let timer = 0;
    let flight: ReturnType<typeof startFlight> | null = null;
    // 封筒の絵を描ける状態にしてから、入れ替えて始める（入れ替えた瞬間に、絵が 1 コマ遅れて出ないように。
    // 絵は SendAnimation がもう使っている物なので、すぐ済む）
    // 見上げる動きで使う窓の絵などの下ごしらえも、ここで一緒に済ませる（warmFlight）
    const images = Array.from(envelopeRef.current?.querySelectorAll("img") ?? []);
    const warm = warmFlight();
    void Promise.all([...images.map((image) => image.decode().catch(() => undefined)), warm.ready]).then(() => {
      if (!alive) return;
      flight = startFlight({ shadow: shadowRef.current, envelope: envelopeRef.current });
      // 町の明かりが全部点いたら: 机を夜にして（画面には映っていない）、記録がまだなら夜の窓を見たまま待ち、
      // 窓を閉めながら机へ戻る。夜の残り（星）は、戻る間もそのまま進む
      timer = window.setTimeout(async () => {
        setDeskNight();
        const saved = await until;
        if (!alive) return;
        // 記録できていたら、夜の机の上に小包を置いておく（机はまだ画面の外）。机と一緒に、画面へ入ってくる。
        // 外すのは、結果の画面が出た時（WritePage.tsx）。失敗したときは置かない
        if (saved.ok) showDeskParcel(true);
        await flight?.lookDown();
        if (alive) onDone();
      }, BACK_AT_MS);
    });
    return () => {
      alive = false;
      window.clearTimeout(timer);
      flight?.cancel();
      warm.undo();
    };
    // onDone と until は呼ぶ側で毎回作り直されるので、最初の 1 回だけで決める
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 封筒と、机に残る影は、SendAnimation の封筒と同じ箱（紙と同じ位置・大きさの #send-root）に出す。
  // 位置と大きさは startFlight が決める。それまでは見せない
  const root = document.getElementById(SEND_ROOT_ID);
  if (!root) return null;
  return createPortal(
    <div className="fly-extra" aria-hidden="true" style={{ "--strips": STRIPS } as CSSProperties}>
      <div className="fly-shadow" ref={shadowRef} />
      <div className="fly-env" ref={envelopeRef}>
        <div className="fly-body">
          {/* 机に置いてある間の、机への影（SendAnimation の封筒の影と同じ）。手に取ると消える */}
          <img className="fly-contact" src={FACE_IMAGES[0]} alt="" />
          <Strips />
          <div className="fly-tint fly-tint--day" />
          <div className="fly-tint fly-tint--dusk" />
          <div className="fly-tint fly-tint--night" />
        </div>
      </div>
    </div>,
    root,
  );
}
