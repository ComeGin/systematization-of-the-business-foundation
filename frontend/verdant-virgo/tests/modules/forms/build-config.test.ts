import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ビルド時に読むフォームの ID。無料相談は配信用のビルドで必須、登録の枠（optin。2026-12-28）は無くてもビルドを止めない
// （枠を出さないだけ。ダウンロードは登録なしで使える）。

let warn: ReturnType<typeof vi.spyOn>;
let readFormId: typeof import("@/modules/forms/lib/build-config").readFormId;
let readOptionalFormId: typeof import("@/modules/forms/lib/build-config").readOptionalFormId;

// 未設定の警告は 1 回のビルドで 1 回だけ（モジュールが覚える）なので、テストごとに読み込み直す
beforeEach(async () => {
  vi.resetModules();
  ({ readFormId, readOptionalFormId } = await import("@/modules/forms/lib/build-config"));
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("readOptionalFormId", () => {
  describe("正常系", () => {
    it("入力: 正の整数ならその数を返し、警告は出さない（前後の空白は除く）", () => {
      vi.stubEnv("MAUTIC_FORM_ID_OPTIN", " 12 ");
      expect(readOptionalFormId("MAUTIC_FORM_ID_OPTIN")).toBe(12);
      expect(warn).not.toHaveBeenCalled();
    });
  });

  describe("異常系", () => {
    it.each([
      ["開発", "development"],
      ["配信用", "production"],
    ])("空入力: 未設定なら%sのビルドでも null（枠が出ないことを警告する）", (_name, target) => {
      vi.stubEnv("BUILD_TARGET", target);
      vi.stubEnv("MAUTIC_FORM_ID_OPTIN", "");
      expect(readOptionalFormId("MAUTIC_FORM_ID_OPTIN")).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0])).toContain("MAUTIC_FORM_ID_OPTIN");
    });

    it("空入力: 記事の数だけ読んでも、警告は 1 回だけ", () => {
      vi.stubEnv("MAUTIC_FORM_ID_OPTIN", "");
      for (let article = 0; article < 3; article += 1)
        expect(readOptionalFormId("MAUTIC_FORM_ID_OPTIN")).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it.each(["0", "-1", "1.5", "abc"])("入力: %s は例外", (value) => {
      vi.stubEnv("MAUTIC_FORM_ID_OPTIN", value);
      expect(() => readOptionalFormId("MAUTIC_FORM_ID_OPTIN")).toThrow(
        "MAUTIC_FORM_ID_OPTIN は 1 以上の整数にしてください。",
      );
    });
  });
});

describe("readFormId", () => {
  describe("異常系", () => {
    it("空入力: 無料相談の ID は、配信用のビルドで未設定なら今までどおり例外", () => {
      vi.stubEnv("BUILD_TARGET", "production");
      vi.stubEnv("MAUTIC_FORM_ID_CONSULT", "");
      expect(() => readFormId("MAUTIC_FORM_ID_CONSULT")).toThrow(
        "MAUTIC_FORM_ID_CONSULT が未設定です",
      );
    });
  });
});
