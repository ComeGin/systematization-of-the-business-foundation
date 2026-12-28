# page-transition

公開サイトのページ移動。2026-12-16 に、文書間の View Transitions（`@view-transition`・`pageswap`・`pagereveal`）から
Astro の `ClientRouter` に移した（設計書 `docs/superpowers/specs/2026-12-16-story-scroll-redesign-design.md` の §6.5・§6.7、計画の Task 3）。

| ファイル                       | 役割                                                                                                                                                                 |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `components/Router.astro`      | `<ClientRouter fallback="swap" />` と、入れ替えをまたいだ `<html>` の属性の持ち越し・移動の後のフォーカス・移動の演出（walk・swap・quiet・still・instant。Task 4。list は 2026-12-20 の U2）。`BaseLayout` の head に全ページで置く（規約・ポリシーも） |
| `components/router.css`        | 移動の演出の見た目（`<html data-nav>`・`data-nav-out`）。中身（`data-page-content`）を溶かす・静止画の段階の浮かび上がり                                              |
| `lib/lifecycle.ts`             | `onPage(setup)`。`astro:page-load` で作り、`astro:before-swap` で片付ける。部品の `<script>` はこれを使う                                                            |
| `lib/places.ts`・`lib/plan.ts` | パスの分類と移動の演出の判定表（Task 1）。Router が `astro:before-preparation` で使う（Task 4）                                                                        |
| `lib/partial.ts`               | 一覧だけの入れ替え（2026-12-20 の U2。ブログのカテゴリのタブ・ページ送り）。残す要素の印・タブの位置を保つスクロール・一覧へのフォーカスと件数の知らせ（下の「一覧だけの入れ替え」） |
| `lib/generation.ts`            | 移動の世代（`navGenerations`）。重なる移動で、前の移動の続きを捨てるための番号（Task 5。下の「重なる移動」）                                                          |

## ClientRouter のもとでのスクリプトの決まり

`ClientRouter` は `<head>` と `<body>` を入れ替えるだけで、文書（`window`・`document`）は最初の読み込みのまま残る。

- **バンドルする `<script>`（モジュール）は、文書ごとに 1 回だけ実行される。** 2 回目以降の移動では実行し直さない。
  - ページの要素に結びつく処理は `onPage` の中に書く。登録した時点で移動の途中でなければ setup をすぐ呼ぶ（最初の `astro:page-load` は window の load まで来ないので、それを待つとボタンが load まで反応しない。最初の page-load では二重に呼ばない）。移動の途中に登録したものは行き先の page-load で呼ぶ。要素へのイベント・`IntersectionObserver`・`ResizeObserver`・`setInterval`・rAF・WebGL が該当する。後始末の関数で外す。
  - 後始末の関数は `{ leaving }` を受け取る（`PageCleanupInfo`。2026-12-19）。`before-swap` で去るときだけ `leaving: true`。去るページの DOM は捨てるので、元の姿に書き戻す処理（文字・style の復元）は飛ばしてよい（入れ替えの窓を短くするため。作り直し・聞くのをやめるときは `false` で、書き戻す）。
  - Router は `before-swap` の `event.swap` を包み、入れ替えの直前に去るページの body の子（persist の印のあるものと script を除く）を `display: none` にする（2026-12-19）。行き先の head の CSS が入ったときに、去るページ全体の style を計算し直させないため。`--nav-ms` も `@property`（`inherits: false`）にした（`router.css`。`<html>` に書いた値が全要素へ受け継がれ、`doPreparation` の `scrollX` の読み取りで全体を計算し直していた）
  - `document`・`window` への委譲のイベントは、モジュールの最上位で 1 回だけ付けてよい。ページの要素を握らないものに限る。
- **`is:inline` のスクリプトは、同じ中身のものを 2 回は実行しない**（Astro が中身の文字列で覚える）。
  - ページの要素を書き換えるものには `data-astro-rerun` を付ける。
  - 全ページで同じ値を付けるだけのもの（時間帯）は付けない。移動の後の値は Router が持ち越す。
- **ページではないリンクは Router に扱わせない。**
  - Router が引き受けないもの: `download`、外部、`target` が `_self` 以外、`mailto:`・`tel:`、修飾キー付きの押下。
  - ページ内の `#` は Router が引き受ける。`pushState` で履歴を 1 つ積み、`location.href` で飛ぶだけで、入れ替えと preparation（`astro:before-preparation`・`astro:page-load`）はしない。
  - 押下を自前で処理するリンクには `data-astro-reload` を付ける（ソースの無料 DL の CTA）。Router は `document` で先に押下を引き受けるため、付けないと自前の処理が動かない。
