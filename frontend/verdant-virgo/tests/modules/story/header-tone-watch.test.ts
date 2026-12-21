import { describe, expect, it } from "vitest";
import {
  HEADER_TONE_ATTRIBUTE,
  HEADER_TONE_INSTANT_ATTRIBUTE,
  watchHeaderTone,
} from "@/modules/story/lib/header-tone-watch";

// ヘッダーの下の章の面の見張り（IntersectionObserver で出入りだけを見る。Task 6）。
// node 環境なので、document・window・IntersectionObserver は最小の偽物で差し替える。

interface FakeSection {
  tone: string | null;
  top: number;
  bottom: number;
}

function setup(options: {
  headerHeight?: number;
  /** ヘッダーの下端の今の位置（告知帯の下にあるとき・スクロールの途中は高さと違う）。帯は高さで決めるので使わないはず */
  headerBottom?: number;
  sections: FakeSection[];
  withObserver?: boolean;
}) {
  const attrs = new Map<string, string>();
  const root = {
    getAttribute: (name: string) => attrs.get(name) ?? null,
    setAttribute: (name: string, value: string) => void attrs.set(name, value),
    removeAttribute: (name: string) => void attrs.delete(name),
  };
  const observers: {
    margin: string;
    observed: unknown[];
    disconnected: boolean;
    callback: () => void;
  }[] = [];
  const listeners = new Map<string, () => void>();
  const frames: (() => void)[] = [];
  class FakeObserver {
    record: (typeof observers)[number];
    constructor(callback: () => void, init: { rootMargin: string }) {
      this.record = { margin: init.rootMargin, observed: [], disconnected: false, callback };
      observers.push(this.record);
    }
    observe(element: unknown) {
      this.record.observed.push(element);
    }
    disconnect() {
      this.record.disconnected = true;
    }
  }
  const win: Record<string, unknown> = {
    innerHeight: 800,
    addEventListener: (name: string, fn: () => void) => void listeners.set(name, fn),
    removeEventListener: (name: string) => void listeners.delete(name),
    requestAnimationFrame: (fn: () => void) => frames.push(fn),
    cancelAnimationFrame: () => {},
  };
  if (options.withObserver !== false) win.IntersectionObserver = FakeObserver;
  const header = {
    offsetHeight: options.headerHeight ?? 56,
    getBoundingClientRect: () => ({ bottom: options.headerBottom ?? options.headerHeight ?? 56 }),
  };
  const elements = options.sections.map((s) => ({
    getAttribute: (name: string) => (name === "data-tone" ? s.tone : null),
    getBoundingClientRect: () => ({ top: s.top, bottom: s.bottom }),
  }));
  const doc = {
    documentElement: root,
    defaultView: win,
    querySelector: (selector: string) => (selector === "[data-site-header]" ? header : null),
    querySelectorAll: (selector: string) => (selector === "[data-tone]" ? elements : []),
  };
  return { doc: doc as unknown as Document, attrs, observers, listeners, frames, sections: options.sections };
}

