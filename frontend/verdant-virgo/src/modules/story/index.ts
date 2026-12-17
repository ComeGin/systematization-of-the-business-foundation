// story モジュールの公開口（ページ・レイアウトはここから import する）。物語調のサイトの部品。
// 明るさの段階（夜 → 朝）のトークンとヘッダーの段階（Task 6）。章（StoryChapter）とヘッダーの進み具合（StoryProgress）は Task 7。
// ブラウザで動くコードは ./client から import する。章の pin と浮かび（client/chapter.ts）は GSAP を読むので、
// StoryChapter.astro の <script> だけが直接 import する（./client からは出さない。ヘッダーは全ページにあり、章の無いページに GSAP を読ませない）。
export * from "./client";
export { default as StoryChapter } from "./components/StoryChapter.astro";
export { default as StoryProgress } from "./components/StoryProgress.astro";
