import { useEffect, useState } from "react";
import { StartPage } from "./pages/StartPage";
import { WritePage } from "./pages/WritePage";
import { CollectionPage } from "./pages/CollectionPage";
import { ResultPage } from "./pages/ResultPage";
import { loadUserName, saveUserName } from "./userName";

/** 書く画面のアドレス（例: http://localhost:5173/#write）。最初の画面は # なし。 */
const WRITE_HASH = "#write";
const COLLECTION_HASH = "#collection";
const RESULT_DEMO_HASH = "#result-demo";

const MOCK_RESULT = {
  id: "demo",
  created_at: new Date().toISOString(),
  sock: {
    id: "apex-01",
    name: "頂点の靴下",
    image: "/socks/apex-01.webp",
    rarity: "レア",
    comment: "あなたの「と」は、頂点を目指す力強さを持っています。",
  },
  message: "あなたの筆跡に、静かな意志の光を感じます。この靴下があなたのもとへ届きますように。",
};

type Screen = "start" | "write" | "collection" | "result-demo";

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
  if (window.location.hash === RESULT_DEMO_HASH) {
    return "result-demo";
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
  // DEV: 結果ページ単体確認用。あとで削除。
  return (
    <ResultPage
      result={MOCK_RESULT}
      drawingImage=""
      onAgain={() => {}}
    />
  );

  const [screen, setScreen] = useState(screenFromAddress);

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

  if (screen === "start") return (
    <StartPage onStart={handleStart} />
  );

  if (screen === "collection") return (
    <CollectionPage onBack={() => { window.location.hash = ""; }} />
  );

  if (screen === "result-demo") return (
    <ResultPage
      result={MOCK_RESULT}
      drawingImage=""
      onAgain={() => { window.location.hash = ""; }}
    />
  );

  return (
    <>
      {/* 画面の左上に重ねて置く。ほかの部品の位置は動かさない。 */}
      <button
        type="button"
        onClick={handleBack}
        style={{ position: "fixed", top: "1rem", left: "1rem", font: "inherit" }}
      >
        戻る
      </button>
      <WritePage onCollection={() => { window.location.hash = COLLECTION_HASH; }} />
    </>
  );
}

export default App;
