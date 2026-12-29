# 監視アプリ（next-js）

エージェントの定期実行・手動の起動・実行記録（E-15）・本番の設定の状況（`/setup-status`）を扱う、オンプレの管理画面。Next.js 16（App Router）に、サーバー側のライブラリ [`backend/control-plane`](../../backend/control-plane/README.md) を取り込み、**1 プロセス**で動かす。設計は `docs/RequirementDefinition/TA/07-onprem-control-plane.md`。

- **`127.0.0.1:3200` にだけバインドする**（`dev` / `start` が `-p 3200 -H 127.0.0.1`）。開発では ngrok で外から開いてよい（ADR-23。`BETTER_AUTH_URL` をその URL にすると、`next.config.ts` がそのホストを `allowedDevOrigins` に入れる）。**本番の常駐（`comegin-control`）は `http://127.0.0.1:3200` で開き、ngrok で外に出さない**（ブラウザで開く URL と `BETTER_AUTH_URL` が違うと `403 Invalid origin`。手順は `onprem/README.md` の「開く（監視アプリ）」）。Next.js の既定の 3000 は以前 Umami と衝突していたため 3200 を使う（Umami は ADR-25 で廃止したが、ポートは変えない）。
- **ログインは Google（Workspace）だけ**（Better Auth の Google プロバイダー。ADR-23）。メールとパスワードのログインは持たない。通すのは `hd`（`GOOGLE_HOSTED_DOMAIN`。既定 `comegin.com`）の ID トークンで、`email_verified` が true、かつ許可リスト `CONTROL_ADMIN_EMAILS`（カンマ区切り）にあるメールだけ。ユーザーは初回のログインで作られる。許可リストは要求ごと（API・コンソールのページ）にも確かめ、外したメールのセッションは次の要求で失効させる（API は 401、ページは `/login` へ）。Google の OAuth クライアントの作り方は `setup/manual-steps.md` の 7.2（承認済みのリダイレクト URI は `<BETTER_AUTH_URL>/api/auth/callback/google`）。
- ブラウザから Claude Code を直接呼ばない。指示はサーバー側（Route Handler）で受け、control-plane が Agent SDK を呼ぶ。ブラウザには経過と結果だけが返る。

## 起動

```bash
# 1. control-plane をビルドする（next-js は backend/control-plane の dist/ を読む）
(cd ../../backend/control-plane && pnpm install && pnpm build)

# 2. 環境変数ファイルを用意する（BETTER_AUTH_SECRET を生成する。冪等。値は表示しない）
dev/init-env.sh
#    CONTROL_MAIN_CHECKOUT・CONTROL_WORKTREE・GOOGLE_CLIENT_ID・GOOGLE_CLIENT_SECRET・CONTROL_ADMIN_EMAILS などは手で設定する（.env.example が正本）。
#    設定スクリプト（node setup/setup.mjs --target dev --only next-js）なら、~/.config/comegin/setup/dev.conf の値から書く

# 3. 開発サーバー
pnpm install
pnpm dev        # http://127.0.0.1:3200
```

`CONTROL_SCHEDULER_ENABLED` の既定は `false`（dev で誤って定期実行しないため）。`false` でもハートビートと S3 への写しの再送は動き、手動の起動は使える。control-plane の設定が不正でもサーバーは起動し、画面に原因（変数名と理由だけ）を出す。

```bash
pnpm typecheck   # next typegen && tsc --noEmit
pnpm lint
```

## E2E（`pnpm e2e`）

Playwright（`playwright.config.mts`。テストは `e2e/`）。**E2E 専用のインスタンスを `127.0.0.1:3201` で起動し、開発の監視アプリ（3200）とその記録・Google の資格情報・`ANTHROPIC_API_KEY` には触れない**（`e2e/support/sandbox.mjs`）。

