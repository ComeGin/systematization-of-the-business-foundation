# 改善ループを手動で 1 周回す（2026-12-28）

改善ループ（観測 → 起票 → 承認 → 作成 → OK → 公開 → 配信 → 送信 → 観測）を、監視アプリの「毎日の運用」と各段階の「今すぐ実行」から人が順に押して 1 周回す手順。周は **14 日**（`CONTROL_CYCLE_ANCHOR` から 2 週ごとの月曜）で、1 週で終える必要はない。

この手順は人（`R1`・`R2`）が行う。設計の全体は `docs/superpowers/specs/2026-11-09-improvement-cycle-design.md`（周と承認の画面）と `docs/superpowers/specs/2026-12-24-campaign-auto-send-design.md`（キャンペーンの自動送信）。ジョブの一覧と時刻の正本は `ops/README.md` と `ops/schedules/*.yaml`。この文書と食い違ったら、そちらを正とする。

## 0. 前提（毎朝 8:00 以降に始める）

- 本番の Chatwoot と Mautic は **0:00〜7:50 に止まる**（`cloud/README.md` の 4.11）。手動のジョブは 8:00 以降に起動する。メールの送信は 8:00〜23:00 だけ。
- 先に `/runs` で、夜の自動の結果を確かめる。

| 時刻 | ジョブ | 見るところ |
|---|---|---|
| 00:00 | `published-article-check` | 配信の項目が作られたか（公開・main の更新があった日だけ） |
| 03:00（月曜以外） | `article-cover` | アイキャッチの無い下書きに画像が付いたか |
| 04:00 | `daily-observe-seo`・`daily-observe-ops` | E-12 が書かれたか |
| 04:30 | `daily-propose` | 起票したか、見送った理由（`SUMMARY:`） |
| 05:30 | `daily-i13-file` | E-13 の PR ができたか |
| 07:00 | `cycle-collect` | 7:00 は Mautic が止まっているので、キャンペーンの項目は失敗して飛ばされる。キャンペーンの項目がある日は、8 時以降に今すぐ実行し直す |

## 1. 止まりやすい所（先に読む）

### A. E-13 の PR は、マージする前に承認の欄を書き換える

`daily-i13-file` が作る PR の E-13 は `approval.state: draft` のまま（`backend/control-plane/src/builtin/i13-file.ts`）。作用のジョブは `approval.state` が `approved` の E-13 しか拾わない（`backend/control-plane/src/cycle/proposals.ts` の `listApprovedProposals`）。**draft のままマージしても、③⑥ のジョブは何も作らない。**

レビューのときに、PR のブランチで次のように書き換えてからマージする（`PRP-2026-0001` と同じ形）。

```yaml
approval:
  state: approved
  approver: R2
  decided_at: 2026-12-28T09:30:00+09:00   # 実際に承認した時刻
  record_ref: "PR #<番号> review"
```

却下するときは `state: rejected` にするか、PR を閉じる。

### B. マージのたびに main のチェックアウトを更新する

監視アプリは、承認済みの E-13・ジョブの定義・配信のビルドを `CONTROL_MAIN_CHECKOUT` から読む（ADR-18）。ここは自動では更新されない（周の始まりに自動で合わせるのは作業場〈`CONTROL_WORKTREE`〉だけ）。PR をマージしたら、毎回次を実行する（`setup/manual-steps.md` の 6 節）。

```bash
cd ~/ComeGin/systematization-of-the-business-foundation && git fetch origin
git -C ~/ComeGin/main-checkout checkout --detach origin/main
```

- これをしないと、③⑥ のジョブが承認済みの E-13 を見つけられない。
- `published-article-check` は main の HEAD を前回の配信と比べるので、コードの PR がマージされたことにも気づかない。
- Plugin の束ね（`ops/scripts/bundle-campaign-plugin.mjs`）も、更新した main のチェックアウトから動かす（`onprem/README.md` の「Plugin の MCP サーバの束ね」）。
- 監視アプリ自身のコード（`frontend/next-js`・`backend/control-plane`）が変わったマージでは、ビルドと再起動も要る（`/setup-status` の起動し直しの検知に出る）。

### C. キーワード由来の記事には、Strapi での承認が 2 回要る

- `weekly-keyword-research`（月曜 02:30・自動）が書いた E-01 は `adoption_status: candidate`。人（`R2`）が Strapi で `adopted` にしないと、`weekly-content-plan` は企画を作らない。
- `weekly-content-plan` が作った企画（E-03）は `plan_state: drafted`。人が Strapi で `approved` にしないと、`weekly-content-draft` は下書きを作らない。

## 2. 1 周の手順

前のジョブが終わったのを実行記録で見てから、次を押す（手動のジョブは `after` で待たない）。

