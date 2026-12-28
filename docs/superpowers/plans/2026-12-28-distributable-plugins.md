# 配布物（Agent 用の Plugin）をキャンペーンメールから独立させる Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Plugin とその紹介記事を、`email_campaign` と関係なく `distributable` の E-13 から起票・作成・公開・計測できるようにし、メールは公開済みの記事を紹介するだけにする。

**Architecture:** E-13 の種類・周の項目・エージェント・ジョブに `distributable` を足し、`campaign-planner` を Mautic だけに縮める。版（新規か改訂か）と対象の記事は監視アプリが決めて渡し、エージェントには選ばせない。公開サイトは配布ファイルのある記事にダウンロードと登録の枠を出し、`/tools/` に集める。`PRP-2026-0007` は旧い形のまま最後まで動かす。

**Tech Stack:** TypeScript（Node 24・pnpm 11・vitest 5・zod 4）、Claude Agent SDK、Strapi 5、Mautic REST API、Next.js（監視アプリ・Cloudscape）、Astro 7＋React 19（公開サイト）、setup の ESM モジュール。

**Spec:** `docs/superpowers/specs/2026-12-28-distributable-plugins-design.md`（以下「設計書」。節番号はこの設計書のもの）

## Global Constraints

- 文書・コメント・画面の文言は日本語。`pnpm` を使う（`npm` は使わない）。
- **ビルド（`pnpm build`・`sam build`）とデプロイは実行しない。** `pnpm typecheck`・`pnpm test`（単体）・`pnpm test:integration`（結合）は、この計画の手順として実行してよい（ユーザーが計画を承認した時点で、テストの作成と実行の明示の指示とみなす）。
- **git の書き込みはしない。** 各タスクの最後は「差分を確かめて止まる」。コミットはユーザーが行う。
- `.env`・`.env.local`・`samconfig.toml`・`secrets/` を読まない・書かない。変数を足すときは `.env.example` を直す。検索は `rg`。
- E-12・E-13・SUMMARY・画面・ログに、登録した人・ダウンロードした人の個人情報を出さない（件数だけ）。
- 名前は設計書の仮のものを正式にする: 種類 `distributable`、エージェント `distributable-builder`、ジョブ `cycle-distributable`、一覧 `/tools/`。
- 識別子: 配布物 `distributable:<slug>@v<n>`、お知らせ `segment:email-optin#<slug>@v<n>`。`<slug>` は `[a-z0-9]+(-[a-z0-9]+)*`、`<n>` は 1 以上の整数（先頭の 0 なし）。
- 登録の枠の文言（変えない）: 見出し「新しい版が出たら、メールでお知らせします」、ボタン「メールで受け取る」。説明文に「ComeGin からのお知らせ」が届くことと「いつでも停止できます」を必ず入れる。
- `ContactForm.tsx` は変えない（設計書 5 の 8）。
- テストの書き方は既存に合わせる（正常系と異常系を分ける・接頭辞「空入力:」「入力:」「サーバ:」・外部はモック・timeout 30 秒。結合テストは開発スタックを本物にし、外部 SaaS と AWS だけをモック）。

## Review Focus

1. **改訂で、前の版の配布ファイル（zip・PDF・動画）が記事から黙って消える** → 公開版にあって下書きに無い種類があれば OK できない（Task 3・5）。
2. **改訂を公開した直後、まだ配信していないのに「確かめ済み」になる**（記事の URL は前の版で既に 200 を返す）→ その版を含む配信を確かめるまで `executed` のまま待つ（Task 4）。
3. **`PRP-2026-0007` の項目で、確認項目から「zip の中を読んだ」が抜けたまま OK できる** → 旧い形の `campaign` には、記事と Plugin の確認項目も合わせて出す（Task 3）。
4. **配信を停止した人が、登録の枠で申し込み直しても届かない** → 登録の直後のメールに再開のリンク（Mautic の `{resubscribe_url}`）を入れ、開いた本人だけを自動で再開する。入力しただけでは再開しない（Task 10）。
5. **本番の `MAUTIC_FORM_ID_OPTIN` が無いまま配信用のビルドが走る** → ビルドは止めず、登録の枠だけを出さない。ダウンロードは使える（Task 10）。

---

## この計画で決めたこと（設計書の 7 節で任されたもの）

| 任されたこと | 決めたこと | 理由 |
|---|---|---|
| 改訂のときの記事 | 公開済みの記事の**下書きの版**を `update_article` で更新する。対象の `documentId` は監視アプリが渡し、フックがそれ以外の更新を拒む | URL が変わらない。`content-writer` の書き直しと同じ仕組み |
| 改訂での配布ファイル | エージェントは `blocks` に本文だけを書く。残す配布ファイルは `manifest.yaml` の `carry_over: [zip, pdf, video]` に書き、`campaign-asset-upload` が公開版から写す | 動的ゾーンの更新は全体の置き換えなので、書かないと消える。メディアの書き戻しをエージェントに任せない |
| ダウンロードの枠の位置 | 記事の最初の段落のすぐ後（アイキャッチの前）。今の 8-6 の案内（`dl_article_file_inline`）をやめて置き換える | h1 と要点の枠の要件を崩さず、いちばん上に置ける |
| ダウンロードの計測 | 新しいイベントは作らず、今の `cta_clicked` を使う（枠は `dl_article_file_box`、本文は `dl_article_file`）。GA4 の `file_download` は使わない | 同じ押下を 2 つのイベントで数えない |
| `/tools/` の入口と 0 件のとき | フッターの「ComeGin について」の列の「ブログ」の下、`/sitemap/`、記事のダウンロードの枠。0 件ならページもリンクも出さない | 空のページを検索に出さない |
| 配信を停止した人の再登録（2026-12-28 にユーザーの求めで自動化） | 登録の直後に、フォーム `optin` のアクション `email.send.lead` が確認のメールを送る（このアクションは停止中の人にも届く。上流の `EmailBundle/EventListener/FormSubscriber.php:86` の `ignoreDNC`）。メールの `{resubscribe_url}` を開くと Mautic が停止を外す。`lead.remove_do_not_contact` のアクションは付けない | 入力だけで再開すると、他人のアドレスで再開できてしまう。リンクは本人の受信箱にしか届かない。SES がバウンス・苦情で抑制している宛先には、メール自体が届かないので再開しない |
| 登録の枠の同意 | 説明文と、ボタンのすぐ上の「『メールで受け取る』を押すと、プライバシーポリシーに同意し、お知らせメールの受信を希望したことになります。」で示す。同意の日時・版・ページを Mautic に残す。**ダブルオプトインは入れない** | 総務省・消費者庁の「特定電子メールの送信等に関するガイドライン」は、ダブルオプトインを義務ではなく場面に応じた推奨としている。文面は公開の前に人が確かめる |
| `PRP-2026-0007` | 旧い形を残して最後まで動かす（送信を待たずに本番へ入れてよい） | 人の作業の進み具合に、この変更を縛られない |

## ファイルの構成

| パス | 新規/変更 | 責務 |
|---|---|---|
| `backend/control-plane/src/cycle/distributable.ts` | 新規 | 識別子・先頭の行・紹介する記事の読み取り、旧い 1 件の定数、対象（新規・改訂）の解決 |
| `backend/control-plane/src/cycle/dist-lines.ts` | 新規 | `DIST:` の行 |
| `backend/control-plane/src/contract.ts`・`definitions/proposal.ts`・`cycle/{proposals,checklists,cycle-doc,urls,previews,confirm,reflection,service,commands,stage-guide,campaign-send}.ts` | 変更 | 種類と項目 |
| `backend/control-plane/src/engine.ts`・`runner/{agent,hooks}.ts`・`builtin/{cycle-collect,campaign-asset-upload}.ts`・`integrations/strapi.ts` | 変更 | 起動・守り・集約・配布ファイルの引き継ぎ |
| `.claude/agents/distributable-builder.md`・`ops/schedules/cycle-distributable.yaml` | 新規 | エージェントとジョブ |
| `.claude/agents/{campaign-planner,proposal-writer,analytics-reporter,seo-auditor}.md`・`ops/approval-checklists.yaml`・`ops/schedules/*.yaml` | 変更 | 役割・起票・観測・確認項目 |
| `frontend/next-js/components/cycle/{ItemPreview,CycleItemPanel}.tsx`・`components/layout/labels.ts`・`setup/prod/index.mjs` | 変更 | 画面・ジョブの一覧 |
| `backend/mautic-system/dev/setup/{index,prod/index}.mjs`・`frontend/verdant-virgo/setup/index.mjs`・`setup/setup.conf.example` | 変更 | フォーム `optin` と ID の受け渡し |
| `frontend/verdant-virgo/src/modules/forms/`・`modules/blog/`・`modules/site-content/`・`pages/blog/[slug].astro`・`pages/tools/[...page].astro`（新規） | 変更/新規 | 枠と一覧 |

