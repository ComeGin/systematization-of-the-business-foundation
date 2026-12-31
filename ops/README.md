# ops/ — 定期実行の定義と MCP の登録表

監視アプリ（`frontend/next-js`。サーバー側は `backend/control-plane`）が、エージェントを**いつ・何を・どのツールで**動かすかを決める定義を置く。設計は [TA-07 の 3.5](../docs/RequirementDefinition/TA/07-onprem-control-plane.md)、[TA-03 の 2・3.3](../docs/RequirementDefinition/TA/03-triggers-and-cicd.md)、[AA-03 の 3・4](../docs/RequirementDefinition/AA/03-agent-architecture.md)、[DD-03 の 7](../docs/DetailedDesign/03-operation-path-flows.md) にある。

```
ops/
├── schedules/<job-id>.yaml   定期実行の定義 1 本 = 1 ファイル（ファイル名 = id）
└── mcp-registry.yaml         MCP サーバの登録表（秘密値は書かない）
```

エージェントの定義は、このディレクトリではなくリポジトリ直下の `.claude/agents/<name>.md`（14 本）にある。

## 守ること（ADR-18）

- **監視アプリは、承認済みの `main` から作った別のチェックアウト（`CONTROL_MAIN_CHECKOUT`）からだけ、ここと `.claude/agents/` を読む。** 作業ツリーで書き換えても、承認されて `main` に入るまで次の実行には効かない（エージェントが自分の実行条件を書き換えられないようにするため）
- **変更は必ず PR を通す。** 取得の範囲・頻度・使うエージェントとツールを変えるのは、承認ゲートの対象（`E-14` と同じ経路）である。エージェントは `ops/` と `.claude/` に書けない（control-plane が拒否する）
- **`enabled` は人が PR で `true` にする。** 新しく足す定義の初期値は `false`（2026-12-29 の `loop-market-research`・`cycle-support-article` は、設計の承認と同じ PR で `true` にした。ADR-41）
- **秘密値を書かない。** 登録表には env ファイルのパスと変数名だけを書く

## 定期実行の定義（`schedules/*.yaml`）

形式は固定シート 7 節（`backend/control-plane/src/definitions/schedules.ts` が検証する）。

| 項目 | 内容 |
|---|---|
| `id` | ファイル名と同じ。kebab-case |
| `cron` | 5 フィールド。Asia/Tokyo |
| `kind` | `agent`（`agent` と `prompt` が必須）／ `builtin`（`builtin` が必須） |
| `after` | 先に当日 `success` で終わっている必要がある job の id。満たさなければ見送って `skipped` を記録する |
| `prompt` | **取得の範囲（期間・件数・上限）をここに固定する。** エージェントに決めさせない（実行のたびに範囲が変わると `E-13` の `evidence` が比較できなくなる） |
| `overview` | 任意。監視アプリのジョブの画面の「① 処理の概要」。2〜4 文で、何を起動し、何を読んで何をまとめるか、何をしないか。**事実だけ**（Agent の `.md`・`prompt`・builtin のコードに書いてあること）。時刻は書かない（`cron` が正本） |
| `stage` | 任意。改善ループの中の段階。`measure`（計測）・`observe`（観測）・`propose`（提案）・`file`（起票）・`create`（制作）・`check`（点検）・`maintain`（保守）・`monitor`（監視）のどれか |
| `io` | 任意。「② 入出力」。`reads`（読むもの）・`writes`（書くもの）・`does_not_write`（書かないもの。誤解されやすいものだけ）の文字列の配列。待つ／待たれるジョブは `after` から画面が作るので書かない |
| `daily_manual` | 任意（既定 `false`。2026-11-26）。`true` なら、監視アプリの実行記録とジョブの一覧の上の「毎日の運用」に並び、当日の実行の有無と「手動で起動」が出る。**表示だけ**で、起動の可否には使わない。夜間に本番が止まるために `enabled: false` にした、毎日人が動かすジョブに付ける。今付いているのは `daily-observe-conversations`・`daily-observe-analytics`・`daily-miswrite-check`・`cycle-campaign`・`campaign-send` の 5 本（2026-12-29。ADR-41） |

- `overview`・`stage`・`io` は 2026-11-06 に、`daily_manual` は 2026-11-26 に足した（設計は `docs/superpowers/specs/2026-11-06-job-agent-info-design.md` の 4 節）。**すべて任意**で、無くても定義は読める。**形が違う（8 値以外の `stage`、文字列でない `io` の要素など）ときは、その欄だけ画面に出さず、ジョブは動かす**（監視アプリのログに WARN で欄の名前だけが出る。2026-11-09。表示のための欄の誤りで本番のジョブを止めないため）。定義の中身（何をするか）を変えたときは、この 3 つも同じ PR で直す

前回の実行が終わっていなければ、起動を見送って `skipped` を理由つきで記録する。

### 一覧（有効かどうかの正本は各 YAML の `enabled`）

無効（`enabled: false`）は 12 本（2026-12-29）。`heartbeat` は有効にしない。ほかは監視アプリから手で起動できる: 日中の手動 5 本（`daily-observe-conversations`・`daily-observe-analytics`・`daily-miswrite-check`・`cycle-campaign`・`campaign-send`）、キーワードの経路 4 本（`weekly-keyword-research`・`monthly-market-research`・`weekly-content-plan`・`weekly-content-draft`）、`cycle-open`・`cycle-close`（同じことを `cycle-collect` が行う）。

