import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { loadOwnedSocks } from "../ownedSocks";
import { displayUserName } from "../userName";
import "./CollectionPage.css";

type Sock = {
  id: string;
  /** レアリティの段（1 = 使い古し 〜 7 = 幻） */
  level: number;
  rarity: string;
  name: string;
  comment: string;
  image: string;
  classification: {
    feature?: string;
    beauty?: number;
    special?: string;
    review?: { reason: string };
  };
};

const ALL = "すべて";
const RARITIES = [ALL, "使い古し", "素朴", "細工", "上質", "希少", "激レア", "幻"];

/** 特別条件の名前（socks-data.json の special は英字の印なので、読める言葉にする） */
const SPECIAL_LABEL: Record<string, string> = {
  not_to: "「と」ではない形",
  one_stroke: "一筆書き",
  reversed_order: "逆の筆順",
  many_taps: "たくさんの点",
  marketplace: "とても丁寧に",
  very_fast: "とても速く",
  very_slow: "とてもゆっくり",
  very_small: "とても小さく",
  very_large: "とても大きく",
  balanced: "つり合いのとれた「と」",
};

/** まだ届いていない靴下の、ひとことの紹介（レアリティの段から） */
const LEVEL_TEASER: Record<number, string> = {
  1: "よく履きこまれた一足。",
  2: "毎日の暮らしになじむ一足。",
  3: "ひと手間かけて編まれた一足。",
  4: "上等な仕立ての一足。",
  5: "めったに出会えない一足。",
  6: "とびきり珍しい一足。",
  7: "幻と呼ばれる一足。",
};

/** 印象のタグを、「と」にかかる言葉にする */
const FEATURE_HINT: Record<string, string> = {
  個性的: "個性のある",
  雑: "勢いまかせの",
  可愛い: "可愛らしい",
  丁寧: "丁寧な",
  かっこいい: "かっこいい",
  繊細: "繊細な",
  達筆: "筆運びの見事な",
  不器用: "ぎこちない",
  暖かい: "あたたかみのある",
  冷たい: "すっと冷ややかな",
};

/** 字の綺麗さ（1〜5）を、書き方の言葉にする */
const BEAUTY_HINT: Record<number, string> = {
  1: "うんと崩して",
  2: "少し崩して",
  3: "ほどほどに整えて",
  4: "きちんと整えて",
  5: "とても美しく整えて",
};

/** 特別条件の靴下の、届き方のヒント（条件そのものの数値は明かさない） */
const SPECIAL_HINT: Record<string, string> = {
  not_to: "「と」らしくない形を書くと、届くかも。",
  one_stroke: "「と」を一筆で書ききると、届くかも。",
  reversed_order: "いつもと逆の筆順で書くと、届くかも。",
  many_taps: "点を何度も何度も重ねると、届くかも。",
  marketplace: "丁寧すぎるほど丁寧に書くと、届くかも。",
  very_fast: "目にもとまらぬ速さで書くと、届くかも。",
  very_slow: "うんと時間をかけて、ゆっくり書くと、届くかも。",
  very_small: "とても小さな「と」を書くと、届くかも。",
  very_large: "枠からはみ出すほど大きく書くと、届くかも。",
  balanced: "どの癖にも寄らない、つり合いのとれた「と」を書くと、届くかも。",
};

/** まだ届いていない靴下の、届き方のヒント。タグ（印象・字の綺麗さ・特別条件）から作る */
function hintOf(sock: Sock): string {
  const { feature, beauty, special } = sock.classification;
  if (special) return SPECIAL_HINT[special] ?? `${SPECIAL_LABEL[special] ?? special}に書くと、届くかも。`;
  const adj = feature ? FEATURE_HINT[feature] ?? `${feature}感じの` : "";
  const how = beauty !== undefined ? BEAUTY_HINT[Math.round(beauty)] ?? "" : "";
  return `${adj}「と」を、${how}書くと、届くかも。`;
}

function stars(beauty: number): string {
  const n = Math.min(5, Math.max(0, Math.round(beauty)));
  return "★".repeat(n) + "☆".repeat(5 - n);
}

/** マウスの輪・タッチパッドで進む量を、この倍率に落とす（ゆっくりめくる） */
const WHEEL_SCALE = 0.4;
/** 1 コマで、行き先との差のどれだけを詰めるか（小さいほど、ゆっくり追いつく） */
const WHEEL_EASE = 0.075;

/**
 * 紙の中のスクロールを、ゆっくりにする。マウスの輪・タッチパッドの入力を受け取り、
 * 進む量を減らして、行き先へなめらかに追いつかせる。指でなぞるスクロールとキーは、ブラウザのまま。
 * 返す関数は、その位置へすぐ移す（一覧を絞り込んだとき・頁を開いたときに、先頭へ戻す用）。
 */