---

### Task 1: `distributable` の読み取りと種類

**Files:**
- Create: `backend/control-plane/src/cycle/distributable.ts`
- Modify: `backend/control-plane/src/contract.ts:107`（`ProposalKind`）・`:334`（`CycleItemKind`）・`CycleItemPreview`、`definitions/proposal.ts`（`PROPOSAL_KINDS`）、`cycle/proposals.ts:71`（`itemShapeOf`）、`cycle/cycle-doc.ts:26`（`KIND_LABEL`）、`frontend/next-js/components/layout/labels.ts:63`
- Test: `backend/control-plane/tests/cycle/distributable.test.ts`・`tests/definitions/proposal.test.ts`

**Interfaces:**
- Produces:
  - `type Reader = "midsize_owner" | "welfare_partner"`
  - `parseDistributableIdentifier(identifier: string): { theme: string; version: number } | null`
  - `parseDistributableHeader(description: string): { reader: Reader; edition: "new" | "revision"; pluginChanged: boolean } | null`
  - `introducedSlugOf(description: string): string | null`（2 行目の `紹介する記事: /blog/<slug>/`）
  - `const LEGACY_BUNDLE = { proposalId: "PRP-2026-0007", theme: "welfare-annual-compliance", version: 1, reader: "welfare_partner" } as const`
  - `CycleItemPreview` に足す種類:
    ```ts
    | {
        kind: "distributable";
        documentId: string; slug: string; titleText: string; description: string;
        coverUrl: string | null; bodyMarkdown: string; coverPendingFileId?: number | null; draftUpdatedAt?: string;
        theme: string; version: number; reader: "midsize_owner" | "welfare_partner"; pluginChanged: boolean;
        assets: { name: string; url: string | null }[];
        /** 公開版にあって下書きに無い配布ファイルの種類（改訂で消えかけているもの） */
        lostKinds: ("zip" | "pdf" | "video")[];
        plugin: { name: string; version: string; skills: string[]; mcpTools: string[]; bundle: "none" | "waiting" | "ready" } | null;
      }
    ```
  - `campaign` の中身に `introduces?: true` を足す（公開済みの記事を紹介する新しい形。欠けていれば旧い形）

**決まっていること:**
- 先頭の 3 行は `読者: <値>`・`版: 新規|改訂`・`Plugin の変更: あり|なし` の順で、行の全体が一致するものだけ。`版: 新規` で `Plugin の変更: なし` は `null`。
- `itemShapeOf("distributable")` は `{ kind: "distributable", stage: "draft" }`。表示名は「配布物」。
- 種類を足すと `switch`・`Record` の網羅の検査が落ちる。Task 1 では、型を通すための最小の枝（`previews` は「作成中」と同じ表示、`confirm` は `fail("項目の中身がまだ無い")`、手順は空）だけを入れ、中身は後のタスクで入れる。`ops/approval-checklists.yaml` と `checklists.ts` のキーは、読み込みが厳密（`strictObject`）なので同時に足す（中身は Task 3 の表のもの）。

- [ ] **Step 1: 失敗するテストを書く**

```ts
// 正常系
expect(parseDistributableIdentifier("distributable:care-plan@v12")).toEqual({ theme: "care-plan", version: 12 });
expect(parseDistributableHeader("読者: midsize_owner\n版: 改訂\nPlugin の変更: なし\n本文")).toEqual({ reader: "midsize_owner", edition: "revision", pluginChanged: false });
expect(introducedSlugOf("読者: welfare_partner\n紹介する記事: /blog/care-plan/\n本文")).toBe("care-plan");
expect(itemShapeOf("distributable")).toEqual({ kind: "distributable", stage: "draft" });
// 異常系（どれも null）
for (const id of ["", "distributable:care-plan", "distributable:Care@v1", "distributable:a--b@v1", "distributable:a@v0", "distributable:a@v01", "segment:email-optin#a@v1"]) expect(parseDistributableIdentifier(id)).toBeNull();
expect(parseDistributableHeader("版: 新規\n読者: midsize_owner\nPlugin の変更: あり")).toBeNull(); // 順が違う
expect(parseDistributableHeader("読者: small_owner\n版: 新規\nPlugin の変更: あり")).toBeNull();
expect(parseDistributableHeader("読者: midsize_owner\n版: 新規\nPlugin の変更: なし")).toBeNull();
expect(introducedSlugOf("読者: midsize_owner\n紹介する記事: https://evil.example/blog/x/")).toBeNull();
expect(introducedSlugOf("読者: midsize_owner\n本文\n紹介する記事: /blog/x/")).toBeNull(); // 2 行目だけを見る
```

- [ ] **Step 2: 落ちるのを確かめる** — Run: `cd backend/control-plane && pnpm test tests/cycle/distributable.test.ts` / Expected: モジュールが無くて FAIL
- [ ] **Step 3: 上の Interfaces のとおりに実装し、種類を足す**
- [ ] **Step 4: 通るのを確かめる** — Run: `pnpm test && pnpm typecheck`、`cd ../../frontend/next-js && pnpm typecheck` / Expected: すべて PASS
- [ ] **Step 5: 差分を確かめて止まる**

---

### Task 2: 起動（対象の解決・見送り・続きから）とフック

**Files:**
- Modify: `backend/control-plane/src/cycle/distributable.ts`・`cycle/proposals.ts`（`pickNextProposal`）・`engine.ts:184-235`・`runner/agent.ts:49,178`・`runner/hooks.ts:25-45,270-315`・`cycle/stage-guide.ts:10`・`cycle/service.ts:40-60`・`builtin/cycle-collect.ts:53`（`AGENT_KIND`）
- Test: `tests/cycle/distributable.test.ts`・`tests/engine.test.ts`・`tests/runner/hooks.test.ts`・`tests/cycle/service.test.ts`

**Interfaces:**
- Consumes: Task 1 の読み取り
- Produces:
  - `type DistributableTarget = { kind: "new" } | { kind: "revision"; documentId: string; previousProposalId: string; previousVersion: number }`
  - `publishedVersions(cycles: Pick<CycleStore, "listItemsByKind">): PublishedVersion[]` — `type PublishedVersion = { theme: string; version: number; proposalId: string; reader: Reader; documentId: string; slug: string; pluginChanged: boolean; confirmedAt: string }`。`confirmed` の `distributable` の項目と、`confirmed` の `campaign` の項目のうち `LEGACY_BUNDLE.proposalId` のもの。`confirmedAt` は `reflectedAt ?? updatedAt`（反映の記録で `updatedAt` が進むため）。`slug` は `campaign` なら `linkUrl` のパスから取る
  - `resolveDistributableTarget(proposal: Proposal, versions: PublishedVersion[]): DistributableTarget | { skip: string }`
  - `GuardPaths` に `distributable?: { resume: boolean; revisionDocumentId: string | null }`（`campaignResume` は消す）

