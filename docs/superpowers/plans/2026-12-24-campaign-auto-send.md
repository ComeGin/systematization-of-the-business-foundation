# キャンペーンの自動送信（承認の OK で送る）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `email_campaign` の E-13 から「作成 → 改善ループの OK（送信の予約）→ 条件がそろったら監視アプリが Mautic で公開 → 送信の確認 → 結果の E-12 → 次の提案」が 1 周で回るようにする。合わせて、バウンスと苦情を Mautic の配信停止に返す `ses-feedback`（ADR-30）を作る。

**Architecture:** 送信は control-plane の builtin `campaign-send` だけが行い、資格情報は許可リスト付きの専用クライアントに閉じ込める。OK のときに画面の中身と同じ時点で作った「指紋」を送信の直前に作り直して比べ、変わっていたら送らない。SES のバウンス・苦情は EventBridge → SQS → Lambda で Mautic の DNC に返し、夜間の Mautic 停止はキューの再試行でまたぐ。

**Tech Stack:** TypeScript（Node 22・pnpm 11・vitest 5・zod 4）、AWS SAM（Lambda・SQS・EventBridge・CloudWatch）、Mautic REST API（OAuth2 client_credentials）、Next.js（監視アプリ）、setup の ESM モジュール（`setup/lib/core.mjs` の契約）。

**Spec:** `docs/superpowers/specs/2026-12-24-campaign-auto-send-design.md`（以下「設計書」。節番号はこの設計書のもの）

## Global Constraints

- 文書・コメント・画面の文言・スクリプトのヘルプは日本語。
- パッケージマネージャは pnpm 11（`npm` を使わない）。Node 22 以上。
- **ビルド（`pnpm build`・`sam build`）とデプロイ（`cloud/deploy.mjs`・`sam deploy`）は実行しない。** `pnpm typecheck` と `pnpm test`（単体）・`pnpm test:integration`（結合）は、この計画の手順として実行してよい（ユーザーが計画を承認した時点で、テストの作成と実行の明示の指示とみなす）。
- **git のコミットは実行しない**（`.claude/rules/git.md`）。各タスクの最後は「差分を確かめて止まる」。コミットはユーザーが行う。
- 秘密値の入った環境変数ファイル（`.env`・`.env.local`）・`samconfig.toml`・`secrets/` を読まない・書かない。変数を足すときは `.env.example` を直す。`grep -r` ではなく `rg` を使う。
- **設定の置き場**（ユーザーの条件）: 全体の設定スクリプトと手順は `setup/`、クラウドの設定は `cloud/`、オンプレの設定は `onprem/`。各製品の setup のモジュールは今の場所（`backend/mautic-system/dev/setup/`・`frontend/next-js/setup/` など）のまま。
- Mautic の更新は PATCH だけ（PUT を使わない）。
- E-12・E-13・E-15 の SUMMARY・画面・ログに個人情報（メールアドレス・氏名・個々のコンタクトの行動）を出さない。件数とセグメント名だけ。
- 送信の時間帯は **JST の毎日 9:00〜23:00**（設計書 6.2 の 1）。
- 送信先のセグメントは **`email-optin`** だけ（alias も同じ）。状態のキーは `MAUTIC_SEGMENT_ID_EMAIL_OPTIN`。
- 監視アプリの新しい変数: `CONTROL_MAUTIC_PUBLISH_CLIENT_ID`・`CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET`・`CONTROL_CAMPAIGN_SEND_READY`。エージェントの実行環境に渡さない。
- 本番の setup の新しい申告・状態: `MAUTIC_PROD_TRACKABLE_URLS_DONE`（申告）・`MAUTIC_PROD_SES_FEEDBACK_DONE`（状態）・`SES_PROD_MAIL_TYPE_MARKETING`（状態）。
- 周の項目の状態の名前はコードのもの（`preparing`・`awaiting_review`・`approved`・`executed`・`confirmed`・`rejected`・`failed_check`）。設計書の「draft」「pending_approval」はそれぞれ `preparing`・`awaiting_review` と読む。
- テストの書き方は既存に合わせる（正常系と異常系をファイルかブロックで分ける・名前の接頭辞「空入力:」「入力:」「サーバ:」・外部はモック・timeout 30 秒。結合テストは開発スタックを本物にし、外部 SaaS と AWS だけをモック）。

## Review Focus

1. **OK の後にメールの本文や送信先が変わったのに送ってしまう** → 指紋の比較で `failed_check`。指紋の欄に本文・件名・差出人・`lists`・`events` の `properties.email`・セグメントの `filters` が入っていることをテストで固定する（Task 8）。
2. **メールの公開は成功し、キャンペーンの公開で失敗した** → 送られていないので `approved` のまま理由を書き、次のきっかけでキャンペーンの公開だけをやり直す。メールが公開済みでも条件 4 を満たすとみなす（Task 9）。
3. **夜間に SES のバウンスが届き、Mautic が 503 を返す** → Lambda はそのメッセージを失敗として返し、キューに残る。何度やっても同じ 4xx はやり直さない（Task 1）。
4. **1 通のバウンスに宛先が複数ある・同じアドレスのコンタクトが Mautic に 2 件ある** → 宛先ごとに処理し、完全一致（大文字小文字を無視）のコンタクトすべてに DNC を付ける（Task 1）。
5. **送信の資格情報が、エージェントの環境変数やファイルツールから届く** → runner がエージェントに渡す環境から `CONTROL_MAUTIC_PUBLISH_*` が除かれていることをテストで固定する（Task 7）。

---

## ファイルの構成

| パス | 新規/変更 | 責務 |
|---|---|---|
| `backend/ses-feedback/`（`package.json`・`pnpm-workspace.yaml`・`tsconfig.json`・`Makefile`・`vitest.config.ts`・`vitest.integration.config.ts`・`.env.example`・`README.md`） | 新規 | faq-bot と同じ形の Lambda のパッケージ |
| `backend/ses-feedback/src/config.ts` | 新規 | 環境変数の検証（`MAUTIC_BASE_URL`・`MAUTIC_CLIENT_ID`・`MAUTIC_CLIENT_SECRET`） |
| `backend/ses-feedback/src/events.ts` | 新規 | SQS のメッセージ本文（EventBridge のイベント）→ 何をするか（副作用なし） |
| `backend/ses-feedback/src/mautic.ts` | 新規 | トークン・メールでのコンタクトの検索・DNC の追加 |
| `backend/ses-feedback/src/handler.ts` | 新規 | バッチの処理（`batchItemFailures` を返す） |
| `backend/ses-feedback/src/lambda.ts` | 新規 | 本番の入口（Secrets Manager から資格情報を読む） |
| `cloud/stacks/services/ses-feedback.yaml` | 新規 | 関数・キュー・置き場・ルール・ESM・アラーム |
| `cloud/stacks/ses.yaml`・`secrets.yaml`・`template.yaml` | 変更 | イベントの送り先・Secret 2 つ・入れ子のスタックの登録 |
| `cloud/deploy.mjs`・`cloud/setup/index.mjs`・`setup/tests/cloud/deploy.test.mjs`・`setup/lib/fix-guides.mjs` | 変更 | Lambda のパッケージの一覧に `backend/ses-feedback` |
| `backend/mautic-system/dev/setup/index.mjs`・`prod/index.mjs` | 変更 | セグメント `email-optin`・申告と確認 |
| `setup/setup.conf.example`・`setup/status/steps.mjs` | 変更 | 新しい申告と状況の項目 |
| `ops/schedules/cycle-campaign.yaml`・`campaign-asset-upload.yaml`・`campaign-send.yaml`（新規） | 変更/新規 | 毎日の運用 |
| `backend/control-plane/src/…`（Task 7〜12 に書く） | 変更/新規 | 送信のクライアント・指紋・`campaign-send`・きっかけ・画面のデータ・観測の行 |
| `frontend/next-js/…` | 変更 | 画面と setup |
| `.claude/agents/analytics-reporter.md`・`proposal-writer.md`・`campaign-planner.md` | 変更 | 観測・検査 16・送信の説明 |
| 文書（設計書 8 節の表） | 変更 | ADR-36 ほか |

---

### Task 1: `ses-feedback` の処理の本体（単体テストまで）

**Files:**
- Create: `backend/ses-feedback/package.json`・`pnpm-workspace.yaml`・`tsconfig.json`・`vitest.config.ts`・`vitest.integration.config.ts`・`Makefile`・`.env.example`
- Create: `backend/ses-feedback/src/config.ts`・`src/events.ts`・`src/mautic.ts`・`src/handler.ts`・`src/lambda.ts`
- Test: `backend/ses-feedback/tests/events.test.ts`・`tests/handler.test.ts`・`tests/mautic.test.ts`・`tests/lambda.test.ts`・`tests/config.test.ts`

**Interfaces:**
- Produces（Task 2・3 が使う）:
  - `parseFeedback(body: string): FeedbackAction` — `type FeedbackAction = { kind: "dnc"; reason: 1 | 2; recipients: string[]; emailId: number | null } | { kind: "ignore"; why: "transient" | "not_ses" | "invalid" }`
  - `class MauticDncClient { constructor(opts: { baseUrl: string; clientId: string; clientSecret: string; fetchImpl?: typeof fetch }); findContactIds(email: string): Promise<number[]>; addDnc(contactId: number, reason: 1 | 2, channelId: number | null): Promise<void> }` — 503・接続の失敗は `MauticUnavailableError`、それ以外の 4xx は `MauticRejectedError(status)` を投げる
  - `processBatch(records: SqsRecord[], deps: { client: Pick<MauticDncClient, "findContactIds" | "addDnc">; log?: (e: Record<string, unknown>) => void }): Promise<{ batchItemFailures: { itemIdentifier: string }[] }>` — `type SqsRecord = { messageId: string; body: string }`
  - `handler`（`src/lambda.ts`。SAM の `Handler: index.handler`）・`loadSecrets(client, prefix): Promise<{ clientId: string; clientSecret: string }>`（`MAUTIC_CLIENT_ID`・`MAUTIC_CLIENT_SECRET` を読む）

