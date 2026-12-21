import { describe, expect, it } from "vitest";
import { CLOSE_AT, nodeAngle, orbitProgress, ringProgress, stepAt, TIP_MIN_DIAL, tipFits, tipPlacement, tipRoom, tipStep, type TipGeometry } from "@/modules/editorial/client/loop-orbit";

// トップの章 06「輪の上を光が回る」（LoopOrbit）の進み具合。2026-12-20（Task 13B）。
// スクロールの位置だけで決まる（時間では動かない）。

describe("stepAt（進み具合 → 段）", () => {
  describe("正常系", () => {
    it("0 は最初の段、0.99 と 1 は最後の段（1 は輪が閉じた形）", () => {
      expect(stepAt(0, 5)).toBe(0);
      expect(stepAt(0.99, 5)).toBe(4);
      expect(stepAt(1, 5)).toBe(4);
    });

    it("真ん中（0.5）は 3 番目の段（添え字 2）。進むほど段は戻らない", () => {
      expect(stepAt(0.5, 5)).toBe(2);
      let before = 0;
      for (let p = 0; p <= 1; p += 0.01) {
        const step = stepAt(p, 5);
        expect(step).toBeGreaterThanOrEqual(before);
        before = step;
      }
    });

    it("空入力: 段が無い（count が 0）ときは −1", () => {
      expect(stepAt(0.5, 0)).toBe(-1);
    });
  });

  describe("異常系", () => {
    it("入力: progress が範囲外（-0.2・1.3）のときは 0〜4 に丸める", () => {
      expect(stepAt(-0.2, 5)).toBe(0);
      expect(stepAt(1.3, 5)).toBe(4);
    });

    it("入力: progress が数でない（NaN）ときは最初の段、count が負のときは −1", () => {
      expect(stepAt(Number.NaN, 5)).toBe(0);
      expect(stepAt(0.5, -3)).toBe(-1);
    });
  });
});

describe("nodeAngle（段 → 輪の上の角度）", () => {
  describe("正常系", () => {
    it("0 番は真上（−π/2）", () => {
      expect(nodeAngle(0, 5)).toBeCloseTo(-Math.PI / 2, 10);
    });

    it("1 番は 0 番から時計回りに 2π/5", () => {
      expect(nodeAngle(1, 5)).toBeCloseTo(nodeAngle(0, 5) + (2 * Math.PI) / 5, 10);
    });

    it("空入力: 段が無い（count が 0）ときは真上", () => {
      expect(nodeAngle(0, 0)).toBeCloseTo(-Math.PI / 2, 10);
    });
  });

  describe("異常系", () => {
    it("入力: count が数でない（NaN）ときも真上", () => {
      expect(nodeAngle(2, Number.NaN)).toBeCloseTo(-Math.PI / 2, 10);
    });
  });
});

describe("orbitProgress（留まっている間の進み具合）", () => {
  const base = { height: 3000, stage: 700, stickyTop: 56 };

  describe("正常系", () => {
    it("track の上端がヘッダーの下端に着いたら 0、留まる区間（height − stage）を進み切ったら 1。間は比例する", () => {
      expect(orbitProgress({ ...base, top: 56 })).toBe(0);
      expect(orbitProgress({ ...base, top: 56 - 2300 })).toBe(1);
      expect(orbitProgress({ ...base, top: 56 - 1150 })).toBeCloseTo(0.5, 10);
    });

    it("空入力: 大きさが 0 のときは 0", () => {
      expect(orbitProgress({ top: 0, height: 0, stage: 0, stickyTop: 0 })).toBe(0);
    });
  });

  describe("異常系", () => {
    it("入力: 留まる前（下にある）・通り過ぎた後は 0〜1 に丸める", () => {
      expect(orbitProgress({ ...base, top: 900 })).toBe(0);
      expect(orbitProgress({ ...base, top: -9000 })).toBe(1);
    });

    it("入力: 舞台が track より高い（留まる区間が無い）ときは 0", () => {
      expect(orbitProgress({ top: -500, height: 600, stage: 700, stickyTop: 56 })).toBe(0);
    });
  });
});

describe("ringProgress（光の頭の進み）", () => {
  describe("正常系", () => {
    it("輪を閉じる位置（CLOSE_AT）で 1 周し、その先は 1 のまま", () => {
      expect(ringProgress(0)).toBe(0);
      expect(ringProgress(CLOSE_AT)).toBe(1);
      expect(ringProgress(1)).toBe(1);
      expect(ringProgress(CLOSE_AT / 2)).toBeCloseTo(0.5, 10);
    });

    it("空入力: 0 は 0", () => {
      expect(ringProgress(0)).toBe(0);
    });
  });

  describe("異常系", () => {
    it("入力: 範囲外・NaN は 0〜1 に丸める", () => {
      expect(ringProgress(-1)).toBe(0);
      expect(ringProgress(2)).toBe(1);
      expect(ringProgress(Number.NaN)).toBe(0);
    });
  });
});

// 2026-12-20（U4）: スマホの吹き出し。光の頭がいる名前の段を、名前に近い方の帯（輪の上か下）に出す
describe("tipStep（吹き出しに出す段）", () => {
  describe("正常系", () => {
    it("輪が閉じる前は今の段のまま", () => {
      expect(tipStep(0, false)).toBe(0);
      expect(tipStep(3, false)).toBe(3);
    });

    it("輪が閉じたら、光の頭は真上の「観測」へ戻るので 0", () => {
      expect(tipStep(4, true)).toBe(0);
    });

    it("空入力: 段が無い（−1）ときは閉じていても −1", () => {
      expect(tipStep(-1, false)).toBe(-1);
      expect(tipStep(-1, true)).toBe(-1);
    });
  });
});

