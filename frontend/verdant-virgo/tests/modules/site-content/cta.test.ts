import { describe, expect, it } from "vitest";
import {
  CTAS,
  contactHref,
  ctaDataAttributes,
  isCtaId,
} from "@/modules/site-content/cta";

// CTA の一覧と data 属性のうち、file_dl（記事の配布ファイル）の 2 つの cta_id の単体テスト。
// - dl_article_file: 本文の配布ファイルのリンク。cta_viewed を送らない（CTA-views-7d の母数に混ぜない）
// - dl_article_file_box: 配布ファイルのある記事の上の方のダウンロードの枠。8-6 の主 CTA の代わりなので cta_viewed は送る
//   （2026-12-28 に 8-6 の案内 dl_article_file_inline をやめた）
// - file_dl はどちらも data-astro-reload を付ける（Router に扱わせない）。source-dl の redirect は source_dl だけを拾う

describe("CTAS（file_dl）", () => {
  describe("正常系", () => {
    it("入力: dl_article_file は file_dl・secondary・cta_viewed を送らない・ブログ記事", () => {
      expect(CTAS.dl_article_file).toEqual({
        ctaType: "file_dl",
        ctaRole: "secondary",
        trackView: false,
        screen: "ブログ記事",
      });
    });

    it("入力: dl_article_file_box は file_dl・primary・cta_viewed を送る・ブログ記事", () => {
      expect(CTAS.dl_article_file_box).toEqual({
        ctaType: "file_dl",
        ctaRole: "primary",
        trackView: true,
        screen: "ブログ記事",
      });
    });

    it("入力: isCtaId は新しい 2 つを cta_id と認める", () => {
      expect(isCtaId("dl_article_file")).toBe(true);
      expect(isCtaId("dl_article_file_box")).toBe(true);
    });
  });

  describe("異常系", () => {
    it("入力: やめた dl_article_file_inline は cta_id ではない", () => {
      expect(isCtaId("dl_article_file_inline")).toBe(false);
    });

    it("空入力: 空・一覧に無い値は cta_id ではない", () => {
      expect(isCtaId("")).toBe(false);
      expect(isCtaId("dl_article_file_end")).toBe(false);
    });
  });
});

describe("ctaDataAttributes（file_dl）", () => {
  describe("正常系", () => {
    it("入力: dl_article_file は data-cta-view=false と data-astro-reload を付ける", () => {
      expect(ctaDataAttributes("dl_article_file")).toEqual({
        "data-cta-id": "dl_article_file",
        "data-cta-type": "file_dl",
        "data-cta-role": "secondary",
        "data-cta-view": "false",
        "data-astro-reload": "",
      });
    });

    it("入力: dl_article_file_box は data-cta-view を付けず（cta_viewed を送る）、data-astro-reload を付ける", () => {
      const attrs = ctaDataAttributes("dl_article_file_box");
      expect(attrs).toEqual({
        "data-cta-id": "dl_article_file_box",
        "data-cta-type": "file_dl",
        "data-cta-role": "primary",
        "data-astro-reload": "",
      });
    });

    it("入力: 既存の source_dl には従来どおり data-astro-reload、consult には付けない", () => {
      expect(ctaDataAttributes("dl_article_end")).toHaveProperty(
        "data-astro-reload",
        "",
      );
      expect(ctaDataAttributes("consult_article_end")).not.toHaveProperty(
        "data-astro-reload",
      );
    });

    it("入力: role の指定（記事末の dl_article_end を secondary に）は一覧の既定より優先する", () => {
      expect(
        ctaDataAttributes("dl_article_end", { ctaRole: "secondary" })[
          "data-cta-role"
        ],
      ).toBe("secondary");
    });
  });

  describe("異常系", () => {
    it("空入力: options を省くと一覧の既定（role・trackView）を使い、service を付けない", () => {
      expect(ctaDataAttributes("dl_article_file_box")).not.toHaveProperty(
        "data-cta-service",
      );
    });

    it("入力: trackView: false を渡すと送る定義の CTA でも data-cta-view=false", () => {
      expect(
        ctaDataAttributes("dl_article_file_box", { trackView: false })[
          "data-cta-view"
        ],
      ).toBe("false");
    });
  });
});

describe("contactHref", () => {
  describe("正常系", () => {
    it("入力: service・cta・from の順で末尾スラッシュ付きの /contact/ にする", () => {
      expect(
        contactHref({
          cta: "consult_partnership_hero",
          from: "/services/partnership/",
          service: "partnership",
        }),
      ).toBe(
        "/contact/?service=partnership&cta=consult_partnership_hero&from=%2Fservices%2Fpartnership%2F",
      );
    });
  });

  describe("異常系", () => {
    it("空入力: service が無ければ service を付けない", () => {
      expect(
        contactHref({ cta: "consult_article_end", from: "/blog/a/" }),
      ).toBe("/contact/?cta=consult_article_end&from=%2Fblog%2Fa%2F");
    });
  });
});
