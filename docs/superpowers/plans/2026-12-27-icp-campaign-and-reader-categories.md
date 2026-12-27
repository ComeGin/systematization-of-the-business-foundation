# ③ 下書きを ICP にも向け、ブログのカテゴリを読者で分ける 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** キャンペーン（`email_campaign`）の読み手を ICP（`midsize_owner`）と福祉（`welfare_partner`）の 2 つにして周ごとに 2：1 で回し、ブログのカテゴリを読者の 3 つに改めて付ける担当を決め、記事に初回の公開日を持たせる。

**Architecture:** エージェント定義（`.claude/agents/`）と定期実行（`ops/schedules/`）は Markdown・YAML の書き換えだけ。公開サイトは、カテゴリを読者の軸にし、CTA の検索意図を企画（`content-plan`）→ キーワード（`intent_code`）からビルド時に引く。Strapi は記事に `first_published_at` を足し、ドキュメントサービスのミドルウェアが公開のときに空なら埋める。旧カテゴリの URL は CloudFront の関数で 301。

**Tech Stack:** Strapi 5.53（`strapi.documents.use`）、Astro 5（`getStaticPaths`・`@astrojs/sitemap`）、CloudFront Functions（`cloudfront-js-2.0`）、Node の setup モジュール（`setup/lib/core.mjs` の契約）

**Spec:** `docs/superpowers/specs/2026-12-27-icp-campaign-and-reader-categories-design.md`

## Global Constraints

- リポジトリの規則（`.claude/rules/`）: **git の書き込み（commit・push・checkout -b など）をしない。** 各タスクの最後は `git diff --stat` で差分を確かめるまで。コミットは人。
- **ビルド（`pnpm build`・`sam build`・`node onprem/build.mjs`）とデプロイ（`node cloud/deploy.mjs`・配信）を実行しない。** 型の確かめ（`tsc --noEmit`・`astro check`）はよい。
- **単体テスト・結合テスト・E2E は、ユーザーの指示があるときだけ書く・動かす。** 各タスクの「テスト」の段は、指示が出たときに書く内容を決めてあるだけ。指示が無ければ飛ばし、Task 10 にまとめて残す。
- 文書・コメント・エラー文は日本語。
- 本番の Strapi への書き込み（カテゴリの書き換え・既存の 10 本の付け直し）は、**書く前にユーザーに表を見せて確かめる**（Task 11）。
- 記事・キーワード・キャンペーンに「大阪」「大阪府」を書かない。
- カテゴリ（slug・名前・結ぶ読者。並びもこの順）:
  - `management`「経営と業務改善」← `midsize_owner`・`small_owner`
  - `welfare`「福祉・介護の事業所」← `welfare_partner`
  - `practice`「現場の仕組みとツール」← `field_staff`
- 検索意図の対応: `intent_code` の `latent`→`latent`、`semi_explicit`→`semi`、`explicit`→`explicit`。結ばれた企画・キーワードが無い、`intent_code` が空なら `latent`。
- キャンペーンの配分: ICP 2：福祉 1。数えるのは `approval.state` が `approved` 以降の `email_campaign` の E-13 だけ（`draft`・`review`・差し戻し・却下は数えない）。
- 公開日: `first_published_at ?? publishedAt`。`dateModified`・更新日は `updatedAt` のまま。

## Review Focus

1. **`first_published_at` が null の公開記事**（足した直後の全記事・付け直し前の記事）— `publishedAt` に落ちて、表示・並び・JSON-LD が今と同じになる。→ Task 2 のテスト `first_published_at が無ければ publishedAt を使う`。
2. **企画の側の欠け**（`article` が null の企画、`keyword` が null、`intent_code` が null、企画が 100 件を超える）— ビルドは止まらず `latent`。全ページを取り切る。→ Task 2 のテスト `企画の intent の表`。
3. **タブに無い slug のカテゴリ**（切り替えの途中で旧 slug が残る、人が別名で作る）— 警告だけでビルドは通り、「すべて」には出て、カテゴリのページは作らない。→ Task 2 のテスト `タブに無い slug は警告してカテゴリ無しとして数える`。
4. **旧カテゴリの URL の形**（スラッシュ無し・`/page/2/`・クエリ付き・大文字の混じり）— 1 回の 301 で `/blog/` に行き、新しいカテゴリの URL と `/blog/category/` 以外は今の振る舞いのまま。→ Task 4 の確かめ。
5. **公開の経路の違い**（管理画面の Publish・`update` の `status: 'published'`・公開し直し・`discardDraft`）— どれで公開しても、空のときだけ埋まり、埋まっていれば変わらない。`discardDraft` は触らない。→ Task 1 のテスト。

