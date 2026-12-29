# 改善ループを 1 周回す（人の手順。2026-12-29 改訂）

改善ループ（市場調査と観測 → テーマの起票 → 承認 → 作成 → OK → 公開 → 配信 → メール）の 1 周で、**人が日中に行うこと**の手順。**1 周に新しいテーマは 1 件、周は週 2 回**（月曜 0:00 からの 3 日と、木曜 0:00 からの 4 日。2027-01-11 から。ADR-41）。作成は夜に自動で進み、対象が無い夜は `skipped` になる。人の作業が次の周にずれても、項目はそのまま続く。

この手順は人（`R1`・`R2`）が行う。設計の全体は `docs/superpowers/specs/2026-11-09-improvement-cycle-design.md`（周と承認の画面）と `docs/superpowers/specs/2026-12-24-campaign-auto-send-design.md`（キャンペーンの自動送信）、`docs/superpowers/specs/2026-12-28-distributable-plugins-design.md`（配布物）、`docs/superpowers/specs/2026-12-29-theme-loop-design.md`（1 ループ 1 テーマ）。ジョブの一覧と時刻の正本は `ops/README.md` と `ops/schedules/*.yaml`。この文書と食い違ったら、そちらを正とする。

## 0. 前提（毎朝 8:00 以降に始める）

- 本番の Chatwoot と Mautic は **0:00〜7:50 に止まる**（`cloud/README.md` の 4.11）。手動のジョブは 8:00 以降に起動する。メールの送信は 8:00〜23:00 だけ。
- 先に `/runs` で、夜の自動の結果を確かめる。

| 時刻 | ジョブ | 見るところ |
|---|---|---|
| 00:00 | `published-article-check` | 配信の項目が作られたか（公開・main の更新があった日だけ） |
| 01:30 | `cycle-distributable` | 承認したテーマの Plugin の原稿と、解説記事の下書きができたか |
| 02:15 | `cycle-support-article` | 支える記事の下書きができたか。`skipped` なら、待っている E-13 の番号と理由 |
| 02:30（月・木） | `loop-market-research` | 語ごとの E-12 が書かれたか、使ったクレジット |
| 03:00（月曜以外） | `article-cover` | アイキャッチの無い下書きに画像が付いたか |
| 03:30 | `campaign-video-render` | 動画が書き出されたか。`skipped` でコマンドが出ていれば、人が端末で書き出す（2 の 5） |
| 04:00 | `daily-observe-seo`・`daily-observe-ops` | E-12 が書かれたか |
| 04:30 | `daily-propose` | テーマを起票したか、見送った理由（`SUMMARY:`） |
| 05:30 | `daily-i13-file` | E-13 の PR ができたか |
| 06:00 | `campaign-asset-upload` | zip・PDF・動画が記事に結ばれたか。「束ね待ち」なら人が束ねる（2 の 5） |
| 07:00 | `cycle-collect` | 7:00 は Mautic が止まっているので、キャンペーンの項目は失敗して飛ばされる。キャンペーンの項目がある日は、8 時以降に今すぐ実行し直す |

## 1. 止まりやすい所（先に読む）

### A. E-13 の PR は、マージする前に承認の欄を書き換える

`daily-i13-file` が作る PR の E-13 は `approval.state: draft` のまま（`backend/control-plane/src/builtin/i13-file.ts`）。作用のジョブは `approval.state` が `approved` の E-13 しか拾わない（`backend/control-plane/src/cycle/proposals.ts` の `listApprovedProposals`）。**draft のままマージしても、③⑥ のジョブは何も作らない。** そのときは、ジョブの見送りの理由に E-13 の番号と状態が出て、`/cycle` の改修案も「承認待ち」のまま理由が付く（2026-12-29）。承認の欄だけを書き換える PR を出してマージすれば進む。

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
- 監視アプリ自身のコード（`frontend/next-js`・`backend/control-plane`）が変わったマージでは、ビルドと再起動も要る（`/setup-status` に「更新が必要」と出る）。**このときは、チェックアウトの更新・ビルド・再起動を同じ日の日中に続けて行う**（間に夜を挟むと、古い監視アプリが新しい定義のジョブを動かし、承認した E-13 が中身の無いまま使い切られることがある）。**ADR-41 の分は、2027-01-11 0:00 より前に行う。** 手順は [`setup/manual-steps.md` の 7.10](../../setup/manual-steps.md)。

