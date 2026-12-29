// 開発の Strapi（127.0.0.1:1337）と Mautic（127.0.0.1:8000）を、改善ループの結合テストから操作する補助。
// 本番では、エージェントが MCP（strapi-prod・mautic-prod）で下書きと未公開のメール・キャンペーンを作り、人（R2）が Strapi の管理画面で記事を公開する
// （メールとキャンペーンは OK の後に監視アプリの campaign-send が公開する）。
// 結合テストでは、エージェント（Agent SDK はモック）の代わりにここから同じものを作り、人の代わりにここから記事を公開する。
//
//   Strapi 管理者          STRAPI_ADMIN_EMAIL・STRAPI_ADMIN_PASSWORD（dev.conf）。下書きの作成・更新・公開・削除と、API トークンの発行と削除
//   STRAPI_BUILD_TOKEN     Content API の読み取り専用トークン（本番の CONTROL_STRAPI_READ_TOKEN にあたる）
//   書き込みトークン       テストの間だけ発行する Content API のトークン（Upload の upload と Article の update だけ。本番の CONTROL_STRAPI_WRITE_TOKEN と同じ権限）
//   Mautic                 MAUTIC_CLIENT_ID・MAUTIC_CLIENT_SECRET（dev.conf。OAuth2 client_credentials）
// 秘密値は例外の文に出さない（キーの名前と HTTP ステータスだけ）。
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { requireValue } from "../../../../integration/tests/helpers/env.ts";
import { http, type HttpResult } from "../../../../integration/tests/helpers/http.ts";
import { deleteContact, mauticApi } from "../../../../integration/tests/helpers/mautic.ts";
import { DEV } from "../../../../integration/tests/helpers/services.ts";

const ARTICLE = "api::article.article";
/** リポジトリのルート（開発の Mautic のコンソールを動かす場所を決める） */
const REPO_ROOT_DIR = fileURLToPath(new URL("../../../../", import.meta.url));
const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

export const strapiReadToken = (): string => requireValue("STRAPI_BUILD_TOKEN");
export const mauticClient = (): { id: string; secret: string } => ({ id: requireValue("MAUTIC_CLIENT_ID"), secret: requireValue("MAUTIC_CLIENT_SECRET") });

// ---- Strapi ----

let jwt: string | undefined;

/** 管理者の JWT（ファイルの中でだけ使い回す。管理者のログインは 5 分に 5 回までなので、1 回だけにする） */
async function adminJwt(): Promise<string> {
  if (jwt) return jwt;
  const res = await http<{ data?: { token?: string } }>(`${DEV.strapi}/admin/login`, {
    method: "POST",
    body: { email: requireValue("STRAPI_ADMIN_EMAIL"), password: requireValue("STRAPI_ADMIN_PASSWORD") },
  });
  if (res.status === 429) throw new Error("Strapi の管理者のログインがレート制限（5 分に 5 回）に当たった。5 分待ってから実行し直す");
  if (res.status !== 200 || !res.json?.data?.token) throw new Error(`Strapi の管理者でログインできない（HTTP ${res.status}）`);
  jwt = res.json.data.token;
  return jwt;
}

async function admin<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<HttpResult<T>> {
  return http<T>(`${DEV.strapi}${path}`, { ...init, headers: bearer(await adminJwt()) });
}

function expectStatus(res: HttpResult, ok: number[], what: string): void {
  if (!ok.includes(res.status)) throw new Error(`Strapi: ${what}に失敗（HTTP ${res.status}: ${res.text.slice(0, 200)}）`);
}

export interface ArticleInput {
  title: string;
  slug: string;
  description: string;
  body: string;
}

const articleData = (input: Partial<ArticleInput>): Record<string, unknown> => ({
  ...(input.title !== undefined ? { title: input.title } : {}),
  ...(input.slug !== undefined ? { slug: input.slug } : {}),
  ...(input.description !== undefined ? { description: input.description } : {}),
  ...(input.body !== undefined ? { blocks: [{ __component: "shared.rich-text", body: input.body }] } : {}),
});