---

### Task 1: Strapi の記事に初回の公開日を足す

**Files:**
- Modify: `backend/strapi-system/src/api/article/content-types/article/schema.json`
- Modify: `backend/strapi-system/src/index.ts`（`register` の `strapi.documents.use` の並び）
- Modify: `backend/strapi-system/types/generated/contentTypes.d.ts`（`ApiArticleArticle` の attributes に 1 行。Strapi の生成物と同じ形）
- Create: `onprem/strapi/check-article-first-published.mjs`（`check-article-video.mjs` と同じ形）
- Modify: `onprem/README.md`（「keyword に読者の項目 audience を足したとき」の並びに「記事に `first_published_at` を足したとき」を足す）
- Test（指示があれば）: `backend/strapi-system/tests/index.test.ts`

**Interfaces:**
- Produces: 記事の属性 `first_published_at`（`type: "datetime"`、任意）。REST の応答の記事に `first_published_at: string | null` が出る（Task 2 が読む）。
- Produces: `fillFirstPublishedAt(strapi, params): Promise<void>` を `src/index.ts` の中に置く（export しない）。

- [ ] **Step 1: スキーマに足す**

`attributes` の `slug` の後に `"first_published_at": { "type": "datetime" }`。`required` は付けない。

- [ ] **Step 2: ミドルウェアを足す**

`register` で、今の `strapi.documents.use`（PostHog）より**前に**、もう 1 つ `strapi.documents.use` を登録する。`context.uid === 'api::article.article'` で、次のどちらかのときだけ `fillFirstPublishedAt` を呼んでから `next()` する。
- `context.action === 'publish'`
- `context.action === 'update'` で `context.params.status === 'published'`

`fillFirstPublishedAt` の中身:
1. `strapi.documents(ARTICLE_UID).findOne({ documentId, status: 'draft', fields: ['first_published_at'] })` で下書きを読む。
2. 公開版も読む（`status: 'published'`）。
3. どちらかに値があれば何もしない。
4. どちらにも無ければ、下書きに `new Date().toISOString()` を書く。書き込みは `strapi.db.query(ARTICLE_UID).update`（下書きの行の `id`）で行い、ドキュメントサービスを通さない（ミドルウェアの入れ子と `updatedAt` の更新を避ける）。

`update` で公開するときは、`context.params.data.first_published_at` に入れるだけでよい（同じ判定で、空のときだけ）。コメントに理由を書く。値が既にあるときは、渡された `data.first_published_at` も消さない（Task 11 の付け直しで今の `publishedAt` を写すため）。

- [ ] **Step 3: 型を足す**

`contentTypes.d.ts` の `ApiArticleArticle` の `attributes` に `first_published_at: Schema.Attribute.DateTime;`（同じファイルのほかの datetime と同じ書き方）。

- [ ] **Step 4: 確かめのスクリプトを足す**

`onprem/strapi/check-article-first-published.mjs` を作る。`check-article-video.mjs` を写して、探す項目を `first_published_at` に替える。`create_article`・`update_article` の入力の定義に `first_published_at` があるかを見る。終了コードと使い方の書き方は写し元と同じにする。

- [ ] **Step 5: onprem/README.md に手順を足す**

audience と同じ 3 段で書く。
1. `node onprem/build.mjs strapi` → `sudo systemctl restart comegin-strapi`
2. 管理画面で記事に「first_published_at」が出ることを見る
3. このスクリプトで ✓ を見る。✗ なら、MCP のトークンの Article の Create・Read・Update に `first_published_at` を足す

あわせて、Content API の読み取りトークン 2 つ（`SITE_STRAPI_API_TOKEN`・`CONTROL_STRAPI_READ_TOKEN`）に Content-plan と Keyword の `find` を足すことも書く。この 2 つは項目ごとの許可が無いので、項目は足さなくてよい。

- [ ] **Step 6: 型を確かめる**

Run: `cd backend/strapi-system && pnpm exec tsc --noEmit -p .`
Expected: エラー 0

- [ ] **Step 7: テスト（指示があれば）**

