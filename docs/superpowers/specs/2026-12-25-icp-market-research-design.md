# 市場調査を ICP・入口・提携先に向ける（設計）

- 日付: 2026-12-25
- 状態: 設計（ユーザーの承認待ち）。レビュー（builder check）の指摘 5 件を反映済み（1・2 はユーザーの決定、3〜5 は設計時の判断）
- 対象: 改善ループの市場調査（`agent/keyword-researcher`〈CAP-02〉・`agent/knowledge-scout`〈CAP-16〉）と、その出力を使う `agent/content-planner`〈CAP-03〉・`agent/content-writer`〈CAP-04〉、OpenSEO の Context の正本、Strapi の `E-01`

## 1. 目的と理由

ユーザーの依頼（2026-12-25）: 改善ループの OpenSEO による市場調査を、次のリードを獲得できるように調整する。

- **ICP（主標的）**: 大阪府の中規模企業（従業員 21〜100 人）のうち、DX 推進の独立部署を持たず、DX を「必要と思うが取り組めていない」企業（推計 約 11,000 者）。経営者が自ら推進役を担う意思がある。
- **入口**: 大阪府の小規模事業者（20 人以下。相談先がなく、小さく試したい）。
- **業務提携（増やしたい）**: 福祉・介護・教育事業を行う中小企業／社会福祉法人／非営利団体。

この文章は OpenSEO の Context の正本（`onprem/openseo/project-context.json` の `business_overview`）に**もう一字一句入っている**。足りないのは、それを読んで動くエージェントの側である（2026-12-25 の調査）。

- `keyword-researcher` のシードを選ぶ順番（2026-12-10 に追加）は、1 番目が自社で動かす仕組みの名前（n8n・Chatwoot など）で、主に技術者（読者 C）が来る語である。ICP の経営者（読者 A）が調べる語は、Context の `current_goal` に「候補に入れる」とあるだけで、エージェントの定義には順番も枠も無い。
- Context の競合 8 件は、技術の語（n8n 使い方など）の SERP から拾った技術系のメディアだけである。
- `knowledge-scout` には定期実行が無く（`ops/README.md` の 131 行。管理者の指示で起動）、`docs/audits/market/` は空で、一度も実行されていない。提携先の業界を調べる手順も無い。
- `E-01` には「どの読者に向けた語か」の項目が無い。`R2` が採否を決めるときに ICP に合うかが見えず、後から「ICP 向けの語がどれだけ採用・記事化されたか」も数えられない。

## 2. 決まったこと（ユーザーの決定）

- **地域は営業だけで絞る（2026-12-25。案 (a)）。** 記事・サービスページは全国向けのままにする。「大阪」「大阪府」をシードにも記事にも入れない。Context の `writing_preferences` の「どちらの記事でも『大阪府』とは書かない」と、`knowledge-scout` のローカル SEO の対象外は、**変えない**。ICP には、経営者・店主・提携先が調べる**悩みと業務の語**で寄せる。
- **作り方は案 ②（2026-12-25）。** エージェントの定義の書き換えに加えて、`E-01` に「読者」の項目を足し、`knowledge-scout` に月 1 回の定期実行を足す（6 節）。

## 3. 目標・目標にしないこと・失敗とみなすこと

**目標**

1. 週 1 回のキーワード調査が、読者 A・B・D に向けた語を、毎回決まった数だけ候補にする。
2. すべての新しい `E-01` に読者（`audience`）が付き、`R2` が Strapi の管理画面で読者ごとに絞り込める。
3. 企画（`E-03`）と初稿（`E-04` の下書き）が、キーワードの読者に合った切り口と語り口で書かれる。
4. 月 1 回、ICP・提携先の語の SERP で上位にいる相手を競合として調べ、`E-12`（`source: market`）と調査メモに残す。

**目標にしないこと**

