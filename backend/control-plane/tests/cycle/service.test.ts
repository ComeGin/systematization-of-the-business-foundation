import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CycleItemPreview } from "../../src/contract.js";
import { CLAIM_TTL_MS } from "../../src/cycle/campaign-send.js";
import { CycleService, stageJobs } from "../../src/cycle/service.js";
import { makeConfig, makeCtx, tempDir, writeAt } from "../helpers/runner.js";

// claimTtlMs は本物と違う値にして、service が自分の数字ではなく CLAIM_TTL_MS を上限にしていることを見る
const mocks = vi.hoisted(() => ({ runCampaignSend: vi.fn(), claimTtlMs: 7 * 60 * 1000 }));

// 配信の確認の後の送信を差し替える。confirm.ts との相互の取り込みがあるので、importOriginal は使わず全部を差し替える
vi.mock("../../src/cycle/campaign-send.js", () => ({
  runCampaignSend: mocks.runCampaignSend,
  recordSentCount: vi.fn(),
  sentRecordKey: (itemId: string) => `campaign-send:sent:${itemId}`,
  CLAIM_TTL_MS: mocks.claimTtlMs,
}));

/** 承認の確認項目（main のチェックアウトの ops/approval-checklists.yaml）。campaign は 1 つだけ */
const CHECKLISTS =
  ["article", "campaign", "distributable", "code", "manual"]
    .map((kind) => `${kind}:\n  - id: checked-${kind}\n    label: 確かめた\n` + (kind === "distributable" ? "  - id: zip-opened\n    label: zip を開いた\n" : ""))
    .join("") + "deploy: []\nproposal: []\n";
/** 旧い形の campaign（introduces の無い中身）の確認項目の id */
const LEGACY_CHECKED = ["checked-campaign", "checked-distributable", "zip-opened"];

let mainCheckout: string;
let cleanup: () => void;
beforeEach(() => {
  ({ dir: mainCheckout, cleanup } = tempDir("cp-cycle-service-"));
  writeAt(mainCheckout, "ops/approval-checklists.yaml", CHECKLISTS);
});
afterEach(() => cleanup());

const NO_FINGERPRINT = "OK できない: 送信先のセグメントが 1 つでない／A/B・翻訳のメールである／配信の設定のページ（preferenceCenter）が設定されている／Mautic を読めなかった のどれか";

function campaignPreview(fingerprint: string | null | undefined): CycleItemPreview {
  const preview = {
    kind: "campaign" as const,
    articleDocumentId: "doc1",
    linkUrl: "https://comegin.example/blog/kiroku/",
    emailId: 12,
    emailSubject: "件名",
    emailBody: "本文",
    fromName: "ComeGin",
    fromAddress: "info@example.com",
    campaignId: 5,
    segmentId: fingerprint ? 3 : null,
    segmentName: "お知らせ希望",
    segmentCount: 8,
    fingerprint: fingerprint ?? null,
    assets: [],
    coverPendingFileId: null,
    coverUrl: "https://cms.example.com/uploads/cover.png",
  };
  // この欄を足す前に作った項目（fingerprint が欠ける）
  if (fingerprint === undefined) delete (preview as Partial<typeof preview>).fingerprint;
  return preview;
}

function distributableItemPreview(overrides: Partial<Extract<CycleItemPreview, { kind: "distributable" }>> = {}): CycleItemPreview {
  return {
    kind: "distributable",
    documentId: "doc1",
    slug: "care-plan",
    titleText: "題",
    description: "説明",
    coverUrl: "https://cms.example.com/uploads/cover.png",
    bodyMarkdown: "本文",
    theme: "care-plan",
    version: 1,
    reader: "welfare_partner",
    pluginChanged: true,
    assets: [{ name: "care-plan.zip", url: "https://comegin.example/files/abc/care-plan.zip" }],
    lostKinds: [],
    plugin: null,
    ...overrides,
  };
}

/** 公開済みの記事を紹介する新しい形の campaign の中身 */
function introducingPreview(): CycleItemPreview {
  return { ...(campaignPreview("a".repeat(64)) as Extract<CycleItemPreview, { kind: "campaign" }>), introduces: true, coverUrl: null };
}

