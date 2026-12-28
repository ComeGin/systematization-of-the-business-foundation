# 改善ループを手動で 1 周回す（2026-12-28）

改善ループ（観測 → 起票 → 承認 → 作成 → OK → 公開 → 配信 → 送信 → 観測）を、監視アプリの「毎日の運用」と各段階の「今すぐ実行」から人が順に押して 1 周回す手順。周は **14 日**（`CONTROL_CYCLE_ANCHOR` から 2 週ごとの月曜）で、1 週で終える必要はない。

この手順は人（`R1`・`R2`）が行う。設計の全体は `docs/superpowers/specs/2026-11-09-improvement-cycle-design.md`（周と承認の画面）と `docs/superpowers/specs/2026-12-24-campaign-auto-send-design.md`（キャンペーンの自動送信）、`docs/superpowers/specs/2026-12-28-distributable-plugins-design.md`（配布物）。ジョブの一覧と時刻の正本は `ops/README.md` と `ops/schedules/*.yaml`。この文書と食い違ったら、そちらを正とする。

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
| 4b | ③ E-13 由来 | `cycle-apply-content`（`content_rewrite`。1 回で 1 件）→ `cycle-distributable`（`distributable`。1 回で 1 件。配布物の注意は 5） | 人。③ の「今すぐ実行」 |
| 4c | ③ 配布物の仕上げ | Plugin に MCP サーバ（`plugin/server/src/`）があるときだけ、端末で `node ~/ComeGin/main-checkout/ops/scripts/bundle-campaign-plugin.mjs --worktree <CONTROL_WORKTREE> --data-dir <監視アプリのデータディレクトリ> <PRP-YYYY-NNNN>` を実行して束ねる → `article-cover`（1 回で最大 3 枚）→ `campaign-video-render`（`skipped` なら端末で書き出してから次へ）→ `campaign-asset-upload` | 人。端末と「毎日の運用」。`article-cover` だけは「毎日の運用」に無く、ジョブの画面か ③ から起動する（月曜以外の 03:00 にも自動で動く） |
| 4d | ③ メール | `cycle-campaign`（`email_campaign`。1 回で 1 件。手動では `cycle_days` を見ない）。**公開済みの記事を紹介するメールだけを作る**ので、紹介する記事が公開されていない E-13 は見送られる。今回作った配布物のメールは、その配信の後に別の E-13 で作る | 人。③ の「今すぐ実行」 |
| 5 | ⑥ 差分 | `cycle-apply-code`（`technical_seo`・`accessibility`・`cta_swap`・`internal_link`。1 回で 1 件。`frontend/verdant-virgo/src` に未コミットの差分が残っていると見送る） | 人。⑥ の「今すぐ実行」 |
| 6 | ⑤ 集約 | もう一度 `cycle-collect` を実行し、「作成中」の項目を「承認待ち」にする | 人 |
| 7 | ④ OK | `/cycle` で各項目を開き、確認項目をすべて入れて OK か差し戻しを選ぶ。配布物の OK は、アイキャッチがあり、配布ファイルがすべて記事に結ばれ、改訂で配布ファイルの種類が減っていないときだけ押せる。**配布物は、OK の前に、Strapi に上げた zip を開き、中の `server/src` と `skills/` を読む**（通信・ファイルの読み書きが無いこと。確認項目にある）。キャンペーンの OK は**送信の予約**になる（キャンペーンが送るメールが作ったメールと一致し、本文の自サイトの記事へのリンクが紹介する記事だけのときに押せる） | 人。`/cycle` |
| 8 | ⑤ 公開 | 記事を Strapi の管理画面で Publish し、項目の「実行した」を押す。配布物の項目は、「実行した」の後も配信（10）が確かめられるまで「実行済み」のまま待つ。`config_change` は「人の作業」の項目として出る | 人。Strapi |
| 9 | ⑥ コード | `cycle-apply-code` の差分を、画面のコマンドでコミットして PR にする → マージする → **1 の B で main のチェックアウトを更新する**。計測（`weekly-lighthouse`・`weekly-a11y`）は月曜の夜に動き、手でも動かせる | 人と夜のジョブ |
| 10 | ⑦ 配信 | `published-article-check`（00:00。手でも可）が配信の項目を作る → OK → 画面のコマンドでビルドと配信 → 「実行した」。含まれる配布物も、ここで確かめ済みになる。**改訂を配信したら、`daily-observe-analytics` を動かす**（5.2） | 人 |
| 11 | 送信 | OK 済みのキャンペーンを `campaign-send` が送る（配信の確かめの直後にも判定する。8:00〜23:00・1 回 1 件・同じセグメントには 14 日に 1 回）。OK の後に配信の予定が無いとき・夜に確かめが済んだときは、朝 8 時以降に「毎日の運用」から `campaign-send` を押す。人は Mautic で公開しない | 監視アプリ |
| 12 | 周の締め | 14 日が過ぎると、`cycle-collect` が周を閉じる（`cycle-close`・`cycle-open` は無効のまま）。反映が 0 件なら SNS で知らせる。起点を待たずに始めるときは、`/cycle` の「この周を始める」 | 自動 |

