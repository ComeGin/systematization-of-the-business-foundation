import { describe, expect, it } from "vitest";
import { blendFor, type Tone } from "@/modules/editorial/lib/tone-blend";

// 章の境目（ToneBlend）の色の決め方（2026-12-18 の Task 10C。設計書 docs/superpowers/specs/2026-12-18-editorial-layout-design.md の 4.3 節・9.1 節）。
// 各章の下の端を、その章の地の色から次の章の地の色へのグラデーションにする。色はページの章の並び（CHAPTER_ORDER）からビルドのときに決める。

const ORDER: readonly { id: string; tone: Tone }[] = [
  { id: "problems", tone: "night" },
  { id: "philosophy", tone: "deep" },
  { id: "promises", tone: "dawn" },
  { id: "reasons", tone: "morning" },
  { id: "loop", tone: "morning" },
  { id: "services", tone: "day" },
  { id: "consult", tone: "day" },
];

describe("blendFor", () => {
  describe("正常系", () => {
    it("problems（night）の次が philosophy（deep）なら、night から deep へ", () => {
      expect(blendFor(ORDER, "problems")).toEqual({
        from: "night",
        to: "deep",
      });
    });

    it("明るさが替わる境目はどれも、その章の段階から次の章の段階へ", () => {
      expect(blendFor(ORDER, "philosophy")).toEqual({
        from: "deep",
        to: "dawn",
      });
      expect(blendFor(ORDER, "promises")).toEqual({
        from: "dawn",
        to: "morning",
      });
      expect(blendFor(ORDER, "loop")).toEqual({ from: "morning", to: "day" });
    });

    it("最後の章は null（次の章が無い）", () => {
      expect(blendFor(ORDER, "consult")).toBeNull();
    });

    it("次の章と同じ明るさなら null（グラデーションにしない）", () => {
      expect(blendFor(ORDER, "reasons")).toBeNull();
      expect(blendFor(ORDER, "services")).toBeNull();
    });
  });

  describe("異常系", () => {
    it("空入力: order が空なら null", () => {
      expect(blendFor([], "problems")).toBeNull();
    });

    it("入力: order に無い id なら Error", () => {
      expect(() => blendFor(ORDER, "hero")).toThrow(Error);
    });
  });
});