| id | 種類 | 実行 | 内容 |
|---|---|---|---|
| `daily-observe-seo` | agent | 毎日 04:00 | `seo-auditor`。GSC の実績（`source: gsc`） |
| `daily-observe-analytics` | agent | **2026-11-25 から手動**（8 時以降に「手動で起動」。画面の「毎日の運用」）（定義の cron は 04:00） | `analytics-reporter`。GA4（OpenSEO 経由）・Mautic（参照専用）・PostHog の集計 |
| `daily-observe-conversations` | agent | **2026-11-25 から手動**（8 時以降に「手動で起動」。画面の「毎日の運用」）（定義の cron は 04:00） | `conversation-triage`。未解決の会話の一次切り分け（社内メモのみ） |
| `daily-observe-ops` | agent | 毎日 04:00 | `ops-watcher`。直近 24 時間の例外 |
| `daily-propose` | agent | 毎日 04:30 | `proposal-writer`。**観測 2 本（seo・ops）を `after` で待つ**（2026-11-25 から。会話と集計は手動なので外した）。起票前チェック 16 項目を通したものだけ起票。**新しいテーマ（新規の配布物）は、公開していないものが 2 件たまるまで、1 回に 1 件ずつ起票する**（ループごとの上限は無い。2026-12-30）。監視アプリが渡す `LOOP:` の行に従う（ADR-41。DD-06 の 1.2） |
| `monthly-analysis` | agent | 毎月 1 日 05:00 | `proposal-writer`。順位・流入・CVR の月次の判断（`after` は `daily-observe-seo` だけ。2026-11-25 から集計は手動なので外した） |
| `loop-market-research` | agent | 毎週月曜・木曜 02:30 | `knowledge-scout`。ループの最初の市場調査。テーマの候補の語（福祉 4・ICP 2 のシード）の検索数・KD・SERP を、語ごとの `E-12`（`source: market`。1 回 6 ファイルまで）に残し、その日の `daily-propose` が根拠に使う。1 テーマに 1 ファイルで、支える記事に使える同じテーマの語も本文の `(e)` に書く。**費用が発生する**（見積もり 750・上限 900 クレジット。2026-12-29 に追加。ADR-41） |
| `monthly-market-research` | agent | **2026-12-29 から無効**（手で起動できる。定義の cron は毎月 15 日 03:30） | `knowledge-scout`。競合ドメインと SERP の競合を調べる。`loop-market-research` に置き換えた。**費用が発生する**（見積もり 1,650 クレジット） |
| `weekly-lighthouse` | builtin | 毎週月曜 00:30 | `pnpm lh`（`lighthouse`）。**本番の Strapi の公開記事が 0 件なら、ビルドの前に `skipped`（`no published articles`）**（公開サイトのビルドは記事 0 件で止まる〈DD-05 の 1.2〉。記事を作り直している間を失敗にしない。2026-12-27。`CONTROL_STRAPI_*` が無い・届かないときは数えずにビルドに任せる。`weekly-a11y`・`published-article-check` も同じ） |
| `weekly-observe-lighthouse` | agent | 毎週月曜 01:45 | `seo-auditor`。計測の完了を `after` で待ち、`source: lighthouse` に正規化 |
| `weekly-a11y` | builtin | 毎週月曜 01:15 | `pnpm a11y:ci`（`a11y`。`astro build` から axe の検査まで。回すのは `summary.json` に結果を書く spec〈`pages`・`states`・`service-hours`〉だけで、振る舞いの検査は回さない〈2026-12-17。全 spec では 30 分の枠を毎週超えた〉。時間切れではプロセスのグループごと止める）。結果の `.a11y/*.json` を作業ツリーに写す。**`after` を持たない**（Lighthouse の揺れで止めない・古い `dist` を測らない）。`weekly-lighthouse`（01:00 までに終わる）とは時刻で重ねない。**UI を変える提案を自動で起票する前提**（下の注記） |
| `weekly-observe-a11y` | agent | 毎週月曜 02:00 | `quality-checker` の項目 6 だけ。検査の完了を `after` で待ち、`QC-a11y-*` を `source: quality` に正規化。**UI を変える提案を自動で起票する前提**（下の注記） |
| `weekly-observe-serp-audit` | agent | 毎週月曜 02:00 | `seo-auditor`。ランク追跡とサイト監査の保存済みの結果（`serp` `site_audit`） |
| `weekly-keyword-research` | agent | **2026-12-29 から無効**（手で起動できる。定義の cron は毎週月曜 02:30） | `keyword-researcher`。**費用が発生する**（1 回 1,200 クレジットまで。2026-12-25 に 2,000 から下げた） |
| `weekly-content-draft` | agent | **2026-12-29 から無効**（手で起動できる。定義の cron は毎週火曜・金曜 02:30） | `content-writer`。承認済みの企画から下書きを 1 回 1 本（公開は `R2`）。Web で出典を調べる（2026-12-29） |
| `weekly-content-plan` | agent | **2026-12-29 から無効**（手で起動できる。定義の cron は毎週水曜 02:30） | `content-planner`。採用済みのキーワードから企画を起案。Web で出典を調べる（2026-12-29） |
| `heartbeat` | builtin | **無効**（有効にしない。監視アプリの本体が 5 分ごとに送る。定義の cron は 5 分ごと） | ハートビート（CloudWatch）。途絶えたら改善ループが止まっている |
| `runlog-flush` | builtin | 0〜8 時の 15 分ごと（最後は 07:45） | `E-15` の写しを S3 に追記（送れていない分を送り直す） |
| `nightly-backup` | builtin | 毎日 07:20 | オンプレにしか無いものを S3 に置く（2026-11-12）。E-15 の SQLite（実行の記録・改善の周と承認・実行モデルの選択）の毎晩のスナップショットと、作業場の観測（E-12）の写し。正本はオンプレのまま。戻し方は `backend/control-plane/README.md` の「バックアップ」 |
| `daily-i13-file` | builtin | 毎日 05:30 | `I-13`。`draft` の `E-13` から GitHub に PR を作る |
| `daily-miswrite-check` | builtin | **2026-11-25 から手動**（8 時以降に「手動で起動」。画面の「毎日の運用」）（定義の cron は 05:45） | 誤った書き込みの突き合わせ |
| `daily-silence-check` | builtin | 毎日 06:00 | 沈黙の検出 |
| `daily-n8n-export` | builtin | 毎日 06:15 | 本番の n8n のワークフローを Public API で読み、差分があれば GitHub に PR（`chore/n8n-export-YYYYMMDD`）。作業ツリーには書かない。**有効化の前に、API キーのスコープ（Enterprise のみ）を人が判断する**（`backend/control-plane/README.md` の n8n-export） |
| `published-article-check` | builtin | 毎日 00:00（暫定） | 公開された記事の確認。本番の Strapi の公開済みの記事の一覧（新規・更新・削除）を**最後に確かめた配信**と比べ、変わっているか、最後に確かめた配信のコミットから `frontend/verdant-virgo` が変わっていれば、**本番の値で**ビルドと Lighthouse の計測（`pnpm lh`）を行い、配る dist の写し（`<CONTROL_DATA_DIR>/deploy/`）を付けた deploy の項目を周に置く。同じ差分（`frontend/verdant-virgo` を最後に変えたコミットと記事の一覧が同じ）の項目が既にあればビルドしない（公開サイトに関係しないコミットでは作り直さない）。承認前の古い deploy の項目は新しい項目に置き換え（差し戻しの記録の actor は `system`。`docs/cycles` の差し戻しの節には載せない）、OK 済み・実行済み・確かめられなかった（`failed_check`）古い項目があるあいだは新しい項目を作らない（`failed_check` は人が差し戻すまで残る。同じ差分を配信し直すなら、差し戻さずに（failed_check のまま）この項目で「実行した」を押し直す。差し戻した場合は、新しい記事の公開か公開サイト（frontend/verdant-virgo）の変更があったときだけ、次の夜に新しい配信の項目が作られる（変更が無いあいだは作られない）。）。**配信はしない**（人が行う）。`CONTROL_STRAPI_URL`・`CONTROL_STRAPI_READ_TOKEN`・`SITE_URL`・`CONTROL_CYCLE_ANCHOR` が要る |
| `cycle-open` | builtin | 毎週月曜・木曜 00:00（**無効**。周を開くのは `cycle-collect` も行う） | 改善ループの周の始まり。周の 0 日目だけ今日の周を開き、期間が終わった周を閉じる。**0 日目でなければ処理の中で見送る**（builtin に `cycle_days` は使えない）。作業場を `origin/main` に合わせる（作業場が名前のあるブランチにいるときは合わせない） |
| `cycle-collect` | builtin | 毎日 07:00 | 今日の周を開き、期間の終わった周を閉じてから、周の項目（記事・キャンペーン・コード・配信・提案・手作業）を集めて状態を更新する。作用のジョブの成果物の中身を埋める（作用のジョブが失敗・見送りで終わった項目は「確かめられなかった」にする）。OK 待ちの支える記事は毎回読み直し、解説記事の公開とリンクを確かめる（2026-12-29） |
| `cycle-close` | builtin | 毎週月曜・木曜 00:05（**無効**。周を閉じるのは `cycle-collect` も行う） | 周の終わり。**期間が終わったのに閉じていない周だけ**を、反映の件数と止まっている場所を数えて閉じる。**反映 0 件の周が 2 つ続いたときだけ SNS で知らせる**（2026-12-29。ADR-41）。閉じる周が無ければ（`cycle-open` が先に閉じたときなど）見送る。閉じる前に今日の周を開く（冪等） |
| `cycle-apply-content` | agent | 毎日 06:30（2026-12-29 に有効にした） | `content-writer`。承認済みの `content_rewrite` の E-13 から記事の下書きを 1 本（`proposal_kinds` で絞る。公開は `R2`）。Web で出典を調べる（2026-12-29） |
| `cycle-apply-code` | agent | 毎日 05:00（2026-12-29 に有効にした。それまでの定義は火〜土） | `design-implementer`。承認済みの `technical_seo`・`accessibility`・`cta_swap`・`internal_link` の E-13 から、`frontend/verdant-virgo/src/` の差分を作業場に作る（コミットと PR は人）。**作業場の `frontend/verdant-virgo/src` に未コミットの差分があれば見送る**（人がコミットするか、code の項目を差し戻して作業場の差分を捨ててから〈`git -C <作業場> restore --source=HEAD --staged --worktree -- frontend/verdant-virgo/src` と未追跡のファイルの削除。実行は人で、差し戻した code の項目の画面に手順が出る〉、次の E-13 に進む） |
| `cycle-campaign` | agent | **日中に手動**（毎日の運用。Mautic の 7:50〜24:00。定義の cron は毎週火曜 04:00 で、無効のまま） | `campaign-planner`。承認済みの `email_campaign` の E-13 から、**公開済みの記事を紹介する** Mautic のメール（テンプレートのメール。`template` は `mautic_code_mode`。送信先のセグメントを付けない）とキャンペーンを**未公開で**作る（2026-12-28 に狭めた。ADR-39。2026-12-29 から、公開済みでまだ紹介していない記事を 1 通 1 本で、末尾に停止と再開のリンクを入れる。ADR-40。どの記事を紹介するかは E-13 が決める〈反応が一番良かったテーマ。ADR-41〉。記事・配布ファイルは作らない。それまでは記事と Plugin も作っていた）。紹介する記事が公開されていない E-13 は見送り、次を試す。公開・送信・セグメントの作成はしない。`SITE_URL` が要る。周の何日目でも動く（`cycle_days` は `null`） |
| `cycle-content-plan` | agent | 毎日 01:00（2026-12-29 に追加。ADR-42） | `content-planner`。承認済みのテーマの E-13（`change.explainer` のある新規の `distributable`）の語句を Keyword（E-01）に登録し、解説記事と支える記事の企画（E-03。`drafted`）を起案する。どの記事の企画を書くかは監視アプリが 1 件の E-13 を選び、`THEME_PLANS:` の行で渡す。企画がそろっていれば `skipped`。1 度起動した E-13 は自動では選び直さない（手で起動すると、足りない企画だけを作り直す）。**承認は `R2` が Strapi で行う** |
| `cycle-distributable` | agent | 毎日 01:30（2026-12-29 に日中の手動から変えた。ADR-41） | `distributable-builder`。承認済みの `distributable` の E-13 から（**新規は、解説記事の企画が Strapi で `approved` になってから**。ADR-42）、紹介記事の下書き 1 本（新規は作成、改訂は公開済みの記事の下書きを直す）と、作業場の `campaign-assets/<proposal_id>/` の Plugin・動画・PDF の原稿を作る。同じテーマに作業中の配布物（確かめ済み〈`confirmed`〉と差し戻し〈`rejected`〉のほかはすべて。作成中・承認待ち・OK 済み・実行済み・`failed_check`）があれば見送り、次の E-13 を試す。公開・Mautic・画像と動画の書き出し・アップロードはしない。`SITE_URL` が要る |
| `cycle-support-article` | agent | 毎日 02:15（2026-12-29 に追加。ADR-41） | `content-writer`。承認済みの `distributable` の E-13（新規）の `change.support_articles` から、同じテーマを支える 2 本目の記事の下書きを 1 本作る。どの記事を書くかは監視アプリが 1 件選び、`SUPPORT:` の行で渡す（解説記事の下書きができていて、支える記事の企画が Strapi で `approved` になっていて、項目がまだ無いもの）。無ければ `skipped`。Web で出典を調べる（公的機関・一次資料） |
| `campaign-video-render` | builtin | 毎日 03:30（2026-12-29 に日中の手動から変えた。ADR-41。`campaign-asset-upload` の前） | 動画の原稿（`video/`）に Gemini API の Lyria（`lyria-4`）で作った BGM を付け、hyperframes の CLI で**ネットワークを切った環境で** `video.mp4`（H.264/AAC・50 MB まで）と `poster.jpg` に書き出す。対象（`manifest.yaml` に `video` があり、まだ書き出していない一式）が無ければ何もしない。**費用が発生する**（BGM の生成 1 回／一式）。`GEMINI_API_KEY` が要る（無ければ BGM と書き出しを見送る）。BGM の生成に失敗した一式は、kv の印（`campaign-video-render:bgm-attempt:<proposal_id>`。値は指示文のハッシュ）が残り、定期実行ではやり直さない。手で起動するか、指示文を変えるとやり直す（2026-12-29）。docker で書き出すのは `CONTROL_VIDEO_RENDER_DOCKER=true` のときだけで、それ以外や docker・イメージが無いときは、人が端末で実行するコマンドを結果に出して `skipped` で終える。`video.mp4` が `video/` のどのファイルより新しければ作り直さない。アップロードはしない |
| `campaign-asset-upload` | builtin | 毎日 06:00（2026-12-29 に日中の手動から変えた。ADR-41。Mautic は使わない）。束ねた後は、日中に「手動で起動」する | 配布ファイルの原稿から zip と PDF を作って Strapi にアップロードし、記事の下書きに結ぶ（2026-12-25 から、`manifest.yaml` の `cover` は記事の `cover` に、`video` は `video.mp4`・`poster.jpg`・`transcript.md` を記事の `blocks` の末尾の `shared.video` に結ぶ。動画は `campaign-video-render` が書き出した後に起動する）。対象（まだ結び終えていない原稿）が無ければ何もしない。束ね待ち・動画待ち・失敗した分は、次の起動（翌日の 06:00 か、日中の「手動で起動」）で続きから進む。`CONTROL_STRAPI_WRITE_TOKEN` が要る |
| `campaign-send` | builtin | **日中に手動**（毎日の運用。Mautic の 7:50〜24:00。定義の cron は形のためだけに置き、使わない。無効のまま） | 承認（OK）済みのキャンペーンを、Mautic のメールとキャンペーンを公開して送る（送信の開始）。送信の時間帯は毎日 8:00〜23:00（JST）。1 回の判定で 1 件まで。同じコンタクトには 14 日に 1 通まで。配信の確認が済んで `confirmed` になった直後にも同じ判定を走らせる。設定が揃っていなければ見送る |
| `article-cover` | builtin | 月曜以外の 03:00 | アイキャッチの無い記事の下書きに、OpenAI の Images API で画像を作って Strapi にアップロードし、`cover` に設定する（公開版に `cover` があり下書きの `cover` だけが空の記事は、画像を作らず公開版の `cover` を結ぶだけで、費用も枚数にも数えない）。**費用が発生する**（1 回の実行で `CONTROL_COVER_MAX_PER_RUN` 枚まで。既定 3）。`OPENAI_API_KEY` と Strapi の書き込みトークンが要る |

