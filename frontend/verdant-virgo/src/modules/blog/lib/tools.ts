// 配布ファイル（zip・PDF）のある記事と、そのファイル（記事の上の方のダウンロードの枠と、一覧 /tools/ が使う。2026-12-28）。
// 記事の取得は getAllArticles のキャッシュを使う（ビルドでは全ページで 1 回だけ。dev サーバーでは呼ぶたびに取り直す）。
import { getAllArticles } from "./articles";
import type { Article, DistributionFile } from "./types";

/** 記事の配布ファイル（shared.media の zip・PDF）。本文の順で、同じファイル（href）は 1 つにする */
export function toolFiles(article: Article): DistributionFile[] {
  const byHref = new Map<string, DistributionFile>();
  for (const block of article.blocks) {
    if (block.__component === "shared.media" && block.download)
      byHref.set(block.download.href, block.download);
  }
  return [...byHref.values()];
}

/** 配布ファイルのある記事。並びは渡した順（画像の media と動画は配布ファイルにしない） */
export function toolArticles(articles: readonly Article[]): Article[] {
  return articles.filter((article) => toolFiles(article).length > 0);
}

export async function getToolArticles(): Promise<Article[]> {
  return toolArticles(await getAllArticles());
}

let warned = false;

/**
 * 配布ファイルのある記事があるか。フッター・サイトマップのように、全ページの描画で呼ぶ所が使う。
 * ビルドで Strapi を読めなければ失敗を伝える（ブログと同じ。/tools/ へのリンクを黙って消さない）。
 * dev サーバーは、ブログ以外のページを Strapi が無くても開けるようにするため、警告を 1 回出して false にする。
 */
export async function hasToolArticles(): Promise<boolean> {
  try {
    return (await getToolArticles()).length > 0;
  } catch (error) {
    if (!import.meta.env.DEV) throw error;
    if (!warned) {
      warned = true;
      console.warn(
        `Strapi を読めないので、「無料の道具」へのリンクを出しません（dev サーバーだけ）。${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return false;
  }
}
