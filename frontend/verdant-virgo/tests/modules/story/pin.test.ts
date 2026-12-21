import { describe, expect, it } from "vitest";
import { pinDistance } from "@/modules/story/lib/pin";

// 章の頭を止めておく長さ（設計書 §8: 1 章あたり画面の高さの 1 倍まで。スマートフォンでは 0.5 倍まで。2026-12-17 の Task 7）。

describe("pinDistance", () => {
  describe("正常系", () => {
    it("幅 768px 以上は画面の高さの 1 倍", () => {
      expect(pinDistance(1280, 800)).toBe(800);
      expect(pinDistance(768, 1024)).toBe(1024);
    });

    it("幅 768px 未満は画面の高さの 0.5 倍", () => {
      expect(pinDistance(390, 844)).toBe(422);
      expect(pinDistance(767, 600)).toBe(300);
    });
  });

  describe("異常系", () => {
    it("空入力: 高さが 0 なら 0", () => {
      expect(pinDistance(1280, 0)).toBe(0);
      expect(pinDistance(0, 0)).toBe(0);
    });

    it("入力: 負の値は 0", () => {
      expect(pinDistance(1280, -800)).toBe(0);
      expect(pinDistance(-390, 844)).toBe(0);
    });

    it("入力: 数でない値（NaN・Infinity）は 0", () => {
      expect(pinDistance(Number.NaN, 800)).toBe(0);
      expect(pinDistance(1280, Number.POSITIVE_INFINITY)).toBe(0);
    });
  });
});
