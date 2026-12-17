# React Bits の原本

`src/modules/motion/vendor/react-bits/<Name>/` は React Bits（https://reactbits.dev）の部品を、shadcn CLI（`@react-bits/<Name>-TS-TW`。`components.json` の `registries`）で取り込んだ原本。
ページとレイアウトは原本を直接 import しない。`motion/index.ts` の `.astro` の包み（`motion/sections/react-bits/`）だけを使い、包みが `islands/<Name>Island.tsx` を水和する（`frontend/verdant-virgo/AGENTS.md`・`05-motion-spec.md`）。

- 冒頭に出典の URL・取り込み日・ライセンスを書く。こちらの変更には `// a11y:`・`// perf:`・`// token:` の印を付ける（計画書 P-10）。
- shadcn CLI は `src/components/` に書くので、取り込んだら `<Name>/<Name>.tsx` へ移し、`src/components/` には `ui/` だけを残す。取り込みのたびに `package.json`・`pnpm-lock.yaml`・`components.json`・`src/styles/global.css`・`src/lib/utils.ts` が変わっていないことを確かめる（2026-12-17 の 7 部品では、どれも 1 バイトも変わらなかった）。
- CLI が依存を `pnpm add` しようとするとき（範囲は満たしているのに版を書き換える場合など）は、レジストリの JSON（`https://reactbits.dev/r/<Name>-TS-TW.json`）から同じ内容を写す（BlurText）。pnpm の設定（`minimumReleaseAge` など）は緩めない。
- 色は palette のトークンだけ（`--tone-*`・`--color-*`）。文字・面・罫線の色を透明度で薄めない。

## ライセンス

React Bits は **MIT + Commons Clause**（https://github.com/DavidHDev/react-bits の LICENSE.md。2026-12-17 に確かめた）。アプリ・サイトの中で使う・手を入れるのは許される。部品そのものを売る・部品集として配り直すことは許されない。このサイトは部品を使うだけなので、条件の内側。レジストリの JSON にはライセンスの項目が無いので、取り込むたびに LICENSE.md を見る。

## 取り込んだ原本