/** 記事の下書きを作る（content-writer・distributable-builder が strapi-prod の create_article で行うことの代わり）。documentId を返す */
export async function createDraftArticle(input: ArticleInput): Promise<string> {
  const res = await admin<{ data?: { documentId?: string } }>(`/content-manager/collection-types/${ARTICLE}`, { method: "POST", body: articleData(input) });
  expectStatus(res, [200, 201], "記事の下書きの作成");
  const documentId = res.json?.data?.documentId;
  if (!documentId) throw new Error("Strapi: 作った記事の documentId が無い");
  return documentId;
}

/** 記事の下書きを書き直す（content-writer の E-13 モードと distributable-builder の改訂が strapi-prod の update_article で行うことの代わり） */
export async function updateDraftArticle(documentId: string, input: Partial<ArticleInput>): Promise<void> {
  const res = await admin(`/content-manager/collection-types/${ARTICLE}/${documentId}`, { method: "PUT", body: articleData(input) });
  expectStatus(res, [200], "記事の下書きの更新");
}

/** 記事を公開する（R2 が管理画面で行う操作。ADR-17） */
export async function publishArticle(documentId: string): Promise<void> {
  const res = await admin(`/content-manager/collection-types/${ARTICLE}/${documentId}/actions/publish`, { method: "POST", body: {} });
  expectStatus(res, [200, 201], "記事の公開");
}

/** 記事を消す（後片付け）。既に無ければ何もしない */
export async function deleteArticle(documentId: string): Promise<void> {
  const res = await admin(`/content-manager/collection-types/${ARTICLE}/${documentId}`, { method: "DELETE" });
  expectStatus(res, [200, 204, 404], "記事の削除");
}

// 記事の企画（E-03）と Keyword（E-01）

const KEYWORD = "api::keyword.keyword";
const CONTENT_PLAN = "api::content-plan.content-plan";

async function createEntry(type: string, data: Record<string, unknown>, what: string): Promise<string> {
  const res = await admin<{ data?: { documentId?: string } }>(`/content-manager/collection-types/${type}`, { method: "POST", body: data });
  expectStatus(res, [200, 201], `${what}の作成`);
  const documentId = res.json?.data?.documentId;
  if (!documentId) throw new Error(`Strapi: 作った${what}の documentId が無い`);
  return documentId;
}

/** Keyword を作る（content-planner が strapi-prod の create_keyword で行うことの代わり） */
export const createKeyword = (phrase: string): Promise<string> =>
  createEntry(KEYWORD, { phrase, adoption_status: "adopted", intent_code: "latent", audience: "welfare_partner", monthly_volume: 90 }, "Keyword");

/** 企画を起案する（content-planner が strapi-prod の create_content-plan で行うことの代わり） */
export const createContentPlan = (input: { title: string; outline: string; keywordId: string }): Promise<string> =>
  createEntry(
    CONTENT_PLAN,
    { title_draft: input.title, outline: input.outline, plan_state: "drafted", assignee_role: "R2", keyword: { connect: [{ documentId: input.keywordId }] } },
    "企画",
  );

/** 企画を更新する（plan_state は人が管理画面で行う承認・差し戻し、article は記事を書いたエージェントの結びつけの代わり） */
export async function updateContentPlan(documentId: string, input: { title: string; planState: "approved" | "sent_back"; articleId?: string }): Promise<void> {
  const res = await admin(`/content-manager/collection-types/${CONTENT_PLAN}/${documentId}`, {
    method: "PUT",
    body: { title_draft: input.title, plan_state: input.planState, ...(input.articleId ? { article: { connect: [{ documentId: input.articleId }] } } : {}) },
  });
  expectStatus(res, [200], "企画の更新");
}

async function deleteEntry(type: string, documentId: string, what: string): Promise<void> {
  const res = await admin(`/content-manager/collection-types/${type}/${documentId}`, { method: "DELETE" });
  expectStatus(res, [200, 204, 404], `${what}の削除`);
}

export const deleteKeyword = (documentId: string): Promise<void> => deleteEntry(KEYWORD, documentId, "Keyword");
export const deleteContentPlan = (documentId: string): Promise<void> => deleteEntry(CONTENT_PLAN, documentId, "企画");