### C. 承認が遅れても、次の夜に進む。確認がたまると、次のテーマは起票されない

- 作成のジョブは毎晩起動する。PR のマージと 1 の B が夜の 01:30 までに済めば、その夜に作られる。
- **まだ公開していないテーマが 2 件あると、`daily-propose` は新しいテーマを起票しない**（`SUMMARY:` に `open_themes` の数が出る）。**記事を公開しただけでは減らない。** 公開 → 配信 → 配信の項目の「実行した」→ `cycle-collect` と進み、配布物の項目が「確かめ済み」になるまで数える。作らないテーマは、マージ前なら PR を閉じ（次の `cycle-collect` で外れる）、下書きの後なら配布物の項目を差し戻す。解説記事（配布物の項目）を差し戻し、作り直さないときは、支える記事の項目も差し戻す。

## 2. 1 周の手順

月曜始まりの例。木曜始まりも同じ（0 日目が木曜）。**夜の自動を待たず、動作確認のために 1 周を手で通すときは 2.1。**

| いつ | 夜に自動で済んでいること | 人がすること（日中） |
|---|---|---|
| 前日まで | — | 1. データの収集 |
| 0 日目（月） | 市場調査 → 観測 → テーマの起票 → PR | 2. PR の承認とマージ → 3. main のチェックアウトの更新 |
| 1 日目（火） | Plugin と解説記事 → 支える記事 → アイキャッチ → 動画 → アップロード → 集約 | 4. 項目を見る → 5. 束ね・動画（要るときだけ）→ 6. 読んで OK → 7. 公開 |
| 2 日目（水） | 配信の項目 | 8. 配信 → 9. メール |

| # | 操作 | どこで |
|---|---|---|
| 1 | 「毎日の運用」から `daily-observe-conversations` → `daily-observe-analytics` →（任意）`daily-miswrite-check`。ここで書いた E-12 は 14 日以内なら起票の根拠になる。**メールで紹介するテーマの反応（ダウンロードと閲覧）も `daily-observe-analytics` が測る**ので、14 日以上あけない | 監視アプリ |
| 2 | テーマの E-13 の PR をレビューする。見るのは、読者・Plugin が解く課題・根拠の E-12・**支える記事（`change.support_articles`）の問いが解説記事と違うこと**。**1 の A の書き換えをしてから**マージする。ここの 1 回の承認で、Plugin・解説記事・動画・支える記事を作ることが決まる | GitHub |
| 3 | **1 の B で main のチェックアウトを更新する** | 端末 |
| 4 | `/cycle` で、テーマの項目（配布物）と「PRP-… の支える記事」が「承認待ち」になっているかを見る。急いで日中に作ったときは、先に `cycle-collect` を今すぐ実行する | 監視アプリ |
| 5 | **要るときだけ。** Plugin に MCP サーバ（`plugin/server/src/`）があれば、端末で `node ~/ComeGin/main-checkout/ops/scripts/bundle-campaign-plugin.mjs --worktree <CONTROL_WORKTREE> --data-dir <監視アプリのデータディレクトリ> <PRP-YYYY-NNNN>` を実行して束ねる。`campaign-video-render` が `skipped` でコマンドを出していれば、端末で書き出す。どちらかを行ったら `campaign-asset-upload` → `cycle-collect` を手で起動する | 端末と監視アプリ |
| 6 | 配布物の項目を開き、**Strapi に上げた zip を開いて、中の `server/src` と `skills/` を読む**（通信・ファイルの読み書きが無いこと。確認項目にある）。解説記事と動画も見て、確認項目をすべて入れて OK か差し戻しを選ぶ。OK は、アイキャッチがあり、配布ファイルがすべて記事に結ばれ、改訂で配布ファイルの種類が減っていないときだけ押せる | `/cycle` |
| 7 | 解説記事を Strapi で Publish し、項目の「実行した」を押す。**続けて `cycle-collect` を今すぐ実行し、終わってから支える記事を開いて OK → Publish →「実行した」。** `cycle-collect` が解説記事の公開とリンクを確かめ直すまで、支える記事の OK は押せない（待てば翌朝の 07:00 にも確かめ直す）。支える記事の OK は、解説記事が公開済みで、本文に解説記事へのリンクがあり、アイキャッチがあるときだけ押せる。配布物の項目は、「実行した」の後も配信（8）が確かめられるまで「実行済み」のまま待つ | Strapi と `/cycle` |
| 8 | `published-article-check`（00:00。手でも可）が作った配信の項目を OK → 画面のコマンドで配信 →「実行した」。2 本を同じ日に公開しておくと、配信が 1 回で済む | `/cycle` と端末 |
| 9 | 承認済みの `email_campaign` の E-13 があれば、`cycle-campaign` → `cycle-collect` → `/cycle` で OK。**OK は送信の予約**になり、`campaign-send` が送る（配信の確かめの直後にも判定する。8:00〜23:00・1 回 1 件・同じセグメントには 14 日に 1 通）。送られていなければ、朝 8 時以降に「毎日の運用」から `campaign-send` を押す。人は Mautic で公開しない。**メールは 14 日に 1 通なので、無い周のほうが多い**（5.2） | 監視アプリ |

