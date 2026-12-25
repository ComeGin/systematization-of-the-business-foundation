# 市場調査を ICP・入口・提携先に向ける 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 改善ループの市場調査（キーワード調査・競合調査）と、その出力を使う企画・初稿を、読者 A（ICP）・B（入口）・D（提携先）に向ける。

**Architecture:** Strapi の `E-01` に `audience` を足し、`keyword-researcher` が読者の枠でシードを選んで値を書く。`content-planner`・`content-writer` はその値で切り口を変える。`knowledge-scout` に月 1 回の定期実行を足し、ICP・提携先の SERP の競合と公的な出典を `E-12`（`source: market`）に残す。コードはスキーマ 1 つだけで、残りはエージェント定義・定期実行の定義・Context・設計書の文章の変更である。

**Tech Stack:** Strapi 5（content type の schema.json）、Claude Code のエージェント定義（Markdown＋frontmatter）、監視アプリの定期実行（`ops/schedules/*.yaml`）、OpenSEO の Context（JSON）。

**Spec:** `docs/superpowers/specs/2026-12-25-icp-market-research-design.md`（各タスクの「仕様」は、この設計書の節番号を指す。実装の前に該当する節を読む）

## Global Constraints

- 文書・コメント・定義はすべて日本語。既存の文体（です・ます ではなく だ・である の定義文、`（2026-12-25 に追加）` の注記）に合わせる。
- `audience` の値は `midsize_owner`・`small_owner`・`field_staff`・`welfare_partner` の 4 つ。必須にしない・既定値を持たない。
- シードの枠は A（`midsize_owner`）4・B（`small_owner`）2・C（`field_staff`）2・D（`welfare_partner`）2。
- KD の上限: `field_staff` は 30 以下を先（30 超は自社の運用記録で書ける見込みがあるときだけ）。A・B・D は 45 まで。45 以下が無い A・B・D の枠は空けたまま（C で埋めない）。
- `keyword-researcher` の 1 回の費用上限は 1,200 クレジット。`get_domain_keyword_suggestions` は許可リストから外す。`knowledge-scout` は 2,000 のまま。月次の調査の見積もりは 1,650。
- どの語・企画・記事にも「大阪」「大阪府」を入れない。Context の `writing_preferences` は変えない。
- `welfare_partner` は事業者の経営・管理側の語だけ。利用者本人・家族向けの語は候補にしない。
- 新しい定期実行: `monthly-market-research`、`cron: "30 3 15 * *"`（毎月 15 日 03:30 JST）。
- **リポジトリの規則（`.claude/rules/`）が計画の TDD より優先する。** テストコードを書かない・実行しない。`pnpm build`・`sam build`・デプロイ・本番の setup を実行しない。**git の書き込み（commit・push・ブランチ作成）をしない**。各タスクの最後は「変更の確認（`git diff --stat`）」までで、コミットは人が行う。
- `.env`・`samconfig.toml`・`secrets/` を読まない。再帰検索は `rg` を使う。

## Review Focus

1. **「大阪」の混入**: 既存の定義・プロンプトに地域語の例が残っていないか。→ Task 3・4・5 の確認で `rg -n "大阪" <変更したファイル>` が、禁止を書いた行だけを返すこと。
2. **古い Strapi に `audience` を送る**: Strapi の再起動より前に新しい定義が動くと、作成が失敗する。→ Task 6 の手順書（`setup/` ではなく PR の説明と `onprem/README.md`）に順番を書く。Task 1 の確認で、開発の Strapi が `audience` を受け付けることを確かめる手順を書く。
3. **バックアップで消えた月次の `E-12`**: 30 日より前の観測は作業場から外れる。→ Task 3 の手順で「無ければ読まずに進む」と明記する。
4. **0 件の SERP**: 外した結果、競合が 0 件でも SERP ごとの `E-12` を `empty_but_ok` で書く。→ Task 5 の定義に明記し、確認で `rg -n "empty_but_ok"` が該当の行を返すこと。
5. **費用の見積もりの不一致**: 定義・プロンプト・設計書で 1,200／1,650／2,000 が食い違わないこと。→ Task 7 の確認で `rg -n "2,000|1,200|1,650"` を変更したファイルに当て、設計書の 6.3・6.4 と一致させる。