- **サンドボックス**: 起動の前に、一時ディレクトリ（`$TMPDIR/comegin-next-js-e2e`）に E-15・ログイン用の SQLite・承認済み main の写し（テスト用の定期実行の定義 4 本とエージェント定義 1 本）・作業ツリーを作り直す。Next の `distDir` は `.next/e2e`（`next dev` は `distDir` の下でロックを取るため、3200 と並べて起動するには分ける。型の置き場は `tsconfig.json` の `include` に書いてある）。
- **境界（2026-10-25 にユーザーが決めた）**: オンプレの開発の Chatwoot は本物として読む（誤った書き込みの突き合わせ）。オンプレの外（Google・Anthropic・AWS・GitHub）は、環境変数を空文字で渡して繋がない（Next は既にある環境変数を環境変数ファイルで上書きしない。control-plane は空を未設定として扱う）。ブラウザの外への通信は fixture が止める。
- **ログイン**: Google の画面とトークンの交換は通さない。「Google でログイン」で認可の画面へ向かう URL を、Google に届く前に止めて `hd`・戻り先を確かめる。ログイン済みの状態は、サンドボックスの SQLite に本物の Better Auth でユーザーとセッションを作り、Cookie として渡す（`e2e/support/auth.mts`。結合テストの harness と同じ考え方）。
- **エージェントの起動**: `ANTHROPIC_API_KEY` が無いので、Agent SDK を呼ぶ前に「設定が無いため見送った」になる（Anthropic には届かない）。
- **テスト用データ**: 実行記録はテストの中で手動の起動から作る（1 ページを超える 51 件を含む）。Chatwoot の会話とエージェント専用ユーザーの送信は結合テストの補助（`integration/helpers/chatwoot.ts`）で作り、テストの終わりに消す。
- **前提**: `node setup/setup.mjs --target dev` が済み（Chatwoot の状態の値）、`backend/control-plane` の `pnpm build` が済んでいること。

## 構成

```
instrumentation.ts        サーバー起動時に 1 回だけ。NEXT_RUNTIME === "nodejs" のときだけ control-plane を start()
lib/control-plane.ts      globalThis に 1 つだけ持つ（instrumentation と Route Handler でモジュールの読み込みが別になるため）
lib/auth.ts               Better Auth。DB は CONTROL_DATA_DIR/auth.sqlite（E-15 の e15.sqlite とは別ファイル）
lib/session.ts            ログイン確認。ページは requirePageSession、Route Handler は guardApiRequest
lib/api.ts                Route Handler の共通処理（ログイン → control-plane → 例外の整理）
app/api/auth/[...all]     Better Auth
app/api/runs              GET 一覧 / POST 手動の起動
app/api/runs/events       GET 実行記録が変わった合図（SSE。中身は載せない。lib/run-events.ts）
app/api/runs/[runId]      GET 1 件
app/api/jobs              GET ジョブ一覧
app/api/miswrite-candidates  GET 誤った書き込みの候補
app/api/setup-status      GET 設定の状況 / POST 今すぐ確かめる（Origin の確認は guardApiRequest）
app/api/setup-status/doc  GET ?file=&heading= 手順書（承認済み main）の 1 節。許可されない・見つからないは 404
app/api/livekit/token     POST 音声 BI の LiveKit のトークン（I-34。LiveKit の標準のトークンの API の形。下の「音声 BI」）
app/login                 ログイン前の画面（components/layout/PublicLayout）
app/(console)/layout.tsx  ログイン後の外枠（components/layout/ConsoleLayout = AppLayoutToolbar）
app/(console)/<モジュール>/  画面（Server Component。データを読み、components/<モジュール>/ の View に渡す）
components/layout/        外枠・パンくず・ナビゲーション・Tools（routes.ts がパスから決める）
components/<モジュール>/   runs・jobs・miswrite-candidates（実行の詳細の表だけ）・setup-status。一覧・詳細の View と、Tools に出す help.tsx
components/voice/         音声 BI（LiveKit Components React。ブラウザだけで描く〈VoiceLoader の ssr: false〉）
lib/livekit/              カードの型と検証（cards.ts。エージェントの visual_output/cards.py と同じ形）・LIVEKIT_* の読み取り（server-config.ts）
components/{common,auth}/ モジュールをまたぐ部品（自動の読み直し・設定エラー・遷移）とログイン
lib/ids.ts                URL から受け取る ID の形の検査
```

- **Route Handler はすべてログイン必須**（未ログインは 401）。状態を変える要求（POST）は `Origin` が自分のホストと同じときだけ受ける（403）。
- 環境変数は `control-plane` の `loadControlPlaneConfig` が検証する。next-js は直接読まない（`BETTER_AUTH_*`・`GOOGLE_*`・`CONTROL_ADMIN_EMAILS` と `CONTROL_DATA_DIR` の解決〈`lib/auth.ts`〉と、音声 BI の `LIVEKIT_*`〈`lib/livekit/server-config.ts`〉だけ例外）。
- `next.config.ts` の `serverExternalPackages` に `control-plane` と `@anthropic-ai/claude-agent-sdk` を入れて、バンドルせず Node の `require` に任せる（`node:sqlite`・Agent SDK・AWS SDK を使うため）。`node:sqlite` は control-plane の側で開き、next-js には import しない。
- `next build` の間は `instrumentation.ts` は何も起動しない（`NEXT_PHASE`）。
- 開発サーバーを止めると、実行中のエージェントは打ち切られる。落ち方によっては run が `running` のまま残るが、次の起動時に `failure`（「プロセスの停止または再起動で中断された」）に確定する。

