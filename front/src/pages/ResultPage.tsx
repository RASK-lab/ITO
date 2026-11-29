import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { SavedDrawing } from "../api/drawings";
import { ShareDialog } from "../components/ShareDialog";
import { isLongMessage, letterMessage } from "../resultMessage";
import { preloadImage } from "../preloadImages";

/**
 * 小包を開ける流れ。
 *   idle       小包が机の上に置いてある（押すと開けはじめる）
 *   untying    封蝋が薄れて消え、垂れた端が引かれて、1 本につながった紐が、端から順にほどけながら、画面の外まで抜けていく
 *   opening    包み紙の合わせ目が少し浮いたあと、そこから光が画面全体へ広がり、包みは、ぼやけながらその光の中へ溶ける
 *   revealing  光が引いていくのと入れ替わりに、靴下が淡い所から現れ、その下に手紙が現れる
 *   done       ボタンが出る
 */
export type ResultPhase = "idle" | "untying" | "opening" | "revealing" | "done";
type Phase = ResultPhase;

/** 次の段へ進むまでの時間（ミリ秒）。index.css の、段ごとの動きの長さと合わせる。 */
const PHASE_DURATIONS: Partial<Record<Phase, number>> = {
  untying: 1300,
  opening: 1700,
  revealing: 1400,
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


/**
 * 小包から広がる光。レア度ごとに、色（中心・中ほど・外側の 3 色。"R, G, B"）と、濃さ（k。1 が基準）を変える。
 * レア度が上がるほど、色みが強く、光が濃くなる（使い古しは、くすんで淡い。幻は、色が移り変わって、いちばん濃い）。
 * ここに無いレア度は、月明かりの色（素朴と同じ）で出す。
 */
type Veil = { colors: [string, string, string]; k: number };
const VEILS: Record<string, Veil> = {
  使い古し: { colors: ["196, 198, 206", "176, 180, 192", "150, 156, 176"], k: 0.6 }, // くすんだ灰色。淡い
  素朴: { colors: ["216, 226, 248", "200, 214, 244", "164, 178, 226"], k: 0.82 }, // 月明かり
  細工: { colors: ["168, 240, 216", "128, 216, 208", "104, 176, 204"], k: 0.95 }, // 青緑
  上質: { colors: ["255, 228, 156", "246, 198, 132", "204, 164, 168"], k: 1.0 }, // あたたかい金
  希少: { colors: ["216, 170, 255", "184, 140, 250", "140, 120, 232"], k: 1.1 }, // すみれ色
  激レア: { colors: ["255, 210, 96", "255, 168, 84", "236, 128, 124"], k: 1.16 }, // 濃い金〜橙
  幻: { colors: ["255, 246, 255", "255, 160, 228", "110, 220, 255"], k: 1.22 }, // 白 → 桃色 → 水色（色が移り変わる）
};
const VEIL_DEFAULT = VEILS["素朴"];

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
  /** 段が替わるたびに呼ばれる（重い演出の間、裏の WebGL を手放すのに使う。WritePage.tsx） */
  onPhase?: (phase: ResultPhase) => void;
  /**
   * この画面の小包が描けて、見せた時（同じ描画の中で呼ぶ）。夜の机の上に置いておいた小包を、ここで外す（WritePage.tsx）。
   */
  onShown?: () => void;
};

/** 小包の絵（紐・封蝋・包み紙）。見せる前に、描ける状態にしておく */
const PARCEL_IMAGES = ["/pic/parcel-twine.png", "/pic/parcel-seal.png", "/pic/parcel-wrap.png"];
/** 絵が描ける状態になってから、薄く置いたまま画面に描かせるコマ数 */
const PARCEL_PREP_FRAMES = 3;

/**
 * 靴下が出きってから、靴下を描き直させるまでの間（ミリ秒）。
 * スマホでは、光が広がる重い所で、靴下を描いた中身が捨てられ、白い枠のまま戻らないことがある。
 * 動きが終わって落ち着いたら、靴下を別の層から外して描き直させる（index.css の .result-items__sock.is-settled）。
 * 裏の WebGL を作り直す（WritePage の DESK_RESTORE_MS）より後にする。
 */
