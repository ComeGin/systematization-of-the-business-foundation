import { afterEach, describe, expect, it, vi } from "vitest";
import { sitemapPage } from "@/modules/site-content/sitemap";

// HTML のサイトマップ（/sitemap/）の一覧の単体テスト。ブログの節は、引数で受けたカテゴリ（公開記事があるもの）から作る。

type Categories = Parameters<typeof sitemapPage>[0];
const noTools = { hasTools: false };
const blogLinks = (categories: Categories) =>
  sitemapPage(categories, noTools).groups.find(
    (group) => group.heading === "ブログ",
  )?.links;
const toolsLinks = (hasTools: boolean) =>
  sitemapPage([], { hasTools })
    .groups.flatMap((group) => group.links)
    .filter((link) => link.href === "/tools/");

afterEach(() => {
  vi.doUnmock("@/modules/site-content/nav");
  vi.resetModules();
});

describe("sitemapPage", () => {
  describe("正常系", () => {
    it("入力: hasTools が true なら /tools/ を 1 回だけ出す", () => {
      expect(toolsLinks(true)).toEqual([
        { label: "無料の道具", href: "/tools/" },
      ]);
    });

    it("空入力: カテゴリが無ければ、ブログの節はブログ一覧だけ", () => {
      expect(blogLinks([])).toEqual([{ label: "ブログ一覧", href: "/blog/" }]);
    });

    it("入力: 受けたカテゴリだけを、受けた順で、末尾スラッシュ付きの URL にして並べる", () => {
      expect(
        blogLinks([
          { slug: "management", label: "経営と業務改善" },
          { slug: "welfare", label: "福祉・介護の事業所" },
        ]),
      ).toEqual([
        { label: "ブログ一覧", href: "/blog/" },
        { label: "経営と業務改善", href: "/blog/category/management/" },
        { label: "福祉・介護の事業所", href: "/blog/category/welfare/" },
      ]);
    });

    it("入力: ブログ以外の節は、カテゴリによらず同じ", () => {
      const others = (categories: Categories) =>
        sitemapPage(categories, noTools).groups.filter(
          (group) => group.heading !== "ブログ",
        );
      expect(
        others([{ slug: "practice", label: "現場の仕組みとツール" }]),
      ).toEqual(others([]));
    });
  });

  describe("異常系", () => {
    it("入力: hasTools が false なら /tools/ を出さない", () => {
      expect(toolsLinks(false)).toEqual([]);
    });

    it("入力: フッターに要る列が無ければ例外にする", async () => {
      vi.resetModules();
      vi.doMock("@/modules/site-content/nav", () => ({ footerColumns: [] }));
      const { sitemapPage: broken } =
        await import("@/modules/site-content/sitemap");
      expect(() => broken([], noTools)).toThrow(
        "フッターに列「サービス」がありません。",
      );
    });
  });
});