**決まっていること:**
- パッケージは `backend/faq-bot` を写す。`package.json` の `name` は `ses-feedback`、`bundle` は `esbuild src/lambda.ts … --outfile=dist-lambda/index.mjs --external:@aws-sdk/*`、devDependencies は faq-bot と同じ版（`@aws-sdk/client-secrets-manager`・`@types/node`・`esbuild`・`tsx`・`typescript`・`vitest 5.0.1`）、dependencies は `zod`。`pnpm-workspace.yaml` は faq-bot と同じ中身。`Makefile` のターゲットは `build-SesFeedbackFunction`。開発の入口（HTTP サーバー）は作らない（開発には SES が無い）。
- SQS のメッセージ本文は EventBridge のイベントの JSON。`source` が `aws.ses` で、`detail.eventType` が `Bounce` か `Complaint` のものだけを扱う。`detail.bounce.bounceType === "Permanent"` → 理由 `2`、それ以外のバウンス → `ignore`（`transient`）。`Complaint` → 理由 `1`。宛先は `detail.bounce.bouncedRecipients[].emailAddress` / `detail.complaint.complainedRecipients[].emailAddress`。
- `emailId` は `detail.mail.headers` の名前 `X-EMAIL-ID`（大文字小文字を無視。Mautic の `EmailModel.php:1117`・`CampaignSubscriber.php:283` が付ける）の値を整数にしたもの。無い・整数でなければ `null`。
- コンタクトの検索は `GET /api/contacts?search=email:<アドレス>&limit=10`（応答の `contacts` はオブジェクトの写像）を引き、`fields.all.email` が大文字小文字を無視して完全一致するものだけを残す（`integration/tests/helpers/mautic.ts` の `findContactsByEmail` と同じ）。
- DNC は `POST /api/contacts/{id}/dnc/email/add`、本文 `{ reason, channelId?, comments: "ses-feedback" }`（`channelId` は `emailId` があるときだけ。`LeadApiController.php:450` が受け取る）。DNC は同じものを付け直しても害が無い（再試行で二重になってよい）。
- トークンは `POST /oauth/v2/token`（client_credentials）。キャッシュし期限の 60 秒前に取り直し、401 で 1 回だけ取り直す（`backend/mautic-mcp/src/services/mautic-client.ts` の形）。タイムアウトは 1 回 10 秒。
- **ログに宛先のアドレスを出さない。** 1 メッセージ 1 行の JSON（`console.error`）で、`messageId`・`kind`・`reason`・`recipients`（件数）・`contactIds`・`emailId`・`outcome` だけ。
- メッセージの結果: `MauticUnavailableError` → `batchItemFailures` に入れる。`MauticRejectedError` → ログに `outcome: "rejected", status` を出して成功扱い。JSON でない本文・`aws.ses` でないもの → `ignore`（成功扱い）。宛先のどれか 1 つでも `MauticUnavailableError` なら、そのメッセージ全体を失敗にする（付け直しは害が無い）。

- [ ] **Step 1: パッケージの雛形を作り `pnpm install` する**

Run: `cd backend/ses-feedback && pnpm install`
Expected: `pnpm-lock.yaml` ができ、エラー無し。

- [ ] **Step 2: 失敗するテストを書く**

`tests/events.test.ts`（正常系）:
```ts
it("入力: 恒久的なバウンスは理由 2、宛先とメールの ID を返す", () => {
  const body = sesEvent("Bounce", { bounce: { bounceType: "Permanent", bouncedRecipients: [{ emailAddress: "a@example.com" }, { emailAddress: "b@example.com" }] } }, [{ name: "X-EMAIL-ID", value: "12" }]);
  expect(parseFeedback(body)).toEqual({ kind: "dnc", reason: 2, recipients: ["a@example.com", "b@example.com"], emailId: 12 });
});
it("入力: 苦情は理由 1", () => { /* complainedRecipients 1 件・X-EMAIL-ID 無し → { kind:"dnc", reason:1, recipients:[…], emailId:null } */ });
```
異常系: `"入力: 一時的なバウンスは何もしない"`（`{ kind: "ignore", why: "transient" }`）・`"入力: aws.ses でないイベントは何もしない"`（`not_ses`）・`"空入力: JSON でない本文は何もしない"`（`invalid`）・`"入力: X-EMAIL-ID が数でなければ null"`。
`tests/handler.test.ts`: `"サーバ: Mautic が 503 ならそのメッセージだけを失敗として返す"`（2 件のうち 1 件の `findContactIds` が `MauticUnavailableError` → `batchItemFailures` が `[{ itemIdentifier: "m1" }]`）・`"サーバ: 4xx は失敗にしない"`・`"入力: 一致するコンタクトがすべてに DNC を付ける"`（`findContactIds` が `[3, 7]` → `addDnc` が `(3,2,12)` と `(7,2,12)`）・`"入力: コンタクトが無ければ何もしない"`・`"ログに宛先のアドレスが出ない"`（`log` に渡った全行を `JSON.stringify` して `@` を含まない）。
`tests/mautic.test.ts`: 検索の URL（`search=email%3Aa%40example.com`）・大文字小文字を無視した完全一致の絞り込み・DNC の本文（`channelId` が `null` のときは本文に無い）・401 で 1 回だけ取り直す・503 と `fetch` の例外が `MauticUnavailableError`。
`tests/lambda.test.ts`: `loadSecrets` が `${prefix}/MAUTIC_CLIENT_ID`・`MAUTIC_CLIENT_SECRET` を読む、`SECRETS_PREFIX` が空なら例外、初期化に失敗したら次の呼び出しでやり直す（faq-bot の `tests/lambda.test.ts` と同じ形）。
`tests/config.test.ts`: `MAUTIC_BASE_URL` が https でも http でもなければ失敗、値を出さない。

- [ ] **Step 3: テストが失敗することを確かめる**

Run: `cd backend/ses-feedback && pnpm test`
Expected: FAIL（モジュールが無い）

- [ ] **Step 4: `src/` を実装する**

`config.ts` は faq-bot の `loadConfig` の形（失敗は変数名と理由だけを stderr に出して `process.exit(1)`）。`lambda.ts` は faq-bot の `createLambdaHandler` の形で、引数は SQS のイベント（`{ Records: SqsRecord[] }`）、戻り値は `processBatch` の結果。

- [ ] **Step 5: テストと型検査が通ることを確かめる**

Run: `cd backend/ses-feedback && pnpm test && pnpm typecheck`
Expected: PASS・エラー無し

- [ ] **Step 6: `README.md` を書き、差分を確かめて止まる**

README は faq-bot の README の形（何をするか・ADR-30・本番の流れ〈SES → EventBridge → SQS → Lambda → Mautic〉・モジュールの表・使い方・ログに出すもの）。`.claude/CLAUDE.md` の「自作（サービス）」の表に `backend/ses-feedback` の行を足す（本番は Lambda〈VPC の外〉・SQS から取りに行く・データの置き場を持たない）。
Run: `git status --short backend/ses-feedback .claude/CLAUDE.md`

---

### Task 2: `ses-feedback` の結合テスト（開発の Mautic）

**Files:**
- Create: `backend/ses-feedback/integration/global-setup.ts`・`integration/dnc.test.ts`・`integration/helpers/mautic.ts`

**Interfaces:**
- Consumes: Task 1 の `processBatch`・`MauticDncClient`

**決まっていること:**
- 開発の Mautic（`http://127.0.0.1:8000`）を本物として使う。資格情報は setup の状態ファイル（`~/.config/comegin/setup/dev.state.json`）から、ほかのパッケージの結合テストと同じ読み方で読む（`backend/faq-bot/integration/helpers/state.ts` を写す）。届かなければ global-setup で理由を出して止める。
- テストのコンタクトはメールが `it-ses-feedback-<乱数>@example.com`。最後に消す。
- SES のイベントは作った値（Task 1 のテストの `sesEvent` と同じ形）。

- [ ] **Step 1: テストを書く**

`"入力: 恒久的なバウンスでコンタクトに理由 2 の配信停止が付く"`（作ったコンタクトの `doNotContact` に `{ reason: 2, channel: "email" }` がある）・`"入力: 苦情で理由 1"`・`"入力: 同じイベントを 2 回処理しても配信停止は 1 つ"`・`"入力: 一時的なバウンスでは付かない"`・`"入力: Mautic に無いアドレスは失敗にしない"`（`batchItemFailures` が空）。

- [ ] **Step 2: 実行する**

前提: `node setup/setup.mjs --target dev --check` で mautic が ✓。
Run: `cd backend/ses-feedback && pnpm test:integration`
Expected: PASS。失敗したら Task 1 の実装を直す（Mautic の応答の形が想定と違えば、Task 1 のテストも合わせて直す）。

- [ ] **Step 3: 差分を確かめて止まる**

---

### Task 3: `ses-feedback` のクラウドの構成

