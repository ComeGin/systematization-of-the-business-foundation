import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cycleCollect } from "../../src/builtin/cycle-collect.js";
import type { BuiltinInput } from "../../src/context.js";
import type { CycleItem, CycleItemPreview } from "../../src/contract.js";
import { cycleOf } from "../../src/cycle/calendar.js";
import { FINGERPRINT_CHANGED } from "../../src/cycle/fingerprint.js";
import { IntegrationError } from "../../src/integrations/http.js";
import { MauticReader } from "../../src/integrations/mautic.js";
import { MauticPublisher } from "../../src/integrations/mautic-publish.js";
import { StrapiClient } from "../../src/integrations/strapi.js";
import { toIsoJst } from "../../src/time.js";
import { makeConfig, makeCtx, tempDir } from "../helpers/runner.js";

const mocks = vi.hoisted(() => ({ runCampaignSend: vi.fn() }));

// 配信の確認の直後のきっかけ（confirm.ts）が呼ぶ送る処理。ここでは送らず、結果だけを差し替える
vi.mock("../../src/cycle/campaign-send.js", () => ({
  runCampaignSend: mocks.runCampaignSend,
  recordSentCount: vi.fn(),
  sentRecordKey: (itemId: string) => `campaign-send:sent:${itemId}`,
}));

type Raw = Record<string, unknown>;
type Resource = "emails" | "campaigns" | "segments";

const ANCHOR = "2026-10-05";
const PROPOSAL = "PRP-2026-0003";
const RUN_ID = "01K6PZ3T8Q4M2N7R9S5V1W3X6Y";
const OLD_FINGERPRINT = "0".repeat(64);

const oldPreview: Extract<CycleItemPreview, { kind: "campaign" }> = {
  kind: "campaign",
  articleDocumentId: "doc1",
  linkUrl: "https://comegin.example/blog/kiroku/?utm_source=mautic",
  emailId: 12,
  emailSubject: "OK のときの件名",
  emailBody: "OK のときの本文",
  fromName: "ComeGin",
  fromAddress: "info@example.com",
  campaignId: 5,
  segmentId: 3,
  segmentName: "お知らせ希望",
  segmentCount: 8,
  fingerprint: OLD_FINGERPRINT,
  assets: [],
  coverPendingFileId: null,
  coverUrl: "https://cms.example.com/uploads/cover.png",
};

const raw: Record<Resource, Raw> = {
  emails: {
    id: 12,
    name: "お知らせ",
    subject: "OK の後に変えた件名",
    fromName: "ComeGin",
    fromAddress: "info@example.com",
    replyToAddress: null,
    customHtml: "<p>本文</p>",
    plainText: "OK の後に変えた本文",
    emailType: "template",
    isPublished: false,
  },
  campaigns: {
    id: 5,
    isPublished: false,
    lists: [{ id: 3 }],
    events: [{ id: 7, type: "email.send", order: 1, properties: { email: 12 }, triggerMode: "immediate", triggerInterval: 0, triggerIntervalUnit: "d" }],
  },
  segments: { id: 3, alias: "email-optin", filters: [{ glue: "and", field: "email_optin", operator: "=", properties: { filter: 1 } }] },
};

let dir: string;
let cleanup: () => void;

beforeEach(() => {
  ({ dir, cleanup } = tempDir("cp-cycle-collect-"));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(StrapiClient.prototype, "getArticle").mockResolvedValue({
    documentId: "doc1",
    slug: "kiroku",
    title: "記録の電子化",
    description: "説明",
    publishedAt: null,
    updatedAt: "2026-12-24T10:00:00.000Z",
    cover: { id: 1, url: "/uploads/cover.png" },
    blocks: [],
  });
  vi.spyOn(MauticReader.prototype, "getRaw").mockImplementation(async (resource: Resource) => raw[resource]);
  vi.spyOn(MauticReader.prototype, "getSegment").mockResolvedValue({ isPublished: true, name: "お知らせ希望", count: 9 });
});
afterEach(() => cleanup());

