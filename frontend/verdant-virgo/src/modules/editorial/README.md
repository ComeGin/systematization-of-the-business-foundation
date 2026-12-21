# editorial（誌面のような組み方の部品）

2026-12-18 の Task 10C で作った。設計は `docs/superpowers/specs/2026-12-18-editorial-layout-design.md`（4 節・9.1 節）。
カードの格子に替えて、罫線・大きな番号・余白で組むための部品を置く。ページは `@/modules/editorial` から import する。

| 部品                  | 中身                                                                                                                                                                                                                                          | 印（テストが拾う）                             |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `ChapterHead`         | 章の頭の組み（`StoryChapter` の pin の中）。大きな章番号（飾り。`aria-hidden`）・「CHAPTER 0n / 0m」・章の名前と、h2・つなぎの文・導入文。`align` は left／right／center。`photo` の slot（media の `BleedPhoto`）があれば文 7/12 と写真 5/12（画面の端まではみ出す。はみ出す長さは章の頭の幅〈`100cqw`〉から出す。`100vw` はスクロールバーの幅を含むので使わない。2026-12-19 の Task 10B） | 章の数は `[data-note]`                         |
| `IndexList`           | 罫線の一覧。項目の頭に 2 桁の番号（`aria-hidden`。順番は `<ol>` が伝える。`ordered={false}` の `<ul>` には番号を描かない）。`columns` 1／2、`level` h3／h4。`href` があれば見出しがリンク                                                                                                     | `[data-index-list]`・`[data-index-no]`         |
| `KeyFigure`           | 特大の数字（Poppins 60px／40px）と単位・短い見出し（`dt`）。default の slot に今の文、`notes` に出典の注記。比べる印は付けない                                                                                                                | `[data-key-figure]`・`[data-key-figure-value]` |
| `Pull`                | 引き出しの一文（24〜30px・太さ 600・左に罫）。今ある文の要素を包む（文を複製しない）                                                                                                                                                          | `[data-pull]`                                  |
| `Split`               | 左右の組み（7:5 か 5:7）。Mobile は縦に積む                                                                                                                                                                                                   | `data-ratio`                                   |
| `blendFor(order, id)` | 章の下の端のグラデーション（ToneBlend）の色。最後の章・次の章と同じ段なら `null`。並びに無い id は例外                                                                                                                                        | —                                              |
| `Timeline`            | 年表（2026-12-20 の Task 13。会社概要の経歴）。左の列に年、右の列に内容を罫線で区切る。`<ol>`。3 行以上ならスマホは横スライド（`Swipe` の `card`） | `[data-timeline]`・`.ed-timeline__period` |
| `PhotoHead`           | 章に分けないページの節の頭（2026-12-20 の Task 13。無料相談・ブログ一覧）。ChapterHead の写真ありと同じ 7/12 と 5/12 ＋画面の端までのはみ出しを、章番号なしで組む。slot は default（文）と `photo`（`BleedPhoto`） | `.ed-photohead` |
| `Gallery`            | 2 列のパネル（MagicBento の見た目）。押すと shadcn/ui の Dialog で本文を開く（スマホ）。Desktop と JS なしでは本文をパネルの下にそのまま見せる。`href` のある項目はリンクのパネル | `[data-gallery-body]`                          |
| `Swipe`              | スマホの横スライド（scroll-snap。Carousel と GradualBlur）。slot の一覧の li（`[data-swipe-item]`）を 1 枚ずつにする。`card` で shadcn/ui の Card に包む。自動再生しない。容れ物は `role="group"`（region にしない。章の section と landmark が二重になるため。2026-12-20 の 16b）・`aria-label`・`tabindex="0"`、位置は「2 / 6」（替わると読み上げる。位置の表示が `aria-live="polite"`、並びの側は off。16b の修正 2）。全部のスライドを描き、外側の枠が切るので、画面の外のスライドの中にも Tab で届く | `[data-swipe-item]`                           |
| `TableCards`         | 表。Desktop は格子か shadcn/ui の `Table`（`desktop="table"`）、スマホは 1 行 1 枚のカード（`<dl>`）の横スライド。props は下の「使い分け」 | `[data-table-cards]`・`data-desktop`・`data-mobile` |
| `LoopOrbit`          | トップの 06「輪の上を光が回る」（2026-12-20 の Task 13B）。輪・段の名前・段の一覧（`<ol>`）・スマホの吹き出し（U4）。`styles/loop.css` と `client/loop-orbit.ts` | `<html data-loop-orbit-motion>`                |