- 相談の申込みが ICP かどうかを測る仕組み（フォームに従業員数を足すなど）。今回は調査の向きだけを変える。
- 広告・ローカル SEO・Google ビジネスプロフィール（案 (a) と運用の決まりによる）。
- Context の競合の一覧の自動更新。`knowledge-scout` は調査メモで「差し替えの候補」を出すだけで、正本の書き換えは人が行う。
- 既存の記事の書き直し（Context の優先順位 1 のまま。今回の範囲の外）。
- 1 回の費用の上限（2,000 クレジット）を上げること。

**失敗とみなすこと（動いていても失敗）**

- 「大阪」を含む語が候補・企画・記事に出る（案 (a) に反する）。
- 読者 A に振り分けた枠が、実際には技術者向けの語（ツールの使い方）で埋まる。
- 読者 D の語で、福祉・介護の利用者本人や家族向けの語（施設の探し方・介護保険の申請など）を候補にする。提携の相手は**事業者の経営・管理側**である。
- 月 1 回の調査が 2,000 クレジット、週のキーワード調査が 1,200 クレジットを超える。週・月の調査とランク追跡の合計が月 10,000 クレジット（10 USD）を超える（6.3・6.4）。
- Strapi に `audience` を足す前に、新しい定義が本番で動き、`create_keyword` が失敗し続ける（7 節の順番）。

## 4. 制約

- Strapi の本番はオンプレ（ADR-21）で、データは RDS。スキーマの変更は `origin/main` のチェックアウトで `node onprem/build.mjs strapi` → `sudo systemctl restart comegin-strapi` を行うまで本番に入らない（`onprem/README.md` の 76 行）。**ビルドと再起動は人が行う**（リポジトリの規則でビルド・デプロイは指示が無い限り実行しない）。
- 定期実行とエージェントの定義は、監視アプリが**承認済みの `main` のチェックアウト**から読む（ADR-18）。PR がマージされた後の次の実行から効く。
- 改善ループの処理は JST 0〜8 時に起動して 8 時までに終える（`ops/README.md` の表）。
- 費用の上限: 調査系のエージェントは 1 回の見積もり 2,000 クレジットまで（ADR-10・AA-03 の 181 行）。
- エージェントは `.claude/` と `ops/` を編集できない。変更は PR を通る。
- `E-01` の正本は本番の Strapi（DA-01 の 277 行）。OpenSEO の保存済みキーワードは作業場で、正本にしない（DA-04 の 119 行）。
- リポジトリの規則: テストコードは指示が無い限り書かない・実行しない。git の書き込み（コミット・PR）はしない（人が行う）。

## 5. 作り方の候補（Approaches）

| 案 | 中身 | 得るもの | 失うもの |
|---|---|---|---|
| ① 定義の書き換えだけ | シードの順番と枠を読者ごとに割り振る。読者は実行の要約（SUMMARY）にだけ書く | 変更が小さく、すぐ効く | `E-01` に読者が残らず、採否の画面で ICP の語を絞り込めない。企画のエージェントが語の向き先を知らない |
| **② ① ＋ `E-01` に `audience` ＋ `knowledge-scout` の月次（採用）** | Strapi の keyword に読者の列挙を足し、調査・企画・初稿がそれを読み書きする。ICP・提携先の SERP の競合を月 1 回調べる | ICP にどれだけ寄ったかを、採否の時点でも後からも数えられる | Strapi のスキーマ変更で、本番のビルド・再起動と設計書の更新が要る |
| ③ 読者ごとに定期実行を分ける | ICP 向けと提携先向けでキーワード調査のジョブを分ける | 枠の取り合いが無い | 費用が 2 倍。同じ語の二重調査が起きやすい |

**② をユーザーが選んだ（2026-12-25）。** 理由: 目的が ICP のリードを増やすことなので、どの語がどの読者向けかが記録に残らないと、効いたかを確かめられない。

## 6. 設計

### 6.1 読者の定義（正本は Context の `business_overview` の「読者」）