function setup(options: { withRun?: boolean } = {}) {
  const ctx = makeCtx(
    makeConfig({
      cycleAnchor: ANCHOR,
      worktree: `${dir}/worktree`,
      mainCheckout: `${dir}/main`,
      siteUrl: "https://comegin.example",
      strapi: { baseUrl: "https://cms.example.com", readToken: "strapi-read", writeToken: null },
      mautic: { baseUrl: "https://mautic.example.com", clientId: "id", clientSecret: "secret" },
    }),
  );
  const now = cycleOf(new Date(), ANCHOR);
  ctx.cycles.openCycle(now.cycleId, now.startsAt, now.endsAt, false);
  if (options.withRun ?? true) {
    // campaign-planner の作用の実行（CREATED: の結果を targetIds に持つ）
    ctx.runs.insertRunning({ runId: "01K6PZ3T8Q4M2N7R9S5V1W3X7Z", jobId: "cycle-campaign", agentName: "campaign-planner", builtin: null, trigger: "proposal", startedAt: toIsoJst() });
    ctx.runs.finish("01K6PZ3T8Q4M2N7R9S5V1W3X7Z", {
      finishedAt: toIsoJst(),
      outcome: "success",
      summary: "作った",
      summaryRedacted: false,
      targetIds: [PROPOSAL, "created:article=doc1", "created:email=12", "created:campaign=5"],
      skipReason: null,
      failureClass: null,
      sdkSubtype: null,
      costUsd: null,
    });
  }
  return { ctx, cycleId: now.cycleId };
}

/** OK 済みの campaign の項目を、指定の状態・理由にする */
function campaignItem(ctx: ReturnType<typeof setup>["ctx"], cycleId: string, state: CycleItem["state"], reason: string | null): CycleItem {
  const item = ctx.cycles.upsertItem({
    cycleId,
    kind: "campaign",
    stage: "draft",
    sourceRef: PROPOSAL,
    proposalId: PROPOSAL,
    title: "キャンペーン",
    summary: "キャンペーン",
    evidence: [],
    preview: oldPreview,
    state: "awaiting_review",
  });
  expect(ctx.cycles.transition(item.itemId, ["awaiting_review"], "approved", null)).toBe(true);
  if (state !== "approved") expect(ctx.cycles.transition(item.itemId, ["approved"], state, reason)).toBe(true);
  return ctx.cycles.getItem(item.itemId)!;
}

const run = (ctx: ReturnType<typeof setup>["ctx"]): Promise<unknown> =>
  cycleCollect({ ctx, runId: RUN_ID, signal: new AbortController().signal, timeoutSec: 60, job: null } satisfies BuiltinInput);

