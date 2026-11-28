import { useState } from "react";
import { loadBrush, saveBrush } from "../brushes";
import type { Brush } from "../brushes";
import { DeskBackground } from "../components/DeskBackground";
import { SEND_ROOT_ID } from "../components/SendAnimation";
import { BrushPage } from "./BrushPage";
import { CollectionPage } from "./CollectionPage";
import { StartPage } from "./StartPage";
import { WritePage } from "./WritePage";

type Props = {
  /** いま出す中身。最初の画面か、書く画面か、靴下図鑑か。 */
  screen: "start" | "write" | "collection";
  onStart: (name: string) => void;
  onCollection: () => void;
  /** 靴下図鑑から、元の画面へ戻る */
  onCollectionBack: () => void;
  /** 書く画面から、最初の画面（ホーム）へ戻る */
  onHome: () => void;
};

/**
 * 机の背景と、その上の 1 枚の紙。最初の画面と書く画面は、この紙の上の中身だけを
 * 入れ替える（背景と紙は動かさない）。「手紙を書く」を押すと、紙の上の文字が消えて、
 * 同じ紙がそのまま「と」を書く面になる。
 *
 * 2 つの中身はどちらも外さずに置いておき、見せる・隠すだけを切り替える。
 * 外すと、枠が覚えている線が消え、フェードもできないため。
 * 背景の絵と動きは DeskBackground が持つ。
 */
export function LetterStage({ screen, onStart, onCollection, onCollectionBack, onHome }: Props) {
  /** これから書く線のブラシ。選んだものは、次に開いたときも残る */
  const [brush, setBrush] = useState<Brush>(loadBrush);
  /** 書く画面の上で、ブラシ選びを開いているか（紙の中身が、ブラシ選びに替わる） */
  const [brushOpen, setBrushOpen] = useState(false);
  // 書く画面を離れたら、ブラシ選びは閉じる（戻ってきたときは、書く画面から）
  const [lastScreen, setLastScreen] = useState(screen);
  if (lastScreen !== screen) {
    setLastScreen(screen);
    setBrushOpen(false);
  }
  const brushOn = brushOpen && screen === "write";
  const writeOn = screen === "write" && !brushOn;

  function pickBrush(next: Brush) {
    saveBrush(next);
    setBrush(next);
    setBrushOpen(false);
  }

  return (
    <div className="start-scene">
      {/*
        机の背景（動く）。書く画面にいる間は、見上げた先の絵と窓も置いて、先に読み込ませておく。
        図鑑を開いている間も外さない（書く画面へ戻ったときに、読み込み直さないように）。
      */}
      <DeskBackground sky={screen !== "start"} />

      <div className="start-center">
        <div className="start-letter">
          <div
            className={`letter-layer${screen === "start" ? " is-on" : ""}`}
            inert={screen !== "start"}
          >
            <StartPage onStart={onStart} />
          </div>
          <div
            className={`letter-layer letter-layer--write${writeOn ? " is-on" : ""}`}
            inert={!writeOn}
          >
            <WritePage onCollection={onCollection} onHome={onHome} brush={brush} onBrush={() => setBrushOpen(true)} />
          </div>
          {/* ブラシ選び。図鑑と同じく、手紙の中身が消えてから浮かぶ（スタイルは CollectionPage.css と BrushPage.css） */}
          <div
            className={`letter-layer letter-layer--zukan letter-layer--brush${brushOn ? " is-on" : ""}`}
            inert={!brushOn}
          >
            <BrushPage
              active={brushOn}
              current={brush}
              onPick={pickBrush}
              onBack={() => setBrushOpen(false)}
            />
          </div>
          {/* 靴下図鑑。同じ紙の上で、手紙の中身が消えてから浮かぶ（スタイルは CollectionPage.css） */}
          <div
            className={`letter-layer letter-layer--zukan${screen === "collection" ? " is-on" : ""}`}
            inert={screen !== "collection"}
          >
            <CollectionPage active={screen === "collection"} onBack={onCollectionBack} />
          </div>
        </div>
      </div>

      {/*
        「確定」のあとの演出を出す場所。紙と同じ位置・同じ大きさの箱（SendAnimation.css）。
        紙には影（filter）が掛かっていて、中の部品を画面の位置で置けないので、紙の中ではなく、ここに出す。
      */}
      <div className="send-stage">
        <div className="send-paper" id={SEND_ROOT_ID} />
      </div>
    </div>
  );
}
