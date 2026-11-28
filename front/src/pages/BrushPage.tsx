import { useEffect, useRef } from "react";
import { BRUSHES, paintSample } from "../brushes";
import type { Brush } from "../brushes";
import "./CollectionPage.css";
import "./BrushPage.css";
import { useScrollMark, useSlowWheel } from "./zukanScroll";

/** 見本の線を描く小さな枠。画面の画素密度に合わせて、1 度だけ描く */
function Sample({ brush }: { brush: Brush }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(canvas.clientWidth * dpr);
      if (w === 0) return;
      canvas.width = w;
      canvas.height = Math.round(w / 2);
      paintSample(canvas, brush);
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [brush]);
  return <canvas ref={ref} className="brush-item__sample" aria-hidden="true" />;
}

type Props = {
  /** 紙の上に、いまブラシ選びを出しているか */
  active: boolean;
  /** いま選んでいるブラシ */
  current: Brush;
  /** ブラシを選んだ（選んだら、書く画面へ戻る） */
  onPick: (brush: Brush) => void;
  /** 選ばずに、書く画面へ戻る */
  onBack: () => void;
};

/**
 * ブラシ選び。靴下図鑑と同じく、机の上の同じ紙に出す中身。
 * 見本の線を並べ、押したブラシで書く画面へ戻る。
 */
export function BrushPage({ active, current, onPick, onBack }: Props) {
  const listRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  useSlowWheel(listRef);
  useScrollMark(listRef, railRef);

  // Esc で、書く画面へ戻る
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, onBack]);

  return (
    <>
      <div className="zukan-head">
        <button type="button" className="zukan-back" onClick={onBack}>
          <span aria-hidden="true">←</span>
          手紙へ戻る
        </button>
        <h1 className="zukan-title">ブラシを選ぶ</h1>
        <p className="zukan-count">{BRUSHES.length} 種</p>
      </div>
      <div className="start-letter__divider zukan-rule" />

      <div className="zukan-body">
        <div className="zukan-pane is-on">
          <div className="zukan-view">
            <div className="zukan-scroll" ref={listRef}>
              <ul className="brush-grid">
                {BRUSHES.map((brush) => {
                  const on = brush.id === current.id;
                  return (
                    <li key={brush.id}>
                      <button
                        type="button"
                        className={`brush-item${on ? " is-on" : ""}`}
                        aria-pressed={on}
                        onClick={() => onPick(brush)}
                      >
                        <Sample brush={brush} />
                        <span className="brush-item__name">{brush.name}</span>
                        <span className="brush-item__note">{brush.note}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="zukan-rail" ref={railRef} aria-hidden="true">
              <span className="zukan-bead" />
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
