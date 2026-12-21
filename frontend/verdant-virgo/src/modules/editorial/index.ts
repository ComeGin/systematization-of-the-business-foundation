// editorial モジュールの公開口（誌面のような組み方の部品。2026-12-18 の Task 10C。設計書 docs/superpowers/specs/2026-12-18-editorial-layout-design.md）。
// ページ・部品はここから import する。見た目は styles/（入口は styles/editorial.css。global.css が読む。部品ごとのファイルに分けてある）。
// client.ts は無い。動きは motion の部品（React Bits の素の script と島）が持ち、このモジュールでブラウザが動かすのは Swipe の帯の属性を付ける小さな script（onPage）と、
// LoopOrbit の script（client/loop-orbit.ts。部品の <script> が直接読む。2026-12-20 の Task 13B）だけ。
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
// 2026-12-20（Task 13）: 年表（会社概要の経歴）と、章に分けないページの節の頭の写真の組み（無料相談・ブログ一覧）
export { default as Timeline, type TimelineEvent } from "./components/Timeline.astro";
export { default as PhotoHead } from "./components/PhotoHead.astro";
// 2026-12-20（Task 13B）: トップの章 06「輪の上を光が回る」（輪の上の光は motion の CometRing。動きは client/loop-orbit.ts。部品の <script> が読む）
export { default as LoopOrbit } from "./components/LoopOrbit.astro";