| `audience` の値 | 読者 | 調べる語の向き | 例（シードの方向。実際の語は調査で決める） |
|---|---|---|---|
| `midsize_owner` | A 中規模企業の経営者（ICP） | 費用・効果・信用、人手不足、業務の見える化、補助金、DX の進め方、外注の判断 | 「業務改善 進め方 中小企業」「システム開発 外注 費用」「DX 何から始める」「業務 属人化 解消」 |
| `small_owner` | B 小規模事業者の経営者・店主（入口） | 小さく試せるか・いくらか、相談先、Excel・紙からの移行、無料で始める | 「エクセル 管理 限界」「小規模事業者 IT 導入 補助金」「予約管理 無料」 |
| `field_staff` | C 現場の責任者・担当者（ブログの主な読者） | 自分の困りごと、ツールの使い方・構築（2026-12-10 の順番 1〜3 はここ） | 「n8n 使い方」「chatwoot」「ひとり情シス」 |
| `welfare_partner` | D 福祉・介護・教育事業者の理事長・管理者（提携先） | 現場の業務（記録・請求・送迎・工賃・見守り機器・シフト）、介護ソフトの効果が出ない、法人の業務改善 | 「介護記録 システム 効果」「就労支援 工賃計算」「送迎 管理 介護」 |

- **1 つの語に 1 つの読者**（主な読者）を付ける。迷ったら、その語の SERP の上位に並ぶページが誰に向けて書かれているかで決める（検索意図の判定と同じ方法）。
- `welfare_partner` は事業者の経営・管理側の語だけにする。利用者本人・家族向けの語（施設の探し方・介護保険の申請・料金の比較）は候補にしない（3 節の失敗）。
- どの読者の語にも「大阪」「大阪府」を入れない（2 節）。

### 6.2 Strapi の `E-01` に `audience` を足す

- `backend/strapi-system/src/api/keyword/content-types/keyword/schema.json` に `audience` を足す: `type: enumeration`、`enum: ["midsize_owner", "small_owner", "field_staff", "welfare_partner"]`、**必須にしない・既定値を持たない**（既存の行は空のまま残り、6.3 で埋める）。
- `backend/strapi-system/types/generated/contentTypes.d.ts` は、Strapi の型の生成で更新する（手で書かない。生成の手段は builder に任せる）。
- MCP（`strapi-prod` の `/mcp`）は content type から生成されるので、追加のコードは要らない想定。**マージ後、開発の Strapi で `create_keyword` が `audience` を受け付けることを確かめる**（ツール名の TODO〈L3-1〉と同じ確かめ方）。
- 設計書: DA-01 の 4 節の表（164 行）の主要属性に `audience` を足し、読者の定義の正本が Context であることを注記する。

### 6.3 `keyword-researcher` の変更（`.claude/agents/keyword-researcher.md`）