- 見た目は `styles/`（入口は `styles/editorial.css`。`global.css` が `story.css` の後に読む。部品ごとのファイルを `@import` で読む。2026-12-19 に分けた）。色は段階のトークン（`--tone-*`）だけ。透明度で薄めない。
- ToneBlend の帯は `StoryChapter` が章の最後の子として出す（`[data-tone-blend]`。高さは `--blend-h: 24svh`）。この範囲に文字を置かない。
- 導入文は `global.css` の `type-lead`（18px／20px）に `ed-lead`（最大 40em）と `data-lead` を付ける。
- 注記（14px）は `data-note` を付ける（「本文は 16px 以上」の検査の例外の印）。
- 動き: 罫線が引かれるのは CSS の scroll-driven animation（`styles/motion.css`）。章番号が回る（Shuffle）・一覧の行が順に現れる（AnimatedList）は motion の素の script（`ShuffleNumber`・`AnimatedIndexList`）。特大の数字（Counter）・引き出しの一文（ScrollReveal）・2 列の並び（MagicBento）・横スライド（Carousel）は motion の島。どれも、対応しないブラウザ・動きを減らす設定・JS が無いときは最初から見えている。
- このモジュールの `client.ts` は無い。ブラウザで動くのは、`Swipe` の帯の属性を付ける小さな script（onPage）だけ。ほかの動きは motion の部品が持つ。


## 使い分け（2026-12-20。ADR-34）

| 場面 | 使う部品 | 使わない・注意 |
| --- | --- | --- |
| 章の頭 | `ChapterHead`（`StoryChapter` が呼ぶ）。写真があるときは `photo` の slot に `BleedPhoto` | 章に分けないページ（無料相談・ブログ一覧）の節の頭は `PhotoHead`。章番号は付けない |
| 並んだ項目（サービス・約束・理由・困りごと・FAQ の入口） | `IndexList`（罫線・大きな番号）。スマホで短いものは `mobile="gallery"`／`Gallery`、長いものは `Swipe` | 項目をアイコン付きのカードの格子にしない。カード（Card）は押せるまとまりだけ |
| 売りの数字 | `KeyFigure`（516.6万円は統計から算出した値で `site-content/top.ts` の `promises.figures` に直書き、285万円は料金の定数からの試算〈`top.ts` の `YEAR_TRIAL_MAN`〉。比べる矢印は付けない）。動かさない所は `still` | 数字を注記の小さな字に埋めない |
| 引き出しの一文 | `Pull`（今ある文の要素を包む） | 文を複製しない |
| 左右の組み | `Split`（7:5 か 5:7） | スマホは縦に積まれる |
| 表（料金・サービスの比べ方・進め方・達成基準） | `TableCards` | 下の props。表として読ませたい所だけ `desktop="table"`（表とカードの 2 つが HTML に出る） |
| 経歴・年表 | `Timeline`（3 行以上でスマホは横スライド） | |
| トップ 06 の輪 | `LoopOrbit`（章 06 だけ。`TOP.loop` の文言） | 以前の `.ed-loop`（TrimPath の周りに IndexList）は置き換えた。TrimPath と IndexList はほかの所で使う |
| 章の境目 | `blendFor(order, id)` が色を返し、`StoryChapter` が ToneBlend の帯を出す | 帯の範囲に文字を置かない |

### `TableCards` の props（2026-12-18〜20）

