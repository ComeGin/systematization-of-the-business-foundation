import { describe, expect, it } from "vitest";
import {
  AUTO_SPEED,
  MAX_AUTO_SPEED,
  clampAutoSpeed,
  gust,
  gustHz,
  phaseAt,
  WANDER_RATES,
  wanderHz,
  wanderOffset,
} from "@/modules/motion/vendor/react-bits/LiquidEther/timing";

// LiquidEther（流体）の自動の流れが、1 秒に 3 回を超えて明るさを脈打たせないこと（JIS X 8341-3 の 2.3.1）。
// 原本の「突風」（gust）の式を 1ms 刻みで 10 秒ぶん描き、山の数を数える。2026-12-18（Task 9C）。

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

describe("LiquidEther の自動の流れの速さ（timing.ts）", () => {
  describe("正常系", () => {
    it("サイトの速さ（AUTO_SPEED）での突風は 1 秒に 3 回以下（式の周波数と、描いた山の数の両方）", () => {
      expect(gustHz(AUTO_SPEED)).toBeLessThanOrEqual(3);
      expect(peaksPerSecond((t) => gust(phaseAt(t, AUTO_SPEED)))).toBeLessThanOrEqual(3);
    });

    it("許す最大の速さ（MAX_AUTO_SPEED）でも 3 回以下で、さまよう点の動きはさらに遅い", () => {
      expect(gustHz(MAX_AUTO_SPEED)).toBeLessThanOrEqual(3);
      expect(peaksPerSecond((t) => gust(phaseAt(t, MAX_AUTO_SPEED)))).toBeLessThanOrEqual(3);
      expect(wanderHz(MAX_AUTO_SPEED)).toBeLessThan(gustHz(MAX_AUTO_SPEED));
    });

    it("さまよう点（wanderOffset）は原本の式の角速度（0.83・1.71・1.07・0.61）で動き、ずれは -1〜1 の中", () => {
      expect([...WANDER_RATES]).toEqual([0.83, 1.71, 1.07, 0.61]);
      // 原本の LiquidEther の wander の式（数をそのまま書いたもの）と一致する
      const original = (t: number) => [
        0.62 * Math.sin(t * 0.83 + 1.3) + 0.38 * Math.sin(t * 1.71 + 0.4),
        0.6 * Math.sin(t * 1.07 + 2.1) + 0.4 * Math.cos(t * 0.61 + 0.7),
      ];
      for (let p = 0; p < 30; p += 0.37) {
        const [x, y] = wanderOffset(p);
        const [ox, oy] = original(p);
        expect(x).toBeCloseTo(ox, 12);
        expect(y).toBeCloseTo(oy, 12);
        expect(Math.abs(x)).toBeLessThanOrEqual(1);
        expect(Math.abs(y)).toBeLessThanOrEqual(1);
      }
      // いちばん速い成分（1.71）が wanderHz の元
      expect(wanderHz(1)).toBeCloseTo((1.6 * 1.71) / (2 * Math.PI), 12);
    });

    it("突風の強さの係数は 0.3〜1 の中", () => {
      for (let p = 0; p < 20; p += 0.01) {
        expect(gust(p)).toBeGreaterThanOrEqual(0.3 - 1e-9);
        expect(gust(p)).toBeLessThanOrEqual(1 + 1e-9);
      }
    });
  });

  describe("異常系", () => {
    it("入力: 大きすぎる速さは MAX_AUTO_SPEED に、負の速さは 0 に丸める", () => {
      expect(clampAutoSpeed(100)).toBe(MAX_AUTO_SPEED);
      expect(clampAutoSpeed(-1)).toBe(0);
      expect(gustHz(clampAutoSpeed(100))).toBeLessThanOrEqual(3);
    });

    it("空入力: 数でない速さ（NaN・undefined）は既定の AUTO_SPEED にする", () => {
      expect(clampAutoSpeed(Number.NaN)).toBe(AUTO_SPEED);
      expect(clampAutoSpeed(undefined)).toBe(AUTO_SPEED);
      expect(gustHz(0)).toBe(0);
    });
  });
});
