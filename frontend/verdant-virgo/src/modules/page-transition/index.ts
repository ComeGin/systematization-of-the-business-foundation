// page-transition モジュールの公開口。ページ・レイアウトはここの部品だけを使う。
// ブラウザで動くコードは ./client から import する。
export { default as Router } from "./components/Router.astro";
export * from "./client";