| prop | 意味 |
| --- | --- |
| `caption`・`columns`・`rows` | 表の名前（`<caption>` と横スライドの領域の名前）・列の見出し（先頭は行の見出しの列）・行（`title` が行の見出し、`cells` が残りの列。数は `columns` と合わせる。合わなければビルドで止める） |
| `desktop` | `'cards'`（既定。格子）／`'table'`（shadcn/ui の `Table`） |
| `captionHidden` | 表の名前を見た目に出さない（読み上げの `caption` は残す。見出しと同じ言葉のとき） |
| `mobile` | `'cards'`（既定。1 行 1 枚のカードの横スライド）／`'none'`（スマホで出さない。`desktop="table"` のときだけ） |
| `tableColumns` | Desktop の表の列の見出し（省略すると `columns`）。カードの見出しと表の行の見出しの作りが違うとき（達成基準の表は表が 6 列、カードの見出しは「番号 達成基準」） |
| `rows[].tableHead`・`rows[].tableCells` | 表の行の見出し（`th scope="row"`）と残りの列（`tableColumns` の数 − 1）。カードは今までどおり `title` と `cells` |
| `wrap` | 表の見出し・セルを折り返す（列が多く行の見出しが長い表）。値が空のセルは、カードでは行を出さず、表では空のセルのまま |
| `level` | カードの見出しの段（h3／h4） |

## 2026-12-18 19:25（Task 10C の Step 4c）

- `Gallery`: スマホは見出しだけのパネル（MagicBento・2 列）。押すと shadcn/ui の Dialog で本文を開く。本文は slot の `[data-gallery-body]` に 1 回だけ書き、開いている間だけモーダルへ移す。JS が無いときと Desktop は、見出しの下に本文をそのまま見せる。`href` のある項目はリンクのパネル（モーダルにしない）。
- `Swipe`: `items` を省くと、slot の一覧（`li.ed-swipe__item`）の中身を Carousel の 1 枚へ移して使う（HTML に 2 回出さない）。Desktop は slot の一覧のまま。
- `TableCards`: Desktop の表とスマホのカードの 2 つをやめ、1 つのカードの一覧にした（Desktop は格子、スマホは横スライド）。

## 2026-12-18 20:41 以降（Task 10C の Step 5）

- `IndexList`: `mobile="gallery"`（スマホだけ 2 列のパネル。CSS だけ。リンクだけの一覧〈アトリエの案内〉で、見出しのリンクがパネルの全体に広がる。モーダルは使わない）、`galleryBody`（本文の箱に `data-gallery-body`。`Gallery` の中に置くとき）、項目の `image`（実績のロゴ。飾りで alt は空）を足した。
- `TableCards`: `desktop="table"` で Desktop を shadcn/ui の `Table` にできる（Task 11 の料金の表など）。このときだけ表とカードの 2 つが HTML に出る。Card と Table は `src/components/ui/astro/`（class は `card.tsx`・`table.tsx` と同じ正本 `card-classes.ts`・`table-classes.ts`）。
- `Split`: data-* などの属性を根に渡す。
- `Swipe`（スマホ）: Carousel の帯を親の幅いっぱいにしたので、原本の見切れ（bleed）が画面の外へ出てページが横に広がった。`.ed-swipe__carousel` を画面の両端まで広げて（中身の幅はそのまま）`overflow-x: clip` で切る。

## 2026-12-19（Task 10C の修正 1）

