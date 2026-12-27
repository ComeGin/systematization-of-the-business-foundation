import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAllArticles, getVisibleCategories } from "@/modules/blog/lib/articles";
import { BLOG_CATEGORIES } from "@/modules/blog/lib/categories";

// 公開日（first_published_at）と、読者のカテゴリ（getVisibleCategories）の単体テスト。Strapi は外部なので fetch を差し替える。

type Row = Record<string, unknown>;

const row = (slug: string, category: string | null, extra: Row = {}): Row => ({
  documentId: `doc-${slug}`,
  slug,
  title: slug,
  publishedAt: "2026-12-20T00:00:00.000Z",
  updatedAt: "2026-12-26T00:00:00.000Z",
  category: category ? { name: category, slug: category } : null,
  blocks: [],
  ...extra,
});

let fetchMock: ReturnType<typeof vi.fn>;
const respondWith = (...rows: Row[]) => {
  fetchMock.mockImplementation(
    async () => new Response(JSON.stringify({ data: rows, meta: { pagination: { page: 1, pageCount: 1 } } }), { status: 200 }),
  );
};
const visibleSlugs = async () => (await getVisibleCategories()).map((category) => category.slug);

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

describe("BLOG_CATEGORIES", () => {
  describe("正常系", () => {
    it("入力: 読者の 3 つを、この順で、結ぶ読者と一緒に持つ", () => {
      expect(BLOG_CATEGORIES.map((c) => [c.slug, c.label, [...c.audiences]])).toEqual([
        ["management", "経営と業務改善", ["midsize_owner", "small_owner"]],
        ["welfare", "福祉・介護の事業所", ["welfare_partner"]],
        ["practice", "現場の仕組みとツール", ["field_staff"]],
      ]);
    });
  });
});

describe("getAllArticles（公開日）", () => {
  describe("正常系", () => {
    it("空入力: first_published_at が無ければ publishedAt を使う", async () => {
      respondWith(row("a", null), row("b", null, { first_published_at: null }));
      for (const article of await getAllArticles()) {
        expect(article.publishedAt).toBe("2026-12-20T00:00:00.000Z");
        expect(article.lastPublishedAt).toBe("2026-12-20T00:00:00.000Z");
      }
    });

    it("入力: first_published_at があれば表示の日付と並びに使う（updatedAt は変えない）", async () => {
      respondWith(
        row("republished", null, { publishedAt: "2026-12-26T00:00:00.000Z", first_published_at: "2026-11-01T00:00:00.000Z" }),
        row("new", null),
      );
      const articles = await getAllArticles();
      expect(articles.map((a) => a.slug)).toEqual(["new", "republished"]);
      expect(articles[1]).toMatchObject({
        publishedAt: "2026-11-01T00:00:00.000Z",
        lastPublishedAt: "2026-12-26T00:00:00.000Z",
        updatedAt: "2026-12-26T00:00:00.000Z",
      });
    });

    it("入力: 公開日が同じなら Strapi の順のまま", async () => {
      respondWith(row("x", null), row("y", null), row("z", null));
      expect((await getAllArticles()).map((a) => a.slug)).toEqual(["x", "y", "z"]);
    });
  });
});

describe("getVisibleCategories", () => {
  describe("正常系", () => {
    it("入力: 公開記事があるカテゴリを BLOG_CATEGORIES の並びで返し、記事 0 本のカテゴリは出さない", async () => {
      respondWith(row("a", "practice"), row("b", "management"), row("c", "practice"));
      expect(await visibleSlugs()).toEqual(["management", "practice"]);
    });

    it("空入力: カテゴリの無い記事だけなら空", async () => {
      respondWith(row("a", null));
      expect(await visibleSlugs()).toEqual([]);
    });
  });

  describe("異常系", () => {
    it("入力: タブに無い slug は警告してカテゴリ無しとして数える（一覧には残る）", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      respondWith(row("old", "know-the-issues"), row("a", "welfare"));
      expect(await visibleSlugs()).toEqual(["welfare"]);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("カテゴリのページには出しません（すべての記事の一覧には出ます）。"),
      );
      expect((await getAllArticles()).map((a) => a.slug)).toContain("old");
    });

    it("入力: first_published_at があっても publishedAt が無い行は、今までどおり除外する（カテゴリにも数えない）", async () => {
      respondWith(
        row("unpublished", "welfare", { publishedAt: null, first_published_at: "2026-11-01T00:00:00.000Z" }),
        row("a", "practice"),
      );
      expect((await getAllArticles()).map((a) => a.slug)).toEqual(["a"]);
      expect(await visibleSlugs()).toEqual(["practice"]);
    });
  });
});