**Files:**
- Create: `cloud/stacks/services/ses-feedback.yaml`
- Modify: `cloud/stacks/ses.yaml`（L10-11 のコメント・イベントの送り先）・`cloud/stacks/secrets.yaml`（faq-bot の Secret の後）・`cloud/template.yaml`（`FaqBotService` の後・ParameterGroups）・`cloud/deploy.mjs:37`・`cloud/setup/index.mjs:60-75`・`setup/tests/cloud/deploy.test.mjs:82`・`setup/lib/fix-guides.mjs:30`
- Modify: `cloud/README.md`（4.9 に節を足す。4.9.8 の L1053 の予告・5 節の TODO の SES の行 L1687 を直す）

**Interfaces:**
- Consumes: Task 1 の `index.handler`・`Makefile` の `build-SesFeedbackFunction`
- Produces: スタックの出力 `FunctionName`・`QueueUrl`・`DeadLetterQueueName`（Task 5 の setup の確認が CloudFormation の出力から読む）

**決まっていること:**
- `ses-feedback.yaml` の Parameters: `EnvName`・`SecretNamePrefix`・`MauticBaseUrl`（`^https://[^/]+$`）・`OpsAlertTopicArn`・`LogRetentionDays`（30）。
- Resources（論理 ID）:
  - `DeadLetterQueue`: `comegin-${EnvName}-ses-feedback-dlq`・`SqsManagedSseEnabled: true`・`MessageRetentionPeriod: 1209600`。
  - `Queue`: `comegin-${EnvName}-ses-feedback`・`SqsManagedSseEnabled: true`・`MessageRetentionPeriod: 345600`・`VisibilityTimeout: 1800`・`RedrivePolicy: { deadLetterTargetArn: DLQ, maxReceiveCount: 24 }`。
  - `QueuePolicy`: `events.amazonaws.com` の `sqs:SendMessage` を、`aws:SourceArn` がルールの ARN のときだけ許す。DLQ にも同じ（ルールのターゲットの置き場）。
  - `EventRule`: 既定のバス、`EventPattern: { source: ["aws.ses"], detail-type: ["Email Bounced", "Email Complaint Received"] }`、ターゲットは `Queue`・`DeadLetterConfig.Arn: DLQ`・`RetryPolicy: { MaximumEventAgeInSeconds: 86400, MaximumRetryAttempts: 185 }`。
  - `LogGroup`: `/aws/lambda/comegin-${EnvName}-ses-feedback`。
  - `SesFeedbackFunction`: `Metadata.BuildMethod: makefile`・`CodeUri: ../../../backend/ses-feedback`・`Handler: index.handler`・`nodejs22.x`・`arm64`・`MemorySize: 256`・`Timeout: 120`（10 件 × 2 宛先 × 10 秒の上限より長く、可視性タイムアウトより短い）・`ReservedConcurrentExecutions: 2`（WAF の `rate-limit-api` を食いつぶさない）・VPC 無し・環境変数 `NODE_ENV: production`・`MAUTIC_BASE_URL`・`SECRETS_PREFIX: ${SecretNamePrefix}/ses-feedback`・Policies は faq-bot と同じワイルドカードの `ReadOwnSecrets`（`…:secret:${SecretNamePrefix}/ses-feedback/*`）と `SQSPollerPolicy`・Events の `Type: SQS`（`BatchSize: 10`・`FunctionResponseTypes: [ReportBatchItemFailures]`）。
  - `DeadLetterAlarm`: `comegin-${EnvName}-ses-feedback-dlq`・`AWS/SQS` の `ApproximateNumberOfMessagesVisible`（DLQ）・`Maximum`・Period 300・Threshold 0・`GreaterThanThreshold`・`TreatMissingData: notBreaching`・`AlarmActions`/`OKActions` に `OpsAlertTopicArn`。説明文にアドレスを書かない。
  - `ErrorsAlarm`: faq-bot の `FaqBotErrorsAlarm`（`alarms.yaml` L275-292）と同じ形。ただし夜間の 503 は関数のエラーにならない（失敗を返すだけ）ことを説明文に書く。
- `ses.yaml`: `ConfigurationSetEventDestination`（`EventBridgeDestination.EventBusArn` は既定のバス `arn:${AWS::Partition}:events:${AWS::Region}:${AWS::AccountId}:event-bus/default`、`MatchingEventTypes: [BOUNCE, COMPLAINT]`、`Enabled: true`）。L10-11 の「決めていない」のコメントを ADR-30 の実装に書き換える。
- `secrets.yaml`: `SesFeedbackMauticClientId`・`SesFeedbackMauticClientSecret`（`comegin/${EnvName}/ses-feedback/MAUTIC_CLIENT_ID`・`MAUTIC_CLIENT_SECRET`。`DeletionPolicy: Retain`。説明は英語の Placeholder 文、faq-bot と同じ形）。
- `template.yaml`: `SesFeedbackService`（`Location: stacks/services/ses-feedback.yaml`、`MauticBaseUrl: !Sub https://${MktHost}`、`SecretNamePrefix: !GetAtt SecretsStack.Outputs.SecretNamePrefix`、`OpsAlertTopicArn: !GetAtt ObservabilityStack.Outputs.OpsAlertTopicArn`）。ParameterGroups には足すパラメータが無ければ触らない。
- `LAMBDA_PACKAGES` の 3 か所（`cloud/deploy.mjs`・`cloud/setup/index.mjs`・`setup/lib/fix-guides.mjs` の文字列）に `"backend/ses-feedback"` を足し、`deploy.test.mjs:82` の期待値も足す。
- `cloud/setup/index.mjs` の `HUMAN_SECRETS` に `{ name: "ses-feedback/MAUTIC_CLIENT_ID", required: false, hint: "ses-feedback 用の Mautic の API 資格情報（4.9.9）" }` と `MAUTIC_CLIENT_SECRET` を足す。
- `cloud/README.md` に `#### 4.9.9 バウンスと苦情を Mautic の配信停止に返す（ses-feedback。ADR-30）` を足す: 流れ・夜間の停止とキューの再試行・Mautic の API 資格情報を管理画面で作る手順（名前 `ses-feedback`）・Secret に入れる CLI・デプロイは人（`node cloud/deploy.mjs`）・動いたことの確かめ方（SES のメールボックスシミュレーター `bounce@simulator.amazonses.com` に送って DNC が付くこと。シミュレーターのアドレスは Mautic にコンタクトが無いので、テスト用のコンタクトを先に作る）・置き場にたまったときの扱い。

- [ ] **Step 1: テンプレートを書く**
- [ ] **Step 2: 検査する**

Run: `cd cloud && sam validate --lint -t template.yaml` と `sam validate --lint -t stacks/services/ses-feedback.yaml`（ビルドではない）
Expected: エラー無し。`sam` が無ければ `cfn-lint` で同じものを検査する。どちらも無ければその旨を報告に書く。

- [ ] **Step 3: setup のテストを通す**

Run: `cd setup && pnpm test -- tests/cloud/deploy.test.mjs`（setup のテストの走らせ方は `setup/README.md` に従う）
Expected: PASS

- [ ] **Step 4: 差分を確かめて止まる**

---

### Task 4: セグメント `email-optin`（開発・本番の setup）

**Files:**
- Modify: `backend/mautic-system/dev/setup/index.mjs:267-273`（定義）・`:408-418`（`ensureSegment`）・`:451`（`check`）
- Modify: `backend/mautic-system/dev/setup/prod/index.mjs:31`（`SETUP_RESULT_KEYS`）・`:107`（`check`）
- Test: `setup/tests/` の mautic のテスト（既存のファイルがあればそこに。無ければ `setup/tests/mautic/segment.test.mjs`）

**Interfaces:**
- Produces: `export const SEGMENT_EMAIL_OPTIN`・`export const SEGMENTS = [SEGMENT_MQL, SEGMENT_EMAIL_OPTIN]`・状態 `MAUTIC_SEGMENT_ID_EMAIL_OPTIN`（Task 7〜9 の control-plane と Task 12 の hooks が使う値。本番は setup の状態から `frontend/next-js/setup/prod/index.mjs` が写す〈Task 13〉）

**決まっていること:**
```js
export const SEGMENT_EMAIL_OPTIN = {
  stateKey: "MAUTIC_SEGMENT_ID_EMAIL_OPTIN", name: "email-optin", alias: "email-optin",
  description: "お知らせメールを希望した方（email_optin = true）。配信停止の方を除く",
  filters: [
    { glue: "and", field: "email_optin", object: "lead", type: "boolean", operator: "=", properties: { filter: "1" } },
    { glue: "and", field: "dnc_unsubscribed", object: "lead", type: "boolean", operator: "=", properties: { filter: "0" } },
    { glue: "and", field: "dnc_bounced", object: "lead", type: "boolean", operator: "=", properties: { filter: "0" } },
    { glue: "and", field: "dnc_manual_email", object: "lead", type: "boolean", operator: "=", properties: { filter: "0" } },
  ],
};
```
（配信停止の 3 つの項目名は Mautic の `ContactSegmentFilterDictionary.php:124-135` で確かめた。`properties.filter` の値の形〈`"1"`／`1`／`true`〉は開発の Mautic で作って読み戻し、管理画面のフィルターの表示が「はい」「いいえ」になることで確かめる。）
- `ensureSegment(ctx, token)` は `SEGMENTS` のそれぞれについて、alias で探し、無ければ作る（`isPublished: true`・`isGlobal: true`）。**既にあるときは `filters` を定義と比べ、違えば `ctx.warn` で「セグメント email-optin のフィルターが定義と違う（管理画面で直すか、消して setup をやり直す）」と出す**（送信の条件 6 が拒むので、ここでは書き換えない）。
- dev の `check` と prod の `check` の状態のキーの一覧、prod の `SETUP_RESULT_KEYS` に `MAUTIC_SEGMENT_ID_EMAIL_OPTIN` を足す。

