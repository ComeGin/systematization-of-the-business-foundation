// 公開サイトから配るファイル（zip・PDF・動画の mp4。DD-05 の 1.5.3）。
// - 公開記事の shared.media のファイルが zip か PDF なら、ビルドで Strapi から取得して dist/files/<hash>/<name> に置き、
//   ページはそのパスにリンクする（公開ページから Strapi・S3 へのリクエストを出さない。1.5.4 の検査はそのまま効く）。
// - 公開記事の shared.video の動画は video/mp4 だけを同じ仕組みで dist/files/ に取り込み、<video> の再生元にする（2026-12-25。ADR-37）。
// - 大きさの上限は zip・PDF が 20 MB、mp4 が 50 MB。ほかの mime（webm などの動画）は従来どおり StrapiBuildError。
// - <hash> は Strapi の URL のパス（アップロードごとに変わる）から作る。取得しなくても href を決められる。
// - 取得は src/pages/files/[hash]/[name].ts の静的エンドポイントが行う（dev では要求のときに取る）。
import { createHash } from "node:crypto";
import { StrapiBuildError, strapiDownload } from "./strapi";
import type { Article, DistributionFile, StrapiMedia } from "./types";

/** zip・PDF の 1 ファイルの大きさの上限。backend/control-plane の campaign-asset-upload の MAX_ASSET_BYTES と同じ */
export const MAX_DISTRIBUTION_BYTES = 20 * 1024 * 1024;

/** 動画（mp4）の 1 ファイルの大きさの上限（ADR-37。campaign-asset-upload の mp4 の上限と同じ値） */
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

/** shared.media からダウンロードのリンクにする形式 */
export const DISTRIBUTION_MIMES = [
  "application/zip",
  "application/pdf",
] as const;

/** shared.video で自サイトから配る動画の形式。これ以外の動画はビルドを止める */
export const VIDEO_MIME = "video/mp4" as const;

export function isDistributionMime(
  mime: string | null | undefined,
): mime is (typeof DISTRIBUTION_MIMES)[number] {
  return (DISTRIBUTION_MIMES as readonly string[]).includes(mime ?? "");
}

const EXTENSION: Record<DistributionFile["mime"], string> = {
  "application/zip": ".zip",
  "application/pdf": ".pdf",
  "video/mp4": ".mp4",
};

/** 形式ごとの大きさの上限（バイト） */
export function maxBytesOf(mime: DistributionFile["mime"]): number {
  return mime === VIDEO_MIME ? MAX_VIDEO_BYTES : MAX_DISTRIBUTION_BYTES;
}

const toMb = (bytes: number) => bytes / 1024 / 1024;

/**
 * Strapi のメディアの size（KB）をバイトにする。Strapi の size は @strapi/utils の bytesToKbytes（バイト ÷ 1000 を小数 2 桁に丸めたもの）なので
 * 1000 を掛ける（1024 ではない。2026-12-25 のレビューの 3。@strapi/utils/dist/file.js で確認）
 */
export function strapiSizeToBytes(sizeKb: number): number {
  return Math.round(sizeKb * 1000);
}

/** URL の部分に使える名前にする（英数字・ピリオド・ハイフン・アンダースコアだけ）。拡張子が mime と合わなければ付ける */
function fileNameOf(
  media: StrapiMedia,
  mime: DistributionFile["mime"],
): string {
  const raw =
    media.name?.trim() ||
    new URL(media.url, "https://example.invalid").pathname.split("/").pop() ||
    "download";
  const safe =
    raw
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^[-.]+/, "")
      .replace(/\.{2,}/g, ".") || "download";
  return safe.toLowerCase().endsWith(EXTENSION[mime])
    ? safe
    : `${safe}${EXTENSION[mime]}`;
}

/**
 * zip・PDF・mp4 のメディアを配布ファイルにする。大きさの上限（Strapi の size〈KB＝バイト÷1000〉をバイトにして比べる）を超えていれば StrapiBuildError。
 * Strapi の URL は絶対 URL にして sourceUrl に持つ（ビルドの取得にだけ使う）。
 */