`tests/index.test.ts` に `describe('first_published_at')` を足す。`strapi.documents` と `strapi.db.query` はモックにする。
- `publish で下書きも公開版も空なら、下書きに今の時刻を書く`
- `publish で公開版に値があれば書かない`
- `update（status: 'published'）で空なら data に入れる`
- `update（status: 'published'）で data.first_published_at が渡されていれば変えない`
- `discardDraft・update（status 無し）では呼ばない`
- `記事以外の uid では呼ばない`

- [ ] **Step 8: 差分を確かめる**

Run: `git diff --stat -- backend/strapi-system onprem`

---

### Task 2: 公開サイトの記事の取得（カテゴリ・検索意図・公開日）

**Files:**
- Modify: `frontend/verdant-virgo/src/modules/blog/lib/categories.ts`
- Modify: `frontend/verdant-virgo/src/modules/blog/lib/types.ts`
- Modify: `frontend/verdant-virgo/src/modules/blog/lib/articles.ts`
- Modify: `frontend/verdant-virgo/src/modules/blog/lib/strapi.ts`（`strapiGet` の任意の第 2 引数）
- Create: `frontend/verdant-virgo/src/modules/blog/lib/intents.ts`
- Modify: `frontend/verdant-virgo/src/modules/blog/index.ts`
- Test（指示があれば）: `frontend/verdant-virgo/tests/modules/blog/`

**Interfaces:**
- Consumes: Task 1 の `first_published_at`。
- Produces（`@/modules/blog` から export）:
  - `BLOG_CATEGORIES: readonly { slug: 'management' | 'welfare' | 'practice'; label: string; audiences: readonly Audience[] }[]`
  - `type Audience = 'midsize_owner' | 'small_owner' | 'field_staff' | 'welfare_partner'`
  - `getVisibleCategories(): Promise<typeof BLOG_CATEGORIES[number][]>`（公開記事が 1 本以上あるカテゴリだけ。`BLOG_CATEGORIES` の並び）
  - `getArticleIntent(article: Article): Promise<SearchIntent>`（**非同期になる**。呼び出し側は `await`）
  - `Article.publishedAt` は表示用の公開日（`first_published_at ?? publishedAt`）。Strapi の `publishedAt` は `Article.lastPublishedAt` に移す（今は使い道が無くても、`published-article-check` との突き合わせで迷わないよう残す）
- 内部（`intents.ts`）: `fetchIntentByArticle(): Promise<Map<string, SearchIntent>>`（記事の documentId → 検索意図。1 回のビルドで 1 度だけ取る。`getAllArticles` と同じキャッシュの仕方）

- [ ] **Step 1: categories.ts を読者の 3 つにする**

上の Global Constraints の表のとおり。`intent` を外す。冒頭のコメントを「読者の 3 分類（2026-12-27。ADR-38）。検索意図は企画から（intents.ts）」に直す。`findBlogCategory` は残す。

- [ ] **Step 2: intents.ts を作る**

`strapiGet` で次を読み、全ページを取り切る（`pageCount` まで）。
```
content-plans?status=published&pagination[pageSize]=100
  &fields[0]=documentId&fields[1]=updatedAt
  &populate[article][fields][0]=documentId
  &populate[keyword][fields][0]=intent_code
```
- 記事の documentId ごとに `intent_code` を対応表で写す。
- 1 つの記事に企画が 2 つ以上あれば、`updatedAt` の新しい方を使い、`console.warn` を出す。
- 401・403 のときの文を変える。`lib/strapi.ts` の `strapiGet` に任意の第 2 引数 `options?: { permissionHint?: string }` を足し、401・403 の `StrapiBuildError` の文の「article・category の find / findOne」をこの文に差し替える（無ければ今の文のまま）。`intents.ts` は `permissionHint: 'content-plan と keyword の find（onprem/README.md）'` を渡す。

- [ ] **Step 3: articles.ts を直す**

- `QUERY` に `fields` の指定は無いので、`first_published_at` はそのまま返る。`sort[0]=publishedAt:desc` は残し、取得の後に `publishedAt`（表示用）の新しい順に並べ直す。同じ値なら Strapi の順を保つ。
- `normalizeArticle`: `publishedAt: item.first_published_at ?? item.publishedAt`、`lastPublishedAt: item.publishedAt`。
- `getArticleIntent`: `(await fetchIntentByArticle()).get(article.documentId) ?? 'latent'`。
- 「タブに無いカテゴリ」の警告文の末尾を「カテゴリのページには出しません（すべての記事の一覧には出ます）。」に直す。
- `getVisibleCategories` を足す。

- [ ] **Step 4: 型を足す**

