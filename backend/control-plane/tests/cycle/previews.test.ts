import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { campaignFingerprint, snapshotFrom } from "../../src/cycle/fingerprint.js";
import { type PreviewSources, campaignPreview } from "../../src/cycle/previews.js";
import { IntegrationError } from "../../src/integrations/http.js";
import type { MauticReader } from "../../src/integrations/mautic.js";
import type { StrapiArticle, StrapiClient } from "../../src/integrations/strapi.js";
import { tempDir } from "../helpers/runner.js";

type Raw = Record<string, unknown>;
type Resource = "emails" | "campaigns" | "segments";

const PROPOSAL = "PRP-2026-0003";
const article: StrapiArticle = {
  documentId: "doc1",
  slug: "kiroku-denshika",
  title: "記録の電子化",
  description: "説明",
  publishedAt: null,
  updatedAt: "2026-12-24T10:00:00.000Z",
  cover: { id: 1, url: "/uploads/cover.png" },
  blocks: [],
};

function raws(lists: unknown[]): Record<Resource, Raw> {
  return {
    emails: {
      id: 12,
      name: "お知らせ",
      subject: "運営指導に備える記録の電子化",
      fromName: "ComeGin",
      fromAddress: "info@example.com",
      replyToAddress: null,
      customHtml: "<p>本文の HTML</p>",
      plainText: "本文のテキスト",
      emailType: "template",
      isPublished: false,
      sentCount: 0,
    },
    campaigns: {
      id: 5,
      isPublished: false,
      lists,
      events: [{ id: 7, type: "email.send", order: 1, properties: { email: 12 }, channel: "email", channelId: 12, triggerMode: "immediate", triggerInterval: 0, triggerIntervalUnit: "d" }],
    },
    segments: {
      id: 3,
      alias: "email-optin",
      filters: [{ glue: "and", field: "email_optin", operator: "=", properties: { filter: 1 } }],
    },
  };
}

let worktree: string;
let cleanup: () => void;

beforeEach(() => {
  ({ dir: worktree, cleanup } = tempDir("cp-previews-"));
});
afterEach(() => cleanup());

function sources(data: Record<Resource, Raw>, segmentRaw?: () => Promise<Raw | null>) {
  const getRaw = vi.fn(async (resource: Resource, _id: number) => {
    if (resource === "segments" && segmentRaw) return segmentRaw();
    return data[resource];
  });
  const getSegment = vi.fn(async (id: number) => ({ isPublished: true, name: id === 3 ? "お知らせ希望" : `セグメント ${id}`, count: 8 }));
  const src: PreviewSources = {
    strapi: { getArticle: vi.fn(async () => article) } as unknown as StrapiClient,
    strapiBaseUrl: "https://cms.example.com",
    mautic: { getRaw, getSegment } as unknown as MauticReader,
    siteUrl: "https://comegin.example",
    worktree,
    kv: { get: () => null },
    coverPending: new Map(),
    uploadedAssets: new Map(),
    signal: new AbortController().signal,
  };
  return { src, getRaw, getSegment };
}

const created = () =>
  new Map([
    ["article", ["doc1"]],
    ["email", ["12"]],
    ["campaign", ["5"]],
  ]);

describe("campaignPreview の指紋（正常系）", () => {
  it("入力: lists が 1 つなら fingerprint は 64 文字の 16 進で、Task 9 が同じ応答から作り直す指紋と同じ", async () => {
    const data = raws([{ id: 3, name: "お知らせ希望" }]);
    const { src, getRaw } = sources(data);
    const outcome = await campaignPreview(PROPOSAL, created(), null, src);
    expect("preview" in outcome).toBe(true);
    if (!("preview" in outcome)) return;
    expect(outcome.preview.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(outcome.preview.fingerprint).toBe(campaignFingerprint(snapshotFrom(data.emails, data.campaigns, data.segments)!));
    expect(outcome.preview).toMatchObject({
      segmentId: 3,
      segmentName: "お知らせ希望",
      segmentCount: 8,
      fromName: "ComeGin",
      fromAddress: "info@example.com",
      emailSubject: "運営指導に備える記録の電子化",
      emailBody: "本文のテキスト",
    });
    expect(getRaw).toHaveBeenCalledWith("segments", 3);
  });
});

describe("campaignPreview の指紋（異常系）", () => {
  it("入力: lists が 2 つなら fingerprint は null（画面の中身は今のとおり出す）", async () => {
    const { src, getRaw } = sources(raws([{ id: 3 }, { id: 4 }]));
    const outcome = await campaignPreview(PROPOSAL, created(), null, src);
    expect("preview" in outcome).toBe(true);
    if (!("preview" in outcome)) return;
    expect(outcome.preview).toMatchObject({ fingerprint: null, segmentId: null, segmentName: "お知らせ希望・セグメント 4", segmentCount: 16 });
    expect(getRaw).not.toHaveBeenCalledWith("segments", expect.anything());
  });

  it("入力: lists が無ければ fingerprint は null", async () => {
    const { src } = sources(raws([]));
    const outcome = await campaignPreview(PROPOSAL, created(), "email-optin", src);
    expect("preview" in outcome && outcome.preview).toMatchObject({ fingerprint: null, segmentId: null, segmentName: "email-optin" });
  });

  it("サーバ: セグメントを読めないなら fingerprint は null", async () => {
    const { src } = sources(raws([{ id: 3 }]), async () => {
      throw new IntegrationError("unreachable", "Mautic: 読み取り（HTTP 503）");
    });
    const outcome = await campaignPreview(PROPOSAL, created(), null, src);
    expect("preview" in outcome && outcome.preview).toMatchObject({ fingerprint: null, segmentId: 3 });
  });

  it("サーバ: セグメントが無い（404）なら fingerprint は null", async () => {
    const { src } = sources(raws([{ id: 3 }]), async () => null);
    const outcome = await campaignPreview(PROPOSAL, created(), null, src);
    expect("preview" in outcome && outcome.preview).toMatchObject({ fingerprint: null });
  });

  it("入力: A/B の子のメールがあれば fingerprint は null（中身は出す）", async () => {
    const data = raws([{ id: 3 }]);
    data.emails.variantChildren = [{ id: 20 }];
    const { src } = sources(data);
    const outcome = await campaignPreview(PROPOSAL, created(), null, src);
    expect("preview" in outcome && outcome.preview).toMatchObject({ fingerprint: null, emailSubject: "運営指導に備える記録の電子化" });
  });

  it("入力: 応答の形が合わない（メールに件名の欄が無い）なら fingerprint は null", async () => {
    const data = raws([{ id: 3 }]);
    delete data.emails.subject;
    const { src } = sources(data);
    const outcome = await campaignPreview(PROPOSAL, created(), null, src);
    expect("preview" in outcome && outcome.preview).toMatchObject({ fingerprint: null });
  });
});