function setup(preview: CycleItemPreview, kind: "campaign" | "distributable" | "article" = "campaign", sourceRef = "PRP-2026-0003") {
  const ctx = makeCtx(makeConfig({ mainCheckout, cycleAnchor: "2026-12-21" }));
  ctx.cycles.openCycle("C-2026-12-21", "2026-12-21T00:00:00+09:00", "2027-01-04T00:00:00+09:00", false);
  const item = ctx.cycles.upsertItem({
    cycleId: "C-2026-12-21",
    kind,
    stage: "draft",
    sourceRef,
    proposalId: "PRP-2026-0003",
    title: "キャンペーン",
    summary: "キャンペーン",
    evidence: [],
    preview,
    state: "awaiting_review",
  });
  return { ctx, item, service: new CycleService(ctx) };
}

describe("approveCycleItem の指紋（異常系）", () => {
  it.each([
    ["null（送信先が 1 つでない・読めなかった）", null],
    ["欠けている（欄を足す前に作った項目）", undefined],
  ])("入力: campaign の指紋が %s なら OK を拒む", async (_label, fingerprint) => {
    const { ctx, item, service } = setup(campaignPreview(fingerprint));
    await expect(service.approveCycleItem(item.itemId, ["checked-campaign"], "kamegin", item.updatedAt)).rejects.toThrow(NO_FINGERPRINT);
    expect(ctx.cycles.getItem(item.itemId)?.state).toBe("awaiting_review");
  });

});

describe("approveCycleItem の指紋（正常系）", () => {
  it("入力: 指紋があれば OK が通って approved になる", async () => {
    const { ctx, item, service } = setup(campaignPreview("a".repeat(64)));
    await service.approveCycleItem(item.itemId, LEGACY_CHECKED, "kamegin", item.updatedAt);
    expect(ctx.cycles.getItem(item.itemId)?.state).toBe("approved");
    expect(ctx.cycles.listApprovals(item.itemId)).toEqual([expect.objectContaining({ action: "approve", actor: "kamegin", checked: LEGACY_CHECKED })]);
  });
});

describe("approveCycleItem の distributable（正常系）", () => {
  it("入力: 表紙があり、配布ファイルがすべて結ばれ、失われた種類が無ければ OK できる", async () => {
    const { ctx, item, service } = setup(distributableItemPreview(), "distributable");
    await service.approveCycleItem(item.itemId, ["checked-distributable", "zip-opened"], "kamegin", item.updatedAt);
    expect(ctx.cycles.getItem(item.itemId)?.state).toBe("approved");
  });
});

describe("approveCycleItem の distributable（異常系）", () => {
  const approve = async (preview: CycleItemPreview, checked = ["checked-distributable", "zip-opened"]) => {
    const { ctx, item, service } = setup(preview, "distributable");
    const result = service.approveCycleItem(item.itemId, checked, "kamegin", item.updatedAt);
    return { result, state: () => ctx.cycles.getItem(item.itemId)?.state };
  };

  it("入力: lostKinds があれば OK できない", async () => {
    const { result, state } = await approve(distributableItemPreview({ lostKinds: ["zip", "video"] }));
    await expect(result).rejects.toThrow("公開中の記事にあるzip・動画が下書きに無い");
    expect(state()).toBe("awaiting_review");
  });

  it("入力: 結ばれていない配布ファイルがあれば OK できない", async () => {
    const { result, state } = await approve(distributableItemPreview({ assets: [{ name: "care-plan.zip", url: null }] }));
    await expect(result).rejects.toThrow(/care-plan\.zip/);
    expect(state()).toBe("awaiting_review");
  });

  it("入力: この版のものでない配布ファイルが下書きにあれば、ファイルと直し方を出して OK できない", async () => {
    const { result, state } = await approve(distributableItemPreview({ foreignFiles: ["care-plan.zip（id 25）", "video.mp4（id 27）"] }));
    await expect(result).rejects.toThrow(/care-plan\.zip（id 25）・video\.mp4（id 27）.*下書きから.*外し.*cycle-collect/);
    expect(state()).toBe("awaiting_review");
  });

  it("入力: アイキャッチが無ければ OK できない", async () => {
    const { result, state } = await approve(distributableItemPreview({ coverUrl: null }));
    await expect(result).rejects.toThrow("アイキャッチ画像がまだ無い");
    expect(state()).toBe("awaiting_review");
  });

  it("入力: zip-opened を入れなければ OK できない", async () => {
    const { result, state } = await approve(distributableItemPreview(), ["checked-distributable"]);
    await expect(result).rejects.toThrow("確認項目が足りない（残り 1 件）");
    expect(state()).toBe("awaiting_review");
  });
});

