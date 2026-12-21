# media（サイトで使う写真）

他のモジュールは `index.ts` からだけ import する。設計の正本は写真の設計書（`docs/superpowers/specs/2026-12-18-site-photos-design.md`）、
写真の一覧と承認は `docs/superpowers/specs/2026-12-18-site-photos-list.md`。

## 部品

| 部品         | 使う所                                                                                       | 中身                                                                                                                                                                                                                                                                                   |
| ------------ | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Photo`      | 本文の中の写真（代表の写真など）                                                             | `<Image>` の WebP。幅は 640・960・1280・1600 のうち原本の幅以下                                                                                                                                                                                                                        |
| `BleedPhoto` | 章の頭の写真。editorial の `ChapterHead` の `photo` の口（`StoryChapter` の `slot="photo"`） | `<Picture>` の AVIF と WebP。lazy・async。Desktop は片側の画面の端まで出し、文の側の端を `mask-image` で地へぼかす（写真の幅の 40%）。Mobile は幅いっぱいの帯（高さは画面の 40% まで）。tone と side を、写真を作った場面（`prompts/scenes.json`）と照らし合わせ、違えばビルドを止める |

### ブリーフからの変更（2026-12-19。Task 10B）

- `BleedPhoto` は章の頭を**包まない**。default の slot を持たず、`ChapterHead` の `photo` の口に入れる写真の部品にした。
  Task 10C で章の頭が `ChapterHead`（文 7/12・写真 5/12 の組み）になったため（コーディネーターの判断）。
- トップの 05（解決できる理由）は、写真を章の頭の左に置き、`Split` の右の無地の面を外した。
- 写真を画面の端まで出す長さは、`100vw` ではなく章の頭の幅（`container-type: inline-size` の `100cqw`）から出す
  （`editorial/styles/chapter-head.css`）。`100vw` はスクロールバーの幅を含み、スクロールバーが出る環境で横にはみ出していた。

- 配信の WebP は長辺 1536px（設計書 7 節の「長辺 2000px」とは違う）。生成の大きさが 1536×1024 で、`--select` は拡大しない（`withoutEnlargement`）ため。
  そのため `BleedPhoto` の srcset は 640・960・1280 で、設計書の 1600 は出ない。拡大しても細部は増えず、重さだけが増えるので、拡大はしない（2026-12-19 の修正 1）。

### 動き（React Bits の ScrollExpand を CSS へ移した）

原本は `motion/vendor/react-bits/ScrollExpand/`（水和しない。値の対応表はそのフォルダの `README.md`）。
`BleedPhoto` の `<style>` で、CSS の scroll-driven animation（`animation-timeline: view()`・`animation-range: entry 0% cover 50%`）として動かす。
JS・React の島・WebGL は使わない（トップの TBT を増やさないため）。

- 枠: 文の側 12%・上下 6%・角丸 24px の `clip-path: inset()` から、全面（`inset(0)`）へ広がる。**Desktop（48rem 以上）だけ。** Mobile は幅いっぱいの帯のまま切らない（2026-12-19 の修正 1。e2e の top-photos.spec.ts で確かめる）
- 中の写真: `translateX(±3%) scale(1.06)` から等倍へ戻る（横の視差は 3% 以内）
- `@supports (animation-timeline: view())` の外と、`prefers-reduced-motion: reduce` では動かさない（最後の形のまま）

## 写真の一覧（`lib/photos.ts`）

`PHOTOS` のキーごとに `src`（`assets/` の WebP）・`alt`・`focus`（切り抜いたときに残す位置）・`scene`（生成した写真だけ。`prompts/<scene>.md`）。
alt は写真に写っているものだけを書く（実在の施設・会社の名前を書かない。`tests/modules/media/photos.test.ts`）。

## 写真を足す・替える手順（2026-12-20）

写真の決まり（形式・人・子ども・舞台・文字とマーク・光と色・構図）の正本はブランドガイドライン §7.5（`~/ComeGin/comegin/documents/ブランドガイドライン.md`）。写真の設計は `docs/superpowers/specs/2026-12-18-site-photos-design.md`、場面の一覧と承認は `docs/superpowers/specs/2026-12-18-site-photos-list.md`。

1. **場面を決める。** `prompts/<key>.md` に場面の指示を書き（共通の前置きは `prompts/_common.md`）、`prompts/scenes.json` に `{ tone, side, page }` を足す（tone は章の明るさ `night`・`deep`・`dawn`・`morning`・`day`、side は写真の側 `left`／`right`＝文の側の反対）。顔・読める文字・ロゴは入れない。子どもは手元だけ。
2. **候補を作る。** `node src/modules/media/tools/generate-photos.mjs --scenes <key> --candidates 2`（キーはシェルの `OPENAI_API_KEY`。画面・ファイルに出さない）。候補の PNG は `assets-original/generated/`（追跡しない）。`--sheet <名前> --scenes <key,…>` で候補を並べた一覧の画像を作る。
3. **人が選んで承認する。** 一覧の画像を見て、写真の一覧（`site-photos-list.md`）に行（キー・章・明るさと側・候補・alt・選んだ理由）を足し、承認欄にチェックが付いてから次へ進む（承認の前に画面へ置かない）。
4. **選ぶ。** `--select <key>=<n>` が `assets/<key>.webp`（WebP。拡大しない）を書く。引数に誤りがあれば何も書かずに終わる（下の「引数の誤りと失敗の出し方」）。
5. **一覧に足す。** `lib/photos.ts` に import と `PHOTOS` の行（`src`・`alt`・`focus`・`scene`）を足す。alt は写っているものだけ（`tests/modules/media/photos.test.ts` が確かめる）。
6. **ページに置く。** 章の頭の `photo` の口に `BleedPhoto`（`photo`・`side`・`tone`）を入れる。`tone`・`side` が `scenes.json` と違えばビルドが止まる。
7. **使わなくなった写真は、`photos.ts` の import・行と `assets/` のファイルの両方から外す。** どこからも使われていない写真が `assets/` に残っていないことは、`assets/` の各ファイルが `photos.ts` から import され、そのキーを `src/pages`・`src/modules` が使っていることで確かめる（2026-12-20 時点で `assets/` の WebP 20 枚はすべて使われている。`assets/cases/` の SVG 2 つは `lib/case-logos.ts` が使う）。

2026-12-19〜20 に外した写真: `workOfficeWheelchair`・`workRemoteWheelchair`・`techSmartwatch`・`techSmartglasses`・`techVr`・`careHands`・`welfareWorkSupport`・`careRecreation`・`educationChildren`。

## 写真を作る（`tools/generate-photos.mjs`）

OpenAI の画像生成（`openai` SDK。キーはシェルの `OPENAI_API_KEY`。画面・ファイルに出さない）。指示は `prompts/_common.md`（共通）＋
`prompts/<scene>.md`（場面）＋構図（side）と光（tone）を `tools/lib/photo-prompt.mjs` で組み立てる。顔・読める文字・ロゴは入れない。

```bash
node src/modules/media/tools/generate-photos.mjs --list-models                       # 使える画像のモデル
node src/modules/media/tools/generate-photos.mjs --scenes topProblems,topConsult --candidates 2
node src/modules/media/tools/generate-photos.mjs --sheet trial --scenes topProblems,topConsult   # 候補を並べた一覧の画像
node src/modules/media/tools/generate-photos.mjs --select topProblems=1,topConsult=2  # 選んだ候補を assets/ の WebP に
```

候補（PNG）と一覧の画像は `assets-original/generated/` に出る（追跡しない）。選んだ写真は一覧の表で人が承認してから `--select` する。

### 引数の誤りと失敗の出し方（2026-12-19 の修正 1）

- `--select` は書く前に全部の組を確かめる（形 `<key>=<n>`・n は 1〜4・scenes.json にある場面・同じ場面は 1 回・候補の PNG がある）。1 つでも誤りがあれば、誤りを全部並べて何も書かずに終了コード 1。
- `--sheet` は `--scenes` が要る（無ければ終了コード 1。空の一覧の画像を作らない）。
- 書き込みの失敗（ENOSPC など）は生成の失敗（`classifyImageError`）と分け、`disk_full (ENOSPC)`・`permission (EACCES)`・`write (…)` の分類と code だけを出す（パス・本文は出さない）。
- 引数の読み取りと書き込みの失敗の分類は `tools/lib/cli.mjs`（純粋な関数。単体テストは `tests/modules/media/cli.test.ts`）。

## モデル（`IMAGE_MODEL = "gpt-image-2.6-sunburst"`）

2026-12-19 に確かめた根拠（修正 1。レビューの ⚠️）:

| 確かめたもの                                                                                | 結果                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--list-models`                                                                             | gpt-image 系は 8 つ（`gpt-image-2`・日付つき・`2.5-flare`／`2.5-sunburst`（と日付つき）・`2.6-flare`・`2.6-sunburst`）。最も新しい 2.6 には無印が無く、flare と sunburst の 2 つ |
| `models.retrieve`（メタデータ）                                                             | `2.6-flare`・`2.6-sunburst` とも `created` 2026-10-28・`owned_by` system・ほかは `shutdown_date` だけ。**品質の区別は書かれていない**                                            |
| OpenAI の発表「Introducing Images 2.6」（https://openai.com/index/introducing-images-2-6/） | 開発者向けの選択肢として、**Flare は速さ重視（品質は低め）、Sunburst は細部重視**と書かれている                                                                                  |
| 第三者の比較（apidog・linkmodel など）                                                      | 同じく Sunburst を品質・編集の一貫性の側とし、値段は同じとしている（参考）                                                                                                       |

結論: sunburst が品質重視の派生。定数は変えない（承認済みの 7 枚も作り直さない）。
