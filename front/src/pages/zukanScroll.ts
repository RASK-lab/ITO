/** 紙の中のスクロール（靴下図鑑・ブラシ選び）で使う、ゆっくりめくる動きと位置の印 */
import { useCallback, useEffect, useRef } from "react";
import type { RefObject } from "react";

/** マウスの輪・タッチパッドで進む量を、この倍率に落とす（ゆっくりめくる） */
const WHEEL_SCALE = 0.4;
/** 1 コマで、行き先との差のどれだけを詰めるか（小さいほど、ゆっくり追いつく） */
const WHEEL_EASE = 0.075;

/**
 * 紙の中のスクロールを、ゆっくりにする。マウスの輪・タッチパッドの入力を受け取り、
 * 進む量を減らして、行き先へなめらかに追いつかせる。指でなぞるスクロールとキーは、ブラウザのまま。
 * 返す関数は、その位置へすぐ移す（一覧を絞り込んだとき・頁を開いたときに、先頭へ戻す用）。
 */
export function useSlowWheel(ref: RefObject<HTMLDivElement | null>) {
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
export function useScrollMark(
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
