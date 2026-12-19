import { describe, expect, it } from "vitest";
import { LONG_PHRASE_EM, isLongPhrase, phraseWidthEm, splitPhrases } from "@/modules/story/lib/phrases";
import { TOP } from "@/modules/site-content/top";

// 章の見出し（h2）を文節に分ける（2026-12-18 19:25 のユーザーの指示。レイアウトの設計書 4.6 節の「見出しの見切れ」の 2）。
// ビルドのときに BudouX で分け、h2 の中の span（.chapter-phrase）と <wbr> にする（ブラウザで分けない）。
// 文節の中では折り返さない（word-break: keep-all）。言葉の途中（「IT｜人材」「1｜人分」「辞め｜方」「関わり｜方」）で折れないこと。

/** 分けた文節の境目（文の先頭からの文字の位置）。空白だけの要素の前後も境目 */
const boundaries = (pieces: readonly string[]) => {
  const at = new Set<number>();
  let pos = 0;
  for (const piece of pieces.slice(0, -1)) {
    pos += piece.length;
    at.add(pos);
  }
  return at;
};

/** 言葉（word）が文（text）の中で、境目に切られていないか */
const keepsWhole = (text: string, pieces: readonly string[], word: string) => {
  const start = text.indexOf(word);
  expect(start, `「${text}」に「${word}」が無い`).toBeGreaterThanOrEqual(0);
  const cuts = boundaries(pieces);
  for (let i = start + 1; i < start + word.length; i++)
    if (cuts.has(i)) return false;
  return true;
};

// トップの章の見出し（承認済みの文言。site-content/top.ts）
const HEADINGS = [
  TOP.problems.chapter.heading,
  TOP.philosophy.chapter.heading,
  TOP.promises.chapter.heading,
  TOP.reasons.chapter.heading,
  TOP.loop.chapter.heading,
  TOP.tools.chapter.heading,
  TOP.services.chapter.heading,
  TOP.consult.chapter.heading,
];

describe("splitPhrases", () => {
  describe("正常系", () => {
    it("入力: トップの章の見出し → つなぐと元の文に戻る", () => {
      for (const heading of HEADINGS)
        expect(splitPhrases(heading).join("")).toBe(heading);
    });

    it("入力: 見切れの指摘のあった見出し → 「IT 人材」「1人分」「辞め方」「関わり方」を途中で切らない", () => {
      const cases: [string, string[]][] = [
        [TOP.problems.chapter.heading, ["IT 人材"]],
        [TOP.philosophy.chapter.heading, ["IT 人材", "1人分", "業務改善"]],
        [TOP.promises.chapter.heading, ["進め方", "辞め方", "お約束"]],
        [TOP.services.chapter.heading, ["関わり方"]],
      ];
      for (const [heading, words] of cases) {
        const pieces = splitPhrases(heading);
        for (const word of words)
          expect(
            keepsWhole(heading, pieces, word),
            `「${heading}」の「${word}」`,
          ).toBe(true);
      }
    });

    it("入力: 空白の入った見出し → 文節の外の空白は、それだけで 1 つの要素（文節の span の外に置く）", () => {
      const pieces = splitPhrases(TOP.problems.chapter.heading);
      for (const piece of pieces) {
        if (/^\s+$/u.test(piece)) continue;
        expect(piece, `「${piece}」の前後に空白`).toBe(piece.trim());
      }
      expect(pieces).toContain(" ");
    });

    it("入力: 句読点で終わる文節 → 句読点を文節の終わりに付ける（行頭に「、」「。」が来ない）", () => {
      for (const heading of HEADINGS) {
        for (const piece of splitPhrases(heading))
          expect(piece, heading).not.toMatch(/^[、。，．]/u);
      }
    });
  });

  describe("異常系", () => {
    it("空入力: 空の文 → []", () => {
      expect(splitPhrases("")).toEqual([]);
    });

    it("入力: 空白だけの文 → 空白 1 つの要素", () => {
      expect(splitPhrases("  ")).toEqual(["  "]);
    });
  });
});

// 2026-12-19（Task 12 の修正 1。I2）: 狭い画面の 1 行に入らない長い文節だけ nowrap を外す（.chapter-phrase--long）
describe("isLongPhrase（長い文節）", () => {
  describe("正常系", () => {
    it("入力: 8 字以下の和文・和欧混じりの短い文節 → 長くない（今までどおり 1 かたまり）", () => {
      expect(isLongPhrase("ComeGin の")).toBe(false);
      expect(isLongPhrase("IT 人材が")).toBe(false);
      expect(isLongPhrase("あ".repeat(LONG_PHRASE_EM))).toBe(false);
      expect(isLongPhrase("あ".repeat(LONG_PHRASE_EM + 1))).toBe(true);
    });

    it("入力: 実績の見出しの長い文節（「支援内容：GAS×Google サービスに」など） → 長い", () => {
      expect(isLongPhrase("支援内容：GAS×Google サービスに")).toBe(true);
      expect(isLongPhrase("支援内容：地図サービスからの")).toBe(true);
    });
  });

  describe("異常系", () => {
    it("空入力: 空の文節 → 幅 0 で長くない", () => {
      expect(phraseWidthEm("")).toBe(0);
      expect(isLongPhrase("")).toBe(false);
    });
  });
});
