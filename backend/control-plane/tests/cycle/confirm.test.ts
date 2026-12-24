// 配信（deploy）の確認の後のきっかけ（confirm.ts の confirmExecutedItem → runCampaignSend）。
// 送信の判定と送る処理は vi.mock で差し替える。公開サイトの /_build.json と URL の確認は ConfirmDeps の差し替え、周の項目は :memory: の E-15。
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ControlPlaneConfig } from "../../src/config.js";
import type { CycleItem, CycleItemKind, CycleItemPreview } from "../../src/contract.js";
import { buildConfirmDeps, type ConfirmDeps, confirmExecutedItem } from "../../src/cycle/confirm.js";
import { makeConfig, makeCtx } from "../helpers/runner.js";

const mocks = vi.hoisted(() => ({ runCampaignSend: vi.fn() }));

vi.mock("../../src/cycle/campaign-send.js", () => ({ runCampaignSend: mocks.runCampaignSend, recordSentCount: vi.fn() }));

const SITE = "https://comegin.example";
const SHA = "a".repeat(40);
const SENT = {
  outcomes: [{ itemId: "item-sent", proposalId: "PRP-2026-0003", result: "sent", blockers: [], reason: null, segmentCount: 8 }],
  summary: "PRP-2026-0003 を送った（セグメント email-optin、8 件）",
};

const deployPreview: CycleItemPreview = {
  kind: "deploy",
  commitSha: SHA,
  lighthouse: { performance: 1, accessibility: 1, bestPractices: 1, seo: 1 },
  changes: [`${SITE}/blog/kiroku/`],
  blocked: null,
  distPath: "/nonexistent/dist",
};

const campaignPreview: CycleItemPreview = {
  kind: "campaign",
  articleDocumentId: "doc1",
  linkUrl: `${SITE}/blog/kiroku/?utm_source=mautic`,
  emailId: 12,
  emailSubject: "件名",
  emailBody: "本文",
  fromName: "ComeGin",
  fromAddress: "info@example.com",
  campaignId: 5,
  segmentId: 3,
  segmentName: "email-optin",
  segmentCount: 8,
  fingerprint: "0".repeat(64),
  assets: [],
  coverPendingFileId: null,
  coverUrl: null,
};

const FULL: Partial<ControlPlaneConfig> = {
  siteUrl: SITE,
  mautic: { baseUrl: "https://mautic.example.com", clientId: "read-id", clientSecret: "read-secret" },
  mauticPublish: { baseUrl: "https://mautic.example.com", clientId: "publish-id", clientSecret: "publish-secret" },
  campaignSend: { ready: true, segmentId: 3, hours: { from: 9, to: 23 } },
};

function setup(overrides: Partial<ControlPlaneConfig> = {}, kind: CycleItemKind = "deploy", preview: CycleItemPreview = deployPreview) {
  const ctx = makeCtx(makeConfig({ ...FULL, ...overrides }));
  ctx.cycles.openCycle("C-2026-12-21", "2026-12-21T00:00:00+09:00", "2027-01-04T00:00:00+09:00", false);
  const item = ctx.cycles.upsertItem({
    cycleId: "C-2026-12-21",
    kind,
    stage: "deploy",
    sourceRef: "source-1",
    proposalId: null,
    title: "項目",
    summary: "項目",
    evidence: [],
    preview,
    state: "awaiting_review",
  });
  ctx.cycles.transition(item.itemId, ["awaiting_review"], "approved", null);
  ctx.cycles.transition(item.itemId, ["approved"], "executed", "実行した");
  const controller = new AbortController();
  const deps: ConfirmDeps = {
    ...buildConfirmDeps(ctx, controller.signal),
    buildCommit: vi.fn(async () => SHA),
    httpStatus: vi.fn(async () => 200),
  };
  const current = (): CycleItem => ctx.cycles.getItem(item.itemId)!;
  return { ctx, deps, item: current(), current, signal: controller.signal };
}