## 3. 日程の例（2 週間）

| いつ | やること |
|---|---|
| 1 日目（月） | 1 → 2 → 3 → 4a（E-01 の採用まで）→ 4b → 4c → 4d → 5 → 6 → 7 |
| 2〜3 日目 | 4a の続き（企画の承認 → 下書き）→ `article-cover` → 6 → 7 → 8 → 9 |
| その翌日の 00:00 以降 | 10 → 11。送信の結果は、翌日以降の `daily-observe-analytics`（1）で E-12 になり、次の起票の根拠と歯止め（起票前チェックの 16）に入る |
| 2 週目 | 毎朝 1 と 2 だけ回し、新しい E-13 があれば 3〜11 を繰り返す。キャンペーンは同じセグメントに 14 日に 1 回なので、**1 周に 1 通**と考える |

## 4. SEO・GTM の観点で意識すること

- **観測から作用までを短くする。** 1' を押すと、当日の Chatwoot・GA4・Mautic の数字がその日の提案に入る。問い合わせの中身（会話）は記事の主題の一次情報なので、ここが遅れると提案が GSC の数字に偏る。
- **計測と配信の順をそろえる。** 判定は `verification.judge_after`（反映から約 30 日）で行う。月曜の夜の `weekly-lighthouse`・`weekly-a11y` より前に配信を寄せると、前後の比較が取りやすい。
- **読み手を記事とメールでそろえる。** 読み手は ICP（`midsize_owner`）2：福祉（`welfare_partner`）1 の順で回す。同じ周の記事（4a・4b）とメール（4d の `cycle-campaign`）の読み手がそろうと、メールから来た人が同じ読み手向けの記事と CTA（無料相談）にたどり着きやすい。

## 5. 配布物（Plugin）の運用の注意とやり直し方（2026-12-28）

配布物は、`distributable` の E-13 → 原稿と下書き → 束ね → アップロード → OK → 公開 → 配信、の順に進む。版の番号は `distributable:<テーマ>@v<番号>`。決まりと理由は `docs/RequirementDefinition/AA/05-application-decisions.md` の ADR-39。

### 5.1 進めるときに気をつけること

