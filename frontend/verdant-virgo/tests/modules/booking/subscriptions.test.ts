import { beforeEach, describe, expect, it, vi } from "vitest";

// Cal.com の名前空間の購読（cal("on")）を、同じ文書の中で 1 回だけにする（2026-12-17 のレビューの指摘 2）。
// ClientRouter のもとでは文書が残るので、完了画面 → 他のページ → 完了画面と移ると、予約枠の island が 2 回マウントされる。
// Cal の購読は名前空間に足すだけで外せないので、購読は 1 回にして、届いた通知をいまマウントしている予約枠へ渡す。
// Cal の API は偽物（呼ばれた引数を覚え、通知を手で送れる）にする。

type Handler = { action: string; callback: (event: unknown) => void };

function fakeCal() {
  const handlers: Handler[] = [];
  const cal = vi.fn((command: unknown, options: unknown) => {
    if (command === "on") handlers.push(options as Handler);
  });
  const emit = (type: string) => {
    for (const h of handlers)
      if (h.action === "*" || h.action === type)
        h.callback(new CustomEvent(type, { detail: { type } }));
  };
  return { cal, handlers, emit };
}

const listeners = () => ({ onAny: vi.fn(), onBooked: vi.fn() });

let listenCal: typeof import("@/modules/booking/lib/subscriptions").listenCal;

beforeEach(async () => {
  // 購読の印はモジュールに持つので、テストごとに読み直す
  vi.resetModules();
  ({ listenCal } = await import("@/modules/booking/lib/subscriptions"));
});

describe("listenCal", () => {
  describe("正常系", () => {
    it("2 回マウントしても、購読（cal の on）は通知の種類ごとに 1 つだけ", () => {
      const { cal, handlers } = fakeCal();
      const stop = listenCal(cal, listeners());
      stop();
      listenCal(cal, listeners());
      expect(handlers.map((h) => h.action).sort()).toEqual([
        "*",
        "bookingSuccessfulV2",
      ]);
    });

    it("予約の完了は、いまマウントしている予約枠にだけ 1 回渡す（前のマウントには渡さない）", () => {
      const { cal, emit } = fakeCal();
      const first = listeners();
      const stop = listenCal(cal, first);
      stop();
      const second = listeners();
      listenCal(cal, second);
      emit("bookingSuccessfulV2");
      expect(first.onBooked).not.toHaveBeenCalled();
      expect(second.onBooked).toHaveBeenCalledTimes(1);
      expect(second.onAny).toHaveBeenCalledTimes(1);
    });
  });

  describe("異常系", () => {
    it("入力: アンマウントの後に届いた通知は、どの予約枠にも渡さない", () => {
      const { cal, emit } = fakeCal();
      const mounted = listeners();
      const stop = listenCal(cal, mounted);
      stop();
      emit("bookingSuccessfulV2");
      expect(mounted.onBooked).not.toHaveBeenCalled();
      expect(mounted.onAny).not.toHaveBeenCalled();
    });

    it("入力: 前のマウントの後始末が後から来ても、いまの予約枠の受け取りを外さない", () => {
      const { cal, emit } = fakeCal();
      const stopFirst = listenCal(cal, listeners());
      const second = listeners();
      listenCal(cal, second);
      stopFirst();
      emit("bookingSuccessfulV2");
      expect(second.onBooked).toHaveBeenCalledTimes(1);
    });
  });
});
