import { useEffect, useRef, useState } from "react";
import { createDeskAmbient } from "../ambient/desk_ambient.js";
import type { DeskAmbient } from "../ambient/desk_ambient.js";
import { DESK_PARCEL_ID, NIGHT_CAP_ID, WINDOW_ID, registerWindowAmbient } from "./flyStage";
import { preloadNight } from "./nightFlow";
import { preloadSendImages } from "../preloadImages";
import "./WindowView.css";

/** そよ風の強さと速さ。机と同じ確定値（強さ 2.00、速さ ×1.20）。 */
const AMBIENT_INTENSITY = 2;
const AMBIENT_SPEED = 1.2;

/**
 * 机の上（見上げた先）の絵と、開く窓。机の絵のすぐ上に続けて置いてあり、ふだんは画面の外にある。
 * 「見上げて飛ばす」演出（FlyAway.tsx）が、机の絵ごと下へ動かして見せ、障子を開く。
 * ここは部品を並べるだけで、動きは持たない（閉じた窓のまま）。
 *
 *   sky-tall   … 縦長の絵（机の上に窓が続く 1 枚絵）。下端は机の絵と同じなので、机の絵の下に敷く
 *   sky-amb    … 窓の景色のそよ風。桟を消した「開いた窓」の絵を動かす。閉じている間、開く部分は
 *                障子のガラスの絵に隠れて見えない
 *   sky-window … 開く窓の層。plate（桟を消した窓の向こう）の上に、左右の障子（glass はもとの絵そのまま、
 *                bars は桟だけ）。開き始めに glass を消し、桟だけが外へ回る
 *
 *   sky-night-cap … 夜の間、見上げた画面より上を覆う夜空の色（下の「細い画面」を参照）
 *   desk-parcel   … 夜の机の上に置いておく、止まった小包（視点が机へ戻るとき、机と一緒に画面へ入ってくる）
 *
 * 書く画面にいる間に置いておくことで、大きい絵（縦長の絵は 4MB）を先に読み込ませる。
 */
export function WindowView({ squeeze }: { /** 絵の中央の幅の縮め方（deskLayout.ts。1 = 詰めない） */ squeeze: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ambientRef = useRef<DeskAmbient | null>(null);
  const [ready, setReady] = useState(false);

  // 細い画面では、机と同じだけ、窓の景色も中央を横に詰める（開く窓の層の位置は CSS の変数で合わせてある）
  useEffect(() => {
    ambientRef.current?.setSqueeze(squeeze);
  }, [squeeze]);

  // 書く画面にいる間に、演出の絵を読んでおく。「確定」のすぐあとに使う封筒の絵を先に読み、済んでから夜の絵を読む
  // （同時に読むと、遅い回線では、量の多い夜の絵に押されて、封筒の絵が演出に間に合わない）
  useEffect(() => {
    void preloadSendImages().then(() =>
      preloadNight().catch((error) => console.warn("夜の絵を読めません（昼のまま進めます）", error)),
    );
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let alive = true;
    const ambient = createDeskAmbient(canvas, {
      imageUrl: "/window/open/view_open.png",
      assetsBase: "/window/open/",
      intensity: AMBIENT_INTENSITY,
      // 窓の景色には、机の上の葉の影・光の筋・塵は無い。窓の外の葉と光のゆらぎだけを、少し強めに出す
      layers: { leaf: false, shaft: false, dust: false },
      strength: { window: 2.4, light: 1.3 },
      squeeze,
    });
    ambientRef.current = ambient;
    ambient.setSpeed(AMBIENT_SPEED);
    ambient.ready.then(
      () => {
        if (!alive) return;
        setReady(true);
        // 動かすのは演出の間だけ（FlyAway が runWindowAmbient で動かす）
        registerWindowAmbient(ambient);
      },
      (error) => console.warn("窓の景色の動きを出せません（動かない絵のままにします）", error),
    );
    return () => {
      alive = false;
      setReady(false);
      registerWindowAmbient(null);
      ambientRef.current = null;
      ambient.destroy();
    };
    // squeeze は、作るときの値だけ使う（あとの変化は、上の setSqueeze で追う）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <img src="/window/tall.png" alt="" aria-hidden="true" className="sky-tall" />
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className={`sky-amb${ready ? " is-ready" : ""}`}
      />
      <div id={WINDOW_ID} className={`sky-window${ready ? " is-amb" : ""}`} aria-hidden="true">
        <div className="sky-opening">
          <img className="sky-plate" src="/window/plate.png" alt="" />
          <div className="sky-sash sky-sash--l">
            <img className="sky-glass" src="/window/sash_l_glass.png" alt="" />
            <img src="/window/sash_l_bars.png" alt="" />
            <div className="sky-rail" />
            <div className="sky-sheen" />
          </div>
          <div className="sky-sash sky-sash--r">
            <img className="sky-glass" src="/window/sash_r_glass.png" alt="" />
            <img src="/window/sash_r_bars.png" alt="" />
            <div className="sky-rail" />
            <div className="sky-sheen" />
          </div>
        </div>
        <div className="sky-glow" />
      </div>
      {/* 夜の間、見上げた画面より上（夜の絵が無い所）を、夜空の色で覆う。細い画面でだけ映る */}
      <div id={NIGHT_CAP_ID} className="sky-night-cap" aria-hidden="true" />
      {/*
        夜の机の上に置いておく、止まった小包（flyStage.ts の showDeskParcel で出す）。机と一緒に動く。
        結果の画面（ResultPage）の小包と、同じ位置・同じ大きさ・同じ絵の重ね方にしてある。
        ここに置いておくことで、書く画面にいる間に、絵を先に読み込ませる。
      */}
      <div id={DESK_PARCEL_ID} className="desk-parcel" aria-hidden="true">
        <img src="/pic/parcel-wrap.png" alt="" />
        <img src="/pic/parcel-twine.png" alt="" />
        <img src="/pic/parcel-seal.png" alt="" />
      </div>
    </>
  );
}
