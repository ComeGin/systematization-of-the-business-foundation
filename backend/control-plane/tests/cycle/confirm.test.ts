// 配信（deploy）の確認の後のきっかけ（confirm.ts の confirmExecutedItem → runCampaignSend）。
// 送信の判定と送る処理は vi.mock で差し替える。公開サイトの /_build.json と URL の確認は ConfirmDeps の差し替え、周の項目は :memory: の E-15。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEPLOYED_SHA_KEY, SNAPSHOT_KEY, itemSnapshotKey } from "../../src/builtin/published-article-check.js";
import type { ControlPlaneConfig } from "../../src/config.js";
import type { CycleItem, CycleItemKind, CycleItemPreview } from "../../src/contract.js";
import { buildConfirmDeps, type ConfirmDeps, confirmExecutedItem } from "../../src/cycle/confirm.js";
import { listRecentItems, markReflections } from "../../src/cycle/reflection.js";
import { IntegrationError } from "../../src/integrations/http.js";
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
  campaignSend: { ready: true, segmentId: 3, hours: { from: 8, to: 23 } },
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
    ["ready が false", { campaignSend: { ready: false, segmentId: 3, hours: { from: 8, to: 23 } } }],
    ["セグメントの ID が無い", { campaignSend: { ready: true, segmentId: null, hours: { from: 8, to: 23 } } }],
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

// ---------------------------------------------------------------------------
// 配布物（distributable）の確かめ。改訂では、記事の URL は前の版で既に 200 を返すので、その版を含む配信を待つ
// ---------------------------------------------------------------------------

const ARTICLE = `${SITE}/blog/kiroku/`;
const ZIP = `${SITE}/uploads/care-plan.zip`;
/** 下書きの updatedAt（確かめ・反映の基準の時刻） */
const DRAFTED = "2020-01-02T10:00:00+09:00";
/** 基準より後の公開 */
const PUBLISHED = "2020-01-03T10:00:00+09:00";
/** 基準より前の公開（前の版） */
const OLD_PUBLISHED = "2019-12-01T10:00:00+09:00";
const WAITING = "公開は確かめた。この版を含む配信（deploy の項目）を待っている";

const distributablePreview: Extract<CycleItemPreview, { kind: "distributable" }> = {
  kind: "distributable",
  documentId: "doc1",
  slug: "kiroku",
  titleText: "記録の下書きを助ける Plugin",
  description: "説明",
  markdown: "本文",
  coverUrl: "https://cms.example.com/uploads/cover.png",
  draftUpdatedAt: DRAFTED,
  theme: "care-plan",
  version: 2,
  reader: "welfare_partner",
  pluginChanged: true,
  assets: [{ name: "care-plan.zip", url: ZIP }],
  lostKinds: [],
  plugin: null,
};

const snapshotOf = (publishedAt: string) => JSON.stringify([{ documentId: "doc1", slug: "kiroku", publishedAt, updatedAt: publishedAt }]);

/** 配布物の項目（executed）を置く。publishedAt は Strapi の公開版（null は未公開） */
function setupDistributable(options: { publishedAt?: string | null; preview?: CycleItemPreview } = {}) {
  const { ctx, deps, item, current, signal } = setup({}, "distributable", options.preview ?? distributablePreview);
  const publishedAt = options.publishedAt === undefined ? PUBLISHED : options.publishedAt;
  deps.strapi = { getArticle: vi.fn(async () => ({ documentId: "doc1", publishedAt })) } as unknown as ConfirmDeps["strapi"];
  return { ctx, deps, item, current, signal };
}

/** 記事を changes に持つ配信の項目と、その時点の記事のスナップショットを置く（cycleId の周は先に開いておく） */
function addDeploy(
  ctx: ReturnType<typeof setup>["ctx"],
  sourceRef: string,
  state: "executed" | "confirmed",
  publishedAt: string,
  changes: string[] = [ARTICLE],
  { cycleId = "C-2026-12-21", commitSha = SHA }: { cycleId?: string; commitSha?: string } = {},
): CycleItem {
  const item = ctx.cycles.upsertItem({
    cycleId,
    kind: "deploy",
    stage: "deploy",
    sourceRef,
    proposalId: null,
    title: "配信",
    summary: "配信",
    evidence: [],
    preview: { ...(deployPreview as Extract<CycleItemPreview, { kind: "deploy" }>), changes, commitSha },
    state: "awaiting_review",
  });
  ctx.cycles.transition(item.itemId, ["awaiting_review"], "approved", null);
  ctx.cycles.transition(item.itemId, ["approved"], "executed", "実行した");
  if (state === "confirmed") ctx.cycles.transition(item.itemId, ["executed"], "confirmed", "確かめた");
  ctx.kv.set(itemSnapshotKey(sourceRef), snapshotOf(publishedAt));
  return ctx.cycles.getItem(item.itemId)!;
}

