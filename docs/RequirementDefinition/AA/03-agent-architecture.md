# AA-03 エージェントアーキテクチャ

AA（Application Architecture）層。ID はそれぞれの正本の定義をそのまま使う（索引は [`docs/README.md` の「ID の採番と正本」](../../README.md)）。

BA-02 が内製化の対象とした 6 種の外部サービスのうち、**AA に引き渡されたのは `CAP-04`（コンテンツ制作代行）・`CAP-05`（Figma / Canva）・`CAP-16`（SEO コンサル）の 3 つ**である。このファイルは、その 3 つを含む実行主体としてのエージェントを定義し、**それぞれに必要最小の権限を割り当てる**。

設計の出発点は既存の MCP サーバの不変条件（`.claude/CLAUDE.md`）であり、そこにある原則をエージェント層にそのまま持ち上げる。

- **`ACCESS_LEVEL` は「許可されないツールを登録しない」ことで実装する**（実行時に拒否しない）。
- **`read_only` ⊂ `read_write` ⊂ `full`。**
- **個人情報の保護は `sanitize()` ではなく `ACCESS_LEVEL` と取得範囲で行う**（DA-05 の 3.3。`sanitize()` は秘匿情報用であって、email も会話本文もそのままモデルに渡る）。

## 1. エージェント一覧

命名は `agent/<kebab-case>`（DA-01 の `E-13` の型定義で `created_by: agent/seo-auditor` という形が既に使われているため、それに合わせる）。

| エージェント | 担う Capability | 責務 | 入力（E-ID / 手段） | 出力（E-ID） |
|---|---|---|---|---|
| `agent/keyword-researcher` | `CAP-02` | キーワード候補の抽出と検索意図の 3 分類（潜在 / 準顕在 / 顕在・指名）の割り当て。**検索ボリュームと SERP を根拠に付ける** | **OpenSEO**（キーワード調査・キーワード指標・SERP・GSC の実績）／ 既存の `E-01` | `E-01`（候補。`adoption_status: 候補`。`monthly_volume` を埋める） |
| `agent/knowledge-scout` | `CAP-16` | SEO・BtoB マーケティングの外部知見の調査と要約。**競合ドメインの把握**。**ループの最初に、テーマの候補の語の市場データを集める**（2026-12-29。ADR-41）。採否は `R2` が決める | Web 調査 / **OpenSEO**（SERP 上の競合・ドメイン概要・順位キーワード・被リンク概要）／ `E-12` | 調査メモ（`docs/knowledge/` の Markdown）／ `E-12`（`source: market`） |
| `agent/content-planner` | `CAP-03` | **承認済みのテーマの `E-13` から、解説記事と支える記事の構成案を作る**（2026-12-29。ADR-42。毎晩）。手で起動したときは、採用済みの `E-01` から作る | `E-13`（`change.explainer`・`support_articles`）か `E-01`（`adoption_status: 採用`）／ `E-12`／ Web（公的機関・一次資料） | `E-03`（`plan_state: 起案`）／ `E-01`（`E-13` の語句だけ） |
| `agent/content-writer` | `CAP-04` | 承認済み企画から記事の初稿を書く。**取材が必要な一次情報は扱わない**（`R4` が素材を用意する）。**2026-12-29 から、テーマを支える 2 本目の記事も書く**（ADR-41） | `E-03`（`plan_state: 承認済`）／ 承認済みの `E-13`（`content_rewrite`・`change.support_articles`） | `E-04`（`publishedAt` を設定しない下書き。本番は `strapi-prod` のトークンに公開の権限が無い。ADR-17） |
| `agent/quality-checker` | `CAP-06` | 機械チェック（BA-04 の 3a）。リンク切れ・表記ゆれ・構造化データ・Lighthouse のしきい値 | `E-04`（下書き）／ `E-12`（`source: lighthouse`） | 指摘一覧（`E-12` として `docs/audits/quality/` に記録） |
| `agent/design-implementer` | `CAP-05` | shadcn/ui と Tailwind のトークンに沿った UI コンポーネントの実装。**デザインの正本はコード側**（BA-02 の内製化方針） | `E-03` `E-06`（表示定義）／ `components.json` | 作業ツリー上のコード差分（コミットはしない） |
| `agent/seo-auditor` | `CAP-09` | Lighthouse CI の結果と、**OpenSEO 経由の GSC の実績・URL 検査・順位計測・サイト監査の結果**を `E-12` に正規化し、劣化を検出する | `.lighthouse/` の JSON ／ **OpenSEO の MCP（参照のみ）** | `E-12`（`source: lighthouse` / `gsc` / `serp` / `site_audit`） |
| `agent/analytics-reporter` | `CAP-10` | 流入・CVR・ファネルの定期集計。**集計値のみを扱い、個々のコンタクト・会話は読まない** | `E-07`（**GA4。OpenSEO の MCP 経由で集計値だけ**。2026-10-06 に ADR-25 で Umami から変えた。`E-12` は流入とページの 2 件）／ `E-08` `E-11`（PostHog。**実測の Core Web Vitals〈`$web_vitals`。別の `E-12`〉を含む**）／ Mautic のフォーム送信集計 | `E-12`（`source: umami`〈ADR-25 で廃止〉 / `posthog` / `mautic`。**実装〈`backend/control-plane/src/constants/audit-sources.ts`〉はまとめて `analytics`**。DA-01 の 7 節） |
| `agent/lead-ops` | `CAP-11` | BA-04 のトスアップ条件に沿った `E-09` のセグメント追加・スコア加算 | `E-06` `E-09` | 更新された `E-09` |
| `agent/conversation-triage` | `CAP-12` | 未対応・未割り当ての会話の一次切り分けと**社内メモ**の作成。記事化候補の抽出。**顧客への送信はしない**（社内メモだけを使うエージェント。ADR-17） | `E-10` | 社内メモ（`private=true`。社内メモ専用のツールか登録で書く。ADR-17）／ `E-12`（`source: chatwoot`） |
| `agent/ops-watcher` | `CAP-13` | PostHog の Error Tracking と各コンテナの状態監視。検知を `E-12` に変換する | `E-12`（`source: posthog`） | `E-12`（`source: posthog`） |
| `agent/proposal-writer` | `CAP-14` | 複数の `E-12` を根拠に `E-13` を起票する。**この基盤で唯一、観測を作用に変換する主体** | `E-12`（全 source） | `E-13`（`docs/proposals/<proposal_id>.md`。`approval.state: draft`） |

**エージェントは監視アプリ（`frontend/next-js`）から起動され、MCP で開発環境と本番の Strapi・Mautic・Chatwoot・Umami・n8n を読み書きする**（**2026-10-06 の注記: Umami は ADR-25 で廃止。GA4 は `analytics-reporter` が OpenSEO の MCP で読むだけ**。`R1` の 2026-09-19 の決定。AA-05 の ADR-14・ADR-15・ADR-16、TA-07）。本番は `read_write` まで（ADR-16 で確定）。**本番の Strapi は下書きまでで、記事の公開は `R2` が本番の管理画面で行う**（ADR-17）。公開サイトへの反映は人間が配信を承認し、n8n のワークフローの本番での有効化も人間が行う（2.5）。

**起動元は監視アプリに一本化されている**（ADR-17）。管理者の手動の指示に加えて、**観測の日次バッチなどエージェントを使う定期処理も監視アプリが起動する**（TA-07 の 3.5）。ADR-05 は日次のスケジュール起動を n8n に置いていたが、ADR-16 で n8n が AWS に移り、ローカルの Claude Code を起動できなくなったため置き換えた。本番の n8n に残るのは Webhook の受け口と、エージェントを使わない決定論的な定期処理である。

> **（2026-12-28）この一覧の後に足した、キャンペーンと配布物のエージェントが 2 本ある**（定義は `.claude/agents/`。合わせて 14 本。ADR-32・ADR-39）。2 本に分けたのは、外部の Web を読む道具と、送信につながる Mautic の道具を、同じエージェントに持たせないためだった。**2026-12-29 のユーザーの決定で、`campaign-planner` も Web を読めるようにした**（ADR-41 の決定 7）。代わりに、フックがメールの欄と URL・Mautic の読み取りの範囲を絞る。
>
> | エージェント | 責務 | 入力 | 出力 | 書ける所 | 持たない道具 |
> |---|---|---|---|---|---|
> | `agent/distributable-builder`（2026-12-28 に追加） | 無料で配る Agent 用の Plugin の原稿と、その紹介記事の下書きを作る。改訂では公開済みの記事の下書きを直す | 承認済みの `distributable` の `E-13` 1 件・根拠の `E-12`・Web の一次資料 | `E-04` の下書き、`campaign-assets/<proposal_id>/` | `strapi-prod` の記事の下書き（改訂では対象の 1 本だけ）・その実行の `campaign-assets/<proposal_id>/` | Mautic・Chatwoot・公開・Bash |
> | `agent/campaign-planner`（2026-11-09 に追加。2026-12-28 に役割を狭めた） | 公開済みの記事を紹介するメール 1 通とキャンペーン 1 つを未公開で作る | 承認済みの `email_campaign` の `E-13` 1 件・公開済みの記事 | Mautic の未公開のメールとキャンペーン | `mautic-prod` の `emails`・`campaigns` の新規作成だけ | ファイルの書き込み・記事の作成と更新・公開・セグメントの作成 |
>
> どちらも PreToolUse フック（`backend/control-plane/src/runner/hooks.ts`）が、定義の `tools` とは別に同じ境界を守る。**同じフックが、`content-writer` の書き込みも守る**（2026-12-29。ADR-41）: `content-writer` はどの実行でも `WebSearch`・`WebFetch` を使える（公的機関・一次資料に限る）ので、書ける所を絞る。支える記事を書く実行では、渡された slug の下書きの作成と、渡された企画の `article` に結ぶことだけ。企画の経路と記事の書き直しでは、記事の下書きの作成と更新・企画の `article` に結ぶことだけ（`plan_state` などほかの書き込みは拒む）。`content-planner` も同じ日から Web を読め、フックが書き込みを `plan_state: drafted` の新しい企画だけに絞る。下の 2.1・2.2 の本数の数え方（12 本）は、この 2 本を含まない。