describe("cycle-collect の作り直し（正常系）", () => {
  it("入力: FINGERPRINT_CHANGED の failed_check は中身と指紋を作り直して awaiting_review に戻す", async () => {
    const { ctx, cycleId } = setup();
    const before = campaignItem(ctx, cycleId, "failed_check", `${FINGERPRINT_CHANGED}（送信の直前に確かめた）`);
    await run(ctx);
    const after = ctx.cycles.getItem(before.itemId)!;
    expect(after.state).toBe("awaiting_review");
    expect(after.stateReason).toBe("作り直した（OK をやり直す）");
    expect(after.preview).toMatchObject({ kind: "campaign", emailSubject: "OK の後に変えた件名", emailBody: "OK の後に変えた本文", segmentCount: 9 });
    expect(after.preview.kind === "campaign" && after.preview.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(after.preview.kind === "campaign" && after.preview.fingerprint).not.toBe(OLD_FINGERPRINT);
  });

  it("入力: 作用のジョブの実行が見る範囲に無くても、項目の中身の ID から作り直す", async () => {
    const { ctx, cycleId } = setup({ withRun: false });
    const before = campaignItem(ctx, cycleId, "failed_check", FINGERPRINT_CHANGED);
    await run(ctx);
    const after = ctx.cycles.getItem(before.itemId)!;
    expect(after.state).toBe("awaiting_review");
    expect(after.preview).toMatchObject({ kind: "campaign", emailId: 12, campaignId: 5, emailSubject: "OK の後に変えた件名" });
  });
});

describe("cycle-collect の作り直し（異常系）", () => {
  it("入力: ほかの理由の failed_check は触らない", async () => {
    const { ctx, cycleId } = setup();
    const before = campaignItem(ctx, cycleId, "failed_check", "キャンペーンが、作ったメール以外のメールを送る");
    await run(ctx);
    const after = ctx.cycles.getItem(before.itemId)!;
    expect(after).toMatchObject({ state: "failed_check", stateReason: "キャンペーンが、作ったメール以外のメールを送る", updatedAt: before.updatedAt });
    expect(after.preview).toEqual(oldPreview);
  });

  it("入力: 差し戻し（rejected）は触らない（理由が FINGERPRINT_CHANGED で始まっても）", async () => {
    const { ctx, cycleId } = setup();
    const before = campaignItem(ctx, cycleId, "rejected", FINGERPRINT_CHANGED);
    await run(ctx);
    const after = ctx.cycles.getItem(before.itemId)!;
    expect(after).toMatchObject({ state: "rejected", updatedAt: before.updatedAt });
    expect(after.preview).toEqual(oldPreview);
  });

  it("入力: OK 済み（approved）の項目は書き換えない", async () => {
    const { ctx, cycleId } = setup();
    const before = campaignItem(ctx, cycleId, "approved", null);
    await run(ctx);
    const after = ctx.cycles.getItem(before.itemId)!;
    expect(after).toMatchObject({ state: "approved", updatedAt: before.updatedAt });
    expect(after.preview).toEqual(oldPreview);
  });

  it("入力: 作り直した結果の lists が 2 つなら、承認待ちに戻るが指紋は null（OK は拒まれる）", async () => {
    const { ctx, cycleId } = setup();
    vi.mocked(MauticReader.prototype.getRaw).mockImplementation(async (resource: Resource) =>
      resource === "campaigns" ? { ...raw.campaigns, lists: [{ id: 3 }, { id: 4 }] } : raw[resource],
    );
    const before = campaignItem(ctx, cycleId, "failed_check", FINGERPRINT_CHANGED);
    await run(ctx);
    const after = ctx.cycles.getItem(before.itemId)!;
    expect(after.state).toBe("awaiting_review");
    expect(after.preview).toMatchObject({ kind: "campaign", fingerprint: null, segmentId: null, emailSubject: "OK の後に変えた件名" });
  });

  it("サーバ: Mautic を読めないときは failed_check のまま残し、次の cycle-collect でやり直せる", async () => {
    const { ctx, cycleId } = setup();
    vi.mocked(MauticReader.prototype.getRaw).mockRejectedValue(new IntegrationError("unreachable", "Mautic: 届かない"));
    const before = campaignItem(ctx, cycleId, "failed_check", FINGERPRINT_CHANGED);
    await run(ctx);
    const after = ctx.cycles.getItem(before.itemId)!;
    expect(after).toMatchObject({ state: "failed_check", stateReason: FINGERPRINT_CHANGED });
    expect(after.preview).toEqual(oldPreview);
  });
});

describe("cycle-collect の要約と配信の確認の後の campaign-send", () => {
  const SHA = "c".repeat(40);

  /** 「実行した」の deploy の項目を置き、公開サイト（/_build.json と記事の URL）を 200 にする */
  function deployExecuted() {
    const { ctx, cycleId } = setup({ withRun: false });
    Object.assign(ctx.config, {
      mauticPublish: { baseUrl: "https://mautic.example.com", clientId: "publish-id", clientSecret: "publish-secret" },
      campaignSend: { ready: true, segmentId: 3, hours: { from: 8, to: 23 } },
    });
    const item = ctx.cycles.upsertItem({
      cycleId,
      kind: "deploy",
      stage: "deploy",
      sourceRef: "deploy:ccc:1",
      proposalId: null,
      title: "配信",
      summary: "配信",
      evidence: [],
      preview: { kind: "deploy", commitSha: SHA, lighthouse: { performance: 1, accessibility: 1, bestPractices: 1, seo: 1 }, changes: ["https://comegin.example/blog/kiroku/"], blocked: null, distPath: "/nonexistent/dist" },
      state: "awaiting_review",
    });
    ctx.cycles.transition(item.itemId, ["awaiting_review"], "approved", null);
    ctx.cycles.transition(item.itemId, ["approved"], "executed", "実行した");
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => new Response(String(url).includes("_build.json") ? JSON.stringify({ commit: SHA }) : "ok")));
    return ctx;
  }

  const outcome = (result: string) => ({ itemId: "item-1", proposalId: "PRP-2026-0003", result, blockers: [], reason: null, segmentCount: 8 });

  it("送ったときは「キャンペーン <proposalId> を送った」を足す", async () => {
    const ctx = deployExecuted();
    mocks.runCampaignSend.mockReset();
    mocks.runCampaignSend.mockResolvedValue({ outcomes: [outcome("sent")], summary: "PRP-2026-0003 を送った（セグメント email-optin、8 件）" });
    const result = (await run(ctx)) as { summary: string };
    expect(mocks.runCampaignSend).toHaveBeenCalledOnce();
    expect(result.summary).toContain("キャンペーン PRP-2026-0003 を送った");
  });

  it("入力: 送らなかった（待ち）ときは何も足さない", async () => {
    const ctx = deployExecuted();
    mocks.runCampaignSend.mockReset();
    mocks.runCampaignSend.mockResolvedValue({ outcomes: [outcome("waiting")], summary: "送れる項目は無い（待ち 1 件: 条件 1）" });
    const result = (await run(ctx)) as { summary: string };
    expect(mocks.runCampaignSend).toHaveBeenCalledOnce();
    expect(result.summary).not.toContain("キャンペーン PRP-2026-0003");
  });
});

