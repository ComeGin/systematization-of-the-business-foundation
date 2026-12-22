# 公開サイトの作り直し（アトリエを歩く物語）実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 公開サイト（`frontend/verdant-virgo`）の全画面を、アトリエを歩いて回る 1 本の物語に作り直す。スクロールで理念からサービスまでが伝わる章の構成にし、ページの移動では 3D のカメラが行き先まで本当に歩く。

**Architecture:** Astro の `ClientRouter` でページ移動を JS で扱う。3D のアトリエは `transition:persist` した 1 枚の固定の canvas（`StageController`）として全ページの背面に残す。ページの移動は `page-transition` モジュールの純粋な判定（`planNavigation`）で「歩く／入れ替える／静か／瞬時／静止画」に振り分ける。各ページの中身は `story` モジュールの `StoryChapter`（pin → 見出しが一語ずつ浮かぶ → 読む場面）と、明るさの段階（`data-tone`、夜 → 朝）で組む。本文はすべて静的な HTML のまま出す。

**Tech Stack:** Astro 7.3.2（`ClientRouter`・`transition:persist`）、React 19、three 0.186（`atelier/lib/scene.ts`）、GSAP 3.15＋ScrollTrigger、React Bits（無料版。shadcn CLI で取り込み）、Tailwind v4、vitest（単体）、Playwright（`pnpm a11y`・`pnpm e2e`）、Lighthouse CI、Blender（ホストの MCP）。

**Spec:** `docs/superpowers/specs/2026-12-16-story-scroll-redesign-design.md`（以下「設計書」）。実績の原文は `docs/superpowers/specs/2026-12-16-story-scroll-cases-source.md`。実装の前に両方を読む。

## Global Constraints

パスは断りがなければ `frontend/verdant-virgo/` からの相対。

- **git は参照だけ。** commit・push・merge・rebase・reset・checkout -b をしない（リポジトリの規則）。各タスクの最後は commit ではなく `git status --short` で差分の範囲を確かめる。
- **デプロイしない。** `deploy-site.mjs`・`sam deploy` などは実行しない。本番へは全段階がそろってから、ユーザーが一度に出す。
- この作業に限り、`pnpm build`・`pnpm test`・`pnpm a11y`・`pnpm e2e`・`pnpm lh` の実行と、テストの追加・書き直しは許可済み。`pnpm lh` と `pnpm e2e` は同時に走らせない（負荷で落ちる）。
- パッケージマネージャは pnpm。`.env` 系のファイルは読まない・書かない（フックが止める）。
- **単体テストの形:** `tests/modules/<モジュール>/<ファイル>.test.ts`（`src/modules` と同じ構成）。対象ごとの `describe` の中を `describe("正常系")`／`describe("異常系")` に分ける。公開関数ごとに名前が `空入力: ` で始まるケースを 1 つ置く。異常系の名前は `入力: ` か `サーバ: ` で始める。
- **モジュールごとにフォルダ:** `src/modules/<名前>/`。公開口は `index.ts`（.astro を含む）と `client.ts`（ブラウザ用。.astro を含まない）。
- **React Bits（ADR-28）:** 無料版だけ。`pnpm dlx shadcn@latest add @react-bits/<Name>-TS-TW` で `src/modules/motion/vendor/react-bits/<Name>/` に置く。冒頭に出典の URL と取り込み日（2026-12-xx）を書き、変えた所に `// a11y:`・`// perf:`・`// token:` を付ける。island で新しく import した依存は `astro.config.mjs` の `vite.optimizeDeps.include` に足す。
- **動きの a11y:** `useReducedMotion()` が真なら静止。5 秒を超えて自動で動くものには `MotionPause`。点滅は 1 秒に 3 回まで。文字を分割する部品は元の文を 1 回だけ読ませる（見た目の層は `aria-hidden`）。hover で起きることは focus-visible でも起こす。同時に自動で動くものは 1 画面に 2 つまで（設計書 §10）。
- **SEO:** 本文はすべて静的な HTML。内部リンクは末尾スラッシュ付き。構造化データは `src/modules/seo` から出す。Lighthouse の SEO は全計測ページで 1.0。
- **ブランドガイドライン v1.4（Drive の PDF。2026-12-16 に読んだ）で、例外にしないもの:**
  - 色はパレット（navy／blue のランプ・neutral・`brand.sky`・`brand.gradient`・semantic）だけ。面・文字・罫の色を透明度で薄めない（§5.5-6）。動きの途中の opacity の変化は面の色ではないので構わない。
  - 本文の文字は地に対して 4.5:1 以上。`brand.blue.500`（#0581DB）と `brand.sky`（#1298E8）は本文・小さいラベルに使わない。navy と blue を文字と地にしない。
  - 書体は Poppins と Noto Sans JP。ウェイトは 400〜700。斜体にしない。本文は 14px 以上で、行送りは 1.75。本文を中央揃えにしない。
  - 和欧間には半角スペース（四分アキの手動の形）を入れる。数字は半角で、3 桁ごとにカンマで区切る。
  - 使わない言葉: 「弊社」「当社」（「ComeGin」か「当方」にする）、「ソリューション」、「必ず」「絶対」「100%」、「簡単に」「すぐに」、「お気軽に」、「業界 No.1」「革新的」「圧倒的」「最先端」、感嘆符の連続・絵文字。タグライン「現場の言葉と、技術の言葉を。」は 1 ページに 1 回まで。
  - ロゴは回転させない。光彩・影を付けない。傾く・浮くカードの中に置かない。
  - フォーカスリングは `blue.500` の 2px のアウトラインに 2px のオフセット。消さない（夜の段階では段階のトークンの色にする。3:1 を満たすこと）。
- **ブランドガイドラインの例外にしてよいもの**（ADR-29 の §9.5.1 の文案の範囲。Task 15 でサイト全体に広げる）: 動き・光・立体の装飾（§2.7）、青の面積 10% 超え（§5.4）、立体の表現（§7.3）、ファーストビューの濃い地（§9.5）。
- **計測:** ページビューは自前で送らない。GA4 は拡張計測の「ブラウザの履歴の変更」、PostHog は `defaults: '2026-05-30'` の `capture_pageview: 'history_change'` に任せる。`ClientRouter` の pushState が 1 回の移動につき 1 回であることを保つ。

## Review Focus

どのタスクのテストも、まだ確かめていない入力・状態のうち、使う人に一番効きそうな 5 つ。それぞれのテストを、担当するタスクに足してある。

1. **Chatwoot のウィジェットが、ページを移るたびに消える。** `ClientRouter` は `<body>` を入れ替える。そのため、Chatwoot が body に差し込むバブルと iframe が消える。期待: 会話を開いたままほかのページへ移っても、同じ iframe が残り、会話が続く。→ Task 4 の `chat survives navigation`。
2. **`<html>` に後から付けた属性が、移動のたびに消える。** `swapRootAttributes` は行き先の HTML の属性で置き換える。消える属性は、時間帯の `data-atelier-phase`、3D の状態の `data-stage`、ヘッダーの段階の `data-header-tone`。期待: 空・静止画・ヘッダーの色が移動の前後で変わらず、白く光らない。→ Task 3 の `root attributes survive swap`。
3. **歩いている途中に、もう一度リンクを押す・戻るを押す。** 期待: 歩行が重ならず、最後に選んだ行き先に着いて、その中身が出る。→ Task 5 の `overlapping navigation lands on the last target`。
4. **ページではないリンク。** ページ内の `#source-dl`、`/files/<hash>/` のダウンロード、外部のリンク、`target="_blank"`、`mailto:`、`tel:` が当たる。期待: 歩かず、`ClientRouter` も動かず、今までどおりに振る舞う。→ Task 3 の `non-page links bypass router`。
5. **歩いている途中でタブが裏に回り、rAF が止まる。** 期待: 歩行の Promise が上限の時間（`durationMs + 500`）で必ず終わり、ページの移動が止まったままにならない。→ Task 4 の `walkTo resolves when frames stall`。

---

## ファイルの構成

| パス | 役割 | 新規／変更 |
|---|---|---|
| `src/modules/page-transition/lib/places.ts` | パスを「場所（`Place`）」か「静か」に分ける | 新規 |
| `src/modules/page-transition/lib/plan.ts` | 移動の仕方（歩く／入れ替える／静か／瞬時／静止画）と時間を決める | 新規 |
| `src/modules/page-transition/lib/lifecycle.ts` | `onPage`：`astro:page-load` で初期化し、`astro:before-swap` で後始末する | 新規 |
| `src/modules/page-transition/components/Router.astro` | `<ClientRouter />` と、移動の段取り（歩く・フォーカス・属性の保持・チャットの保持）のスクリプト | 新規 |
| `src/modules/page-transition/lib/{morph,names,rules}.ts`・`components/PageTransition*.astro` | 文書間 View Transitions の旧実装 | 削除（Task 3。形のつながりを残すかは Task 5 で決める） |
| `src/modules/atelier/lib/types.ts`・`lib/pages.ts` | `PageKey` に `cases`・`notFound` を足す | 変更 |
| `src/modules/atelier/lib/camera-path.ts` | 2 つのカメラの間を、レールに沿って歩く経路 | 新規 |
| `src/modules/atelier/stage/stage-controller.ts` | 3D の層の持ち主（canvas・シーン・描画ループ・歩行・後始末）。1 つだけ | 新規 |
| `src/modules/atelier/components/AtelierStage.astro` | 固定の背面の層（`transition:persist="atelier-stage"`） | 新規 |
| `src/modules/atelier/components/AtelierPlace.astro` | 各ページの冒頭の「場所」の画面（`full`／`band`）。静止画の逃げ道を含む | 新規 |
| `src/modules/atelier/islands/AtelierHeroControls.tsx` | トップだけの歩行・Tips の操作（今の `AtelierIsland` からシーンの持ち主の役を抜いたもの） | `AtelierIsland.tsx` から作り替え |
| `src/modules/atelier/tools/blender/` | `cam_cases`・`cam_notFound` を足す | 変更 |
| `src/modules/story/lib/tones.ts`・`styles/tones.css` | 明るさの段階のトークン | 新規 |
| `src/modules/story/lib/{split,pin,header-tone}.ts` | 一語ずつの分け方・pin の長さ・ヘッダーの段階 | 新規 |
| `src/modules/story/components/{StoryChapter,StoryProgress}.astro`・`client/{chapter,progress}.ts` | 章の型とヘッダーの進み具合 | 新規 |
| `src/modules/cases/` | 実績の部品（カード・本文）とロゴ | 新規 |
| `src/modules/site-content/cases.ts` | 実績 3 件の正本（型を広げる） | 変更 |
| `src/pages/cases/index.astro`・`src/pages/cases/[id].astro` | 実績の一覧と詳細 | 新規 |
| `src/modules/motion/lib/zone.ts` | `MotionZone` を `"story" \| "quiet"` に改める | 変更 |
| `docs/superpowers/specs/2026-12-16-story-scroll-copy.md` | 文言の案の一覧（ユーザーの確認を通す） | 新規 |

---

## 第 1 段階: 基盤（見た目は今のまま。歩いて移れること・壊れていないこと）

### Task 1: 場所の分類と移動の判定（純粋な関数）

**Files:**
- Modify: `src/modules/atelier/lib/types.ts`（`PageKey` に `"cases" | "notFound"`）、`src/modules/atelier/lib/pages.ts`（`STILL_VIEWS` に 2 つ、`FIXED` に `"/cases"`）
- Create: `src/modules/page-transition/lib/places.ts`、`src/modules/page-transition/lib/plan.ts`
- Test: `tests/modules/page-transition/places.test.ts`、`tests/modules/page-transition/plan.test.ts`、`tests/modules/atelier/pages.test.ts`（足す）

**Interfaces:**
- Consumes: `pageKeyForPath(path: string): PageKey | null`（`atelier/lib/pages.ts`）
- Produces:
  ```ts
  // places.ts
  export type Place = PageKey; // "cases" | "notFound" を含む
  export type PathKind = { kind: "place"; place: Place } | { kind: "quiet" };
  export function classifyPath(pathname: string): PathKind;
  // plan.ts
  export type NavMode = "walk" | "swap" | "quiet" | "instant" | "still";
  export interface NavEnv { reducedMotion: boolean; stage: "live" | "still" | "none" }
  export interface NavPlan { mode: NavMode; from: PathKind; to: PathKind; durationMs: number }
  export const NAV_MS = { instant: 180, swap: 240, quiet: 320, still: 480, walkMin: 600, walkMax: 1200 } as const;
  export function walkDurationMs(distanceM: number | null): number;
  export function planNavigation(fromPath: string, toPath: string, env: NavEnv, distanceM?: number | null): NavPlan;
  ```

- [ ] **Step 1: 失敗するテストを書く**

`places.test.ts` の正常系（`classifyPath` の対応表。設計書 §6.2）:

```ts
it.each([
  ["/", "top"], ["/services/", "services"], ["/services/development/", "service:development"],
  ["/blog/", "blog"], ["/blog/page/2/", "blog"], ["/blog/category/seo/", "blog"],
  ["/blog/category/seo/page/3/", "blog"], ["/blog/some-article/", "blog"],
  ["/cases/", "cases"], ["/cases/keizu/", "cases"], ["/sitemap/", "top"],
  ["/contact/thanks/", "contactThanks"], ["/accessibility/", "accessibility"],
  ["/no-such-page/", "notFound"], ["/services/unknown/", "notFound"],
])("%s → %s", (path, place) => expect(classifyPath(path)).toEqual({ kind: "place", place }));
it("規約・ポリシーは静か", () => {
  expect(classifyPath("/legal/privacy/")).toEqual({ kind: "quiet" });
  expect(classifyPath("/legal/tokushoho/")).toEqual({ kind: "quiet" });
});
```
異常系: `空入力: "" は top`、`入力: "/legalese/" は notFound（静かではない）`、`入力: 末尾スラッシュなし "/about" も about`。

`plan.test.ts` の判定表（上から先に当たったものを採る）:

```ts
const live = { reducedMotion: false, stage: "live" } as const;
expect(planNavigation("/", "/pricing/", { ...live, reducedMotion: true }).mode).toBe("instant");
expect(planNavigation("/", "/pricing/", { ...live, reducedMotion: true }).durationMs).toBeLessThanOrEqual(200);
expect(planNavigation("/", "/legal/privacy/", live).mode).toBe("quiet");
expect(planNavigation("/legal/privacy/", "/", live).mode).toBe("quiet");
expect(planNavigation("/", "/pricing/", { ...live, stage: "still" }).mode).toBe("still");
expect(planNavigation("/blog/a/", "/blog/b/", live).mode).toBe("swap");
expect(planNavigation("/cases/keizu/", "/cases/egnity/", live).mode).toBe("swap");
expect(planNavigation("/", "/pricing/", live, 3).mode).toBe("walk");
expect(walkDurationMs(0)).toBe(600);
expect(walkDurationMs(1000)).toBe(1200);
expect(walkDurationMs(null)).toBe(1200);
```
加えて、`walkDurationMs` は 0〜12m の間で単調に増えること（`walkMin + (walkMax - walkMin) * min(d, 12) / 12`）。異常系: `入力: 負の距離は 600`、`入力: NaN は 1200`、`空入力: planNavigation("", "", live) は swap`。

- [ ] **Step 2: 落ちることを確かめる**

Run: `pnpm test tests/modules/page-transition tests/modules/atelier/pages.test.ts`
Expected: FAIL（`classifyPath`・`planNavigation` が無い）

- [ ] **Step 3: 実装する**

`classifyPath` は `/legal/` 始まりを静かにし、ブログ（`/blog/` 配下すべて）・実績（`/cases/` 配下）・`/sitemap/` を先に引き当てる。そのあとで `pageKeyForPath` に渡し、null なら `notFound` にする。`stage: "none"`（3D を読み込んでいない）は `quiet` 以外では `still` と同じに扱う。

- [ ] **Step 4: 通ることを確かめる**

Run: `pnpm test tests/modules/page-transition tests/modules/atelier`
Expected: PASS。`pages.test.ts` が `STILL_VIEWS` の全キーを見る作りなら、静止画のファイルがまだ無いために落ちる。その場合は Task 2 で静止画を作るまで、そのケースを `it.todo` にし、直上にコメントで理由を書く。

- [ ] **Step 5: 差分を確かめる**

Run: `git status --short`（commit はしない）

---

### Task 2: 実績と 404 のカメラ・静止画（Blender）

**Files:**
- Modify: `src/modules/atelier/tools/blender/` の正本のスクリプト（カメラを足す）、`src/modules/atelier/assets/atelier.glb`・`atelier-mobile.glb`（書き出し直し）、`src/modules/atelier/assets/README.md`
- Create: `src/modules/atelier/assets/stills/` の `cases-*`・`notFound-*`（`pnpm atelier:stills` の出力。時間帯 4 つ）
- Test: `tests/modules/atelier/asset.test.ts`（足す）

**Interfaces:**
- Consumes: Task 1 の `STILL_VIEWS.cases`・`STILL_VIEWS.notFound`
- Produces: glb の中のノード `cam_cases`（展示の壁の前。壁の額が正面に入る）と `cam_notFound`（入口へ戻る途中の通路。何も無い方を向く）

- [ ] **Step 1: 失敗するテストを書く**

`asset.test.ts` に、glb の JSON（`readGlbJson`）に `cam_cases` と `cam_notFound` のノードがあるケースを足す。`atelier.glb` と `atelier-mobile.glb` の両方を見る。静止画の一覧に `cases` と `notFound` が時間帯 4 つずつあるケースも足す。

- [ ] **Step 2: 落ちることを確かめる**

Run: `pnpm test tests/modules/atelier/asset.test.ts`
Expected: FAIL（ノードが無い）

- [ ] **Step 3: カメラを足して書き出す**

blender の MCP（`mcp__blender__*`）で正本の .blend を開く。今の `cam_*` の名前の付け方と、`atelier/tools/blender/` のスクリプトの手順に従い、カメラを 2 台足す。手でカメラを置いた場合も、置いた位置をスクリプトに書き戻して、正本をスクリプトにそろえる。書き出しは今の手順と同じにする。終わったら `pnpm atelier:stills` で静止画を撮る。Blender の MCP がつながらないときは止めて、ユーザーにホストの Blender を起動してもらう。

- [ ] **Step 4: 通ることを確かめる**

Run: `pnpm test tests/modules/atelier`
Expected: PASS（Task 1 で `it.todo` にしたケースも戻して通す）

- [ ] **Step 5: 差分を確かめる**

Run: `git status --short`

---

### Task 3: `ClientRouter` への移行と、全スクリプトの洗い出し

**Files:**
- Create: `src/modules/page-transition/lib/lifecycle.ts`、`src/modules/page-transition/components/Router.astro`
- Modify: `src/modules/page-transition/index.ts`・`client.ts`（公開口を入れ替える）、`src/modules/layout/components/BaseLayout.astro`、`src/modules/motion/lib/zone.ts`、モジュールの `<script>` を持つ .astro の 14 本（`grep -rln "<script" --include=*.astro src` の一覧。`is:inline` と JSON-LD は除く）、island のうち `document` か `window` にイベントを付けるもの
- Delete: `src/modules/page-transition/lib/{morph,names,rules}.ts`、`components/PageTransition.astro`・`PageTransitionHead.astro`、`tests/modules/page-transition/{morph,rules}.test.ts`
- Test: `tests/modules/page-transition/lifecycle.test.ts`、`e2e/a11y/router.spec.ts`（`page-transition.spec.ts` を置き換える）

**Interfaces:**
- Consumes: Task 1 の `classifyPath`
- Produces:
  ```ts
  // lifecycle.ts。target は既定で document（テストでは EventTarget を渡す）
  export function onPage(setup: () => void | (() => void), target?: EventTarget): () => void;
  // zone.ts
  export type MotionZone = "story" | "quiet";
  ```
  `BaseLayout` の `motionZone` の既定は `"story"`。規約・ポリシーだけが `"quiet"` を渡す。

- [ ] **Step 1: 失敗するテストを書く**

`lifecycle.test.ts`（`new EventTarget()` に `astro:page-load`・`astro:before-swap` を送る）:
- 正常系: page-load で setup が 1 回呼ばれる。before-swap で setup の返した後始末が 1 回呼ばれる。page-load → before-swap → page-load を 3 周すると、setup が 3 回、後始末が 3 回呼ばれる。`onPage` の戻り値を呼ぶと、以後のイベントに反応しない。
- 異常系: `空入力: setup が何も返さなくても before-swap で例外にならない`。`入力: setup が例外を投げても、次の page-load でまた呼ばれる`（例外は `console.error` に出す）。

`router.spec.ts`（`pnpm a11y` の preview）:
- `root attributes survive swap`（Review Focus 2）: トップで `data-atelier-phase` の値を読む。`/pricing/` へ移ったあとも同じ値であることを確かめる。`data-stage` が移動の前後で空にならないことも確かめる。
- `non-page links bypass router`（Review Focus 4）: 次のリンクを押したとき、`astro:before-preparation` が起きないことを確かめる（`addInitScript` でイベントの数を数える）。対象は `#source-dl` へのページ内リンク、`/files/` のダウンロード、外部のリンク、`target="_blank"`、`mailto:`、`tel:`。
- `focus moves to h1`: リンクで移ったあと、`document.activeElement` が行き先の `main h1` になる。h1 の無いページでは `#main` になる。
- `head is swapped`: 移ったあとの `title`・`meta[name=description]`・`link[rel=canonical]`・`script[type="application/ld+json"]` が、行き先のページを直接開いたときと同じになる。`/contact/thanks/` と 404 では `meta[name=robots][content=noindex]` が付く。
- `one pushState per navigation`: 1 回の移動で `history.pushState` が 1 回だけ呼ばれる。`replaceState` は pathname を変えない。
- `skip link works after navigation`: 3 回移ったあとも、スキップリンクで `#main` へ移れる。

- [ ] **Step 2: 落ちることを確かめる**

Run: `pnpm test tests/modules/page-transition/lifecycle.test.ts`、`pnpm build && pnpm a11y e2e/a11y/router.spec.ts`
Expected: FAIL

- [ ] **Step 3: 実装する**

1. `Router.astro` を作る。中身は `<ClientRouter fallback="swap" />` と、次を行う 1 本のスクリプト。
   - `astro:after-swap` で、時間帯（`sessionStorage` の `PHASE_STORAGE_KEY`）・`data-stage`・`data-header-tone` を `<html>` に付け直す。値は、入れ替えの前に `astro:before-swap` で控えておく。
   - フォーカスを `main h1`（無ければ `#main`）へ移す。h1 には `tabindex="-1"` を付ける。
   - ページ名の読み上げは Astro の route announcer に任せる。NVDA で足りないと分かったら、Task 16 で直す。
2. ページではないリンクの扱い:
   - `/files/` のリンクと、source-dl の部品が作るリンクに `data-astro-reload` を付ける。
   - 外部のリンク・`target="_blank"`・`mailto:`・`tel:` は、`ClientRouter` が既定で扱わないことをテストで確かめる。
3. `BaseLayout.astro` の変更:
   - `PageTransitionHead` と `PageTransition` を `Router` に替える。
   - 規約・ポリシーでも `Router` を置く（設計書 §6.5。「C は JS を読まない」の決まりを改める）。時間帯のインラインのスクリプトも全ページで出す。
4. 14 本のスクリプトを、すべて `onPage` の中に入れる。`document` と `window` へのイベントの登録・`setInterval`・`IntersectionObserver`・GSAP の `ScrollTrigger` は、後始末の関数で外す（GSAP は `gsap.context()` の `revert()`）。island のうち React の外へイベントを付けるものは、アンマウントで外していることを確かめる。洗い出した一覧と、それぞれの直し方を `src/modules/page-transition/README.md` の表に残す。
5. 旧実装と、そのテストを消す。`motion-zone.spec.ts`・`motion-calm.spec.ts`・`motion-vivid.spec.ts` のうち、旧い区分（vivid／calm／none）を前提にした所は、`story`／`quiet` に合わせて書き直す。

- [ ] **Step 4: 通ることを確かめる**

Run: `pnpm test && pnpm build && pnpm a11y`
Expected: 全部 PASS。違反は 0。

- [ ] **Step 5: 差分を確かめる**

Run: `git status --short`

---

### Task 4: 3D の層を残したまま歩く（`StageController`）

**Files:**
- Create: `src/modules/atelier/lib/camera-path.ts`、`src/modules/atelier/stage/stage-controller.ts`、`src/modules/atelier/components/AtelierStage.astro`、`src/modules/atelier/components/AtelierPlace.astro`
- Modify: `src/modules/atelier/islands/AtelierIsland.tsx` → `AtelierHeroControls.tsx`（シーンを持たず、`getStage()` から借りる）、`src/modules/atelier/components/AtelierHero.astro`、`src/modules/atelier/client.ts`、`src/modules/page-transition/components/Router.astro`（歩行をつなぐ）、`src/modules/layout/components/BaseLayout.astro`（`AtelierStage` を置く）、`src/modules/chat/`（ウィジェットの保持）、`src/modules/consent/components/ConsentBanner.astro`（`transition:persist`）
- Test: `tests/modules/atelier/camera-path.test.ts`、`tests/modules/atelier/stage-controller.test.ts`、`e2e/flows/walk.spec.ts`、`e2e/flows/chat.spec.ts`（足す）