> **（2026-11-21）この一覧の外に、OpenSEO を読む常駐のエージェントが 1 つある**（音声 SEO BI。`backend/livekit-agent`。AA-05 の ADR-33）。Claude Code のエージェント定義ではなく、運用者が監視アプリの `/voice` で接続したときだけ動く。出力は `E-12`（`source: voice`。`created_by: agent/voice-seo-bi`）で、`E-13` は起票しない。OpenSEO の許可リストは 2.4.1。

**状態はすべて `未着手`。** `.claude/agents/` はリポジトリに存在せず、エージェントの定義ファイルは 1 つも書かれていない。上表は AA が定義した To-Be であり、現在動いているエージェントは 1 つも無い。

### 1.1 一覧の設計上の要点

- **`agent/proposal-writer` を 1 本だけ置く。** 観測系の 4 エージェント（`seo-auditor` / `analytics-reporter` / `conversation-triage` / `ops-watcher`）はいずれも `E-12` までしか作らず、`E-13` を起票しない。BA-02 が「`CAP-14` を単一の合流点にする」と決めた理由（承認ゲートが Capability ごとに分散すると抜け道が増える）を、エージェント層でも**起票できる主体を 1 つに絞る**ことで実装する。
- **`agent/content-writer` は公開しない。** `publishedAt` の設定は `承認` 分類（BA-05）であり、下書きの作成までが `自律`。BA-03 が `R4` をエージェント委任としつつ `A` を `R2` に残した構造が、そのまま権限の境界になる。**ADR-17 で、本番ではこれを約束ではなく仕組みで守ることにした。** `strapi-prod` の Admin トークンに公開・非公開化・削除の権限を与えず、公開は `R2` が本番の Strapi の管理画面で自ら行う（承認者と実行者が同じ人間になる）。
- **`agent/analytics-reporter` は個々のコンタクトを読まない。** DA が「個人情報の保護は `ACCESS_LEVEL` と取得範囲で行う」と決めた以上、集計が目的のエージェントに個票を読ませない（2.2 で取得範囲として固定する）。
- **`agent/knowledge-scout` の出力が Markdown なのは、`CAP-16` の知見に対応する `E-ID` が DA-01 に無いため**（BA-02 の `CAP-16` の成熟度が `未着手` である原因でもある）。勝手にエンティティを増やさず、6 節の未決定事項に記録する。

## 2. 権限設計

### 2.1 エージェント別の `ACCESS_LEVEL`

**`full` を持つエージェントは 1 つも無い。** `full` でのみ公開される操作（`chatwoot_delete_record` / `chatwoot_delete_contact` / `chatwoot_delete_message` / `chatwoot_merge_contacts` / `mautic_delete_record`）はすべて不可逆であり、BA-05 で `承認`（承認者 `R1`）に分類されている。承認を挟む前提であっても、**エージェントの実行環境に `full` の MCP を接続しない**（接続していなければ、承認の取り違えや誤操作が起きる余地そのものが無くなる）。

| エージェント | 接続する MCP | `CHATWOOT_ACCESS_LEVEL` | `MAUTIC_ACCESS_LEVEL` | Strapi 側の権限 | 承認が必要な操作 |
|---|---|---|---|---|---|
| `agent/keyword-researcher` | strapi-mcp（本番は `strapi-prod`）／ **OpenSEO**（2.4） | **接続しない** | **接続しない** | `E-01` の作成・更新（`api::keyword.keyword`） | `E-01` の `adoption_status` を `採用` にする（`R2`）／ **見積もり 1,200 クレジット（2026-12-25 に 2,000 から下げた）超の調査**（`R2`） |
| `agent/knowledge-scout` | **OpenSEO**（2.4）／ strapi-mcp（本番は `strapi-prod`。2026-12-25 に追加） | **接続しない** | **接続しない** | `E-01` の**参照だけ**（`list_keyword`・`get_keyword`。市場調査で、既に調べた語を買い直さないため） | 知見の採用（`R2`）／ **見積もり 2,000 クレジット（定期実行は 900）超の調査**（`R2`） |
| `agent/content-planner` | strapi-mcp（本番は `strapi-prod`） | **接続しない** | **接続しない** | `E-03` の作成と、テーマの企画の実行での `E-01` の作成（監視アプリが渡した語句だけ。ADR-42。更新は無し。2026-12-29 に更新を外した。Web を読めるようにしたため） | 企画の採否決定（`R2`。BA-04 のステップ 1） |
| `agent/content-writer` | strapi-mcp（本番は `strapi-prod`） | **接続しない** | **接続しない** | `E-04` の**下書きのみ**（支える記事の実行では、渡された slug の作成だけ。`publishedAt` を設定する権限を与えない。本番は `strapi-prod` のトークンに公開・非公開化・削除の権限が無い。ADR-17） | なし（**記事の公開・公開済み記事への更新の反映・削除は `R2` が本番の管理画面で自ら行う**。ADR-17。このエージェントには実行手段が無い） |
| `agent/quality-checker` | なし（ファイル読み取りのみ） | **接続しない** | **接続しない** | `E-04` の参照のみ | なし（`自律`） |
| `agent/design-implementer` | なし | **接続しない** | **接続しない** | なし | main へのマージ（`R1`）・デプロイ（`R1`） |
| `agent/seo-auditor` | **OpenSEO（費用の発生しない参照系のみ。2.4）**と `.lighthouse/` の読み取り | **接続しない** | **接続しない** | なし | なし（`自律`） |
| `agent/analytics-reporter` | **OpenSEO**（**GA4 の集計値の 5 本だけ**。2.4。2026-10-06 に ADR-25 で Umami MCP から変えた） / mautic-mcp / PostHog | **接続しない** | `read_only` | なし | なし（`自律`） |
| `agent/lead-ops` | mautic-mcp | **接続しない** | **`read_write`** | なし | メール送信・キャンペーン開始（`R3`）／レコード削除（`R1`） |
| `agent/conversation-triage` | chatwoot-mcp（**社内メモだけを使う。`chatwoot_send_message` を許可リストに載せない**。ADR-17） | **`read_write`** | `read_only` | なし | レコード削除（`R1`）。**顧客への返信（`private=false`。`R3`）はこのエージェントに持たせない**（ADR-17。社内メモのつもりの呼び出しが顧客に届く経路を無くすため） |
| `agent/ops-watcher` | なし（PostHog） | **接続しない** | **接続しない** | なし | なし（`自律`） |
| `agent/proposal-writer` | `strapi-prod` の `list_article`・`list_category` だけ（記事があるかとカテゴリの参照。2026-12-28。`list_category` は 2026-12-29 に追加〈`list_article` の応答にカテゴリの slug が無いため〉。同日、支える記事に使う企画を選ぶため `list_content-plan`・`get_content-plan`・`list_keyword` の参照も足した〈ADR-41〉。記事の作り直しで消えた URL を書き直しの候補にしないため）。ほかは `E-12` のファイル読み取り | **接続しない** | **接続しない** | `E-04` の参照のみ（一覧だけ） | 提案の採用と適用（`R2`。BA-05） |

### 2.2 この表の読み方

- **TA-04 の対応表（BA-05 の分類 → `ACCESS_LEVEL`）より一段厳しくしている。** TA-04 は「観測・分析・提案生成を行うエージェントは `read_only` で起動する」としているが、AA ではさらに進めて、**個人情報に触れる必要が無いエージェントには MCP サーバ自体を接続しない**。TA が土台として保証する不変条件（`ACCESS_LEVEL` は登録しないことで実装する／`禁止` 分類はどの `ACCESS_LEVEL` でも到達しない）に依存したうえで、その上に接続の有無というもう 1 段の境界を置く形になる。
- **「接続しない」は `read_only` より強い。** `ACCESS_LEVEL` を `read_only` にすると参照系のツールは登録される。個人情報を扱う必要のないエージェント（12 本中 8 本）は、そもそも Chatwoot と Mautic の MCP サーバを接続しないことで `E-09` `E-10` に到達できなくする（OpenSEO の MCP を接続するエージェントはあるが、OpenSEO は個人情報を持たない。DA-05 の 1.1）。これが DA の「個人情報の保護は `ACCESS_LEVEL` と取得範囲で行う」に対する AA の回答にあたる。
- **書き込み権限を持つエージェントは 2 本だけ**（`agent/lead-ops` の Mautic と `agent/conversation-triage` の Chatwoot）。加えて Strapi 側の書き込みが 3 本（`keyword-researcher` / `content-planner` / `content-writer`）。**残る 7 本は完全な読み取り専用**である。
- **Strapi 側の権限は、本番では `strapi-prod` の Admin トークンで絞る**（ADR-16）。Strapi の組み込みの MCP は、ツールをトークンに与えた権限の範囲に絞る。**本番のトークンには公開・非公開化・削除の権限を与えず、下書きまでにする**（ADR-17。ADR-16 の時点では削除だけを外す `read_write` 相当だった）。これで 3 本のどれも記事を公開できなくなり、表の「`content-writer` に `publishedAt` を設定する権限を与えない」は、トークンが 1 つのままでも成り立つ。ただし**トークンは登録ごとに 1 つ**であり、表の残りの差（`keyword-researcher` は `E-01`、`content-planner` は `E-03`、`content-writer` は `E-04` だけを書く）をエージェント別に分けるには、登録（トークン）を分ける必要がある（8 節）。
- **Chatwoot の社内メモと顧客への送信を分ける**（ADR-17）。`chatwoot_send_message` は社内メモと顧客への送信を兼ね、`private` の既定値が `false`（顧客に送信）である。`read_write` の登録ではこのツールが見えるため、社内メモのつもりで `private` を付け忘れると顧客に届いて取り消せない。**社内メモだけを使うエージェント（`agent/conversation-triage`）には、社内メモ専用のツールか社内メモ用の登録を渡し、`chatwoot_send_message` を見せない。** どちらの方法にするかは未決定で、`chatwoot-mcp` の実装もまだ（TA-07 の 3.3・9 節）。ADR-03 の「許可されないものは登録しない」と同じ考え方で、引数の既定値に頼らない。
- **ただし「読み取り専用」と「費用を発生させない」は別である。** `agent/knowledge-scout` は何も書き換えないが、OpenSEO の調査で**取り消せない支出**を生む（ADR-10）。費用を発生させうるエージェントは `keyword-researcher` と `knowledge-scout` の 2 本に限り、`seo-auditor` には費用の発生しないツールだけを許可する。
- **`agent/conversation-triage` だけが会話本文に到達できる。** DA-05 が「`sanitize()` は個人情報を伏せない」と明記している以上、会話本文が読めるエージェントを 1 本に絞ることが唯一の制御になる。このエージェントの出力（社内メモ・`E-12`）に会話本文をそのまま転記しないことを、取得範囲の制約として明記する（3.4）。
- **`agent/analytics-reporter` の Mautic は `read_only` かつレポート系に限定する。** `mautic_list_form_submissions` と `mautic_query_stats` は使うが、`mautic_get_contact` / `mautic_get_contact_activity`（個票とタイムライン）は使わない。**`ACCESS_LEVEL` では区別できない**（どちらも参照系として登録される）ため、これはエージェントの指示側で固定する制約になる。この差は権限の制御としては弱いので、6 節の未決定事項に記録する。