- `types.ts`: `Article` に `lastPublishedAt: string`。
- 生の応答の型に `first_published_at?: string | null`。

- [ ] **Step 5: index.ts の export を直す**

`getVisibleCategories`・`type Audience` を足す。

- [ ] **Step 6: 型を確かめる**

Run: `cd frontend/verdant-virgo && pnpm exec astro check`
Expected: エラーは Task 3 で直すページ（`getArticleIntent` を await していない所・`.intent` を読む所）だけ。

- [ ] **Step 7: テスト（指示があれば）**

`strapiGet` はモックにする。
- `first_published_at が無ければ publishedAt を使う`
- `first_published_at があれば表示の日付と並びに使う`（2 本で順が入れ替わる例）
- `企画の intent の表`: semi_explicit→semi／explicit→explicit／keyword が null→latent／article が null の企画は無視／2 ページ目まで取り切る
- `企画の取得が 403 ならビルドを止める`（例外の文に content-plan が入る）
- `タブに無い slug は警告してカテゴリ無しとして数える`（`getVisibleCategories` に出ない）
- `記事 0 本のカテゴリは getVisibleCategories に出ない`

- [ ] **Step 8: 差分を確かめる**

Run: `git diff --stat -- frontend/verdant-virgo/src/modules/blog`

---

### Task 3: 公開サイトのページ（タブ・カテゴリのページ・サイトマップ・サービス詳細・記事）

**Files:**
- Modify: `frontend/verdant-virgo/src/pages/blog/category/[category]/index.astro`
- Modify: `frontend/verdant-virgo/src/pages/blog/category/[category]/page/[page].astro`
- Modify: `frontend/verdant-virgo/src/pages/blog/_BlogListing.astro`
- Modify: `frontend/verdant-virgo/src/pages/blog/[slug].astro`
- Modify: `frontend/verdant-virgo/src/pages/sitemap.astro`、`frontend/verdant-virgo/src/modules/site-content/sitemap.ts`
- Modify: `frontend/verdant-virgo/src/pages/services/[slug].astro`、`frontend/verdant-virgo/src/modules/site-content/services.ts`
- Modify: `frontend/verdant-virgo/src/modules/page-transition/README.md`（例の「課題を知る」を新しい名前に）

**Interfaces:**
- Consumes: Task 2 の `getVisibleCategories`・`getArticleIntent`（async）・`BLOG_CATEGORIES`。

- [ ] **Step 1: カテゴリのページは記事のあるものだけ作る**

2 つの `getStaticPaths` を `BLOG_CATEGORIES` から `await getVisibleCategories()` に替える。`@astrojs/sitemap` は作ったページだけを載せるので、`astro.config.mjs` は変えない。

- [ ] **Step 2: タブ**

`_BlogListing.astro` のタブを `await getVisibleCategories()` から作る。`categoryLabel` は `BLOG_CATEGORIES` から引いたまま。

- [ ] **Step 3: HTML のサイトマップ**

`site-content/sitemap.ts` のブログの節を、カテゴリの一覧を引数で受ける形にする（例 `sitemapSections(categories)`。今の export の名前に合わせる）。`sitemap.astro` で `await getVisibleCategories()` を渡す。

- [ ] **Step 4: サービス詳細の関連記事のカード**

- `services.ts` の `related.cardIntents` を `cardCategories: ['management', 'welfare', 'practice']`（型は `BlogCategorySlug[]`）に替える。
- 型の注釈とコメントを「Badge の語は読者のカテゴリの label」に直す。
- `[slug].astro` の `categoryLabel` は slug から `findBlogCategory` で引き、無ければ例外にする（今と同じ）。

- [ ] **Step 5: 記事のページ**

`const explicit = (await getArticleIntent(article)) === 'explicit'`。日付の行（`publishedAt`・`datePublished`・`uploadDate`・`articleTimes.published`）は Task 2 で表示用の値になっているので、変えない。

- [ ] **Step 6: 型を確かめる**

Run: `cd frontend/verdant-virgo && pnpm exec astro check`
Expected: エラー 0

- [ ] **Step 7: 旧 slug と古い名前が残っていないかを確かめる**

Run: `rg -n "know-the-issues|compare-methods|consider-adoption|課題を知る|手法を比べる|導入を検討する|cardIntents" frontend/verdant-virgo/src`
Expected: 0 件

- [ ] **Step 8: 差分を確かめる**

