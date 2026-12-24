// 本番の Mautic の送信（campaign-send）が使うクライアント。メールとキャンペーンの公開だけができる（設計書 7.3）。
// - Mautic の API の資格情報はだれのものでも管理者の権限になるため、呼べる API をここで固定の許可リストに絞る。
//   許可リストの外の呼び出しは、トークンを取る前に拒否する。
// - リダイレクトは追わない（許可リストの外や別の送り先に、本文・トークン・client_secret が渡らないようにする）。
// - 認証とトークンの扱いは mautic.ts（MauticReader）と同じ（client_credentials・期限の 60 秒前に更新・401 で 1 回だけ取り直す）。
//   資格情報が違うので、トークンのキャッシュは共有しない。
// - 認証情報・トークン・本文・応答はログにも例外の文にも出さない。
import type { ControlPlaneConfig } from "../config.js";
import { type FetchJsonResult, IntegrationError, fetchJson, requireSuccess } from "./http.js";
import { segmentCountPath } from "./mautic.js";

type PublishConfig = NonNullable<ControlPlaneConfig["mauticPublish"]>;

/**
 * 1 回の呼び出しのタイムアウト。
 * campaign-send の CLAIM_TTL_MS（10 分）は、これと http.ts の再試行（総予算 30 秒＋最後の 1 回）・トークンの取り直し 1 回から見積もった
 * 最悪の公開の時間（request 1 回は約 2 分、メールとキャンペーンの両方で約 8 分）に余裕を足した値。時間切れ・再試行・予算を延ばすときは
 * CLAIM_TTL_MS を見直す
 */
const TIMEOUT_MS = 15_000;
/** トークンの期限がこの秒数未満になったら取り直す */
const TOKEN_REFRESH_MARGIN_SEC = 60;
/** PATCH で送ってよい本文はこれだけ（送るのもこの文字列そのもの） */
const PUBLISH_BODY_JSON = '{"isPublished":true}';
const PUBLISH_BODY = Object.freeze({ isPublished: true });
/** 1 件の読み取りの応答で、中身が入っているキー */
const ENTITY_KEYS = { emails: "email", campaigns: "campaign", segments: "list" } as const;

const ENTITY_PATH = /^\/api\/(emails|campaigns|segments)\/[1-9]\d*$/;
const PUBLISH_PATH = /^\/api\/(emails|campaigns)\/[1-9]\d*\/edit$/;

/** MauticReader の件数の読み方と 1 文字も違わないパスだけを通す */
function isSegmentCountPath(path: string): boolean {
  const id = /&where\[0\]\[val\]=([1-9]\d*)&/.exec(path)?.[1];
  return id !== undefined && path === `/api${segmentCountPath(Number(id))}`;
}

/** 送信のクライアントが呼んでよいかを確かめる。許していなければ例外（本文は出さない）。 */
export function assertAllowed(method: string, path: string, body: unknown): void {
  const allowed =
    method === "GET"
      ? body === undefined && (ENTITY_PATH.test(path) || isSegmentCountPath(path))
      : method === "PATCH" && PUBLISH_PATH.test(path) && JSON.stringify(body) === PUBLISH_BODY_JSON;
  if (!allowed) throw new Error(`送信のクライアントが許していない呼び出し: ${method} ${path}`);
}

/**
 * 3xx は追わずに例外にする。fetch の redirect は "manual" にする（"error" だと状態コードの無い接続の失敗になり、再試行もされる）。
 * 例外の文は状態コードと経路だけ（Location は出さない）
 */
function rejectRedirect(result: FetchJsonResult, path: string): void {
  if (result.status !== null && result.status >= 300 && result.status < 400) {
    throw new IntegrationError("invalid_response", `Mautic: リダイレクトには従わない（HTTP ${result.status}）: ${path}`);
  }
}