**決まっていること:**
- 解決の規則: 識別子か先頭の行が読めない → `skip`。`版: 新規` は `version === 1` で、同じテーマの確かめ済みの版が無いときだけ `new`。`版: 改訂` は `version >= 2` で、**同じテーマの確かめ済みの最大の版より大きい番号**のときだけ `revision`（`previousVersion` は、その確かめ済みの最大の版）。同じテーマに、確かめ済みでも差し戻しでもない項目があるあいだも `skip`。ほかは `skip`（理由に識別子と、確かめ済みの最大の版を書く）。〔2026-12-28 の実装で変更: はじめは「確かめ済みの最大の版が `version - 1`」としていた。改訂を一度却下・差し戻すと、使い切った番号の次がこの条件に当たらず、そのテーマの改訂が永久に進まないため。番号は `proposal-writer` が、同じテーマの E-13〈却下を含む〉と `DIST:`・`DIST-REJECTED:` の行の最大 + 1 で付ける。ADR-39〕
- `email_campaign` は、`LEGACY_BUNDLE` を除き、`introducedSlugOf` が読め、その slug の記事が `StrapiClient.listPublishedArticles` に**ちょうど 1 件**あるときだけ起動する。
- Strapi の設定が無い・読めないときは、その `email_campaign` を見送る（理由「紹介する記事が公開済みかを確かめられない」）。公開済みとみなして進めない。
- 見送る E-13 は項目を作らない（`preparing` を作ると選び直されなくなるため）。同じ種類の次の E-13 を試し、1 件も無ければ `skip` の理由をつなげて返す。
- プロンプトに足す行（`PRP:` の後）: 改訂のときだけ `REVISION: document_id=<id> previous_proposal_id=<PRP> previous_version=<n> plugin_proposal_id=<PRP>`（`previous_version` は「この版の番号 - 1」とは限らない。`plugin_proposal_id` は、確かめ済みの版のうち Plugin を変えた最も新しいもの。2026-12-28 の実装で足した。差し戻した版の原稿を元にしないため）。
- `distributable-builder` のフック: `mcp__mautic*` はすべて拒否。`create_article` は `revisionDocumentId === null` かつ続きからでないとき、下書きだけ（`checkStrapiDraftOnly`）。`update_article` は `revisionDocumentId` と同じ `documentId` だけで、下書きだけ。`data.slug`・`data.cover`・`data.first_published_at` があれば拒否し、`data.blocks` に `shared.rich-text`・`shared.quote` 以外があれば拒否。ファイルは `campaign-assets/` の下だけで、続きからのときは `update_article` もファイルの書き込みも拒否。公開・削除系は拒否。
- `campaign-planner` のフック: 今の Mautic の守りはそのまま。`create_article`・`update_article`・`Write`・`Edit`・`WebSearch`・`WebFetch` を拒否。
- `cycle-distributable` を ③ のジョブ（`STAGE_JOB`・`STAGE_ORDER` は `cycle-apply-content` の後、`article-cover` の前）と `ITEM_MAKING_JOBS` に足し、`ITEM_SOURCE.draft` の説明にも書く。順は `…cycle-apply-content → cycle-distributable → article-cover → campaign-video-render → campaign-asset-upload → cycle-campaign`。

- [ ] **Step 1: 失敗するテストを書く**

`resolveDistributableTarget`:
- 「入力: 確かめ済みの版が無い `@v1` は新規」→ `{ kind: "new" }`
- 「入力: PRP-2026-0007 の campaign が確かめ済みなら `welfare-annual-compliance@v2` は改訂」→ `{ kind: "revision", documentId: <campaign の articleDocumentId>, previousProposalId: "PRP-2026-0007", previousVersion: 1 }`
- 「入力: 前の版が確かめ済みでない `@v3` は見送る」・「入力: 確かめ済みのテーマの `@v1` は見送る」→ `skip`

`engine`:
- 「入力: 紹介する記事が公開されていない email_campaign は項目を作らず見送り、次の E-13 を起動する」→ 1 件目の `findItem("campaign", id)` が `null`、2 件目のプロンプトに `PRP: <2 件目>`
- 「サーバ: Strapi が 500 なら email_campaign は項目を作らず見送る」
- 「入力: PRP-2026-0007 は紹介する記事の行が無くても起動する」
- 「入力: 改訂のプロンプトに REVISION: の行が入る」・「入力: 新規には入らない」

`hooks`（拒否は `not.toBeNull()`、許可は `toBeNull()`）:
- `distributable-builder`: Mautic の作成 → 拒否／改訂で別の `documentId` の更新 → 拒否／`blocks` に `shared.media` → 拒否／改訂で対象の `documentId` の本文の更新 → 許可／改訂で `create_article` → 拒否／続きからで `Write` → 拒否／`campaign-assets/` の外への `Write` → 拒否
- `campaign-planner`: `create_article`・`Write`・`WebFetch` → 拒否／未公開のメールの作成 → 許可

- [ ] **Step 2: 落ちるのを確かめる** — Run: `pnpm test tests/cycle/distributable.test.ts tests/engine.test.ts tests/runner/hooks.test.ts` / Expected: 新しいテストだけ FAIL
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを確かめる** — Run: `pnpm test && pnpm typecheck` / Expected: PASS（`campaignResume` を使う古いテストは `distributable.resume` に直す）
- [ ] **Step 5: 差分を確かめて止まる**

---

### Task 3: 項目の中身・確認項目・OK の条件・手順・画面

**Files:**
- Modify: `backend/control-plane/src/cycle/previews.ts`・`builtin/cycle-collect.ts:200-300,310-345`・`cycle/service.ts:131,238,311-331`・`cycle/commands.ts:102,150-190,291,305`・`cycle/checklists.ts`・`ops/approval-checklists.yaml`・`frontend/next-js/components/cycle/ItemPreview.tsx`・`CycleItemPanel.tsx`
- Test: `tests/cycle/previews.test.ts`・`service.test.ts`・`commands.test.ts`・`tests/builtin/cycle-collect.test.ts`

**Interfaces:**
- Consumes: Task 1 の型・`introducedSlugOf`
- Produces:
  - `distributablePreview(proposal: Proposal, documentId: string, src: PreviewSources): Promise<PreviewOutcome<DistributablePreview>>`
  - `campaignPreview(proposalId, created, segmentHint, src, introducedSlug: string | null)`（最後の引数を足す）
  - `checklistFor(item: Pick<CycleItem, "kind" | "preview">, checklists: Checklists): ChecklistEntry[]`（`checklists.ts`）
  - `isLegacyCampaign(preview: CycleItemPreview): boolean`（`kind === "campaign" && !preview.introduces`。`distributable.ts`）
  - `PreviewSources` に `dataDir: string`（束ねの記録を読む）

**決まっていること:**
- `distributable` の中身は `articlePreview` と、今の `campaignAssets` をそのまま使って作る。`lostKinds` は、公開版（`getArticle(id, "published")`。無ければ空）と下書きの `blocks` の種類（zip・PDF は mime、動画は `shared.video`）を比べる。`plugin` は `readPluginSnapshot`・`pluginBundleWaiting`・`checkPluginBundleRecord` から作り、MCP のツール名は `server/src` の `registerTool("<名前>"` を正規表現で拾う。原稿が無い・読めないときは `null`。
- 新しい形の `campaign`: `introducedSlug` があれば、公開済みの記事を slug で引いて `articleDocumentId` にし、`introduces: true`・`assets: []`・`coverUrl: null` とする。**メールの `customHtml` に、組み立てた `linkUrl`（`&` か `&amp;`）が含まれなければ `note`「メールのリンク先が紹介する記事の URL と違う」**を返す。`rebuildChangedCampaigns` は、今の中身の `introduces` が真なら `linkUrl` の slug を渡す。
- 確認項目（`ops/approval-checklists.yaml`）:
  - `distributable`: `campaign` から移す `primary-sources`・`no-legal-assertion`・`plugin-no-sensitive-data`・`plugin-license-clean`（id と文言は変えない）、`article` と同じ `facts-sourced`・`quotation-copyright`・`premiums-labeling`・`cover-ai-safe`・`description-fit`、新しい `zip-opened`「Strapi に上げた zip を開き、server/src と skills/ を読んだ（Plugin を変えない改訂では、前の版から変わっていないことを確かめた）」
  - `campaign`: `anti-spam-law`・`consented-recipients`・`premiums-labeling`・`facts-sourced`（「メールの事実と数字に出典がある」）・`link-utm`（「メールのリンク先が紹介する公開済みの記事の URL で、UTM（…）が付いている」）だけを残す
  - `checklistFor`: 旧い形の `campaign` は `campaign` に、`distributable` のうち id が重ならないものを足す。ほかは種類のまま。画面に渡す一覧（`service.ts:238`）と OK の検査（`:331`）の**両方**で使う
