# 観測結果（`E-12 AuditResult`）

観測エージェントが書く `E-12` の置き場。型の定義は [DA-01 の 4 節](../RequirementDefinition/DA/01-conceptual-data-model.md)、取得の記録（`fetch`）は [DD-01 の 4.3](../DetailedDesign/01-flow-specification-rules.md)、ファイル名は [DD-01 の 3.5](../DetailedDesign/01-flow-specification-rules.md) に従う。この README は、それらを 1 枚にまとめた実装用の規約である（食い違ったら上位の文書が正しい）。

## 置き場とファイル名

```
docs/audits/<source>/<audit_id>.md
```

| `source` | 書くエージェント | 中身 |
|---|---|---|
| `lighthouse` | `agent/seo-auditor` | Lighthouse CI の結果（`frontend/verdant-virgo/.lighthouse/` を正規化したもの） |
| `gsc` | `agent/seo-auditor` | Search Console の実績（OpenSEO 経由） |
| `serp` | `agent/seo-auditor` | 順位計測（OpenSEO のランク追跡） |
| `site_audit` | `agent/seo-auditor` | サイト監査（OpenSEO） |
| `analytics` | `agent/analytics-reporter` | GA4（OpenSEO 経由。流入・ページ・参照元）・PostHog（実測の Core Web Vitals・記事のイベント）・Mautic（CV）の集計値（個票を含めない）。**2026-10-06 ADR-25: 旧版は Umami・PostHog・Mautic** |
| `conversations` | `agent/conversation-triage` | 問い合わせの一次切り分けの集計 |
| `ops` | `agent/ops-watcher` | Error Tracking と死活 |
| `quality` | `agent/quality-checker` | 機械チェックの結果 |
| `market` | `agent/knowledge-scout` | 競合・SERP の市場データ |
| `voice` | `agent/voice-seo-bi`（**Claude Code のエージェント定義ではない**。オンプレに常駐する音声 SEO BI エージェント `backend/livekit-agent`。2026-11-21 に追加。ADR-33） | 運用者との対話の要約（問いの要約・使ったツール・結果 ID）。**発話の全文・個人情報・音声・映像は書かない**。書き先は環境変数 `VOICE_AUDIT_DIR`（監視アプリの作業場の `docs/audits/voice/`）。frontmatter は下の「`voice` の書き方」 |

- **1 つの `source` のディレクトリに書くエージェントは 1 本だけ**（AA-03 の 4.3）。採番が衝突しないのはこのためである（DD-01 の 3.6）
- `audit_id` は `AUD-<西暦>-<月日>-<source>-<連番 4 桁>`（例 `AUD-2026-1004-lighthouse-0001`）。連番は**同じ日・同じ `source` の既存ファイルの最大値 + 1**。ロックは要らない
- **Glob は今日の分・日付の範囲に絞る**（2026-11-17）。エージェントの Glob は更新の古い順に 100 件で打ち切られ、ディレクトリ全体を Glob すると新しい観測から落ちる（連番が重なれば前の観測を上書きする）。結果に打ち切りの注記が出たら、範囲を分けて Glob し直す
- **30 日より前の観測は作業場から外れる**（2026-11-17）。夜のバックアップ（builtin `backup`）が、S3 に送ったことを確かめてから、監視アプリのデータディレクトリ（`audits-archive/`。エージェントからは読めない）へ移す。同じ `source`・同じ `target_ref` の最新は日付にかかわらず残す。詳しくは `backend/control-plane/README.md` の「古い観測を作業場から外す」

## frontmatter

```yaml
---
audit_id: AUD-2026-1004-lighthouse-0001
source: lighthouse
created_by: agent/seo-auditor
target_ref: "E-05 url_path=/"          # 対象の E-ID と識別子
measured_at: 2026-10-04T06:00:00+09:00 # データが表す時刻（Lighthouse は計測時刻）
metrics:                               # 計測値。キーは DA-02 の指標 ID か、ツールの項目名
  LH-seo: 1.0
  LH-performance: 0.98
fetch:                                 # DD-01 の 4.3
  outcome: ok                          # ok | empty_but_ok | timeout | unreachable | auth_failed | permission_denied | rate_limited | truncated | invalid_response
  attempts: 1
  correlation_id: 01JBQZ8F3K7XN2M5V9TWRC4HED
  measured_at: 2026-10-04T06:00:05+09:00 # 取得を完了した時刻
  range:                               # 期間を持たない観測では省略
    from: 2026-09-04
    to: 2026-10-03
  note: ''
raw_ref: ".lighthouse/lhr-1759525200000.json"  # 元データへの参照（任意）
---
```

