# page-transition

公開サイトのページ移動。2026-12-16 に、文書間の View Transitions（`@view-transition`・`pageswap`・`pagereveal`）から
Astro の `ClientRouter` に移した（設計書 `docs/superpowers/specs/2026-12-16-story-scroll-redesign-design.md` の §6.5・§6.7、計画の Task 3）。

| ファイル                       | 役割                                                                                                                                                                 |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `components/Router.astro`      | `<ClientRouter fallback="swap" />` と、入れ替えをまたいだ `<html>` の属性の持ち越し・移動の後のフォーカス・移動の演出（walk・swap・quiet・still・instant。Task 4）。`BaseLayout` の head に全ページで置く（規約・ポリシーも） |
| `components/router.css`        | 移動の演出の見た目（`<html data-nav>`・`data-nav-out`）。中身（`data-page-content`）を溶かす・静止画の段階の浮かび上がり                                              |
| `lib/lifecycle.ts`             | `onPage(setup)`。`astro:page-load` で作り、`astro:before-swap` で片付ける。部品の `<script>` はこれを使う                                                            |
| `lib/places.ts`・`lib/plan.ts` | パスの分類と移動の演出の判定表（Task 1）。Router が `astro:before-preparation` で使う（Task 4）                                                                        |

## ClientRouter のもとでのスクリプトの決まり

`ClientRouter` は `<head>` と `<body>` を入れ替えるだけで、文書（`window`・`document`）は最初の読み込みのまま残る。

- **バンドルする `<script>`（モジュール）は、文書ごとに 1 回だけ実行される。** 2 回目以降の移動では実行し直さない。
  - ページの要素に結びつく処理は `onPage` の中に書く。登録した時点で移動の途中でなければ setup をすぐ呼ぶ（最初の `astro:page-load` は window の load まで来ないので、それを待つとボタンが load まで反応しない。最初の page-load では二重に呼ばない）。移動の途中に登録したものは行き先の page-load で呼ぶ。要素へのイベント・`IntersectionObserver`・`ResizeObserver`・`setInterval`・rAF・WebGL が該当する。後始末の関数で外す。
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

## スクリプトの一覧と直し方（Task 3 の洗い出し）

`grep -rln "<script" --include=*.astro src` で出たもの。JSON-LD（`seo` の `JsonLd`）は実行しないので除く。

