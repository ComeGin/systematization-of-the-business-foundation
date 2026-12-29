// 本番の Strapi 5 の REST（Content API）。published-article-check（読み取り）と article-cover・campaign-asset-upload（書き込み）が使う。
// campaign-asset-upload は配布ファイル（shared.media）・アイキャッチ（cover）・動画（shared.video。2026-12-25）を下書きに結ぶ。
// 改訂では、公開版の配布ファイル・動画のブロックを下書きに写す（carryOverBlocks。2026-12-28）。
// - 読み取りは readToken、書き込みは writeToken。writeToken が無いときの書き込みメソッドは IntegrationError（auth_failed）。
// - 下書きは `status=draft`、公開版は `status=published`（Strapi 5 の指定）。
// - 応答の形が想定と違えば invalid_response にする（黙って進めない）。トークンと応答の本文はログに出さない。
//   ただし失敗の応答の Strapi の理由（error.name と error.message だけ。200 文字まで）は、エラーの文に入れる（2026-12-27。StrapiRequestError）。
import { type FetchJsonResult, IntegrationError, fetchJson, requireSuccess } from "./http.js";

const READ_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 60_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 50;
/** 企画を語句で引くときに、1 回の URL に入れる語句の数（URL が長くなりすぎないように） */
const PHRASES_PER_REQUEST = 20;

export interface PublishedArticle {
  documentId: string;
  slug: string;
  publishedAt: string;
  updatedAt: string;
}

export interface DraftArticle {
  documentId: string;
  slug: string | null;
  title: string | null;
  description: string | null;
  updatedAt: string;
  /** 公開版があり、その cover が空でない（下書きの cover だけが空）。article-cover は画像を作らず、公開版の cover を下書きに結ぶ */
  hasPublishedCover?: boolean;
}

/** 記事 1 本（cover と blocks を展開したもの）。blocks の中身は Strapi の動的ゾーンのまま持つ。 */
export interface StrapiArticle {
  documentId: string;
  slug: string | null;
  title: string | null;
  description: string | null;
  publishedAt: string | null;
  updatedAt: string;
  cover: { id: number; url: string } | null;
  blocks: Record<string, unknown>[];
}

/** 企画（E-03）1 件と、結ばれた Keyword（E-01）の語句・検索ボリューム */
export interface ContentPlan {
  documentId: string;
  phrase: string;
  monthlyVolume: number | null;
  titleDraft: string;
  outline: string;
  planState: string;
  /** 結ばれた記事（下書きを含む）。無ければ null */
  articleDocumentId: string | null;
  articleSlug: string | null;
  updatedAt: string;
}

export interface UploadFile {
  name: string;
  mime: string;
  data: Uint8Array;
  /** メディアの代替テキスト（Strapi の alternativeText。画像だけ。2026-12-25） */
  alternativeText?: string;
}

export interface UploadedFile {
  id: number;
  url: string;
}

/** 記事に足す shared.video の中身（file・poster はアップロード済みのファイルの id） */
export interface ArticleVideoBlock {
  fileId: number;
  posterId: number;
  title: string;
  description: string;
  /** 書き起こし（画面の文字の全文。Markdown。shared.video の transcript〈richtext〉） */
  transcript: string;
  durationSeconds: number;
}

/** 記事の配布の種類（manifest の carry_over に書ける値） */
export const CARRY_KINDS = ["zip", "pdf", "video"] as const;
export type CarryKind = (typeof CARRY_KINDS)[number];