---

### Task 1: Strapi の `E-01` に `audience` を足す

**仕様:** 設計書の 6.1・6.2

**Files:**
- Modify: `backend/strapi-system/src/api/keyword/content-types/keyword/schema.json`（`intent_code` の後に `audience` を足す）
- Modify: `backend/strapi-system/types/generated/contentTypes.d.ts`（`api::keyword.keyword` の `attributes`。キーは英字順なので `articles` の後・`content_plans` の前）
- Modify: `docs/RequirementDefinition/DA/01-conceptual-data-model.md:164`（主要属性に `audience` を足し、「読者の定義の正本は OpenSEO の Context の `business_overview`（`onprem/openseo/project-context.json`）。2026-12-25 に追加」と注記）

**Interfaces:**
- Produces: `E-01` の属性 `audience`（`midsize_owner | small_owner | field_staff | welfare_partner | null`）。MCP では `create_keyword`・`update_keyword` の `data.audience`、`list_keyword` の絞り込み `filters[audience][$eq]` として使う。

- [ ] **Step 1: schema.json に `audience` を足す**
  `{ "type": "enumeration", "enum": ["midsize_owner", "small_owner", "field_staff", "welfare_partner"] }`。`required`・`default` は書かない。

- [ ] **Step 2: 型の生成ファイルを更新する**
  まず `backend/strapi-system` で `pnpm strapi ts:generate-types` を試す（ビルドではない）。失敗したら、既存の `intent_code` と同じ形で手で書く:
  `audience: Schema.Attribute.Enumeration<['midsize_owner', 'small_owner', 'field_staff', 'welfare_partner']>;`

- [ ] **Step 3: 確かめる**
  Run: `node -e "const s=require('/home/kamegin/ComeGin/systematization-of-the-business-foundation/backend/strapi-system/src/api/keyword/content-types/keyword/schema.json');console.log(JSON.stringify(s.attributes.audience))"`
  Expected: `{"type":"enumeration","enum":["midsize_owner","small_owner","field_staff","welfare_partner"]}`
  Run: `git -C /home/kamegin/ComeGin/systematization-of-the-business-foundation diff --stat -- backend/strapi-system docs/RequirementDefinition/DA`
  Expected: 3 ファイルだけ。`contentTypes.d.ts` の差分は `audience` の数行だけ（生成で他の型が動いていたら、`audience` 以外を戻す）。

- [ ] **Step 4: DA-01 を更新する**（Files の注記のとおり）

### Task 2: OpenSEO の Context の正本を改める

**仕様:** 設計書の 6.6

**Files:**
- Modify: `onprem/openseo/project-context.json`（`sections.current_goal` の「優先する順」の 2 と 4、`customSections[slug=operating-rules].content`）

**Interfaces:**
- Produces: Context の `current_goal` に読者の枠（A 4・B 2・C 2・D 2）と、A・B・D は KD 45 まで、の記述。`operating-rules` に「キーワードには読者（A〜D）を 1 つ付ける。どの語にも『大阪』を入れない」。Task 3 の定義がこの文言を前提にする。

- [ ] **Step 1: `current_goal` の 2 と 4 を書き直す**
  2) を「新しい記事の語は読者ごとの枠で選ぶ（A 中規模企業の経営者 4・B 小規模事業者 2・C 現場・技術 2・D 提携先 2）。C は KD 30 以下、A・B・D は KD 45 まで。」に続けて既存の C の語の例（n8n・chatwoot など）と A の語の例（費用・人手不足・業務の見える化・補助金）を残す。4) は D の語の向き（記録・請求・送迎・工賃・見守り機器・シフト・介護ソフトの効果）を残し、「事業者の経営・管理側の語に限る」を足す。`business_overview`・`writing_preferences`・`competitors` は変えない。