- **ページビューは自前で送らない。**
  - GA4 は拡張計測の「ブラウザの履歴の変更」、PostHog は `capture_pageview: 'history_change'` が数える。
  - どちらも Router の `pushState` を元にする。1 回の移動で `pushState` は 1 回（`e2e/a11y/router.spec.ts`）。
  - ソースの中に、ページビューを手で送るコード（`capture('$pageview')`・`gtag('event', 'page_view')`）が無いこと、PostHog の `init` が `defaults` を持ち `capture_pageview` を持たないことは、`tests/modules/analytics/pageview.test.ts` が確かめる（Task 5。`analytics` モジュールは変えていない）。
  - 入れ替えの直前に次の移動が重なった（取得と歩きが済んだ後に別のリンクを押した）ときは、`pushState` が 2 回になり、ページビューも 2 つ数えられうる。route announcer も一瞬だけ前の題名を読むことがある。Astro の ClientRouter の仕様で、こちらでは止めない（2026-12-20 の最終レビュー。台帳 69 ⑥）。計測の数字がページの移動の回数とずれたときの手がかりにする。
  - 実際の送信の回数は、ヘッドレスの Chrome では posthog-js がボットとして捨てるので e2e で数えられない。普段のブラウザで同意したうえで、GA4 の DebugView・PostHog の Activity で 1 回の移動につき 1 回ずつを人が確かめる（第 1 段階の確認）。

## スクリプトの一覧と直し方（Task 3 の洗い出し）

`grep -rln "<script" --include=*.astro src` で出たもの。JSON-LD（`seo` の `JsonLd`）は実行しないので除く。