- **月曜の Lighthouse・a11y が失敗・見送りになったら、同じ週のうちに手で動かし直す**（記録が 14 日より古くなると、`daily-propose` の検査 8・15 が起票を止める）。手順は `docs/runbooks/03-manual-improvement-cycle.md` の 3.3
- **`weekly-a11y` を有効にする前に、人が `CONTROL_MAIN_CHECKOUT` の `frontend/verdant-virgo` で `pnpm install` と `pnpm exec playwright install chromium` を済ませておく**（Chromium は実ホームの `~/.cache/ms-playwright` に入り、builtin が `PLAYWRIGHT_BROWSERS_PATH` で渡す。無ければ `skipped`）。**a11y の 2 本（`weekly-a11y`・`weekly-observe-a11y`）を有効にすることが、UI を変える提案（`technical_seo`・`cta_swap`・`experiment_start`）を自動で起票する前提である。** 起票前チェック 15 は、最新の `QC-a11y-serious` が確認できない（`E-12` が無い・`ok` でない・14 日を超えた）ときも 0 ではない扱いにする（検査 8 の `LH-seo` と同じ安全側。AA-04 の 3.8）。有効にした後も、`QC-a11y-serious` が 0 でない間は UI を変える提案が `accessibility` だけになる。有効にする時期は DD-09 の 7 節
- **観測は並列で走り、`proposal-writer` だけが `after` で待つ**（2026-11-25 から待つのは seo・ops の 2 本。会話と集計は手動）。 並列に走らせると同じ観測から複数の提案が同時に起票されて `proposal_id` の採番が衝突する
- `seo-auditor` は 3 つの job で動くが、**処理する `source` を job ごとに分けてある**（1 つの `source` のディレクトリに書くエージェントは 1 本だけ。採番が衝突しない）
- `E-13` の起票（`I-13`）は**エージェントではなく builtin** である。エージェントが PR を作れると承認機構（PR のレビュー）に到達できてしまうため
- 時刻と間隔は暫定である。見直すときも PR を通す