export function toDistributionFile(
  media: StrapiMedia,
  mime: DistributionFile["mime"],
  where: string,
  absoluteUrl: (url: string) => string,
): DistributionFile {
  const max = maxBytesOf(mime);
  if (typeof media.size === "number" && strapiSizeToBytes(media.size) > max) {
    throw new StrapiBuildError(
      `${where} のファイルが上限（${toMb(max)} MB）を超えています（${toMb(strapiSizeToBytes(media.size)).toFixed(1)} MB）。` +
        (mime === VIDEO_MIME
          ? "動画を書き出し直して（解像度か画質を下げる）、Strapi の動画を差し替えてください。"
          : "ファイルを小さくして、Strapi のファイルを差し替えてください。"),
    );
  }
  const sourceUrl = absoluteUrl(media.url);
  const hash = createHash("sha256")
    .update(new URL(sourceUrl).pathname)
    .digest("hex")
    .slice(0, 16);
  const name = fileNameOf(media, mime);
  return {
    href: `/files/${hash}/${name}`,
    hash,
    name,
    mime,
    sizeKb: typeof media.size === "number" ? media.size : null,
    sourceUrl,
  };
}

/** 記事に添えられた配布ファイルと動画（href で重複を除く） */
export function collectDistributionFiles(
  articles: readonly Article[],
): DistributionFile[] {
  const byHref = new Map<string, DistributionFile>();
  for (const article of articles) {
    for (const block of article.blocks) {
      if (block.__component === "shared.media" && block.download)
        byHref.set(block.download.href, block.download);
      if (block.__component === "shared.video" && block.video)
        byHref.set(block.video.href, block.video);
    }
  }
  return [...byHref.values()];
}

/** Strapi から配布ファイルを取得する（形式ごとの上限を超えたら StrapiBuildError） */
export function downloadDistributionFile(
  file: DistributionFile,
): Promise<Uint8Array<ArrayBuffer>> {
  const what =
    file.mime === VIDEO_MIME
      ? `動画「${file.name}」`
      : `配布ファイル「${file.name}」`;
  return strapiDownload(file.sourceUrl, maxBytesOf(file.mime), what);
}

/**
 * 表示用の大きさ（例: 2.3 MB・480 KB）。sizeKb は Strapi の size（バイト÷1000）。上限（20 MB・50 MB）と同じ 1024 の単位で出す。
 * size が無ければ null
 */
export function formatFileSize(sizeKb: number | null): string | null {
  if (sizeKb === null) return null;
  const bytes = strapiSizeToBytes(sizeKb);
  return bytes >= 1024 * 1024
    ? `${toMb(bytes).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** 形式の表示名（mime ごと。zip・PDF・mp4 のほかは配布ファイルにならない） */
const KIND_LABEL: Record<DistributionFile["mime"], string> = {
  "application/zip": "ZIP",
  "application/pdf": "PDF",
  "video/mp4": "MP4",
};

/** 配布ファイル（zip・PDF・mp4）の形式と大きさの表示（例: ZIP・2.3 MB）。本文のリンクと 8-6 の案内のボタンが同じ書き方を使う */
export function fileDetail(file: DistributionFile): string {
  const kind = KIND_LABEL[file.mime];
  const size = formatFileSize(file.sizeKb);
  return size ? `${kind}・${size}` : kind;
}

/**
 * 本文の最初の配布ファイル（zip・PDF）のリンクの段落の id（2026-12-25）。配布ファイルのある記事の 8-6（dl_article_file_inline）がここへ移る。
 * ArticleBlocks が最初の 1 つだけに付ける（h2 の id は section-N なので重ならない）
 */
export const ARTICLE_FILE_ANCHOR_ID = "article-file";

/** 動画の長さの表示（例: 1分15秒・45秒）。null なら null */
export function formatDuration(
  seconds: number | null | undefined,
): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0)
    return null;
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (minutes === 0) return `${rest}秒`;
  return rest === 0 ? `${minutes}分` : `${minutes}分${rest}秒`;
}

/** 動画の長さの ISO 8601（VideoObject の duration。例: 75 秒 → PT1M15S）。null なら null */
export function isoDuration(seconds: number | null | undefined): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0)
    return null;
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  return `PT${hours ? `${hours}H` : ""}${minutes ? `${minutes}M` : ""}${rest || (!hours && !minutes) ? `${rest}S` : ""}`;
}