- OK の条件（`distributable`）: `coverUrl` がある・`assets` に `url: null` が無い・`lostKinds` が空。欠けていれば `ControlPlaneInputError`（理由に名前を書く）。`campaign` の `coverMissing` は旧い形だけに当てる。
- 手順: `distributable` は `articleSteps` と同じ公開の手順の後に「配信（deploy の項目）を確かめると、この項目も確かめ済みになる」を足す。`itemStrapiAdminUrl`・`preApprovalSteps` にも足す。新しい形の `campaign` は記事の公開と配信の手順を出さず「送信の時間帯（毎日 8:00〜23:00）に監視アプリが送る」だけにする。
- 画面: `distributable` は記事の表示（本文は閉じる）に、テーマと版・読み手・配布ファイル・Plugin の要約・`lostKinds` の警告を足す。新しい形の `campaign` では配布ファイルと表紙の欄を出さない。`CycleItemPanel` の `PREPARING_JOB` に `distributable: "cycle-distributable"`、OK を出せない理由に上の条件を足す。

- [ ] **Step 1: 失敗するテストを書く**
  - `previews`: 「入力: 公開版に zip と動画があり、下書きに動画しか無ければ lostKinds は ["zip"]」／「入力: 新規（公開版なし）の lostKinds は空」／「入力: 紹介する記事の URL がメールの本文に無ければ中身を作らない」／「入力: 新しい形は introduces が true で assets は空」／「サーバ: 紹介する記事が公開版に無ければ note」
  - `service`: 「入力: lostKinds があれば OK できない」／「入力: 結ばれていない配布ファイルがあれば OK できない」／「入力: zip-opened を入れなければ OK できない」（`distributable` と、**`introduces` の無い `campaign` の両方**）／「入力: 新しい形の campaign は zip-opened を求めず、coverUrl が null でも OK できる」
  - `commands`: 「入力: 新しい形の campaign の手順に『記事を公開する』が無い」
  - `cycle-collect`: 「入力: distributable-builder の実行から distributable の項目が awaiting_review になる」／「入力: CREATED: が無い success は failed_check」
- [ ] **Step 2: 落ちるのを確かめる** — Run: `pnpm test tests/cycle tests/builtin/cycle-collect.test.ts` / Expected: 新しいテストだけ FAIL
- [ ] **Step 3: 実装する**（yaml とコードは同時に変える）
- [ ] **Step 4: 通るのを確かめる** — Run: `pnpm test && pnpm typecheck`、`cd ../../frontend/next-js && pnpm typecheck && pnpm test` / Expected: PASS
- [ ] **Step 5: 差分を確かめて止まる**

---

### Task 4: 確かめと反映・送信の条件

**Files:**
- Modify: `backend/control-plane/src/cycle/confirm.ts`・`reflection.ts`・`urls.ts`・`campaign-send.ts:249-257`
- Test: `tests/cycle/confirm.test.ts`・`campaign-send.test.ts`・Create: `tests/cycle/reflection.test.ts`

**Interfaces:**
- Consumes: Task 1 の型、Task 3 の `isLegacyCampaign`
- Produces:
  - `includingDeploy(item: CycleItem, items: readonly CycleItem[], deps: Pick<ReflectionDeps, "kv" | "siteUrl">): CycleItem | null`（`reflection.ts`。今の `markReflections` の記事の枝を取り出したもの。`article` と `distributable` に効く）
  - `ConfirmDeps` に `recentItems: () => readonly CycleItem[]`（`buildConfirmDeps` は `listRecentItems(ctx.cycles)`）

**決まっていること:**
- `confirmDistributable` の順: ① 公開版の `publishedAt` が基準以後でなければ失敗（`confirmArticle` と同じ文）→ ② `includingDeploy` が `null` なら `{ ok: false, pending: true, reason: "公開は確かめた。この版を含む配信（deploy の項目）を待っている" }` → ③ 記事と配布ファイルの URL が 200 でなければ失敗。
- `confirmExecutedItem` は、`deploy` を `confirmed` にした直後に、`executed` の `distributable` を確かめ直してから `sendAfterDeploy` を呼ぶ。
- `articleBaseTime`・`itemArticleUrl`・`markReflections` に `distributable` を足す。反映は 1 件と数える（`countReflection` は変えない）。
- 送信の条件 2: `introduces` が真なら `httpStatus(withoutQuery(linkUrl)) === 200` だけ（`deployedUrls` を見ない）。旧い形は今のまま。`confirmCampaign` は、`assets` が空なのでそのまま通る。

- [ ] **Step 1: 失敗するテストを書く**
  - 「入力: 改訂を公開しても、その版を含む配信が確かめ済みでなければ executed のまま（記事の URL は 200）」→ `state === "executed"`・理由に「配信」を含む
  - 「入力: 配信を確かめると、待っていた distributable も confirmed になり reflectedAt が入る」（`markReflections` の後）
  - 「入力: スナップショットの publishedAt が下書きより前の配信は数えない」→ `includingDeploy` が `null`
  - 「サーバ: 配布ファイルの URL が 404 なら failed_check」
  - `evaluateSend`: 「入力: 新しい形は deployedUrls が空でも記事が 200 なら send」／「入力: 新しい形で記事が 404 なら待つ（2 番）」／「入力: 旧い形は deployedUrls に無ければ待つ（2 番）」
- [ ] **Step 2: 落ちるのを確かめる** — Run: `pnpm test tests/cycle` / Expected: 新しいテストだけ FAIL
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを確かめる** — Run: `pnpm test && pnpm typecheck` / Expected: PASS
- [ ] **Step 5: 差分を確かめて止まる**

---

### Task 5: 改訂での配布ファイルの引き継ぎ

**Files:**
- Modify: `backend/control-plane/src/builtin/campaign-asset-upload.ts:155-174,1420-1500`・`integrations/strapi.ts:370-400`・`ops/schedules/campaign-asset-upload.yaml`（`overview`・`io`）
- Test: `tests/builtin/campaign-asset-upload.test.ts`・`campaign-asset-upload.handler.test.ts`

**Interfaces:**
- Produces:
  - `Manifest["carry_over"]: ("zip" | "pdf" | "video")[]`（省略は `[]`。重複は不可。`files` の同じ形式・`video` と同時には書けない）
  - `StrapiClient.carryOverBlocks(documentId: string, kinds: readonly ("zip" | "pdf" | "video")[], signal: AbortSignal): Promise<("zip" | "pdf" | "video")[]>` — 公開版の該当するブロックを下書きの末尾に足し、公開版に**無かった**種類を返す

**決まっていること:**
- 「どれか 1 つは要る」の検査は `carry_over` も数える（`Plugin の変更: なし` の改訂は `files: []`・`carry_over: [zip]` になる）。
- 書き戻しは `blocksForWrite` を通し（`__component` を先頭に置く。400 の再発を防ぐ）、同じファイルのブロックが下書きに既にあれば足さない。
- kv のキーは `campaign-asset-upload:attached:<PRP>:carry:<種類>`。全部済んだことの判定に含める。
- 公開版に無い種類は、その一式の失敗（`invalid_response`。理由「引き継ぐ <種類> が公開版の記事に無い」）。
- 足す順は、引き継ぎ → 新しい配布ファイル → 動画。