- `Swipe`: `items` をやめた（島の props に本文が JSON で入り、同じ文が HTML に 2〜3 回出ていた）。いつも slot の一覧の li（`[data-swipe-item]` を付ける。無いとビルドで止める）の中身を Carousel の 1 枚へ移す。`card` を付けると、移した中身を shadcn/ui の Card で包む（罫線の一覧の行。`IndexList` が付ける）。帯の属性を付ける script は onPage で包んだ（ページを移っても付け直す）。
- `ChapterHead`: `compact`（章の頭を 1 行に詰める。トップの 07）。`StoryChapter` の `compact` から渡す。
- `IndexList`: 項目の `more`（本文の下に添える移り先の言葉。アトリエの一覧の「見る」）。スマホのギャラリーのパネルでも本文と `more` を出す（前は隠していた）。
- トップの 06「輪の上を光が回る」（`LoopOrbit`。2026-12-20 の Task 13B。設計書 `docs/superpowers/specs/2026-12-20-loop-orbit-design.md`）は `styles/loop.css` と `client/loop-orbit.ts`。大きな輪（motion の `CometRing`）の上に段の名前（aria-hidden）、右に段の一覧（`<ol>`。読み上げはここ 1 回）。幅 80rem 以上・高さ 45rem 以上で動きを減らす設定でないときだけ、章を CSS の sticky で留め（`<html data-loop-orbit-motion>` を最初の描画の前に付ける）、スクロールの位置で光が輪を進む（段が灯るのは光の頭がその名前に着いたとき）。GSAP は使わない。80rem 未満・高さ 36rem 以上（スマホ）も同じく章を留め（2026-12-20 の U4。mode は `tip`）、輪を舞台の真ん中に置き、光の頭が着いた段の名前と説明を、名前に近い方の帯（輪の上か下）の吹き出しに出して名前と細い線で結ぶ（`tipPlacement`）。吹き出しの見た目は shadcn/ui の Tooltip（`components/ui/tooltip-classes.ts` の class。`pnpm dlx shadcn@latest add tooltip` で取り込んだ `tooltip.tsx` と同じ正本）で、地と文字だけ navy.900・白・navy.100 にした。吹き出しは `aria-hidden` の見た目の写し（文は `<ol>` の段から JS が写す）で、一覧は見た目では隠す（読み上げは一覧）。最後に輪が閉じると吹き出しは「観測」へ戻り、5 つの名前がすべて濃い札になる。吹き出しには最初の HTML から「観測」の文が入っていて CSS だけで置き、帯の高さが足りないときは `fitRoom` が吹き出しを測って広げる。動きのモジュールが動き始めないまま読み込みが終わると、`LoopOrbit.astro` の小さなスクリプトの見張りが最初の HTML の形に戻す（2026-12-20 の U4 の修正 1）。見張りが戻した後にモジュールが遅れて動いても、章が画面に入っている間は留め直さない（`data-loop-orbit-gave-up`・`data-loop-orbit-held`。章が画面の下にあるときだけ留め直す）。帯を広げた後の輪が `TIP_MIN_DIAL`（160px）より小さくなる画面では `data-tip-cramped` を付けて留めない（一覧が見える。修正 2）。以前の flow（留めずに段ごとに光を進める）はやめた。幅が広くて高さの低い画面・横向きのスマホ（高さ 36rem 未満）と動きを減らす設定は最初の HTML のまま（段の脇の線だけ `animation-timeline: view()` で進む。2026-12-20 の最終レビューの直し 11〜13）。以前の `.ed-loop`（TrimPath の周りに IndexList）は 2026-12-20 に置き換えた（TrimPath・IndexList は残す）。
- 最後の CTA の幅いっぱい（`.ed-cta-bleed`）は `styles/cta-band.css`。
- `styles/editorial.css` を部品ごとのファイルに分けた（読む順は `@import` の順。分けた前後で dist の CSS はバイト単位で同じ）。

### 2026-12-19（Task 11。サービス一覧・サービス詳細・料金）

- `IndexList`: 項目の `meta`（本文の上に置く小さな注記。`data-note` の 14px。サービス詳細の「進め方」の期間）。motion の `AnimatedIndexList` の項目にも同じ欄。
- `TableCards`: `captionHidden`（表の名前を見た目に出さない。読み上げの `caption` は残す。見出しと同じ言葉のとき）と `mobile`（`'cards'` 既定・`'none'`＝スマホで出さない。`desktop="table"` のときだけで、ほかはビルドで止める。料金一覧は料金カードが同じ役目なのでスマホで出さない）。根に `data-mobile`。
- `KeyFigure`: `still`（動かない形。数字を CounterValue の島にせず、最終の値の文字だけ。書式は CounterValue の動かないときと同じ）。料金（B）で使う（Task 11 の修正 1）。既定は今までどおり。
- `IndexList`: 項目の `title` を省ける（見出しの段を持たない行。本文だけ）と、`bullets`（本文の下の `<ul><li>`）。サービス詳細の「向いている方」（`ordered={false}`）で使う（Task 11 の修正 1）。
- 2026-12-20（Task 13）: `Timeline`・`PhotoHead` を足した。ブログ一覧の 2 本目以降の罫線の一覧は `styles/article-rows.css`（`.ed-article-rows`。スマホは横スライドの 1 枚に枠）。