### 2.3 上流側の認証情報の分離

**前提として SSO は導入しない**（`R1` の決定）。調査の結果、Strapi・Chatwoot・n8n は上位エディション、Umami は非対応（**ADR-25 で廃止**。GA4 は Google アカウントでログインする）、PostHog と GitHub は有料プランが必要で、追加費用なしで 1 つの IdP に寄せられるものが無いことが判明したため。当面は「アクセス経路を絞る ＋ パスワード管理 ＋ 担当者変更手順の文書化」で代替する（BA-05 の未決定事項と TA-04 の調査事項に対する結論）。

**この決定はエージェントの権限設計に影響しない。** BA-05 と TA-04 が既に「エージェントの権限は SSO の外側で管理する」と定めており、以下の構成は SSO の有無に依存しない（人間のログイン状態がエージェントの実行可否を左右すると、権限の境界が追えなくなるため、この分離は SSO を導入した後も維持する）。

`ACCESS_LEVEL` は MCP サーバの設定であり、**サーバのプロセスごとに 1 つ**しか持てない。したがって「同じ MCP サーバを、異なる `ACCESS_LEVEL` で複数のエージェントに使わせる」には、**サーバのプロセスを分ける**必要がある。

- stdio トランスポートを使う（エージェントごとに別プロセスが起動し、環境変数も別になる）。**HTTP にすると 1 プロセスを全エージェントが共有することになり、エージェント別の `ACCESS_LEVEL` が成立しない。**
- Chatwoot の `api_access_token` は**ユーザーに紐づく**（権限も操作履歴もそのユーザーのもの）。`agent/conversation-triage` 用の専用エージェントユーザーを Chatwoot 側に作り、そのトークンを使う（DA-05 の 4.1。AI 経由の返信を人手の返信と区別するためでもある）。
- Mautic は OAuth2 client_credentials でユーザーが紐づかないため、**権限は Mautic 側のロールで決まる**。`agent/analytics-reporter` 用に参照専用ロールの API 認証情報を、`agent/lead-ops` 用にコンタクト更新権限を持つ API 認証情報を、**別々に発行する**（同じ認証情報を共有すると `MAUTIC_ACCESS_LEVEL` を下げても上流側の権限が残る）。
- 秘密値は環境変数ファイルの実体で管理し、リポジトリには追跡させない。`PreToolUse` フック（`~/.claude/hooks/protect-secrets.sh`）がエージェントからの読み書きをハード拒否する（`.claude/rules/bash-commands.md`）。**エージェントが自分の認証情報を読めないことが、BA-05 の `禁止` 分類（秘密値の閲覧）の実装にあたる。**

### 2.4 OpenSEO の接続とツールの許可リスト

OpenSEO の MCP は `ACCESS_LEVEL` を持たず、Streamable HTTP の 1 プロセスを全エージェントが共有する（ADR-10）。したがって 2.3 の「プロセスを分けて `ACCESS_LEVEL` を変える」方法が使えない。**代わりに、エージェント定義（`.claude/agents/<name>.md`）の `tools` に、使ってよいツールを許可リストで列挙する。**

ツール名は Claude Code 上では `mcp__openseo__<ツール名>` の形になる。下表はツール名だけを書く。

> **（2026-11-21）下の表は Claude Code のエージェント定義の許可リストである。** エージェント定義の外から OpenSEO につなぐ音声 SEO BI エージェント（ADR-33）の許可リストは、コードの `openseo/allowlist.py` が正本で、2.4.1 に分けて書く。

| エージェント | 許可するツール | 費用 |
|---|---|---|
| 3 本に共通（`seo-auditor` / `keyword-researcher` / `knowledge-scout`） | `whoami` / `list_projects` / `get_project_context` | 発生しない |
| `agent/seo-auditor` | `get_search_console_performance` / `inspect_urls` / `get_rank_tracker` / `get_audit_status` / `get_audit_issues` / `get_audit_pages` | **発生しない**（GSC は自分の Google アカウントのデータであり計量されない。他は保存済みの結果を読むだけ） |
| `agent/keyword-researcher` | `research_keywords` / `get_keyword_metrics` / `get_serp_results` / `search_serp_locations` / `get_search_console_performance` / `list_saved_keywords` / `save_keywords` | **発生する**（キーワード調査は 1 シードあたり約 30〜100 クレジット、SERP は 1 キーワードあたり約 5） |
| `agent/knowledge-scout` | `research_keywords` / `get_keyword_metrics`（2 つは 2026-12-29 に追加。ADR-41） / `find_serp_competitors` / `get_domain_overview` / `get_ranked_keywords` / `get_backlinks_overview` / `get_serp_results` / `list_saved_keywords`（OpenSEO 以外に `strapi-prod` の `list_keyword`・`get_keyword`。2026-12-25） | **発生する**（ドメイン概要は約 100〜300 クレジット、被リンク概要は約 50） |
| **`agent/analytics-reporter`**（2026-10-06 に追加。ADR-25。`.claude/agents/analytics-reporter.md` の `tools` と同じ） | `list_projects` / `get_project_context` / `get_google_analytics_traffic_acquisition` / `get_google_analytics_page_performance` / `get_google_analytics_organic_landing_pages` / `get_google_analytics_organic_overview` / `get_google_analytics_measurement_health` | **発生しない**（GA4 のレポートは OpenSEO のクレジットを使わない。`middleware/open-seo-main/specs/0007-google-analytics-mcp-integration.md`。GA4 の Data API のクォータは使う） |

**どのエージェントにも許可しないツール**と、その理由。

| ツール | 理由 |
|---|---|
| `create_rank_tracker` / `add_rank_tracking_keywords` / `run_rank_tracker` / `estimate_rank_tracker_cost` | **継続課金を生む、または実行のたびに課金する。** ランク追跡の設定は `承認`（`R2`。BA-05）であり、人間が OpenSEO の画面で行う |
| `remove_rank_tracking_keywords` | 追跡対象を減らす。順位の履歴の扱いを確認していないため、人間の操作に限る |
| `run_site_audit` | **引数で任意の URL を監査できる**。自サイト以外の監査は `禁止`（BA-05）だが、許可リストでは引数を縛れない。実行は人間（`R1`）が行う |
| `get_backlinks_profile` | ページ送りで 1 ページごとに課金される（約 30 クレジット）。ページ送りの回数をエージェントが決めると支出が読めない |
| `create_project` / `update_project_context` | OpenSEO のプロジェクトとその記憶は `R1` が設定する（`seo-project-setup` スキルは人間が使う。7 節） |
| `save_report` / `save_report_template` / `get_report` / `list_reports` / `list_report_templates` | レポートの正本は `E-12` と `E-13` であり、OpenSEO の中に 2 つ目のレポート置き場を作らない |
| `get_google_analytics_audience_breakdown` / `get_google_analytics_ecommerce_performance` / `get_google_analytics_site_search` / `get_google_analytics_key_events` ／ `get_search_opportunities` | **（2026-10-06 に ADR-25 で改めた）`get_google_analytics_*` は `analytics-reporter` だけに、上の 5 本だけを許可する。** 残りの 4 本は指標に使わない（属性の内訳・EC・サイト内検索は DA-02 の指標に無い。**キーイベントは CV に使わない**〈CV の正本は Mautic。DA-02 の 1.2〉）。`get_search_opportunities` は名前に GA4 が現れないが、**Search Console と GA4 の結合を前提にしたツール**で、`seo-auditor` と `analytics-reporter` の境界をまたぐため誰にも持たせない。**旧版は「GA4 は採用しない〈DA-02 の 2 節・ADR-09〉。OAuth も接続しない」として 9 本すべてを禁じていた** |
| ローカル SEO 系（`get_local_*` / `search_local_businesses` / `get_business_*` / `get_google_business_questions` / `list_business_categories`） | 使わない機能（ADR-09） |

- **この許可リストは ADR-03 の「登録しない」をクライアント側に持ち上げたもの**である。サーバ側で登録しない方式より弱い（エージェント定義を書き換えれば外れる）が、**エージェント定義を Git の管理下に置けば、書き換えても正本にならない**（5.3）。
- **許可リストに無いツールを呼ぶよう指示するスキルがあっても、許可リストが優先する**（7.1「スキルは知識であって権限ではない」）。たとえば `seo-audit` スキルは監査の実行を前提にしているが、`agent/seo-auditor` は結果の参照までしかできない。
- **1 回の見積もりが 2,000 クレジットを超える調査は、実行前に `R2` の承認を求める**（BA-05）。ツールの引数で上限を指定できるのはランク追跡の実行だけであり、他の調査系では**エージェントの指示に書く約束**にとどまる。最後の歯止めは DataForSEO の前払い残高である（ADR-10）。

### 2.4.1 Claude Code のエージェント定義の外からの接続（音声 SEO BI。2026-11-21 に追加。ADR-33）