- **周の締めは自動。** 期間が過ぎると `cycle-collect` が周を閉じ、次の周を開く（`cycle-close`・`cycle-open` は無効のまま）。反映が 0 件の周は画面に出る。**2 周続けて 0 件のときだけ**、SNS で知らせる。
- **日中に急いで進めたいとき**は、③ の順に 1 本ずつ手で起動する: `cycle-distributable` →（束ね）→ `cycle-support-article` → `article-cover` → `campaign-video-render` → `campaign-asset-upload` → `cycle-collect`。前のジョブが終わったのを実行記録で見てから、次を押す（`after` では待たない）。
- **今日の観測を今日の起票に使いたいとき**は、`daily-propose` → `daily-i13-file` を手で起動する。毎月 1 日の 05:00〜05:15 は `monthly-analysis`（同じ `proposal-writer`）と重ねない。

### 2.1 動作確認のため、1 周を手で通す

夜の自動を待たず、日中に 1 周を順に動かして確かめる手順。**動作確認用の環境やモードは無い。動くのは本番**で、Strapi の下書き・GitHub の PR・費用は本物になる。捨てるつもりのテーマではなく、公開してよいテーマで通す。

#### 始める前に

- **8:00〜23:00 に行う**（0:00〜7:50 は Chatwoot と Mautic が止まる。1 日で終わらなければ、残りは夜の自動が続ける）。
- `/setup-status` に、監視アプリの「更新が必要」が出ていないこと。`/runs` に実行中のジョブが無いこと。
- **どこまで通すかを先に決める。** 段の終わりで止めてよい。

| 止める所 | 本番に起きること |
|---|---|
| B まで（起票） | 観測の記録、Chatwoot の未解決の会話への社内メモとラベル（お客様には届かない）、E-13 の PR。マージしなければ、記事も配布物も作られない |
| D まで（作成） | 上に加えて、Strapi の下書き・画像・動画・配布ファイル。**公開はされない。ふつうの動作確認はここまででよい** |
| E まで（公開と配信） | 記事が公開サイトに出る |
| F まで（メール） | **お知らせメールの受け取りに同意した方に、本物のメールが届く** |