### 改善の周（1 ループ 1 テーマ・週 2 回。2026-12-29）

シグナルから改修案（E-13）を作り、承認を経て、下書き・差分・配信の手順まで進める流れを**周（ループ）**で数える。**周は月曜 0:00 からの 3 日と、木曜 0:00 からの 4 日**で、周の ID は `C-<始まりの日付>`、周の何日目かは 0〜3。週 2 回は周期の話で、1 つの周に起票する新しいテーマの数に上限は無い（公開していないテーマが 2 件たまると止まる。2026-12-30）。設計は `docs/superpowers/specs/2026-12-29-theme-loop-design.md`（ADR-41）、周の仕組みと承認の画面は `docs/superpowers/specs/2026-11-09-improvement-cycle-design.md`。

- **切り替えは 2027-01-11（月曜）。** それより前の周は、起点（`CONTROL_CYCLE_ANCHOR`。JST の月曜の日付 `YYYY-MM-DD`）から 14 日ごとのまま。切り替えの後は起点の日付を計算に使わないが、**無ければ周のジョブは `skipped`** になるので消さない

- 周の中の動き（月曜始まりの例。木曜始まりも同じ）: **0 日目** 02:30 市場調査 → 04:00 観測 → 04:30 テーマの起票 → 05:30 PR →（日中に人が承認してマージ）→ **1 日目** 01:00 企画 → 07:00 集約 →（日中に人が Strapi で企画を承認）→ **2 日目** 01:30 Plugin と解説記事 → 02:15 支える記事 → 03:00 アイキャッチ → 03:30 動画 → 06:00 アップロード → 07:00 集約 →（日中に人が読んで OK・公開）→ **3 日目** 00:00 配信の項目 →（日中に人が配信）。項目が次の周にまたがるのは正常で、反映は確かめた日の周に数える。公開・送信・配信・コミットは人が行う（エージェントは手段を持たない）
- **作成のジョブは毎晩起動し、対象が無ければ `skipped`**（異常ではない）。承認が 1 日遅れても、次の夜に進む。曜日で絞るのは市場調査だけ。**`after` でつながない**（当日の `success` を求めるので、前の段が `skipped` の夜に後の段まで止まる）
- **周を開く・閉じるのは `cycle-collect`（毎日 07:00）が行う。** `cycle-open`・`cycle-close` は無効のまま残してあり、有効にすると月曜と木曜の 0 時台に同じことをする。builtin の定義には `cycle_days` を使えない。agent の定義の `cycle_days`（0〜3）で日を絞っているものは今は無い
- **`LOOP:` の行**は `daily-propose`（`proposal-writer`）のプロンプトの末尾に、`SUPPORT:` の行は `cycle-support-article` のプロンプトに、監視アプリが付ける。数える・選ぶのは監視アプリで、エージェントには任せない。行が無いときは、新しいテーマを起票しない・記事を書かない
- `proposal_kinds` を持つ agent（`cycle-apply-content`・`cycle-apply-code`・`cycle-distributable`・`cycle-campaign`）と、`support_articles: true` を持つ `cycle-support-article`、`theme_plans: true` を持つ `cycle-content-plan` は、承認済みで未実行の E-13 のうち、その種類（支える記事があるもの）を 1 件選んで、プロンプトの末尾に `PRP: <proposal_id>` の行と、`PROPOSAL:` の行に続けて E-13 の全文（承認済みの `main` のもの）で渡される。main で全文を読めない E-13 は飛ばして、理由を要約に残す。該当が無い・`CONTROL_CYCLE_ANCHOR` が無いときは見送る（`cycle-apply-code` は作業場の `frontend/verdant-virgo/src` に未コミットの差分があるときも見送る）。作用のジョブが失敗・見送りで終わると、その項目は「確かめられなかった」になり、画面で差し戻せる（差し戻した E-13 は選び直されない）
- **`article-cover` の `timeout_sec` は 1200（20 分）。** 既定の 3 枚が収まる長さにしてある。**`CONTROL_COVER_MAX_PER_RUN` を 10 に向けて上げるなら、枚数に比例して `timeout_sec` も同じ PR で上げる**（上げないと、途中で打ち切られて残りの記事が翌日に回る）。03:00 起動なので 8 時までの余白は大きく、月曜は動かさないので 03:00〜03:30 の保守の窓にも入らない
- 周を使う設定は `onprem/README.md` の「監視アプリ（改善ループ）を本番で動かす」。有効にする順番は同じ節の「5. 定期実行を段階的に有効にする」

