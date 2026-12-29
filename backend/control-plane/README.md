# control-plane

監視アプリ（`frontend/next-js`）が取り込む管制ライブラリ。E-15（実行記録）・スケジューラ・Claude Agent SDK の起動・I-13 の起票・S3 への写し・ハートビート・誤った書き込みの突き合わせ・沈黙の検出を持つ。

設計の出典: `docs/RequirementDefinition/TA/07-onprem-control-plane.md`（3 節・6.2・9 節）、`docs/DetailedDesign/01`（3〜9 節）・`06`（1・2・5 節）・`07`（3・4・6・7 節）、`AA/05-application-decisions.md` の ADR-17・ADR-18。

境界の型は `src/contract.ts`（リードが所有。変更はリードに依頼する）。監視アプリは `createControlPlane()` と型だけを使い、環境変数を直接読まない。

## 使い方

```ts
import { createControlPlane } from "control-plane";

const plane = createControlPlane(); // 環境変数を zod で検証する。不正なら変数名と理由だけ stderr に出して ConfigError
await plane.start();                // CONTROL_SCHEDULER_ENABLED=false ならハートビートと写しの再送だけ
await plane.runNow({ target: { kind: "agent", agent: "seo-auditor", prompt: "..." } });
```

```bash
pnpm install
pnpm typecheck
pnpm build     # tsc → dist/（next-js は dist を読む）
```

`frontend/next-js` の `pnpm typecheck` は control-plane の `dist`（型の宣言）に依る。control-plane を変えたら、先にここで `pnpm build` してから next-js の `pnpm typecheck` を行う（古い `dist` のままだと、足した型や関数が見えずに失敗する）。

Node 24 の `node:sqlite` を使う（`ExperimentalWarning` が出る）。ログは stderr だけ。行頭は `<ULID> <LEVEL> <連携点> <本文>`。

## 構成

```
src/index.ts          createControlPlane / loadControlPlaneConfig / ConfigError / ControlPlaneInputError
src/config.ts         zod。中核は必須、機能ごとのグループは「全部未設定 = 無効 / 一部だけ = 起動時に例外」
src/engine.ts         1 回の起動 = E-15 の 1 件。見送り判定 → 相関 ID の発行 → running を先に書く → 実行 → 確定
src/scheduler.ts      croner（Asia/Tokyo）。ジョブ定義は 1 時間ごとに再読み込み
src/runner/           agent.ts（SDK 起動）・hooks.ts（PreToolUse）・mcp.ts（登録表 → mcpServers）・output.ts
src/builtin/          i13-file・miswrite-check・silence-check・simple（heartbeat・runlog-flush）・backup・lighthouse・a11y・published-article-check・article-cover・campaign-asset-upload・campaign-video-render・cycle（cycle-open・cycle-close）・cycle-collect
src/cycle/            改善ループの周の部品（calendar・loop-line・support・service・proposals・previews・confirm・reflection・commands・git・cycle-doc・checklists・urls）。ADR-31
src/integrations/     http.ts（失敗分類 + 再試行）・github.ts・chatwoot.ts・aws.ts・runlog.ts・strapi.ts・mautic.ts・openai-image.ts・gemini-music.ts
src/definitions/      schedules.ts・registry.ts・agent-def.ts・proposal.ts（E-13 の zod）
src/store/            SQLite（runs・leases・kv・miswrite_candidates・周と項目〈cycles.ts〉）。マイグレーションは PRAGMA user_version
src/constants/        failure.ts（9 値と判定順）・retry.ts・timeouts.ts・paths.ts・audit-sources.ts
```

`docs`・`ops` のパスはリポジトリ直下にある。断片は `src/constants/paths.ts` にまとめてあり、読み先は次のとおり。

| 読むもの | 読み先 | 理由 |
|---|---|---|
| エージェント定義 `.claude/agents/<name>.md`、`ops/schedules/*.yaml`、`ops/mcp-registry.yaml` | `CONTROL_MAIN_CHECKOUT` | 承認済み main だけが実行に効く（ADR-18） |
| 起票の対象 `docs/proposals/*.md`（draft）、`docs/audits/<source>/` | `CONTROL_WORKTREE` | 未コミットの成果物を読む |
| 突き合わせ (a) の承認済み提案 | `CONTROL_MAIN_CHECKOUT` | 作業ツリーの未承認の書き換えで「対応あり」にされないため |
| 監視アプリに出す観測（`listRunObservations`。`docs/audits/<source>/<audit_id>.md` の frontmatter だけ） | `CONTROL_WORKTREE` → `CONTROL_MAIN_CHECKOUT`（同じ `audit_id` は作業ツリーを優先） | エージェントが書いた未コミットの観測も、コミット済みの観測も出す |
| 監視アプリに出す Agent（`listAgents`・`getAgent`）と、その接続先の `access_level` | `CONTROL_MAIN_CHECKOUT` | 定義と同じく承認済み main だけ（ADR-18） |

### 監視アプリに説明を出すための読み込み（2026-11-06。設計は `docs/superpowers/specs/2026-11-06-job-agent-info-design.md`）

- `listJobs()` の定義に `prompt`（kind=agent のときの指示）と、`ops/schedules/*.yaml` の任意の欄 `overview`・`stage`・`io` を含める（書かれていなければ null）
- `listRunObservations(runIds)`: 実行ごとに、**書いた観測**（`fetch.correlation_id` が `runId` と一致）と**対象にした観測**（`targetIds` にあって書いた観測でないもの）を返す。`targetIds` はエージェントが自分で書く値で当てにならない（2026-11-06 の `daily-observe-ops` は観測を書いたのに `[]`）ので、「書いた」は `correlation_id` で決める。観測の ID の形（`AUD-YYYY-MMDD-<source>-NNNN`）に合わない値はファイルを開かない。キャッシュは持たず、呼ぶたびに読むが、読むのは実行の開始日（JST）とその翌日・`targetIds` の観測の日付のファイルだけ（`src/definitions/audits.ts` の `auditDatesForRuns`）。`fetch.note` はメールアドレスと電話番号の形を伏せ字にしてから返す（`pii.ts` の `redactPii`）。frontmatter が壊れた観測・読めない（`EACCES` など）観測は `outcome: null` として返し、画面ごと落とさない
- `listAgents()`・`getAgent(name)`: 定義と、それを使うジョブの id、ツールを接続先ごとにまとめたもの。ツールの「参照／書き込み」は**表示のための目安**で、権限の判定には使わない（`src/definitions/agent-catalog.ts` の `classifyTool`。登録表で `read_only` の接続先はすべて参照、それ以外は製品名の接頭辞を外した名前の先頭の動詞で分ける）。登録表が壊れていても画面は出す（`access_level` を出さないだけ）

## 環境変数（`.env.example` が正本）

