import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createDeskAmbient } from "../ambient/desk_ambient.js";
import type { DeskAmbient } from "../ambient/desk_ambient.js";
import { applyDeskLayout, currentDeskLayout } from "./deskLayout";
import { DESK_PAN_ID, registerDeskAmbient } from "./flyStage";
import { WindowView } from "./WindowView";

/** 机の絵。動く背景の素材（public/ambient/）は、この絵から作ってあるので、替えるときは一緒に替える。 */
const DESK_IMAGE = "/desk-bg.png";
/** そよ風の強さと速さ。背景を作った側で確定した値（強さ 2.00、速さ ×1.20）。 */
const AMBIENT_INTENSITY = 2;
const AMBIENT_SPEED = 1.2;

/**
 * 机の背景。動かない絵の上に、同じ絵を少しだけ動かす canvas を重ねる
 * （葉の影のそよぎ、光のゆらぎ、光の筋、塵、窓の外の葉。src/ambient/desk_ambient.js）。
 *
 * canvas は、読み込みが終わって 1 コマ描けてから見せる。WebGL が使えない、素材が読めない、
 * といったときは canvas を出さず、下の動かない絵がそのまま見える。
 * 「動きを減らす」設定の端末では、部品の側で動きを止める（絵は同じ）。
 *
 * 絵と canvas は、箱（.desk-pan）に入れてある。「見上げて飛ばす」演出（FlyAway.tsx）が、この箱を
 * 下へ動かして、机の上に続く窓を見せる。ふだんは箱に transform を付けないので、見た目は箱が無いのと同じ。
 * sky を true にすると、見上げた先の絵と窓（WindowView）を、机の絵の上（画面の外）に置く。
 *
 * 3:2 より細い画面では、絵の中央だけを横に詰めて、左右の端の小物を切らずに残す（deskLayout.ts）。
 * 詰めるのは canvas（そよ風の部品が、詰めた絵を描く）。下の動かない <img> は詰められないので、
 * canvas が出るまでの間（と、canvas を出せないとき）は、いままでどおり左右が切れた絵が見える。
 */
export function DeskBackground({ sky = false }: { sky?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const panRef = useRef<HTMLDivElement>(null);
  const ambientRef = useRef<DeskAmbient | null>(null);
  const [ready, setReady] = useState(false);
  /** 絵の中央の幅の縮め方（1 = 詰めない）。画面の形が変わるたびに決め直す */
  const [squeeze, setSqueeze] = useState(() => currentDeskLayout().squeeze);

  // 絵の置き方を、机の場面（.start-scene）に CSS の変数で渡す。画面の大きさが変わったら、渡し直す
  useLayoutEffect(() => {
    const scene = panRef.current?.parentElement;
    if (!scene) return;
    const update = () => {
      const layout = currentDeskLayout();
      applyDeskLayout(scene, layout);
      setSqueeze(layout.squeeze);
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  useEffect(() => {
    ambientRef.current?.setSqueeze(squeeze);
  }, [squeeze]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let alive = true;
    const ambient = createDeskAmbient(canvas, {
      imageUrl: DESK_IMAGE,
      assetsBase: "/ambient/",
      intensity: AMBIENT_INTENSITY,
      squeeze: currentDeskLayout().squeeze,
    });
    ambientRef.current = ambient;
    ambient.setSpeed(AMBIENT_SPEED);
    ambient.ready.then(
      () => {
        if (!alive) return;
        setReady(true);
        ambient.start();
        // 夜の机の絵を渡せるように、預けておく（nightFlow.ts）
        registerDeskAmbient(ambient);
      },
      (error) => console.warn("背景の動きを出せません（動かない絵のままにします）", error),
    );
    return () => {
      alive = false;
      setReady(false);
      registerDeskAmbient(null);
      ambientRef.current = null;
      ambient.destroy();
    };
  }, []);

  return (
    <div className="desk-pan" id={DESK_PAN_ID} ref={panRef}>
      {/* 見上げた先。絵は机の絵の下に敷き、開く窓の層だけ CSS で机の絵の上に出す */}
      {sky && <WindowView squeeze={squeeze} />}
      <img src={DESK_IMAGE} alt="" aria-hidden="true" className="start-bg" />
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className={`start-amb${ready ? " is-ready" : ""}`}
      />
    </div>
  );
}