| 部品                                                               | 種類               | 中身                                                                                                     | 直し方                                                                                                                                                                                                                   |
| ------------------------------------------------------------------ | ------------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `layout/BaseLayout.astro`                                          | inline（head）     | 時間帯 `data-atelier-phase` を最初の描画の前に付ける                                                     | 全ページで出す。規約・ポリシーでも出す（以前は C のページで出さなかった）。中身は全ページで同じなので再実行しない。移動の後は Router が `before-swap` で控えた値を付け直す                                               |
| `layout/SiteHeader.astro`                                          | モジュール         | ヘッダーの下端にある章の面（`[data-tone]`）の段階を `<html data-header-tone>` に出す（Task 6）。今の章の名前と進み具合の線（story の `StoryProgress`。Task 7） | `onPage`。`IntersectionObserver`（ヘッダーの下端の 1px の帯）・`resize`・スクロールの見張り（`trackProgress`）を外す。`<html>` の値は外さず Router が持ち越す。ただし行き先の HTML が `data-header-tone` を出していれば（BaseLayout の `initialTone`）そちらを使う。行き先の page-load で `watchHeaderTone` が決め直す（章の面が無いページでは外す） |
| `story/StoryChapter.astro`                                         | モジュール         | 章の頭の pin と、見出しの一語ずつの浮かび（GSAP の `ScrollTrigger`。Task 7）                              | `onPage`（`initChapters`）。`gsap.matchMedia().revert()` で ScrollTrigger（見出しの浮かびの scrub）・見た目の層（aria-hidden）を外す。頭を留めるのは CSS の sticky（2026-12-20 の Task 16a。`story/README.md` の「章とスクロールの位置」）で、JS は留めない。reduced-motion では作らない |
| `layout/MobileMenuSheet.astro`                                     | モジュール         | ハンバーガーと `<dialog>` の開閉                                                                         | `onPage`。`AbortController` で外し、開いていたら閉じる                                                                                                                                                                   |
| `consent/ConsentBanner.astro`                                      | inline             | 未同意ならバナーを出す                                                                                   | `data-astro-rerun`。移るたびに Cookie を読み直す。未同意のとき `<html data-consent-pending>` も付ける（記事と /tools/ の帯を畳む。2026-12-22） |
| `consent/ConsentBanner.astro`                                      | モジュール         | バナーのボタン・高さの監視（`ResizeObserver`）・再表示                                                   | 要素に付けるものは `onPage`。`AbortController`・`disconnect`・購読の解除で外す。`[data-consent-open]` の `document` への委譲は最上位で 1 回。バナーは `transition:persist="consent"`（Task 4）。バナーの高さ（`<html>` の style の `--consent-banner-height`）は、`document` の `astro:before-swap`（最上位で 1 回。外さない）で行き先の `<html>` に写す（2026-12-20 の U5 の修正 2 回目。下の「一覧だけの入れ替え」の「スクロール」）。バンドルする `<script>` の `astro:before-swap` で、`<html>` の `--consent-banner-height`（style）と `data-consent-pending`（未同意のとき。記事と /tools/ の帯を畳む印。2026-12-22。条件は `getConsent() === 'unset'`）を行き先の文書へ持ち越す（Router の持ち越しとは別） |
| `chat/ChatLoader.astro`                                            | モジュール         | Chatwoot の読み込み・受付時間の `setInterval`・`visibilitychange`・同意の購読・`[data-chat-open]` の委譲 | そのまま（文書ごとに 1 回）。ページの要素を握らない。ウィジェットは `astro:before-swap` で持ち越す（`lib/persist.ts`。上の「3D の層と移動の演出」）                                                                                                                     |
| `analytics/AnalyticsHead.astro`                                    | モジュール         | 計測の起動（GA4・PostHog・CTA の押下と表示）                                                             | 起動は 1 回のまま（二重に初期化しない）。CTA の表示の観測（`IntersectionObserver`・`document.body` の `MutationObserver`）は `lib/boot.ts` の `onPage` で、移るたびに作り直す。1 ページ 1 回の記録（`viewed`）も空にする |
| `source-dl/SourceDlRedirect.astro`                                 | モジュール         | 無料 DL の CTA の押下（zip を開いて無料相談へ）                                                          | そのまま（`document` への委譲を 1 回）。CTA に `data-astro-reload` を付けた（`site-content/cta.ts` の `ctaDataAttributes`）                                                                                              |
| `motion/Tilt3d.astro`                                              | モジュール         | カードの傾き（`pointermove`・`pointerleave`・rAF・指の押下）                                             | `onPage`。`AbortController`・rAF・`watchTouchPress` を外す                                                                                                                                                               |
| `motion/Pin3d.astro`                                               | モジュール         | 指で押している間の印                                                                                     | `onPage`。`watchTouchPress` の戻り値で外す                                                                                                                                                                               |
| `motion/ToolMarquee.astro`                                         | モジュール         | 指で押している間だけ流れを止める                                                                         | `onPage`。`watchTouchPress` の戻り値で外す                                                                                                                                                                               |
| `motion/ToolMarquee.astro`                                         | inline             | 前のページで止めていたら最初から止める                                                                   | `data-astro-rerun`                                                                                                                                                                                                       |
| `motion/GlobeOsaka.astro`                                          | inline             | 前のページで止めていたら最初から止める                                                                   | `data-astro-rerun`                                                                                                                                                                                                       |
| `motion/MorphGallery.astro`                                        | モジュール         | 写真の切り替え（横に拭き取る CSS の animation・`animationend`・タイマー・`change`。WebGL は使わない。2026-12-20）                                               | `onPage`。タイマーの解除・`animationend` の解除・`change` の解除                                                                                                                |
| `atelier/AtelierHero.astro`                                        | inline             | ポスターの時間帯の 1 枚・一時停止・文字の板を隠す印                                                      | `data-astro-rerun`（`document.currentScript` は再実行でも使える）                                                                                                                                                        |
| `atelier/AtelierList.astro`                                        | inline             | 一覧の画像の時間帯の 1 枚                                                                                | `data-astro-rerun`                                                                                                                                                                                                       |
| `atelier/AtelierStill.astro`                                       | inline             | 静止画の時間帯の 1 枚（以前は `vt-atelier` の受け渡しも）                                                | `data-astro-rerun`。受け渡し（`atelier:vt`・`VT_STORAGE_KEY`・`VT_MAX_AGE_MS`）はやめた                                                                                                                                  |
| `page-transition/PageTransition.astro`・`PageTransitionHead.astro` | モジュール・inline | 文書間の View Transitions                                                                                | 消した（`Router.astro` に替えた）                                                                                                                                                                                        |
| `page-transition/Router.astro` | モジュール | 移動の演出・`<html>` の属性の持ち越し・移動の後のフォーカス・一覧だけの入れ替え（`astro:before-preparation`・`astro:before-swap`・`astro:after-swap`・`astro:page-load` を `document` に、`pageshow` を `window` に） | そのまま（文書ごとに 1 回。ページの要素を握らない）。一覧だけの入れ替えのスクロールは after-swap で 1 回送るだけで、`window` にリスナーを足さない（2026-12-20 の U5 の修正 2 回目で、2 秒保つ `holdPartialScroll` を消した。下の「一覧だけの入れ替え」）。件数の知らせのタイマーは次の移動の before-preparation で取り消す |
| `seo/JsonLd.astro`                                                 | JSON-LD            | 構造化データ                                                                                             | 対象外（実行しない。head の入れ替えで行き先のものになる）                                                                                                                                                                |

### island（React）で `document`・`window` にイベントを付けるもの

`astro-island` は入れ替えで外れると、`astro:after-swap` でアンマウントする。React の effect の後始末が動く。