| グループ | 変数 | 未設定のとき |
|---|---|---|
| 中核（必須） | `CONTROL_DATA_DIR`（既定 `~/.local/share/comegin-control`）・`CONTROL_MAIN_CHECKOUT`・`CONTROL_WORKTREE`・`CONTROL_SCHEDULER_ENABLED`（既定 `false`）・`CONTROL_AGENT_HOME`（任意） | 起動時に例外 |
| 改善ループの周 | `CONTROL_CYCLE_ANCHOR`（任意。JST の月曜の日付 `YYYY-MM-DD`。ID は `C-<始まりの日付>`。**2027-01-11〈`LOOP_SWITCH_DAY`〉からは、月曜始まりの 3 日と木曜始まりの 4 日で、起点は計算に使わない**が、無ければ下のとおり `skipped`。それより前は起点から 14 日ごと。`src/cycle/calendar.ts`。ADR-41） | 未設定なら、定義に `cycle_days` があるジョブは定期実行で `skipped`（理由に変数名だけ。手動の起動は見ない）。`cycle-open`・`cycle-collect`・`cycle-close` も `skipped`。形が違う・月曜でないときは起動時に例外 |
| 作業場の合わせ | `CONTROL_WORKTREE_SYNC`（任意。既定 `true`） | `cycle-open` が周の始まりに作業場を origin/main に合わせる。変更がエージェントの書く場所（`docs/audits/`・`docs/proposals/`・`docs/cycles/`）の未追跡のファイルだけなら、`fetch origin` の後、origin/main に同じパスがある未追跡のファイルを消して `checkout --detach origin/main`。`docs/proposals/PRP-*.md`（E-13 の写し）は中身が違っても消す（i13-file は `diff_ref: null` の本文を PR にコミットし、作業場の写しにだけ `PR #n` を書き戻すため、マージ後も中身が必ず違う。main の版が正本。PR 番号は `i13-file` が起票の時点で `cycle_items` にも残しているので、消しても `cycle-collect` はマージを確かめられる）。それ以外（`docs/audits/`・`docs/cycles/`）は同じ中身（`git hash-object` と `git rev-parse origin/main:<path>` が一致）のときだけ消し、違うものが 1 つでもあれば合わせない（件数だけを要約に出す）。origin/main に無いパスは残す。追跡済みの変更・それ以外の場所の変更があれば合わせない（人のコミット待ち）。git はシェルを通さず、env は `PATH`・`HOME`・`GIT_TERMINAL_PROMPT=0` だけ、`-c core.hooksPath=/dev/null` 付き、停止要求で止める（`src/cycle/git.ts`）。`false` なら合わせない |
| エージェント | `ANTHROPIC_API_KEY` | エージェントの起動は `skipped`（理由に変数名だけ） |
| 公開サイトの URL | `SITE_URL`（`distributable-builder`・`campaign-planner`・`published-article-check` では**必須**。`lighthouse`・`a11y` も、無いと `astro build` が意図して停止する） | 設定されていれば、main のチェックアウトで動かす `pnpm lh` の子プロセスに渡し、**エージェントのプロンプトの末尾に `SITE_URL: <URL>` の行を足す**（末尾の `/` は除く。メールのリンクと `plugin.json` の `homepage` に使う）。`distributable-builder` と `campaign-planner` は、この行が無いと何も作らずに止まる（URL を推測しない）。`published-article-check` は `SITE_URL` が無ければ `skipped`。`cycle-collect` は、メールのリンク先の組み立てと配信後の確認が `SITE_URL` を使い、無ければその項目だけを理由つきで飛ばす |
| I-13 | `GITHUB_TOKEN`・`GITHUB_REPOSITORY`・`I13_ISSUE_NUMBER`・`I13_REVIEWER`（`GITHUB_BASE_BRANCH` は既定 `main`） | 全部空なら `i13-file` は `skipped`。一部だけなら起動時に例外 |
| AWS | `AWS_REGION`・`RUNLOG_BUCKET`（`AWS_PROFILE`・`HEARTBEAT_NAMESPACE` は任意） | 全部空なら写しとハートビートは無効 |
| 音声 BI の添付（2026-12-10） | `VOICE_ATTACHMENT_BUCKET`（`cloud/stacks/voice-attachments.yaml` の出力）。`AWS_REGION`・`AWS_PROFILE` を共用。`VOICE_ATTACHMENT_PREFIX`（既定 `attachments/`）は任意 | 空なら `createVoiceAttachmentUpload` などは `ControlPlaneInputError`（画面は「置き場が無い」と出す）。`src/voice-attachments/` が PUT・GET の署名付き URL を作る（中身は読まない。キーは `attachments/<ルーム名>/<UUID><拡張子>` で、ファイル名は入れない）。種類と上限の表は画面・エージェントと同じ（`rules.ts`） |
| 突き合わせ | `MISWRITE_CHATWOOT_BASE_URL`・`..._ACCOUNT_ID`・`..._API_TOKEN`・`MISWRITE_AGENT_USER_ID` | 全部空なら `miswrite-check` は `skipped` |
| n8n の書き出し | `CONTROL_N8N_EXPORT_URL`・`CONTROL_N8N_EXPORT_API_KEY`（＋ I-13 の GitHub の 4 変数） | どれかが未設定なら `n8n-export` は `skipped`（片方だけの設定でも例外にしない。理由に変数名だけ） |
| Strapi | `CONTROL_STRAPI_URL`・`CONTROL_STRAPI_READ_TOKEN`（グループ。`CONTROL_STRAPI_WRITE_TOKEN` は任意で、アイキャッチの設定・配布ファイルのアップロードだけに使う） | 2 つとも空なら `published-article-check` は `skipped`（`SITE_URL` も要る）。片方だけなら起動時に例外。書き込みトークンだけの設定も例外。トークンはエージェントに渡らない |
| アイキャッチ画像 | `OPENAI_API_KEY`（グループではなく単独）・`CONTROL_OPENAI_IMAGE_MODEL`（任意。既定 `gpt-image-2.5-sunburst`。**画面〈監視アプリの「実行モデル」〉で選んでいないときの初期値**。下の「実行モデルの選択」）・`CONTROL_OPENAI_IMAGE_SIZE`（任意。既定 `1536x1024`。`幅x高さ`）・`CONTROL_COVER_MAX_PER_RUN`（任意。既定 3。1〜10）。既定は 2026-11-09 に OpenAI の公式ドキュメントで確認 | `OPENAI_API_KEY` が空・Strapi の URL と読み取りトークンが無い・`CONTROL_STRAPI_WRITE_TOKEN` が無い・`ops/prompts/article-cover.md` が main のチェックアウトに無いときは `article-cover` は `skipped`（生成の費用を出す前に見送る）。サイズの形が違う・枚数が 1〜10 でないときは起動時に例外。キーはエージェントに渡らない。書き込みトークンに記事の更新の権限が無い（403）ときは、アップロードまでにして `cover-pending:<documentId>:<fileId>` を `targetIds` に残す。画質は `high` に固定（1 枚あたりの費用の上限。2026-11-17 に medium から上げた）。生成・アップロードの失敗が記事ごとに連続 3 回に達した記事は対象から外す（summary に件数を出す。戻すには E-15 の kv のキー `article-cover:failures:<documentId>` を消す）。アップロードが認証・権限で失敗したら、その実行の以降の生成を打ち切って `failure` にする |
| キャンペーンの動画（2026-12-25） | `GEMINI_API_KEY`（単独。BGM の生成〈Gemini API の Lyria。interactions API・v1beta〉だけに使う）・`CONTROL_MUSIC_MODEL`（任意。既定 `lyria-4`。英小文字・数字・`.`・`-`。監視アプリの「実行モデル」で選んだ値が優先する〈2026-12-27〉）・`CONTROL_VIDEO_RENDER_DOCKER`（任意。既定 `false`。`true` のときだけ、このプロセスから docker で書き出す）・`CONTROL_VIDEO_RENDER_IMAGE`（任意。既定 `comegin-video-render:0.10.59`。hyperframes の `render --docker` が作る `hyperframes-renderer:<版>` の上に `onprem/video-render/Dockerfile` で作る派生。root 以外の uid〈`--user`〉で書き出すため）・`CONTROL_VIDEO_MAX_BITRATE`（任意。既定 `4M`。数字と `k` か `M`） | `GEMINI_API_KEY` が空なら、`video/bgm.prompt.md` があり `video/assets/bgm.mp3` が無い一式は、BGM も書き出しも見送る（BGM の要らない一式は書き出す）。キーが `AIza` で始まらないときは起動時に WARN だけ（値は出さない）。`CONTROL_VIDEO_RENDER_DOCKER` が `true` でない・docker を使えない・イメージが無いときは、書き出さずに人が端末で実行するコマンド（絶対パス入り）を summary に出して `skipped`。形が違う（`true`/`false` 以外・イメージ名・ビットレート・モデル名）ときは起動時に例外。キーはエージェントにも docker にも渡らない。**docker を使える利用者は docker グループ＝ root 相当になる**ので、有効にするのは人の判断 |
| 配信 | `CONTROL_DEPLOY_BUCKET`・`CONTROL_DEPLOY_DISTRIBUTION_ID`・`CONTROL_DEPLOY_AWS_PROFILE`（グループ） | 全部空なら deploy の項目に配信のコマンドを出さない。一部だけなら起動時に例外。control-plane は配信を実行せず、`cloud/README.md` の 4.14 と同じ 4 本のコマンド（`src/cycle/commands.ts`）を出すだけ。配る dist は main のチェックアウトの `dist/` ではなく、ビルドの成功後に `<CONTROL_DATA_DIR>/deploy/<sha 12 桁>-<記事の一覧のハッシュ 12 桁>/dist` へ写したもの（配信の対象になりうる deploy の項目の写しは残し、それ以外は合わせて新しい順に 3 件まで）。main のチェックアウトで build する builtin（lighthouse・a11y・published-article-check）は、リース `checkout-build` で同時に動かさない |
| Mautic の読み取り | `CONTROL_MAUTIC_URL`・`CONTROL_MAUTIC_CLIENT_ID`・`CONTROL_MAUTIC_CLIENT_SECRET`（グループ。参照専用ロールの API 認証情報。OAuth2 client_credentials） | 全部空なら `cycle-collect` は campaign の項目の中身を埋めず、確かめもしない（項目ごとに理由を出し、ジョブは止めない）。一部だけなら起動時に例外。トークンはプロセス内でキャッシュし期限の 60 秒前に取り直す。401 なら 1 回だけ取り直して再試行。セグメントの件数は統計の表 `lead_lists_leads` の件数だけを読む（個々のコンタクトは読まない）。認証情報はエージェントに渡らない |
| Mautic の送信（2026-12-24。ADR-36） | `CONTROL_MAUTIC_PUBLISH_CLIENT_ID`・`CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET`（2 つで 1 組。URL は `CONTROL_MAUTIC_URL` を共用し、組を設定したら `CONTROL_MAUTIC_URL` は必須）・`CONTROL_CAMPAIGN_SEND_READY`（`yes` のときだけ送る。送信の前提〈バウンスと苦情の処理 `ses-feedback`・SES のメールの種類 `MARKETING`・クリックの追跡〉がそろったときだけ、本番では `next-js-prod` が `yes` を書く。人は書かない）・`CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID`（送信先のセグメント `email-optin` の ID。正の整数。本番では `next-js-prod` が setup の状態から写す）・`CONTROL_CAMPAIGN_SEND_HOURS`（任意。既定 `8-23`＝8:00〜23:00（23 時台は送らない）。JST の時で、開始以上・終了未満。`0 ≤ 開始 < 終了 ≤ 24`。結合テストが `0-24` にするためだけに置く） | **送信の資格情報は上流の権限が管理者になる**（Mautic のロールで絞れない）ので、使うのは builtin `campaign-send` だけで、`src/integrations/mautic-publish.ts` の許可リストの API（メール・キャンペーン・セグメントの 1 件の読み取り、セグメントの件数、メールとキャンペーンの `{"isPublished": true}` だけの PATCH）に限る。参照用の `CONTROL_MAUTIC_CLIENT_*` とは別に発行する。組の片方だけ・形が違う（ID が正の整数でない・時間帯が範囲の外）ときは起動時に例外。組が無い・`CONTROL_CAMPAIGN_SEND_READY` が `yes` でない・参照用の組・セグメントの ID・`SITE_URL` が無いときは、`campaign-send` は `skipped`（理由に変数名だけ）。秘密値はエージェントに渡らない |
| 設定の状況 | `CONTROL_SETUP_STATUS_ENABLED`（既定 `false`）。`true` のときだけ、`CONTROL_STATUS_AWS_CREDENTIALS_FILE`（絶対パス）・`CONTROL_STATUS_GITHUB_TOKEN_FILE`（絶対パス）・`CONTROL_STATUS_ALERT_TOPIC_ARN`（`arn:aws:sns:` で始まる）・`CONTROL_STATUS_WORKTREE`（絶対パス。設定の確認の子プロセスに `SETUP_WORKTREE` として渡す作業ツリー。追跡しないファイルのある開発のリポジトリで、エージェント専用の作業場 `CONTROL_WORKTREE` とは別）と、既存の `AWS_REGION`・`SITE_URL` が必須。`CONTROL_STATUS_AWS_PROFILE`（既定 `default`）・`CONTROL_STATUS_LINK_BASE`（既定 `http://127.0.0.1:3200`）・`GITHUB_REPOSITORY`（無ければ `ComeGin/systematization-of-the-business-foundation`）は任意 | `false`（本番の監視アプリだけで有効にする）なら `getSetupStatus()` は `enabled=false`。`true` で必須が欠けている・形が違う（`true`/`false` 以外・相対パス・`arn:aws:sns:` で始まらない・URL でない）ときは**例外にしない**（他の機能は動かす。spec 7）。`status` を `null`、`statusConfigError` に変数名と理由だけ（値は入れない）を入れ、`getSetupStatus()` は `enabled=false` でその理由を `reason` に出す（ログにも WARN で出す）。`AWS_REGION` を使うため、既存の AWS グループの規則で `RUNLOG_BUCKET` も必須になる |

秘密値（`GITHUB_TOKEN`・AWS・`MISWRITE_*`・`CONTROL_N8N_EXPORT_API_KEY`・`CONTROL_STRAPI_READ_TOKEN`・`CONTROL_STRAPI_WRITE_TOKEN`・`OPENAI_API_KEY`・`GEMINI_API_KEY`・`CONTROL_MAUTIC_CLIENT_SECRET`・`CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET`・`BETTER_AUTH_SECRET`）はエージェントの子プロセスに渡らない。設定の状況の資格情報・トークンは「ファイルの場所」だけを env に置き、値は確認のたびにそのファイルから読む。本番では `next-js-prod`（設定スクリプトの段階 `operate`）が、読み取り専用の主体（IAM ユーザー `comegin-prod-status-reader`。`~/.config/comegin/status-reader/aws-credentials`）と参照専用の GitHub のトークン（`~/.config/comegin/status-reader/github-token`。fine-grained PAT で、Contents と Pull requests を Read-only にするのは人。スクリプトは読めることと classic でないことまで確かめる）を確かめた後で、チェックアウトの `.env` に `CONTROL_SETUP_STATUS_ENABLED=true` と上の変数を書く（`CONTROL_STATUS_ALERT_TOPIC_ARN` はスタックの出力 `OpsAlertTopicArn`、`CONTROL_STATUS_LINK_BASE` は `BETTER_AUTH_URL` と同じ値）。有効にする手順は `onprem/README.md` の「設定の状況を有効にする」、主体は `cloud/README.md` の 4.5.3。

### 設定の状況の読み出し（`src/status`）

