import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { SavedDrawing } from "../api/drawings";
import { ShareDialog } from "../components/ShareDialog";
import { isLongMessage, letterMessage } from "../resultMessage";

/**
 * 小包を開ける流れ。
 *   idle       小包が机の上に置いてある（押すと開けはじめる）
 *   untying    封蝋が外れ、蝶結びが引かれてほどけ、紐が四方へ抜ける
 *   opening    包み紙が、上・下・左・右の順にめくれて、机の上に広がる
 *   revealing  靴下が出てきて、その下に手紙が現れる
 *   done       ボタンが出る
 */
type Phase = "idle" | "untying" | "opening" | "revealing" | "done";

/** 次の段へ進むまでの時間（ミリ秒）。index.css の、段ごとの動きの長さと合わせる。 */
const PHASE_DURATIONS: Partial<Record<Phase, number>> = {
  untying: 1500,
  opening: 1350,
  revealing: 1500,
};

const NEXT_PHASE: Partial<Record<Phase, Phase>> = {
  untying: "opening",
  opening: "revealing",
  revealing: "done",
};

/** 「もう一度」で、手紙が書く画面の紙の大きさまで広がるのにかける時間（ミリ秒）。index.css の .is-leaving と合わせる。 */
const LEAVE_MS = 1400;

/** 紙の絵（letter-bg-soft.png、1024×1536）の、縁として切り分ける幅（上・左右・下）。index.css の border-image-slice と同じ値。 */
const PAPER = { height: 1536, top: 110, side: 90, bottom: 120 };


type Props = {
  /** 確定の応答。このうち、くつしたとメッセージを出す。 */
  result: SavedDrawing;
  /** 書いた「と」の画像（data URL）。シェアする画像に入れる。 */
  drawingImage: string;
  /** 「もう一度」が押された瞬間（ここから、手紙が書く画面の紙へ広がる動きが始まる） */
  onAgain: () => void;
  /** 手紙が、書く画面の紙の大きさまで広がりきったとき（ここで、この画面を外してよい） */
  onLeft?: () => void;
  /**
   * true なら、押されるのを待たずに、少し間を置いて小包を開けはじめる（タップされたのと同じ動き）。
   * 演出をスキップしたとき、結果がもう届いていれば使う（WritePage.tsx）。
   */
  autoOpen?: boolean;
};

/** autoOpen のとき、画面が出てから小包を開けはじめるまでの間（ミリ秒）。スキップの暗転が明けるのを待つ */
const AUTO_OPEN_DELAY_MS = 650;

/**
 * 結果の画面。夜の机の場面（LetterStage）の上に重ねて出す（front/src/pages/WritePage.tsx）。
 * 自前の背景は持たない。後ろに見えている夜の机が、そのまま背景になる。
 *
 * 小包は、視点が机へ戻ってくるときには、もう机の上に置いてある（その絵は FlyAway の側が、机と一緒に動かす）。
 * この画面は、それと同じ位置・同じ大きさ・同じ絵の小包を出して引き継ぐので、出るときにフェードさせない。
 * 小包の位置と大きさ: 画面の中央、幅 min(64vw, 40dvh, 300px)、縦横比 2:3（index.css の .result-parcel）。
 *
 * 小包を押すと、紐がほどけ、包み紙がめくれて、靴下と、その下に手紙が出る。
 * 並びはスマホを基準にした縦 1 列（靴下 → 手紙 → ボタン）。
 * 「もう一度」を押すと、靴下が消え、手紙が書く画面の紙（.start-letter）の位置と大きさまで広がって、
 * そのまま書く画面の紙になる（その上に、書く画面の中身がじわっと現れる。WritePage と index.css の paper-ghost）。
 */
