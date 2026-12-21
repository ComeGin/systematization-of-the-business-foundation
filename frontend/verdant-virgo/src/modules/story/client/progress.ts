// ヘッダーの進み具合（今の章の名前と、全体の進み具合の細い線。設計書 §8。2026-12-17 の Task 7）。
// SiteHeader の <script> が onPage の中で呼ぶ。GSAP は使わない（ヘッダーは全ページにあるので、章の無いページに GSAP を読ませない）。
//
// - 章（[data-chapter]）が無いページでは、進み具合（StoryProgress。[data-story-progress]）を hidden のままにする。
// - スクロール（passive）と画面の大きさの変化で、次のフレームに 1 回だけ位置を読み直す（章の数個の getBoundingClientRect）。
// - 線と章の名前は読み上げない（StoryProgress の aria-hidden。章の名前は章の h2 と二重になるため）。
import { progressAt } from "../lib/progress";

export const STORY_PROGRESS_SELECTOR = "[data-story-progress]";

/** header の中の進み具合を、root の中の章に合わせて動かし始める。戻り値でやめる（進み具合は隠す） */
export function trackProgress(
  header: HTMLElement,
  root: ParentNode = document,
): () => void {
  const box = header.querySelector<HTMLElement>(STORY_PROGRESS_SELECTOR);
  const label = box?.querySelector<HTMLElement>("[data-story-progress-label]");
  const bar = box?.querySelector<HTMLElement>("[data-story-progress-bar]");
  if (!box || !label || !bar) return () => {};
  const chapters = Array.from(
    root.querySelectorAll<HTMLElement>("[data-chapter]"),
  );
  const reset = () => {
    box.hidden = true;
    label.textContent = "";
    bar.style.transform = "";
  };
  if (chapters.length === 0) {
    reset();
    return () => {};
  }

  let frame = 0;
  const update = () => {
    frame = 0;
    // 固定したヘッダーの下端（header-tone-watch と同じ。スクロールの位置に左右されない）
    const probeY = header.offsetHeight;
    const { ratio, index } = progressAt(
      probeY,
      chapters.map((chapter) => {
        const rect = chapter.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom };
      }),
    );
    bar.style.transform = `scaleX(${ratio.toFixed(4)})`;
    const text = index >= 0 ? (chapters[index].dataset.chapterLabel ?? "") : "";
    if (label.textContent !== text) label.textContent = text;
  };
  const schedule = () => {
    if (!frame) frame = window.requestAnimationFrame(update);
  };

  box.hidden = false;
  update();
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  return () => {
    window.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    reset();
  };
}