interface ListResponse {
  data: Record<string, unknown>[];
  meta?: { pagination?: { page?: number; pageCount?: number } };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Strapi の理由の文の上限（summary に載せるので短く） */
const STRAPI_REASON_LIMIT = 200;

/**
 * Strapi が失敗の応答に付けた理由（2026-12-27）。message にも入れ、reason に単独でも持つ（summary に載せる側が使う）。
 * 理由は Strapi のエラーの本文の `error.name` と `error.message` だけ（details・送った値は載せない）。
 */
export class StrapiRequestError extends IntegrationError {
  constructor(
    failureClass: IntegrationError["failureClass"],
    message: string,
    readonly reason: string,
  ) {
    super(failureClass, message);
    this.name = "StrapiRequestError";
  }
}

/** Strapi のエラーの本文（`{ error: { name, message } }`）から理由の一文を取り出す。無ければ null。制御文字と改行を潰し、上限で切る */
function strapiReasonOf(data: unknown): string | null {
  if (!isRecord(data) || !isRecord(data.error)) return null;
  const message = typeof data.error.message === "string" ? data.error.message : "";
  const name = typeof data.error.name === "string" ? data.error.name : "";
  // eslint-disable-next-line no-control-regex
  const text = (name && message ? `${name}: ${message}` : message || name).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > STRAPI_REASON_LIMIT ? `${text.slice(0, STRAPI_REASON_LIMIT)}…` : text;
}

/** requireSuccess と同じ判定。失敗なら、Strapi の理由があれば StrapiRequestError にして投げ直す */
function requireStrapiSuccess<T>(result: FetchJsonResult<T>, what: string): void {
  try {
    requireSuccess(result, what);
  } catch (error) {
    const reason = error instanceof IntegrationError ? strapiReasonOf(result.errorData) : null;
    if (error instanceof IntegrationError && reason) {
      throw new StrapiRequestError(error.failureClass, `${error.message}。Strapi の理由: ${reason}`, reason);
    }
    throw error;
  }
}

function invalid(what: string): IntegrationError {
  return new IntegrationError("invalid_response", `Strapi の応答の形が想定と違う: ${what}`);
}

function str(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

/** populate 済みのメディア（`{ id, url, ... }`）を取り出す。無い・形が違うなら null */
function mediaOf(value: unknown): { id: number; url: string } | null {
  if (!isRecord(value) || typeof value.id !== "number") return null;
  return { id: value.id, url: typeof value.url === "string" ? value.url : "" };
}

/**
 * 展開した記事の blocks を、PUT で書き戻せる形にする。component の id は捨て（作り直し）、メディアはファイルの id にする。
 * `__component` は必ず先頭のキーにする（2026-12-27）。Strapi 5.53 の入力の検査（traverse-entity）は、ブロックのキーを
 * 順に見ながら、メディアのキーを見たところで「親」をメディアの項目に書き換え、元に戻さない。GET の応答は
 * `{ file, __component }` の順なので、そのまま返すと `__component` がメディアの子として扱われ、
 * 「Invalid key __component at blocks」（400）で弾かれる。
 */
function blocksForWrite(blocks: Record<string, unknown>[]): Record<string, unknown>[] {
  const asId = (value: unknown): unknown => {
    const media = mediaOf(value);
    if (media && isRecord(value) && ("url" in value || "mime" in value)) return media.id;
    return value;
  };
  return blocks.map((block) => {
    const out: Record<string, unknown> = { __component: block.__component };
    for (const [key, value] of Object.entries(block)) {
      if (key === "id" || key === "__component") continue;
      out[key] = Array.isArray(value) ? value.map(asId) : asId(value);
    }
    return out;
  });
}

// 記事 1 本を読むときの populate（cover と、動的ゾーンの中のメディア）
const ARTICLE_POPULATE = [
  "populate[cover]=true",
  "populate[blocks][on][shared.media][populate][file]=true",
  "populate[blocks][on][shared.quote]=true",
  "populate[blocks][on][shared.rich-text]=true",
  "populate[blocks][on][shared.slider][populate][files]=true",
  // 動画（2026-12-25）。populate しないと書き戻すときにメディアが落ちる（file は必須）
  "populate[blocks][on][shared.video][populate][file]=true",
  "populate[blocks][on][shared.video][populate][poster]=true",
].join("&");

/** 動的ゾーンのブロックが、指定のファイル（populate 済みのメディア）を file に持つか */
function blockHasFile(block: Record<string, unknown>, component: string, fileId: number): boolean {
  return block.__component === component && mediaOf(block.file)?.id === fileId;
}

/**
 * ブロックの配布の種類とファイルの id（zip・PDF は shared.media の mime、動画は file のある shared.video）。
 * 配布のブロックでない・ファイルが無ければ null。引き継ぎと改善の周の中身（cycle/previews.ts）で同じ数え方を使う
 */
export function distributionMediaOf(block: Record<string, unknown>): { kind: CarryKind; component: string; fileId: number } | null {
  const media = mediaOf(block.file);
  if (!media) return null;
  if (block.__component === "shared.video") return { kind: "video", component: "shared.video", fileId: media.id };
  if (block.__component !== "shared.media" || !isRecord(block.file)) return null;
  const mime = block.file.mime;
  const kind = mime === "application/zip" ? "zip" : mime === "application/pdf" ? "pdf" : null;
  return kind ? { kind, component: "shared.media", fileId: media.id } : null;
}

export class StrapiClient {
  constructor(
    private readonly baseUrl: string,
    private readonly readToken: string,
    private readonly writeToken: string | null,
  ) {}

  private url(pathAndQuery: string): string {
    return `${this.baseUrl}/api/${pathAndQuery}`;
  }

  private async get<T>(pathAndQuery: string, signal: AbortSignal, what: string): Promise<{ data: T | null; status: number | null }> {
    const result = await fetchJson<T>({
      upstream: "other",
      url: this.url(pathAndQuery),
      init: { headers: { Authorization: `Bearer ${this.readToken}` } },
      timeoutMs: READ_TIMEOUT_MS,
      signal,
      keepErrorBody: true,
    });
    // 404 は「無い」として呼び出し側で扱う（getArticle）。それ以外の失敗は例外
    if (result.status === 404) return { data: null, status: 404 };
    requireStrapiSuccess(result, what);
    return { data: result.data, status: result.status };
  }

  /** ページを最後まで読む（1 ページ 100 件。MAX_PAGES を超えたら invalid_response） */
  private async listAll(query: string, signal: AbortSignal, what: string, collection = "articles"): Promise<Record<string, unknown>[]> {
    const rows: Record<string, unknown>[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const { data } = await this.get<ListResponse>(
        `${collection}?${query}&pagination[page]=${page}&pagination[pageSize]=${PAGE_SIZE}`,
        signal,
        what,
      );
      if (!data || !Array.isArray(data.data)) throw invalid(what);
      rows.push(...data.data.filter(isRecord));
      const pageCount = data.meta?.pagination?.pageCount;
      if (typeof pageCount !== "number") throw invalid(`${what}（pagination が無い）`);
      if (page >= pageCount) return rows;
    }
    throw invalid(`${what}（${MAX_PAGES} ページを超えた）`);
  }

  /** 公開中の記事の一覧（documentId・slug・publishedAt・updatedAt）。slug の昇順 */
  async listPublishedArticles(signal: AbortSignal): Promise<PublishedArticle[]> {
    const rows = await this.listAll(
      "status=published&fields[0]=documentId&fields[1]=slug&fields[2]=publishedAt&fields[3]=updatedAt&sort[0]=slug:asc",
      signal,
      "公開済みの記事の一覧",
    );
    return rows.map((row) => {
      const documentId = str(row, "documentId");
      const slug = str(row, "slug");
      const publishedAt = str(row, "publishedAt");
      const updatedAt = str(row, "updatedAt");
      if (!documentId || !slug || !publishedAt || !updatedAt) throw invalid("公開済みの記事の欠けた項目");
      return { documentId, slug, publishedAt, updatedAt };
    });
  }

  /**
   * 結ばれた Keyword の語句が phrases のどれかと同じ企画の一覧。
   * status=draft で読む（企画に下書きの区別は無いが、published だと、結ばれた記事が下書きのとき空に見える）。
   * リレーションのキーが無い応答は、トークンに keyword・article の find が無いとき（Strapi はエラーにせずキーごと落とす）なので、例外にする
   */
  async listContentPlans(phrases: readonly string[], signal: AbortSignal): Promise<ContentPlan[]> {
    if (phrases.length > PHRASES_PER_REQUEST) {
      return [
        ...(await this.listContentPlans(phrases.slice(0, PHRASES_PER_REQUEST), signal)),
        ...(await this.listContentPlans(phrases.slice(PHRASES_PER_REQUEST), signal)),
      ];
    }
    if (phrases.length === 0) return [];
    const what = "企画の一覧";
    const filters = phrases.map((phrase, index) => `filters[keyword][phrase][$in][${index}]=${encodeURIComponent(phrase)}`).join("&");
    const rows = await this.listAll(
      `status=draft&${filters}&populate[keyword][fields][0]=phrase&populate[keyword][fields][1]=monthly_volume&populate[article][fields][0]=documentId&populate[article][fields][1]=slug&sort[0]=documentId:asc`,
      signal,
      what,
      "content-plans",
    );
    return rows.map((row) => {
      const documentId = str(row, "documentId");
      const planState = str(row, "plan_state");
      const updatedAt = str(row, "updatedAt");
      const { keyword, article } = row;
      if (!documentId || !planState || !updatedAt || !isRecord(keyword) || article === undefined) {
        throw invalid(`${what}の欠けた項目（トークンに content-plan・keyword・article の find があるかを確かめる）`);
      }
      const phrase = str(keyword, "phrase");
      if (!phrase) throw invalid(`${what}の keyword の phrase`);
      return {
        documentId,
        phrase,
        monthlyVolume: typeof keyword.monthly_volume === "number" ? keyword.monthly_volume : null,
        titleDraft: str(row, "title_draft") ?? "",
        outline: str(row, "outline") ?? "",
        planState,
        articleDocumentId: isRecord(article) ? str(article, "documentId") : null,
        articleSlug: isRecord(article) ? str(article, "slug") : null,
        updatedAt,
      };
    });
  }

  /** 記事 1 本。無ければ null。draft は下書き、published は公開版 */
  async getArticle(documentId: string, status: "draft" | "published", signal: AbortSignal): Promise<StrapiArticle | null> {
    return this.readArticle(documentId, status, signal, false);
  }

  /**
   * getArticle の本体。strict は、読んだ blocks を書き戻すとき（appendArticleBlock・carryOverBlocks）の読み方。null にするのは 404 だけで、
   * data の無い 200 と blocks が配列でない応答は invalid_response にする（下書きなら本文を失い、公開版なら理由を取り違える）
   */
  private async readArticle(documentId: string, status: "draft" | "published", signal: AbortSignal, strict: boolean): Promise<StrapiArticle | null> {
    const { data, status: http } = await this.get<{ data?: unknown }>(
      `articles/${encodeURIComponent(documentId)}?status=${status}&${ARTICLE_POPULATE}`,
      signal,
      "記事の取得",
    );
    if (http === 404 || (!data && !strict)) return null;
    const row = data?.data;
    if (!isRecord(row)) throw invalid("記事 1 本");
    if (strict && !Array.isArray(row.blocks)) throw invalid("記事 1 本の blocks");
    const id = str(row, "documentId");
    const updatedAt = str(row, "updatedAt");
    if (!id || !updatedAt) throw invalid("記事 1 本の欠けた項目");
    return {
      documentId: id,
      slug: str(row, "slug"),
      title: str(row, "title"),
      description: str(row, "description"),
      publishedAt: str(row, "publishedAt"),
      updatedAt,
      cover: mediaOf(row.cover),
      blocks: Array.isArray(row.blocks) ? row.blocks.filter(isRecord) : [],
    };
  }

  /** documentId の一覧（query に fields[0]=documentId を含める） */
  private async listDocumentIds(query: string, signal: AbortSignal, what: string): Promise<Set<string>> {
    const rows = await this.listAll(query, signal, what);
    const ids = new Set<string>();
    for (const row of rows) {
      const documentId = str(row, "documentId");
      if (!documentId) throw invalid(`${what}の欠けた項目`);
      ids.add(documentId);
    }
    return ids;
  }

  /**
   * アイキャッチの無い下書きの一覧（article-cover の対象）。更新の新しい順ではなく slug の昇順。
   * Strapi 5 では公開済みの記事にも下書きの版があるため、status=draft だけでは過去の記事すべてが対象になる（Ruling 33）。
   * 対象は、公開版がまだ無い記事（新しい記事）と、公開版がある記事のうち公開版の cover も空のものだけ。
   * 公開版に cover があり下書きの cover だけが空の記事は hasPublishedCover: true で返す（画像は作らず、公開版の cover を結ぶ。P8）
   */
  async listDraftArticlesWithoutCover(signal: AbortSignal): Promise<DraftArticle[]> {
    const rows = await this.listAll(
      "status=draft&filters[cover][id][$null]=true&fields[0]=documentId&fields[1]=slug&fields[2]=title&fields[3]=description&fields[4]=updatedAt&sort[0]=slug:asc",
      signal,
      "アイキャッチの無い下書きの一覧",
    );
    const published = await this.listDocumentIds("status=published&fields[0]=documentId&sort[0]=documentId:asc", signal, "公開済みの記事の ID の一覧");
    const publishedWithoutCover = await this.listDocumentIds(
      "status=published&filters[cover][id][$null]=true&fields[0]=documentId&sort[0]=documentId:asc",
      signal,
      "アイキャッチの無い公開済みの記事の ID の一覧",
    );
    return rows.map((row) => {
      const documentId = str(row, "documentId");
      const updatedAt = str(row, "updatedAt");
      if (!documentId || !updatedAt) throw invalid("下書きの欠けた項目");
      const hasPublishedCover = published.has(documentId) && !publishedWithoutCover.has(documentId);
      return { documentId, slug: str(row, "slug"), title: str(row, "title"), description: str(row, "description"), updatedAt, hasPublishedCover };
    });
  }

  // ---- 以下は書き込み。writeToken（CONTROL_STRAPI_WRITE_TOKEN）が要る。無ければ IntegrationError ----

  private writeHeaders(): Record<string, string> {
    if (!this.writeToken) {
      throw new IntegrationError("auth_failed", "Strapi への書き込みには CONTROL_STRAPI_WRITE_TOKEN が要る");
    }
    return { Authorization: `Bearer ${this.writeToken}` };
  }

  /** メディアライブラリへファイルを上げる（POST /api/upload。multipart のフィールド名は files）。writeToken が要る。 */
  async uploadFile(file: UploadFile, signal: AbortSignal): Promise<UploadedFile> {
    const headers = this.writeHeaders();
    const form = new FormData();
    form.append("files", new Blob([new Uint8Array(file.data)], { type: file.mime }), file.name);
    if (file.alternativeText !== undefined) form.append("fileInfo", JSON.stringify({ alternativeText: file.alternativeText }));
    const result = await fetchJson<unknown>({
      upstream: "other",
      url: this.url("upload"),
      init: { method: "POST", headers, body: form },
      // 動画（50 MB まで）は Strapi から S3 への送り出しまで待つので、大きさに応じて延ばす（1 MB あたり 4 秒）
      timeoutMs: UPLOAD_TIMEOUT_MS + Math.ceil(file.data.length / (1024 * 1024)) * 4_000,
      signal,
      keepErrorBody: true,
      // 二重にアップロードしないよう、再試行しない
      budgetMs: 0,
    });
    requireStrapiSuccess(result, "ファイルのアップロード");
    const first = Array.isArray(result.data) ? result.data[0] : null;
    const media = mediaOf(first);
    if (!media) throw invalid("アップロードの結果");
    return media;
  }

  private async putDraft(documentId: string, data: Record<string, unknown>, signal: AbortSignal, what: string): Promise<void> {
    const headers = { ...this.writeHeaders(), "Content-Type": "application/json" };
    const result = await fetchJson<unknown>({
      upstream: "other",
      url: this.url(`articles/${encodeURIComponent(documentId)}?status=draft`),
      init: { method: "PUT", headers, body: JSON.stringify({ data }) },
      timeoutMs: READ_TIMEOUT_MS,
      signal,
      keepErrorBody: true,
    });
    requireStrapiSuccess(result, what);
  }

  /** 下書きのアイキャッチを設定する。writeToken が要る。 */
  async setArticleCover(documentId: string, fileId: number, signal: AbortSignal): Promise<void> {
    await this.putDraft(documentId, { cover: fileId }, signal, "アイキャッチの設定");
  }

  /**
   * 下書きの blocks の末尾に 1 つ足す。writeToken が要る。
   * 下書きを読み、既存の blocks を書き戻せる形にしてから、足した全体を PUT する（動的ゾーンは部分更新できない）。
   * 同じファイルを持つ同じ種類のブロックが既にあれば足さない（前回の PUT は通ったが kv に覚える前に止まった、のやり直しで二重にしない）。
   * 足したら true、既にあって足さなかったら false。
   */
  private async appendArticleBlock(
    documentId: string,
    block: Record<string, unknown> & { __component: string; file: number },
    signal: AbortSignal,
    what: string,
  ): Promise<boolean> {
    this.writeHeaders();
    const draft = await this.readArticle(documentId, "draft", signal, true);
    if (!draft) throw new IntegrationError("invalid_response", `${what}の先の下書きが見つからない`);
    if (draft.blocks.some((existing) => blockHasFile(existing, block.__component, block.file))) return false;
    const blocks = [...blocksForWrite(draft.blocks), block];
    await this.putDraft(documentId, { blocks }, signal, what);
    return true;
  }

  /**
   * 公開版にある kinds の配布のブロックを、下書きの blocks の末尾に写す（公開版の並びのまま）。writeToken が要る。
   * 同じファイルを持つ同じ種類のブロックが下書きにあれば足さない（やり直しで二重にしない）。
   * 返すのは公開版に無かった種類（公開版が無い〈404〉なら全部）。公開版を読めないそのほかの失敗は例外にする。
   */
  async carryOverBlocks(documentId: string, kinds: readonly CarryKind[], signal: AbortSignal): Promise<CarryKind[]> {
    if (kinds.length === 0) return [];
    this.writeHeaders();
    const published = await this.readArticle(documentId, "published", signal, true);
    const draft = await this.readArticle(documentId, "draft", signal, true);
    if (!draft) throw new IntegrationError("invalid_response", "引き継ぎの先の下書きが見つからない");
    const found = (published?.blocks ?? []).flatMap((block) => {
      const media = distributionMediaOf(block);
      return media && kinds.includes(media.kind) ? [{ block, ...media }] : [];
    });
    const additions = found.filter(({ component, fileId }) => !draft.blocks.some((existing) => blockHasFile(existing, component, fileId)));
    if (additions.length > 0) {
      const blocks = blocksForWrite([...draft.blocks, ...additions.map((addition) => addition.block)]);
      await this.putDraft(documentId, { blocks }, signal, "配布ファイルの引き継ぎ");
    }
    return kinds.filter((kind) => !found.some((entry) => entry.kind === kind));
  }

  /** 下書きの blocks の末尾に shared.media（file）を足す。writeToken が要る。同じファイルの shared.media が既にあれば足さない */
  async attachArticleFile(documentId: string, fileId: number, signal: AbortSignal): Promise<void> {
    await this.appendArticleBlock(documentId, { __component: "shared.media", file: fileId }, signal, "配布ファイルの添付");
  }

  /**
   * 下書きの blocks の末尾に shared.video を足す（2026-12-25。取り決め 4 節の部品）。writeToken が要る。
   * 同じ動画のファイルの shared.video が既にあれば足さない
   */
  async attachArticleVideo(documentId: string, video: ArticleVideoBlock, signal: AbortSignal): Promise<void> {
    await this.appendArticleBlock(
      documentId,
      {
        __component: "shared.video",
        file: video.fileId,
        poster: video.posterId,
        title: video.title,
        description: video.description,
        transcript: video.transcript,
        duration_seconds: video.durationSeconds,
      },
      signal,
      "動画の添付",
    );
  }
}
