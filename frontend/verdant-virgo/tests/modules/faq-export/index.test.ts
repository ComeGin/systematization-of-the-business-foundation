import { describe, expect, it } from "vitest";
import {
  buildFaqExport,
  exportItems,
  faqPages,
  type FaqPage,
} from "@/modules/faq-export";

const SITE = "https://comegin.com";

// 印（marker）の扱いは、小さな作りのページで確かめる（2026-12-20 の最終レビューの直し 15）。
// 本物の FAQ には今、印の付いた項目が無いので、本物の件数に頼る検査は「印が 1 件以上ある」の前提で落ち、id の検査は何も確かめていなかった
const FIXTURE: FaqPage = {
  key: "fixture",
  path: "/fixture/",
  anchor: "fixture-faq",
  context: "作り",
  items: [
    { question: "Q1", answer: "A1" },
    { question: "Q2", answer: "A2 は【要記入】", marker: "要記入" },
    { question: "Q3", answer: "A3" },
    { question: "Q4", answer: "A4 は【要確認】", marker: "要確認" },
  ],
};

describe("faqPages", () => {
  describe("正常系", () => {
    it("トップ・料金・4 サービスの 6 ページを、この順で返す", () => {
      expect(faqPages().map((p) => p.key)).toEqual([
        "top",
        "pricing",
        "services-environment-setup",
        "services-development",
        "services-consulting",
        "services-partnership",
      ]);
    });

    it("context はトップが null、料金が「料金」、サービスはカードの名前", () => {
      expect(faqPages().map((p) => p.context)).toEqual([
        null,
        "料金",
        "環境構築",
        "受託開発",
        "コンサル",
        "業務提携",
      ]);
    });
  });
});

describe("buildFaqExport", () => {
  describe("正常系", () => {
    it("version 1 と、渡した時刻の generated_at", () => {
      const doc = buildFaqExport(SITE, new Date("2026-10-11T00:00:00.000Z"));
      expect(doc.version).toBe(1);
      expect(doc.generated_at).toBe("2026-10-11T00:00:00.000Z");
    });

    it("本物の FAQ の書き出しに、【要記入】【要確認】の残った回答が無い", () => {
      const items = buildFaqExport(SITE).items;
      expect(items.length).toBeGreaterThan(0);
      expect(items.some((item) => /【要(記入|確認)】/.test(item.answer))).toBe(
        false,
      );
    });

    it("id は重複しない", () => {
      const ids = buildFaqExport(SITE).items.map((item) => item.id);
      expect(new Set(ids).size).toBe(ids.length);
    });

    it("url はページのパスと FAQ の見出しのアンカー、context はページの名前", () => {
      const items = buildFaqExport(SITE).items;
      expect(items.find((item) => item.id === "top-1")).toMatchObject({
        url: "https://comegin.com/#top-faq",
        context: null,
      });
      expect(items.find((item) => item.id === "pricing-1")).toMatchObject({
        url: "https://comegin.com/pricing/#pricing-faq",
        context: "料金",
      });
      expect(
        items.find((item) => item.id === "services-consulting-2"),
      ).toMatchObject({
        url: "https://comegin.com/services/consulting/#detail-faq",
        context: "コンサル",
      });
    });

    it("サイトの URL の末尾の / の有無で url が変わらない", () => {
      expect(buildFaqExport("https://comegin.com/").items[0]?.url).toBe(
        buildFaqExport(SITE).items[0]?.url,
      );
    });
  });

  describe("異常系", () => {
    it("入力: URL として読めないサイトの URL は例外", () => {
      expect(() => buildFaqExport("not a url")).toThrow(TypeError);
    });
  });
});

describe("exportItems", () => {
  const page = { key: "x", path: "/x", anchor: "x-faq", context: null };

  describe("正常系", () => {
    it("marker のある項目（【要記入】【要確認】）を出さない", () => {
      const items = exportItems(FIXTURE, SITE);
      expect(items.map((item) => item.question)).toEqual(["Q1", "Q3"]);
    });

    it("id は「ページ-元の順番」で、除いた項目も数える（印を外しても id が動かない）", () => {
      expect(exportItems(FIXTURE, SITE).map((item) => item.id)).toEqual([
        "fixture-1",
        "fixture-3",
      ]);
      // 2 番目の印を外して出すようにしても、3 番目の id は fixture-3 のまま
      const unmarked: FaqPage = {
        ...FIXTURE,
        items: FIXTURE.items.map((item, i) =>
          i === 1 ? { question: "Q2", answer: "A2" } : item,
        ),
      };
      expect(exportItems(unmarked, SITE).map((item) => item.id)).toEqual([
        "fixture-1",
        "fixture-2",
        "fixture-3",
      ]);
    });

    it("url はページのパス（末尾の / 付き）と見出しのアンカー、context はページの名前", () => {
      expect(exportItems(FIXTURE, SITE)[0]).toMatchObject({
        url: "https://comegin.com/fixture/#fixture-faq",
        context: "作り",
      });
    });

    it("空入力: 項目の無いページは空", () => {
      expect(exportItems({ ...page, items: [] }, SITE)).toEqual([]);
    });
  });

  describe("異常系", () => {
    it("入力: marker が無くても、回答に【要確認】が残っていれば出さない", () => {
      expect(
        exportItems(
          { ...page, items: [{ question: "Q", answer: "A は【要確認】" }] },
          SITE,
        ),
      ).toEqual([]);
    });
  });
});