**Interfaces:**
- Consumes: Task 1 の `Place`・`planNavigation`・`NAV_MS`、Task 3 の `onPage`、`createAtelierScene(opts): Promise<AtelierScene>`（`lib/scene.ts`）、`decideQuality`、`runWhenVisible`
- Produces:
  ```ts
  // camera-path.ts
  export interface CamPose { position: [number, number, number]; target: [number, number, number] }
  export function planCameraPath(from: CamPose, to: CamPose, rail: Rail, maxOffRailM?: number): CamPose[];
  export function pathLength(path: readonly CamPose[]): number;
  // stage-controller.ts
  export type StageStatus = "idle" | "loading" | "live" | "still" | "failed";
  export interface StageStats { canvases: number; geometries: number; textures: number; rafLoops: number; scrollTriggers: number }
  export interface StageController {
    readonly status: StageStatus;
    readonly place: Place | null;
    ensure(place: Place): Promise<void>;
    walkTo(place: Place, durationMs: number): Promise<void>;
    jump(place: Place): void;
    distanceTo(place: Place): number | null;
    setVeiled(veiled: boolean): void;
    scene(): AtelierScene | null;
    stats(): StageStats;
  }
  export function getStage(): StageController; // モジュール内の 1 つだけ
  ```
  `AtelierPlace.astro` の Props: `{ place: Place; size?: "full" | "band" }`。h1 と導入文は slot で受ける。`size="band"` は高さ `40svh`。
  開発ビルドに限り `window.__atelierDebug = { place: () => getStage().place, stats: () => getStage().stats() }` を出す（`import.meta.env.DEV` のときだけ。e2e は dev サーバーで動くので、これを読む）。

- [ ] **Step 1: 失敗するテストを書く**

`camera-path.test.ts`（`createRail` に小さな折れ線の glb の点列を渡す）:
- 正常系:
  - 経路の最初は `from`、最後は `to`。
  - 両方がレールから `maxOffRailM`（既定 0.8m）以内なら、途中の点はすべてレールの上にある。
  - どちらかがレールから離れているなら、通路の中央（その t でのレールの点）を 1 度通る。
  - `pathLength` は点の間の距離の合計。
- 異常系: `空入力: from と to が同じなら [from] だけ`。`入力: 座標に NaN があれば [to] だけ（瞬時に移る）`。

`stage-controller.test.ts`（`createAtelierScene` と `requestAnimationFrame` をモック。vitest の fake timers）:
- 正常系:
  - `ensure` を 2 回呼んでも、シーンは 1 つ。
  - `walkTo` が `durationMs` のあとで解決し、`place` が行き先になる。
  - 歩いている途中に `walkTo(B)` を呼ぶと、先の歩行は打ち切られる（Promise は解決する）。最後の `place` は B。
  - `setVeiled(true)` の間は rAF の回数が増えない。
- `walkTo resolves when frames stall`（Review Focus 5）: rAF のコールバックを一度も呼ばない状態で `walkTo(x, 600)` が 1100ms 以内に解決し、カメラが行き先に瞬時に置かれる。
- 異常系:
  - `サーバ: glb の読み込みが失敗したら status は "failed" で、walkTo は即座に解決する`。
  - `入力: WebGL が無ければ status は "still"`。
  - `空入力: place の無いまま distanceTo は null`。

`walk.spec.ts`（`pnpm e2e`。Chromium）:
- トップから料金へリンクで移ると、`astro:before-swap` までのあいだに、canvas が同じ要素のまま残る（要素の参照を `window` に控えて比べる）。移ったあとの `__atelierDebug.place()` は `pricing`。
- 戻ると `top`、進むと `pricing`。リロードでは歩かずに `pricing` から始まる。
- `prefers-reduced-motion: reduce` では 200ms 以内に中身が入れ替わり、歩かない。
- WebGL を無効にした文脈（`--disable-webgl`。既存の `motion-no-webgl.spec.ts` のやり方）では、各ページの冒頭に静止画が出る。移動は still。
- 規約へ直接来た場合、three の chunk を読まない（ネットワークで確かめる）。規約から料金へ移ると、そこで初めて読み、`pricing` に瞬時に置かれる。
- `50 round trips do not leak`: トップ ⇄ 料金 ⇄ ブログを 50 回行き来する。`__atelierDebug.stats()` の `canvases` は 1 のまま、`rafLoops` は 1 以下のまま。`geometries`・`textures`・`scrollTriggers` は 5 回目の値から増えない。

`chat.spec.ts` に `chat survives navigation`（Review Focus 1）を足す。ウィジェットを開いたまま 2 回移り、iframe の要素が同じで、`src` が変わらないことを確かめる。

- [ ] **Step 2: 落ちることを確かめる**

Run: `pnpm test tests/modules/atelier && pnpm e2e e2e/flows/walk.spec.ts e2e/flows/chat.spec.ts`
Expected: FAIL

- [ ] **Step 3: 実装する**

1. **`StageController`**
   - canvas は `AtelierStage.astro` の中の 1 枚。`transition:persist="atelier-stage"`・`transition:animate="none"`・`aria-hidden="true"` を付ける。全ページの `BaseLayout` に置く。規約・ポリシーにも置く（無いと persist が切れるため）。
   - 3D は `classifyPath(location.pathname).kind === "place"` のときにだけ読み込む（`import()`）。
   - 歩行の上限の時間は `durationMs + 500`。`setTimeout` で必ず解決させる。
   - 冒頭の `AtelierPlace` が画面から出たら `setVeiled(true)`、戻ったら `false` にする（`IntersectionObserver`。設計書 §5: 隠れている間は描画を止める）。
2. **歩行のつなぎ方（`Router.astro`）**
   - `astro:before-preparation` で `planNavigation` を呼ぶ。`walk` なら、`event.loader` を `Promise.all([元の loader, stage.walkTo(...)])` に包む。
   - 章の面が上にあるときは、先に面を下げてから歩く（設計書 §6.1 の 3）。面の下げ方は Task 7 の `data-veil` に任せ、この段階では `<main>` の不透明度で代わりにする。
   - `quiet` は歩かず、`setVeiled(true)` してから溶かす。
3. **`AtelierPlace.astro`**
   - `<section data-place>` の中に、slot（h1・導入文）を置く。
   - `html:not([data-stage="live"])` のときに見える `AtelierStill`（今の静止画）を中に持つ。
   - 直接の来訪では、`data-place` の値で `stage.ensure()` する。
   - この段階では、各ページの冒頭を `AtelierPlace` に置き換えるだけにする。見た目の作り込みは第 3〜6 段階で行う。
4. **`AtelierHeroControls.tsx`**
   - 今の `AtelierIsland.tsx` から、シーンの生成・描画ループ・後始末を抜く。`getStage().scene()` を使って歩行・Tips・タッチを動かす。
   - アンマウントのとき（トップから出るとき）は、カメラを `cam_top` へ戻さずにそのままにする（設計書 §6.3: 今のカメラの位置から歩き始める）。
5. **チャット・同意**
   - `ConsentBanner` に `transition:persist="consent"` を付ける。
   - Chatwoot のウィジェットの要素（`.woot-widget-holder`・`.woot--bubble-holder` など。起動時に実物で確かめる）は、`astro:before-swap` で `event.newDocument.body` へ移す。

- [ ] **Step 4: 通ることを確かめる**

Run: `pnpm test && pnpm e2e && pnpm build && pnpm a11y`
Expected: 全部 PASS

- [ ] **Step 5: 差分を確かめる**

Run: `git status --short`

---

### Task 5: 第 1 段階の仕上げ（形のつながりの判断・重なる移動・計測）

**Files:**
- Modify: `src/modules/page-transition/components/Router.astro`、`src/modules/analytics/`（変えないことを確かめるだけ。変えたら理由を README に書く）
- Test: `tests/modules/analytics/pageview.test.ts`、`e2e/flows/walk.spec.ts`（足す）、`e2e/flows/navigation.spec.ts`（書き直し）

**Interfaces:**
- Consumes: Task 3・4 のすべて

- [ ] **Step 1: 失敗するテストを書く**

- `walk.spec.ts` に `overlapping navigation lands on the last target`（Review Focus 3）を足す。
  - 歩いている途中（移り始めて 200ms）に別のリンクを押すと、最後のページの h1 が出る。`__atelierDebug.place()` もそのページの場所になる。
  - 歩いている途中に `page.goBack()` すると、元のページに戻り、場所も合う。
- `pageview.test.ts`（ソースの文字列を読む単体テスト）:
  - 正常系: `analytics/lib/posthog.ts` の `posthog.init` に `defaults` があり、`capture_pageview` が無い。
  - 正常系: `src/` の中に `'$pageview'` を capture するコード、`gtag('event', 'page_view'` を呼ぶコードが無い。
  - 空入力: 調べる対象のファイルが 0 本なら失敗する（グロブの書き間違いで素通りしないため）。

- [ ] **Step 2: 落ちることを確かめる**

Run: `pnpm e2e e2e/flows/walk.spec.ts && pnpm test tests/modules/analytics`
Expected: 重なる移動のケースが FAIL

- [ ] **Step 3: 実装する**

- `Router.astro` に、進行中の移動の番号（世代）を持たせる。古い世代の歩行の続き（フォーカスの移動・面の上げ下げ）は捨てる。
- カード → 詳細の「形のつながり」（旧 `morph.ts`）は、歩く遷移と二重の動きになるので、残さない（設計書 §14 を builder が決める。歩く遷移を試してから決め、残すなら `transition:name` で 1 か所だけにする）。決めたことを `page-transition/README.md` に書く。

- [ ] **Step 4: 通ることを確かめる**

Run: `pnpm test && pnpm e2e && pnpm build && pnpm a11y`
Expected: 全部 PASS

- [ ] **Step 5: ユーザーに開発環境で見てもらう（第 1 段階の終わり）**

`astro dev --background` で起動する（`frontend/verdant-virgo/AGENTS.md`）。ユーザーに次を見てもらう。
- 全ページの間を歩いて移れること。
- 戻る・進むで崩れないこと。
- Cookie 同意・チャット・無料相談の送信・完了画面の Cal.com が今までどおり動くこと。

ページビューの回数は、ユーザーの普段のブラウザ（ヘッドレスでないもの）で同意したうえで数えてもらう。GA4 は DebugView、PostHog は Activity で、1 回の移動につき 1 回ずつ。e2e のヘッドレスの Chrome では posthog-js がボットとして捨てるので数えられない。指摘を直してから第 2 段階へ進む。`git status --short` で差分を確かめる。

---

## 第 2 段階: 物語の部品と文言の案

### Task 6: 明るさの段階（夜 → 朝）のトークンとヘッダーの段階

**Files:**
- Create: `src/modules/story/lib/tones.ts`、`src/modules/story/styles/tones.css`、`src/modules/story/lib/header-tone.ts`、`src/modules/story/index.ts`・`client.ts`
- Modify: `src/styles/global.css`（`tones.css` を読む）、`src/modules/layout/components/SiteHeader.astro`（`data-header-tone` に従う色）
- Test: `tests/modules/story/tones.test.ts`、`tests/modules/story/header-tone.test.ts`

**Interfaces:**
- Consumes: `contrastRatio(fg: string, bg: string): number`（`a11y/lib/contrast.ts`）、`src/styles/tokens.css` のランプ
- Produces:
  ```ts
  export type Tone = "night" | "deep" | "dawn" | "morning" | "day";
  export const TONE_ORDER: readonly Tone[];
  export interface ToneColors { surface: string; text: string; muted: string; link: string; border: string; focus: string }
  export const TONES: Readonly<Record<Tone, ToneColors>>;
  export const BRAND_PALETTE: ReadonlySet<string>; // ブランドガイドライン §5.2 の HEX（大文字）
  export function toneUnder(probeY: number, sections: readonly { top: number; bottom: number; tone: Tone }[]): Tone | null;
  ```
  CSS の変数は `--tone-surface`・`--tone-text`・`--tone-muted`・`--tone-link`・`--tone-border`・`--tone-focus`。`[data-tone="<段階>"]` に付ける。

- [ ] **Step 1: 失敗するテストを書く**

`tones.test.ts` の正常系（5 段階すべてについて）:

```ts
for (const tone of TONE_ORDER) {
  const c = TONES[tone];
  expect(contrastRatio(c.text, c.surface)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(c.muted, c.surface)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(c.link, c.surface)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(c.focus, c.surface)).toBeGreaterThanOrEqual(3);
  for (const v of Object.values(c)) expect(BRAND_PALETTE.has(v.toUpperCase())).toBe(true);
}
```
- `surface` の明るさ（相対輝度）は `TONE_ORDER` の順に増える（夜 → 朝）。
- `tones.css` を読んで、各段階の 6 つの変数の値が `TONES` と一致する（正本は `tones.ts`）。

異常系: `入力: 6 桁でない HEX が混ざると BRAND_PALETTE の判定は false`。

`header-tone.test.ts`:
- 正常系: `probeY` を含む区間の段階を返す。境目ちょうどは下の区間の段階。
- 空入力: 区間が 0 なら null。
- 異常系: `入力: 重なる区間は後に書かれた方`。

- [ ] **Step 2: 落ちることを確かめる**

Run: `pnpm test tests/modules/story`
Expected: FAIL

