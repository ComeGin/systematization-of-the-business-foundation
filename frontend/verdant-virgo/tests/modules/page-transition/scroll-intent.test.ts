import { describe, expect, it } from "vitest";
import { createNavGenerations } from "@/modules/page-transition/lib/generation";
import {
  createScrollIntentStore,
  decideScrollIntent,
} from "@/modules/page-transition/lib/scroll-intent";

describe("decideScrollIntent", () => {
  describe("正常系", () => {
    it("戻る・進む（traverse）は、行き先の履歴に残っていた位置へ戻す", () => {
      expect(
        decideScrollIntent({ traverse: true, hash: "", savedY: 2400 }),
      ).toEqual({ kind: "restore", y: 2400 });
    });

    it("戻る・進むは # があっても、残っていた位置を優先する（Astro・ブラウザと同じ）", () => {
      expect(
        decideScrollIntent({
          traverse: true,
          hash: "#fixture-three",
          savedY: 120,
        }),
      ).toEqual({ kind: "restore", y: 120 });
    });

    it("リンクでの移動（push）に # があれば、その的へ移る", () => {
      expect(
        decideScrollIntent({
          traverse: false,
          hash: "#fixture-three",
          savedY: 0,
        }),
      ).toEqual({ kind: "hash", id: "fixture-three" });
    });

    it("# の的の名前は URL の符号をほどく（日本語の id）", () => {
      expect(
        decideScrollIntent({
          traverse: false,
          hash: `#${encodeURIComponent("よくある質問")}`,
          savedY: 0,
        }),
      ).toEqual({ kind: "hash", id: "よくある質問" });
    });

    it("# の無いリンクでの移動は何もしない（Astro が上端へ移す）", () => {
      expect(
        decideScrollIntent({ traverse: false, hash: "", savedY: 0 }),
      ).toEqual({ kind: "none" });
    });
  });

  describe("異常系", () => {
    it("空入力: # が「#」だけのときは何もしない", () => {
      expect(
        decideScrollIntent({ traverse: false, hash: "#", savedY: undefined }),
      ).toEqual({ kind: "none" });
    });

    it("入力: 戻る・進むで残っていた位置が数でない・負のときは、# か何もしないに倒す", () => {
      expect(
        decideScrollIntent({ traverse: true, hash: "", savedY: undefined }),
      ).toEqual({ kind: "none" });
      expect(
        decideScrollIntent({ traverse: true, hash: "#a", savedY: Number.NaN }),
      ).toEqual({ kind: "hash", id: "a" });
      expect(
        decideScrollIntent({ traverse: true, hash: "", savedY: -10 }),
      ).toEqual({ kind: "none" });
      expect(
        decideScrollIntent({ traverse: true, hash: "", savedY: "300" }),
      ).toEqual({ kind: "none" });
    });

    it("入力: 符号のほどけない # は、そのままの文字を的の名前にする", () => {
      expect(
        decideScrollIntent({ traverse: false, hash: "#%E0%A4%A", savedY: 0 }),
      ).toEqual({ kind: "hash", id: "%E0%A4%A" });
    });
  });
});

// 2026-12-18（Task 10。Task 7 の持ち越し ①）: 移動が重なったとき、前のページの遅れた page-load が次の移動の位置を消さない
describe("createScrollIntentStore", () => {
  const hash = (id: string) => ({ kind: "hash", id }) as const;

  describe("正常系", () => {
    it("最初の文書（世代 0）で控えた位置は、最初の文書が受け取る", () => {
      const gens = createNavGenerations();
      const store = createScrollIntentStore(gens);
      store.set(hash("top-faq"), null);
      expect(store.take()).toEqual(hash("top-faq"));
      // 受け取った後は何もしない
      expect(store.take()).toEqual({ kind: "none" });
    });

    it("入れ替えた後の移動の位置は、その移動のページが受け取る", () => {
      const gens = createNavGenerations();
      const store = createScrollIntentStore(gens);
      const a = new AbortController().signal;
      store.set(hash("cases"), a);
      gens.begin(a);
      gens.enter(a);
      expect(store.take()).toEqual(hash("cases"));
    });

    it("移動 A の入れ替えの後に移動 B が始まると、A の遅れた page-load は B の位置を受け取らず、B のページが受け取る", () => {
      const gens = createNavGenerations();
      const store = createScrollIntentStore(gens);
      const a = new AbortController().signal;
      const b = new AbortController().signal;
      store.set(hash("a-target"), a);
      gens.begin(a);
      gens.enter(a);
      // B が始まる（A の page-load はまだ届いていない）
      store.set(hash("b-target"), b);
      gens.begin(b);
      // A の遅れた page-load（新しい移動の途中）
      expect(store.take()).toEqual({ kind: "none" });
      // B の入れ替えと page-load
      gens.enter(b);
      expect(store.take()).toEqual(hash("b-target"));
    });
  });

  describe("異常系", () => {
    it("空入力: 何も控えていなければ何もしない", () => {
      const store = createScrollIntentStore(createNavGenerations());
      expect(store.take()).toEqual({ kind: "none" });
    });

    it("入力: 画面より古い移動の控えは受け取らず、捨てる", () => {
      const gens = createNavGenerations();
      const store = createScrollIntentStore(gens);
      const a = new AbortController().signal;
      const b = new AbortController().signal;
      store.set(hash("a-target"), a);
      gens.begin(a);
      gens.begin(b);
      gens.enter(b);
      expect(store.take()).toEqual({ kind: "none" });
      // 捨てたので、後から受け取ることもない
      expect(store.take()).toEqual({ kind: "none" });
    });

    it("入力: begin を通っていない移動の控えは受け取らない", () => {
      const gens = createNavGenerations();
      const store = createScrollIntentStore(gens);
      store.set(hash("x"), new AbortController().signal);
      expect(store.take()).toEqual({ kind: "none" });
    });
  });
});