- **費用が出るのは次のとおり。** 市場調査（1 回 750 クレジットの見積もり・上限 900）、エージェントのジョブ（Anthropic の API）、`article-cover`（画像）、`campaign-video-render`（BGM。1 回ごとに課金）。
- **新しいテーマの起票を確かめられるのは、今の周にまだテーマが無く、未公開のテーマが 1 件以下のときだけ。** それ以外は、`daily-propose` が理由を `SUMMARY:` に書いて新しいテーマを起票しないのが正しい動き（1 の C）。**今のテーマを捨てて最初から試すときは、下の「今のテーマを捨てて、最初から試す」を先に行う。**

#### 今のテーマを捨てて、最初から試す

今の周にもうテーマがあるとき（例: `C-2026-12-28` の `PRP-2026-0009`）だけ行う。**公開した後のテーマには使わない。**

1. `/runs` で、そのテーマのジョブが動いていないことを確かめる。
2. 今のテーマを捨てる。進み具合で場所が違う。
   - **配布物の項目が `/cycle` にある**（`cycle-distributable` を動かした後）: 配布物の項目と、あれば「PRP-… の支える記事」の項目を差し戻す（理由を書く）。
   - **PR がまだ開いている**: PR をマージせずに閉じ、`cycle-collect` を起動する。
   - **マージしたが、まだ作っていない**: `approval.state: rejected` にする PR をマージし、main のチェックアウトを更新する（1 の B）。
3. Strapi に下書きができていれば、公開していないことを確かめてから消す（残すと `article-cover` がアイキャッチを作り、費用が出ることがある）。作業場の `campaign-assets/<PRP>/` は、そのままでよい。
4. 下の手順を A から始める。`daily-propose` は、捨てたテーマを 1 件に数えず、**別のテーマ**を起票する。捨てたテーマと同じ `@v1` は、自動では二度と起票されない（やり直すなら 5.4）。

#### 動かし方の決まり

- 監視アプリのジョブの画面（`/jobs`）で、**1 本ずつ「手動で起動」を押す。** 無効のジョブも起動できる。
- **手動では、前のジョブを待たず、周の何日目かも見ない。** `/runs` で前のジョブが終わり、下の表の「次へ進んでよい状態」になったのを見てから、次を押す。
- `/cycle` の「この段階を今すぐ実行」は、段階のジョブをまとめて順に動かす。前のジョブが失敗しても次へ進むので、動作確認では ① だけに使う。**③ は `cycle-campaign`（Mautic に下書きを作る）まで、⑤ は `campaign-send`（OK 済みのメールを送る）まで動く。**
- `failure` のまま同じジョブを押し直さない。作成のジョブ（C・F）は、一度起動した E-13 を選び直さないので、5.4 でやり直す。

#### 手順

「目安」は打ち切りの時間（`timeout_sec`）で、ふつうはこれより早く終わる。

**A. 市場調査とデータの収集**

| # | 起動するジョブ | 目安 | 次へ進んでよい状態 |
|---|---|---|---|
| 1 | `loop-market-research`（**費用が出る。** 14 日以内の結果が `<CONTROL_WORKTREE>/docs/audits/market/` にあれば飛ばしてよい） | 20 分 | `success`。語ごとの E-12 が `<CONTROL_WORKTREE>/docs/audits/market/` にできた（このジョブが作業場に直接書く。git の操作は要らない）。使ったクレジットが要約に出る |
| 2 | `daily-observe-seo`・`daily-observe-ops`・`daily-observe-conversations`・`daily-observe-analytics`（`/cycle` の ① の「この段階を今すぐ実行」で 4 本まとめて動く。市場調査は入らない） | 4 本で 65 分 | 4 本とも `success` |

市場調査は、手で足した分も月の上限（10,000 クレジット）に数える。月曜と木曜が合わせて 9 回ある月は、1 回足すと上限を超えることがあるので、先に OpenSEO の残高を見る。

**B. テーマの起票と承認**