- [ ] **Step 1: 失敗するテストを書く**（`ensureSegment` が 2 つ作る・既にあれば作らない・フィルターが違えば warn。`ctx.http` をモック）
- [ ] **Step 2: 失敗を確かめる** — Run: setup のテスト（該当ファイル）／Expected: FAIL
- [ ] **Step 3: 実装する**
- [ ] **Step 4: テストを通す** — Expected: PASS
- [ ] **Step 5: 開発の Mautic で作る**

Run: `node setup/setup.mjs --target dev --only mautic` の後 `node setup/setup.mjs --target dev --only mautic --check`
Expected: セグメント `email-optin` が作られ、`--check` が ✓。管理画面（`http://127.0.0.1:8000/s/segments`）でフィルターが 4 つ・「お知らせメールの受信の希望 = はい」になっていることを目で確かめる（画面の確かめはユーザーに頼んでよい）。

- [ ] **Step 6: 差分を確かめて止まる**

---

### Task 5: 本番の setup の申告と確認（クリックの追跡・メールの種類・`ses-feedback`・送信の資格情報）

**Files:**
- Modify: `backend/mautic-system/dev/setup/prod/index.mjs:58-75`（`nightEmailSteps`）・`:77-109`（`check`）・`:111-173`（`apply`）
- Modify: `setup/setup.conf.example:164-173`・`:216-221`
- Modify: `setup/status/steps.mjs:304-330`（P8）
- Test: `setup/tests/` の mautic-prod のテスト（既存があればそこ）

**Interfaces:**
- Consumes: Task 3 のスタック `SesFeedbackService` の出力・Secret の名前
- Produces: 状態 `MAUTIC_PROD_SES_FEEDBACK_DONE`・`SES_PROD_MAIL_TYPE_MARKETING`（値は `"yes"`）。申告 `MAUTIC_PROD_TRACKABLE_URLS_DONE`（prod.conf）。Task 13 が 3 つを見て `CONTROL_CAMPAIGN_SEND_READY` を決める

**決まっていること:**
- `nightEmailSteps` から「Disable trackable urls を Yes」の手順を外す。`MAUTIC_PROD_NIGHT_EMAIL_DONE` の意味は「配信停止の文言を夜間の停止に合わせた」に狭める（`setup.conf.example` のコメント・`check` の文・`steps.mjs` の題名を直す）。
- 新しい関数 `trackableUrlSteps(ctx)`: Configuration → Email Settings → Message Settings の「Disable trackable urls」を No にする・保存する・夜間はリンクが 503 になる（2026-12-24 のユーザーの決定）・prod.conf に `MAUTIC_PROD_TRACKABLE_URLS_DONE=yes` を書いて再実行。`apply` の最後の `night-email` の後に `if (!yes(ctx.value("MAUTIC_PROD_TRACKABLE_URLS_DONE"))) ctx.manual("trackable-urls", "メールのリンクのクリックの追跡を戻す", trackableUrlSteps(ctx))`。
- メールの種類: `apply` と `check` で `sesv2 get-account`（このモジュールが今 AWS を読むのと同じ道具。`settleAwsUnavailable` の扱いも同じ）を読み、`Details.MailType === "MARKETING"` なら状態 `SES_PROD_MAIL_TYPE_MARKETING=yes`。違えば `ctx.manual("ses-mail-type", …)` で `cloud/README.md` の 4.9.2 の手順を出して止まる。読めなければ check は `unknown`。
- `ses-feedback`: Secret の `comegin/prod/ses-feedback/MAUTIC_CLIENT_ID`・`MAUTIC_CLIENT_SECRET` に値があること（値は読まず `DescribeSecret` の有無と、`GetSecretValue` が空でないこと）と、スタックの出力 `FunctionName` があることを確かめ、そろえば状態 `MAUTIC_PROD_SES_FEEDBACK_DONE=yes`。無ければ `ctx.manual("ses-feedback", …)` で `cloud/README.md` の 4.9.9 を出して止まる。
- 送信の資格情報（設計書 7.3）: `apply` で `CONTROL_MAUTIC_PUBLISH_CLIENT_ID` が prod.conf に無ければ `ctx.manual("publish-client", …)`。手順: Mautic の管理画面で API 資格情報 `control-plane-publish` を作る・ほかの資格情報と共有しない・prod.conf に 2 つの値を書く。値の重複（`MAUTIC_CLIENT_ID`・`MAUTIC_RO_CLIENT_ID`・`MAUTIC_SETUP_CLIENT_ID`・`N8N_MAUTIC_CLIENT_ID`・`CONTROL_MAUTIC_CLIENT_ID`）は止める。
- 止まる順は「手で直すものは最後」（`apply` の L169 のコメント）に従い、`night-email` → `trackable-urls` → `ses-mail-type` → `ses-feedback` → `publish-client`。
- `setup.conf.example` に `MAUTIC_PROD_TRACKABLE_URLS_DONE=`（Mautic の節）と `CONTROL_MAUTIC_PUBLISH_CLIENT_ID=`・`CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET=`（L217-219 の後。コメントは「送信の資格情報。campaign-send だけが使う。エージェントには渡さない。設計書 7.3」）。
- `steps.mjs` の P8 に `P8.trackable-urls`（申告・`stopId: "mautic-prod:trackable-urls"`・`docs: cloud("4.11")`）・`P8.ses-mail-type`（`probe` は `mod("mautic-prod","apps")`・`docs: cloud("4.9.2")`）・`P8.ses-feedback`（`docs: cloud("4.9.9")`）・`P8.publish-client`（申告・`docs` は Task 15 で `onprem/README.md` に書く「監視アプリの送信の資格情報」の節）。

- [ ] **Step 1: 失敗するテストを書く**（申告が無ければ該当の stop id で止まる・あれば進む・MailType が TRANSACTIONAL なら止まる・MARKETING なら状態が付く。AWS とファイルはモック）
- [ ] **Step 2: 失敗を確かめる**
- [ ] **Step 3: 実装する**
- [ ] **Step 4: テストを通す**
- [ ] **Step 5: 差分を確かめて止まる**（本番に向けた `--check` は実行しない。人が行う）

---

### Task 6: 定期実行の定義（毎日の運用）

**Files:**
- Modify: `ops/schedules/cycle-campaign.yaml`・`ops/schedules/campaign-asset-upload.yaml`
- Modify: `ops/README.md`（L42-72 のジョブの表・L95-110 の時刻の表・L48 の「15 項目」）

**Interfaces:**
- Produces: なし（`campaign-send.yaml` は builtin の登録と同時に Task 10 で作る。先に作ると定義の検査が未登録の builtin で落ちるため）

**決まっていること:**
- `cycle-campaign.yaml`・`campaign-asset-upload.yaml`: `daily_manual: true` を足し、`enabled: false` のまま。冒頭のコメントと `overview` を「日中（Mautic の 7:50〜24:00）に毎日の運用から手動で起動する」に直す。`cycle-campaign.yaml` の冒頭の「`campaign-asset-upload`（06:00）が after で待つ」は実際の定義（`after: []`）と合わないので、「`cycle-campaign` の後に手で起動する」に直す。
- `ops/README.md`: 3 つの行を「手動」にし、`campaign-send` の行（送信の時間帯 9:00〜23:00・1 回 1 件・14 日に 1 通・配信の確認の後にも自動で判定）を足す。キャンペーンの公開から実際に届くまでの遅れ（本番の `mautic-cron` の `mautic:campaigns:trigger` の間隔。`cloud/stacks/services/mautic-cron.yaml` を読んで書く）を書く。

- [ ] **Step 1: 定義を書く**
- [ ] **Step 2: 定義の検査を通す** — Run: `cd backend/control-plane && pnpm test -- definitions`（定義を読み込む既存のテスト。名前は `tests/` を見て合わせる）／Expected: PASS
- [ ] **Step 3: 差分を確かめて止まる**

---

### Task 7: 送信の設定と、許可リストの送信のクライアント

**Files:**
- Modify: `backend/control-plane/src/config.ts:88-90`（生の変数）・`:279-295`（グループの検査）・`:137`・`:370-376`（出力）
- Create: `backend/control-plane/src/integrations/mautic-publish.ts`
- Modify: `backend/control-plane/tests/helpers/runner.ts:50`（`makeConfig`）
- Test: `backend/control-plane/tests/config.test.ts`・`tests/integrations/mautic-publish.test.ts`（新規）・`tests/runner/agent.test.ts:199-204`

**Interfaces:**
- Produces（Task 8〜12 が使う）:
  - `ControlPlaneConfig` に `mauticPublish: { baseUrl: string; clientId: string; clientSecret: string } | null`・`campaignSend: { ready: boolean; segmentId: number | null; hours: { from: number; to: number } }`
  - `class MauticPublisher { constructor(config: NonNullable<ControlPlaneConfig["mauticPublish"]>, signal?: AbortSignal); getRaw(resource: "emails" | "campaigns" | "segments", id: number): Promise<Record<string, unknown> | null>; segmentCount(id: number): Promise<number>; publish(resource: "emails" | "campaigns", id: number): Promise<void> }`
  - `assertAllowed(method: string, path: string, body: unknown): void`（許可リストの外なら `Error("送信のクライアントが許していない呼び出し: <method> <path>")`。本文は出さない）

