import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntegrationError } from "../../src/integrations/http.js";
import { MauticPublisher, assertAllowed } from "../../src/integrations/mautic-publish.js";

// 本番の Mautic の API は global fetch のモックで差し替える（実 Mautic には繋がない）
let fetchMock: ReturnType<typeof vi.fn>;
let seq = 0;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const tokenResponse = (value: string) => json({ access_token: value, expires_in: 3600 });
const calls = () => fetchMock.mock.calls as [string, RequestInit][];
const authOf = (index: number) => (calls()[index]![1].headers as Record<string, string>).Authorization;

/** トークンのキャッシュはクライアント ID ごとなので、テストごとに別の ID にする */
function publisher(signal?: AbortSignal): MauticPublisher {
  return new MauticPublisher(
    { baseUrl: "https://mkt.example.test", clientId: `publish-${++seq}`, clientSecret: "publish_secret_VALUE" },
    signal,
  );
}

const COUNT_PATH =
  "/api/stats/lead_lists_leads?where[0][col]=leadlist_id&where[0][expr]=eq&where[0][val]=3" +
  "&where[1][col]=manually_removed&where[1][expr]=eq&where[1][val]=0&start=0&limit=1";

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
// AbortSignal.timeout などの spy を次のテストに残さない
afterEach(() => vi.restoreAllMocks());

describe("assertAllowed", () => {
  describe("正常系", () => {
    it.each([
      ["GET", "/api/emails/12", undefined],
      ["GET", "/api/campaigns/4", undefined],
      ["GET", "/api/segments/3", undefined],
      ["GET", COUNT_PATH, undefined],
      ["PATCH", "/api/emails/12/edit", { isPublished: true }],
      ["PATCH", "/api/campaigns/4/edit", { isPublished: true }],
    ])("入力: %s %s は許す", (method, path, body) => {
      expect(() => assertAllowed(method, path, body)).not.toThrow();
    });
  });

  describe("異常系", () => {
    it.each([
      ["DELETE", "/api/emails/12/delete", undefined],
      ["POST", "/api/segments/new", {}],
      ["PATCH", "/api/emails/12/edit", { isPublished: true, subject: "x" }],
      ["PATCH", "/api/segments/3/edit", { isPublished: true }],
      ["GET", "/api/contacts", undefined],
      ["PATCH", "/api/emails/12/edit", { isPublished: false }],
      ["PATCH", "/api/campaigns/4/edit", { isPublished: "true" }],
      ["PATCH", "/api/campaigns/4/edit", undefined],
      ["PUT", "/api/emails/12/edit", { isPublished: true }],
      ["POST", "/api/emails/12/send", undefined],
      ["GET", "/api/emails/0", undefined],
      ["GET", "/api/emails/-1", undefined],
      ["GET", "/api/emails/12/../../contacts", undefined],
      ["GET", "/api/emails/12?include=contacts", undefined],
      ["GET", "/api/emails/12\n", undefined],
      ["GET", "/api/stats/lead_lists_leads", undefined],
      ["GET", "/api/stats/leads?start=0", undefined],
      ["GET", `${COUNT_PATH}&limit=1000`, undefined],
      ["GET", COUNT_PATH.replace("leadlist_id", "lead_id"), undefined],
      ["get", "/api/emails/12", undefined],
      ["patch", "/api/emails/12/edit", { isPublished: true }],
      ["GET", "/api/emails/12/", undefined],
      ["PATCH", "/api/emails/12/edit/", { isPublished: true }],
      ["GET", "/api/emails/012", undefined],
      ["PATCH", "/api/campaigns/04/edit", { isPublished: true }],
      ["GET", "//api/emails/12", undefined],
      ["GET", "/api/emails/%2e%2e/contacts", undefined],
      ["PATCH", "/api/emails/12/%2e%2e/edit", { isPublished: true }],
      ["PATCH", "/api/emails/12/edit?x=1", { isPublished: true }],
    ])("入力: 許可リストの外のパスを拒否する（%s %s）", (method, path, body) => {
      expect(() => assertAllowed(method, path, body)).toThrow(`送信のクライアントが許していない呼び出し: ${method} ${path}`);
    });

    it("入力: 例外の文に本文を出さない", () => {
      expect(() => assertAllowed("PATCH", "/api/emails/12/edit", { subject: "秘密の件名" })).toThrow(
        /^送信のクライアントが許していない呼び出し: PATCH \/api\/emails\/12\/edit$/,
      );
    });
  });
});