**OpenSEO に、Claude Code のエージェント定義（`.claude/agents/`）の外から接続する元が 1 つ増えた。** オンプレに常駐する音声 SEO BI エージェント（`backend/livekit-agent`。LiveKit Agents の Python。AA-01 の 5.6）である。**ADR-10 の決定 1（接続するエージェントを限る）と決定 2（許可リストをエージェント定義で列挙する）の改訂にあたる。**

- **許可リストの正本は、エージェント定義の `tools` ではなく、コードの `backend/livekit-agent/src/comegin_voice/openseo/allowlist.py`** である（`ALLOWED_TOOLS` と、モデルに見せる `MODEL_TOOLS`）。下の表は写しで、食い違ったらコードが正しい。
- **2 か所で効かせる。** W2（モデルのツール呼び出し）は `mcp.MCPToolset` の `allowed_tools` で、許可リストの外のツールをモデルに見せない。W1（コードの呼び出し）は `openseo/client.py` が、許可リストに無いツールを呼ばずに例外にする。
- **Git の管理下に置くことで、書き換えても正本にならない**（5.3 と同じ考え方）。許可リストの変更は PR を通し、`main` に入ってから本番のエージェントに置く。

| 区分 | ツール | 費用 |
|---|---|---|
| モデルに見せる（11 本） | `get_search_console_performance` / `inspect_urls` / `get_google_analytics_organic_overview` / `get_google_analytics_organic_landing_pages` / `get_google_analytics_page_performance` / `get_google_analytics_traffic_acquisition` / `get_google_analytics_key_events` / `get_google_analytics_audience_breakdown` / `get_google_analytics_measurement_health` / `get_search_opportunities` / `get_project_context` | **発生しない**（GSC・GA4 のツールは DataForSEO を使わない。GA4 の Data API の割り当ては使う） |
| コードの内部だけ（モデルに見せない） | `list_projects`（セッションの開始時に `comegin.com` の projectId を決める） | 発生しない |

- **2.4 で「誰にも持たせない」とした 3 本（`get_google_analytics_key_events`・`get_google_analytics_audience_breakdown`・`get_search_opportunities`）を、このエージェントにだけ許す。** 2.4 で持たせなかった理由は「`E-12` の指標に使わない」「`seo-auditor` と `analytics-reporter` の境界をまたぐ」で、**どちらも `E-12` の正本の作り方の話**である。このエージェントは対話で読み解くためにだけ使い、`E-12`（`source: voice`）には問い・使ったツール・結論の要約と結果 ID だけを残す（指標の正本にしない）。**キーイベントは CV の正本ではない**（DA-02 の 1.2）。話すときの区別は AA-05 の ADR-33 の未決定事項。
- **書き込み系（`save_keywords`・`update_project_context`・`create_*`）と、費用の出るツールは載せない。** 参照だけなので、承認ゲート（BA-05）に触れない。
- **1 セッションの呼び出しは 40 回まで**（コードで数え、超えたらエラーを返す）。GA4 の Data API の割り当てを使い切らないため。
- **この接続元は 1 節のエージェント一覧に入れない。** Claude Code のエージェント定義ではなく、監視アプリの定期実行からも起動しない（運用者が `/voice` で接続したときだけ、SFU の dispatch で動く）。`E-15`（実行記録）にも残らない。対話の記録は `E-12`（`source: voice`）だけである。

### 2.5 操作対象: 開発環境と本番の Strapi・Mautic・Chatwoot・Umami・n8n（ADR-15・ADR-16・ADR-17。Umami は ADR-25 で廃止）

**MCP は同じサーバを開発環境用と本番用に 2 回登録する**（`chatwoot` / `chatwoot-prod`、`mautic` / `mautic-prod`、`umami` / `umami-prod` は ADR-15〈**ADR-25 で廃止**〉。`strapi-mcp` / `strapi-prod`、`n8n` / `n8n-prod` は ADR-16。TA-07 の 3.3）。OpenSEO はローカルだけにある。ADR-15 では Strapi もオンプレだけだったが、ADR-16 で本番の Strapi を AWS に置き、記事の正本を本番に移した。**本番の登録は `ACCESS_LEVEL=read_write` を上限にし（削除・統合を出さない。ADR-15 で暫定、ADR-16 で確定）、トークンはエージェント専用のアカウントで発行する。** `strapi-prod` は `ACCESS_LEVEL` を持たないため Admin トークンの権限で**下書きまで**に絞り（公開・非公開化・削除の権限を与えない。ADR-17）、`n8n-prod` はワークフローの作成と更新までにする（暫定）。 本番の登録を使ってよいエージェントは、エージェント定義の許可リストで明示したものに限る（2.4）。**`chatwoot-prod` の許可リストでは、社内メモだけを使うエージェントに `chatwoot_send_message` を載せない**（ADR-17。2.2）。

同日の ADR-14 は「MCP は開発環境だけ」「本番の資格情報を置かない」としていたが、観測系と顧客対応系が本来の役割を果たせないため、ADR-15 で置き換えた。

| 分類 | 該当するエージェント | ADR-15・ADR-16 の下での働き方 |
|---|---|---|
| **制作系** | `keyword-researcher` / `content-planner` / `content-writer` / `design-implementer` | **本番の Strapi（正本。`strapi-prod`。ADR-16）に下書きまで**と、ローカルのコードに書く（ADR-15 ではオンプレの Strapi が正本だった）。開発環境の Strapi は試験用で、記事を開発と本番の間で移さない。**記事の公開は `R2` が本番の管理画面で行い（ADR-17）**、公開された記事を監視アプリの定期実行が見つけて Claude Code がビルドと計測を行い、**人間が配信する**（TA-07 の 3.5・7 節）。制作の連鎖（4.2）の最後の人間ゲートは「公開」と「配信」の 2 つになる（ADR-15・ADR-16 の時点では「配信の承認」の 1 つだった） |
| **品質・監査系** | `quality-checker` / `seo-auditor` | ローカルのビルド（本番の Strapi を読む。ADR-16）と `.lighthouse/` を読む。OpenSEO はローカルだけ（公開サイトの監査と GSC の実績は本番のデータ） |
| **観測系** | `analytics-reporter` / `ops-watcher` | **本番の GA4（OpenSEO の MCP 経由。ADR-25。旧版は本番の Umami〈`umami-prod`〉）・PostHog・Mautic（参照専用）を読む**。書き込まない |
| **顧客対応系** | `conversation-triage` / `lead-ops` | **本番の Chatwoot・Mautic を `read_write` で扱う**（社内メモ、ラベル、コンタクトの更新）。BA-05 の承認ゲートに従う。**顧客へのメッセージ送信も許す**（ADR-16。`chatwoot-prod` から送信系のツールを外さない。送信は `承認`・`R3` で、承認を得てから実行する。ADR-15 の時点では未決定だった）。**ただし社内メモだけを使う `conversation-triage` には送信のツールを見せない**（ADR-17）。送信を担うエージェントは 12 本の中に定義していない（8 節） |
| **提案系** | `proposal-writer` | 変わらない（`E-12` のファイルを読み、`docs/proposals/` に書く）。2026-12-28 から、記事の書き直しの候補が本番の Strapi にあるかとカテゴリを `strapi-prod` の `list_article`・`list_category` で確かめる（参照だけ） |
| **（どのエージェントにも割り当てていない）** | — | **n8n のワークフローを本番に置く操作**（`n8n-prod`。ADR-16）。承認されたワークフローを開発環境で確かめ、`n8n-prod` で本番に置く。**有効化は人間（`R1`）が本番のエディターで行う**（TA-07 の 6.1）。12 本のうちどれに担わせるかは未決定（8 節） |

- **本番の個人データに触れるエージェントが生まれる**（顧客対応系と観測系）。守りは `sanitize()`（モデルに返す前に秘密値と長文を伏せる）と `ACCESS_LEVEL`、許可リストの 3 つである。ADR-14 で書いた「開発環境には個人データを置かないので、エージェントは個人データに触れない」は成り立たなくなった。
- **本番に書き込める資格情報がローカルの PC に置かれる**（ADR-15 の帰結）。エージェント専用のアカウントにすることで、本番の操作履歴（Chatwoot のメッセージの送信者〈`sender`〉など）にエージェントの操作として残る。
- **本番への誤った書き込みは、エージェント専用ユーザーの送信の記録（`sender`）と `E-13` の突き合わせで見つける**（ADR-17、TA-07 の 6.2）。エージェント専用のユーザーが送ったメッセージのうち、どの `E-13` にも対応しないものを誤った書き込みの候補にする。**ADR-16 では Chatwoot の監査ログ（Enterprise の `audit_logs` 機能）を使い、使えなければ `sender` で代える形にしていたが、ADR-17 で Community 版で運用できるよう監査ログに頼らないことにした。** 拾えるのは送信だけで、会話の属性（担当者・ラベル・状態）の変更は拾えない。突き合わせは監視アプリの定期実行の 1 つとして起動する（TA-07 の 3.5。頻度は未決定）。**エージェント専用のアカウントは、この突き合わせの前提でもある。**
- **開発環境と本番の設定はそろえ続ける**（ADR-16、TA-07 の 6.1）。エージェントは設定の変更をまず開発用の登録で適用して確かめ、同じ変更を `-prod` の登録で本番に適用する。そろえるのは設定と構造で、データ（記事・コンタクト・会話）ではない。

### 2.6 収益化の操作はどのエージェントにも与えない（2026-10-03 に追加）

マネタイズモデル（AA-05 の ADR-20）の操作（ポイントの付与・消化、付与率の変更、POL の送金、採掘の有効化・停止）は、**12 本のどのエージェントにも与えない**（BA-05 で `禁止`）。新しいエージェントも、収益化の MCP サーバ（`points-mcp`）も作らない。

- **許すのは提案だけである。** 付与率の変更を `E-13` で提案することはできる。承認と反映は `R1` が管理画面で行う（変更の経路が管理画面にしか無い。AA-04 の暴走条件 #12）。付与率の変更を `E-13` で提案するのは、`R1` が管理画面の月次表を渡して依頼したときに限る（エージェントは指標を自分では読めない）。
- **指標も読ませない。** `MINE-*` `PT-*` `REV-mining-jpy`（DA-02 の 4.5）は管理画面の月次表で人間が見る。`agent/analytics-reporter` の接続先にも加えない。
- **理由。** 付与と送金は取り消せない（チェーンに残る）。BA-05 の分類基準の 2 問目（取り消せるか）で `禁止` にあたる。

