// editorial モジュールの公開口（誌面のような組み方の部品。2026-12-18 の Task 10C。設計書 docs/superpowers/specs/2026-12-18-editorial-layout-design.md）。
// ページ・部品はここから import する。見た目は styles/editorial.css（global.css が読む）。ブラウザで動くコードは持たない（client.ts は無い。動きは motion の React Bits の包みを使う。Swipe の帯の属性だけ小さな script）。
export { default as ChapterHead } from "./components/ChapterHead.astro";
export { default as IndexList, type IndexItem } from "./components/IndexList.astro";
export { default as KeyFigure, type Figure } from "./components/KeyFigure.astro";
export { default as Pull } from "./components/Pull.astro";
export { default as Split } from "./components/Split.astro";
// 2026-12-18（Step 4b。設計書 4.6 節）: スマホの横スライド・2 列の並び・表を 1 行 1 枚のカードに
export { default as Swipe } from "./components/Swipe.astro";
export { default as Gallery } from "./components/Gallery.astro";
export { default as TableCards } from "./components/TableCards.astro";
export { blendFor, type Tone } from "./lib/tone-blend";