| 部品                                                               | 種類               | 中身                                                                                                     | 直し方                                                                                                                                                                                                                   |
| ------------------------------------------------------------------ | ------------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `layout/BaseLayout.astro`                                          | inline（head）     | 時間帯 `data-atelier-phase` を最初の描画の前に付ける                                                     | 全ページで出す。規約・ポリシーでも出す（以前は C のページで出さなかった）。中身は全ページで同じなので再実行しない。移動の後は Router が `before-swap` で控えた値を付け直す                                               |
| `layout/MobileMenuSheet.astro`                                     | モジュール         | ハンバーガーと `<dialog>` の開閉                                                                         | `onPage`。`AbortController` で外し、開いていたら閉じる                                                                                                                                                                   |
| `consent/ConsentBanner.astro`                                      | inline             | 未同意ならバナーを出す                                                                                   | `data-astro-rerun`。移るたびに Cookie を読み直す                                                                                                                                                                         |
| `consent/ConsentBanner.astro`                                      | モジュール         | バナーのボタン・高さの監視（`ResizeObserver`）・再表示                                                   | 要素に付けるものは `onPage`。`AbortController`・`disconnect`・購読の解除で外す。`[data-consent-open]` の `document` への委譲は最上位で 1 回。バナーは `transition:persist="consent"`（Task 4）                          |
| `chat/ChatLoader.astro`                                            | モジュール         | Chatwoot の読み込み・受付時間の `setInterval`・`visibilitychange`・同意の購読・`[data-chat-open]` の委譲 | そのまま（文書ごとに 1 回）。ページの要素を握らない。ウィジェットは `astro:before-swap` で持ち越す（`lib/persist.ts`。上の「3D の層と移動の演出」）                                                                                                                     |
| `analytics/AnalyticsHead.astro`                                    | モジュール         | 計測の起動（GA4・PostHog・CTA の押下と表示）                                                             | 起動は 1 回のまま（二重に初期化しない）。CTA の表示の観測（`IntersectionObserver`・`document.body` の `MutationObserver`）は `lib/boot.ts` の `onPage` で、移るたびに作り直す。1 ページ 1 回の記録（`viewed`）も空にする |
| `source-dl/SourceDlRedirect.astro`                                 | モジュール         | 無料 DL の CTA の押下（zip を開いて無料相談へ）                                                          | そのまま（`document` への委譲を 1 回）。CTA に `data-astro-reload` を付けた（`site-content/cta.ts` の `ctaDataAttributes`）                                                                                              |
| `motion/GlowGrid.astro`                                            | モジュール         | カードの光の縁（`pointermove`・rAF・指の押下）                                                           | `onPage`。リスナー・rAF・`watchTouchPress` を外す                                                                                                                                                                        |
| `motion/Tilt3d.astro`                                              | モジュール         | カードの傾き（`pointermove`・`pointerleave`・rAF・指の押下）                                             | `onPage`。`AbortController`・rAF・`watchTouchPress` を外す                                                                                                                                                               |
| `motion/Pin3d.astro`                                               | モジュール         | 指で押している間の印                                                                                     | `onPage`。`watchTouchPress` の戻り値で外す                                                                                                                                                                               |
| `motion/ToolMarquee.astro`                                         | モジュール         | 指で押している間だけ流れを止める                                                                         | `onPage`。`watchTouchPress` の戻り値で外す                                                                                                                                                                               |
| `motion/ToolMarquee.astro`                                         | inline             | 前のページで止めていたら最初から止める                                                                   | `data-astro-rerun`                                                                                                                                                                                                       |
| `motion/GlobeOsaka.astro`                                          | inline             | 前のページで止めていたら最初から止める                                                                   | `data-astro-rerun`                                                                                                                                                                                                       |
| `motion/MorphGallery.astro`                                        | モジュール         | 写真の切り替え（`runWhenVisible`・ogl の WebGL・`change`）                                               | `onPage`。`runWhenVisible` の解除・`change` の解除・`MorphEngine.destroy()`。読み込み中に移ったら作らない                                                                                                                |
| `atelier/AtelierHero.astro`                                        | inline             | ポスターの時間帯の 1 枚・一時停止・文字の板を隠す印                                                      | `data-astro-rerun`（`document.currentScript` は再実行でも使える）                                                                                                                                                        |
| `atelier/AtelierList.astro`                                        | inline             | 一覧の画像の時間帯の 1 枚                                                                                | `data-astro-rerun`                                                                                                                                                                                                       |
| `atelier/AtelierStill.astro`                                       | inline             | 静止画の時間帯の 1 枚（以前は `vt-atelier` の受け渡しも）                                                | `data-astro-rerun`。受け渡し（`atelier:vt`・`VT_STORAGE_KEY`・`VT_MAX_AGE_MS`）はやめた                                                                                                                                  |
| `page-transition/PageTransition.astro`・`PageTransitionHead.astro` | モジュール・inline | 文書間の View Transitions                                                                                | 消した（`Router.astro` に替えた）                                                                                                                                                                                        |
| `seo/JsonLd.astro`                                                 | JSON-LD            | 構造化データ                                                                                             | 対象外（実行しない。head の入れ替えで行き先のものになる）                                                                                                                                                                |

### island（React）で `document`・`window` にイベントを付けるもの

`astro-island` は入れ替えで外れると、`astro:after-swap` でアンマウントする。React の effect の後始末が動く。

| island                                                                                                                      | 付けるもの                                                                        | 後始末                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `atelier/AtelierHeroControls.tsx`（2026-12-17 まで `AtelierIsland.tsx`）                                                                                               | `window` の `blur`・`pagehide`・`pageshow`、`document` の `visibilitychange` など | effect の後始末で外している（確認済み）。`pageswap` での `vt-atelier` はやめた。Tips の「見る」は、カメラが着いたら `navigate()`（`astro:transitions/client`）で移る（以前は `location.href`） |
| `atelier/AtelierTouch.tsx`                                                                                                  | `window` の `pageshow`                                                            | effect の後始末で外している                                                                                                                                                                    |
| `forms/ContactForm.tsx`・`motion/GlobeIsland.tsx`・`motion/TocTrackerIsland.tsx`                                            | `window`・`document` のイベント                                                   | effect の後始末で外している                                                                                                                                                                    |
| `motion/vendor/react-bits/MetaBalls`・`motion/vendor/aceternity/GlowingEffect`                                              | `window` の `resize`・`pointermove` など                                          | effect の後始末で外している                                                                                                                                                                    |
| `booking/BookingFrame.tsx` | Cal.com の名前空間の購読（`cal("on")`。`*` と `bookingSuccessfulV2`） | Cal の購読は外せない。`booking/lib/subscriptions.ts` の `listenCal` で名前空間につき 1 回だけ購読し、通知をいまマウントしている予約枠へ渡す。effect の後始末で受け取り口を外す（2 回目のマウントで `booking_scheduled` が 2 回送られないように。2026-12-17 のレビューの指摘 2） |
| `motion/BlobsIsland.tsx`・`motion/CountUpIsland.tsx`・`motion/GooeyNavIsland.tsx`（`GooeyNav`） | 自分の要素へのイベント・`MutationObserver`・`IntersectionObserver`                | effect の後始末で外している                                                                                                                                                                    |