- **配布ファイルを Strapi の画面で結び直さない。** 記事への結びつけは `campaign-asset-upload` に任せる。手で結ぶと、処理の記録と記事の中身がずれ、同じファイルが 2 つ並んだり、確かめが通らなくなったりする。画面の手順に「media ブロックを足して結ぶ」と出るのは、旧い形の `PRP-2026-0007` の項目だけ。
- **差し戻した版の作業場のフォルダは、片づけなくてよい。** 項目が差し戻しのあいだ、`campaign-video-render` と `campaign-asset-upload` はその `campaign-assets/<PRP>/` を処理しない（外した件数が要約に出る）。項目の行を消すと（5.4）、また処理する。
- **「この版のものでない配布ファイルが下書きにある」で OK が止まったら、** 画面に出たファイルのブロックを Strapi の下書きから外し、`cycle-collect` を動かす。差し戻した版や、上げ直す前の古いファイルが残っている。
- **OK の前に、アイキャッチを見る。** 差し戻した版の画像が、同じ記事の下書きに残っていることがある（改訂）。違う画像なら、Strapi で差し替えてから OK する。
- **改訂で Plugin に MCP サーバがあるときは、束ねの前に、人が `THIRD_PARTY_LICENSES.md` を写す。** 写す元は、実行記録の要約に出る PRP の `campaign-assets/<PRP>/plugin/THIRD_PARTY_LICENSES.md`、写す先は新しい PRP の `plugin/`。エージェントは書かない。束ねのコマンドが「見出しの無い依存がある」と警告したら、その依存の分を足す。
- **公開したら、配信まで進める。** 配布物は「実行した」を押しても、その版を含む配信が確かめられるまで「実行済み」のまま待つ。確かめ済みにならないと、次の版もお知らせも進まない。
- **「確かめられなかった」（`failed_check`）の配布物を残さない。** 残っているあいだ、同じテーマの次の版は起動しない。公開の確かめで止まったなら、直して「実行した」を押し直す。作成のジョブの失敗で止まったなら、5.4 でやり直すか、差し戻す。
- **新しい版が確かめ済みになったら、古い版はやり直さない。** 起動しても見送られる。直したいことは、次の版の E-13 にする。

### 5.2 改訂のお知らせのメール

- **改訂の配信が済んだら、14 日以内に `daily-observe-analytics` を手で動かす。** お知らせの E-13 は、その配布物のダウンロード・登録の数（`DIST-*`）の観測が 14 日以内に無いと起票されない。動かした翌朝の `daily-propose` が起票する。急ぐときは `daily-propose` も手で動かす。
- **`daily-propose` の要約（`SUMMARY:`）の先頭に「改訂のお知らせが未起票: <テーマ>@v<番号>（<理由>）」と出たら、理由のとおりに直す。** 直るまで毎日出る。

| 理由 | すること |
|---|---|
| 14 日以内の `DIST-*` の E-12 が無い | `daily-observe-analytics` を動かす |
| 検査 16 で止めた | 同じ宛先に 14 日以内に送ったメールがあるなら、待てば起票される（日付が過ぎるまで毎日出てよい）。配信停止・バウンスが多くて止まったなら、`EMAIL-*` の観測を見て、次に何を送るかを人が決める |
| 紹介する記事が公開されていない | 記事を公開する。公開しないなら、そのお知らせは出さない（ふだんのメールの起票は止まらない） |
| `list_article` が失敗した | Strapi と `strapi-prod` の MCP を確かめる |

- **お知らせの E-13 が `cycle-campaign` で何度も見送られるとき**は、実行記録の要約の「見送った E-13」を見る。E-13 の `change.description` の先頭の 3 行（`読者:`・`紹介する記事:`・`配布物の提案:`）が確かめ済みの版と違うと、直すまで見送り続ける。E-13 を PR で直してマージし、main のチェックアウトを更新する（1 の B）。
- **承認待ちの `PRP-2026-0007` のメールは、OK の前に、Mautic の画面でテーマを「Code Mode」にする。** 空のままだと、配信停止の後の再開の画面が 500 になる。OK はメールの中身の指紋を残すので、OK の後に直すと送信が止まり、もう一度 OK が要る。

### 5.3 初めて動かしたときに見ること

- **`daily-propose` が 900 秒・40 ターンに収まったか。** 配布物とお知らせの起票が加わって、読むものが増えている。実行記録が時間切れ・ターンの上限で終わっていたら、`ops/schedules/daily-propose.yaml` の `timeout_sec`・`max_turns` を PR で上げる（05:00 の `monthly-analysis` と重ならない範囲で）。