Run: `git diff --stat -- frontend/verdant-virgo/src`

---

### Task 4: 旧カテゴリの URL を CloudFront で 301

**Files:**
- Modify: `cloud/stacks/cdn.yaml`（`RewriteIndexFunction` の `FunctionCode` と上のコメント）
- Modify: `cloud/README.md`（4.14 の付近に、旧カテゴリの URL の転送と、`node cloud/deploy.mjs` が要ることを書く）

- [ ] **Step 1: 関数の先頭で旧 URL を寄せる**

`handler` の最初に置く。
```js
var legacy = /^\/blog\/category\/(know-the-issues|compare-methods|consider-adoption)(\/.*)?$/i;
```
- 当たれば `statusCode: 301`、`location: '/blog/'`（クエリは付けない）、`cache-control: public, max-age=3600` を返す。
- 当たらなければ今の処理に進む。
- コメントに 2026-12-27・ADR-38・「読者の軸に対応する新しいカテゴリが無いので一覧へ寄せる」を書く。

- [ ] **Step 2: 関数の振る舞いを手で確かめる**

`cloud/` に関数のテストの仕組みがあればそれで、無ければ使い捨てのスクリプト（scratchpad）で確かめる。スクリプトは関数の本文を取り出して `handler` を呼ぶ。期待する結果:

| 入力 | 結果 |
|---|---|
| `/blog/category/know-the-issues/` | 301 `/blog/` |
| `/blog/category/compare-methods` | 301 `/blog/`（スラッシュの 301 を経ない） |
| `/blog/category/consider-adoption/page/2/?a=1` | 301 `/blog/` |
| `/blog/category/Know-The-Issues/` | 301 `/blog/` |
| `/blog/category/management/` | `index.html` を補う（今のまま） |
| `/services` | 301 `/services/`（今のまま） |

- [ ] **Step 3: lint**

Run: `cfn-lint cloud/stacks/cdn.yaml`（入っていれば。無ければ飛ばしてその旨を記録）
Expected: 新しい警告 0

- [ ] **Step 4: 差分を確かめる**

Run: `git diff --stat -- cloud`

---

### Task 5: setup の確かめ（トークンの権限と項目）

**Files:**
- Modify: `frontend/verdant-virgo/setup/index.mjs`（`prodStrapiNote`）
- Modify: `frontend/next-js/setup/prod/index.mjs`（`check(ctx)` の `strapi-tokens` の項目）
- Modify: `frontend/next-js/setup/prod/fix-guides.mjs` か同じ置き場の直し方（`strapi-tokens` の文。在り処は `rg -n "strapi-tokens" frontend/next-js/setup setup/lib` で決める）
- Modify: `setup/00-setup-overview.md`（167 行・268 行・315 行）

- [ ] **Step 1: 公開サイトのビルドのトークン**

`prodStrapiNote` で、今の記事の確かめが通った後に 2 つ足す。
1. `GET {STRAPI_URL}/api/content-plans?pagination[pageSize]=1` が 200 であること。401・403 なら `ok: false`、文は「SITE_STRAPI_API_TOKEN に content-plan と keyword の find が無い（ビルドは止まる。onprem/README.md）」。
2. 記事の 1 件目の応答に `first_published_at` のキーがあること（値は null でもよい）。無ければ `ok: false`、文は「本番の Strapi が first_published_at を足す前の版（onprem/README.md の手順でビルドし直す）」。

- [ ] **Step 2: 監視アプリの読み取りトークン**

`check(ctx)` で、`CONTROL_STRAPI_READ_TOKEN` と URL があるときだけ、同じ `content-plans` の GET を行う。
- 401・403 なら、`strapi-tokens` の項目を `action` にし、文は「CONTROL_STRAPI_READ_TOKEN に content-plan と keyword の find が無い（夜の published-article-check のビルドが止まる）」。
- 届かない（オンプレの Strapi が止まっている）ときは `unknown` で止めない。

- [ ] **Step 3: 手順書**

`setup/00-setup-overview.md` の 3 か所を直す。
- 167 行・315 行: トークンの権限に「content-plan・keyword の find」を足す。
- 268 行: カテゴリ 3 つを `management`・`welfare`・`practice`（名前つき）に替える。

- [ ] **Step 4: 構文を確かめる**

Run: `node --check frontend/verdant-virgo/setup/index.mjs && node --check frontend/next-js/setup/prod/index.mjs`
Expected: 出力なし

- [ ] **Step 5: 差分を確かめる**

