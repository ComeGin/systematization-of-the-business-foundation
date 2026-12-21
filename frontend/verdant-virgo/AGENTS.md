## Development

When starting the dev server, use background mode:

```
astro dev --background
```

Manage the background server with `astro dev stop`, `astro dev status`, and `astro dev logs`.

## アクセシビリティとモーション（React Bits）の規則

公開サイトは JIS X 8341-3:2016 の AA を目標に試験し、対応度（一部準拠）と試験結果を `/accessibility/` に公開している（ADR-27）。UI を変えるときは `docs/BasicDesign/DesignSpec/website/04-accessibility-spec.md` のチェックリストを守り、`pnpm a11y` の違反を 0 に保つ。

React Bits の部品を足すときは、次を守る（ADR-28・`05-motion-spec.md`）。

- 原本は shadcn CLI（`@react-bits/<Name>-TS-TW`）で取り込み、`src/modules/motion/vendor/react-bits/<Name>/` に置く。冒頭に出典の URL と取り込み日を書き、こちらの変更には `// a11y:`・`// perf:`・`// token:` の印を付ける。ページとレイアウトは `motion/index.ts` のラッパーだけを使う。
- `useReducedMotion()`（`a11y/client.ts`）が真のときは静止させる。
- 5 秒を超えて自動で動くものには `MotionPause` を付ける（2.2.2）。
- 1 秒に 3 回を超えて点滅させない（2.3.1）。
- 装飾の canvas には `aria-hidden` を付け、意味は文字・形・状態で持たせる。動きに意味を持たせない。
- `SplitText` のように文字を分割する部品は、元の文を `aria-label` か sr-only で 1 回だけ読ませる。
- 静的な HTML（SVG・`<img>`・`<a>`）で内容が完結するようにし、WebGL と React はその上に載せる。WebGL が無くても内容が欠けないこと。
- hover で起きることは focus-visible でも起こす。
- 1 つの画面で目を引く動きは 1 つまで。時間と緩急は `theme.css` の `--motion-duration-*`・`--motion-ease-*` を使う。
  - 例外: 物語のページ（`motionZone` が `story` の、規約・ポリシーを除く全ページ）では、目を引く動きを 1 つの画面に複数置いてよい。ただし**同時に自動で動くものは 2 つまで**（ADR-34・`05-motion-spec.md` §2 の規則 1・§12.4）。規約・ポリシー（`quiet`。`/legal/privacy/`・`/legal/tokushoho/`）には動きを置かない。以前の A（vivid）／B（calm）／C（none）の区分は 2026-12-20 に ADR-34 で改めた。
- island で新しい依存を import したら `astro.config.mjs` の `vite.optimizeDeps.include` に足す。

## ClientRouter のもとでのスクリプトの規則（ADR-34。2026-12-20）

ページ移動は Astro の `ClientRouter`（`src/modules/page-transition/components/Router.astro`。全ページの head に置く）が行い、`<head>` と `<body>` を入れ替えるだけで文書（`window`・`document`）は最初の読み込みのまま残る。部品のスクリプトは次を守る。詳しい表は `src/modules/page-transition/README.md`。

- **バンドルする `<script>`（モジュール）は文書ごとに 1 回しか実行されない。** ページの要素に結びつく処理（要素へのイベント・`IntersectionObserver`・タイマー・rAF・GSAP）は、`onPage(setup)`（公開口 `@/modules/page-transition/client` から import する。実体は `page-transition/lib/lifecycle.ts`。モジュールの外から `lib/` を直に読まない）の中に書く（`astro:page-load` で作り、`astro:before-swap` で後始末する）。後始末は `{ leaving }` を受け取り、去るページの DOM は捨てるので、`leaving: true` では元の姿へ書き戻さなくてよい。
- **`is:inline` のスクリプトは、同じ中身を 2 回は実行しない。** ページの要素を書き換えるものには `data-astro-rerun` を付ける。全ページで同じ値を付けるだけのもの（時間帯など）は付けない。
- **移動をまたいで残すもの**（アトリエの 3D の層・Cookie 同意・チャットのウィジェット）は `transition:persist` で持ち越す。3D の層は 1 つだけ（`atelier` の `getStage()`）で、部品が自分で WebGL の文脈を作らない（`<canvas>` を足すときは、ページあたりの WebGL の数を `vendor/react-bits/README.md` の表で数える）。`<html>` の属性は入れ替えで行き先のものに替わるので、訪問の中で続く値は Router が持ち越す。
- **ページではないリンクは Router に扱わせない。** 押下を自前で処理するリンク・ファイルのダウンロードには `data-astro-reload` を付ける（ソースの無料 DL の CTA は `site-content` の `ctaDataAttributes`。記事のファイルは `blog` の `ArticleBlocks`）。`download`・外部・`target` が `_self` 以外・`mailto:`・`tel:` は Router が引き受けない。
- **ページビューは手で送らない。** GA4 は拡張計測の「ブラウザの履歴の変更」、PostHog は `capture_pageview: 'history_change'` が `pushState` を数える（1 回の移動で 1 回）。`capture('$pageview')`・`gtag('event', 'page_view')` を書かない（`tests/modules/analytics/pageview.test.ts`・`e2e/a11y/router.spec.ts` が確かめる）。
- **フォームの送信の後などコードからの移動**は `navigate()`（`astro:transitions/client`）を使う（`location.assign` にしない）。
- **移動の後のフォーカスは Router が行き先の `main h1` へ移す**（無ければ `#main`）。ページ名の読み上げは ClientRouter の route announcer に任せる（`04-accessibility-spec.md` §3.11）。部品の中でフォーカスを奪わない。
  - 例外（2026-12-20 の U2）: ブログの一覧どうしの移動（カテゴリのタブ・ページ送り・戻る・進む）は、ヒーローとタブを残して一覧だけを入れ替え（Router の `list`。`page-transition/lib/partial.ts`）、フォーカスは一覧の領域（`[data-nav-focus]`）へ移し、件数を `role="status"`（`[data-nav-status]`）で知らせる。ページビューは例外にしない（手で送らない）。印と決まりは `page-transition/README.md` の「一覧だけの入れ替え」。

## SEO の規則（2026-11-04）

正本は `docs/BasicDesign/DesignSpec/website/01-content-spec.md` の §7。

- 内部リンクは**末尾スラッシュ付き**で書く（`/services/`、`/contact/?cta=…`、`` `/blog/${slug}/` ``）。canonical・sitemap と同じ形にする。スラッシュ無しは本番の CloudFront が 301 で寄せるが、リンクの側でそろえる
- 構造化データ（JSON-LD）は `src/modules/seo` の組み立て関数と `JsonLd` 部品で出す（`set:html={JSON.stringify(...)}` を直接書かない）。画面に見えている値だけを書く
- sitemap に載せない画面（noindex）を足したら、`astro.config.mjs` の `sitemap({ filter })` にも足す。`lastmod` は記事にだけ付く（`src/modules/seo/integration.ts`）

## Documentation

Full documentation: https://docs.astro.build

Consult these guides before working on related tasks:

- [Adding pages, dynamic routes, or middleware](https://docs.astro.build/en/guides/routing/)
- [Working with Astro components](https://docs.astro.build/en/basics/astro-components/)
- [Using React, Vue, Svelte, or other framework components](https://docs.astro.build/en/guides/framework-components/)
- [Adding or managing content](https://docs.astro.build/en/guides/content-collections/)
- [Adding styles or using Tailwind](https://docs.astro.build/en/guides/styling/)
- [Supporting multiple languages](https://docs.astro.build/en/guides/internationalization/)