/** Content API（読み取り専用トークン）で読んだ記事の cover（無ければ null） */
export async function articleCover(documentId: string, status: "draft" | "published"): Promise<{ id: number; url: string } | null> {
  const res = await http<{ data?: { cover?: { id: number; url: string } | null } }>(
    `${DEV.strapi}/api/articles/${documentId}?status=${status}&populate[cover]=true`,
    { headers: bearer(strapiReadToken()) },
  );
  if (res.status === 404) return null;
  expectStatus(res, [200], "記事の読み取り");
  return res.json?.data?.cover ?? null;
}

/** Content API（読み取り専用トークン）で読んだ記事の blocks に結ばれた zip（ファイル id と Strapi の URL）。記事が無ければ空 */
export async function articleZips(documentId: string, status: "draft" | "published"): Promise<{ id: number; url: string }[]> {
  const res = await http<{ data?: { blocks?: { file?: { id: number; url: string; mime: string } | null }[] } }>(
    `${DEV.strapi}/api/articles/${documentId}?status=${status}&populate[blocks][on][shared.media][populate][file]=true`,
    { headers: bearer(strapiReadToken()) },
  );
  if (res.status === 404) return [];
  expectStatus(res, [200], "記事の読み取り");
  return (res.json?.data?.blocks ?? []).flatMap(({ file }) => (file?.mime === "application/zip" ? [{ id: file.id, url: file.url }] : []));
}

/** 記事（下書きを含む）の documentId の一覧。作られていないことを、前後で比べて確かめる */
export async function articleIds(): Promise<string[]> {
  const ids: string[] = [];
  for (let page = 1; ; page++) {
    const res = await admin<{ results?: { documentId: string }[]; pagination?: { pageCount: number } }>(
      `/content-manager/collection-types/${ARTICLE}?page=${page}&pageSize=100`,
    );
    expectStatus(res, [200], "記事の一覧の読み取り");
    ids.push(...(res.json?.results ?? []).map((article) => article.documentId));
    if (page >= (res.json?.pagination?.pageCount ?? 1)) return ids.sort();
  }
}

/** メディアライブラリのファイルを消す（後片付け。article-cover・campaign-asset-upload が上げたもの）。既に無ければ何もしない */
export async function deleteUploadFile(id: number): Promise<void> {
  const res = await admin(`/upload/files/${id}`, { method: "DELETE" });
  expectStatus(res, [200, 204, 404], "メディアの削除");
}

/**
 * テストの間だけの Content API のトークン（本番の CONTROL_STRAPI_WRITE_TOKEN と同じく、Upload の upload と Article の update だけ。公開・作成・削除は付けない）。
 * 開発の設定スクリプトはこのトークンを作らないため、テストが作って afterAll で消す。
 */
export async function createWriteToken(name: string): Promise<{ id: number; accessKey: string }> {
  const res = await admin<{ data?: { id?: number; accessKey?: string } }>("/admin/api-tokens", {
    method: "POST",
    body: {
      name,
      description: "結合テスト（改善ループ）の書き込みトークン。テストの後で消す",
      type: "custom",
      lifespan: null,
      permissions: ["plugin::upload.content-api.upload", "api::article.article.update"],
    },
  });
  expectStatus(res, [200, 201], "書き込みトークンの発行");
  const { id, accessKey } = res.json?.data ?? {};
  if (typeof id !== "number" || !accessKey) throw new Error("Strapi: 発行したトークンの id か accessKey が無い");
  return { id, accessKey };
}

export async function deleteApiToken(id: number): Promise<void> {
  const res = await admin(`/admin/api-tokens/${id}`, { method: "DELETE" });
  expectStatus(res, [200, 204, 404], "API トークンの削除");
}

// ---- Mautic ----

function expectMautic(res: HttpResult, what: string): void {
  if (res.status !== 200 && res.status !== 201) throw new Error(`Mautic: ${what}に失敗（HTTP ${res.status}: ${res.text.slice(0, 200)}）`);
}

