// Mautic の REST API のうち、配信停止（DNC）を付けるのに要る分だけのクライアント（OAuth2 client_credentials）。
// 例外は「後でやり直すもの」と「何度やっても同じもの」の 2 つに分ける。例外の文に宛先と資格情報を入れない

const TIMEOUT_MS = 10_000;
const TOKEN_REFRESH_MARGIN_SEC = 60;
// 4xx でも、権限や資格情報の誤り・一時的な制限なので、直せば（待てば）通るもの
const RETRYABLE_4XX: ReadonlySet<number> = new Set([401, 403, 408, 429]);

/** 後でやり直せば通りうる失敗（5xx・401・403・408・429・接続の失敗・タイムアウト・JSON でない応答・トークンが取れない） */
export class MauticUnavailableError extends Error {
  /** 応答があったときの HTTP の状態 */
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "MauticUnavailableError";
    this.status = status;
  }
}

/** API のそのほかの 4xx。何度やっても同じ結果になる */
export class MauticRejectedError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Mautic が要求を受け付けない（HTTP ${status}）`);
    this.name = "MauticRejectedError";
    this.status = status;
  }
}

export interface MauticDncClientOptions {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
}

interface ContactSearchResponse {
  /** ID をキーにした写像。0 件のときは空の配列 */
  contacts?: Record<string, { id: number | string; fields?: { all?: { email?: string | null } } }>;
}

export class MauticDncClient {
  readonly #options: MauticDncClientOptions;
  #token: { value: string; expiresAt: number } | null = null;

  constructor(options: MauticDncClientOptions) {
    this.#options = options;
  }

  /** メールアドレスが（大文字小文字を無視して）完全一致するコンタクトの ID。検索は部分一致も返すため絞り込む */
  async findContactIds(email: string): Promise<number[]> {
    const query = new URLSearchParams({ search: `email:${email}`, limit: "10" });
    const body = (await this.#api("GET", `/contacts?${query}`)) as ContactSearchResponse | null;
    const wanted = email.toLowerCase();
    return Object.values(body?.contacts ?? {})
      .filter((contact) => String(contact.fields?.all?.email ?? "").toLowerCase() === wanted)
      .map((contact) => Number(contact.id));
  }

  /** 同じ DNC を付け直しても害は無い（再試行で二重に呼んでよい） */
  async addDnc(contactId: number, reason: 1 | 2, channelId: number | null): Promise<void> {
    await this.#api("POST", `/contacts/${contactId}/dnc/email/add`, {
      reason,
      ...(channelId === null ? {} : { channelId }),
      comments: "ses-feedback",
    });
  }

  async #api(method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
    let response = await this.#send(method, path, body);
    if (response.status === 401) {
      // Mautic 側でトークンが先に無効になった場合に備え、1 回だけ取り直す（401 は未処理なので書き込みでも安全）
      this.#token = null;
      response = await this.#send(method, path, body);
    }
    const { status } = response;
    if (status >= 400 && status < 500 && !RETRYABLE_4XX.has(status)) throw new MauticRejectedError(status);
    if (!response.ok) throw new MauticUnavailableError(`Mautic が応答できない（HTTP ${status}）`, status);
    return readJson(response);
  }

  async #send(method: string, path: string, body: unknown): Promise<Response> {
    const headers: Record<string, string> = { Authorization: `Bearer ${await this.#accessToken()}`, Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    return this.#fetch(`${this.#options.baseUrl}/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  /** トークンはプロセス内に持ち、期限の 60 秒前に取り直す */
  async #accessToken(): Promise<string> {
    if (this.#token && this.#token.expiresAt - TOKEN_REFRESH_MARGIN_SEC > Date.now() / 1000) return this.#token.value;

    const response = await this.#fetch(`${this.#options.baseUrl}/oauth/v2/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: this.#options.clientId,
        client_secret: this.#options.clientSecret,
      }),
    });
    // トークンが取れないのはメッセージのせいではない（Secret の誤りなど）。4xx でも捨てずに残し、直した後に処理する
    if (!response.ok) throw new MauticUnavailableError(`Mautic のトークンが取れない（HTTP ${response.status}）`, response.status);
    const token = (await readJson(response)) as { access_token?: unknown; expires_in?: unknown } | null;
    if (typeof token?.access_token !== "string" || token.access_token === "" || typeof token.expires_in !== "number") {
      throw new MauticUnavailableError("Mautic のトークンの応答の形が違う", response.status);
    }
    this.#token = { value: token.access_token, expiresAt: Date.now() / 1000 + token.expires_in };
    return token.access_token;
  }

  async #fetch(url: string, init: RequestInit): Promise<Response> {
    const fetchImpl = this.#options.fetchImpl ?? fetch;
    try {
      return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      // 元の例外は URL（宛先を含む）を持ちうるので引き継がない
      throw new MauticUnavailableError("Mautic に接続できない");
    }
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new MauticUnavailableError("Mautic の応答が JSON でない", response.status);
  }
}