### 5.4 エージェントの実行をやり直す（項目の行を消す）

作用のジョブは、周の項目がある E-13 を選び直さない。`cycle-distributable` が途中で失敗したときや、`@v1` を却下・差し戻したテーマをもう一度作りたいときは、人が項目の行を消してやり直す（`@v1` のテーマは、自動では二度と起票されない）。

1. `/runs` で、その E-13 のジョブが動いていないことを確かめる。
2. **消してよい項目かを確かめる。** 下の 1 つ目のコマンドで状態を見る。消してよいのは `preparing`・`awaiting_review`・`rejected`・`failed_check` で、**記事をまだ公開していない**もの。`approved`・`executed`・`confirmed` は消さない（公開と配信の記録が失われる）。差し戻しの記録（`cycle_approvals`）は残してよい。
3. **「作り直す」か「続きから」かを決める。** `<CONTROL_WORKTREE>/campaign-assets/<PRP>/manifest.yaml` があるかで分かれ、エージェントは残っていれば「続きから」になる（原稿と下書きを作り直さず、項目だけを作る）。

   | | 作り直す | 続きから（原稿と下書きは良く、項目だけ作り直したい） |
   |---|---|---|
   | 作業場の `campaign-assets/<PRP>/` | 作業場の外に移す | 残す |
   | Strapi の下書き | 4 のとおり片づける | **消さない・破棄しない** |
   | `campaign-asset-upload` の印（6 の 2 つ目のコード） | 消す | **実行しない** |

4. **「作り直す」ときだけ、Strapi の下書きを片づける。** 新規（`@v1`）は、同じ slug の記事が残っていると、エージェントは何も作らずに止まる。公開していない下書きであることを確かめてから、管理画面で消す。改訂では、公開済みの記事なので消さず、下書きの変更を破棄する。
5. E-13 の `approval.state` が、main で `approved` であることを確かめる。却下（`rejected`）で閉じた `@v1` は、PR で `approved` に書き換えてマージし、main のチェックアウトを更新する。
6. 監視アプリを止め、項目の行（「作り直す」ときは、その PRP の `campaign-asset-upload` の印も）を消して、起動する。コードは 3 つに分けてある。**2 つ目は「作り直す」ときだけ。**

```bash
# 監視アプリを動かしているユーザーで。sqlite3 が無ければ sudo apt install sqlite3
D=${CONTROL_DATA_DIR:-$HOME/.local/share/comegin-control}   # 監視アプリの環境ファイルに CONTROL_DATA_DIR があれば、その値
P=PRP-YYYY-NNNN                                              # やり直す E-13 の番号に置き換える

# 2. 項目と承認の記録を見る（読むだけ）
sqlite3 "$D/e15.sqlite" "SELECT item_id, kind, state, state_reason FROM cycle_items WHERE proposal_id = '$P' AND kind <> 'proposal';"
sqlite3 "$D/e15.sqlite" "SELECT a.action, a.at FROM cycle_approvals a JOIN cycle_items i ON i.item_id = a.item_id WHERE i.proposal_id = '$P' AND i.kind <> 'proposal';"

# 6 の 1 つ目: 止めてから写しを取り、項目の行を消す
sudo systemctl stop comegin-control
sqlite3 "$D/e15.sqlite" ".backup '$D/e15.sqlite.before-$P'"
sqlite3 "$D/e15.sqlite" "DELETE FROM cycle_items WHERE proposal_id = '$P' AND kind = 'distributable' AND state IN ('preparing', 'awaiting_review', 'rejected', 'failed_check'); SELECT changes();"   # 1 が出る
```

「作り直す」ときだけ、止めたまま続けて印を消す（**「続きから」では実行しない**）。

```bash
# 6 の 2 つ目: 「作り直す」ときだけ
sqlite3 "$D/e15.sqlite" "DELETE FROM kv WHERE key = 'campaign-asset-upload:done:$P' OR key LIKE 'campaign-asset-upload:file:$P:%' OR key LIKE 'campaign-asset-upload:attached:$P:%';"
```

