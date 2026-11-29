import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import { SHEET_RIGHT_X, currentDeskLayout } from "./deskLayout";
import "./SendAnimation.css";

/** 演出の長さ（ミリ秒）。SendAnimation.css の --send-total と同じ値にする。 */
const TOTAL_MS = 5600;
/** 封蝋を押し終わってから、次の画面へ進むまでの間（ミリ秒） */
const HOLD_MS = 450;
/** 動き出す前に、止めたまま画面に描かせるコマ数（演出の紙の絵を、確実に 1 度描かせるため） */
const PREP_FRAMES = 4;
/** 演出を出す場所（front/src/pages/LetterStage.tsx が、紙と同じ位置・大きさで置いている箱） */
export const SEND_ROOT_ID = "send-root";

type Props = {
  /** 書いた「と」の画像（白地に黒。紙の上では乗算で重ねるので、白は見えなくなる） */
  drawingImage: string;
  /** 演出が終わったときに 1 回だけ呼ばれる */
  onDone: () => void;
};

/** 紙をしならせるための帯の数。手紙の半分と蓋を、折り目に平行な帯に分けて、帯ごとに角度をずらす */
const BANDS = 4;

/**
 * 紙 1 枚ぶんの絵（紙の地と、書いた「と」。紙の裏には何も書いていない）。帯ごとに同じ物を置いて、
 * 見せる範囲だけ変える。その上に、面を暗くする重ね（.send-shade。濃さは下の paperTracks が動かす）。
 */
function Sheet({ drawingImage }: { drawingImage?: string }) {
  return (
    <>
      <div className="send-sheet">{drawingImage && <img src={drawingImage} alt="" />}</div>
      <div className="send-shade" />
    </>
  );
}

/**
 * 手紙の半分（top = 上半分、bottom = 下半分）を作る帯。折り目の側から順に、入れ子にしてつなぐ
 * （帯を回すと、その先の帯が一緒についてくる）。上半分には、畳んだあとに見える紙の裏も付ける。
 */
function LetterBand({ half, index, drawingImage }: { half: "top" | "bottom"; index: number; drawingImage: string }) {
  return (
    <div className={`send-band send-band--${half}`} style={{ "--i": index } as CSSProperties}>
      <div className="send-face">
        <Sheet drawingImage={drawingImage} />
      </div>
      {half === "top" && (
        <div className="send-face send-face--back">
          <div className="send-flip">
            <Sheet />
          </div>
        </div>
      )}
      {index + 1 < BANDS && <LetterBand half={half} index={index + 1} drawingImage={drawingImage} />}
    </div>
  );
}

/** 蓋を作る帯。付け根の側から順に、入れ子にしてつなぐ。外側の面（閉じたときに見える）と、内側の面 */
function FlapBand({ index }: { index: number }) {
  return (
    <div className="send-fband" style={{ "--i": index } as CSSProperties}>
      <div className="send-fface send-fface--out">
        <div className="send-shade" />
      </div>
      <div className="send-fface send-fface--in">
        <div className="send-shade" />
      </div>
      {index + 1 < BANDS && <FlapBand index={index + 1} />}
    </div>
  );
}

/** あらかじめぼかしてある影（中の i が形。外の箱を transform と opacity で動かす） */
function Shadow({ name }: { name: string }) {
  return (
    <div className={`send-sh send-sh--${name}`}>
      <i />
    </div>
  );
}

