import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { afterFlight } from "@/modules/atelier/client";

// Tips の「見る」でカメラが飛ぶ間に、遅い端末の判定で描画が止まっても（飛ぶのが終わらなくても）、上限の時間で必ず移る（最終レビュー I-2）
describe("afterFlight", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("正常系", () => {
    it("飛ぶのが上限より早く終われば、そこで解決する", async () => {
      let done = false;
      const p = afterFlight(new Promise<void>((r) => setTimeout(r, 300)), 1_000).then(() => (done = true));
      await vi.advanceTimersByTimeAsync(299);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await p;
      expect(done).toBe(true);
    });
  });

  describe("異常系", () => {
    it("入力: 飛ぶのが終わらない（描画が止まった）ときは、上限の時間で解決する", async () => {
      let done = false;
      const p = afterFlight(new Promise<void>(() => {}), 1_000).then(() => (done = true));
      await vi.advanceTimersByTimeAsync(999);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await p;
      expect(done).toBe(true);
    });

    it("入力: 飛ぶのが失敗（reject）しても、投げずに解決する", async () => {
      await expect(afterFlight(Promise.reject(new Error("disposed")), 1_000)).resolves.toBeUndefined();
    });
  });
});