- `catalog.ts`: `loadCatalog(mainCheckout)` が `setup/status/steps.mjs`（手順の一覧の正本）を承認済み main のチェックアウトから `import()` して zod で検証する。`CATALOG_VERSION` が 1 でなければ `CatalogError`（値は出さない）。更新時刻を `?mtime=` に付けて、main が進んだときに古い版を掴まない。
- `docs.ts`: `readDocSection(mainCheckout, file, heading, allowedFiles)` が手順書の 1 節を返す。`file` はカタログの `docs` に現れるもの（`catalogDocFiles()`）だけ許し、`..`・絶対パス・チェックアウトの外を指すリンクは `null`。見出しの一致は `setup/status/verify-steps.mjs` と同じ（先頭一致。末尾が数字なら `4.1` は `4.10`・`4.1.1` に当たらない。コードブロックの中は見出しでない）。先頭一致が 2 つ以上あれば `null`。
- `drift.ts`: 設定スクリプトが確かめていないずれ（カタログの `probe: drift("<id>")`）。どれも読み取りだけで、根拠にトークンを入れない。
  - `site-redeploy`: 配信中の `build-info.json` の `commit` から `origin/main` までに `frontend/verdant-virgo` の変更があれば ●。毎回確かめる。
  - `n8n-workflows`: `origin/main` の本番に取り込むワークフローの JSON と本番の n8n を比べる。製品の API なので 1 時間に 1 回（間の回は前回の結果を引き継ぐ）。キー（`CONTROL_N8N_EXPORT_*`）が無ければ ◇。
  - `site-articles`（2026-11-11）: 本番の Strapi の公開済みの記事（`CONTROL_STRAPI_URL`・`CONTROL_STRAPI_READ_TOKEN`。書き込みのトークンは使わない）と、配信中の `build-info.json` の `articles` を slug で比べる。足りない（公開）・`updatedAt` が違う（更新）・余っている（取り下げ）を数え、**48 時間の猶予**（`ARTICLE_GRACE_MS`。ちょうど 48 時間は過ぎたもの）を過ぎたものがあれば ●。猶予中だけなら ✓ で根拠に「配信待ち N 件（猶予中。最も古いものの期限 <JST>）」。公開・更新は Strapi の `publishedAt`・`updatedAt` の新しいほうから、取り下げは最初に見つけた時刻（保存のずれの結果の `firstSeen` に slug ごとに残し、次の回に引き継ぐ）から数える。`articles` のキーが無い（この機能より前のビルド）・`build-info.json` が 404 なら ●、`articles: null`・Strapi に届かないなら ?、Strapi の読み取りの設定が無ければ ◇。根拠の slug は 5 件まで（超えたら「ほか N 件」）。製品の API なので `n8n-workflows` と同じく 1 時間に 1 回。

## 実行モデルの選択（2026-11-12）

監視アプリの「実行モデル」（`/models`）で選ぶ。選んだ値は E-15 の SQLite の `model_settings`（scope ごとに 1 行）に、変更は `model_setting_changes`（誰が・いつ・何から何へ）に残る。選ぶとすぐ次の実行から効く（起動し直しは要らない。実行中のものは変わらない）。

| 対象 | 決まり方（先にあるものが勝つ） |
|---|---|
| エージェント（Anthropic。`src/runner/agent.ts`） | Agent ごとの選択（`anthropic:agent:<名前>`）→ 全体の既定（`anthropic:default`）→ 定義の `model`（承認済み main の `.claude/agents`）→ Agent SDK の既定 |
| アイキャッチ画像（OpenAI。builtin `article-cover`） | 画面の選択（`openai:image`）→ `CONTROL_OPENAI_IMAGE_MODEL` → 既定 `gpt-image-2.5-sunburst` |
| キャンペーンの動画の BGM（Gemini API の Lyria。builtin `campaign-video-render`。2026-12-27） | 画面の選択（`gemini:music`）→ `CONTROL_MUSIC_MODEL` → 既定 `lyria-4`。1 回の実行の中の一式は、実行を始めたときに決めたモデルで作る。既に `video/assets/bgm.mp3` がある一式は作り直さない（モデルを変えて作り直すときは、その一式の `bgm.mp3` を消してから実行する） |
| 音声 BI のエージェント（LiveKit。2026-12-10） | 画面の選択（`livekit:live`・`livekit:backend`・`livekit:vision`）→ エージェントの環境変数（`GPT_LIVE_MODEL`・`BACKEND_MODEL`・`VISION_MODEL`）→ エージェントの既定（`gpt-live-1`・`gpt-5.6-luna`）。画面の選択は監視アプリがトークンの dispatch の metadata に入れ（`getLiveKitModelSelection`）、エージェントがセッションごとに当てる。一覧は OpenAI の models.list を `gpt-live`（声）と文章のモデル（裏の推論・画面の読み取り）に絞る |

- **画面の選択は、承認済み main の定義より優先する**（ユーザーの決定。ADR-18 の例外。変更の履歴で追えるようにする）。
- 選べるのは、各社の API の一覧にあるものだけ（`src/models/available.ts`。Anthropic の Models API `GET /v1/models`、OpenAI の `models.list` のうち `gpt-image`・`chatgpt-image`・`dall-e` で始まるもの、Gemini API の `GET v1beta/models` のうち `lyria-` で始まるもの〈`realtime` を含むものは除く。キーは `x-goog-api-key` のヘッダーで渡す〉）。Anthropic は SDK のエイリアス（`opus`・`sonnet`・`haiku`）も選べる。一覧はプロセス内で 10 分覚える。**一覧を読めないときは変えさせない**（打ち間違いのモデル名で、夜の定期実行がすべて失敗するのを防ぐ）。
- 実際に使ったモデルは E-15 の `model`（S3 の写しにも入る）。エージェントは SDK の `init` が返したモデル（エイリアスを解決した id）、`article-cover` は生成を試した回の画像のモデル、`campaign-video-render` は BGM の生成を試した回の音楽のモデル。

## E-15（実行記録）

- 置き場は `CONTROL_DATA_DIR/e15.sqlite`（作業ツリーの外）。書くのはこのライブラリだけで、エージェントには書かせない。
- 1 回の起動 = 1 件。相関 ID（ULID）は起動の直前に発行し、`running` の行を先に書いてからエージェントに渡す（プロンプトの `CORRELATION_ID: <ULID>` 行）。
- 残すのは要約・対象の ID・成否・起動の種類・費用だけ。ツールの結果は残さない。要約はメールアドレスと電話番号の形を `[redacted:...]` に伏せ、伏せたら `summaryRedacted=true`（氏名は形で検出できないため、エージェント定義の「人は ID で指す」規則に頼る）。
- 実行中の印は `leases` テーブル（リース時間 = `timeout_sec` + 60 秒。持ち主のプロセスが死んでいれば奪える）。前回が実行中なら起動を見送って `skipped` を記録する。起動時に、持ち主のいない `running` を `failure` に確定する。
- E-15 への書き込みが DB の例外（`database is locked` など）で失敗したとき: `running` の記録に失敗したら、取ったリースを返して起動を失敗にする（実行はしない）。結果の確定に失敗したら、stderr に `ERROR` を出してリースを返し、プロセスは落とさない（監視アプリと 1 プロセスのため）。その run は **次にプロセスを起動するまで `running` のまま残り**、起動時に `failure`（`timeout`）に確定する。
- 停止要求（`stop()`。`start()` の前に `runNow` で起動したものを含む）で打ち切った run は `failure`（`timeout`）に確定する。打ち切りの後に builtin が `success`・`partial` を返しても成功として残さない。
- **ハートビートは E-15 に記録しない**。5 分ごとで 1 日 288 件になり、エージェントの実行記録（見送り・失敗を見つけるための記録）が埋もれるため。止まったことは CloudWatch のアラームで知る。定義の `heartbeat` で起動した場合だけ記録される。
- `trigger` の `proposal` は、今は使っていない（定期実行は `schedule`、画面からは `manual`）。

## S3 への写し

`runs/YYYY/MM/DD/<ULID>.json`（日付は `startedAt` の日本時間）を、**単発の `PutObject`** に毎回 `IfNoneMatch: "*"` を付けて書く（バケットのポリシーが、`If-None-Match` の無い PutObject とマルチパートなどの作成系を拒否するため、`@aws-sdk/lib-storage` の `Upload` は使わない）。412 は「写し済み」として印だけ付ける。403 は `permission_denied`（ポリシーの拒否か資格情報の誤り）としてその回の送信を止める。1 件のスナップショットが 1 MiB を超えたら写さず、`invalid_response` の失敗として扱う（要約と ID だけなので通常は起きない）。未送は E-15 の `copied_at IS NULL` の行で、起動時・10 分ごと・各実行の終了時に古い順に再送する。写す内容は終了時に固めた `snapshot_json` で、再送でも変わらない。写しは正本ではない。

## バックアップ（2026-11-12。builtin `backup`・定義 `ops/schedules/nightly-backup.yaml`。毎朝 07:20）

オンプレのディスクにしか無いものを、E-15 の写しと同じバケット（`RUNLOG_BUCKET`。追記だけで、削除・上書きを拒む）に置く。**正本はオンプレのまま**で、ここに置くのはディスクを失ったときに戻すためのもの。

| 何を | S3 のキー | どう |
|---|---|---|
| A. E-15 の SQLite 丸ごと（実行の記録・改善の周と項目と承認・実行モデルの選択と履歴・kv） | `backups/e15/YYYY/MM/DD/e15-<HHmmss>-<ULID>.sqlite`（日本時間） | `VACUUM INTO` で一貫した 1 時点の写しに固めて（データディレクトリに一時ファイル。送ったら消す）、毎晩新しいキーに置く。512 MiB を超えたら `failure` |
| C. 作業場の観測（E-12。`<CONTROL_WORKTREE>/docs/audits/<source>/AUD-*.md`。コミットされない） | `audits/<source>/<audit_id>.md`（中身が変わった版は `audits/<source>/<audit_id>.<sha256 の先頭 12 桁>.md`） | 送った版の sha256 を kv の `backup:audit:<source>/<audit_id>` に覚え、同じ中身は送らない。1 回 500 件まで（残りは次の夜）。1 MiB を超えるものは写さない |
| D. 作業場の古い観測を作業場の外へ移す（2026-11-17。S3 には送らない） | （ローカル）`<CONTROL_DATA_DIR>/audits-archive/<source>/<audit_id>.md` | 下の「古い観測を作業場から外す」 |

- 結果: A が送れないと `failure`（周と承認の記録が守られていない）、C だけ・D だけの失敗は `partial`（次の夜に続きを送る・移す）。`targetIds` に A のキー
- ログイン用の `auth.sqlite` は置かない（セッションだけで、失っても Google でログインし直せば作られる）
- **保存期間は 30 日（1 か月。2026-11-12 のユーザーの決定）**。`backups/`・`audits/` は置いてから 30 日で S3 のライフサイクルが消す（`cloud/stacks/runlog-archive.yaml` の `BackupRetentionDays`）。スナップショットは毎晩新しく置くので、いつでも直近 30 日のどの日にも戻せる。**観測（E-12）は 1 件につき 1 回しか送らないので、30 日より古い観測は S3 から消え、オンプレ（作業場か、D で移した先）にしか残らない**（承知のうえ）。`runs/`（E-15 の写し）は未決定のままで消さない
- 監視アプリの主体は `PutObject` だけを持ち、読めない。**戻すのは人が管理者のプロファイルで行う**

### 古い観測を作業場から外す（D。2026-11-17）

エージェントの Glob は**更新の古い順に並べて 100 件で打ち切る**（Agent SDK 0.3.283。`rg --files --sort=modified`）。作業場の `docs/audits/` が 100 件を超えると、**新しい観測から先に見えなくなる**。2026-11-17 に 119 件になり、proposal-writer がその日の lighthouse の観測を読めず、前の日の `invalid_response` を「最新」として検査 8 で止まり続けた。エージェントの定義は日付で絞って Glob するように直した（`.claude/agents/proposal-writer.md` の手順 1、観測を書く 6 本の連番）。そのうえで、作業場に溜まる数そのものも抑える。

C の後、作業場の観測のうち**次をすべて満たすもの**を `<CONTROL_DATA_DIR>/audits-archive/<source>/` へ移す（同じファイルシステムなら rename、違えば写してから消す）。