## 3. 取得範囲の制約（データ契約のエージェント側）

DA-02 の 5 節が定義したデータ契約を、エージェント別に割り当てる。**契約を固定しないと、実行のたびに取得範囲が変わって `E-13` の `evidence` が比較不能になる。**

**定期実行では、下表の取得範囲を監視アプリのスケジュールの定義（実行の指示）に固定して書く**（ADR-17、TA-07 の 3.5）。ADR-05 はこの固定を n8n のワークフローに期待していた（ワークフローに書かれたとおりにしか動かない）が、エージェントを使う定期処理の起動が監視アプリに移ったため、固定する場所がスケジュールの定義になった。期間と件数をエージェントに判断させない。エージェントが書き換えられる場所に定義を置くと承認を経ずに次の実行に効くため、ADR-18 の反映では置き場所を未決定としていた。**AA-05 の ADR-18 の追加の決定で、定期実行の定義（取得範囲・頻度・使うエージェントとツール）は Git で持ち、監視アプリは承認済みの `main` から作った別のチェックアウトで読むと決まった**（TA-07 の 3.5。AA-04 の 3.5）。**下表の取得範囲を変えるには PR を通す**（`E-14` の承認と同じ経路）。エージェントが作業ツリーで定義を書き換えても、承認されて `main` に入るまで次の実行には効かない。

| エージェント | 取得範囲 | 上限 | 根拠 |
|---|---|---|---|
| `agent/seo-auditor` | `.lighthouse/` の最新ビルド結果 ／ GSC は**直近 35 日のうち 3 日前までの確定データ**（OpenSEO の `get_search_console_performance`。ページ単位） | GSC は 1 回 1,000 行まで（OpenSEO の上限）。`hasMore` が真なら `startRow` で続きを取る | GSC のデータは 2〜3 日遅れて確定する（AA-02 の 3.5） |
| `agent/keyword-researcher` | 1 回の実行で**シード 10 個まで**（読者の枠 A 4・B 2・C 2・D 2。2026-12-25）。市場は日本（日本語）に固定する | 見積もり **1,200** クレジットまで（2026-12-25 に 2,000 から下げた。`get_domain_keyword_suggestions` を許可リストから外した。`docs/superpowers/specs/2026-12-25-icp-market-research-design.md` の 6.3）。超えるなら `R2` の承認 | 月次予算 10 USD（ADR-10）を週次の実行で割った値。**2026-12-29 から定期実行は無効**（手で起動。ADR-41） |
| `agent/knowledge-scout` | **定期実行（`loop-market-research`。月・木）はシード 6 個（福祉 4・ICP 2）・SERP 10 語まで・`E-12` 6 ファイルまで**（2026-12-29。ADR-41）。手で起動したときは競合ドメイン 5 件まで | 定期実行は見積もり 750・上限 **900** クレジット。手で起動したときは 2,000 まで。超えるなら `R2` の承認 | 月に最大 9 回で 8,100。ランク追跡の約 1,100 と合わせて月 10,000 に収める |
| `agent/analytics-reporter` | **GA4・Mautic・PostHog とも直近 35 日、終端は 3 日前の終わり（JST）**（2026-10-06 に ADR-25 で変えた。旧版は Umami で、終端は昨日）・ランキングは上位 100 件／ GA4 は `E-12` を 2 件（流入・ページ）に分け、PostHog の `$web_vitals`（p75）は別の `E-12` にする（DA-02 の 5.1）／ Mautic はフォーム送信の集計のみ。**GA4 が未接続なら `auth_failed`** | `truncation_message` を見たら期間を狭めて取り直す。GA4 の `hasMore` が残ったまま全件が要る指標（`PAGEVIEW-count`）は書かない。**しきい値で欠けた値を 0 で埋めない** | 前月比較が取れる最小期間（DA-02 の 5.1）。終端の 3 日は GA4 の反映の遅れ（24〜48 時間） |
| `agent/conversation-triage` | **直近の未解決の会話に限定。最大 4 ページ**（会話 25 件／ページのサーバ固定） | 4 ページ | 件数ではなくページ数で上限を書く（Chatwoot のページ件数がサーバ固定のため） |
| `agent/lead-ops` | トスアップ対象の `E-09` のみ（`dateAdded` で絞る） | 一覧の 1 ページ分ずつ | 定期的に全件を舐めない（固定ページ件数のためリクエストが件数に比例する） |
| `agent/ops-watcher` | PostHog の直近 24 時間の例外 | PostHog の API 制限に従う | 日次の観測サイクルに合わせる |

### 3.1 応答の切り詰めを黙って受け入れない

MCP の応答は `CHARACTER_LIMIT`（25,000 文字）に収まるよう一覧の件数が半分ずつ削られ、`truncation_message` が付く。**削られた分は「次のページ」では取得できない**（ページ境界ではなく応答サイズで削るため）。

エージェントは `truncation_message` を見たら、**そのまま判断に進まず、期間や絞り込みを狭めて取り直す**。これを守らないと、`E-12` の値が「たまたま応答に収まった分」になり、再現性の条件（DA-02 の 5.3）を満たさなくなる。取り直しても収まらない場合は、その観測を `E-13` の `evidence` に使わない。

### 3.2 空配列を失敗と誤認しない、失敗を 0 と誤認しない

Mautic は 0 件のとき `[]` を返す（`null` ではない）。**「取得できたが 0 件」と「取得に失敗した」を区別する**のはエージェントの責任であり、`E-12` にはどちらであったかを記録する。

この区別は AA-04 の暴走条件 3（観測データの欠損を改善と誤認する）への直接の歯止めになる。CVR の分子が 0 件だったのか、Mautic に到達できなかったのかを取り違えると、**存在しない改善を報告する提案**が生まれる。

### 3.3 長文の扱い

1,000 文字超の文字列（`LONG_TEXT_LIMIT`）は `include_long_text=true` を指定しない限り省略される。**既定では省略されたまま判断してよい**というのが契約の前提であり、全文が根拠に必要な場合のみ明示的に指定する。

`agent/conversation-triage` が会話本文の全文を必要とする場面は限られる（一次切り分けは要約で足りる）。全文を取るのは、記事化候補として `E-12` に要約を残すときだけにする。

### 3.4 会話本文を転記しない

`agent/conversation-triage` が生成する `E-12` と社内メモには、**会話本文をそのまま貼らない**。要旨と `display_id` だけを残し、本文は Chatwoot 側を見に行かせる。

理由は 2 つ。(1) `E-12` は `E-13` の `evidence` として参照され、`E-13` は Git（GitHub）に置かれるため、**会話本文を転記すると個人情報が越境する**（DA-05 の未決定事項に既出の 2 つ目の越境）。(2) DA-04 が `E-12` について「値そのものを複製せず `ref` と `summary` だけを置く」と決めており、本文の転記はその方針にも反する。

### 3.5 人は ID で指す（実行の要約に個人情報を書かない。ADR-18）

**すべてのエージェントの定義に、次の規則を置く**（AA-05 の ADR-18 の追加の決定 4）。監視アプリの実行記録（`E-15`）には、エージェントの出力から作った要約と対象の ID だけが残り、ツールの結果は残らない（TA-07 の 3.6）。**要約はエージェントが書く**ため、要約に個人情報を書かない規則をエージェントの側に置く。

| 規則 | 内容 |
|---|---|
| 人は ID で指す | 顧客（コンタクト・会話の相手）は `E-09` の `id`、`E-10` の `display_id` で指す。**氏名・メールアドレス・電話番号・会社の担当者名を書かない** |
| 本文を引用しない | 会話本文・フォームの入力・メール本文を要約に引用しない（3.4 と同じ。要旨だけを書く） |
| 対象は ID の一覧で渡す | 実行の終わりに、触れた対象の ID（会話・コンタクト・記事の `documentId` など）を要約とは別に返す。監視アプリはこれを `E-15` の対象の ID として記録する |

- **3.4 の「会話本文を転記しない」を、`conversation-triage` だけでなく全エージェントの実行の要約に広げたものである。** 3.4 は `E-12` と社内メモの規則、本節は `E-15` の規則であり、どちらも「要旨と ID だけを残し、本文は元のシステムを見に行く」（DA-05 の 1.3・1.5）に揃う。
- **規則だけでは守りきれない。** 監視アプリが記録の前に、要約にメールアドレス・電話番号の形の文字列が無いかを検査する（TA-07 の 3.6。検査の方法は未決定）。氏名や本文の引用は形で検出できないため、この規則に頼る部分が残る。
- **規則を置く場所はエージェントの定義である。** エージェント定義を Git の管理下に置くか（`.claude/agents/`）は 8 節の未決定事項で、決まらないうちは規則の強さも「指示」にとどまる。

## 4. Claude Code の Agent teams としての編成

### 4.1 並列に走らせられるもの

```mermaid
flowchart TD
    SCHED["監視アプリの定期実行<br/>日次バッチ"] --> A1["agent/seo-auditor"]
    SCHED --> A2["agent/analytics-reporter"]
    SCHED --> A3["agent/conversation-triage"]
    SCHED --> A4["agent/ops-watcher"]
    A1 --> PW["agent/proposal-writer"]
    A2 --> PW
    A3 --> PW
    A4 --> PW
```

**観測系の 4 本は並列に走らせられる。** 根拠は 3 つ。

- **読み取り専用である**（`agent/conversation-triage` の Chatwoot だけが `read_write` だが、書くのは社内メモのみで、他のエージェントの読み取り対象に影響しない）。
- **参照する上流が重ならない**（Lighthouse と OpenSEO〈GSC〉 / GA4〈OpenSEO 経由〉 + PostHog + Mautic / Chatwoot / PostHog の Error Tracking）。PostHog と OpenSEO が 2 本から参照されるが、どちらも読み取りのため衝突しない（**2026-10-06 の注記: ADR-25 で Umami を GA4 に置き換え、`analytics-reporter` も OpenSEO を読むようになった**）。
- **書き込み先ディレクトリが分かれている**（4.3）。

