import { describe, expect, it } from "vitest";
import {
  createNavGenerations,
  navGenerations,
} from "@/modules/page-transition/lib/generation";

// 移動の世代（Review Focus 3。2026-12-17 の Task 5）。Router が before-preparation で begin、before-swap で enter、取り戻しで settle を呼ぶ。
// 画面の中身が最後の移動より古い間（superseded）は、前の移動の続き（溶かす印を外す・フォーカス・3D の層を枠へ戻す）を捨てる。

const signal = () => new AbortController().signal;

describe("createNavGenerations", () => {
  describe("正常系", () => {
    it("移り始めると番号が 1 つ進み、入れ替えるまでは画面の中身が古い（superseded）", () => {
      const g = createNavGenerations();
      const a = signal();
      expect(g.begin(a)).toBe(1);
      expect(g.latest).toBe(1);
      expect(g.superseded()).toBe(true);
      g.enter(a);
      expect(g.shown).toBe(1);
      expect(g.superseded()).toBe(false);
    });

    it("前の移動の入れ替えが次の移動の始まりの後に届くと、その入れ替えの後も superseded のまま。次の移動の入れ替えで外れる", () => {
      const g = createNavGenerations();
      const first = signal();
      const second = signal();
      g.begin(first);
      g.begin(second);
      // 前の移動（料金）の before-swap・after-swap・page-load は、次の移動（会社概要）の途中に届く
      g.enter(first);
      expect(g.shown).toBe(1);
      expect(g.superseded()).toBe(true);
      g.enter(second);
      expect(g.shown).toBe(2);
      expect(g.superseded()).toBe(false);
    });

    it("取り戻す（settle）と、移動が終わらなくても今のページを最後の世代とみなす", () => {
      const g = createNavGenerations();
      g.begin(signal());
      expect(g.superseded()).toBe(true);
      g.settle();
      expect(g.shown).toBe(1);
      expect(g.superseded()).toBe(false);
    });

    it("文書の中で 1 つだけの navGenerations も同じ形で動く", () => {
      const before = navGenerations.latest;
      const s = signal();
      expect(navGenerations.begin(s)).toBe(before + 1);
      navGenerations.enter(s);
      expect(navGenerations.superseded()).toBe(false);
    });
  });

  describe("異常系", () => {
    it("空入力: 移動が 1 つも無い（最初の文書）ときは latest・shown が 0 で、superseded は偽", () => {
      const g = createNavGenerations();
      expect(g.latest).toBe(0);
      expect(g.shown).toBe(0);
      expect(g.superseded()).toBe(false);
    });

    it("入力: begin を通っていない signal で入れ替えたときは、最後の移動のものとみなす", () => {
      const g = createNavGenerations();
      g.begin(signal());
      g.begin(signal());
      g.enter(signal());
      expect(g.shown).toBe(2);
      expect(g.superseded()).toBe(false);
    });

    it("入力: 取り戻した後に新しい移動が始まると、また superseded になる", () => {
      const g = createNavGenerations();
      g.begin(signal());
      g.settle();
      g.begin(signal());
      expect(g.superseded()).toBe(true);
    });
  });
});
