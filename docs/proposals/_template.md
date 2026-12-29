---
# E-13 ImprovementProposal のテンプレート。規約は docs/proposals/README.md、項目の意味は DA-01 の 6 節。
# agent/proposal-writer だけが docs/proposals/PRP-<西暦>-<連番 4 桁>.md として起票する。コメントは消してよい。
proposal_id: PRP-2026-0001
created_at: 2026-10-04T07:00:00+09:00
created_by: agent/proposal-writer
agent_run_id: 01JBQZ8F3K7XN2M5V9TWRC4HED   # 渡された CORRELATION_ID（監視アプリを通らない実行では自分で発行した ULID）
evidence:                                  # 1 件以上。fetch.outcome が ok / empty_but_ok で、measured_at が 14 日以内のものだけ
  - audit_id: AUD-2026-1004-lighthouse-0001
    source: lighthouse
    ref: docs/audits/lighthouse/AUD-2026-1004-lighthouse-0001.md
    summary: "要旨だけ。会話本文・email・氏名・電話番号・GSC の個々の検索クエリを書かない"
target:
  entity: E-05                             # 変更対象の E-ID
  identifier: "url_path=/"                 # documentId / url_path / cta_id など
  also_affects: []
change:
  kind: technical_seo                      # content_rewrite | cta_swap | internal_link | technical_seo | config_change | accessibility | email_campaign | distributable（experiment_start は起票しない）
  # distributable・email_campaign の description は |- （改行を残す書き方）で書き、先頭の行（配布物は 3 行、メールは 2 行）を決まった形にする（記入例はこのファイルの最後の節）。ほかの kind はこの行を書かない
  description: "何を、どう変えるか"
  diff_ref: null                           # 起票時は null。I-13 が PR 番号を書き戻す
expectation:
  metric: LH-performance                   # DA-02 の指標 ID
  baseline: 0.99
  target: 1.0
  judge_after: 2026-11-03                  # 既定は 30 日後
  judge_by: R3
risk:
  level: low                               # low | medium | high（reversible: false なら high）
  description: "想定される悪影響"
  blast_radius: "影響範囲"
approval:
  state: draft                             # 起票時は必ず draft。agent は他の値を書かない
  approver: null
  decided_at: null
  record_ref: null
applied_at: null
verification:
  state: pending
  verified_at: null
  result: null
  audit_ref: null
rollback:
  procedure: "コマンド・PR 番号・版番号まで具体的に書く"
  reversible: true                         # Git の外（n8n / Mautic / PostHog / OpenSEO）に作用するなら false
  deadline: 2026-12-03
---

# 提案の説明

承認者（`R2`）が読む説明を書く。個人情報と、会話・フォームの本文を書かない。人は ID で指す。

## 背景（根拠）

`evidence[]` の `E-12` を `audit_id` で指しながら、何が観測されたかを要旨で書く。

## 変更内容

## 期待する効果と判定

## リスクとロールバック

## （記入例。起票するファイルには写さない）`distributable`・`email_campaign` の `target` と `change`

先頭の行（配布物は 3 行、メールは 2 行）は、行の全体の一致で読まれる。順・空白・コロンを変えず、後ろに説明やコメントを足さない。決まりの正本は `.claude/agents/proposal-writer.md` の「配布物とメールの提案」。中身は架空の例。

配布物（`distributable`）。改訂では 2 行目を `版: 改訂` にし、`改める理由:` と `改める範囲:` を足す。記事の本文だけを直す改訂は、3 行目を `Plugin の変更: なし` にする。

```yaml
target:
  entity: article
  identifier: "distributable:vendor-estimate-check@v2"
  also_affects: []
change:
  kind: distributable
  description: |-
    読者: midsize_owner
    版: 改訂
    Plugin の変更: あり
    テーマ: 外注の見積もりを比べる点検表
    読み手の課題: 見積もりの項目が会社ごとに違い、比べられない
    主題の語句: システム開発 見積もり 比較
    KD: 未確認
    Plugin でできること: 見積もりの項目を観点の表に当てはめ、抜けと確かめる質問を出す。Skill 1 本。MCP サーバは要らない
    動画: 今のものを残す
    PDF 版: 作り直す
    改める理由: 出典の指針の 2027 年度版で、契約の章の項目が変わった（AUD-YYYY-MMDD-market-NNNN）
    改める範囲: 記事の「契約の前に確かめること」の節と出典、Plugin の Skill の観点の表
  diff_ref: null
```

配布物の新規（`@v1`）で、支える記事（同じテーマの 2 本目の記事）を書くとき。`support_articles` は `distributable` の新規だけに書ける任意の欄で、最大 1 件。支える記事が作れないテーマは省略する（`[]` と同じ）。改訂とほかの `kind` には書かない（書くと `E-13` 全体が読めない）。欄の意味は [README.md](./README.md) の「支える記事」。

```yaml
target:
  entity: article
  identifier: "distributable:care-wage-allowance-check@v1"
  also_affects: []
change:
  kind: distributable
  description: |-
    読者: welfare_partner
    版: 新規
    Plugin の変更: あり
    テーマ: 処遇改善加算の要件の点検表
    読み手の課題: 区分ごとの要件が多く、自分の事業所が満たしているか確かめられない
    主題の語句: 処遇改善加算 チェックリスト
    KD: 未確認
    Plugin でできること: 区分ごとの要件を観点の表に当てはめ、抜けと確かめる資料を出す。Skill 1 本。MCP サーバは要らない
    動画: 作る
    PDF 版: 作る
  explainer:                 # 新規（@v1）では必ず書く。解説記事の狙う語句（主題の語句と同じ）と、答える問い
    query: 処遇改善加算 チェックリスト
    question: 処遇改善加算の要件を満たしているかを、何を見て確かめればよいか
  support_articles:
    - slug: care-wage-allowance-requirements
      query: 処遇改善加算 要件
      question: 自分の事業所は、どの区分の要件を満たせばよいか
  diff_ref: null
```

記事を紹介するメール（`email_campaign`）。紹介する記事は公開済みで、まだメールで紹介していないもの。識別子の `#` の後ろは、紹介する記事の slug と同じにする。

```yaml
target:
  entity: mautic_segment
  identifier: "segment:email-optin#vendor-estimate-check"
  also_affects: []
change:
  kind: email_campaign
  description: |-
    読者: midsize_owner
    紹介する記事: /blog/vendor-estimate-check/
    テーマ: 外注の見積もりの比べ方
    読み手の課題: 見積もりの項目が会社ごとに違い、比べられない
    伝える要点: 比べる前にそろえる項目と、業者に確かめる質問
  diff_ref: null
```