| island                                                                                                                      | 付けるもの                                                                        | 後始末                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `atelier/AtelierHeroControls.tsx`（2026-12-17 まで `AtelierIsland.tsx`）                                                                                               | `window` の `blur`・`pagehide`・`pageshow`、`document` の `visibilitychange` など | effect の後始末で外している（確認済み）。`pageswap` での `vt-atelier` はやめた。Tips の「見る」は、カメラが着いたら `navigate()`（`astro:transitions/client`）で移る（以前は `location.href`） |
| `atelier/AtelierTouch.tsx`                                                                                                  | `window` の `pageshow`                                                            | effect の後始末で外している                                                                                                                                                                    |
| `forms/ContactForm.tsx`・`motion/GlobeIsland.tsx`・`motion/TocTrackerIsland.tsx`                                            | `window`・`document` のイベント                                                   | effect の後始末で外している                                                                                                                                                                    |
| `motion/vendor/react-bits/MetaBalls`・`motion/vendor/react-bits/TiltedCard`・`motion/lib/globe/Globe.ts`（2026-12-18）         | `window` の `resize`・`pointermove` など                                          | effect の後始末で外している                                                                                                                                                                    |
| `booking/BookingFrame.tsx` | Cal.com の名前空間の購読（`cal("on")`。`*` と `bookingSuccessfulV2`） | Cal の購読は外せない。`booking/lib/subscriptions.ts` の `listenCal` で名前空間につき 1 回だけ購読し、通知をいまマウントしている予約枠へ渡す。effect の後始末で受け取り口を外す（2 回目のマウントで `booking_scheduled` が 2 回送られないように。2026-12-17 のレビューの指摘 2） |
| `motion/BlobsIsland.tsx`・`motion/CountUpIsland.tsx`・`motion/GooeyNavIsland.tsx`（`GooeyNav`） | 自分の要素へのイベント・`MutationObserver`・`IntersectionObserver`                | effect の後始末で外している                                                                                                                                                                    |

GSAP（`ScrollTrigger` を含む）を使う部品は、章（story の `StoryChapter`。`client/chapter.ts`）だけ（2026-12-17 の Task 7）。章のあるページの `<script>` からだけ読むので、章の無いページは GSAP を読まない（MorphSlider は 2026-12-20 に使わなくなり、vendor のフォルダごと消した。`MorphGallery` は CSS の拭き取りで、GSAP も WebGL も使わない）。

## 一覧だけの入れ替え（2026-12-20 の U2）

ブログの一覧（`/blog/`・`/blog/page/<n>/`・`/blog/category/<slug>/`・`/blog/category/<slug>/page/<n>/`）どうしの移動（カテゴリのタブ・ページ送り・戻る・進む）では、
ヒーロー（3D の場所・h1・導入）とタブ（記事の案内の組）を同じ要素のまま残し、一覧（件数・記事の行・ページ送り）だけを入れ替える。

- **判定。** `lib/places.ts` の `listingGroup` が同じ組（`blog-listing`）なら、`planNavigation` は `list` を返す（reduced-motion・静止画の段階でも `list`）。中身を溶かさない・歩かない・覆わない。
- **方式。** `event.swap` を自前で書き直さず、Astro の入れ替え（head の差し替え・`<body>` の入れ替え・スクリプトの実行）をそのまま通す。
  `astro:before-swap` で、残す要素（`data-nav-keep`）に `data-astro-transition-persist="nav-keep:<鍵>"` を今の文書と行き先の文書の両方に付ける（`preparePartialSwap`）。
  Astro の `swapBodyElement` が残す要素を行き先の同じ場所へ移す（chat の `lib/persist.ts` と同じ仕組み）。入れ替えの後（`astro:after-swap`）に印を外す。
  一覧の中の島（Swipe の Carousel）の水和・`onPage` の作り直しは普段の移動と同じ道を通る（残した要素の中の `onPage` も後始末・作り直しが呼ばれるが、要素はそのまま）。
  - 一覧の組が行き先の文書に無い（`data-nav-partial` が違う）・残す要素が 1 つも合わないときは、普段の入れ替え（溶かさない）になる。
