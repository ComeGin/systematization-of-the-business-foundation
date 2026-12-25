// Gemini API の Lyria（キャンペーンの動画の BGM の生成。builtin campaign-video-render が使う。2026-12-25）。
// - interactions API（`client.interactions.create`）に、指示の文（英語の 1 段落。instrumental）を渡し、MP3 を 1 本受け取る。
//   apiVersion は v1beta、出力は `interaction.output_audio.data`（base64）。2026-12-25 に Gemini API のドキュメントで確認。
//   mime_type は audio/mp3（SDK 3.11.1 の型の候補と同じ）。audio/mpeg は本番の Gemini API で HTTP 400 になることを 2026-12-25 に確認した
//   （受け付ける値は audio/mp3・audio/ogg_opus・audio/l16・audio/wav・audio/alaw・audio/mulaw）。出力が MP3 かは先頭のバイトで確かめる。
// - 再試行はしない（retries: none）。生成は 1 回ごとに課金されるため、失敗は分類して返し、人が手動の実行でやり直す。
// - 1 回のタイムアウトは 300 秒。builtin 全体の打ち切りは signal が受け持つ（先に来た方で止まる）。
// - API キーとエラーの本文はログにも結果にも出さない（本文にキーの一部やプロンプトが入りうる）。分類と HTTP ステータスだけを残す。
import { GoogleGenAI } from "@google/genai";
import { IntegrationError } from "./http.js";

/** 1 回の生成のタイムアウト（Lyria は 1〜2 分の曲で数十秒〜数分かかる） */
export const MUSIC_TIMEOUT_MS = 300_000;
/** 指示の文の上限（bgm.prompt.md。英語の 1 段落を想定） */
export const MAX_MUSIC_PROMPT_CHARS = 4000;
/** 受け取る MP3 の上限（90 秒の 320 kbps でも約 3.6 MB。想定外に大きいものは捨てる） */
export const MAX_MUSIC_BYTES = 20 * 1024 * 1024;

const MUSIC_MIME_TYPE = "audio/mp3";

export function createGeminiClient(apiKey: string): GoogleGenAI {
  // 環境変数（GOOGLE_API_KEY・GOOGLE_GENAI_API_VERSION など）に左右されないよう、キーと版をここで決める
  return new GoogleGenAI({ apiKey, httpOptions: { apiVersion: "v1beta", timeout: MUSIC_TIMEOUT_MS } });
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** SDK のエラーを分類する。interactions API のエラーは `status`（HTTP）を持つ。通信・時間切れはクラスの名前で見分ける */
export function classifyMusicError(error: unknown): IntegrationError {
  const name = error instanceof Error ? error.name : "";
  if (name === "AbortError" || name === "RequestAbortedError" || name === "RequestTimeoutError" || name === "ContinuationInterruptedError") {
    return new IntegrationError("timeout", "Gemini の音楽生成が打ち切られた（タイムアウトか停止要求）");
  }
  if (name === "ConnectionError" || name === "APIConnectionError") {
    return new IntegrationError("unreachable", "Gemini に接続できなかった");
  }
  const status = isRecord(error) && typeof error.status === "number" ? error.status : null;
  if (status === 401) return new IntegrationError("auth_failed", "Gemini の音楽生成: auth_failed (HTTP 401)");
  // キーが無効・API が有効になっていないときも 403 か 400 で返る
  if (status === 403) return new IntegrationError("permission_denied", "Gemini の音楽生成: permission_denied (HTTP 403)");
  if (status === 429) return new IntegrationError("rate_limited", "Gemini の音楽生成: rate_limited (HTTP 429)");
  if (status !== null && status >= 500) return new IntegrationError("unreachable", `Gemini の音楽生成: unreachable (HTTP ${status})`);
  // 安全性の審査で断られた・指示の形が違うときは 400。指示を変えない限り同じなので invalid_response
  if (status !== null) return new IntegrationError("invalid_response", `Gemini の音楽生成: invalid_response (HTTP ${status})`);
  return new IntegrationError("invalid_response", "Gemini の音楽生成: 想定外のエラー");
}

/** MP3 の先頭か（ID3 のタグ、または MPEG の音声のフレームの同期語 0xFFE） */
export function looksLikeMp3(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return true; // "ID3"
  return bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0;
}

/**
 * BGM を 1 本生成して MP3 のバイト列を返す。
 * 失敗は IntegrationError（failureClass 付き）。応答に音声が無い・base64 でない・MP3 でない・大きすぎるときは invalid_response。
 */
export async function generateMusic(client: GoogleGenAI, prompt: string, model: string, signal: AbortSignal): Promise<Uint8Array> {
  const text = prompt.trim();
  if (text === "") throw new IntegrationError("invalid_response", "BGM の指示が空");
  if (text.length > MAX_MUSIC_PROMPT_CHARS) throw new IntegrationError("invalid_response", `BGM の指示が ${MAX_MUSIC_PROMPT_CHARS} 文字を超えている`);
  let data: string | undefined;
  try {
    const interaction = await client.interactions.create(
      { model, input: text, response_format: { type: "audio", mime_type: MUSIC_MIME_TYPE } },
      { timeout_ms: MUSIC_TIMEOUT_MS, retries: { strategy: "none" }, signal },
    );
    data = interaction.output_audio?.data;
  } catch (error) {
    throw classifyMusicError(error);
  }
  if (!data) throw new IntegrationError("invalid_response", "Gemini の応答に音声（output_audio.data）が無い");
  const bytes = new Uint8Array(Buffer.from(data, "base64"));
  if (bytes.length === 0) throw new IntegrationError("invalid_response", "Gemini の応答の音声が空");
  if (bytes.length > MAX_MUSIC_BYTES) throw new IntegrationError("invalid_response", "Gemini の応答の音声が大きすぎる");
  if (!looksLikeMp3(bytes)) throw new IntegrationError("invalid_response", "Gemini の応答の音声が MP3 でない");
  return bytes;
}
