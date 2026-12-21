import { describe, expect, it, vi } from "vitest";
import { onPage, trackPage } from "@/modules/page-transition/lib/lifecycle";

// ClientRouter のページの一生（astro:page-load で作り、astro:before-swap で片付ける）。設計書 §6.7。
// document の代わりに EventTarget を渡して、イベントを手で送る。
// 新しい EventTarget は「最初の文書で、最初の page-load がまだ来ていない」状態から始まる（trackPage の既定）。

const load = (t: EventTarget) => t.dispatchEvent(new Event("astro:page-load"));
const swap = (t: EventTarget) =>
  t.dispatchEvent(new Event("astro:before-swap"));
const prepare = (t: EventTarget) =>
  t.dispatchEvent(new Event("astro:before-preparation"));

describe("onPage", () => {
  describe("正常系", () => {
    it("最初の文書で page-load の前に登録すると、すぐ setup が 1 回呼ばれ、最初の page-load では二重に呼ばない", () => {
      const target = new EventTarget();
      const setup = vi.fn();
      onPage(setup, target);
      expect(setup).toHaveBeenCalledTimes(1);
      load(target);
      expect(setup).toHaveBeenCalledTimes(1);
    });

    it("最初の page-load の後に登録しても、setup がすぐ 1 回呼ばれ、その後の page-load で二重にならない（移った先で 1 回ずつ）", () => {
      const target = new EventTarget();
      trackPage(target);
      load(target);
      const cleanup = vi.fn();
      const setup = vi.fn(() => cleanup);
      onPage(setup, target);
      expect(setup).toHaveBeenCalledTimes(1);
      // 1 回目の移動: 最初のページの後始末が呼ばれ、行き先で 1 回だけ作る
      prepare(target);
      swap(target);
      expect(cleanup).toHaveBeenCalledTimes(1);
      load(target);
      expect(setup).toHaveBeenCalledTimes(2);
    });

    it("移動の途中（before-preparation の後）に登録すると、すぐには呼ばず、行き先の page-load で 1 回呼ぶ", () => {
      const target = new EventTarget();
      trackPage(target);
      load(target);
      prepare(target);
      swap(target);
      const setup = vi.fn();
      onPage(setup, target);
      expect(setup).not.toHaveBeenCalled();
      load(target);
      expect(setup).toHaveBeenCalledTimes(1);
    });

    it("最初の page-load の前に移動が始まって入れ替わったら、行き先の page-load は飛ばさない", () => {
      const target = new EventTarget();
      const setup = vi.fn();
      onPage(setup, target);
      expect(setup).toHaveBeenCalledTimes(1);
      prepare(target);
      swap(target);
      load(target);
      expect(setup).toHaveBeenCalledTimes(2);
    });

    it("before-swap で setup の返した後始末が 1 回呼ばれる", () => {
      const target = new EventTarget();
      const cleanup = vi.fn();
      onPage(() => cleanup, target);
      load(target);
      expect(cleanup).not.toHaveBeenCalled();
      swap(target);
      expect(cleanup).toHaveBeenCalledTimes(1);
      // 後始末は 1 回だけ（続けて before-swap が来ても呼ばない）
      swap(target);
      expect(cleanup).toHaveBeenCalledTimes(1);
    });

    it("page-load → before-swap → page-load を 3 周すると、setup が 3 回、後始末が 3 回呼ばれる", () => {
      const target = new EventTarget();
      const cleanup = vi.fn();
      const setup = vi.fn(() => cleanup);
      onPage(setup, target);
      for (let i = 0; i < 3; i++) {
        load(target);
        swap(target);
      }
      load(target);
      expect(setup).toHaveBeenCalledTimes(4);
      expect(cleanup).toHaveBeenCalledTimes(3);
    });

    it("onPage の戻り値を呼ぶと、以後のイベントに反応しない（残っていた後始末はそのとき 1 回呼ぶ）", () => {
      const target = new EventTarget();
      const cleanup = vi.fn();
      const setup = vi.fn(() => cleanup);
      const stop = onPage(setup, target);
      load(target);
      stop();
      expect(cleanup).toHaveBeenCalledTimes(1);
      load(target);
      swap(target);
      expect(setup).toHaveBeenCalledTimes(1);
      expect(cleanup).toHaveBeenCalledTimes(1);
    });

    it("before-swap を挟まずに page-load が続いたときは、前の後始末をしてから作り直す（二重に作らない）", () => {
      const target = new EventTarget();
      const cleanup = vi.fn();
      const setup = vi.fn(() => cleanup);
      onPage(setup, target);
      load(target);
      load(target);
      expect(setup).toHaveBeenCalledTimes(2);
      expect(cleanup).toHaveBeenCalledTimes(1);
    });

    it("後始末には、before-swap（去るとき）だけ leaving: true を渡す（作り直し・聞くのをやめるときは false）", () => {
      const target = new EventTarget();
      const cleanup = vi.fn();
      const stop = onPage(() => cleanup, target);
      load(target);
      load(target);
      expect(cleanup).toHaveBeenLastCalledWith({ leaving: false });
      prepare(target);
      swap(target);
      expect(cleanup).toHaveBeenLastCalledWith({ leaving: true });
      load(target);
      stop();
      expect(cleanup).toHaveBeenLastCalledWith({ leaving: false });
      expect(cleanup).toHaveBeenCalledTimes(3);
    });
  });

  describe("異常系", () => {
    it("空入力: setup が何も返さなくても before-swap で例外にならない", () => {
      const target = new EventTarget();
      const setup = vi.fn(() => undefined);
      onPage(setup, target);
      load(target);
      expect(() => swap(target)).not.toThrow();
      load(target);
      expect(setup).toHaveBeenCalledTimes(2);
    });

    it("入力: setup が例外を投げても、次の page-load でまた呼ばれる（例外は console.error に出す）", () => {
      const target = new EventTarget();
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      let calls = 0;
      const cleanup = vi.fn();
      onPage(() => {
        calls += 1;
        if (calls === 1) throw new Error("壊れた setup");
        return cleanup;
      }, target);
      expect(() => load(target)).not.toThrow();
      expect(error).toHaveBeenCalledTimes(1);
      swap(target);
      load(target);
      expect(calls).toBe(2);
      swap(target);
      expect(cleanup).toHaveBeenCalledTimes(1);
    });

    it("入力: 後始末が例外を投げても、console.error に出して次の page-load で作り直す", () => {
      const target = new EventTarget();
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const setup = vi.fn(() => () => {
        throw new Error("壊れた後始末");
      });
      onPage(setup, target);
      load(target);
      expect(() => swap(target)).not.toThrow();
      expect(error).toHaveBeenCalledTimes(1);
      load(target);
      expect(setup).toHaveBeenCalledTimes(2);
    });
  });
});
