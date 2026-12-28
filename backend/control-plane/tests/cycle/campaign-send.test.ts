// campaign-send の送信の判定と送る処理（設計書 6.2〜6.4）。Mautic の送信のクライアントと読み取りのクライアントはモック、
// 公開サイトの URL の確認（fetch）は差し替え、周の項目と kv は :memory: の E-15。
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import type { CycleItem, CycleItemPreview } from "../../src/contract.js";
import { evaluateSend, runCampaignSend, type SendDeps } from "../../src/cycle/campaign-send.js";
import { campaignFingerprint, FINGERPRINT_CHANGED, snapshotFrom } from "../../src/cycle/fingerprint.js";
import { sentCampaignLines } from "../../src/cycle/sent-lines.js";
import { emailStateOf, campaignStateOf } from "../../src/integrations/mautic.js";
import { IntegrationError } from "../../src/integrations/http.js";
import { makeConfig, makeCtx } from "../helpers/runner.js";

type Raw = Record<string, unknown>;
type Resource = "emails" | "campaigns" | "segments";

// ---- Mautic のモック（送信のクライアント MauticPublisher と、確認の処理が使う読み取りのクライアント MauticReader） ----

interface FakeMautic {
  store: Record<Resource, Map<number, Raw>>;
  publisher: {
    getRaw: Mock<(resource: Resource, id: number) => Promise<Raw | null>>;
    segmentCount: Mock<(id: number) => Promise<number>>;
    publish: Mock<(resource: "emails" | "campaigns", id: number) => Promise<void>>;
  };
  reader: { getEmail: (id: number) => Promise<unknown>; getCampaign: (id: number) => Promise<unknown> };
  /**
   * "campaigns:5" → 公開で例外を投げる。applied なら公開は効いたのに応答が失われた形。
   * rereadFails なら、その後の同じ記録の読み直しも例外になる（rereadFailing に入る。テストが消すまで続く）
   */
  failures: Map<string, { applied: boolean; rereadFails?: boolean }>;
  rereadFailing: Set<string>;
  readError: IntegrationError | null;
  count: number | IntegrationError;
}

const mocks = vi.hoisted(() => ({ mautic: null as unknown as FakeMautic }));

vi.mock("../../src/integrations/mautic-publish.js", () => ({
  MauticPublisher: class {
    constructor() {
      return mocks.mautic.publisher;
    }
  },
}));

vi.mock("../../src/integrations/mautic.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/integrations/mautic.js")>();
  return {
    ...actual,
    MauticReader: class {
      constructor() {
        return mocks.mautic.reader;
      }
    },
  };
});

const SITE = "https://comegin.example";
const ARTICLE = `${SITE}/blog/kiroku/`;
const ASSET = `${SITE}/uploads/checklist.pdf`;
const SEGMENT_ID = 3;
/** 送信の時間帯の中（JST 10:00） */
const IN_HOURS = new Date("2026-12-25T10:00:00+09:00");
const DAY_MS = 24 * 60 * 60 * 1000;

/** GET /api/emails/:id の email の下 */
function email(id = 12): Raw {
  return {
    id,
    name: `PRP-2026-0003 のお知らせ（${id}）`,
    subject: "運営指導に備える記録の電子化",
    fromName: "ComeGin",
    fromAddress: "info@example.com",
    replyToAddress: "reply@example.com",
    customHtml: "<p>本文</p>",
    plainText: "本文",
    emailType: "template",
    isPublished: false,
    sentCount: 0,
    preheaderText: null,
    sendToDnc: false,
    useOwnerAsMailer: false,
    bccAddress: null,
    dynamicContent: [],
    variantChildren: [],
    translationChildren: [],
    assetAttachments: [],
    headers: [],
    lists: [],
    publishUp: null,
    publishDown: null,
    utmTags: null,
    unsubscribeForm: null,
    preferenceCenter: null,
    variantParent: null,
    translationParent: null,
    language: "ja",
    template: "blank",
  };
}

/** GET /api/campaigns/:id の campaign の下 */
function campaign(id = 5, emailId = 12): Raw {
  return {
    id,
    name: `PRP-2026-0003（${id}）`,
    isPublished: false,
    publishUp: null,
    publishDown: null,
    allowRestart: false,
    republishBehavior: null,
    lists: [{ id: SEGMENT_ID, name: "email-optin", alias: "email-optin" }],
    events: [
      {
        id: 7,
        type: "email.send",
        order: 1,
        properties: { email: emailId, email_type: "marketing" },
        channel: "email",
        channelId: emailId,
        triggerMode: "immediate",
        triggerInterval: 0,
        triggerIntervalUnit: "d",
        decisionPath: null,
        parent: null,
      },
    ],
  };
}

/** GET /api/segments/:id の list の下（backend/mautic-system/dev/setup/index.mjs の SEGMENT_EMAIL_OPTIN と同じ） */
function segment(): Raw {
  const dncFree = (field: string) => ({ glue: "and", field, object: "lead", type: "boolean", operator: "=", properties: { filter: 0 } });
  return {
    id: SEGMENT_ID,
    name: "email-optin",
    alias: "email-optin",
    isPublished: true,
    isGlobal: true,
    filters: [
      { glue: "and", field: "email_optin", object: "lead", type: "boolean", operator: "=", properties: { filter: 1 } },
      dncFree("dnc_unsubscribed"),
      dncFree("dnc_bounced"),
      dncFree("dnc_manual_email"),
    ],
  };
}

function fingerprintOf(e: Raw, c: Raw, s: Raw): string {
  return campaignFingerprint(snapshotFrom(e, c, s)!);
}

function fakeMautic(): FakeMautic {
  const fake: FakeMautic = {
    store: {
      emails: new Map([[12, email(12)], [22, email(22)]]),
      campaigns: new Map([[5, campaign(5, 12)], [15, campaign(15, 22)]]),
      segments: new Map([[SEGMENT_ID, segment()]]),
    },
    publisher: {
      getRaw: vi.fn(async (resource: Resource, id: number) => {
        if (fake.readError) throw fake.readError;
        if (fake.rereadFailing.has(`${resource}:${id}`)) throw new IntegrationError("unreachable", "Mautic: 読み取り");
        const value = fake.store[resource].get(id);
        return value ? structuredClone(value) : null;
      }),
      segmentCount: vi.fn(async () => {
        if (fake.count instanceof IntegrationError) throw fake.count;
        return fake.count;
      }),
      publish: vi.fn(async (resource: "emails" | "campaigns", id: number) => {
        const failure = fake.failures.get(`${resource}:${id}`);
        if (failure?.rereadFails) fake.rereadFailing.add(`${resource}:${id}`);
        if (failure && !failure.applied) throw new IntegrationError("unreachable", "Mautic: 公開");
        const record = fake.store[resource].get(id)!;
        record.isPublished = true;
        // キャンペーンを公開すると、Mautic の定期処理がメールを送る（送信数が増える）
        if (resource === "campaigns") {
          const sends = campaignStateOf(record).emailSendIds ?? [];
          for (const emailId of sends) fake.store.emails.get(emailId)!.sentCount = fake.count;
        }
        if (failure) throw new IntegrationError("timeout", "Mautic: 公開");
      }),
    },
    reader: {
      getEmail: async (id: number) => {
        const value = fake.store.emails.get(id);
        return value ? emailStateOf(value) : null;
      },
      getCampaign: async (id: number) => {
        const value = fake.store.campaigns.get(id);
        return value ? campaignStateOf(value) : null;
      },
    },
    failures: new Map(),
    rereadFailing: new Set(),
    readError: null,
    count: 8,
  };
  return fake;
}

// ---- 周の項目 ----

function preview(overrides: Partial<Extract<CycleItemPreview, { kind: "campaign" }>> = {}): Extract<CycleItemPreview, { kind: "campaign" }> {
  return {
    kind: "campaign",
    articleDocumentId: "doc1",
    linkUrl: `${ARTICLE}?utm_source=mautic&utm_medium=email&utm_campaign=PRP-2026-0003`,
    emailId: 12,
    emailSubject: "運営指導に備える記録の電子化",
    emailBody: "本文",
    fromName: "ComeGin",
    fromAddress: "info@example.com",
    campaignId: 5,
    segmentId: SEGMENT_ID,
    segmentName: "email-optin",
    segmentCount: 8,
    fingerprint: fingerprintOf(email(12), campaign(5, 12), segment()),
    assets: [{ name: "チェックリスト", url: ASSET }],
    coverPendingFileId: null,
    coverUrl: "https://cms.example.com/uploads/cover.png",
    ...overrides,
  };
}

function itemOf(p: CycleItemPreview = preview()): CycleItem {
  return {
    itemId: "01K6PZ3T8Q4M2N7R9S5V1W3X6Y",
    cycleId: "C-2026-12-21",
    kind: "campaign",
    stage: "draft",
    sourceRef: "PRP-2026-0003",
    proposalId: "PRP-2026-0003",
    title: "キャンペーン",
    summary: "キャンペーン",
    evidence: [],
    preview: p,
    state: "approved",
    stateReason: null,
    createdAt: "2026-12-24T10:00:00+09:00",
    updatedAt: "2026-12-24T10:00:00+09:00",
    reflectedAt: null,
  };
}

