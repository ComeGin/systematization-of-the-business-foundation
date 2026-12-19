import { describe, expect, it } from "vitest";
import {
  describeWriteError,
  parseKeys,
  parseSelectPairs,
  requireSheetScenes,
} from "@/modules/media/tools/lib/cli.mjs";

// generate-photos.mjs の引数の読み取りと、書き込みの失敗の分類（2026-12-19 の Task 10B の修正 1。レビューの Minor 8）

const SCENES = ["topProblems", "topConsult", "topReasons"];

describe("parseKeys", () => {
  describe("正常系", () => {
    it("カンマで分け、前後の空白と空の項目を捨てる", () => {
      expect(parseKeys(" topProblems, ,topConsult,")).toEqual([
        "topProblems",
        "topConsult",
      ]);
    });
  });
  describe("異常系", () => {
    it("空入力: undefined と空の文字列は空の配列", () => {
      expect(parseKeys(undefined)).toEqual([]);
      expect(parseKeys("")).toEqual([]);
    });
  });
});

describe("parseSelectPairs", () => {
  describe("正常系", () => {
    it("<key>=<n> の組を { key, n } にする（n は数）", () => {
      expect(parseSelectPairs("topProblems=1, topConsult=2", SCENES)).toEqual([
        { key: "topProblems", n: 1 },
        { key: "topConsult", n: 2 },
      ]);
    });
  });
  describe("異常系", () => {
    it("空入力: 組が 1 つも無ければ投げる", () => {
      expect(() => parseSelectPairs("", SCENES)).toThrow(
        "--select に組がありません",
      );
      expect(() => parseSelectPairs(undefined, SCENES)).toThrow(
        "--select に組がありません",
      );
    });
    it("入力: 誤りが複数あれば、書く前に全部を並べて投げる（形・場面・番号・重なり）", () => {
      let message = "";
      try {
        parseSelectPairs(
          "topProblems=1,foo=2,topConsult=9,topProblems=2,topReasons",
          SCENES,
        );
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message.split("\n")).toEqual([
        "scenes.json に無い場面: foo",
        "形は <key>=<n>（n は 1〜4）: topConsult=9",
        "同じ場面が 2 回: topProblems",
        "形は <key>=<n>（n は 1〜4）: topReasons",
      ]);
    });
    it("入力: 候補の番号は 1〜4 だけ（0 と 5 は形の誤り）", () => {
      expect(() => parseSelectPairs("topProblems=0", SCENES)).toThrow(
        "形は <key>=<n>",
      );
      expect(() => parseSelectPairs("topProblems=5", SCENES)).toThrow(
        "形は <key>=<n>",
      );
    });
  });
});

describe("requireSheetScenes", () => {
  describe("正常系", () => {
    it("場面が 1 つ以上あれば、そのまま返す", () => {
      expect(requireSheetScenes(["topProblems"])).toEqual(["topProblems"]);
    });
  });
  describe("異常系", () => {
    it("空入力: 場面が無ければ投げる（空の一覧の画像を作らない）", () => {
      expect(() => requireSheetScenes([])).toThrow("--sheet には --scenes");
      expect(() => requireSheetScenes(undefined)).toThrow(
        "--sheet には --scenes",
      );
    });
  });
});

describe("describeWriteError", () => {
  describe("正常系", () => {
    it("ENOSPC・EDQUOT は disk_full、EACCES・EPERM・EROFS は permission、ほかの code は write（code を添える）", () => {
      expect(describeWriteError({ code: "ENOSPC" })).toBe("disk_full (ENOSPC)");
      expect(describeWriteError({ code: "EDQUOT" })).toBe("disk_full (EDQUOT)");
      expect(describeWriteError({ code: "EACCES" })).toBe(
        "permission (EACCES)",
      );
      expect(describeWriteError({ code: "EROFS" })).toBe("permission (EROFS)");
      expect(describeWriteError({ code: "EISDIR" })).toBe("write (EISDIR)");
    });
  });
  describe("異常系", () => {
    it("空入力: undefined・null・code の無いエラーは write だけ", () => {
      expect(describeWriteError(undefined)).toBe("write");
      expect(describeWriteError(null)).toBe("write");
      expect(describeWriteError(new Error("x"))).toBe("write");
    });
    it("入力: エラーの本文・パスと、E と英大文字の形でない code は出さない", () => {
      const error = Object.assign(
        new Error("ENOSPC: no space left, open '/secret/path.png'"),
        { code: "ENOSPC" },
      );
      expect(describeWriteError(error)).toBe("disk_full (ENOSPC)");
      expect(describeWriteError({ code: "sk-abc /path" })).toBe("write");
    });
  });
});
