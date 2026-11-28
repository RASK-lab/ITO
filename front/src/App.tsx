import { useEffect, useRef, useState } from "react";
import { LetterStage } from "./pages/LetterStage";
import { loadUserName, saveUserName } from "./userName";

/** 書く画面のアドレス（例: http://localhost:5173/#write）。最初の画面は # なし。 */
const WRITE_HASH = "#write";
const COLLECTION_HASH = "#collection";

type Screen = "start" | "write" | "collection";

/**
 * いまのアドレスから、出す画面を決める。
 * 書く画面を出すのは、最初の画面で「手紙を書く」を押したことがあるときだけ。
 * それ以外のアドレスは、最初の画面のアドレス（# なし）に直す。
 */
function screenFromAddress(): Screen {
  if (window.location.hash === WRITE_HASH && loadUserName() !== null) {
    return "write";
  }
  if (window.location.hash === COLLECTION_HASH) {
    return "collection";
  }
  if (window.location.hash !== "") {
    window.history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search,
    );
  }
  return "start";
}

function App() {
  const [screen, setScreen] = useState(screenFromAddress);
  /** 靴下図鑑を、どの画面から開いたか（戻る先） */
  const collectionFrom = useRef<Screen>("start");

  // ブラウザの「戻る」「進む」や、アドレスの書き換えに合わせる
  useEffect(() => {
    const update = () => setScreen(screenFromAddress());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);

  function handleStart(name: string) {
    saveUserName(name);
    // 履歴を 1 つ進める。書く画面でブラウザの「戻る」を押すと、最初の画面に戻る。
    window.location.hash = WRITE_HASH;
  }

  // 開発中だけの近道。書く画面から、最初の画面に戻る。
  function handleBack() {
    window.history.pushState(
      null,
      "",
      window.location.pathname + window.location.search,
    );
    setScreen("start");
  }

  // 靴下図鑑を開く。どの画面から開いたかを覚えておき、戻るときにそこへ帰す。
  function handleCollection() {
    if (screen !== "collection") collectionFrom.current = screen;
    window.location.hash = COLLECTION_HASH;
  }

  function handleCollectionBack() {
    if (collectionFrom.current === "write" && loadUserName() !== null) {
      window.location.hash = WRITE_HASH;
    } else {
      handleBack();
    }
  }

  // 最初の画面・書く画面・靴下図鑑は、同じ机・同じ紙の上で中身だけを入れ替える。
  // 部品を付け替えないので、切り替えのフェードが効き、書いた線も残る。
  return (
    <>
      <LetterStage
        screen={screen}
        onStart={handleStart}
        onCollection={handleCollection}
        onCollectionBack={handleCollectionBack}
      />
      {/* 開発中だけの近道。画面の左上に重ねて置く。ほかの部品の位置は動かさない。 */}
      {screen === "write" && (
        <button
          type="button"
          onClick={handleBack}
          style={{ position: "fixed", top: "1rem", left: "1rem", zIndex: 20, font: "inherit" }}
        >
          戻る
        </button>
      )}
    </>
  );
}

export default App;