function config() {
  return makeConfig({
    siteUrl: SITE,
    mautic: { baseUrl: "https://mkt.example", clientId: "ro", clientSecret: "ro-secret" },
    mauticPublish: { baseUrl: "https://mkt.example", clientId: "pub", clientSecret: "pub-secret" },
    campaignSend: { ready: true, segmentId: SEGMENT_ID, hours: { from: 8, to: 23 } },
  });
}

/** 周を開き、確かめ済みの配信（記事の URL を含む）と OK 済みの campaign の項目を作る */
function setup(options: { deployed?: boolean; items?: { sourceRef: string; preview: CycleItemPreview }[] } = {}) {
  const ctx = makeCtx(config());
  ctx.cycles.openCycle("C-2026-12-21", "2026-12-21T00:00:00+09:00", "2027-01-04T00:00:00+09:00", false);
  if (options.deployed ?? true) {
    const deploy = ctx.cycles.upsertItem({
      cycleId: "C-2026-12-21",
      kind: "deploy",
      stage: "deploy",
      sourceRef: "deploy:abc",
      proposalId: null,
      title: "配信",
      summary: "配信",
      evidence: [],
      preview: {
        kind: "deploy",
        commitSha: "abc",
        distPath: "dist",
        lighthouse: { performance: 1, accessibility: 1, bestPractices: 1, seo: 1 },
        changes: [ARTICLE],
        blocked: null,
      },
      state: "awaiting_review",
    });
    ctx.cycles.transition(deploy.itemId, ["awaiting_review"], "confirmed", "確かめた");
  }
  const items = (options.items ?? [{ sourceRef: "PRP-2026-0003", preview: preview() }]).map(({ sourceRef, preview: p }) => {
    const item = ctx.cycles.upsertItem({
      cycleId: "C-2026-12-21",
      kind: "campaign",
      stage: "draft",
      sourceRef,
      proposalId: sourceRef,
      title: "キャンペーン",
      summary: "キャンペーン",
      evidence: [],
      preview: p,
      state: "awaiting_review",
    });
    ctx.cycles.transition(item.itemId, ["awaiting_review"], "approved", null);
    return ctx.cycles.getItem(item.itemId)!;
  });
  return { ctx, items, item: items[0]! };
}

/** 公開サイトの URL のステータス（既定はすべて 200） */
let siteStatus: (url: string) => number;

beforeEach(() => {
  mocks.mautic = fakeMautic();
  siteStatus = () => 200;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL) => new Response(null, { status: siteStatus(String(url)) })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function deps(overrides: Partial<SendDeps> = {}): SendDeps {
  return {
    now: IN_HOURS,
    hours: { from: 8, to: 23 },
    segmentId: SEGMENT_ID,
    publisher: mocks.mautic.publisher,
    httpStatus: async (url: string) => siteStatus(url),
    siteUrl: SITE,
    lastSentAt: () => null,
    deployedUrls: new Set([ARTICLE]),
    signal: new AbortController().signal,
    ...overrides,
  };
}

const publishCalls = () => mocks.mautic.publisher.publish.mock.calls.map(([resource, id]) => [resource, id]);

// ---------------------------------------------------------------------------
// evaluateSend（判定だけ。公開しない）
// ---------------------------------------------------------------------------

describe("evaluateSend（正常系）", () => {
  it("入力: 条件がすべてそろえば send（件数とメールが未公開であること）", async () => {
    const verdict = await evaluateSend(itemOf(), deps());
    expect(verdict).toMatchObject({ kind: "send", count: 8, emailPublished: false });
    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();
  });

  it.each([
    ["08:00 JST（時間帯の始まり）", "2026-12-25T08:00:00+09:00"],
    ["22:59 JST（時間帯の終わりの直前）", "2026-12-25T22:59:00+09:00"],
  ])("入力: %s は時間帯の中", async (_label, at) => {
    expect((await evaluateSend(itemOf(), deps({ now: new Date(at) }))).kind).toBe("send");
  });

  it("入力: 15 日前に送ったなら 8 番を満たす", async () => {
    const last = new Date(IN_HOURS.getTime() - 15 * DAY_MS).toISOString();
    expect((await evaluateSend(itemOf(), deps({ lastSentAt: () => last }))).kind).toBe("send");
  });

  it("入力: メールだけが公開済み（前回キャンペーンの公開に失敗した）なら emailPublished: true で送る", async () => {
    mocks.mautic.store.emails.get(12)!.isPublished = true;
    expect(await evaluateSend(itemOf(), deps())).toMatchObject({ kind: "send", emailPublished: true });
  });

  it("入力: キャンペーンが公開済みなら already_published", async () => {
    mocks.mautic.store.campaigns.get(5)!.isPublished = true;
    expect(await evaluateSend(itemOf(), deps())).toEqual({ kind: "already_published" });
  });

  it("入力: Mautic がフィルターの値を true・\"1\" で返しても 6 番を満たす", async () => {
    const s = segment();
    const filters = s.filters as { properties: { filter: unknown } }[];
    filters[0]!.properties.filter = true;
    filters[1]!.properties.filter = "0";
    filters[2]!.properties.filter = false;
    mocks.mautic.store.segments.set(SEGMENT_ID, s);
    const p = preview({ fingerprint: fingerprintOf(email(12), campaign(5, 12), s) });
    expect((await evaluateSend(itemOf(p), deps())).kind).toBe("send");
  });
});

describe("evaluateSend（異常系）", () => {
  it("入力: 時間帯の外なら Mautic と公開サイトに触れずに待つ（8 番も一緒に出す）", async () => {
    const httpStatus = vi.fn(async () => 200);
    const last = new Date(IN_HOURS.getTime() - 2 * DAY_MS).toISOString();
    const verdict = await evaluateSend(itemOf(), deps({ now: new Date("2026-12-25T23:30:00+09:00"), lastSentAt: () => last, httpStatus }));
    expect(verdict.kind).toBe("wait");
    expect(verdict.kind === "wait" && verdict.blockers.map((b) => b.no)).toEqual([1, 8]);
    expect(mocks.mautic.publisher.getRaw).not.toHaveBeenCalled();
    expect(httpStatus).not.toHaveBeenCalled();
  });

  it("入力: 記事の URL が確かめ済みの配信に含まれていなければ待つ（2 番）", async () => {
    const verdict = await evaluateSend(itemOf(), deps({ deployedUrls: new Set() }));
    expect(verdict.kind === "wait" && verdict.blockers.map((b) => b.no)).toEqual([2]);
  });

  it("入力: 配布ファイルが記事に結ばれていなければ待つ（2 番）", async () => {
    const verdict = await evaluateSend(itemOf(preview({ assets: [{ name: "チェックリスト", url: null }] })), deps());
    expect(verdict.kind === "wait" && verdict.blockers.map((b) => b.no)).toEqual([2]);
  });

  it("入力: 記録の時刻が読めなければ送りすぎとみなして待つ（8 番）", async () => {
    const verdict = await evaluateSend(itemOf(), deps({ lastSentAt: () => "壊れた値" }));
    expect(verdict.kind === "wait" && verdict.blockers.map((b) => b.no)).toEqual([8]);
  });

  it("入力: Mautic にメールが無ければ fail", async () => {
    mocks.mautic.store.emails.delete(12);
    expect(await evaluateSend(itemOf(), deps())).toMatchObject({ kind: "fail", reason: expect.stringContaining("メール（id 12）") });
  });

  it("入力: 項目に OK のときの指紋が無ければ fail（理由は FINGERPRINT_CHANGED で始まる。9 番）", async () => {
    const verdict = await evaluateSend(itemOf(preview({ fingerprint: null })), deps());
    expect(verdict.kind).toBe("fail");
    expect(verdict.kind === "fail" && verdict.reason.startsWith(FINGERPRINT_CHANGED)).toBe(true);
  });

  it("入力: セグメントの件数を読めなければ待つ（3 番）", async () => {
    mocks.mautic.count = new IntegrationError("unreachable", "x");
    const verdict = await evaluateSend(itemOf(), deps());
    expect(verdict.kind === "wait" && verdict.blockers.map((b) => b.no)).toEqual([3]);
  });
});

describe("evaluateSend の公開済みの記事を紹介する形（introduces。正常系）", () => {
  it("入力: 新しい形は deployedUrls が空でも記事が 200 なら send", async () => {
    const httpStatus = vi.fn(async () => 200);
    const verdict = await evaluateSend(itemOf(preview({ introduces: true, assets: [] })), deps({ deployedUrls: new Set(), httpStatus }));
    expect(verdict.kind).toBe("send");
    // 見るのはメールのリンク先（クエリを除く）だけ
    expect(httpStatus.mock.calls.map((call) => (call as unknown[])[0])).toEqual([ARTICLE]);
  });

  it("入力: 新しい形は配信の項目が無くても送り、confirmed・反映済みにする", async () => {
    const { ctx, item } = setup({ deployed: false, items: [{ sourceRef: "PRP-2026-0003", preview: preview({ introduces: true, assets: [] }) }] });
    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });
    expect(result.outcomes.map((o) => o.result)).toEqual(["sent"]);
    const after = ctx.cycles.getItem(item.itemId)!;
    expect(after.state).toBe("confirmed");
    expect(after.reflectedAt).not.toBeNull();
  });
});