/** campaign-planner の手順 3 のメールの入力（mautic_create_record の resources: emails。未公開・emailType と template・lists なし） */
export const templateEmailData = (input: { name: string; subject: string; html: string }): Record<string, unknown> => ({
  name: input.name,
  subject: input.subject,
  customHtml: input.html,
  emailType: "template",
  template: "mautic_code_mode",
  isPublished: false,
});

/** campaign-planner の手順 4 のキャンペーンの入力（resources: campaigns。未公開・email.send 1 つ・canvasSettings つき） */
export const campaignData = (input: { name: string; segmentId: number; emailId: number }): Record<string, unknown> => ({
  name: input.name,
  isPublished: false,
  lists: [{ id: input.segmentId }],
  events: [
    {
      id: "new_1",
      name: "メールを送る",
      type: "email.send",
      eventType: "action",
      order: 1,
      properties: { email: input.emailId, email_type: "marketing" },
      triggerMode: "immediate",
    },
  ],
  canvasSettings: {
    nodes: [
      { id: "lists", positionX: "600", positionY: "155" },
      { id: "new_1", positionX: "600", positionY: "317" },
    ],
    connections: [{ sourceId: "lists", targetId: "new_1", anchors: { source: "leadsource", target: "top" } }],
  },
});

/** mautic_create_record と同じ作成（POST /api/<resource>/new）。作ったものの id */
export async function createMauticRecord(resource: "emails" | "campaigns", data: Record<string, unknown>): Promise<number> {
  const key = resource === "emails" ? "email" : "campaign";
  const res = await mauticApi<Record<string, { id?: number; events?: { type?: string }[] }>>(`/${resource}/new`, { method: "POST", body: data });
  expectMautic(res, `${resource} の作成`);
  const record = res.json?.[key];
  if (typeof record?.id !== "number") throw new Error(`Mautic: 作った ${resource} の id が無い`);
  if (resource === "campaigns" && !(record.events ?? []).some((event) => event.type === "email.send")) {
    throw new Error("Mautic: キャンペーンにメールを送るイベント（email.send）が作られていない");
  }
  return record.id;
}

/** 消す（後片付け）。既に無ければ何もしない */
export async function deleteMauticRecord(resource: "emails" | "campaigns" | "segments", id: number): Promise<void> {
  const res = await mauticApi(`/${resource}/${id}/delete`, { method: "DELETE" });
  if (res.status !== 200 && res.status !== 404) throw new Error(`Mautic: ${resource} ${id} を消せない（HTTP ${res.status}）`);
}

/** キャンペーンの送信先（開発の状態の email-optin のセグメント。setup が作る。改善ループのキャンペーンはここにだけ送る。設計書 7.2） */
export function emailOptinSegmentId(): number {
  const id = Number(requireValue("MAUTIC_SEGMENT_ID_EMAIL_OPTIN"));
  if (!Number.isInteger(id) || id <= 0) throw new Error("状態の MAUTIC_SEGMENT_ID_EMAIL_OPTIN が正の整数でない（Mautic の setup をやり直す）");
  return id;
}

/** メールかキャンペーンが公開済みか（監視アプリの campaign-send が公開したかを確かめる） */
export async function mauticIsPublished(resource: "emails" | "campaigns", id: number): Promise<boolean> {
  const key = resource === "emails" ? "email" : "campaign";
  const res = await mauticApi<Record<string, { isPublished?: boolean | number }>>(`/${resource}/${id}`);
  expectMautic(res, `${resource} ${id} の読み取り`);
  const value = res.json?.[key]?.isPublished;
  return value === true || value === 1;
}

/** メールの一部の欄を書き換える（OK の後に人が Mautic でメールを直した場合の代わり。指紋が変わる） */
export async function patchMauticEmail(id: number, data: Record<string, unknown>): Promise<void> {
  const res = await mauticApi(`/emails/${id}/edit`, { method: "PATCH", body: data });
  expectMautic(res, `メール ${id} の更新`);
}

/**
 * お知らせを希望した it- のコンタクトを作り、送信先のセグメントに手で入れる（送信先を 1 件以上にし、届いたメールを MailHog で探せるように）。
 * email は example.com（配送されない。開発の Mautic は MailHog に送る）。コンタクトの id を返す
 */