Run: `git diff --stat -- frontend/verdant-virgo/setup frontend/next-js/setup setup`

---

### Task 6: proposal-writer に ICP のキャンペーンと配分を足す

**Files:**
- Modify: `.claude/agents/proposal-writer.md`（`description`、`email_campaign` の条件〈今の 124〜130 行〉）

- [ ] **Step 1: 読み手の条件を 2 つにする**

「読み手が障害福祉・介護…」の箇条を、次の 2 つのどちらか 1 つに替える。福祉の文言は今のまま残す。
- ICP: `midsize_owner`。従業員 21〜100 人の会社の経営者で、DX の専任の部署が無く、自分で進める意思がある人の課題。
- 福祉: `welfare_partner`。今の文言のまま。

`small_owner`・`field_staff` では起票しないことを明記する。

- [ ] **Step 2: 読者の行を足す**

`change.description` は YAML の `|-` で書き、先頭の行を `読者: midsize_owner` か `読者: welfare_partner` にする。テンプレートを使っていれば、`docs/proposals/_template.md` の `change.description` の例も同じ形にする。

- [ ] **Step 3: 配分の決め方を足す**

spec の 6.1 の文をそのまま写す。次の 4 点が入っていること。
- `approved` 以降だけを数える。
- 直近 2 件が両方 ICP なら福祉、それ以外は ICP。
- 選んだ読者の根拠が無ければもう一方で起票し、「背景」にその旨を書く。
- `読者:` の行が無い PRP-2026-0007 は福祉として数える。

ICP の根拠の例（`market` の `midsize_owner` の語・GA4・GSC）も書く。

- [ ] **Step 4: description（frontmatter）**

キャンペーンの読み手を限っている語句があれば、2 つの読み手に直す。

- [ ] **Step 5: 差分を確かめる**

Run: `git diff -- .claude/agents/proposal-writer.md | head -80`

---

### Task 7: campaign-planner と cycle-campaign を 2 つの読み手にする

**Files:**
- Modify: `.claude/agents/campaign-planner.md`（frontmatter の `description`・`tools`、冒頭〈3・13・21〜25 行〉、GTM〈40 行〉、記事の作成〈102 行・110 行〉）
- Modify: `ops/schedules/cycle-campaign.yaml`（`description`・`overview`・`prompt` の読み手の文）

**Interfaces:**
- Consumes: Task 6 の E-13 の `読者:` の行。カテゴリの slug（Global Constraints）。

- [ ] **Step 1: 読み手を E-13 から決める**

冒頭に手順を足す。E-13 の `change.description` の先頭の行の `読者:` で読み手を決める。無い・値が `midsize_owner`・`welfare_partner` 以外なら、何も作らずに `SUMMARY:` に理由を書いて終える。

- [ ] **Step 2: 読者ごとの表**

spec の 6.2 の表を入れる。福祉の行は今の決まりのまま、ICP の行を足す。共通の決まりは変えない旨も書く。

- [ ] **Step 3: カテゴリと公開日**

- `tools` に `mcp__strapi-prod__list_category` を足す。
- 102 行の「`author` `category` `cover` 設定しない」を、「`author`・`cover`・`first_published_at` は設定しない。`category` は読者の表の slug を `list_category` で引いて documentId を渡す。見つからなければ付けずに作り、`SUMMARY:` に書く」に直す。

- [ ] **Step 4: 次の一歩**

40 行と 110 行の「`/services/partnership/`」を、読者ごとの表の「次の一歩」を参照する形に直す。

- [ ] **Step 5: cycle-campaign.yaml**

「読み手は介護・障がい福祉を運営している法人・事業所」を、「読み手は E-13 の `読者:` の行の読者（ICP の経営者か、福祉の事業所の経営・管理側）」に直す。3 か所とも直す。

- [ ] **Step 6: YAML とフックを確かめる**

Run: `cd backend/control-plane && pnpm exec tsx -e "Promise.all([import('./src/definitions/schedules.ts').then(m=>m.loadSchedules('../..')), import('./src/definitions/agent-def.ts').then(m=>Promise.all(['campaign-planner','content-writer','quality-checker','proposal-writer'].map(n=>m.loadAgentDefinition('../..',n))))]).then(([s,d])=>console.log('ok', d.map(x=>x.tools.length)))"`
Expected: `ok` と 4 つの数（例外が出ない）。読み込みの結果に `cycle-campaign` の誤りが出ないこと。あわせて `rg -n "list_category" backend/control-plane/src/runner/hooks.ts` が 0 件（フックは `list_*` を止めない）。