- **head。** title・description・canonical・robots・JSON-LD は、Astro の `swapHeadElements` が行き先のページのものに替える（直接開いたときと同じ。`e2e/flows/blog.spec.ts`）。
- **印（ページの HTML。JS が無いときは何もしない。普通のリンクで各ページを開く）。** `data-nav-partial`（一覧の領域と組）・`data-nav-keep`（残す要素。入れ子にしない）・`data-nav-sync`（残す要素の中で属性だけ行き先のものにする。タブの `aria-current` と見た目）・`data-nav-anchor`（画面の上の位置を保つ要素。タブ）・`data-nav-focus`（入れ替えの後のフォーカス先。`tabindex="-1"`）・`data-nav-status`（残す知らせの領域。`role="status"`。文は行き先の `data-nav-message`）。
- **スクロール。** 押す前にタブが画面に見えていれば（ヘッダーの下から画面の下端まで）、タブを同じ位置に残す（タブも上のヒーローも動かない）。見えていなければ（一覧の下のページ送りを押した）、タブをヘッダーの下に置く（一覧の先頭）。戻る・進むは Astro が履歴に残した位置のまま。
  - 行き先の一覧が短く、保ちたい位置まで文書がスクロールできないとき（スクロールの値は「文書の高さ − 画面の高さ」で頭打ちになり、タブが下へずれる）は、一覧の領域（`data-nav-focus`）の `min-height` に足りない分だけを足してから送る（`partialShortfall`。2026-12-20 の U5。U2 のレビューの Minor 6）。`astro:after-swap` は新しい中身の最初の描画の前なので、後から高さが変わる（CLS）ことはない。足した分は一覧の下の空きになる。戻る・進むでは、Astro が after-swap の前に履歴の位置（`history.state` の `scrollY`）へ送るが、短い一覧では同じく頭打ちになるので、after-swap で同じ分を足して送り直す（`restoreTraverseShortfall`。U5 の修正 1 回目）。試験は `partialScrollTop`・`partialShortfall` の純粋な関数、ページ送り・戻る・進むの部分の入れ替え、短い一覧の押した移動と戻る（どれも `e2e/flows/blog.spec.ts`）。
  - **スクロールは after-swap で 1 回送るだけで、後から引き戻さない（2026-12-20 の U5 の修正 2 回目）。** 短い一覧では、足した高さでやっと届く位置にいるので、最初の描画の後に文書が 1px でも縮むと、ブラウザがスクロールを頭打ちにしてタブがずれる。
    修正 1 回目では、入れ替えの後 2 秒のあいだ位置を保ち直していた（`holdPartialScroll`。`ResizeObserver` と `window` の `scroll`・`wheel`・`touchstart`・`keydown`・`pointerdown`）。しかし入力のイベントを出さないスクロール（スクリーンリーダーの仮想カーソル・VoiceOver や TalkBack のスワイプ・音声操作・ブラウザのページ内検索・スクロールバーのドラッグ）まで引き戻し、支援技術の操作を打ち消していたので消した（U5 の修正 1 回目のレビューの N-1）。
    縮んでいたのは 3D の層のはみ出しではなく、Cookie のバナーを出している間の body の `padding-bottom`（`global.css`。`--consent-banner-height` を使う）だった。値は `<html>` の style にあり、入れ替えで行き先の `<html>` の属性に丸ごと替わるので、行き先の最初の描画では既定の 20rem に戻り、バナーの `ResizeObserver` が測り直した後（最初の描画の後）に十数 px 縮んでいた（1440×2700 の実測: 5616px → 5603px）。
    consent の `ConsentBanner` が `astro:before-swap` で今の値を行き先の `<html>` に写すようにして、縮み自体を無くした（写した後の文書の高さは、最初の描画の後も変わらない）。
    一覧どうしの移動で `document`・`window` に足すリスナーは無い（Router の `astro:*` のリスナーは文書ごとに 1 回。件数の知らせのタイマーは次の移動の `astro:before-preparation` で取り消す）。後から縮むものを足すとき（入れ替えの後に高さが決まる部品を一覧の下・フッターに置くなど）は、引き戻しで補わず、最初の描画の前に高さが決まるようにする。
    「入力でないスクロールを引き戻さない」ことは、短い一覧の試験の中で、移った直後に `window.scrollTo` で上へ 300px 動かし、2.5 秒後もそのままであることで確かめる（`e2e/flows/blog.spec.ts`）。
- **残す要素の中の `transition:persist`（入れ子。2026-12-20 の U5。U2 のレビューの Minor 5）。** 上の「`data-nav-keep` は入れ子にしない」は残す要素どうしの決まり。Astro の persist の要素が残す要素の中に入ることはある: 3D の層（`#atelier-stage`。`transition:persist="atelier-stage"`）は、`atelier/stage/layout.ts` の `restStage` がヒーローの枠（`[data-stage-frame]`）の中へ実際に移す。部分の入れ替えでは Astro の `swapBodyElement` がヒーロー（`nav-keep:blog-hero`）を退避した後、その中の `#atelier-stage` を別にもう一度取り出し、行き先の body の直下の置き場へ移す。page-load（入れ替えの後のマイクロタスク）で `bind.ts` の `restStage` が枠へ戻すので、描画の前に戻る見込み（普段の `swap` の移動と同じ道）。`list` は中身を溶かさないので、1 フレームでも枠から外れて描かれると見える。`moveBefore` の無いブラウザ（WebKit・Firefox）で、3D が動いている状態でタブを往復して、ちらつきが無いことを実機で見る（`docs/superpowers/plans/2026-12-16-story-scroll-redesign-manual-check.md`）。
- **動き。** 新しい一覧の領域（`data-nav-entering`）を不透明度だけで 1 回浮かべる（`router.css`。`--motion-duration-small`）。View Transitions のルートの重ね合わせはしない（二重の動きにしない）。reduced-motion では浮かべない。
- **例外（上の「スクリプトの決まり」・AGENTS.md の「移動の後のフォーカスは main h1」と食い違う所。一覧どうしの移動だけ）。**
  - フォーカスは `main h1` ではなく一覧の領域（`[data-nav-focus]`。`role="region"`・`aria-label="記事の一覧"`）へ移す（`preventScroll`）。h1 は残した要素の中で変わらないので、読み上げの位置を替わった一覧の頭にそろえる。
  - 件数（一覧の頭の「「経営と業務改善」の記事 4 件」など。`site-content` の `blogIndex.listCount`）を、残した `role="status"` の領域で知らせる。ClientRouter の route announcer（ページ名。60ms 後）の後に読ませるため、150ms 待って文を入れる。最初の表示では空（読ませない）。
