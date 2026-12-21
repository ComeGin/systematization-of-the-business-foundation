import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bandIsReady, waitForBandReady } from "@/modules/motion/lib/band-ready";

// editorial の Swipe の帯の中の島が水和を終えたかを待つ（lib/band-ready.ts。2026-12-19 の Task 10B の修正 1）。
// 2026-12-19（Task 11。Task 10B の再レビューの Minor 4）: 上限（帯が画面に入ってから timeoutMs）と、ページを去る（astro:before-swap）経路を、
// 追跡しない .tmp-shot の手の確かめではなく、ここで確かめる。テストの環境は node なので、帯（Element）・MutationObserver・
// IntersectionObserver・document を小さな偽物に差し替える（偽の時計は vi.useFakeTimers）。

/** 帯の中身の偽物。島（astro-island）の数・ssr の有無・[data-rb] の根の data-rb-ready を持つ */
interface FakeBand {
  islands: { ssr: boolean }[];
  roots: { ready: boolean }[];
}

function fakeTrack(band: FakeBand): Element {
  const attr = (has: boolean) => ({
    hasAttribute: (name: string) => name === "data-rb-ready" && has,
  });
  return {
    querySelector(selector: string) {
      if (selector === "astro-island") return band.islands[0] ?? null;
      if (selector === "astro-island[ssr]")
        return band.islands.find((island) => island.ssr) ?? null;
      throw new Error(`fakeTrack: 想定していない selector ${selector}`);
    },
    querySelectorAll(selector: string) {
      if (selector === "[data-rb]")
        return band.roots.map((root) => attr(root.ready));
      throw new Error(`fakeTrack: 想定していない selector ${selector}`);
    },
  } as unknown as Element;
}

/** 偽の MutationObserver・IntersectionObserver・document（作ったものを外から叩けるように持つ） */
let mutationCallbacks: (() => void)[];
let intersectionCallbacks: ((entries: { isIntersecting: boolean }[]) => void)[];
let disconnected: number;
let listeners: Map<string, Set<() => void>>;

const notifyMutation = () =>
  mutationCallbacks.forEach((callback) => callback());
const notifyVisible = (isIntersecting: boolean) =>
  intersectionCallbacks.forEach((callback) => callback([{ isIntersecting }]));
const dispatch = (type: string) =>
  [...(listeners.get(type) ?? [])].forEach((listener) => listener());