- [ ] **Step 3: 実装する**

色はブランドのランプだけから選ぶ。目安は次のとおりで、最終的な値は builder が決める（設計書 §14）。
- `night`: 地 `navy.900`（#001C40）、文字 白
- `deep`: 地 `navy.800`（#00215B）
- `dawn`: 地 `navy.700`（#003577）
- `morning`: 地 `neutral.50`（#F5F7F9）、文字 `navy.800`
- `day`: 地 `neutral.0`（#FFFFFF）、文字 `navy.800`

暗い段階のリンクは、`blue.200`（#A0D6FD）か `blue.300`（#62BBFB）のうち、4.5:1 を満たす方を使う。

`SiteHeader` は、ヘッダーの下端の位置にある `[data-tone]` を `toneUnder` で調べ、`<html data-header-tone>` に出す。スクロールのたびに計算しない。`IntersectionObserver` で区間の出入りだけを見る。

- [ ] **Step 4: 通ることを確かめる**

Run: `pnpm test tests/modules/story`
Expected: PASS

- [ ] **Step 5: 差分を確かめる**

Run: `git status --short`

---

### Task 7: 章の型（`StoryChapter`）とヘッダーの進み具合

**Files:**
- Create: `src/modules/story/lib/split.ts`、`src/modules/story/lib/pin.ts`、`src/modules/story/components/StoryChapter.astro`、`src/modules/story/components/StoryProgress.astro`、`src/modules/story/client/chapter.ts`、`src/modules/story/client/progress.ts`
- Modify: `src/modules/layout/components/SiteHeader.astro`（`StoryProgress` を置く）
- Test: `tests/modules/story/split.test.ts`、`tests/modules/story/pin.test.ts`、`e2e/a11y/story.spec.ts`

**Interfaces:**
- Consumes: Task 3 の `onPage`、Task 6 の `Tone`
- Produces:
  ```ts
  export function splitWords(text: string): string[]; // Intl.Segmenter("ja", { granularity: "word" })
  export function pinDistance(viewportW: number, viewportH: number): number; // 768 未満は 0.5×H、以上は 1×H
  export function initChapters(root: ParentNode): () => void; // onPage の中で呼ぶ
  export function trackProgress(header: HTMLElement, root: ParentNode): () => void;
  ```
  `StoryChapter.astro` の Props: `{ id: string; index: number; total: number; label: string; heading: string; tone: Tone; bridge?: string }`。読む場面は slot で受ける。HTML の出力の形:

  ```html
  <section id={id} data-tone={tone} data-chapter={index} aria-labelledby={`${id}-h`}>
    <div class="chapter-head" data-pin>
      <p class="chapter-count">CHAPTER {nn} / {mm} — {label}</p>
      <h2 id={`${id}-h`}>{heading}</h2>
      <!-- 見た目の層（aria-hidden）: 一語ずつの span は JS が作る -->
    </div>
    {bridge && <p class="chapter-bridge">{bridge}</p>}
    <slot />
  </section>
  ```

- [ ] **Step 1: 失敗するテストを書く**

`split.test.ts`:
- 正常系:
  - `splitWords("現場の言葉と、技術の言葉を。").join("")` が元の文と同じになる。
  - 和欧混じりの「ComeGin の約束」が、`ComeGin` を 1 語に保つ。
- 空入力: `""` は `[]`。
- 異常系: `入力: Intl.Segmenter が無い環境（モックで消す）では 1 文字ずつに分け、join は元の文`。

`pin.test.ts`:
- `pinDistance(1280, 800)` は 800。
- `pinDistance(390, 844)` は 422。
- 空入力: 0 の高さは 0。
- 異常系: `入力: 負の値は 0`。

`story.spec.ts`（`pnpm a11y`。作業用のページ `src/pages/_story-fixture.astro` は開発ビルドだけで出し、本番のビルドでは出さない。`import.meta.env.DEV` で分ける）:
- 見出しのアクセシブルネームが h2 の文と同じ。一語ずつの span は `aria-hidden="true"` の層にだけある。
- `prefers-reduced-motion: reduce` では pin しない（`[data-pin]` の `position` が `fixed` にも `sticky` にもならない）。見出しは最初から不透明。
- JavaScript を無効にすると、章が縦に並び、見出しも本文も見える。
- axe の違反が 0。暗い段階（`night`）の章でも 0。
- ヘッダーの進み具合の線は `aria-hidden="true"`。今の章の名前の文字は読み上げの対象にしない（章の h2 と二重になるため）。

- [ ] **Step 2: 落ちることを確かめる**

Run: `pnpm test tests/modules/story && pnpm build && pnpm a11y e2e/a11y/story.spec.ts`
Expected: FAIL

- [ ] **Step 3: 実装する**

`chapter.ts` は ScrollTrigger の `pin` と `scrub` で作る。一語ずつ浮かぶ処理は、React Bits の ScrollReveal（`https://reactbits.dev/text-animations/scroll-reveal`）の GSAP の組み方を写す。冒頭に出典を書き、和文に合わせて分け方を `splitWords` に替えた所に `// a11y:` の印を付ける。

pin と見出しの浮かびは、`useReducedMotion` と同じ判定（`a11y/lib/reduced-motion.ts`）のときに付けない。

`data-veil` を章の要素に出し、`Router.astro` の「面を下げる」（Task 4 の代わりの処理）を、この面に付け替える。

- [ ] **Step 4: 通ることを確かめる**

Run: `pnpm test && pnpm build && pnpm a11y`
Expected: PASS

- [ ] **Step 5: 差分を確かめる**

Run: `git status --short`

---

### Task 8: 文言の案の一覧（ユーザーの確認で止まる）

**Files:**
- Create: `docs/superpowers/specs/2026-12-16-story-scroll-copy.md`

**Interfaces:**
- Consumes: `site-content/*.ts`（今の文）、`site-content/seo.ts`（title・description）、実績の原文
- Produces: ユーザーが承認した一覧。Task 10〜14 は、この一覧の「承認」の列だけを画面に入れる。

- [ ] **Step 1: 一覧を作る**

表の列は「ページ｜章（id・CHAPTER 番号）｜種類（h1／h2／つなぎの文／章の名前）｜今の文｜案｜検索の言葉への影響（h1 と title を変えるときだけ）｜承認」。対象は次のとおり。
- トップの章の順と、各章の名前・h2・つなぎの文（設計書 §1 の順: 入口 → 理念 → 困りごと → 約束 → 仕組み → 道具 → サービス → 実績 → 相談）。
- 各ページの冒頭の h1 と導入文（変えるものだけ）。
- 404・方針・サイトマップの見出し。
- 実績 3 件の和欧間の半角スペースの案。原文と案の差が分かるように、足したスペースを `␣` で示す。言葉は変えない。

案を書くときは、Global Constraints の「使わない言葉」とブランドガイドライン §8 の 5 原則（事実 → 数字 → 結論、主語を省かない、断定する）を守る。ユーザーの依頼の言葉は「弊社の理念」だが、画面の文では「ComeGin の理念」と書く。

- [ ] **Step 2: 決まりに合うかを機械で確かめる**

Run: `rg -n "弊社|当社|ソリューション|お気軽に|簡単に|すぐに|必ず|絶対|圧倒的|革新的|最先端" docs/superpowers/specs/2026-12-16-story-scroll-copy.md`
Expected: 「今の文」の列のほかには一致が無い。

- [ ] **Step 3: ユーザーの確認に出して、止まる**

一覧のパスをユーザーに渡し、承認か修正を待つ。返事が来るまで、画面の文言（`site-content/*.ts`）は変えない。待つ間に進めてよいのは Task 9 だけ。

---

### Task 9: React Bits の部品の取り込み

**Files:**
- Create: `src/modules/motion/vendor/react-bits/<Name>/`（候補ごと）、`src/modules/motion/islands/<Name>Island.tsx`（a11y の包み）
- Modify: `astro.config.mjs`（`vite.optimizeDeps.include`）、`src/modules/motion/index.ts`・`client.ts`、`src/modules/motion/vendor/react-bits/README.md`（取り込んだ部品の表）
- Test: `e2e/a11y/motion.spec.ts`（足す）

**Interfaces:**
- Produces: 包みの island の名前は `<Name>Island`（例: `ScrollStackIsland`・`LogoLoopIsland`・`SpotlightCardIsland`・`MagicBentoIsland`・`AnimatedListIsland`・`MagnetIsland`・`ClickSparkIsland`・`BlurTextIsland`・`FuzzyTextIsland`）。Props は vendor の Props に `ariaLabel?: string` を足したもの。

- [ ] **Step 1: 候補を試す**

設計書 §10 の候補を、1 つずつ作業用のページで試す。取り込む前に、各部品のライセンスと中身を確かめる（a11y・性能・依存）。依存に新しいパッケージが増えるもの（例: MagicBento の gsap 以外の依存）は、増える量を README の表に書く。不採用にしたものは理由を表に残す。

- [ ] **Step 2: 包みのテストを書く**

`motion.spec.ts` に、採用した部品ごとに次のケースを足す。
- `prefers-reduced-motion: reduce` で動かない（2 枚のスクリーンショットが一致する）。
- 自動で 5 秒を超えて動くもの（LogoLoop など）には、`MotionPause` のボタンがある。
- focus-visible で、hover と同じ反応がある。
- axe の違反が 0。

- [ ] **Step 3: 落ちることを確かめてから取り込む**

Run: `pnpm build && pnpm a11y e2e/a11y/motion.spec.ts`
Expected: FAIL（取り込む前）

`pnpm dlx shadcn@latest add @react-bits/<Name>-TS-TW` で取り込む。そのあとで包みの island を作る。色は、パレットの CSS 変数（`--tone-*` か `tokens.css`）を読むように直し、`// token:` の印を付ける。

- [ ] **Step 4: 通ることを確かめる**

Run: `pnpm build && pnpm a11y`
Expected: PASS

- [ ] **Step 5: 差分を確かめる**

Run: `git status --short`

---

## 第 3〜6 段階: ページの作り直し

各ページのタスクには共通の決まりがある。
- 承認済みの文言（Task 8）を `site-content/*.ts` と `docs/BasicDesign/DesignSpec/website/01-content-spec.md` の両方に入れる。
- 冒頭は `AtelierPlace`、本文は `StoryChapter` で組む。章の段階は設計書 §7 の表に従う。
- 読む場面は「見出し＋カード 3 枚」の繰り返しにしない。章ごとに違う組み方と部品にする（設計書 §14）。
- テストの共通の形:
  - `e2e/a11y/pages.spec.ts` の対象のページで、axe の違反が 0。
  - JavaScript を無効にして、そのページの本文の文がすべて HTML にある。`site-content` の文字列をテストの中で読み、`page.content()` に含まれることを確かめる。
  - `pnpm lh` で SEO が 1.0。
- 各タスクの最後に、`astro dev --background` で開いて、ユーザーに画面を見てもらう。

### Task 10: トップ（全章）

**Files:**
- Modify: `src/pages/index.astro`、`src/modules/site-content/top.ts`、`01-content-spec.md` §4.1、`src/modules/atelier/components/AtelierHero.astro`
- Test: `e2e/a11y/pages.spec.ts`（トップのケースを書き直す）、`e2e/flows/navigation.spec.ts`

- [ ] **Step 1: テストを書き直す**

トップの章の順（`[data-chapter]` の `id` の並び）が、Task 8 で承認した順と一致すること。各章の `data-tone` が設計書 §7 の表と一致すること（入口の後は `night`／`deep` → `dawn` → `morning` → `day`）。同時に自動で動くものが 2 つ以下であること（`[data-autoplay]` を付けた要素のうち、画面に入っているものを数える）。

- [ ] **Step 2: 落ちることを確かめる**

Run: `pnpm build && pnpm a11y e2e/a11y/pages.spec.ts`
Expected: FAIL

- [ ] **Step 3: 作り直す**

ヒーローは今のアトリエのまま、第 1 章の入口にする（`AtelierPlace place="top" size="full"` ＋ `AtelierHeroControls`）。「実績」の章は Task 12 の部品を使う。Task 12 より先にこのタスクを行うときは、`publishedCases()` が返す件数に従って描き、件数 0 なら章を出さない。

- [ ] **Step 4: 通ることを確かめる**

Run: `pnpm build && pnpm a11y && pnpm e2e`
Expected: PASS。`pnpm lh` は e2e が終わってから単独で走らせ、SEO が 1.0 であることを確かめる。

- [ ] **Step 5: ユーザーに開発環境で見てもらい、差分を確かめる**

Run: `git status --short`

### Task 10C: 誌面のような組み方の部品とトップ（2026-12-18 追加）

**Spec:** `docs/superpowers/specs/2026-12-18-editorial-layout-design.md`（ユーザー承認 2026-12-18 16:18）。4 節の部品・4.4 節の章ごとの組み方・6 節の制約・9.1 節の判断は、このタスクの要件そのもの。