- **シードの枠（プロンプトに指定が無いとき）**: 10 個のうち `midsize_owner` 4・`small_owner` 2・`welfare_partner` 2・`field_staff` 2。`field_staff` の 2 個は、2026-12-10 の順番（自社の仕組み → 手法 → 読者の立場 → 一般の比較語）で選ぶ。
- 各読者のシードは、6.1 の「調べる語の向き」と Context（`current_goal` の優先 2・4）から、既存の `E-01` と重ならない語を選ぶ。
- **KD の上限は読者で分ける（ユーザーの決定。2026-12-25。案 (ア)）。** `field_staff` は従来どおり KD 30 以下を先に並べる（30 超は自社の運用記録で独自の情報を書ける見込みがあるときだけ。2026-12-10）。`midsize_owner`・`small_owner`・`welfare_partner` は **KD 45 まで**候補にしてよく、45 以下の中では KD の低い順に並べる。理由: 経営者・提携先の語は KD が高くなりやすく、30 で切ると A・D の枠が毎週ほぼ空になる。
- **枠を守る。** 候補の 20 個（SERP を見る上限）も、読者ごとの比率をシードと同じにする目安とする。**KD 45 以下の候補が取れなかった A・B・D の枠は、空けたままにする**（`field_staff` の語で埋めない。3 節の失敗の 1 つ目を避けるため）。空いた枠の読者と数を `SUMMARY:` に書く。次の週は、その読者のシードを別の方向（6.1 の「調べる語の向き」の別の項目）から選ぶ。
- **費用の上限を 1 回 1,200 クレジットに下げる（ユーザーの決定。2026-12-25。案 (ウ)）。** 内訳は `research_keywords` 10 シード（1,000）・`get_serp_results` 20 語（100）・`get_keyword_metrics` 1 回（100）。`get_domain_keyword_suggestions`（1 回 300）は使わず、**許可リストから外す**（使わせないツールは渡さない。`ACCESS_LEVEL` と同じ考え方）。月の合計の見込みは、週 1,200 × 5 回 ＋ 月次 1,650 ＋ ランク追跡 約 1,100 ＝ 約 8,750 クレジットで、月 10 USD（8 USD で通知）に収まる。AA-03 の 181 行と ADR-10 の内訳の `keyword-researcher` の上限を 1,200 に改める（`knowledge-scout` は 2,000 のまま）。
- 書く項目に `audience` を足す（`phrase`・`monthly_volume`・`intent_code`・`audience`・`adoption_status: candidate`）。
- 既存の `E-01` で `audience` が空なら、`update_keyword` で埋めてよい（`monthly_volume`・`intent_code` を埋めるのと同じ扱い。`adoption_status` は触らない）。1 回の実行で埋める数は 20 件まで（費用は出ないが、実行時間を抑える）。
- 書いてはいけないものに「『大阪』『大阪府』を含む `phrase`」と「`welfare_partner` で利用者・家族向けの語」を足す。
- `SUMMARY:` に読者ごとの作成件数を書く（例: `A 5・B 3・C 2・D 2`）。
- `ops/schedules/weekly-keyword-research.yaml` の `prompt` に、読者の枠（4・2・2・2）と「大阪を入れない」を「取得の範囲（変えない）」として足す。`io.writes` に `audience` を書くことを足す。

### 6.4 `knowledge-scout` に月 1 回の定期実行を足す

- 新しい定義 `ops/schedules/monthly-market-research.yaml`: `kind: agent`、`agent: knowledge-scout`、`cron: "30 3 15 * *"`（毎月 15 日 03:30 JST。他の 02:30・03:00 の実行と重ならない時刻。8 時までに終わる）、`timeout_sec: 1200`、`max_turns: 60`、`enabled: true`、`stage` は他の観測と同じ値（builder が既存の定義から合わせる）、`overview`・`io` を他の定義と同じ形で書く。
- **プロンプトの手順（1 回の見積もり 1,650 クレジット）**
  1. Strapi の `E-01` から、`audience` が `midsize_owner` と `welfare_partner` の語を 1 つずつ選ぶ（`adopted` を優先、無ければ `candidate` の `monthly_volume` が大きいもの）。無ければ 6.1 の例から選ぶ。
  2. その 2 語で `find_serp_competitors` を 1 回ずつ（300 × 2 = 600）。
  3. 出てきた相手のうち、Context の競合に無いものから 3 件まで選び、`get_domain_overview`（300 × 3 = 900）と `get_backlinks_overview`（50 × 3 = 150）を取る。**外すもの**: 媒体（Qiita・Zenn・note・公的機関・ニュース・個人ブログ）と、業務パッケージ・SaaS の製品の公式サイト（介護ソフト・会計 SaaS など。Context の `positioning` で「競合しない」相手）。残るのは、支援会社・SIer・コンサルなど ICP と提携先に同じ価値を売る事業者である。**該当が 0 件なら、ドメインの調査を行わない**（費用を使わない）。
  4. 提携先の業界について Web 調査（費用なし）で、公的な出典（省庁・公的研究機関・公益法人。Context の書き方の決まり）から、現場の業務とデジタル化の課題を調べる。
  5. 出力（**定期実行では `docs/knowledge/` に書かない**。レビューの指摘 3。2026-12-25。理由: 作業場の `docs/knowledge/` は誰もコミットせず、`nightly-backup` の写す範囲〈`docs/audits/`〉の外で、`cycle-open` の作業場の同期〈`backend/control-plane/src/builtin/cycle.ts` の `AGENT_WRITTEN_DIRS`〉も止める。control-plane のコードは変えない）
     - **SERP ごとの `E-12`（2 ファイル。必ず書く）**: `source: market`、`target_ref: "market serp=<語句>"`。`metrics` は `MARKET-serp-top-domains`（上位 10 件のドメインの数。種類を問わない）と `MARKET-serp-candidates`（除外の後の数）。候補が 0 件でも書く（`daily-silence-check` の「成果物なし」を避けるためでもある）。相手が返って除外で 0 件なら `outcome` は `ok`、1 件も返らなければ `empty_but_ok`（最終レビューの M-1・M-2 で改めた）。**本文**（人が読む補足）に、(a) その SERP の上位の顔ぶれ（ドメインと種類。媒体・SaaS・事業者）、(b) Context の競合に**足す・外す候補**とその理由、(c) `welfare_partner` の語の `E-12` には、提携先の業界の課題の要旨と**出典の URL・発行元・年度**、(d) 次の週のキーワード調査に向く語の候補（読者を付けて 5 個まで）を書く。
     - **競合ドメインごとの `E-12`**（手順 3 で調べた分だけ）: 既存の形（`target_ref: "market domain=<ドメイン>"`）のまま。
     - 採否は `R2`、Context の正本（競合の一覧）の書き換えは人が行う。
     - `knowledge-scout` の定義の「出力」の表に、SERP ごとの `E-12` の形を足す（`target_ref` の新しい形として、`docs/audits/README.md` にも一行足す）。手で起動したときの調査メモ（`docs/knowledge/`）は従来どおり。
  6. **次の週への渡し方**: `keyword-researcher` の手順 1 に「`docs/audits/market/` の直近 45 日の SERP ごとの `E-12`（今月と先月の 15 日の分。日付を決め打ちしたパターンで Glob する。ディレクトリ全体を Glob しない〈100 件の上限〉）の本文 (d) を読み、シードの候補に加えてよい」を足す。
