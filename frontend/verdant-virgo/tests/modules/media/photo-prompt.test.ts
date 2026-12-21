import { describe, expect, it } from "vitest";
import {
  buildPhotoPrompt,
  classifyImageError,
} from "@/modules/media/tools/lib/photo-prompt.mjs";

// 写真の生成の指示の組み立てと、失敗の分類（2026-12-18 の Task 10B。設計書 docs/superpowers/specs/2026-12-18-site-photos-design.md の 5 節・7 節）。
// 指示は「共通の前置き → 場面 → 空ける側 → 光」の順に 1 つの文にし、最後に文字と顔の決まりを必ず足す。

const COMMON = "写真らしい質感にする。自然光で、35mm 前後の画角。";
const SCENE =
  "閉店後の小さな事務所。紙の束と、明かりの残るノートパソコン 1 台。手元だけ。";

/** OpenAI の SDK のエラーと同じ形（クラスの名前・status・code）を作る。SDK は読まない */
function sdkError(
  name: string,
  fields: { status?: number; code?: string } = {},
) {
  const error = Object.assign(
    new Error("本文（キーの一部が入りうる）"),
    fields,
  );
  Object.defineProperty(error, "constructor", { value: { name } });
  return error;
}

describe("buildPhotoPrompt", () => {
  describe("正常系", () => {
    it("前置き・場面・側・明るさが、この順で 1 つの文になる", () => {
      const prompt = buildPhotoPrompt(COMMON, SCENE, {
        side: "right",
        tone: "night",
      });
      const at = [
        COMMON.slice(0, 8),
        SCENE.slice(0, 8),
        "画面の左 40% 前後",
        "室内の暖かい明かりと暗い窓",
      ].map((s) => prompt.indexOf(s));
      expect(at.every((i) => i >= 0)).toBe(true);
      expect([...at].sort((a, b) => a - b)).toEqual(at);
    });

    it("side が right（写真が右）なら、画面の左 40% 前後を空いた面（壁・窓・机の奥）にする句が入る", () => {
      const prompt = buildPhotoPrompt(COMMON, SCENE, {
        side: "right",
        tone: "night",
      });
      expect(prompt).toContain(
        "画面の左 40% 前後を、空いた面（壁・窓・机の奥）にする",
      );
      expect(prompt).not.toContain("画面の右 40% 前後");
    });

    it("side が left（写真が左）なら、画面の右 40% 前後を空いた面にする句が入る", () => {
      const prompt = buildPhotoPrompt(COMMON, SCENE, {
        side: "left",
        tone: "deep",
      });
      expect(prompt).toContain(
        "画面の右 40% 前後を、空いた面（壁・窓・机の奥）にする",
      );
      expect(prompt).not.toContain("画面の左 40% 前後");
    });

    it("5 つの tone が、それぞれ設計書 5 節の光の句になる", () => {
      const phrases = {
        night: "室内の暖かい明かりと暗い窓",
        deep: "一つだけ灯る明かり",
        dawn: "窓からの青みの朝の光",
        morning: "斜めの明るい光",
        day: "正午近くのやわらかい光",
      } as const;
      for (const [tone, phrase] of Object.entries(phrases)) {
        expect(
          buildPhotoPrompt(COMMON, SCENE, {
            side: "left",
            tone: tone as keyof typeof phrases,
          }),
          tone,
        ).toContain(phrase);
      }
    });

    it("「読める文字・看板・ロゴを入れない」「顔をはっきり写さない」の句が、場面の文に関係なく必ず入る", () => {
      for (const scene of [SCENE, "窓辺の作業台の手帳とペン。", "x"]) {
        const prompt = buildPhotoPrompt("前置き", scene, {
          side: "right",
          tone: "day",
        });
        expect(prompt).toContain("読める文字・看板・ロゴを入れない");
        expect(prompt).toContain("顔をはっきり写さない");
      }
    });
  });

  describe("異常系", () => {
    it("空入力: 場面の文が空なら Error", () => {
      expect(() =>
        buildPhotoPrompt(COMMON, "", { side: "right", tone: "night" }),
      ).toThrow(Error);
      expect(() =>
        buildPhotoPrompt(COMMON, "  \n", { side: "right", tone: "night" }),
      ).toThrow(Error);
    });

    it("空入力: 前置きが空なら Error", () => {
      expect(() =>
        buildPhotoPrompt("", SCENE, { side: "right", tone: "night" }),
      ).toThrow(Error);
    });

    it("入力: tone が 5 つ以外なら Error", () => {
      expect(() =>
        buildPhotoPrompt(COMMON, SCENE, {
          side: "right",
          tone: "noon" as never,
        }),
      ).toThrow(Error);
    });

    it("入力: side が left・right 以外なら Error", () => {
      expect(() =>
        buildPhotoPrompt(COMMON, SCENE, {
          side: "center" as never,
          tone: "night",
        }),
      ).toThrow(Error);
    });
  });
});

describe("classifyImageError", () => {
  describe("正常系", () => {
    it("タイムアウトと停止要求は 'timeout'、接続できないときは 'unreachable'", () => {
      expect(classifyImageError(sdkError("APIConnectionTimeoutError"))).toBe(
        "timeout",
      );
      expect(classifyImageError(sdkError("APIUserAbortError"))).toBe("timeout");
      expect(classifyImageError(sdkError("APIConnectionError"))).toBe(
        "unreachable",
      );
    });
  });

  describe("異常系", () => {
    it("空入力: undefined・null は 'other'", () => {
      expect(classifyImageError(undefined)).toBe("other");
      expect(classifyImageError(null)).toBe("other");
    });

    it("入力: 400 で code が moderation_blocked のエラーは 'refused'", () => {
      expect(
        classifyImageError(
          sdkError("BadRequestError", {
            status: 400,
            code: "moderation_blocked",
          }),
        ),
      ).toBe("refused");
    });

    it("入力: 401 は 'auth'、429 は 'rate_limited'", () => {
      expect(
        classifyImageError(sdkError("AuthenticationError", { status: 401 })),
      ).toBe("auth");
      expect(
        classifyImageError(sdkError("RateLimitError", { status: 429 })),
      ).toBe("rate_limited");
    });

    it("入力: 審査以外の 400・500 は 'other'", () => {
      expect(
        classifyImageError(
          sdkError("BadRequestError", { status: 400, code: "invalid_value" }),
        ),
      ).toBe("other");
      expect(
        classifyImageError(sdkError("InternalServerError", { status: 500 })),
      ).toBe("other");
    });
  });
});