- **ページビュー。** 例外にしない。手で送らない。Astro が 1 回の移動で `pushState` を 1 回呼ぶので、GA4 の「ブラウザの履歴の変更」・PostHog の `history_change` が 1 回ずつ数える（戻る・進むは `popstate`。普段の移動と同じ）。`e2e/flows/blog.spec.ts` が `pushState` の回数と演出（`list`・溶かさない）を確かめる。

## 3D の層と移動の演出（Task 4。2026-12-17）

設計書 §5・§6。3D は全ページで 1 つの層（atelier の `AtelierStage`・`stage/`）が持ち、移るときにカメラを歩かせる。

| 部品 | 役割 |
| --- | --- |
| `atelier/components/AtelierStage.astro` | `#atelier-stage`（`transition:persist="atelier-stage"`・`transition:animate="none"`・`aria-hidden`）と読み込みの設定（`#atelier-stage-config`）。BaseLayout の body に全ページで置く |
| `atelier/stage/stage-controller.ts` | `getStage()`。状態（idle・loading・live・still・failed）・場所・歩く（`walkTo`。上限 `durationMs + 500`）・覆う（`setVeiled`）・描く繰り返し（rAF は 1 本）・端末の速さの判定 |
| `atelier/stage/browser-env.ts` | 本物のブラウザの API と three の読み込み（`createAtelierScene`）。`html[data-stage]` を付ける |
| `atelier/stage/layout.ts` | canvas の置き場所。止まっている間は冒頭の枠（`[data-stage-frame]`）の中、歩く間は画面に固定（`data-stage-at`） |
| `atelier/stage/bind.ts` | ページごとのつなぎ（`main [data-place]` で ensure・枠が画面の外なら覆う）。開発のときだけ `window.__atelierDebug`（`place()`・`walking()`・`stats()`）。重なる移動では前の移動の続きで層を動かさない（Task 5） |
| `atelier/components/AtelierPlace.astro` | 各ページの冒頭の「場所」（`<section data-place>`。full は画面いっぱい・band は高さ 40svh の帯）。live でない間は同じ場所の静止画 |
| `atelier/islands/AtelierHeroControls.tsx` | トップの操作（歩く・Tips・名札・MotionPause）。シーンを作らず `getStage().scene()` を借りる（以前の `AtelierIsland.tsx`） |

決めたこと（★ の項目の変更を含む）:

