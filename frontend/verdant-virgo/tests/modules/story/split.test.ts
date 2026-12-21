import { afterEach, describe, expect, it, vi } from "vitest";
import { splitWords } from "@/modules/story/lib/split";

// 章の見出しを一語ずつに分ける（設計書 §8。2026-12-17 の Task 7）。
// 見た目の層（aria-hidden）の span の元になる。読み上げは h2 の元の文が 1 回だけ。

describe("splitWords", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("正常系", () => {
    it("和文を語に分け、つなぐと元の文に戻る", () => {
      const text = "現場の言葉と、技術の言葉を。";
      const words = splitWords(text);
      expect(words.join("")).toBe(text);
      expect(words.length).toBeGreaterThan(1);
    });

    it("和欧混じりの文で、英語の語（ComeGin）は 1 語のまま", () => {
      const words = splitWords("ComeGin の約束");
      expect(words).toContain("ComeGin");
      expect(words.join("")).toBe("ComeGin の約束");
    });

    it("句読点・閉じ括弧は前の語に付け、開き括弧は次の語に付ける（行頭に句読点が来ないように）", () => {
      const words = splitWords("「道具」を、選ぶ。");
      expect(words.join("")).toBe("「道具」を、選ぶ。");
      for (const word of words) {
        expect(word).not.toMatch(/^[、。」』）]/);
        expect(word).not.toMatch(/[「『（]$/);
      }
    });
  });

  describe("異常系", () => {
    it("空入力: 空の文は空の配列", () => {
      expect(splitWords("")).toEqual([]);
    });

    it("入力: Intl.Segmenter が無い環境では 1 文字ずつに分け、つなぐと元の文", () => {
      vi.stubGlobal("Intl", { ...Intl, Segmenter: undefined });
      const text = "ComeGin の約束";
      const words = splitWords(text);
      expect(words).toEqual(Array.from(text));
      expect(words.join("")).toBe(text);
    });
  });
});
