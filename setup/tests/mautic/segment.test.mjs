// Mautic のセグメント（mql と、自動配信の送信先の email-optin）を setup が用意することの単体テスト。
// Mautic の API（ctx.http・fetch）と AWS は偽物。実際のネットワーク・状態ファイルには触れない。
import { describe, expect, it, vi } from "vitest";
import { fakeCtx, recordingConfirm } from "../helpers/fake-ctx.mjs";

vi.mock("../../../cloud/setup/aws.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  requireMainStack: async () => ({ Outputs: [{ OutputKey: "SesFeedbackFunctionName", OutputValue: "comegin-prod-ses-feedback" }] }),
  serviceCounts: async (_ctx, _main, svc, param) => ({ svc, param, desiredParam: 1, desired: 1, running: 1, exists: true }),
}));

const dev = await import("../../../backend/mautic-system/dev/setup/index.mjs");
const prod = await import("../../../backend/mautic-system/dev/setup/prod/index.mjs");

const FIX_STEP = "管理画面で直すか、セグメントを消して setup をやり直す。送信（campaign-send）は定義と違う間は止まる";
const LOG_MQL = "セグメント mql のフィルターが定義と違う（しきい値を画面で調整した場合は、そのままでよい）";

const bool = (field, filter) => ({ glue: "and", field, object: "lead", type: "boolean", operator: "=", properties: { filter } });
// はい・いいえの値は、開発の Mautic が保存して返す形（数値の 1・0。2026-12-25 に読み戻して確かめた）
const OPTIN_FILTERS = [bool("email_optin", 1), bool("dnc_unsubscribed", 0), bool("dnc_bounced", 0), bool("dnc_manual_email", 0)];
const MQL_FILTERS = [{ glue: "and", field: "points", object: "lead", type: "number", operator: "gte", properties: { filter: 50 } }];

/** Mautic が足しうるキー（LeadList::getFilters は各フィルターの直下にも filter と display を足す）を付けた形 */
const asMautic = (filters) => filters.map((f) => ({ ...f, properties: { ...f.properties }, filter: f.properties.filter, display: null }));

const mql = (filters = asMautic(MQL_FILTERS), extra = {}) => ({ id: 3, alias: "mql", isPublished: true, isGlobal: true, filters, ...extra });
const optin = (filters = asMautic(OPTIN_FILTERS), extra = {}) => ({ id: 7, alias: "email-optin", isPublished: true, isGlobal: true, filters, ...extra });

/** /segments の一覧と作成だけに答える偽の Mautic。作成は alias ごとに ID を返す */
function segmentScene(existing = [], { answer = "yes" } = {}) {
  const requests = [];
  const stored = {};
  const logged = [];
  const { asked, warned, overrides } = recordingConfirm(answer);
  const ctx = fakeCtx({
    overrides: {
      ...overrides,
      log: (msg) => logged.push(msg),
      state: { get: (k) => stored[k], has: (k) => stored[k] !== undefined, set: (k, v) => (stored[k] = v) },
      http: async (_label, url, { method = "GET", json } = {}) => {
        const path = new URL(url).pathname;
        requests.push({ method, path, json });
        if (method === "GET" && path === "/api/segments") return { lists: Object.fromEntries(existing.map((s) => [s.id, s])) };
        if (method === "POST" && path === "/api/segments/new") return { list: { ...json, id: json.alias === "mql" ? 3 : 7 } };
        throw new Error(`想定していない要求: ${method} ${path}`);
      },
    },
  });
  const writes = () => requests.filter((r) => r.method !== "GET");
  return { ctx, requests, writes, stored, asked, warned, logged };
}