**決まっていること:**
- 変数: `CONTROL_MAUTIC_PUBLISH_CLIENT_ID`・`CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET`（両方か、どちらも無しか。片方だけは起動時の例外。`CONTROL_MAUTIC_URL` が無いのに 2 つがあれば例外。読み取りの資格情報と同じ ID かどうかは本番の setup〈Task 13〉が止める。ここでは止めない〈開発の結合テストが同じ資格情報を使うため〉）、`CONTROL_CAMPAIGN_SEND_READY`（`yes` のときだけ `ready: true`）、`CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID`（正の整数。空は `null`）、`CONTROL_CAMPAIGN_SEND_HOURS`（`<from>-<to>`。既定 `9-23`。0 ≤ from < to ≤ 24。結合テストが `0-24` にするためだけに置く）。値は出さない。
- 許可リスト（ほかはすべて拒否。パスの数字は正の整数だけ）: `GET /api/emails/{id}`・`GET /api/campaigns/{id}`・`GET /api/segments/{id}`・`GET /api/stats/lead_lists_leads`（クエリは `MauticReader.getSegment` の件数の読み方と同じもの）・`PATCH /api/emails/{id}/edit` と `PATCH /api/campaigns/{id}/edit`（本文が `{"isPublished":true}` と深く等しいときだけ）。
- トークンは `MauticReader` と同じ取り方（client_credentials・60 秒前に更新・401 で 1 回だけ取り直す）で、キャッシュを共有しない（クライアント ID が違うのでキーは分かれるが、モジュールも分ける）。タイムアウトは 1 回 15 秒。
- runner がエージェントに渡す環境は今のまま（`PATH`・`HOME`・`ANTHROPIC_API_KEY` だけ）。テストで `CONTROL_MAUTIC_PUBLISH_CLIENT_ID`・`_SECRET` を `vi.stubEnv` して、渡らないことを足す。

- [ ] **Step 1: 失敗するテストを書く**

`tests/integrations/mautic-publish.test.ts`: `"入力: メールの公開は isPublished だけの本文で PATCH する"`（`fetch` のモックで `PATCH …/api/emails/12/edit`・本文 `{"isPublished":true}`）・異常系 `"入力: 許可リストの外のパスを拒否する"`（`assertAllowed("DELETE", "/api/emails/12/delete", undefined)`・`("POST", "/api/segments/new", {})`・`("PATCH", "/api/emails/12/edit", { isPublished: true, subject: "x" })`・`("PATCH", "/api/segments/3/edit", { isPublished: true })`・`("GET", "/api/contacts", undefined)` がすべて例外）・`"サーバ: 401 のとき 1 回だけトークンを取り直す"`。
`tests/config.test.ts`: 送信の ID だけ → 例外・URL 無しで送信の 2 つ → 例外・`CONTROL_CAMPAIGN_SEND_HOURS=24-9` → 例外・既定の `hours` が `{ from: 9, to: 23 }`。
`tests/runner/agent.test.ts`: 既存の「env は PATH・HOME・ANTHROPIC_API_KEY だけ」のテストの `stubEnv` に送信の 2 つを足す（期待値は変えない）。

- [ ] **Step 2: 失敗を確かめる** — Run: `cd backend/control-plane && pnpm test -- tests/config.test.ts tests/integrations/mautic-publish.test.ts tests/runner/agent.test.ts`／Expected: FAIL
- [ ] **Step 3: 実装する**（`makeConfig` に `mauticPublish: null`・`campaignSend: { ready: false, segmentId: null, hours: { from: 9, to: 23 } }` を足す）
- [ ] **Step 4: テストを通す** — 同じコマンド／Expected: PASS
- [ ] **Step 5: `pnpm typecheck` を通し、差分を確かめて止まる**

---

### Task 8: 指紋と、画面の中身（preview）の拡張

**Files:**
- Create: `backend/control-plane/src/cycle/fingerprint.ts`
- Modify: `backend/control-plane/src/contract.ts:363-379`（`campaign` の preview）
- Modify: `backend/control-plane/src/integrations/mautic.ts`（`MauticReader` に生の読み取り）
- Modify: `backend/control-plane/src/cycle/previews.ts:168-220`（`campaignPreview`）
- Modify: `backend/control-plane/src/builtin/cycle-collect.ts:54`・`:84-88`・`:253-276`（作り直しの経路）
- Modify: `backend/control-plane/src/cycle/service.ts:269-319`（`approveCycleItem`）
- Test: `tests/cycle/fingerprint.test.ts`（新規）・`tests/cycle/previews.test.ts`（新規）・`tests/builtin/cycle-collect.test.ts`（あれば追記、無ければ新規）

**Interfaces:**
- Consumes: Task 7 の `MauticPublisher.getRaw`
- Produces:
  - `interface CampaignSnapshot { email: { id: number; name: string; subject: string; fromName: string; fromAddress: string; replyToAddress: string; customHtml: string; plainText: string; emailType: string; isPublished: boolean }; campaign: { id: number; isPublished: boolean; lists: number[]; events: { type: string; email: number | null; triggerMode: string; triggerInterval: number | null; triggerIntervalUnit: string | null }[] }; segment: { id: number; alias: string; filters: { field: string; operator: string; filter: string }[] } }`
  - `snapshotFrom(email: unknown, campaign: unknown, segment: unknown): CampaignSnapshot | null`（形が合わなければ `null`）
  - `campaignFingerprint(s: CampaignSnapshot): string`（`isPublished` を除いた値を、キーを並べ替えた JSON にして SHA-256 の 16 進）
  - `MauticReader.getRaw(resource: "emails" | "campaigns" | "segments", id: number): Promise<Record<string, unknown> | null>`
  - `CampaignPreview` に `fromName: string`・`fromAddress: string`・`segmentId: number | null`・`fingerprint: string | null` を足す
  - `export const FINGERPRINT_CHANGED = "OK の後にメール・キャンペーン・セグメントのどれかが変わった"`（Task 9 が `failed_check` の理由に使い、`cycle-collect` が作り直しの目印に使う）

**決まっていること:**
- 指紋の欄は上の `CampaignSnapshot` の型のとおり（設計書 6.3）。`events` は `type`・`properties.email`（無ければ `channelId`）・トリガーの 3 つだけを、`order` の順に並べる。セグメントの `filters` は `field`・`operator`・`properties.filter`（文字列にそろえる）だけ。Mautic の API の応答で欄の名前が違えば、開発の Mautic で確かめて合わせる。**本文・件名・差出人・送信先・送るメールの対応のどれが変わっても指紋が変わる**ことをテストで固定する。
- `campaignPreview` は今の読み方に加えて、キャンペーンの `lists` がちょうど 1 つのときだけ `getRaw` の 3 つから指紋を作る。`lists` が 1 つでない・読めないときは `fingerprint: null`（画面の中身は今のとおり出す）。
- `approveCycleItem` は `campaign` で `fingerprint` が `null` なら拒む（「送信先のセグメントが 1 つでないか、Mautic を読めなかったので、OK できない」）。
- **作り直しの経路**（設計書 6.2 の後の段落。Claude の判断で形を決めた）: `cycle-collect` は、`failed_check` の `campaign` の項目のうち `stateReason` が `FINGERPRINT_CHANGED` で始まるものを、開いている項目と同じく作り直す。作り直したら `transitionIfUnchanged(itemId, ["failed_check"], "awaiting_review", "作り直した（OK をやり直す）", item.updatedAt)` で承認待ちに戻す。差し戻し（`rejected`）は今のまま終わり（取り消し）。

- [ ] **Step 1: 失敗するテストを書く**

`tests/cycle/fingerprint.test.ts`（正常系）: 同じ値なら同じ指紋・`isPublished` だけ違っても同じ指紋。（異常系）`"入力: 件名・本文・差出人・lists・送るメールの ID・セグメントのフィルターのどれかが変われば指紋が変わる"`（`it.each` で 1 欄ずつ変える）・`"空入力: 形が合わない応答は null"`。
`tests/cycle/previews.test.ts`: `lists` が 2 つなら `fingerprint` が `null`・1 つなら 64 文字の 16 進。
`tests/builtin/cycle-collect.test.ts`: `FINGERPRINT_CHANGED` の `failed_check` は作り直して `awaiting_review` になる・ほかの理由の `failed_check` は触らない・`rejected` は触らない。

- [ ] **Step 2: 失敗を確かめる** — Run: `cd backend/control-plane && pnpm test -- tests/cycle tests/builtin/cycle-collect.test.ts`／Expected: FAIL
- [ ] **Step 3: 実装する**
- [ ] **Step 4: テストを通す**
- [ ] **Step 5: `pnpm typecheck` を通し、差分を確かめて止まる**

---

### Task 9: 送信の判定と送る処理

**Files:**
- Create: `backend/control-plane/src/cycle/campaign-send.ts`
- Modify: `backend/control-plane/src/cycle/confirm.ts:115-129`（送った件数の記録）
- Test: `backend/control-plane/tests/cycle/campaign-send.test.ts`（新規）

