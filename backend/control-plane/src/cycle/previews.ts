// 周の項目の中身（preview）を、作用のジョブの成果物から組み立てる（cycle-collect が使う）。
// - 記事は本番の Strapi の下書き、メールとキャンペーンは本番の Mautic（参照専用）から読む。
// - 画面に出す文字は PII の形（メールアドレス・電話番号）を伏せ字にする。長い本文は切る。
// - 組み立てられないとき（設定が無い・成果物が無い・見つからない）は理由の文を返す（項目は準備中のまま）。
// - campaign は中身と一緒に指紋（fingerprint.ts。設計書 6.3）を作る。画面に出すメールの欄と指紋は同じ 1 回の読み取りから作る。
//   E-13 に「紹介する記事:」がある campaign は公開済みの記事を紹介するメールだけを持つ（introduces。2026-12-28）。
// - distributable（配布物）は紹介記事の下書きに、配布ファイル・公開版から無くなる種類・Plugin の要約を足す。
//   原稿の zip の有無が E-13 の「Plugin の変更」と合わないとき・改訂で作り直す種類の前の版のファイルが下書きに残るときは
//   中身を作らない。原稿の動画が下書きに付くまでと、原稿の表紙を結び終えるまでは、結ばれていないもの（url が null）に並べて OK を止める。
import { createHash } from "node:crypto";
import { join } from "node:path";
import {
  ATTACHED_KEY_PREFIX,
  AssetError,
  assetFileName,
  checkPluginBundleRecord,
  COVER_SOURCE,
  FILE_KEY_PREFIX,
  type Manifest,
  PLUGIN_SERVER_SOURCE_DIR,
  readManifest,
  readPluginSnapshot,
  VIDEO_SOURCE,
} from "../builtin/campaign-asset-upload.js";
import { CAMPAIGN_ASSETS_DIR } from "../constants/paths.js";
import type { CycleItemPreview, RunRecord } from "../contract.js";
import type { Proposal } from "../definitions/proposal.js";
import { IntegrationError } from "../integrations/http.js";
import { type MauticReader, campaignStateOf, emailStateOf } from "../integrations/mautic.js";
import { distributionMediaOf, type StrapiArticle, type StrapiClient } from "../integrations/strapi.js";
import { redactPii } from "../pii.js";
import { CREATED_PREFIX } from "../runner/output.js";
import type { CycleStore } from "../store/cycles.js";
import type { KvStore } from "../store/kv.js";
import { isSafeCodeFile } from "./commands.js";
import { MEDIA_KIND_LABEL, latestOf, parseDistributableHeader, parseDistributableIdentifier, publishedVersions } from "./distributable.js";
import { linksOnlyTo } from "./email-links.js";
import { campaignFingerprint, snapshotFrom } from "./fingerprint.js";
import { runGit } from "./git.js";
import { articlePublicUrl, siteBase } from "./urls.js";

/** 画面に出す記事の本文の上限（文字数） */
const BODY_MARKDOWN_MAX = 20_000;
/** 画面に出す動画の書き起こしの冒頭（文字数） */
const VIDEO_TRANSCRIPT_HEAD = 400;
const DIFF_STAT_MAX = 4_000;
const GIT_TIMEOUT_MS = 15_000;

export type PreviewOutcome<P extends CycleItemPreview> = { preview: P } | { note: string };

type ArticlePreview = Extract<CycleItemPreview, { kind: "article" }>;
type CampaignPreview = Extract<CycleItemPreview, { kind: "campaign" }>;
type CodePreview = Extract<CycleItemPreview, { kind: "code" }>;
type DistributablePreview = Extract<CycleItemPreview, { kind: "distributable" }>;
type MediaKind = DistributablePreview["lostKinds"][number];
type PluginSummary = NonNullable<DistributablePreview["plugin"]>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): string | null => (typeof value === "string" ? value : null);

/**
 * 実行の CREATED: の結果（種類 → 値）。output.ts が targetIds に入れた `created:<種類>=<値>` と、
 * 要約の 1 行に書かれてしまった `CREATED: <種類>=<値>` の両方から取る。
 */
