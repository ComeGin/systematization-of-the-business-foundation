// Gemini の Lyria（キャンペーンの動画の BGM）の単体テスト。@google/genai は差し替え、実ネットワークに繋がない。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IntegrationError } from "../../src/integrations/http.js";

const genai = vi.hoisted(() => ({
  constructed: [] as unknown[],
  create: vi.fn(),
}));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    interactions = { create: genai.create };
    constructor(options: unknown) {
      genai.constructed.push(options);
    }
  },
}));

const {
  MAX_MUSIC_BYTES,
  MAX_MUSIC_PROMPT_CHARS,
  MUSIC_TIMEOUT_MS,
  classifyMusicError,
  createGeminiClient,
  generateMusic,
  looksLikeMp3,
} = await import("../../src/integrations/gemini-music.js");

const KEY = "AIzaSyTEST-SECRET-KEY-0123456789";
const ID3 = Uint8Array.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00]);
const FRAME = Uint8Array.from([0xff, 0xfb, 0x90, 0x64, 0x00, 0x00]);
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

beforeEach(() => {
  genai.constructed.length = 0;
  genai.create.mockReset();
});

const signal = () => new AbortController().signal;

describe("createGeminiClient", () => {
  describe("正常系", () => {
    it("入力: キーと v1beta・300 秒のタイムアウトで作る（環境変数に左右されない）", () => {
      createGeminiClient(KEY);
      expect(genai.constructed).toEqual([{ apiKey: KEY, httpOptions: { apiVersion: "v1beta", timeout: MUSIC_TIMEOUT_MS } }]);
      expect(MUSIC_TIMEOUT_MS).toBe(300_000);
    });
  });
});

describe("looksLikeMp3", () => {
  describe("正常系", () => {
    it("入力: ID3 のタグで始まれば MP3", () => {
      expect(looksLikeMp3(ID3)).toBe(true);
    });

    it("入力: MPEG のフレームの同期語（0xFFE）で始まれば MP3", () => {
      expect(looksLikeMp3(FRAME)).toBe(true);
      expect(looksLikeMp3(Uint8Array.from([0xff, 0xe3, 0x00, 0x00]))).toBe(true);
    });
  });

  describe("異常系", () => {
    it("空入力: 空・4 バイト未満は MP3 でない", () => {
      expect(looksLikeMp3(new Uint8Array())).toBe(false);
      expect(looksLikeMp3(Uint8Array.from([0x49, 0x44, 0x33]))).toBe(false);
    });

    it("入力: WAV（RIFF）・Ogg・同期語の欠けた 0xFF は MP3 でない", () => {
      expect(looksLikeMp3(new TextEncoder().encode("RIFF....WAVE"))).toBe(false);
      expect(looksLikeMp3(new TextEncoder().encode("OggS\0\0\0\0"))).toBe(false);
      expect(looksLikeMp3(Uint8Array.from([0xff, 0x1f, 0x00, 0x00]))).toBe(false);
    });
  });
});

describe("classifyMusicError", () => {
  describe("異常系", () => {
    it.each([
      ["AbortError", "timeout"],
      ["RequestAbortedError", "timeout"],
      ["RequestTimeoutError", "timeout"],
      ["ContinuationInterruptedError", "timeout"],
      ["ConnectionError", "unreachable"],
      ["APIConnectionError", "unreachable"],
    ])("サーバ: %s は %s", (name, failureClass) => {
      const error = Object.assign(new Error("boom"), { name });
      expect(classifyMusicError(error).failureClass).toBe(failureClass);
    });

    it.each([
      [401, "auth_failed"],
      [403, "permission_denied"],
      [429, "rate_limited"],
      [500, "unreachable"],
      [503, "unreachable"],
      [400, "invalid_response"],
      [404, "invalid_response"],
    ])("サーバ: HTTP %s は %s", (status, failureClass) => {
      const error = classifyMusicError(Object.assign(new Error("x"), { status }));
      expect(error).toBeInstanceOf(IntegrationError);
      expect(error.failureClass).toBe(failureClass);
      expect(error.message).toContain(`HTTP ${status}`);
    });

    it("サーバ: 想定外のもの（文字列・status の無い Error）は invalid_response", () => {
      expect(classifyMusicError("x").failureClass).toBe("invalid_response");
      expect(classifyMusicError(new Error("y")).failureClass).toBe("invalid_response");
    });

    it("サーバ: エラーの本文（キーやプロンプトが入りうる）は文言に写さない", () => {
      const error = classifyMusicError(Object.assign(new Error(`bad key ${KEY} prompt=secret-prompt`), { status: 400 }));
      expect(error.message).not.toContain(KEY);
      expect(error.message).not.toContain("secret-prompt");
    });
  });
});