describe("ensureSegment", () => {
  describe("正常系", () => {
    it("空入力: セグメントが 1 つも無ければ mql と email-optin を公開・全体向けで作り、両方の ID を状態に置く", async () => {
      const scene = segmentScene();
      await dev.ensureSegment(scene.ctx, "token");
      expect(scene.writes().map((r) => r.json.alias)).toEqual(["mql", "email-optin"]);
      expect(scene.writes()[1].json).toEqual({
        name: "email-optin",
        alias: "email-optin",
        description: "お知らせメールを希望した方（email_optin = true）。配信停止の方を除く",
        filters: OPTIN_FILTERS,
        isPublished: true,
        isGlobal: true,
      });
      expect(scene.stored).toEqual({ MAUTIC_SEGMENT_ID_MQL: "3", MAUTIC_SEGMENT_ID_EMAIL_OPTIN: "7" });
      expect(scene.asked).toEqual([]);
      expect(scene.warned).toEqual([]);
    });

    it("入力: mql だけがあれば email-optin だけを作る", async () => {
      const scene = segmentScene([mql()]);
      await dev.ensureSegment(scene.ctx, "token");
      expect(scene.writes().map((r) => r.json.alias)).toEqual(["email-optin"]);
      expect(scene.stored).toEqual({ MAUTIC_SEGMENT_ID_MQL: "3", MAUTIC_SEGMENT_ID_EMAIL_OPTIN: "7" });
    });

    it("入力: 両方あり、Mautic が足すキー（filter・display）があるだけなら、何も書かず、確認も知らせも出さない", async () => {
      const scene = segmentScene([mql(), optin()]);
      await dev.ensureSegment(scene.ctx, "token");
      expect(scene.writes()).toEqual([]);
      expect(scene.asked).toEqual([]);
      expect(scene.warned).toEqual([]);
      expect(scene.logged).toEqual([]);
      expect(scene.stored).toEqual({ MAUTIC_SEGMENT_ID_MQL: "3", MAUTIC_SEGMENT_ID_EMAIL_OPTIN: "7" });
    });

    it("入力: 値の型（\"1\"・1・true、\"50\"・50）と、and だけのフィルターの並び順の違いは違いとみなさない", async () => {
      const values = { email_optin: "1", dnc_unsubscribed: "0", dnc_bounced: false, dnc_manual_email: 0 };
      const reordered = [...OPTIN_FILTERS].reverse().map((f) => ({ ...f, properties: { filter: values[f.field] } }));
      const scene = segmentScene([mql(asMautic([{ ...MQL_FILTERS[0], properties: { filter: "50" } }])), optin(asMautic(reordered))]);
      await dev.ensureSegment(scene.ctx, "token");
      expect(scene.asked).toEqual([]);
      expect(scene.logged).toEqual([]);
    });
  });

  describe("異常系", () => {
    const changed = (index, patch) => OPTIN_FILTERS.map((f, i) => (i === index ? { ...f, ...patch } : f));
    it.each([
      ["配信停止の除外が 1 つ消えている", OPTIN_FILTERS.slice(0, 3)],
      ["email_optin の値が いいえ になっている", changed(0, { properties: { filter: 0 } })],
      ["値が空（null）になっている", changed(1, { properties: { filter: null } })],
      ["glue が or になっている", changed(2, { glue: "or" })],
      ["演算子が != になっている", changed(0, { operator: "!=" })],
      ["別の項目になっている", changed(3, { field: "dnc_manual_sms" })],
      ["フィルターが足されている", [...OPTIN_FILTERS, MQL_FILTERS[0]]],
      ["フィルターが空", []],
    ])("サーバ: email-optin の%sと、ID を状態に置いた後に確認を求め、書き換えない", async (_name, filters) => {
      const scene = segmentScene([mql(), optin(asMautic(filters))]);
      await dev.ensureSegment(scene.ctx, "token");
      expect(scene.asked.map((a) => a.id)).toEqual(["segment-email-optin"]);
      expect(scene.asked[0].title).toBe("セグメント email-optin が定義と違う（フィルター）");
      expect(scene.asked[0].steps).toContain(FIX_STEP);
      expect(scene.warned).toEqual([]);
      expect(scene.writes()).toEqual([]);
      expect(scene.stored.MAUTIC_SEGMENT_ID_EMAIL_OPTIN).toBe("7");
    });

    it.each([
      ["未公開", { isPublished: false }, "非公開"],
      ["全体向けでない", { isGlobal: false }, "全体向けでない"],
    ])("サーバ: email-optin が%sと、フィルターが同じでも確認を求める", async (_name, extra, label) => {
      const scene = segmentScene([mql(), optin(undefined, extra)]);
      await dev.ensureSegment(scene.ctx, "token");
      expect(scene.asked.map((a) => a.title)).toEqual([`セグメント email-optin が定義と違う（${label}）`]);
      expect(scene.writes()).toEqual([]);
    });

    it("入力: email-optin の確認に yes と答えなければ止まる（ID は状態に置いてある）", async () => {
      const scene = segmentScene([mql(), optin(undefined, { isPublished: false })], { answer: "no" });
      await expect(dev.ensureSegment(scene.ctx, "token")).rejects.toMatchObject({ kind: "confirm", id: "segment-email-optin" });
      expect(scene.stored).toEqual({ MAUTIC_SEGMENT_ID_MQL: "3", MAUTIC_SEGMENT_ID_EMAIL_OPTIN: "7" });
    });

    it("サーバ: mql のしきい値が定義と違うと、確認は求めず知らせるだけにして、email-optin の用意を続ける", async () => {
      const scene = segmentScene([mql(asMautic([{ ...MQL_FILTERS[0], properties: { filter: 80 } }]))]);
      await dev.ensureSegment(scene.ctx, "token");
      expect(scene.asked).toEqual([]);
      expect(scene.warned).toEqual([]);
      expect(scene.logged).toContain(LOG_MQL);
      expect(scene.writes().map((r) => r.json.alias)).toEqual(["email-optin"]);
    });

    it("サーバ: mql が未公開・全体向けでないだけなら、何も出さない（比べるのはフィルターだけ）", async () => {
      const scene = segmentScene([mql(undefined, { isPublished: false, isGlobal: false }), optin()]);
      await dev.ensureSegment(scene.ctx, "token");
      expect(scene.asked).toEqual([]);
      expect(scene.logged).toEqual([]);
    });
  });
});

