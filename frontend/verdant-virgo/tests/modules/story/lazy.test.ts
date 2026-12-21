import { describe, expect, it } from "vitest";
import {
  AHEAD,
  aheadRootMargin,
  chaptersToStart,
} from "@/modules/story/lib/lazy";

// 章の pin を最初に作る範囲と、後から作る章の先読みの幅（2026-12-18 の Task 10 の修正ラウンド 1。LCP の前の長いタスクを減らす）。

describe("chaptersToStart", () => {
  describe("正常系", () => {
    it("先頭にいるときは、画面の下端から画面の高さ 1 倍先までに上端がある章だけ", () => {
      // 画面の高さ 900。上端が 1,800 未満の章だけ
      expect(chaptersToStart([900, 1700, 1800, 3000], 0, 900)).toEqual([0, 1]);
    });

    it("下にいるときは、画面より上の章もすべて含める（後から上に枠が足されて画面が跳ねないように）", () => {
      expect(chaptersToStart([900, 2000, 4000, 6000, 9000], 4500, 900)).toEqual(
        [0, 1, 2, 3],
      );
    });

    it("先読みの倍率を変えられる（0 は画面の中まで）", () => {
      expect(chaptersToStart([500, 1000, 1500], 0, 900, 0)).toEqual([0]);
      expect(chaptersToStart([500, 1000, 1500], 0, 900, 2)).toEqual([0, 1, 2]);
    });

    it("既定の倍率は 1", () => {
      expect(AHEAD).toBe(1);
    });
  });

  describe("異常系", () => {
    it("空入力: 章が無ければ空", () => {
      expect(chaptersToStart([], 0, 900)).toEqual([]);
    });

    it("入力: 数でない上端の章は返さない", () => {
      expect(
        chaptersToStart([Number.NaN, 100, Number.POSITIVE_INFINITY], 0, 900),
      ).toEqual([1]);
    });

    it("入力: 負のスクロール位置・数でない画面の高さは 0 とみなす", () => {
      expect(chaptersToStart([10, 2000], -500, 900)).toEqual([0]);
      expect(chaptersToStart([0, 10], 0, Number.NaN)).toEqual([]);
    });

    it("入力: 負の倍率は 0 とみなす", () => {
      expect(chaptersToStart([500, 1000], 0, 900, -1)).toEqual([0]);
    });
  });
});

describe("aheadRootMargin", () => {
  describe("正常系", () => {
    it("画面の下へ、画面の高さの倍率ぶん広げる", () => {
      expect(aheadRootMargin()).toBe("0px 0px 100% 0px");
      expect(aheadRootMargin(1.5)).toBe("0px 0px 150% 0px");
    });
  });

  describe("異常系", () => {
    it("入力: 負の値・数でない値は 0%", () => {
      expect(aheadRootMargin(-1)).toBe("0px 0px 0% 0px");
      expect(aheadRootMargin(Number.NaN)).toBe("0px 0px 0% 0px");
    });
  });
});