/** 紙と封筒の部品。重なりの順は CSS の z-index で決める（胴 < 手紙 < 手前の面 < 蓋）。 */
function Pieces({ drawingImage }: { drawingImage: string }) {
  return (
    <>
      {/* 封筒の右下にのぞく、細い側面（厚み）。胴の下に敷く。手紙が入ると、少し太くなる */}
      <div className="send-env send-env--side">
        <img src="/send/env_side.png" alt="" />
      </div>

      {/* 封筒の胴（奥の面。手紙の後ろ） */}
      <img className="send-env send-env--body" src="/send/env_body_soft.png" alt="" />

      {/* 手紙。畳んだあと、まとめて動かす */}
      <div className="send-letter">
        {/* 机（と、下にある封筒）へ落とす影。上半分の影は、畳むと消える */}
        <Shadow name="top-soft" />
        <Shadow name="top-tight" />
        <Shadow name="far" />
        <Shadow name="soft" />
        <Shadow name="tight" />
        {/* 紙。奥行きのある箱の中で、帯を回して畳み、しならせる */}
        <div className="send-l3d">
          <div className="send-lift">
            <LetterBand half="bottom" index={0} drawingImage={drawingImage} />
            <div className="send-over">
              <LetterBand half="top" index={0} drawingImage={drawingImage} />
            </div>
          </div>
        </div>
      </div>

      {/* 封筒の手前の面（手紙の前）。上の辺は、口の V 字 */}
      <img className="send-env send-env--front" src="/send/env_front_soft.png" alt="" />

      {/* 閉じた蓋（動いていない間だけ見せる絵）と、蓋が胴へ落とす影。胴と同じ位置に重なる */}
      <div className="send-env send-env--closed">
        {/* 起きかけた蓋が、封筒の上へ落とす影 */}
        <Shadow name="flap-env" />
        <img className="send-closed-shadow" src="/send/env_flap_closed_shadow.png" alt="" />
        <img className="send-closed-flap" src="/send/env_flap_closed_soft.png" alt="" />
      </div>

      {/* 開け閉めの間だけ見せる蓋。付け根（胴の上の辺）を軸に、帯ごとにしなりながら、手前を通って上へ開く */}
      <div className="send-env send-env--flapbox">
        {/* 開いて立った蓋が、机へ落とす影 */}
        <Shadow name="flap-desk" />
        <div className="send-flap3d">
          <FlapBand index={0} />
        </div>
      </div>
    </>
  );
}

/**
 * 「確定」のあとの演出。紙と同じ位置に重ねて出す（front/src/pages/WritePage.tsx）。
 *   1. 手紙が、上から下へ半分に畳まれる（畳んだ手紙は、紙の下半分の場所に残る）
 *   2. 机の左の枠にかかった便箋の束の下から、封筒が 1 通、机の上をすべって手紙の上まで来る（少し曲がって着き、直される）
 *   3. 封筒の蓋が開く
 *   4. 手紙が封筒の上を通って奥へ、封筒は手前へ、場所を入れ替える
 *   5. 手紙が、口の真上から封筒の中へ入る
 *   6. 蓋が閉じ、封蝋が押される
 * 部品ぜんたいの動き（位置・重なりの順・封蝋）は CSS（SendAnimation.css）。紙のしなり（手紙と蓋を帯に分けて、
 * 帯ごとに角度をずらす）と、高さに合わせて動く影は、下の paperTracks がコマを作って動かす。
 * 立体は、陰影の描き込みではなく、「影が高さを語る」「紙がしなる」「輪郭がやわらかい」で見せる。
 * 封筒の絵（public/send/）は、机の絵を画風の見本にして生成した 1 枚を、胴・手前の面・蓋に切り分け、
 * 色と紙の地を手紙の紙（letter-bg-soft.png）に合わせた物。
 * _soft の付く絵は、その輪郭だけをやわらかくした版（辺がわずかに外へ張った弧、角は丸い）。
 * env_side.png は、右下の縁にのぞく細い側面（厚み）。
 * 封蝋は、机の絵の左下の封筒の封蝋を切り抜いた物。
 */
/**
 * 封筒が束の下から出てくる所の数値（机の絵 1536×1024 の座標。背景を作った側が決めた土台）。
 * 絵の座標から画面の位置への直し方は、deskLayout.ts にまとめてある（細い画面では、絵の中央が横に詰まる）。
 */