describe("MauticPublisher", () => {
  describe("正常系", () => {
    it("入力: メールの公開は isPublished だけの本文で PATCH する", async () => {
      const timeout = vi.spyOn(AbortSignal, "timeout");
      fetchMock.mockResolvedValueOnce(tokenResponse("t1")).mockResolvedValueOnce(json({ email: { id: 12 } }));
      await publisher().publish("emails", 12);
      expect(calls()).toHaveLength(2);
      expect(calls()[0]![0]).toBe("https://mkt.example.test/oauth/v2/token");
      const [url, init] = calls()[1]!;
      expect(url).toBe("https://mkt.example.test/api/emails/12/edit");
      expect(init.method).toBe("PATCH");
      expect(init.body).toBe('{"isPublished":true}');
      expect(init.headers).toEqual({ Authorization: "Bearer t1", Accept: "application/json", "Content-Type": "application/json" });
      expect(timeout.mock.calls).toEqual([[15_000], [15_000]]);
    });

    it("入力: キャンペーンの公開は campaigns を PATCH し、トークンは使い回す", async () => {
      fetchMock
        .mockResolvedValueOnce(tokenResponse("t1"))
        .mockResolvedValueOnce(json({ email: { id: 12 } }))
        .mockResolvedValueOnce(json({ campaign: { id: 4 } }));
      const client = publisher();
      await client.publish("emails", 12);
      await client.publish("campaigns", 4);
      expect(calls()).toHaveLength(3);
      expect(calls()[2]![0]).toBe("https://mkt.example.test/api/campaigns/4/edit");
    });

    it("入力: getRaw は応答の中身をそのまま返す（segments のキーは list）", async () => {
      fetchMock
        .mockResolvedValueOnce(tokenResponse("t1"))
        .mockResolvedValueOnce(json({ email: { id: 12, subject: "件名" } }))
        .mockResolvedValueOnce(json({ campaign: { id: 4, events: [] } }))
        .mockResolvedValueOnce(json({ list: { id: 3, filters: [] } }));
      const client = publisher();
      expect(await client.getRaw("emails", 12)).toEqual({ id: 12, subject: "件名" });
      expect(await client.getRaw("campaigns", 4)).toEqual({ id: 4, events: [] });
      expect(await client.getRaw("segments", 3)).toEqual({ id: 3, filters: [] });
      expect(calls()[3]![0]).toBe("https://mkt.example.test/api/segments/3");
      expect(calls()[3]![1].method).toBe("GET");
    });

    it("入力: segmentCount は手で外した分を除く件数を統計の表から読む", async () => {
      fetchMock.mockResolvedValueOnce(tokenResponse("t1")).mockResolvedValueOnce(json({ total: "8", stats: [] }));
      expect(await publisher().segmentCount(3)).toBe(8);
      expect(calls()[1]![0]).toBe(`https://mkt.example.test${COUNT_PATH}`);
    });

    it("サーバ: 401 のとき 1 回だけトークンを取り直す", async () => {
      fetchMock
        .mockResolvedValueOnce(tokenResponse("old"))
        .mockResolvedValueOnce(json({}, 401))
        .mockResolvedValueOnce(tokenResponse("new"))
        .mockResolvedValueOnce(json({ campaign: { id: 4 } }));
      await publisher().publish("campaigns", 4);
      expect(calls()).toHaveLength(4);
      expect(authOf(3)).toBe("Bearer new");
    });
  });

  describe("異常系", () => {
    it("サーバ: 取り直しても 401 なら auth_failed で、秘密値を文に出さない", async () => {
      fetchMock
        .mockResolvedValueOnce(tokenResponse("old_TOKEN"))
        .mockResolvedValueOnce(json({ errors: [{ message: "body_TEXT" }] }, 401))
        .mockResolvedValueOnce(tokenResponse("new_TOKEN"))
        .mockResolvedValueOnce(json({ errors: [{ message: "body_TEXT" }] }, 401));
      const error = await publisher().publish("emails", 12).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(IntegrationError);
      expect((error as IntegrationError).failureClass).toBe("auth_failed");
      expect((error as Error).message).not.toMatch(/TOKEN|publish_secret_VALUE|body_TEXT/);
      expect(calls()).toHaveLength(4);
    });

    const redirect = () => new Response(null, { status: 307, headers: { location: "https://other.example.test/steal" } });

    it.each([
      ["API", [tokenResponse, redirect], "/api/emails/12/edit"],
      ["トークン", [redirect], "/oauth/v2/token"],
    ] as const)("サーバ: %s の 3xx は追わず、状態コードと経路だけの例外にする（再試行しない）", async (_label, responses, path) => {
      for (const response of responses) fetchMock.mockResolvedValueOnce(response("t1"));
      const error = await publisher().publish("emails", 12).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(IntegrationError);
      expect((error as Error).message).toBe(`Mautic: リダイレクトには従わない（HTTP 307）: ${path}`);
      expect(calls()).toHaveLength(responses.length);
      for (const [, init] of calls()) expect(init.redirect).toBe("manual");
    });

    it("サーバ: getRaw の 404 は null", async () => {
      fetchMock.mockResolvedValueOnce(tokenResponse("t1")).mockResolvedValueOnce(json({}, 404));
      expect(await publisher().getRaw("emails", 12)).toBeNull();
    });

    it("サーバ: 公開の 404 は例外（null にして成功と取り違えない）", async () => {
      fetchMock.mockResolvedValueOnce(tokenResponse("t1")).mockResolvedValueOnce(json({}, 404));
      await expect(publisher().publish("emails", 12)).rejects.toThrow("Mautic: 公開: invalid_response (HTTP 404)");
    });

    it("サーバ: 応答にメールが無ければ例外", async () => {
      fetchMock.mockResolvedValueOnce(tokenResponse("t1")).mockResolvedValueOnce(json({ campaign: {} }));
      await expect(publisher().getRaw("emails", 12)).rejects.toThrow("Mautic: 応答に email が無い");
    });

    it.each([
      ["表の一覧が返った（stats が無い）", { tables: [] }],
      ["total が無い", { stats: [] }],
      ["total が数でない", { total: "abc", stats: [] }],
    ])("サーバ: 件数を読めないときは 0 にせず例外（%s）", async (_label, body) => {
      fetchMock.mockResolvedValueOnce(tokenResponse("t1")).mockResolvedValueOnce(json(body));
      await expect(publisher().segmentCount(3)).rejects.toThrow("Mautic: セグメントの件数を読めない");
    });

    it.each([0, -1, 1.5, Number.NaN])("入力: ID が正の整数でない（%s）なら fetch せずに拒否する", async (id) => {
      const client = publisher();
      await expect(client.publish("emails", id)).rejects.toThrow("送信のクライアントが許していない呼び出し");
      await expect(client.getRaw("segments", id)).rejects.toThrow("送信のクライアントが許していない呼び出し");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("サーバ: トークンの応答の形が違えば例外にし、API を呼ばない", async () => {
      fetchMock.mockResolvedValueOnce(json({ token: "x" }));
      await expect(publisher().publish("emails", 12)).rejects.toThrow("Mautic: アクセストークンの応答の形が違う");
      expect(calls()).toHaveLength(1);
    });
  });
});