describe("evaluateSend の公開済みの記事を紹介する形（introduces。異常系）", () => {
  const introducing = (overrides: Parameters<typeof preview>[0] = {}) => itemOf(preview({ introduces: true, assets: [], ...overrides }));
  const blockerNos = (verdict: Awaited<ReturnType<typeof evaluateSend>>) => verdict.kind === "wait" && verdict.blockers.map((b) => b.no);

  it.each([404, 500])("入力: 新しい形で記事が %i なら待つ（2 番）", async (status) => {
    siteStatus = () => status;
    const verdict = await evaluateSend(introducing(), deps());
    expect(blockerNos(verdict)).toEqual([2]);
    expect(verdict.kind === "wait" && verdict.blockers[0]!.text).toContain(ARTICLE);
  });

  it("入力: 旧い形は deployedUrls に無ければ、記事が 200 でも待つ（2 番）", async () => {
    const httpStatus = vi.fn(async () => 200);
    const verdict = await evaluateSend(itemOf(), deps({ deployedUrls: new Set(), httpStatus }));
    expect(blockerNos(verdict)).toEqual([2]);
    expect(httpStatus).not.toHaveBeenCalled();
  });

  it.each<[string, () => Parameters<typeof deps>[0], number]>([
    ["時間帯の外", () => ({ now: new Date("2026-12-25T23:30:00+09:00") }), 1],
    ["14 日以内に送った", () => ({ lastSentAt: () => new Date(IN_HOURS.getTime() - 13 * DAY_MS).toISOString() }), 8],
    ["件数 0", () => ((mocks.mautic.count = 0), {}), 7],
  ])("入力: 新しい形でも %s なら待つ", async (_label, arrange, no) => {
    expect(blockerNos(await evaluateSend(introducing(), deps({ deployedUrls: new Set(), ...arrange() })))).toEqual([no]);
  });

  it.each<[string, () => void]>([
    ["本文が変わった", () => (mocks.mautic.store.emails.get(12)!.customHtml = "<p>変えた本文</p>")],
    ["送信先が別", () => (mocks.mautic.store.campaigns.get(5)!.lists = [{ id: 4 }])],
  ])("入力: 新しい形でも %s なら fail", async (_label, arrange) => {
    arrange();
    expect((await evaluateSend(introducing(), deps({ deployedUrls: new Set() }))).kind).toBe("fail");
  });

  it("入力: 新しい形でもキャンペーンが公開済みなら already_published（公開しない）", async () => {
    mocks.mautic.store.campaigns.get(5)!.isPublished = true;
    expect(await evaluateSend(introducing(), deps({ deployedUrls: new Set() }))).toEqual({ kind: "already_published" });
  });
});

// ---------------------------------------------------------------------------
// runCampaignSend（取る → 判定 → 公開 → executed → 確認）
// ---------------------------------------------------------------------------

describe("runCampaignSend（正常系）", () => {
  it("入力: 条件がすべてそろえばメール→キャンペーンの順に公開し executed→confirmed にする", async () => {
    const { ctx, item } = setup();
    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    expect(publishCalls()).toEqual([
      ["emails", 12],
      ["campaigns", 5],
    ]);
    const after = ctx.cycles.getItem(item.itemId)!;
    expect(after.state).toBe("confirmed");
    expect(after.reflectedAt).not.toBeNull();
    const sentAt = ctx.kv.get("campaign-send:last:email-optin");
    expect(sentAt).toBe("2026-12-25T10:00:00.000+09:00");
    // 確認の処理が送信数を書き直す（公開の直後の値。ここではモックが 8 を返す）
    expect(JSON.parse(ctx.kv.get(`campaign-send:sent:${item.itemId}`)!)).toEqual({
      sentAt,
      emailId: 12,
      campaignId: 5,
      segment: "email-optin",
      segmentCount: 8,
      sentCount: 8,
    });
    expect(result.outcomes).toEqual([
      { itemId: item.itemId, proposalId: "PRP-2026-0003", result: "sent", blockers: [], reason: null, segmentCount: 8 },
    ]);
    expect(result.summary).toBe("PRP-2026-0003 を送った（セグメント email-optin、8 件）");
  });

  it("入力: 送れる項目が 2 つあっても 1 回で送るのは 1 つ", async () => {
    const second = preview({ emailId: 22, campaignId: 15, fingerprint: fingerprintOf(email(22), campaign(15, 22), segment()) });
    const { ctx, items } = setup({
      items: [
        { sourceRef: "PRP-2026-0003", preview: preview() },
        { sourceRef: "PRP-2026-0004", preview: second },
      ],
    });
    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    expect(publishCalls()).toEqual([
      ["emails", 12],
      ["campaigns", 5],
    ]);
    expect(ctx.cycles.getItem(items[0]!.itemId)!.state).toBe("confirmed");
    // 残りは判定しない（状態も理由も変えない）
    expect(ctx.cycles.getItem(items[1]!.itemId)).toMatchObject({ state: "approved", stateReason: null, updatedAt: items[1]!.updatedAt });
    expect(result.outcomes.map((o) => o.result)).toEqual(["sent"]);

    // 次のきっかけでは、同じセグメントに 14 日以内に送ったので待つ（8 番）
    const next = await runCampaignSend(ctx, new AbortController().signal, { clock: () => new Date(IN_HOURS.getTime() + 60 * 60 * 1000) });
    expect(next.outcomes.map((o) => [o.result, o.blockers.map((b) => b.no)])).toEqual([["waiting", [8]]]);
    expect(ctx.cycles.getItem(items[1]!.itemId)!.stateReason).toMatch(/^送信の予約中。そろっていない条件: 8 /);
    expect(next.summary).toBe("送れる項目は無い（待ち 1 件: 条件 8）");
  });

  it("入力: キャンペーンが既に公開済みなら公開せず確認へ回す", async () => {
    mocks.mautic.store.emails.get(12)!.isPublished = true;
    mocks.mautic.store.campaigns.get(5)!.isPublished = true;
    const { ctx, item } = setup();
    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();
    expect(ctx.cycles.getItem(item.itemId)!.state).toBe("confirmed");
    expect(result.outcomes.map((o) => o.result)).toEqual(["already_published"]);
    // 送った時刻は分からないので、気づいた時刻を 8 番の記録と送った記録に残す（観測の SENT: の行に要る）
    expect(ctx.kv.get("campaign-send:last:email-optin")).toBe("2026-12-25T10:00:00.000+09:00");
    expect(JSON.parse(ctx.kv.get(`campaign-send:sent:${item.itemId}`)!)).toMatchObject({
      sentAt: "2026-12-25T10:00:00.000+09:00",
      emailId: 12,
      campaignId: 5,
      segment: "email-optin",
      segmentCount: 8,
    });
    expect(sentCampaignLines(ctx, IN_HOURS)).toHaveLength(1);
  });

  it("入力: already_published でも、送った記録が既にあれば上書きしない", async () => {
    mocks.mautic.store.emails.get(12)!.isPublished = true;
    mocks.mautic.store.campaigns.get(5)!.isPublished = true;
    const { ctx, item } = setup();
    const earlier = { sentAt: "2026-12-24T10:00:00.000+09:00", emailId: 12, campaignId: 5, segment: "email-optin", segmentCount: 7, sentCount: null };
    ctx.kv.set(`campaign-send:sent:${item.itemId}`, JSON.stringify(earlier));
    await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    expect(JSON.parse(ctx.kv.get(`campaign-send:sent:${item.itemId}`)!)).toMatchObject({ sentAt: earlier.sentAt, segmentCount: 7 });
  });

  it("入力: 項目が無ければ何もしない", async () => {
    const { ctx } = setup({ items: [] });
    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });
    expect(result).toEqual({ outcomes: [], summary: "送れる項目は無い" });
  });
});