describe("distributable の確かめ（正常系）", () => {
  it("入力: 版を含む配信が確かめ済みで、記事と配布ファイルが 200 なら confirmed（反映の記録は markReflections）", async () => {
    const { ctx, deps, item, current } = setupDistributable();
    addDeploy(ctx, "deploy:1", "confirmed", PUBLISHED);
    await expect(confirmExecutedItem(ctx, item, deps)).resolves.toEqual({ ok: true });
    expect(current()).toMatchObject({ state: "confirmed", reflectedAt: null });
    expect(vi.mocked(deps.httpStatus!).mock.calls.map((call) => call[0])).toEqual([ARTICLE, ZIP]);
  });

  it("入力: 配信を確かめると、待っていた distributable も confirmed になり reflectedAt が入る", async () => {
    const { ctx, deps, item, current } = setupDistributable();
    await confirmExecutedItem(ctx, item, deps);
    expect(current()).toMatchObject({ state: "executed", stateReason: WAITING });

    let stateAtSend: string | null = null;
    mocks.runCampaignSend.mockImplementation(async () => {
      stateAtSend = current().state;
      return SENT;
    });
    const deploy = addDeploy(ctx, "deploy:1", "executed", PUBLISHED);
    await expect(confirmExecutedItem(ctx, deploy, deps)).resolves.toEqual({ ok: true, send: SENT });
    expect(current().state).toBe("confirmed");
    // 配布物を確かめ直してから送信の判定に進む
    expect(stateAtSend).toBe("confirmed");

    await markReflections(ctx.cycles, listRecentItems(ctx.cycles), { kv: ctx.kv, siteUrl: SITE, github: null, issueNumber: null });
    expect(current().reflectedAt).toBe(ctx.cycles.getItem(deploy.itemId)!.updatedAt);
  });

  it("入力: 版を含む配信の後に別の配信を確かめてから確かめても、含んだ配信を見つける", async () => {
    const { ctx, deps, item, current } = setupDistributable();
    const first = addDeploy(ctx, "deploy:1", "executed", PUBLISHED);
    ctx.cycles.transition(item.itemId, ["executed"], "approved", null);
    await confirmExecutedItem(ctx, first, deps);
    const nextSha = "b".repeat(40);
    const nextPublished = "2020-01-04T10:00:00+09:00";
    const second = addDeploy(ctx, "deploy:2", "executed", nextPublished, [`${SITE}/blog/betsu/`], { commitSha: nextSha });
    deps.buildCommit = vi.fn(async () => nextSha);
    await confirmExecutedItem(ctx, second, deps);
    // 確かめた配信は 2 番目に進み、1 番目の配信の一覧は残る
    expect(ctx.kv.get(SNAPSHOT_KEY)).toBe(snapshotOf(nextPublished));
    expect(ctx.kv.get(DEPLOYED_SHA_KEY)).toBe(nextSha);
    expect(ctx.kv.get(itemSnapshotKey("deploy:1"))).toBe(snapshotOf(PUBLISHED));
    ctx.cycles.transition(item.itemId, ["approved"], "executed", null);

    await expect(confirmExecutedItem(ctx, current(), deps)).resolves.toEqual({ ok: true });
    expect(current().state).toBe("confirmed");
  });

  it("入力: 二重に確かめても結果は変わらない", async () => {
    const { ctx, deps, item, current } = setupDistributable();
    addDeploy(ctx, "deploy:1", "confirmed", PUBLISHED);
    await confirmExecutedItem(ctx, item, deps);
    const before = current();
    // 読み直す前の古い項目（state は executed のまま）でもう一度確かめる
    await confirmExecutedItem(ctx, item, deps);
    expect(current()).toEqual(before);
  });
});

