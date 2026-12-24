import { describe, expect, it, vi } from "vitest";
import { MauticDncClient, MauticRejectedError, MauticUnavailableError } from "../src/mautic.js";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const token = (value = "tok-1", expiresIn = 3600) => json({ access_token: value, expires_in: expiresIn });
const contacts = (...rows: Array<[number, string]>) =>
  json({ total: rows.length, contacts: Object.fromEntries(rows.map(([id, email]) => [id, { id, fields: { all: { email } } }])) });

type Reply = Response | Error;

// トークンの取得と API の呼び出しを別の列で答える偽の fetch
function setup(api: Reply[], tokens: Reply[] = [token()]) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const next = url.endsWith("/oauth/v2/token") ? tokens.shift() : api.shift();
    if (!next) throw new Error(`想定していない呼び出し: ${url}`);
    if (next instanceof Error) throw next;
    return next;
  });
  const client = new MauticDncClient({
    baseUrl: "http://mautic.test",
    clientId: "cid",
    clientSecret: "sec",
    fetchImpl: fetchImpl as typeof fetch,
  });
  const apiCalls = () => calls.filter((c) => !c.url.endsWith("/oauth/v2/token"));
  const tokenCalls = () => calls.filter((c) => c.url.endsWith("/oauth/v2/token"));
  return { client, calls, apiCalls, tokenCalls };
}

const header = (init: RequestInit, name: string) => new Headers(init.headers).get(name);

