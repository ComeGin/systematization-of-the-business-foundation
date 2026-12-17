import { describe, expect, it } from "vitest";
import {
  armOnLoad,
  litCount,
  nodePositions,
  scrubProgress,
} from "@/modules/motion/techniques/trim-path/progress";

// TrimPath（仕組みのループの図。輪の線を stroke-dashoffset で描く）の進み具合。2026-12-18（Task 9C）。
// スクロールの位置だけで決まる（時間では動かない。自分では動き続けない）。

const viewport = 900;
const height = 300;

describe("TrimPath の進み具合（progress.ts）", () => {
  describe("正常系", () => {
    it("輪が画面の下から上へ進むほど、進み具合は 0 から 1 へ増え続ける（逆戻りしない）", () => {
      let before = -1;
      for (let top = viewport + 100; top > -height; top -= 10) {
        const p = scrubProgress({ top, height, viewport });
        expect(p).toBeGreaterThanOrEqual(before);
        expect(p).toBeGreaterThanOrEqual(0);
        expect(p).toBeLessThanOrEqual(1);
        before = p;
      }
      expect(scrubProgress({ top: viewport, height, viewport })).toBe(0);
      expect(scrubProgress({ top: -height, height, viewport })).toBe(1);
    });

    it("輪の中心が画面の上から 2 割の位置に来たときには描き終えている", () => {
      const top = viewport * 0.2 - height / 2;
      expect(scrubProgress({ top, height, viewport })).toBe(1);
    });

    it("節の位置は輪を等分し、進み具合を越えた節だけが灯る", () => {
      expect(nodePositions(4)).toEqual([0, 0.25, 0.5, 0.75]);
      expect(litCount(0, 4)).toBe(1);
      expect(litCount(0.3, 4)).toBe(2);
      expect(litCount(1, 4)).toBe(4);
    });

    it("読み込んだときに画面の下にある輪だけを、描く前の形にする（画面にある輪は描き終えたまま）", () => {
      expect(armOnLoad(viewport + 1, viewport)).toBe(true);
      expect(armOnLoad(viewport * 0.5, viewport)).toBe(false);
    });
  });

  describe("異常系", () => {
    it("入力: 画面の高さが 0（測れない）ときは描き終えた形（1）", () => {
      expect(scrubProgress({ top: 100, height, viewport: 0 })).toBe(1);
      expect(armOnLoad(100, 0)).toBe(false);
    });

    it("入力: 数でない位置（NaN）は描き終えた形（1）", () => {
      expect(scrubProgress({ top: Number.NaN, height, viewport })).toBe(1);
    });

    it("空入力: 節が 0 個なら位置も灯りも無い", () => {
      expect(nodePositions(0)).toEqual([]);
      expect(litCount(1, 0)).toBe(0);
    });
  });
});
