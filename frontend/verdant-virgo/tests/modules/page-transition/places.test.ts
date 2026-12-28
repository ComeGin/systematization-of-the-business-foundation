import { describe, expect, it } from "vitest";
import { classifyPath, foldsWhileConsent, listingGroup } from "@/modules/page-transition/lib/places";

// パスを 3D の場所（Place）か「静か」に分ける。対応表は設計書 §6.2・§6.5。

describe("classifyPath", () => {
  describe("正常系", () => {
    it.each([
      ["/", "top"],
      ["/services/", "services"],
      ["/services/development/", "service:development"],
      ["/blog/", "blog"],
      ["/blog/page/2/", "blog"],
      ["/blog/category/seo/", "blog"],
      ["/blog/category/seo/page/3/", "blog"],
      ["/blog/some-article/", "blog"],
      ["/cases/", "cases"],
      ["/cases/keizu/", "cases"],
      ["/sitemap/", "top"],
      ["/tools/", "blog"],
      ["/contact/thanks/", "contactThanks"],
      ["/accessibility/", "accessibility"],
      ["/no-such-page/", "notFound"],
      ["/services/unknown/", "notFound"],
    ])("%s → %s", (path, place) =>
      expect(classifyPath(path)).toEqual({ kind: "place", place }),
    );

    it("規約・ポリシーは静か", () => {
      expect(classifyPath("/legal/privacy/")).toEqual({ kind: "quiet" });
      expect(classifyPath("/legal/tokushoho/")).toEqual({ kind: "quiet" });
    });
  });

  describe("異常系", () => {
    it("空入力: 空の文字列は top", () => {
      expect(classifyPath("")).toEqual({ kind: "place", place: "top" });
    });

    it("入力: /legalese/ は notFound（静かではない）", () => {
      expect(classifyPath("/legalese/")).toEqual({
        kind: "place",
        place: "notFound",
      });
    });

    it("入力: 末尾スラッシュなしの /about も about", () => {
      expect(classifyPath("/about")).toEqual({ kind: "place", place: "about" });
    });
  });
});

// 一覧だけを入れ替える組（2026-12-20 の U2）。ブログの一覧（すべて・カテゴリ・ページ送り）だけが "blog-listing"
describe("listingGroup", () => {
  describe("正常系", () => {
    it.each([
      ["/blog/"],
      ["/blog/page/2/"],
      ["/blog/category/issues/"],
      ["/blog/category/issues/page/3/"],
      ["/blog"],
    ])("%s は blog-listing", (path) => expect(listingGroup(path)).toBe("blog-listing"));
  });

  describe("異常系", () => {
    it("空入力: 空の文字列は null", () => {
      expect(listingGroup("")).toBeNull();
    });

    it.each([
      ["/blog/some-article/"],
      ["/blog/page/"],
      ["/blog/page/two/"],
      ["/blog/category/"],
      ["/blog/category/issues/extra/"],
      ["/cases/"],
      ["/"],
    ])("入力: %s は一覧ではないので null", (path) => expect(listingGroup(path)).toBeNull());
  });
});

// 同意バナーを出している間に冒頭の帯を畳むページ（2026-12-22）。記事（/blog/<slug>/）と配布物の一覧（/tools/。2026-12-28）。
// 未同意のとき Router はここへ歩かない（帯が見えない）
describe("foldsWhileConsent", () => {
  describe("正常系", () => {
    it.each([["/blog/some-article/"], ["/blog/some-article"], ["/blog/verify-double-entry/"]])("%s は記事なので true", (path) =>
      expect(foldsWhileConsent(path)).toBe(true),
    );

    it.each([["/tools/"], ["/tools"]])("%s は配布物の一覧なので true", (path) => expect(foldsWhileConsent(path)).toBe(true));
  });

  describe("異常系", () => {
    it("空入力: 空の文字列は false", () => {
      expect(foldsWhileConsent("")).toBe(false);
    });

    it.each([
      ["/blog/"],
      ["/blog/page/2/"],
      ["/blog/page/"],
      ["/blog/category/issues/"],
      ["/blog/category/"],
      ["/blog/some-article/extra/"],
      ["/cases/keizu/"],
      ["/about/"],
      ["/tools/2/"],
      ["/toolsmith/"],
      ["/"],
    ])("入力: %s は記事でも配布物の一覧でもないので false", (path) => expect(foldsWhileConsent(path)).toBe(false));
  });
});
