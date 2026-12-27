// Strapi の Content API をビルド時に読む（I-09。DD-05 の 1 節）。strapi-mcp は使わない（1.1）。
// - 接続先は STRAPI_URL、認証は読み取り専用の API トークン STRAPI_API_TOKEN（どちらも PUBLIC_ を付けない）。
// - 1 リクエスト 20 秒。リトライは「届かない」2 回・「タイムアウト」1 回。それでも失敗したらビルドを失敗させる（1.2）。
// - 応答の形が想定と違えば、黙って進めずに例外にする（部分的に欠けたサイトを公開しない）。
// この層はサーバー（ビルド・dev サーバー）でだけ動く。ブラウザのコードから import しない。

const REQUEST_TIMEOUT_MS = 20_000;
const RETRIES = { unreachable: 2, timeout: 1 } as const;

export class StrapiBuildError extends Error {
  constructor(message: string) {
    super(`[blog] ${message}`);
    this.name = "StrapiBuildError";
  }
}

export function strapiOrigin(): string {
  const url = import.meta.env.STRAPI_URL?.trim();
  if (!url) {
    throw new StrapiBuildError(
      "STRAPI_URL が未設定です。環境変数ファイルに STRAPI_URL（開発は http://localhost:1337）を設定してください。",
    );
  }
  return new URL(url).origin;
}

function apiToken(): string {
  const token = import.meta.env.STRAPI_API_TOKEN?.trim();
  if (!token) {
    throw new StrapiBuildError(
      "STRAPI_API_TOKEN が未設定です。Strapi の管理画面（Settings > API Tokens）で読み取り専用のトークンを発行し、環境変数ファイルに設定してください。",
    );
  }
  return token;
}

async function fetchOnce(url: string, token: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GET /api/<path>。JSON の本文を返す。
 * permissionHint は 401・403 の文に出す「必要な権限」（省略時は記事とカテゴリ）。
 */
export async function strapiGet<T>(pathAndQuery: string, options?: { permissionHint?: string }): Promise<T> {
  const origin = strapiOrigin();
  const token = apiToken();
  const url = `${origin}/api/${pathAndQuery}`;
  const attempts = { unreachable: 0, timeout: 0 };
  for (;;) {
    let response: Response;
    try {
      response = await fetchOnce(url, token);
    } catch (error) {
      const kind =
        error instanceof Error && error.name === "AbortError"
          ? "timeout"
          : "unreachable";
      if (attempts[kind] < RETRIES[kind]) {
        attempts[kind] += 1;
        continue;
      }
      throw new StrapiBuildError(
        kind === "timeout"
          ? `Strapi が ${REQUEST_TIMEOUT_MS / 1000} 秒以内に応答しませんでした（${origin}）。`
          : `Strapi に接続できませんでした（${origin}）。Strapi が起動しているかを確かめてください。`,
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new StrapiBuildError(
        `Strapi が ${response.status} を返しました。STRAPI_API_TOKEN が正しいか、${options?.permissionHint ?? "article・category の find / findOne"} の権限があるかを確かめてください。`,
      );
    }
    if (!response.ok) {
      // Strapi のエラーの名前と文言（秘密値を含まない）を添えて、原因を追えるようにする
      const detail = await response
        .json()
        .then((data: { error?: { name?: string; message?: string } }) =>
          [data.error?.name, data.error?.message].filter(Boolean).join(": "),
        )
        .catch(() => "");
      throw new StrapiBuildError(
        `Strapi が ${response.status} を返しました（${origin}/api/${pathAndQuery.split("?")[0]}${detail ? `。${detail}` : ""}）。`,
      );
    }
    return (await response.json()) as T;
  }
}

/** 取得の打ち切りの下限と、上限の 1 MB あたりの時間（50 MB で 300 秒・20 MB で 120 秒。2026-12-25 のレビューの 15） */
const DOWNLOAD_TIMEOUT_MIN_MS = 60_000;
const DOWNLOAD_TIMEOUT_PER_MB_MS = 6_000;
const DOWNLOAD_RETRIES = 2;

/** 取得の打ち切り（上限のバイト数に比例。下限 60 秒） */
function downloadTimeoutMs(maxBytes: number): number {
  return Math.max(DOWNLOAD_TIMEOUT_MIN_MS, Math.ceil((maxBytes / 1024 / 1024) * DOWNLOAD_TIMEOUT_PER_MB_MS));
}

/**
 * メディアのファイルをバイト列で取得する（配布ファイル。DD-05 の 1.5.3）。
 * Strapi のオリジンのときだけ読み取りのトークンを付ける（本番の S3 の署名付き URL に Authorization を付けると拒否されるため）。
 * maxBytes を超えたら StrapiBuildError（Content-Length で先に止め、本文でも確かめる）。
 */
export async function strapiDownload(url: string, maxBytes: number, what: string): Promise<Uint8Array<ArrayBuffer>> {
  const target = new URL(url);
  const headers: Record<string, string> = {};
  if (target.origin === strapiOrigin()) headers.Authorization = `Bearer ${apiToken()}`;
  const timeoutMs = downloadTimeoutMs(maxBytes);
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(target, { headers, signal: controller.signal });
      if (!response.ok) {
        throw new StrapiBuildError(`${what} を取得できませんでした（${response.status}）。`);
      }
      const declared = Number(response.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > maxBytes) {
        throw new StrapiBuildError(`${what} が上限（${Math.floor(maxBytes / 1024 / 1024)} MB）を超えています。`);
      }
      const body = new Uint8Array(await response.arrayBuffer());
      if (body.length > maxBytes) {
        throw new StrapiBuildError(`${what} が上限（${Math.floor(maxBytes / 1024 / 1024)} MB）を超えています。`);
      }
      return body;
    } catch (error) {
      if (error instanceof StrapiBuildError) throw error;
      // 届かない・タイムアウトは再試行し、それでも失敗したらビルドを止める
      if (attempt < DOWNLOAD_RETRIES) continue;
      throw new StrapiBuildError(
        error instanceof Error && error.name === "AbortError"
          ? `${what} の取得が ${timeoutMs / 1000} 秒以内に終わりませんでした。`
          : `${what} を取得できませんでした（Strapi か S3 に接続できません）。`,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
