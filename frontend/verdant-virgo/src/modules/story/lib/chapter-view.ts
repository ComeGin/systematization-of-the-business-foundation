// 章を読んだ記録（GTM-10。2026-12-18 の Task 10。文言の一覧 docs/superpowers/specs/2026-12-16-story-scroll-copy.md の GTM-10）。
// 章に入ったら、その章の id を PostHog のイベント story_chapter_view で 1 回だけ送る。送る値は page と chapter_id だけ。
// ここは「1 ページの表示で 1 つの章を 1 回だけ」を決める純粋な部分。見張り（IntersectionObserver）と送信は client/chapter-view.ts。

/** PostHog のイベントの名前（01-content-spec.md §6.2・DA/02 の 4.4） */
export const CHAPTER_VIEW_EVENT = "story_chapter_view";

export interface ChapterViewProperties {
  /** ページのパス（location.pathname。クエリ・# は入れない） */
  page: string;
  /** 章の id（StoryChapter の id。トップの入口は hero） */
  chapter_id: string;
}

export interface ChapterViewLog {
  /**
   * 章に入ったときに呼ぶ。送るべきなら送る値を、送らない（同じ章を送った後・id が空）なら null を返す。
   * 送れなかった（同意が無い）ときは記録しないよう、呼ぶ側が送れたときだけ commit する
   */
  propose(page: string, chapterId: string): ChapterViewProperties | null;
  /** 送ったことを記録する（同じ章は二度と propose しない） */
  commit(chapterId: string): void;
}

/** 1 ページの表示ごとに作り直す（ClientRouter の移動のたびに onPage で作る） */
export function createChapterViewLog(): ChapterViewLog {
  const sent = new Set<string>();
  return {
    propose(page, chapterId) {
      const id = chapterId.trim();
      if (!id || sent.has(id)) return null;
      return { page, chapter_id: id };
    },
    commit(chapterId) {
      sent.add(chapterId.trim());
    },
  };
}
