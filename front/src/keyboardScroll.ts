/**
 * スマホ・iPad の画面のキーボードが閉じたあと、ずれたまま残る画面の位置を元に戻す。
 *
 * 名前の欄を押すと、iOS はキーボードの上に欄が見えるよう、ページ全体を上へずらす（ページは固定して
 * あっても、ずらす）。キーボードを閉じても、このずれが残ることがあり、そのままだと、画面に見えている位置と、
 * 指やペンが触れたと受け取る位置が食い違う（書く枠で、触れた所よりずっと下に線が出る）。
 * 欄から離れた時と、キーボードが閉じて見える範囲が広がった時に、ずれを 0 に戻す。
 */
function resetScroll() {
  const active = document.activeElement;
  // 文字を入れている最中（キーボードが出ている間）は、iOS のずらしに任せる
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
  if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
}

export function installKeyboardScrollReset() {
  // 欄から離れたあと、キーボードが閉じきるのを待ってから戻す（閉じる途中で戻しても、また ずらされるため）
  document.addEventListener("focusout", () => {
    window.setTimeout(resetScroll, 0);
    window.setTimeout(resetScroll, 350);
  });
  window.visualViewport?.addEventListener("resize", resetScroll);
}
