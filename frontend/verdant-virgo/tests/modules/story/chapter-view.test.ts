import { describe, expect, it } from "vitest";
import {
  CHAPTER_VIEW_EVENT,
  createChapterViewLog,
} from "@/modules/story/lib/chapter-view";

// GTM-10（2026-12-18 の Task 10）: 章に入ったら、その章の id を 1 ページの表示で 1 回だけ送る。送る値は page と chapter_id だけ

describe("createChapterViewLog", () => {
  describe("正常系", () => {
    it("イベントの名前は story_chapter_view", () => {
      expect(CHAPTER_VIEW_EVENT).toBe("story_chapter_view");
    });

    it("はじめて入った章は、page と chapter_id だけを返す", () => {
      const log = createChapterViewLog();
      expect(log.propose("/", "promises")).toEqual({
        page: "/",
        chapter_id: "promises",
      });
    });

    it("送った（commit した）章は、二度と返さない", () => {
      const log = createChapterViewLog();
      log.commit("loop");
      expect(log.propose("/", "loop")).toBeNull();
      expect(log.propose("/", "tools")).toEqual({
        page: "/",
        chapter_id: "tools",
      });
    });

    it("送れなかった（commit していない）章は、もう一度入れば返す（同意の後に送る）", () => {
      const log = createChapterViewLog();
      expect(log.propose("/", "hero")).not.toBeNull();
      expect(log.propose("/", "hero")).not.toBeNull();
    });

    it("ページの表示ごとに作り直すと、同じ章をまた送れる", () => {
      const first = createChapterViewLog();
      first.commit("consult");
      expect(createChapterViewLog().propose("/", "consult")).not.toBeNull();
    });
  });

  describe("異常系", () => {
    it("空入力: 章の id が空なら返さない", () => {
      const log = createChapterViewLog();
      expect(log.propose("/", "")).toBeNull();
      expect(log.propose("/", "   ")).toBeNull();
    });

    it("入力: 前後に空白のある id は、空白を除いた id で 1 回だけ数える", () => {
      const log = createChapterViewLog();
      expect(log.propose("/", " cases ")).toEqual({
        page: "/",
        chapter_id: "cases",
      });
      log.commit(" cases ");
      expect(log.propose("/", "cases")).toBeNull();
    });
  });
});
