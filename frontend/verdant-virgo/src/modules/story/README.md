# story モジュール

物語調のサイト（設計書 `docs/superpowers/specs/2026-12-16-story-scroll-redesign-design.md`）の部品。夜から朝へ明るくなる段階のトークン、章（`StoryChapter`）、ヘッダーの進み具合（`StoryProgress`）。

| 公開口 | 中身 |
|---|---|
| `index.ts` | `StoryChapter`・`StoryProgress`（.astro）と `client.ts` の全部 |
| `client.ts` | 段階（`TONES`・`Tone`）、ヘッダーの段階の見張り（`watchHeaderTone`）、語の分割（`splitWords`）、pin の長さ（`pinDistance`）、進み具合（`progressAt`・`trackProgress`） |
| `client/chapter.ts` | 章の pin と見出しの浮かび（`initChapters`。GSAP の ScrollTrigger）。`StoryChapter.astro` の `<script>` だけが直接 import する（章の無いページに GSAP を読ませない） |

## 段階の色（`data-tone` と `data-tone-surface`）

- **`data-tone="night|deep|dawn|morning|day"`** … 章の面（`StoryChapter` の section）。`styles/tones.css` の 6 つの変数（`--tone-surface`・`--tone-text`・`--tone-muted`・`--tone-link`・`--tone-border`・`--tone-focus`）を出す。ヘッダーの段階の見張り（`lib/header-tone-watch.ts`）は、ヘッダーの下端にある `[data-tone]` を拾ってヘッダーの地を替える。
- **`data-tone-surface="day|morning|…"`**（2026-12-17）… 章の中に置く部品で段階を戻す・替える印。同じ 6 つの変数と、地・文字・見出し・リンク・フォーカスリングの色を当てるが、ヘッダーの見張りは拾わない。

章の色（`styles/story.css`）は `@layer components` と `:where()` で弱くしてあり、部品が自分で付ける色（Tailwind の utilities）が勝つ。ただし、色を親から受け継ぐ部品（地だけ白くして、文字の色を付けないカードなど）は、章の白い文字・白いフォーカスリングをそのまま受け継ぐ。**暗い章（night・deep・dawn）の中に白い地の部品を置くときは、部品の根に `data-tone-surface="day"` を付ける。**付けないと見出しが白地に白、フォーカスリングも白地に白になる（JIS 2.4.7。axe では見つからない）。

フォーカスリングの色は global.css の `*` の規則が `--surface-focus-ring`（面で決めた値が子へ受け継がれる）を読む。

## 章とスクロールの位置

- pin の枠（pin-spacer）は、ClientRouter がスクロールの位置を決めた後（page-load）に足す。足した後に `ScrollTrigger.refresh()` し、移るはずの位置（戻る・進むの残った位置・`#` の的）へ移り直す（`page-transition/lib/scroll-intent.ts`。控えるのは移動の始まり）。
- 中身の高さが変わったら（フォントの読み込み・遅れて出る画像・`<details>` の開閉）、`main` の ResizeObserver で次のフレームに `ScrollTrigger.refresh()` する。フォントが揃ったときも計算し直す。
- 確かめる e2e は `e2e/flows/story.spec.ts`（作業用のページ `src/pages/dev-fixtures/[name].astro`。開発のときだけある）。