describe("check と初期設定の済みの判定", () => {
  const DONE_WITHOUT_OPTIN = {
    MAUTIC_FORM_ID_CONSULT: "1",
    MAUTIC_SEGMENT_ID_MQL: "3",
    MAUTIC_EMAIL_ID_CONSULT_AUTO_REPLY: "1",
    MAUTIC_FORM_ACTION_ID_CONSULT_NOTICE: "2",
    MAUTIC_OPTIN_FORM_RETIRED: "yes",
  };
  const DONE = { ...DONE_WITHOUT_OPTIN, MAUTIC_SEGMENT_ID_EMAIL_OPTIN: "7" };
  // /s/login は 200（インストール済み）、/api は 401（API が有効）
  const stubFetch = () => vi.stubGlobal("fetch", async (url) => new Response("{}", { status: String(url).includes("/api/") ? 401 : 200 }));

  const devCtx = (stateValues) =>
    fakeCtx({
      conf: { MAUTIC_CLIENT_ID: "id", MAUTIC_CLIENT_SECRET: "secret-000000" },
      stateValues,
      overrides: {
        run: async () => JSON.stringify({ allowed: ["127.0.0.1"], disableAutoUnpublish: true }),
        http: async () => ({ access_token: "token" }),
      },
    });
  // 送信の前提（send-ready.test.mjs）は、そろっている形にする
  const PROD_CONF = {
    MAUTIC_PROD_SETTINGS_DONE: "yes",
    MAUTIC_PROD_NIGHT_EMAIL_DONE: "yes",
    MAUTIC_PROD_TRACKABLE_URLS_DONE: "yes",
    MAUTIC_PROD_UNSUBSCRIBE_MESSAGE_DONE: "yes",
    MAUTIC_PROD_RESUBSCRIBE_MESSAGE_DONE: "yes",
    CONTROL_MAUTIC_PUBLISH_CLIENT_ID: "publish-id-000000",
    CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET: "publish-secret-000000",
  };
  const awsRun = async (_cmd, args) => JSON.stringify(args[0] === "sesv2" ? { Details: { MailType: "MARKETING" } } : { VersionIdsToStages: { v1: ["AWSCURRENT"] } });
  const prodCtx = (stateValues, overrides = {}) => fakeCtx({ conf: PROD_CONF, stateValues, overrides: { run: awsRun, ...overrides } });

  describe("正常系", () => {
    it("入力: 開発の check は、email-optin の ID が状態にあれば ok", async () => {
      stubFetch();
      expect(await dev.check(devCtx(DONE))).toMatchObject({ ok: true });
    });

    it("入力: 本番の check は、認証情報を消した後でも、6 つの値がそろっていれば ok で、email-optin の ID を根拠に出す", async () => {
      stubFetch();
      const r = await prod.check(prodCtx({ ...DONE, SES_PROD_MAIL_TYPE_MARKETING: "yes", MAUTIC_PROD_SES_FEEDBACK_DONE: "yes" }));
      expect(r.ok).toBe(true);
      expect(r.notes).toContain("MAUTIC_SEGMENT_ID_EMAIL_OPTIN は状態にある（7）");
    });
  });

  describe("異常系", () => {
    it("入力: 開発の check は、email-optin の ID が状態に無いと ok:false", async () => {
      stubFetch();
      const r = await dev.check(devCtx(DONE_WITHOUT_OPTIN));
      expect(r.ok).toBe(false);
      expect(r.notes).toContain("MAUTIC_SEGMENT_ID_EMAIL_OPTIN がまだ状態に無い");
    });

    it("入力: 本番の check は、email-optin の ID が状態に無いと、変えた定義がまだだと出して ok:false", async () => {
      stubFetch();
      const r = await prod.check(prodCtx(DONE_WITHOUT_OPTIN));
      expect(r.ok).toBe(false);
      expect(r.notes).toContain("初期設定の変えた定義がまだ（MAUTIC_SEGMENT_ID_EMAIL_OPTIN が状態に無い）。初期設定用の API 認証情報を作り直して prod.conf に書き、apply する");
      expect(r.notes).toContain("MAUTIC_SEGMENT_ID_EMAIL_OPTIN がまだ状態に無い（apply で作る）");
    });

    it("入力: 本番の apply は、認証情報が無く email-optin の ID だけが無いとき、認証情報の作り直しを案内して止まる", async () => {
      stubFetch();
      const asked = [];
      const ctx = prodCtx(DONE_WITHOUT_OPTIN, {
        checkOnly: false,
        manual: (id, title) => {
          asked.push({ id, title });
          throw new Error(title);
        },
      });
      await expect(prod.apply(ctx)).rejects.toThrow("MAUTIC_SEGMENT_ID_EMAIL_OPTIN が状態に無い");
      expect(asked.map((a) => a.id)).toEqual(["setup-client"]);
    });
  });
});