### 時刻の決め方（2026-11-03。0〜8 時〈JST〉に収める）

**再帰的自己改善の処理（定期実行）は、日本時間の 0 時から 8 時のあいだに起動し、`timeout_sec` で打ち切られても 8 時までに終わるように置く**（2026-11-03 のユーザーの指示。n8n だけでなく、改善ループの処理すべて）。重い処理（Lighthouse・`astro build`・エージェント）が昼の作業と機械の資源を取り合わなくなる。Lighthouse は機械の負荷で performance が 0.3 以上ぶれるので、静かな時間帯のほうが計測もそろう。

| 時刻（JST） | 動くもの | 終わりの上限（起動 + `timeout_sec`） |
|---|---|---|
| 毎日 00:00 | `published-article-check`（`pnpm lh`＝ビルドと 3 回計測を含むので `timeout_sec` は 1500） | 00:25 |
| 月曜・木曜 00:00（**無効**） | `cycle-open`（`published-article-check` と同時刻。前者は作業場の git、後者は main のチェックアウトの読み取りで、重ならない） | 00:05 |
| 月曜・木曜 00:05（**無効**） | `cycle-close`（期間が終わった周だけ閉じる。`cycle-open` が先に閉じていれば見送る） | 00:10 |
| 月曜 00:30 → 01:15 | `weekly-lighthouse`（`published-article-check` が 00:25 までに終わるので、`checkout-build` のリースを取れる）→ `weekly-a11y`（時刻で重ねない。2026-12-17 に回す spec を絞り、ビルド込みで約 4 分。枠の 1800 秒は変えない） | 01:00 → 01:45 |
| 毎日 01:00 | `cycle-content-plan`（`content-planner`。`timeout_sec` 1500。月曜は `weekly-lighthouse`〈00:30〜01:00〉の後から `weekly-a11y` と重なるが、エージェントの待ち時間が大半） | 01:25 |
| 毎日 01:30 | `cycle-distributable`（`distributable-builder`。`timeout_sec` 1800。月曜は `weekly-a11y` の後半と重なるが、エージェントの待ち時間が大半で、計測の値は揺れない検査なので受け入れる） | 02:00 |
| 月曜 01:45・02:00 | `weekly-observe-lighthouse`・`weekly-observe-a11y`・`weekly-observe-serp-audit` | 02:15 |
| 毎日 02:15 | `cycle-support-article`（`content-writer`。`cycle-distributable` が解説記事を作り終えた後。`timeout_sec` 1800） | 02:45 |
| 月曜・木曜 02:30 | `loop-market-research`（`knowledge-scout`。`timeout_sec` 1200。その日の 04:30 の起票に間に合わせる） | 02:50 |
| 日・火〜土 03:00 | `article-cover`（**月曜は 03:00〜03:30 の保守の窓を避けて動かさない**。`timeout_sec` 1200） | 03:20 |
| 毎日 03:30 | `campaign-video-render`（保守の窓〈月曜 03:00〜03:30〉の後。Chrome と FFmpeg を使うので、Lighthouse・a11y〈00:00〜01:45〉と重ねない。`timeout_sec` 1800） | 04:00 |
| 毎日 04:00 | 観測 2 本（`daily-observe-seo`・`daily-observe-ops`。並列。会話と集計は 2026-11-25 から手動） | 04:15 |
| 毎週火曜 04:00（**無効**。下の「日中に手動」。定期実行は使わない。有効に戻すなら 7:50 以降にずらす） | `cycle-campaign`（定期実行は使わず、日中に毎日の運用から手動で起動する） | 04:30（有効にしたときだけ） |
| 毎日 04:30 | `daily-propose`（観測 2 本を `after` で待つ。`timeout_sec` 1200。2026-12-29 に 900 から上げた） | 04:50 |
| 毎日 05:00 | `cycle-apply-code`（`design-implementer`。`daily-i13-file` の前に終わる。毎月 1 日の `monthly-analysis` と時刻が重なる日があるが、書き先が別） | 05:25 |
| 毎月 1 日 05:00 | `monthly-analysis`（`daily-propose` と同じ `proposal-writer` なので重ねない。採番の衝突を避ける） | 05:15 |
| 毎日 05:30〜06:15 | `daily-i13-file` → `daily-silence-check` → `daily-n8n-export`（`daily-miswrite-check` は 2026-11-25 から手動） | 06:25 |
| 毎日 06:00 | `campaign-asset-upload`（対象が無ければ何もしない。束ね待ち・動画待ち・失敗した分は次の起動で続ける。`daily-silence-check` と同時刻だが、書き先が別） | 06:10 |
| 毎日 06:30 | `cycle-apply-content`（`content-writer`。E-13 の経路） | 06:55 |
| 毎日 07:00 | `cycle-collect`（作用のジョブが終わった後に項目を集める） | 07:10 |
| 毎日 07:20 | `nightly-backup`（`cycle-collect` が周の状態を更新した後に、E-15 の SQLite と観測を S3 に置く） | 07:25 |
| 0〜8 時の 15 分ごと | `runlog-flush`（E-15 の写しの送り直し。最後は 07:45） | 07:50 |
| 日中（毎日の運用から手動。Chatwoot・Mautic が動く 7:50 以降） | データ収集: `daily-observe-conversations`・`daily-observe-analytics`・`daily-miswrite-check`。メール: `cycle-campaign` →（OK の後）`campaign-send`。どれも定期実行は無効（0 時〜7 時 50 分に手で起動しないことは人の決まり。コードは止めない） | 手動の実行の上限（`timeout_sec`） |

