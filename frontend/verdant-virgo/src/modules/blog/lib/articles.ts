// 記事の取得と整形（DD-05 の 1.2・1.3）。
// - 公開済み（publishedAt あり）だけを取る。0 件ならビルドを失敗させる（空のサイトを公開しない）。
// - 公開日は初回の公開日（first_published_at。無ければ publishedAt）。並びもこの日付の新しい順（2026-12-27）。
// - 1 回のビルドで 1 度だけ取得し、一覧・カテゴリ・記事のページで使い回す。
// - 公開サイトに出すメディアが画像でなければビルドを失敗させる（1.5.3）。ただし shared.media の zip・PDF は配布ファイルとして取り込む
//   （20 MB まで。ビルドで dist/files/ に置く。lib/files.ts）。
// - shared.video の動画は video/mp4 だけを 50 MB まで dist/files/ に取り込む（2026-12-25。ADR-37）。ポスターは画像の規則（assertImage）。
//   webm などほかの動画、shared.media・cover に置いた動画は従来どおり失敗させる。
import { strapiGet, StrapiBuildError } from './strapi';
import { isDistributionMime, MAX_VIDEO_BYTES, toDistributionFile, VIDEO_MIME } from './files';
import { toAbsoluteMediaUrl } from './media';
import { BLOG_CATEGORIES, findBlogCategory } from './categories';
import { fetchIntentByArticle } from './intents';
import type { Article, ArticleBlock, SearchIntent, StrapiMedia } from './types';

const PAGE_SIZE = 100;