- [ ] **Step 2: `operating-rules` に 1 行足す**

- [ ] **Step 3: 確かめる**
  Run: `node -e "const c=require('/home/kamegin/ComeGin/systematization-of-the-business-foundation/onprem/openseo/project-context.json');console.log(c.sections.current_goal.includes('KD 45'), c.customSections[0].content.includes('大阪'))"`
  Expected: `true true`（JSON として読めること）

### Task 3: `keyword-researcher` を読者の枠と費用 1,200 に改める

**仕様:** 設計書の 6.3・6.4 の手順 6

**Files:**
- Modify: `.claude/agents/keyword-researcher.md`（frontmatter の `tools`・「取得の範囲と費用の上限」・手順 1〜6・「書いてはいけないもの」・「最終出力」）
- Modify: `ops/schedules/weekly-keyword-research.yaml`（`description`・`prompt`・`overview`・`io.writes`）
- Modify: `docs/RequirementDefinition/AA/03-agent-architecture.md:104`（2.4 の表の `keyword-researcher` の行から `get_domain_keyword_suggestions` を消す）と `:180`（上限を「見積もり 1,200 クレジットまで（2026-12-25 に 2,000 から下げた。設計書の 6.3）」に）・`:181`（`knowledge-scout` の行の「同上」を「見積もり 2,000 クレジットまで。超えるなら `R2` の承認」と書き下す。180 行を変えると「同上」の意味が変わるため）
- Modify: `docs/RequirementDefinition/AA/05-application-decisions.md:478` 付近（ADR-10 の内訳に「`keyword-researcher` は 1 回 1,200（2026-12-25）」を一行足す。2,000 の決まりは `knowledge-scout` に残る）
- Modify: `ops/README.md:55`（「1 回 1,200 クレジットまで」）

**Interfaces:**
- Consumes: Task 1 の `audience` の値。Task 5 の SERP ごとの `E-12`（`docs/audits/market/AUD-<西暦>-<月>15-market-*.md`、`target_ref: "market serp=<語句>"`、本文の「(d)」の見出し）。
- Produces: 新しい `E-01` に `audience` が必ず付く。`SUMMARY:` に `A n・B n・C n・D n` と空いた枠。

- [ ] **Step 1: frontmatter の `tools` から `mcp__openseo__get_domain_keyword_suggestions` を消す**

- [ ] **Step 2: 「取得の範囲と費用の上限」を改める**
  表の費用を「見積もり 1,200 クレジットまで」に。内訳の段落を `research_keywords` 10 シード 1,000・`get_serp_results` 20 語 100・`get_keyword_metrics` 1 回 100 に書き換え、`get_domain_keyword_suggestions` の記述（300・2 回まで）を消す。

- [ ] **Step 3: 手順を改める**（設計書 6.3 の箇条をそのまま定義の手順に落とす）
  - 手順 1 に、月次の調査の結果を読む一文: 今月と先月の 15 日の分だけを `docs/audits/market/AUD-<西暦>-<月>15-market-*.md` で Glob し（ディレクトリ全体を Glob しない）、`target_ref` が `market serp=` のものの本文 (d) を読む。**無ければ読まずに進む**（30 日より前は作業場から外れている）。
  - 手順 2 のシードの優先順を、6.1 の表（読者・語の向き・例）と枠 4・2・2・2 に置き換える。既存の 1〜4 の順番は「`field_staff` の 2 個の選び方」として残す。
  - 手順 3 の KD の規則を Global Constraints のとおりに。空いた枠の扱い（C で埋めない・SUMMARY に書く・次の週は別の向きから）。
  - 手順に「読者の決め方」（1 語 1 読者。迷ったら SERP の上位のページが誰向けかで決める）を足す。
  - 手順 5・6 に `audience` を足す（作成の項目、空なら `update_keyword` で埋める。1 回 20 件まで）。