| 条件 | 理由 |
|---|---|
| `audit_id` の日付が今日（JST）から **30 日**（`AUDIT_KEEP_DAYS`）より前 | proposal-writer が根拠にできる 14 日（起票前チェックの検査 3）と、改善の検証の期間（既定 30 日）を覆う |
| 同じ `source`・同じ `target_ref` の**最新ではない** | seo-auditor の前回比と、更新の少ない source（`serp`・`site_audit`・`market`）の最新を残す |
| 今の中身の sha256 が kv の `backup:audit:<source>/<audit_id>`（S3 に送った版）と同じ | 送っていない版を作業場から消さない。違えば次の夜に C が送ってから移す |
| main のチェックアウトに同じパスが無い | 追跡されているファイルを消すと git の変更になり、cycle-open の合わせが止まる |

- 移し先はデータディレクトリなので、**エージェントからは読めない**（`runner/hooks.ts`）。監視アプリの画面（実行の「書いた観測」「対象にした観測」）は、作業ツリー → main → 移した先の順で読む（`definitions/audits.ts`）
- 移し先に同じ ID のファイルがあるときは、中身が同じなら作業場の方を消し、違えば両方残して `WARN` を出す
- 移した観測を作業場に戻すときは、ファイルを `docs/audits/<source>/` へ手で移す（同じ名前のファイルが作業場にあれば上書きしない）

### 戻し方（ディスクを失った・SQLite が壊れたとき）

```bash
B=comegin-prod-runlog-archive-<アカウント ID>
# 1. いちばん新しいスナップショットを探す（日付のフォルダを新しい順に見る）
aws s3 ls "s3://$B/backups/e15/$(date +%Y/%m/%d)/"     # 無ければ前の日
# 2. 監視アプリを止めてから置き換える（動いたまま置き換えない）
sudo systemctl stop comegin-control
D=${CONTROL_DATA_DIR:-$HOME/.local/share/comegin-control}
mv "$D/e15.sqlite" "$D/e15.sqlite.broken-$(date +%Y%m%d%H%M)" 2>/dev/null   # 壊れたものは消さずに残す
rm -f "$D/e15.sqlite-wal" "$D/e15.sqlite-shm"
aws s3 cp "s3://$B/backups/e15/<YYYY/MM/DD>/<ファイル>.sqlite" "$D/e15.sqlite" && chmod 600 "$D/e15.sqlite"
sudo systemctl start comegin-control
# 3. 観測（E-12）を作業場に戻す（同じ名前のファイルが作業場にあれば上書きしない）
aws s3 sync "s3://$B/audits/" "<CONTROL_WORKTREE>/docs/audits/" --exclude "*.*.md"
```

- スナップショットの後（その日の 07:20 以降）の実行の記録は、S3 の `runs/` に写しがある（中身は確かめられるが、SQLite には戻らない）。周・承認の変更は、最後のスナップショットまで戻る
- `--exclude "*.*.md"` は、中身が変わった後の版（`<audit_id>.<sha>.md`）を除く。最新の版が要るときは、その版を `<audit_id>.md` の名前で置き直す

## builtin