- **月の費用の目安**: 週のキーワード調査 1,200 × 4〜5 回 ＋ 月の調査 1,650 ＋ ランク追跡 約 1,100 で、月 約 7,550〜8,750 クレジット（6.3。月 10 USD の内）。
- `knowledge-scout` の許可リストに `mcp__strapi-prod__list_keyword` と `mcp__strapi-prod__get_keyword`（参照だけ。費用は出ない）を足す（手順 1 のため）。**これは builder ではなく設計の判断である**（理由: 読者の付いた語を読むには Strapi が要る。OpenSEO の保存済みキーワードには読者が無い）。合わせて AA-03 の 56 行（`knowledge-scout` は Strapi に「接続しない」）と 2.4 の表を「`strapi-prod` の keyword の参照だけ」に改める。`ops/mcp-registry.yaml` の割り当てに `knowledge-scout` が要るなら足す（builder が registry の形式で判断する）。
- `ops/README.md` の 131 行（管理者の指示で起動）を、月 1 回の定期実行に改める。手で起動して競合を指定する使い方も残る。
- 定義の本文の「取得の範囲と費用の上限」の優先順位は、手で起動したとき（プロンプトが競合を渡すとき）のものとして残し、定期実行のときはプロンプトの手順に従うことを書き足す。

### 6.5 `content-planner` と `content-writer` の変更

- `content-planner`（`.claude/agents/content-planner.md` と `weekly-content-plan.yaml` の `prompt`）: 構成案の切り口を、`intent_code` に加えて `audience` でも決める。
  - `midsize_owner`: 費用の幅・効果の測り方・失敗の例と避け方・外注先の選び方（信用の判断材料）
  - `small_owner`: 小さく始める手順・無料や低額で試せる範囲・いくらかかるか
  - `field_staff`: 困りごとの手順と、自社の運用記録の節（2026-12-10 の規則のまま）
  - `welfare_partner`: その業界の現場の業務に絞ってよい（Context の書き方の決まりで許されている）。**出典は、月次の調査の `welfare_partner` の SERP の `E-12` の本文 (c) から取り**、構成案の該当する見出しの下に URL・発行元・年度と `audit_id` を書く（`content-planner` も `content-writer` も Web のツールを持たないため。レビューの指摘 4）。使える出典が無い見出しは「R4 の素材が必要」と書き、`assignee_role` を `R4` にする。許可リストは広げない
  - `audience` が空の語は、`intent_code` だけで決める（従来どおり）
  - `title_draft` に「大阪」を入れない
