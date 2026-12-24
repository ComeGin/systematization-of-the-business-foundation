import { describe, expect, it } from "vitest";
import type { CycleItem, CycleItemPreview } from "../../src/contract.js";
import { type StepsContext, stepsFor } from "../../src/cycle/commands.js";

const ARTICLE_URL = "https://comegin.example/blog/kiroku/";

function campaignItem(overrides: Partial<Extract<CycleItemPreview, { kind: "campaign" }>> = {}, state: CycleItem["state"] = "approved"): CycleItem {
  return {
    itemId: "01JCAMPAIGN0000000000000000",
    cycleId: "C-2026-12-21",
    kind: "campaign",
    stage: "draft",
    sourceRef: "PRP-2026-0003",
    proposalId: "PRP-2026-0003",
    title: "キャンペーン",
    summary: "キャンペーン",
    evidence: [],
    preview: {
      kind: "campaign",
      articleDocumentId: "doc1",
      linkUrl: `${ARTICLE_URL}?utm_source=mautic`,
      emailId: 12,
      emailSubject: "件名",
      emailBody: "本文",
      fromName: "ComeGin",
      fromAddress: "info@example.com",
      campaignId: 5,
      segmentId: 3,
      segmentName: "email-optin",
      segmentCount: 8,
      fingerprint: "a".repeat(64),
      assets: [],
      coverPendingFileId: null,
      coverUrl: "https://cms.example.com/uploads/cover.png",
      ...overrides,
    },
    state,
    stateReason: null,
    createdAt: "2026-12-21T09:00:00+09:00",
    updatedAt: "2026-12-21T09:00:00+09:00",
    reflectedAt: null,
  };
}

const CTX: StepsContext = {
  siteUrl: "https://comegin.example",
  strapiAdminUrl: "https://cms.example.com/admin",
  deploy: null,
  worktree: "/srv/worktree",
  issueNumber: null,
};

const texts = (item: CycleItem): string[] => stepsFor(item, CTX).map((step) => step.text);

describe("stepsFor の campaign（OK の後）", () => {
  describe("正常系", () => {
    it("入力: 手順は ①（記事を公開）②（配信を待つ）だけで、Mautic での公開（③）は出さない", () => {
      const steps = texts(campaignItem());
      expect(steps.filter((text) => /^[①②③]/.test(text)).map((text) => text.slice(0, 1))).toEqual(["①", "②"]);
      expect(steps.some((text) => text.includes("両方公開する"))).toBe(false);
      expect(steps.some((text) => text.includes("/emails/view/") || text.includes("/campaigns/view/"))).toBe(false);
    });

    it("入力: ② は、配信の後に監視アプリが送ることを書く", () => {
      const second = texts(campaignItem()).find((text) => text.startsWith("②"))!;
      expect(second).toContain("監視アプリ");
    });
  });

  describe("異常系", () => {
    it.each([
      ["件数を読めなかった（-1）", -1],
      ["0 件", 0],
    ])("入力: セグメントが %s でも、人に Mautic で公開させる手順は出さない", (_label, segmentCount) => {
      const steps = texts(campaignItem({ segmentCount }));
      expect(steps.some((text) => text.includes("公開する") && text.includes("Mautic で件数"))).toBe(false);
      expect(steps.some((text) => text.includes("両方公開する"))).toBe(false);
    });
  });
});