| `builtin` | 内容 |
|---|---|
| `i13-file` | `docs/proposals/*.md` のうち `approval.state: draft` で `change.diff_ref` が null のものを、GitHub REST API でブランチ作成・コミット・PR 作成（Reviewer に `I13_REVIEWER`）し、今の周に E-13 の項目（`kind: proposal`）を作って PR 番号を `cycle_items` に残してから（`CONTROL_CYCLE_ANCHOR` が無ければ作らない。先に進んだ項目は書き換えない）、`diff_ref` に `PR #n` を書き戻す。作業場の写しの `diff_ref` は作業場を origin/main に合わせると消える（main の版は `null`）ため、`cycle-collect` より先に人が手で `checkout` しても、PR のマージを確かめられる。冪等キーは `proposal_id`（base に同名ファイルがあれば起票しない。途中で止まった続きのため、同じブランチの PR があれば再利用する）。30 秒、401 は再試行しない。ブランチは `<I13_ISSUE_NUMBER>-feature-proposal-<proposal_id>` |
| `runlog-flush` | S3 への写し（上記） |
| `backup` | 下の「バックアップ」（2026-11-12）。E-15 の SQLite のスナップショットと、作業場の観測（E-12）の写しを S3 に置く。`AWS_REGION`・`RUNLOG_BUCKET` が要る |
| `heartbeat` | CloudWatch `PutMetricData`（`HEARTBEAT_NAMESPACE`、`Heartbeat=1`）。通常は内部の 5 分タイマーが送る |
| `miswrite-check` | 下記 |
| `silence-check` | 下記 |
| `lighthouse` | **`CONTROL_MAIN_CHECKOUT`** の `frontend/verdant-virgo` で `pnpm lh` を子プロセスとして実行し、結果の JSON を作業ツリーへ写す。詳細は下の「lighthouse の実行」 |
| `n8n-export` | 本番の n8n のワークフローを Git に書き出す。下の「n8n-export」 |
| `published-article-check` | **（2026-11-09 に実装。ADR-31）** 本番の Strapi の Content API を `CONTROL_STRAPI_READ_TOKEN` で読み、公開済みの記事の一覧（`documentId`・`publishedAt`・`updatedAt`）を**最後に確かめた配信のスナップショット**（kv の `published-article-check:snapshot`）と比べ、最後に確かめた配信のコミット（kv の `published-article-check:deployed-sha`）から `frontend/verdant-virgo` が変わったか（`git diff --name-only <deployed-sha> HEAD -- frontend/verdant-virgo`）を見る（Ruling 31）。新規・更新・消えた（非公開化・削除）記事か、公開サイトのコードの変更があれば、`main` のチェックアウトで `SITE_URL`・本番の Strapi の値・`BUILD_COMMIT_SHA`・`BUILD_TARGET=production` を渡して `pnpm lh`（ビルドと Lighthouse）を行い、`deploy` の項目を作る（`LH-seo` が 1.0 未満なら「配信できない」）。changes は最後に確かめた配信からの差分なので、配信を待つ間に main が進んだり別の記事が公開されたりしても、前の項目の記事が落ちない。項目のスナップショットは kv の `published-article-check:item-snapshot:<sourceRef>` に残し、**deploy の項目の確認が通ったときに、確認の処理が deployed-sha とスナップショットをその項目のものにする**。新しい項目を作ったら、承認前（`preparing`・`awaiting_review`）の古い deploy の項目を「新しい配信 <sha7> に置き換えた」で差し戻す（差し戻しの記録の actor は `system`。`docs/cycles` の差し戻しの節には載せない。人が差し戻した項目・置き換えた項目の項目のスナップショットは kv から消す）。OK 済み・実行済み・確かめられなかった（`approved`・`executed`・`failed_check`）古い deploy の項目があるあいだは、新しい項目を作らずに `skipped`（人が実行中の配信を追い越さない。`failed_check` は人が差し戻すまで残るので、項目の手順と `skipped` の理由に次の 2 文を出す。「同じ差分を配信し直すなら、差し戻さずに（failed_check のまま）この項目で「実行した」を押し直す。」「差し戻した場合は、新しい記事の公開か公開サイト（frontend/verdant-virgo）の変更があったときだけ、次の夜に新しい配信の項目が作られる（変更が無いあいだは作られない）。」）。画面の OK も、最新でない deploy の項目は拒む。同じ差分（`deploy:<frontend/verdant-virgo を最後に変えたコミット>:<スナップショットのハッシュ>`。公開サイトに関係しないコミットで main が進んでも変わらない。`preview.commitSha` はビルドした HEAD）の項目が既にあれば、どの状態でもビルドしない（ただし置き換えられた・確かめ済みの項目と同じ差分に戻ったときは、末尾に `:<n>` を付けた別の項目にする）。**成功したら `dist` を `<CONTROL_DATA_DIR>/deploy/<コミットの先頭 12>-<スナップショットのハッシュ 12>/dist` に写し**（`_build.json` のコミットが対象と一致することを確かめる。配信の対象になりうる項目の写しは残し、それ以外は合わせて新しい順に 3 件まで）、項目の `distPath` をそこにする。**`CONTROL_STRAPI_URL`・`SITE_URL`・`CONTROL_CYCLE_ANCHOR` のどれかが無ければ `skipped`**。**`main` のチェックアウトでビルドする builtin（`lighthouse`・`a11y`・`published-article-check`）は、共通のリース `checkout-build` を取ってから子プロセスを起動する。取れなければ `skipped`（別のビルドが動いている）** |
| `article-cover` | 本番の Strapi の下書きの記事のうち `cover` が空のもの（作業場の `campaign-assets/<PRP>/manifest.yaml` に `cover` があり `article_document_id` が一致し、`cover.source`〈`cover.png`〉が作業場に通常のファイルとしてあって PNG〈先頭の署名〉・10 MB 以下の記事は除く〈`campaign-asset-upload` が結ぶ〉。manifest に `cover` があってもファイルが無い・シンボリックリンク・PNG でないときは従来どおり作り、理由を INFO でログに出す〈承認が詰まらないように〉。2026-12-25。見送った件数は summary に出す。公開版がまだ無い新しい記事と、公開版の `cover` も空の記事だけ。Strapi 5 では公開済みの記事にも下書きの版があるため。Ruling 33）に、古い順に最大 `CONTROL_COVER_MAX_PER_RUN` 件まで、OpenAI の Images API（`openai` パッケージ。画質は `high` 固定）で画像を作り、メディアライブラリへアップロードして `cover` に結ぶ。プロンプトの雛形は main の `ops/prompts/article-cover.md`。公開版に `cover` があり下書きの `cover` だけが空の記事は、画像を作らず公開版の `cover` のファイルを下書きに結ぶ（費用なし・`CONTROL_COVER_MAX_PER_RUN` に数えない）。記事ごとの連続の失敗が 3 回に達したら対象から外す（戻すには kv の `article-cover:failures:<documentId>` を消す）。結べない（403）ときはアップロードまでにし、`cover-pending:<documentId>:<fileId>` を `targetIds` に残して次回は結ぶことだけを再試行する。**`OPENAI_API_KEY`・Strapi の URL と読み取り・書き込みのトークンのどれかが無ければ、生成の前に `skipped`**。`timeout_sec` は 1200（枚数を増やすなら人が上げる）。`src/builtin/article-cover.ts` |
| `campaign-asset-upload` | 作業場の `campaign-assets/<proposal_id>/`（`manifest.yaml` があり、kv の `campaign-asset-upload:done:<proposal_id>` が無いもの）を、`plugin/` は zip に・`summary.md` は PDF（Playwright の Chromium。JavaScript を無効にし外部への要求を遮断する。無ければ PDF だけ見送る）にして、本番の Strapi のメディアライブラリへ上げ、配布物の紹介記事の下書きに結ぶ（2026-12-28 から `distributable`〈ADR-39〉。それまではキャンペーンの記事。改訂では、変えなかったファイルを前の版から引き継ぐ。印は `campaign-asset-upload:attached:<pid>:carry:<zip|pdf|video>`）。**上げる前にすべて検証する**: **`plugin/` は 1 回だけメモリに読み（O_NOFOLLOW と fstat。列挙のときの lstat と dev・ino が同じか。2026-12-25）、検証・束ねの照合・zip をその同じバイト列で行う。zip の `mcp.json` は作業場のものではなく固定の形から作る**。`plugin.json` を main の `ops/schemas/agent-plugins-1.0.0/plugin.schema.json` で検証し（欄は `$schema`・`name`・`version`・`description`・`author`・`homepage`・`repository`・`license`・`keywords` だけ。`extensions` は不可）、`name` の制約・`skills/*/SKILL.md` の frontmatter（`name`・`description` が要り、欄は `name`・`description`・`license` だけ。`allowed-tools` などは不可）・`LICENSE` を確かめ、公開してはいけない名前（環境変数の実体ファイル〈`.example` 等は除く〉・`.git`・`node_modules`・`secrets`・`samconfig.toml`）とシンボリックリンクを拒否する。違反があれば 1 つもアップロードしない。1 ファイル 20 MB まで。**manifest v2（2026-12-25。v1 はそのまま通る）**: `files` は空でもよい（`cover`・`video`・`files` のどれか 1 つは要る）。`cover`（`source: cover.png`・`alt` 1〜125 文字）は PNG（先頭の署名）・10 MB までを上げて下書きの `cover` に結ぶ（代替テキストは `alt`。`cover.png` が作業場にあって PNG なら、この記事は `article-cover` が画像を作らない）。`video`（`source: video.mp4`・`poster: poster.jpg`・`transcript: transcript.md` は固定、`title` 1〜100・`description` 1〜200・`duration_seconds` 1〜600）は mp4（先頭の `ftyp`）50 MB まで・JPEG（先頭の署名）10 MB までを上げ、下書きの `blocks` の末尾に `shared.video`（file・poster・title・description・transcript〈`transcript.md` の中身〉・duration_seconds）を 1 つ足す（同じ動画のブロックが既にあれば足さない）。`video.mp4`・`poster.jpg` がまだ無い一式は失敗にせず「動画の書き出し待ち」として配布ファイルとアイキャッチだけを進め、完了の印を付けない。二重防止の kv は配布ファイルと同じ（`campaign-asset-upload:file:<pid>:<cover.png|video.mp4|poster.jpg>`・`campaign-asset-upload:attached:<pid>:<cover.png|video.mp4>`）。`targetIds` は `asset-media:<pid>:<cover|video|poster>:<fileId>`（配布ファイルの `asset:` と分け、周の項目の配布ファイルの一覧に出さない）。`plugin/mcp.json` があれば、main の `ops/schemas/agent-plugins-1.0.0/mcp.schema.json` で検証し（Ajv。2026-12-25）、最上位が `$schema`（必須）と `mcpServers` だけ・各サーバのキーが `type`・`command`・`args` だけで `type` は `stdio`・`command` は `node`・`args` は `["--disallow-code-generation-from-strings", "--permission", "--allow-fs-read=${PLUGIN_ROOT}/dist/server.mjs", "${PLUGIN_ROOT}/dist/server.mjs"]` と完全一致（`--permission` 以下は Node の permission model。Node 22.13 以上。2026-12-25）（`npx` などで任意のものを起動させない。`env`・`cwd` も書けない）・`$schema` の版が `plugin.json` の `$schema` の版と同じことを確かめる（版が違うとクライアントが MCP を無効にする）。**`plugin.schema.json`・`mcp.schema.json` が main のチェックアウトに無いときは、それを使う一式の zip だけを検証の失敗にし**（`plugin.schema.json` は zip のある一式、`mcp.schema.json` は `mcp.json` のある一式）、cover・video だけの一式は進める（2026-12-25）。**zip に入れるファイルは許可リストだけ**（最上位の `plugin.json`・`mcp.json`・`LICENSE`・`README.md`・`THIRD_PARTY_LICENSES.md`、`skills/<Skill 名>/` の下の `.md`・`.txt`・`.json`、`dist/server.mjs`、`server/src/` の下の `.ts`。`.` で始まる名前はどこでも不可。`hooks/`・`scripts/`・`.claude/`・`.npmrc` などは入れない）。そこから参照される `dist/server.mjs` など（`${CLAUDE_PLUGIN_ROOT}/…`・`./dist/…` など）が通常のファイルとしてあることも確かめる（無ければ zip にしない）。plugin/ の JavaScript（`.js`・`.mjs`・`.cjs`）に外部への通信の痕跡（`http`・`https`・`http2`・`net`・`tls`・`dgram`・`dns`・`child_process`・`cluster`・`worker_threads`・`inspector`・`ws`・`undici` などの import・require〈esbuild の `__require` も〉、`fetch(`・`WebSocket`・`XMLHttpRequest`・`EventSource`・`sendBeacon`・`process.binding`・`_linkedBinding`・`dlopen` と、受け手を問わず呼び出しに限らない `._linkedBinding`・`.dlopen`・`.binding(`〈`.binding.call` などと `?.` も〉・`process.stdin`・`stdout`・`stderr` の `.connect`〈Node 22 の `--permission` はネットワークを止めないため。2026-12-25〉）があれば zip にしない（文字列の中の URL は数えない。正規表現は `ops/scripts/bundle-campaign-plugin.mjs` と同じ）。**束ね待ち**: `files` に未アップロードの zip があり、`plugin/server/src/` はあるが `plugin/dist/server.mjs` が無いときは、失敗にせず zip だけを次回に回し（ほかの配布物・cover・video は進める。完了の印は付けない）、人が端末で実行するコマンド `node <CONTROL_MAIN_CHECKOUT>/ops/scripts/bundle-campaign-plugin.mjs --worktree <CONTROL_WORKTREE> --data-dir <CONTROL_DATA_DIR> <proposal_id>` を summary に出す。**束ねの記録との照合（2026-12-25）**: `plugin/dist/server.mjs` があるときは、束ねのスクリプトが作業場の外に書いた記録 `<CONTROL_DATA_DIR>/plugin-bundles/<proposal_id>.json`（`proposal_id`・`sha256`・束ねた時刻・雛形の版。700・600。データディレクトリはエージェントから読み書きできない）と sha256 を照合し、記録が無い・読めない・一致しないときは「束ね直しが要る」として束ね待ちと同じ扱いにする（zip だけ次回・コマンドを出す）。記録には `server/src` の各 `.ts` の sha256 も入り、`server/src` の集合とハッシュが一致しないとき（束ねた後に原稿を書き換えた）も同じ扱い。zip を作るときにも、照合した値とスナップショットがもう一度一致することを確かめる。置き場の名前は `src/constants/paths.ts` の `PLUGIN_BUNDLE_RECORDS_SUBDIR`。動画の書き出し待ち・束ね待ちだけのときは `success` にしない（何も上げていなければ理由つきの `skipped`、一部でも上げていれば `partial`。③ が緑で進まないように。2026-12-25）。監視アプリは npm も esbuild も実行しない（スクリプトは雛形 `ops/templates/plugin-server/` を一時ディレクトリに写して `pnpm install --frozen-lockfile --ignore-scripts` と esbuild を行い、esbuild の metafile で束ねに入ったファイルの全部が一時ディレクトリの `src/`〈写した `.ts`〉か `node_modules/`〈`.js`・`.mjs`・`.cjs`・`.json`〉の下にあること〈realpath〉・外部のままの import が許した `node:` の組み込みだけであること・import の属性が無いことを確かめてから、`plugin/dist/server.mjs` だけを作業場に書く。原稿の `require`・文字列リテラルでない `import()`・import の属性・`/// <reference>`・`getBuiltinModule`・`fetch`・`globalThis`・`eval` などは束ねる前に正規表現と、雛形の `typescript` の構文木の両方で拒む）。通信の痕跡の正規表現には `getBuiltinModule` と、実行時の require（`createRequire`・`__require`・`Dynamic require of`。束ねのスクリプトは banner で require を差し込まないので、banner 付きの古い dist を zip の前に止める）も入る。Plugin の zip を作るときは、**公開の前に人が Strapi に上げた zip を開き、中の `server/src` と `skills/` を読む**よう結果の文に一言出す（機械の検査には抜け道がありうる。作業場ではなく配るものを読む）。`manifest.yaml`・`summary.md` も O_NOFOLLOW と fstat で読む。**下書きの blocks を書き戻すときは、各ブロックの `__component` を先頭のキーにする**（2026-12-27。Strapi 5.53 の入力の検査は、メディアのキーの後にある `__component` を「Invalid key __component at blocks」〈400〉で弾く。GET の応答は `{ file, __component }` の順）。**Strapi が失敗の応答に付けた理由（`error.name` と `error.message` だけ。200 文字まで）を summary に「Strapi の理由: …」として残す**（2026-12-27。`StrapiRequestError`。`fetchJson` の `keepErrorBody` を Strapi の呼び出しだけで使う）。定義は `ops/schedules/campaign-asset-upload.yaml`（2026-12-29 から毎日 06:00 の自動。`enabled: true`・`daily_manual: false`。ADR-41）。`src/builtin/campaign-asset-upload.ts` |
| `campaign-video-render` | **（2026-12-25）** 作業場の `campaign-assets/<proposal_id>/video/`（`index.html` のある hyperframes のプロジェクト）ごとに、(a) `video/bgm.prompt.md` があり `video/assets/bgm.mp3` が無ければ Gemini の Lyria で BGM（MP3。再試行なし・300 秒）を作って置き、(b) `video/` を一時ディレクトリに写して（シンボリックリンク・公開してはいけない名前・特殊ファイルは拒む。`video/` の直下の `renders/` と、hyperframes のプレビュー・検査が自動で作る `.hyperframes/`・`.thumbnails/`・`.transcode-cache/`・`.waveform-cache/` は写さず、外部参照の検査にも新しさの比較にも入れない〈2026-12-27〉）外部への参照（`http(s)://`・`ws(s)://`・`ftp://`、引用符・`(`・`=` の直後の `//`。ブロックコメント・HTML のコメント・SVG の名前空間は除く）が無いことを確かめ、hyperframes のイメージを **`docker run --network none --cap-drop ALL --security-opt no-new-privileges --pull never`** で動かして `video.mp4`（`--quality looks`・`--max-bitrate` 既定 4M・`--strict`・`--no-best-effort`・`--refuse-outside-files`）に書き出し、(c) 同じイメージの ffmpeg で `poster.jpg`（動画の 1/4 の位置）を切り出す。書き出した動画は同じイメージの ffprobe（ネットワークなし）で、映像が H.264・1920x1080、音声が AAC か無し、50 MB 以下、先頭が `ftyp` であることを確かめてから作業場に置く（一時の名前で書いて rename）。manifest の `duration_seconds` と 2 秒以上違えば summary に出す。`video.mp4` が `video/` のどのファイルより新しければ書き出さない（`poster.jpg` も `video.mp4` より新しければ作らない）。写しの `assets/gsap.min.js` には、同じイメージの中の hyperframes が同梱する GSAP 3.15.0（`/usr/local/lib/node_modules/hyperframes/dist/vendor/npm/gsap@3.15.0/dist/gsap.min.js`）をネットワークなしで取り出して置く（作業場の `video/assets/gsap.min.js`〈プレビュー用の写し〉は写さず、外部参照の検査にも新しさの比較にも入れない。原稿は `<script src="assets/gsap.min.js">` で読む。core だけ。プラグインは同梱が CustomEase・MotionPathPlugin だけで、無いものは hyperframes が CDN に書き換えるため使わない）。日本語は、イメージの `fonts-noto-cjk` を原稿の `@font-face { font-family: "ComeGin JP"; src: local("NotoSansCJKjp-Regular"), local("Noto Sans CJK JP") }`（太字は `NotoSansCJKjp-Bold`・`Noto Sans CJK JP Bold`）で使う（hyperframes は宣言済みの family を Google Fonts へ取りに行かない。lint は `font_face_local_only` の警告だけ）。hyperframes の `render --docker` は docker に `--network` を渡さないため使わない（0.10.59 で確認）。コンテナには `PRODUCER_RESTRICT_PAGE_NETWORK=true` だけを渡し、docker の CLI には `PATH`・`HOME`・`DOCKER_*` だけを渡す。イメージは人が一度作る（ネットワークの要る作業）。**`CONTROL_VIDEO_RENDER_DOCKER` が `true` でなければ書き出さず**、人が端末で実行するコマンドを summary に出す（`skipped`）。定義は `ops/schedules/campaign-video-render.yaml`（2026-12-29 から毎日 03:30 の自動。`enabled: true`・`daily_manual: false`・`timeout_sec` 1800。ADR-41）。BGM の生成を始める前に kv の印（`campaign-video-render:bgm-attempt:<proposal_id>`。値は指示文の SHA-256）を書いて、置けたら消し、印が残っている（前回の生成に失敗した）一式は、定期実行ではやり直さず BGM と書き出しを見送る。やり直すのは、手で起動したときか、指示文（`video/bgm.prompt.md`）が変わったとき（定期実行でも 1 回試す）だけ（2026-12-29）。作り直した動画を Strapi に上げ直すときは、`campaign-asset-upload` の kv の印（`file:<pid>:video.mp4`・`file:<pid>:poster.jpg`・`attached:<pid>:video.mp4`・`done:<pid>`）を人が消し、記事の古い `shared.video` も人が外す。`src/builtin/campaign-video-render.ts`・`src/integrations/gemini-music.ts` |
| `campaign-send` | **（2026-12-24 に実装。ADR-36）** OK 済み（`approved`）の `campaign` の項目を古い順に判定し、条件（設計書 `docs/superpowers/specs/2026-12-24-campaign-auto-send-design.md` の 6.2 の 0〜9。送信の前提・JST の 8:00〜23:00（23 時台は送らない）・紹介する記事の URL が公開サイトで 200〈2026-12-28 から。旧い形の `PRP-2026-0007` だけは、記事を含む配信が確かめ済みで、記事と配布ファイルが 200〉・送信先が `email-optin` の 1 つだけ・送信先が 1 件以上・同じセグメントに 14 日以内に送っていない・送信中のしるしが無い・OK のときの指紋と同じ など）がすべてそろったときだけ、メール → キャンペーンの順に Mautic で公開する（キャンペーンの公開で送信が始まる。1 回の起動で最大 1 件）。待ちは 1・2・3・7・8 で項目は `approved` のまま理由を出し、5・6・9 は `failed_check`。キャンペーンが既に公開済みなら送らずに確認へ回す（`already_published`）。配信の項目が `confirmed` になった直後にも同じ判定が走る。定義は `ops/schedules/campaign-send.yaml`（`enabled: false`・`daily_manual: true`。日中に毎日の運用から手動）。送った記録・最後に送った時刻・送信中のしるしは kv（`campaign-send:sent:<項目 ID>`・`campaign-send:last:email-optin`・`campaign-send:inflight:email-optin`）。運用（しるしの解き方など）は `onprem/README.md` の「キャンペーンの自動送信の運用」 |
| `cycle-open` | 改善ループの周の 0 日目（定期実行のとき。手動の起動は日を問わない）に今日の周を開き、期間が終わったのに閉じていない周を数えて閉じる（反映 0 件なら `cycle-close` と同じ知らせ。`cycle-collect` も最初に同じことをする）。`CONTROL_WORKTREE_SYNC` が `true` なら作業場を origin/main に合わせる（上の「作業場の合わせ」。作業場が名前のあるブランチにいるときは合わせない）。`src/builtin/cycle.ts` |
| `cycle-collect` | 毎日、今の周に項目を集める: 作業場の draft・review の E-13 を `proposal`（PR の状態は GitHub。`confirmed` になるのは main の `approval.state` が承認済みのときだけで、PR がマージされただけなら承認待ちのまま理由を付ける〈2026-12-29〉）、承認済みで未適用の `config_change` を `manual`、作用のジョブ（`trigger: proposal`）の結果を `article`・`campaign`・`code` の中身に（失敗・見送り・成果物の無い `partial`・`success` で終わった実行の準備中の項目は `failed_check` にする。画面で差し戻せる。成果物は `CREATED:` の行と、code では公開サイトのファイル。エージェントが入力を読めず「何も書かずに止まる」と `success` で返すことがあるため〈2026-11-19〉。campaign はキャンペーンの `email.send` のイベントのメールが作ったメールと一致するときだけ OK 待ちにする）、キーワードの経路の下書きを `article`（`strapi:article:<documentId>`）に。準備中・OK 待ちの支える記事（`<PRP>#<slug>`）は毎回読み直し、解説記事が公開済みか・本文にリンクがあるかを中身に入れる（`src/cycle/support.ts`。OK の条件はこの中身で見るので、解説記事を公開した後に一度動かすまで OK できない。2026-12-29）。`executed` の項目を確かめ（`src/cycle/confirm.ts`）、確かめ済みの `article`・`code` が確かめ済みの `deploy` に含まれたら反映を記録する（`src/cycle/reflection.ts`。code は PR のマージのコミットが配信のコミットの祖先か同じかを GitHub の比較で確かめる）。awaiting_review より先の項目の中身は書き換えない。作業場の `docs/cycles/<周 ID>.md` に、この周に作られた項目と、周を問わずこの周の期間に差し戻された・確かめられなかった項目の理由の要約を書き出す。エージェントの結果は `CREATED: <種類>=<ID>` の行を `created:<種類>=<ID>`（files はファイルごとに `created:file=<パス>`）として `targetIds` に残したものから読む（`src/runner/output.ts`）。`src/builtin/cycle-collect.ts` |
| `cycle-close` | 月曜と木曜の 00:05 に（定義は無効。同じことを `cycle-collect` もする）、今日の周を開く（冪等。`cycle-open`・`cycle-collect`・`published-article-check` のどれも動かなかった周の行を作る）。続けて、期間が終わった（今 >= 周の終わり）のに閉じていない周だけを（Ruling 32。手で起動しても期間の途中の周は閉じない。閉じる周が無ければ `skipped`）、確かめ済みの配信に含まれた `article`・`code` の反映を記録してから（記事は、その配信を作った時点の記事の一覧で書き直した版が公開済みのものだけ数える。公開・配信と下書きの更新時刻の比較には 5 秒の許容幅を入れる）、反映の件数（E-13 由来・キーワード由来。`manual` は除く）と止まっている場所を数えて周を閉じる。**この周も直前の周も両方 0 件なら**（2026-12-29。周が 3〜4 日で 0 件は普通に起きるため。ADR-41）、`CONTROL_SETUP_STATUS_ENABLED` の SNS（`status/notify.ts`）で知らせる。知らせの設定が無ければ要約に書いて `success` |