describe("approveCycleItem の支える記事", () => {
  const preview = (explainer?: { published: boolean; linked: boolean }): CycleItemPreview => ({
    kind: "article",
    documentId: "doc1",
    slug: "care-wage",
    titleText: "題",
    description: "説明",
    coverUrl: "https://cms.example.com/uploads/cover.png",
    bodyMarkdown: "本文",
    ...(explainer ? { explainer: { path: "/blog/care-plan/", ...explainer } } : {}),
  });
  const approve = (value: CycleItemPreview, sourceRef = "PRP-2026-0003#care-wage") => {
    const { ctx, item, service } = setup(value, "article", sourceRef);
    const result = service.approveCycleItem(item.itemId, ["checked-article"], "kamegin", item.updatedAt);
    return { result, state: () => ctx.cycles.getItem(item.itemId)?.state };
  };

  describe("正常系", () => {
    it("解説記事が公開済みでリンクがあれば OK できる", async () => {
      const { result, state } = approve(preview({ published: true, linked: true }));
      await result;
      expect(state()).toBe("approved");
    });

    it("支える記事でない article は、解説記事の状態が無くても OK できる", async () => {
      const { result, state } = approve(preview(), "PRP-2026-0003");
      await result;
      expect(state()).toBe("approved");
    });
  });

  describe("異常系", () => {
    it.each([
      ["未公開", preview({ published: false, linked: true }), "OK できない: 解説記事（/blog/care-plan/）がまだ公開されていない。"],
      ["リンクが無い", preview({ published: true, linked: false }), "OK できない: 本文に解説記事（/blog/care-plan/）へのリンクが無い。"],
      ["状態が欠けている", preview(), "OK できない: 解説記事がまだ公開されていない。"],
    ])("入力: 解説記事が%sなら OK を拒む", async (_label, value, message) => {
      const { result, state } = approve(value);
      await expect(result).rejects.toThrow(message);
      expect(state()).toBe("awaiting_review");
    });
  });
});

describe("approveCycleItem の campaign の確認項目", () => {
  describe("正常系", () => {
    it("入力: 新しい形の campaign は zip-opened を求めず、coverUrl が null でも OK できる", async () => {
      const { ctx, item, service } = setup(introducingPreview());
      await service.approveCycleItem(item.itemId, ["checked-campaign"], "kamegin", item.updatedAt);
      expect(ctx.cycles.getItem(item.itemId)?.state).toBe("approved");
    });

    it("入力: 画面に渡す一覧は、旧い形だけ distributable の確認項目を足す", async () => {
      const ids = async (preview: CycleItemPreview) => {
        const { item, service } = setup(preview);
        const view = await service.getCycle("C-2026-12-21");
        return view.items.find((candidate) => candidate.itemId === item.itemId)!.checklist.map((entry) => entry.id);
      };
      expect(await ids(campaignPreview("a".repeat(64)))).toEqual(LEGACY_CHECKED);
      expect(await ids(introducingPreview())).toEqual(["checked-campaign"]);
    });
  });

  describe("異常系", () => {
    it("入力: introduces の無い campaign は zip-opened を入れなければ OK できない", async () => {
      const { ctx, item, service } = setup(campaignPreview("a".repeat(64)));
      await expect(service.approveCycleItem(item.itemId, ["checked-campaign", "checked-distributable"], "kamegin", item.updatedAt)).rejects.toThrow("確認項目が足りない（残り 1 件）");
      expect(ctx.cycles.getItem(item.itemId)?.state).toBe("awaiting_review");
    });

    it("入力: 新しい形の campaign に旧い形の確認項目を入れると、定義に無い項目として拒む", async () => {
      const { item, service } = setup(introducingPreview());
      await expect(service.approveCycleItem(item.itemId, ["checked-campaign", "zip-opened"], "kamegin", item.updatedAt)).rejects.toThrow("定義に無い確認項目が含まれている");
    });
  });
});

describe("markCycleItemExecuted の campaign（異常系）", () => {
  it.each(["approved", "failed_check"] as const)("入力: %s の campaign の「実行した」は拒み、状態を変えない", async (state) => {
    const { ctx, item, service } = setup(campaignPreview("a".repeat(64)));
    ctx.cycles.transition(item.itemId, ["awaiting_review"], state, null);
    await expect(service.markCycleItemExecuted(item.itemId, "kamegin")).rejects.toThrow("キャンペーンは監視アプリが送る。『実行した』は使わない");
    expect(ctx.cycles.getItem(item.itemId)?.state).toBe(state);
    expect(ctx.cycles.listApprovals(item.itemId)).toEqual([]);
  });
});