export function createdOf(run: Pick<RunRecord, "targetIds" | "summary">): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (kind: string, value: string) => {
    const values = out.get(kind) ?? [];
    if (!values.includes(value)) out.set(kind, [...values, value]);
  };
  for (const id of run.targetIds) {
    if (!id.startsWith(CREATED_PREFIX)) continue;
    const [kind, ...rest] = id.slice(CREATED_PREFIX.length).split("=");
    if (kind && rest.length > 0) add(kind, rest.join("="));
  }
  for (const match of (run.summary ?? "").matchAll(/CREATED:\s*([a-z]+)=([^\s。、]+)/g)) {
    const kind = match[1]!;
    for (const value of kind === "files" ? match[2]!.split(",") : [match[2]!]) {
      // 要約の長さの上限で値の途中が切れたもの（末尾が「…」）は、別の ID として読まない
      if (!value.endsWith("…")) add(kind === "files" ? "file" : kind, value.trim());
    }
  }
  return out;
}

/** Strapi のメディアの URL を絶対 URL にする（frontend/verdant-virgo の media.ts の toAbsoluteMediaUrl と同じ） */
function absoluteMediaUrl(url: string, strapiBaseUrl: string): string {
  return /^https?:\/\//.test(url) ? url : new URL(url, strapiBaseUrl).toString();
}

const DISTRIBUTION_EXT: Record<string, string> = { "application/zip": ".zip", "application/pdf": ".pdf" };

/**
 * 配布ファイル（zip・PDF）の公開サイトでのパス。frontend/verdant-virgo の blog/lib/files.ts の toDistributionFile と同じ式
 * （/files/<Strapi の URL のパスの sha256 の先頭 16 桁>/<名前>）。あちらを変えたらここも変える。
 */
export function distributionHref(media: { url: string; name: string | null; mime: string }, strapiBaseUrl: string): string | null {
  const ext = DISTRIBUTION_EXT[media.mime];
  if (!ext) return null;
  const source = absoluteMediaUrl(media.url, strapiBaseUrl);
  const pathname = new URL(source).pathname;
  const raw = media.name?.trim() || pathname.split("/").pop() || "download";
  const safe = raw.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+/, "").replace(/\.{2,}/g, ".") || "download";
  const name = safe.toLowerCase().endsWith(ext) ? safe : `${safe}${ext}`;
  const hash = createHash("sha256").update(pathname).digest("hex").slice(0, 16);
  return `/files/${hash}/${name}`;
}

/** 下書きの blocks から、本文（Markdown）を組み立てる。伏せ字と切り詰めの前の全文（支える記事のリンクの確かめに使う） */
export function markdownOf(article: StrapiArticle, strapiBaseUrl: string): string {
  const parts: string[] = [];
  for (const block of article.blocks) {
    const component = str(block.__component);
    if (component === "shared.rich-text") {
      const body = str(block.body);
      if (body) parts.push(body.trim());
    } else if (component === "shared.quote") {
      const lines = [str(block.title), str(block.body)].filter((line): line is string => !!line);
      if (lines.length > 0) parts.push(lines.map((line) => `> ${line}`).join("\n"));
    } else if (component === "shared.media" && isRecord(block.file)) {
      const url = str(block.file.url);
      const name = str(block.file.name) ?? "ファイル";
      if (url) parts.push(str(block.file.mime)?.startsWith("image/") ? `![${name}](${absoluteMediaUrl(url, strapiBaseUrl)})` : `[配布ファイル: ${name}]`);
    } else if (component === "shared.video") {
      // 動画そのものは画面に出さない。承認の判断に要る題名・長さ・説明・書き起こしの冒頭だけ（2026-12-25 のレビューの 5）
      const title = str(block.title)?.trim() || "（題名なし）";
      const seconds = typeof block.duration_seconds === "number" && Number.isFinite(block.duration_seconds) ? `（${Math.round(block.duration_seconds)}秒）` : "";
      const lines = [`[動画: ${title}${seconds}]`];
      const description = str(block.description)?.trim();
      if (description) lines.push(description);
      const transcript = str(block.transcript)?.trim();
      if (transcript) {
        const head = transcript.length > VIDEO_TRANSCRIPT_HEAD ? `${transcript.slice(0, VIDEO_TRANSCRIPT_HEAD - 1)}…` : transcript;
        lines.push(`書き起こし（冒頭）:\n${head.split("\n").map((line) => `> ${line}`).join("\n")}`);
      }
      parts.push(lines.join("\n\n"));
    }
  }
  return parts.join("\n\n");
}