beforeEach(() => {
  mocks.runCampaignSend.mockReset();
  mocks.runCampaignSend.mockResolvedValue(SENT);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("配信の確認の後の campaign-send（正常系）", () => {
  it("deploy が confirmed になったら runCampaignSend を呼び、結果を返す", async () => {
    const { ctx, deps, item, current, signal } = setup();
    let stateAtSend: string | null = null;
    mocks.runCampaignSend.mockImplementation(async () => {
      stateAtSend = current().state;
      return SENT;
    });
    await expect(confirmExecutedItem(ctx, item, deps)).resolves.toEqual({ ok: true, send: SENT });
    expect(mocks.runCampaignSend).toHaveBeenCalledExactlyOnceWith(ctx, signal);
    // 送信の判定は、確かめ済みの deploy の記事の URL を見るので、confirmed にした後で呼ぶ
    expect(stateAtSend).toBe("confirmed");
  });

  it("入力: E-15 の実行記録は作らない", async () => {
    const { ctx, deps, item } = setup();
    await confirmExecutedItem(ctx, item, deps);
    expect(ctx.runs.startedSince("2000-01-01T00:00:00+09:00")).toEqual([]);
  });
});

describe("配信の確認の後の campaign-send（呼ばない・失敗）", () => {
  it("入力: deploy が failed_check なら呼ばない", async () => {
    const { ctx, deps, item, current } = setup();
    deps.buildCommit = vi.fn(async () => "b".repeat(40));
    await expect(confirmExecutedItem(ctx, item, deps)).resolves.toMatchObject({ ok: false });
    expect(current().state).toBe("failed_check");
    expect(mocks.runCampaignSend).not.toHaveBeenCalled();
  });

  it("入力: campaign の確認では呼ばない", async () => {
    const { ctx, deps, item, current } = setup({}, "campaign", campaignPreview);
    deps.mautic = {
      getEmail: async () => ({ isPublished: true, sentCount: 8 }),
      getCampaign: async () => ({ isPublished: true }),
    } as unknown as ConfirmDeps["mautic"];
    await expect(confirmExecutedItem(ctx, item, deps)).resolves.toEqual({ ok: true });
    expect(current().state).toBe("confirmed");
    expect(mocks.runCampaignSend).not.toHaveBeenCalled();
  });

  it("入力: executed でない deploy には何もしない", async () => {
    const { ctx, deps, item, current } = setup();
    ctx.cycles.transition(item.itemId, ["executed"], "confirmed", "確かめた");
    await expect(confirmExecutedItem(ctx, current(), deps)).resolves.toBeNull();
    expect(mocks.runCampaignSend).not.toHaveBeenCalled();
  });

  it("入力: 確かめている間に差し戻されて confirmed にならなければ呼ばない", async () => {
    const { ctx, deps, item, current } = setup();
    ctx.cycles.transition(item.itemId, ["executed"], "rejected", "差し戻した");
    await confirmExecutedItem(ctx, item, deps);
    expect(current().state).toBe("rejected");
    expect(mocks.runCampaignSend).not.toHaveBeenCalled();
  });

  it.each([
    ["ready が false", { campaignSend: { ready: false, segmentId: 3, hours: { from: 9, to: 23 } } }],
    ["セグメントの ID が無い", { campaignSend: { ready: true, segmentId: null, hours: { from: 9, to: 23 } } }],
    ["送信の資格情報が無い", { mauticPublish: null }],
    ["読み取りの資格情報が無い", { mautic: null }],
  ] satisfies [string, Partial<ControlPlaneConfig>][])("入力: %s なら呼ばず、配信は confirmed", async (_label, overrides) => {
    const { ctx, deps, item, current } = setup(overrides);
    await expect(confirmExecutedItem(ctx, item, deps)).resolves.toEqual({ ok: true });
    expect(current().state).toBe("confirmed");
    expect(mocks.runCampaignSend).not.toHaveBeenCalled();
  });

  it("入力: SITE_URL が無ければ呼ばない", async () => {
    const { ctx, deps, item } = setup({ siteUrl: null });
    // 確認そのものは deps の siteUrl で通す（設定に無いときに送信だけを飛ばすことを見る）
    await expect(confirmExecutedItem(ctx, item, { ...deps, siteUrl: SITE })).resolves.toEqual({ ok: true });
    expect(mocks.runCampaignSend).not.toHaveBeenCalled();
  });

  it("サーバ: campaign-send が例外でも確認の結果は変えず、console.error に出す（例外の本文は出さない）", async () => {
    const { ctx, deps, item, current } = setup();
    mocks.runCampaignSend.mockRejectedValue(new Error("secret@example.com を読めない"));
    await expect(confirmExecutedItem(ctx, item, deps)).resolves.toEqual({ ok: true });
    expect(current().state).toBe("confirmed");
    const logged = vi.mocked(console.error).mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("campaign-send");
    expect(logged).not.toContain("secret@example.com");
  });
});

describe("配信の確認の後の campaign-send の signal", () => {
  it("送信の signal を渡したら、確認の signal ではなくそれで送る（確認の signal が中断されても生きている）", async () => {
    const { ctx, deps, item } = setup();
    const confirming = new AbortController();
    const sending = new AbortController();
    let sendSignal: AbortSignal | undefined;
    mocks.runCampaignSend.mockImplementation(async (_ctx: unknown, signal: AbortSignal) => {
      sendSignal = signal;
      confirming.abort();
      return SENT;
    });
    await confirmExecutedItem(ctx, item, { ...deps, signal: confirming.signal }, sending.signal);
    expect(sendSignal).toBe(sending.signal);
    expect(sendSignal!.aborted).toBe(false);
  });
});
