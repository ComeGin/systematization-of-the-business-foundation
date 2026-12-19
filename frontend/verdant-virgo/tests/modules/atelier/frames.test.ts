import { describe, expect, it } from "vitest";
import { FRAME_SLOTS, PROPS, wallFrames } from "@/modules/atelier/client";
import { wallFrameArts } from "@/modules/atelier/lib/frames";
import { CASES, type CaseStudy } from "@/modules/site-content/cases";

// 実績の展示の壁（設計書 2026-12-16-story-scroll-redesign-design.md §9.1。2026-12-19 の Task 12）。
// 額は実績だけの 3 枠。枠 i は cases の i 番目の会社で、掲載許可が granted の件だけ額になる（許可の無い件の枠は無地の額〈null〉）。
// 移り先はその会社の実績の詳細（/cases/<id>/）。

const withPermission = (
  id: CaseStudy["id"],
  permission: CaseStudy["permission"],
): readonly CaseStudy[] =>
  CASES.map((c) => (c.id === id ? { ...c, permission } : c));

describe("wallFrames", () => {
  describe("正常系", () => {
    it("3 件とも granted（いまの CASES）なら、長さ 3 で、すべて kind case・href /cases/<id>/・Tips の画像は展示の壁の静止画", () => {
      const out = wallFrames(CASES);
      expect(FRAME_SLOTS).toBe(3);
      expect(out).toEqual([
        {
          id: "case:keizu",
          kind: "case",
          href: "/cases/keizu/",
          still: "cases",
        },
        {
          id: "case:egnity",
          kind: "case",
          href: "/cases/egnity/",
          still: "cases",
        },
        {
          id: "case:sho-rise",
          kind: "case",
          href: "/cases/sho-rise/",
          still: "cases",
        },
      ]);
    });

    it("額の href は、置き物の href と重ならない", () => {
      const propHrefs = new Set(
        Object.values(PROPS)
          .map((p) => p.href)
          .filter(Boolean),
      );
      for (const f of wallFrames(CASES)) {
        if (f?.href) expect(propHrefs.has(f.href)).toBe(false);
      }
    });
  });

  describe("異常系", () => {
    it("入力: pending が 1 件あると、その枠だけ null（無地の額）で、ほかの枠の位置は変わらない", () => {
      const out = wallFrames(withPermission("egnity", "pending"));
      expect(out).toHaveLength(3);
      expect(out.map((f) => f?.id ?? null)).toEqual([
        "case:keizu",
        null,
        "case:sho-rise",
      ]);
    });

    it("入力: 件数が枠を超えたら、超えた分は入れない", () => {
      const out = wallFrames([...CASES, CASES[0]!]);
      expect(out).toHaveLength(3);
    });

    it("空入力: cases が空でも長さ 3（すべて null）", () => {
      expect(wallFrames([])).toEqual([null, null, null]);
    });
  });
});

describe("wallFrameArts", () => {
  describe("正常系", () => {
    it("額の絵は社名・導入事例の見出し・ロゴの URL。ロゴの無い件（エグニティー）は null", () => {
      const arts = wallFrameArts(CASES, (key) => `/logo/${key}.svg`);
      expect(arts).toEqual(
        CASES.map((c) => ({
          title: c.company,
          body: c.title,
          logo: c.logo ? `/logo/${c.logo}.svg` : null,
        })),
      );
    });
  });

  describe("異常系", () => {
    it("入力: pending の件の額は null で、社名を描かない", () => {
      const arts = wallFrameArts(withPermission("sho-rise", "pending"));
      expect(arts[2]).toBeNull();
      expect(JSON.stringify(arts)).not.toContain("SHO-RISE");
    });
  });
});
