import { describe, expect, it } from "vitest";
import {
  DUST_SHIMMER_RATE,
  HEAD_TWINKLE_RATES,
  dustShimmer,
  headTwinkle,
  toHz,
} from "@/modules/motion/vendor/react-bits/StarBorder/twinkle";

// StarBorder（相談の案内の縁の星）の明るさの揺れが、1 秒に 3 回を超えて点滅しないこと（JIS X 8341-3 の 2.3.1）。
// 式を 1ms 刻みで 10 秒ぶん描き、明るさの山（極大）の数を数える。2026-12-18（Task 9B の修正ラウンド 1 の I-2）。

/** f を 0〜seconds 秒まで 1ms 刻みで描き、1 秒あたりの極大の数を返す */
function peaksPerSecond(f: (t: number) => number, seconds = 10): number {
  const step = 0.001;
  let peaks = 0;
  let before = f(0);
  let here = f(step);
  for (let t = 2 * step; t <= seconds; t += step) {
    const after = f(t);
    if (here > before && here >= after) peaks++;
    before = here;
    here = after;
  }
  return peaks / seconds;
}

describe("StarBorder のまたたき（twinkle.ts）", () => {
  describe("正常系", () => {
    it("粒のまたたきは 1 秒に 3 回以下（式の周波数と、描いた山の数の両方）", () => {
      expect(toHz(DUST_SHIMMER_RATE)).toBeLessThanOrEqual(3);
      for (const seed of [0, 1.3, 4.7]) {
        expect(peaksPerSecond((t) => dustShimmer(t, seed))).toBeLessThanOrEqual(3);
      }
    });

    it("星の頭のきらめきは 1 秒に 3 回以下（積の最も速い成分〈角速度の和〉と、描いた山の数の両方）", () => {
      const [fast, slow] = HEAD_TWINKLE_RATES;
      expect(toHz(fast + slow)).toBeLessThanOrEqual(3);
      for (const index of [0, 1, 2, 5]) {
        expect(peaksPerSecond((t) => headTwinkle(t, index))).toBeLessThanOrEqual(3);
      }
    });

    it("明るさの係数は範囲の中（粒は -0.1〜1、頭は 0.64〜1）", () => {
      for (let t = 0; t < 5; t += 0.01) {
        const dust = dustShimmer(t, 0.5);
        expect(dust).toBeGreaterThanOrEqual(-0.1 - 1e-9);
        expect(dust).toBeLessThanOrEqual(1 + 1e-9);
        const head = headTwinkle(t, 1);
        expect(head).toBeGreaterThanOrEqual(0.64 - 1e-9);
        expect(head).toBeLessThanOrEqual(1 + 1e-9);
      }
    });
  });

  describe("異常系", () => {
    it("空入力: 時間と位相が 0（描き始め）でも、係数は範囲の中", () => {
      expect(dustShimmer(0, 0)).toBeCloseTo(0.45, 10);
      expect(headTwinkle(0, 0)).toBeCloseTo(0.82, 10);
      expect(toHz(0)).toBe(0);
    });

    it("入力: 原本の粒の角速度（20 rad/s）なら 3 回を超える（数え方が超過を見逃さないこと）", () => {
      expect(toHz(20)).toBeGreaterThan(3);
      expect(peaksPerSecond((t) => Math.sin(t * 20))).toBeGreaterThan(3);
    });
  });
});
