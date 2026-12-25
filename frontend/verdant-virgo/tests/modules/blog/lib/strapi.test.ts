import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrapiBuildError, strapiDownload } from "@/modules/blog/lib/strapi";

// 配布ファイル・動画の取得（strapiDownload）のうち、2026-12-25 に変えた打ち切りの時間（上限の大きさに比例。下限 60 秒。
// 50 MB で 300 秒・20 MB で 120 秒）の単体テスト。fetch は外部なので差し替え、時刻は偽のタイマーで進める。

const MB = 1024 * 1024;
let fetchMock: ReturnType<typeof vi.fn>;

/** signal で打ち切られるまで終わらない fetch */
const hangUntilAbort = (_url: unknown, init: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
  });

beforeEach(() => {
  vi.stubEnv("STRAPI_URL", "http://127.0.0.1:1337");
  vi.stubEnv("STRAPI_API_TOKEN", "test-token");
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** 打ち切りまで待たせて、失敗の文と、最初の試行が打ち切られた時刻（ミリ秒）を返す */
async function timeoutOf(maxBytes: number): Promise<{ message: string; firstAbortMs: number }> {
  vi.useFakeTimers();
  const start = Date.now();
  let firstAbortMs = -1;
  fetchMock.mockImplementation((url: unknown, init: RequestInit) => {
    init.signal?.addEventListener("abort", () => {
      if (firstAbortMs < 0) firstAbortMs = Date.now() - start;
    });
    return hangUntilAbort(url, init);
  });
  const result = strapiDownload("http://127.0.0.1:1337/uploads/v.mp4", maxBytes, "動画「v.mp4」").catch((error: Error) => error);
  await vi.advanceTimersByTimeAsync(3 * 400_000);
  const error = await result;
  expect(error).toBeInstanceOf(StrapiBuildError);
  return { message: (error as Error).message, firstAbortMs };
}

describe("strapiDownload（打ち切りの時間）", () => {
  describe("正常系", () => {
    it("入力: Strapi のオリジンなら Bearer を付けて取得し、上限以下の本文を返す", async () => {
      fetchMock.mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
      const body = await strapiDownload("http://127.0.0.1:1337/uploads/v.mp4", 50 * MB, "動画「v.mp4」");
      expect([...body]).toEqual([1, 2, 3]);
      expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toEqual({ Authorization: "Bearer test-token" });
    });

    it("入力: S3 など別のオリジンにはトークンを付けない", async () => {
      fetchMock.mockResolvedValue(new Response(new Uint8Array([1]), { status: 200 }));
      await strapiDownload("https://bucket.s3.amazonaws.com/v.mp4", 50 * MB, "動画「v.mp4」");
      expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toEqual({});
    });
  });

  describe("異常系", () => {
    it("サーバ: 50 MB の上限では 300 秒で打ち切り、3 回試して失敗の文に 300 秒と出す", async () => {
      const { message, firstAbortMs } = await timeoutOf(50 * MB);
      expect(firstAbortMs).toBe(300_000);
      expect(message).toMatch(/動画「v.mp4」 の取得が 300 秒以内に終わりませんでした/);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("サーバ: 20 MB の上限では 120 秒、小さい上限でも下限の 60 秒", async () => {
      expect((await timeoutOf(20 * MB)).firstAbortMs).toBe(120_000);
      fetchMock.mockReset();
      expect((await timeoutOf(1 * MB)).message).toMatch(/60 秒以内/);
    });

    it("サーバ: Content-Length が上限を超えると、本文を読まずに StrapiBuildError（再試行しない）", async () => {
      fetchMock.mockResolvedValue(new Response("x", { status: 200, headers: { "content-length": String(51 * MB) } }));
      await expect(strapiDownload("http://127.0.0.1:1337/uploads/v.mp4", 50 * MB, "動画「v.mp4」")).rejects.toThrow(/上限（50 MB）を超えています/);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("サーバ: 404 は StrapiBuildError（再試行しない）", async () => {
      fetchMock.mockResolvedValue(new Response("", { status: 404 }));
      await expect(strapiDownload("http://127.0.0.1:1337/uploads/v.mp4", 50 * MB, "動画「v.mp4」")).rejects.toThrow(/取得できませんでした（404）/);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("空入力: STRAPI_URL が無ければ StrapiBuildError", async () => {
      vi.stubEnv("STRAPI_URL", "");
      await expect(strapiDownload("http://127.0.0.1:1337/uploads/v.mp4", 50 * MB, "動画")).rejects.toThrow(/STRAPI_URL が未設定/);
    });
  });
});