const OUT = {
  /** すべり出しはじめる時刻と、着くまでの長さ（ミリ秒）。着く時刻は SendAnimation.css の send-env-move の 34% に合わせる */
  delayMs: 600,
  durationMs: 1300,
  /** はじめの大きさ（着いたときに対する比）。少しの違いは、すべる間に気づかれないように合わせる */
  startScale: 0.87,
  /** はじめの中心の高さ（左の枠にかかった束の高さ） */
  startY: 269,
  /** はじめと着いたときの傾き（度）。着いたときの傾きと位置のずれは、send-env-move の 34% と同じ */
  startDeg: -2,
  endDeg: -3.2,
};
/** 紙の上に置いたときの封筒（SendAnimation.css の --env-w / --env-h と、胴の中心）。単位は u（紙の高さの 1%） */
const PLACED = { width: 64, height: 42.5, centerX: 33.33, centerY: 26.25, landDx: 1.8, landDy: -0.9 };

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * 封筒が、机の左の枠にかかった束の下から、机の上をすべって、置き場所まで来る動きのコマを作る。
 * 動きは 1 つだけで、手前へ浮き上がらせない（束も封筒も、同じ机の面の上にあるため）。
 *   位置の進み pp = 1 − (1 − t)^3.2（速く出て、着く前にゆるむ）。横は pp、縦は pp²（先に右へ出て、それから手前へ寄る）
 *   大きさは、すべる間に少しずつ合わせる
 * 位置は、机の絵と同じ位置・大きさの入れ物（.send-out）の左上からの px。
 */
function slideFrames(root: HTMLElement) {
  const rect = root.getBoundingClientRect();
  const u = rect.height / 100;
  // 机の絵の置き方（細い画面では、絵の中央が横に詰まっている。deskLayout.ts）
  const layout = currentDeskLayout();
  const b = layout.pixel;
  const boxLeft = layout.left;
  const boxTop = layout.top;
  // 便箋の右の縁（入れ物の中の px）
  const sheetRight = layout.boxX(SHEET_RIGHT_X);
  const w = PLACED.width * u;
  const h = PLACED.height * u;
  // 着く所（入れ物の中の px）と、はじめの所（右の縁が画面の左の外）
  const endX = rect.left + (PLACED.centerX + PLACED.landDx) * u - boxLeft;
  const endY = rect.top + (PLACED.centerY + PLACED.landDy) * u - boxTop;
  const startX = Math.min(-6 * b, -boxLeft - 6) - (w * OUT.startScale) / 2;
  const startY = OUT.startY * b;
  const env: Keyframe[] = [];
  const edge: Keyframe[] = [];
  const steps = 26;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const pp = 1 - Math.pow(1 - t, 3.2);
    const k = OUT.startScale + (1 - OUT.startScale) * smoothstep(0.22, 1, t);
    const cx = startX + (endX - startX) * pp;
    const cy = startY + (endY - startY) * pp * pp;
    const deg = OUT.startDeg + (OUT.endDeg - OUT.startDeg) * pp;
    env.push({
      offset: t,
      transform: `translate(${cx - w / 2}px, ${cy - h / 2}px) rotate(${deg}deg) scale(${k})`,
    });
    // 便箋の縁が封筒へ落とす影は、封筒が縁をまたいでいる間だけ
    const left = cx - (w * k) / 2;
    const right = cx + (w * k) / 2;
    const crossing = right > sheetRight + 20 * b && left < sheetRight - 4 * b;
    edge.push({ offset: t, opacity: crossing ? 1 : 0 });
  }
  return { env, edge, b };
}

/* ---------------------------------------------------------------- 紙のしなりと、高さを語る影 */