describe("watchHeaderTone", () => {
  describe("正常系", () => {
    it("ヘッダーの下端（56px）にある面の段階を <html> に出し、帯だけを見る observer を作る", () => {
      const t = setup({
        sections: [
          { tone: "night", top: 56, bottom: 600 },
          { tone: "day", top: 600, bottom: 1200 },
        ],
      });
      const stop = watchHeaderTone(t.doc);
      expect(t.attrs.get(HEADER_TONE_ATTRIBUTE)).toBe("night");
      expect(t.observers).toHaveLength(1);
      expect(t.observers[0].margin).toBe("-56px 0px -743px 0px");
      expect(t.observers[0].observed).toHaveLength(2);
      stop();
      expect(t.observers[0].disconnected).toBe(true);
    });

    it("面が帯に入る・出る知らせが来たときに、位置を読み直して段階を替える", () => {
      const t = setup({
        sections: [
          { tone: "night", top: 56, bottom: 600 },
          { tone: "day", top: 600, bottom: 1200 },
        ],
      });
      watchHeaderTone(t.doc);
      // スクロールで 2 つの面が上へ動いた（night は 56 より上に抜け、day が帯にかかる）
      t.sections[0].top = -544;
      t.sections[0].bottom = 0;
      t.sections[1].top = 0;
      t.sections[1].bottom = 600;
      t.observers[0].callback();
      expect(t.attrs.get(HEADER_TONE_ATTRIBUTE)).toBe("day");
    });

    it("後始末は observer を外すが、<html> の値は残す（Router が持ち越す）", () => {
      const t = setup({ sections: [{ tone: "dawn", top: 0, bottom: 900 }] });
      const stop = watchHeaderTone(t.doc);
      stop();
      expect(t.attrs.get(HEADER_TONE_ATTRIBUTE)).toBe("dawn");
      expect(t.listeners.size).toBe(0);
    });

    it("画面の大きさが変わったら、observer を作り直す", () => {
      const t = setup({ sections: [{ tone: "morning", top: 0, bottom: 900 }] });
      watchHeaderTone(t.doc);
      // 最初の設定の「動かさない印」を外すフレームを先に済ませる
      while (t.frames.length) t.frames.shift()?.();
      t.listeners.get("resize")?.();
      while (t.frames.length) t.frames.shift()?.();
      expect(t.observers).toHaveLength(2);
      expect(t.observers[0].disconnected).toBe(true);
    });

    it("IntersectionObserver が無い環境でも、最初の 1 回は段階を出す", () => {
      const t = setup({ withObserver: false, sections: [{ tone: "deep", top: 0, bottom: 900 }] });
      watchHeaderTone(t.doc);
      expect(t.attrs.get(HEADER_TONE_ATTRIBUTE)).toBe("deep");
      expect(t.observers).toHaveLength(0);
    });

    it("最初の設定では色を動かさない印（data-header-tone-instant）を付け、2 フレーム後に外す", () => {
      const t = setup({ sections: [{ tone: "night", top: 0, bottom: 900 }] });
      watchHeaderTone(t.doc);
      expect(t.attrs.get(HEADER_TONE_ATTRIBUTE)).toBe("night");
      expect(t.attrs.has(HEADER_TONE_INSTANT_ATTRIBUTE)).toBe(true);
      t.frames.shift()?.();
      expect(t.attrs.has(HEADER_TONE_INSTANT_ATTRIBUTE)).toBe(true);
      t.frames.shift()?.();
      expect(t.attrs.has(HEADER_TONE_INSTANT_ATTRIBUTE)).toBe(false);
    });

    it("最初の設定の後（スクロールで面が替わる）は印を付けない（色は 400ms で移る）", () => {
      const t = setup({
        sections: [
          { tone: "night", top: 0, bottom: 600 },
          { tone: "day", top: 600, bottom: 1200 },
        ],
      });
      watchHeaderTone(t.doc);
      while (t.frames.length) t.frames.shift()?.();
      t.sections[0].top = -600;
      t.sections[0].bottom = 0;
      t.sections[1].top = 0;
      t.sections[1].bottom = 600;
      t.observers[0].callback();
      expect(t.attrs.get(HEADER_TONE_ATTRIBUTE)).toBe("day");
      expect(t.attrs.has(HEADER_TONE_INSTANT_ATTRIBUTE)).toBe(false);
    });

    it("サーバーが出した値と同じなら、最初の設定でも印を付けない（何も替わらない）", () => {
      const t = setup({ sections: [{ tone: "night", top: 0, bottom: 900 }] });
      t.attrs.set(HEADER_TONE_ATTRIBUTE, "night");
      watchHeaderTone(t.doc);
      expect(t.attrs.has(HEADER_TONE_INSTANT_ATTRIBUTE)).toBe(false);
    });

    it("後始末で、外しそびれた印も外す", () => {
      const t = setup({ sections: [{ tone: "dawn", top: 0, bottom: 900 }] });
      const stop = watchHeaderTone(t.doc);
      stop();
      expect(t.attrs.has(HEADER_TONE_INSTANT_ATTRIBUTE)).toBe(false);
    });
  });

  describe("異常系", () => {
    it("空入力: 章の面が無いページでは何も付けず、前のページから持ち越した値も外す", () => {
      const t = setup({ sections: [] });
      t.attrs.set(HEADER_TONE_ATTRIBUTE, "night");
      watchHeaderTone(t.doc);
      expect(t.attrs.has(HEADER_TONE_ATTRIBUTE)).toBe(false);
      expect(t.observers).toHaveLength(0);
    });

    it("入力: 知らない段階の名前の面は読み飛ばす", () => {
      const t = setup({
        sections: [
          { tone: "noon", top: 0, bottom: 900 },
          { tone: null, top: 0, bottom: 900 },
        ],
      });
      watchHeaderTone(t.doc);
      expect(t.attrs.has(HEADER_TONE_ATTRIBUTE)).toBe(false);
      expect(t.observers).toHaveLength(0);
    });

    it("入力: ヘッダーの下端がどの面にもかからなければ属性を外す", () => {
      const t = setup({ sections: [{ tone: "night", top: 300, bottom: 900 }] });
      t.attrs.set(HEADER_TONE_ATTRIBUTE, "day");
      watchHeaderTone(t.doc);
      expect(t.attrs.has(HEADER_TONE_ATTRIBUTE)).toBe(false);
    });

    it("入力: ヘッダーが告知帯の下にある・スクロールの途中でも、帯はヘッダーの高さ（固定したときの下端）で決める", () => {
      const t = setup({
        headerHeight: 56,
        headerBottom: 120,
        sections: [{ tone: "morning", top: 0, bottom: 900 }],
      });
      watchHeaderTone(t.doc);
      expect(t.observers[0].margin).toBe("-56px 0px -743px 0px");
      expect(t.attrs.get(HEADER_TONE_ATTRIBUTE)).toBe("morning");
    });
  });
});