## UI

最小の UI。見た目には凝らない。UI は Cloudscape Design System（`@cloudscape-design/components`）で作る。Cloudscape のコンポーネントはクライアント側のフックを使うため、Server Component から直接使わず、`components/` の Client Component 経由にする。以前のスキャフォールドの Tailwind の CSS（`app/globals.css`）は使わないので削除した（`postcss.config.mjs` と Tailwind の依存はスキャフォールドのまま）。

ページのレイアウトは次の形にそろえる。モジュールを足すときは `app/(console)/<モジュール>/` と `components/<モジュール>/` を作り、`components/layout/routes.ts`（パンくず・ナビゲーション・Tools・contentType）に登録する。

```
App layout（AppLayoutToolbar。TopNavigation・SideNavigation・パンくず）
├─ 一覧: Table（時系列のデータは新しい順）
│  └─ 詳細: ContentLayout・KeyValuePairs・TextContent・子リソースの Table
│     └─ 編集: Form（更新の API があるリソースだけ。今は無い）
├─ 新規: Form
└─ Tools: HelpPanel（その画面の説明。見出しの「情報」でも開く）
```

| 画面 | 種類 | 内容 |
|---|---|---|
| `/` | - | `/runs` へ移る |
| `/setup-status` | 地図＋詳細 | 設定の状況（本番の設定の手順 P1〜P16・R1 が済んでいるか）。上に**実行の順番**（`setup/README.md` の「本番の段階」のコマンドの並び。行ごとに進める段階の状態と、更新が必要か確かめられない段階がある最初の行に「次に行う」。2026-11-09）、左に段階の地図（段階ごとの印）、右に選んだ段階の**コマンドと止まったときの操作**（終了コード 3 は同じコマンドを再実行・1 は `--from`）と項目（状態・だれが・止まる id・根拠。止まる id の項目は `setup/manual-steps.md` の早見表の行を出し、「更新が必要」なら最初から開く）。実行の順番・段階のコマンドはカタログ（`setup/status/steps.mjs` の `RUN_ORDER`・`commands`）、早見表は承認済み main から見るたびに読む（保存しない）。項目を開くと正本の手順書の節をその場で読んで描く（`react-markdown` ＋ `remark-gfm`。生の HTML は描かず、相対パスのリンクは文字で出す）。選んだ段階は `?step=P12`（無い・不正なら、更新が必要 → 警告 → 確かめられない → P1 の順で既定）。「今すぐ確かめる」は POST で、確認中は押せず、結果が入れ替わるまで自動で読み直す。`CONTROL_SETUP_STATUS_ENABLED` が `true` でない監視アプリ（開発）では理由の表示だけ |
| `/runs` | 一覧 | 実行記録（E-15）。新しい順に 50 件ずつ、`?outcome=` で絞り込み、`?before=<run_id>` でさかのぼる。最新のページの上に「毎日の運用」（`daily_manual: true` のジョブの今日の実行と「手動で起動」）が出て、実行記録が変わるたびに自動で新しくなる（下の注記）。「中身」の列は、その実行が書いた観測（E-12）の取得の結果（下の注記） |
| `/runs/[runId]` | 詳細 | 実行 1 件（概要・中身・要約）。子リソースは、この実行が書いた観測・対象にした（読んだ）観測（取得の結果・意味・Agent が書いた理由）、対象の ID、この実行に近い誤った書き込みの候補 |
| `/jobs` | 一覧 | 定期実行のジョブ。説明・段階（`stage`）・直近の実行と中身（実行記録が変わるたびに自動で新しくなる）。行の「手動で起動」でその場で起動する。上に `/runs` と同じ「毎日の運用」 |
| `/jobs/[jobId]` | 詳細 | 定義 1 件（画面からは変えない。ADR-18）。① 処理の概要（`overview`・段階）② 入出力（`io`・待つ／待たれるジョブ）・定義（Agent への指示 `prompt` を折りたたみで）③ Agent（役割の一文と Agent の画面へのリンク）④ 直近の結果と理由（中身・観測ごとの理由）。子リソースはこのジョブの実行記録（50 件）。「手動で起動」は確認を出してからその場で起動する |
| `/agents` | 一覧 | Agent（承認済み main の `.claude/agents/*.md`）。役割の一文と使うジョブの数（0 は「なし」。画面からは起動できない）。読めない定義は理由を上に出す |
| `/agents/[name]` | 詳細 | Agent 1 件。役割・モデル・接続先ごとのツール（参照／書き込み／不明。書き込みは赤）・使うジョブ・直近の実行（新しい 50 件の中の最大 5 件と中身）・手順（本文を `react-markdown` で） |
| `/voice` | 対話 | 音声 BI（2026-11-21）。オンプレの SEO の BI のエージェント（`backend/livekit-agent`）と声・チャットで話す。「開始」で接続し（自動では始めない）、接続直後に GSC・GA4 の要点のブリーフィング、そのあとは質疑。エージェントの状態と声の波形・マイク／カメラ／画面共有のボタン・文字起こしとチャット欄（`lk.chat`）・BI のカード（topic `comegin.bi.card`。表と Cloudscape のグラフ。数値はすべてツールの結果）。下の「音声 BI」 |
| `/login` | - | Google でのログイン（失敗すると `?error=` 付きで戻り、理由の種類はサーバーのログ `[auth] login refused: …` に残る） |