describe("runCampaignSend（異常系）", () => {
  const segmentWith = (change: (s: Raw) => void) => () => {
    const s = segment();
    change(s);
    mocks.mautic.store.segments.set(SEGMENT_ID, s);
  };
  const campaignWith = (change: (c: Raw) => void) => () => change(mocks.mautic.store.campaigns.get(5)!);
  const filtersOf = (s: Raw) => s.filters as Raw[];

  it.each<[string, { now?: string; arrange?: (ctx: ReturnType<typeof setup>["ctx"]) => void; deployed?: boolean }, number]>([
    ["時刻が 23:00 JST", { now: "2026-12-25T23:00:00+09:00" }, 1],
    ["時刻が 07:59 JST", { now: "2026-12-25T07:59:00+09:00" }, 1],
    ["記事の URL が 404", { arrange: () => (siteStatus = (url) => (url === ARTICLE ? 404 : 200)) }, 2],
    ["配布ファイルの URL が 404", { arrange: () => (siteStatus = (url) => (url === ASSET ? 404 : 200)) }, 2],
    ["記事を含む配信がまだ確かめられていない", { deployed: false }, 2],
    ["トークンが取れない", { arrange: () => (mocks.mautic.readError = new IntegrationError("auth_failed", "Mautic: アクセストークンの取得")) }, 3],
    ["件数 0", { arrange: () => (mocks.mautic.count = 0) }, 7],
    [
      "13 日前に送った",
      { arrange: (ctx) => ctx.kv.set("campaign-send:last:email-optin", new Date(IN_HOURS.getTime() - 13 * DAY_MS).toISOString()) },
      8,
    ],
  ])("入力: %s → 待ち（approved のまま）", async (_label, { now, arrange, deployed }, no) => {
    const { ctx, item } = setup({ deployed });
    arrange?.(ctx);
    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => now ? new Date(now) : IN_HOURS });

    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();
    const after = ctx.cycles.getItem(item.itemId)!;
    expect(after.state).toBe("approved");
    expect(after.stateReason).toMatch(new RegExp(`^送信の予約中。そろっていない条件: ${no} `));
    expect(result.outcomes).toEqual([expect.objectContaining({ result: "waiting", blockers: [expect.objectContaining({ no })] })]);
    expect(result.summary).toBe(`送れる項目は無い（待ち 1 件: 条件 ${no}）`);
  });

  it.each<[string, () => void, string]>([
    ["email.send の email が別の ID", campaignWith((c) => ((c.events as Raw[])[0]!.properties = { email: 99 })), "作ったメール（id 12）以外"],
    ["メールを送るイベントが無い", campaignWith((c) => (c.events = [])), "email.send"],
    ["lists が 2 つ", campaignWith((c) => (c.lists = [{ id: SEGMENT_ID }, { id: 4 }])), "email-optin（id 3）の 1 つだけでない"],
    ["lists が別の ID", campaignWith((c) => (c.lists = [{ id: 4 }])), "email-optin（id 3）の 1 つだけでない"],
    ["フィルターに email_optin が無い", segmentWith((s) => (s.filters = filtersOf(s).slice(1))), "email_optin"],
    ["フィルターに dnc_manual_email が無い", segmentWith((s) => (s.filters = filtersOf(s).slice(0, 3))), "dnc_manual_email"],
    ["email_optin の値が 0", segmentWith((s) => ((filtersOf(s)[0]!.properties as Raw).filter = 0)), "email_optin"],
    ["演算子が != ", segmentWith((s) => (filtersOf(s)[1]!.operator = "!=")), "dnc_unsubscribed"],
    ["つなぎが or", segmentWith((s) => (filtersOf(s)[2]!.glue = "or")), "and"],
    ["alias が違う", segmentWith((s) => (s.alias = "mql")), "alias"],
    ["セグメントが未公開", segmentWith((s) => (s.isPublished = false)), "公開"],
    ["セグメントが全体向けでない", segmentWith((s) => (s.isGlobal = false)), "全体向け"],
    ["本文が変わった", () => (mocks.mautic.store.emails.get(12)!.customHtml = "<p>変えた本文</p>"), FINGERPRINT_CHANGED],
    ["A/B の子ができた（指紋を作れない）", () => (mocks.mautic.store.emails.get(12)!.variantChildren = [{ id: 30 }]), FINGERPRINT_CHANGED],
  ])("入力: %s → failed_check", async (_label, arrange, reasonPart) => {
    arrange();
    const { ctx, item } = setup();
    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();
    const after = ctx.cycles.getItem(item.itemId)!;
    expect(after.state).toBe("failed_check");
    expect(after.stateReason).toContain(reasonPart);
    expect(result.outcomes.map((o) => o.result)).toEqual(["failed"]);
    expect(result.summary).toBe("送れる項目は無い。失敗 1 件");
  });

  it("入力: 本文が変わったときの理由は FINGERPRINT_CHANGED で始まる（cycle-collect が作り直す目印）", async () => {
    mocks.mautic.store.emails.get(12)!.subject = "変えた件名";
    const { ctx, item } = setup();
    await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });
    expect(ctx.cycles.getItem(item.itemId)!.stateReason!.startsWith(FINGERPRINT_CHANGED)).toBe(true);
  });

  it("サーバ: キャンペーンの公開で失敗したら approved のまま、次はメールを飛ばしてキャンペーンだけ公開する", async () => {
    mocks.mautic.failures.set("campaigns:5", { applied: false });
    const { ctx, item } = setup();
    const first = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    expect(publishCalls()).toEqual([
      ["emails", 12],
      ["campaigns", 5],
    ]);
    expect(ctx.cycles.getItem(item.itemId)).toMatchObject({ state: "approved", stateReason: "キャンペーンの公開に失敗した（遅れて反映されることがあるので、次のきっかけで確かめるまで、ほかのキャンペーンは送らない）" });
    expect(first.outcomes.map((o) => o.result)).toEqual(["failed"]);
    expect(first.summary).toBe("送れる項目は無い。失敗 1 件");
    expect(ctx.kv.get("campaign-send:last:email-optin")).toBeNull();

    mocks.mautic.failures.clear();
    mocks.mautic.publisher.publish.mockClear();
    await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });
    expect(publishCalls()).toEqual([["campaigns", 5]]);
    expect(ctx.cycles.getItem(item.itemId)!.state).toBe("confirmed");
  });

  it("サーバ: メールの公開で失敗したら approved のままで、キャンペーンは公開しない", async () => {
    mocks.mautic.failures.set("emails:12", { applied: false });
    const { ctx, item } = setup();
    await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    expect(publishCalls()).toEqual([["emails", 12]]);
    expect(ctx.cycles.getItem(item.itemId)).toMatchObject({ state: "approved", stateReason: "メールの公開に失敗した（次のきっかけでやり直す）" });
  });

  it("サーバ: 公開の応答が失われても、読み直して公開済みなら送ったとみなす", async () => {
    mocks.mautic.failures.set("campaigns:5", { applied: true });
    const { ctx, item } = setup();
    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    expect(publishCalls()).toEqual([
      ["emails", 12],
      ["campaigns", 5],
    ]);
    expect(ctx.cycles.getItem(item.itemId)!.state).toBe("confirmed");
    expect(ctx.kv.get("campaign-send:last:email-optin")).not.toBeNull();
    expect(result.outcomes.map((o) => o.result)).toEqual(["sent"]);
  });

  it("入力: 別の起動が先に取った項目は飛ばす", async () => {
    const { ctx, item } = setup();
    const stale = ctx.cycles.getItem(item.itemId)!;
    await new Promise((resolve) => setTimeout(resolve, 5));
    // 一覧を読んだ後に、別の起動が項目を取った（updatedAt が変わった）
    ctx.cycles.transition(item.itemId, ["approved"], "approved", "別の起動");
    const original = ctx.cycles.listItemsByKind.bind(ctx.cycles);
    vi.spyOn(ctx.cycles, "listItemsByKind").mockImplementation((kind, states) => (kind === "campaign" ? [stale] : original(kind, states)));

    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });
    expect(mocks.mautic.publisher.getRaw).not.toHaveBeenCalled();
    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();
    expect(ctx.cycles.getItem(item.itemId)!.stateReason).toBe("別の起動");
    expect(result.outcomes).toEqual([]);
  });

  it("入力: 別の起動が確かめている途中（10 分以内）の項目は飛ばし、それより古ければ取り直す", async () => {
    const { ctx, item } = setup();
    ctx.cycles.transition(item.itemId, ["approved"], "approved", "送信を確かめている");
    const claimedAt = Date.parse(ctx.cycles.getItem(item.itemId)!.updatedAt);

    const during = await runCampaignSend(ctx, new AbortController().signal, { clock: () => new Date(claimedAt + 60_000) });
    expect(during.outcomes).toEqual([]);
    expect(mocks.mautic.publisher.getRaw).not.toHaveBeenCalled();

    // 途中で止まった起動の取りは 10 分で切れる
    const later = await runCampaignSend(ctx, new AbortController().signal, { clock: () => new Date(claimedAt + 11 * 60_000) });
    expect(later.outcomes).toHaveLength(1);
  });

  it("入力: 判定の途中で差し戻されたら公開しない", async () => {
    const { ctx, item } = setup();
    // 公開サイトの確認の間に、人が差し戻した
    siteStatus = () => {
      ctx.cycles.transition(item.itemId, ["approved"], "rejected", "差し戻し");
      return 200;
    };
    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });
    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();
    expect(ctx.cycles.getItem(item.itemId)!.state).toBe("rejected");
    expect(result.outcomes).toEqual([]);
  });

  it("SUMMARY にメールアドレスが出ない", async () => {
    const { ctx, item, items } = setup({
      items: [
        { sourceRef: "PRP-2026-0003", preview: preview() },
        { sourceRef: "PRP-2026-0005", preview: preview({ emailId: 22, campaignId: 15, fingerprint: "0".repeat(64) }) },
      ],
    });
    // 1 つ目は送り、2 つ目は指紋が違うので failed_check（maxSends を 2 にして両方を判定させる）
    const sent = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS, maxSends: 2 });
    const waited = await runCampaignSend(ctx, new AbortController().signal, { clock: () => new Date("2026-12-25T23:30:00+09:00") });

    const texts = [
      sent.summary,
      waited.summary,
      ...sent.outcomes.map((o) => `${o.reason ?? ""} ${o.blockers.map((b) => b.text).join(" ")}`),
      ...[item, ...items].map((i) => ctx.cycles.getItem(i.itemId)!.stateReason ?? ""),
      ctx.kv.get(`campaign-send:sent:${item.itemId}`) ?? "",
      ctx.kv.get("campaign-send:inflight:email-optin") ?? "",
    ];
    for (const text of texts) {
      // 固定データの差出人・返信先のアドレスそのものと、アドレスの形のどちらも出ない
      expect(text).not.toContain("info@example.com");
      expect(text).not.toContain("reply@example.com");
      expect(text).not.toMatch(/@/);
    }
    expect(sent.summary).toContain("PRP-2026-0003 を送った（セグメント email-optin、8 件）");
  });
});