function useSlowWheel(ref: RefObject<HTMLDivElement | null>) {
  const state = useRef({ pos: 0, target: 0, raf: 0 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const st = state.current;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const step = () => {
      const diff = st.target - st.pos;
      if (Math.abs(diff) < 0.4) {
        st.pos = st.target;
        el.scrollTop = st.pos;
        st.raf = 0;
        return;
      }
      st.pos += diff * WHEEL_EASE;
      el.scrollTop = st.pos;
      st.raf = requestAnimationFrame(step);
    };
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return; // 拡大・縮小の操作は、ブラウザに任せる
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? el.clientHeight : 1;
      if (!st.raf) {
        st.pos = el.scrollTop;
        st.target = st.pos;
      }
      const max = el.scrollHeight - el.clientHeight;
      st.target = Math.min(max, Math.max(0, st.target + event.deltaY * unit * WHEEL_SCALE));
      if (!st.raf) st.raf = requestAnimationFrame(step);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      cancelAnimationFrame(st.raf);
      st.raf = 0;
    };
  }, [ref]);

  return useCallback(
    (top: number) => {
      const st = state.current;
      cancelAnimationFrame(st.raf);
      st.raf = 0;
      st.pos = top;
      st.target = top;
      if (ref.current) ref.current.scrollTop = top;
    },
    [ref],
  );
}

/**
 * スクロールの位置を、右の印（糸の上の玉）に写す。位置は CSS の変数 --p（0〜1）で渡す。
 * 中身が収まっていてスクロールできないときは、印を出さない。
 */