export async function createOptinContact(email: string, segmentId: number): Promise<number> {
  const res = await mauticApi<{ contact?: { id?: number } }>("/contacts/new", { method: "POST", body: { firstname: "it", email, email_optin: 1 } });
  expectMautic(res, "コンタクトの作成");
  const id = res.json?.contact?.id;
  if (typeof id !== "number") throw new Error("Mautic: 作ったコンタクトの id が無い");
  try {
    const added = await mauticApi(`/segments/${segmentId}/contact/${id}/add`, { method: "POST", body: {} });
    expectMautic(added, "セグメントへのコンタクトの追加");
  } catch (error) {
    // 呼び出し側は id を受け取れず片づけられないので、ここで消す
    await deleteContact(id).catch(() => undefined);
    throw error;
  }
  return id;
}

/** 1x1 の PNG（テストの表紙） */
export const PIXEL_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

/**
 * 記事の下書きに表紙を結ぶ（article-cover の代わり。OpenAI を通さずに OK できる項目を作る）。
 * 書き込みトークン（Upload の upload と Article の update）で、article-cover と同じ API を使う。上げたファイルの id を返す（後片付け用）
 */
export async function attachTestCover(documentId: string, writeToken: string): Promise<number> {
  const form = new FormData();
  form.append("files", new Blob([new Uint8Array(PIXEL_PNG)], { type: "image/png" }), "it-cover.png");
  const uploaded = await fetch(`${DEV.strapi}/api/upload`, { method: "POST", headers: bearer(writeToken), body: form });
  const files = (await uploaded.json().catch(() => null)) as { id?: number }[] | null;
  const fileId = Array.isArray(files) ? files[0]?.id : undefined;
  if (uploaded.status !== 200 && uploaded.status !== 201) throw new Error(`Strapi: 表紙のアップロードに失敗（HTTP ${uploaded.status}）`);
  if (typeof fileId !== "number") throw new Error("Strapi: 上げた表紙の id が無い");
  const res = await http(`${DEV.strapi}/api/articles/${encodeURIComponent(documentId)}?status=draft`, {
    method: "PUT",
    headers: bearer(writeToken),
    body: { data: { cover: fileId } },
  });
  expectStatus(res, [200], "表紙の設定");
  return fileId;
}

/** セグメントの名前（画面に出す名前。項目の中身の segmentName と同じもの） */
export async function mauticSegmentName(id: number): Promise<string> {
  const res = await mauticApi<{ list?: { name?: string } }>(`/segments/${id}`);
  expectMautic(res, `セグメント ${id} の読み取り`);
  const name = res.json?.list?.name;
  if (typeof name !== "string") throw new Error(`Mautic: セグメント ${id} の名前が無い`);
  return name;
}

export { deleteContact };

/**
 * 開発の Mautic の cron の代わりに、公開済みのキャンペーンを 1 人のコンタクトにだけ動かす（キャンペーンへの追加 → イベントの実行）。
 * 開発の dev/serve.sh はキャンペーンの cron を回さないので、公開しただけでは送られない。--contact-id で it- のコンタクトだけに絞り、
 * セグメントにいるほかの開発のコンタクトには送らない（どちらにしても開発の Mautic の送信先は MailHog）
 */
export function runMauticCampaignFor(campaignId: number, contactId: number): void {
  const cwd = join(REPO_ROOT_DIR, "backend/mautic-system");
  for (const command of ["mautic:campaigns:rebuild", "mautic:campaigns:trigger"]) {
    try {
      execFileSync("php", ["bin/console", command, `--campaign-id=${campaignId}`, `--contact-id=${contactId}`, "--no-interaction"], {
        cwd,
        stdio: "pipe",
        timeout: 120_000,
      });
    } catch (error) {
      const stderr = String((error as { stderr?: Buffer | string }).stderr ?? "").trim().slice(0, 500);
      throw new Error(`開発の Mautic の ${command} が失敗した: ${stderr || (error instanceof Error ? error.message : "不明")}`);
    }
  }
}