describe("generateMusic", () => {
  const client = () => createGeminiClient(KEY);

  describe("正常系", () => {
    it("入力: モデル・前後を落とした指示・audio/mp3 で 1 回だけ呼び（再試行なし・300 秒・signal を渡す）、MP3 のバイト列を返す", async () => {
      genai.create.mockResolvedValueOnce({ output_audio: { data: b64(ID3) } });
      const s = signal();
      const bytes = await generateMusic(client(), "  calm piano, instrumental  ", "lyria-4", s);
      expect(Array.from(bytes)).toEqual(Array.from(ID3));
      expect(genai.create).toHaveBeenCalledTimes(1);
      expect(genai.create).toHaveBeenCalledWith(
        { model: "lyria-4", input: "calm piano, instrumental", response_format: { type: "audio", mime_type: "audio/mp3" } },
        { timeout_ms: MUSIC_TIMEOUT_MS, retries: { strategy: "none" }, signal: s },
      );
    });

    it("入力: audio/mpeg（本番で HTTP 400 になる値）は使わない", async () => {
      genai.create.mockResolvedValueOnce({ output_audio: { data: b64(FRAME) } });
      await generateMusic(client(), "x", "lyria-4", signal());
      expect(JSON.stringify(genai.create.mock.calls[0])).not.toContain("audio/mpeg");
    });

    it("入力: 指示がちょうど上限の文字数なら呼ぶ", async () => {
      genai.create.mockResolvedValueOnce({ output_audio: { data: b64(ID3) } });
      await expect(generateMusic(client(), "a".repeat(MAX_MUSIC_PROMPT_CHARS), "lyria-4", signal())).resolves.toBeInstanceOf(Uint8Array);
    });
  });

  describe("異常系", () => {
    it.each(["", "   \n\t"])("空入力: 指示が空（%j）なら呼ばずに invalid_response", async (prompt) => {
      await expect(generateMusic(client(), prompt, "lyria-4", signal())).rejects.toMatchObject({ failureClass: "invalid_response" });
      expect(genai.create).not.toHaveBeenCalled();
    });

    it("入力: 指示が上限を超えたら呼ばずに invalid_response", async () => {
      await expect(generateMusic(client(), "a".repeat(MAX_MUSIC_PROMPT_CHARS + 1), "lyria-4", signal())).rejects.toMatchObject({
        failureClass: "invalid_response",
      });
      expect(genai.create).not.toHaveBeenCalled();
    });

    it.each([
      ["output_audio が無い", {}],
      ["data が空文字", { output_audio: { data: "" } }],
      ["base64 を復号すると空", { output_audio: { data: "!!!!" } }],
      ["MP3 でない（WAV）", { output_audio: { data: b64(new TextEncoder().encode("RIFF1234WAVEfmt ")) } }],
    ])("サーバ: 応答が %s なら invalid_response", async (_label, response) => {
      genai.create.mockResolvedValueOnce(response);
      await expect(generateMusic(client(), "x", "lyria-4", signal())).rejects.toMatchObject({ failureClass: "invalid_response" });
    });

    it("サーバ: 音声が 20 MB を超えたら invalid_response（捨てる）", async () => {
      const big = new Uint8Array(MAX_MUSIC_BYTES + 1);
      big.set(ID3);
      genai.create.mockResolvedValueOnce({ output_audio: { data: b64(big) } });
      await expect(generateMusic(client(), "x", "lyria-4", signal())).rejects.toThrow("大きすぎる");
      expect(MAX_MUSIC_BYTES).toBe(20 * 1024 * 1024);
    });

    it.each([
      [{ status: 401 }, "auth_failed"],
      [{ status: 403 }, "permission_denied"],
      [{ status: 429 }, "rate_limited"],
      [{ status: 502 }, "unreachable"],
      [{ name: "RequestTimeoutError" }, "timeout"],
      [{ name: "APIConnectionError" }, "unreachable"],
    ])("サーバ: SDK の例外 %j は分類した IntegrationError（再試行しない・キーを文言に出さない）", async (shape, failureClass) => {
      genai.create.mockRejectedValueOnce(Object.assign(new Error(`failed with ${KEY}`), shape));
      const error = await generateMusic(client(), "x", "lyria-4", signal()).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(IntegrationError);
      expect((error as IntegrationError).failureClass).toBe(failureClass);
      expect((error as Error).message).not.toContain(KEY);
      expect(genai.create).toHaveBeenCalledTimes(1);
    });
  });
});
