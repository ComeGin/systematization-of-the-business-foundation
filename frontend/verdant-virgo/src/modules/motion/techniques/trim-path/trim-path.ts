// TrimPath.astro の動き（2026-12-18 の Task 9C。自作）。スクロールの位置から進み具合（progress.ts）を出し、
// 根の CSS 変数 --trim-offset（1 − 進み具合）と節の data-lit に書く。輪が画面に入っている間だけスクロールを聞く（rAF は 1 回の描き直しに 1 つ）。
import { armOnLoad, litCount, scrubProgress } from "./progress";

const REDUCED = "(prefers-reduced-motion: reduce)";

export function mountTrimPath(root: HTMLElement): () => void {
  const nodes = Array.from(root.querySelectorAll<SVGElement>("[data-trim-node]"));
  const media = window.matchMedia(REDUCED);
  const finish = () => {
    root.setAttribute("data-rb-state", "static");
    root.style.removeProperty("--trim-offset");
    nodes.forEach((node) => node.setAttribute("data-lit", ""));
  };

  // a11y: 動きを減らす設定、または画面に見えている輪は、描き終えた形のまま
  if (media.matches || !armOnLoad(root.getBoundingClientRect().top, window.innerHeight)) {
    finish();
    root.setAttribute("data-rb-ready", "");
    return () => undefined;
  }

  let raf = 0;
  const update = () => {
    raf = 0;
    const rect = root.getBoundingClientRect();
    const progress = scrubProgress({ top: rect.top, height: rect.height, viewport: window.innerHeight });
    root.style.setProperty("--trim-offset", (1 - progress).toFixed(4));
    const lit = litCount(progress, nodes.length);
    nodes.forEach((node, i) => node.toggleAttribute("data-lit", i < lit));
  };
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(update);
  };
  let listening = false;
  const listen = (on: boolean) => {
    if (on === listening) return;
    listening = on;
    if (on) {
      window.addEventListener("scroll", schedule, { passive: true });
      window.addEventListener("resize", schedule, { passive: true });
    } else {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    }
  };
  const observer = new IntersectionObserver((entries) => {
    listen(entries.some((entry) => entry.isIntersecting));
    // 出入りの瞬間も 1 回描き直す（速く通り過ぎたときに途中の形で残さない）
    schedule();
  });
  observer.observe(root);
  const onMedia = () => {
    if (!media.matches) return;
    listen(false);
    observer.disconnect();
    finish();
  };
  media.addEventListener("change", onMedia);

  root.setAttribute("data-rb-state", "scrub");
  update();
  root.setAttribute("data-rb-ready", "");

  return () => {
    observer.disconnect();
    listen(false);
    cancelAnimationFrame(raf);
    media.removeEventListener("change", onMedia);
  };
}