const SOCK_SETTLE_MS = 1200;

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
export function ResultPage({ result, drawingImage, onAgain, onLeft, autoOpen = false, onPhase, onShown }: Props) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [settled, setSettled] = useState(false);

  /*
   * 夜の机の上の小包から、この画面の小包へ引き継ぐ所。出した直後は、この画面の小包を見えないほど薄く置いて（.is-prep）、
   * 紐と封蝋を描かせ、描けてから見せて、机の上の小包を外す。
   * すぐに入れ替えると、iPad などでは、紐（SVG）と封蝋が 1 コマ遅れて描かれ、包み紙だけの小包が一瞬見える（かくっとなる）。
   */
  const [shown, setShown] = useState(false);
  useEffect(() => {
    let alive = true;
    const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    void Promise.all(PARCEL_IMAGES.map((src) => preloadImage(src)))
      .then(async () => {
        for (let i = 0; i < PARCEL_PREP_FRAMES; i++) await nextFrame();
      })
      .then(() => {
        if (alive) setShown(true);
      });
    return () => {
      alive = false;
    };
  }, []);
  useLayoutEffect(() => {
    if (shown) onShown?.();
    // 見せた時の 1 回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);

  useEffect(() => {
    onPhase?.(phase);
    if (phase !== "done") return;
    const id = setTimeout(() => setSettled(true), SOCK_SETTLE_MS);
    return () => clearTimeout(id);
    // onPhase は呼ぶ側で作り直されることがあるので、段が替わった時だけ呼ぶ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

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

  const veil = VEILS[result.sock.rarity] ?? VEIL_DEFAULT;
  const veilStyle = {
    "--veil-a": veil.colors[0],
    "--veil-b": veil.colors[1],
    "--veil-c": veil.colors[2],
    "--veil-k": veil.k,
  } as CSSProperties;
  const opened = phase === "revealing" || phase === "done";
  // 手紙の文。仮の文か、届いた文か（切り替えは resultMessage.ts）。長い文は字を少し小さくする
  const message = letterMessage(result);
  const longMessage = isLongMessage(message);

  return (
    <div className={`result-scene result-scene--${phase}${leaving !== null ? " is-leaving" : ""}${shown ? "" : " is-prep"}`}>
      {/* 小包。包み紙（左右の半分）・紐・封蝋を別々に置いて、段ごとに動かす */}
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
            {/* 包み紙。中央の合わせ目で左右に分けてある（上に重なっている右側が、少し浮く） */}
            <span className="parcel-half parcel-half--l" aria-hidden="true" />
            <span className="parcel-half parcel-half--r" aria-hidden="true" />
            {/*
              紐。1 本につながった紐として、引かれた端から順にほどけていく。
              紐の絵（parcel-twine.png）を、紐の道すじに沿った線（mask）ごしに見せている。道すじは、紐の反対の端から、
              左の端 → 左の輪 → 下の腕 →（裏を回って）上の腕 → 左の腕 →（裏を回って）右の腕 → 右上の輪 → 右下へ垂れた端、
              と 1 本につながっている（見えている所は、裏を回る所で 3 本の線に分かれる）。引かれると、道すじの先頭（反対の端）が、この順に引かれた端へ向かって進み、
              通りすぎた所の紐が見えなくなる（index.css の「ほどく」）。
              引かれた端の先は、右下の画面の外まで続く線（parcel-strand）として出ていく。
            */}
            <svg className="parcel-twine" viewBox="0 0 640 960" aria-hidden="true">
              <defs>
                <mask id="parcel-twine-mask" maskUnits="userSpaceOnUse" x="-40" y="-40" width="720" height="1040">
                  {/* 道すじは、紙の裏を回る所で 3 本に分かれている（a → b → c の順に、続けてほどける） */}
                  <path className="parcel-route parcel-route--a" pathLength={100} d="M77,319 L141,360 L211,398 L269,420 L327,426 L262,446 L211,475 L160,470 L138,437 L160,409 L218,405 L269,418 L327,426 L327,960" />
                  <path className="parcel-route parcel-route--b" pathLength={100} d="M327,0 L327,426 L67,429" />
                  <path className="parcel-route parcel-route--c" pathLength={100} d="M589,429 L327,426 L384,408 L422,365 L461,322 L493,336 L499,379 L461,408 L397,422 L327,426 L390,449 L435,499 L474,557 L493,629" />
                </mask>
                {/* 縒りの模様（斜めの明暗） */}
                <pattern id="parcel-twine-pattern" width="6" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(52)">
                  <rect width="9" height="9" fill="#cfcbdc" />
                  <rect width="2.6" height="9" fill="#b3aec4" />
                </pattern>
              </defs>
              <image href="/pic/parcel-twine.png" width="640" height="960" mask="url(#parcel-twine-mask)" />
              <g className="parcel-strand">
                <path className="parcel-strand__shadow" pathLength={100} d="M493,629 C520,720 900,1200 1700,1900" />
                <path className="parcel-strand__edge" pathLength={100} d="M493,629 C520,720 900,1200 1700,1900" />
                <path className="parcel-strand__cord" pathLength={100} d="M493,629 C520,720 900,1200 1700,1900" />
              </g>
            </svg>
            <img className="parcel-seal" src="/pic/parcel-seal.png" alt="" aria-hidden="true" />
          </button>
          <p className="result-hint" aria-hidden={phase !== "idle"}>
            ― タップしてひらく ―
          </p>
        </div>
      )}

      {/*
        小包のあった所から、画面全体へ広がる光。包みは、この光の中へぼやけて溶け、
        光が引いていくと、靴下と手紙がそこに現れている（小包の箱を光らせるのではなく、場面ごと光で切り替える）。
        光の色と濃さは、届いた靴下のレア度で変わる（上の VEILS）。
      */}
      <div className="result-veil" aria-hidden="true" style={veilStyle} />

      {/*
        靴下と手紙は、小包が置かれた時から、見えないほど薄くして置いておく（開くまでは index.css で薄くし、触れなくする）。
        光が広がる重い所で初めて描くと、スマホでは描けずに白い枠になることがあるので、落ち着いている間に先に描いておく。
      */}
      <div className="result-items" aria-hidden={!opened}>
        <img
          className={`result-items__sock${settled ? " is-settled" : ""}`}
          src={result.sock.image}
          alt={result.sock.name}
        />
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
