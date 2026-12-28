// 配布ファイル（zip・PDF）のある記事の一覧 /tools/ の文言（2026-12-28）。title と description は seo.ts の SEO.tools。
// ビルド時だけ使う（ブラウザのコードから import しない）。
export const toolsPage = {
  /** パンくず（ホームは部品が先頭に足す） */
  breadcrumbLabel: "無料の道具",
  h1: "無料で使える道具",
  lead: "業務の点検や計画づくりに使える、無料の道具（Agent 用の Plugin）の一覧です。メールアドレスの入力は要りません。",
  /** 記事ごとの配布ファイルの形式と大きさ（例: ZIP・2.3 MB） */
  formats: (details: readonly string[]) =>
    `ダウンロードの形式: ${details.join("、")}`,
} as const;