- **canvas の置き場所（設計書 §5 の「背面に固定した 1 枚の canvas」を変えた）。** 止まっている間も画面に固定すると、枠の外に 3D が透けないよう、スクロールのたびに切り抜きを JS で合わせ直すことになり、ずれる。止まっている間は冒頭の枠の中に置き（ページと一緒にスクロールする）、歩く間だけ画面に固定した。Astro の persist は、要素が前の body のどこにあっても行き先の placeholder（BaseLayout の `AtelierStage`）に移すので、枠の中に置いたままでよい。入れ替えの直後（`astro:after-swap`）に行き先の枠へ移す。
- **canvas は最初の HTML に無い。** 3D を出すと決めたときに作る（規約に直接来た人・WebGL なし・reduced-motion には作らない。three も読まない）。
- **reduced-motion は 3D を出さない（still）。** 設計書の「瞬時に切り替える」は、静止画のまま 180ms で入れ替えることで満たす（演出は instant）。
- **一時停止（`motion:atelier`）は静止画の段階として扱う。** 止めた人を歩かせない。止めたまま来たトップでは three を読まない（以前と同じ）。再開すると層が読み込み直す。
- **中身を溶かす。** BaseLayout の告知帯・パンくず・main・フッターに `data-page-content` を付け、`html[data-nav-out]` の間 opacity 0。ヘッダー・同意・チャットは溶かさない。章の面（story の `StoryChapter` の `data-veil`）は、それより先に（micro の 120ms で）不透明度だけで下げる（2026-12-17 の Task 7）。transform を付けないのは、sticky で留まっている章の頭（2026-12-20 の Task 16a）の包含ブロックを変えないため（transform を付けると頭が留まらなくなる）。章の無いページは今まで通り。
- **トップに戻ったときのフォーカスと文字の板。** 移動の後のフォーカスは、ほかのページと同じく main h1 に移す。h1 は文字の板の中にあるので、板は `:focus-within` で見える（歩いた後〈`data-atelier-moved`〉に隠していた板も、戻った直後は出る）。読み上げの位置と見た目をそろえるためで、Tab で移るか歩き出すとまた隠れる。
- **同意バナー**は `transition:persist="consent"`。**チャットのウィジェット**は、chat の `lib/persist.ts` が `astro:before-swap` で Chatwoot の要素（`style#cw-widget-styles`・`#cw-widget-holder`・`#cw-bubble-holder`）に persist の印を付け、行き先の body に同じ印・同じ id の空の要素を置く（Astro が `moveBefore` で移すので iframe を読み込み直さない）。Chatwoot の SDK 自身も `astro:before-swap` で要素を行き先の文書へ `appendChild` するが、別の文書への移動なので iframe が読み込み直される。行き先に同じ id の要素があると SDK は移さないので、空の要素に id を付けて止める。
- **無料相談の送信の後・無料 DL の後の移動**は `navigate()`（`astro:transitions/client`）。以前は `location.assign`。
- **移動が終わらなかったときの取り戻し（2026-12-17 の修正ラウンド 1）。** 溶かす印（`data-nav-out`・`data-nav`）・固定した層・歩きかけたカメラは `astro:page-load` で戻すが、page-load が来ない経路が 3 つある。Router の `recover()` が印を外し、`stage/bind.ts` の `settleStageOnPage()` で層を今のページの枠に戻してカメラを今の場所に置く（`jump`）。
  - 取得の後に `preventDefault` された（HTML でない同じオリジンの資源。記事本文の `data-astro-reload` の無い PDF など。Astro は `location.href` に落ち、ダウンロードならページは離れない）: 包んだ loader の中で、取得の後に `event.defaultPrevented` を見る。
  - 途中で同じページの # への「戻る」に中断された（Astro は前の移動を abort するだけ）: `event.signal` の abort を聞き、次の番（`setTimeout 0`）で新しい移動が始まっていなければ戻す。済んだ移動の signal は次の移動の始まりに abort されるので、途中の移動の番号（`inFlight`。page-load で 0）と一致するときだけ戻す。
  - 落ちた先から bfcache で戻った: `pageshow` の `persisted` で戻す。
  - e2e は `e2e/flows/walk-recover.spec.ts`。bfcache は Playwright の Chromium と dev サーバーでは載らないので、移動の途中の文書に `pageshow`（`persisted: true`）を送って確かめる。
- **GPU の無い端末は three を読む前に静止画（2026-12-17 の修正ラウンド 1）。** GPU の無い機械では three と glb の読み込みでメインスレッドが約 18 秒止まる。速さの判定（`lib/quality.ts`）は読み込んだ後にしか測れないので、判定（`atelier:quality`）がまだなら、`atelier/lib/gpu.ts` の `softwareRendering()` で先に見分ける（小さな canvas で `failIfMajorPerformanceCaveat: true` の文脈が取れない、または `UNMASKED_RENDERER` に SwiftShader・llvmpipe・Software・Microsoft Basic Render を含む。確かめた文脈は `loseContext` で捨てる）。判定が残っていればそれに従う（e2e・a11y の検査は `{ live: true }` を置いて 3D を出す）。トップの操作（`AtelierHeroControls`）も同じ決め方。
- **速さの判定は、トップ以外に直接来たときも進む。** 判定がまだなら、合図（トップの操作）の無いページでも測る 3 秒の間だけ描き続ける。
- **漏れの検査（50 往復）。** 描く繰り返しは、e2e の init script（`e2e/flows/support/walk.ts` の `countRaf`）で `requestAnimationFrame` を包み、待っている callback の数を、止まっている間と歩いている途中（移り始めて 300ms 後）の両方で数える（層の `stats().rafLoops` は層自身の繰り返しの 0/1 だけ）。`stats().scrollTriggers` は、章（`story/client/chapter.ts`）が読まれた文書では `ScrollTrigger.getAll().length`（`setScrollTriggerCounter` に登録。2026-12-17 の Task 7）、章を一度も読んでいない文書では 0。章のあるページ（作業用のページ `/dev-fixtures/story/`）と料金の 20 往復で、章のページでは章の数（3）、料金では 0 のままであることを `e2e/flows/walk.spec.ts` で確かめる。