**この表で確かめたこと（2026-12-29）**: 最後の `runlog-flush` まで 8 時に収まる。月曜 03:00〜03:30 に RDS を使うジョブは無い（02:50 までに終わり、次は 03:30。15 分ごとの `runlog-flush` は S3 だけ）。`article-cover` の時刻は変えていない。月曜と木曜は、`cycle-support-article`（02:15〜02:45）と `loop-market-research`（02:30〜02:50）が最大 15 分重なり、エージェントが 2 本同時に動く。書く場所（本番の Strapi の下書きと `docs/audits/market/`）と主な接続先（Strapi と OpenSEO）が違うので受け入れたが、害が無いかは測っていない。無効にした 4 本（`weekly-keyword-research`・`weekly-content-plan`・`weekly-content-draft`・`monthly-market-research`）は表から外した。日中に手で起動する。

- **改善ループを手動で 1 周回す手順**（押す順番と、その間の人の作業〈E-13 の PR の承認の書き換え・main のチェックアウトの更新・zip と記事の確かめ・公開〉）は `docs/runbooks/03-manual-improvement-cycle.md`（2026-12-29 に改訂）。**動作確認のために、夜の自動を待たず 1 周を手で通す手順は、その 2.1**
- **改善ループの本体はすべて 07:10 までに終わる**（最長の上限。周のジョブの `cycle-collect`）。8 時までの残りは、機械の遅れや手動の再実行のための余白。`runlog-flush` も 07:50 までに終わる
- **本番の Chatwoot（chatwoot-web・chatwoot-worker）と Mautic（mautic-web・mautic-cron）は毎日 0 時〜7 時 50 分に止まる**（2026-11-25。ユーザーの決定。費用を下げるため。`cloud/README.md` の 4.11 の「夜間の停止」）。そのあいだの要求は ALB の 503（control-plane の分類では `invalid_response`）で失敗する。そのため、Chatwoot・Mautic を読み書きする定期実行は**手動**にした（`enabled: false`。スケジューラに登録されず、監視アプリのジョブの「手動で起動」は使える。8 時以降に動かす。`daily_manual: true` を付け、監視アプリの実行記録・ジョブの画面の上の「毎日の運用」に並べる）: `daily-observe-conversations`（Chatwoot）・`daily-miswrite-check`（Chatwoot）・`daily-observe-analytics`（Mautic）。`daily-propose` の `after` からは会話と集計を外した（残すと当日の success が無く毎日見送られる。手動で実行した会話・集計の E-12 は 14 日以内なら根拠に使われる）。`cycle-collect`（07:00）は自動のままで、Mautic を読むキャンペーンの項目だけ失敗して飛ばされる（実行は failed）ので、キャンペーンの項目がある日は 8 時以降に今すぐ実行し直す。`cycle-campaign` と `campaign-send` も同じく手動にした（`daily_manual: true`。日中に毎日の運用から起動し、定期実行は使わない。定期実行に戻すなら、0 時〜7 時 50 分を避ける時刻にする）。`campaign-asset-upload` は Mautic を使わないので、2026-12-29 に毎日 06:00 の自動に戻した（ADR-41）。本番の n8n の `weekly-inquiry-inventory`（月曜 07:00）も手動にする（`onprem/README.md`）。2026-11-12〜11-24 は Chatwoot と mautic-web を止めていなかった（mautic-cron だけ 22 時〜翌 3 時 45 分）
- **配布物の一式の順（2026-12-25。ADR-37。2026-12-28 に `cycle-campaign` から `cycle-distributable` に移した。ADR-39。2026-12-29 から、束ね・確かめ・公開のほかは夜に自動。ADR-41）**: `cycle-distributable`（原稿と記事の下書き）→ **束ね**（Plugin に MCP サーバ〈`plugin/server/src/`〉があるときだけ。人が端末で `node <CONTROL_MAIN_CHECKOUT>/ops/scripts/bundle-campaign-plugin.mjs --worktree <CONTROL_WORKTREE> --data-dir <監視アプリのデータディレクトリ> <PRP-YYYY-NNNN>` を実行する〈`campaign-asset-upload` の summary に出るコマンドをそのまま〉。スクリプトは依存の無い node で、main のチェックアウトから動かす。一時ディレクトリに雛形 `ops/templates/plugin-server/` と原稿を写して `pnpm install --frozen-lockfile --ignore-scripts`〈雛形の `minimumReleaseAge` が効く〉・`tsc --noEmit`〈雛形に typescript があれば〉・esbuild を実行し、作業場には `plugin/dist/server.mjs` だけを書く。原稿の約束〈入口・`.ts` だけ・import の範囲・`require` と文字列リテラルでない `import()` と import の属性を使わない〉に違えば束ねない。束ねる前に雛形の `typescript`〈必須〉で原稿の構文木を識別子で確かめ〈`fetch`・`require`・`eval`・`globalThis`・`Reflect` などへの参照・`process` の許可外のメンバーや別名・動的な `import()`・計算されたアクセス〈`a[b]`〉〉、束ねた後は esbuild の metafile で、束ねに入ったファイルが一時ディレクトリの `src/`・`node_modules/` の外に無いこと〈realpath〉を確かめてから書く。書いた dist の sha256〈と PRP・束ねた時刻・雛形の版〉を**作業場の外**の `<データディレクトリ>/plugin-bundles/<PRP>.json`〈700・600。データディレクトリは `--data-dir`→`CONTROL_DATA_DIR`→`~/.local/share/comegin-control`。エージェントは読み書きできない〉に記録する（2026-12-25）。記録には `server/src` の各ファイルの sha256 も入る。原稿が import できる組み込みは `util`・`buffer`・`events`・`string_decoder`・`crypto`・`assert`・`timers`・`timers/promises` だけ〈`fs`・`os`・`path` などは不可〉。構文木の検査は毎回、囮の原稿で決まった件数の違反が出ることも確かめ、出なければ終了コード 3 で止まる。束ねた出力に文字列リテラルでない `import()` があっても止める（2026-12-25。最終レビュー）。**機械の検査には抜け道がありうるので、Plugin の zip を載せた記事を公開する前に、人が Strapi に上げた zip を開き、中の `server/src` と `skills/` を読む**〈作業場ではなく配るもの。`campaign-asset-upload` の結果の文にも出る〉。エージェントと監視アプリは npm も esbuild も実行しない）→ `article-cover`（アイキャッチ。一式に `cover.png` があれば作らない）→ `campaign-video-render`（動画の書き出し。動画の無い一式では何もしない）→ `campaign-asset-upload`（zip・PDF・動画を Strapi に上げて記事に結ぶ。`dist/server.mjs` が無ければ「束ね待ち」として**その zip だけ**を次回に回し〈失敗にしない。ほかの配布物・cover・動画は進める。完了の印は付けない〉、上の束ねのコマンドを実行記録の summary に出す。`dist/server.mjs` があっても、束ねの記録が無い・sha256 が一致しないときは「束ね直しが要る」として同じ扱いにする〈エージェントが束ねを経ずに書いた dist を配らない〉。束ねた後に、監視アプリのジョブの画面から `campaign-asset-upload` を「手動で起動」する。待てば翌日の 06:00 にも動く）→ 改善ループの画面で OK → Strapi で公開 →「実行した」→ 配信。**メールはこの一式に含めない**: 公開した記事を紹介する `email_campaign` の E-13 が承認された後に、`cycle-campaign` → OK → `campaign-send`（送信）の順で別に進める。人の手順とやり直し方は `docs/runbooks/03-manual-improvement-cycle.md`。**急ぐときは、日中に同じ順で 1 本ずつ「手動で起動」してよい**（前のジョブが終わったのを実行記録で見てから次を押す）。`cycle-campaign`・`campaign-send` だけは「定期実行は 0〜8 時に起動する」（この節の冒頭）の対象外で、いつも日中に人が起動する（Mautic が 0 時〜7 時 50 分に止まるため）。**動画が夜に自動で書き出されるのは `CONTROL_VIDEO_RENDER_DOCKER=true` のときだけ**（本番の値は未確認。`setup/manual-steps.md` の 7.13）。それ以外では `campaign-video-render` が `skipped` でコマンドを出すので、人が端末で書き出してから `campaign-asset-upload` を起動する
- **キャンペーンの公開から実際に届くまで（2026-12-24）**: `campaign-send` が Mautic のメールとキャンペーンを公開した後、メールを送るのは `mautic-cron` の定期処理（公式イメージの `/templates/mautic_cron`）が動いたときである。間隔は次のとおり: `mautic:segments:update` は毎時 0・15・30・45 分、`mautic:campaigns:update` は 5・20・35・50 分、`mautic:campaigns:trigger` は 10・25・40・55 分。公開したキャンペーンは、`campaigns:update` がセグメントのコンタクトを取り込んでから、`trigger` が送る。そのため、公開から送信までは、おおむね 20 分以内。直前にセグメントに入った人は、`segments:update` を待つ分だけさらに遅れる。送信の時間帯は 8:00〜23:00 なので、夜間の停止（mautic-cron が 0 時〜7 時 50 分に 0 台）は通常は遅れに入らない。出典は、本番の派生イメージ（`comegin/prod/mautic` の 7.2.0-3・7.2.0-4。どちらも同じ）の `/templates/mautic_cron`。2026-12-25 に確かめた（派生イメージ `cloud/images/mautic/Dockerfile` の 4 が書き換えるのは `mautic:webhooks:process` の毎分の行だけ）。確かめ方: `docker run --rm --pull=never --network none --entrypoint cat <イメージ> /templates/mautic_cron`。イメージを更新したら確かめ直す。
- **03:00〜03:30 を空けてある。** RDS の保守の窓（`cloud/stacks/data.yaml` の `DbMaintenanceWindow`。日曜 18:00 UTC＝**月曜 03:00 JST**）と重ねない。日次バックアップ（02:00〜02:30 JST）は書き込みを止めないので重なってもよいが、書き込みを急がないジョブはその後に置いた（`cycle-support-article`〈02:15〉はバックアップと重なる）
- 順序は以前と同じ（月曜の計測 → 週次の観測 → 日次の観測 → 提案 → 起票・突き合わせ）。`after` は「当日（JST の 0 時から）`success`」なので、0 時より後に並べれば崩れない。`monthly-analysis` は以前は `daily-i13-file` と同時刻（08:00）で起票が翌日に回っていたが、i13 の前に置いたので当日に PR になる
- 観測の取得範囲は「3 日前まで」「直近 24 時間」の相対指定なので、起動を早めても範囲は変わらない
- **定期実行の定義に無い常駐の処理は、昼も動く**: 監視アプリのハートビート（内部タイマーで 5 分ごとに CloudWatch へ 1 点。止めるとアラーム `comegin-prod-onprem-heartbeat` が鳴る）と、写しの再送（起動時・10 分ごと・各実行の終わり。未送が無ければ何もしない）。どちらも改善の処理ではなく、生存の確認と記録の保全。`heartbeat.yaml` は無効のまま。昼に人が手で起こした実行は、その場で動く（時刻の制限は定期実行だけ）
- 本番の n8n のスケジュールも同じ方針（`weekly-inquiry-inventory` は月曜 07:00、I-11・I-12 の掃除は毎日 03:00・03:05〈月曜は RDS の保守の窓と重なりうるが、保守が入る週はまれで、失敗しても翌日の掃除で取り戻せる。重複排除の行の保持は 7 日〉。5 分ごとのハートビートは例外）。`middleware/n8n/workflows/README.md`