/** 画面に出す本文。伏せ字にして、長ければ切る */
function bodyOf(article: StrapiArticle, strapiBaseUrl: string): string {
  const text = markdownOf(article, strapiBaseUrl);
  return redactPii(text.length > BODY_MARKDOWN_MAX ? `${text.slice(0, BODY_MARKDOWN_MAX - 1)}…` : text).text;
}

export interface PreviewSources {
  strapi: StrapiClient | null;
  strapiBaseUrl: string | null;
  mautic: MauticReader | null;
  siteUrl: string | null;
  worktree: string;
  /** 監視アプリのデータディレクトリ（Plugin の束ねの記録の照合） */
  dataDir: string;
  /** 確かめ済みの配布物の版（改訂の記事の照合） */
  cycles: Pick<CycleStore, "listItemsByKind">;
  kv: Pick<KvStore, "get">;
  /** article-cover の cover-pending の印（documentId → ファイル ID） */
  coverPending: Map<string, number>;
  /** campaign-asset-upload の asset の印（proposal_id → ファイル ID） */
  uploadedAssets: Map<string, Set<number>>;
  signal: AbortSignal;
}

/** 記事の下書きから article の中身を作る */
export async function articlePreview(documentId: string, src: PreviewSources): Promise<PreviewOutcome<ArticlePreview> & { article?: StrapiArticle }> {
  if (!src.strapi || !src.strapiBaseUrl) return { note: "Strapi の読み取りの設定が無いため、記事の中身を読めない" };
  const article = await src.strapi.getArticle(documentId, "draft", src.signal);
  if (!article) return { note: `記事の下書き（${documentId}）が Strapi に無い` };
  return {
    article,
    preview: {
      kind: "article",
      documentId,
      slug: article.slug ?? "",
      titleText: redactPii(article.title ?? "").text,
      description: redactPii(article.description ?? "").text,
      coverUrl: article.cover?.url ? absoluteMediaUrl(article.cover.url, src.strapiBaseUrl) : null,
      bodyMarkdown: bodyOf(article, src.strapiBaseUrl),
      coverPendingFileId: article.cover ? null : (src.coverPending.get(documentId) ?? null),
      draftUpdatedAt: article.updatedAt,
    },
  };
}

/** 作業場の原稿の置き場（campaign-assets/<proposal_id>） */
const manuscriptDir = (src: PreviewSources, proposalId: string): string => join(src.worktree, CAMPAIGN_ASSETS_DIR, proposalId);

/**
 * 記事に結ばれた配布ファイルと、まだ結ばれていない（原稿・アップロード済み）ものの一覧。
 * manifest が null（原稿が無い・読めない）のときは、記事に結ばれたものとアップロードの印だけで出す
 */
function campaignAssets(proposalId: string, article: StrapiArticle, src: PreviewSources, manifest: Manifest | null): CampaignPreview["assets"] {
  const base = src.strapiBaseUrl!;
  const attached = new Map<number, { name: string; url: string | null }>();
  for (const block of article.blocks) {
    if (str(block.__component) !== "shared.media" || !isRecord(block.file) || typeof block.file.id !== "number") continue;
    const url = str(block.file.url);
    const mime = str(block.file.mime) ?? "";
    const href = url ? distributionHref({ url, name: str(block.file.name), mime }, base) : null;
    if (href) attached.set(block.file.id, { name: str(block.file.name) ?? href.split("/").pop()!, url: src.siteUrl ? `${siteBase(src.siteUrl)}${href}` : null });
  }
  const assets = [...attached.values()];
  const listed = new Set(attached.keys());
  // 原稿（manifest.yaml）にあって、まだ記事に結ばれていないファイル
  for (const file of manifest?.files ?? []) {
    const name = assetFileName(file);
    const fileId = Number(src.kv.get(`${FILE_KEY_PREFIX}${proposalId}:${name}`));
    if (Number.isInteger(fileId) && fileId > 0 && listed.has(fileId)) continue;
    assets.push({ name, url: null });
    if (Number.isInteger(fileId) && fileId > 0) listed.add(fileId);
  }
  // 原稿があれば上の印で足りる。実行の記録には、原稿を直して上げ直す前の古いファイルも残っている
  if (manifest === null) {
    for (const fileId of src.uploadedAssets.get(proposalId) ?? []) {
      if (!listed.has(fileId)) assets.push({ name: `ファイル id ${fileId}`, url: null });
    }
  }
  return assets;
}