`agent/proposal-writer` は 4 本の完了を**待つ**。並列に走らせると、同じ観測から複数の提案が同時に起票され、`proposal_id` の採番が衝突する。

**日次バッチを起動するのは監視アプリである**（ADR-17、TA-07 の 3.5。ADR-05 の時点では n8n だった）。前回の実行が終わっていなければ次の起動を見送り、見送ったことを記録する。開発機が止まっていれば日次バッチも走らない（止まったことはハートビートで知る。TA-07 の 8 節）。

### 4.2 逐次に依存するもの

```mermaid
flowchart LR
    KW["agent/keyword-researcher"] --> R2A{"R2 が採用"}
    R2A --> PL["agent/content-planner"]
    PL --> R2B{"R2 が承認"}
    R2B --> WR["agent/content-writer"]
    WR --> QC["agent/quality-checker"]
    QC --> R2C{"R2 が管理画面で公開"}
    R2C --> BLD["ビルドと計測<br/>監視アプリが起動"]
    BLD --> DLV{"人間が配信"}
```

**制作の連鎖は逐次で、しかも間に 4 つの人間ゲートが入る**（採用・承認・公開・配信）。これは BA-04 の更新ワークフローをそのままエージェントの編成に写したもので、並列化の余地は無い（前工程の出力が後工程の入力になり、かつ人間の決定を待つため）。

**（2026-09-19 に ADR-17 で変更）** 当初は最後のゲートを「`R2` が公開承認」の 1 つとし、承認後の公開はエージェントが行える形だった（人間ゲートは 3 つ）。ADR-15 で配信が人間の承認になり、ADR-17 で `strapi-prod` から公開の権限を外したため、**公開は `R2` が本番の管理画面で自ら行い、その後の配信も人間が行う**。公開された記事は監視アプリの定期実行が本番の Strapi を見て見つけ、Claude Code がビルドと計測を行う（案。TA-07 の 3.5・7 節）。公開と配信を同じ人が続けて行うかは運用で決める。

`agent/design-implementer` はこの連鎖の外で並列に走らせられる（コードを触り、Strapi のコンテンツを触らないため）。ただし `E-06`（CTA の表示定義）を変える場合は `agent/content-writer` と同じ記事に影響するので、そのときだけ逐次にする。

### 4.3 成果物の衝突をどう避けるか

**書き込み先ディレクトリを 1 エージェント 1 か所に固定する。** 複数のエージェントが同じファイルを書く構成にしない。

| エージェント | 書き込み先 | 状態 |
|---|---|---|
| `agent/seo-auditor` | `docs/audits/lighthouse/` `docs/audits/gsc/` `docs/audits/serp/` `docs/audits/site_audit/` | `未着手`（ディレクトリが未作成） |
| `agent/analytics-reporter` | `docs/audits/analytics/` | `未着手` |
| `agent/conversation-triage` | `docs/audits/conversations/` ／ Chatwoot の社内メモ | `未着手` |
| `agent/quality-checker` | `docs/audits/quality/` | `未着手` |
| `agent/ops-watcher` | `docs/audits/ops/` | `未着手` |
| `agent/proposal-writer` | `docs/proposals/` | `未着手` |
| `agent/knowledge-scout` | `docs/knowledge/` `docs/audits/market/` | `未着手` |
| `agent/design-implementer` | `frontend/verdant-virgo/src/`（作業ツリー） | `未着手` |
| `agent/content-writer` | Strapi の `E-04`（`documentId` 単位。**下書きのみ**。ADR-17） | `未配線` |
| `agent/distributable-builder` | `campaign-assets/<proposal_id>/`（作業場）／ Strapi の `E-04`（配布物の紹介記事の下書きだけ。`content_rewrite` は配布物の紹介記事に起票しないので、`content-writer` と同じ記事を書かない）／ 解説記事の `E-03` の `article` の関連（監視アプリが渡した 1 件だけ。ADR-42） | 実装済み（2026-12-28。ADR-39） |
| `agent/campaign-planner` | Mautic の未公開のメールとキャンペーン（新しく作るだけ） | 実装済み（ADR-32・ADR-39） |

衝突回避の規則は 3 つ。

- **1 エージェント 1 ディレクトリ。** 他のエージェントのディレクトリを読むのは自由だが、書かない（`agent/proposal-writer` は 5 つの `docs/audits/*` を読んで `docs/proposals/` にだけ書く）。
- **ファイル名に一意な ID を含める。** `E-12` は `audit_id`、`E-13` は `proposal_id`。同じファイルを 2 回書かない（追記もしない。新しい観測は新しいファイルにする）。
- **Strapi は `documentId` 単位で排他する。** 同じ記事を 2 つのエージェントが同時に編集しない。並列化が必要なら記事ごとにエージェントのインスタンスを分け、`documentId` を引数で渡す。

### 4.4 エージェントの実行を `E-15` として残す

各エージェントの実行は `E-15 AgentRun` として記録する（どの段階で失敗したかを後から特定するため）。当初は **DA-01 が `E-15` の正本を n8n の実行履歴としつつ「n8n を経由しない実行が記録されない」と未決定にしており、本編成では大半のエージェントが Claude Code から直接走る**ため、`E-15` の大半が記録されない設計だった。

**ADR-17 でエージェントの起動元は監視アプリに一本化された。** ADR-14・ADR-15 の時点では手動の指示だけが監視アプリを通り、日次バッチ（4.1）は n8n から起動する想定だった（ADR-05）。ADR-17 で定期実行も監視アプリから起動することになり、手動と定期の両方の実行が監視アプリを通る。監視アプリは実行ごとに相関 ID（ULID）を振って実行の経過と結果を記録し、定期実行も 1 回の起動を 1 回の実行として同じ形で記録する（TA-07 の 3.3・3.5）ため、その記録を `E-15` の正本にする条件が揃った。

**ADR-18（`R1` の 2026-09-19 の決定）で、監視アプリの実行記録を `E-15` の正本にした**（TA-07 の 3.6）。監視アプリはローカルに置いたまま、記録もローカルに保存する（ADR-16 の「正本はクラウド」の唯一の例外）。この編成にとって重要なのは次の 2 点である。

- **記録を書くのは監視アプリのサーバー側だけで、エージェントには書かせない。** エージェントは自分の実行の記録に書き込む手段を持たない（5.3 の「エージェントは自分の実行条件を書き換えられない」と同じ考え方。AA-04 の暴走条件 #7）。
- **記録の単位は 1 回の起動（手動の指示・定期実行）である。** 1 回の起動の中で複数のエージェントが動く場合（観測の日次バッチの 5 本など。4.1）に、エージェントごとの実行をどう区別して残すかは未決定（8 節）。
- **記録するのは要約と ID だけである**（ADR-18 の追加の決定 4）。残すのは要約・対象の ID（会話・コンタクト・記事など）・相関 ID・成否・起動の種類で、**ツールの結果（本番の Mautic・Chatwoot から読んだデータ）は残さない。** 要約はエージェントの出力から作るため、**要約に個人情報を書かない規則をエージェント定義に置く**（3.5）。記録は S3 に追記専用で写す（追加の決定 5。写しは正本ではない）。

## 5. git の制約を安全装置として扱う

### 5.1 制約の内容

DA-01 は `E-13 ImprovementProposal` の正本を Git（`docs/proposals/<proposal_id>.md`）とし、**承認を PR のレビュー**と決めた。理由は「履歴・差し戻し・取り消し」を Git / PR が既に持っており、かつ**エージェント自身が書き換えられない外部の承認機構**になるから、である。

一方、リポジトリのルール（`.claude/rules/git.md`）は次のように定めている。

- `git commit` / `git push` / `git merge` / `git rebase` / `git reset` / `git checkout -b` など**リポジトリの状態を変更する git コマンドは使用しない**。
- `git status` / `git log` / `git diff` / `git branch` / `git show` など**参照系のみ使用可能**。

したがって**エージェントはファイルを書けるが、コミットも PR 作成もできない**。

### 5.2 そこから導かれる分担

| 工程 | 主体 | 根拠 |
|---|---|---|
| `E-12` の生成（観測結果をファイルに書く） | エージェント | `自律`（読み取りのみの結果） |
| `E-13` の起票（`docs/proposals/<id>.md` を書く） | エージェント | `自律`（BA-05。提案は提案にすぎず実体に作用しない） |
| コミットとブランチの作成 | **人間**（または明示的な指示を受けた場合） | `.claude/rules/git.md` |
| PR の作成 | **人間**（同上） | 同上 |
| PR のレビュー承認（`E-14`） | **人間（`R2`）** | BA-04 の 3b、BA-05 の `承認` 分類 |
| main へのマージ | **人間（`R1`）** | BA-05 の `承認` 分類 |

### 5.3 この制約が意図せぬ安全装置として機能している

このルールは再帰的自己改善のために書かれたものではない（コミットの主導権を人間に残す、という一般的な運用上の判断である）。しかし結果として、**BA-03 が最も危険だとした「提案の生成から適用までが閉路になる」事態を、手順の約束ではなく実行手段の欠落として防いでいる。**

具体的には次の 3 点が同時に成立する。

- **エージェントは自分の提案を承認できない。** 承認は PR のレビューであり、PR を作れないエージェントはレビューの対象を作ることすらできない。BA-03 の「Accountable をエージェントに置かない」が、権限設定ではなく**到達不能性**として実装されている。
- **エージェントは自分が書いたファイルを正本に昇格させられない。** `docs/proposals/` に書かれただけのファイルは追跡されていない変更であり、Git の履歴に乗って初めて `E-13` の正本になる。**書くことと正本になることが分離している。**
- **エージェントは自分の実行条件を書き換えられない。** `.claude/rules/` も `.claude/CLAUDE.md` も Git の管理下にあり、ファイルを編集してもコミットできなければ次の実行には反映されない（作業ツリーの変更は反映されるが、人間がレビューする前にリポジトリの状態にはならない）。これは BA-05 の `禁止` 分類（エージェント自身の権限・実行条件の変更）と同じ効果を、別の経路で達成している。**定期実行の定義も同じ形にした**（ADR-18 の追加の決定 3）。定義は Git で持ち、監視アプリは承認済みの `main` から作った別のチェックアウトだけを読むため、作業ツリーの変更は次の定期実行にも反映されない。

