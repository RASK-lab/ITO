import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Brush } from "../brushes";
import { saveDrawing } from "../api/drawings";
import type { SavedDrawing } from "../api/drawings";
import { FlyAway } from "../components/FlyAway";
import { SendAnimation } from "../components/SendAnimation";
import { getDeskAmbient, getWindowAmbient, showDeskParcel } from "../components/flyStage";
import { drawNightWindow, isDeskNight, preloadNight, returnDeskToDay, setDeskNight } from "../components/nightFlow";
import { WritingCanvas } from "../components/WritingCanvas";
import type { WritingCanvasHandle } from "../components/WritingCanvas";
import { addOwnedSock } from "../ownedSocks";
import { preloadImage } from "../preloadImages";
import { displayUserName } from "../userName";
import { ResultPage } from "./ResultPage";
import type { ResultPhase } from "./ResultPage";
import { WaitingPage } from "./WaitingPage";
import "./SkipControl.css";
import "./WriteFooter.css";
import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile";

/** 書ける量の上限に達している間、結果の表示がないときに出す案内 */
const FULL_MESSAGE =
  "これ以上は書けません。「1つ戻る」か「消去」で減らしてください。";

/** 夜の机から昼の机へ戻る長さ（ミリ秒。確定値）。index.css の、紙が現れる長さと合わせる */
const TO_DAY_MS = 2000;
/**
 * 靴下が出きってから、手放した机のそよ風（WebGL）を作り直すまでの間（ミリ秒）。
 * ResultPage の SOCK_SETTLE_MS（靴下を描き直させる）より前にする。
 */
const DESK_RESTORE_MS = 300;

/** スキップの暗転: 暗くなりきるまで・暗いまま置く間（ミリ秒）。SkipControl.css の .skip-veil と合わせる */
const SKIP_VEIL_IN_MS = 320;
const SKIP_VEIL_HOLD_MS = 180;

/** 記録の結果（届いたくつした・文か、失敗の理由） */
type Saved =
  | { ok: true; value: SavedDrawing }
  | { ok: false; reason: unknown };

/** 「もう一度」で紙が広がりきってから、書く画面の中身が現れるのにかける時間（ミリ秒）。index.css の paper-fresh と合わせる */
const FRESH_MS = 800;

/**
 * 「と」を書く画面。「確定」のあとの待機中の画面と結果の画面も、この中で切り替える
 * （アドレスは変えない）。
 */
type Props = {
  onCollection: () => void;
  /** 最初の画面（ホーム）へ戻る */
  onHome: () => void;
  /** これから書く線のブラシ */
  brush: Brush;
  /** ブラシ選びを開く */
  onBrush: () => void;
};