**Interfaces:**
- Consumes: Task 7 の `MauticPublisher`・`config.campaignSend`、Task 8 の `snapshotFrom`・`campaignFingerprint`・`FINGERPRINT_CHANGED`、既存の `confirmExecutedItem(ctx, item, deps)`・`buildConfirmDeps(ctx, signal)`・`deployConfirmedUrls`（`urls.ts:50`）・`CycleStore.transition` / `transitionIfUnchanged`・`KvStore`
- Produces（Task 10・11・12 が使う）:
  - `type Blocker = { no: 1 | 2 | 3 | 4 | 7 | 8; text: string }`
  - `type SendOutcome = { itemId: string; proposalId: string | null; result: "sent" | "waiting" | "failed" | "already_published"; blockers: Blocker[]; reason: string | null; segmentCount: number | null }`
  - `evaluateSend(item: CycleItem, deps: SendDeps): Promise<{ kind: "send"; snapshot: CampaignSnapshot; count: number; emailPublished: boolean } | { kind: "wait"; blockers: Blocker[] } | { kind: "fail"; reason: string } | { kind: "already_published" }>`
  - `interface SendDeps { now: Date; hours: { from: number; to: number }; segmentId: number; publisher: Pick<MauticPublisher, "getRaw" | "segmentCount" | "publish">; httpStatus: (url: string, signal: AbortSignal) => Promise<number>; siteUrl: string; lastSentAt: (segmentAlias: string) => string | null; signal: AbortSignal }`
  - `runCampaignSend(ctx: EngineContext, signal: AbortSignal, opts?: { maxSends?: number }): Promise<{ outcomes: SendOutcome[]; summary: string }>`（`maxSends` の既定は 1）
  - kv のキー: `campaign-send:last:<segmentAlias>`（値は `sent_at` の ISO 8601 +09:00）・`campaign-send:sent:<itemId>`（値は JSON `{ sentAt, emailId, campaignId, segment, segmentCount, sentCount }`。`sentCount` は確認の処理が埋める。初めは `null`）

**決まっていること:**
- 条件の順と扱いは設計書 6.2 のとおり（0 番は Task 10 のジョブの見送り）。`wait`（待ち）は 1・2・3・7・8。`fail` は 5・6・9。4 番は 6.4 の最後の段落のとおり: キャンペーンが公開済みなら `already_published`（項目を `executed` にして確認へ回す）、メールだけが公開済みなら `emailPublished: true` で送る（メールの公開を飛ばす）。
- 1 番: `now` を JST に直した時刻 `h` が `hours.from ≤ h < hours.to`。
- 2 番: `linkUrl` のクエリを外した URL と配布ファイルの URL が `siteUrl` で 200（`confirmCampaign` の判定を関数に切り出して共用する）。
- 6 番: キャンペーンの `lists` が `[deps.segmentId]` に等しく、セグメントの `alias` が `email-optin`、`filters` に `email_optin` = `1`・`dnc_unsubscribed` = `0`・`dnc_bounced` = `0` がある（`backend/mautic-system/dev/setup/index.mjs` の `SEGMENT_EMAIL_OPTIN` と同じ。コメントでそこを指す）。
- 8 番: `lastSentAt("email-optin")` が `now` から 14 日以内なら待ち。
- 9 番: `campaignFingerprint(snapshot) !== item.preview.fingerprint` なら `fail`（理由は `FINGERPRINT_CHANGED`）。
- `runCampaignSend`: `cycles.listItemsByKind("campaign", ["approved"])` を `updatedAt` の古い順に。各項目は `transitionIfUnchanged(itemId, ["approved"], "approved", "送信を確かめている", item.updatedAt)` で取ってから判定する（取れなければ別の起動が扱っているので飛ばす）。
  - `wait` → `transition(itemId, ["approved"], "approved", "送信の予約中。そろっていない条件: " + blockers を「<番号> <文>」で「／」つなぎ)`。
  - `fail` → `transition(…, ["approved"], "failed_check", reason)`。
  - `send` → メールを公開（`emailPublished` なら飛ばす）→ キャンペーンを公開 → kv の 2 つを書く → `transition(…, ["approved"], "executed", "送った（<sent_at>）")` → `confirmExecutedItem(ctx, getItem(itemId), buildConfirmDeps(ctx, signal))`。キャンペーンの公開で例外 → `transition(…, ["approved"], "approved", "キャンペーンの公開に失敗した（次のきっかけでやり直す）")`。メールの公開で例外 → 同じく approved のまま「メールの公開に失敗した」。
  - 送った数が `maxSends` に達したら、残りは判定しない（状態も変えない）。
  - SUMMARY: 送ったとき「<proposalId> を送った（セグメント email-optin、<N> 件）」。送らなかったとき「送れる項目は無い（待ち <n> 件: 条件 <番号の一覧>）」。失敗があれば「失敗 <n> 件」を足す。個人情報を書かない。
- `confirmCampaign` が `isPublished` を確かめたとき、`campaign-send:sent:<itemId>` があれば `sentCount` を `getEmail` の値で書き直す（反映済みの判定は今のまま `isPublished` だけ）。

- [ ] **Step 1: 失敗するテストを書く**

`tests/cycle/campaign-send.test.ts`（`publisher`・`httpStatus` はモック、ストアは `tests/helpers/runner.ts` の `memoryStores`）:
- 正常系: `"入力: 条件がすべてそろえばメール→キャンペーンの順に公開し executed→confirmed にする"`（`publish` の呼び出しが `[["emails",12],["campaigns",5]]`、kv の `campaign-send:last:email-optin` が書かれる）・`"入力: 送れる項目が 2 つあっても 1 回で送るのは 1 つ"`。
- 異常系（`it.each`。1 条件ずつ欠く）: 時刻が 23:00 JST → 待ち（`no: 1`）・08:59 → 待ち・記事の URL が 404 → 待ち（2）・トークンが取れない → 待ち（3）・件数 0 → 待ち（7）・13 日前に送った → 待ち（8）・`email.send` の `email` が別の ID → `failed_check`（5）・`lists` が 2 つ／別の ID／フィルターに `email_optin` が無い → `failed_check`（6）・本文が変わった → `failed_check`（理由 `FINGERPRINT_CHANGED`）。どれも `publish` が呼ばれないこと。
- `"サーバ: キャンペーンの公開で失敗したら approved のまま、次はメールを飛ばしてキャンペーンだけ公開する"`。
- `"入力: キャンペーンが既に公開済みなら公開せず確認へ回す"`。
- `"入力: 別の起動が先に取った項目は飛ばす"`（`updatedAt` を変えてから呼ぶ）。
- `"SUMMARY にメールアドレスが出ない"`。

- [ ] **Step 2: 失敗を確かめる** — Run: `cd backend/control-plane && pnpm test -- tests/cycle/campaign-send.test.ts`／Expected: FAIL
- [ ] **Step 3: 実装する**
- [ ] **Step 4: テストを通す**
- [ ] **Step 5: `pnpm typecheck` を通し、差分を確かめて止まる**

---

### Task 10: builtin `campaign-send` と、配信の確認の後のきっかけ

**Files:**
- Create: `backend/control-plane/src/builtin/campaign-send.ts`・`ops/schedules/campaign-send.yaml`
- Modify: `backend/control-plane/src/contract.ts:76-91`（`BuiltinJob` に `"campaign-send"`）・`src/definitions/schedules.ts:14-30`（`BUILTIN_JOBS`）・`src/builtin/index.ts:18`・`:39`（`missingConfigFor`）・`src/cycle/service.ts:33-42`（`STAGE_JOB.publish` に `campaign-send`）
- Modify: `backend/control-plane/src/cycle/confirm.ts:195-208`（`confirmExecutedItem`）
- Modify: `backend/control-plane/tests/builtin/index.test.ts:16-32`・`tests/engine.test.ts:26-42`（一覧）
- Test: `tests/builtin/campaign-send.test.ts`（新規）・`tests/cycle/confirm.test.ts`（新規）

**Interfaces:**
- Consumes: Task 9 の `runCampaignSend`
- Produces: `export const campaignSend: BuiltinHandler`

**決まっていること:**
- `missingConfigFor("campaign-send")`: `config.mauticPublish` が無ければ「送信の資格情報（CONTROL_MAUTIC_PUBLISH_CLIENT_*）」、`config.campaignSend.segmentId` が無ければ「送信先のセグメントの ID（CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID）」、`config.siteUrl` が無ければ `SITE_URL`。
- `campaignSend` は `config.campaignSend.ready` が `false` なら `{ outcome: "skipped", summary: "送信の前提（バウンスと苦情の処理・メールの種類・クリックの追跡）が済んでいない", skipReason: 同じ文 }`。そうでなければ `runCampaignSend` を呼び、送った → `success`、待ちだけ・項目が無い → `success`（SUMMARY で分かる）、失敗がある → `partial`。`targetIds` は送った項目の `sent:email-optin:<itemId>`。
- `campaign-send.yaml`: `kind: builtin`・`builtin: campaign-send`・`enabled: false`・`daily_manual: true`・`cron: "0 10 * * *"`（形のため。使われない）・`stage: create`（`campaign-asset-upload` と同じ段の続き。`JobStage` を増やさない。Claude の判断）・`timeout_sec: 300`・`overview`・`io.reads`（周の項目・Mautic のメール／キャンペーン／セグメント・公開サイトの URL）・`io.writes`（Mautic のメールとキャンペーンの公開〈送信の開始〉・周の項目の状態・E-15）・`does_not_write`（Mautic のほかの記録・コンタクト）。ほかの builtin の yaml（`campaign-asset-upload.yaml`）の欄に合わせる。
- **配信の確認の後のきっかけ**: `confirmExecutedItem` が `deploy` の項目を `confirmed` にしたら、続けて `runCampaignSend(ctx, signal)` を呼ぶ（`ready`・資格情報・セグメントの ID がそろっているときだけ。例外は握りつぶさず `console.error` に出して、配信の確認の結果は変えない）。E-15 の実行記録は作らない（呼んだ側〈`cycle-collect`・「実行した」の確認〉の処理の中で起きる。送った記録は kv に残る）。`cycle-collect` の SUMMARY に、送ったときだけ「キャンペーン <proposalId> を送った」を足す（`confirmAndReflect` のループで `runCampaignSend` の戻り値の `summary` を集める）。