| # | すること | 目安 | 次へ進んでよい状態 |
|---|---|---|---|
| 3 | `daily-propose` を起動する | 20 分 | `success`。要約の `SUMMARY:` に、起票した番号か、起票しなかった理由が出る。起票した E-13 は `<CONTROL_WORKTREE>/docs/proposals/` にできる |
| 4 | `daily-i13-file` を起動する | 10 分 | `success`。GitHub に E-13 の PR ができた（起票が無ければ「起票対象なし」） |
| 5 | **人**: PR をレビューし、承認の欄を書き換えてマージする（1 の A）→ main のチェックアウトを更新する（1 の B） | — | main のチェックアウトの E-13 が `approval.state: approved` |

**C. 配布物と記事の作成**

| # | 起動するジョブ | 目安 | 次へ進んでよい状態 |
|---|---|---|---|
| 6 | `cycle-distributable` | 30 分 | `success`。**実行の対象が、確かめたい PRP であること**（番号の小さい未着手の E-13 が先に選ばれる）。Strapi に解説記事の下書きができた |
| 7 | **人・要るときだけ**: Plugin に MCP サーバがあれば束ねる（2 の表の 5） | — | 束ねのコマンドが成功した |
| 8 | `cycle-support-article` | 30 分 | `success`。支える記事の下書きができた。E-13 に `support_articles` が無ければ `skipped` が正しい |
| 9 | `article-cover` | 20 分 | 支える記事にアイキャッチが付いた（解説記事は、原稿に `cover.png` があれば 11 で付く）。1 回に作る枚数に上限があり（既定 3 枚・更新の古い下書きから）、付いていなければもう一度起動する |
| 10 | `campaign-video-render` | 30 分 | `success`。`skipped` でコマンドが出たら、端末で実行する。BGM の生成に失敗したときに手で起動し直すと、もう一度課金される |
| 11 | `campaign-asset-upload` | 10 分 | `success`。解説記事の下書きに、配布ファイル・動画・アイキャッチが結ばれた。「束ね待ち」「動画の書き出し待ち」なら 7 か 10 に戻る |

**D. 集約と確認**

| # | すること | 目安 | 次へ進んでよい状態 |
|---|---|---|---|
| 12 | `cycle-collect` を起動する | 10 分 | `/cycle` の ③ に、配布物と「PRP-… の支える記事」が「承認待ち」で出た。**支える記事の OK は、解説記事を公開するまで押せないのが正しい** |
| 13 | **人**: zip・解説記事・動画・支える記事を開いて読む（2 の表の 6） | — | 中身と確認項目を見た。**作成までの動作確認はここで終わり** |

ここで終えて後日公開するなら、項目は「承認待ち」のまま置いてよい。公開しないなら、下の「終わったら」のとおり片づける。

**E. 公開と配信（公開サイトに出る）**

| # | すること | 目安 | 次へ進んでよい状態 |
|---|---|---|---|
| 14 | **人**: 配布物を OK → Strapi で解説記事を Publish →「実行した」 | — | 項目が「実行済み（確認中）」（配信まで、このまま待つのが正しい） |
| 15 | `cycle-collect` を起動する | 10 分 | 支える記事の OK が押せるようになった |
| 16 | **人**: 支える記事を OK → Publish →「実行した」 | — | 項目が「確認済み」か「実行済み（確認中）」 |
| 17 | `published-article-check` を起動する（ビルドと Lighthouse が動くので、ほかの重い作業と重ねない） | 25 分 | `/cycle` の ⑦ に配信の項目ができた。OK 済み・実行済み・「確認できなかった」の古い配信の項目が残っていると `skipped` になるので、先にそれを終える |
| 18 | **人**: 配信の項目を OK → 画面のコマンドで配信 →「実行した」。**OK 済みのキャンペーンがあると、配信が確かめられた直後にメールの送信も判定される** | — | 配信と配布物の項目が「確認済み」。公開サイトで 2 本の記事と、配布ファイルのダウンロードを確かめる |

**F. メール（同意した方に届く。確かめたいときだけ）**