const tokenCache = new Map<string, { value: string; expiresAt: number }>();

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export class MauticPublisher {
  constructor(
    private readonly config: PublishConfig,
    private readonly signal?: AbortSignal,
  ) {}

  /** メール・キャンペーン・セグメントの 1 件を、応答の中身のまま返す。無ければ null */
  async getRaw(resource: "emails" | "campaigns" | "segments", id: number): Promise<Record<string, unknown> | null> {
    const data = await this.request("GET", `/api/${resource}/${id}`);
    if (data === null) return null;
    const key = ENTITY_KEYS[resource];
    const entity = data[key];
    if (!isRecord(entity)) throw new IntegrationError("invalid_response", `Mautic: 応答に ${key} が無い`);
    return entity;
  }

  /** セグメントの件数（手で外したコンタクトを除く）。読めなければ 0 にせず例外 */
  async segmentCount(id: number): Promise<number> {
    const data = await this.request("GET", `/api${segmentCountPath(id)}`);
    // 存在しない表を指定すると、Mautic はエラーにせず表の一覧を返す（stats が無い）
    const total = data && "stats" in data ? data.total : undefined;
    const count = typeof total === "string" && total.trim() !== "" ? Number(total) : total;
    if (typeof count !== "number" || !Number.isInteger(count) || count < 0) {
      throw new IntegrationError("invalid_response", "Mautic: セグメントの件数を読めない");
    }
    return count;
  }

  /** メールかキャンペーンを公開する（キャンペーンは公開した時点で送信が始まる） */
  async publish(resource: "emails" | "campaigns", id: number): Promise<void> {
    await this.request("PATCH", `/api/${resource}/${id}/edit`);
  }

  private async token(force: boolean): Promise<string> {
    const cacheKey = `${this.config.baseUrl}\n${this.config.clientId}`;
    const cached = tokenCache.get(cacheKey);
    if (!force && cached && cached.expiresAt - TOKEN_REFRESH_MARGIN_SEC * 1000 > Date.now()) return cached.value;
    const result = await fetchJson<{ access_token?: unknown; expires_in?: unknown }>({
      upstream: "mautic",
      url: `${this.config.baseUrl}/oauth/v2/token`,
      init: {
        method: "POST",
        redirect: "manual",
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
        }),
      },
      timeoutMs: TIMEOUT_MS,
      signal: this.signal,
    });
    rejectRedirect(result, "/oauth/v2/token");
    requireSuccess(result, "Mautic: アクセストークンの取得");
    const accessToken = result.data?.access_token;
    const expiresIn = Number(result.data?.expires_in);
    if (typeof accessToken !== "string" || accessToken === "" || !Number.isFinite(expiresIn)) {
      throw new IntegrationError("invalid_response", "Mautic: アクセストークンの応答の形が違う");
    }
    tokenCache.set(cacheKey, { value: accessToken, expiresAt: Date.now() + expiresIn * 1000 });
    return accessToken;
  }

  /** 呼び出しはすべてここを通す。GET の 404 は null。401 はトークンを取り直して 1 回だけ再試行する */
  private async request(method: "GET" | "PATCH", path: string): Promise<Record<string, unknown> | null> {
    const publishing = method === "PATCH";
    assertAllowed(method, path, publishing ? PUBLISH_BODY : undefined);
    // 再試行のときに fetchJson は同じ init を使うので、ヘッダーのオブジェクトを書き換えてトークンを差し替える
    const headers: Record<string, string> = { Authorization: `Bearer ${await this.token(false)}`, Accept: "application/json" };
    if (publishing) headers["Content-Type"] = "application/json";
    const result = await fetchJson<unknown>({
      upstream: "mautic",
      url: `${this.config.baseUrl}${path}`,
      init: { method, headers, body: publishing ? PUBLISH_BODY_JSON : undefined, redirect: "manual" },
      timeoutMs: TIMEOUT_MS,
      signal: this.signal,
      refreshAuth: async () => {
        headers.Authorization = `Bearer ${await this.token(true)}`;
      },
    });
    rejectRedirect(result, path);
    if (!publishing && result.status === 404) return null;
    requireSuccess(result, publishing ? "Mautic: 公開" : "Mautic: 読み取り");
    if (!isRecord(result.data)) throw new IntegrationError("invalid_response", "Mautic: 応答の形が違う");
    return result.data;
  }
}