### 定期実行に載せていないエージェント

| エージェント | 理由 |
|---|---|
| `knowledge-scout` | 定期実行は `loop-market-research`（月・木。上の表）。それ以外に、競合ドメインを指定して調べるとき（1 回 5 件まで）は管理者の指示で起動する。費用が発生する。**手で起動するときは、プロンプトに月の残りの枠以下の上限を書く**: 定期実行の分（市場調査は上限 900 × 月曜と木曜の数 ＋ ランク追跡 約 1,100）は、8 回の月で約 8,300、9 回の月で約 9,200。月 10,000 クレジット（10 USD）までの残りは、それぞれ約 1,700・約 800 で、その月にすでに手で起動した分を差し引く。**無効にした `weekly-keyword-research`（1,200）・`monthly-market-research`（1,650）を手で起動すると、9 回の月は 1 本で 10,000 を超えうる**（2026-12-29） |
| `quality-checker` | 検査の対象と項目をプロンプトで指定する（指定が無ければ項目 1・4・7〈Lighthouse のしきい値・構造化データ・記事のカテゴリの付け忘れ `QC-article-no-category`〉だけ。7 は 2026-12-27 に追加）。公開前の下書きの確認は管理者の指示で起動する。**項目 6（WCAG の機械検査）だけは `weekly-observe-a11y` で定期実行する** |
| `lead-ops` | 本番の Mautic への書き込み。トスアップ対象の期間をプロンプトで固定してから、管理者の指示で起動する |

TA-03 の 3.3 の「週次 AB テスト」と「週次 問い合わせの棚卸し」は、担当するエージェントが 14 本の中に無い（前者）か、エージェントを使わず本番の n8n が行う（後者）ため、ここには無い。

## MCP の登録表（`mcp-registry.yaml`）

同じ MCP サーバを開発環境用と本番用に 2 回登録する（ADR-15・ADR-16）。