| # | すること | 目安 | 次へ進んでよい状態 |
|---|---|---|---|
| 19 | `cycle-campaign` を起動する。承認済みの `email_campaign` の E-13 が無い・紹介する記事が公開されていないときは `skipped` が正しい | 30 分 | `success`。Mautic に未公開のメールとキャンペーンができた |
| 20 | `cycle-collect` を起動し、`/cycle` でメールの文面とリンクを読む | 10 分 | 項目が「承認待ち」。**送らずに確かめるだけなら、OK を押さずにここで止める** |
| 21 | **人**: OK（送信の予約になる）→ `campaign-send` を起動する | 10 分 | 送った件数が要約に出る。前の送信から 14 日たっていなければ待つのが正しい |

#### 終わったら

- **夜の自動はそのままでよい。** 手で作り終えた E-13 は選び直されず、対象が無いジョブは `skipped` になる。途中で止めた分は、夜の自動が続きから進める（作成まで。公開・配信・送信は人が行うまで進まない）。
- **夜に続きを進めたくないときは、E-13 の PR をマージしない。** マージした後なら、下のとおり片づける。
- **公開しないと決めたテーマは片づける。** `/cycle` で配布物と支える記事の両方を差し戻し、Strapi の下書きを消す。片づけないと、未公開のテーマに数えられ、次の起票が止まる（1 の C）。差し戻した `@v1` のテーマは、自動では二度と起票されない。
- 同じ E-13 で作成からやり直すときは 5.4、ファイルだけを上げ直すときは 5.5。
- 初めて通したときは、5.3 の項目（費用・時間切れ・人の確認にかかった時間）も見ておく。

## 3. テーマのほかに、手で動かすもの

### 3.1 記事の書き直しとコードの改善

テーマとは別の E-13 で進む。承認（1 の A・B）までは同じ。

| E-13 の種類 | 手で起動するジョブ | その後 |
|---|---|---|
| `content_rewrite` | `cycle-apply-content`（1 回で 1 件） | `cycle-collect` → OK → Strapi で公開 →「実行した」→ 配信（2 の 8） |
| `technical_seo`・`accessibility`・`cta_swap`・`internal_link` | `cycle-apply-code`（1 回で 1 件。`frontend/verdant-virgo/src` に未コミットの差分が残っていると見送る） | `cycle-collect` → OK → 画面のコマンドでコミットして PR → マージ → **1 の B** → 配信（2 の 8）。計測（`weekly-lighthouse`・`weekly-a11y`）は月曜の夜に動き、手でも動かせる |
| `config_change` | なし | 「人の作業」の項目として出る |

### 3.2 キーワードの経路（2026-12-29 から無効。手で起動したときだけ）

テーマに合わないキーワードの記事を書きたいときに使う。Strapi での承認が 2 回要る。手順は `setup/10-article-publishing.md`。

1. `weekly-keyword-research` を手で起動する（**費用が出る。1 回 1,200 クレジットまで。月の残りは `ops/README.md` の「定期実行に載せていないエージェント」で確かめる**）→ 書かれた E-01（`adoption_status: candidate`）を、人（`R2`）が Strapi で `adopted` にする
2. `weekly-content-plan` → 作られた企画 E-03（`plan_state: drafted`）を、人が `approved` にする
3. `weekly-content-draft`（1 回で 1 本）→ `article-cover` → `cycle-collect` → OK → 公開 → 配信

## 4. SEO・GTM の観点で意識すること

- **観測から作用までを短くする。** `daily-propose` を手で起動すると、当日の Chatwoot・GA4・Mautic の数字がその日の提案に入る。問い合わせの中身（会話）は記事の主題の一次情報なので、ここが遅れると提案が GSC の数字に偏る。
- **計測と配信の順をそろえる。** 判定は `verification.judge_after`（反映から約 30 日）で行う。月曜の夜の `weekly-lighthouse`・`weekly-a11y` より前に配信を寄せると、前後の比較が取りやすい。
- **読み手を記事とメールでそろえる。** テーマの読み手は**福祉（`welfare_partner`）2：ICP（`midsize_owner`）1** で回す（監視アプリが数えて `daily-propose` に渡す。ADR-41）。メールの読み手は、紹介する記事のカテゴリで決まる（ADR-40）。
- **3 週間（6 ループ）で、まだ公開していないテーマが 2 件に張り付いていないかを見る。** 張り付くなら、人の確認が追いついていない。週 1 回に戻すか、確認の手順を減らすことを決める。
- **支える記事が、解説記事の言い換えになっていないかを見る。** 答える問いが同じなら、公開せずに差し戻す。

