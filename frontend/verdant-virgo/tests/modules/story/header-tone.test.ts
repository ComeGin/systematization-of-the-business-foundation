import { describe, expect, it } from "vitest";
import { probeRootMargin, toneUnder } from "@/modules/story/lib/header-tone";
import type { Tone } from "@/modules/story/lib/tones";

// ヘッダーの下端の位置にある章の面の段階（設計書 §7。2026-12-17 の Task 6）。
const sections = (
  ...rows: [number, number, Tone][]
): { top: number; bottom: number; tone: Tone }[] =>
  rows.map(([top, bottom, tone]) => ({ top, bottom, tone }));

describe("toneUnder", () => {
  describe("正常系", () => {
    it("probeY を含む区間の段階を返す", () => {
      const s = sections([0, 100, "night"], [100, 300, "dawn"], [300, 500, "day"]);
      expect(toneUnder(50, s)).toBe("night");
      expect(toneUnder(200, s)).toBe("dawn");
      expect(toneUnder(499, s)).toBe("day");
    });

    it("境目ちょうどは下の区間の段階", () => {
      const s = sections([0, 100, "night"], [100, 300, "dawn"]);
      expect(toneUnder(100, s)).toBe("dawn");
      expect(toneUnder(0, s)).toBe("night");
    });

    it("どの区間にも入らなければ null（区間の下の端の外）", () => {
      const s = sections([0, 100, "night"]);
      expect(toneUnder(-1, s)).toBeNull();
      expect(toneUnder(100, s)).toBeNull();
      expect(toneUnder(5000, s)).toBeNull();
    });
  });

  describe("異常系", () => {
    it("空入力: 区間が 0 なら null", () => {
      expect(toneUnder(10, [])).toBeNull();
    });

    it("入力: 重なる区間は後に書かれた方", () => {
      const s = sections([0, 300, "night"], [100, 200, "morning"]);
      expect(toneUnder(150, s)).toBe("morning");
      expect(toneUnder(50, s)).toBe("night");
      expect(toneUnder(250, s)).toBe("night");
    });

    it("入力: 高さが 0 の区間・逆さの区間は何も覆わない", () => {
      const s = sections([100, 100, "day"], [300, 200, "dawn"]);
      expect(toneUnder(100, s)).toBeNull();
      expect(toneUnder(250, s)).toBeNull();
    });

    it("入力: NaN の probeY は null", () => {
      expect(toneUnder(Number.NaN, sections([0, 100, "night"]))).toBeNull();
    });
  });
});

describe("probeRootMargin", () => {
  describe("正常系", () => {
    it("probeY の高さの 1px の帯だけを残す rootMargin にする", () => {
      expect(probeRootMargin(56, 800)).toBe("-56px 0px -743px 0px");
    });

    it("probeY が 0 なら上の端の 1px", () => {
      expect(probeRootMargin(0, 600)).toBe("0px 0px -599px 0px");
    });
  });

  describe("異常系", () => {
    it("空入力: 画面の高さが 0 でも例外にせず、1px の帯にする", () => {
      expect(probeRootMargin(0, 0)).toBe("0px 0px 0px 0px");
    });

    it("入力: 画面の外の probeY は画面の中に収める", () => {
      expect(probeRootMargin(-30, 800)).toBe("0px 0px -799px 0px");
      expect(probeRootMargin(5000, 800)).toBe("-799px 0px 0px 0px");
    });

    it("入力: 小数の probeY は切り捨てる", () => {
      expect(probeRootMargin(56.9, 800)).toBe("-56px 0px -743px 0px");
    });
  });
});