- [ ] **Step 1: 失敗するテストを書く**
  - 「入力: carry_over だけの manifest を受け付ける」／「入力: files の zip と carry_over の zip が両方あれば拒む」／「入力: 知らない種類は拒む」
  - 「入力: 公開版の zip と動画を下書きに写し、PUT の blocks の各要素の先頭のキーが __component」
  - 「入力: 同じ起動を 2 回走らせてもブロックは増えない」／「入力: carry_over の無い一式の動きは変わらない」
  - 「サーバ: 公開版に zip が無ければ失敗し、done を残さない」
- [ ] **Step 2: 落ちるのを確かめる** — Run: `pnpm test tests/builtin/campaign-asset-upload` / Expected: 新しいテストだけ FAIL
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを確かめる** — Run: `pnpm test && pnpm typecheck` / Expected: PASS
- [ ] **Step 5: 差分を確かめて止まる**

---

### Task 6: エージェント 2 本とジョブ

**Files:**
- Create: `.claude/agents/distributable-builder.md`・`ops/schedules/cycle-distributable.yaml`
- Modify: `.claude/agents/campaign-planner.md`・`ops/schedules/cycle-campaign.yaml`・`campaign-video-render.yaml`・`frontend/next-js/setup/prod/index.mjs:590`（`CYCLE_JOB_IDS`）・`ops/templates/plugin-server/README.md`・`.claude/skills/{mcp-builder,skill-creator}/SOURCE.md`（使うエージェントの名前だけ）
- Test: `backend/control-plane/tests/definitions/agent-def.test.ts`・`schedules.test.ts`

**Interfaces:**
- Consumes: Task 2 の `REVISION:` の行とフック、Task 5 の `carry_over`
- Produces: `CREATED: article=<documentId>`・`CREATED: assets=campaign-assets/<proposal_id>`（builder）、`CREATED: email=`・`CREATED: campaign=`（planner）

**決まっていること:**
- `distributable-builder` の `tools`（これだけ）: `Read, Glob, Grep, Write, Edit, WebSearch, WebFetch, mcp__strapi-prod__list_article, mcp__strapi-prod__get_article, mcp__strapi-prod__create_article, mcp__strapi-prod__update_article, mcp__strapi-prod__list_category`。`skills` と `model: sonnet` は今の `campaign-planner` と同じ。
- `campaign-planner` の `tools`（これだけ）: `Read, Glob, Grep, mcp__mautic-prod__mautic_list_records, mcp__mautic-prod__mautic_get_record, mcp__mautic-prod__mautic_list_lookup, mcp__mautic-prod__mautic_create_record, mcp__strapi-prod__list_article, mcp__strapi-prod__get_article`。`skills` は消す。
- builder に移す節: 今の `campaign-planner.md` の「読み手は E-13 の…」「読み手と視点」「Skill の使い方」「1 回の実行で 1 件の E-13 だけ」「続きから」（記事と原稿が作り済みなら、何も書かずに `CREATED:` の 2 行だけを返す形にする）「作るもの」の 1 と 2（2.1〜2.5）「書いてはいけないもの」「最終出力」「共通の規則」。
- builder に足す節:
  - **先頭の 3 行**の読み方（Task 1 と同じ形。違えば何も作らずに止まる）と、`target.identifier` の slug を記事の slug に使うこと（新規で slug が既にあれば、連番にせず止まる）
  - **改訂**（`REVISION:` の行があるとき）: 公開済みの記事と `campaign-assets/<previous_proposal_id>/` を読み、`update_article` で `title`・`description`・`blocks` だけを、E-13 の改める範囲だけ直す。`slug` を変えない。`blocks` は `shared.rich-text`・`shared.quote` だけ。残す配布ファイルは `manifest.yaml` の `carry_over` に書く。`Plugin の変更: なし` なら `plugin/` を書かず `carry_over` に `zip` を入れる。`あり` なら前の `plugin/` を写してから直し、`plugin.json` の `version` を上げる
  - 本文の「この記事の最後の動画」の案内はそのまま。登録の枠・`/tools/` は公開サイトが出すので本文に書かない
- planner に残す・足す節: 読み手の行、`紹介する記事:` の行（`get_article` の `status: published` で確かめ、無ければ止まる）、セグメント、メール、キャンペーン。メールの本文は記事の要点と URL だけ。識別子が `#<slug>@v<n>` なら**改訂のお知らせ**で、何が変わったか（どの制度・資料の改定に合わせたか）を先頭に書く。例外として「`PRP-2026-0007` だけは、`campaign-assets/PRP-2026-0007/manifest.yaml` の `article_document_id` の下書きを使い、`CREATED: article=` も書く（今の『続きから』の 2〜5）」を残す。
- `cycle-distributable.yaml`: `enabled: false`・`daily_manual: true`・`kind: agent`・`agent: distributable-builder`・`proposal_kinds: [distributable]`・`stage: create`・`timeout_sec: 1800`・`max_turns: 80`・`cron: "0 4 * * 2"`（使わない目安）・`cycle_days: null`・`after: []`。`prompt`・`overview`・`io` は `cycle-campaign.yaml` の書き方に合わせる。

- [ ] **Step 1: 失敗するテストを書く**（実物の定義を読む）
  - `builder.tools.filter((t) => t.startsWith("mcp__mautic"))` が `[]`
  - `planner.tools` が `WebSearch`・`WebFetch`・`Write`・`Edit`・`mcp__strapi-prod__create_article`・`mcp__strapi-prod__update_article` のどれも含まない
  - `cycle-distributable` の `agentName === "distributable-builder"`・`proposalKinds` が `["distributable"]`・`enabled === false`・`dailyManual === true`
- [ ] **Step 2: 落ちるのを確かめる** — Run: `pnpm test tests/definitions` / Expected: FAIL
- [ ] **Step 3: 定義とジョブを書く**
- [ ] **Step 4: 通るのを確かめる** — Run: `pnpm test` / Expected: PASS。加えて `rg -n "Plugin|WebFetch|create_article" .claude/agents/campaign-planner.md` に、`PRP-2026-0007` の例外と「作らない」の説明のほかが残っていないこと
- [ ] **Step 5: 差分を確かめて止まる**

---

### Task 7: `DIST:` の行と起票の規則（改訂のお知らせを含む）

**Files:**
- Create: `backend/control-plane/src/cycle/dist-lines.ts`・`tests/cycle/dist-lines.test.ts`
- Modify: `backend/control-plane/src/engine.ts:215-222`・`.claude/agents/proposal-writer.md:49-70,126-150`・`ops/schedules/daily-propose.yaml`・`docs/proposals/README.md`・`docs/proposals/_template.md`
- Test: `tests/engine.test.ts`

**Interfaces:**
- Consumes: Task 2 の `publishedVersions`
- Produces: `distributableLines(ctx: Pick<EngineContext, "cycles">): string[]`

**決まっていること:**
- 形（この 1 行。値が形に合わない項目は飛ばし、例外を投げない）:
  `DIST: theme=<slug> version=<n> proposal_id=<PRP> reader=<読者> article_path=/blog/<slug>/ plugin_changed=<yes|no> confirmed_at=<ISO8601 +09:00>`
- すべての確かめ済みの版を `confirmed_at` の古い順に出す（最新の版だけにすると、お知らせしていない `@v2` の後に本文だけの `@v3` が確かめ済みになったとき、お知らせが抜ける）。`PRP-2026-0007` は `plugin_changed=yes`・`version=1`。
- 渡す先は `proposal-writer` と `analytics-reporter`（ジョブの `agent` で見る。`SENT:` と同じ所）。
- `proposal-writer` の定義に書く規則は、設計書の 6.2（種類・識別子・先頭の 3 行・起票の条件・配分・検査 6 の例外・`content_rewrite` の除外・`PRP-2026-0007` の扱い・`expectation`・`rollback`）、6.4（`紹介する記事:` の行と公開済みの確かめ）、6.4.1（お知らせ）の**全項目**。検査の表では 6 の行だけを直し、16 の行は変えない。表の近くに次の 2 つを足す:
  - 道具系の語の一覧: ひな形・雛形・テンプレート・チェックリスト・点検表・様式・書式・計算・一覧・計画表
  - お知らせの順の決め方: 「`DIST:` の行のうち `version` が 2 以上で `plugin_changed=yes` のもの」から、「同じテーマにそれより新しい `plugin_changed=yes` の版があるもの」と「`segment:email-optin#<theme>@v<version>` の E-13 が状態を問わずあるもの」を除き、`confirmed_at` の最も古い 1 件
