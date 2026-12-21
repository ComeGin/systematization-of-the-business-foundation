// cases モジュールの公開口（実績〈導入事例〉の一覧と詳細の組み。2026-12-19 の物語の作り直し Task 12）。他モジュールはここからだけ import する。
// 文言とデータの正本は site-content/cases.ts（ここでは言葉を持たない）。ロゴは media の case-logos。
export { default as CaseArticle } from "./components/CaseArticle.astro";
export { caseHref, caseIndexItems, type CaseItemOptions } from "./lib/items";
