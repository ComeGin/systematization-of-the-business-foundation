// 選べる実行モデルの一覧（2026-11-12）。Anthropic の Models API と OpenAI の models.list、Gemini API の models.list（2026-12-27）から読む。
// - 画面を開くたびに外へ出ないよう、プロセス内で 10 分だけ覚える（失敗は覚えない。次に開いたときにもう一度読む）
// - API キーとエラーの本文は画面にもログにも出さない（401 の本文にキーの一部が入りうる）。HTTP ステータスと分類だけ
// - OpenAI は一覧を 1 回だけ読んで覚え、用途ごとに id の形で絞る（2026-12-10）:
//     image … アイキャッチ画像（gpt-image・dall-e）
//     live  … 音声 BI の GPT-Live の声のモデル（gpt-live）
//     text  … 音声 BI の裏の Responses と、画面・カメラの読み取り（gpt-・o 系の文章のモデル。音声・画像・埋め込みなどの専用のモデルは除く）
// 出典: Anthropic「List Models」GET /v1/models（x-api-key・anthropic-version: 2023-06-01。data[].id・display_name・created_at、
//       has_more と last_id で次のページ。limit は 1〜1000）、OpenAI「List models」GET /v1/models（data[].id・created）、
//       Gemini API「Listing models」GET https://generativelanguage.googleapis.com/v1beta/models（models[].name は models/<id>・displayName、
//       nextPageToken で次のページ。pageSize は 1000 まで）。キーは x-goog-api-key のヘッダーで渡す（URL の ?key= はログに残りうるので使わない）。
//       Lyria 4（lyria-4）は v1beta だけで使えるので、一覧も v1beta で読む。2026-12-27 に Gemini API のドキュメントで確認
import OpenAI from "openai";
import type { AvailableModels } from "../contract.js";

const CACHE_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 15_000;
const ANTHROPIC_MODELS_URL = "https://api.anthropic.com/v1/models";
const ANTHROPIC_VERSION = "2023-06-01";
/** 画像の生成に使えるモデルの id の形（OpenAI。2026-11 時点で gpt-image 系。旧い dall-e も残す） */
const OPENAI_IMAGE_MODEL = /^(gpt-image|chatgpt-image|dall-e)/;
/** GPT-Live の声のモデルの id の形（2026-12 時点で gpt-live-1。LiveKit の openai プラグインの DEFAULT_MODEL） */
const OPENAI_LIVE_MODEL = /^gpt-live/;
/** 文章のモデルの id の形（Responses で使い、画像の入力を読めるもの） */
const OPENAI_TEXT_MODEL = /^(gpt-|chatgpt-|o\d)/;
/** 文章のモデルの形でも、文章の応答には使わない専用のモデル（音声・画像・埋め込み・検閲・旧い補完） */
const OPENAI_NOT_TEXT_MODEL = /(image|audio|realtime|live|tts|transcribe|whisper|embedding|moderation|search|dall-e|davinci|babbage|instruct|sora)/;

/** OpenAI の用途（一覧の絞り方） */
export type OpenAiModelUse = "image" | "live" | "text";

const OPENAI_FILTERS: Record<OpenAiModelUse, { accept: (id: string) => boolean; empty: string }> = {
  image: {
    accept: (id) => OPENAI_IMAGE_MODEL.test(id),
    empty: "OpenAI の models.list に画像のモデルが無かった（キーのプロジェクトで画像のモデルが許可されているかを確かめる）",
  },
  live: {
    accept: (id) => OPENAI_LIVE_MODEL.test(id),
    empty: "OpenAI の models.list に GPT-Live のモデルが無かった（キーのプロジェクトで GPT-Live が許可されているかを確かめる）",
  },
  text: {
    accept: (id) => OPENAI_TEXT_MODEL.test(id) && !OPENAI_NOT_TEXT_MODEL.test(id),
    empty: "OpenAI の models.list に文章のモデルが無かった",
  },
};

/** 音楽のモデルの id の形（Gemini API の Lyria。2026-12 時点で lyria-4・lyria-3.5・lyria-3-pro-preview・lyria-3-clip-preview） */
const GEMINI_MUSIC_MODEL = /^lyria-/;
/** Lyria でも、interactions API の 1 回の生成に使わないもの（リアルタイムの音楽は Live API の別の仕組み） */
const GEMINI_NOT_MUSIC_MODEL = /realtime/;
const GEMINI_MODELS_URL = "https://generativelanguage.googleapis.com/v1beta/models";

type Provider = "anthropic" | "openai" | "gemini";
const cache = new Map<Provider, { at: number; value: AvailableModels }>();

function cached(provider: Provider): AvailableModels | null {
  const hit = cache.get(provider);
  return hit && Date.now() - hit.at < CACHE_MS ? hit.value : null;
}

function remember(provider: Provider, value: AvailableModels): AvailableModels {
  if (value.ok) cache.set(provider, { at: Date.now(), value });
  return value;
}

const unavailable = (reason: string): AvailableModels => ({ ok: false, reason, models: [] });