- **「毎日の運用」と一覧は、実行記録（E-15）が変わると自動で新しくなる**（2026-12-29）。control-plane が行の追加と確定を `subscribeRuns()` で知らせ、`GET /api/runs/events`（SSE）がブラウザに「変わった」とだけ送り、画面が読み直す（`components/common/RunEvents.tsx`）。定期実行・別のタブ・改善ループの画面からの起動も反映する。0:00（今日が変わる）と 8:00（夜間が終わる）にも読み直す。監視アプリの停止のときは、開いている接続をサーバーが閉じる（閉じないと `next start` が止まらない。`lib/run-events.ts`）
- **「中身」は、その実行が書いた観測（`fetch.correlation_id` が実行の相関 ID と一致する E-12）だけで決める**（2026-11-06。設計は `docs/superpowers/specs/2026-11-06-job-agent-info-design.md`）。実行が「成功」でも、取得に失敗した観測があれば「取得に失敗 M / N 件」と赤く出す。読んだだけの観測（`targetIds` にあるもの）は数えない。観測の理由（`fetch.note`）と要約はエージェントが書いた文なので、文字のまま出す（HTML・Markdown として解釈しない。500 文字を超えると折りたたむ。`components/common/AgentText.tsx`）
- **ジョブの説明（`overview`・`stage`・`io`）は `ops/schedules/*.yaml` の任意の欄**（`ops/README.md` の表）。書かれていなければ「（定義に書かれていない）」と出す
- **編集の画面は無い。** 境界の型（`backend/control-plane/src/contract.ts`）に更新の API が無く、ジョブの定義は承認済みの `main` から読むだけのため。更新の API ができたら `app/(console)/<モジュール>/[id]/edit/` に足す。
- **ログインの確認は各ページの `requirePageSession` で行う。** `(console)/layout.tsx` もセッションを読む（ユーザー名を出すため）が、レイアウトは画面遷移で再描画されないので、確認をレイアウトだけに頼らない。
- 開発サーバーで、Table の `StickyScrollbar` の class の hydration の不一致がコンソールに出ることがある（Cloudscape がスクロールバーの幅を SSR では 0 と見なすため。画面の動作には影響しない）。

## 音声 BI（`/voice`）

設計は `docs/superpowers/specs/2026-11-21-voice-seo-bi-design.md`（画面は 5.4、カードの型は 5.5）。部品は LiveKit Components React（`@livekit/components-react`・`livekit-client`）、トークンの署名は `livekit-server-sdk`。

- **トークン（`POST /api/livekit/token`）**: ログイン必須・同じオリジンだけ。identity はセッションのメール、ルーム名は `voice-<uuid>`、TTL は 10 分、権限は `roomJoin`・`canPublish`・`canSubscribe`・`canPublishData` だけ。クライアントが `participant_identity`・`room_name`・`participant_name` を送ると 400、`room_config` で頼むエージェントが `LIVEKIT_AGENT_NAME` と違うと 400。環境変数が足りなければ 500（ログには変数名だけ）。
- **マイク**: `echoCancellation` だけ有効。雑音の抑制と音量の自動調整はエージェント側（WebRTC の APM）で行うので、ブラウザでは切る（二重にかけない）。
- **SFU に届かないとき**は「SFU が停止中かもしれません（`node cloud/livekit-sfu.mjs start`）」と出す。トークンは SFU が止まっていても発行できる（接続の段で失敗する）。
- `@livekit/components-styles` は `components/voice/` からだけ読み込む（セレクタは `.lk-*`・`[data-lk-theme]` に閉じているので Cloudscape には効かない）。
- 音声と、聞かれたときの画面の 1 枚は OpenAI（米国）に渡る（ADR-33）。録音・録画はしない。