- [ ] **Step 4: 「書いてはいけないもの」に 2 つ足す**（「大阪」「大阪府」を含む `phrase`／`welfare_partner` で利用者・家族向けの語）。**`audience` を持たない新しい `E-01`** も足す。

- [ ] **Step 5: 「最終出力」の例を改める**（`SUMMARY: キーワード候補を 10 件作成し 4 件の読者を埋めた（A 4・B 2・C 2・D 2。空いた枠なし）。調査系の呼び出しは 4 回、見積もり約 1,200 クレジット`）

- [ ] **Step 6: `weekly-keyword-research.yaml` を改める**
  `prompt` の「取得の範囲と費用の上限（変えない）」に、読者の枠 4・2・2・2、KD の規則、「費用: 1,200 クレジット」、「大阪・大阪府を語に入れない」、「`audience` を必ず書く」を足し、2,000 の行を 1,200 に。`description`・`overview` の 2,000 も 1,200 に。`io.writes` の E-01 の行に `audience` を足し、`io.reads` に「月次の市場調査の E-12（docs/audits/market/。今月と先月の 15 日の分）」を足す。

- [ ] **Step 7: 確かめる**
  Run: `cd /home/kamegin/ComeGin/systematization-of-the-business-foundation/backend/control-plane && node --input-type=module -e "import {parse} from 'yaml';import {readFileSync} from 'node:fs';const y=parse(readFileSync('../../ops/schedules/weekly-keyword-research.yaml','utf8'));console.log(y.id,y.cron,y.prompt.includes('1,200'),y.prompt.includes('2,000'))"`
  Expected: `weekly-keyword-research 30 2 * * 1 true false`
  Run: `rg -n "get_domain_keyword_suggestions|2,000|大阪" /home/kamegin/ComeGin/systematization-of-the-business-foundation/.claude/agents/keyword-researcher.md`
  Expected: `get_domain_keyword_suggestions` と `2,000` は 0 行。`大阪` は禁止を書いた行だけ。

### Task 4: `content-planner` と `content-writer` に読者の切り口を足す

**仕様:** 設計書の 6.5

**Files:**
- Modify: `.claude/agents/content-planner.md`（手順 2 の切り口に `audience` の 4 つを足す。「企画で守る Google 検索の方針」に「`title_draft` に『大阪』を入れない」）
- Modify: `ops/schedules/weekly-content-plan.yaml`（`prompt` の「取得の範囲（変えない）」に「キーワードの `audience` で切り口を決める。`welfare_partner` の統計は月次の市場調査の E-12 の出典だけを使い、無ければ R4」の 1 行。`io.reads` に `docs/audits/market/` を足す）
- Modify: `.claude/agents/content-writer.md`（手順 1 の後に、`audience` で冒頭の問いと語り口を変える一段と、`welfare_partner` の統計は構成案の出典だけを使う一文）

**Interfaces:**
- Consumes: Task 1 の `audience`。Task 5 の SERP の `E-12` の本文 (c)（出典の URL・発行元・年度）と `audit_id`。

- [ ] **Step 1: `content-planner.md` を改める**
  手順 2 を「`intent_code` と `audience` で決める」にし、設計書 6.5 の 4 つの向きを箇条で足す。`welfare_partner` の出典の取り方（`docs/audits/market/` の今月・先月 15 日の `welfare_partner` の SERP の `E-12` の本文 (c)。構成案の見出しの下に URL・発行元・年度・`audit_id`。無い見出しは「R4 の素材が必要」・`assignee_role: R4`）。`audience` が空なら従来どおり。

- [ ] **Step 2: `weekly-content-plan.yaml` を改める**

- [ ] **Step 3: `content-writer.md` を改める**（読者の 4 つの向きは Context の「読者」の「何を見るか」と同じ言葉で書く）