function useScrollMark(
  scrollRef: RefObject<HTMLDivElement | null>,
  railRef: RefObject<HTMLDivElement | null>,
) {
  useEffect(() => {
    const el = scrollRef.current;
    const rail = railRef.current;
    if (!el || !rail) return;
    const update = () => {
      const max = el.scrollHeight - el.clientHeight;
      rail.classList.toggle("is-on", max > 4);
      rail.style.setProperty("--p", max > 0 ? String(Math.min(1, Math.max(0, el.scrollTop / max))) : "0");
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    // 中身や紙の大きさが変わったとき（絞り込み、読み込み、画面の大きさ）にも合わせ直す
    const observer = new ResizeObserver(update);
    observer.observe(el);
    const mutations = new MutationObserver(update);
    mutations.observe(el, { childList: true, subtree: true });
    return () => {
      el.removeEventListener("scroll", update);
      observer.disconnect();
      mutations.disconnect();
    };
  }, [scrollRef, railRef]);
}

type Props = {
  /** 紙の上に、いま図鑑を出しているか */
  active: boolean;
  /** 手紙（元の画面）へ戻る */
  onBack: () => void;
};

/**
 * 靴下図鑑。机の上の同じ紙に出す中身（机の背景と紙は LetterStage が持つ）。
 * 紙の中で一覧をスクロールし、靴下を選ぶと、同じ紙の上で 1 足ぶんの頁に替わる。
 * 左上のボタンは、頁からは一覧へ、一覧からは手紙へ戻る。
 */
export function CollectionPage({ active, onBack }: Props) {
  const [socks, setSocks] = useState<Sock[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState(ALL);
  /** 1 足ぶんの頁に出す靴下。閉じても、消えきるまで中身を残す */
  const [detail, setDetail] = useState<Sock | null>(null);
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const listRailRef = useRef<HTMLDivElement>(null);
  const detailRailRef = useRef<HTMLDivElement>(null);
  const jumpList = useSlowWheel(listRef);
  const jumpDetail = useSlowWheel(detailRef);
  useScrollMark(listRef, listRailRef);
  useScrollMark(detailRef, detailRailRef);

  // 図鑑を開き直したら、一覧から始める（前に見ていた 1 足の頁は閉じる）
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    if (active) setOpen(false);
  }

  // 靴下の一覧は、はじめて図鑑を開いたときに読む
  useEffect(() => {
    if (!active || socks !== null) return;
    let alive = true;
    fetch("/socks-data.json")
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then((data: { items: Sock[] }) => {
        if (!alive) return;
        setFailed(false);
        setSocks(data.items);
      })
      .catch((reason: unknown) => {
        console.error(reason);
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [active, socks, attempt]);

  // Esc で 1 つ戻る（頁 → 一覧 → 手紙）
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (open) setOpen(false);
      else onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, open, onBack]);

  function showDetail(sock: Sock) {
    setDetail(sock);
    setOpen(true);
    jumpDetail(0);
  }

  function chooseFilter(rarity: string) {
    setFilter(rarity);
    jumpList(0);
  }

  const shown = socks === null ? [] : filter === ALL ? socks : socks.filter((s) => s.rarity === filter);
  const special = detail?.classification.special;
  // 届いた靴下。開くたびに読み直す（手紙を出して届いた 1 足を、すぐ図鑑に出す）
  const owned = socks === null ? new Set<string>() : loadOwnedSocks(socks.map((s) => s.id));
  const ownedShown = shown.filter((s) => owned.has(s.id)).length;
  const detailOwned = detail !== null && owned.has(detail.id);

  return (
    <>
      <div className="zukan-head">
        <button
          type="button"
          className="zukan-back"
          onClick={open ? () => setOpen(false) : onBack}
        >
          <span aria-hidden="true">←</span>
          {open ? "一覧へ" : "手紙へ戻る"}
        </button>
        <h1 className="zukan-title">
          <span className="zukan-title__owner">{displayUserName()}の</span>
          靴下図鑑
        </h1>
        <p className="zukan-count" aria-live="polite">
          {open && detail ? detail.id : socks === null ? "" : `${ownedShown} / ${shown.length} 足`}
        </p>
      </div>
      <div className="start-letter__divider zukan-rule" />

      <div className="zukan-body">
        {/* 一覧。1 足の頁を見ている間も外さない（スクロールの位置を残す） */}
        <div className={`zukan-pane${open ? "" : " is-on"}`} inert={open}>
          <div className="zukan-tabs">
            {RARITIES.map((rarity) => (
              <button
                key={rarity}
                type="button"
                className={`zukan-tab${filter === rarity ? " is-on" : ""}`}
                aria-pressed={filter === rarity}
                onClick={() => chooseFilter(rarity)}
              >
                {rarity}
              </button>
            ))}
          </div>

          <div className="zukan-view">
            <div className="zukan-scroll" ref={listRef}>
              {socks === null ? (
                failed ? (
                  <p className="zukan-note">
                    図鑑を開けませんでした。
                    <button
                      type="button"
                      className="zukan-retry"
                      onClick={() => {
                        setFailed(false);
                        setAttempt((n) => n + 1);
                      }}
                    >
                      もう一度
                    </button>
                  </p>
                ) : (
                  <p className="zukan-note">頁をめくっています…</p>
                )
              ) : (
                <ul className="zukan-grid">
                  {shown.map((sock) => {
                    const has = owned.has(sock.id);
                    return (
                      <li key={sock.id}>
                        <button
                          type="button"
                          className={`zukan-item${has ? "" : " is-locked"}`}
                          data-level={sock.level}
                          onClick={() => showDetail(sock)}
                        >
                          <img
                            className="zukan-item__img"
                            src={sock.image}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            draggable={false}
                          />
                          <span className="zukan-item__name">{sock.name}</span>
                          {has && <span className="zukan-item__rarity">{sock.rarity}</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <div className="zukan-rail" ref={listRailRef} aria-hidden="true">
              <span className="zukan-bead" />
            </div>
          </div>
        </div>

        {/* 1 足ぶんの頁 */}
        <div className={`zukan-pane${open ? " is-on" : ""}`} inert={!open}>
          <div className="zukan-view">
            <div className="zukan-scroll" ref={detailRef}>
              {detail && !detailOwned && (
                <article className="zukan-detail is-locked" data-level={detail.level}>
                  <img className="zukan-detail__img" src={detail.image} alt="" draggable={false} />
                  <h2 className="zukan-detail__name">{detail.name}</h2>
                  <p className="zukan-stamp zukan-stamp--locked">まだ届いていません</p>
                  <p className="zukan-detail__comment zukan-teaser">{LEVEL_TEASER[detail.level] ?? ""}</p>
                  <div className="zukan-hint">
                    <p className="zukan-hint__label">届くヒント</p>
                    <p className="zukan-hint__text">{hintOf(detail)}</p>
                  </div>
                </article>
              )}
              {detail && detailOwned && (
                <article className="zukan-detail" data-level={detail.level}>
                  <img className="zukan-detail__img" src={detail.image} alt="" />
                  <h2 className="zukan-detail__name">{detail.name}</h2>
                  <p className="zukan-stamp">{detail.rarity}</p>
                  <p className="zukan-detail__comment">{detail.comment}</p>
                  <dl className="zukan-facts">
                    {detail.classification.feature && (
                      <>
                        <dt>印象</dt>
                        <dd>{detail.classification.feature}</dd>
                      </>
                    )}
                    {detail.classification.beauty !== undefined && (
                      <>
                        <dt>字の綺麗さ</dt>
                        <dd className="zukan-stars">{stars(detail.classification.beauty)}</dd>
                      </>
                    )}
                    {special && (
                      <>
                        <dt>届く条件</dt>
                        <dd>{SPECIAL_LABEL[special] ?? special}</dd>
                      </>
                    )}
                  </dl>
                  {detail.classification.review?.reason && (
                    <p className="zukan-reason">{detail.classification.review.reason}</p>
                  )}
                </article>
              )}
            </div>
            <div className="zukan-rail" ref={detailRailRef} aria-hidden="true">
              <span className="zukan-bead" />
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
