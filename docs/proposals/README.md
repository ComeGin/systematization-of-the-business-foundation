# 改善提案（`E-13 ImprovementProposal`）

`agent/proposal-writer` だけが起票する `E-13` の置き場。型の定義と項目の意味は [DA-01 の 6 節](../RequirementDefinition/DA/01-conceptual-data-model.md)、状態遷移は [DD-01 の 8 節](../DetailedDesign/01-flow-specification-rules.md)、起票前チェックと起票（`I-13`）は [DD-06](../DetailedDesign/06-proposal-loop-flows.md) にある。この README は実装用の規約である（食い違ったら上位の文書が正しい）。

## 置き場とファイル名

```
docs/proposals/<proposal_id>.md     例 docs/proposals/PRP-2026-0001.md
```

- `proposal_id` は `PRP-<西暦>-<連番 4 桁>`。連番は**既存ファイルの最大値 + 1**（起票者が 1 本だけなのでロックは要らない。DD-01 の 3.6）
- ファイル名に ULID を使わない
- **却下された提案も削除しない**（同じ提案の再起票を検出するため）

## frontmatter

項目は DA-01 の 6.1 のとおり。実装で迷いやすい点だけを書く。

```yaml
---
proposal_id: PRP-2026-0001
created_at: 2026-10-04T07:00:00+09:00
created_by: agent/proposal-writer
agent_run_id: 01JBQZ8F3K7XN2M5V9TWRC4HED   # 監視アプリが渡した相関 ID（ULID）。E-15 を引くキー
evidence:
  - audit_id: AUD-2026-1004-lighthouse-0001
    source: lighthouse
    ref: docs/audits/lighthouse/AUD-2026-1004-lighthouse-0001.md
    summary: "トップページの LH-seo は 1.0 を維持、LH-performance が 0.84"
target:
  entity: E-05
  identifier: "url_path=/"
  also_affects: []
change:
  kind: technical_seo          # content_rewrite | cta_swap | internal_link | technical_seo | experiment_start | config_change | accessibility | email_campaign | distributable
  description: "..."
  diff_ref: null               # 起票時は null。I-13 が PR 番号を書き戻す（例 "PR #12"）
expectation:
  metric: LH-performance
  baseline: 0.84
  target: 0.90
  judge_after: 2026-11-03
  judge_by: R3
risk:
  level: low                   # low | medium | high（reversible=false なら high）
  description: "..."
  blast_radius: "..."
approval:
  state: draft                 # draft | review | approved | rejected | applied | rolled_back
  approver: null
  decided_at: null
  record_ref: null
applied_at: null
verification:
  state: pending               # pending | improved | no_change | degraded
  verified_at: null
  result: null
  audit_ref: null
rollback:
  procedure: "..."
  reversible: true
  deadline: 2026-12-03
---
```

## 変更の種類（`change.kind`）

