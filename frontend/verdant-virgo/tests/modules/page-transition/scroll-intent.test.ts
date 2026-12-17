import { describe, expect, it } from "vitest";
import { decideScrollIntent } from "@/modules/page-transition/lib/scroll-intent";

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
