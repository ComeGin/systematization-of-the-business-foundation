import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((url: string): never => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  }),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import HomePage from "@/app/(console)/page";

// 入力の無い転送だけのページなので正常系だけ
describe("/（入口のページ）", () => {
  describe("正常系", () => {
    it("音声 BI（/voice）へ転送する（2026-12-10 から入口は音声 BI）", () => {
      expect(() => HomePage()).toThrow("NEXT_REDIRECT /voice");
      expect(mocks.redirect).toHaveBeenCalledWith("/voice");
    });
  });
});
