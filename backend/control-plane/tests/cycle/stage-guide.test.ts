// 改善ループの画面の段階とジョブの対応（stageJobs）と、項目を作るジョブの説明（stage-guide）の単体テスト。
import { describe, expect, it } from "vitest";
import { stageJobs } from "../../src/cycle/service.js";
import { ITEM_MAKING_JOBS, stageItemSource } from "../../src/cycle/stage-guide.js";

const job = (id: string, cron = "0 4 * * *") => ({ id, cron, after: [] as string[] });

/** 定義の時刻の順と違う順で渡す（並びは段階の明示の順で決まる） */
const DRAFT_JOBS = [
  job("cycle-campaign", "0 1 * * 2"),
  job("campaign-asset-upload", "0 6 * * *"),
  job("campaign-video-render", "30 3 * * *"),
  job("article-cover", "0 3 * * 0,2-6"),
  job("cycle-support-article", "15 2 * * *"),
  job("cycle-distributable", "30 1 * * *"),
  job("cycle-content-plan", "0 1 * * *"),
  job("cycle-apply-content", "30 6 * * *"),
];

const WEEKLY = ["weekly-keyword-research", "weekly-content-plan", "weekly-content-draft", "monthly-market-research"].map((id) => job(id, "30 2 * * 1"));

describe("段階のジョブ", () => {
  describe("正常系", () => {
    it("③ は記事の企画 → 改修案の反映 → 配布物 → 支える記事 → アイキャッチ → 動画 → 配布ファイル → キャンペーンの順に並ぶ", () => {
      expect(stageJobs("draft", DRAFT_JOBS).map((entry) => entry.id)).toEqual([
        "cycle-content-plan",
        "cycle-apply-content",
        "cycle-distributable",
        "cycle-support-article",
        "article-cover",
        "campaign-video-render",
        "campaign-asset-upload",
        "cycle-campaign",
      ]);
    });

    it("① には観測のジョブが入る", () => {
      const jobs = [job("daily-observe-seo"), job("daily-observe-ops"), job("daily-propose")];
      expect(stageJobs("collect", jobs).map((entry) => entry.id)).toEqual(["daily-observe-ops", "daily-observe-seo"]);
    });
  });

  describe("異常系", () => {
    it("入力: 市場調査は ① の一覧に入らない（段階の「今すぐ実行」で OpenSEO の費用が出ないようにする）", () => {
      const jobs = [job("loop-market-research", "30 2 * * 1,4"), job("daily-observe-seo")];
      expect(stageJobs("collect", jobs).map((entry) => entry.id)).toEqual(["daily-observe-seo"]);
    });

    it("入力: 置き換えて無効にしたキーワードの経路は、どの段階にも入らない（今すぐ実行で記事が増えないようにする）", () => {
      for (const stage of ["collect", "propose", "draft", "publish", "evaluate", "deploy"] as const) {
        expect({ stage, ids: stageJobs(stage, WEEKLY).map((entry) => entry.id) }).toEqual({ stage, ids: [] });
      }
    });
  });
});

describe("項目を作るジョブの説明", () => {
  describe("正常系", () => {
    it("支える記事のジョブは、項目を作るジョブ", () => {
      expect(ITEM_MAKING_JOBS.has("cycle-support-article")).toBe(true);
    });

    it("① の説明は市場調査に、③ の説明は支える記事のジョブに触れる", () => {
      expect(stageItemSource("collect")).toContain("loop-market-research");
      // ① の一覧に無いので、いつ動くかと、手で動かす場所を書く
      expect(stageItemSource("collect")).toContain("02:30");
      expect(stageItemSource("collect")).toContain("/jobs");
      expect(stageItemSource("draft")).toContain("cycle-support-article");
      // ③ の「今すぐ実行」に無い企画のジョブの説明は残さない
      expect(stageItemSource("draft")).not.toContain("weekly-content-plan");
    });
  });

  describe("異常系", () => {
    it("入力: 市場調査は項目を作るジョブではない", () => {
      expect(ITEM_MAKING_JOBS.has("loop-market-research")).toBe(false);
    });
  });
});