| ディレクトリ    | 取り込み日 | 依存（新しく足したもの）                                 | 包み（island）      | 置く場面（§10）                   | こちらの主な変更                                                                                                                                                                                                          |
| --------------- | ---------- | -------------------------------------------------------- | ------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GooeyNav`      | 2026-10-18 | なし                                                     | GooeyNavIsland      | NAV（ヘッダー）                   | 各ファイルの冒頭                                                                                                                                                                                                          |
| `MetaBalls`     | 2026-10-18 | ogl（既存）                                              | BlobsIsland         | CTA の地                          | 各ファイルの冒頭                                                                                                                                                                                                          |
| `MorphSlider`   | 2026-10-18 | ogl・gsap（既存）                                        | MorphGallery        | サービス詳細の図                  | 各ファイルの冒頭                                                                                                                                                                                                          |
| `StatusMark`    | 2026-10-18 | なし                                                     | SendStatusMark      | 送信の状態                        | 各ファイルの冒頭                                                                                                                                                                                                          |
| `ScrollStack`   | 2026-12-17 | なし（約 400 行）                                        | ScrollStackIsland   | TRUST（約束のカード）             | 動きを減らす設定では重ねるだけ（縮めない）。黒い影の重ねを外す。面・文字・罫線を `--tone-*` に。`role="list"`／`listitem`。原本の滑らかなスクロール（smoothScroll）は既定で切る（ページのスクロールを乗っ取らない）                                           |
| `SpotlightCard` | 2026-12-17 | なし（約 360 行）                                        | SpotlightCardIsland | TRUST・CONV（料金・実績のカード） | 光の色・面・罫線を `--tone-*` に。中の要素にキーボードのフォーカスが来たら、hover と同じく光を出す（動きを減らす設定では中央に静かに）                                                                                    |
| `Magnet`        | 2026-12-17 | なし（約 330 行）                                        | MagnetIsland        | CONV（主 CTA）                    | 動きを減らす設定・タッチでは寄せない。`:focus-visible` で少し持ち上げる（hover と同じ「寄る」反応をキーボードにも）                                                                                                       |
| `ClickSpark`    | 2026-12-17 | なし（約 490 行）                                        | ClickSparkIsland    | CONV（CTA の手応え）              | 原本のまま。火花の canvas は原本で aria-hidden。包みが段階のリンクの色を渡し、動きを減らす設定では出さない                                                                                                                |
| `BlurText`      | 2026-12-17 | motion（既存。CLI は版を書き換えるので JSON から写した） | BlurTextIsland      | HERO・CONTENT（見出し）           | 語はサーバーで `splitWords` が分けて渡す（日本語の区切りと水和のずれを防ぐ）。読み込んだときから画面にある見出しは動かさない（最初の HTML の見出しを消さない）。画面の外から入る見出しだけが浮かぶ。読み上げは元の文 1 回 |
| `FuzzyText`     | 2026-12-17 | なし（約 600 行）                                        | FuzzyTextIsland     | FOUND（404 の見出し）             | canvas は aria-hidden。見出しの文字は sr-only で 1 回だけ読む。`paused` で rAF を止める。MotionPause を付ける（揺れ続けるため。2.2.2）                                                                                    |
| `LogoLoop`      | 2026-12-17 | なし（約 1,350 行）                                      | LogoLoopIsland      | TRUST（道具の流れ）               | `paused` で速さを 0 に。文字の項目（ロゴの画像は使わない）。MotionPause を付ける。原本の a11y（写しは aria-hidden・フォーカスで止まる・動きを減らす設定で止まる）はそのまま                                               |

どの部品も WebGL を使わない（FuzzyText・ClickSpark は 2D の canvas）。ページの WebGL の文脈は増やさない。

## 試して見送った候補（設計書 §10）

| 候補                      | 依存の重さ                                                                 | 見送った理由                                                                                                                                                                            |
| ------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SplitText                 | gsap・@gsap/react（既存）、約 460 行                                       | 1 文字ずつ opacity 0 から出す作りで、日本語では文字の数だけ要素が増える。見出しが最初の HTML で読めない。BlurText（語ごと・最初の HTML は静止）で足りる                                 |
| ShinyText                 | なし、約 410 行                                                            | 文字の上を光が流れ続ける（5 秒を超える自動の動き。見出しごとに一時停止が要る）。文字色を背景のグラデーションで描くので、コントラストを axe で確かめられず、文字色を薄める禁止にも触れる |
| ScrollReveal・ScrollFloat | gsap（既存）、約 300〜350 行                                               | 語の opacity・blur をスクロールに結ぶので、スクロールの途中では本文が薄い（4.5:1 を割る）。章の見出しの浮かびは story の StoryChapter（Task 6・7）が持っていて重なる                    |
| MagicBento                | **@hugeicons/react・@hugeicons/core-free-icons（新規 2 つ）**、約 1,420 行 | 依存が増える。粒子・光が無限に回る（一時停止が要る）。カードが opacity 0 から出る。理念の 5 つの方法・サービスは今のカード（IconCard）と SpotlightCard で足りる                         |
| AnimatedList              | **@hugeicons（新規 2 つ）**、約 640 行                                     | 依存が増える。項目がスクロールで現れる作りで、困りごとの一覧は最初の HTML で全部読めることを正とする。章の浮かびと重なる                                                                |
| StarBorder                | なし、約 660 行                                                            | 縁を星が回り続ける（ボタンごとに一時停止が要る）。CTA の手応えは押したときだけ出る ClickSpark にした（§10 の「StarBorder か ClickSpark」）                                              |
| StaggeredMenu             | gsap（既存）、約 590 行                                                    | 動きを減らす設定の分岐が無い。Mobile のメニュー（SiteHeader のダイアログ）を全部替えることになり、NAV の作業（フォーカスの閉じ込め・a11y の検査）の範囲を越える                         |
| FlowingMenu               | **@hugeicons（新規 2 つ）**、約 740 行                                     | 依存が増える。hover で画像の帯が流れる作り（画像を前提にする）。項目が opacity 0 から出る                                                                                               |
| ASCIIText                 | なし、約 610 行                                                            | 文字を記号の絵にするので、404 の見出しが読みにくい。描き続ける（重い）。FuzzyText（2D の canvas・止められる）を選んだ（§10 の「FuzzyText か ASCIIText」）                               |

## 確かめ方

`e2e/flows/motion-islands.spec.ts`（`pnpm e2e`。dev サーバー）が、作業用のページ `/dev-fixtures/motion/`（開発のときだけ。本番のビルドに出ない）で、動きを減らす設定で動かない（2 枚の撮影が一致）・自動で動き続けるものに一時停止のボタン・focus-visible で hover と同じ反応・axe の違反 0・JavaScript なしで中身が読める・項目 0 件で何も出さない、を確かめる。