| 名前 | 種別 | 上限・用途 |
|---|---|---|
| `chatwoot` / `chatwoot-prod` | 自作 stdio（`backend/chatwoot-mcp/dist/index.js`） | `read_write`（登録表の `env_vars` で固定）。`conversation-triage` だけが使う |
| `mautic` / `mautic-prod` | 自作 stdio（`backend/mautic-mcp/dist/index.js`） | `read_write`（`env_vars` で固定。`TRANSPORT: stdio` も `env_vars`）。`lead-ops` と `campaign-planner` が使う（`campaign-planner` は `emails`・`campaigns` を未公開で作るだけ。control-plane の PreToolUse フックが入力の中身まで見る。`distributable-builder` には渡さない） |
| `mautic-prod-ro` | 同上 | `read_only`（`env_vars` で固定）。`analytics-reporter` だけが使う。**参照専用ロールの別の API 認証情報**を使う |
| `strapi-mcp` / `strapi-prod` | Strapi 組み込み（HTTP `/mcp`）。開発は `127.0.0.1:1337`、本番は**オンプレの本番の Strapi**（`127.0.0.1:1338`。ADR-21、`onprem/strapi`） | 本番は Admin トークンで**下書きまで**（公開・非公開化・削除の権限を与えない） |
| `n8n` / `n8n-prod` | n8n 組み込み（HTTP `/mcp-server/http`）。開発は `127.0.0.1:5678`、本番は**オンプレの本番の n8n のエディターの口**（`127.0.0.1:5679`。ADR-21、`onprem/n8n`） | 本番は作成と更新まで。どのエージェントにも割り当てていない |
| `openseo` | ローカル HTTP | `ACCESS_LEVEL` が無い。許可リストはエージェント定義の `tools`。GA4 も読む（`analytics-reporter` だけ。`get_google_analytics_*` のうち 5 本。OpenSEO に接続するのは本番の GA4 プロパティだけ。ADR-25） |
| `posthog-prod` | HTTP（`https://mcp.posthog.com/mcp?readonly=true&mode=tools&tools=…`） | 読み取り専用。`analytics-reporter` と `ops-watcher` だけが使う。個別ツールの許可リスト（`execute-sql`、`query-error-tracking-*`）。**`mode=tools` が必須**（無いと Claude Code には `exec` 1 本の CLI モードが返り、許可リストのツールが存在しなくなる。2026-11-04 の観測が全件 `permission_denied` になった原因）。個人 API キーも本番用のプロジェクトの読み取りだけで発行する |

- **stdio の登録には `env_vars`（秘密でない定数。`TRANSPORT` と `*_ACCESS_LEVEL`）を書く。** node の `--env-file-if-exists` は既にある環境変数を上書きしないので、env ファイルに別の値が書かれていても登録表の値が勝つ（`ACCESS_LEVEL` を env ファイルで広げられない）。キー名に secret・token・password・api_key などを含む値は登録表に書けない（control-plane が拒否する）
- **MCP の名前に `__` を含めない**（ツールの完全名 `mcp__<name>__<tool>` の区切りと衝突する）
- stdio の `args` の相対パスは `CONTROL_MAIN_CHECKOUT` から解決される。**使う前に `backend/chatwoot-mcp` と `backend/mautic-mcp` で、それぞれ `pnpm install && pnpm build` しておく**（`dist/index.js` を起動する。2 つは別のプロジェクト。main が更新されたらビルドし直す。手順は `onprem/README.md` の「MCP サーバの dist をビルドする」）
- **ツールの許可リストはエージェント定義の `tools`**（完全名）。監視アプリは、そのエージェントの `tools` に出てくる `mcp__<name>__` の登録だけを組み立てて渡す

### env ファイル（リポジトリには置かない）

env ファイルの実体は `~/.config/comegin/mcp/` に置く。エージェントはここを読めない。**ここに載せる変数名は、各プロジェクトの `.env.example` と一致させる。**

| ファイル | 変数 |
|---|---|
| `chatwoot-dev.env` / `chatwoot-prod.env` | `CHATWOOT_BASE_URL` `CHATWOOT_ACCOUNT_ID` `CHATWOOT_API_ACCESS_TOKEN`（`CHATWOOT_ACCESS_LEVEL` と `TRANSPORT` は登録表の `env_vars`）。トークンは `conversation-triage` 専用のエージェントユーザーのもの |
| `mautic-dev.env` / `mautic-prod.env` / `mautic-prod-ro.env` | `MAUTIC_BASE_URL` `MAUTIC_CLIENT_ID` `MAUTIC_CLIENT_SECRET`（`MAUTIC_ACCESS_LEVEL` と `TRANSPORT=stdio` は登録表の `env_vars`）。`mautic-prod-ro` は参照専用ロールの認証情報 |
| `strapi-dev.env` / `strapi-prod.env` | `STRAPI_DEV_TOKEN` / `STRAPI_PROD_TOKEN`（Admin トークン。`strapi-prod` はオンプレの本番の Strapi〈`onprem/strapi`〉の管理画面で発行する） |
| `n8n-dev.env` / `n8n-prod.env` | `N8N_DEV_TOKEN` / `N8N_PROD_TOKEN`（`n8n-prod` はオンプレの本番の n8n〈`onprem/n8n`〉の設定画面で発行する） |
| `posthog-prod.env` | `POSTHOG_PROD_API_KEY`（「MCP Server」プリセットで、本番用のプロジェクトの読み取りだけに絞る）と `POSTHOG_PROD_PROJECT_ID`（`x-posthog-project-id` で本番用のプロジェクトに固定する） |

## 未確認（TODO）

- **`strapi-prod` の `keyword` / `content-plan` のツール名**（`create_keyword`、`list_content-plan` など）は、Strapi の MCP の命名規則（singularName）からの推定。開発環境の `strapi-mcp` の `tools/list` で確かめる（L3-1）。`.claude/agents/` の該当 3 本の frontmatter にも同じ TODO のコメントがある
- n8n（`/mcp-server/http`）の URL とヘッダーは、設計書とソースの読みで書いた。実際の接続は未確認（Umami の登録は ADR-25 で廃止した）
- OpenSEO の GA4 のツール（`get_google_analytics_*`）は上流のソース（`middleware/open-seo-main/src/server/mcp/tools/google-analytics-tools.ts`）の読みで書いた。本番のプロパティを接続した後に `tools/list` と実際の応答で確かめる

## 新しい定期実行を足すとき

1. `schedules/<job-id>.yaml` を作る（`enabled: false`、`kind: agent` なら `prompt` に**取得の範囲を固定**）
2. 使うエージェントの `tools` に無い MCP が要るなら、`.claude/agents/<name>.md` と `mcp-registry.yaml` も変える（広げる変更は承認の対象）
3. PR を作る。レビューで承認されて `main` に入り、`CONTROL_MAIN_CHECKOUT` が更新されてから効く
4. 有効にするのは別の PR（`enabled: true`）