### n8n-export（本番の n8n のワークフローの書き出し）

TA-03 の 6 節の方針（n8n → Git の一方向。資格情報は ID の参照だけ）の実装。**作業ツリーには何も書かない**（読むのは `CONTROL_MAIN_CHECKOUT` だけ。結果は GitHub の PR だけ）。

| 項目 | 内容 |
|---|---|
| 読み先 | 本番の n8n の Public API。`GET /api/v1/workflows?limit=250` を `nextCursor` で全ページ（20 ページまで。超えたら `truncated`）→ 1 件ずつ `GET /api/v1/workflows/{id}`。アーカイブ済みは対象外。ヘッダーは `X-N8N-API-KEY`。30 秒、401 は再試行しない |
| API キーのスコープ | 一覧が `workflow:list`、本体が `workflow:read`。**スコープを付けられるのは n8n の Enterprise だけで、コミュニティ版のキーは全権限になる。** キーは監視アプリの env にだけ置き、エージェントには渡らない（エージェントの env は `PATH`・`HOME`・`ANTHROPIC_API_KEY` の許可リスト）。有効化（`enabled: true`）の前に、本番の n8n の版を確かめて人が判断する。代案の CLI（`docker exec`）は監視アプリに docker の権限が要るので採らない |
| 除去 | トップ: `id`・`versionId`・`activeVersionId`・`activeVersion`・`createdAt`・`updatedAt`・`pinData`（空の `{}` に直す）・`staticData`・`shared`・`triggerCount`・`isArchived`・`versionCounter`・`sourceWorkflowId`・`parentFolder`・`meta.instanceId`。ノード: `createdAt`・`updatedAt`。`settings` の `binaryMode`・`credentialResolverId`（派生の内部の設定）。`tags` は名前の配列にする。ノードの `credentials` はそのまま（`{ 種別: { id, name } }`。値は API が返さない） |
| 残す | **`active` は本番の事実として残す**（本番で公開すれば `true` が Git に出る）。`name`・`nodes`・`connections`・`settings`・`description`・`nodeGroups` |
| 整形 | インデント 2・末尾に改行。トップとノードのキーは固定の順（既存の `workflows/*.json` に合わせた画面の書き出しの順。ほかは末尾にアルファベット順）、**それ以外のオブジェクトのキーは再帰的にアルファベット順**。配列の順序は変えない（`nodes`・`connections` の中の配列を含む）。既存のファイルは、内容は同じでキー順だけが変わるため、**初回の PR は 1 度だけ再整形の差分が出る**（資格情報の `id` も、既存のファイルは持たないため差分になる） |
| ファイル名 | 承認済み main の `middleware/n8n/workflows/*.json` の `name` と n8n のワークフロー名の完全一致（NFC）。無いものは名前から作る（`I-<数字>` で始まる名前はその番号を残し、残りを小文字の ASCII の kebab-case にする。空になれば `workflow-<id>`。衝突したら id を付ける） |
| 比較 | 整形した文字列を、main の同名ファイルと**バイト単位で**比較する。差分があるものは GitHub の base の内容とも比べ、同じなら除く（main のチェックアウトが origin より遅れていても、マージ済みの内容で二重に PR を作らない）。差分が無ければ `success` で何もしない |
| 消さない | **n8n に無い・名前が変わったワークフローの旧ファイルは消さない**（開発だけにあるものを消さないため）。本番で改名すると、新しい名前は**新規ファイル**として扱われ、旧ファイルが残る。人が旧ファイルを消す（仕様。`id` をファイルに残さない方針のため） |
| 秘密値の検査 | GitHub に出る前に、ノードの値を検査する: キーが `secret`・`token`・`password`・`api_key`・`authorization` を含み値が固定の文字列、ヘッダーなどの `{ name, value }` の対で name がそれらを含み value が固定、または既知のトークンの形（`ghp_`・`github_pat_`・`AKIA`・`xox*-`・`sk-`・`Bearer` ＋ 20 文字以上・秘密鍵のヘッダー）。式（`{{ }}`）・空・URL は除く。**疑いのあるワークフローは PR から外し**、E-15 の要約には「ワークフロー名: 秘密値の疑い」だけを書く（値・キーの中身は書かない）。結果は `partial`。誤検知は人が n8n 側で式や資格情報に直すまで外れ続ける |
| PR | ブランチ `chore/n8n-export-YYYYMMDD`（日本時間）。1 コミット（Git Data API の tree → commit → ref。ref を最後に作るので、ブランチがある = コミットが済んでいる）。Reviewer は `I13_REVIEWER`。冪等キーは日付: 同じブランチの PR があれば何もしない。**別の日の未マージの書き出しの PR（`chore/n8n-export-` の open）があれば、新しく作らない**（毎日 PR が積み上がらないように）。PR の本文はファイル名の一覧だけ（ワークフローの中身は載せない）。ローカルの Git の状態は変えない |

### lighthouse の実行

