import { describe, expect, it } from "vitest";
import { ATELIER } from "@/modules/site-content/atelier";
import { PROPS } from "@/modules/atelier/client";

// アトリエの文言（2026-10-29 にユーザーが承認。spec §6.3・§8）。Tips は見出し 20 字・説明 60 字まで。仮の印を残さない。
// 2026-12-19（物語の作り直し Task 12・設計書 §9.1）: 展示の壁の額は実績だけになり、自社の額 4 枚の文言（frames）は外した。
// 額の Tips の文字は site-content/cases.ts（社名と導入事例の見出し）で、リンクの文字は caseCta。

const strings = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : value && typeof value === "object"
      ? Object.values(value).flatMap(strings)
      : [];

describe("ATELIER", () => {
  describe("正常系", () => {
    it("置き物 8 つの文言と、額（実績）の Tips のリンクの文字がある。自社の額の文言（frames）は無い", () => {
      const withHref = Object.values(PROPS)
        .filter((p) => p.href)
        .map((p) => p.id)
        .sort();
      expect(Object.keys(ATELIER.props).sort()).toEqual(withHref);
      expect(withHref).toHaveLength(8);
      expect(ATELIER.caseCta).toBe("導入事例を見る");
      expect("frames" in ATELIER).toBe(false);
    });

    it("Tips の見出しは 20 字・説明は 60 字以内", () => {
      for (const tip of Object.values(ATELIER.props)) {
        expect([...tip.heading].length, tip.heading).toBeLessThanOrEqual(20);
        expect([...tip.body].length, tip.body).toBeLessThanOrEqual(60);
      }
    });

    it("【要記入】などの仮の印を含まない", () => {
      for (const s of strings(ATELIER))
        expect(s).not.toMatch(/【|要記入|TODO|TBD|仮|サンプル|XXX/);
    });

  });

  describe("異常系", () => {
    it("空入力: 空の文字列が無い", () => {
      for (const s of strings(ATELIER))
        expect(s.trim().length).toBeGreaterThan(0);
    });
  });
});