| # | 段階 | 操作 | 誰が・どこで |
|---|---|---|---|
| 1 | ① 観測 | `daily-observe-conversations` → `daily-observe-analytics` →（任意）`daily-miswrite-check` | 人。「毎日の運用」 |
| 1' | ② 起票（任意） | 今日の観測を今日の提案に使いたいときだけ、`daily-propose` → `daily-i13-file` を手で起動する。押さなければ、翌朝 04:30 の起票の根拠になる（手動の E-12 は 14 日以内なら使われる）。毎月 1 日の 05:00〜05:15 は `monthly-analysis`（同じ `proposal-writer`）と重ねない | 人。ジョブの「手動で起動」 |
| 2 | ② 承認 | E-13 の PR をレビューし、**1 の A の書き換えをしてから**マージする → **1 の B で main のチェックアウトを更新する** | 人。GitHub と端末 |
| 3 | ⑤ 集約 | `cycle-collect` を今すぐ実行し、PR のマージを周の項目に反映する（作用のジョブは main を直接読むので、必須ではない） | 人。⑤ の「今すぐ実行」 |
| 4a | ③ キーワード由来 | Strapi で E-01 を `adopted` にする → `weekly-content-plan` → Strapi で E-03 を `approved` にする → `weekly-content-draft`（1 回で 1 本。承認した企画の数だけ押す） | 人。Strapi と ③ の「今すぐ実行」 |
| 4b | ③ E-13 由来 | `cycle-apply-content`（`content_rewrite`。1 回で 1 件）→ `cycle-campaign`（`email_campaign`。1 回で 1 件。手動では `cycle_days` を見ない） | 人。③ の「今すぐ実行」 |
| 4c | ③ 一式の仕上げ | Plugin に MCP サーバ（`plugin/server/src/`）があるときだけ、端末で `node ~/ComeGin/main-checkout/ops/scripts/bundle-campaign-plugin.mjs --worktree <CONTROL_WORKTREE> --data-dir <監視アプリのデータディレクトリ> <PRP-YYYY-NNNN>` を実行して束ねる → `article-cover`（1 回で最大 3 枚）→ `campaign-video-render`（`skipped` なら端末で書き出してから次へ）→ `campaign-asset-upload` | 人。端末と「毎日の運用」 |
| 5 | ⑥ 差分 | `cycle-apply-code`（`technical_seo`・`accessibility`・`cta_swap`・`internal_link`。1 回で 1 件。`frontend/verdant-virgo/src` に未コミットの差分が残っていると見送る） | 人。⑥ の「今すぐ実行」 |
| 6 | ⑤ 集約 | もう一度 `cycle-collect` を実行し、「作成中」の項目を「承認待ち」にする | 人 |
| 7 | ④ OK | `/cycle` で各項目を開き、確認項目をすべて入れて OK か差し戻しを選ぶ。キャンペーンの OK は**送信の予約**になる（記事にアイキャッチがあり、キャンペーンが送るメールが作ったメールと一致するときだけ押せる） | 人。`/cycle` |
| 8 | ⑤ 公開 | 記事を Strapi の管理画面で Publish し、項目の「実行した」を押す。**Plugin の zip を載せた記事は、公開の前に Strapi に上げた zip を開き、中の `server/src` と `skills/` を読む**（通信・ファイルの読み書きが無いこと）。`config_change` は「人の作業」の項目として出る | 人。Strapi |
| 9 | ⑥ コード | `cycle-apply-code` の差分を、画面のコマンドでコミットして PR にする → マージする → **1 の B で main のチェックアウトを更新する**。計測（`weekly-lighthouse`・`weekly-a11y`）は月曜の夜に動き、手でも動かせる | 人と夜のジョブ |
| 10 | ⑦ 配信 | `published-article-check`（00:00。手でも可）が配信の項目を作る → OK → 画面のコマンドでビルドと配信 → 「実行した」 | 人 |
| 11 | 送信 | 配信が確かめられると、OK 済みのキャンペーンを `campaign-send` が送る（8:00〜23:00・1 回 1 件・同じセグメントには 14 日に 1 回）。夜に確かめが済んだときは、朝 8 時以降に「毎日の運用」から `campaign-send` を押す。人は Mautic で公開しない | 監視アプリ |
| 12 | 周の締め | 14 日が過ぎると、`cycle-collect` が周を閉じる（`cycle-close`・`cycle-open` は無効のまま）。反映が 0 件なら SNS で知らせる。起点を待たずに始めるときは、`/cycle` の「この周を始める」 | 自動 |

## 3. 日程の例（2 週間）

| いつ | やること |
|---|---|
| 1 日目（月） | 1 → 2 → 3 → 4a（E-01 の採用まで）→ 4b → 4c → 5 → 6 → 7 |
| 2〜3 日目 | 4a の続き（企画の承認 → 下書き）→ `article-cover` → 6 → 7 → 8 → 9 |
| その翌日の 00:00 以降 | 10 → 11。送信の結果は、翌日以降の `daily-observe-analytics`（1）で E-12 になり、次の起票の根拠と歯止め（起票前チェックの 16）に入る |
| 2 週目 | 毎朝 1 と 2 だけ回し、新しい E-13 があれば 3〜11 を繰り返す。キャンペーンは同じセグメントに 14 日に 1 回なので、**1 周に 1 通**と考える |

## 4. SEO・GTM の観点で意識すること

- **観測から作用までを短くする。** 1' を押すと、当日の Chatwoot・GA4・Mautic の数字がその日の提案に入る。問い合わせの中身（会話）は記事の主題の一次情報なので、ここが遅れると提案が GSC の数字に偏る。
- **計測と配信の順をそろえる。** 判定は `verification.judge_after`（反映から約 30 日）で行う。月曜の夜の `weekly-lighthouse`・`weekly-a11y` より前に配信を寄せると、前後の比較が取りやすい。
- **読み手を記事とメールでそろえる。** 読み手は ICP（`midsize_owner`）2：福祉（`welfare_partner`）1 の順で回す。同じ周の記事（4a・4b）とメール（`cycle-campaign`）の読み手がそろうと、メールから来た人が同じ読み手向けの記事と CTA（無料相談）にたどり着きやすい。