## 5. 配布物（Plugin）の運用の注意とやり直し方（2026-12-28）

配布物は、`distributable` の E-13 → 原稿と下書き → 束ね → アップロード → OK → 公開 → 配信、の順に進む。版の番号は `distributable:<テーマ>@v<番号>`。決まりと理由は `docs/RequirementDefinition/AA/05-application-decisions.md` の ADR-39。

### 5.1 進めるときに気をつけること

- **配布ファイルを Strapi の画面で結び直さない。** 記事への結びつけは `campaign-asset-upload` に任せる。手で結ぶと、処理の記録と記事の中身がずれ、同じファイルが 2 つ並んだり、確かめが通らなくなったりする。画面の手順に「media ブロックを足して結ぶ」と出るのは、旧い形の `PRP-2026-0007` の項目だけ。
- **差し戻した版の作業場のフォルダは、片づけなくてよい。** 項目が差し戻しのあいだ、`campaign-video-render` と `campaign-asset-upload` はその `campaign-assets/<PRP>/` を処理しない（外した件数が要約に出る）。項目の行を消すと（5.4）、また処理する。
- **「この版のものでない配布ファイルが下書きにある」で OK が止まったら、** 画面に出たファイルのブロックを Strapi の下書きから外し、`cycle-collect` を動かす。差し戻した版や、上げ直す前の古いファイルが残っている。
- **OK の前に、アイキャッチを見る。** 差し戻した版の画像が、同じ記事の下書きに残っていることがある（改訂）。違う画像なら、Strapi で差し替えてから OK する。
- **改訂で Plugin に MCP サーバがあるときは、束ねの前に、人が `THIRD_PARTY_LICENSES.md` を写す。** 写す元は、実行記録の要約に出る PRP の `campaign-assets/<PRP>/plugin/THIRD_PARTY_LICENSES.md`、写す先は新しい PRP の `plugin/`。エージェントは書かない。束ねのコマンドが「見出しの無い依存がある」と警告したら、その依存の分を足す。
- **公開したら、配信まで進める。** 配布物は「実行した」を押しても、その版を含む配信が確かめられるまで「実行済み」のまま待つ。確かめ済みにならないと、次の版が進まない。
- **「確かめられなかった」（`failed_check`）の配布物を残さない。** 残っているあいだ、同じテーマの次の版は起動しない。公開の確かめで止まったなら、直して「実行した」を押し直す。作成のジョブの失敗で止まったなら、5.4 でやり直すか、差し戻す。
- **新しい版が確かめ済みになったら、古い版はやり直さない。** 起動しても見送られる。直したいことは、次の版の E-13 にする。

### 5.2 お知らせのメール（2026-12-29 に改めた。ADR-40・ADR-41）

- **対象は、無料相談のフォームで「ComeGin からのお知らせメールを受け取る」にチェックした方だけ**（Mautic のセグメント `email-optin`）。
- **`daily-propose` が、公開済みでまだメールで紹介していない記事を、1 通 1 本で起票する。選ぶのは、反応が一番良かったテーマの解説記事**（2026-12-29。ADR-41）。新しい版が出ても、改訂のお知らせは送らない。
  - 反応は、**1 日あたりのダウンロード → 同じなら 1 日あたりの閲覧 → 同じなら新しいほう**の順で比べる。公開から 7 日たっていないテーマは比べない。どう選んだかは E-13 の「背景」に書かれる。
  - 反応が使えないとき（`daily-observe-analytics` が 14 日以内に動いていない・比べられるテーマが無い・すべて 0）だけ、公開の新しい順に 1 本選ぶ。支える記事やテーマの無い記事が選ばれるのは、このときだけ。
