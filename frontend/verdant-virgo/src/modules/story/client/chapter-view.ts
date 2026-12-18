// 章を読んだ記録の見張り（GTM-10。2026-12-18 の Task 10）。StoryChapter.astro の <script> が onPage の中で呼ぶので、
// 章のあるページ（トップ・サービス・料金・実績）はどれも、この 1 か所だけで記録する（ページごとのコードは要らない）。
//
// - 章（[data-chapter]。トップの入口の場所も含む）の上端が画面の真ん中より上に来たら「章に入った」とみなす。
//   章は画面より高いことが多いので、見える割合（threshold）ではなく、画面の下半分を外した帯（rootMargin）で判定する。
// - 送るのは analytics の track() だけ（新しい送り口を作らない）。track() は Cookie の同意が無ければ捨て、溜めて後から送らない。
//   同意の無いまま入った章は記録しないので、同意の後にもう一度入れば送る。
// - 送る値は page（パス）と chapter_id（章の id）だけ。個人を特定する値・文言は送らない。
import { getConsent } from "@/modules/consent/client";
import { track } from "@/modules/analytics/client";
import { CHAPTER_VIEW_EVENT, createChapterViewLog } from "../lib/chapter-view";

/** 章に入ったとみなす帯（画面の上半分） */
const ENTER_MARGIN = "0px 0px -50% 0px";

export function watchChapterViews(root: ParentNode = document): (() => void) | undefined {
  if (typeof IntersectionObserver === "undefined") return undefined;
  const chapters = Array.from(root.querySelectorAll<HTMLElement>("[data-chapter][id]"));
  if (chapters.length === 0) return undefined;
  const log = createChapterViewLog();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const chapter = entry.target as HTMLElement;
        const properties = log.propose(location.pathname, chapter.id);
        if (!properties) {
          observer.unobserve(chapter);
          continue;
        }
        // 同意が無ければ記録しない（同意の後にもう一度入ったら送る）
        if (getConsent() !== "granted") continue;
        track(CHAPTER_VIEW_EVENT, { ...properties });
        log.commit(chapter.id);
        observer.unobserve(chapter);
      }
    },
    { rootMargin: ENTER_MARGIN, threshold: 0 },
  );
  chapters.forEach((chapter) => observer.observe(chapter));
  return () => observer.disconnect();
}