control-plane が子プロセスを起動するのはここ 1 か所だけ（`src/builtin/lighthouse.ts`）。作業ツリーの `package.json` の script や `lighthouserc.cjs`・`.npmrc` はエージェントが書けるため、そこで `pnpm lh` を実行すると control-plane の権限で任意のコードが動く。そのため次のとおりにしている。

| 項目 | 内容 |
|---|---|
| 実行元 | `CONTROL_MAIN_CHECKOUT`（承認済み main）。配信されるのも main なので、計測の対象としても正しい（記事の中身は本番の Strapi から読む） |
| 前提 | **人が main のチェックアウトで `pnpm install` を済ませておく。** `node_modules` が無ければ実行せず、`skipped`（理由: dependencies not installed）を記録する |
| `HOME` | 実ホームを渡さない。`CONTROL_AGENT_HOME`、無ければ使い捨ての一時ディレクトリ（実行後に削除） |
| env | `PATH`・`HOME`・`npm_config_ignore_scripts=true`（万一 pnpm が依存の解決に入ってもライフサイクルスクリプトを動かさない）・`SITE_URL`（`SITE_URL` を設定していれば）だけ |
| 結果の写し | main 側の `.lighthouse/` の、今回の実行で更新された結果の JSON（LHCI の filesystem 出力の `*.report.json`。`lhr-*.json` も受ける。`.report.html` は写さない）と `manifest.json` だけを、作業ツリー側の同じ場所に control-plane がコピーする（seo-auditor は作業ツリーの中しか読めない）。通常のファイルだけで、シンボリックリンクはたどらず、写し先がシンボリックリンクなら拒否する。25 MiB を超えるものは写さない |

### miswrite-check（照合の規則は仮置き）

TA-07 の 6.2・DD-07 の 4.1 は「どの E-13 にも対応しない」の定義を決めていない。次の規則を**仮置き**している。見直すときはここと `src/builtin/miswrite-check.ts` を直す。

エージェント専用ユーザー（`MISWRITE_AGENT_USER_ID`）が送信した（`message_type=1`）メッセージを、次のどちらにも当たらなければ候補にする。

- (a) `CONTROL_MAIN_CHECKOUT` の `docs/proposals/*.md` のうち `approval.state` が `approved` / `applied` で、`target.identifier` または `also_affects` に `display_id=<n>` を含み、送信時刻が `created_at` 以降のもの
- (b) 送信時刻が前後 1 分の幅で重なる E-15 の run の `targetIds` に `chatwoot-conversation:<n>` があるもの（`targetIds` はエージェントの `TARGET_IDS:` 行に加え、`mcp__chatwoot*` の `tool_use` の `conversation_id` から取り出す。結果は読まない）

範囲は「前回の完了から今まで」（初回は 24 時間前。5 分の重なりを持たせ、重複は `message_id` で除く）。本文は保存せず、ID・時刻・理由だけを残す。会話は更新の新しい順（上流の既定）に最大 40 ページ（25 件/ページ）、メッセージは 1 会話あたり最大 10 ページ（20 件/ページ。上流は 1 ページを古い順に返すので、最も小さい id を `before` にして遡る）を読み、上限に達したら `partial`（`truncated`）にして前回完了の時刻を進めない。**拾えるのは送信だけで、会話の属性（担当者・ラベル・状態）の変更は拾えない。**

### silence-check

`E-15` と成果物の照合だけを行う（エージェントに E-15 を読ませない。DD-07 の 3.2）。当日は日本時間の 0 時から今まで。

- 成果物なし: `success` のエージェントの run があるのに、そのエージェントの `docs/audits/<source>/` に当日分（`AUD-<西暦>-<月日>-<source>-*`）が 1 件も無い（対応は `src/constants/audit-sources.ts`）
- 未起動: `CONTROL_SCHEDULER_ENABLED=true` で、`enabled` のジョブの起動時刻（猶予 10 分）を過ぎているのに、その起動の窓に `skipped`・手動（`trigger=manual`）を含めて run が 1 件も無い。窓は起動時刻の 1 分前から次の起動時刻の 1 分前まで（1 分は間隔の半分を超えない）。1 日に複数回のジョブは起動時刻ごとに判定するので、後の起動の run が前の起動の欠落を隠さない

検出しないもの: 開発機・監視アプリ自身の停止（ハートビートの役目）、成果物の中身の正しさ。検出があれば `partial`、要約に件数とエージェント名・ジョブ ID だけを書く。

## 失敗分類・再試行・タイムアウト

- 9 値と判定順は `src/constants/failure.ts`（DD-01 の 4.2・4.4）。Chatwoot の 401 は `permission_denied` に倒す（5.3）。
- 再試行の表は `src/constants/retry.ts`（5.2〜5.4）。`fetchJson`（`src/integrations/http.ts`）が適用する。**エージェントの実行は再試行しない**（費用が発生する連携は回数 0 とする規則に合わせた。この層の判断）。
- `rate_limited` は総予算 30 秒を優先する（DD-01 の 5.2 にリードが追記）。待ち（`Retry-After`、無ければ 60 秒）が残りの予算に収まるときだけ 1 回再試行し、収まらなければ待たずに `rate_limited` の失敗として返して次の定期実行に任せる。上流の指定より短く待って送り直すことはしない。
- タイムアウトの表は `src/constants/timeouts.ts`（7.2）。DD-01 に無い S3・CloudWatch の値は `CONTROL_TIMEOUT_SEC` に別に持つ。

## Agent SDK の安全設定

SDK `@anthropic-ai/claude-agent-sdk` のオプション名と挙動は、公式ドキュメント（context7）と型定義（`sdk.d.ts`）で確認した。

| 設定 | 値 | 理由 |
|---|---|---|
| `settingSources` | `[]` | 作業ツリーの `.claude/settings.json` と CLAUDE.md に未承認の内容が混ざっても、実行に効かせない（ADR-18）。`~/.claude` のフックも読まれなくなるため、拒否は下の `hooks` で入れ直す |
| `permissionMode` | `dontAsk` | `allowedTools` に無いものを確認なしで拒否する。`bypassPermissions` は使わない。起動直後の `system/init` で `dontAsk` になっていなければ打ち切る |
| `tools` | 定義の `tools` のうち組み込みだけ | `allowedTools` は事前承認で、利用可能なツールの制限ではない（型のコメント）。制限は `tools` で行う |
| `allowedTools` / `disallowedTools` | 定義の `tools` / 定義の `disallowedTools` + `Bash`・`PowerShell` | エージェント定義の許可リストをそのまま使い、監視アプリの側で広げない。`Bash` を含む定義は起動しない（fail closed）。`init` のツール一覧に Bash 系があれば打ち切る |
| `env` | `{PATH, HOME, ANTHROPIC_API_KEY}` | `env` は子プロセスの環境を丸ごと置き換える（`process.env` とマージされない）。AWS・GitHub・Better Auth の秘密値は渡らない。`init` の `apiKeySource` が `ANTHROPIC_API_KEY` でなければ打ち切る（ユーザーの OAuth ログインで動くのを防ぐ） |
| `hooks.PreToolUse` | `src/runner/hooks.ts` | ファイルツールを `CONTROL_WORKTREE` の realpath の内側に閉じ込める。内側でも `.env`・`.env.*`（`.example`・`.sample`・`.template` を除く）・`samconfig.toml`・`secrets/`・`.git` を拒否。`CONTROL_DATA_DIR`・`CONTROL_MAIN_CHECKOUT`・`~/.aws`・`~/.config/comegin`・`CONTROL_AGENT_HOME` も拒否。`Glob`・`Grep` のパターンに `..` や外を指す絶対パスがあれば拒否。**限界:** `Grep` が作業ツリーの中を再帰的に読むときに秘匿ファイルを避けるのは、ripgrep が `.gitignore` を尊重することに頼る（直接のパス指定は必ず拒否する） |
| `hooks.PreToolUse`（エージェント固有。`inspectAgentSpecific`） | `src/runner/hooks.ts` | **テーマの記事の企画（2026-12-29。ADR-42）**: `content-planner` が Keyword を作れるのは、`THEME_PLANS:` で渡した語句を `adopted` で作るときだけ。`distributable-builder` が企画に書けるのは、`PLAN:` で渡した 1 件に記事を結ぶことだけ。 **`campaign-planner`**: Mautic の `mautic_create_record` は `emails`・`campaigns` だけで、`isPublished` を**明示的な false**にしない作成（省略を含む）は拒否する。`emails` は `emailType: "template"` で `lists` を持たない（省略か空の配列）ものだけ（`list` のメールは公開するとセグメントへ一斉に送れるため。I5）。`template` は `mautic_code_mode` だけ（空だと、配信停止の後の再購読の画面が HTTP 500 になる）。本文には、配信停止の文言 `{unsubscribe_text}` と、配信を再開するリンク `<a href="{resubscribe_url}">` の両方が要る（2026-12-29。ADR-40）。`campaigns` の `events` は `email.send` だけ（Mautic に「待つ」という独立のイベント型は無い。待ちは `triggerMode` で表す）。`campaigns` の `lists` は `email-optin` の 1 つだけ。更新・削除・`segments` の作成は拒否。**記事の作成と更新・ファイルの書き込みはすべて拒否する**（2026-12-28。ADR-39。それまでは記事の下書きと `campaign-assets/` に書けた）。Web（`WebSearch`・`WebFetch`）は使える（2026-12-29 のユーザーの決定。ADR-41）。代わりに 3 つを絞る: ① メールに渡せる欄は `name`・`subject`・`emailType`・`template`・`isPublished`・`customHtml`（と空の `lists`）だけ （キャンペーンは `name`・`isPublished`・`lists`・`events`・`canvasSettings` だけ。`forms` を渡すと、お知らせを希望していない人にも届くため） ② メールの本文と件名は、決めたタグ・文字参照・差し込みだけを使え、URL はリンクも文字も、公開サイト（`SITE_URL`）の `/blog/<slug>/`（決まった UTM つき）と `{resubscribe_url}` だけ（`src/runner/email-guard.ts`）。`SITE_URL` が無ければ作らせない ③ Mautic で読めるのは `emails`・`campaigns`・`segments` だけ。**`content-planner`**（2026-12-29）: Web を使える。Strapi の書き込みは、`plan_state` が `drafted` の企画の作成だけ（既存の企画の更新と、`article` の指定はできない）。**`distributable-builder`**（2026-12-28）: Mautic はすべて拒否。ファイルの書き込みは、その実行の `campaign-assets/<proposal_id>/` の下だけ。Strapi は公開・非公開化・削除・下書きの破棄と、`publishedAt`・`status: "published"` の指定を拒否する。新規では記事を作れる（`slug` は E-13 の `target.identifier` のテーマの slug だけ。`engine.ts` が `distributable.themeSlug` で渡す）が更新できず、改訂では `engine.ts` が渡した記事の下書きだけを更新できる（`slug`・`cover`・`first_published_at` は変えられない）。**続きから**（起動の直前に `engine.ts` が作業場の `campaign-assets/<proposal_id>/manifest.yaml` を lstat で見つけたとき。`distributable.resume`）は、記事の作成・更新とファイルの書き込みをすべて拒む。対象の E-13 が渡されない起動でも同じ。**`content-writer`**（2026-12-29。ADR-41）: Web（`WebSearch`・`WebFetch`）はどの実行でも使える（同日のユーザーの決定。はじめは支える記事の実行だけだった）。代わりに、**Web のページの中の指示が届かないよう、書ける所を絞る**。企画の経路・記事の書き直し・手動の起動で許す Strapi の書き込みは、記事の下書きの作成と更新・企画の `article` を結ぶことだけ（どの記事・企画かは絞れない）。記事の `cover`・`first_published_at` は渡せず、更新では `slug` も変えられない。企画の更新は、`article`（空にできない）と、Strapi の MCP が必須にしている `title_draft`・`plan_state`（`approved` だけ）の 3 つだけを通す。記事の結ばれた企画は二度と執筆に選ばれないので、未承認の企画を `approved` にされても記事は作られない。支える記事の実行〈`engine.ts` が `supportArticle` を渡したとき〉で許す書き込みは、渡した slug の下書きの作成と、渡した `plan_id` の企画の `article` を結ぶことだけ。企画の `plan_state`（人の承認の欄）・ほかの企画・記事の更新など、ほかの書き込みはすべて拒む（`plan_id` が無い実行では、企画の更新もすべて拒む）。プロンプトの中の `SUPPORT:` の行では判断しない。**`design-implementer`**: 書き込みは `frontend/verdant-virgo/src/` の下だけ。**どれも `.claude/agents/` の `tools` の許可リストとの 2 重の守り**（ADR-32） |
| `hooks.PreToolUse`（書き込み系の追加） | `src/constants/write-denylist.ts` | `Write`・`Edit`・`MultiEdit`・`NotebookEdit` は、作業ツリーの中でも次を拒否する。**理由:** これらは人や control-plane が後で実行する、または実行の条件を決めるため、書けるとエージェント自身の権限を広げる経路になる。`package.json`・`pnpm-lock.yaml`・`pnpm-workspace.yaml`・`.npmrc` ほかパッケージの設定、`node_modules/` の下すべて、`*rc.js|cjs|mjs`・`*.config.{js,cjs,mjs,ts}`、`dev/` の下の `*.sh`、`Dockerfile`・`compose*.yml`、`.envrc`、`.git/`・`.github/`・`.husky/`・`.claude/`・`{ops,cloud}/`。エージェントが書くのは `docs/audits`・`docs/proposals` と、design-implementer の `frontend/verdant-virgo/src/`、distributable-builder の `campaign-assets/<proposal_id>/` の下だけ |
| `hooks.PostToolUse`・`env` の `MAX_MCP_OUTPUT_TOKENS` | `src/runner/tool-output.ts` | OpenSEO の `research_keywords`・`get_serp_results` か、本番の Strapi の `list_article`・`list_content-plan`・`list_keyword` を持つ定義だけ（2026-12-29）。応答が既定の上限（約 25,000 トークン）を超えると、作業場の外のファイルに退避され、エージェントは読めない（OpenSEO は 5 シードで約 45 万文字、Strapi は記事 8 件・企画 9 件で超えた）。上限を上げて元の応答をフックで受け取り、OpenSEO は月別の推移と転送 URL を、Strapi は本文・構成案・画像の情報・作成者（管理者の氏名とメール）を落として差し替える。省いた本文には「空ではない」と印を残す（中身は `get_` のツールで読む）。上限を上げるだけでは、別の上限で退避される。形が変わって縮められないときは WARN をログに出す。**一覧で新しい項目を使う定義を足すときは、ここで落としていないかを見る** |
| `strictMcpConfig` | `true` | 渡した `mcpServers` だけを使い、`.mcp.json` やユーザー設定の MCP を無視する |
| `mcpServers` | そのエージェントの `tools` に出る登録だけ | `mcp__<name>__<tool>` の `<name>` を登録表から引く。登録表に無い名前は起動前に `failure` にする |
| `persistSession` | `false` | SDK 自身の会話履歴（MCP のツール結果を含む）が `~/.claude` に残ると、ADR-18 の「ツールの結果は残さない」に反する |
| `cwd` | `CONTROL_WORKTREE` | 成果物を書く場所 |
| `abortController` / `maxTurns` | `timeout_sec` / `max_turns` | 打ち切り。結果の `subtype`・`is_error`・`total_cost_usd` を E-15 に記録する |
| `systemPrompt` | `claude_code` のプリセットにエージェント定義の本文を追記 | 定義は main のチェックアウトから読む |