- [ ] **Step 4: 確かめる**
  Run: `cd /home/kamegin/ComeGin/systematization-of-the-business-foundation && rg -n "audience" .claude/agents/content-planner.md .claude/agents/content-writer.md ops/schedules/weekly-content-plan.yaml | wc -l && rg -n "大阪" .claude/agents/content-planner.md .claude/agents/content-writer.md`
  Expected: 1 行目は 3 以上。`大阪` は禁止を書いた行だけ。yaml は Task 3 の Step 7 と同じ方法で読めること。

### Task 5: `knowledge-scout` に月 1 回の定期実行を足す

**仕様:** 設計書の 6.4

**Files:**
- Create: `ops/schedules/monthly-market-research.yaml`
- Modify: `.claude/agents/knowledge-scout.md`（frontmatter の `tools` に `mcp__strapi-prod__list_keyword, mcp__strapi-prod__get_keyword` を足す。「出力」の表に SERP ごとの `E-12` を足す。「定期実行のとき」の節を足す。「市場データの E-12」の `metrics` の表に `MARKET-serp-competitors`・`MARKET-serp-candidates` を足す）
- Modify: `docs/audits/README.md:66` 付近（`target_ref` の例の表に `"market serp=<語句>"` と `"market domain=<ドメイン>"` の行）
- Modify: `docs/RequirementDefinition/AA/03-agent-architecture.md:56`（`knowledge-scout` の Strapi を「`strapi-prod` の keyword の参照だけ（2026-12-25）」に）・`:105`（許可するツールに Strapi の参照 2 つ）・`:20` は変えない

`ops/mcp-registry.yaml` は変えない（control-plane は実行ごとにエージェントの `tools` に出てくる `mcp__<name>__` の登録だけを組み立てる。`strapi-prod` は登録済み）。

**Interfaces:**
- Consumes: Task 1 の `audience`（`list_keyword` の `filters[audience][$eq]`）。
- Produces: 毎月 15 日の `docs/audits/market/AUD-<西暦>-<月>15-market-<連番>.md`。SERP ごとが 2 ファイル（`target_ref: "market serp=<語句>"`、`metrics` は `MARKET-serp-competitors`・`MARKET-serp-candidates`、本文に見出し「(a) 上位の顔ぶれ」「(b) 競合の一覧に足す・外す候補」「(c) 提携先の業界の課題と出典」〈`welfare_partner` の語だけ〉「(d) 次の週の語の候補」）と、競合ドメインごとが 0〜3 ファイル。Task 3・4 はこの見出し名で読む。

- [ ] **Step 1: `monthly-market-research.yaml` を作る**
  既存の `weekly-observe-serp-audit.yaml` と同じ項目の並び。`id: monthly-market-research`、`enabled: true`、`cron: "30 3 15 * *"`、`kind: agent`、`agent: knowledge-scout`、`builtin: null`、`after: []`、`timeout_sec: 1200`、`max_turns: 60`、`stage: observe`。`prompt` は設計書 6.4 の手順 1〜5 を「取得の範囲と費用の上限（変えない）」付きで書く（`find_serp_competitors` 2 回・ドメイン 3 件まで・見積もり 1,650・再試行しない・外す相手・0 件ならドメインを調べない・`docs/knowledge/` に書かない・Context を書き換えない）。`overview`・`io`（reads: Strapi の E-01〈参照〉・OpenSEO の SERP の競合とドメイン概要〈費用が出る〉・Web の公的な出典／writes: E-12〈docs/audits/market/〉／does_not_write: Context の競合の一覧・調査メモ〈docs/knowledge/〉・E-01）。

- [ ] **Step 2: `knowledge-scout.md` を改める**
  「定期実行のとき（`monthly-market-research`。2026-12-25）」の節: プロンプトの手順が「取得の範囲と費用の上限」の優先順位より先に効くこと、SERP ごとの `E-12` の書き方（0 件でも `empty_but_ok`、本文の (a)〜(d) の見出し、(c) は URL・発行元・年度、個人名を書かない）。「書いてよいのは、この 2 か所だけ」を、定期実行では `docs/audits/market/` だけ、に。

- [ ] **Step 3: 設計書（AA-03・audits README）を改める**

