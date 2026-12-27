import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getArticleIntent } from "@/modules/blog/lib/articles";
import { fetchIntentByArticle } from "@/modules/blog/lib/intents";
import { StrapiBuildError, strapiGet } from "@/modules/blog/lib/strapi";
import type { Article } from "@/modules/blog/lib/types";

// 記事の検索意図（企画 → キーワードの intent_code）の単体テスト。Strapi の Content API は外部なので fetch を差し替える
// （vitest では import.meta.env.DEV が真なので、毎回取り直す。1 回だけ取る確認は DEV を偽にして読み直す）。

type Row = Record<string, unknown>;

const plan = (documentId: string | null, intent_code: unknown, extra: Row = {}): Row => ({
  documentId: `plan-${documentId}-${String(intent_code)}`,
  updatedAt: "2026-12-27T00:00:00.000Z",
  article: documentId ? { documentId } : null,
  keyword: { intent_code },
  ...extra,
});

let fetchMock: ReturnType<typeof vi.fn>;
const respondWithPages = (...pages: Row[][]) => {
  fetchMock.mockImplementation(async (url: unknown) => {
    const page = Number(new URL(String(url)).searchParams.get("pagination[page]"));
    return new Response(
      JSON.stringify({ data: pages[page - 1] ?? [], meta: { pagination: { page, pageCount: pages.length } } }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  });
};
const respondStatus = (status: number) => {
  fetchMock.mockImplementation(async () => new Response("{}", { status }));
};
const intentOf = (documentId: string) => getArticleIntent({ documentId } as Article);

beforeEach(() => {
  vi.stubEnv("STRAPI_URL", "http://127.0.0.1:1337");
  vi.stubEnv("STRAPI_API_TOKEN", "test-token");
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("getArticleIntent（企画の intent の表）", () => {
  describe("正常系", () => {
    it("入力: content-plans を公開の状態で、article の documentId と keyword の intent_code に絞って読む", async () => {
      respondWithPages([]);
      await fetchIntentByArticle();
      const url = new URL(String(fetchMock.mock.calls[0][0]));
      expect(url.pathname).toBe("/api/content-plans");
      expect(Object.fromEntries(url.searchParams)).toEqual({
        status: "published",
        "pagination[pageSize]": "100",
        "pagination[page]": "1",
        "fields[0]": "documentId",
        "fields[1]": "updatedAt",
        "populate[article][fields][0]": "documentId",
        "populate[keyword][fields][0]": "intent_code",
      });
    });

    it("入力: latent→latent、semi_explicit→semi、explicit→explicit", async () => {
      respondWithPages([plan("a", "latent"), plan("b", "semi_explicit"), plan("c", "explicit")]);
      expect([await intentOf("a"), await intentOf("b"), await intentOf("c")]).toEqual(["latent", "semi", "explicit"]);
    });

    it("入力: 2 ページ目まで取り切る", async () => {
      respondWithPages([plan("a", "latent")], [plan("b", "explicit")]);
      const intents = await fetchIntentByArticle();
      expect([intents.get("a"), intents.get("b")]).toEqual(["latent", "explicit"]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("空入力: 企画が無い・keyword が null・intent_code が空なら latent", async () => {
      respondWithPages([plan("a", "explicit", { keyword: null }), plan("b", null)]);
      expect([await intentOf("a"), await intentOf("b"), await intentOf("none")]).toEqual(["latent", "latent", "latent"]);
    });

    it("空入力: article が null の企画は無視する", async () => {
      respondWithPages([plan(null, "explicit")]);
      expect((await fetchIntentByArticle()).size).toBe(0);
    });

    it("入力: article が null の企画は、keyword のキーが無くても止めない", async () => {
      respondWithPages([plan(null, "explicit", { keyword: undefined })]);
      expect((await fetchIntentByArticle()).size).toBe(0);
    });

    it("入力: ビルド（DEV でない）では 1 回だけ取る", async () => {
      vi.stubEnv("DEV", false);
      vi.resetModules();
      const { fetchIntentByArticle: once } = await import("@/modules/blog/lib/intents");
      respondWithPages([plan("a", "explicit")]);
      await once();
      expect((await once()).get("a")).toBe("explicit");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("異常系", () => {
    it("入力: 1 つの記事に企画が 2 つ以上あれば、順に関わらず updatedAt の新しい方を使い、警告する", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const older = { updatedAt: "2026-12-01T00:00:00.000Z" };
      const newer = { updatedAt: "2026-12-20T00:00:00.000Z" };
      respondWithPages([
        plan("a", "explicit", newer),
        plan("a", "latent", older),
        plan("b", "latent", older),
        plan("b", "semi_explicit", newer),
      ]);
      expect([await intentOf("a"), await intentOf("b")]).toEqual(["explicit", "semi"]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("documentId: a"));
    });

    it("サーバ: 企画の取得が 403 ならビルドを止める（例外の文に content-plan と keyword の find）", async () => {
      respondStatus(403);
      await expect(intentOf("a")).rejects.toThrow(StrapiBuildError);
      await expect(intentOf("a")).rejects.toThrow(
        /Strapi が 403 を返しました.*content-plan と keyword の find（onprem\/README\.md） の権限/,
      );
      await expect(intentOf("a")).rejects.not.toThrow(/article・category/);
    });

    it("サーバ: 401 も同じ文で止める", async () => {
      respondStatus(401);
      await expect(intentOf("a")).rejects.toThrow(/Strapi が 401 を返しました.*content-plan/);
    });

    it("サーバ: permissionHint を渡さない strapiGet の 403 の文は、article・category のまま", async () => {
      respondStatus(403);
      await expect(strapiGet("articles")).rejects.toThrow(/article・category の find \/ findOne の権限/);
    });

    it("サーバ: 記事に結ばれた企画の応答に keyword のキーが無ければ StrapiBuildError（keyword の find が無い）", async () => {
      // JSON にすると undefined のキーは落ちる（Strapi が権限の無いリレーションを落とした応答と同じ形）
      respondWithPages([plan("a", "explicit", { keyword: undefined })]);
      await expect(intentOf("a")).rejects.toThrow(StrapiBuildError);
      await expect(intentOf("a")).rejects.toThrow(
        /応答に keyword がありません。.*content-plan と keyword の find（onprem\/README\.md） の権限/,
      );
    });

    it("サーバ: 企画の応答に article のキーが無ければ StrapiBuildError", async () => {
      respondWithPages([plan("a", "explicit", { article: undefined })]);
      await expect(intentOf("a")).rejects.toThrow(StrapiBuildError);
      await expect(intentOf("a")).rejects.toThrow(
        /応答に article がありません。.*article の find と content-plan と keyword の find（onprem\/README\.md） の権限/,
      );
    });

    it("サーバ: 応答の形が違えば StrapiBuildError", async () => {
      fetchMock.mockImplementation(async () => new Response(JSON.stringify({ data: null }), { status: 200 }));
      await expect(intentOf("a")).rejects.toThrow(/企画（content-plan）の一覧の応答の形が想定と違います/);
    });
  });
});