beforeEach(() => {
  vi.useFakeTimers();
  mutationCallbacks = [];
  intersectionCallbacks = [];
  disconnected = 0;
  listeners = new Map();
  vi.stubGlobal(
    "MutationObserver",
    class {
      constructor(callback: () => void) {
        mutationCallbacks.push(callback);
      }
      observe() {}
      disconnect() {
        disconnected++;
      }
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersectionCallbacks.push(callback);
      }
      observe() {}
      disconnect() {
        disconnected++;
      }
    },
  );
  vi.stubGlobal("document", {
    addEventListener(type: string, listener: () => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener(type: string, listener: () => void) {
      listeners.get(type)?.delete(listener);
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("bandIsReady", () => {
  describe("正常系", () => {
    it("帯に島が無ければ ready", () => {
      expect(bandIsReady(fakeTrack({ islands: [], roots: [] }))).toBe(true);
    });

    it("[data-rb] の根がすべて data-rb-ready なら ready、1 つでも欠ければ ready でない", () => {
      expect(
        bandIsReady(
          fakeTrack({
            islands: [{ ssr: false }],
            roots: [{ ready: true }, { ready: true }],
          }),
        ),
      ).toBe(true);
      expect(
        bandIsReady(
          fakeTrack({
            islands: [{ ssr: false }],
            roots: [{ ready: true }, { ready: false }],
          }),
        ),
      ).toBe(false);
    });

    it("[data-rb] の根の無い島は、ssr の属性が外れたら ready", () => {
      expect(
        bandIsReady(fakeTrack({ islands: [{ ssr: true }], roots: [] })),
      ).toBe(false);
      expect(
        bandIsReady(fakeTrack({ islands: [{ ssr: false }], roots: [] })),
      ).toBe(true);
    });
  });

  describe("異常系", () => {
    it("空入力: 中身の無い帯は ready（待たない）", () => {
      expect(bandIsReady(fakeTrack({ islands: [], roots: [] }))).toBe(true);
    });
  });
});

describe("waitForBandReady", () => {
  describe("正常系", () => {
    it("空入力: 中身の無い帯（初めから ready）なら、その場で ready を 1 回だけ知らせ、見張りを作らない", () => {
      const onDone = vi.fn();
      waitForBandReady(fakeTrack({ islands: [], roots: [] }), {
        timeoutMs: 5_000,
        onDone,
      });
      expect(onDone).toHaveBeenCalledExactlyOnceWith("ready");
      expect(mutationCallbacks).toHaveLength(0);
    });

    it("根に data-rb-ready が付いたら ready を 1 回だけ知らせ、見張りと時計を止める", () => {
      const band: FakeBand = {
        islands: [{ ssr: false }],
        roots: [{ ready: false }],
      };
      const onDone = vi.fn();
      waitForBandReady(fakeTrack(band), { timeoutMs: 5_000, onDone });
      notifyVisible(true);
      band.roots[0]!.ready = true;
      notifyMutation();
      vi.advanceTimersByTime(10_000);
      expect(onDone).toHaveBeenCalledExactlyOnceWith("ready");
      expect(disconnected).toBe(2);
      expect(listeners.get("astro:before-swap")?.size ?? 0).toBe(0);
    });

    it("帯が画面に入ってから上限を過ぎても揃わなければ static を 1 回だけ知らせる（Carousel を載せず、静的な帯のまま）", () => {
      const band: FakeBand = {
        islands: [{ ssr: false }],
        roots: [{ ready: false }],
      };
      const onDone = vi.fn();
      waitForBandReady(fakeTrack(band), { timeoutMs: 5_000, onDone });
      notifyVisible(true);
      vi.advanceTimersByTime(4_999);
      expect(onDone).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(onDone).toHaveBeenCalledExactlyOnceWith("static");
      // 上限の後に揃っても、知らせ直さない
      band.roots[0]!.ready = true;
      notifyMutation();
      expect(onDone).toHaveBeenCalledTimes(1);
    });

    it("上限の時計は、帯が画面に入るまで動かない（画面の外では何秒たっても static にしない）", () => {
      const onDone = vi.fn();
      waitForBandReady(
        fakeTrack({ islands: [{ ssr: false }], roots: [{ ready: false }] }),
        { timeoutMs: 5_000, onDone },
      );
      notifyVisible(false);
      vi.advanceTimersByTime(60_000);
      expect(onDone).not.toHaveBeenCalled();
      notifyVisible(true);
      vi.advanceTimersByTime(5_000);
      expect(onDone).toHaveBeenCalledExactlyOnceWith("static");
    });
  });

  describe("異常系", () => {
    it("入力: ページを去る（astro:before-swap）と、待つのをやめ、上限を過ぎても onDone を呼ばない", () => {
      const onDone = vi.fn();
      waitForBandReady(
        fakeTrack({ islands: [{ ssr: false }], roots: [{ ready: false }] }),
        { timeoutMs: 5_000, onDone },
      );
      notifyVisible(true);
      dispatch("astro:before-swap");
      vi.advanceTimersByTime(10_000);
      expect(onDone).not.toHaveBeenCalled();
      expect(disconnected).toBe(2);
      expect(listeners.get("astro:before-swap")?.size ?? 0).toBe(0);
    });

    it("入力: 戻り値の後始末を呼んだ後は、根が揃っても onDone を呼ばない", () => {
      const band: FakeBand = {
        islands: [{ ssr: false }],
        roots: [{ ready: false }],
      };
      const onDone = vi.fn();
      const stop = waitForBandReady(fakeTrack(band), {
        timeoutMs: 5_000,
        onDone,
      });
      stop();
      band.roots[0]!.ready = true;
      notifyMutation();
      vi.advanceTimersByTime(10_000);
      expect(onDone).not.toHaveBeenCalled();
    });
  });
});