どちらの場合も、最後に起動する。

```bash
# 6 の 3 つ目
sudo systemctl start comegin-control
```

7. **続けてすぐ** `cycle-distributable` を手で起動し、終わるまで `cycle-collect` を動かさない（毎日 07:00 にも自動で動くので、またがない）。先に `cycle-collect` が動くと、前の成功した実行から項目が作り直され、その E-13 は選び直されない。項目が戻っていたら、6 からやり直す。**`/runs` で、実行の対象がこの PRP であることを確かめる。** 番号の小さい未着手の E-13 があると、そちらが先に選ばれる。その実行が終わってから、もう一度起動する。

ほかの作用のジョブ（`cycle-apply-content` の `article`、`cycle-campaign` の `campaign`、`cycle-apply-code` の `code`）も、`kind` を替えれば同じ形でやり直せる。作業場や Strapi・Mautic に残った下書きは、先に片づける。

### 5.5 原稿を直した後に、ファイルを上げ直す（印を消す）

`campaign-asset-upload` は、結び終えた一式に印を付け、二度と見ない。**公開する前に**作業場の原稿を直したときは、印を消さないと、直した中身が上がらない。**公開した後**は、この手順を使わず、次の版の E-13 で直す。

| 印（表 `kv` のキー） | 意味 |
|---|---|
| `campaign-asset-upload:done:<PRP>` | 一式を結び終えた。あると、この PRP は何もしない |
| `campaign-asset-upload:file:<PRP>:<ファイル名>` | そのファイルを上げた（値は Strapi のファイルの ID） |
| `campaign-asset-upload:attached:<PRP>:<ファイル名>` | そのファイルを記事に結んだ |
| `campaign-asset-upload:attached:<PRP>:carry:<zip・pdf・video のどれか>` | 前の版のファイルを引き継いだ（改訂だけ） |

`<ファイル名>` は `<テーマ>.zip`・`<テーマ>.pdf`・`cover.png`・`video.mp4`・`poster.jpg`。

1. 項目が「承認待ち」か「作成中」であることを確かめる。**OK 済みのときは**、公開せずに差し戻し、5.4 を**「続きから」**で行う（消すのは項目の行だけ。5.4 の 6 の 2 つ目のコードは実行せず、作業場の `manifest.yaml` と Strapi の下書きも残す）。`cycle-distributable` を起動すると、同じ原稿と下書きのまま項目が作り直される。そのあと 2 に進む。
2. 監視アプリを止めて印を消す。例は zip を直したとき。動画なら `video.mp4` と `poster.jpg` の `file`、`video.mp4` の `attached` を消す。

```bash
F=<テーマ>.zip                                               # 直したファイルの名前（D と P は 5.4 と同じ）
sudo systemctl stop comegin-control
sqlite3 "$D/e15.sqlite" "SELECT key, value FROM kv WHERE key LIKE 'campaign-asset-upload:%:$P%';"   # いまの印
sqlite3 "$D/e15.sqlite" "DELETE FROM kv WHERE key IN ('campaign-asset-upload:done:$P', 'campaign-asset-upload:file:$P:$F', 'campaign-asset-upload:attached:$P:$F');"
sudo systemctl start comegin-control
```

3. **Strapi の下書きから、古いファイルのブロックを外す**（`cover.png` は自動で置き換わるので要らない）。残っているあいだは、新旧のファイルが並んで配られないように OK が止まる（5.1）。外すのだけ人が行い、新しいファイルは結ばない。
4. MCP サーバの原稿（`plugin/server/src/`）を直したときは、束ね直す（`onprem/README.md` の「Plugin の MCP サーバの束ね」）。動画の原稿を直したときは `campaign-video-render` を先に動かす。
5. `campaign-asset-upload` → `cycle-collect` の順に動かし、`/cycle` の項目に新しいファイルが出ていることを見る。
