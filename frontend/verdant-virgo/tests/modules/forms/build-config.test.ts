import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ビルド時に読むフォームの ID。無料相談は配信用のビルドで必須（CV が黙って失われるのを防ぐ）。

let readFormId: typeof import("@/modules/forms/lib/build-config").readFormId;

beforeEach(async () => {
  ({ readFormId } = await import("@/modules/forms/lib/build-config"));
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("readFormId", () => {
  describe("正常系", () => {
    it("入力: 正の整数ならその数を返す（前後の空白は除く）", () => {
      vi.stubEnv("MAUTIC_FORM_ID_CONSULT", " 12 ");
      expect(readFormId("MAUTIC_FORM_ID_CONSULT")).toBe(12);
    });
  });

  describe("異常系", () => {
    it("空入力: 無料相談の ID は、配信用のビルドで未設定なら今までどおり例外", () => {
      vi.stubEnv("BUILD_TARGET", "production");
      vi.stubEnv("MAUTIC_FORM_ID_CONSULT", "");
      expect(() => readFormId("MAUTIC_FORM_ID_CONSULT")).toThrow(
        "MAUTIC_FORM_ID_CONSULT が未設定です",
      );
    });

    it.each(["0", "-1", "1.5", "abc"])("入力: %s は例外", (value) => {
      vi.stubEnv("MAUTIC_FORM_ID_CONSULT", value);
      expect(() => readFormId("MAUTIC_FORM_ID_CONSULT")).toThrow(
        "MAUTIC_FORM_ID_CONSULT は 1 以上の整数にしてください。",
      );
    });
  });
});