/** 紙の半分の高さと、蓋の長さ（u）。SendAnimation.css の帯の高さ（--band-h / --fband-h。帯の数 BANDS で割ってある）と合わせる */
const HALF_U = 50;
const FLAP_U = 28.6;
/** 光は左上の窓から。高さ 1 の所の影が、右と下へずれる量（机の絵の小物の影と同じ向き） */
const LIGHT = { x: 0.3, y: 0.45 };
/** 畳んだ上の紙が、下の紙からずれる角度（度）。2 枚がぴったり重ならないので、縁に下の紙がのぞく */
const FOLD_SKEW_DEG = 0.45;
/** 面を暗くする重ねの濃さ（0〜1）。立った面・陰になる面ほど濃くする。強くしない（陰影で立体を説明しない） */
const SHADE = { paperFront: 0.12, paperBack: 0.2, paperBackFlat: 0.05, underFold: 0.22, flapOut: 0.22, flapIn: 0.18, flapInOpen: 0.05 };
/** 影の濃さ。置いた物の縁のすぐ下の影（tight）、まわりの淡い影（soft）、持ち上げた物の離れた影（far） */
const SHADOW = { tight: 0.5, soft: 0.24, far: 0.28, flapOnEnvelope: 0.34, flapOnDesk: 0.26 };

const RAD = Math.PI / 180;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/**
 * 時刻（ミリ秒）と値の組を、なめらかにつなぐ（途中で行きすぎない 3 次の補間）。
 * 同じ値が続く所は平らなまま、値が変わっていく所は止まらずに通る（動きを途切れさせない）。
 */