- [ ] **Step 7: 差分を確かめる**

Run: `git diff --stat -- .claude/agents/campaign-planner.md ops/schedules/cycle-campaign.yaml`

---

### Task 8: content-writer がカテゴリを付け、quality-checker が付け忘れを数える

**Files:**
- Modify: `.claude/agents/content-writer.md`（`tools`、手順 3、95 行）
- Modify: `.claude/agents/quality-checker.md`（項目の表・指標の表）
- Modify: `docs/RequirementDefinition/DA/02-metrics-and-kpi.md`（`QC-a11y-serious` の行の近くに 1 行）

- [ ] **Step 1: content-writer**

- `tools` に `mcp__strapi-prod__list_category` を足す。
- 手順 3（記事の作成）に「`category` を必ず付ける」を足す。決め方は次の順。
  1. 結ばれたキーワードの `audience` から Global Constraints の表で決める。
  2. `audience` が空なら、企画の `outline` と語句が誰に向けて書かれているかで決める（経営者向けの費用・外注・業務の見える化 → `management`、ツールの手順・自社の仕組み → `practice`、介護・福祉の事業者の業務 → `welfare`）。
  3. 迷ったら `management`。
- 「2026-12-27 時点で採用済みのキーワードはすべて `audience` が空」と注記する。
- 95 行を「`author`・`cover`・`first_published_at` は設定しない」に直す。
- E-13 モード（書き直し）は、カテゴリが無いときだけ付ける。

- [ ] **Step 2: quality-checker**

項目の表に 7 を足す。
- 項目: 「カテゴリの付け忘れ」
- 入力: `list_article`（`status` が draft と published の両方）
- 判定: `category` が null の記事を数える

指標の表に `QC-article-no-category`（7 のカテゴリが無い記事の数）を足す。本文に、その記事の `documentId`・`slug` の一覧を書く。項目 1〜5 と同じ `E-12` に入れる（項目 6 のように分けない）。

- [ ] **Step 3: DA-02**

`QC-article-no-category` の行を足す（意味・出どころ `agent/quality-checker`・配線の状態は `未配線`）。

- [ ] **Step 4: 差分を確かめる**

Run: Task 7 の Step 6 と同じコマンド（content-writer・quality-checker の定義が読めること）と `git diff --stat -- .claude/agents/content-writer.md .claude/agents/quality-checker.md docs/RequirementDefinition/DA`

---

### Task 9: 仕様書・手順書・ADR

**Files:**
- Modify: `docs/BasicDesign/DesignSpec/website/01-content-spec.md`（§4.7 の 7-4、§4.8 の CTA の表の列、10 節の C6、記事の公開日）
- Modify: `docs/BasicDesign/DesignSpec/website/03-handoff.md`（636・693〜694・717 行の付近）
- Modify: `setup/10-article-publishing.md`（90 行）
- Modify: `cloud/README.md`（1336 行）
- Modify: `docs/RequirementDefinition/AA/05-application-decisions.md`（ADR-38 の本文と一覧の行、ADR-37 に「読み手は ADR-38 で ICP にも広げた」）

- [ ] **Step 1: 01-content-spec**

- 7-4 のタブを読者の 3 つにする。並びは「すべて」→経営と業務改善→福祉・介護の事業所→現場の仕組みとツール。記事 0 本のカテゴリは出さないことも書く。
- §4.8 の列「カテゴリ（7-4）」を「検索意図（キーワードの `intent_code`。企画から引く）」にする。
- C6 に 2026-12-27 の改めを書く。
- 記事の公開日を `first_published_at ?? publishedAt` にしたことを書く。

- [ ] **Step 2: 03-handoff・setup/10・cloud/README**

旧 slug と名前を新しいものに替える。`setup/10-article-publishing.md` の 90 行は、人が記事を作るときのカテゴリの決め方（読者の表）にする。

- [ ] **Step 3: ADR-38**

spec の 2 節の決定を、ADR-37 と同じ書式（本文の節＋一覧の行）で書く。次の 4 つを入れる。
- キャンペーンの読み手（ICP・福祉）と配分
- カテゴリを読者の軸にしたこと
- 検索意図は企画から引くこと
- 初回の公開日

状態は `決定済み（2026-12-27。ユーザーの決定と計画の判断）`。見直す条件は「福祉の記事が 0 本のまま 3 か月続く・タブの記事の偏りで一覧が使いにくくなる」。