- [ ] **Step 4: 確かめる**
  Run: `cd /home/kamegin/ComeGin/systematization-of-the-business-foundation/backend/control-plane && node --input-type=module -e "import {parse} from 'yaml';import {readFileSync} from 'node:fs';const y=parse(readFileSync('../../ops/schedules/monthly-market-research.yaml','utf8'));console.log(y.id,y.cron,y.agent,y.stage,y.enabled,y.prompt.includes('1,650'))"`
  Expected: `monthly-market-research 30 3 15 * * knowledge-scout observe true true`
  Run: `rg -n "empty_but_ok|market serp=" /home/kamegin/ComeGin/systematization-of-the-business-foundation/.claude/agents/knowledge-scout.md`
  Expected: 定期実行の節に両方がある。

### Task 6: 運用の文書と反映の手順

**仕様:** 設計書の 6.4（`ops/README.md`）・6.7・7 節

**Files:**
- Modify: `ops/README.md:131`（`knowledge-scout` を「毎月 15 日 03:30 の `monthly-market-research`。手で起動して競合を指定する使い方も残る」に）、定期実行の一覧（`monthly-analysis` の行の近くに `monthly-market-research` の行）、時刻の表（103 行の近くに「毎月 15 日 03:30 | `monthly-market-research` | 03:50」）
- Modify: `onprem/README.md:169` の「OpenSEO の Context（正本）」に一行（2026-12-25 に読者の枠と「大阪を入れない」を足した。反映は setup の openseo）
- Modify: `onprem/README.md` の Strapi のビルドの段落（78 行の後）に、「keyword に `audience` を足したとき（2026-12-25）」の段落: マージ後、**次の月曜 02:30 の `weekly-keyword-research` より前に** `node onprem/build.mjs strapi` → `sudo systemctl restart comegin-strapi`、管理画面で keyword に `audience` が出ることを確かめる。間に合わないなら監視アプリで `weekly-keyword-research` を止めておく。その後 setup の openseo（`--target prod --phase google`）で Context を反映する

- [ ] **Step 1: `ops/README.md` を改める**
- [ ] **Step 2: `onprem/README.md` を改める**
- [ ] **Step 3: 確かめる**
  Run: `rg -n "monthly-market-research" /home/kamegin/ComeGin/systematization-of-the-business-foundation/ops/README.md && rg -n "audience" /home/kamegin/ComeGin/systematization-of-the-business-foundation/onprem/README.md`
  Expected: `ops/README.md` に 3 行（表・一覧・時刻）、`onprem/README.md` に 1 行以上。

### Task 7: 全体の突き合わせ

**仕様:** 設計書の全体（3 節の失敗とみなすこと）

- [ ] **Step 1: 費用の数字を突き合わせる**
  Run: `cd /home/kamegin/ComeGin/systematization-of-the-business-foundation && rg -n "2,000|1,200|1,650" .claude/agents/keyword-researcher.md .claude/agents/knowledge-scout.md ops/schedules/weekly-keyword-research.yaml ops/schedules/monthly-market-research.yaml ops/README.md`
  Expected: `keyword-researcher` 系は 1,200 だけ、`knowledge-scout` 系は 2,000（上限）と 1,650（月次の見積もり）。

- [ ] **Step 2: 地域語を突き合わせる**
  Run: `rg -n "大阪" .claude/agents/ ops/schedules/`（リポジトリのルートで）
  Expected: 禁止を書いた行と、既存の行（`campaign-planner.md`・`proposal-writer.md`・`cycle-campaign.yaml` の既存の記述）だけ。新しく例として地域語を書いた行が無い。

- [ ] **Step 3: 変更の一覧を出す**
  Run: `git -C /home/kamegin/ComeGin/systematization-of-the-business-foundation status --short`
  Expected: Task 1〜6 の Files に挙げたファイルと、設計書・この計画だけ。コミットは人が行う（PR の説明に onprem/README.md の反映の順番を写す）。