**順番:** Task 10 の完了（レビューを通った後）に始める。Task 10B より前。

**Files:**
- Create:
  - `src/modules/editorial/components/ChapterHead.astro`
  - `src/modules/editorial/components/IndexList.astro`
  - `src/modules/editorial/components/KeyFigure.astro`
  - `src/modules/editorial/components/Pull.astro`
  - `src/modules/editorial/components/Split.astro`
  - `src/modules/editorial/lib/tone-blend.ts`
  - `src/modules/editorial/styles/editorial.css`
  - `src/modules/editorial/index.ts`
  - `src/modules/editorial/README.md`
- Modify:
  - `src/modules/story/components/StoryChapter.astro`（章の頭を `ChapterHead` に。下の端の ToneBlend）
  - `src/pages/index.astro`（全章を 4.4 節の組みに）
  - `src/modules/site-content/top.ts`（TOP-38・39 の見出し）
  - サービスのカードの部品（影と太い枠をやめ、上の罫線と地の色の差だけにする）
  - フッターの部品（左上にロゴ）
  - `src/styles/global.css`（導入文 20px／18px の段。§6.3 の範囲）
- Test:
  - `tests/modules/editorial/tone-blend.test.ts`
  - `e2e/a11y/pages.spec.ts`（「レイアウト（トップ）」を足す）

**Interfaces:**
- Produces（Task 10B・11〜14 が使う）:
  ```ts
  // ChapterHead.astro（StoryChapter の pin の中で使う。章番号は pin と一緒に止まる。sticky は使わない）
  interface Props { index: number; total: number; label: string; align: 'left' | 'right' | 'center' }
  // slots: default（h2・つなぎの文・導入文）、photo（Task 10B の BleedPhoto。無ければ文の列が広がる）
  // StoryChapter に足す props: align?: 'left' | 'right' | 'center'（既定 'left'）。photo の slot を ChapterHead へ渡す
  // IndexList.astro（番号は aria-hidden。順番は <ol> で伝える）
  interface IndexItem { title: string; body: string | readonly string[]; href?: string }
  interface Props { items: readonly IndexItem[]; ordered?: boolean /* 既定 true */; columns?: 1 | 2; level?: 'h3' | 'h4' }
  // KeyFigure.astro（比べる印は付けない）
  interface Figure { value: string; unit?: string; label: string }
  interface Props { figures: readonly Figure[]; notes?: readonly string[] }
  // Pull.astro（文を複製しない。今ある文の要素を包む）
  interface Props { as?: 'p' | 'blockquote' }
  // Split.astro
  interface Props { ratio: '7:5' | '5:7' }   // slots: start, end
  ```
  ```ts
  // lib/tone-blend.ts
  export type Tone = 'night' | 'deep' | 'dawn' | 'morning' | 'day';
  export function blendFor(order: readonly { id: string; tone: Tone }[], id: string): { from: Tone; to: Tone } | null
  ```

**Task 10 から引き継ぐこと（2026-12-18 17:45。Task 10 の修正 1 回目のレビュー `task-10-r1-review.md` より）:**
- **トップの LCP:** Task 10 の後で 8.37 秒（目標 4 秒未満）。残る原因は章の外にあると見られる。DepthText（592ms）・島の水和（400〜500ms）・SiteHeader・Pin3d。このタスクでトップを組み直すときに、次のことをする。
  - 最初の画面より下の島（DepthText・Pin3d・ToolMarquee など）を `client:visible` か `client:idle` にして、水和を最初の描画の後に回す。
  - 前と後を**同じ条件**で測る。同じ回の中で `snaps/t10-final` と今の作業ツリーのビルドを交互に、`/` を 3 回ずつ。benchmarkIndex も並べて報告する。
  - 目標は LCP 4 秒未満。届かなければ、届いた値と残る原因を報告する。
- **章の頭の予約:** Task 10 で、章が近づく前の場所取りのスクリプトと CSS を `StoryChapter.astro` に足した（margin で取る）。`ChapterHead` に替えても、この予約の条件が外れないようにする。
  - 予約は margin ではなく padding か、専用の空の要素で取る。margin の相殺で長さがずれるため。
  - 動きを減らす設定では予約が付かないことを、`pages.spec.ts` で確かめる。
- **読み込み直後の速いスクロール:** 最初のスクロールを受けたら、章の組み立てを前倒しする（今は最長 1.5 秒後まで空白の帯が見えうる）。

- [ ] **Step 1: 失敗するテストを書く**

`tone-blend.test.ts`:
- 正常系:
  - `problems`（night）の次が `philosophy`（deep）なら、`{ from: 'night', to: 'deep' }` を返す。
  - 最後の章は `null`。
  - 次の章と同じ明るさなら `null`（グラデーションにしない）。
- 空入力:
  - `空入力: order が空なら null`
- 異常系:
  - `入力: order に無い id なら Error`

`pages.spec.ts`「レイアウト（トップ）」（Desktop 1366×768。タスクの終わりに Mobile 390×844 も）:
- `main` の本文の文字（`p`・`li`・`dd`）が 16px 以上。`[data-note]` の注記は 14px 以上。
- 導入文（`[data-lead]`）の 1 行が 45 字以下。要素の幅 ÷ 文字の大きさで測る。
- 各章の ToneBlend の範囲（章の下の端の `--blend-h`）に、文字の要素の矩形が入らない。
- 章ごとの h2 が 1 つ（今の検査）。
- トップの `[data-tone-surface]` を持つ白い箱が、サービスの 4 枚と無料 DL の 1 つ（とフォームの類）だけ。
- 約束の章に、「IT 人材 1人の年収（平均）」と「ComeGin に 1年任せた場合の試算（税込）」が出ている。285万円の文字が、`pricing.ts` の定数から作った値と同じ。
- IndexList は `ol`（または `ul`）の `li`。2 桁の番号の要素が `aria-hidden="true"`。
- フッターに、alt が「ComeGin」のロゴの `img` がある。
- 「アトリエの案内」に `img` が無く、8 つのリンクの文言が `ATELIER` の値と同じ。

- [ ] **Step 2: 落ちることを確かめる**

Run:
- `pnpm test tests/modules/editorial`
- `SITE_URL=https://comegin.com pnpm build`
- `pnpm a11y e2e/a11y/pages.spec.ts -g "レイアウト（トップ）" --project=<Desktop の project 名>`

Expected: FAIL

- [ ] **Step 3: 部品を作り、困りごと（02）と約束（04）の 2 章だけを組む**

- 設計書の 4.1〜4.3 節と 9.1 節のとおり。
- 写真の場所は、地の色を少し替えた無地の面にする（9.1 節。Task 10B で `BleedPhoto` に替える）。
- ToneBlend は `StoryChapter` の下の端に置く。色は `blendFor(CHAPTER_ORDER, id)` で決める。
- KeyFigure の見出しは TOP-38・39。今の 1 文と出典の注記は、その下にそのまま置く。

- [ ] **Step 4: 見本の確認（ユーザーの確認で止まる）**

- 02 と 04 の画面を、Desktop（1366×768）と Mobile（390×844）で撮る。動きは止めた設定にし、遅れて読み込む画像は読み込ませてから撮る。
- 今の画面（Task 10 の完了の時点の写し `snaps/t10-final`）と並べた 1 枚にまとめ、`.superpowers/sdd/2026-12-16-story-scroll-redesign/t10c-sample-*.png` に置く。
- 報告に書いて止まる（NEEDS_CONTEXT）。直しの指示があれば直して、この Step をやり直す。

- [ ] **Step 4b（2026-12-18 18:31 追加。見本へのユーザーの指示）: スマホでの並べ方**

- 設計書の 4.6 節のとおり、`src/modules/editorial/components/Swipe.astro`（横スライド）と `Gallery.astro`（2 列）を作る。`IndexList` とカードの並びに、スマホでだけ効く形として組み込む。表を 1 行 1 枚のカードにする形も、`Swipe` の上に作る（使うのは Task 11）。
- **形と操作は shadcn/ui（`src/components/ui/`）に乗せる**（設計書の 4.8 節。罫線＝`Separator`、カード＝`Card`、ボタン＝`Button`、表＝`Table`）。Step 3 で作った `IndexList` などもここで乗せ直す。
- **動きは設計書の 4.7 節の React Bits を土台にする**（`Swipe`＝Carousel＋GradualBlur、`Gallery`＝MagicBento、`IndexList`＝AnimatedList、`KeyFigure`＝Counter、章番号＝Shuffle、`Pull`＝ScrollReveal）。Step 3 で自作した動きも、ここで置き換える。
- 02 と 04 に当てる。体験の約束の ScrollStack は、スマホでは `Swipe` に替える。
- 見本で気づいた 2 点も直す。
  - h2 の折り返しを文節で切る（`word-break: auto-phrase`。効かないブラウザでも今と同じ）。
  - 約束の章の終わりの CTA を、幅いっぱいの帯・高さ 56px 以上にする（4.4 節）。
- テスト（`pages.spec.ts` の「レイアウト（トップ）」に足す）は、設計書の 8 節の「スマホ」の行。
- 02 と 04 をもう一度撮り、見本の確認に出す（Step 4 と同じ。止まる）。

- [ ] **Step 4c（2026-12-18 19:25 追加。ユーザーの指示）: ギャラリーのモーダル・03/05/08 のスマホ・見出しの見切れ**

- 設計書 4.6 節の「19:25 のユーザー指示で改める」のとおり。
  - ギャラリー＝見出しのパネル（MagicBento）→ 押すと shadcn/ui の `Dialog`（無ければ shadcn MCP の `@shadcn/dialog` を `src/components/ui/` に足す）。JS 無しは本文をそのまま出す。
  - 03 はギャラリー、05・08 は横スライドにする（Step 5 の前に、この 3 章のスマホの形だけ先に組む）。
  - 見出しの見切れを直す（ヘッダーの高さの分の pin と `scroll-margin-top`、h2 の分け方を文節に）。
- テスト（`pages.spec.ts`）: 先に書いて落ちることを確かめる。
  - 320・360・390・430px と 1366px で、全章の h2 と章の頭の矩形がヘッダーの矩形と重ならない。
  - h2 の分けた `span` が文節の境で切れている（承認済みの見出しの文と、ビルドの分け方の結果を比べる単体テスト）。
  - ギャラリー: パネルが `button`、押すと `role="dialog"` が開き、名前がパネルの見出し、Esc で閉じてフォーカスがパネルに戻る。JS 無しで本文が見える。本文が HTML に 1 回だけ。
  - 03・05・08 がスマホで縦に並ばない（横スライドかギャラリー）。
- 02・03・04・05・08 をスマホで、02・04 を Desktop で撮り直し、見本の確認に出す（止まる）。スナップショット `t10c-sample3`。
- 見本 2 回目への設計者の判断（台帳の Ruling）も入れる: 体験の約束と表のカードを HTML に 2 回出さない（1 つの一覧を CSS で出し分け、Carousel はスマホの幅でだけ載せる）。CTA の StarBorder は画面に入ったとき 1 周だけ回って止める。横スライドの端のぼかしを弱める。Desktop の CTA を高さ 56px 以上の帯に見えるようにする。

- [ ] **Step 5: 残りの章とフッター・アトリエの案内を組む**

- **shadcn/ui に乗せ直す（設計書 4.8 節の「全ページの点検」）**: `marketing-ui` のカードの部品（IconCard・ServiceCard・PricingCard・StatCard・TestimonialCard・BlogCard・StepItem・CTABanner）を `Card` に、`index.astro`・`SiteFooter`・`PricingCard`・`MobileMenuSheet` の `<hr>` を `Separator` に替える。FAQItem は `<details>` のまま、見た目を `Accordion` のトークンにそろえる。見た目の差が出たページは、`pages.spec.ts` の既存の検査で崩れていないことを確かめる。

- 4.4 節の表のとおり（01・03・05〜10）。
- フッターの左上にロゴ（`comegin-logo-horizontal`。暗い地なら白い版）。
- アトリエの案内は、サムネイルを外した 2 列の IndexList。

- [ ] **Step 6: 通ることを確かめる**

**修正のたび**（台帳の決まり）:
- `pnpm test tests/modules/editorial`
- build
- `pages.spec.ts` の「トップの章」「レイアウト（トップ）」（Desktop だけ）
- `pnpm lh -- --collect.url=http://127.0.0.1:4322/ --collect.numberOfRuns=3`

**タスクの終わり**:
- `pnpm test`
- build
- `pages.spec.ts`・`motion.spec.ts`・`motion-vivid.spec.ts`・`motion-calm.spec.ts`・`keyboard.spec.ts`（全 project）
- `e2e/flows/navigation.spec.ts`・`story.spec.ts`
- `pnpm lh`

Expected:
- 単体テストは既知の 2 件を除いて PASS。
- e2e は PASS。
- SEO は 1.0。
- `/` の LCP と CLS は Task 10 の完了の時点より悪くならない。前後の値を報告に並べる。

- [ ] **Step 7: 差分を確かめる**