- 次のどれかのときは起票しない。理由は実行記録の要約（`SUMMARY:`）に出る。

| 理由 | すること |
|---|---|
| 承認待ちのメールの提案がある | その E-13 の PR をマージするか、却下する |
| 14 日以内に起票している・検査 16 で止めた | 待つ。配信停止・バウンスが多くて止まったなら、`EMAIL-*` の観測を見て、次に何を送るかを人が決める |
| 紹介していない公開済みの記事が無い | 新しい記事を公開する |
| `list_article` が失敗した | Strapi と `strapi-prod` の MCP を確かめる |

- **紹介したくない記事の提案は、却下する。** 却下した記事は、もう一度は起票されない。
- **配信の停止と再開は、届いたメールの末尾のリンクで、受け取った人が自分で行う。** 人が Mautic で停止を外さない。停止した人が無料相談でもう一度チェックしたときは、受付の自動返信の「配信を再開する」を開いてもらう。

### 5.3 初めて動かしたときに見ること

- **市場調査（`loop-market-research`）の実際の費用。** 見積もりは 1 回 750 クレジット、上限は 900。OpenSEO の画面の残高と比べる。
- **`daily-propose` が 1200 秒・60 ターンに収まったか。** 市場調査と企画も読むので、読むものが増えている。実行記録が時間切れ・ターンの上限で終わっていたら、`ops/schedules/daily-propose.yaml` の `timeout_sec`・`max_turns` を PR で上げる（05:00 の `monthly-analysis` と重ならない範囲で）。
- **作成のジョブが 8 時までに終わり、人の確認（PR → 読んで OK・公開 → 配信）が 3〜4 日に収まったか。**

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

7. **続けてすぐ** `cycle-distributable` を手で起動し、終わるまで `cycle-collect` を動かさない（毎日 07:00 にも自動で動くので、またがない）。先に `cycle-collect` が動くと、前の成功した実行から項目が作り直され、その E-13 は選び直されない。項目が戻っていたら、6 からやり直す。手で起動しなければ、その夜の 01:30 に自動で動く。**`/runs` で、実行の対象がこの PRP であることを確かめる。** 番号の小さい未着手の E-13 があると、そちらが先に選ばれる。その実行が終わってから、もう一度起動する。

ほかの作用のジョブ（`cycle-apply-content` の `article`、`cycle-campaign` の `campaign`、`cycle-apply-code` の `code`）も、`kind` を替えれば同じ形でやり直せる。作業場や Strapi・Mautic に残った下書きは、先に片づける。

**支える記事だけをやり直すとき**は、配布物の行には触らず、支える記事の行だけを消す。支える記事の項目は `kind = 'article'` で、`source_ref` が `<PRP>#<slug>`。Strapi に残った下書きを消してから、6 の 1 つ目の `DELETE` を次に替えて行う（6 の 2 つ目は行わない）。

```bash
S=<支える記事の slug>
sqlite3 "$D/e15.sqlite" "DELETE FROM cycle_items WHERE kind = 'article' AND source_ref = '$P#$S' AND state IN ('preparing', 'awaiting_review', 'rejected', 'failed_check'); SELECT changes();"   # 1 が出る
```

続けて、6 の 3 つ目で監視アプリを起動し、**すぐ** `cycle-support-article` を手で起動する。`/runs` で、実行の対象がこの PRP かを確かめる（まだ支える記事の無い、番号の小さい E-13 があると、そちらが先に選ばれる。そのときは、終わってからもう一度起動する）。**終わるまで `cycle-collect` を動かさない**（毎日 07:00 をまたがない。先に動くと、前の実行から項目が作り直され、この記事は選び直されない）。項目が戻っていたら、消す所からやり直す。手で起動しなければ、その夜の 02:15 に自動で動く。

- 配布物を差し戻しても、支える記事の項目は自動では閉じない。解説記事を作り直さないなら、支える記事も人が差し戻す。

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