- [ ] **Step 1: 失敗するテストを書く**（`ready: false` で skipped・資格情報が無いと engine が見送る〈`missingConfigFor`〉・送ったら `targetIds` が `sent:email-optin:<itemId>`・deploy が `confirmed` になったら `runCampaignSend` が呼ばれる〈モジュールを `vi.mock`〉・deploy が `failed_check` なら呼ばれない・`campaign` の確認では呼ばれない）
- [ ] **Step 2: 失敗を確かめる** — Run: `cd backend/control-plane && pnpm test -- tests/builtin tests/engine.test.ts tests/cycle/confirm.test.ts`／Expected: FAIL
- [ ] **Step 3: 実装する**
- [ ] **Step 4: テストを通す。Task 6 の定義の検査ももう一度通す**
- [ ] **Step 5: `pnpm typecheck` を通し、差分を確かめて止まる**

---

### Task 11: 観測への行の受け渡し（`SENT:`）

**Files:**
- Create: `backend/control-plane/src/cycle/sent-lines.ts`
- Modify: `backend/control-plane/src/engine.ts:213-227`（`prepare` の agent の分岐）
- Test: `tests/cycle/sent-lines.test.ts`（新規）・`tests/engine.test.ts`

**Interfaces:**
- Consumes: Task 9 の kv `campaign-send:sent:<itemId>`
- Produces: `sentCampaignLines(ctx: Pick<EngineContext, "cycles" | "kv">, now: Date): string[]`

**決まっていること:**
- `cycles.listItemsByKind("campaign", ["confirmed"])` のうち kv `campaign-send:sent:<itemId>` があり、`sentAt` が `now` から 35 日以内のものを、`sentAt` の古い順に 1 行ずつ: `SENT: proposal_id=<proposalId> email_id=<emailId> campaign_id=<campaignId> segment=<segment> sent_at=<sentAt> article_path=<linkUrl のパス>`（設計書 7.6 の形のまま）。
- 足すのは `job.agent === "analytics-reporter"` のときだけ。`SITE_URL:` の行の後に空行をはさんでつなぐ。行が無ければ何も足さない。

- [ ] **Step 1: 失敗するテストを書く**（35 日を超えた送信は出ない・`confirmed` でない項目は出ない・`analytics-reporter` 以外のジョブのプロンプトに出ない）
- [ ] **Step 2: 失敗を確かめる** — Run: `pnpm test -- tests/cycle/sent-lines.test.ts tests/engine.test.ts`／Expected: FAIL
- [ ] **Step 3: 実装する**
- [ ] **Step 4: テストを通す**
- [ ] **Step 5: 差分を確かめて止まる**

---

### Task 12: 作成のフック・画面・結合テスト

**Files:**
- Modify: `backend/control-plane/src/runner/hooks.ts:24-34`（`GuardPaths`）・`:245-262`（`inspectCampaignPlanner`）と `GuardPaths` を作る所
- Modify: `backend/control-plane/src/cycle/service.ts:353-365`（`markCycleItemExecuted`）
- Modify: `backend/control-plane/src/cycle/commands.ts:152-195`（`campaignSteps`）・`src/cycle/stage-guide.ts:23-43`
- Modify: `backend/control-plane/src/contract.ts:398-415`（`CycleItem` に `campaignSend`）と、項目の一覧を組み立てる所（`service.ts` の view）
- Modify: `frontend/next-js/components/cycle/CycleItemPanel.tsx:95`・`:120-125`・`:266-275`・`frontend/next-js/components/cycle/ItemPreview.tsx:84-113`・`frontend/next-js/components/cycle/help.tsx:11`
- Modify: `backend/control-plane/integration/improvement-cycle.test.ts:138-160`・`:610-617`
- Test: `tests/runner/hooks.test.ts`・`tests/cycle/service.test.ts`（あれば追記、無ければ新規）・`tests/cycle/commands.test.ts`（同）

**Interfaces:**
- Consumes: Task 7 の `config.campaignSend.segmentId`、Task 9 の kv `campaign-send:sent:<itemId>`
- Produces: `CycleItem.campaignSend?: { sentAt: string; segmentName: string; segmentCount: number; sentCount: number | null } | null`・`GuardPaths.campaignSegmentId: number | null`

**決まっていること:**
- フック: `campaign-planner` がキャンペーンを作るとき、`lists` が `[{ id: campaignSegmentId }]`（ID の数の比較。文字列の数も許す）でなければ拒む（「キャンペーンの送信先は email-optin のセグメントだけ」）。`campaignSegmentId` が `null` なら拒む（「送信先のセグメントの ID が設定に無い」）。`GuardPaths` を作る所で `config.campaignSend.segmentId` を入れる。
- `markCycleItemExecuted` は `campaign` を拒む（「キャンペーンは監視アプリが送る。『実行した』は使わない」）。
- `campaignSteps` は ①（記事を公開）②（配信を待つ）だけにする（③ の Mautic で公開を消す）。`stage-guide.ts` の `draft`・`publish` の文を「OK で送信を予約し、記事の公開と配信の後に監視アプリが送る」に直す。
- 画面:
  - `campaign` の項目の OK は、確認のモーダルを出してから `approve()` する。文言は固定: 「OK を押すと、記事の公開と配信の後に、監視アプリがこの内容を送ります（毎日 9:00〜23:00）。送信は取り消せません」と、送信先のセグメント名と件数。モーダルは今の差し戻しの `Modal`（L306-333）と同じ部品。
  - `executable` の計算に `item.kind !== "campaign"` を足す。
  - `ItemPreview` の campaign に差出人（`fromName <fromAddress>`）を足す。`approved` のときは `stateReason`（「送信の予約中。そろっていない条件: …」）を目立つ形で出す。`campaignSend` があれば送信の時刻・セグメント・件数・`sentCount` を出す。
  - `help.tsx:11` の「公開・送信・配信は人が行います」を「記事の公開と配信は人が行い、キャンペーンの送信は OK の後に監視アプリが行います」に。
- 結合テスト（`improvement-cycle.test.ts`）: `cycleEnv()` に `CONTROL_MAUTIC_PUBLISH_CLIENT_ID`/`_SECRET`（開発では読み取りと同じ dev.conf の `MAUTIC_CLIENT_*` を使う）・`CONTROL_CAMPAIGN_SEND_READY: "yes"`・`CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID`（開発の状態の `MAUTIC_SEGMENT_ID_EMAIL_OPTIN`。無ければ global-setup が「Task 4 の setup を先に」と出して止める）・`CONTROL_CAMPAIGN_SEND_HOURS: "0-24"` を足す。キャンペーンの正常系（L610-617）を「OK → `runJob("campaign-send")` → 項目が `confirmed`・Mautic のメールとキャンペーンが `isPublished`」に書き換える（手で公開して「実行した」を押す流れを消す）。テストのキャンペーンの `lists` は開発の `email-optin`。送信は MailHog に届く。異常系に「OK の後にメールの件名を PATCH で変えると `failed_check`（理由 `FINGERPRINT_CHANGED`）になり、次の `cycle-collect` で承認待ちに戻る」を足す。

- [ ] **Step 1: 失敗するテストを書く**（フック: 別の ID・2 つ・`null` を拒む／`email-optin` だけを通す。service: `campaign` の「実行した」を拒む。commands: `campaign` の手順に Mautic の公開が無い）
- [ ] **Step 2: 失敗を確かめる** — Run: `cd backend/control-plane && pnpm test -- tests/runner/hooks.test.ts tests/cycle`／Expected: FAIL
- [ ] **Step 3: 実装する（control-plane → 画面）**
- [ ] **Step 4: 単体テストと型検査を通す** — Run: `cd backend/control-plane && pnpm test && pnpm typecheck`、`cd frontend/next-js && pnpm typecheck`／Expected: PASS・エラー無し
- [ ] **Step 5: 結合テストを通す**

前提: 開発スタックが動いている（`node setup/setup.mjs --target dev --check`）・Task 4 で `email-optin` ができている。
Run: `cd backend/control-plane && pnpm test:integration -- integration/improvement-cycle.test.ts`
Expected: PASS（MailHog〈`http://127.0.0.1:8025`〉にテストのメールが届く）

- [ ] **Step 6: 画面を目で確かめる**

監視アプリの E2E のインスタンス（3201）か開発の 3200 で、`campaign` の項目の OK のモーダル・予約中の表示・「実行した」が出ないことを確かめる（ブラウザでの確かめは `run` スキルか Playwright の MCP を使う。サーバーの起動はユーザーに確かめてから）。

- [ ] **Step 7: 差分を確かめて止まる**

---

### Task 13: 監視アプリの setup（本番の環境ファイル）

**Files:**
- Modify: `frontend/next-js/setup/prod/index.mjs:533-534`（`CYCLE_IDS`）・`:629-714`（`cycleSettings`）・header L51
- Modify: `frontend/next-js/.env.example:112-117`
- Modify: `frontend/next-js/setup/index.mjs:37`（`GROUPS`）
- Test: `setup/tests/` の next-js の prod のテスト（既存があればそこ）

**Interfaces:**
- Consumes: Task 4 の状態 `MAUTIC_SEGMENT_ID_EMAIL_OPTIN`、Task 5 の状態 `MAUTIC_PROD_SES_FEEDBACK_DONE`・`SES_PROD_MAIL_TYPE_MARKETING`・申告 `MAUTIC_PROD_TRACKABLE_URLS_DONE`
- Produces: 環境ファイルの `CONTROL_MAUTIC_PUBLISH_CLIENT_ID`・`CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET`・`CONTROL_CAMPAIGN_SEND_READY`・`CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID`（Task 7 の `config.ts` が読む）