| 項目 | 必須 | 注意 |
|---|---|---|
| `audit_id` `source` `created_by` `target_ref` `measured_at` `metrics` | 必須 | `metrics` が空でよいのは `fetch.outcome` が `empty_but_ok` 以外の失敗のときだけ |
| `fetch.outcome` `fetch.attempts` `fetch.correlation_id` `fetch.measured_at` | 必須 | **`ok` と `empty_but_ok` 以外は `E-13` の `evidence` に使えない** |
| `fetch.range` | 期間を持つ観測で必須 | GSC は `range.to` が `fetch.measured_at` の 2〜3 日前になる。混同しない |
| `raw_ref` | 任意 | 個人情報を含むファイルを指さない |

### `voice` の書き方（2026-11-21 に追加。ADR-33）

| 項目 | 値 |
|---|---|
| `source` / `created_by` | `voice` / `agent/voice-seo-bi` |
| `target_ref` | `"OpenSEO project=<id> domain=<domain>"`（音声の対話に当たる E-ID が無いため、読んだ OpenSEO のプロジェクトで指す） |
| `metrics` | `VOICE-session-seconds`・`VOICE-tool-calls`・`VOICE-tool-errors`・`VOICE-questions`（DA-02 の 4.6） |
| `fetch.range` | 書かない（対話は期間を持たない。問いごとの期間は本文の要約に書く） |
| `fetch.correlation_id` | 対話（セッション）の ULID |
| 本文 | 問いの要約・使ったツール・結果 ID だけ。**発話の全文と個人情報は書かない** |

### `market` の書き方（2026-12-25 に追加）

| 項目 | 値 |
|---|---|
| `source` / `created_by` | `market` / `agent/knowledge-scout` |
| `target_ref` | 競合ドメインごと `"market domain=<ドメイン>"`、語ごと（SERP ごと）`"market serp=<語句>"`、定期実行で 1 語も書けなかったときのシードの記録 `"market seeds"`（どれも E-ID を持たない対象のため） |
| `metrics` | ドメインごと `MARKET-organic-traffic`・`MARKET-organic-keywords`・`MARKET-backlinks`・`MARKET-referring-domains`／語ごと `MARKET-search-volume`・`MARKET-kd`（2026-12-29。取れなかった値はキーごと書かない〈0 にしない〉。DA-02 の 4.7）・`MARKET-serp-top-domains`（上位 10 件に出るドメインの数）。`MARKET-serp-candidates`（除外の後の数）は `monthly-market-research` を手で起動したときだけ。語ごとの `outcome` は、SERP が取れたら `ok`、結果が 0 件なら `empty_but_ok`、取れなければ失敗の分類にして `metrics` を空にする（手で起動した月次の調査で、相手が返って除外で 0 件になったときは `ok`）。シードの記録は `empty_but_ok` で `MARKET-serp-words: 0` だけ |
| 本文 | 語ごとは、定期実行（`loop-market-research`。2026-12-29）では**先頭の行を `読者: midsize_owner` か `読者: welfare_partner`** にする（見出しより前。行の全体をこの形にする。`proposal-writer` が読む）。**2 行目は `シード: <語>、<語>、…`**（その回に使ったシード。次の回は直近 30 日に使ったシードと、`ok`・`empty_but_ok` で書いた語を買い直さない。シードの記録の本文は、この行と理由の 1 文だけ）。見出しは `(a) 上位の顔ぶれ`・`(c) 提携先の業界の課題と出典`（`welfare_partner` の語だけ）・`(d) 次の週の語の候補`・`(e) 同じテーマの語` を固定する（`keyword-researcher` と `content-planner` が読む。`(e)` は、代表の語と問いの違う語を 5 語まで、検索数・KD つきの表にしたもので、`proposal-writer` が支える記事の語を選ぶ。2026-12-29 の途中までの記録には無い）。`(b) 競合の一覧に足す・外す候補` は `monthly-market-research` を手で起動したときだけ。手順の正本は `.claude/agents/knowledge-scout.md` の「定期実行のとき」 |

## 本文

人間が読む補足だけを書く。**個人情報（氏名・メールアドレス・電話番号）と、会話やフォームの本文を書かない。** 人は ID で指す。

## 書いてはいけないもの

- 個票（Mautic のコンタクトの属性、Chatwoot の会話本文）
- 秘密値（トークン・API キー）
- 推測した値（取れなかった値は `fetch.outcome` に失敗分類を書き、`metrics` に入れない）