### 2026-12-20（Task 14。404・方針・サイトマップ・規約 2 本）

- 新しい部品は足していない。静かなページ（章に分けない）は、文字の大きさ（h1 は Display の `type-display`、h2 は 36px／30px の `type-h1`、導入文は `type-lead`）と 12 列の格子（`ed-container`・`ed-grid`）だけを揃えた。
- `TableCards`: `wrap`（表の見出し・セルを折り返す。アクセシビリティの試験の結果のように列が多く行の見出しが長い表）を足した。値が空のセルは、カードでは行を出さない（表では空のセルのまま）。表の名前（caption）は表の上に出す。
- 規約の表（`legal/LegalTable`）は shadcn/ui の Table（Astro の形）。3 列以上でスマホが `cards` の表は、`Swipe` の 1 行 1 枚の Card。`LegalToc` の accordion は `<details>` のまま、見た目を Accordion のトークン（FAQItem と同じ）にそろえた。
- サイトマップのリンクの一覧は `IndexList`（`ordered={false}`・`mobile="gallery"`）。

### 2026-12-20（ユーザーの修正 U3。料金のカード・サービス詳細の関連記事）

- `Swipe` の使い方（`/pricing/` の料金のカード 5 枚。`pricing.astro`）: 1 つの `<ul class="ed-swipe__list …" role="list">` に 5 枚を入れ、Desktop は 6 列の格子（上 3 枚が `md:col-span-2`・下 2 枚が `md:col-span-3`。前の「3 列 ＋ 2 列」と同じ）、スマホは `/services/` と同じ横スライドにした。`Reveal` は **li を根にする**（`as="li"`・`data-swipe-item`）。Carousel へ移るのは li の中身（カード）だけなので、Reveal の根は隠れた静的な帯に残り、Carousel の中に Reveal を置かない（`animation-timeline: view()` の結びつき先が Carousel の overflow に替わるため）。下の 64px の空きと `min-height`（CLS の直し）はそのまま効く。
- カードの面（上の罫線・地の色・角を丸めない）と白い箱の class は `marketing-ui/lib/flat-card.ts` に 1 つだけ置き、`ServiceCard`・`PricingCard`・`BlogCard` の `variant="service"`（サービス詳細の関連記事だけ。画像の枠〈準備中〉は残す）が共有する。ブログの一覧のカードは変えない（既定の variant）。

### 2026-12-20（ユーザーの修正 U1・U5）

- `IndexList`: 項目の `external`（`{ href, label, notice }`。本文の下の外部リンク。新しいタブ・`rel="noopener noreferrer"`・外部リンクの印〈aria-hidden〉・読み上げの告知は a11y の `NewTabNotice`）。実績の一覧（`/cases/`）の各社の会社のサイト・販売ページ・Instagram（U1）。見出しのリンク（`::after` で項目の全体に広がる）の上に重ね（`.ed-index__external`）、入れ子にしない。名前は行き先だけ（「公式サイト」「Amazon の販売ページ」「Instagram」。社名は行の見出しにある。2026-12-20 のユーザーの指示）。データは `site-content/cases.ts` の `site`（`url`・`label`・`kind` を 1 つに持つ。U5）。
- カードの面（`flat-card.ts`）の地の色は `bg-surface-card`（`--tone-card`。U5）。章の明るさの段階ごとに、置かれた地より 1 段濃い中立の色（day・dark・章の無いページは neutral.50、morning は neutral.100）。以前の `bg-surface-subtle` は morning の章の地（neutral.50）と同じ色で、`/services/` とサービス詳細のプランのカードの輪郭が消えていた（U3 のレビューの I-1）。値の正本は `story/lib/tones.ts` の `card`（`tones.css` と一致することを単体テストが見る）。
