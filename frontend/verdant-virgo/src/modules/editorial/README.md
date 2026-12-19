# editorial（誌面のような組み方の部品）

2026-12-18 の Task 10C で作った。設計は `docs/superpowers/specs/2026-12-18-editorial-layout-design.md`（4 節・9.1 節）。
カードの格子に替えて、罫線・大きな番号・余白で組むための部品を置く。ページは `@/modules/editorial` から import する。

| 部品                  | 中身                                                                                                                                                                                                                                          | 印（テストが拾う）                             |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `ChapterHead`         | 章の頭の組み（`StoryChapter` の pin の中）。大きな章番号（飾り。`aria-hidden`）・「CHAPTER 0n / 0m」・章の名前と、h2・つなぎの文・導入文。`align` は left／right／center。`photo` の slot（media の `BleedPhoto`）があれば文 7/12 と写真 5/12（画面の端まではみ出す。はみ出す長さは章の頭の幅〈`100cqw`〉から出す。`100vw` はスクロールバーの幅を含むので使わない。2026-12-19 の Task 10B） | 章の数は `[data-note]`                         |
| `IndexList`           | 罫線の一覧。項目の頭に 2 桁の番号（`aria-hidden`。順番は `<ol>` が伝える）。`columns` 1／2、`level` h3／h4。`href` があれば見出しがリンク                                                                                                     | `[data-index-list]`・`[data-index-no]`         |
| `KeyFigure`           | 特大の数字（Poppins 60px／40px）と単位・短い見出し（`dt`）。default の slot に今の文、`notes` に出典の注記。比べる印は付けない                                                                                                                | `[data-key-figure]`・`[data-key-figure-value]` |
| `Pull`                | 引き出しの一文（24〜30px・太さ 600・左に罫）。今ある文の要素を包む（文を複製しない）                                                                                                                                                          | `[data-pull]`                                  |
| `Split`               | 左右の組み（7:5 か 5:7）。Mobile は縦に積む                                                                                                                                                                                                   | `data-ratio`                                   |
| `blendFor(order, id)` | 章の下の端のグラデーション（ToneBlend）の色。最後の章・次の章と同じ段なら `null`。並びに無い id は例外                                                                                                                                        | —                                              |

- 見た目は `styles/`（入口は `styles/editorial.css`。`global.css` が `story.css` の後に読む。部品ごとのファイルを `@import` で読む。2026-12-19 に分けた）。色は段階のトークン（`--tone-*`）だけ。透明度で薄めない。
- ToneBlend の帯は `StoryChapter` が章の最後の子として出す（`[data-tone-blend]`。高さは `--blend-h: 24svh`）。この範囲に文字を置かない。
- 導入文は `global.css` の `type-lead`（18px／20px）に `ed-lead`（最大 40em）と `data-lead` を付ける。
- 注記（14px）は `data-note` を付ける（「本文は 16px 以上」の検査の例外の印）。
- 動き: 罫線が引かれるのは CSS の scroll-driven animation（`styles/motion.css`）。章番号が回る（Shuffle）・一覧の行が順に現れる（AnimatedList）は motion の素の script（`ShuffleNumber`・`AnimatedIndexList`）。特大の数字（Counter）・引き出しの一文（ScrollReveal）・2 列の並び（MagicBento）・横スライド（Carousel）は motion の島。どれも、対応しないブラウザ・動きを減らす設定・JS が無いときは最初から見えている。
- このモジュールの `client.ts` は無い。ブラウザで動くのは、`Swipe` の帯の属性を付ける小さな script（onPage）だけ。ほかの動きは motion の部品が持つ。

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
- トップの 06 の輪（`.ed-loop`。幅 80rem 以上で動きを減らす設定でないとき、輪の周りに 5 つのステップを時計回り）と、最後の CTA の幅いっぱい（`.ed-cta-bleed`）は `styles/loop.css`・`styles/cta-band.css`。
- `styles/editorial.css` を部品ごとのファイルに分けた（読む順は `@import` の順。分けた前後で dist の CSS はバイト単位で同じ）。

### 2026-12-19（Task 11。サービス一覧・サービス詳細・料金）

- `IndexList`: 項目の `meta`（本文の上に置く小さな注記。`data-note` の 14px。サービス詳細の「進め方」の期間）。motion の `AnimatedIndexList` の項目にも同じ欄。
- `TableCards`: `captionHidden`（表の名前を見た目に出さない。読み上げの `caption` は残す。見出しと同じ言葉のとき）と `mobile`（`'cards'` 既定・`'none'`＝スマホで出さない。`desktop="table"` のときだけで、ほかはビルドで止める。料金一覧は料金カードが同じ役目なのでスマホで出さない）。根に `data-mobile`。
- `KeyFigure`: `still`（動かない形。数字を CounterValue の島にせず、最終の値の文字だけ。書式は CounterValue の動かないときと同じ）。料金（B）で使う（Task 11 の修正 1）。既定は今までどおり。
- `IndexList`: 項目の `title` を省ける（見出しの段を持たない行。本文だけ）と、`bullets`（本文の下の `<ul><li>`）。サービス詳細の「向いている方」（`ordered={false}`）で使う（Task 11 の修正 1）。