describe("getCycle の campaign の送った記録", () => {
  const CYCLE = "C-2026-12-21";
  const record = { sentAt: "2026-12-22T10:00:00+09:00", emailId: 12, campaignId: 5, segment: "email-optin", segmentCount: 8, sentCount: 7 };

  function viewItem(ctx: ReturnType<typeof setup>["ctx"], service: CycleService, itemId: string) {
    return service.getCycle(CYCLE).then((view) => view.items.find((candidate) => candidate.itemId === itemId)!);
  }

  describe("正常系", () => {
    it("入力: 送った記録があれば、時刻・セグメント名・件数・送信数を項目に付ける", async () => {
      const { ctx, item, service } = setup(campaignPreview("a".repeat(64)));
      ctx.kv.set(`campaign-send:sent:${item.itemId}`, JSON.stringify(record));
      expect((await viewItem(ctx, service, item.itemId)).campaignSend).toEqual({
        sentAt: record.sentAt,
        segmentName: "お知らせ希望",
        segmentCount: 8,
        sentCount: 7,
      });
    });

    it("入力: sentCount がまだ無い（null）記録も出す", async () => {
      const { ctx, item, service } = setup(campaignPreview("a".repeat(64)));
      ctx.kv.set(`campaign-send:sent:${item.itemId}`, JSON.stringify({ ...record, sentCount: null }));
      expect((await viewItem(ctx, service, item.itemId)).campaignSend).toMatchObject({ sentCount: null });
    });

    it("空入力: 送った記録が無ければ null", async () => {
      const { ctx, item, service } = setup(campaignPreview("a".repeat(64)));
      expect((await viewItem(ctx, service, item.itemId)).campaignSend).toBeNull();
    });
  });

  describe("異常系", () => {
    it.each([
      ["JSON でない", "{"],
      ["sentAt が無い", JSON.stringify({ ...record, sentAt: undefined })],
      ["segmentCount が数でない", JSON.stringify({ ...record, segmentCount: "8" })],
      ["sentCount が数でも null でもない", JSON.stringify({ ...record, sentCount: "7" })],
    ])("入力: 記録が壊れている（%s）ときは null（画面は出す）", async (_label, raw) => {
      const { ctx, item, service } = setup(campaignPreview("a".repeat(64)));
      ctx.kv.set(`campaign-send:sent:${item.itemId}`, raw);
      expect((await viewItem(ctx, service, item.itemId)).campaignSend).toBeNull();
    });
  });
});

describe("stageJobs（⑤ 公開・送信）", () => {
  it("cycle-collect の後に campaign-send を並べる", () => {
    const jobs = [
      { id: "campaign-send", cron: "0 10 * * *", after: [] },
      { id: "cycle-campaign", cron: "0 4 * * 2", after: [] },
      { id: "cycle-collect", cron: "0 7 * * *", after: [] },
    ];
    expect(stageJobs("publish", jobs).map((job) => job.id)).toEqual(["cycle-collect", "campaign-send"]);
  });
});

describe("stageJobs（③ 下書き。動画の書き出し〈2026-12-25〉）", () => {
  describe("正常系", () => {
    it("入力: ③ は改修案の反映 → 配布物 → アイキャッチ → 動画 → 配布ファイル → キャンペーンの順に並ぶ（定義の時刻の順によらない）", () => {
      const jobs = [
        { id: "cycle-campaign", cron: "0 1 * * 2", after: [] },
        { id: "campaign-asset-upload", cron: "0 5 * * *", after: [] },
        { id: "campaign-video-render", cron: "0 9 * * *", after: [] },
        { id: "article-cover", cron: "0 6 * * *", after: [] },
        { id: "cycle-distributable", cron: "0 4 * * 2", after: [] },
        { id: "cycle-apply-content", cron: "0 8 * * 2", after: [] },
      ];
      expect(stageJobs("draft", jobs).map((job) => job.id)).toEqual([
        "cycle-apply-content",
        "cycle-distributable",
        "article-cover",
        "campaign-video-render",
        "campaign-asset-upload",
        "cycle-campaign",
      ]);
    });

    it("空入力: 定義に campaign-video-render が無ければ、ほかのジョブだけを並べる", () => {
      const jobs = [
        { id: "campaign-asset-upload", cron: "0 5 * * *", after: [] },
        { id: "article-cover", cron: "0 6 * * *", after: [] },
      ];
      expect(stageJobs("draft", jobs).map((job) => job.id)).toEqual(["article-cover", "campaign-asset-upload"]);
    });
  });

  describe("異常系", () => {
    it("入力: campaign-video-render は ⑤ 公開・④ 確認の段階には入らない", () => {
      const jobs = [{ id: "campaign-video-render", cron: "0 9 * * *", after: [] }];
      expect(stageJobs("publish", jobs)).toEqual([]);
      expect(stageJobs("review", jobs)).toEqual([]);
    });
  });
});