describe("runCampaignSend（2 通目を送らない。修正 1 回目）", () => {
  const two = () =>
    setup({
      items: [
        { sourceRef: "PRP-2026-0003", preview: preview() },
        { sourceRef: "PRP-2026-0004", preview: preview({ emailId: 22, campaignId: 15, fingerprint: fingerprintOf(email(22), campaign(15, 22), segment()) }) },
      ],
    });
  const INFLIGHT = "campaign-send:inflight:email-optin";
  const campaignPublishes = () => publishCalls().filter(([resource]) => resource === "campaigns");

  it("入力: 2 つの起動が同時に動いても、項目 2 つのうちキャンペーンを公開するのは 1 回だけ", async () => {
    const { ctx, items } = two();
    const [a, b] = await Promise.all([
      runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS }),
      runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS }),
    ]);

    expect(campaignPublishes()).toHaveLength(1);
    const results = [...a.outcomes, ...b.outcomes].map((o) => o.result).sort();
    expect(results).toEqual(["sent", "waiting"]);
    const waiting = [...a.outcomes, ...b.outcomes].find((o) => o.result === "waiting")!;
    expect(waiting.blockers.map((blocker) => blocker.no)).toEqual([8]);
    expect(items.map((i) => ctx.cycles.getItem(i.itemId)!.state).sort()).toEqual(["approved", "confirmed"]);
    expect(ctx.kv.get(INFLIGHT)).toBeNull();
  });

  it("入力: 判定の間に別の起動が送り終えたら、公開の直前の読み直し（8 番）で送らない", async () => {
    const { ctx, items } = two();
    // B の判定（キャンペーンの読み取り）を、A を送り終えるまで止める
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const getRaw = mocks.mautic.publisher.getRaw.getMockImplementation()!;
    mocks.mautic.publisher.getRaw.mockImplementation(async (resource, id) => {
      if (resource === "campaigns" && id === 15) await released;
      return getRaw(resource, id);
    });
    // B を先に取る起動（B だけが見える）と、A を送る起動
    const original = ctx.cycles.listItemsByKind.bind(ctx.cycles);
    // 最初の campaign の一覧だけ B に絞り、そこで差し替えを戻す（起動の始めの await の後に一覧を取っても同じに動く）
    let listed!: () => void;
    const onlyBListed = new Promise<void>((resolve) => (listed = resolve));
    const onlyB = vi.spyOn(ctx.cycles, "listItemsByKind").mockImplementation((kind, states) => {
      if (kind !== "campaign") return original(kind, states);
      onlyB.mockRestore();
      listed();
      return original(kind, states).filter((i) => i.itemId === items[1]!.itemId);
    });
    const slow = runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });
    await onlyBListed;
    await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });
    expect(ctx.cycles.getItem(items[0]!.itemId)!.state).toBe("confirmed");
    release();
    const result = await slow;

    expect(campaignPublishes()).toEqual([["campaigns", 5]]);
    expect(result.outcomes).toEqual([expect.objectContaining({ itemId: items[1]!.itemId, result: "waiting", blockers: [expect.objectContaining({ no: 8 })] })]);
    expect(ctx.cycles.getItem(items[1]!.itemId)!.stateReason).toMatch(/^送信の予約中。そろっていない条件: 8 同じセグメント/);
  });

  it("サーバ: 公開の例外と読み直しの例外の後、同じ起動でも次の起動でもほかの項目を公開しない（しるしが残る）", async () => {
    mocks.mautic.failures.set("campaigns:5", { applied: false, rereadFails: true });
    const { ctx, items } = two();
    const [a, b] = items as [CycleItem, CycleItem];
    const first = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS, maxSends: 2 });

    // 結果が分からないので、この起動では B を判定しない（状態も変えない）
    expect(publishCalls()).toEqual([
      ["emails", 12],
      ["campaigns", 5],
    ]);
    expect(first.outcomes.map((o) => [o.itemId, o.result])).toEqual([[a.itemId, "failed"]]);
    expect(ctx.cycles.getItem(a.itemId)!.stateReason).toMatch(/^キャンペーンの公開の結果を確かめられなかった/);
    expect(ctx.cycles.getItem(b.itemId)).toMatchObject({ state: "approved", updatedAt: b.updatedAt });
    expect(JSON.parse(ctx.kv.get(INFLIGHT)!)).toEqual({ itemId: a.itemId, campaignId: 5, at: "2026-12-25T10:00:00.000+09:00" });

    // 次の起動: A の読み取りはまだ失敗する（3 番の待ち）。B はしるしがあるので公開しない（8 番の待ち）
    mocks.mautic.failures.clear();
    mocks.mautic.publisher.publish.mockClear();
    const next = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS, maxSends: 2 });
    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();
    expect(next.outcomes.find((o) => o.itemId === b.itemId)).toMatchObject({ result: "waiting", blockers: [expect.objectContaining({ no: 8 })] });
    expect(ctx.cycles.getItem(b.itemId)!.stateReason).toContain("送信中のしるしが残っている（項目 ");
    expect(ctx.kv.get(INFLIGHT)).not.toBeNull();

    // Mautic が戻り、A が未公開と分かれば A を送り直してしるしを外す。B は 14 日の間隔で待つ
    mocks.mautic.rereadFailing.clear();
    const third = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS, maxSends: 2 });
    expect(publishCalls()).toEqual([["campaigns", 5]]);
    expect(ctx.cycles.getItem(a.itemId)!.state).toBe("confirmed");
    expect(ctx.cycles.getItem(b.itemId)!.state).toBe("approved");
    expect(third.outcomes.find((o) => o.itemId === b.itemId)).toMatchObject({ result: "waiting" });
    expect(ctx.kv.get(INFLIGHT)).toBeNull();
  });

  it("サーバ: キャンペーンの PATCH が例外で読み直しが未公開でも、しるしを残して止め、次の起動で同じ項目だけを公開し直す（R18）", async () => {
    mocks.mautic.failures.set("campaigns:5", { applied: false });
    const { ctx, items } = two();
    const [a, b] = items as [CycleItem, CycleItem];
    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS, maxSends: 2 });

    // 遅れて反映されうるので「未公開」は確定とみなさない。しるしを残し、この起動では B へ進まない
    expect(campaignPublishes()).toEqual([["campaigns", 5]]);
    expect(result.outcomes.map((o) => [o.itemId, o.result])).toEqual([[a.itemId, "failed"]]);
    expect(JSON.parse(ctx.kv.get(INFLIGHT)!)).toMatchObject({ itemId: a.itemId, campaignId: 5 });
    expect(ctx.cycles.getItem(b.itemId)).toMatchObject({ state: "approved", updatedAt: b.updatedAt });

    // 次の起動: A が先に取られ（しるしの持ち主なので 8 番で止まらない）、メールを飛ばしてキャンペーンだけを公開する。B は 14 日の待ち
    mocks.mautic.failures.clear();
    mocks.mautic.publisher.publish.mockClear();
    const next = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS, maxSends: 2 });
    expect(publishCalls()).toEqual([["campaigns", 5]]);
    expect(ctx.cycles.getItem(a.itemId)!.state).toBe("confirmed");
    expect(next.outcomes.map((o) => [o.itemId, o.result])).toEqual([
      [a.itemId, "sent"],
      [b.itemId, "waiting"],
    ]);
    const waiting = next.outcomes[1]!;
    expect(waiting.blockers).toEqual([expect.objectContaining({ no: 8 })]);
    expect(waiting.blockers[0]!.inflightOwner).toBeUndefined();
    expect(ctx.kv.get(INFLIGHT)).toBeNull();
    expect(ctx.kv.get("campaign-send:last:email-optin")).toBe("2026-12-25T10:00:00.000+09:00");
  });

  it("サーバ: しるしの項目が後で already_published と分かれば、last を書いてしるしを外す", async () => {
    mocks.mautic.failures.set("campaigns:5", { applied: true, rereadFails: true });
    const { ctx, items } = two();
    const [a, b] = items as [CycleItem, CycleItem];
    await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });
    expect(ctx.kv.get(INFLIGHT)).not.toBeNull();
    expect(ctx.kv.get("campaign-send:last:email-optin")).toBeNull();

    mocks.mautic.failures.clear();
    mocks.mautic.rereadFailing.clear();
    mocks.mautic.publisher.publish.mockClear();
    const later = new Date(IN_HOURS.getTime() + 60 * 60 * 1000);
    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => later, maxSends: 2 });

    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();
    expect(ctx.cycles.getItem(a.itemId)!.state).toBe("confirmed");
    expect(result.outcomes.find((o) => o.itemId === a.itemId)!.result).toBe("already_published");
    expect(ctx.kv.get("campaign-send:last:email-optin")).toBe("2026-12-25T11:00:00.000+09:00");
    expect(ctx.kv.get(INFLIGHT)).toBeNull();
    // B は送らない（しるしが先に判定された場合は 8 番の「別のキャンペーン」、後なら 14 日の間隔で待つ）
    expect(ctx.cycles.getItem(b.itemId)!.state).toBe("approved");
  });

  it("入力: 22:59 に判定を始め、公開の直前が 23:00 なら送らない（待ちに戻し、しるしを書かない）", async () => {
    const { ctx, item } = setup();
    const clock = vi
      .fn<() => Date>()
      .mockReturnValueOnce(new Date("2026-12-25T22:59:59+09:00"))
      .mockReturnValue(new Date("2026-12-25T23:00:00+09:00"));
    const result = await runCampaignSend(ctx, new AbortController().signal, { clock });

    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();
    expect(ctx.cycles.getItem(item.itemId)).toMatchObject({ state: "approved", stateReason: expect.stringMatching(/^送信の予約中。そろっていない条件: 1 /) });
    expect(result.outcomes).toEqual([expect.objectContaining({ result: "waiting", blockers: [expect.objectContaining({ no: 1 })] })]);
    expect(ctx.kv.get(INFLIGHT)).toBeNull();
  });

  it("入力: 送った時刻（sent_at）は公開の直前に取った時刻", async () => {
    const { ctx } = setup();
    const clock = vi
      .fn<() => Date>()
      .mockReturnValueOnce(new Date("2026-12-25T10:00:00+09:00"))
      .mockReturnValue(new Date("2026-12-25T10:00:07+09:00"));
    await runCampaignSend(ctx, new AbortController().signal, { clock });
    expect(ctx.kv.get("campaign-send:last:email-optin")).toBe("2026-12-25T10:00:07.000+09:00");
  });

  it("入力: 判定の間に差し戻された項目の待ちは、結果に返さず SUMMARY に数えない", async () => {
    const { ctx, item } = setup();
    mocks.mautic.count = 0;
    siteStatus = () => {
      ctx.cycles.transition(item.itemId, ["approved"], "rejected", "差し戻し");
      return 200;
    };
    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });
    expect(result).toEqual({ outcomes: [], summary: "送れる項目は無い" });
    expect(ctx.cycles.getItem(item.itemId)!.state).toBe("rejected");
  });
});

