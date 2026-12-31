import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actionRefOf, cycleCollect } from "../../src/builtin/cycle-collect.js";
import { itemSnapshotKey } from "../../src/builtin/published-article-check.js";
import type { BuiltinInput } from "../../src/context.js";
import type { CycleItem, CycleItemKind, CycleItemPreview, RunRecord } from "../../src/contract.js";
import { cycleOf } from "../../src/cycle/calendar.js";
import { FINGERPRINT_CHANGED } from "../../src/cycle/fingerprint.js";
import { IntegrationError } from "../../src/integrations/http.js";
import { MauticReader } from "../../src/integrations/mautic.js";
import { MauticPublisher } from "../../src/integrations/mautic-publish.js";
import { type ContentPlan, StrapiClient } from "../../src/integrations/strapi.js";
import { toIsoJst } from "../../src/time.js";
import { makeConfig, makeCtx, proposalText, tempDir, writeAt } from "../helpers/runner.js";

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

describe("cycle-collect の配信を待つ distributable", () => {
  const SHA = "d".repeat(40);
  const ARTICLE = "https://comegin.example/blog/kiroku/";

  /** 「実行した」の distributable と deploy の項目を置く。first は先に作る方（一覧の順が変わる） */
  function setupBoth(first: "distributable" | "deploy") {
    const { ctx, cycleId } = setup({ withRun: false });
    const executed = (kind: "distributable" | "deploy", preview: CycleItemPreview, sourceRef: string, proposalId: string | null) => {
      const item = ctx.cycles.upsertItem({ cycleId, kind, stage: "draft", sourceRef, proposalId, title: kind, summary: kind, evidence: [], preview, state: "awaiting_review" });
      ctx.cycles.transition(item.itemId, ["awaiting_review"], "approved", null);
      ctx.cycles.transition(item.itemId, ["approved"], "executed", null);
      return item.itemId;
    };
    const makeDistributable = () =>
      executed(
        "distributable",
        {
          kind: "distributable",
          documentId: "doc1",
          slug: "kiroku",
          titleText: "Plugin",
          description: "説明",
          markdown: "本文",
          coverUrl: "https://cms.example.com/uploads/cover.png",
          draftUpdatedAt: "2020-01-02T10:00:00+09:00",
          theme: "care-plan",
          version: 1,
          reader: "welfare_partner",
          pluginChanged: true,
          assets: [],
          lostKinds: [],
          plugin: null,
        },
        "PRP-2026-0010",
        "PRP-2026-0010",
      );
    const makeDeploy = () => {
      const id = executed(
        "deploy",
        { kind: "deploy", commitSha: SHA, lighthouse: { performance: 1, accessibility: 1, bestPractices: 1, seo: 1 }, changes: [ARTICLE], blocked: null, distPath: "/nonexistent/dist" },
        "deploy:ddd:1",
        null,
      );
      ctx.kv.set(itemSnapshotKey("deploy:ddd:1"), JSON.stringify([{ documentId: "doc1", slug: "kiroku", publishedAt: "2020-01-03T10:00:00+09:00", updatedAt: "2020-01-03T10:00:00+09:00" }]));
      return id;
    };
    let distributableId: string;
    let deployId: string;
    if (first === "distributable") {
      distributableId = makeDistributable();
      deployId = makeDeploy();
    } else {
      deployId = makeDeploy();
      distributableId = makeDistributable();
    }
    vi.mocked(StrapiClient.prototype.getArticle).mockResolvedValue({
      documentId: "doc1", slug: "kiroku", title: "Plugin", description: "説明", publishedAt: "2020-01-03T10:00:00+09:00",
      updatedAt: "2020-01-03T10:00:00+09:00", cover: { id: 1, url: "/uploads/cover.png" }, blocks: [],
    });
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => new Response(String(url).includes("_build.json") ? JSON.stringify({ commit: SHA }) : "ok")));
    return { ctx, distributableId, deployId };
  }

  it.each(["distributable", "deploy"] as const)("入力: %s の項目が先にあっても、1 回の実行で両方を確かめ、反映は 1 回だけ数える", async (first) => {
    const { ctx, distributableId, deployId } = setupBoth(first);
    const result = (await run(ctx)) as { summary: string };
    expect(ctx.cycles.getItem(distributableId)!.state).toBe("confirmed");
    expect(ctx.cycles.getItem(distributableId)!.reflectedAt).not.toBeNull();
    expect(ctx.cycles.getItem(deployId)!.stateReason).toBe("確かめた。含まれる E-13: PRP-2026-0010");
    expect(result.summary).toContain("確かめた 2・確かめられなかった 0・反映を記録した E-13 1");
    // 配布物の公開版を読むのは 1 回だけ（配信の確認の中で確かめ直した後は、確かめ直さない）
    expect(StrapiClient.prototype.getArticle).toHaveBeenCalledOnce();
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

/** 承認済みの E-13 を main に置く */
function writeProposal(id: string, kind: string, identifier: string, description: string) {
  const content = proposalText({ id, state: "approved", identifier })
    .replace("kind: technical_seo", `kind: ${kind}`)
    .replace('description: "変更の説明"', `description: ${JSON.stringify(description)}`);
  writeAt(`${dir}/main`, `docs/proposals/${id}.md`, content);
}

const BUILDER_PRP = "PRP-2026-0010";
const BUILDER_RUN = "01K6PZ3T8Q4M2N7R9S5V1W3X8A";

/** 作業場の原稿（manifest.yaml。zip と表紙） */
const writeBuilderManifest = () =>
  writeAt(
    `${dir}/worktree`,
    `campaign-assets/${BUILDER_PRP}/manifest.yaml`,
    [`proposal_id: ${BUILDER_PRP}`, "article_document_id: doc1", "files:", "  - { name: care-plan, description: Plugin 一式, format: zip, source: plugin }", "cover:", "  source: cover.png", "  alt: 表紙", ""].join("\n"),
  );

/** 承認済みの distributable の E-13・準備中の項目・success の distributable-builder の実行 */
function builderRun(targetIds: string[]) {
  const { ctx, cycleId } = setup({ withRun: false });
  writeProposal(BUILDER_PRP, "distributable", "distributable:care-plan@v1", "読者: welfare_partner\n版: 新規\nPlugin の変更: あり\n記録の下書きを助ける Plugin");
  const item = ctx.cycles.upsertItem({
    cycleId,
    kind: "distributable",
    stage: "draft",
    sourceRef: BUILDER_PRP,
    proposalId: BUILDER_PRP,
    title: "配布物",
    summary: "配布物",
    evidence: [],
    preview: { kind: "pending" },
  });
  ctx.runs.insertRunning({ runId: BUILDER_RUN, jobId: "cycle-distributable", agentName: "distributable-builder", builtin: null, trigger: "proposal", startedAt: toIsoJst() });
  ctx.runs.finish(BUILDER_RUN, {
    finishedAt: toIsoJst(),
    outcome: "success",
    summary: "作った",
    summaryRedacted: false,
    targetIds,
    skipReason: null,
    failureClass: null,
    sdkSubtype: null,
    costUsd: null,
  });
  return { ctx, item };
}

describe("cycle-collect の distributable の作用の実行（正常系）", () => {
  it("入力: distributable-builder の実行から distributable の項目が awaiting_review になる", async () => {
    writeBuilderManifest();
    const { ctx, item } = builderRun([BUILDER_PRP, "created:article=doc1", `created:assets=campaign-assets/${BUILDER_PRP}`]);
    await run(ctx);
    const after = ctx.cycles.getItem(item.itemId)!;
    expect(after.state).toBe("awaiting_review");
    expect(after.preview).toMatchObject({ kind: "distributable", documentId: "doc1", slug: "kiroku", theme: "care-plan", version: 1, reader: "welfare_partner", pluginChanged: true, lostKinds: [], plugin: null });
  });
});

describe("cycle-collect の distributable の作用の実行（異常系）", () => {
  it("入力: CREATED: が無い success は failed_check", async () => {
    const { ctx, item } = builderRun([BUILDER_PRP]);
    await run(ctx);
    expect(ctx.cycles.getItem(item.itemId)).toMatchObject({ state: "failed_check", preview: { kind: "pending" } });
  });

  it("入力: 記事の ID が無い成果物は準備中のまま理由を残す", async () => {
    const { ctx, item } = builderRun([BUILDER_PRP, `created:assets=campaign-assets/${BUILDER_PRP}`]);
    await run(ctx);
    const after = ctx.cycles.getItem(item.itemId)!;
    expect(after).toMatchObject({ state: "preparing", preview: { kind: "pending" } });
    expect(after.stateReason).toContain("CREATED: article=");
  });

  it("入力: 原稿（manifest.yaml）が無ければ準備中のまま理由を残す", async () => {
    const { ctx, item } = builderRun([BUILDER_PRP, "created:article=doc1"]);
    await run(ctx);
    const after = ctx.cycles.getItem(item.itemId)!;
    expect(after).toMatchObject({ state: "preparing", preview: { kind: "pending" } });
    expect(after.stateReason).toContain("manifest.yaml が無い");
  });

  it("サーバ: 公開版を読めないときは中身を作らない（準備中のまま）", async () => {
    writeBuilderManifest();
    vi.spyOn(StrapiClient.prototype, "getArticle").mockImplementation(async (_id: string, status: "draft" | "published") => {
      if (status === "published") throw new IntegrationError("unreachable", "Strapi: 読み取り（HTTP 503）");
      return { documentId: "doc1", slug: "kiroku", title: "題", description: "説明", publishedAt: null, updatedAt: "2026-12-24T10:00:00.000Z", cover: null, blocks: [] };
    });
    const { ctx, item } = builderRun([BUILDER_PRP, "created:article=doc1"]);
    await run(ctx);
    expect(ctx.cycles.getItem(item.itemId)).toMatchObject({ state: "preparing", preview: { kind: "pending" } });
  });
});

const LINK = `https://comegin.example/blog/kiroku/?utm_source=mautic&utm_medium=email&utm_campaign=${PROPOSAL}`;

/** 公開済みの記事の一覧と、そのリンクを持つメール */
function introducingSources() {
  vi.spyOn(StrapiClient.prototype, "listPublishedArticles").mockResolvedValue([
    { documentId: "doc9", slug: "kiroku", publishedAt: "2026-12-20T00:00:00.000Z", updatedAt: "2026-12-20T00:00:00.000Z" },
  ]);
  vi.spyOn(MauticReader.prototype, "getRaw").mockImplementation(async (resource: Resource) =>
    resource === "emails" ? { ...raw.emails, customHtml: `<a href="${LINK}">読む</a>` } : raw[resource],
  );
}

describe("cycle-collect の公開済みの記事を紹介する campaign（正常系）", () => {
  it("入力: E-13 に「紹介する記事:」があれば、記事を作らない実行から introduces の campaign になる", async () => {
    introducingSources();
    const { ctx, cycleId } = setup({ withRun: false });
    writeProposal(PROPOSAL, "email_campaign", "segment:email-optin#kiroku@v1", "読者: midsize_owner\n紹介する記事: /blog/kiroku/\n公開した記事を案内する");
    const runId = "01K6PZ3T8Q4M2N7R9S5V1W3X8B";
    ctx.runs.insertRunning({ runId, jobId: "cycle-campaign", agentName: "campaign-planner", builtin: null, trigger: "proposal", startedAt: toIsoJst() });
    ctx.runs.finish(runId, {
      finishedAt: toIsoJst(),
      outcome: "success",
      summary: "作った",
      summaryRedacted: false,
      targetIds: [PROPOSAL, "created:email=12", "created:campaign=5"],
      skipReason: null,
      failureClass: null,
      sdkSubtype: null,
      costUsd: null,
    });
    await run(ctx);
    const item = ctx.cycles.findItem("campaign", PROPOSAL)!;
    expect(item.cycleId).toBe(cycleId);
    expect(item.state).toBe("awaiting_review");
    expect(item.preview).toMatchObject({ kind: "campaign", introduces: true, articleDocumentId: "doc9", linkUrl: LINK, assets: [] });
  });

  it("入力: introduces の campaign の作り直しは、中身のリンク先の slug で公開済みの記事を引く", async () => {
    introducingSources();
    const { ctx, cycleId } = setup({ withRun: false });
    const item = ctx.cycles.upsertItem({
      cycleId,
      kind: "campaign",
      stage: "draft",
      sourceRef: PROPOSAL,
      proposalId: PROPOSAL,
      title: "キャンペーン",
      summary: "キャンペーン",
      evidence: [],
      preview: { ...oldPreview, introduces: true, linkUrl: LINK, articleDocumentId: "doc9", coverUrl: null },
      state: "awaiting_review",
    });
    ctx.cycles.transition(item.itemId, ["awaiting_review"], "approved", null);
    ctx.cycles.transition(item.itemId, ["approved"], "failed_check", FINGERPRINT_CHANGED);
    await run(ctx);
    const after = ctx.cycles.getItem(item.itemId)!;
    expect(after.state).toBe("awaiting_review");
    expect(after.preview).toMatchObject({ kind: "campaign", introduces: true, articleDocumentId: "doc9", emailSubject: "OK の後に変えた件名", assets: [] });
    expect(StrapiClient.prototype.getArticle).not.toHaveBeenCalled();
  });
});

const SUPPORT_PRP = "PRP-2026-0009";
const SLUG = "care-wage";
const THEME = "care-plan";
const SUPPORT_REF = `${SUPPORT_PRP}#${SLUG}`;
const DOC = "doc1";

/** 承認済みの distributable の E-13（支える記事は 1 件まで）を main に置く */
function writeSupportProposal(id = SUPPORT_PRP, slug = SLUG) {
  const supports = [{ slug, query: "処遇改善加算 要件", question: `${slug} の問い` }];
  const content = proposalText({ id, state: "approved", identifier: `distributable:${THEME}@v1` })
    .replace("kind: technical_seo", "kind: distributable")
    .replace('description: "変更の説明"', `description: ${JSON.stringify("読者: welfare_partner\n版: 新規\nPlugin の変更: あり\n説明")}`)
    .replace("  diff_ref: null", `  explainer: { query: 処遇改善加算, question: 何を確かめればよいか }\n  support_articles: ${JSON.stringify(supports)}\n  diff_ref: null`);
  writeAt(`${dir}/main`, `docs/proposals/${id}.md`, content);
}

/** 支える記事の下書き。body を本文にする */
function draftArticle(body: string) {
  vi.mocked(StrapiClient.prototype.getArticle).mockResolvedValue({
    documentId: DOC,
    slug: SLUG,
    title: "支える記事",
    description: "説明",
    publishedAt: null,
    updatedAt: "2027-01-12T10:00:00.000Z",
    cover: { id: 1, url: "/uploads/cover.png" },
    blocks: [{ __component: "shared.rich-text", body }],
  });
}

const publishedSlugs = (slugs: string[]) =>
  vi
    .spyOn(StrapiClient.prototype, "listPublishedArticles")
    .mockResolvedValue(slugs.map((slug) => ({ documentId: `d-${slug}`, slug, publishedAt: "2027-01-12T00:00:00.000Z", updatedAt: "2027-01-12T00:00:00.000Z" })));

let runSeq = 0;
/** 終わった作用の実行を記録する */
function actionRun(ctx: ReturnType<typeof setup>["ctx"], agentName: string, targetIds: string[], outcome: NonNullable<RunRecord["outcome"]> = "success") {
  const runId = `01K6PZ3T8Q4M2N7R9S5V1W40${String(++runSeq).padStart(2, "0")}`;
  ctx.runs.insertRunning({ runId, jobId: "cycle-support-article", agentName, builtin: null, trigger: "proposal", startedAt: toIsoJst() });
  ctx.runs.finish(runId, {
    finishedAt: toIsoJst(),
    outcome,
    summary: "作った",
    summaryRedacted: false,
    targetIds,
    skipReason: null,
    failureClass: null,
    sdkSubtype: null,
    costUsd: null,
  });
}

function supportSetupItem(
  ctx: ReturnType<typeof setup>["ctx"],
  cycleId: string,
  kind: CycleItemKind,
  sourceRef: string,
  preview: CycleItemPreview = { kind: "pending" },
  state: CycleItem["state"] = "preparing",
): CycleItem {
  return ctx.cycles.upsertItem({ cycleId, kind, stage: "draft", sourceRef, proposalId: sourceRef.split("#")[0]!, title: "項目", summary: "項目", evidence: [], preview, state });
}

const waitingPreview = (documentId = DOC): CycleItemPreview => ({
  kind: "article",
  documentId,
  slug: SLUG,
  titleText: "支える記事",
  description: "説明",
  coverUrl: "https://cms.example.com/uploads/cover.png",
  bodyMarkdown: "本文",
  explainer: { path: `/blog/${THEME}/`, published: false, linked: true },
});

const SUPPORT_TARGETS = [SUPPORT_PRP, `support:${SLUG}`, `created:article=${DOC}`];
const LINKED_BODY = `詳しくは [解説](/blog/${THEME}/) を参照。`;

describe("actionRefOf", () => {
  const run = (targetIds: string[]) => ({ targetIds, startedAt: toIsoJst() }) as RunRecord;

  describe("正常系", () => {
    it("support:<slug> のある実行は <proposal_id>#<slug>", () => {
      expect(actionRefOf(run([SUPPORT_PRP, "support:x"]), "article", [])).toEqual({ proposalId: SUPPORT_PRP, sourceRef: `${SUPPORT_PRP}#x` });
    });

    it("support: の無い実行は proposal_id", () => {
      expect(actionRefOf(run([SUPPORT_PRP]), "article", [])).toEqual({ proposalId: SUPPORT_PRP, sourceRef: SUPPORT_PRP });
    });
  });

  describe("異常系", () => {
    it("空入力: targetIds が空なら、同じ時刻に作られた同じ種類の項目の sourceRef を返す", () => {
      const { ctx, cycleId } = setup({ withRun: false });
      const distributable = supportSetupItem(ctx, cycleId, "distributable", SUPPORT_PRP);
      const support = supportSetupItem(ctx, cycleId, "article", SUPPORT_REF);
      expect(actionRefOf(run([]), "article", [distributable, support])).toEqual({ proposalId: SUPPORT_PRP, sourceRef: SUPPORT_REF });
      expect(actionRefOf(run([]), "distributable", [support, distributable])).toEqual({ proposalId: SUPPORT_PRP, sourceRef: SUPPORT_PRP });
    });

    it.each([
      ["改修案の反映", "2027-01-12T02:15:00+09:00", "PRP-2026-0008"],
      ["支える記事", "2027-01-12T02:15:20+09:00", SUPPORT_REF],
    ])("空入力: targetIds が空で 60 秒以内に article が 2 件あれば、開始にいちばん近い%sの項目を選ぶ", (_label, startedAt, expected) => {
      const item = (sourceRef: string, createdAt: string) =>
        ({ kind: "article", sourceRef, proposalId: sourceRef.split("#")[0]!, createdAt }) as CycleItem;
      const items = [item("PRP-2026-0008", "2027-01-12T02:15:00+09:00"), item(SUPPORT_REF, "2027-01-12T02:15:20+09:00")];
      for (const recent of [items, [...items].reverse()]) {
        expect(actionRefOf({ targetIds: [], startedAt } as unknown as RunRecord, "article", recent)?.sourceRef).toBe(expected);
      }
    });

    it("空入力: targetIds が空で、同じ時刻の項目が無ければ null", () => {
      expect(actionRefOf(run([]), "article", [])).toBeNull();
    });
  });
});

describe("cycle-collect の支える記事（正常系）", () => {
  it("支える記事の実行は <proposal_id>#<slug> の項目を awaiting_review にし、解説記事の状態を入れる（配布物の項目は変えない）", async () => {
    draftArticle(LINKED_BODY);
    publishedSlugs([]);
    const { ctx, cycleId } = setup({ withRun: false });
    writeSupportProposal();
    const distributable = supportSetupItem(ctx, cycleId, "distributable", SUPPORT_PRP);
    const support = supportSetupItem(ctx, cycleId, "article", SUPPORT_REF);
    actionRun(ctx, "content-writer", SUPPORT_TARGETS);
    await run(ctx);
    const after = ctx.cycles.getItem(support.itemId)!;
    expect(after.state).toBe("awaiting_review");
    expect(after.preview).toMatchObject({ kind: "article", documentId: DOC, explainer: { path: `/blog/${THEME}/`, published: false, linked: true } });
    expect(ctx.cycles.getItem(distributable.itemId)).toMatchObject({ state: "preparing", updatedAt: distributable.updatedAt });
  });

  it("項目が無ければ article・draft で作る（配布物の E-13 の支える記事）", async () => {
    draftArticle("本文だけ");
    publishedSlugs([THEME]);
    const { ctx, cycleId } = setup({ withRun: false });
    writeSupportProposal();
    actionRun(ctx, "content-writer", SUPPORT_TARGETS);
    await run(ctx);
    expect(ctx.cycles.findItem("article", SUPPORT_REF)).toMatchObject({
      cycleId,
      stage: "draft",
      proposalId: SUPPORT_PRP,
      title: `${SUPPORT_PRP} の支える記事: ${SLUG} の問い`,
      state: "awaiting_review",
      preview: { explainer: { published: true, linked: false } },
    });
    expect(ctx.cycles.findItem("article", SUPPORT_PRP)).toBeNull();
  });

  it("解説記事の公開は、作った実行が対象の期間から外れた後の cycle-collect でも中身に反映する", async () => {
    draftArticle(LINKED_BODY);
    publishedSlugs([THEME]);
    const { ctx, cycleId } = setup({ withRun: false });
    writeSupportProposal();
    const support = supportSetupItem(ctx, cycleId, "article", SUPPORT_REF, waitingPreview(), "awaiting_review");
    await run(ctx);
    const after = ctx.cycles.getItem(support.itemId)!;
    expect(after.state).toBe("awaiting_review");
    expect(after.preview).toMatchObject({ explainer: { published: true, linked: true } });
    expect(StrapiClient.prototype.getArticle).toHaveBeenCalledWith(DOC, "draft", expect.anything());
  });

  it("公開済みの記事の一覧は、1 回の実行で 1 度だけ読む（実行のある項目は 1 回だけ中身を作る）", async () => {
    draftArticle(LINKED_BODY);
    const list = publishedSlugs([THEME]);
    const { ctx, cycleId } = setup({ withRun: false });
    writeSupportProposal();
    writeSupportProposal("PRP-2026-0010", "second-article");
    supportSetupItem(ctx, cycleId, "article", SUPPORT_REF);
    const second = supportSetupItem(ctx, cycleId, "article", "PRP-2026-0010#second-article", waitingPreview("doc2"), "awaiting_review");
    actionRun(ctx, "content-writer", SUPPORT_TARGETS);
    await run(ctx);
    expect(list).toHaveBeenCalledOnce();
    expect(StrapiClient.prototype.getArticle).toHaveBeenCalledTimes(2);
    expect(ctx.cycles.getItem(second.itemId)!.preview).toMatchObject({ explainer: { published: true } });
  });
});

describe("cycle-collect の支える記事（異常系）", () => {
  it("サーバ: 公開済みの記事の一覧を読めなければ中身を作らず、準備中にして理由を残す。次の実行で作り直す", async () => {
    draftArticle(LINKED_BODY);
    const list = publishedSlugs([THEME]);
    list.mockRejectedValue(new IntegrationError("unreachable", "Strapi: 届かない"));
    const { ctx, cycleId } = setup({ withRun: false });
    writeSupportProposal();
    const support = supportSetupItem(ctx, cycleId, "article", SUPPORT_REF, waitingPreview(), "awaiting_review");
    const result = (await run(ctx)) as { outcome: string; summary: string };
    const failed = ctx.cycles.getItem(support.itemId)!;
    expect(failed).toMatchObject({ state: "preparing", preview: waitingPreview() });
    expect(failed.stateReason).toContain("公開済みの記事の一覧を読めない");
    expect(result.outcome).toBe("partial");
    expect(result.summary).toContain("公開済みの記事の一覧を読めない");

    list.mockResolvedValue([{ documentId: "d", slug: THEME, publishedAt: "2027-01-12T00:00:00.000Z", updatedAt: "2027-01-12T00:00:00.000Z" }]);
    await run(ctx);
    // 承認待ちに戻ったら、読めなかったときの理由は残さない
    expect(ctx.cycles.getItem(support.itemId)).toMatchObject({ state: "awaiting_review", stateReason: null, preview: { explainer: { published: true } } });
  });

  it("入力: 作用の実行から中身を入れて承認待ちに戻すときも、準備中の理由を消す", async () => {
    draftArticle(LINKED_BODY);
    publishedSlugs([THEME]);
    const { ctx, cycleId } = setup({ withRun: false });
    writeSupportProposal();
    const support = supportSetupItem(ctx, cycleId, "article", SUPPORT_REF);
    ctx.cycles.transition(support.itemId, ["preparing"], "preparing", "公開済みの記事の一覧を読めないため、解説記事の公開を確かめられない");
    actionRun(ctx, "content-writer", SUPPORT_TARGETS);
    await run(ctx);
    expect(ctx.cycles.getItem(support.itemId)).toMatchObject({ state: "awaiting_review", stateReason: null });
  });

  it("入力: 差し戻した支える記事の理由は消さない", async () => {
    draftArticle(LINKED_BODY);
    publishedSlugs([THEME]);
    const { ctx, cycleId } = setup({ withRun: false });
    writeSupportProposal();
    const support = supportSetupItem(ctx, cycleId, "article", SUPPORT_REF, waitingPreview(), "awaiting_review");
    ctx.cycles.transition(support.itemId, ["awaiting_review"], "rejected", "内容が違う");
    actionRun(ctx, "content-writer", SUPPORT_TARGETS);
    await run(ctx);
    expect(ctx.cycles.getItem(support.itemId)).toMatchObject({ state: "rejected", stateReason: "内容が違う" });
  });

  it("入力: E-13 が main に無ければ、解説記事を確かめられないので準備中にする", async () => {
    draftArticle(LINKED_BODY);
    publishedSlugs([THEME]);
    const { ctx, cycleId } = setup({ withRun: false });
    const support = supportSetupItem(ctx, cycleId, "article", SUPPORT_REF, waitingPreview(), "awaiting_review");
    await run(ctx);
    const after = ctx.cycles.getItem(support.itemId)!;
    expect(after.state).toBe("preparing");
    expect(after.stateReason).toContain("E-13");
  });

  it("入力: 直近の実行の結果に記事の ID が無くて準備中にした項目は、同じ実行で作り直して承認待ちに戻さない", async () => {
    draftArticle(LINKED_BODY);
    publishedSlugs([THEME]);
    const { ctx, cycleId } = setup({ withRun: false });
    writeSupportProposal();
    const item = supportSetupItem(ctx, cycleId, "article", SUPPORT_REF, waitingPreview(), "awaiting_review");
    // 成果物はあるが記事の ID が無い（成果物が 1 つも無い実行は「失敗」で、OK 待ちの項目には触れない）
    actionRun(ctx, "content-writer", [SUPPORT_PRP, `support:${SLUG}`, "created:file=a.md"]);
    await run(ctx);
    expect(ctx.cycles.getItem(item.itemId)).toMatchObject({ state: "preparing" });
    expect(ctx.cycles.getItem(item.itemId)!.stateReason).toContain("記事の ID");
  });

  it("入力: OK 済みの支える記事は作り直さない", async () => {
    draftArticle(LINKED_BODY);
    publishedSlugs([THEME]);
    const { ctx, cycleId } = setup({ withRun: false });
    writeSupportProposal();
    const item = supportSetupItem(ctx, cycleId, "article", SUPPORT_REF, waitingPreview(), "awaiting_review");
    ctx.cycles.transition(item.itemId, ["awaiting_review"], "approved", null);
    const before = ctx.cycles.getItem(item.itemId)!;
    await run(ctx);
    expect(ctx.cycles.getItem(item.itemId)).toMatchObject({ state: "approved", updatedAt: before.updatedAt, preview: waitingPreview() });
  });

  it.each([
    ["content-writer", "article", "distributable"],
    ["distributable-builder", "distributable", "article"],
  ] as const)("空入力: targetIds が空の %s の失敗は、%s の項目だけを failed_check にする", async (agent, failedKind, keptKind) => {
    const { ctx, cycleId } = setup({ withRun: false });
    writeSupportProposal();
    const items = {
      distributable: supportSetupItem(ctx, cycleId, "distributable", SUPPORT_PRP),
      article: supportSetupItem(ctx, cycleId, "article", SUPPORT_REF),
    };
    actionRun(ctx, agent, [], "failure");
    await run(ctx);
    expect(ctx.cycles.getItem(items[failedKind].itemId)!.state).toBe("failed_check");
    expect(ctx.cycles.getItem(items[keptKind].itemId)!.state).toBe("preparing");
  });
});

describe("cycle-collect のテーマの記事の企画（ADR-42。2026-12-29）", () => {
  const plan = (phrase: string, planState: string, overrides: Partial<ContentPlan> = {}): ContentPlan => ({
    documentId: `plan-${phrase === "処遇改善加算" ? "e" : "s"}`,
    phrase,
    monthlyVolume: 320,
    titleDraft: "題",
    outline: "構成",
    planState,
    articleDocumentId: null,
    articleSlug: null,
    updatedAt: "2027-01-12T00:00:00.000Z",
    ...overrides,
  });
  const explainer = (state: string) => plan("処遇改善加算", state);
  const support = (state: string) => plan("処遇改善加算 要件", state);

  /** 企画の項目を置いて 1 回集める */
  async function collect(plans: ContentPlan[] | Error, state: CycleItem["state"] = "preparing", before?: (ctx: ReturnType<typeof setup>["ctx"]) => void) {
    writeSupportProposal();
    const { ctx, cycleId } = setup({ withRun: false });
    const item = supportSetupItem(ctx, cycleId, "plan", SUPPORT_PRP, { kind: "pending" }, state);
    before?.(ctx);
    const list = vi.spyOn(StrapiClient.prototype, "listContentPlans");
    if (plans instanceof Error) list.mockRejectedValue(plans);
    else list.mockResolvedValue(plans);
    const result = (await run(ctx)) as { outcome: string; summary: string };
    return { ctx, item, result, list, after: () => ctx.cycles.getItem(item.itemId)! };
  }

  describe("正常系", () => {
    it("起案された企画を、語句・状態・構成案・Strapi のリンクと一緒に承認待ちで出す", async () => {
      const { after, list } = await collect([explainer("drafted"), support("drafted")]);
      expect(list.mock.calls[0]![0]).toEqual(["処遇改善加算", "処遇改善加算 要件"]);
      expect(after()).toMatchObject({
        state: "awaiting_review",
        stateReason: null,
        preview: {
          kind: "plan",
          plans: [
            {
              role: "explainer",
              query: "処遇改善加算",
              state: "waiting",
              outline: "構成",
              monthlyVolume: 320,
              adminUrl: "https://cms.example.com/admin/content-manager/collection-types/api::content-plan.content-plan/plan-e",
            },
            { role: "support", slug: SLUG, state: "waiting" },
          ],
        },
      });
    });

    it("人が Strapi で全部を承認したら confirmed にし、反映（公開サイトに出た）とは数えない", async () => {
      const { after } = await collect([explainer("approved"), support("approved")], "awaiting_review");
      expect(after()).toMatchObject({ state: "confirmed", reflectedAt: null });
    });

    it("支える記事だけが差し戻しなら、テーマは解説記事だけで進む", async () => {
      expect((await collect([explainer("approved"), support("sent_back")])).after().state).toBe("confirmed");
    });

    it("差し戻した後に直して承認したら、項目も戻る", async () => {
      expect((await collect([explainer("approved"), support("approved")], "rejected")).after().state).toBe("confirmed");
    });

    it("変わっていなければ、次の回は項目を書かない", async () => {
      const { ctx, after } = await collect([explainer("drafted"), support("drafted")]);
      const before = after();
      const upsert = vi.spyOn(ctx.cycles, "upsertItem");
      await run(ctx);
      expect(upsert).not.toHaveBeenCalled();
      expect(after()).toEqual(before);
    });

    it("企画を書いている途中（content-planner が実行中）の項目には触れない", async () => {
      const { after } = await collect([], "preparing", (ctx) =>
        ctx.runs.insertRunning({ runId: "01K6PZ3T8Q4M2N7R9S5V1W3X8A", jobId: "cycle-content-plan", agentName: "content-planner", builtin: null, trigger: "proposal", startedAt: toIsoJst() }),
      );
      expect(after().state).toBe("preparing");
    });
  });

  describe("異常系", () => {
    it("入力: 解説記事の企画ができていなければ failed_check にして、やり直し方を出す", async () => {
      const { after } = await collect([support("drafted")]);
      expect(after().state).toBe("failed_check");
      expect(after().stateReason).toContain("cycle-content-plan");
    });

    it("入力: 解説記事の企画が差し戻しなら、テーマを rejected にする", async () => {
      expect((await collect([explainer("sent_back"), support("approved")])).after().state).toBe("rejected");
    });

    it("入力: 企画ができないまま人が閉じたテーマは、閉じたままにする", async () => {
      expect((await collect([], "rejected")).after().state).toBe("rejected");
    });

    it("入力: 捨てたテーマと同じ語句の新しい E-13 の企画が承認されても、捨てたほうは閉じたままにする", async () => {
      const { after } = await collect([explainer("approved"), support("approved")], "rejected", () => writeSupportProposal("PRP-2026-0099", "again"));
      expect(after().state).toBe("rejected");
    });

    it("サーバ: 企画を読めなければ項目を変えず、要約に残す", async () => {
      const { after, result } = await collect(new IntegrationError("上流 5xx", "upstream_5xx"), "awaiting_review");
      expect(after().state).toBe("awaiting_review");
      expect(result.summary).toContain("記事の企画");
    });
  });
});
