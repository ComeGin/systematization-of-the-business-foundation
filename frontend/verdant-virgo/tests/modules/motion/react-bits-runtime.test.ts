import { describe, expect, it } from "vitest";
import { evenOddOffsets } from "@/modules/motion/vendor/react-bits/Shuffle/shuffle-number";
import { HOVERS, settingsFor } from "@/modules/motion/vendor/react-bits/StarBorder/star-border";

// 2026-12-19（Task 10C の修正 1。レビューの Important 1）: React Bits の Shuffle・StarBorder の動かす仕組みを、島から素の script に移した。
// 原本から写した値（字ごとの遅れ・星の設定の丸め方）が、前の島と同じであることを確かめる。

describe("Shuffle の字ごとの遅れ（shuffle-number.ts の evenOddOffsets）", () => {
  describe("正常系", () => {
    it("2 字（章番号）: 奇数の字（2 字目）が先に 0 秒で動き、偶数の字（1 字目）は 0.35 秒 × 0.7 だけ遅れる（原本の evenodd）", () => {
      const [first, second] = evenOddOffsets(2);
      expect(second).toBe(0);
      expect(first).toBeCloseTo(0.35 * 0.7, 6);
    });

    it("4 字: 奇数の字は 0.03 秒ずつ、偶数の字は奇数の字が終わる頃から 0.03 秒ずつ遅れる", () => {
      const offsets = evenOddOffsets(4);
      expect(offsets[1]).toBe(0);
      expect(offsets[3]).toBeCloseTo(0.03, 6);
      const evenStart = (0.35 + 0.03) * 0.7;
      expect(offsets[0]).toBeCloseTo(evenStart, 6);
      expect(offsets[2]).toBeCloseTo(evenStart + 0.03, 6);
    });
  });

  describe("異常系", () => {
    it("空入力: 0 字なら遅れの一覧も空", () => {
      expect(evenOddOffsets(0)).toEqual([]);
    });

    it("入力: 1 字なら遅れは 0（待たずに動く）", () => {
      expect(evenOddOffsets(1)).toEqual([0]);
    });
  });
});

describe("StarBorder の設定（star-border.ts の settingsFor。StarBorder.tsx と StarOnce が共有する）", () => {
  describe("正常系", () => {
    it("StarOnce の値（星 1 つ・太さ 2・尾 0.35・光 0.6・粒なし・hover なし・押したときの波なし）がそのまま設定になる", () => {
      const s = settingsFor({ color: "#1298e8", trailColor: "#62bbfb", duration: 3.2, thickness: 2, radius: 8, trailLength: 0.35, stars: 1, glow: 0.6, sparkle: false, hover: "none", clickPulse: false });
      expect(s).toMatchObject({ color: "#1298e8", trailColor: "#62bbfb", duration: 3.2, thickness: 2, radius: 8, trailLength: 0.35, stars: 1, glow: 0.6, sparkle: false, hover: "none", clickPulse: false, paused: false, light: false, direction: 1 });
    });

    it("色を渡さないときは、theme の既定の色を尾にも使う", () => {
      const s = settingsFor({ theme: "light" });
      expect(s.light).toBe(true);
      expect(s.trailColor).toBe(s.color);
    });
  });

  describe("異常系", () => {
    it("入力: 範囲の外の値は原本と同じに丸める（周期 0.3 秒以上・太さ 0.5 以上・角丸 0 以上・尾と光は 0〜1・星は 1〜6 の整数）", () => {
      const s = settingsFor({ duration: 0, thickness: 0, radius: -4, trailLength: 2, glow: -1, stars: 9.6 });
      expect(s).toMatchObject({ duration: 0.3, thickness: 0.5, radius: 0, trailLength: 1, glow: 0, stars: 6 });
    });

    it("入力: 知らない hover の値は lap に戻す。反時計回りは direction -1", () => {
      const s = settingsFor({ hover: "spin" as never, direction: "counterclockwise" });
      expect(HOVERS).not.toContain("spin");
      expect(s.hover).toBe("lap");
      expect(s.direction).toBe(-1);
    });
  });
});