describe("MauticDncClient", () => {
  describe("正常系", () => {
    it("client_credentials でトークンを取り、アドレスで検索する", async () => {
      const { client, apiCalls, tokenCalls } = setup([contacts([3, "a@example.com"])]);
      expect(await client.findContactIds("a@example.com")).toEqual([3]);
      expect(tokenCalls()[0]?.init.method).toBe("POST");
      expect(String(tokenCalls()[0]?.init.body)).toBe("grant_type=client_credentials&client_id=cid&client_secret=sec");
      expect(apiCalls()[0]?.url).toBe("http://mautic.test/api/contacts?search=email%3Aa%40example.com&limit=10");
      expect(header(apiCalls()[0]!.init, "Authorization")).toBe("Bearer tok-1");
      expect(apiCalls()[0]?.init.signal).toBeInstanceOf(AbortSignal);
    });

    it("入力: 大文字小文字を無視して完全一致するコンタクトだけを返す", async () => {
      const { client } = setup([contacts([3, "A@Example.com"], [4, "aa@example.com"], [5, "a@example.com.jp"], [7, "a@example.com"])]);
      expect(await client.findContactIds("a@EXAMPLE.com")).toEqual([3, 7]);
    });

    it("空入力: 一致が無い応答（contacts が空の配列）は空", async () => {
      const { client } = setup([json({ total: "0", contacts: [] })]);
      expect(await client.findContactIds("a@example.com")).toEqual([]);
    });

    it("DNC の本文は理由・メールの ID・コメント", async () => {
      const { client, apiCalls } = setup([json({ contact: {} })]);
      await client.addDnc(3, 2, 12);
      const [call] = apiCalls();
      expect(call?.url).toBe("http://mautic.test/api/contacts/3/dnc/email/add");
      expect(call?.init.method).toBe("POST");
      expect(header(call!.init, "Content-Type")).toBe("application/json");
      expect(JSON.parse(String(call?.init.body))).toEqual({ reason: 2, channelId: 12, comments: "ses-feedback" });
    });

    it("入力: channelId が null のときは本文に入れない", async () => {
      const { client, apiCalls } = setup([json({ contact: {} })]);
      await client.addDnc(3, 1, null);
      expect(JSON.parse(String(apiCalls()[0]?.init.body))).toEqual({ reason: 1, comments: "ses-feedback" });
    });

    it("トークンはキャッシュし、期限の 60 秒前に取り直す", async () => {
      vi.useFakeTimers();
      try {
        const { client, apiCalls, tokenCalls } = setup(
          [contacts(), contacts(), contacts()],
          [token("tok-1", 3600), token("tok-2", 3600)],
        );
        await client.findContactIds("a@example.com");
        vi.advanceTimersByTime(3_539_000);
        await client.findContactIds("a@example.com");
        expect(tokenCalls()).toHaveLength(1);
        vi.advanceTimersByTime(1_000);
        await client.findContactIds("a@example.com");
        expect(tokenCalls()).toHaveLength(2);
        expect(header(apiCalls()[2]!.init, "Authorization")).toBe("Bearer tok-2");
      } finally {
        vi.useRealTimers();
      }
    });

    it("入力: 401 なら 1 回だけトークンを取り直す", async () => {
      const { client, apiCalls, tokenCalls } = setup([json({}, 401), contacts([3, "a@example.com"])], [token("tok-1"), token("tok-2")]);
      expect(await client.findContactIds("a@example.com")).toEqual([3]);
      expect(tokenCalls()).toHaveLength(2);
      expect(header(apiCalls()[1]!.init, "Authorization")).toBe("Bearer tok-2");
    });
  });

  describe("異常系", () => {
    it("サーバ: 取り直しても 401 なら MauticUnavailableError（3 回目は呼ばない）", async () => {
      const { client, apiCalls } = setup([json({}, 401), json({}, 401)], [token("tok-1"), token("tok-2")]);
      await expect(client.addDnc(3, 2, null)).rejects.toMatchObject({ name: "MauticUnavailableError", status: 401 });
      expect(apiCalls()).toHaveLength(2);
    });

    it("サーバ: 5xx と、直せば通る 4xx（403・408・429）は状態を持つ MauticUnavailableError", async () => {
      for (const status of [403, 408, 429, 500, 502, 503, 504]) {
        const { client, apiCalls } = setup([new Response("<html>", { status })]);
        await expect(client.addDnc(3, 2, null)).rejects.toMatchObject({ name: "MauticUnavailableError", status });
        expect(apiCalls()).toHaveLength(1);
      }
    });

    it("サーバ: それ以外の 4xx は状態を持つ MauticRejectedError", async () => {
      for (const status of [400, 404, 409, 422]) {
        const { client } = setup([json({ errors: [{ message: "Item was not found." }] }, status)]);
        const error = await client.addDnc(3, 2, null).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(MauticRejectedError);
        expect((error as MauticRejectedError).status).toBe(status);
      }
    });

    it("サーバ: fetch の例外とタイムアウトは MauticUnavailableError", async () => {
      for (const thrown of [new TypeError("fetch failed"), new DOMException("timed out", "TimeoutError")]) {
        const { client } = setup([thrown]);
        await expect(client.findContactIds("a@example.com")).rejects.toBeInstanceOf(MauticUnavailableError);
      }
    });

    it("サーバ: トークンの取得の失敗も状態を持つ", async () => {
      const { client } = setup([], [json({ error: "invalid_client" }, 400)]);
      await expect(client.findContactIds("a@example.com")).rejects.toMatchObject({ name: "MauticUnavailableError", status: 400 });
    });

    it("サーバ: JSON でない成功の応答は MauticUnavailableError（プロキシのエラーページなど）", async () => {
      const { client } = setup([new Response("<html>", { status: 200 })]);
      await expect(client.findContactIds("a@example.com")).rejects.toBeInstanceOf(MauticUnavailableError);
    });

    it("サーバ: トークンが取れなければ、4xx でも MauticUnavailableError（メッセージを捨てない）", async () => {
      for (const reply of [json({ error: "invalid_client" }, 400), json({}, 401), json({}, 503), json({}), new TypeError("fetch failed")]) {
        const { client, apiCalls } = setup([], [reply]);
        await expect(client.findContactIds("a@example.com")).rejects.toBeInstanceOf(MauticUnavailableError);
        expect(apiCalls()).toHaveLength(0);
      }
    });

    it("サーバ: 例外の文に宛先と資格情報を出さない", async () => {
      const { client } = setup([new TypeError("failed: http://mautic.test/api/contacts?search=email:a@example.com")]);
      const error = (await client.findContactIds("a@example.com").catch((e: unknown) => e)) as Error;
      expect(error.message).not.toContain("@");
      expect(error.message).not.toContain("sec");
    });
  });
});
