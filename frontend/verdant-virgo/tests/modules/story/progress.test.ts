import { describe, expect, it } from "vitest";
import { progressAt } from "@/modules/story/lib/progress";

// ヘッダーの進み具合（設計書 §8: 今の章の名前と全体の進み具合の細い線。2026-12-17 の Task 7）。
// 区間は画面の上からの位置（getBoundingClientRect の top・bottom）。probeY はヘッダーの下端。

const chapters = (...rows: [number, number][]) =>
  rows.map(([top, bottom]) => ({ top, bottom }));

describe("progressAt", () => {
  describe("正常系", () => {
    it("最初の章の上端から最後の章の下端までのどこにいるかを 0〜1 で返し、今の章の番号を返す", () => {
      const c = chapters([100, 600], [600, 1100]);
      expect(progressAt(100, c)).toEqual({ ratio: 0, index: 0 });
      expect(progressAt(350, c)).toEqual({ ratio: 0.25, index: 0 });
      expect(progressAt(600, c)).toEqual({ ratio: 0.5, index: 1 });
      expect(progressAt(1099, c).index).toBe(1);
    });

    it("最初の章より上（冒頭の場所の画面）は 0 で、今の章は無い（-1）", () => {
      const c = chapters([500, 900], [900, 1300]);
      expect(progressAt(56, c)).toEqual({ ratio: 0, index: -1 });
    });

    it("最後の章より下（フッター）は 1 で、今の章は無い（-1）", () => {
      const c = chapters([-1300, -900], [-900, -100]);
      expect(progressAt(56, c)).toEqual({ ratio: 1, index: -1 });
    });
  });

  describe("異常系", () => {
    it("空入力: 章が 0 なら 0 で、今の章は無い", () => {
      expect(progressAt(56, [])).toEqual({ ratio: 0, index: -1 });
    });

    it("入力: 高さの無い章（上端と下端が同じ）だけなら 0 で割らない", () => {
      const c = chapters([100, 100]);
      const result = progressAt(100, c);
      expect(Number.isFinite(result.ratio)).toBe(true);
      expect(result.ratio).toBeGreaterThanOrEqual(0);
      expect(result.ratio).toBeLessThanOrEqual(1);
    });
  });
});