export function WritePage({ onCollection, onHome, brush, onBrush }: Props) {
  const canvasRef = useRef<WritingCanvasHandle>(null);
  const turnstileRef = useRef<TurnstileInstance>(null);
  /** Turnstile のトークン。1 回きり、5 分で切れる。無いあいだは確定を押せない */
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [strokeCount, setStrokeCount] = useState(0);
  const [full, setFull] = useState(false);
  /** 「確定」を押してから、結果か失敗が決まるまで true。その間は待機中の画面を出す。 */
  const [sending, setSending] = useState(false);
  /** 届いた結果と、そのとき書いた「と」の画像。あれば結果の画面を出す。 */
  const [result, setResult] = useState<{
    saved: SavedDrawing;
    drawingImage: string;
    /** 演出をスキップしたとき、結果がもう届いていたら true（小包を、押されるのを待たずに開けはじめる） */
    autoOpen: boolean;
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
  const [savingPromise, setSavingPromise] = useState<Promise<{ ok: boolean }>>(() =>
    Promise.resolve({ ok: false }),
  );
  /** 机の上の紙を消しておく間 true（夜の机に結果を出している間）。false に戻すと、紙がじわっと現れる */
  const [paperAway, setPaperAway] = useState(false);
  /** 演出を飛ばしたとき（「動きを減らす」設定）だけ、記録を待つ間、待機中の画面を出す */
  const [waiting, setWaiting] = useState(false);
  /** 右上の「スキップ」が押されたか（押したら、ボタンを消す） */
  const [skipped, setSkipped] = useState(false);
  /** スキップの暗転をかけている間 true */
  const [veil, setVeil] = useState(false);
  /** 記録の結果。届くまでは null（スキップしたときに、もう届いているかを見る） */
  const savedRef = useRef<Saved | null>(null);
  /** スキップしたとき、結果がもう届いていたか（結果の画面で、小包を自動で開ける） */
  const autoOpenRef = useRef(false);

  /**
   * 結果の「もう一度」を押してから、結果の画面が去りきるまで true。
   * その間、紙の入れ物と書く画面の中身は見せるが、紙の地は描かない（index.css の body.paper-ghost）。
   * 紙の地の役は、広がってくる結果の手紙のカードが受け持つ。書く画面のボタンは、押せないようにしておく。
   */
  const [leaving, setLeaving] = useState(false);

  // 紙を消す・現すのは CSS（index.css の body.paper-away / body.paper-ghost）。紙は LetterStage の物なので、body に印を付ける
  useEffect(() => {
    document.body.classList.toggle("paper-away", paperAway);
    return () => document.body.classList.remove("paper-away");
  }, [paperAway]);
  useEffect(() => {
    document.body.classList.toggle("paper-ghost", leaving);
    return () => document.body.classList.remove("paper-ghost");
  }, [leaving]);
  /** 手紙が紙の大きさに広がりきってから、書く画面の中身がじわっと現れる間 true（index.css の body.paper-fresh） */
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    if (!fresh) return;
    document.body.classList.add("paper-fresh");
    const id = setTimeout(() => setFresh(false), FRESH_MS);
    return () => {
      clearTimeout(id);
      document.body.classList.remove("paper-fresh");
    };
  }, [fresh]);

  // 夜の机の上に置いておいた小包は、結果の画面の小包が描けて見えた時に外す（ResultPage の onShown。同じ位置・同じ見た目で引き継ぐ）。
  // 見えたのと同じ描画で外すので、小包が消える・二重に見える、が起きない
  const hasResult = result !== null;
  // 結果の画面を出している間は、机のそよ風を止める（夜の机の絵のまま、そっと止まる）。
  // 動かし続けると、スマホ・iPad では、光が広がって靴下が出る瞬間に GPU が足りなくなり、靴下が真っ白な枠になるため。
  // 結果の画面を外したら、また動かす（昼へ戻る間の絵は、止まっていても nightFlow.ts が描く）
  //
  // 止めるだけでは、GPU に載せた絵（そよ風 1 つで約 40MB）は残る。スマホでは、それで足りなくなり、靴下が白い枠のまま戻らない。
  // そこで、結果の画面の間は WebGL ごと手放す（desk_ambient.js の release）。
  //   窓のそよ風: 結果の画面では映らないので、出た時に手放し、結果の画面を外したら作り直す
  //   机のそよ風: 小包を開けはじめた時に手放し（止まった写しを重ねるので、見た目は変わらない）、靴下が出きったら作り直す
  //              （「もう一度」で昼へ戻る動きは、机のそよ風で描くので、それまでに戻しておく。handleResultPhase）
  const deskRestoreRef = useRef(0);
  useEffect(() => {
    if (!hasResult) return;
    getDeskAmbient()?.stop();
    getWindowAmbient()?.release({ still: false });
    return () => {
      window.clearTimeout(deskRestoreRef.current);
      void getDeskAmbient()?.restore();
      void getWindowAmbient()?.restore();
      getDeskAmbient()?.start();
    };
  }, [hasResult]);
  function handleResultPhase(phase: ResultPhase) {
    if (phase === "untying") {
      getDeskAmbient()?.release();
    } else if (phase === "done") {
      window.clearTimeout(deskRestoreRef.current);
      deskRestoreRef.current = window.setTimeout(() => void getDeskAmbient()?.restore(), DESK_RESTORE_MS);
    }
  }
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
    const token = turnstileToken;
    if (!drawing || !token) return;
    // トークンは 1 回きりなので、送る前に手放して、次の確定のために取り直す
    setTurnstileToken(null);
    turnstileRef.current?.reset();
    setMessage("");
    setSending(true);
    setSkipped(false);
    savedRef.current = null;
    autoOpenRef.current = false;
    // 手紙を畳んで封筒に入れ、窓から飛ばし、窓の外が夜になって、夜の机へ戻るまでの演出を出す。
    // 記録は、その裏で同時に進める。まだ終わっていなければ、夜を眺めている間に待つ（FlyAway）。
    const animationDone = new Promise<void>((resolve) => {
      animationDoneRef.current = resolve;
    });
    setAnimationImage(drawing.image);
    const saving: Promise<Saved> = saveDrawing(drawing, displayUserName(), token).then(
      (value) => ({ ok: true as const, value }),
      (reason: unknown) => ({ ok: false as const, reason }),
    );
    void saving.then((value) => {
      savedRef.current = value;
      // 届いた靴下の絵を、出す前に読んで描ける状態にしておく（まだ夜の窓を見ている間。出るのは小包を開けたあと）
      if (value.ok) void preloadImage(value.value.sock.image, true);
    });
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
      setResult({ saved: saved.value, drawingImage: drawing.image, autoOpen: autoOpenRef.current });
    } else {
      // 書く画面に戻す。書いた線は残っている。夜の机から昼へ戻りながら、紙が現れる。小包は置かない
      showDeskParcel(false);
      console.error(saved.reason);
      setMessage("記録できませんでした。もう一度「確定」を押してください。");
      backToDay();
    }
    setSending(false);
  }

  /**
   * 右上の「スキップ」。演出（手紙を封筒に入れる → 窓から飛ばす → 夜になる → 机へ戻る）を飛ばして、夜の机へ切り替える。
   * 切り替えは、一瞬の暗転の間に行う。
   *   - 結果がもう届いていれば: 結果の画面を出し、小包を、タップされたのと同じように開けはじめる
   *   - まだ届いていなければ: 夜の机の上に小包を置いて待つ。届いたら結果の画面（小包を押して開ける）に替わる
   *   - 記録に失敗していたら（まだ分からず、あとで失敗した場合も）: いつもと同じく、書く画面へ戻る
   */
  function handleSkip() {
    if (skipped || animationImage === null) return;
    setSkipped(true);
    setVeil(true);
    window.setTimeout(async () => {
      // 夜の絵は書く画面にいる間に読んである。まだなら、読み終えてから夜にする（夜にならないと、待機中の画面になるため）
      await preloadNight().catch(() => undefined);
      setDeskNight();
      drawNightWindow(1);
      const saved = savedRef.current;
      autoOpenRef.current = saved?.ok === true;
      // まだ届いていなければ、夜の机の上に小包を置いて待つ（届いたら、結果の画面の小包が引き継ぐ）
      if (saved === null) showDeskParcel(true);
      // 演出を外す（机の視点・閉じた窓に戻る）。机の上の紙は消しておく
      setPaperAway(true);
      setAnimationImage(null);
      setFlying(false);
      animationDoneRef.current?.();
      window.setTimeout(() => setVeil(false), SKIP_VEIL_HOLD_MS);
    }, SKIP_VEIL_IN_MS);
  }

  /** 机の上で、夜から昼へじわっと戻りながら、紙を現す（夜でなければ、紙が現れるだけ） */
  function backToDay() {
    void returnDeskToDay(TO_DAY_MS);
    // 紙を消した状態を 1 コマ描かせてから、現しはじめる
    requestAnimationFrame(() => requestAnimationFrame(() => setPaperAway(false)));
  }

  /**
   * 結果の「もう一度」を押した瞬間。枠を空にして、机を夜から昼へ戻しはじめる。
   * 結果の画面は、まだ外さない（靴下が消え、手紙のカードが紙の大きさまで広がる動きを、結果の画面が自分で進める）。
   * その間、書く画面の中身は、紙の地なしで現れる（body.paper-ghost）。
   */
  function handleAgain() {
    if (leaving) return;
    canvasRef.current?.clear();
    void returnDeskToDay(TO_DAY_MS);
    setLeaving(true);
  }

  /**
   * 結果の画面が去りきった時（カードが紙の大きさに広がりきった時）。結果を外し、本物の紙を出す。
   * 紙は、カードと同じ位置・同じ見た目で、その場に現れる（ここではフェードさせない）。
   * 「動きを減らす」設定では、handleAgain のすぐあとに呼ばれる。先にこちらが呼ばれても崩れないよう、同じ始末をしておく。
   */
  function handleLeft() {
    if (!leaving) {
      canvasRef.current?.clear();
      void returnDeskToDay(TO_DAY_MS);
    }
    // 広がりきってから、書く画面の中身を現す
    if (leaving) setFresh(true);
    setLeaving(false);
    setPaperAway(false);
    setResult(null);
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
        disabled={sending || leaving}
        onChange={handleCanvasChange}
        brush={brush}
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

      {/* 確定の前に人間かを確かめる（Cloudflare Turnstile）。ふだんは見えず、確かめが要るときだけ枠が出る */}
      <Turnstile
        ref={turnstileRef}
        siteKey={import.meta.env.VITE_TURNSTILE_SITE_KEY}
        options={{ appearance: "interaction-only" }}
        onSuccess={setTurnstileToken}
        onExpire={() => setTurnstileToken(null)}
        onError={() => setTurnstileToken(null)}
      />

      {/* 左半分にブラシ、右半分に確定 */}
      <div className="write-actions">
        <button type="button" onClick={onBrush} disabled={sending || leaving} className="write-brush">
          ブラシ
          <span className="write-brush__name">{brush.name}</span>
        </button>
        <button
          type="button"
          onClick={handleConfirm}
          disabled={empty || sending || leaving || !turnstileToken}
          className="start-form__btn write-confirm"
        >
          確定
        </button>
      </div>

      <p className="message" role="status">
        {message || (full ? FULL_MESSAGE : "")}
      </p>

      {/* いちばん下の行。左にホームへ戻る、右に靴下図鑑（見た目は WriteFooter.css） */}
      <div className="write-foot">
        <button
          type="button"
          onClick={onHome}
          disabled={sending || leaving}
          className="write-foot__btn write-foot__btn--home"
        >
          <span className="write-foot__mark" aria-hidden="true">‹</span>
          ホームへ戻る
        </button>
        <button
          type="button"
          onClick={onCollection}
          disabled={leaving}
          className="write-foot__btn write-foot__btn--zukan"
        >
          靴下図鑑を見る
        </button>
      </div>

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
            onLeft={handleLeft}
            autoOpen={result.autoOpen}
            onPhase={handleResultPhase}
            onShown={() => showDeskParcel(false)}
          />
        ) : (
          waiting && <WaitingPage />
        ),
        document.body,
      )}

      {/*
        右上の「スキップ」と、スキップの暗転。演出を出している間だけボタンを出す（「動きを減らす」設定では、演出がすぐ終わるので出さない）。
        暗転は、明けていく間も見せるため、いつも置いておく（ふだんは透明で、押せない）。
      */}
      {createPortal(
        <>
          {animationImage !== null && !skipped && !reducedMotion() && (
            <button type="button" className="skip-btn" onClick={handleSkip}>
              スキップ
              <span className="skip-btn__mark" aria-hidden="true">›</span>
            </button>
          )}
          <div className={`skip-veil${veil ? " is-on" : ""}`} aria-hidden="true" />
        </>,
        document.body,
      )}
    </>
  );
}

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