GSAP（`ScrollTrigger` を含む）を使う部品は、いまのページには無い（`vendor/react-bits/MorphSlider/MorphSlider.tsx` は使っていない。`MorphGallery` は `engine.ts` だけを使う）。

## 3D の層と移動の演出（Task 4。2026-12-17）

設計書 §5・§6。3D は全ページで 1 つの層（atelier の `AtelierStage`・`stage/`）が持ち、移るときにカメラを歩かせる。

| 部品 | 役割 |
| --- | --- |
| `atelier/components/AtelierStage.astro` | `#atelier-stage`（`transition:persist="atelier-stage"`・`transition:animate="none"`・`aria-hidden`）と読み込みの設定（`#atelier-stage-config`）。BaseLayout の body に全ページで置く |
| `atelier/stage/stage-controller.ts` | `getStage()`。状態（idle・loading・live・still・failed）・場所・歩く（`walkTo`。上限 `durationMs + 500`）・覆う（`setVeiled`）・描く繰り返し（rAF は 1 本）・端末の速さの判定 |
| `atelier/stage/browser-env.ts` | 本物のブラウザの API と three の読み込み（`createAtelierScene`）。`html[data-stage]` を付ける |
| `atelier/stage/layout.ts` | canvas の置き場所。止まっている間は冒頭の枠（`[data-stage-frame]`）の中、歩く間は画面に固定（`data-stage-at`） |
| `atelier/stage/bind.ts` | ページごとのつなぎ（`main [data-place]` で ensure・枠が画面の外なら覆う）。開発のときだけ `window.__atelierDebug`（`place()`・`stats()`） |
| `atelier/components/AtelierPlace.astro` | 各ページの冒頭の「場所」（`<section data-place>`。full は画面いっぱい・band は高さ 40svh の帯）。live でない間は同じ場所の静止画 |
| `atelier/islands/AtelierHeroControls.tsx` | トップの操作（歩く・Tips・名札・MotionPause）。シーンを作らず `getStage().scene()` を借りる（以前の `AtelierIsland.tsx`） |

決めたこと（★ の項目の変更を含む）:

- **canvas の置き場所（設計書 §5 の「背面に固定した 1 枚の canvas」を変えた）。** 止まっている間も画面に固定すると、枠の外に 3D が透けないよう、スクロールのたびに切り抜きを JS で合わせ直すことになり、ずれる。止まっている間は冒頭の枠の中に置き（ページと一緒にスクロールする）、歩く間だけ画面に固定した。Astro の persist は、要素が前の body のどこにあっても行き先の placeholder（BaseLayout の `AtelierStage`）に移すので、枠の中に置いたままでよい。入れ替えの直後（`astro:after-swap`）に行き先の枠へ移す。
- **canvas は最初の HTML に無い。** 3D を出すと決めたときに作る（規約に直接来た人・WebGL なし・reduced-motion には作らない。three も読まない）。
- **reduced-motion は 3D を出さない（still）。** 設計書の「瞬時に切り替える」は、静止画のまま 180ms で入れ替えることで満たす（演出は instant）。
- **一時停止（`motion:atelier`）は静止画の段階として扱う。** 止めた人を歩かせない。止めたまま来たトップでは three を読まない（以前と同じ）。再開すると層が読み込み直す。
- **中身を溶かす。** BaseLayout の告知帯・パンくず・main・フッターに `data-page-content` を付け、`html[data-nav-out]` の間 opacity 0。ヘッダー・同意・チャットは溶かさない。Task 7 で章の面（`data-veil`）に付け替える。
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
- **漏れの検査（50 往復）。** 描く繰り返しは、e2e の init script（`e2e/flows/support/walk.ts` の `countRaf`）で `requestAnimationFrame` を包み、待っている callback の数を、止まっている間と歩いている途中（移り始めて 300ms 後）の両方で数える（層の `stats().rafLoops` は層自身の繰り返しの 0/1 だけ）。`stats().scrollTriggers` は、GSAP の ScrollTrigger を使う部品がまだ無いので、Task 7 で `setScrollTriggerCounter`（`stage/browser-env.ts`）に数え方を登録するまでの仮の値（常に 0）。

## 残り（後のタスク）

- **カード → 詳細の形のつながり（Task 5 で決める）。**
  - `BlogCard`・`ServiceCard` の `data-morph-source`・`data-morph` の印は残してある。読む処理は無い。
- **ページ名の読み上げ（Task 16）。**
  - いまは ClientRouter の route announcer に任せる。NVDA で足りないと分かったら、Task 16 で直す。