**この 3 点は意図的に維持する。** 効率化のためにエージェントへ git の書き込み権限を与えると、上の 3 つが同時に失われる。**利便性の代償が「承認機構そのもの」であることを、判断の前に必ず確認する。**

### 5.4 制約の代償

正直に書くと、この制約には運用上の代償がある。

- **提案が起票されてから PR になるまで、人間の手作業が必ず 1 回入る。** 日次で観測して提案を出しても、人間がコミットしない限り `E-13` は Git の履歴に乗らない。ループの所要時間（BA-01 が「この基盤が最適化する対象」とした値）はこの手作業の頻度に律速される。
- **代替案としてローカルから GitHub API で起票する経路（AA-02 の I-13）がある**（ADR-05 の時点では n8n から起票する経路だったが、ADR-17 で監視アプリの定期実行から起こすローカルの経路に移した）。ただしこれは制約の回避ではなく、**承認ゲートを迂回する経路になりうる**（BA-05 が n8n のワークフロー作成を `承認` 分類にした理由と同じ）。この経路を作る場合は、起票の主体が作れるのは PR までで、**レビュー承認とマージには到達できない**ことを GitHub 側の権限で保証する必要がある。
- **（ADR-17 で生じた論点）起票の主体をエージェントにすると、5.3 の 3 点のうち 1 つ目と 2 つ目が崩れる。** ADR-17 は `I-13` の主体を「監視アプリから起動したエージェント、またはローカルの処理」とした。エージェントが PR を作れるようになると、「PR を作れないエージェントはレビューの対象を作ることすらできない」「書くことと正本になることが分離している」が成り立たなくなり、`.claude/rules/git.md` とも衝突する。**エージェントを使わないローカルの処理（監視アプリのサーバー側の決定論的な処理）で起票し、エージェントには `docs/proposals/` に書くところまでを残せば、5.3 の 3 点はそのまま維持できる**（8 節。未決定）。

## 6. Accountable をエージェントに置かないことの担保

BA-03 は 18 Capability すべてで `A` を人間のロールに置き、エージェント列に `A` を置かなかった。AA としてこれを設計で担保する方法は次の 6 つ（下の 2 つは ADR-17 で加えた）。

| 担保 | 実装 | 効き方 |
|---|---|---|
| **承認操作をエージェントの手の届く場所に置かない** | 承認 = PR のレビュー。エージェントは PR を作れない（5 節。`I-13` の起票の主体をエージェントにすると崩れる。5.4） | 到達不能性。権限設定の誤りでも破れない |
| **`full` の MCP を接続しない** | 2.1 の表。削除・統合の操作に到達できない | 到達不能性 |
| **秘密値を読めない** | `PreToolUse` フックがハード拒否する（`.claude/rules/bash-commands.md`） | 到達不能性。permission mode に関わらず効く |
| **記事の公開の権限をトークンに与えない** | `strapi-prod` の Admin トークンに公開・非公開化・削除の権限が無い。公開は `R2` が本番の管理画面で行う（ADR-17） | 到達不能性。**ただし Strapi 5 で公開だけを外せるかは実装時に確認する**（8 節） |
| **社内メモだけを使うエージェントに送信のツールを見せない** | 社内メモ専用のツールか登録を渡し、`chatwoot_send_message` を許可リストに載せない（ADR-17。2.2） | 到達不能性。**方法が未決定で、実装もまだ** |
| **`destructiveHint: true` の確認を自動承認しない** | 破壊的操作は MCP クライアント側で確認を求められる。この確認を自動で通す運用にしない（DA-05 の 4.2） | 運用上の約束。**上の 5 つと違い、設定次第で破れる** |

**`destructiveHint` の行だけが約束にとどまる。** `destructiveHint` の確認をどう扱うかは MCP クライアント側の設定であり、リポジトリでは制御できない。**したがって `destructiveHint` に依存しない**（削除系のツールは `full` を接続しないことで到達不能にしてあり、`destructiveHint` は二重の防御として扱う）。

## 7. 既存の知識資産の使い方

リポジトリには 3 系統のスキルがある。**エージェント定義（`.claude/agents/`）もコマンド（`.claude/commands/`）も存在しない**ため、現時点でエージェントに与えられている知識はこのスキル群だけである。

| 資産 | 所在 | どのエージェントが使うか | 使い方 |
|---|---|---|---|
| n8n 公式スキル 14 本 | リポジトリルートの `.claude/skills/` | `agent/proposal-writer`（ワークフローを対象とする提案を設計するとき。**起票の搬送は ADR-17 で n8n から外れた**）／ ワークフローを実装する人間 | **`using-n8n-skills-official` がメタスキル**。まずこれを読み、そこからの振り分けに従う（`middleware/n8n/AGENTS.md` の指示）。個別スキルを直接読みに行かない |
| **OpenSEO スキル 10 本** | リポジトリルートの `.claude/skills/`（`every-app/open-seo` から取り込み。`skills-lock.json`） | 下の 7.3 | **許可リスト（2.4）の範囲でしか動かない。** 許可されていないツールを呼ぶ手順は、その手順で止まる |
| PostHog スキル 4 本 | `backend/.claude/skills/`（Replay Vision 系 3 本）と `backend/strapi-system/.claude/skills/`（`integration-javascript_node`） | `agent/ops-watcher` `agent/analytics-reporter` | Replay Vision のスキャナは**セッションリプレイが記録されていることが前提**で、現状は記録対象が無い。`integration-javascript_node` はブラウザ側 SDK を入れる際（AA-02 の I-06）に参照する |

### 7.1 スキルとエージェントの関係

- **スキルは知識であってエージェントではない。** スキルを読んだからといって権限が増えるわけではなく、`ACCESS_LEVEL` の制約はそのまま効く。
- **n8n を触るエージェントは `agent/proposal-writer` のみ**とし、他のエージェントには n8n スキルを読ませない（読ませても権限が無いため無駄であり、かつ「ワークフローを作れば承認を迂回できる」という経路をモデルに示唆しないため）。
- **n8n ワークフローの作成・変更は `承認` 分類**（BA-05）。エージェントが設計案を出すところまでが `自律` で、実際にワークフローを作るのは承認後の操作になる。**ADR-16 で、承認後のワークフローを本番に置く操作（作成と更新）は `n8n-prod` で Claude Code が行えるようになったが、本番での有効化は人間（`R1`）が行う**（BA-05 の「n8n のワークフローの本番での有効化」）。

### 7.2 PostHog の Self-driving との関係

PostHog 側では Self-driving（Scout 2 本、Replay Vision スキャナ 2 本、実行予算 1 日 100 回）が稼働している。これは **PostHog の中で完結する別系統の自動化**であり、本 EA のエージェント編成には含めない。

ただし 2 点を設計事項として記録する。

- **PostHog の Self-driving が生成する知見は `E-12` として取り込まれていない。** 取り込むなら `agent/ops-watcher` の入力に加えることになるが、PostHog 側の出力形式が `E-12` の型と揃っていない。
- **実行予算（1 日 100 回）は本 EA の管理下に無い。** AA-04 の安全装置（1 サイクルあたりの変更上限）は `docs/proposals/` 側でしか効かず、PostHog 側の自動化には及ばない。

### 7.3 OpenSEO スキルの割り当て

| スキル | 使う主体 | 扱い |
|---|---|---|
| `keyword-research` | `agent/keyword-researcher` | 使う。**タグ付けと保存は OpenSEO の中の作業場まで**で、採用は Strapi の `E-01`（`R2` の承認） |
| `keyword-clustering` | `agent/keyword-researcher` | 使う。クラスタを既存ページ・予定ページに対応させた結果は、`agent/content-planner` の入力（`E-03` の起案）として `E-01` に残す |
| `competitor-analysis` / `competitive-landscape` | `agent/knowledge-scout` | 使う。出力は `docs/knowledge/` と `E-12`（`source: market`） |
| `seo-audit` | `agent/seo-auditor` | **参照に限る。** 監査の実行（`run_site_audit`）は許可しない。1 ページのレポートという出力形式は採らず、`E-12` に正規化する |
| `link-prospecting` | **使わない** | 連絡先の探索と**アウトリーチ文面の作成**を含む。外部への送信は `承認` 分類（BA-05）であり、被リンク獲得の施策そのものが未決定 |
| `seo-project-setup` | **人間（`R1`）** | OpenSEO のプロジェクト設定と GSC の接続を行う。**プロジェクトの記憶を書き換える**ため、エージェントには使わせない |
| `seo-coach` | 人間 | OpenSEO の使い方の案内。エージェントの編成には含めない |
| `local-seo` | **使わない** | ローカル SEO は対象外（ADR-09） |
| `simple-issue-description` | **使わない** | OpenSEO 上流への Issue 作成用であり、本基盤の業務ではない |

### 7.4 OpenSEO の中の自動実行との関係

OpenSEO には本 EA の外で動く自動実行が 2 つある。**どちらも 7.2 の PostHog の Self-driving と同じく、本ループの安全装置が及ばない。**

| 自動実行 | 扱い |
|---|---|
| **ランク追跡のスケジュール**（日次・週次・月次） | **設定を `承認`（`R2`）にする**（BA-05）。設定の実体は OpenSEO の DB にあり Git の外にある（TA-05 の 6 節）。一度設定すると課金が自動で続く |
| **SAM**（アプリ内の SEO エージェント。OpenRouter を使う） | **有効化しない**（`OPENROUTER_API_KEY` を設定しない。ADR-09）。有効化すると、承認ゲートも費用の上限も知らない 2 つ目のエージェントが同じデータに書き込めるようになる |

## 8. 未決定事項