describe("distributable の確かめ（異常系）", () => {
  it("入力: 改訂を公開しても、その版を含む配信が確かめ済みでなければ executed のまま（記事の URL は 200）", async () => {
    const { ctx, deps, item, current } = setupDistributable();
    // 前の版の配信（URL は同じで、スナップショットの publishedAt は前の版）
    addDeploy(ctx, "deploy:previous", "confirmed", OLD_PUBLISHED);
    await expect(confirmExecutedItem(ctx, item, deps)).resolves.toEqual({ ok: false, pending: true, reason: WAITING });
    expect(current().state).toBe("executed");
    expect(current().stateReason).toContain("配信");
    expect(deps.httpStatus).not.toHaveBeenCalled();
  });

  it.each([
    ["公開版が無い", null, "公開版が無い"],
    ["公開版が下書きより前の版", OLD_PUBLISHED, "下書きを取り込む前の版のまま"],
  ])("入力: %s なら failed_check", async (_label, publishedAt, reason) => {
    const { ctx, deps, item, current } = setupDistributable({ publishedAt });
    addDeploy(ctx, "deploy:1", "confirmed", PUBLISHED);
    await confirmExecutedItem(ctx, item, deps);
    expect(current().state).toBe("failed_check");
    expect(current().stateReason).toContain(reason);
  });

  it.each([
    ["配布ファイル", ZIP],
    ["記事", ARTICLE],
  ])("サーバ: %sの URL が 404 なら failed_check", async (_label, missing) => {
    const { ctx, deps, item, current } = setupDistributable();
    addDeploy(ctx, "deploy:1", "confirmed", PUBLISHED);
    deps.httpStatus = vi.fn(async (url: string) => (url === missing ? 404 : 200));
    await confirmExecutedItem(ctx, item, deps);
    expect(current().state).toBe("failed_check");
    expect(current().stateReason).toContain(missing);
  });

  it("入力: 配布ファイルが記事に結ばれていなければ failed_check", async () => {
    const { ctx, deps, item, current } = setupDistributable({
      preview: { ...distributablePreview, assets: [{ name: "video.mp4", url: null }] },
    });
    addDeploy(ctx, "deploy:1", "confirmed", PUBLISHED);
    await confirmExecutedItem(ctx, item, deps);
    expect(current().state).toBe("failed_check");
    expect(current().stateReason).toContain("配布ファイルが記事に結ばれていない");
  });

  it("入力: SITE_URL が無ければ failed_check（配信を待つ形にしない）", async () => {
    const { ctx, deps, item, current } = setupDistributable();
    addDeploy(ctx, "deploy:1", "confirmed", PUBLISHED);
    await confirmExecutedItem(ctx, item, { ...deps, siteUrl: null });
    expect(current().state).toBe("failed_check");
    expect(current().stateReason).toContain("SITE_URL");
  });

  it("サーバ: 確かめが時間切れで中断された後の URL の失敗は、failed_check にせず次の確認に回す", async () => {
    const { ctx, deps, item, current } = setupDistributable();
    addDeploy(ctx, "deploy:1", "confirmed", PUBLISHED);
    const controller = new AbortController();
    const httpStatus = vi.fn(async () => {
      controller.abort();
      return null;
    });
    await confirmExecutedItem(ctx, item, { ...deps, signal: controller.signal, httpStatus });
    expect(current().state).toBe("executed");
    expect(current().stateReason).toContain("次の確認で確かめ直す");
  });

  it("入力: 配信が確かめられなければ、待っている distributable は確かめ直さない", async () => {
    const { ctx, deps, current } = setupDistributable();
    const deploy = addDeploy(ctx, "deploy:1", "executed", PUBLISHED);
    deps.buildCommit = vi.fn(async () => "b".repeat(40));
    await confirmExecutedItem(ctx, deploy, deps);
    expect(deps.strapi!.getArticle).not.toHaveBeenCalled();
    expect(current()).toMatchObject({ state: "executed", stateReason: "実行した" });
  });

  it("サーバ: distributable の確かめ直しが失敗しても、配信は confirmed で送信の判定に進む（例外の本文は出さない）", async () => {
    const { ctx, deps, current } = setupDistributable();
    deps.strapi = {
      getArticle: vi.fn(async () => {
        throw new Error("secret@example.com を読めない");
      }),
    } as unknown as ConfirmDeps["strapi"];
    const deploy = addDeploy(ctx, "deploy:1", "executed", PUBLISHED);
    await expect(confirmExecutedItem(ctx, deploy, deps)).resolves.toEqual({ ok: true, send: SENT });
    expect(ctx.cycles.getItem(deploy.itemId)!.state).toBe("confirmed");
    expect(current().state).toBe("executed");
    const logged = vi.mocked(console.error).mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("配布物");
    expect(logged).not.toContain("secret@example.com");
  });

  it("サーバ: Strapi に届かなければ executed のまま", async () => {
    const { ctx, deps, item, current } = setupDistributable();
    deps.strapi = {
      getArticle: vi.fn(async () => {
        throw new IntegrationError("unreachable", "Strapi: 記事の取得");
      }),
    } as unknown as ConfirmDeps["strapi"];
    await confirmExecutedItem(ctx, item, deps);
    expect(current().state).toBe("executed");
    expect(current().stateReason).toContain("unreachable");
  });
});