## 重なる移動（Task 5。2026-12-17。計画の Review Focus 3）

歩いている途中に、もう一度リンクを押す・戻るを押しても、歩行が重ならず、最後に選んだ行き先に着いてその中身が出る。

- **取得の途中（歩いている途中を含む）に次の移動が始まったとき。** ClientRouter が前の移動を abort し、前の移動は入れ替えずに止まる。
  前の歩きは、次の移動の `walkTo` が打ち切る（`finishWalk(false)`。Promise はすぐ解決する）。次の移動は今のカメラの位置から行き先へ歩き直す。
  ここは Task 3・4 の仕組みのままで足りていた（e2e で確かめた）。
- **取得と歩きが済んだ後（View Transitions が前の画面を写している間）に次の移動が始まったとき。** 前の移動の入れ替え
  （`astro:before-swap`・`astro:after-swap`）と `astro:page-load` が、次の移動の始まりの後に届く。以前はこのとき、前の移動の続きが次の移動の途中の画面を崩した
  （溶かす印 `data-nav-out` が外れて前の移動の行き先の中身が見えたまま歩く・3D の層が前のページの枠に戻って固定が外れる・前のページの h1 にフォーカスが移る・途中の移動の番号が 0 に戻り取り戻しが効かなくなる）。
- そこで、移動ごとに世代を進める（`lib/generation.ts` の `navGenerations`）。Router が `before-preparation` で `begin`、`before-swap` で `enter`（画面の中身をその移動の世代にする）、取り戻しで `settle` を呼ぶ。
  画面の中身が最後に始まった移動より古い間（`superseded()`）は、前の移動の続きを捨てる。
  - Router: `page-load` の片付け（溶かす印・演出の印・途中の番号）とフォーカスの移動をしない。`before-swap` では、次の移動の演出の印（`data-nav`）と溶かす印（`data-nav-out`）を行き先の文書へ持ち越す。
  - 3D の層（atelier の `stage/bind.ts`）: `after-swap` と `page-load` で層を枠へ戻さない。覆いの上げ下げ（`setVeiled`）・用意（`ensure`）もしない（`IntersectionObserver` の知らせも、移動の途中は捨てる）。
    次の移動が取りやめになってこのページに残ったら、取り戻し（`settleStageOnPage`）が層を戻し、見えていれば用意する。
  - 部品の `onPage` の setup は、前の移動の page-load でもそのまま呼ぶ（画面にある DOM は前の移動の行き先のもの。次の移動の `before-swap` で片付ける）。
- e2e は `e2e/flows/walk.spec.ts` の「重なる移動」の 3 件。押す・戻るは、ページの時計で移り始めて 200ms に行う（Playwright の往復の遅れで、移り終えた後に押すことにならないよう）。
  入れ替えの直前の競り合いは、前の移動の `before-swap` で次の移動を始めて再現する。

## カード → 詳細の形のつながり（Task 5 で決めた。2026-12-17）

**残さない。** `transition:name` でカード（`BlogCard`・`ServiceCard`）から詳細の見出し・画像へつなぐ形は戻さない。

- 歩く移動（walk）では、前のページの中身を溶かして 3D の層を全面に見せ、カメラが行き先まで歩いてから中身が出る。カードの形を詳細へ運ぶ動きを足すと、
  「中身が溶ける・カメラが歩く」に「カードが動く」が重なり、1 回の移動で目を引く動きが 2 つになる（設計書 §6.7「二重の動きにしない」・動きの規則「1 つの画面で目を引く動きは 1 つまで」）。
- カードの形は、溶けている間は見えない（`data-nav-out` で opacity 0）。`transition:name` で運ぶには溶かす対象から外す必要があり、溶かす面（章の面 `data-veil`）と食い違う。
- 3D を出さない端末の移動（still）は、行き先の冒頭の静止画を寄せながら浮かべる（router.css）。以前の形のつながり（旧 `morph.ts`）の「押した所へ寄る」の役は、この動きで足りるとした（Task 3 の判断）。
- ブログ記事どうしの移動（swap）は中身を入れ替えるだけで、場所も動かない。ここに形のつながりを入れても、記事の一覧 → 記事の 1 か所だけになり、歩く移動との組み合わせで動きの決まりが 2 通りになる。
- そのため、`BlogCard`・`ServiceCard` に残していた印（`data-morph-source`・`data-morph`）と、`BlogCard` の `morph` の引数を消した。

## 残り（後のタスク）

- **ページ名の読み上げ（Task 16）。**
  - いまは ClientRouter の route announcer に任せる。NVDA で足りないと分かったら、Task 16 で直す。