function curve(keys: [number, number][]) {
  const n = keys.length;
  const secant = keys.slice(1).map(([x, y], i) => (y - keys[i][1]) / (x - keys[i][0]));
  const slope = keys.map((_, i) => {
    if (i === 0 || i === n - 1) return 0;
    const a = secant[i - 1];
    const b = secant[i];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return (t: number) => {
    if (t <= keys[0][0]) return keys[0][1];
    if (t >= keys[n - 1][0]) return keys[n - 1][1];
    let i = 0;
    while (t > keys[i + 1][0]) i++;
    const w = keys[i + 1][0] - keys[i][0];
    const x = (t - keys[i][0]) / w;
    const x2 = x * x;
    const x3 = x2 * x;
    return (
      (2 * x3 - 3 * x2 + 1) * keys[i][1] +
      (x3 - 2 * x2 + x) * w * slope[i] +
      (-2 * x3 + 3 * x2) * keys[i + 1][1] +
      (x3 - x2) * w * slope[i + 1]
    );
  };
}

/**
 * 動きの台本（時刻はミリ秒。SendAnimation.css の冒頭の時間の割り振りと合わせる）。角度は度、高さは u。
 *
 * 手紙を畳む（150〜1150）
 *   fold     … 折り目の側の帯の角度（0 = 開いている、180 = 畳んだ）。ゆっくり持ち上げ、立った所から紙の重さで倒れる
 *   foldCurl … 先の帯が、折り目の側の帯より先へ進んでいる量（間の帯は、その間を等分する）。手は紙の先（上の辺）を持って運ぶので、先が先に進み、
 *              折り目の側が遅れてついてくる。先が下の紙に着いたあとは、折り目の側が寝ていって、輪がつぶれる
 * 手紙を運んで、封筒に入れる（2660〜4340）。手は折り目の側（入れるときに後ろになる辺）を持っている
 *   tilt     … 持っている側が浮く角度。差し入れる先は、机・封筒に付いている
 *   flex     … 先の帯が、持っている側の帯より寝ている量（同上）。紙がしなって、先は封筒の面に沿う。口の縁をくぐる所で少し増える
 *   hover    … 手紙ぜんたいが浮く高さ
 * 蓋（開く 2044〜2560、閉じる 4396〜4760）
 *   flap     … 付け根の帯の角度（0 = 閉じている、90 = 立っている）。開ききっても寝かせず、少し立てたままにする
 *   flapCurl … 先の帯が、付け根の帯より進んでいる量（同上）。開けるときは、指で先をめくるので先が先に起きる。
 *              閉じるときは、先が先に封筒へ着いて、付け根が押さえられる
 */
const SCRIPT = {
  fold: curve([[150, 0], [400, 13], [600, 50], [700, 88], [820, 138], [940, 166], [1050, 177], [1150, 180]]),
  foldCurl: curve([[150, 0], [340, 34], [700, 44], [1150, 44]]),
  tilt: curve([[2660, 0], [2800, 8], [3160, 13], [3556, 18], [3640, 18], [3900, 13], [4150, 4.5], [4340, 0]]),
  flex: curve([[2660, 0], [2800, 5], [3160, 8], [3556, 10], [3640, 11], [3800, 16], [4000, 9], [4340, 0]]),
  hover: curve([[2660, 0], [2800, 1.1], [3160, 2.8], [3556, 1.3], [3640, 1.1], [3900, 0.4], [4340, 0]]),
  flap: curve([[2044, 0], [2130, 9], [2270, 82], [2400, 121], [2480, 130], [2560, 126], [4396, 126], [4480, 108], [4600, 54], [4690, 15], [4740, 3], [4760, 0]]),
  flapCurl: curve([[2044, 0], [2110, 26], [2200, 34], [2330, 20], [2480, 8], [2560, 10], [4396, 10], [4470, -6], [4560, -26], [4660, -18], [4740, -2], [4760, 0]]),
};

/** つないだ帯の、先の位置（付け根から。along = 面に沿った向きの見かけの長さ、up = 高さ。帯 1 枚の長さを 1 として） */
function tipOf(angles: number[]) {
  let along = 0;
  let up = 0;
  for (const deg of angles) {
    along += Math.cos(deg * RAD);
    up += Math.sin(deg * RAD);
  }
  return { along, up };
}

/** 影の箱の変形。付け根の辺（箱の原点）はそのまま、先の辺が (shiftX, 見かけの長さ × scaleY) へ行く。base は箱ごとのずれ */
const shadowMatrix = (skew: number, scaleY: number, baseX = 0, baseY = 0) =>
  `matrix(1, 0, ${skew.toFixed(5)}, ${scaleY.toFixed(5)}, ${baseX.toFixed(2)}, ${baseY.toFixed(2)})`;

/**
 * 紙のしなりと影のコマを作る。動かすのは transform と opacity だけ（影は、あらかじめぼかした絵を動かす）。
 * 戻り値は、動かす相手ごとのコマの並び（1/30 秒きざみで、間はブラウザがつなぐ。変わらない所は間引く）。
 */
function paperTracks(anim: HTMLElement, u: number) {
  const all = (selector: string) => Array.from(anim.querySelectorAll<HTMLElement>(selector));
  const one = (selector: string) => anim.querySelector<HTMLElement>(selector);
  const tracks = new Map<HTMLElement, Keyframe[]>();
  const put = (el: HTMLElement | null | undefined, offset: number, frame: Keyframe) => {
    if (!el) return;
    const list = tracks.get(el) ?? [];
    tracks.set(el, list);
    list.push({ offset, ...frame });
  };
  const opacity = (x: number) => clamp(x, 0, 1).toFixed(3);

  const lift = one(".send-lift");
  const over = one(".send-over");
  const bottom = all(".send-band--bottom");
  const top = all(".send-band--top");
  const frontShade = top.map((band) => band.querySelector<HTMLElement>(":scope > .send-face:not(.send-face--back) > .send-shade"));
  const backShade = top.map((band) => band.querySelector<HTMLElement>(":scope > .send-face--back .send-shade"));
  const underShade = bottom.map((band) => band.querySelector<HTMLElement>(":scope > .send-face .send-shade"));
  const flapBands = all(".send-fband");
  const flapOut = flapBands.map((band) => band.querySelector<HTMLElement>(":scope > .send-fface--out .send-shade"));
  const flapIn = flapBands.map((band) => band.querySelector<HTMLElement>(":scope > .send-fface--in .send-shade"));
  const bandU = HALF_U / BANDS;
  const flapBandU = FLAP_U / BANDS;

  const steps = Math.round((TOTAL_MS / 1000) * 30);
  for (let step = 0; step <= steps; step++) {
    const offset = step / steps;
    const t = offset * TOTAL_MS;

    // ---- 手紙の形
    const fold = SCRIPT.fold(t);
    // 帯 1 枚ごとの角度の差。先が下の紙に着いたら、それより先へは進めない（先の帯が下の紙にめり込まない）
    const foldCurl = Math.min(SCRIPT.foldCurl(t), 2 * (180 - fold)) / (BANDS - 1);
    const tilt = SCRIPT.tilt(t);
    const flex = SCRIPT.flex(t) / (BANDS - 1);
    const hover = SCRIPT.hover(t);
    // 持っている側（折り目）の高さ。差し入れる先が、ちょうど hover の高さに来るように決める
    const sag = tipOf(Array.from({ length: BANDS }, (_, i) => tilt - i * flex));
    const heldU = hover + sag.up * bandU;
    put(lift, offset, { transform: `translateZ(${(heldU * u).toFixed(2)}px) rotateX(${(-tilt).toFixed(3)}deg)` });
    put(over, offset, { transform: `translateZ(${(0.15 * u).toFixed(2)}px) rotateZ(${(FOLD_SKEW_DEG * smoothstep(600, 1150, t)).toFixed(3)}deg)` });
    bottom.forEach((band, i) => put(band, offset, { transform: `rotateX(${(i === 0 ? 0 : flex).toFixed(3)}deg)` }));
    top.forEach((band, i) => put(band, offset, { transform: `rotateX(${(i === 0 ? -fold : flex - foldCurl).toFixed(3)}deg)` }));
    // 面の明るさ: 立つほど暗く、畳んだ裏は少し暗いまま。畳まれていく紙の下は、陰になる
    top.forEach((_, i) => {
      const angle = fold + i * foldCurl;
      put(frontShade[i], offset, { opacity: opacity(SHADE.paperFront * Math.sin(clamp(angle, 0, 90) * RAD)) });
      put(backShade[i], offset, { opacity: opacity(SHADE.paperBack - (SHADE.paperBack - SHADE.paperBackFlat) * smoothstep(90, 180, angle)) });
    });
    underShade.forEach((shade) => put(shade, offset, { opacity: opacity(SHADE.underFold * smoothstep(80, 175, fold)) }));

    // ---- 手紙の影
    // 上半分（畳む前に机に付いている）。起きるにつれて、影は折り目のほうへ縮み、右へ流れて、消える
    const raised = tipOf(Array.from({ length: BANDS }, (_, i) => fold + i * foldCurl));
    const topUp = raised.up * bandU;
    const topLength = (raised.along * bandU - LIGHT.y * topUp) / HALF_U;
    const topFade = smoothstep(0.08, 0.45, topLength);
    const topSkew = (-LIGHT.x * topUp) / HALF_U;
    put(one(".send-sh--top-tight"), offset, {
      transform: shadowMatrix(topSkew, Math.max(0.05, topLength), 0.15 * u, 0.35 * u),
      opacity: opacity(SHADOW.tight * topFade * (1 - smoothstep(0, 4, topUp))),
    });
    put(one(".send-sh--top-soft"), offset, {
      transform: shadowMatrix(topSkew, Math.max(0.05, topLength), 0.3 * u, 1.0 * u),
      opacity: opacity(SHADOW.soft * topFade),
    });
    // 畳んだ手紙。持っている側が高いので、影はそちらで大きく離れる。封筒に収まったら、消す
    const leadU = hover;
    const midU = (heldU + leadU) / 2;
    const skew = (LIGHT.x * (leadU - heldU)) / HALF_U;
    const stretch = 1 + (LIGHT.y * (leadU - heldU)) / HALF_U;
    const inside = 1 - smoothstep(4100, 4340, t);
    // 畳み終わると紙が 2 枚ぶんになるので、縁の影を少し濃くする
    const thick = 1 + 0.2 * smoothstep(900, 1150, t);
    put(one(".send-sh--tight"), offset, {
      transform: shadowMatrix(skew, stretch, (0.15 + LIGHT.x * heldU) * u, (0.35 + LIGHT.y * heldU) * u),
      opacity: opacity(SHADOW.tight * thick * (1 - smoothstep(0, 1.6, midU)) * inside),
    });
    put(one(".send-sh--soft"), offset, {
      transform: shadowMatrix(skew, stretch, (0.3 + LIGHT.x * heldU) * u, (1.0 + LIGHT.y * heldU) * u),
      opacity: opacity(SHADOW.soft * (1 - 0.6 * smoothstep(1, 6, midU)) * inside),
    });
    put(one(".send-sh--far"), offset, {
      transform: shadowMatrix(skew, stretch, (0.4 + LIGHT.x * heldU) * u, (1.2 + LIGHT.y * heldU) * u),
      opacity: opacity(SHADOW.far * smoothstep(0.4, 5, midU) * inside),
    });

    // ---- 蓋の形
    const flap = SCRIPT.flap(t);
    // 閉じるときに、先が封筒へめり込まないようにする
    const flapCurl = Math.max(SCRIPT.flapCurl(t), -1.6 * flap) / (BANDS - 1);
    flapBands.forEach((band, i) => put(band, offset, { transform: `rotateX(${(i === 0 ? flap : flapCurl).toFixed(3)}deg)` }));
    flapBands.forEach((_, i) => {
      const angle = flap + i * flapCurl;
      put(flapOut[i], offset, { opacity: opacity(SHADE.flapOut * Math.sin(clamp(angle, 0, 90) * RAD)) });
      put(flapIn[i], offset, { opacity: opacity(SHADE.flapIn - (SHADE.flapIn - SHADE.flapInOpen) * smoothstep(90, 130, angle)) });
    });
    // ---- 蓋の影。先の高さと位置から、影の先の位置を出す。先が付け根より手前にある間は封筒の上へ、
    // 向こうへ倒れてからは机の上へ落ちる
    const tip = tipOf(Array.from({ length: BANDS }, (_, i) => flap + i * flapCurl));
    const tipUp = tip.up * flapBandU;
    const reach = (tip.along * flapBandU + LIGHT.y * tipUp) / FLAP_U;
    const lean = (LIGHT.x * tipUp) / FLAP_U;
    put(one(".send-sh--flap-env"), offset, {
      transform: shadowMatrix(lean, Math.max(0.05, reach)),
      opacity: opacity(SHADOW.flapOnEnvelope * smoothstep(0, 1.5, tipUp) * smoothstep(0.06, 0.3, reach)),
    });
    put(one(".send-sh--flap-desk"), offset, {
      transform: shadowMatrix(lean, Math.min(-0.05, reach)),
      opacity: opacity(SHADOW.flapOnDesk * smoothstep(0.04, 0.2, -reach)),
    });
    // 閉じた蓋のすぐ下の細い影は、蓋が浮いたら消す（上の「封筒の上へ落とす影」に代わる）
    put(one(".send-closed-shadow"), offset, { opacity: opacity(1 - smoothstep(0, 1.2, tipUp)) });
  }

  // 前後と同じコマは間引く（止まっている間のコマを持たない）
  for (const [el, frames] of tracks) {
    const same = (a: Keyframe, b: Keyframe) => a.transform === b.transform && a.opacity === b.opacity;
    tracks.set(el, frames.filter((frame, i) => i === 0 || i === frames.length - 1 || !same(frame, frames[i - 1]) || !same(frame, frames[i + 1])));
  }
  return tracks;
}

export function SendAnimation({ drawingImage, onDone }: Props) {
  const [root] = useState(() => document.getElementById(SEND_ROOT_ID));
  const outEnvRef = useRef<HTMLDivElement>(null);
  const outEdgeRef = useRef<HTMLDivElement>(null);
  const animRef = useRef<HTMLDivElement>(null);
  /**
   * 動き出してよいか。出した直後は、止めたまま（.is-prep）、もとの紙も見せたままにしておき、
   * 絵を描ける状態にして、何コマか画面に描かせてから動かす。
   * すぐに動かすと、スマホ（とくにリロードした直後）では、演出の紙の絵がまだ描けていない数コマの間、
   * もとの紙だけが消えて、書いた「と」の白地が四角く浮いて見えるため。
   */
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const anim = animRef.current;
    if (!anim) return;
    let alive = true;
    const images = Array.from(anim.querySelectorAll("img"));
    const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    void Promise.all(images.map((image) => image.decode().catch(() => undefined)))
      .then(async () => {
        for (let i = 0; i < PREP_FRAMES; i++) await nextFrame();
      })
      .then(() => {
        if (alive) setReady(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  // 束の下からすべり出る動き。位置が画面の大きさで決まるので、ここでコマを作って動かす（ほかの動きは CSS）
  useEffect(() => {
    const env = outEnvRef.current;
    const edge = outEdgeRef.current;
    if (!ready || !root || !env || !edge) return;
    const frames = slideFrames(root);
    env.parentElement?.style.setProperty("--b", `${frames.b}px`);
    const timing: KeyframeAnimationOptions = {
      delay: OUT.delayMs,
      duration: OUT.durationMs,
      easing: "linear",
      fill: "both",
    };
    const animations = [env.animate(frames.env, timing), edge.animate(frames.edge, timing)];
    return () => animations.forEach((animation) => animation.cancel());
  }, [root, ready]);

  // 紙のしなり（畳む・運ぶ・差し入れる・蓋の開け閉め）と、高さに合わせて動く影。形と影の位置を、
  // 同じ台本（SCRIPT）から計算して出すので、ここでコマを作って動かす
  useEffect(() => {
    const anim = animRef.current;
    if (!ready || !root || !anim) return;
    const u = root.getBoundingClientRect().height / 100;
    const timing: KeyframeAnimationOptions = { duration: TOTAL_MS, easing: "linear", fill: "both" };
    const animations = Array.from(paperTracks(anim, u), ([el, frames]) => el.animate(frames, timing));
    return () => animations.forEach((animation) => animation.cancel());
  }, [root, ready]);

  useEffect(() => {
    if (!ready) return;
    // 「動きを減らす」設定のときは、演出を飛ばす
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(onDone, reduced ? 0 : TOTAL_MS + HOLD_MS);
    return () => window.clearTimeout(timer);
    // onDone は呼ぶ側で毎回作り直されるので、動き出した時の 1 回だけで時刻を決める
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  if (!root) return null;
  return createPortal(
    <div className={`send-anim${ready ? "" : " is-prep"}`} aria-hidden="true" ref={animRef}>
      {/*
        束の下からすべり出て、置き場所に着くまでの、閉じた封筒。机の絵と同じ大きさの入れ物の中で動かし、
        便箋のいちばん上の 1 枚の範囲だけ切って描かない（便箋の下から出てくるように見える）。
        着いたら、下の部品（切らない封筒）に入れ替わる。
      */}
      <div className="send-out">
        <div className="send-out-edge" ref={outEdgeRef} />
        <div className="send-out-env" ref={outEnvRef}>
          <div className="send-out-hide">
            <img className="send-out-side" src="/send/env_side.png" alt="" />
            <img className="send-out-body" src="/send/env_body_soft.png" alt="" />
            <img className="send-out-body" src="/send/env_front_soft.png" alt="" />
            <img className="send-out-body" src="/send/env_flap_closed_shadow.png" alt="" />
            <img className="send-out-body" src="/send/env_flap_closed_soft.png" alt="" />
          </div>
        </div>
      </div>

      <Pieces drawingImage={drawingImage} />

      {/* 封蝋。蓋の先に押す */}
      <div className="send-env send-env--sealbox">
        {/* 蝋が封筒へ落とす小さな影。蝋が広がるのと一緒に出る */}
        <Shadow name="seal" />
        <img className="send-env-seal" src="/send/seal.png" alt="" />
      </div>
    </div>,
    root,
  );
}
