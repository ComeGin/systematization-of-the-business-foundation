// media モジュールの公開口（サイトで使う写真）。他モジュールはここからだけ import する。
export { default as Photo } from "./components/Photo.astro";
// 2026-12-19（Task 10B）: 章の頭の写真（editorial の ChapterHead の photo の口に入れる。片側の画面の端まで出し、文の側をぼかす）
export { default as BleedPhoto } from "./components/BleedPhoto.astro";
export { PHOTOS, type PhotoAsset, type PhotoKey } from "./lib/photos";
export { CASE_LOGOS, caseLogo, type CaseLogoAsset, type CaseLogoKey } from "./lib/case-logos";