| 変数 | 内容 |
|---|---|
| `LIVEKIT_URL` | ブラウザが接続する SFU の URL。開発は `ws://127.0.0.1:7880`、本番は `wss://rtc.comegin.com` |
| `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` | トークンに署名する鍵（ブラウザには渡さない）。開発の SFU（`--dev`）は公開の固定値 `devkey` / `secret`。本番は SFU の SSM の値と同じ |
| `LIVEKIT_AGENT_NAME` | dispatch するエージェントの名前（任意。空なら既定 `comegin-seo-bi`。エージェントの `LIVEKIT_AGENT_NAME` と同じ値） |

`URL`・`KEY`・`SECRET` のうち 1 つでも欠けていれば `/voice` は「環境変数が設定されていません」を出す（ほかの画面には影響しない）。`URL`・`KEY`・`SECRET` は「1 つでも設定したら全部要る」の組（`setup/index.mjs` の `GROUPS`）。開発の設定スクリプト（`node setup/setup.mjs --target dev --only next-js`）は、空の項目に開発の SFU の固定値を書く（dev.conf の `LIVEKIT_*` は読まない）。本番（`--target prod` の段階 operate）は、`backend/livekit-agent` と共用の prod.conf の `LIVEKIT_*` を写す（鍵の組が無ければ書かない）。

開発で動かす手順:

```bash
# 1. 開発の SFU（livekit-server --dev。127.0.0.1:7880・7881/tcp・7882/udp）
(cd ../../backend/livekit-system && docker compose up -d)
# 2. エージェント（OpenSEO が 127.0.0.1:3001 で動いていること。環境変数は backend/livekit-agent/README.md）
(cd ../../backend/livekit-agent && uv sync && uv run src/agent.py dev)
# 3. 監視アプリを起動し（pnpm dev）、http://127.0.0.1:3200/voice で「開始」
```

**開発の `/voice` は `http://127.0.0.1:3200` から開く。** ngrok の URL（ADR-23）から開くと、ブラウザが `ws://127.0.0.1:7880` の SFU に届かない（SFU は手元の 127.0.0.1 だけで受け、WebRTC の UDP は ngrok を通らない）。

## 依存と pnpm の方針

`pnpm-workspace.yaml` に `minimumReleaseAge: 10080`・`trustPolicy: no-downgrade`・`blockExoticSubdeps: true` を設定している（他の自作プロジェクトと同じ）。`allowBuilds` はスキャフォールドのまま。除外を入れた場合は、その理由を `pnpm-workspace.yaml` のコメントに書く。

- `trustPolicyExclude` に 3 件（`eslint-import-resolver-typescript@3.10.1`・`semver@6.3.1`・`undici-types@6.21.0`。バージョンまで指定）を入れている。`eslint-config-next@16.3.5` の推移的依存で、既存のロックファイルにも含まれていた。2026-10-04 にユーザー判断で除外した。`eslint-config-next` を上げたら、まず除外を外して確かめる。`minimumReleaseAge` は緩めていない。
- **TODO（2026-10-07 以降）:** Cloudscape は 7 日の期間に収まる版（`@cloudscape-design/components` 3.0.1387・`global-styles` 1.0.70）に固定している。ユーザーが追加した版（3.0.1391 / 1.0.71）へ上げ直す。
- `control-plane` は `link:../../backend/control-plane`。`next.config.ts` の `turbopack.root` をリポジトリのルート（`frontend` と `backend` の親）にしているのは、Turbopack が root の外のファイルを解決しないため（link: の依存を読むには、プロジェクトと依存の親を root にする）。

## 未決定・TODO

- 画面から S3 の写しの再送を起動する操作は無い（起動時・10 分ごと・各実行の終了時に自動で再送する）
- 実行の打ち切り（キャンセル）の操作は無い（`timeout_sec` とプロセスの停止だけ）
- 定期実行の失敗・見送りを誰にどう知らせるか（DD-07 の 8 節）。画面に出すだけでは、見る人がいなければ沈黙と同じ
