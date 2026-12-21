// 手が空くのを待つ（読み込みが終わっていれば idle、終わっていなければ load の後の idle）。戻り値で取り消す。
// 以前の AtelierIsland.tsx にあったもの（three・glb の読み込みで最初の描画を遅らせない）。
export function whenIdle(run: () => void): () => void {
  const idle = window as Window & {
    requestIdleCallback?: Window["requestIdleCallback"];
    cancelIdleCallback?: Window["cancelIdleCallback"];
  };
  let cancelled = false;
  let id: number | undefined;
  const fire = () => {
    if (cancelled) return;
    if (idle.requestIdleCallback)
      id = idle.requestIdleCallback(run, { timeout: 4000 });
    else id = window.setTimeout(run, 200);
  };
  if (document.readyState === "complete") fire();
  else window.addEventListener("load", fire, { once: true });
  return () => {
    cancelled = true;
    window.removeEventListener("load", fire);
    if (id !== undefined) (idle.cancelIdleCallback ?? window.clearTimeout)(id);
  };
}