Run: `bash .superpowers/sdd/2026-12-16-story-scroll-redesign/snap.sh t10c-head`

### Task 10B: 写真の仕組みとトップの 7 枚（2026-12-18 追加）

**順番と置き場所（2026-12-18 16:18 追加）:** Task 10C の後に行う。写真の枠の動きは React Bits の **ScrollExpand** を使う（レイアウトの設計書 4.7 節）。`BleedPhoto` は、Task 10C の `ChapterHead` の `photo` の slot に入れる（無地の面を置き換える）。

**Spec:** `docs/superpowers/specs/2026-12-18-site-photos-design.md`（ユーザー承認 2026-12-18 14:56）。5 節の写真の決まり、7 節の部品とスクリプト、8 節の制約、10.1 節の判断は、このタスクの要件そのもの。

**Files:**
- Create:
  - `src/modules/media/tools/generate-photos.mjs`（生成と選択の CLI）
  - `src/modules/media/tools/lib/photo-prompt.mjs`（純粋な関数）
  - `src/modules/media/prompts/_common.md`（共通の前置き。設計書 5 節）
  - `src/modules/media/prompts/scenes.json`（場面の表）
  - `src/modules/media/prompts/<key>.md`（場面ごとの指示。トップの 7 つ）
  - `src/modules/media/components/BleedPhoto.astro`
  - `docs/superpowers/specs/2026-12-18-site-photos-list.md`（写真の一覧。承認の関門）
- Modify:
  - `src/modules/media/lib/photos.ts`・`index.ts`
  - `src/pages/index.astro`（7 つの章の頭）
  - `package.json`（devDependencies に `openai` `7.43.0`。control-plane と同じ版）
  - `src/modules/media/README.md`（無ければ作る）
- Test:
  - `tests/modules/media/photo-prompt.test.ts`
  - `tests/modules/media/photos.test.ts`
  - `e2e/a11y/pages.spec.ts`（「トップの写真」を足す）

**Interfaces:**
- Produces（Task 11〜13 が使う）:
  ```ts
  // photos.ts
  export interface PhotoAsset { readonly src: ImageMetadata; readonly alt: string; readonly focus?: string; readonly scene?: string /* prompts/<scene>.md。生成した写真だけ */ }
  // BleedPhoto.astro（章の頭を包む。既定の slot が文の列）
  interface Props { photo: PhotoKey; side: 'left' | 'right'; tone: 'night' | 'deep' | 'dawn' | 'morning' | 'day'; class?: string }
  ```
  ```js
  // tools/lib/photo-prompt.mjs
  export function buildPhotoPrompt(common, scene, { side, tone }) // => string。common・scene が空なら Error
  export function classifyImageError(error) // => 'refused' | 'auth' | 'rate_limited' | 'timeout' | 'unreachable' | 'other'
  // scenes.json: { "<key>": { "tone": "night", "side": "right", "page": "/" } }
  ```
  - CLI:
    - `node src/modules/media/tools/generate-photos.mjs --scenes <key>[,<key>…] [--candidates 2]`: 候補の PNG を `assets-original/generated/<key>-<n>.png` に書く。
    - `--select <key>=<n>[,…]`: 選んだ候補を sharp で長辺 2000px の WebP にして、`src/modules/media/assets/<key>.webp` に書く。
    - `--list-models`: 使える gpt-image 系の id を出す。
- トップの場面のキー（`scenes.json` と `PHOTOS` で同じ名前を使う）:

  | キー | 明るさ | 空ける側 | 章 |
  |---|---|---|---|
  | `topProblems` | night | right | 02 困りごと |
  | `topPhilosophy` | deep | left | 03 理念 |
  | `topPromises` | dawn | right | 04 約束 |
  | `topReasons` | morning | left | 05 解決できる理由 |
  | `topScheme` | morning | right | 06 スキーム |
  | `topServices` | day | left | 08 サービス |
  | `topConsult` | day | right | 10 相談 |

  - 写真の位置は、文の列の反対の側（`side` は写真の側）。

- [ ] **Step 1: 使えるモデルを確かめる**

Run: `node src/modules/media/tools/generate-photos.mjs --list-models`（最初は `--list-models` だけを持つ形で作る）

Expected:
- gpt-image 系の id が 1 つ以上出る。
- 最新のもの（版の数が最も大きいもの。同じ版なら無印）を、スクリプトの定数 `IMAGE_MODEL` に書き、選んだ理由をコメントに書く。
- `OPENAI_API_KEY` が無いときは、変数の名前と理由だけを出して終了コード 1。キーの値・エラーの本文は出さない。

- [ ] **Step 2: 失敗するテストを書く**

`photo-prompt.test.ts`:
- 正常系:
  - 前置き・場面・側・明るさが、この順で 1 つの文になる。
  - `side: 'right'` のときは、「画面の左 40% 前後を空いた面（壁・窓・机の奥）にする」旨の句が入る。`left` はその逆。
  - 5 つの `tone` が、それぞれ設計書 5 節の光の句になる（`night` → 「室内の暖かい明かりと暗い窓」 など）。
  - 「読める文字・看板・ロゴを入れない」「顔をはっきり写さない」の句が、場面の文に関係なく必ず入る。
- 空入力:
  - `空入力: 場面の文が空なら Error`
  - `空入力: 前置きが空なら Error`
- 異常系:
  - `入力: tone が 5 つ以外なら Error`
  - `入力: 400 で code が moderation_blocked のエラーは 'refused'`
  - `入力: 401 は 'auth'、429 は 'rate_limited'`

`photos.test.ts`:
- `scenes.json` のトップの 7 キーが、すべて `PHOTOS` にある。
- 生成した写真（`scene` を持つもの）の `alt` が空でない。
- alt に「施設」「事業所」の固有の名前らしい語（「〇〇園」「株式会社」）を含まない。

- [ ] **Step 3: 落ちることを確かめる**

Run: `pnpm test tests/modules/media`

Expected: FAIL（関数とキーが無い）

- [ ] **Step 4: スクリプトと指示を作り、テストを通す**

- 生成: `images.generate({ model: IMAGE_MODEL, prompt, size: '1536x1024', quality: 'high', n: 1, output_format: 'png' })`。
  - 候補ごとに 1 回ずつ呼ぶ。
  - `maxRetries: 0`、タイムアウトは 180 秒。
- 失敗: その場面を `classifyImageError` の分類と一緒に出して、次の場面へ進む。最後に失敗した場面の一覧を出し、終了コード 2。
- `_common.md` と 7 つの `<key>.md`: 設計書 5 節・6 節から書く。

Run: `pnpm test tests/modules/media`

Expected: PASS

- [ ] **Step 5: 試し刷り（ユーザーの確認で止まる）**

Run: `node src/modules/media/tools/generate-photos.mjs --scenes topProblems,topPromises,topConsult --candidates 2`

- 6 枚を 1 枚の一覧（コンタクトシート。`assets-original/generated/_sheet-trial.png`。sharp で並べる）にまとめ、報告に書いて止まる（NEEDS_CONTEXT）。
- コントローラーがユーザーに見せる。直しの指示があれば `_common.md` か場面の指示を直して、この Step をやり直す。

- [ ] **Step 6: 残りの 4 場面を生成し、写真の一覧を書く（ユーザーの承認で止まる）**

Run: `node src/modules/media/tools/generate-photos.mjs --scenes topPhilosophy,topReasons,topScheme,topServices --candidates 2`

- 7 場面それぞれで 2 枚から 1 枚を選ぶ（下書き）。
- `2026-12-18-site-photos-list.md` に、トップの節として次をまとめる。承認の欄は `[ ]`。
  - キー
  - 章
  - 選んだ候補の番号
  - 画像のパス
  - alt
  - 選んだ理由（1 行）
- 一覧を報告して止まる。ユーザーが承認したら `--select` で WebP を書く。

- [ ] **Step 7: `BleedPhoto` の e2e を書いて落ちることを確かめる**

`pages.spec.ts`「トップの写真」:
- Desktop（1366×768）:
  - 7 つの章の頭に `[data-bleed-photo]` の `img` がある。
  - `alt` が `PHOTOS` の値と同じ。
  - `loading="lazy"`。
  - `width`・`height` の属性がある。
- Desktop: `side="right"` の写真は右端が viewport の右端（±1px）、`left` は左端が 0（±1px）。
- Desktop: 章の頭の文字の要素（章の名前・h2・つなぎの文・導入文）と写真の不透明な部分（写真の幅から、文の側のぼかしの幅を引いた範囲）が重ならない。
- Desktop: 文字とぼかしが重なる所では、文字の色と章の地の色のコントラスト比が 4.5:1 以上（今の pages.spec のコントラストの検査の関数を使う）。
- Mobile（390×844）:
  - 写真は幅いっぱい（左端 0・右端 390 ±1px）。
  - 高さは 844 × 0.4 以下。
  - 文字と重ならない。
- `prefers-reduced-motion: reduce` では、スクロールの前後で写真の `transform` が変わらない。
- CLS: 写真の読み込みの前後で、章の h2 の位置が変わらない。

Run: `pnpm a11y e2e/a11y/pages.spec.ts -g "トップの写真"`

Expected: FAIL

- [ ] **Step 8: `BleedPhoto` を作り、トップの 7 つの章に置く**

- 設計書 7 節と 10.1 節のとおり。
  - 章の頭だけを包む。カードの段組は、その下で全幅のまま。
  - 文の列は 7/12、写真は 5/12 ＋はみ出し。
  - ぼかしは `mask-image` で、写真の幅の 35〜45%。
- 視差は CSS の scroll-driven animation（`animation-timeline: view()`）で、横へ 3% 以内。
  - 対応しないブラウザでは動かさない。
  - `prefers-reduced-motion: reduce` で止める。
  - JS も WebGL も使わない。
- 配信: Astro の `<Image>` で、`widths: [640, 960, 1280, 1600]`・`formats` は AVIF と WebP。
- 今の `Photo` の `workOfficeWheelchair`（トップの理念の章）は外す。
  - ほかのページがまだ使う写真は、`photos.ts` にも `assets/` にも残す。外すのは、最後に使っていたページのタスク。

- [ ] **Step 9: 通ることを確かめる**

Run:
- `pnpm test`
- `SITE_URL=https://comegin.com pnpm build`
- `pnpm a11y e2e/a11y/pages.spec.ts`
- `pnpm a11y e2e/a11y/motion-vivid.spec.ts e2e/a11y/motion-calm.spec.ts`
- `pnpm lh`

Expected:
- 単体テストは既知の 2 件（faq-export）を除いて PASS。
- e2e は PASS。
- `/` の SEO は 1.0。
- `/` の LCP と performance が、Task 10 の修正の後の値より悪くならない（3 回の中央値を報告に並べる）。

- [ ] **Step 10: 差分を確かめる**

Run: `bash .superpowers/sdd/2026-12-16-story-scroll-redesign/snap.sh t10b-head`

### Task 11: サービス一覧・詳細 4 本・料金

**Files:**
- Modify: `src/pages/services/index.astro`、`src/pages/services/[slug].astro`、`src/pages/pricing.astro`、`src/modules/site-content/services.ts`（文言だけ）、`01-content-spec.md` の該当の節
- Test: `e2e/a11y/pages.spec.ts`（足す・書き直す）

- [ ] **Step 0b（2026-12-18 追加）: 誌面のような組み方（設計書 `2026-12-18-editorial-layout-design.md` 4.5 節・Task 10C の部品）**

- 冒頭は `ChapterHead` の形（章番号の代わりにページの名前）。
- 「向いている方」「進め方」は `IndexList`。料金の大きな金額は `KeyFigure`（見出しは承認済みのプランの名前を使う。新しい文を足すなら文言の一覧で承認を取る）。
- 料金の表は表のまま、罫線の組みに揃える。サービスのカードは Task 10C の新しい組み。
- スマホでは、設計書の 4.6 節のとおりに並べる（Task 10C の `Swipe`・`Gallery`。表は 1 行 1 枚のカードにして横スライド）。
- テスト: `pages.spec.ts` に、Task 10C の「レイアウト（トップ）」と同じ検査を、このタスクのページの分だけ足す（本文 16px 以上・導入文 45 字以下・ToneBlend の範囲に文字が無い・IndexList の番号が `aria-hidden`・スマホの横スライドの検査）。
- 前と後の画面の写しを、Desktop と Mobile で報告に並べる。

- [ ] **Step 0（2026-12-18 追加）: 写真（設計書 `2026-12-18-site-photos-design.md`・Task 10B の仕組み）**

場面のキー:
- `servicesIndex`（一覧。机を俯瞰。dawn から morning の光）
- `svcEnvSetup`
- `svcDevelopment`
- `svcConsulting`
- `svcPartnership`（詳細 4 本のヒーロー。今の 4:3 の角丸の写真を置き換える）
- `galleryWelfare`・`galleryCare`・`galleryEducation`（業務提携の MorphGallery。承認済みの 3 分野のラベルのまま、写真だけを替える。福祉は就労継続支援、教育は児童発達支援）
- `pricingDesk`（料金）

