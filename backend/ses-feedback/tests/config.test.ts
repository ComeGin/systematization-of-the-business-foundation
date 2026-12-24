import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";

const ENV = { MAUTIC_BASE_URL: "https://mkt.example.com/", MAUTIC_CLIENT_ID: "cid", MAUTIC_CLIENT_SECRET: "topsecret" };

// process.exit を例外にして、出した文を集める
function failing(env: NodeJS.ProcessEnv): string {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(process, "exit").mockImplementation((() => {
    throw new Error("exit");
  }) as never);
  expect(() => loadConfig(env)).toThrow("exit");
  return error.mock.calls.map((args) => args.join(" ")).join("\n");
}

describe("loadConfig", () => {
  describe("正常系", () => {
    it("末尾の / を除いて返す", () => {
      expect(loadConfig(ENV)).toEqual({ ...ENV, MAUTIC_BASE_URL: "https://mkt.example.com" });
    });

    it("入力: http の URL も受け付ける", () => {
      expect(loadConfig({ ...ENV, MAUTIC_BASE_URL: "http://127.0.0.1:8000" }).MAUTIC_BASE_URL).toBe("http://127.0.0.1:8000");
    });
  });

  describe("異常系", () => {
    it("入力: MAUTIC_BASE_URL が https でも http でもなければ失敗し、値を出さない", () => {
      for (const value of ["ftp://mkt.example.com", "mkt.example.com", "javascript:alert(1)"]) {
        const message = failing({ ...ENV, MAUTIC_BASE_URL: value });
        expect(message).toContain("MAUTIC_BASE_URL");
        expect(message).not.toContain(value);
        expect(message).not.toContain("topsecret");
        vi.restoreAllMocks();
      }
    });

    it("空入力: 何も無ければ 3 つの変数名を出して失敗する", () => {
      const message = failing({});
      for (const name of Object.keys(ENV)) expect(message).toContain(name);
    });
  });
});