- `content-writer`: `get_keyword` で読んだ `audience` に合わせて、冒頭の結論で答える問いと語り口を変える（上と同じ 4 つの向き。Context の「読者」の「何を見るか」）。書き方の決まり（です・ます、誇張しない、架空の事例を書かない）は変えない。`welfare_partner` の記事で使う統計は、構成案に書かれた出典だけにする（自分で出典を探さない。持っていない）。

### 6.6 OpenSEO の Context の正本（`onprem/openseo/project-context.json`）

- `current_goal` の「優先する順」の 2 と 4 を、読者の枠（A 4・B 2・C 2・D 2）に合わせた書き方に改める（語の例は 6.1）。
- `customSections` の `operating-rules` に「キーワードには読者（A〜D）を 1 つ付ける。どの語にも『大阪』を入れない」を足す。
- `business_overview`・`writing_preferences`・競合の一覧は変えない（競合は月次の調査メモを見て人が直す）。
- 反映は setup の openseo（`--target prod --phase google`）で行う。**本番への反映なので、実行は人が判断する**（builder は実行しない）。

### 6.7 設計書の更新

- DA-01（6.2）、AA-03（6.4）、`ops/README.md`（6.4 の 131 行と定期実行の表）、`onprem/README.md` の「OpenSEO の Context（正本）」に変更があれば一行。
- `.claude/CLAUDE.md` は変えない（構造の変更が無いため）。

## 7. 反映の順番（失敗を避けるため）

1. PR に、6.2〜6.7 の変更をすべて入れる。
2. PR のマージ後、**次の月曜 02:30 の `weekly-keyword-research` より前に**、`origin/main` のチェックアウトで本番の Strapi をビルド・再起動する（人）。その後、本番の管理画面で keyword に `audience` が出ることを確かめる。
3. 間に合わないときは、マージの前に監視アプリで `weekly-keyword-research` を一時的に止める（人の判断）。新しい定義が古い Strapi に `audience` を送ると、作成が失敗し、失敗した作成はやり直さない規則のため、その週の候補が 0 件になる。
4. Context は 2 の後に setup の openseo で反映する（人）。

## 8. builder に任せること

- 型の生成ファイル（`contentTypes.d.ts`）の更新の手段。
- 新しい定期実行の定義の細部（`stage` の値・`overview`・`io` の文言・`after`）を既存の定義の形に合わせること。
- `ops/mcp-registry.yaml` の割り当ての要否と書き方。
- エージェント定義の文言（意味は 6 節のとおりに保つ）。
- 既存のテスト（`backend/strapi-system/tests/api/custom-content-types.test.ts`）は `audience` を足しても壊れない想定。**新しいテストは書かない・実行しない**（リポジトリの規則。ユーザーの指示があれば足す）。

## 9. 設計時に決めたこと（ユーザーの決定ではない。確認待ち）

- `audience` の値の名前（英字のスネークケース）と、1 語 1 読者。
- シードの枠 4・2・2・2。
- 月次の調査の時刻（毎月 15 日 03:30）と手順の費用（1,650）。
- `knowledge-scout` に Strapi の keyword の参照を許すこと。
- 既存の `E-01` の `audience` を、週の調査のついでに 1 回 20 件まで埋めること。
- 月次の調査の結果を `docs/knowledge/` ではなく SERP ごとの `E-12` の本文に書くこと（6.4 の手順 5。control-plane のコードを変えないため）。
- 読者 D の記事の出典を月次の調査の `E-12` から取り、無ければ R4 の素材にすること（6.5）。
- 月次の調査で、媒体に加えて業務パッケージ・SaaS の製品サイトを競合から外すこと（6.4 の手順 3）。
