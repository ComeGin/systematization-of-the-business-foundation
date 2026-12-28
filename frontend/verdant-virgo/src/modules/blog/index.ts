// blog モジュールの公開口。他モジュールはここからだけ import する。
// ここにあるものはビルド時（.astro の frontmatter・getStaticPaths）だけで使う。ブラウザのコードから import しない。
// ビルドの失敗条件のインテグレーション（comeginStrapiGuard）は astro.config.mjs が ./integration から直接 import する。
export {
  getAllArticles,
  getArticlesByCategory,
  getArticleIntent,
  getVisibleCategories,
  getRelatedArticles,
  paginate,
  ARTICLES_PER_PAGE,
  formatJstDate,
} from "./lib/articles";
export {
  getToolArticles,
  hasToolArticles,
  toolArticles,
  toolFiles,
} from "./lib/tools";
export {
  BLOG_CATEGORIES,
  ALL_CATEGORIES_LABEL,
  findBlogCategory,
  type Audience,
  type BlogCategorySlug,
} from "./lib/categories";
export { toAbsoluteMediaUrl } from "./lib/media";
export {
  ARTICLE_FILE_ANCHOR_ID,
  collectDistributionFiles,
  downloadDistributionFile,
  fileDetail,
  formatDuration,
  formatFileSize,
  isoDuration,
  MAX_DISTRIBUTION_BYTES,
  MAX_VIDEO_BYTES,
} from "./lib/files";
export {
  collectVideos,
  prepareArticleBody,
  type PreparedBody,
  type PreparedVideo,
  type TocItem,
} from "./lib/body";
export type {
  Article,
  BlogCategory,
  BlogAuthor,
  StrapiMedia,
  SearchIntent,
  DistributionFile,
} from "./lib/types";
export { default as ArticleBlocks } from "./components/ArticleBlocks.astro";
export { default as StrapiImage } from "./components/StrapiImage.astro";
export { default as ArticleSummary } from "./components/ArticleSummary.astro";
export { default as ArticleDownloads } from "./components/ArticleDownloads.astro";
