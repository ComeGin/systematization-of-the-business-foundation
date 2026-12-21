import { describe, expect, it } from "vitest";
import { FULL_RING, headAngle, tailShade } from "@/modules/motion/techniques/comet-ring/comet-ring";
import { K, R, arcPath, cometSegments, pointAt } from "@/modules/motion/vendor/react-bits/CometDial/comet-dial";

// CometRing（輪の上を尾を引く光が進む SVG。React Bits の CometDial の描き方）。2026-12-20（Task 13B）。

describe("CometDial の式（vendor/react-bits/CometDial/comet-dial.ts）", () => {
  describe("正常系", () => {
    it("pointAt: −90 度は真上（100, 100 − R）、0 度は右", () => {
      const [x, y] = pointAt(-90);
      expect(x).toBeCloseTo(100, 6);
      expect(y).toBeCloseTo(100 - R, 6);
      expect(pointAt(0)[0]).toBeCloseTo(100 + R, 6);
    });

    it("arcPath: 180 度を超える弧だけ大きい弧の印（1）を付ける", () => {
      expect(arcPath(-90, 0)).toMatch(/A 80 80 0 0 1 /);
      expect(arcPath(-90, 200)).toMatch(/A 80 80 0 1 1 /);
    });

    it("cometSegments: 尾は K 本で、頭に近いほど太い。始まりより前には伸びない", () => {
      const tail = cometSegments(90, -90, 270, 64, 3.5, 6);
      expect(tail).toHaveLength(K);
      expect(tail[0].width).toBeGreaterThan(tail[K - 1].width);
      const atStart = cometSegments(-90, -90, 270, 64, 3.5, 6);
      expect(atStart.every((s) => s.d === "")).toBe(true);
    });

    it("空入力: 長さ 0 の尾（reach 0）は描かない", () => {
      expect(cometSegments(90, -90, 270, 0, 3.5, 6).every((s) => s.d === "")).toBe(true);
    });
  });

  describe("異常系", () => {
    it("入力: 頭が終わりを越えると、終わりより先の尾は描かず、描く尾は終わりで止まる（原本の clamp）", () => {
      const tail = cometSegments(300, -90, 270, 64, 3.5, 6);
      const drawn = tail.filter((s) => s.d);
      expect(drawn.length).toBeGreaterThan(0);
      expect(drawn.length).toBeLessThan(K);
      const [ex, ey] = pointAt(270);
      expect(drawn[0].d.endsWith(`${ex.toFixed(3)} ${ey.toFixed(3)}`)).toBe(true);
      expect(cometSegments(400, -90, 270, 64, 3.5, 6).every((s) => s.d === "")).toBe(true);
    });
  });
});

describe("CometRing（techniques/comet-ring/comet-ring.ts）", () => {
  describe("正常系", () => {
    it("headAngle: 0 は真上（−90 度）、1 は 1 周（270 度）", () => {
      expect(headAngle(0)).toBe(-90);
      expect(headAngle(0.5)).toBe(90);
      expect(headAngle(1)).toBe(270);
    });

    it("tailShade: 頭に近い尾ほど濃い段（400 → 100）", () => {
      expect(tailShade(1)).toBe("400");
      expect(tailShade(0.6)).toBe("300");
      expect(tailShade(0.3)).toBe("200");
      expect(tailShade(0.1)).toBe("100");
    });

    it("FULL_RING: 真上から始まり、半円 2 つで真上へ戻る", () => {
      expect(FULL_RING.startsWith("M 100.000 20.000")).toBe(true);
      expect(FULL_RING.match(/A 80 80/g)).toHaveLength(2);
      expect(FULL_RING.trim().endsWith("100.000 20.000")).toBe(true);
    });

    it("空入力: 進み 0 の頭は真上、重み 0 の尾は一番淡い段", () => {
      expect(headAngle(0)).toBe(-90);
      expect(tailShade(0)).toBe("100");
    });
  });

  describe("異常系", () => {
    it("入力: 範囲外の進み（−1・2）は 0〜1 に丸める", () => {
      expect(headAngle(-1)).toBe(-90);
      expect(headAngle(2)).toBe(270);
    });
  });
});
