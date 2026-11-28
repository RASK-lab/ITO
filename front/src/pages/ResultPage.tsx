import { useState, useEffect } from "react";
import type { SavedDrawing } from "../api/drawings";
import { ShareDialog } from "../components/ShareDialog";

type Phase = "idle" | "untying" | "opening" | "revealing" | "done";

const PHASE_DURATIONS: Partial<Record<Phase, number>> = {
  untying: 2200,
  opening: 1600,
  revealing: 2200,
};

const NEXT_PHASE: Partial<Record<Phase, Phase>> = {
  untying: "opening",
  opening: "revealing",
  revealing: "done",
};

type Props = {
  result: SavedDrawing;
  drawingImage: string;
  onAgain: () => void;
};

export function ResultPage({ result, drawingImage, onAgain }: Props) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    const duration = PHASE_DURATIONS[phase];
    if (!duration) return;
    const next = NEXT_PHASE[phase];
    if (!next) return;
    const id = setTimeout(() => setPhase(next), duration);
    return () => clearTimeout(id);
  }, [phase]);

  return (
    <div className="result-scene">
      {/*
        背景は置かない。この画面は、夜の机の場面（LetterStage）の上に重ねて出すので、
        後ろに見えている夜の机がそのまま背景になる（front/src/pages/WritePage.tsx）。
      */}
      <div className="result-stage">
        <div
          className={`result-parcel result-parcel--${phase}`}
          onClick={() => phase === "idle" && setPhase("untying")}
        >
          <div className="parcel-wrapper">
            <img
              className="result-parcel__img"
              src={phase === "idle" ? "/pic/parcel-closed.png" : "/pic/parcel-open.png"}
              alt=""
              aria-hidden="true"
            />
            {phase === "untying" && (
              <img
                className="result-parcel__rope"
                src="/pic/parcel-rope.png"
                alt=""
                aria-hidden="true"
              />
            )}
          </div>
        </div>

        {phase === "idle" && (
          <p className="result-hint">― タップしてひらく ―</p>
        )}
      </div>

      {(phase === "revealing" || phase === "done") && (
        <div className={`result-items result-items--${phase}`}>
          <img
            className="result-items__sock"
            src={result.sock.image}
            alt={result.sock.name}
          />
          <div className="result-items__letter">
            <p className="result-items__letter-name">{result.sock.name}</p>
            <p className="result-items__letter-msg">{result.message}</p>
          </div>
        </div>
      )}

      {phase === "done" && (
        <div className="result-buttons">
          <button type="button" onClick={onAgain}>
            もう一度
          </button>
          <button
            type="button"
            className="result-buttons__share"
            onClick={() => setSharing(true)}
          >
            シェア
          </button>
        </div>
      )}

      {sharing && (
        <ShareDialog
          drawingId={result.id}
          sock={result.sock}
          drawingImage={drawingImage}
          onClose={() => setSharing(false)}
        />
      )}
    </div>
  );
}