手順:
- `scenes.json` と `prompts/<key>.md` を足す。
- 生成する（`--candidates 2`）。
- `2026-12-18-site-photos-list.md` にこのタスクの節を書き、ユーザーの承認で止まる。
- 承認の後、`--select` で WebP を書き、`BleedPhoto` で置く。
- このタスクで使わなくなった今の写真は、`photos.ts` と `assets/` から外す。
- 進め方（SVD-08〜12）の文言の反映も、このタスクで行う（`services.ts` の steps、`01-content-spec.md` の 3-6、§4.1 のカード 3 の注記の「効果測定」の参照）。

テスト: `pages.spec.ts` に「写真」の検査を、Task 10B の Step 7 と同じ形で足す（ページごと）。

- [ ] **Step 1: テストを書く**

金額は `pricing.ts` の値が HTML の文字として出ていること（CountUp は飾り。設計書 §10）。料金の表は `<table>` のまま、見出しのセルが `th` であること。

- [ ] **Step 2〜4: 落ちることを確かめ、作り直し、通ることを確かめる**

Run: `pnpm build && pnpm a11y && pnpm e2e`
Expected: PASS

- [ ] **Step 5: ユーザーに見てもらい、差分を確かめる**

Run: `git status --short`

### Task 12: 実績（データ・一覧・詳細 3 本）

**Files:**
- Modify: `src/modules/site-content/cases.ts`、`src/modules/site-content/seo.ts`、`src/modules/site-content/sitemap.ts`、`src/modules/site-content/nav.ts`（フッター）、`src/modules/seo/lib/jsonld.ts`、`src/modules/atelier/lib/frames.ts`（額から `/cases/<id>/` へ）
- Create: `src/modules/cases/{index.ts,components/CaseCard.astro,components/CaseArticle.astro,assets/keizu.svg,assets/sho-rise.svg}`、`src/pages/cases/index.astro`、`src/pages/cases/[id].astro`
- Test: `tests/modules/site-content/cases.test.ts`、`e2e/a11y/pages.spec.ts`（足す）

**Interfaces:**
- Produces:
  ```ts
  export interface CaseStudy {
    id: "keizu" | "egnity" | "sho-rise";
    company: string;          // 原文の社名（「様」を除く）
    industry: string;         // 業種
    location: string | null;  // エグニティーだけ「三重県」
    support: string;          // 支援形態
    title: string;            // 導入事例の見出し
    challengeHeading: string; challenge: string;   // ■ 導入前の課題
    approachHeading: string;  approach: string;    // ■ ComeGin の支援内容
    outcome: string;          // ■ 導入後の成果・お客様の声
    comment: string;          // 【お客様からのコメント】
    logo: "keizu" | "sho-rise" | null;
    url: string | null;
    period: string | null;    // ブランドガイドライン §8.5「期間と担当範囲を必ず添える」。値はユーザーに確かめる
    permission: "granted" | "pending";
  }
  export function publishedCases(): readonly CaseStudy[];
  export function caseSeo(c: CaseStudy): PageSeo;          // seo.ts
  export function caseArticleJsonLd(c: CaseStudy, url: URL): object; // jsonld.ts
  ```

- [ ] **Step 1: 失敗するテストを書く**

`cases.test.ts`:
- 正常系:
  - 3 件がすべて `granted`。
  - `sho-rise` の `company` は `SHO-RISE`（2026-12-18 にユーザーが指示。原文の「SHO-RISE MOTOR PROJECT」は使わない）。本文の段落の中の社名も「SHO-RISE 様」にする。
  - **言葉を変えていないこと:** 原文のファイル（`docs/superpowers/specs/2026-12-16-story-scroll-cases-source.md`）を読む。和文と英数字の間の半角スペースを取り除く正規化（`/(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー（）「」、。]) | (?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー（）「」、。])/gu` を空にする）をしたうえで、各段落が原文と一致する。
  - `caseArticleJsonLd` の `@type` は `Article`。`Review`・`AggregateRating` を含まない（Google の方針で、自社サイトの自分についてのレビューはリッチリザルトの対象にならず、誤った構造化データになるため）。
- 空入力: 原文のファイルの段落が 0 なら失敗する。
- 異常系: `入力: permission が pending のものは publishedCases に出ない`。

`pages.spec.ts`:
- `/cases/` と `/cases/<id>/` の 3 本で、axe の違反が 0。
- パンくずと `BreadcrumbList` がある。
- canonical が末尾スラッシュ付き。
- お客さまのコメントは `<blockquote>`。
- エグニティーにはロゴの `<img>` が無く、社名の文字で見せている。

- [ ] **Step 2: 落ちることを確かめる**

Run: `pnpm test tests/modules/site-content/cases.test.ts && pnpm build && pnpm a11y e2e/a11y/pages.spec.ts`
Expected: FAIL

- [ ] **Step 3: 作る**

文は、Task 8 で承認した和欧間のスペースを入れた形で `cases.ts` に移す。

一覧と詳細の冒頭は `AtelierPlace place="cases"`（一覧は `full`、詳細は `band`）。

見せる側の文言で「ComeGin の基盤を使っている会社」と読まれないようにする。章の名前は「ComeGin が支援した現場」のように、個別の支援の実績であることが分かるものにする（案は Task 8 で承認を取る）。

`period` は、値が null のあいだは表示しない。ユーザーに 3 件の期間を確かめ、返事があれば入れる。
（2026-12-18 回答: keizu「2025年12月〜2026年9月」・egnity「2025年9月〜2026年9月」・sho-rise「2026年8月〜2026年11月」。3 件とも値を入れる）

- [ ] **Step 0b（2026-12-18 追加）: 誌面のような組み方（設計書 `2026-12-18-editorial-layout-design.md` 4.5 節・Task 10C の部品）**

- 一覧はロゴを大きくした `IndexList`。
- 詳細は誌面の記事の組みにする。4 つの段落の見出しは大きな番号付き、お客さまのコメントは `Pull`（`as="blockquote"`）。
- スマホでは、設計書の 4.6 節のとおりに並べる（Task 10C の `Swipe`・`Gallery`。表は 1 行 1 枚のカードにして横スライド）。
- テスト: `pages.spec.ts` に、Task 10C の「レイアウト（トップ）」と同じ検査を、このタスクのページの分だけ足す（本文 16px 以上・導入文 45 字以下・ToneBlend の範囲に文字が無い・IndexList の番号が `aria-hidden`・スマホの横スライドの検査）。
- 前と後の画面の写しを、Desktop と Mobile で報告に並べる。

**トップの実績の章（2026-12-18 20:45 確認）:** 3 件を `granted` にすると、トップに実績の章（`#cases`）が現れ、全 10 章になる。この章を、レイアウトの設計書 4.4 節（ロゴを大きく、IndexList の形）・4.6 節（スマホは横スライド）・4.7 節（React Bits）・4.8 節（shadcn/ui）で組み、Task 10C と同じ「レイアウト（トップ）」の検査を通す。Task 10 で入れた「`/#cases` は章が無いときページの先頭のまま」の検査は、章がある前提に書き換える（`#cases` へ飛ぶと見出しが画面に入る）。

**写真**（2026-12-18 追加。写真の設計書 6 節）: 一覧 `/cases/` の冒頭に写真を 1 枚（キー `casesIndex`。作業場の朝の光）置くかを、ロゴとカードを組んだ画面を見て決める。置くなら Task 11 の Step 0 と同じ手順で、承認を取ってから置く。決めたことは報告に書く。

**展示の壁を 3 枠・実績だけにする**（2026-12-18 13:25 のユーザーの指示。設計書 §9.1）:
- `atelier/lib/frames.ts`: `SELF_FRAMES` を外し、`FRAME_SLOTS = 3`。額は実績 3 件（掲載許可の出た件。足りなければ無地）、`href` は `/cases/<id>/`。
- `atelier/tools/blender/build_atelier.py`: 額の板 `frame_00〜02` と木の枠を 3 つに。7 枠のときより大きく（縦横比 480:630 のまま）、`WALL_X` の中で等間隔。`cam_cases` の画面に 3 枠が入るかを確かめ、入らなければ `cam_cases` を直す。Blender で模型（`atelier.glb`・`atelier-mobile.glb`）を作り直し、`capture-stills.mjs` で静止画を撮り直す。三角形の数の予算（`PROP_TRIS` など）とファイルの大きさが前より増えないことを確かめる。
- `atelier/lib/frame-art.ts`: ロゴがある件はロゴを描く（`media` の `case-logos`）。絵の解像度は額が大きくなった分だけ上げてよい（縦横比は 480:630）。
- `site-content/atelier.ts` の `frames`（自社 4 つの文字）、`AtelierHero.astro` の自社の額の Tips と型、静止画の `accessibility` のうち額にしか使っていないものを外す。
- テスト（`tests/modules/atelier/frames.test.ts`）: 正常系「`wallFrames` は長さ 3 で、3 件とも `kind: "case"`・`href` が `/cases/<id>/`」、異常系「`入力: pending が 1 件` のとき、その枠は null（無地）」。

sitemap（`@astrojs/sitemap` と `sitemap.ts`）とフッターに、一覧を足す。

- [ ] **Step 4: 通ることを確かめる**

Run: `pnpm test && pnpm build && pnpm a11y`
Expected: PASS

- [ ] **Step 5: 差分を確かめる**

Run: `git status --short`

### Task 13: 会社概要・無料相談（と完了）・ブログ一覧・記事

**shadcn/ui（2026-12-18 追加。レイアウトの設計書 4.8 節）:** `about.astro` の生の `<table>` を `Table` に、`contact/_InventoryCard`・問い合わせの横の枠・`blog/_ArticleCard` を `Card` に乗せる。

**Files:**
- Modify: `src/pages/about.astro`、`src/pages/contact/index.astro`・`thanks.astro`、`src/pages/blog/index.astro`・`[slug].astro`・`_BlogListing.astro`・`_ArticleCard.astro`、`src/pages/blog/category/`・`page/`、該当の `site-content/*.ts`
- Test: `e2e/flows/consult.spec.ts`・`booking.spec.ts`・`blog.spec.ts`（書き直し）、`e2e/a11y/forms.spec.ts`

- [ ] **Step 0b（2026-12-18 追加）: 誌面のような組み方（設計書 `2026-12-18-editorial-layout-design.md` 4.5 節・Task 10C の部品）**

- 会社概要: 経歴（ABT-07）は年を左の列に置く年表、資格（ABT-08）は `IndexList`。
- 無料相談・完了: フォームは今の組み（カード）のまま、冒頭と説明の文の組みだけを揃える。
- ブログ: 一覧は大きな 1 本目と罫線の一覧。記事の本文（`prose`）は、4.2 節の大きさと 1 行 35〜45 字に揃える。
- スマホでは、設計書の 4.6 節のとおりに並べる（Task 10C の `Swipe`・`Gallery`。表は 1 行 1 枚のカードにして横スライド）。
- テスト: `pages.spec.ts` に、Task 10C の「レイアウト（トップ）」と同じ検査を、このタスクのページの分だけ足す（本文 16px 以上・導入文 45 字以下・ToneBlend の範囲に文字が無い・IndexList の番号が `aria-hidden`・スマホの横スライドの検査）。
- 前と後の画面の写しを、Desktop と Mobile で報告に並べる。

- [ ] **Step 0（2026-12-18 追加）: 写真（設計書 `2026-12-18-site-photos-design.md`・Task 10B の仕組み）**

場面のキー:
- `aboutHero`（会社概要のヒーロー。大阪の街の朝の光と事務所の窓辺。今の 4:3 の写真を置き換える。代表の写真は今のまま）
- `contactOnline`（無料相談）
- `blogIndex`（ブログ一覧）

手順:
- `scenes.json` と `prompts/<key>.md` を足す。
- 生成する（`--candidates 2`）。
- `2026-12-18-site-photos-list.md` にこのタスクの節を書き、ユーザーの承認で止まる。
- 承認の後、`--select` で WebP を書き、`BleedPhoto` で置く。
- このタスクで使わなくなった今の写真は、`photos.ts` と `assets/` から外す。
- 記事のアイキャッチ（Strapi）と、完了画面（3D の茶の間）には足さない。

テスト: `pages.spec.ts` に「写真」の検査を、Task 10B の Step 7 と同じ形で足す（ページごと）。

- [ ] **Step 1: テストを書く**