/** Anthropic の、今の API キーで使えるモデル（新しい順。API の返す順のまま） */
export async function listAnthropicModels(apiKey: string | null): Promise<AvailableModels> {
  if (!apiKey) return unavailable("ANTHROPIC_API_KEY が無い");
  const hit = cached("anthropic");
  if (hit) return hit;
  const models: AvailableModels["models"] = [];
  let after: string | null = null;
  try {
    // 念のためページの数に上限を置く（1 ページ 1000 件なので、通常は 1 回で終わる）
    for (let page = 0; page < 5; page++) {
      const url = new URL(ANTHROPIC_MODELS_URL);
      url.searchParams.set("limit", "1000");
      if (after) url.searchParams.set("after_id", after);
      const response = await fetch(url, {
        headers: { "x-api-key": apiKey, "anthropic-version": ANTHROPIC_VERSION },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) return unavailable(`Anthropic の Models API が HTTP ${response.status} を返した`);
      const body = (await response.json()) as { data?: { id?: unknown; display_name?: unknown; created_at?: unknown }[]; has_more?: boolean; last_id?: string | null };
      for (const entry of body.data ?? []) {
        if (typeof entry.id !== "string") continue;
        models.push({
          id: entry.id,
          displayName: typeof entry.display_name === "string" ? entry.display_name : entry.id,
          createdAt: typeof entry.created_at === "string" ? entry.created_at : null,
        });
      }
      if (!body.has_more || !body.last_id) break;
      after = body.last_id;
    }
  } catch (error) {
    return unavailable(error instanceof Error && error.name === "TimeoutError" ? "Anthropic の Models API が時間内に応答しなかった" : "Anthropic の Models API に接続できなかった");
  }
  if (models.length === 0) return unavailable("Anthropic の Models API が 1 件も返さなかった");
  return remember("anthropic", { ok: true, reason: null, models });
}

/** 読みに行っている途中の OpenAI の一覧（画面を開いたときに用途ごとの 3 本が重なっても、外へは 1 回だけ出る） */
let openAiInFlight: Promise<AvailableModels> | null = null;

/** OpenAI の、今の API キーで使えるモデルのすべて（新しい順。用途で絞る前の一覧を覚える） */
async function listOpenAiAll(apiKey: string): Promise<AvailableModels> {
  const hit = cached("openai");
  if (hit) return hit;
  openAiInFlight ??= fetchOpenAiAll(apiKey).finally(() => {
    openAiInFlight = null;
  });
  return openAiInFlight;
}

async function fetchOpenAiAll(apiKey: string): Promise<AvailableModels> {
  const client = new OpenAI({ apiKey, maxRetries: 0, timeout: TIMEOUT_MS });
  const found: { id: string; created: number }[] = [];
  try {
    for await (const model of client.models.list()) found.push({ id: model.id, created: model.created });
  } catch (error) {
    if (error instanceof OpenAI.APIError && error.status) return unavailable(`OpenAI の models.list が HTTP ${error.status} を返した`);
    return unavailable("OpenAI の models.list に接続できなかった");
  }
  if (found.length === 0) return unavailable("OpenAI の models.list が 1 件も返さなかった");
  found.sort((a, b) => b.created - a.created || a.id.localeCompare(b.id));
  return remember("openai", {
    ok: true,
    reason: null,
    models: found.map((m) => ({ id: m.id, displayName: m.id, createdAt: new Date(m.created * 1000).toISOString() })),
  });
}

/** OpenAI の、今の API キーで使えるモデルのうち、用途に合うもの（新しい順） */
export async function listOpenAiModels(apiKey: string | null, use: OpenAiModelUse): Promise<AvailableModels> {
  if (!apiKey) return unavailable("OPENAI_API_KEY が無い");
  const all = await listOpenAiAll(apiKey);
  if (!all.ok) return all;
  const filter = OPENAI_FILTERS[use];
  const models = all.models.filter((m) => filter.accept(m.id));
  return models.length === 0 ? unavailable(filter.empty) : { ok: true, reason: null, models };
}

/** OpenAI の、今の API キーで使える画像のモデル（新しい順） */
export function listOpenAiImageModels(apiKey: string | null): Promise<AvailableModels> {
  return listOpenAiModels(apiKey, "image");
}

/**
 * Gemini API の、今の API キーで使える音楽のモデル（キャンペーンの動画の BGM。2026-12-27）。
 * 一覧に作成日は無いので、id の新しい版が先に来るように並べる（lyria-4 → lyria-3.5 → lyria-3-…）
 */
export async function listGeminiMusicModels(apiKey: string | null): Promise<AvailableModels> {
  if (!apiKey) return unavailable("GEMINI_API_KEY が無い");
  const hit = cached("gemini");
  if (hit) return hit;
  const models: AvailableModels["models"] = [];
  let pageToken: string | null = null;
  try {
    for (let page = 0; page < 5; page++) {
      const url = new URL(GEMINI_MODELS_URL);
      url.searchParams.set("pageSize", "1000");
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const response = await fetch(url, { headers: { "x-goog-api-key": apiKey }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) return unavailable(`Gemini API の models.list が HTTP ${response.status} を返した`);
      const body = (await response.json()) as { models?: { name?: unknown; displayName?: unknown }[]; nextPageToken?: unknown };
      for (const entry of body.models ?? []) {
        if (typeof entry.name !== "string") continue;
        const id = entry.name.replace(/^models\//, "");
        if (!GEMINI_MUSIC_MODEL.test(id) || GEMINI_NOT_MUSIC_MODEL.test(id)) continue;
        models.push({ id, displayName: typeof entry.displayName === "string" && entry.displayName ? entry.displayName : id, createdAt: null });
      }
      if (typeof body.nextPageToken !== "string" || body.nextPageToken === "") break;
      pageToken = body.nextPageToken;
    }
  } catch (error) {
    return unavailable(error instanceof Error && error.name === "TimeoutError" ? "Gemini API の models.list が時間内に応答しなかった" : "Gemini API の models.list に接続できなかった");
  }
  if (models.length === 0) return unavailable("Gemini API の models.list に音楽のモデル（lyria-）が無かった（キーのプロジェクトで Lyria が使えるかを確かめる）");
  models.sort((a, b) => b.id.localeCompare(a.id, "en", { numeric: true }));
  return remember("gemini", { ok: true, reason: null, models });
}

/** テスト・キーの入れ替えのあとに、覚えた一覧を捨てる */
export function clearAvailableModelsCache(): void {
  cache.clear();
}