- [ ] **Step 4: 残りを探す**

Run: `rg -n "know-the-issues|compare-methods|consider-adoption|課題を知る|手法を比べる|導入を検討する" -g '!docs/superpowers/**' -g '!**/node_modules/**' -g '!frontend/verdant-virgo/e2e/**'`
Expected: 0 件（e2e は Task 10）

- [ ] **Step 5: 差分を確かめる**

Run: `git diff --stat -- docs setup cloud/README.md`

---

### Task 10: 既存のテストの更新（ユーザーの指示があるときだけ）

**Files:**
- Modify: `frontend/verdant-virgo/e2e/flows/global-setup.ts`（113・117・121 行の slug を `management` などへ。名前も）
- Modify: `frontend/verdant-virgo/e2e/flows/blog.spec.ts`（タブ・CTA の期待）
- Modify: `frontend/verdant-virgo/e2e/a11y/pages.spec.ts`（1816 行の Badge の語）
- Modify: Task 1・2 のテストの段の内容
- 開発の Strapi のカテゴリを新しい 3 つにする（`e2e/flows/support/devstack.ts` の `categoryDocumentId` が slug で引く）

- [ ] **Step 1: 指示を確かめる**

ユーザーにテストの更新・実行の指示があるかを聞く。無ければこのタスクは飛ばす。飛ばしたことと、壊れる見込みのテスト（上の 3 ファイル）を最終報告に書く。

- [ ] **Step 2: 指示があれば**

E2E の記事の作り方は、CTA の検索意図を企画から引く形に合わせる。導入を検討する記事は、開発の Strapi に `intent_code: explicit` のキーワードと企画を作って結ぶ。

---

### Task 11: 本番に入れる（人の作業と、確かめてからの書き込み）

spec の 7 節の順。**このタスクでは、私（実装者）は手順を画面に出し、人の作業の完了を待つ。** 本番の Strapi への MCP の書き込み（Step 4・5）は、表を見せてユーザーの yes を得てから行う。

- [ ] **Step 0（人）:** 変更を PR にしてマージする前に、本番の Strapi を Task 1 の版でビルドし直して起動し直す（`onprem/README.md` に足した手順）。`check-article-first-published.mjs` で ✓ を確かめる。
- [ ] **Step 1（人）:** 読み取りトークン 2 つに content-plan・keyword の find を足す。`node setup/frontend.mjs --target prod --check` で Task 5 の 2 つの確かめが ✓。
- [ ] **Step 2（人）:** PR をマージし、監視アプリのチェックアウトを合わせる。
- [ ] **Step 3（私・確かめてから）:** 本番のカテゴリ 3 行の書き換えの表をユーザーに見せる。
  - `q1egk5ca07k0tt78uje8p7zh` know-the-issues → `management`・経営と業務改善・説明
  - `cobu92mkl7fwpxgpaxi8vpx7` compare-methods → `welfare`・福祉・介護の事業所・説明
  - `ou0n51jswmczepg6dwyvsnyd` consider-adoption → `practice`・現場の仕組みとツール・説明

  yes の後に `mcp__strapi-prod__update_category` で書く。403 なら人が管理画面で書く。
- [ ] **Step 4（私・確かめてから）:** 既存の 10 本の付け直しの表を作り、ユーザーに見せる。
  - 列は slug・題・決めたカテゴリ・理由・写す `first_published_at`（今の `publishedAt`）。
  - 書く直前に、10 本とも下書きに未公開の変更が無いこと（下書きと公開版の `updatedAt` が同じ）を確かめ直す。
  - yes の後に `update_article` で `category` と `first_published_at` を同じ呼び出しで書く。
  - 見込み: 9 本が `management`、`welfare-annual-compliance` が `welfare`。
- [ ] **Step 5（人）:** 管理画面で 10 本を公開し直す。私は公開版の `first_published_at` が元の公開日のままであることを `list_article`（`status: published`）で確かめる。
- [ ] **Step 6（人）:** `node cloud/deploy.mjs`（CloudFront の関数）。
- [ ] **Step 7（人）:** 夜の `published-article-check` の配信の項目で配信する。私は配信後に次の 3 つを確かめる。
  - `/blog/category/know-the-issues/` が 301 で `/blog/` に行く
  - `/blog/category/management/` が 200
  - `/blog/category/practice/` が 404（記事 0 本）

  確かめは本番に GET するだけ。