- `/blog/<slug>/` と `/contact/` では、冒頭が `size="band"` になる。1366×768 と 390×844 の最初の画面に、h1 と、本文の最初の段落（記事）または最初の入力欄（フォーム）が入ること。
  - **2026-12-21 に改めた（ユーザーの決定。D＋A＋E）:** 記事は「h1 と**要点の枠**（`ArticleSummary`。`data-article-summary`）」が入ること（Desktop・Mobile とも）。本番の題名（23〜33 字）では、390×844 で 6 本中 4 本の最初の段落が入らなかった（889〜992px。h1 が 4 行・パンくずの現在地が 2 行・12-10 の要点の枠が h1 と本文の間にある）。開発の dist の記事（検証用。17〜19 字）でしか確かめていなかった。合わせて、記事のパンくずの現在地を 1 行で「…」に省き（`Breadcrumb` の `truncate`。`04-accessibility-spec.md` の 1.4.4 の例外）、テストは冒頭が高くなりやすい記事（題名が最も長い・バッジ付きで題名が最も長い・要点が最も長い、の最大 3 本。`e2e/a11y/routes.ts` の `tallOpeningArticleRoutes`）をすべて測る。
  - **2026-12-22 に足した（ユーザーの決定）:** 初めての訪問（同意バナーが出ている）でも、h1 と要点の枠がバナーに隠れないこと。バナーの間は記事の帯を畳み、Mobile はバナーを詰め、Desktop の記事はカードを右下に置く（`docs/superpowers/specs/2026-12-21-consent-banner-first-screen-design.md`・`docs/superpowers/plans/2026-12-22-consent-banner-first-screen.md`）。
- 完了画面へは、送信のあとに `ClientRouter` の移動で入る。Cal.com の埋め込みが 1 つだけ表示されること。完了画面へ 2 回目に入ったときも、埋め込みが 1 つだけであること（二重に作らない）。
- 送信の成功・失敗の読み上げ（`SendStatusAnnouncer`）が、移動のあとも 1 回だけ読まれること。

- [ ] **Step 2〜4: 落ちることを確かめ、作り直し、通ることを確かめる**

Run: `pnpm build && pnpm a11y && pnpm e2e`
Expected: PASS

- [ ] **Step 5: ユーザーに見てもらい、差分を確かめる**

Run: `git status --short`

### Task 13B: トップ CHAPTER 06「輪の上を光が回る」（2026-12-20 追加）

設計: `docs/superpowers/specs/2026-12-20-loop-orbit-design.md`（2026-12-20 02:19 承認）。文言は今の `TOP.loop` だけ（新しい文は足さない。要るなら止まって承認を取る）。shadcn/ui・React Bits を優先する（ユーザーの指示）。

**Files:**
- Create:
  - `src/modules/motion/vendor/react-bits/CometDial/`（shadcn CLI で `@react-bits/CometDial-TS-TW`。ADR-28 の印）
  - Stepper の動きを使うなら `src/modules/motion/vendor/react-bits/Stepper/`（同じ手順）
  - `src/modules/editorial/components/LoopOrbit.astro`
  - `src/modules/editorial/client/loop-orbit.ts`
  - `src/modules/editorial/styles/loop.css`（書き直し）
  - `motion/index.ts` に入口を足す
  - 島が要るなら `src/modules/motion/islands/LoopOrbitIsland.tsx`
- Modify:
  - `src/pages/index.astro` の章 `loop`。TrimPath・IndexList を LoopOrbit に替え、約束の枠を shadcn `Card` に載せる。
  - `src/modules/editorial/index.ts`
  - `astro.config.mjs`（`optimizeDeps.include`。新しい依存を島で import したとき）
- Test:
  - `tests/modules/editorial/loop-orbit.test.ts`
  - `e2e/a11y/pages.spec.ts`
  - `e2e/a11y/motion-vivid.spec.ts`
  - `e2e/a11y/motion-calm.spec.ts`

**Interfaces:**
- Produces:
  - `LoopOrbit.astro` の props は `{ steps: readonly { title: string; body: string }[]; label: string; class?: string }`。
  - `loop-orbit.ts` は `export function stepAt(progress: number, count: number): number`。進み 0〜1 を 0〜count−1 の段に写す。1 は最後の段で、輪が閉じた形にする。
  - 同じ `loop-orbit.ts` に、`export function nodeAngle(index: number, count: number): number`（ラジアン。0 番が真上で、時計回り）。

- [ ] **Step 1: 失敗するテストを書く**
  - `loop-orbit.test.ts`
    - 正常系:
      - `stepAt(0,5)=0`、`stepAt(0.99,5)=4`、`stepAt(1,5)=4`。
      - `nodeAngle(0,5)=-π/2`。
      - `nodeAngle(1,5)` は `nodeAngle(0,5)+2π/5`。
    - 空入力: `stepAt(0.5,0)` は −1。
    - 異常系: `入力: progress が範囲外（-0.2・1.3）` のときは 0〜4 に丸める。
  - `pages.spec.ts`（「CHAPTER 06」の節）
    - 最初の HTML（JS 無し）に、輪の上の 5 つの名前と、`<ol>` の 5 つの説明がすべてある。
    - 輪の上の名前は `aria-hidden`。読み上げは `<ol>` の 1 回だけ。
    - axe の違反が 0。
    - 薄い段の文字のコントラストが 4.5:1 以上（`e2e/support/contrast.ts`）。
    - 390px で、輪と一覧が横にはみ出さない（Task 12 の見出しの右端の検査と同じ形）。
  - `motion-vivid.spec.ts`
    - 1366×768 で章までスクロールすると、章が留まる。
    - 進み 0.5 の位置で、`data-step` が 2 で、輪の上の 3 番目の名前と `<ol>` の 3 段目が灯る。
    - 最後まで進むと輪が閉じる（`data-closed`）。
    - スクロールを止めると、光の位置が止まる（時間では進まない）。
  - `motion-calm.spec.ts`
    - 動きを減らす設定では、章を留めない。
    - 5 つの名前がすべて灯り、rAF が回らない。
- [ ] **Step 2: 落ちることを確かめる。** `pnpm test tests/modules/editorial/loop-orbit.test.ts`。続けて build と、上の spec を Desktop で流す。Expected: FAIL
- [ ] **Step 3: 作る**
  - 設計書の「決まったこと」のとおりに作る。
  - 留めるのは幅 80rem 以上だけ。スマホは各段の `view()` で光を進める。
  - 進み具合はスクロールの位置で決める（scrub）。GSAP の ScrollTrigger は、章を組むときだけ登録する。
  - CLS 0。最初の HTML の大きさのまま動かす。
- [ ] **Step 4: 通ることを確かめる（1 回）**
  - `pnpm test`
  - build
  - `pnpm a11y` を pages・motion-vivid・motion-calm に絞り、全 project で流す。
  - Lighthouse `/` ×3（SEO 1.0・CLS 0）
  - 前と後の写しを Desktop と Mobile で撮る。動いている途中の画面も入れる。
- [ ] **Step 5: 差分を確かめる。** `git status --short`

### Task 14: 404・方針・サイトマップ（`day`）と規約 2 本（静か）

**shadcn/ui（2026-12-18 追加。レイアウトの設計書 4.8 節）:** `accessibility.astro` と `legal/LegalTable` の生の `<table>` を `Table` に替える（スマホの形は 4.6 節）。`LegalToc` は `<details>` のまま、見た目を `Accordion` のトークンにそろえる。

**Files:**
- Modify: `src/pages/404.astro`、`src/pages/accessibility.astro`、`src/pages/sitemap.astro`、`src/pages/legal/privacy.astro`・`tokushoho.astro`
- Test: `e2e/a11y/pages.spec.ts`、`e2e/flows/walk.spec.ts`（足す）

- [ ] **Step 0b（2026-12-18 追加）: 誌面のような組み方（設計書 `2026-12-18-editorial-layout-design.md` 4.5 節・Task 10C の部品）**

- 文字の大きさ（4.2 節）と 12 列の格子だけを揃える（静かなページ）。部品は増やさない。
- スマホでは、設計書の 4.6 節のとおりに並べる（Task 10C の `Swipe`・`Gallery`。表は 1 行 1 枚のカードにして横スライド）。
- テスト: `pages.spec.ts` に、Task 10C の「レイアウト（トップ）」と同じ検査を、このタスクのページの分だけ足す（本文 16px 以上・導入文 45 字以下・ToneBlend の範囲に文字が無い・IndexList の番号が `aria-hidden`・スマホの横スライドの検査）。
- 前と後の画面の写しを、Desktop と Mobile で報告に並べる。

- [ ] **Step 1: テストを書く**

- 404 の冒頭は `AtelierPlace place="notFound"`。404 の見出しの飾り（FuzzyText など）は `aria-hidden` で、h1 の文が別にある。
- 規約 2 本は `motionZone="quiet"`。中身に動く要素が無い（`[data-autoplay]`・`[data-pin]` が 0）。規約への出入りで歩かない（`__atelierDebug.place()` が変わらない）。
- サイトマップの一覧に `/cases/` がある。

- [ ] **Step 2〜4: 落ちることを確かめ、作り直し、通ることを確かめる**

Run: `pnpm build && pnpm a11y && pnpm e2e`
Expected: PASS

- [ ] **Step 5: ユーザーに見てもらい、差分を確かめる**

Run: `git status --short`

---

## 第 7 段階: 仕上げ

### Task 15: 文書の更新

**Files:**
- Modify:
  - `docs/RequirementDefinition/AA/05-application-decisions.md`（ADR-34 を足す）
  - `frontend/verdant-virgo/AGENTS.md`
  - `docs/BasicDesign/DesignSpec/website/05-motion-spec.md`
  - `docs/BasicDesign/DesignSpec/website/04-accessibility-spec.md`
  - `docs/BasicDesign/DesignSpec/website/01-content-spec.md` §1.2
  - `docs/proposals/brand-guideline-web-motion-exception.md`

- [ ] **Step 1: 書く**

設計書 §12 の表のとおりに書く。

レイアウト（2026-12-18 追加。設計書 `2026-12-18-editorial-layout-design.md`）:
- ADR-34 に、誌面のような組み方（12 列・カードを減らす・ToneBlend・KeyFigure）と、その理由を足す。
- `01-content-spec.md` のレイアウトの記述を、`editorial` の部品に合わせる。
- `src/modules/editorial/README.md` に、部品の使い分けを書く。

写真（2026-12-18 追加。設計書 `2026-12-18-site-photos-design.md` 9 節）:
- `~/ComeGin/comegin/documents/ブランドガイドライン.md` に、節「写真」を足す（5 節の決まり）。
- `01-content-spec.md` の写真の記述を、`photos.ts` と写真の一覧に合わせる。
- `src/modules/media/README.md` に、生成と選択の手順を書く。
- どこからも使われていない写真が `assets/` に残っていないことを確かめる。

ADR-34 に入れること:
- 物語の構成。
- `ClientRouter` への移行（理由: 3D を残したまま歩くため）。
- 区分を「物語（全ページ）／静か（規約・ポリシー）」の 2 つに改めたこと。
- ページビューを履歴の変更に任せる方針。

ブランドの文案で改めること:
- 例外の範囲を「トップとサービス」から「規約・ポリシーを除く全ページ」に広げる。
- 夜の段階の章の地（navy のランプ）を、§9.5 のファーストビューの例外と同じ扱いで書き足す。
- 「反映の前に決めてほしいこと」の 1（透明度）は、Task 9 の部品の取り込みで実際に使ったかどうかを書き添える。

- [ ] **Step 2: 古い記述が残っていないか確かめる**

Run: `rg -n "data-motion-zone=\"(vivid|calm|none)\"|motionZone=\"(vivid|calm|none)\"|pageswap|pagereveal|@view-transition" frontend/verdant-virgo/src docs/BasicDesign frontend/verdant-virgo/AGENTS.md`
Expected: 一致なし（変更の履歴として書いた行を除く）

- [ ] **Step 3: 差分を確かめる**

Run: `git status --short`

### Task 16: 試験と実機での確認

- [ ] **Step 1: 自動の試験を順に走らせる（重ねない）**

Run: `pnpm test` → `pnpm build && pnpm a11y` → `pnpm e2e` → `pnpm lh`
Expected:
- 単体テストはすべて PASS。
- a11y の違反は 0。
- e2e はすべて PASS。
- Lighthouse は、全計測ページで SEO 1.0、accessibility と best-practices が 0.9 以上。performance は warn でよい（ADR-29）。

`pnpm lh` の performance が大きくぶれるときは、`benchmarkIndex` を先に見る（開発機の負荷で 0.3 以上ぶれる）。

- [ ] **Step 2: 実機の確認の手順書を作り、ユーザーに渡す**

`docs/superpowers/plans/2026-12-16-story-scroll-redesign-manual-check.md` に、ユーザーが行う確認を表にする。
- NVDA: 移ったあとのフォーカス、ページ名の読み上げ、章の見出しが 1 回だけ読まれること。
- iPhone（WebKit）: 歩く移動・pin・band。
- Firefox: `ClientRouter` の移動で歩けること。
- ページビューの回数（Task 5 の Step 5 と同じ方法）。

- [ ] **Step 3: 終わりの条件（設計書 §15）を 1 つずつ確かめ、結果を報告する**

確かめられなかった項目は、その旨と理由を書く。`git status --short` の一覧を添え、本番への配信はユーザーが行うことを伝える。