describe("tipPlacement（吹き出しの置き場所）", () => {
  // 390×844 の舞台（幅 358・高さ 788）。輪の箱は 215〜573（真ん中 394）。吹き出しは 320×132
  const base: TipGeometry = {
    stageWidth: 358,
    stageHeight: 788,
    dialTop: 215,
    dialBottom: 573,
    dialCenter: 394,
    nodeX: 179,
    nodeTop: 237,
    nodeBottom: 265,
    tipWidth: 320,
    tipHeight: 132,
    gap: 14,
    arrowInset: 16,
  };

  describe("正常系", () => {
    it("輪の上半分の名前（真上の観測）は輪の上の帯。吹き出しの下端は輪の箱の上端から gap だけ上で、線は吹き出しの下端から名前の上端まで", () => {
      const at = tipPlacement(base);
      expect(at.side).toBe("top");
      expect(at.y + 132).toBe(215 - 14);
      expect(at.x).toBe(179 - 160);
      expect(at.arrowX).toBe(160);
      expect(at.leadTop).toBe(at.y + 132);
      expect(at.leadTop + at.leadLength).toBe(237);
    });

    it("輪の下半分の名前は輪の下の帯。吹き出しの上端は輪の箱の下端から gap だけ下で、線は名前の下端から吹き出しの上端まで", () => {
      const at = tipPlacement({ ...base, nodeX: 280, nodeTop: 520, nodeBottom: 548 });
      expect(at.side).toBe("bottom");
      expect(at.y).toBe(573 + 14);
      expect(at.leadTop).toBe(548);
      expect(at.leadLength).toBe(573 + 14 - 548);
    });

    it("右端の名前では吹き出しを舞台の右端にそろえ（はみ出さない）、矢印は名前の真上に寄る", () => {
      const at = tipPlacement({ ...base, nodeX: 330, nodeTop: 316, nodeBottom: 344 });
      expect(at.x).toBe(358 - 320);
      expect(at.x + 320).toBeLessThanOrEqual(358);
      expect(at.x + at.arrowX).toBe(330);
    });
  });

  describe("異常系", () => {
    it("入力: 名前が舞台の端より外（左 −40）でも、吹き出しは舞台の中で、矢印は角の丸みに掛からない", () => {
      const at = tipPlacement({ ...base, nodeX: -40 });
      expect(at.x).toBe(0);
      expect(at.arrowX).toBe(16);
    });

    it("入力: 吹き出しが舞台より広い（400 > 358）ときは左端にそろえる", () => {
      const at = tipPlacement({ ...base, tipWidth: 400 });
      expect(at.x).toBe(0);
    });

    it("入力: 上の帯が足りない（輪の箱が舞台の上端に近い）ときも、吹き出しは舞台の上端より上に出ない。線の長さは 0 未満にならない", () => {
      const at = tipPlacement({ ...base, dialTop: 40, nodeTop: 30, nodeBottom: 58 });
      expect(at.y).toBe(0);
      expect(at.leadLength).toBe(0);
    });

    it("空入力: 大きさがすべて 0 のときは、左上に置いて線の長さは 0", () => {
      const zero = Object.fromEntries(Object.keys(base).map((k) => [k, 0])) as unknown as TipGeometry;
      const at = tipPlacement(zero);
      expect(at).toEqual({ side: "top", x: 0, y: 0, arrowX: 0, leadTop: 0, leadLength: 0 });
    });
  });
});

// 2026-12-20（U4 の修正 2）: 吹き出しの帯の高さと、輪の最小の大きさ
describe("tipRoom（吹き出しの帯の高さ）", () => {
  describe("正常系", () => {
    it("入力: いちばん高い吹き出し＋間が CSS の既定に入る → 既定のまま", () => {
      expect(tipRoom(132, 14, 150)).toBe(150);
    });
    it("入力: 入らない（280px・文字の間隔を広げた） → 吹き出し＋間に広げる（切り上げ）", () => {
      expect(tipRoom(240.4, 14, 202)).toBe(255);
    });
  });
  describe("異常系", () => {
    it("入力: 吹き出しの高さが数でない → 既定のまま", () => {
      expect(tipRoom(Number.NaN, 14, 150)).toBe(150);
    });
    it("入力: 既定が数でない・負 → 0 から決める", () => {
      expect(tipRoom(100, 14, Number.NaN)).toBe(114);
      expect(tipRoom(100, 14, -5)).toBe(114);
    });
  });
});

describe("tipFits（帯を広げた後の輪で留めてよいか）", () => {
  describe("正常系", () => {
    it("入力: 輪が最小の大きさ以上 → 留める", () => {
      expect(tipFits(358)).toBe(true);
      expect(tipFits(TIP_MIN_DIAL)).toBe(true);
    });
    it("入力: 輪が最小の大きさより小さい → 留めない", () => {
      expect(tipFits(TIP_MIN_DIAL - 1)).toBe(false);
    });
  });
  describe("異常系", () => {
    it("入力: 輪が 0・数でない → 留めない", () => {
      expect(tipFits(0)).toBe(false);
      expect(tipFits(Number.NaN)).toBe(false);
    });
  });
});