**決まっていること:**
- `CYCLE_IDS` に `"mautic-publish"` を足す。`cycleSettings` の Mautic の塊の後に: 送信の 2 つは「両方そろう／両方空」以外は stop、どちらも空なら warn（「送信の資格情報が無いので campaign-send は送らない」）、`CONTROL_MAUTIC_URL` が空なのに送信の 2 つがあれば stop、ID がほかの資格情報（今の重複の一覧＋`CONTROL_MAUTIC_CLIENT_ID`）と同じなら stop。
- `CONTROL_CAMPAIGN_SEND_READY` は、`ctx.state.get("MAUTIC_PROD_SES_FEEDBACK_DONE") === "yes" && ctx.state.get("SES_PROD_MAIL_TYPE_MARKETING") === "yes" && yes(ctx.value("MAUTIC_PROD_TRACKABLE_URLS_DONE"))` のときだけ `"yes"`、ほかは `""`。欠けた前提は warn に名前だけを出す（設計書 6.2 の 0）。
- `CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID` は `ctx.state.get("MAUTIC_SEGMENT_ID_EMAIL_OPTIN") ?? ""`。
- `.env.example` に送信の節を足す（コメント: 管理者の権限になる・campaign-send だけが使う・許可リストのクライアント・エージェントに渡さない・片方だけなら起動時に例外）。開発の `GROUPS` に `"Mautic の送信": ["CONTROL_MAUTIC_PUBLISH_CLIENT_ID", "CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET"]` を足す（開発は dev.conf に書けば写す。`OPTIONAL_KEYS` に 4 つを足す）。開発の `CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID` は dev の状態から写す。

- [ ] **Step 1: 失敗するテストを書く**（前提が 1 つでも欠ければ READY が空・3 つそろえば `yes`・送信の ID の重複で stop・片方だけで stop）
- [ ] **Step 2: 失敗を確かめる**
- [ ] **Step 3: 実装する**
- [ ] **Step 4: テストを通す**
- [ ] **Step 5: 差分を確かめて止まる**

---

### Task 14: エージェントの定義（観測・検査 16・作成）

**Files:**
- Modify: `.claude/agents/analytics-reporter.md`（L10-13 の禁止・L139 の後に `### 6.`・L176 は変えない）
- Modify: `.claude/agents/proposal-writer.md`（L3・L38・L42・L44・L64 の「15」→「16」、L63 に検査 16 の行、L115-120 の `email_campaign`）
- Modify: `.claude/agents/campaign-planner.md`（L3・L10・L22-29・L103・L150）
- Modify: `ops/schedules/daily-observe-analytics.yaml`（プロンプトに Mautic のメールの範囲）・`daily-propose.yaml`（L2・L17・L29）・`monthly-analysis.yaml`（L17・L24）
- Modify: `docs/proposals/README.md`（`email_campaign` の説明）

**Interfaces:**
- Consumes: Task 11 がプロンプトの末尾に足す行 `SENT: proposal_id=<id> email_id=<n> campaign_id=<n> segment=email-optin sent_at=<ISO8601 +09:00> article_path=<path>`

**決まっていること:**
- `analytics-reporter.md` の `### 6. メールのキャンペーン`: `SENT:` の行 1 本ごとに E-12 を 1 つ。`target_ref: "mautic_email:<email_id>"`。指標は設計書 7.6 の表の 7 つ（`EMAIL-sent`・`EMAIL-open-rate`・`EMAIL-click-rate`・`EMAIL-unsubscribe-rate`・`EMAIL-bounce-rate`・`EMAIL-sessions`・`EMAIL-cv`）。期間は `sent_at` から 30 日（今日〈JST〉の 3 日前の終わりが先ならそこまで）で、本文に「送信から N 日」。`mautic_query_stats` で読む表と条件（`email_stats` の `email_id`・`is_read`・`is_failed`、`lead_donotcontact` の `channel = 'email'`・`channel_id`・`reason`、クリックは `page_hits` の `email_id`〈2026-12-24 より前の送信は追跡が無効なので空〉）。`EMAIL-sessions` は GA4 の traffic_acquisition を `sessionCampaignName = <proposal_id>` で読み、取れなければ `source_medium = mautic / email` とランディングのパスで代え、どちらかを本文に書く。`EMAIL-cv` は Mautic のフォーム送信の `page_url` が `article_path` のもの（畳み込みは 2 節と同じ）。夜間のクリックが数えられないこと・開封率は参考値であることを本文に必ず書く。`SENT:` が無ければメールの E-12 を書かない。禁止事項に「メールの個票（だれが開いた・押した・停止した）を書かない。`email_stats` の行は数えるだけ」を足す。実際の表名・列名は Task 11 の結合テストの後、開発の Mautic で `mautic_query_stats` を引いて確かめ、違えば直す。
- `daily-observe-analytics.yaml` のプロンプトの「取得の範囲」に「Mautic のメール: プロンプトの末尾の `SENT:` の行のキャンペーンだけ。期間は送信日から 30 日（上の 35 日とは別）」を足す。`io.reads` に Mautic のメールの集計を足す。
- `proposal-writer.md` の検査 16（L63 に足す行）: `| 16 | 同じセグメントへの email_campaign の歯止め: 直近 14 日以内の EMAIL-* の E-12（measured_at が最新の 1 件）で、EMAIL-sent ≥ 50 なら EMAIL-unsubscribe-rate > 1% か EMAIL-bounce-rate > 5%、EMAIL-sent < 50 なら配信停止 2 件以上かバウンス 3 件以上。または送信日が 14 日以内の EMAIL-* の E-12 がある | 止める（SUMMARY に「検査 16 で止めた」） | 設計書 7.7・DA-02 |`。`email_campaign` の段落（L115-120）: 送り先は `segment:email-optin#<slug>` だけ・`expectation.metric` は `EMAIL-click-rate`（CV の提案は `EMAIL-cv`）・`baseline` は同じセグメントの直近の値か `null`（初回と本文に書く）・`evidence[]` に直近の `EMAIL-*` の E-12・開封率は参考値・L119 を「OK の後、記事の公開と配信が済むと監視アプリが送る」と `rollback.procedure` の文（設計書 7.7）に。
- `campaign-planner.md`: 公開・送信は自分ではしないことは変えない。L10 と L150 の「公開は人が行う」を「OK の後、記事の公開と配信が済むと監視アプリが送る」に。L22-29 に「送信先は `email-optin` だけ。ほかのセグメントは作成のフックが拒む」を足す。夜間のリンクの扱い（設計書 7.8 の最後）は `docs/BasicDesign/DesignSpec/website/01-content-spec.md` を読んで決め、決めた内容を本文に 1 行で書く。
- 「15 項目」の文字列は `rg -n "15 項目" .claude ops backend/control-plane/integration` で残りを探して「16 項目」にする（過去の設計書・計画は直さない）。

- [ ] **Step 1: 定義を直す**
- [ ] **Step 2: 定義の検査を通す** — Run: `cd backend/control-plane && pnpm test -- definitions`／Expected: PASS
- [ ] **Step 3: 差分を確かめて止まる**

---

### Task 15: 文書

**Files:** 設計書 8 節の表のすべて（`docs/RequirementDefinition/AA/05-application-decisions.md`〈ADR-36 の追加・ADR-31 の注記・ADR-30 を実装済みに・一覧表〉、`AA/04-recursive-improvement-loop.md`、`DA/02-metrics-and-kpi.md`〈4.2 の表の後に `EMAIL-*` の 7 行。6 列の形。状態は「実装済み（2026-12-24。未コミット）」。検査 16 のしきい値の根拠〉、`BA/04-business-processes.md`、`TA/07-onprem-control-plane.md`、`TA/06-aws-runtime.md`、`docs/superpowers/specs/2026-11-09-improvement-cycle-design.md`〈注記だけ〉、`cloud/README.md`〈4.9.2 のメールの種類・4.11 のクリック〉、`onprem/README.md`〈監視アプリの変数・本番の最初の 1 通の確かめ方〉、`setup/00-setup-overview.md`、`backend/control-plane/README.md`）

**決まっていること:**
- ADR-36 は ADR-35 の形（背景・決定・帰結・却下した案〈A・C・B2〉）で、決定はユーザーの決定（設計書 5 節）をそのまま書く。
- ADR-30 の決定に「EventBridge のルールのターゲットは SQS。Lambda はイベントソースマッピングで取りに行く（2026-12-24。夜間の停止をまたぐため）」を、帰結に「キュー（保持 4 日）を宛先のアドレスが通る」を足す。
- `onprem/README.md` の本番の最初の 1 通: 送信先が少ないうちに、画面の件数と Mautic のメールの `sentCount` が合うこと・MailHog ではなく実際の受信箱に届くこと・リンクを押すと `utm_campaign` 付きで記事に着くこと・配信停止のリンクで DNC が付くこと、を確かめる手順。
- `setup/00-setup-overview.md` の本番の手順に、Task 5 の 5 つの止まりどころの順番と、人の作業（Mautic の API 資格情報 2 つの作成・Secret への入力・SES のメールの種類の変更・クリックの追跡を戻す・`node cloud/deploy.mjs`）を足す。

- [ ] **Step 1: 文書を直す**
- [ ] **Step 2: 古い記述が残っていないか探す** — Run: `rg -n "公開（送信）は人|Mautic のクリックの数はどこでも使っていない|ses-feedback.*未着手|実装は未着手" docs cloud onprem setup ops .claude --glob '!docs/superpowers/**'`／Expected: 直した後の文だけが出る
- [ ] **Step 3: 差分を確かめて止まる**
