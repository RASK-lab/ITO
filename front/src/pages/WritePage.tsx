import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { saveDrawing } from "../api/drawings";
import type { SavedDrawing } from "../api/drawings";
import { FlyAway } from "../components/FlyAway";
import { SendAnimation } from "../components/SendAnimation";
import { isDeskNight, returnDeskToDay } from "../components/nightFlow";
import { WritingCanvas } from "../components/WritingCanvas";
import type { WritingCanvasHandle } from "../components/WritingCanvas";
import { addOwnedSock } from "../ownedSocks";
import { displayUserName } from "../userName";
import { ResultPage } from "./ResultPage";
import { WaitingPage } from "./WaitingPage";

/** 書ける量の上限に達している間、結果の表示がないときに出す案内 */
const FULL_MESSAGE =
  "これ以上は書けません。「1つ戻る」か「消去」で減らしてください。";

/** 夜の机から昼の机へ戻る長さ（ミリ秒。確定値）。index.css の、紙が現れる長さと合わせる */
const TO_DAY_MS = 2000;

/**
 * 「と」を書く画面。「確定」のあとの待機中の画面と結果の画面も、この中で切り替える
 * （アドレスは変えない）。
 */
type Props = {
  onCollection: () => void;
};

export function WritePage({ onCollection }: Props) {
  const canvasRef = useRef<WritingCanvasHandle>(null);
  const [strokeCount, setStrokeCount] = useState(0);
  const [full, setFull] = useState(false);
  /** 「確定」を押してから、結果か失敗が決まるまで true。その間は待機中の画面を出す。 */
  const [sending, setSending] = useState(false);
  /** 届いた結果と、そのとき書いた「と」の画像。あれば結果の画面を出す。 */
  const [result, setResult] = useState<{
    saved: SavedDrawing;
    drawingImage: string;
  } | null>(null);
  const [message, setMessage] = useState("");
  /** 演出（手紙を畳んで封筒に入れる）に使う「と」の画像。演出を出している間だけ入る。 */
  const [animationImage, setAnimationImage] = useState<string | null>(null);
  /**
   * 封をし終わって、封筒を窓から飛ばす演出（FlyAway）を出している間 true。
   * SendAnimation は外さずに残す（FlyAway が、その封筒をそのまま動かすため）。
   */
  const [flying, setFlying] = useState(false);
  /** 記録の結果が決まったら解決する物。FlyAway が、夜を眺めている間これを待つ */
  const [savingPromise, setSavingPromise] = useState<Promise<unknown>>(() => Promise.resolve());
  /** 机の上の紙を消しておく間 true（夜の机に結果を出している間）。false に戻すと、紙がじわっと現れる */
  const [paperAway, setPaperAway] = useState(false);
  /** 演出を飛ばしたとき（「動きを減らす」設定）だけ、記録を待つ間、待機中の画面を出す */
  const [waiting, setWaiting] = useState(false);

  // 紙を消す・現すのは CSS（index.css の body.paper-away）。紙は LetterStage の物なので、body に印を付ける
  useEffect(() => {
    document.body.classList.toggle("paper-away", paperAway);
    return () => document.body.classList.remove("paper-away");
  }, [paperAway]);
  /** 演出が終わったことを handleConfirm に知らせる */
  const animationDoneRef = useRef<(() => void) | null>(null);

  const empty = strokeCount === 0;

  function handleCanvasChange(count: number, isFull: boolean) {
    setStrokeCount(count);
    setFull(isFull);
    setMessage("");
  }

  async function handleConfirm() {
    const drawing = canvasRef.current?.exportDrawing();
    if (!drawing) return;
    setMessage("");
    setSending(true);
    // 手紙を畳んで封筒に入れ、窓から飛ばし、窓の外が夜になって、夜の机へ戻るまでの演出を出す。
    // 記録は、その裏で同時に進める。まだ終わっていなければ、夜を眺めている間に待つ（FlyAway）。
    const animationDone = new Promise<void>((resolve) => {
      animationDoneRef.current = resolve;
    });
    setAnimationImage(drawing.image);
    const saving = saveDrawing(drawing, displayUserName()).then(
      (value) => ({ ok: true as const, value }),
      (reason: unknown) => ({ ok: false as const, reason }),
    );
    setSavingPromise(saving);
    await animationDone;
    // 演出が終わった。ふつうは、ここで記録も終わっていて、机は夜になっている。
    // 演出を飛ばしたとき（「動きを減らす」設定）は、机は昼のままで、記録がまだなら待機中の画面を出して待つ。
    if (!isDeskNight()) {
      setAnimationImage(null);
      setFlying(false);
      setWaiting(true);
    }
    const saved = await saving;
    // 演出を外すと、机の視点・閉じた窓に戻る（机の夜は残る）。同時に、紙を消して結果を出す。
    setAnimationImage(null);
    setFlying(false);
    setWaiting(false);
    setPaperAway(true);
    if (saved.ok) {
      addOwnedSock(saved.value.sock.id);
      setResult({ saved: saved.value, drawingImage: drawing.image });
    } else {
      // 書く画面に戻す。書いた線は残っている。夜の机から昼へ戻りながら、紙が現れる。
      console.error(saved.reason);
      setMessage("記録できませんでした。もう一度「確定」を押してください。");
      backToDay();
    }
    setSending(false);
  }

  /** 机の上で、夜から昼へじわっと戻りながら、紙を現す（夜でなければ、紙が現れるだけ） */
  function backToDay() {
    void returnDeskToDay(TO_DAY_MS);
    // 紙を消した状態を 1 コマ描かせてから、現しはじめる
    requestAnimationFrame(() => requestAnimationFrame(() => setPaperAway(false)));
  }

  /** 結果の「もう一度」。枠を空にして、書く画面に戻す。 */
  function handleAgain() {
    canvasRef.current?.clear();
    setResult(null);
    backToDay();
  }

  return (
    <>
      {/*
        紙の上に出す中身（机の背景と紙は LetterStage が持つ）。
        待機中の画面と結果の画面を出している間も、ここは外さない。
        外すと、枠が覚えている線が消え、失敗して戻ったときに書き直しになるため。
        その間は、CSS が紙ごと（結果）・机の場面ごと（待機中）隠す（index.css の「待機中と結果」の所）。
      */}
      {animationImage !== null && (
        <SendAnimation
          drawingImage={animationImage}
          onDone={() => setFlying(true)}
        />
      )}
      {animationImage !== null && flying && (
        <FlyAway until={savingPromise} onDone={() => animationDoneRef.current?.()} />
      )}

      <WritingCanvas
        ref={canvasRef}
        disabled={sending}
        onChange={handleCanvasChange}
      />

      <p className="write-guide">あなたらしい「と」を書いてください</p>

      <div className="write-sub">
        <button
          type="button"
          onClick={() => canvasRef.current?.clear()}
          disabled={empty || sending}
        >
          消去
        </button>
        <button
          type="button"
          onClick={() => canvasRef.current?.undo()}
          disabled={empty || sending}
        >
          1つ戻る
        </button>
      </div>

      <button
        type="button"
        onClick={handleConfirm}
        disabled={empty || sending}
        className="start-form__btn write-confirm"
      >
        確定
      </button>

      <p className="message" role="status">
        {message || (full ? FULL_MESSAGE : "")}
      </p>

      <button type="button" onClick={onCollection} className="collection-link">
        靴下図鑑を見る
      </button>

      {/*
        結果は、机の場面の上に重ねて出す（夜の机が後ろに見える）。待機中の画面は、演出を飛ばしたときだけ、
        いままでどおり画面全体に出す。
        紙の中に置くと紙の影（filter）の内側に閉じ込められるので、どちらも body の直下に出す。
      */}
      {createPortal(
        result !== null ? (
          <ResultPage
            result={result.saved}
            drawingImage={result.drawingImage}
            onAgain={handleAgain}
          />
        ) : (
          waiting && <WaitingPage />
        ),
        document.body,
      )}
    </>
  );
}
