import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cycleCollect } from "../../src/builtin/cycle-collect.js";
import { itemSnapshotKey } from "../../src/builtin/published-article-check.js";
import type { BuiltinInput } from "../../src/context.js";
import type { CycleItem, CycleItemPreview } from "../../src/contract.js";
import { cycleOf } from "../../src/cycle/calendar.js";
import { FINGERPRINT_CHANGED } from "../../src/cycle/fingerprint.js";
import { IntegrationError } from "../../src/integrations/http.js";
import { MauticReader } from "../../src/integrations/mautic.js";
import { MauticPublisher } from "../../src/integrations/mautic-publish.js";
import { StrapiClient } from "../../src/integrations/strapi.js";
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