export function ResultPage({ result, drawingImage, onAgain, onLeft, autoOpen = false }: Props) {
  const [phase, setPhase] = useState<Phase>("idle");

  // 自動で開けるときは、暗転が明けて小包が見えてから、タップされたのと同じように開けはじめる
  useEffect(() => {
    if (!autoOpen) return;
    const id = setTimeout(() => setPhase((p) => (p === "idle" ? "untying" : p)), AUTO_OPEN_DELAY_MS);
    return () => clearTimeout(id);
    // 出た時の 1 回だけで決める
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [sharing, setSharing] = useState(false);
  /** 去る動きの間の、手紙の位置と大きさ（画面の px）。null なら、ふつうに並んでいる。 */
  const [leaving, setLeaving] = useState<CSSProperties | null>(null);
  /**
   * 手紙が広がりはじめたら true。変化のしかた（transition）は、これが付いてから効かせる。
   * 固定した瞬間から効かせると、幅が「100%」から px へ変わる動きとして扱われ、手紙が一瞬、画面の幅まで広がる。
   */
  const [growing, setGrowing] = useState(false);
  const letterRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const duration = PHASE_DURATIONS[phase];
    const next = NEXT_PHASE[phase];
    if (!duration || !next) return;
    const id = setTimeout(() => setPhase(next), duration);
    return () => clearTimeout(id);
  }, [phase]);

  // 去る動きが終わったら知らせる
  useEffect(() => {
    if (leaving === null) return;
    const id = setTimeout(() => onLeft?.(), LEAVE_MS);
    return () => clearTimeout(id);
    // onLeft は呼ぶ側で作り直されることがあるので、去りはじめた時の 1 回だけで時刻を決める
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaving !== null]);

  function handleAgain() {
    if (leaving !== null) return;
    const letter = letterRef.current;
    const paper = document.querySelector<HTMLElement>(".start-letter");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!letter || !paper || reduced) {
      onAgain();
      onLeft?.();
      return;
    }
    // いまの位置に固定してから、次のコマで、書く画面の紙の位置と大きさへ広げる
    const from = letter.getBoundingClientRect();
    const to = paper.getBoundingClientRect();
    const k = to.height / PAPER.height; // 紙の絵を、そのまま引き伸ばしたときの倍率
    setLeaving({ left: from.left, top: from.top, width: from.width, height: from.height });
    onAgain();
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setGrowing(true);
        setLeaving({
          left: to.left,
          top: to.top,
          width: to.width,
          height: to.height,
          // 縁の幅も、紙の絵をそのまま引き伸ばしたときと同じにする（広がりきると、書く画面の紙と同じ絵になる）
          borderWidth: `${PAPER.top * k}px ${PAPER.side * k}px ${PAPER.bottom * k}px`,
          borderImageWidth: `${PAPER.top * k}px ${PAPER.side * k}px ${PAPER.bottom * k}px`,
        });
      });
    });
  }

  const opened = phase === "revealing" || phase === "done";
  // 手紙の文。仮の文か、届いた文か（切り替えは resultMessage.ts）。長い文は字を少し小さくする
  const message = letterMessage(result);
  const longMessage = isLongMessage(message);

  return (
    <div className={`result-scene result-scene--${phase}${leaving !== null ? " is-leaving" : ""}`}>
      {/* 小包。包み紙（4 枚の折り返し）・紐（4 つに分けた物）・封蝋を別々に置いて、段ごとに動かす */}
      {phase !== "done" && (
        <div className="result-stage">
          <button
            type="button"
            className="result-parcel"
            onClick={() => phase === "idle" && setPhase("untying")}
            disabled={phase !== "idle"}
            aria-label="小包をひらく"
          >
            <span className="parcel-glow" aria-hidden="true" />
            {/* 包みの中（薄い紙と、もれる光） */}
            <span className="parcel-inner" aria-hidden="true" />
            {/* 包み紙の折り返し。開くまでは、下の 1 枚絵（parcel-base）が上に重なっている */}
            <span className="parcel-flap parcel-flap--t" aria-hidden="true" />
            <span className="parcel-flap parcel-flap--b" aria-hidden="true" />
            <span className="parcel-flap parcel-flap--l" aria-hidden="true" />
            <span className="parcel-flap parcel-flap--r" aria-hidden="true" />
            <img className="parcel-base" src="/pic/parcel-wrap.png" alt="" aria-hidden="true" />
            {/* 紐。同じ絵を 4 つに切り分けて、別々に動かす（蝶結びと左の紐／上／下／右） */}
            <img className="parcel-rope parcel-rope--bow" src="/pic/parcel-ties.png" alt="" aria-hidden="true" />
            <img className="parcel-rope parcel-rope--t" src="/pic/parcel-ties.png" alt="" aria-hidden="true" />
            <img className="parcel-rope parcel-rope--b" src="/pic/parcel-ties.png" alt="" aria-hidden="true" />
            <img className="parcel-rope parcel-rope--r" src="/pic/parcel-ties.png" alt="" aria-hidden="true" />
            <img className="parcel-seal" src="/pic/parcel-seal.png" alt="" aria-hidden="true" />
          </button>
          <p className="result-hint" aria-hidden={phase !== "idle"}>
            ― タップしてひらく ―
          </p>
        </div>
      )}

      {opened && (
        <div className="result-items">
          <img className="result-items__sock" src={result.sock.image} alt={result.sock.name} />
          <div
            ref={letterRef}
            className={`result-items__letter${leaving !== null ? " is-leaving" : ""}${growing ? " is-growing" : ""}`}
            style={leaving ?? undefined}
          >
            <p className="result-items__letter-name">{result.sock.name}</p>
            <p className={`result-items__letter-msg${longMessage ? " result-items__letter-msg--long" : ""}`}>
              {message}
            </p>
          </div>
          <div className="result-buttons" aria-hidden={phase !== "done"}>
            <button type="button" onClick={handleAgain} disabled={phase !== "done" || leaving !== null}>
              もう一度
            </button>
            <button
              type="button"
              className="result-buttons__share"
              onClick={() => setSharing(true)}
              disabled={phase !== "done" || leaving !== null}
            >
              シェア
            </button>
          </div>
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
