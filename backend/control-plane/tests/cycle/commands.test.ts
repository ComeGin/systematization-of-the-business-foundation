import { describe, expect, it } from "vitest";
import type { CycleItem, CycleItemPreview } from "../../src/contract.js";
import { type StepsContext, itemStrapiAdminUrl, stepsFor } from "../../src/cycle/commands.js";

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

describe("stepsFor の新しい形の campaign（公開済みの記事を紹介する）", () => {
  const introducing = (overrides: Partial<Extract<CycleItemPreview, { kind: "campaign" }>> = {}, state: CycleItem["state"] = "approved") =>
    campaignItem({ introduces: true, coverUrl: null, ...overrides }, state);

  describe("正常系", () => {
    it("入力: 新しい形の campaign の手順に「記事を公開する」と配信の手順が無く、監視アプリが送ることだけを出す", () => {
      const steps = texts(introducing());
      expect(steps).toEqual(["送信の時間帯（毎日 8:00〜23:00）に監視アプリが送る（Mautic では操作しない）"]);
      expect(steps.some((text) => text.includes("記事を公開する") || text.includes("配信（deploy の項目）"))).toBe(false);
    });

    it("入力: 0 件のセグメントは、送らないことを添える", () => {
      expect(texts(introducing({ segmentCount: 0 })).some((text) => text.includes("0 件"))).toBe(true);
    });

    it("空入力: OK の前の手順は無い（表紙を持たない）", () => {
      expect(texts(introducing({}, "awaiting_review"))).toEqual([]);
    });
  });
});

function distributableItem(overrides: Partial<Extract<CycleItemPreview, { kind: "distributable" }>> = {}, state: CycleItem["state"] = "approved"): CycleItem {
  return {
    ...campaignItem(),
    kind: "distributable",
    state,
    preview: {
      kind: "distributable",
      documentId: "doc7",
      slug: "care-plan",
      titleText: "題",
      description: "説明",
      coverUrl: "https://cms.example.com/uploads/cover.png",
      bodyMarkdown: "本文",
      theme: "care-plan",
      version: 1,
      reader: "welfare_partner",
      pluginChanged: true,
      assets: [],
      lostKinds: [],
      plugin: null,
      ...overrides,
    },
  };
}

describe("stepsFor の distributable", () => {
  describe("正常系", () => {
    it("入力: OK の後は記事の公開の手順の後に、配信を確かめると確かめ済みになることを出す", () => {
      const steps = texts(distributableItem());
      const publish = steps.findIndex((text) => text.includes("記事を公開する"));
      const confirm = steps.findIndex((text) => text === "配信（deploy の項目）を確かめると、この項目も確かめ済みになる");
      expect(publish).toBeGreaterThanOrEqual(0);
      expect(confirm).toBeGreaterThan(publish);
      expect(steps.join("\n")).toContain("https://comegin.example/blog/care-plan/");
    });

    it("入力: Strapi の記事の URL は配布物の紹介記事を指す", () => {
      expect(itemStrapiAdminUrl(distributableItem(), CTX)).toContain("doc7");
    });

    it("入力: OK の前は、表紙が結び待ちなら「表紙に結ぶ」だけを出す", () => {
      const steps = texts(distributableItem({ coverUrl: null, coverPendingFileId: 41 }, "awaiting_review"));
      expect(steps).toHaveLength(1);
      expect(steps[0]).toContain("表紙に結ぶ");
    });
  });

  describe("異常系", () => {
    it("入力: 差し戻した項目には手順を出さない", () => {
      expect(texts(distributableItem({}, "rejected"))).toEqual([]);
    });
  });
});
