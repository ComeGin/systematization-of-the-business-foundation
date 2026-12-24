// 観測（analytics-reporter）に渡す SENT: の行（設計書 7.6）。周の項目と kv は :memory: の E-15。
import { describe, expect, it } from "vitest";
import type { CycleItem, CycleItemPreview, CycleItemState } from "../../src/contract.js";
import { sentRecordKey, type SentRecord } from "../../src/cycle/campaign-send.js";
import { sentCampaignLines } from "../../src/cycle/sent-lines.js";
import { makeConfig, makeCtx } from "../helpers/runner.js";

const NOW = new Date("2026-12-25T10:00:00+09:00");
const DAY_MS = 24 * 60 * 60 * 1000;
const LINK = "https://comegin.example/blog/kiroku/?utm_source=mautic&utm_medium=email#top";

type Ctx = ReturnType<typeof makeCtx>;

const context = (): Ctx => makeCtx(makeConfig());

function preview(linkUrl = LINK): CycleItemPreview {
  return {
    kind: "campaign",
    articleDocumentId: "doc-1",
    linkUrl,
    emailId: 12,
    emailSubject: "件名",
    emailBody: "本文",
    fromName: "ComeGin",
    fromAddress: "info@example.com",
    campaignId: 5,
    segmentId: 3,
    segmentName: "email-optin",
    segmentCount: 40,
    fingerprint: "f".repeat(64),
    assets: [],
  };
}

type Seed = {
  ref?: string;
  proposalId?: string | null;
  state?: CycleItemState;
  preview?: CycleItemPreview;
  sentAt?: string;
  /** kv に書く値。null なら書かない。省略時は sentAt から作る */
  raw?: string | null;
};

function record(sentAt: string, over: Partial<SentRecord> = {}): SentRecord {
  return { sentAt, emailId: 12, campaignId: 5, segment: "email-optin", segmentCount: 40, sentCount: null, ...over };
}

function seed(ctx: Ctx, { ref = "PRP-2026-0007", proposalId = ref, state = "confirmed", preview: p = preview(), sentAt = "2026-12-24T10:12:00+09:00", raw }: Seed = {}): CycleItem {
  const item = ctx.cycles.upsertItem({
    cycleId: "C-2026-12-14",
    kind: "campaign",
    stage: "publish",
    sourceRef: ref,
    proposalId,
    title: "お知らせ",
    summary: "お知らせ",
    evidence: [],
    preview: p,
    state,
  });
  const value = raw === undefined ? JSON.stringify(record(sentAt)) : raw;
  if (value !== null) ctx.kv.set(sentRecordKey(item.itemId), value);
  return item;
}

const daysAgo = (days: number, extraMs = 0): string => new Date(NOW.getTime() - days * DAY_MS - extraMs).toISOString();

describe("sentCampaignLines", () => {
  describe("正常系", () => {
    it("設計書 7.6 の形の 1 行にする（article_path はクエリと # を除き、末尾の / を残す）", () => {
      const ctx = context();
      seed(ctx);
      expect(sentCampaignLines(ctx, NOW)).toEqual([
        "SENT: proposal_id=PRP-2026-0007 email_id=12 campaign_id=5 segment=email-optin sent_at=2026-12-24T10:12:00+09:00 article_path=/blog/kiroku/",
      ]);
    });

    it("sent_at の古い順に並べる（項目を作った順ではない）", () => {
      const ctx = context();
      seed(ctx, { ref: "PRP-2026-0009", sentAt: "2026-12-20T10:00:00+09:00" });
      seed(ctx, { ref: "PRP-2026-0008", sentAt: "2026-12-01T10:00:00+09:00" });
      expect(sentCampaignLines(ctx, NOW).map((line) => line.split(" ")[1])).toEqual([
        "proposal_id=PRP-2026-0008",
        "proposal_id=PRP-2026-0009",
      ]);
    });

    it("ちょうど 35 日前の送信は出す", () => {
      const ctx = context();
      seed(ctx, { sentAt: daysAgo(35) });
      expect(sentCampaignLines(ctx, NOW)).toHaveLength(1);
    });

    it("空入力: 送ったキャンペーンが無ければ 0 行", () => {
      expect(sentCampaignLines(context(), NOW)).toEqual([]);
    });
  });

  describe("異常系", () => {
    it("入力: 35 日を超えた送信は出さない", () => {
      const ctx = context();
      seed(ctx, { sentAt: daysAgo(35, 1000) });
      expect(sentCampaignLines(ctx, NOW)).toEqual([]);
    });

    it("入力: confirmed でない項目は、送った記録があっても出さない", () => {
      const ctx = context();
      const states: CycleItemState[] = ["preparing", "awaiting_review", "approved", "executed", "failed_check", "rejected"];
      states.forEach((state, i) => seed(ctx, { ref: `PRP-2026-001${i}`, state }));
      expect(sentCampaignLines(ctx, NOW)).toEqual([]);
    });

    it.each([
      ["記録が無い", null],
      ["JSON でない", "{"],
      ["JSON の null", "null"],
      ["配列", "[]"],
      ["sentAt が無い", JSON.stringify({ emailId: 12, campaignId: 5, segment: "email-optin" })],
      ["sentAt が時刻でない", JSON.stringify(record("きのう"))],
      ["sentAt が実在しない日付", JSON.stringify(record("2026-13-40T10:12:00+09:00"))],
      ["emailId が無い", JSON.stringify({ sentAt: "2026-12-24T10:12:00+09:00", campaignId: 5, segment: "email-optin" })],
      ["campaignId が数でない", JSON.stringify({ ...record("2026-12-24T10:12:00+09:00"), campaignId: "5 x" })],
      ["segment が alias の形でない", JSON.stringify(record("2026-12-24T10:12:00+09:00", { segment: "a@example.com\nSENT:" }))],
    ])("入力: kv の値が壊れている（%s）項目は飛ばし、ほかの項目は出す", (_label, raw) => {
      const ctx = context();
      seed(ctx, { ref: "PRP-2026-0001", raw });
      seed(ctx, { ref: "PRP-2026-0002" });
      const lines = sentCampaignLines(ctx, NOW);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("proposal_id=PRP-2026-0002 ");
    });

    it.each(["", "/blog/kiroku/", "not a url", "mailto:someone@example.com"])(
      "入力: 記事の URL が http(s) の URL として読めない項目（%j）は飛ばす",
      (linkUrl) => {
        const ctx = context();
        seed(ctx, { preview: preview(linkUrl) });
        expect(sentCampaignLines(ctx, NOW)).toEqual([]);
      },
    );

    it("入力: 提案の ID が無い項目・プレビューが campaign でない項目は飛ばす", () => {
      const ctx = context();
      seed(ctx, { ref: "PRP-2026-0001", proposalId: null });
      seed(ctx, { ref: "PRP-2026-0002", preview: { kind: "pending" } });
      expect(sentCampaignLines(ctx, NOW)).toEqual([]);
    });
  });
});