- SUMMARY の文（変えない）: `改訂のお知らせが未起票: <slug>@v<n>（<理由>）`。

- [ ] **Step 1: 失敗するテストを書く**
  - 「入力: distributable の v1・v2 と PRP-2026-0007 を古い順に 3 行で出す」（行の全体を文字列で比べる）
  - 「空入力: 確かめ済みが無ければ空」／「入力: executed の項目は出さない」／「入力: 中身が pending の項目は飛ばす」
  - 「入力: 反映の記録で updatedAt が進んでも confirmed_at は reflectedAt」
  - `engine`: 「入力: proposal-writer と analytics-reporter のプロンプトに DIST: が入り、seo-auditor には入らない」
- [ ] **Step 2: 落ちるのを確かめる** — Run: `pnpm test tests/cycle/dist-lines.test.ts tests/engine.test.ts` / Expected: FAIL
- [ ] **Step 3: 実装し、定義と文書を直す**
- [ ] **Step 4: 通るのを確かめる** — Run: `pnpm test && pnpm typecheck` / Expected: PASS
- [ ] **Step 5: 設計書の 6.2・6.4・6.4.1 の箇条書きを 1 つずつ `proposal-writer.md` と突き合わせ、抜けが無いことを確かめて止まる**

---

### Task 8: 観測（ダウンロード・登録・道具を求める検索）

**Files:**
- Modify: `.claude/agents/analytics-reporter.md`（5 の SQL、6 の後に 7 を足す）・`.claude/agents/seo-auditor.md:63-84`・`ops/schedules/daily-observe-{analytics,seo}.yaml`（`overview`）・`docs/RequirementDefinition/DA/02-metrics-and-kpi.md`

**Interfaces:**
- Consumes: Task 7 の `DIST:` の行、Task 9 の `dl_article_file_box`、Task 10 の `form_key = "optin"`
- Produces: 指標 `DIST-downloads`・`DIST-optins`・`GSC-tool-impressions`・`GSC-tool-clicks`・`GSC-tool-queries`

**決まっていること:**
- `DIST:` の行の**テーマごとに最新の版で 1 件**、E-12 を書く（`source: analytics`・`target_ref: "distributable:<theme>"`・本文に `version`・`proposal_id`・`article_path`）。行が無ければ書かない。0 件も 0 と書く（どちらも 0 なら `empty_but_ok`）。期間は GA4 と同じ `<startDate>`〜`<endDate>`（35 日）。
- SQL（`<article_path>` は行の値。形が `/blog/<slug>/` のときだけ使う）:
  ```sql
  SELECT
    countIf(event = 'cta_clicked' AND properties.cta_id IN ('dl_article_file', 'dl_article_file_box')) AS downloads,
    countIf(event = 'form_submitted' AND properties.form_key = 'optin') AS optins
  FROM events
  WHERE event IN ('cta_clicked', 'form_submitted')
    AND properties.$pathname = '<article_path>'
    AND match(properties.$host, '^([a-z0-9-]+\\.)*comegin\\.com$')
    AND toDate(toTimeZone(timestamp, 'Asia/Tokyo')) BETWEEN toDate('<startDate>') AND toDate('<endDate>')
  ```
- 本文に「同意した訪問者だけの件数」と 1 行書く。5 の `file_dl` も 2 つの `cta_id` を数える。
- `seo-auditor`: 今の `dimensions: ["query","page"]` の結果（追加の呼び出しはしない）から、指名と演算子を除いた行のうち、Task 7 の道具系の語を含む行の表示回数・クリック数・行の数を出す。本文に「語の種類ごとの件数」の表（種類の名前は道具系の語。**検索の語そのものは書かない**）を足す。
- DA-02 に 5 つの指標を足し、`CTA-file-dl-7d` の定義を 2 つの `cta_id` に直す。

- [ ] **Step 1: 定義と DA-02 を直す**
- [ ] **Step 2: 確かめる** — Run: `rg -n "DIST-downloads|DIST-optins|GSC-tool-" .claude/agents docs/RequirementDefinition/DA/02-metrics-and-kpi.md` / Expected: 書く側（reporter・auditor）・使う側（`proposal-writer`）・DA-02 のすべてに同じ名前で出る。Run: `cd backend/control-plane && pnpm test tests/definitions` / Expected: PASS
- [ ] **Step 3: 差分を確かめて止まる**

---

### Task 9: 公開サイト — ダウンロードの枠と `/tools/`

**Files:**
- Create: `frontend/verdant-virgo/src/modules/blog/components/ArticleDownloads.astro`・`src/modules/blog/lib/tools.ts`・`src/modules/site-content/tools.ts`・`src/pages/tools/[...page].astro`
- Modify: `src/pages/blog/[slug].astro`・`src/modules/blog/{index.ts,components/ArticleBlocks.astro,lib/files.ts}`・`src/modules/site-content/{cta,blog,seo,nav,sitemap}.ts`・`src/modules/layout/components/SiteFooter.astro`・`src/pages/sitemap.astro`・`src/modules/page-transition/lib/places.ts`
- Test: `tests/modules/blog/lib/tools.test.ts`・`tests/modules/site-content/{cta,sitemap}.test.ts`

**Interfaces:**
- Produces:
  - `toolArticles(articles: readonly Article[]): Article[]`（`blocks` に zip・PDF の `shared.media` がある記事。並びは入力のまま）・`getToolArticles(): Promise<Article[]>`
  - CTA `dl_article_file_box`（`file_dl`・`primary`・`trackView: true`・画面「ブログ記事」）。`dl_article_file_inline` は消す（主 CTA の表示を数える数は変わらない）
  - `ArticleDownloads` の props `{ files: DistributionFile[]; toolsHref: "/tools/" }` と、登録の枠を入れる既定の slot（Task 10 が使う）
  - `sitemapPage(categories, { hasTools: boolean })`

**決まっていること:**
- 枠は `ArticleBlocks` の `after-lead` の先頭（アイキャッチの前）に、配布ファイルのある記事だけ出す。中身は見出し「無料でダウンロードできます」・ファイルごとのダウンロードのリンク（リンク名は本文と同じ「<名前>（<形式・大きさ>）をダウンロード」）・`/tools/` へのリンク「ほかの無料の道具を見る」・slot。飛び先の id（`#article-file`）は枠に移し、本文の末尾のリンクは残す。
- 配布ファイルのある記事では 8-6 に何も出さない。`ArticleBlocks` は `Astro.slots.render("inline-cta")` の結果が空なら、余白の `div` も出さない。
- `/tools/` は `getStaticPaths` で、0 件なら `[]`、1 件以上なら `[{ params: { page: undefined } }]` を返す（0 件のときページができず、サイトマップにも入らない）。並べるのは `ArticleCard`（`variant: "card"`・`level: "h2"`）と、形式の表示（`fileDetail`）。
- 文言（`site-content/tools.ts`）: h1「無料で使える道具」、リード「業務の点検や計画づくりに使える、無料の道具（Agent 用の Plugin）の一覧です。メールアドレスの入力は要りません。」、title「無料で使える道具｜業務の点検・計画づくり | ComeGin」、description「業務の点検や計画づくりに使える、無料の道具（Agent 用の Plugin）の一覧です。中小企業の経営者さま、福祉・介護・教育の事業者さま向けに、使い方の記事と一緒に配布しています。メールアドレスの入力は要りません。」。構造化データはパンくずだけ。
- フッターの列「ComeGin について」の「ブログ」の下に「無料の道具」を足す。`FooterItem` の link に `needsTools?: true` を持たせ、`SiteFooter` が `getToolArticles()` の 0 件のとき外す。
- 色・角丸・余白は既存のトークンと shadcn/ui の `Card`。動きは付けない（読むものを動かさない）。