describe("runCampaignSend（持ち主が approved でないしるし。修正 2 回目）", () => {
  const INFLIGHT = "campaign-send:inflight:email-optin";
  const LAST = "campaign-send:last:email-optin";
  const two = () =>
    setup({
      items: [
        { sourceRef: "PRP-2026-0003", preview: preview() },
        { sourceRef: "PRP-2026-0004", preview: preview({ emailId: 22, campaignId: 15, fingerprint: fingerprintOf(email(22), campaign(15, 22), segment()) }) },
      ],
    });
  const mark = (itemId: string, campaignId?: number) =>
    JSON.stringify({ itemId, ...(campaignId === undefined ? {} : { campaignId }), at: "2026-12-24T10:00:00.000+09:00" });
  const later = new Date(IN_HOURS.getTime() + 60 * 60 * 1000);

  it("入力: 持ち主が差し戻し（rejected）で、キャンペーンが未公開なら、しるしを外して次の項目を送る", async () => {
    const { ctx, items } = two();
    const [a, b] = items as [CycleItem, CycleItem];
    ctx.kv.set(INFLIGHT, mark(a.itemId, 5));
    ctx.cycles.transition(a.itemId, ["approved"], "rejected", "差し戻し");

    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    expect(publishCalls()).toEqual([
      ["emails", 22],
      ["campaigns", 15],
    ]);
    expect(ctx.cycles.getItem(b.itemId)!.state).toBe("confirmed");
    expect(result.outcomes).toEqual([expect.objectContaining({ itemId: b.itemId, result: "sent" })]);
    expect(ctx.kv.get(LAST)).toBe("2026-12-25T10:00:00.000+09:00");
    expect(ctx.kv.get(INFLIGHT)).toBeNull();
  });

  it("入力: 持ち主が「実行した」で confirmed、キャンペーンが公開済みなら、last を書いてしるしを外し、次の項目は 14 日の待ち", async () => {
    const { ctx, items } = two();
    const [a, b] = items as [CycleItem, CycleItem];
    ctx.kv.set(INFLIGHT, mark(a.itemId, 5));
    mocks.mautic.store.campaigns.get(5)!.isPublished = true;
    ctx.cycles.transition(a.itemId, ["approved"], "executed", "実行した");
    ctx.cycles.transition(a.itemId, ["executed"], "confirmed", "確かめた");

    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => later });

    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();
    expect(ctx.kv.get(LAST)).toBe("2026-12-25T11:00:00.000+09:00");
    expect(ctx.kv.get(INFLIGHT)).toBeNull();
    const waiting = result.outcomes.find((o) => o.itemId === b.itemId)!;
    expect(waiting).toMatchObject({ result: "waiting", blockers: [expect.objectContaining({ no: 8 })] });
    expect(waiting.blockers[0]!.text).not.toContain("送信中のしるし");
    expect(result.summary).toBe("送れる項目は無い（待ち 1 件: 条件 8）");
  });

  it("入力: 片づけで公開済みと分かった項目は、気づいた時刻の送った記録を書く（confirmed なら SENT: の行が出る）", async () => {
    const { ctx, items } = two();
    const [a] = items as [CycleItem, CycleItem];
    ctx.kv.set(INFLIGHT, mark(a.itemId, 5));
    mocks.mautic.store.campaigns.get(5)!.isPublished = true;
    ctx.cycles.transition(a.itemId, ["approved"], "executed", "実行した");
    ctx.cycles.transition(a.itemId, ["executed"], "confirmed", "確かめた");

    await runCampaignSend(ctx, new AbortController().signal, { clock: () => later });

    expect(JSON.parse(ctx.kv.get(`campaign-send:sent:${a.itemId}`)!)).toEqual({
      sentAt: "2026-12-25T11:00:00.000+09:00",
      emailId: 12,
      campaignId: 5,
      segment: "email-optin",
      segmentCount: 8,
      sentCount: null,
    });
    expect(sentCampaignLines(ctx, later)).toEqual([expect.stringContaining("sent_at=2026-12-25T11:00:00.000+09:00 ")]);
  });

  it("サーバ: 片づけでキャンペーンが Mautic に無くても、ID が分かれば送った記録を書く", async () => {
    const { ctx, items } = two();
    const [a] = items as [CycleItem, CycleItem];
    ctx.kv.set(INFLIGHT, mark(a.itemId, 5));
    mocks.mautic.store.campaigns.delete(5);
    ctx.cycles.transition(a.itemId, ["approved"], "rejected", "差し戻し");

    await runCampaignSend(ctx, new AbortController().signal, { clock: () => later });

    expect(JSON.parse(ctx.kv.get(`campaign-send:sent:${a.itemId}`)!)).toMatchObject({ emailId: 12, campaignId: 5 });
    // confirmed でない項目は行にならない
    expect(sentCampaignLines(ctx, later)).toEqual([]);
  });

  it("入力: 片づけでも、送った記録が既にあれば上書きしない", async () => {
    const { ctx, items } = two();
    const [a] = items as [CycleItem, CycleItem];
    ctx.kv.set(INFLIGHT, mark(a.itemId, 5));
    ctx.kv.set(`campaign-send:sent:${a.itemId}`, "前の記録");
    mocks.mautic.store.campaigns.get(5)!.isPublished = true;
    ctx.cycles.transition(a.itemId, ["approved"], "rejected", "差し戻し");

    await runCampaignSend(ctx, new AbortController().signal, { clock: () => later });

    expect(ctx.kv.get(`campaign-send:sent:${a.itemId}`)).toBe("前の記録");
  });

  it("入力: 片づけで未公開と分かった・しるしのキャンペーンが項目のものと違う（emailId が分からない）なら書かない", async () => {
    const { ctx, items } = two();
    const [a] = items as [CycleItem, CycleItem];
    ctx.cycles.transition(a.itemId, ["approved"], "rejected", "差し戻し");
    ctx.kv.set(INFLIGHT, mark(a.itemId, 5));
    await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS, maxSends: 0 });
    expect(ctx.kv.get(INFLIGHT)).toBeNull();
    expect(ctx.kv.get(`campaign-send:sent:${a.itemId}`)).toBeNull();

    ctx.kv.set(INFLIGHT, mark(a.itemId, 99));
    await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS, maxSends: 0 });
    expect(ctx.kv.get(INFLIGHT)).toBeNull();
    expect(ctx.kv.get(`campaign-send:sent:${a.itemId}`)).toBeNull();
  });

  it("入力: 既に新しい last があれば、片づけで古い時刻に書き戻さない", async () => {
    const { ctx, items } = two();
    const [a] = items as [CycleItem, CycleItem];
    ctx.kv.set(INFLIGHT, mark(a.itemId, 5));
    ctx.kv.set(LAST, "2026-12-25T12:00:00.000+09:00");
    mocks.mautic.store.campaigns.get(5)!.isPublished = true;
    ctx.cycles.transition(a.itemId, ["approved"], "rejected", "差し戻し");

    await runCampaignSend(ctx, new AbortController().signal, { clock: () => later });

    expect(ctx.kv.get(LAST)).toBe("2026-12-25T12:00:00.000+09:00");
    expect(ctx.kv.get(INFLIGHT)).toBeNull();
  });

  it("入力: 持ち主が approved のままなら、起動の始めには Mautic を読まない（項目の判定に任せる）", async () => {
    const { ctx, items } = two();
    const [a] = items as [CycleItem, CycleItem];
    ctx.kv.set(INFLIGHT, mark(a.itemId, 5));
    mocks.mautic.readError = new IntegrationError("unreachable", "Mautic: 読み取り");

    await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    // 読んだのは項目ごとの判定（3 番。メールの読み取りで失敗して止まる）だけで、起動の始めのキャンペーンの読み取りは無い
    expect(mocks.mautic.publisher.getRaw.mock.calls.map(([resource, id]) => [resource, id])).toEqual([
      ["emails", 12],
      ["emails", 22],
    ]);
    expect(ctx.kv.get(INFLIGHT)).toBe(mark(a.itemId, 5));
  });

  it("サーバ: 持ち主の項目が approved でなくても、キャンペーンを読めなければしるしを残す", async () => {
    const { ctx, items } = two();
    const [a, b] = items as [CycleItem, CycleItem];
    ctx.kv.set(INFLIGHT, mark(a.itemId, 5));
    ctx.cycles.transition(a.itemId, ["approved"], "rejected", "差し戻し");
    mocks.mautic.rereadFailing.add("campaigns:5");

    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();
    expect(ctx.kv.get(INFLIGHT)).toBe(mark(a.itemId, 5));
    expect(ctx.kv.get(LAST)).toBeNull();
    expect(result.outcomes).toEqual([expect.objectContaining({ itemId: b.itemId, result: "waiting", blockers: [expect.objectContaining({ no: 8 })] })]);
    expect(result.summary).toBe(`送れる項目は無い（待ち 1 件: 条件 8）。送信中のしるしが残っている（項目 ${a.itemId}）`);
  });

  it("入力: 片づけのために読んでいる間に、ほかの起動が新しいしるしを書いたら、それは消さない", async () => {
    const { ctx, items } = two();
    const [a, b] = items as [CycleItem, CycleItem];
    ctx.kv.set(INFLIGHT, mark(a.itemId, 5));
    ctx.cycles.transition(a.itemId, ["approved"], "rejected", "差し戻し");
    const fresh = mark("（ほかの起動の項目）", 99);
    const getRaw = mocks.mautic.publisher.getRaw.getMockImplementation()!;
    mocks.mautic.publisher.getRaw.mockImplementationOnce(async (resource, id) => {
      ctx.kv.set(INFLIGHT, fresh);
      return getRaw(resource, id);
    });

    await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();
    expect(ctx.kv.get(INFLIGHT)).toBe(fresh);
    expect(ctx.cycles.getItem(b.itemId)!.stateReason).toContain("送信中のしるしが残っている（項目 （ほかの起動の項目））");
  });

  it("サーバ: campaignId の無い古い形のしるしは、持ち主が approved でなくても残す", async () => {
    const { ctx, items } = two();
    const [a] = items as [CycleItem, CycleItem];
    ctx.kv.set(INFLIGHT, mark(a.itemId));
    ctx.cycles.transition(a.itemId, ["approved"], "rejected", "差し戻し");

    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();
    expect(ctx.kv.get(INFLIGHT)).toBe(mark(a.itemId));
    expect(result.summary).toContain(`送信中のしるしが残っている（項目 ${a.itemId}）`);
  });

  // 6 番の失敗は「未公開と読めた」直後だが、Mautic（PHP）の遅れた反映で公開が効きうる（R18 と同じ理由）ので、
  // しるしはすぐ外さず、CLAIM_TTL_MS の後の起動の始めの片づけ（settleOrphanInflight）に任せる
  const markNow = (itemId: string) => JSON.stringify({ itemId, campaignId: 5, at: IN_HOURS.toISOString() });
  const minutesAfter = (minutes: number) => new Date(IN_HOURS.getTime() + minutes * 60 * 1000);

  it("サーバ: 自分がしるしの持ち主のまま 6 番の失敗に落ちても、しるしは残り、CLAIM_TTL_MS の後の起動で片づけが外す（未公開）", async () => {
    const { ctx, items } = two();
    const [a, b] = items as [CycleItem, CycleItem];
    ctx.kv.set(INFLIGHT, markNow(a.itemId));
    // 6 番: A のキャンペーンだけ、送信先が email-optin の 1 つだけでない（B は送れる形のまま）
    mocks.mautic.store.campaigns.get(5)!.lists = [{ id: SEGMENT_ID }, { id: 99 }];

    const first = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    // 失敗にするだけで、しるしは残る。同じ起動のほかの項目は 8 番（送信中のしるし）で待つ
    expect(ctx.cycles.getItem(a.itemId)!.state).toBe("failed_check");
    expect(first.outcomes.find((o) => o.itemId === a.itemId)!.result).toBe("failed");
    expect(ctx.kv.get(INFLIGHT)).toBe(markNow(a.itemId));
    expect(first.outcomes.find((o) => o.itemId === b.itemId)).toMatchObject({
      result: "waiting",
      blockers: [expect.objectContaining({ no: 8, inflightOwner: a.itemId })],
    });
    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();

    // CLAIM_TTL_MS 以内の起動でも片づけない（Mautic のキャンペーンを読まない）
    mocks.mautic.publisher.getRaw.mockClear();
    await runCampaignSend(ctx, new AbortController().signal, { clock: () => minutesAfter(5) });
    expect(mocks.mautic.publisher.getRaw.mock.calls.some(([resource, id]) => resource === "campaigns" && id === 5)).toBe(false);
    expect(ctx.kv.get(INFLIGHT)).toBe(markNow(a.itemId));
    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();

    // CLAIM_TTL_MS の後の起動: 片づけが読み直して未公開ならしるしを外し、次の項目を送る
    const third = await runCampaignSend(ctx, new AbortController().signal, { clock: () => minutesAfter(11) });
    expect(ctx.kv.get(INFLIGHT)).toBeNull();
    expect(ctx.kv.get(`campaign-send:sent:${a.itemId}`)).toBeNull();
    expect(third.outcomes).toEqual([expect.objectContaining({ itemId: b.itemId, result: "sent" })]);
    expect(publishCalls()).toEqual([
      ["emails", 22],
      ["campaigns", 15],
    ]);
  });

  it("サーバ: 6 番の失敗の後に遅れて公開が効いていたら、CLAIM_TTL_MS の後の片づけが last と送った記録を書いてしるしを外す（次の項目は 14 日の待ち）", async () => {
    const { ctx, items } = two();
    const [a, b] = items as [CycleItem, CycleItem];
    ctx.kv.set(INFLIGHT, markNow(a.itemId));
    // 6 番: A のキャンペーンだけ、送信先が email-optin の 1 つだけでない（B は送れる形のまま）
    mocks.mautic.store.campaigns.get(5)!.lists = [{ id: SEGMENT_ID }, { id: 99 }];

    await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });
    expect(ctx.cycles.getItem(a.itemId)!.state).toBe("failed_check");
    expect(ctx.kv.get(INFLIGHT)).toBe(markNow(a.itemId));

    // Mautic（PHP）の遅れた反映で、未公開と読んだ後にキャンペーンの公開が効いた
    mocks.mautic.store.campaigns.get(5)!.isPublished = true;
    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => minutesAfter(11) });

    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();
    expect(ctx.kv.get(INFLIGHT)).toBeNull();
    expect(ctx.kv.get(LAST)).toBe("2026-12-25T10:11:00.000+09:00");
    expect(JSON.parse(ctx.kv.get(`campaign-send:sent:${a.itemId}`)!)).toMatchObject({
      sentAt: "2026-12-25T10:11:00.000+09:00",
      emailId: 12,
      campaignId: 5,
      segment: "email-optin",
    });
    const waiting = result.outcomes.find((o) => o.itemId === b.itemId)!;
    expect(waiting).toMatchObject({ result: "waiting", blockers: [expect.objectContaining({ no: 8 })] });
    expect(waiting.blockers[0]!.inflightOwner).toBeUndefined();
  });

  it("サーバ: 自分がしるしの持ち主でも、3 番（Mautic に届かない）の待ちではしるしを残す", async () => {
    const { ctx, items } = two();
    const [a] = items as [CycleItem, CycleItem];
    ctx.kv.set(INFLIGHT, mark(a.itemId, 5));
    mocks.mautic.rereadFailing.add("campaigns:5");

    await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    expect(ctx.cycles.getItem(a.itemId)!.state).toBe("approved");
    expect(ctx.kv.get(INFLIGHT)).toBe(mark(a.itemId, 5));
  });
});