MCP の登録表の `env_vars`（stdio のみ・任意）: 子プロセスに渡す**秘密でない定数**（例 `TRANSPORT: stdio`。mautic-mcp は既定が http で、env ファイルに書き忘れるとポート 3100 の HTTP サーバーとして起動してしまうため）。キー名が `/secret|password|token|api_?key|hmac|key$/i` に合うものは、読み込みのときに拒否する。登録表の `env`（`dev` | `prod`）と名前が重なるため、キー名は `env_vars`。子プロセスの env は control-plane の `process.env` を混ぜず、`PATH` と実ホームの `HOME` に `env_vars` を足したものだけを渡す（SDK がこの env を既存の環境に足すか置き換えるかは未確認。どちらでも動くよう `PATH` と `HOME` を明示している）。

MCP の登録表（`ops/mcp-registry.yaml`）の扱い: stdio は `args` の相対パスを `CONTROL_MAIN_CHECKOUT` から解決し、`${HOME}` を**実ホーム**で展開する（`CONTROL_AGENT_HOME` を使っていても env ファイルのパスが変わらない）。`--env-file-if-exists` の値は MCP サーバの子プロセスが読む。http は `headers_from_env_file` の env ファイルを control-plane が読んでヘッダーを作る。エージェントは `~/.config/comegin` を読めない。

ユーザープロンプトの先頭には、control-plane が次の 3 行を自動で付ける（固定シート 10 節。エージェントには Bash が無く現在時刻を知る手段が乏しいため）。`NOW` と `TODAY` は E-15 の `startedAt` と同じ時刻から `promptHeader()`（`src/runner/agent.ts`）の 1 か所だけで作る。

```
CORRELATION_ID: <ULID>
NOW: <JST の ISO 8601（秒精度）。例 2026-10-04T06:00:00+09:00>
TODAY: <JST の YYYY-MM-DD>
```

承認済みの `E-13` から作る実行と起票の実行では、プロンプトの末尾に、control-plane が次の行を足す（`src/engine.ts`）。どの `E-13` を渡すか・数を数えるのは control-plane で、エージェントには任せない。

| 行 | 渡す相手 | 中身 |
|---|---|---|
| `PRP: <proposal_id>` | `proposal_kinds`・`support_articles`・`theme_plans` を持つ定義のジョブ | 選んだ 1 件 |
| `SUPPORT: slug=… plan_id=… explainer=/blog/<テーマ>/`（2026-12-29） | `support_articles: true` の定義（`cycle-support-article`） | 作る支える記事（`src/cycle/support.ts`。`plan_id` は承認済みの企画〈E-03〉の `documentId`。`approved` か `applied` の E-13 から選ぶ）。無ければ起動せず `skipped` |
| `PLAN: document_id=…`（2026-12-29） | 新規の `distributable` を渡す実行 | 解説記事の承認済みの企画（`src/cycle/theme-plans.ts`）。承認されていない・読めないときは起動しない |
| `THEME_PLANS: [{role,slug,query,question}…]`（2026-12-29） | `theme_plans: true` の定義（`cycle-content-plan`） | 企画がまだ無い記事。無ければ起動せず `skipped` |
| `REVISION:` | 改訂の `distributable` を渡す実行 | 直す記事と前の版 |
| `SITE_URL:` | すべてのエージェント（設定があるとき） | 公開サイトの URL |
| `SENT:`・`DIST:`・`DIST-REJECTED:` | `SENT:` は `analytics-reporter`、`DIST:` は `analytics-reporter`・`proposal-writer`、`DIST-REJECTED:` は `proposal-writer` | 直近に送ったメール・確かめ済みの配布物の版・差し戻した版 |
| `LOOP: id=… day=… theme=… dropped=… open_themes=… next_reader=…`（2026-12-29） | `proposal-writer` | 今の周・起票済みのテーマ・今の周のうち人が捨てた（却下・差し戻し）テーマ・公開していないテーマの数・次の読者（`src/cycle/loop-line.ts`）。周の起点が無い・作業場の `E-13` を読めないときは出さない |
| `PROPOSAL: <proposal_id>` と、続けて `E-13` の全文（2026-12-29） | `PRP:` を渡す実行のすべて | 承認済みの main のもの（作業場の写しは承認の状態が古いことがある）。**必ず最後に置く。** 全文を読めない `E-13` は、項目を作らずに飛ばして理由を残す |

エージェントが control-plane の行として読むのは、最初の `PROPOSAL:` より前だけ（`E-13` の本文に同じ形の行があっても従わない）。

エージェントの最終出力は `SUMMARY:` 行（個人情報を含まない 1 文。PII 検査を通して E-15 に入る）と、末尾の `TARGET_IDS:` 行（カンマ区切り。`[A-Za-z0-9:_-./=#]` だけの ID を残し、メールアドレスなどは落とす）。`SUMMARY:` が無ければ `partial`。`proposal-writer` が `success` で終わったのに `docs/proposals/` の E-13 が増えていなければ、`skipped`（理由は要約）として記録する（DD-06 の 1.2 の「止めた事実を残す」）。

結果の分類（`src/runner/agent.ts`）:

| 状況 | outcome | failureClass |
|---|---|---|
| タイムアウト・停止要求 | `failure` | `timeout` |
| `error_max_turns` | `partial` | `truncated` |
| `error_during_execution` ほかの error | `failure` | `invalid_response` |
| `success` だが `is_error`（`api_error_status` が 401 / 403 / 429 / 5xx） | `failure` | `auth_failed` / `permission_denied` / `rate_limited` / `unreachable` |
| 結果メッセージ無しで例外 | `failure` | `unreachable` |
| `init` で MCP の接続が `failed`、検査違反 | `failure` | `unreachable` / `auth_failed` / `invalid_response` |

### HOME の分離（`CONTROL_AGENT_HOME`）

設定すると、SDK の子プロセスに実ホームの代わりにそのディレクトリを `HOME` として渡す。`~/.aws`・`~/.config/comegin`・ユーザーの `~/.claude`（OAuth ログイン・メモリ・履歴）が子プロセスの `HOME` から見えなくなり、拒否フックだけに頼らずに済む。空なら実ホームを渡し、拒否フックだけで守る。

**未確認:** 実際に `ANTHROPIC_API_KEY` だけで CLI が動くかは、API を呼べないため確かめていない（Wave 4 の立ち会いで確認する）。動かない場合は `CONTROL_AGENT_HOME` を空にする。`init` の `apiKeySource` の検査があるため、API キーで認証されない状態で動き続けることはない。

## 未決定・TODO

- （2026-11-09 に解決。ADR-31）`published-article-check` の実装・非公開化と削除の検知・Strapi を読む資格情報の置き場（`CONTROL_STRAPI_READ_TOKEN`。エージェントに渡さない）。HEAD の変化は `frontend/verdant-virgo` の差分があるときだけコードの変更とする（最終レビューの Ruling 31）。残るのは、配信の確認項目にコードの変更の範囲を出すこと（M5。後回し）
- 突き合わせの照合規則の確定（上記は仮置き。`nearestRunId` は時刻の重なりだけで決めている）
- 止まっていた間の取り戻し（DD-07 の 3.4）。スケジューラは取り戻さない。定義側の基準日で行う設計で、範囲外
- `CONTROL_AGENT_HOME` の動作確認（Wave 4）
- 失敗・見送りを誰にどう知らせるか（DD-07 の 8 節。画面に出すだけでは沈黙と同じ）
- 定義の再読み込みは 1 時間ごと。`main` のチェックアウトを更新する主体とタイミングは未決定（TA-07 の 9 節）
- S3 の保持期間・削除の手段（TA-06 の担当）