- [ ] **Step 1: 失敗するテストを書く**
  - `toolArticles`: 「入力: zip か PDF のある記事だけを順のまま返す」／「入力: 画像の shared.media・動画だけの記事は入れない」／「空入力: 空なら空」
  - `cta`: `CTAS.dl_article_file_box` が上の値、`isCtaId("dl_article_file_inline")` が `false`
  - `sitemap`: `hasTools: true` のとき `/tools/` が 1 回だけ出て、`false` のとき出ない
- [ ] **Step 2: 落ちるのを確かめる** — Run: `cd frontend/verdant-virgo && pnpm test` / Expected: 新しいテストだけ FAIL
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを確かめる** — Run: `pnpm test && pnpm exec astro check` / Expected: PASS・新しい誤りが 0 件
- [ ] **Step 5: 開発サーバーで見る** — Run: `pnpm exec astro dev --background` の後、開発の Strapi に zip のある公開記事を置き、1366×768 と 390×844 で、h1 と要点の枠が最初の画面に入り、枠がアイキャッチの前に出ること、`/tools/` に並ぶこと、記事から zip を外すと `/tools/` が 404 になりフッターのリンクが消えることを確かめる。置いた記事は消す
- [ ] **Step 6: 差分を確かめて止まる**

---

### Task 10: 登録の枠とフォーム `optin`

**Files:**
- Create: `frontend/verdant-virgo/src/modules/forms/components/{OptinForm.tsx,OptinFormBlock.astro}`・`tests/modules/forms/{optin,build-config}.test.ts`・`setup/tests/mautic/forms.test.mjs`
- Modify: `src/modules/forms/{index.ts,lib/{build-config,events,mautic,messages}.ts}`・`src/env.d.ts`・`src/pages/blog/[slug].astro`・`src/modules/legal/privacy.ts:14,75-82`・`.env.example`・`setup/index.mjs`・`README.md`、`backend/mautic-system/dev/setup/index.mjs:247,506`・`prod/index.mjs:36,201,254`、`setup/setup.conf.example`

**Interfaces:**
- Consumes: Task 9 の `ArticleDownloads` の slot
- Produces:
  - Mautic のフォーム `optin`（状態のキー `MAUTIC_FORM_ID_OPTIN`）。項目: `email`（必須）・`...TRACKING_FIELDS`・`...CONSENT_FIELDS`
  - `readOptionalFormId(name: "MAUTIC_FORM_ID_OPTIN"): number | null`（空なら `null` と `console.warn`。正の整数でなければ例外）
  - `optinFields(input: { email: string; policyVersion: string; now: string; pageUrl: string; distinctId: string | null }): Record<string, string>`（`email_optin` は必ず `"1"`、`cta_id` は `optin_article_file`）
  - `FormKey = "consult" | "optin"`、`submitToMautic` の `formName` も同じ 2 つ。CTA `optin_article_file`（`ctaType: "optin"`・`secondary`・`trackView: false`）

**決まっていること:**
- 見た目は設計書 6.7 の枠。入力はメールアドレスだけ（ラベル「メールアドレス」・`type="email"`・`autocomplete="email"`）。チェックボックスは置かない。`client:visible`。
- 説明文:「制度の改定などで Plugin を直したときと、ComeGin からのお知らせをお送りします。いつでも停止できます。」ボタンの上に、上の「決めたこと」の表の同意の文（「プライバシーポリシー」は `/legal/privacy/` へのリンク）。
- 状態と文言（`messages.ts` の `OPTIN_TEXT`）: 完了「登録を受け付け、確認のメールをお送りしました。新しい版が出たら、メールでお知らせします。以前に配信を停止された方は、確認のメールのリンクを開くと再開します。」／同じ日の 2 回目「このメールアドレスは、今日すでに登録を受け付けています。」／受付時間外「0時〜8時は登録を受け付けていません。8時以降にお試しください。ダウンロードは今もご利用いただけます。」／失敗は無料相談のフォームと同じ文。
- 送信の順・二重送信の印・受付時間外の判定（送信の直前にもう一度）・読み上げは `ContactForm` と同じ部品（`validateEmail`・`markSent`・`isOutsideServiceHours`・`SendStatusAnnouncer`）を使う。完了はページを移らず、枠の中の見出しにフォーカスを移す。
- 確認のメール（`OPTIN_CONFIRM`。名前 `optin_confirm`・状態のキー `MAUTIC_EMAIL_ID_OPTIN_CONFIRM`）: 無料相談の自動返信（`CONSULT_AUTO_REPLY`・`ensureAutoReply`）と同じ仕組みを、2 つの定義を順に処理する形に広げて使う。差出人の名前・返信先は無料相談と同じ。入力の値は差し込まない。HTML ではリンクを `<a href="{resubscribe_url}">` にし、テキストでは URL をそのまま書く。
  - 件名「【ComeGin】お知らせメールの登録を受け付けました」
  - 段落 1「お知らせメールにご登録いただき、ありがとうございます。」「新しい版が出たときと、ComeGin からのお知らせをお送りします。」
  - 段落 2「以前に配信を停止された方は、次のリンクを開くと配信を再開します。」＋リンク「配信を再開する」（`{resubscribe_url}`）＋「0時〜8時は開けません。8時以降にお試しください。」
  - 段落 3「配信は、いつでも次のリンクから停止できます。お心当たりがない場合も、こちらから停止してください。」＋リンク「配信を停止する」（`{unsubscribe_url}`）
  - 段落 4 は無料相談の自動返信の「ご不明な点は…」と「ComeGin」に合わせる
- リンクを開いた後の画面の文（Mautic の設定の「Resubscribed confirmation message」）は、上流の既定が英語。今の配信停止の文言と同じ扱い（本番は画面で設定する手順〈`prod/index.mjs:65-80`〉、開発は今の設定の仕方）に合わせて日本語にする:「|EMAIL| への配信を再開しました。お間違いの場合は、<a href='|URL|'>こちらから停止</a>できます。」
- 計測は `createFormEvents("optin", …)`。イベントにメールアドレスを入れない。
- 本番の Mautic の初期設定の API 認証情報は、済んだ後に消してある。新しい `MAUTIC_FORM_ID_OPTIN` が状態に無いとき、今の `manual("setup-client", …)` の案内がそのまま出るように `SETUP_RESULT_KEYS` に足す。
- 開発・本番の公開サイトの setup は、`MAUTIC_FORM_ID_OPTIN` が無くても止めず「登録の枠が出ない」と知らせる。
- プライバシーポリシーの (2)（2026-10-20 に消した手順書のフォームの説明）を「配布ファイルの記事の登録の枠」に置き換える（取得するもの: メールアドレス・同意の記録）。(6) と利用目的は今の文のまま。最終改定日は公開する日に人が入れ、公開サイトと consent-api の `CONSENT_POLICY_VERSION` も同じ日付にする（Task 12 の手順に書く）。

- [ ] **Step 1: 失敗するテストを書く**
  - `optinFields`: 「入力: email_optin は 1 で、同意の日時・版・ページが入る」（`toEqual` で全体を比べる）／「空入力: distinctId が null なら項目を入れない」
  - `readOptionalFormId`: 「空入力: 未設定なら配信用のビルドでも null」／「入力: 0・abc は例外」
  - `events`: 「入力: optin の form_submitted に form_key が optin で入り、メールアドレスが入らない」
  - 文言: `OPTIN_TEXT.heading`・`button` が決まりのとおりで、`description` が「ComeGin からのお知らせ」と「いつでも停止できます」を、`done` が「配信を停止された方」と「確認のメールのリンク」を含む
  - `setup/tests/mautic/forms.test.mjs`: 「入力: consult があり optin が無ければ optin だけを作り、2 つの ID を状態に置く」／「入力: 2 つともあれば作らない」／「入力: optin の項目に company・lastname が無い」／「入力: optin のアクションに email.send.lead があり、`lead.remove_do_not_contact` は無い」／「入力: 確認のメールの HTML とテキストの両方に `{resubscribe_url}` と `{unsubscribe_url}` がある」／「入力: consult の自動返信の動きは変わらない」