| 種類 | 変えるもの | 適用の主体 | 起票 |
|---|---|---|---|
| `content_rewrite` | 記事の本文 | エージェントが Strapi の下書きとして作り、公開は `R2`（人） | する |
| `cta_swap` | CTA の差し替え | エージェントが差分を作り、配信は人 | する |
| `internal_link` | 内部リンク | エージェントが差分を作り、配信は人 | する |
| `technical_seo` | 構造化データ・メタ情報などの技術 SEO | エージェントが差分を作り、配信は人 | する |
| `accessibility` | a11y の違反を直すコード | エージェントが差分を作り、公開の前に人がスクリーンリーダーで確かめる | する |
| `distributable` | 無料で配る Agent 用の Plugin と、その紹介記事（`target.entity` は `article`、`target.identifier` は `distributable:<テーマの slug>@v<版の番号>`。新規は `@v1`、改訂は同じテーマの最大の番号 + 1〈却下・差し戻しになった番号も数える〉。2026-12-28） | エージェントが記事の下書きと Plugin の原稿を作り、公開は `R2`（人） | する（道具を求める検索か、同じ悩みを繰り返す問い合わせの `E-12` があるとき。改訂は、制度・資料の改定か、直すべき点の観測があるとき）。`change.description` の先頭の 3 行は `読者:`・`版:`・`Plugin の変更:`。配布物の紹介記事は `content_rewrite` で起票せず、この種類の改訂にする |
| `email_campaign` | **公開済みの記事を紹介する** Mautic のメールとキャンペーン（記事・Plugin・動画は作らない。`target.entity` は `mautic_segment`、`target.identifier` は `segment:email-optin#<テーマの slug>`。配布物の改訂のお知らせは `segment:email-optin#<テーマの slug>@v<版の番号>`。送り先は `email-optin` だけ。同じセグメントへの同じテーマ〈お知らせは同じ版〉だけが重複になる） | **エージェントが未公開で作る。改善ループの画面で OK した後、監視アプリが送る**（送信は取り消せない） | する（紹介する記事が公開済みで、読み手の課題を示す `E-12` があるとき）。`change.description` の先頭の 2 行は `読者:`・`紹介する記事:`。**改訂のお知らせは 3 行目に `配布物の提案:` を足し**、ほかの `email_campaign` より先に起票する（公開サイトの登録の枠での約束） |
| `config_change` | 安全装置・設定の変更 | 人が手で行う（作用のジョブを作らない。画面では「人が手で行う」項目） | する（安全装置が実際に妨げになった事例があるとき） |
| `experiment_start` | AB テストの開始 | — | **しない**（AB テストは扱わない。2026-11-09。過去の `E-13` を読めるよう値としてだけ残る） |

`distributable`・`email_campaign` の `change.description` は `|-` で書く。先頭の 2〜3 行は監視アプリと作るエージェントが行の全体の一致で読む（記入例は [`_template.md`](./_template.md) の最後の節）。読者は ICP（`midsize_owner`）2：福祉（`welfare_partner`）1 の順で、2 つの種類を別々に数える。起票の条件・お知らせの順・検査の例外の正本は `.claude/agents/proposal-writer.md` の「配布物とメールの提案」。

`PRP-2026-0007` は、記事・Plugin・メールを 1 つの `email_campaign` にまとめていたころの旧い形の 1 件で、配布物の側は `distributable:welfare-annual-compliance@v1` とみなす（ファイルは書き換えない）。

## 状態を動かせる主体

| 遷移 | 主体 | エージェントが行えるか |
|---|---|---|
| （無）→ `draft` | `agent/proposal-writer` | 可 |
| `draft` → `review` | `I-13`（監視アプリが PR を作る。1 周目は人間） | 不可 |
| `review` → `approved` / `rejected` | `R2`（PR のレビュー） | **不可** |
| `approved` → `applied` | 本番に作用させた主体（MCP の書き込みは Claude Code、配信・n8n の有効化・`distributable` の公開は人間、`email_campaign` の送信は監視アプリ） | 一部のみ |
| `applied` → `verification` の判定 | 再計測はエージェント、判定は `R3` | 再計測のみ |
| `applied` → `rolled_back` | `R1` / `R2` | 不可 |

禁止: `draft` → `applied`、`applied` → `draft`、検証後 → `applied`。

## 起票前チェック

`agent/proposal-writer` は起票の前に 16 項目をすべて検査する（1〜15 は DD-06 の 1.2。16 は `email_campaign` の歯止めで、2026-12-24 に `.claude/agents/proposal-writer.md` に足した。検査 6 は `distributable` の新規〈`@v1`〉を数えない。2026-12-28）。1 つでも通らなければ起票せず、最終出力の `SUMMARY:` 行に理由を書く（監視アプリが `E-15` に `skipped` として残す）。起票できなかった改訂のお知らせは、起票できるまで毎回 `SUMMARY:` に `改訂のお知らせが未起票: <slug>@v<n>（<理由>）` と書く。

## 本文

承認者（`R2`）が読む説明を書く。**個人情報と、会話やフォームの本文を書かない。** 人は ID で指す。