describe("cycle-collect の送った後の確認のやり直し（正常系）", () => {
  const SENT = JSON.stringify({ sentAt: "2026-12-24T10:00:00+09:00", emailId: 12, campaignId: 5, segment: "email-optin", segmentCount: 8, sentCount: null });

  it("入力: 送った記録がある campaign の failed_check は確かめ直し、通れば confirmed にする（公開はしない）", async () => {
    const { ctx, cycleId } = setup({ withRun: false });
    const before = campaignItem(ctx, cycleId, "failed_check", "公開サイトで 200 を返さない（一時的な障害）");
    ctx.kv.set(`campaign-send:sent:${before.itemId}`, SENT);
    vi.mocked(MauticReader.prototype.getRaw).mockImplementation(async (resource: Resource) => ({ ...raw[resource], isPublished: true }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));
    const publish = vi.spyOn(MauticPublisher.prototype, "publish");
    mocks.runCampaignSend.mockReset();
    const result = (await run(ctx)) as { summary: string };
    const after = ctx.cycles.getItem(before.itemId)!;
    expect(after.state).toBe("confirmed");
    expect(after.reflectedAt).not.toBeNull();
    expect(result.summary).toContain("送った後の確認をやり直した 1 件");
    expect(publish).not.toHaveBeenCalled();
    expect(mocks.runCampaignSend).not.toHaveBeenCalled();
  });
});

describe("cycle-collect の送った後の確認のやり直し（異常系）", () => {
  it("入力: 送った記録が無い campaign の failed_check は確かめ直さない", async () => {
    const { ctx, cycleId } = setup({ withRun: false });
    const before = campaignItem(ctx, cycleId, "failed_check", "公開サイトで 200 を返さない（一時的な障害）");
    const publish = vi.spyOn(MauticPublisher.prototype, "publish");
    const result = (await run(ctx)) as { summary: string };
    const after = ctx.cycles.getItem(before.itemId)!;
    expect(after).toMatchObject({ state: "failed_check", stateReason: "公開サイトで 200 を返さない（一時的な障害）", updatedAt: before.updatedAt });
    expect(result.summary).not.toContain("送った後の確認をやり直した");
    expect(publish).not.toHaveBeenCalled();
  });

  it("サーバ: 確かめ直しても通らなければ failed_check のまま理由を新しくし、公開は呼ばない", async () => {
    const { ctx, cycleId } = setup({ withRun: false });
    const before = campaignItem(ctx, cycleId, "failed_check", "公開サイトで 200 を返さない（一時的な障害）");
    ctx.kv.set(
      `campaign-send:sent:${before.itemId}`,
      JSON.stringify({ sentAt: "2026-12-24T10:00:00+09:00", emailId: 12, campaignId: 5, segment: "email-optin", segmentCount: 8, sentCount: null }),
    );
    // Mautic ではキャンペーンが未公開に戻っている（人が止めた）
    vi.mocked(MauticReader.prototype.getRaw).mockImplementation(async (resource: Resource) => ({ ...raw[resource], isPublished: resource !== "campaigns" }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));
    const publish = vi.spyOn(MauticPublisher.prototype, "publish");
    const result = (await run(ctx)) as { summary: string };
    const after = ctx.cycles.getItem(before.itemId)!;
    expect(after.state).toBe("failed_check");
    expect(after.stateReason).toMatch(/キャンペーン がまだ公開されていない/);
    expect(result.summary).toContain("送った後の確認をやり直した 1 件");
    expect(publish).not.toHaveBeenCalled();
  });
});