describe("runCampaignSend（公開の途中のしるしを片づけない。修正 3 回目）", () => {
  const INFLIGHT = "campaign-send:inflight:email-optin";
  const LAST = "campaign-send:last:email-optin";
  const two = () =>
    setup({
      items: [
        { sourceRef: "PRP-2026-0003", preview: preview() },
        { sourceRef: "PRP-2026-0004", preview: preview({ emailId: 22, campaignId: 15, fingerprint: fingerprintOf(email(22), campaign(15, 22), segment()) }) },
      ],
    });
  const markAt = (itemId: string, at: Date) => JSON.stringify({ itemId, campaignId: 5, at: at.toISOString() });
  const minutesBefore = (minutes: number) => new Date(IN_HOURS.getTime() - minutes * 60 * 1000);

  it("入力: 持ち主が rejected でも、しるしの at が今（10 分以内）なら、未公開でも片づけない", async () => {
    const { ctx, items } = two();
    const [a, b] = items as [CycleItem, CycleItem];
    ctx.kv.set(INFLIGHT, markAt(a.itemId, IN_HOURS));
    ctx.cycles.transition(a.itemId, ["approved"], "rejected", "差し戻し");

    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();
    expect(mocks.mautic.publisher.getRaw.mock.calls.some(([resource, id]) => resource === "campaigns" && id === 5)).toBe(false);
    expect(ctx.kv.get(INFLIGHT)).toBe(markAt(a.itemId, IN_HOURS));
    expect(result.outcomes).toEqual([expect.objectContaining({ itemId: b.itemId, result: "waiting", blockers: [expect.objectContaining({ no: 8, inflightOwner: a.itemId })] })]);
  });

  it("入力: しるしの at が 11 分前なら、持ち主が rejected で未公開のしるしを外し、次の項目を送る", async () => {
    const { ctx, items } = two();
    const [a, b] = items as [CycleItem, CycleItem];
    ctx.kv.set(INFLIGHT, markAt(a.itemId, minutesBefore(11)));
    ctx.cycles.transition(a.itemId, ["approved"], "rejected", "差し戻し");

    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    expect(result.outcomes).toEqual([expect.objectContaining({ itemId: b.itemId, result: "sent" })]);
    expect(ctx.kv.get(INFLIGHT)).toBeNull();
  });

  it("入力: 持ち主のキャンペーンが Mautic に無ければ、公開済みと同じに last を書いてしるしを外す（次の項目は 14 日の待ち）", async () => {
    const { ctx, items } = two();
    const [a, b] = items as [CycleItem, CycleItem];
    ctx.kv.set(INFLIGHT, markAt(a.itemId, minutesBefore(60)));
    ctx.cycles.transition(a.itemId, ["approved"], "rejected", "差し戻し");
    mocks.mautic.store.campaigns.delete(5);

    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    expect(mocks.mautic.publisher.publish).not.toHaveBeenCalled();
    expect(ctx.kv.get(LAST)).toBe("2026-12-25T10:00:00.000+09:00");
    expect(ctx.kv.get(INFLIGHT)).toBeNull();
    const waiting = result.outcomes.find((o) => o.itemId === b.itemId)!;
    expect(waiting).toMatchObject({ result: "waiting", blockers: [expect.objectContaining({ no: 8 })] });
    expect(waiting.blockers[0]!.inflightOwner).toBeUndefined();
  });

  it("入力: 時間帯（8〜23 時）の外では、片づけのために Mautic を読まない", async () => {
    const { ctx, items } = two();
    const [a] = items as [CycleItem, CycleItem];
    const night = new Date("2026-12-25T23:30:00+09:00");
    ctx.kv.set(INFLIGHT, markAt(a.itemId, minutesBefore(60)));
    ctx.cycles.transition(a.itemId, ["approved"], "rejected", "差し戻し");

    await runCampaignSend(ctx, new AbortController().signal, { clock: () => night });

    expect(mocks.mautic.publisher.getRaw).not.toHaveBeenCalled();
    expect(ctx.kv.get(INFLIGHT)).toBe(markAt(a.itemId, minutesBefore(60)));
  });

  it("入力: 公開の応答を待つ間に持ち主が差し戻されても、同じプロセスの別の起動はそのしるしを片づけない（10 分を過ぎていても）", async () => {
    const { ctx, items } = two();
    const [a, b] = items as [CycleItem, CycleItem];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let waitingPublish!: () => void;
    const publishing = new Promise<void>((resolve) => (waitingPublish = resolve));
    const publish = mocks.mautic.publisher.publish.getMockImplementation()!;
    mocks.mautic.publisher.publish.mockImplementation(async (resource, id) => {
      if (resource === "campaigns") {
        waitingPublish();
        await gate;
      }
      return publish(resource, id);
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const first = runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });
    await publishing;
    // 人が差し戻す（SENDING_REASON の approved の項目もそのまま遷移する）
    expect(ctx.cycles.transition(a.itemId, ["approved"], "rejected", "差し戻し")).toBeTruthy();
    const second = await runCampaignSend(ctx, new AbortController().signal, { clock: () => new Date(IN_HOURS.getTime() + 11 * 60 * 1000) });

    expect(ctx.kv.get(INFLIGHT)).not.toBeNull();
    expect(second.outcomes).toEqual([expect.objectContaining({ itemId: b.itemId, result: "waiting", blockers: [expect.objectContaining({ no: 8, inflightOwner: a.itemId })] })]);
    expect(publishCalls().filter(([resource]) => resource === "campaigns")).toEqual([["campaigns", 5]]);

    release();
    await first;
    expect(publishCalls().filter(([resource]) => resource === "campaigns")).toEqual([["campaigns", 5]]);
    expect(ctx.kv.get(LAST)).toBe("2026-12-25T10:00:00.000+09:00");
    consoleError.mockRestore();
  });

  it("サーバ: 公開の結果が分からずに残ったしるしは、結果が出た後は公開中に数えない（差し戻し・10 分の後に片づく）", async () => {
    mocks.mautic.failures.set("campaigns:5", { applied: false, rereadFails: true });
    const { ctx, items } = two();
    const [a] = items as [CycleItem, CycleItem];
    await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });
    expect(ctx.kv.get(INFLIGHT)).not.toBeNull();

    mocks.mautic.failures.clear();
    mocks.mautic.rereadFailing.clear();
    ctx.cycles.transition(a.itemId, ["approved"], "rejected", "差し戻し");
    await runCampaignSend(ctx, new AbortController().signal, { clock: () => new Date(IN_HOURS.getTime() + 11 * 60 * 1000) });

    expect(ctx.kv.get(INFLIGHT)).toBeNull();
  });

  it("入力: 読めないしるしでも、SUMMARY の項目の括弧は崩れない", async () => {
    const { ctx } = setup();
    ctx.kv.set(INFLIGHT, "読めない値");

    const result = await runCampaignSend(ctx, new AbortController().signal, { clock: () => IN_HOURS });

    expect(result.summary).toBe("送れる項目は無い（待ち 1 件: 条件 8）。送信中のしるしが残っている（項目 （読めない））");
  });
});