/**
 * 指紋（キャンペーンの lists がちょうど 1 つのときだけ）。lists が 1 つでない・セグメントを読めない・応答の形が違う・A/B か翻訳のメールである・配信の設定のページがあるときは null
 * （中身は出すが、OK できない。approveCycleItem）
 */
async function fingerprintOf(rawEmail: Record<string, unknown>, rawCampaign: Record<string, unknown>, segmentIds: number[], mautic: MauticReader): Promise<string | null> {
  if (segmentIds.length !== 1) return null;
  let rawSegment: Record<string, unknown> | null;
  try {
    rawSegment = await mautic.getRaw("segments", segmentIds[0]!);
  } catch (error) {
    if (error instanceof IntegrationError) return null;
    throw error;
  }
  const snapshot = rawSegment ? snapshotFrom(rawEmail, rawCampaign, rawSegment) : null;
  return snapshot ? campaignFingerprint(snapshot) : null;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

const MEDIA_KINDS: readonly MediaKind[] = ["zip", "pdf", "video"];
/** 記事の blocks にある配布のファイル（種類と id） */
const distributionsOf = (article: StrapiArticle) => article.blocks.flatMap((block) => distributionMediaOf(block) ?? []);
/** 記事の blocks にある配布の種類 */
const mediaKindsOf = (article: StrapiArticle): Set<MediaKind> => new Set(distributionsOf(article).map((media) => media.kind));

/** 公開版にあって下書きに無い種類（公開すると公開サイトから無くなる）。公開版が無ければ（新規）空 */
function lostKindsOf(published: StrapiArticle | null, draft: StrapiArticle): MediaKind[] {
  if (!published) return [];
  const [before, after] = [mediaKindsOf(published), mediaKindsOf(draft)];
  return MEDIA_KINDS.filter((kind) => before.has(kind) && !after.has(kind));
}

/** campaign-asset-upload がこの E-13 のいまの原稿から上げた配布ファイルの id（印が無いものは 0。Strapi の id は 1 から）。動画は原稿に video があるときだけ */
function uploadedFileIds(proposalId: string, src: PreviewSources, manifest: Manifest): Set<number> {
  const names = [...manifest.files.map(assetFileName), ...(manifest.video ? [VIDEO_SOURCE] : [])];
  return new Set(names.map((name) => Number(src.kv.get(`${FILE_KEY_PREFIX}${proposalId}:${name}`))));
}

/**
 * 下書きの配布ファイルのうち、この E-13 が上げたものでも、公開版にあるもの（引き継いだもの・もとからあるもの）でもないもの。
 * 差し戻した版のファイルが同じ記事の下書きに残ると、公開版に無いので staleKindsOf では見つからない。
 * 引き継ぎは印（attached:<pid>:carry:<種類>）ではなく公開版の id で見る（印は種類までなので、同じ種類の別のファイルを見分けられない）
 */
function foreignFilesOf(proposalId: string, published: StrapiArticle | null, draft: StrapiArticle, src: PreviewSources, manifest: Manifest): string[] {
  const known = new Set([...uploadedFileIds(proposalId, src, manifest), ...(published ? distributionsOf(published).map((media) => media.fileId) : [])]);
  return draft.blocks.flatMap((block) => {
    const media = distributionMediaOf(block);
    if (!media || known.has(media.fileId)) return [];
    const name = isRecord(block.file) ? str(block.file.name) : null;
    return [redactPii(`${name ?? MEDIA_KIND_LABEL[media.kind]}（id ${media.fileId}）`).text];
  });
}

/**
 * 原稿で作り直す種類（files の形式と video）のうち、公開版と同じファイルが下書きに残っているもの（公開すると新旧が並ぶ）。
 * このジョブが上げたファイルは数えない（公開した後の読み直しでは、下書きと公開版が同じ新しいファイルになる）。
 * carry_over の種類は作り直す種類と重ならない（原稿の検査が拒む）
 */
function staleKindsOf(proposalId: string, published: StrapiArticle, draft: StrapiArticle, src: PreviewSources, manifest: Manifest): MediaKind[] {
  const renewed = new Set<MediaKind>([...manifest.files.map((file) => file.format), ...(manifest.video ? (["video"] as const) : [])]);
  const uploaded = uploadedFileIds(proposalId, src, manifest);
  const before = new Set(distributionsOf(published).map((media) => media.fileId));
  const stale = distributionsOf(draft).filter((media) => before.has(media.fileId) && !uploaded.has(media.fileId));
  return MEDIA_KINDS.filter((kind) => renewed.has(kind) && stale.some((media) => media.kind === kind));
}

/** MCP サーバの原稿の registerTool("<名前>" */
const REGISTER_TOOL = /registerTool\(\s*["'`]([A-Za-z0-9_.-]+)["'`]/g;
const SKILL_PATH = /^skills\/([^/]+)\/SKILL\.md$/;
const UTF8 = new TextDecoder("utf-8");

const sortedUnique = (values: string[]): string[] => [...new Set(values.map((value) => redactPii(value).text))].sort();

/** 作業場の原稿（campaign-assets/<proposal_id>/plugin）の要約。原稿が無い・読めないときは null */
async function pluginSummaryOf(proposalId: string, src: PreviewSources): Promise<PluginSummary | null> {
  try {
    const snapshot = await readPluginSnapshot(join(manuscriptDir(src, proposalId), "plugin"));
    const { files } = snapshot;
    const data = files.get("plugin.json");
    if (!data) return null;
    const manifest: unknown = JSON.parse(UTF8.decode(data));
    if (!isRecord(manifest)) return null;
    const [name, version] = [str(manifest.name), str(manifest.version)];
    if (!name || !version) return null;
    const paths = [...files.keys()];
    const tools = paths
      .filter((path) => path.startsWith(`${PLUGIN_SERVER_SOURCE_DIR}/`))
      .flatMap((path) => [...UTF8.decode(files.get(path)).matchAll(REGISTER_TOOL)].map((match) => match[1]!));
    // 束ね待ち（server/src があって dist が無い）は stale に含まれる。MCP サーバの無い Plugin は none
    const record = await checkPluginBundleRecord(snapshot, src.dataDir, proposalId);
    return {
      name: redactPii(name).text,
      version: redactPii(version).text,
      skills: sortedUnique(paths.flatMap((path) => SKILL_PATH.exec(path)?.[1] ?? [])),
      mcpTools: sortedUnique(tools),
      bundle: record.kind === "ok" ? "ready" : record.kind === "stale" ? "waiting" : "none",
    };
  } catch {
    // 原稿は作業場のエージェントが書いたもの。読めない・JSON でない・大きすぎるときは要約を出さない（中身のほかの欄は出す）
    return null;
  }
}

/**
 * campaign-asset-upload がこの E-13 の表紙を下書きに結び終えたか（結んだ印）。結ぶ前は前の版の表紙が残っていると「表紙あり」に見える。
 * 結んだ後に人が差し替えた表紙は止めない（表紙が空なら service.ts が止める）
 */
function hasAttachedCover(proposalId: string, src: PreviewSources): boolean {
  return src.kv.get(`${ATTACHED_KEY_PREFIX}${proposalId}:${COVER_SOURCE}`) !== null;
}

/** 原稿の動画（この E-13 のアップロードのファイル）が下書きに結ばれているか。前の版の動画は数えない */
function hasUploadedVideo(proposalId: string, article: StrapiArticle, src: PreviewSources): boolean {
  const fileId = Number(src.kv.get(`${FILE_KEY_PREFIX}${proposalId}:${VIDEO_SOURCE}`));
  return article.blocks.some((block) => str(block.__component) === "shared.video" && isRecord(block.file) && block.file.id === fileId);
}

/**
 * distributable-builder の成果物（紹介記事の下書き・原稿）から distributable の中身を作る。
 * 原稿を読めない・改訂なのに前の版の記事でないときは中身を作らない（OK させない）
 */
export async function distributablePreview(proposal: Proposal, documentId: string, src: PreviewSources): Promise<PreviewOutcome<DistributablePreview>> {
  const target = parseDistributableIdentifier(proposal.target.identifier);
  const header = parseDistributableHeader(proposal.change.description);
  if (!target || !header) return { note: "E-13 の識別子か、change.description の先頭の 3 行（読者・版・Plugin の変更）を読めない" };
  // SITE_URL が無いと配布ファイルの URL が作れず、「記事に結ばれていない」と取り違える
  if (!src.siteUrl) return { note: "SITE_URL が無いため、配布ファイルの URL を組み立てられない" };
  // 改訂は前の版の記事を直す。前の版は、自分より小さい確かめ済みの最大の版（自分が確かめ済みになっていても変わらない。
  // 間の版は却下・差し戻しで抜けることがあるので、自分の版 − 1 とは限らない）
  if (header.edition === "revision") {
    const previous = latestOf(publishedVersions(src.cycles).filter((entry) => entry.theme === target.theme && entry.version < target.version));
    if (!previous) return { note: `改訂だが、前の版（版 ${target.version} より前）の確かめ済みの記録が無い` };
    if (previous.documentId !== documentId) return { note: `改訂だが、作られた記事が前の版の記事（${previous.documentId}）と違う` };
  }
  const article = await articlePreview(documentId, src);
  if ("note" in article) return article;
  if (!article.preview.slug) return { note: "配布物の紹介記事に slug が無い" };
  const proposalId = proposal.proposal_id;
  // 原稿が無いと、配るはずのファイルが分からない（前の版のファイルが下書きに残っていると「結ばれている」に見える）
  let manifest: Manifest;
  try {
    manifest = await readManifest(manuscriptDir(src, proposalId));
  } catch (error) {
    const reason = error instanceof AssetError ? redactPii(error.message).text : "manifest.yaml の読み取りに失敗した";
    return { note: `配布物の原稿を読めない（${reason}）` };
  }
  // zip の有無が合わないと、前の版の zip のまま（または変えないはずの zip を作り直して）OK できてしまう
  const hasZip = manifest.files.some((file) => file.format === "zip");
  if (header.pluginChanged && !hasZip) return { note: "E-13 は「Plugin の変更: あり」だが、原稿（manifest.yaml）の files に zip が無い" };
  if (!header.pluginChanged && hasZip) return { note: "E-13 は「Plugin の変更: なし」だが、原稿（manifest.yaml）の files に zip がある（前の版の zip は carry_over で引き継ぐ）" };
  // 公開版を読めない（404 でない誤り）ときは例外のままにする（「無くなるものは無い」と扱わない）
  const published = await src.strapi!.getArticle(documentId, "published", src.signal);
  if (header.edition === "revision" && !published) return { note: "改訂なのに、公開中の記事が無い" };
  if (header.edition === "revision") {
    const stale = staleKindsOf(proposalId, published!, article.article!, src, manifest);
    // 空白は、英字の名前（zip・PDF）と日本語の間にだけ入れる
    const names = stale.map((kind) => MEDIA_KIND_LABEL[kind]).join("・").replace(/^(?=[A-Za-z])/, " ").replace(/(?<=[A-Za-z])$/, " ");
    if (stale.length > 0) return { note: `前の版の${names}が下書きに残っている（本文の更新で外す）` };
  }
  const assets = campaignAssets(proposalId, article.article!, src, manifest);
  if (manifest.video && !hasUploadedVideo(proposalId, article.article!, src)) assets.push({ name: VIDEO_SOURCE, url: null });
  // 表紙は campaign-asset-upload が OK の前に付ける。前の版の表紙が残っていると「表紙あり」に見えるので、結び終えるまで止める
  if (manifest.cover && !hasAttachedCover(proposalId, src)) assets.push({ name: COVER_SOURCE, url: null });
  return {
    preview: {
      ...article.preview,
      kind: "distributable",
      theme: target.theme,
      version: target.version,
      reader: header.reader,
      pluginChanged: header.pluginChanged,
      assets,
      lostKinds: lostKindsOf(published, article.article!),
      foreignFiles: foreignFilesOf(proposalId, published, article.article!, src, manifest),
      plugin: await pluginSummaryOf(proposalId, src),
    },
  };
}

/** campaign のメールがリンクする記事。draft は、作用のジョブが下書きを作った旧い形だけが持つ */
interface CampaignArticle {
  documentId: string;
  slug: string;
  draft: { article: StrapiArticle; coverUrl: string | null; coverPendingFileId: number | null } | null;
}

/** 旧い形: 作用のジョブが作った記事の下書き */
async function createdArticle(documentId: string, src: PreviewSources): Promise<CampaignArticle | { note: string }> {
  const outcome = await articlePreview(documentId, src);
  if ("note" in outcome) return outcome;
  const { slug, coverUrl, coverPendingFileId } = outcome.preview;
  if (!slug) return { note: "キャンペーンの記事に slug が無い" };
  return { documentId, slug, draft: { article: outcome.article!, coverUrl, coverPendingFileId: coverPendingFileId ?? null } };
}

/** 新しい形: 公開済みの記事（slug で引く） */
async function introducedArticle(slug: string, src: PreviewSources): Promise<CampaignArticle | { note: string }> {
  if (!src.strapi) return { note: "Strapi の読み取りの設定が無いため、紹介する記事を読めない" };
  const article = (await src.strapi.listPublishedArticles(src.signal)).find((candidate) => candidate.slug === slug);
  return article ? { documentId: article.documentId, slug, draft: null } : { note: `紹介する記事（/blog/${slug}/）が公開されていない` };
}

/**
 * campaign-planner の成果物（メール・キャンペーン。旧い形は記事も）から campaign の中身を作る。
 * introducedSlug は E-13 の「紹介する記事:」の slug（公開済みの記事を紹介する形）。null は旧い形
 */
export async function campaignPreview(
  proposalId: string,
  created: Map<string, string[]>,
  segmentHint: string | null,
  src: PreviewSources,
  introducedSlug: string | null,
): Promise<PreviewOutcome<CampaignPreview>> {
  const documentId = created.get("article")?.[0];
  const emailId = Number(created.get("email")?.[0]);
  const campaignId = Number(created.get("campaign")?.[0]);
  if ((introducedSlug === null && !documentId) || !Number.isInteger(emailId) || !Number.isInteger(campaignId)) {
    const needed = introducedSlug === null ? "記事・メール・キャンペーン" : "メール・キャンペーン";
    return { note: `作用のジョブの結果に${needed}の ID がそろっていない（CREATED: の行が無い）` };
  }
  if (!src.mautic) return { note: "Mautic の読み取りの設定（CONTROL_MAUTIC_*）が無いため、メールとキャンペーンの中身を読めない" };
  if (!src.siteUrl) return { note: "SITE_URL が無いため、メールのリンク先を組み立てられない" };
  const article = introducedSlug === null ? await createdArticle(documentId!, src) : await introducedArticle(introducedSlug, src);
  if ("note" in article) return article;
  // 画面に出す欄と指紋を同じ読み取りから作る（別々に読むと、その間の変更で画面と指紋がずれる）
  const [rawEmail, rawCampaign] = [await src.mautic.getRaw("emails", emailId), await src.mautic.getRaw("campaigns", campaignId)];
  if (!rawEmail) return { note: `Mautic にメール（id ${emailId}）が無い` };
  if (!rawCampaign) return { note: `Mautic にキャンペーン（id ${campaignId}）が無い` };
  const [email, campaign] = [emailStateOf(rawEmail), campaignStateOf(rawCampaign)];
  // 承認するのは、キャンペーンが送るメール（email.send のイベントの properties.email）が作ったメールと同じときだけ（I4）。
  // イベントが無い・別のメールを送るイベントがあるときは、画面で確かめたメールと送られるメールがずれるので中身を作らない
  const sends = campaign.emailSendIds ?? [];
  if (sends.length === 0) return { note: `キャンペーン（id ${campaignId}）にメールを送るイベント（email.send）が無い` };
  const others = [...new Set(sends.filter((id) => id !== emailId))];
  if (others.length > 0) {
    const ids = others.map((id) => (id < 0 ? "不明" : String(id))).join("・");
    return { note: `キャンペーン（id ${campaignId}）が、作ったメール（id ${emailId}）以外のメール（id ${ids}）を送る` };
  }
  const segmentIds = campaign.segmentIds ?? [];
  const segments = [];
  for (const id of segmentIds) {
    const segment = await src.mautic.getSegment(id);
    if (segment) segments.push(segment);
  }
  const counted = segments.filter((segment) => typeof segment.count === "number");
  const utm = new URLSearchParams({ utm_source: "mautic", utm_medium: "email", utm_campaign: proposalId });
  const linkUrl = `${articlePublicUrl(src.siteUrl, article.slug)}?${utm.toString()}`;
  // 公開済みの記事を紹介するメールは、記事を作った側と食い違わないように、本文のリンク先が紹介する記事かを確かめる
  if (introducedSlug !== null && !linksOnlyTo(text(rawEmail.customHtml), linkUrl)) {
    return { note: "メールのリンク先が紹介する記事の URL と違う" };
  }
  return {
    preview: {
      kind: "campaign",
      ...(introducedSlug !== null ? { introduces: true as const } : {}),
      articleDocumentId: article.documentId,
      linkUrl,
      emailId,
      emailSubject: redactPii(email.subject ?? "").text,
      emailBody: email.bodyText ?? "",
      // 差出人の名前は伏せ字を通す。アドレスは送信元（自社の SES の ID）なので、確かめられるようそのまま出す
      fromName: redactPii(text(rawEmail.fromName)).text,
      fromAddress: text(rawEmail.fromAddress),
      campaignId,
      segmentId: segmentIds.length === 1 ? segmentIds[0]! : null,
      segmentName: segments.map((segment) => segment.name).filter((name) => !!name).join("・") || segmentHint || "（不明）",
      // 件数を読めないときは -1（画面で「不明」と出す。0 件と取り違えない）
      segmentCount: counted.length > 0 ? counted.reduce((sum, segment) => sum + segment.count!, 0) : -1,
      fingerprint: await fingerprintOf(rawEmail, rawCampaign, segmentIds, src.mautic),
      // 公開済みの記事を紹介する形は、表紙と配布ファイルを持たない（配布物の項目が確かめる）
      // 旧い形は、原稿が無い（配布ファイルを作らないキャンペーン）・読めないときも、記事に結ばれたものとアップロードの印で出す
      assets: article.draft
        ? campaignAssets(proposalId, article.draft.article, src, await readManifest(manuscriptDir(src, proposalId)).catch(() => null))
        : [],
      coverPendingFileId: article.draft?.coverPendingFileId ?? null,
      coverUrl: article.draft?.coverUrl ?? null,
    },
  };
}

/** design-implementer の成果物（変えたファイル）から code の中身を作る。差分の要約は作業ツリーの git diff --stat（参照だけ） */
export async function codePreview(proposalId: string, files: string[], worktree: string, signal: AbortSignal): Promise<PreviewOutcome<CodePreview>> {
  const safe = [...new Set(files)].filter(isSafeCodeFile);
  if (safe.length === 0) return { note: "作用のジョブの結果に、公開サイトのファイル（CREATED: files=）が無い" };
  const run = (args: string[]) => runGit(worktree, args, { timeoutMs: GIT_TIMEOUT_MS, signal, maxBuffer: 1024 * 1024 });
  const stat = await run(["diff", "--stat", "HEAD", "--", ...safe]);
  const status = await run(["status", "--porcelain", "--", ...safe]);
  let diffStat: string;
  if (!stat.ok || !status.ok) {
    diffStat = "作業場の差分を読めなかった";
  } else {
    const untracked = status.stdout.split("\n").filter((line) => line.startsWith("??")).length;
    diffStat =
      [stat.stdout.trim(), untracked > 0 ? `新規（未追跡）のファイル ${untracked} 件` : null].filter((line) => !!line).join("\n") ||
      "差分が見つからない（コミット済みか、ファイルが無い）";
  }
  return { preview: { kind: "code", proposalId, files: safe, diffStat: diffStat.slice(0, DIFF_STAT_MAX) } };
}

/** 承認済みの E-13 の target.identifier（`segment:<名前>#<slug>`。Ruling 6）からセグメントの名前 */
export function segmentNameOf(identifier: string): string | null {
  const match = /^segment:([^#]+)(?:#.*)?$/.exec(identifier);
  return match?.[1]?.trim() || null;
}