// ---------------------------------------------------------------------------
// 配信の確認の後の掃除。反映の判定が見る直近 6 周より前の配信の、項目ごとの記事の一覧を消す
// ---------------------------------------------------------------------------

/** C-2026-12-21 より前の周（古い順）。C-2026-12-21 と合わせて 7 周になり、最も古い 1 周が直近 6 周から外れる */
const OLDER_CYCLES: [string, string, string][] = [
  ["C-2026-09-28", "2026-09-28T00:00:00+09:00", "2026-10-12T00:00:00+09:00"],
  ["C-2026-10-12", "2026-10-12T00:00:00+09:00", "2026-10-26T00:00:00+09:00"],
  ["C-2026-10-26", "2026-10-26T00:00:00+09:00", "2026-11-09T00:00:00+09:00"],
  ["C-2026-11-09", "2026-11-09T00:00:00+09:00", "2026-11-23T00:00:00+09:00"],
  ["C-2026-11-23", "2026-11-23T00:00:00+09:00", "2026-12-07T00:00:00+09:00"],
  ["C-2026-12-07", "2026-12-07T00:00:00+09:00", "2026-12-21T00:00:00+09:00"],
];

function setupOldDeploys() {
  const base = setup();
  for (const [cycleId, startsAt, endsAt] of OLDER_CYCLES) base.ctx.cycles.openCycle(cycleId, startsAt, endsAt, false);
  const add = (sourceRef: string, state: "executed" | "confirmed", cycleId: string) =>
    addDeploy(base.ctx, sourceRef, state, PUBLISHED, [ARTICLE], { cycleId });
  add("deploy:old", "confirmed", "C-2026-09-28");
  add("deploy:old-unconfirmed", "executed", "C-2026-09-28");
  add("deploy:window", "confirmed", "C-2026-10-12");
  const kept = (sourceRef: string) => base.ctx.kv.get(itemSnapshotKey(sourceRef));
  return { ...base, kept };
}

describe("配信の確認の後の、古い配信の記事の一覧の掃除（正常系）", () => {
  it("入力: 直近 6 周より前の確かめ済みの配信の分を消し、6 周の中と確かめていない配信の分は残す", async () => {
    const { ctx, deps, item, kept } = setupOldDeploys();
    ctx.kv.set(itemSnapshotKey("source-1"), snapshotOf(PUBLISHED));
    await confirmExecutedItem(ctx, item, deps);
    expect(kept("deploy:old")).toBeNull();
    expect(kept("deploy:old-unconfirmed")).toBe(snapshotOf(PUBLISHED));
    expect(kept("deploy:window")).toBe(snapshotOf(PUBLISHED));
    // 今確かめた配信の分
    expect(kept("source-1")).toBe(snapshotOf(PUBLISHED));
  });
});

describe("配信の確認の後の、古い配信の記事の一覧の掃除（異常系）", () => {
  it("サーバ: 掃除に失敗しても、配信の確認と送信の結果は変えない", async () => {
    const { ctx, deps, item, current } = setupOldDeploys();
    vi.spyOn(ctx.kv, "delete").mockImplementation(() => {
      throw new Error("database is locked");
    });
    await expect(confirmExecutedItem(ctx, item, deps)).resolves.toEqual({ ok: true, send: SENT });
    expect(current().state).toBe("confirmed");
  });

  it("サーバ: 配信を確かめられなかったら消さない", async () => {
    const { ctx, deps, item, kept } = setupOldDeploys();
    deps.buildCommit = vi.fn(async () => null);
    await confirmExecutedItem(ctx, item, deps);
    expect(kept("deploy:old")).toBe(snapshotOf(PUBLISHED));
  });
});