describe("「実行した」の後の配信の確認と campaign-send", () => {
  const SHA = "d".repeat(40);
  const outcome = (itemId: string, result: string) => ({ itemId, proposalId: "PRP-2026-0003", result, blockers: [], reason: null, segmentCount: 8 });
  let signals: AbortSignal[];

  beforeEach(() => {
    signals = [];
    mocks.runCampaignSend.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => new Response(String(url).includes("_build.json") ? JSON.stringify({ commit: SHA }) : "ok")));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** OK 済みの deploy の項目を置く */
  function approvedDeploy() {
    const ctx = makeCtx(
      makeConfig({
        mainCheckout,
        siteUrl: "https://comegin.example",
        mautic: { baseUrl: "https://mautic.example.com", clientId: "read-id", clientSecret: "read-secret" },
        mauticPublish: { baseUrl: "https://mautic.example.com", clientId: "publish-id", clientSecret: "publish-secret" },
        campaignSend: { ready: true, segmentId: 3, hours: { from: 8, to: 23 } },
      }),
    );
    ctx.cycles.openCycle("C-2026-12-21", "2026-12-21T00:00:00+09:00", "2027-01-04T00:00:00+09:00", false);
    const item = ctx.cycles.upsertItem({
      cycleId: "C-2026-12-21",
      kind: "deploy",
      stage: "deploy",
      sourceRef: "deploy:ddd:1",
      proposalId: null,
      title: "配信",
      summary: "配信",
      evidence: [],
      preview: {
        kind: "deploy",
        commitSha: SHA,
        lighthouse: { performance: 1, accessibility: 1, bestPractices: 1, seo: 1 },
        changes: ["https://comegin.example/blog/kiroku/"],
        blocked: null,
        distPath: "/nonexistent/dist",
      },
      state: "awaiting_review",
    });
    ctx.cycles.transition(item.itemId, ["awaiting_review"], "approved", null);
    return { item, service: new CycleService(ctx) };
  }

  /** 送信は、テストが終わらせるまで（signal が中断されるまで）戻らない */
  function hangingSend() {
    mocks.runCampaignSend.mockImplementation(
      (_ctx: unknown, signal: AbortSignal) =>
        new Promise((resolve) => {
          signals.push(signal);
          signal.addEventListener("abort", () => resolve({ outcomes: [], summary: "送れる項目は無い" }));
        }),
    );
  }

  it("送信の signal は確認の 60 秒では中断されず、CLAIM_TTL_MS までに中断される", async () => {
    vi.useFakeTimers();
    hangingSend();
    const { item, service } = approvedDeploy();
    await service.markCycleItemExecuted(item.itemId, "admin@example.com");
    await vi.advanceTimersByTimeAsync(0);
    expect(signals).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(signals[0]!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(CLAIM_TTL_MS - 61_000);
    expect(signals[0]!.aborted).toBe(true);
  });

  it("入力: stop() は送信の途中の signal も中断する", async () => {
    hangingSend();
    const { item, service } = approvedDeploy();
    await service.markCycleItemExecuted(item.itemId, "admin@example.com");
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    service.stop();
    expect(signals[0]!.aborted).toBe(true);
  });

  it("送信の結果を、提案の ID と件数だけログに 1 行出す", async () => {
    mocks.runCampaignSend.mockResolvedValue({
      outcomes: [outcome("item-sent", "sent"), outcome("item-wait", "waiting")],
      summary: "PRP-2026-0003 を送った（セグメント email-optin、8 件）",
    });
    const { item, service } = approvedDeploy();
    await service.markCycleItemExecuted(item.itemId, "admin@example.com");
    const lines = () => vi.mocked(console.error).mock.calls.map((call) => String(call[0])).filter((line) => line.includes("campaign-send"));
    await vi.waitFor(() => expect(lines()).toHaveLength(1));
    expect(lines()[0]).toContain("送った 1 件（PRP-2026-0003）・待ち 1 件・失敗 0 件");
    expect(lines()[0]).not.toContain("admin@example.com");
  });
});