const QUERY = [
  'status=published',
  'sort[0]=publishedAt:desc',
  `pagination[pageSize]=${PAGE_SIZE}`,
  'populate[cover]=true',
  'populate[category]=true',
  'populate[author][populate][avatar]=true',
  'populate[blocks][on][shared.rich-text]=true',
  'populate[blocks][on][shared.quote]=true',
  'populate[blocks][on][shared.media][populate][file]=true',
  'populate[blocks][on][shared.slider][populate][files]=true',
  'populate[blocks][on][shared.video][populate][file]=true',
  'populate[blocks][on][shared.video][populate][poster]=true',
]
  .map((part) => {
    const [key, value] = part.split('=');
    return `${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
  })
  .join('&');

interface ListResponse {
  data: unknown[];
  meta: { pagination: { page: number; pageCount: number } };
}

function assertImage(media: StrapiMedia | null | undefined, where: string): StrapiMedia | null {
  if (!media) return null;
  if (!media.mime?.startsWith('image/')) {
    throw new StrapiBuildError(
      `${where} のメディアが画像ではありません（${media.mime}）。公開サイトで使えるのは画像と、記事の media ブロックの zip・PDF（20 MB まで）と、video ブロックの mp4（${MAX_VIDEO_BYTES / 1024 / 1024} MB まで）だけです。`,
    );
  }
  return media;
}

/** shared.media のファイル。画像はそのまま、zip・PDF は配布ファイルにする。ほかの mime は失敗させる */
function normalizeMediaBlock(block: Extract<ArticleBlock, { __component: 'shared.media' }>, slug: string): ArticleBlock {
  const where = `記事「${slug}」の media`;
  const file = block.file;
  if (!file) return { ...block, file: null };
  if (isDistributionMime(file.mime)) {
    return { ...block, file: null, download: toDistributionFile(file, file.mime, where, toAbsoluteMediaUrl) };
  }
  if (file.mime?.startsWith('video/')) {
    throw new StrapiBuildError(
      `${where} に動画（${file.mime}）があります。動画は media ではなく video ブロック（shared.video）に置いてください（題名と書き起こしを添えるため）。`,
    );
  }
  return { ...block, file: assertImage(file, where) };
}

/**
 * shared.video。動画は video/mp4 だけを配布ファイルとして dist/files/ に取り込み（50 MB まで）、ポスターは画像の規則で検査する。
 * 動画が無い・題名が無い・mp4 以外の動画はビルドを止める（公開ページから Strapi・S3 の動画を直接参照させない。DD-05 の 1.5.3・1.5.4）。
 */
function normalizeVideoBlock(block: Extract<ArticleBlock, { __component: 'shared.video' }>, slug: string): ArticleBlock {
  const where = `記事「${slug}」の video`;
  const file = block.file;
  if (!file) {
    throw new StrapiBuildError(`${where} に動画がありません。Strapi の記事の video ブロックに mp4 を選ぶか、ブロックを消してください。`);
  }
  if (file.mime !== VIDEO_MIME) {
    throw new StrapiBuildError(
      `${where} の動画の形式（${file.mime}）は公開サイトで配れません。mp4（H.264/AAC）に書き出し直して、Strapi の動画を差し替えてください。`,
    );
  }
  const title = block.title?.trim();
  if (!title) {
    throw new StrapiBuildError(`${where} の題名（title）が空です。動画の内容が分かる題名を Strapi で入れてください。`);
  }
  return {
    ...block,
    title,
    description: block.description?.trim() || null,
    transcript: block.transcript?.trim() || null,
    duration_seconds: typeof block.duration_seconds === 'number' ? block.duration_seconds : null,
    poster: assertImage(block.poster, `${where} のポスター`),
    file: null,
    video: toDistributionFile(file, VIDEO_MIME, where, toAbsoluteMediaUrl),
  };
}

function normalizeBlock(block: ArticleBlock, slug: string): ArticleBlock {
  switch (block.__component) {
    case 'shared.rich-text':
    case 'shared.quote':
      return block;
    case 'shared.media':
      return normalizeMediaBlock(block, slug);
    case 'shared.slider':
      return { ...block, files: (block.files ?? []).map((file) => assertImage(file, `記事「${slug}」の slider`)!) };
    case 'shared.video':
      return normalizeVideoBlock(block, slug);
    default:
      throw new StrapiBuildError(`記事「${slug}」に未対応のブロック（${(block as { __component: string }).__component}）があります。`);
  }
}

function normalizeArticle(raw: unknown): Article | null {
  const item = raw as Partial<Article> & { blocks?: ArticleBlock[]; first_published_at?: string | null };
  if (!item.publishedAt) return null;
  if (!item.slug || !item.title) {
    throw new StrapiBuildError(`タイトルか slug が空の公開記事があります（documentId: ${item.documentId ?? '不明'}）。`);
  }
  return {
    documentId: item.documentId ?? item.slug,
    title: item.title,
    description: item.description ?? '',
    slug: item.slug,
    publishedAt: item.first_published_at ?? item.publishedAt,
    lastPublishedAt: item.publishedAt,
    updatedAt: item.updatedAt ?? item.publishedAt,
    cover: assertImage(item.cover, `記事「${item.slug}」の cover`),
    category: item.category ? { name: item.category.name, slug: item.category.slug } : null,
    author: item.author
      ? { name: item.author.name, avatar: assertImage(item.author.avatar, `記事「${item.slug}」の著者の avatar`) }
      : null,
    blocks: (item.blocks ?? []).map((block) => normalizeBlock(block, item.slug!)),
  };
}

async function fetchAllArticles(): Promise<Article[]> {
  const articles: Article[] = [];
  for (let page = 1; ; page++) {
    const response = await strapiGet<ListResponse>(`articles?${QUERY}&${encodeURIComponent('pagination[page]')}=${page}`);
    if (!Array.isArray(response.data) || !response.meta?.pagination) {
      throw new StrapiBuildError('記事の一覧の応答の形が想定と違います。');
    }
    for (const raw of response.data) {
      const article = normalizeArticle(raw);
      if (article) articles.push(article);
    }
    if (page >= response.meta.pagination.pageCount) break;
  }
  if (articles.length === 0) {
    throw new StrapiBuildError('公開済みの記事が 0 件です。記事が無いままサイトを公開しないため、ビルドを止めます（DD-05 の 1.2）。');
  }
  for (const article of articles) {
    if (article.category && !findBlogCategory(article.category.slug)) {
      console.warn(
        `[blog] 記事「${article.slug}」のカテゴリ「${article.category.slug}」はタブ（${BLOG_CATEGORIES.map((c) => c.slug).join('・')}）にありません。カテゴリのページには出しません（すべての記事の一覧には出ます）。`,
      );
    }
  }
  // Strapi の順（publishedAt の新しい順）を、表示する公開日の新しい順に並べ直す（同じ日時なら Strapi の順のまま）
  return articles.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}

let cache: Promise<Article[]> | null = null;

/** 公開済みの記事（新しい順）。ビルドでは 1 回のビルドで 1 度だけ取得する */
export function getAllArticles(): Promise<Article[]> {
  // dev サーバーでは表示のたびに取り直す（Strapi で直した記事を、再起動せずに確かめられるように）
  if (import.meta.env.DEV) return fetchAllArticles();
  cache ??= fetchAllArticles();
  return cache;
}

export async function getArticlesByCategory(slug: string): Promise<Article[]> {
  return (await getAllArticles()).filter((article) => article.category?.slug === slug);
}

/** 公開記事が 1 本以上あるカテゴリ（BLOG_CATEGORIES の並び） */
export async function getVisibleCategories(): Promise<(typeof BLOG_CATEGORIES)[number][]> {
  const used = new Set((await getAllArticles()).map((article) => article.category?.slug));
  return BLOG_CATEGORIES.filter((category) => used.has(category.slug));
}

/** 記事の検索意図。結ばれた企画・キーワードが無い、intent_code が空なら潜在に倒す（商談の CTA を出さない側） */
export async function getArticleIntent(article: Article): Promise<SearchIntent> {
  return (await fetchIntentByArticle()).get(article.documentId) ?? 'latent';
}

/** 関連する記事（8-9）。同じカテゴリの新しい順、足りなければほかの記事で埋める */
export async function getRelatedArticles(article: Article, count = 3): Promise<Article[]> {
  const others = (await getAllArticles()).filter((other) => other.slug !== article.slug);
  const sameCategory = others.filter((other) => other.category?.slug === article.category?.slug);
  const rest = others.filter((other) => other.category?.slug !== article.category?.slug);
  return [...sameCategory, ...rest].slice(0, count);
}

/** 一覧のページ送り（§4.7 の 7-4。Desktop 3 列 × 3 行 ＝ 9 件） */
export const ARTICLES_PER_PAGE = 9;

export function paginate<T>(items: readonly T[], perPage = ARTICLES_PER_PAGE): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += perPage) pages.push(items.slice(i, i + perPage));
  return pages.length > 0 ? pages : [[]];
}

/** 「YYYY年M月D日」（JST。§4.7・§4.8 の日付の書き方） */
export function formatJstDate(iso: string): string {
  const parts = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric' })
    .formatToParts(new Date(iso))
    .reduce<Record<string, string>>((acc, part) => ({ ...acc, [part.type]: part.value }), {});
  return `${parts.year}年${parts.month}月${parts.day}日`;
}