- **`CAP-16` の知見に対応する `E-ID` が DA-01 に無い。** `agent/knowledge-scout` の出力を `docs/knowledge/` の Markdown としたが、これは正本としての定義を持たない。`E-12 AuditResult` の `source` に `research` を足すか、新しいエンティティを立てるかは指標 ID の正本（DA-02 の 4 節）への追加が必要。
- **`agent/analytics-reporter` の「レポート系に限定する」が `ACCESS_LEVEL` では表現できない。** `mautic_get_contact`（個票）と `mautic_query_stats`（集計）はどちらも参照系として `read_only` に含まれるため、個票を読ませない制約はエージェントの指示側にしか置けない。これを構造的に保証するには、集計専用のツールだけを公開する 3 つ目の MCP サーバ（もしくは `mautic-mcp` への `ACCESS_LEVEL` 追加）が要る。
- **`strapi-mcp` に書き込みを任せる 3 本（`keyword-researcher` / `content-planner` / `content-writer`）の権限保証。** 2.1 の表で Strapi 側の権限を割り当てているが、**`strapi-mcp` はリポジトリ管理外であり、`ACCESS_LEVEL` も `sanitize()` も保証できない**。この 3 本については、表に書かれた権限は「設計した権限」であって「保証された権限」ではない。問題の全体と選択肢は **AA-05 の ADR-07** に集約した（`R1` の判断待ち）。**ADR-16 で、本番（`strapi-prod`）では Admin トークンの権限が `ACCESS_LEVEL` 相当の境界になった**（削除を与えない）。**ADR-17 で公開・非公開化の権限も外し、下書きまでにした。** `sanitize()` と `CHARACTER_LIMIT` が及ばない点と、開発環境の `strapi-mcp` の境界は変わらない。
- **（2026-09-19 に AA-05 の ADR-18 で解決）`E-15 AgentRun` の記録手段。** 本編成では大半のエージェントが Claude Code から直接走るため、n8n の実行履歴を正本にしても記録されなかった。ADR-14 の時点では「エージェントの起動元が監視アプリに一本化されるなら」という条件付きで、ADR-17 で一本化された。**ADR-18 で、監視アプリの実行記録を正本にした**（4.4、TA-07 の 3.6）。
- **（2026-09-19 に AA-05 の ADR-18 の追加の決定で一部解決）`E-15` に記録する範囲と、1 回の起動の中のエージェントの区別**（ADR-18 で生じた論点。4.4）。ツールの結果を残すか、要約と ID だけにするか。観測系・顧客対応系のエージェント（2.5）は本番の `E-09` `E-10` を読むため、ツールの結果を残すと本番の個人情報がローカルに残る（DA-05 の 1.5）。2.2 の「会話本文に到達できるエージェントを 1 本に絞る」は、記録を読む人間と監視アプリの画面にまでは及ばない、としていた。**記録する範囲は要約と ID だけに決まった**（ツールの結果は残さない。要約にも個人情報を書かない規則を 3.5 に置いた）。これで記録を読む人間と監視アプリの画面に会話本文が出ることも無くなる前提になった。**残るのは、1 回の起動の中のエージェントの区別**（エージェントごとに要約と ID を分けて残すか、起動ごとに 1 つにまとめるか）である。判断者 `R1`。
- **要約の個人情報の検査の方法**（3.5。ADR-18 の追加の決定で残った論点。TA-07 の 9 節）。監視アプリが記録の前にメールアドレス・電話番号の形を検査する。検出したときに記録を拒むか、伏せて記録するかと、形で検出できない氏名・本文の引用を規則だけに任せてよいかを決める。判断者 `R1`。
- **定期実行でエージェント定義をどこから読むか**（ADR-18 の追加の決定 3 から生じた論点。**本ファイルが見つけた論点**）。定期実行の定義（取得範囲・頻度・使うエージェントとツール）は承認済みの `main` のチェックアウトから読むが、**起動された Claude Code が読むエージェント定義・`.claude/rules/`・`.claude/CLAUDE.md` が作業ツリーのものだと、作業ツリーの変更が次の定期実行に効く**（5.3 の「作業ツリーの変更は反映される」）。定期実行の Claude Code も `main` のチェックアウトで動かすか、作業ツリーで動かすかを決める。下の「`.claude/agents/` にエージェント定義を置くかどうか」と一体で決める。判断者 `R1`。
- **（2026-09-19 に ADR-15 で解決）観測系・顧客対応系のエージェントの本番への接続。** 本番用の MCP の登録で読み書きする（2.5）。
- **（2026-09-19 に ADR-16 で解決）本番の Chatwoot でエージェントに顧客へのメッセージ送信を許すか。** **許す。** 送信系のツールを外さず、送信は BA-05 のとおり `承認`（`R3`）で扱う（2.5）。
- **（2026-09-19 に ADR-16 で解決）本番の `ACCESS_LEVEL` の上限。** **`read_write` で確定した**（暫定を外した）。`strapi-prod` は Admin トークンの権限で同等に絞る（2.5）。**ADR-17 で `strapi-prod` は下書きまでに絞った。**
- **（2026-09-19 に ADR-17 で決着）`content-writer` から記事の公開の権限を外せるか。** ADR-16 の反映の途中で、次の項目の一部として「記事の公開（`R2` の承認）を Admin トークンの権限で外せるか」を未決定にしていた。**ADR-17 で、`strapi-prod` のトークンに公開・非公開化・削除の権限を与えないと決めた。** 公開は `R2` が本番の管理画面で自ら行う。トークンが 1 つでも 3 本のどれも公開できないため、公開については登録を分ける必要が無くなった。**残るのは、Strapi 5 の Admin トークンで「公開だけを外す」権限の設定ができるかの実装時の確認である**（TA-07 の 9 節）。できない場合は、エージェントが公開できてしまう状態で運用するか、自作の MCP に切り替えるかを決め直す（AA-05 の ADR-07）。判断者 `R1` `R2`。
- **`strapi-prod` の Admin トークンをエージェント別に分けるか。** 2.1 の表は Strapi 側の権限をエージェントごとに変えている（`keyword-researcher` は `E-01`、`content-planner` は `E-03`、`content-writer` は `E-04`）が、本番の登録（`strapi-prod`）が 1 つでトークンが 1 つだと、3 本が同じ権限（3 つのコンテンツタイプの下書き）で動く。公開の権限は ADR-17 で全員から外したため、**残る差はコンテンツタイプの範囲だけ**である。この差を仕組みで守る必要があれば、エージェントごとに登録とトークンを分ける。判断者 `R1` `R2`。
- **社内メモの分け方**（2.2。ADR-17）。社内メモ専用のツールを `chatwoot-mcp` に足すか、社内メモ用の登録を分けるか。**登録を分ける方法では、今の `ACCESS_LEVEL` の 3 段階（`read_only` ⊂ `read_write` ⊂ `full`）に「社内メモだけを書ける」段階が無い**ため、`chatwoot_send_message` を見せないには許可リスト（クライアント側。2.4 と同じ強さ）に頼ることになる。ツールを足す方法ならサーバ側で `private` を固定できる。判断者 `R1`。
- **顧客への送信を担うエージェント。** ADR-16 で本番の送信を許したが、12 本のエージェントのうち顧客に送信するものは無い（ADR-17 で `conversation-triage` から送信のツールを外した）。管理者の指示で Claude Code が直接送るのか、送信専用のエージェントを定義するのかを決める。後者の場合、そのエージェントは会話本文に到達するため、2.2 の「会話本文に到達できるエージェントを 1 本に絞る」が崩れる。判断者 `R1` `R3`。
- **`I-13` の起票の主体**（5.4。ADR-17）。エージェントにすると 5.3 の安全装置が崩れる。エージェントを使わないローカルの処理にするかを決める。判断者 `R1`。
- **定期処理とエージェントの対応。** TA-07 の 3.5 が挙げた 4 つの定期処理のうち、観測の日次バッチは 4.1 の 5 本が担う。**公開された記事の確認（ビルドと計測）と、誤った書き込みの突き合わせを担うエージェントは定義していない。** とくに突き合わせはエージェント専用ユーザーの送信を会話ごとに読むため、会話本文に触れる。2.2 の原則（会話本文に到達できるのは `conversation-triage` だけ）を守るなら、`conversation-triage` に担わせるか、エージェントを使わない監視アプリの処理にする必要がある。判断者 `R1`。
- **`n8n-prod` を使うエージェント。** ADR-16 で n8n のワークフローを本番に置く経路（`n8n-prod`）ができたが、12 本のエージェントのどれにも割り当てていない（2.5）。7.1 は n8n を触るエージェントを `agent/proposal-writer` に限り、しかも設計案までとしている。管理者の指示で Claude Code が直接行うのか、エージェントを 1 本足すのかを決める。判断者 `R1`。
- **`R2` への承認の一点集中。** 12 本のエージェントのうち 6 本の出力が `R2` の承認を待つ（`E-01` の採用、企画の採否、記事の公開、提案の採用）。BA-05 が未決定として残した「`R2` が不在のときの代理承認」が決まらない限り、**エージェントを増やすほど `R2` の待ち行列が伸びる**。**ADR-17 で記事の公開は「`R2` の承認」から「`R2` が本番の管理画面で自ら行う操作」に変わり、`R2` の手作業が 1 つ増えた。**エージェントの本数はこの待ち行列の長さで制限される（BA-03 の「`R2` が承認できる量を超える生成は行わない」の定量化が必要）。
- **`.claude/agents/` にエージェント定義を置くかどうか。** リポジトリに存在しないため、置けばエージェントの定義が Git の管理下に入り、5.3 の「エージェントは自分の実行条件を書き換えられない」がエージェント定義にも及ぶ。一方で `.claude/` 配下の構成変更は `R1` の判断事項であり、AA では決めない。
- **OpenSEO の許可リストはクライアント側の設定である**（2.4）。ADR-03 の「サーバ側で登録しない」と違い、エージェント定義を書き換えれば外れる。`.claude/agents/` を Git の管理下に置くかどうか（上の項目）が決まらないと、この許可リストの強さも決まらない。
- **`CAP-16` の知見のうち、定量的なもの（競合の順位・検索ボリューム・被リンク数）は `E-12`（`source: market`）に置けるようになった**（DA-01 の 4 節）。定性的な知見メモ（`docs/knowledge/`）に対応する `E-ID` が無いことは変わらない。
