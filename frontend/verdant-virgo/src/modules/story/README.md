# story モジュール

物語調のサイト（設計書 `docs/superpowers/specs/2026-12-16-story-scroll-redesign-design.md`）の部品。夜から朝へ明るくなる段階のトークン、章（`StoryChapter`）、ヘッダーの進み具合（`StoryProgress`）。

| 公開口 | 中身 |
|---|---|
| `index.ts` | `StoryChapter`・`StoryProgress`（.astro）と `client.ts` の全部 |
| `client.ts` | 段階（`TONES`・`Tone`）、ヘッダーの段階の見張り（`watchHeaderTone`）、語の分割（`splitWords`）、pin の長さ（`pinDistance`）、進み具合（`progressAt`・`trackProgress`） |
| `client/chapter.ts` | 章の pin と見出しの浮かび（`initChapters`。GSAP の ScrollTrigger）。`StoryChapter.astro` の `<script>` だけが直接 import する（章の無いページに GSAP を読ませない） |
| `lib/lazy.ts` | 最初に作る章の選び方（`chaptersToStart`。画面より上と、画面の下から 1 画面先まで）と、残りの章を作る IntersectionObserver の rootMargin（`aheadRootMargin`）。2026-12-18 の Task 10 の修正ラウンド 1。単体テストあり |
| `client/chapter-view.ts`・`lib/chapter-view.ts` | 章を読んだ記録（GTM-10。2026-12-18 の Task 10）。章に入ったら PostHog の `story_chapter_view`（`page`・`chapter_id` だけ）を、1 ページの表示で 1 つの章に 1 回だけ送る。Cookie の同意が `granted` でない間は送らず、送ったことにもしない（同意の後に入り直すと送る）。`StoryChapter.astro` の `<script>` が `onPage` で見張る。純粋な部分（`createChapterViewLog`）は単体テストあり |

## 段階の色（`data-tone` と `data-tone-surface`）

- **`data-tone="night|deep|dawn|morning|day"`** … 章の面（`StoryChapter` の section）。`styles/tones.css` の 6 つの変数（`--tone-surface`・`--tone-text`・`--tone-muted`・`--tone-link`・`--tone-border`・`--tone-focus`）を出す。ヘッダーの段階の見張り（`lib/header-tone-watch.ts`）は、ヘッダーの下端にある `[data-tone]` を拾ってヘッダーの地を替える。
- **`data-tone-surface="day|morning|…"`**（2026-12-17）… 章の中に置く部品で段階を戻す・替える印。同じ 6 つの変数と、地・文字・見出し・リンク・フォーカスリングの色を当てるが、ヘッダーの見張りは拾わない。

章の色（`styles/story.css`）は `@layer components` と `:where()` で弱くしてあり、部品が自分で付ける色（Tailwind の utilities）が勝つ。ただし、色を親から受け継ぐ部品（地だけ白くして、文字の色を付けないカードなど）は、章の白い文字・白いフォーカスリングをそのまま受け継ぐ。**暗い章（night・deep・dawn）の中に白い地の部品を置くときは、部品の根に `data-tone-surface="day"` を付ける。**付けないと見出しが白地に白、フォーカスリングも白地に白になる（JIS 2.4.7。axe では見つからない）。

フォーカスリングの色は global.css の `*` の規則が `--surface-focus-ring`（面で決めた値が子へ受け継がれる）を読む。

## 章とスクロールの位置

- pin の枠（pin-spacer）は、ClientRouter がスクロールの位置を決めた後（page-load）に足す。足した後に `ScrollTrigger.refresh()` し、移るはずの位置（戻る・進むの残った位置・`#` の的）へ移り直す（`page-transition/lib/scroll-intent.ts`。控えるのは移動の始まり）。
- 中身の高さが変わったら（フォントの読み込み・遅れて出る画像・`<details>` の開閉）、`main` の ResizeObserver で次のフレームに `ScrollTrigger.refresh()` する。フォントが揃ったときも計算し直す。
- 章は、最初の描画の後（2 フレーム後の requestIdleCallback。移るはずの位置があるとき・下にいるときはすぐ）に、画面より上と 1 画面先までの章だけ作る。残りは IntersectionObserver で近づいたときに作る（知らせの中でその場で作る。近づいた章より上でまだ作っていない章もいっしょに作る。一気に跳ぶと、間の章は知らせが来ないため）。作る前の章の頭の下には、pin で止める長さの場所を取っておく（`StoryChapter.astro` のページで最初の章の前の小さなスクリプトが、最初の描画の前に html へ `data-story-pin-reserve` と `--story-pin-reserve` を付け、`story.css` が `data-pin-live` の無い頭の下に余白を取る）。作るときに余白を外して pin の枠と入れ替えるので、下の中身は動かず、レイアウトのずれ（CLS）にならない。念のため、読む人が見ている中身（ヘッダーのすぐ下から探す。`#` の的が画面にあればその的）が動いたら、その分だけスクロールを合わせる。作る前も、見出しは静かな姿で最初から読める（JS 無し・動きを減らす設定と同じ）。
- 計算し直しの中で進みを合わせるときは `onUpdate` が呼ばれないので、`onRefresh` でも語を塗る（通り過ぎた後に作った章が、浮かぶ前の色で残らない）。
- ScrollTrigger は章のあるページでだけ動かす。読み込んだ時点と、章の無いページへ移るときに `ScrollTrigger.disable()`、章を作る直前に `enable()`（空の rAF〈`_rafBugFix`〉が章の無いページで回り続けないように）。250ms の見回り（`syncInterval`）は `enable()` のたびに止め直す（理由と確かめた環境は `motion/vendor/react-bits/README.md`）。
- 確かめる e2e は `e2e/flows/story.spec.ts`（作業用のページ `src/pages/dev-fixtures/[name].astro`。開発のときだけある）。