- [ ] **Step 2: 落ちるのを確かめる** — Run: `cd frontend/verdant-virgo && pnpm test`、`cd setup && pnpm test` / Expected: 新しいテストだけ FAIL
- [ ] **Step 3: 実装する**
- [ ] **Step 4: 通るのを確かめる** — Run: 上の 2 つと `pnpm exec astro check` / Expected: PASS
- [ ] **Step 5: 開発スタックで通す** — `node setup/setup.mjs --target dev --only mautic` でフォームを作り、`node setup/frontend.mjs --target dev` で ID を写す。記事の枠から `it-optin@example.com` で登録し、開発の Mautic でコンタクトの `email_optin` が 1、`email-optin` のセグメントに入ることを確かめ、確認のメールが MailHog に届くことを確かめる。続けて、メールの停止のリンクを開いてセグメントから外れること、もう一度登録しただけでは戻らないが確認のメールは届くこと、その再開のリンクを開くとセグメントに戻ることを確かめ（セグメントの反映は `segments:update`）、コンタクトを消す。端末の時計を 0 時台にした Playwright の画面で、受付時間外の案内が出てダウンロードのリンクは押せることを確かめる
- [ ] **Step 6: 差分を確かめて止まる**

---

### Task 11: 1 周の結合テストと a11y の検査

**Files:**
- Modify: `backend/control-plane/integration/improvement-cycle.test.ts`・`integration/helpers/{cycle-fixture,dev-cms}.ts`・`integration/README.md`・`frontend/verdant-virgo/e2e/a11y/{structure,forms}.spec.ts`・`e2e/flows/blog.spec.ts`

**Interfaces:**
- Consumes: Task 1〜10 のすべて

**決まっていること:**
- 開発の Strapi と Mautic は本物、Agent SDK・GitHub・公開サイトは今のモックを使う。作ったものはテストの最後に消す（今の `local.add`）。
- 今の `campaign` の枝は、公開済みの記事を紹介する新しい形に直す。旧い形（`PRP-2026-0007`）は別の短いテストにする。
- 公開サイトの検査は書くところまで行う。`pnpm a11y:ci` はビルドを含むので、実行は人（Task 12 の手順）。

- [ ] **Step 1: 結合テストを書く**
  - 「正常系: distributable の v1 が、下書き → アップロード → OK → 公開 → 配信 → 確かめ済みになり、DIST: の行に出る」
  - 「正常系: v2（Plugin の変更: なし）は carry_over で zip が残り、公開しただけでは executed のまま、配信を確かめると confirmed」
  - 「正常系: その記事を紹介する email_campaign が、記事を作らずに送信まで進む」
  - 「正常系: PRP-2026-0007 の形（紹介する記事の行なし・下書きの記事つき）が、送信まで進む」
  - 「異常系: v2 で carry_over を書き忘れると OK できない」
- [ ] **Step 2: 実行する** — Run: `cd backend/control-plane && pnpm test:integration integration/improvement-cycle.test.ts` / Expected: PASS（開発スタックの起動が前提。落ちたら `node setup/setup.mjs --target dev --check` で状態を見る）
- [ ] **Step 3: 公開サイトの検査を足す** — `structure`: 配布ファイルのある記事で、枠の見出しの段が飛ばない・`#article-file` が 1 つ。`forms`: 登録の枠の空の送信で入力欄にフォーカスが移り、エラーが読まれる・初めからチェックの入った入力が無い。`blog`: `/tools/` から記事へ移れる
- [ ] **Step 4: 差分を確かめて止まる**

---

### Task 12: 文書と本番への入れ方

**Files:**
- Modify: `docs/RequirementDefinition/AA/05-application-decisions.md`（ADR-39 と一覧、ADR-36・37 の注記）・`AA/04-recursive-improvement-loop.md`（2.2・3.1）・`AA/03-agent-architecture.md`・`BA/04-business-processes.md`・`TA/07-onprem-control-plane.md`・`docs/DetailedDesign/06-proposal-loop-flows.md`・`02-public-path-flows.md`（フォーム `optin`）・`docs/BasicDesign/DesignSpec/website/01-content-spec.md`・`04-accessibility-spec.md`・`docs/superpowers/specs/2026-11-09-improvement-cycle-design.md` と `2026-12-24-campaign-auto-send-design.md`（該当箇所の注記）・`docs/runbooks/03-manual-improvement-cycle.md`・`ops/README.md`・`backend/control-plane/README.md`・`setup/{README,manual-steps,00-setup-overview,10-article-publishing}.md`・`onprem/README.md`・`cloud/README.md`・`docs/README.md`・`.claude/CLAUDE.md`（エージェント定義 13 本 → 14 本、フォームの説明）

**決まっていること:**
- ADR-39 の決定: 配布物の独立・誰でもダウンロード・登録の枠の文言と送り先・`/tools/`・エージェントの分け方・改訂のお知らせの約束・版の識別子・`PRP-2026-0007` の旧い形・ダブルオプトインを入れない理由・配信の再開を、入力ではなく確認のメールのリンクで行う理由。
- runbook 03: ③ の手順に `cycle-distributable` を足し、順を Task 2 の順に直す。改訂を配信した後に `daily-observe-analytics` を動かさないとお知らせが起票されないこと、`SUMMARY` の「改訂のお知らせが未起票」の見方、「`distributable` は『実行した』の後、配信を確かめるまで実行済みのまま」を書く。
- 本番への入れ方（`setup/manual-steps.md` に節を足す。**この順番**。すべて人が行う）:
  1. PR をマージし、main のチェックアウトの更新 → 監視アプリの再ビルドと再起動を**続けて**行う（間を空けると、古い監視アプリが新しい `ops/approval-checklists.yaml` と定期実行の定義を読めず、OK と起動が止まる）
  2. 本番の Mautic の初期設定の API 認証情報を作り直し、`node setup/setup.mjs --target prod --only mautic-prod`（フォーム `optin` と確認のメール）。画面の設定（再開の後の文）も入れる。終わったら認証情報を消す
  3. プライバシーポリシーの最終改定日と、公開サイト・consent-api の `CONSENT_POLICY_VERSION` を同じ日付にする（consent-api の配信が要る。Cookie の同意の版も変わるので、訪問者にバナーがもう一度出ることがある）
  4. `node setup/frontend.mjs --target prod` → `pnpm lh`（SEO 1.0）・`pnpm a11y:ci`（重大 0）→ 公開サイトの配信
  5. 本番の枠から自分のアドレスで登録し、確認のメールが届き、`email-optin` の件数が 1 増えることを確かめる。停止のリンク → 再登録 → 再開のリンクも 1 回通す

- [ ] **Step 1: 文書を直す**
- [ ] **Step 2: 抜けを確かめる** — Run: `rg -n "campaign-planner|cycle-campaign|email_campaign" docs ops setup cloud onprem backend/control-plane/README.md .claude/CLAUDE.md -g '!docs/superpowers/plans' -g '!docs/audits' -g '!docs/proposals/PRP-*'` / Expected: 「記事や Plugin を作る」と書いた所が、旧い形・過去の決定の説明のほかに残っていない
- [ ] **Step 3: 全体を確かめる** — Run: `backend/control-plane`・`frontend/next-js`・`frontend/verdant-virgo`・`setup` の `pnpm test` と、前の 2 つの `pnpm typecheck` / Expected: すべて PASS
- [ ] **Step 4: 差分を確かめて止まる**
