# 構築の全体手順と、人が行う作業（開発 → 本番）

設定の手順が `setup/`（設定スクリプト）・`cloud/`（AWS の IaC）・`onprem/`（オンプレの本番）・`middleware/n8n/provision/` に分かれていて、
**どの順で、だれが、何をするか**が 1 か所で見えなかった。この文書はその**順番と分担の地図**で、細かい手順は各 README（正本）に任せる。
各手順の「詳細」の列から、正本の節に飛ぶ。

**置き場所の決まり（2026-11-02。ユーザーの決定）**: 全体の設定スクリプトとこの地図・開発環境の手順は `setup/`、クラウド（AWS）の設定の手順は `cloud/`、オンプレの本番の設定の手順は `onprem/` に置く。以前は `docs/runbooks/` にこの文書が、`setup/manual-steps.md` の 8 節に本番の手順があった。

パスはリポジトリのルートからの相対。節は次のように書く: `cloud/README.md` の節は「cloud 4.8」、`setup/manual-steps.md` の節は「manual 7.2」、`onprem/README.md` の節は「onprem「本番の n8n」」（見出しの名前）。

## 0. 読み方

### だれが行うか（ラベル）

| ラベル | 意味 |
|---|---|
| **自動** | 設定スクリプト（`setup/setup.mjs`・`setup/frontend.mjs`）が行う。人は実行するだけ |
| **人・端末** | 人が**自分の端末**でコマンドを打つ。AWS への書き込み（デプロイ・Secret・Lambda の呼び出し）・秘密値の受け渡し・`/etc` への書き込み。**Claude Code には行わせない**（cloud 2 の「デプロイは運用者が実行する」） |
| **人・画面** | 管理画面や外部サービス（Google Cloud・SES・GA4 など）での操作 |
| **判断** | R1 が決める（決めるまで既定のまま動く） |

### 見落としやすい 3 種類の手順

- **〔未検査〕**: 設定スクリプトが**確かめない**手順。済ませていなくてもスクリプトは先へ進む（か、別の名前で止まる）ので、この文書の順で自分で済ませる。一覧は [4 節](#4-設定スクリプトが確かめる範囲)
- **〔警告〕**: スクリプトが読み取りで確かめ、済んでいなければ `!` と**詳しい手順**を出して **`yes` の入力を待つ**手順（2026-11-10 から。`yes` 以外なら終了コード 3 で止まる）。済ませてから `yes`、今は済ませられない（公開サイトの配信の後に行う SES の申請など）と判断したときだけ、済ませずに `yes` で進めてよい。**変数・キー・ファイルの削除の `!`（`prod.conf` の初期設定用の値・IAM の古いキー・作業ツリーの `.env.production`）だけは聞かずに進む**。詳しくは `setup/README.md` の「「!」の確認」
- **〔申告〕**: スクリプトが外から確かめられないので、人が `prod.conf` に `...=yes` を書いて「済んだ」と伝える手順。書いたら信じて進むので、**済ませてから書く**。一覧は [5 節](#5-申告制のフラグprodconf)

### 設定スクリプトの基本の動き

```bash
node setup/setup.mjs --target <dev|prod> [--phase <段階>] [--check]
```

- 止まったら（終了コード 3）、表示された手順を行い、**同じコマンドを実行し直す**。済んだ手順は飛ばす。
- `!` と手順が出て `yes` を求められたら、手順を済ませてから `yes` と入力する（`yes` 以外は止まる。apply は端末から実行する。`setup/README.md` の「「!」の確認」）。
- 止まったときの表示の id（例 `cloud:secrets`）は、[`setup/manual-steps.md`](manual-steps.md) の 0 節の早見表で引ける（本番の id は、そこから `cloud/README.md` の 7 節・`onprem/README.md` に飛ぶ）。
- 人が書く値は `~/.config/comegin/setup/<dev|prod>.conf`（600）。スクリプトが作った値は `<dev|prod>.state.json` に入り、`--show <KEY>` で見る。

## 1. 文書の地図（どれが何の正本か）

| 文書 | 正本としての中身 | いつ読むか |
|---|---|---|
| **この文書**（`setup/`） | 全体の順番・分担・見落としやすい手順 | 最初と、迷ったとき |
| [`setup/README.md`](README.md) | 設定スクリプトの使い方・モジュールの一覧・本番の 6 段階 | スクリプトを実行するとき |
| [`setup/manual-steps.md`](manual-steps.md) | スクリプトが止まったときの操作の早見表（全部の id）と、開発環境・Google（GA4・OpenSEO）の操作 | スクリプトが止まったとき |
| [`cloud/README.md`](../cloud/README.md) | AWS の構成・費用・デプロイと運用のコマンド（4.1〜4.20。4.20 は音声 SEO BI の SFU）、**本番のクラウドで止まったときの操作（7 節。AWS のデプロイ・admin-auth・Chatwoot・Mautic）** | 本番の AWS を触るとき |
| [`onprem/README.md`](../onprem/README.md)・[`onprem/wireguard/README.md`](../onprem/wireguard/README.md) | オンプレの本番の Strapi・n8n・WireGuard の立ち上げ、**監視アプリ（改善ループ）の本番、OpenSEO と音声 SEO BI エージェントの常駐、本番のオンプレで止まったときの操作（本番の MCP・MCP の dist・本番の n8n）** | 本番のオンプレを上げるとき |
| [`middleware/n8n/provision/README.md`](../middleware/n8n/provision/README.md) | n8n の資格情報・ワークフロー・Webhook の作成（本番は設定スクリプトの `n8n-prod` が呼ぶ） | n8n の取り込みの中身を知りたいとき |
| [`docs/runbooks/01-onprem-verification.md`](../docs/runbooks/01-onprem-verification.md) | 開発環境での動作確認（Wave 4） | 開発環境を確かめるとき |
| **状況は監視アプリの `/setup-status` で見る**（本番。`http://127.0.0.1:3200/setup-status`） | 3 節（P1〜P16）と 6 節（R1）の各項目が今どうなっているか（更新が必要なもの・根拠・人が確かめるもの）。手順の一覧は [`setup/status/steps.mjs`](status/steps.mjs)。**この文書の P1〜P16・6 節を直したら `steps.mjs` も直し、`node setup/status/verify-steps.mjs` を通す** | どこまで済んでいて、何がずれているかを知りたいとき（[`setup/README.md`](README.md) の「設定の状況のカタログ」） |

## 2. 開発環境（`--target dev`）

AWS は使わない。ほとんど自動で、人の作業は次の表だけ。

| 順 | だれが | すること | 詳細 |
|---|---|---|---|
| D1 | 人・端末 | `cp setup/setup.conf.example ~/.config/comegin/setup/dev.conf`（600）にして `ADMIN_EMAIL` を書く | setup「使い方」 |
| D2 | 人・端末 | 承認済みの `main` のチェックアウトを作る（`git worktree add --detach ~/ComeGin/main-checkout origin/main`）→ `CONTROL_MAIN_CHECKOUT` に書く | manual 6 |
| D3 | 人・画面 | Google Cloud で監視アプリのログイン用の OAuth クライアントを作り、`CONTROL_GOOGLE_CLIENT_*` に書く（**必須**） | manual 7.2 |
| D4 | 自動 | `node setup/setup.mjs --target dev` | setup「モジュール」 |
| D5 | 人・画面 | 止まったら: **Mautic の API 資格情報**（必ず 1 回）・DataForSEO のキー・既にいる管理者のパスワード・n8n の MCP のトークン | manual 2・3・4・7.4 |
| D6 | 人・端末 | 止まったら: 別の端末で `pnpm dev` を起動したままにする（Strapi・監視アプリ） | manual 5 |
| D7 | 自動 | `node setup/frontend.mjs --target dev`（D4 の後。公開サイトの `.env` は D4 が作った値から写す） | setup「フロントエンド全体」 |
| D8 | 人・画面 | 任意: admin-auth の Google ログイン・`ANTHROPIC_API_KEY` | manual 7.1・7.3 |

開発では GA4・Search Console の手順は出ない（タグを出さない。ADR-25）。

## 3. 本番（`--target prod`）

設定スクリプトの段階は `env → deploy → images → apps → google → operate` の 6 つ（setup「本番の段階」）。`google` と `operate` は `--phase` で明示したときだけ動く。
2026-10-28 から、段階 `apps` の前提（DB の作成・ECS の台数）と本番の n8n の provision もスクリプトが確かめる・行う。2026-11-02 から、改善ループ（監視アプリ）の常駐と運用開始の仕上げも段階 `operate` が確かめる・行う。残る〔未検査〕は配信が中心。

```
P1 env ─ P2 deploy ─ P3 images ─┬─ P4 データ層の仕上げ（cloud）
                                ├─ P5 admin-auth
                                ├─ P6 オンプレ（WireGuard → Strapi → n8n）
                                ├─ P7 Chatwoot ─┐
                                ├─ P8 Mautic   ─┼─ P9 本番の n8n（n8n-prod）
                                └───────────────┴─ P10 本番の MCP ─ P11 公開サイトの値
P12 ビルドと配信〔未検査〕 ─ P13 google ─ P14 operate: 改善ループ（next-js-prod） ─ P15 operate: 運用開始の仕上げ（cloud。警告）
                                         └─ P16 operate: 音声 SEO BI（任意。livekit-agent。SFU の EC2 とエージェントの常駐）
```

`P4`〜`P10` は 1 回の `node setup/setup.mjs --target prod --phase apps` の中で、止まるたびに 1 つずつ進む（モジュールの順は cloud → admin-auth → onprem → chatwoot-prod → mautic-prod → n8n-prod → mcp-prod）。`P11` は `node setup/frontend.mjs --target prod`。

> 記録上（各 README の 2026-10-28 までの記述）は、P1〜P3 と、P6 の WireGuard・Strapi・n8n の起動までが本番で通っている。下のチェックは各自で付ける。

### P1. 段階 `env`: 道具と設定ファイル

`node setup/setup.mjs --target prod --phase env`（止まる id は `cloud:env`）

- [ ] **人・端末** AWS CLI・SAM CLI 1.154 以上・Docker・pnpm 11 を入れ、`aws sso login` などで認証する（アカウント `798560359429`）— cloud 2
- [ ] **人・端末** `cp cloud/samconfig.toml.example cloud/samconfig.toml`（600）— cloud 2
- [ ] **人・画面** Google Cloud で admin-auth（本番）の OAuth クライアントを作る。リダイレクト URI は `https://auth.comegin.com/api/auth/callback/google`。ID を `GoogleClientId` に書く（シークレットは P2 で Secret に入れる）— cloud 4.6
- [ ] **人・端末** `samconfig.toml` に `RunLogAdminPrincipalArns`（デプロイに使う主体の ARN。忘れると E-15 のバケットが自分の更新を拒否して詰む）・`GoogleClientId`・`AdminBootstrapEmails` を書く — cloud 2
- 〔未検査〕Lambda の同時実行数の上限が 123 以上か（このアカウントは 2026-10-27 に 1,000 を確認済み。別のアカウントに出すときだけ）— cloud 2

**守ること**: 既定値と違うパラメータは**すべて `samconfig.toml` に書き、それを正本にする**（既存のスタックでは、`samconfig.toml` に書かなかったパラメータは前の値のまま残る〈SAM CLI が `UsePreviousValue` を渡す。cloud 4.2.0 の出典〉。手で変えた値が `samconfig.toml` に無いと、どの値で動いているかが分からなくなる。既定値に戻すには、既定値を `samconfig.toml` に明示して書く）— cloud 2「重要」

### P2. 段階 `deploy`: スタックを作る

`node setup/setup.mjs --target prod --phase deploy`（止まる id は `cloud:global`・`cloud:cloudfront-params`・`cloud:sam-deploy`・`cloud:secrets`）

**デプロイは `node cloud/deploy.mjs` で行う**（生の `sam build`・`sam deploy` は使わない）。`sam deploy` の包みで、HEAD のコミットをスタックのパラメータ `DeployedCommit` に記録する（関係するパスに未コミットの変更があると止まる）。この記録と `origin/main` を比べて、デプロイ忘れを検知する（下の 4 つの検査）。

- [ ] **人・端末** `node cloud/deploy.mjs --config-env global`（us-east-1。ACM と CloudFront 用 WAF）— cloud 4.1
- [ ] **人・端末** 出力の `CertificateArn`・`WebAclArn` を `CloudFrontCertificateArn`・`CloudFrontWebAclArn` に書く — cloud 4.1
- [ ] **人・端末** `node cloud/deploy.mjs`（`sam build` → `sam deploy` を順に行う。`sam build` は省けない。Lambda 4 つが空の zip になる）。ECS のサービスは**全部 0 台**で作られる — cloud 4.2
- [ ] **人・端末** Secret `comegin/prod/admin-auth/GOOGLE_CLIENT_SECRET` に値を入れる（`read -rs` で履歴に残さない）— cloud 4.6
- [ ] 〔警告〕**人・端末** global の 2 回目: 出力の `DistributionArn` を global の設定に足して、global をもう 1 回デプロイする（フラットレートプランの購読。Free Tier の期間のアカウントは購読できない）— cloud 4.3
- [ ] 〔警告〕**人・端末** SNS の 2 トピック（`comegin-ops-alert`・`comegin-lead-alert`）をメールで購読し、`--authenticate-on-unsubscribe true` を付けて確認する（メールのリンクは踏まない。付けずに確認した購読も警告に出る）— cloud 4.4
- [ ] **人・端末** global スタックのデプロイが `origin/main` に追いついている（`DeployedCommit` のコミットの後に `cloud/global` を変えたコミットがあれば `node cloud/deploy.mjs --config-env global` でデプロイし直す）— cloud 4.1
- [ ] **人・端末** 本番スタックのデプロイが `origin/main` に追いついている（`DeployedCommit` の後に `cloud/template.yaml`・`cloud/stacks` を変えたコミットがあれば `node cloud/deploy.mjs`）— cloud 4.2
- [ ] **人・端末** Lambda のコードのデプロイが `origin/main` に追いついている（同じ `DeployedCommit` の後に `backend/faq-bot`・`consent-api`・`admin-auth`・`ses-feedback` の `src`・`package.json`・ロックファイル・`Makefile`・`tsconfig.json` を変えたコミットがあれば `node cloud/deploy.mjs`。`*.md`・テストだけの変更は数えない）— cloud 4.2
- [ ] **人・端末** `samconfig.toml` とデプロイ済みスタックのパラメータが同じ（書き換えたのにデプロイしていないパラメータは名前だけが出る。NoEcho の値と `DeployedCommit` は比べない）— cloud 4.2

〔警告〕の 2 つは、段階 `apps` の最初（`cloud`）が読み取りで確かめる。SES の本番アクセスの申請は、公開サイトを配信した後に行う（P12）。

最後の 4 つの検査は、段階 `deploy` の `cloud` が「設定の状況」の項目（`cloud.global-commit`・`cloud.stack-commit`・`cloud.lambda-code`・`cloud.stack-params`）だけで返す（段階の止める判定には混ぜない）。`origin/main` を新しくするのは監視アプリ（1 時間ごと）か、手で直接 `--check` するときの `git fetch`。AWS か git に届かないときは「確かめられない」になる。**導入の直後は、この仕組みより前のデプロイに記録が無いので、記録を見る 3 つがまとめて「記録が無い」と出る。`node cloud/deploy.mjs --config-env global` と `node cloud/deploy.mjs` を 1 回ずつ実行して記録付きでデプロイし直すと消える**（リソースに変更が無くても、記録は新しくなる）。

### P3. 段階 `images`: 派生イメージ

`node setup/setup.mjs --target prod --phase images`（止まる id は `cloud:push`）

**イメージは `node cloud/images/build-push.mjs <chatwoot|mautic>` でビルド・プッシュする**（生の `docker build`・`docker push` は使わない）。`<タグ>` と、ビルドしたコミットを残す `<タグ>-rev-<コミット>` の 2 つのタグを付けて push する（`cloud/images/<製品>` に未コミットの変更があると止まる）。この記録と `origin/main` を比べて、ビルド忘れを検知する（下の検査）。

- [ ] **人・端末** タグ（`ChatwootImageTag`・`MauticImageTag`）を `samconfig.toml` に書き（`REPLACE-WITH-FIXED-TAG` のままでは起動しない。build-push はここからタグを読む）、次の push が済んでから `node cloud/deploy.mjs` でデプロイする（**push が先、デプロイが後**。ECR に無いタグをデプロイすると、動いているサービス〈DesiredCount 1 以上〉がタスクを起動できず、サーキットブレーカーでスタックごと `UPDATE_ROLLBACK` になる。デプロイが先でよいのは、ECR のリポジトリがまだ無くサービスが 0 台の、段階 `deploy` の 1 回目だけ）— cloud 4.7
- [ ] **人・端末** Chatwoot・Mautic の派生イメージを `node cloud/images/build-push.mjs chatwoot`・`node cloud/images/build-push.mjs mautic` でビルドして ECR にプッシュする（先に表示された `docker login`。`--platform linux/amd64` もスクリプトが付ける。上流のタグとダイジェストは `cloud/images/<製品>/upstream.json`）— cloud 4.7
- [ ] **人・端末** 派生イメージのビルドが `origin/main` に追いついている（スタックのパラメータが指すタグのイメージについた `<タグ>-rev-<コミット>` の後に、`cloud/images/<製品>` を変えたコミットがあれば、その製品を `node cloud/images/build-push.mjs <製品>` でビルドし直す。記録のタグが無いイメージは「記録が無い」と出る）— cloud 4.7
  - Mautic は **`7.2.0-3` 以降**（Dockerfile の 1〜7 を含む版）。`7.2.0-1` は DB に TLS で接続できず全画面が 500、`7.2.0-2` はメールの保存が 500（どちらも 2026-10-29〜30 に本番で起きた。cloud 4.7）。ECR のタグは上書きできないので、Dockerfile を直したら末尾の連番を上げる
  - プッシュの前に `docker save "$IMG" > /dev/null` で層を読み直せることを確かめる（checksum の失敗の対策。cloud 4.7）

最後の検査は、段階 `images` の `cloud` が「設定の状況」の項目（`cloud.image-commit`）だけで返す（段階の止める判定には混ぜない）。2 つのイメージのうち重いほうの判定で、根拠に「Chatwoot: …／Mautic: …」と出る。**導入の直後は、この仕組みより前に push したイメージに記録のタグが無いので「記録が無い」と出る。`node cloud/images/build-push.mjs` で記録付きでビルドし直すと消える**（ECR のタグは上書きできないので、連番を上げたタグにして `samconfig.toml` → `node cloud/images/build-push.mjs` → `node cloud/deploy.mjs` の順に直す。push が先。cloud 4.12）。

### P4. データ層の仕上げ（`cloud` の段階 `apps`）

段階 `apps` のすべての前提。止まる id は `cloud:db-init`。ここで P2・P4・P6 の〔警告〕もまとめて出る。

- [ ] **人・端末** DB とアプリ用ユーザーを作る: ECS の RunTask で `comegin-prod-db-init-postgres`（chatwoot・admin_auth・strapi・n8n）と `comegin-prod-db-init-mysql`（mautic）。ログの最後が `... done`（スクリプトは、今のスタックの作成の後の成功のログを読む）— cloud 4.8
- [ ] 〔警告〕**人・画面** SES の SMTP 認証情報を **Mautic 用と Chatwoot 用で別々に**発行し、Secret 4 つ（`mautic/SMTP_*`・`chatwoot/SMTP_*`）に入れる — cloud 4.9.3・4.9.4
- [ ] 〔警告〕**人・画面** DKIM と MAIL FROM が `SUCCESS` になるのを待ち、apex（`comegin.com`）に DMARC の TXT を足す（`p=none` から。`aspf=s` は入れない。apex の SPF は Google Workspace のまま触らない）— cloud 4.9.1・4.9.6

### P5. admin-auth（管理画面の関門）

止まる id は `admin-auth:prod-migrate`。**これが済むまで、Chatwoot・Mautic の管理画面に誰も入れない**（P7・P8 の画面の操作の前提）。

- [ ] **人・端末** 運用の Lambda（`admin-auth-ops`）に `{"action":"migrate"}` → `{"action":"register-alb-client","authMethod":"client_secret_post"}`（どちらも `{"ok":true}`。**ALB は post を使う**。既定の basic のままだと管理画面が `561 Authentication Error`）— cloud 4.19・cloud 7.2
- [ ] **人・画面** 管理画面（`https://chat.comegin.com/app/` など）を開き、Google でログインして戻ってこられることを確かめる（Chatwoot が 0 台のあいだは戻った先が 503 でよい）
  - ログインの後に `https://auth.comegin.com/` の `not found` に落ちたら、2026-10-29 の admin-auth の修正（`src/pages.ts`）が入っていない版。管理画面を開き直せば通る（セッションはできている）。`node cloud/deploy.mjs` でデプロイし直すと直る — cloud 4.19
- [ ] **〔申告〕** `prod.conf` に `ADMIN_AUTH_PROD_READY=yes`

### P6. オンプレの本番（WireGuard → Strapi → n8n）

止まる id は `onprem:onprem-bringup`（**スクリプトは確かめるだけで、手順はすべて人が行う**）。順番は必ず WireGuard → Strapi → n8n。

- [ ] **人・端末** WireGuard: 鍵を作る → オンプレの公開鍵を **SSM と `samconfig.toml` の両方**に入れる → EC2 の公開鍵と Elastic IP を取り出す → `render-conf.sh` → `/etc/wireguard/wg0.conf` → `systemctl enable --now wg-quick@wg0` → 疎通 — cloud 4.2.1 の手順 1〜6
- [ ] 〔警告〕**人・端末** WireGuard の AMI を固定する（`WireguardFixedAmiId` を `samconfig.toml` に書く。固定しないと新しい AMI のデプロイで EC2 が置き換わり、鍵が変わる）— cloud 4.2.1 の手順 3
- [ ] 〔警告〕**人・端末** IAM ユーザー 2 つのアクセスキーを発行する（`onprem-strapi-media` は Strapi の `.env`、`onprem-n8n-sns` は P9 で `prod.conf` の `AWS_ACCESS_KEY_ID`・`AWS_SECRET_ACCESS_KEY`。ファイルに直接書いて、写したら `shred -u`）— cloud 4.5
- [ ] **人・端末** RDS の `strapi`・`n8n` のパスワード（Secret。**P4 の DB 作成の後**に取り出す）と PostgreSQL のエンドポイントを、`onprem/strapi/.env`・`onprem/n8n/.env` に写す — cloud 4.8・onprem「起動の順番」
- [ ] **人・端末** Strapi: `./dev/init-env.sh` → `.env` に値 → `node onprem/build.mjs strapi`（リポジトリのルートで。未コミットの変更があると止まり、`GIT_COMMIT=<HEAD>` を付けて `docker compose build` する）→ `docker compose up -d` → `/_health` が 204 — onprem 2
- [ ] **人・端末** n8n: `./dev/init-env.sh`（**`N8N_ENCRYPTION_KEY` を別の場所に控える**）→ `.env` に値 → `node onprem/build.mjs n8n` → `docker compose up -d` → `/healthz` — onprem 3
- [ ] **人・端末** systemd のユニットを置く（`CHANGE_ME` を書き換えてから `/etc/systemd/system/` に）— onprem「常駐させる」
- [ ] **人・端末** Strapi のイメージが `origin/main` に追いついている（`backend/strapi-system`・`onprem/strapi` を変えたコミットの後に `node onprem/build.mjs strapi` でビルドし直し、`sudo systemctl restart comegin-strapi` で再起動する。ビルドしたコミットはイメージのラベルに残り、スクリプトが `origin/main` との差と、動いているコンテナが最新のイメージかを読む。記録が無いときは「記録が無い」と出る）— onprem 2
- [ ] **人・端末** n8n のイメージが `origin/main` に追いついている（`onprem/n8n/Dockerfile`・`compose.yml` を変えたコミットの後に `node onprem/build.mjs n8n` でビルドし直し、`sudo systemctl restart comegin-n8n` で再起動する。確かめ方は Strapi と同じ）— onprem 3
- [ ] **人・端末** n8n の版（`N8N_VERSION`・`N8N_DIGEST`・`N8N_RUNNERS_DIGEST`）が、`.env`・動いている n8n と runners・`origin/main` の `.env.example` で揃っている（版を上げたら `.env.example` と `.env` の両方を直し、ビルドし直して再起動する。スクリプトはこの 3 つ以外の値を読まない）— onprem 3
- [ ] 〔未検査〕**人・画面** 本番の Strapi（`http://127.0.0.1:1338/admin`）で最初の管理者を作り、トークンを 2 つ発行する: 公開サイトのビルド用の読み取り専用（article・category・author の find / findOne と、content-plan・keyword の find だけ → `SITE_STRAPI_API_TOKEN`）と、MCP 用の Admin トークン（**下書きまで** → `STRAPI_PROD_TOKEN`）— onprem「本番の MCP」・setup.conf.example
- 本番の n8n のオーナー・公開 API のキー・MCP のトークンは、P9 の `n8n-prod` が作る（画面で作らない。先に作ってしまったなら onprem「本番の n8n」）

### P7. Chatwoot（`chatwoot-prod`）

止まる id は `chatwoot-prod:ecs`・`chatwoot-prod:onboarding`・`chatwoot-prod:faq-bot-secrets`。

- [ ] 〔未検査〕**人・端末** `db:chatwoot_prepare` を RunTask で実行する（**初回とイメージの更新のたび**。exitCode が 0。スクリプトは移行の有無を読めないが、`chatwoot-prod:ecs` の案内に手順が出る）— cloud 4.10
- [ ] **人・端末** `samconfig.toml` に `ChatwootWebDesiredCount=1` → `ChatwootWorkerDesiredCount=1` を書いて `node cloud/deploy.mjs`（P4 の SMTP の Secret の後。0 のままなら `chatwoot-prod:ecs` で止まる）— cloud 4.11
- [ ] **人・画面** `https://chat.comegin.com` の onboarding で最初の管理者とアカウントを作る → 管理者のトークンを `CHATWOOT_ADMIN_TOKEN`、アカウント ID を `CHATWOOT_ACCOUNT_ID` に — cloud 7.3
- [ ] **人・画面** エージェント専用ユーザー（担当者の権限）を招待してログインし、トークンを `CHATWOOT_AGENT_TOKEN` に（P10 と共用。ADR-17）— cloud 7.3
- [ ] **人・端末** 出力 `FaqBotFunctionUrl` ＋ `webhook` を `FAQ_BOT_WEBHOOK_URL`、本番の公開サイトの URL を `PUBLIC_SITE_URL` に書いて再実行 → **自動**（受信箱・ラベル・FAQ ボット・マクロ・通知）
- [ ] **人・端末** FAQ ボットの access_token と secret を Secrets Manager に入れる（表示されたコマンド）→ **〔申告〕** `FAQ_BOT_SECRETS_STORED=<指紋>` — cloud 7.3・4.17

### P8. Mautic（`mautic-prod`）

止まる id は `mautic-prod:ecs-web`・`mautic-prod:settings`・`mautic-prod:ecs-cron`・`mautic-prod:night-email`・`mautic-prod:trackable-urls`・`mautic-prod:ses-mail-type`・`mautic-prod:ses-feedback`・`mautic-prod:publish-client`・`mautic-prod:resubscribe-message`。

2026-10-30 に本番で、cron の起動の直前まで通した手順。つまずいたときは、この節の最後の表を先に見る。

- [ ] **人・端末** `MauticWebDesiredCount=1` を書いて `node cloud/deploy.mjs`（cron はまだ 0 のまま。0 なら `ecs-web` で止まる）。イメージは P3 の `7.2.0-3` 以降 — cloud 4.11
- [ ] **人・画面** `https://mkt.comegin.com/installer` でインストールする（`/installer` は OIDC の内側。先に P5 のログインが通ること）— cloud 4.10
  1. 環境の確認: 赤（必須）が無ければ次へ。黄（推奨）は進んでよい
  2. データベース: Driver `MySQL PDO`・Host は Aurora MySQL のエンドポイント・Port `3306`・Name `mautic`・User `mautic`・Prefix は空（どれも環境変数から入っている）。**パスワード欄の扱いに注意**（上流 7.2 の不具合。下の 3）
  3. パスワード欄を空のまま送ると、接続の確認は通るが `config/local.php` に空のパスワードが保存され、次のテーブルの作成で `[1045] Access denied … (using password: NO)` になる。そうなったら、**DB の画面をもう送らずに**（送るたびに空で上書きされる）、ECS Exec で `local.php` の `db_password` を環境変数の値に直し、`https://mkt.comegin.com/installer/step/1.1` を新しいタブで直接開く（下のコマンド）。テーブルの作成 → データの投入と進み、管理者の画面になる
  4. 管理者: ユーザー名・パスワード・氏名・メール（`@comegin.com`）。**パスワードは Secrets Manager に置かない**ので、自分で決めてパスワード管理ソフトに控える
- [ ] **人・画面** 管理者でログインし、右上の歯車 → Configuration で設定する — cloud 4.10・4.9.5・cloud 7.4
  - System Settings: **Site URL** が `https://mkt.comegin.com`（`http://` なら信頼するプロキシが効いていない）。CORS は「ドメインを制限する」を Yes のまま、許可は本番の公開サイトのオリジンだけ（`SiteHost` の既定は `https://comegin.com`）
  - API Settings: **API enabled?** を Yes
  - Webhook Settings: キューモード `command_process`・私設アドレスの許可は **`10.99.0.2` だけ**（範囲では書かない）・失敗での自動停止は無効にしない
  - Email Settings: Email DSN を Scheme `smtp`・Host `email-smtp.ap-northeast-1.amazonaws.com`・Port `587`・User と Password は Secret `comegin/prod/mautic/SMTP_*` の値（cloud 4.9.5 のコマンドで取り出し、入れたら端末を閉じる）。送信元は `@comegin.com` のアドレスと名前 → Save → Send test email
  - **SES が本番アクセスの前（サンドボックス）のあいだは、宛先も検証済みの ID だけ**。ドメイン `comegin.com` を検証済みなので `@comegin.com` 宛てなら届き、外部の宛先は SES が拒否する（上限は 24 時間で 200 通・毎秒 1 通）。本番アクセスの申請は P12
- [ ] **人・画面** 初期設定用の API 認証情報を作る: 歯車 → API Credentials → New（Authorization Protocol `OAuth 2`・Name 例 `comegin-setup-prod`・Redirect URI `https://localhost`〈必須の欄だが使わない〉。**管理者で作る**）→ 一覧の Public Key と Secret Key を `prod.conf` の `MAUTIC_SETUP_CLIENT_ID`・`MAUTIC_SETUP_CLIENT_SECRET` に → **〔申告〕** `MAUTIC_PROD_SETTINGS_DONE=yes` — cloud 7.4
  - `prod.conf` は `chmod 600`（ほかのユーザーが読めると、スクリプトが手順を出して `yes` を待つ）
- [ ] **人・端末** `node setup/setup.mjs --target prod --only mautic-prod`（途中で止まったら、直してから `--from mautic-prod`）→ **自動**（カスタム項目 5 つ〈同意の 3 つと、無料相談の従業員数・IT の担当部署〉・フォーム consult・自動返信のメール・社内通知〈`kamegin4@comegin.com` へ。個人情報を載せない。2026-11-09〉・セグメント mql と `email-optin`〈2026-12-24。キャンペーンの自動送信の送信先。お知らせを希望した人で、配信停止・バウンス・手動の「連絡しない」を除く〉。フォーム consult はキオスクモードにする〈外すと、アドレスの入力だけで配信の停止が解ける。ADR-39〉。自動返信には配信を再開するリンクを入れ、2026-12-28 の版で作った登録のフォーム optin と確認のメールがあれば非公開にする〈2026-12-29。ADR-40〉。作り済みのものは名前で見つけて飛ばす。設定が違うときだけ直す）
- [ ] **人・端末** 初期設定の後に `MauticCronDesiredCount=1` を書いて `node cloud/deploy.mjs`（**1 に固定**。2 つ動くとメールが二重になる。1 でなければ `ecs-cron` で止まる）— cloud 4.11
- [ ] **人・画面** 配信停止の文言を夜間の停止に合わせる（2026-11-25。mautic-web は 0 時〜7 時 50 分に止まる）: 歯車 → Configuration → Email Settings の Unsubscribe Settings で「Text for the {unsubscribe_text} token」を配信停止のリンクと夜間の案内の文（`mautic-prod:night-email` で止まったときに出る文。`backend/mautic-system/dev/setup/prod/index.mjs` の `NIGHT_UNSUBSCRIBE_TEXT`）に置き換え → Save → **〔申告〕** `MAUTIC_PROD_NIGHT_EMAIL_DONE=yes` — cloud 4.11
- [ ] **人・画面** メールのリンクのクリックの追跡を戻す（2026-12-24。自動配信の効果を Mautic のクリックで数える。0 時〜7 時 50 分はメールのリンクが 503 になる）: 歯車 → Configuration → Email Settings の Message Settings で「Disable trackable urls」を No → Save → **〔申告〕** `MAUTIC_PROD_TRACKABLE_URLS_DONE=yes` — cloud 4.11
- [ ] **人・端末** SES のメールの種類を `MARKETING` にする（CLI の `aws sesv2 put-account-details --mail-type MARKETING …`。`--production-access-enabled` は付けない。渡した値で上書きされる。審査がやり直しになることがある。`mautic-prod` が `sesv2 get-account` で確かめる）— cloud 4.9.2
- [ ] **人・端末** `ses-feedback` の API 認証情報を作り、Secret に入れる（バウンスと苦情を Mautic の配信停止に返す。作るのは画面で、Mautic の管理画面の歯車 → API Credentials で専用に作る〈**管理者で作る**。cloud 4.9.9 の 2〉。作った値は端末で `aws secretsmanager put-secret-value` を使い `comegin/prod/ses-feedback/MAUTIC_CLIENT_ID`・`MAUTIC_CLIENT_SECRET` へ入れる〈cloud 4.9.9 の 3〉。`mautic-prod` がスタックの出力と Secret に値があることを確かめる）— cloud 4.9.9
  - 〔2026-12-24 から〕ここまでの止まりどころ 4 つ（`night-email` → `trackable-urls` → `ses-mail-type` → `ses-feedback`）と下の `publish-client` は、この順に止まる。このうち `trackable-urls`・`ses-mail-type`・`ses-feedback` は**キャンペーンの自動送信（ADR-36）の前提**で、`mautic-prod` の apply は始めに送信の前提の状態（`MAUTIC_PROD_SES_FEEDBACK_DONE`・`SES_PROD_MAIL_TYPE_MARKETING`）を空にし、確かめられたものだけ記録し直す。3 つ（この 2 つと申告の `MAUTIC_PROD_TRACKABLE_URLS_DONE`）がそろったときだけ、P14 の `next-js-prod` が監視アプリに `CONTROL_CAMPAIGN_SEND_READY=yes` を書く。どれかを直したら P14 を実行し直して `sudo systemctl restart comegin-control`（前は送れた状態でも、直すまで送らない）
- [ ] **人・画面** 送信の API 認証情報 `control-plane-publish` を作る（ほかの認証情報と共有しない。監視アプリの `campaign-send` だけが使う）→ **〔申告〕** `prod.conf` の `CONTROL_MAUTIC_PUBLISH_CLIENT_ID`・`CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET` — onprem「監視アプリの送信の資格情報」
- [ ] **人・画面** 配信の停止の後に出る文を日本語にする（2026-12-29。ADR-40。お知らせメールの停止のリンクを開いた後の画面。上流の既定は英語）: 歯車 → Configuration → Email Settings の Unsubscribe Settings で「Unsubscribed confirmation message」を、`mautic-prod:unsubscribe-message` で止まったときに出る文に置き換え → Save → **〔申告〕** `MAUTIC_PROD_UNSUBSCRIBE_MESSAGE_DONE=yes`（キャンペーンの送信の前提ではないので、ここで止まっていても送信は止まらない）— cloud 7.4
- [ ] **人・画面** 配信の再開の後に出る文を日本語にする（2026-12-28。お知らせメールと無料相談の自動返信の、再開のリンクを開いた後の画面。上流の既定は英語）: 歯車 → Configuration → Email Settings の Unsubscribe Settings で「Resubscribed confirmation message」を、`mautic-prod:resubscribe-message` で止まったときに出る文に置き換え → Save → **〔申告〕** `MAUTIC_PROD_RESUBSCRIBE_MESSAGE_DONE=yes`（最後に止まる。キャンペーンの送信の前提ではないので、ここで止まっていても送信は止まらない）— cloud 7.4

インストーラーで 1045 になったときのコマンド（秘密値は画面にもシェルの履歴にも出ない。コンテナの中の環境変数で書き直す）:

```bash
# 手元。Session Manager のプラグインが要る（mautic-web は enableExecuteCommand が有効。コンテナ名は mautic）
TASK=$(aws ecs list-tasks --region ap-northeast-1 --cluster comegin-prod \
  --service-name comegin-prod-mautic-web --query 'taskArns[0]' --output text)
aws ecs execute-command --region ap-northeast-1 --cluster comegin-prod --task "$TASK" \
  --container mautic --interactive --command "bash"

# コンテナの中。2 行目が ok なら exit
cd /var/www/html && php -r '$f="config/local.php"; include $f; $parameters["db_password"]=getenv("MAUTIC_DB_PASSWORD"); file_put_contents($f, "<?php\n\$parameters = ".var_export($parameters, true).";\n");'
php -r 'include "config/local.php"; echo ($parameters["db_password"] !== "" && $parameters["db_password"] === getenv("MAUTIC_DB_PASSWORD")) ? "ok\n" : "ng\n";'
```

インストールの後は、DB のパスワードを EFS の `config/local.php` が値として持つ（インストーラーが `getenv()` の形から書き換える）。Secret `mautic/DB_PASSWORD` を入れ替えるときは、`local.php` も直す。

**P8 でつまずいたとき**（Mautic の PHP の例外は CloudWatch に出ない。コンテナの中の `var/logs/prod-<UTC の日付>.php` を ECS Exec で読む。`--command "bash -c 'grep -h CRITICAL /var/www/html/var/logs/*<日付>.php | tail -n 3 | cut -c1-4000'"`。cloud 4.7）:

| 症状 | 原因 | 対処 |
|---|---|---|
| `/installer` などが 500（「The site is currently offline…」）。ログの内側の例外が `[3159] Connections using insecure transport are prohibited` | イメージに Dockerfile の 7（キャッシュの作り直し）が無く、DB に TLS で接続していない（`7.2.0-1`） | `7.2.0-3` 以降にする — cloud 4.7 |
| インストーラーのデータの段階で `[1045] … (using password: NO)` | パスワード欄を空で送った（上流の不具合） | 上のコマンド → `/installer/step/1.1` |
| メールの保存（API の `POST /api/emails/new` も画面も）が 500。ログに `Class "Symfony\Component\DomCrawler\Crawler" not found` | 公式イメージに `symfony/dom-crawler` が無い（`7.2.0-2` まで） | `7.2.0-3` 以降にする — cloud 4.7 |
| `mautic-prod` が `/api/...` で 401 のまま | API が無効、または `MAUTIC_SETUP_CLIENT_*` が別のクライアント | API Settings と、一覧の Public Key・Secret Key を見直す |
| テストメールが届かない | SES のサンドボックスで、宛先が `@comegin.com` 以外 | `@comegin.com` 宛てで試す。外部に送るのは本番アクセスの後（P12） |

### P9. 本番の n8n（`n8n-prod`）

本番の n8n のオーナー・公開 API のキー・MCP のトークンを作り、provision（資格情報・ワークフロー・Mautic と Chatwoot の Webhook。送り先 `http://10.99.0.2:5680/webhook/...`）を行う。止まる id は `n8n-prod:mautic-api-credentials`・`n8n-prod:chatwoot-admin-token`・`n8n-prod:aws-key`。

- [ ] **人・画面** 本番の Mautic で **n8n 用の** API 認証情報を作り、`N8N_MAUTIC_CLIENT_*` に（ほかの用途と同じ値は失敗にする）— onprem「本番の n8n」
- [ ] **人・端末** `CHATWOOT_ADMIN_TOKEN`（P7 と同じ）と、任意で棚卸し専用の `CHATWOOT_N8N_API_TOKEN` を書く — onprem「本番の n8n」
- [ ] **人・端末** P6 で発行した `onprem-n8n-sns` のキーを `AWS_ACCESS_KEY_ID`・`AWS_SECRET_ACCESS_KEY` に（スクリプトがそのユーザーのキーかを確かめる）— onprem「本番の n8n」
- 再実行で **自動**（オーナー・API キー・MCP のトークン・provision。SNS のトピックはスタックの出力から。子だけ公開）
- [ ] **判断** 親（I-11・I-12）の公開は R1 が決める（`N8N_PUBLISH_PARENTS=true` を書いて再実行）。**2026-11-03 に公開した**（未公開のあいだに届いた Webhook は n8n が `404` を返し、Chatwoot の分は送り直されないので欠けている。onprem「止まったときの影響」）
- [ ] 〔警告〕**人・画面** ハートビートを有効にする: n8n の `ops_settings` の `heartbeatEnabled` を `true`（小文字だけ。文字列で厳密に比べる）にし、公開の前に **Execute workflow** で 1 回試してから **Publish** → 5〜15 分でアラーム `onprem-n8n-schedule-heartbeat` が OK に戻るのを確かめる（成功した実行は Executions に残らないので、確かめるのは CloudWatch で）— cloud 4.10「③ と ④ の画面での操作」
- [ ] 〔未検査〕**人・画面** 公開サイトのフォームの送信とチャットで本物のイベントを起こし、オンプレの n8n に届くことを、`webhook-proxy` のログの `POST /webhook/mautic-event`・`chatwoot-event` が `200` であることと、`comegin-lead-alert` の通知メールで確かめる（本番の n8n は成功した実行を Executions に残さない。ログは `--tail` で末尾から読む）。親の公開と `comegin-lead-alert` の購読の後に行う。2026-11-03 に両方 `200` を確かめた — onprem「本番の Webhook の試し送信（I-11・I-12）」・cloud 4.13「WireGuard」

### P10. 本番の MCP（`mcp-prod`）

止まる id は `mcp-prod:prod-values`・`mcp-prod:finish`。

- [ ] **人・画面** エージェント専用のアカウントでトークンを発行して `prod.conf` に書く: `CHATWOOT_AGENT_TOKEN`（P7）・`MAUTIC_CLIENT_*` と `MAUTIC_RO_CLIENT_*`（別々に 2 つ）・`STRAPI_PROD_TOKEN`・`POSTHOG_PROD_API_KEY`（`phx_`）と `POSTHOG_PROD_PROJECT_ID`（`N8N_PROD_TOKEN` は P9 が状態に置くので書かなくてよい）— onprem「本番の MCP」
- [ ] **人・端末** 承認済みの `main` のチェックアウトを `checkout --detach origin/main` で合わせ、`backend/chatwoot-mcp` と `backend/mautic-mcp` で**それぞれ** `pnpm install && pnpm build`（本番の MCP はそこの `dist` で動く。2 つは別のプロジェクトで、片方の install ではもう片方が入らない）— onprem「MCP の dist」
- [ ] **人・GitHub** 「修正がまだ origin/main に入っていない」と出たら、ビルドより先に修正を含むブランチを PR で main にマージする（ADR-18。作業ブランチの修正は本番の MCP に効かない）— onprem「MCP の dist」
- 再実行で **自動**（env ファイル 6 つ・読み取りだけの確認）

### P11. 公開サイトの値（`node setup/frontend.mjs --target prod`）

止まる id は `verdant-virgo:prod-values`。

- [ ] **人・画面** Cal.com（SaaS。ADR-24）に完了画面で予約させるイベント「オンライン面談」を作り、`<ユーザー名>/<イベントの slug>` を控える（所要時間は画面の「30分から1時間」と合わせる。2026-11-20 に 60 分へ直した。01-content-spec の C14。説明文は 03-handoff の Cal.com の行）。2026-11-02 に、`CALCOM_LINK` が空のまま配信され、完了画面の予約枠が毎回「予約枠を表示できませんでした」になった。そのため **`--target prod` では `CALCOM_LINK` を必須にした**（空なら `prod-values` で止まる。開発では任意のまま）
- [ ] **人・端末** `prod.conf` に `CALCOM_LINK`（上で控えた `<ユーザー名>/<slug>`。URL ではなくオリジンの後ろだけ）・`SITE_BUILD_CHECKOUT`（承認済みの main のチェックアウト。作業ツリーは不可）・`PUBLIC_SITE_URL`・`SITE_STRAPI_API_TOKEN`（P6）・`UPLOAD_S3_BUCKET`（**Strapi のメディアのバケット `comegin-prod-strapi-media-<アカウント ID>`。4.14 の同期先の `comegin-prod-astro-…` ではない**。取り違えると記事の画像が署名付き URL のまま出て、ビルドが「dist/ に Strapi・S3 の URL が残っています」で止まる。形が違えば設定スクリプトが止める）・`SITE_POSTHOG_PROJECT_TOKEN` を書く — setup「フロントエンド全体」
- 再実行で **自動**（`.env.production` を書く。測定 ID は空＝タグを出さない）
- [ ] **人・画面**（任意・推奨）PostHog の本番のプロジェクト（`610214`。無料プランで 1 つだけ）に「Drop events」の変換を作り、`$host` があって `comegin.com` とそのサブドメインのどれでもないブラウザのイベントを取り込みの時点で捨てる（開発の設定が誤っていても本番の数字に混ざらないようにする。開発からは送らない決まりの 2 段目。2026-12-24）— setup の manual-steps.md の 7.11

### P12. ビルドと配信〔未検査〕

- [ ] **人・画面** 本番の Strapi（`http://127.0.0.1:1338/admin`）に、カテゴリ 3 つ（slug は `management`〈経営と業務改善〉・`welfare`〈福祉・介護の事業所〉・`practice`〈現場の仕組みとツール〉）があり、**公開済みの記事が 1 本以上ある**ことを確かめる。無ければ `R2` が記事を公開する（0 件だとビルドは「公開済みの記事が 0 件です」で意図して止まる。DD-05 の 1.2。エージェントは下書きまで）— cloud 4.14「ビルドの前提」
- [ ] **人・端末** `node cloud/build-site.mjs` で本番用にビルドする（下の 2 行〈承認済みの main のチェックアウトでビルド・`origin/main` に合わせる〉と「同期の前に確かめる」を 1 本で行い、途中で `yes` を待つ。`_build.json` 入りの dist を写して、配信のコマンドを出す。2026-11-21）— cloud 4.14
- [ ] **人・端末** （スクリプトを使わないとき）**承認済みの main のチェックアウト**（`SITE_BUILD_CHECKOUT`。空なら `CONTROL_MAIN_CHECKOUT`）の `frontend/verdant-virgo` で `pnpm install && pnpm build` する。**作業ツリーでビルドしない**（開発の `.env` の値で焼かれ、ビルドは成功してしまう。2026-11-02 に、この経路で開発の値のサイトが本番に配信された）。`SITE_URL` 未設定のビルドは意図して止まる — cloud 4.14
- [ ] **人・端末** **PR をマージするたび**、チェックアウトを `origin/main` に合わせてからビルドし直す。ビルドがマージより先だと修正が入らない（2026-11-02 に、`robots.txt` と同意 Cookie の修正のマージと同時にビルドした `dist` が配信され、`robots.txt` が 404 のままだった）。同期の前に、`dist` がチェックアウトのコミットより新しく、`robots.txt` があることを確かめる — cloud 4.14 の手順 2-0
- [ ] **人・画面** 本番の Strapi で記事を公開・更新・取り下げしたら、**公開済みの記事を 48 時間以内に配信する**。周の承認画面の「配信」の項目（`published-article-check` が毎日 00:00 に作る。まだ無ければ次の 00:00 を待つ）を承認して配信する。設定の状況が、本番の Strapi の公開済みの記事と配信中の `build-info.json` の `articles` を slug で比べ、48 時間を過ぎても配信されていない記事があれば「更新が必要」で出す（48 時間以内は ✓ のまま「配信待ち」と添える。`articles` が無い古いビルドは「記録が無い」で、次の配信で消える）— cloud 4.14
- [ ] **人・端末** 同期の前に、`dist` に開発の接続先（ngrok・ポート付きの localhost）が無いこと、sitemap と canonical のホストが `PUBLIC_SITE_URL` だけであること、`chat.`・`mkt.`・`consent.comegin.com` と Cal.com のイベント（`CALCOM_LINK`）が焼き込まれていることを確かめる — cloud 4.14 の手順 2
- [ ] **人・端末** 初回だけ: 配信用の主体を作る。IAM Identity Center に管理ポリシー `comegin-prod-deploy` だけを参照する許可セット `ComeginProdDeploy` を作って自分に割り当て、`~/.aws/config` にプロファイル `comegin-prod-deploy` を足す（**作るまで次の手順の配信用の主体は存在しない**。2026-11-02 の監査で、ポリシーがどの主体にも付いていなかった。確認は `aws iam list-entities-for-policy` に `AWSReservedSSO_ComeginProdDeploy_…` が出ること）— cloud 4.5.1
- [ ] **人・端末** `node cloud/deploy-site.mjs`（`build-site.mjs` の後なら、それが出した `--dist <写した dist>` を付ける）で配信する（下の行の取得・同期・無効化と、上の「同期の前に確かめる」を 1 本で行い、途中で `yes` を待つ。`--check` は確かめるだけ。2026-11-19）— cloud 4.14
- [ ] **人・端末** （スクリプトを使わないとき）スタックをデプロイした主体（`comegin-prod-admin`）でバケット名とディストリビューション ID を取り、`DeployPolicyArn` を付けた主体（`comegin-prod-deploy`）に切り替えて、**`dist` の絶対パス（`SITE_DIST`）から** S3 へ同期 → CloudFront を無効化（**この順を入れ替えない**。配信用の主体は `DescribeStacks` を持たないので、名前の取得には使えない。相対パスの `frontend/verdant-virgo/dist/` を作業ツリーのルートで使うと、開発用の `dist` が上がる）— cloud 4.14
- [ ] **人・端末** デプロイ後の確認（訪問者向けは 200、管理画面は 302 で `auth.`、許可リストの外は 404、`cms.`・`n8n.`・`stats.` は引けない）— cloud 4.13
- [ ] **人・画面** FAQ ボットの確認（`/faq.json` が返る・「料金は税込ですか？」で回答・担当者への引き継ぎのメール）— cloud 4.17 の 6。引き継ぎは、FAQ に無い質問を送って `faq-unmatched` が付くことで見る。P9 の Webhook の試し送信（Chatwoot）と一緒にできる（onprem「本番の Webhook の試し送信」の 2）
- [ ] 〔警告〕**人・画面** 配信したらすぐ、SES の**本番アクセスを申請する**（メールの種類は **Marketing**〈2026-12-24 から。ADR-36 でキャンペーンの自動送信を始めるため〉、言語は日本語。最初の申請は Transactional〈2026-10-28 のユーザーの決定〉で行って承認済みで、Marketing への変更は cloud 4.9.2 の「メールの種類を Marketing に変える」。最初の応答まで最大 96 時間で、承認までは検証済みの宛先にしか送れない）— cloud 4.9.2

### P13. 段階 `google`（公開サイトが Route 53 から配信された後）

```bash
node setup/setup.mjs --target prod --phase google
node setup/frontend.mjs --target prod --phase google
```

- [ ] **人・画面** GA4 の本番のプロパティと Web ストリームを作り、`GA4_PROPERTY_ID`・`GA4_MEASUREMENT_ID` に（`ga4:property`）— manual 7.5
- [ ] **人・画面** Search Console にドメインプロパティ `comegin.com` を登録し、Route 53 に TXT を足す（`verdant-virgo:gsc-domain`）— manual 7.4
- [ ] **人・画面** OpenSEO 用の OAuth クライアント（Search Console API・Analytics Admin API・Data API を有効に。リダイレクト URI 2 つ）→ `OPENSEO_GOOGLE_CLIENT_*` — manual 7.4・7.5
- [ ] **人・画面** `openseo:project` `http://localhost:3001` のプロジェクトの Domain を `comegin.com` にする（Default を使うなら Project settings → General。Domain が `comegin.com` のプロジェクトは 1 つだけ。エージェントは `list_projects` でこれを探す。2026-11-04 の夜の観測は、これが無くて GSC も GA4 も読めなかった）— manual 7.4・7.6
- [ ] **人・画面** そのプロジェクトの Project settings → Integrations で Search Console（`sc-domain:comegin.com`）と GA4 に接続し、GA4 は本番のプロパティ（`561857847`）を選ぶ（`openseo:gsc-connect`・`ga4-connect`）。**接続はスクリプトが OpenSEO の MCP の無料のツールで確かめる**（2026-11-04 から。以前の申告 `OPENSEO_*_CONNECTED=yes` は要らない）— manual 7.4・7.5
- [ ] **スクリプト** OpenSEO の本番のプロジェクトの Project settings → Context を、正本 `onprem/openseo/project-context.json` で書く（違えば `update_project_context`。費用は出ない。画面で直した文は正本に写さないと戻る。2026-12-23）— onprem「OpenSEO の Context（正本）」
  - 接続の後に「Couldn't load properties」と出たら、OAuth クライアントのプロジェクトで Analytics Admin API（と Data API）が有効になっていない（ログは `ga4.property_discovery_failed … status: 403`）。有効にして数分待ち、ページを読み直す（接続し直さなくてよい。2026-11-02 に起きた）— manual 7.5
- [ ] **人・端末** `node setup/frontend.mjs --target prod --phase google` を（`--check` ではなく）実行して `.env.production` に測定 ID を書き直す。`--check` で「`PUBLIC_GA4_MEASUREMENT_ID`（空）が prod.conf の `GA4_MEASUREMENT_ID` と違う」と出るうちは、書き直していない（2026-11-02 に検査を追加）
- [ ] **人・端末** 測定 ID 入りでビルドし直して、P12 と同じ手順で配信する。同期の前に `dist/_astro/` の JS に測定 ID があることを確かめる（GA4 の画面のスニペットは貼らない）— cloud 4.14 の手順 2-5・`middleware/ga4/README.md` の 5.1
- [ ] **人・画面** 配信の後、同意の前に `googletagmanager.com` へのリクエストが無く、同意の後に GA4 の**リアルタイム**に閲覧が出ることを確かめる。GA4 の設定画面の「ウェブサイトをテスト」は「Google タグは検出されませんでした」になるが、同意の後にだけタグを読む設計のためで、正しい（「後で設定」で閉じる）— `middleware/ga4/README.md` の 5.1
- [ ] **人・画面** Search Console（`sc-domain:comegin.com`）の **サイトマップ** に `https://comegin.com/sitemap-index.xml` を送信し、ステータスが「成功しました」になり、検出された URL の数が `sitemap-0.xml` の件数と合うことを確かめる — manual 7.4

### P14. 段階 `operate`: 改善ループ（監視アプリ）を本番で動かす

```bash
node setup/setup.mjs --target prod --phase operate     # frontend.mjs の --phase operate でも同じモジュール（next-js-prod）が動く
```

再帰的自己改善の起動元は、オンプレの監視アプリ（`frontend/next-js` ＋ `backend/control-plane`。127.0.0.1:3200）だけ（TA-07 の 3.5）。`next-js-prod` が、承認済みの main のチェックアウトの `frontend/next-js/.env` を本番の値で書き、主体・ビルド・常駐・応答を確かめる。止まる id と、人が行うことは次のとおり（手順の正本と背景は onprem「監視アプリ（改善ループ）を本番で動かす」）。

- [ ] **人・端末** `next-js-prod:checkout` チェックアウトを `checkout --detach origin/main` で合わせる — manual 6
- [ ] **人・端末** `next-js-prod:build` **チェックアウトにある**包みで `node <チェックアウト>/onprem/build.mjs control`（control-plane → next-js の順に `pnpm install --frozen-lockfile && pnpm build` し、ビルドしたコミットを `frontend/next-js/.next/comegin-build.json` に記録する。生の `pnpm build` では記録が消える）→ `sudo systemctl restart comegin-control`。スクリプトは記録から `origin/main` までのコードの変更・依存が lockfile と同じか・ビルドの後に起動し直したか（`next-js-prod:restart`）を見る。定義の yaml だけの PR では、チェックアウトを合わせるだけでビルドも再起動も要らない（2026-11-12） — onprem「ビルドする（監視アプリ）」
- [ ] **人・端末** `next-js-prod:principal` IAM ユーザー `comegin-prod-control-plane`（管理ポリシー `comegin-prod-control-plane` だけ）を作り、キーを `~/.config/comegin/control-plane/aws-credentials`（600）に直接書く。スクリプトはそのキーで `sts get-caller-identity` して主体を確かめる — cloud 4.5.2
- [ ] **人・端末** `next-js-prod:status-principal` IAM ユーザー `comegin-prod-status-reader`（管理ポリシー `comegin-prod-status-reader` だけ。`comegin-prod-control-plane` とは別のユーザー）を作り、キーを `~/.config/comegin/status-reader/aws-credentials`（600。プロファイル名 `default`）に直接書く。スクリプトはそのキーで `sts get-caller-identity` して主体を確かめる。先に `node cloud/deploy.mjs` で管理ポリシーを作る — cloud 4.5.3
- [ ] **人・端末** `next-js-prod:status-github` 参照専用の GitHub のトークン（fine-grained PAT。このリポジトリだけ、Contents と Pull requests の Read だけ。I-13 の `GITHUB_TOKEN` とは別）を `~/.config/comegin/status-reader/github-token`（600）に直接書く。スクリプトは fine-grained PAT（`github_pat_` で始まる）で `GET /repos/<リポジトリ>` が 200 で、classic の印（`X-OAuth-Scopes`）が無いことを確かめる。**Contents と Pull requests が Read-only かは機械で確かめられない**ので、人が作るときに選ぶ（トークンは表示しない）— onprem「設定の状況を有効にする」
- [ ] **人・端末** `next-js-prod:agent-worktree` エージェント専用の作業場を作る（開発のリポジトリ・承認済みの main のチェックアウトとは別の、3 本目の `git worktree`。例 `git -C <開発のリポジトリ> fetch origin && git -C <開発のリポジトリ> worktree add --detach ~/ComeGin/agent-worktree origin/main`）。`prod.conf` の `CONTROL_WORKTREE` をそこに向ける（無いのは周のジョブを 1 本でも有効にした後に止まる。開発のリポジトリ・main のチェックアウトと同じ場所なら常に止まる）。3 つが互いに別の場所かをスクリプトが確かめる（夜中の差分が開発中の変更と混ざらないため。改善の周の設計 4 の 10）— manual 6.2
- [ ] **人・端末** `next-js-prod:cycle` 改善の周の起点を決める（周は 2027-01-11 から週 2 回。それより前は起点から 14 日ごと。**監視アプリは 2027-01-11 0:00 より前にビルドし直して再起動する**）。`prod.conf` に `CONTROL_CYCLE_ANCHOR=YYYY-MM-DD`（JST の**月曜**の日付。月曜でないと常に止まる。無いのは周のジョブを有効にした後に止まる。周の ID は `C-<始まりの日付>`）— manual 7.10
- [ ] **人・端末** `next-js-prod:strapi-tokens` 本番の Strapi の API トークンを 2 つ発行して `prod.conf` に書く。読み取り `CONTROL_STRAPI_READ_TOKEN`（周のジョブを有効にするなら必須。`article`・`category` の find・findOne〈下書きを含む〉と、`content-plan`・`keyword` の find）と、書き込み `CONTROL_STRAPI_WRITE_TOKEN`（任意。アップロードと `article` の更新だけ。**公開の権限は付けない**。無ければアイキャッチと配布ファイルのアップロードが skipped）。URL は既定 `http://127.0.0.1:1338`（`CONTROL_STRAPI_URL`）— manual 7.8
- [ ] **人・端末** `next-js-prod:deploy-values` 配信のコマンドに埋める値を決める。`CONTROL_DEPLOY_AWS_PROFILE`（人の SSO のプロファイル名。周のジョブを有効にするなら必須）を `prod.conf` に書く。バケット名とディストリビューション ID は、書かなければ親スタックの出力 `AstroBucketName`・`DistributionId` から取る（監視アプリはコマンドに埋めるだけで配信しない）— cloud 4.14
- [ ] 〔警告〕**人・端末** `next-js-prod:openai` OpenAI の API キー `OPENAI_API_KEY` を `prod.conf` に書く（任意。無いとアイキャッチ画像が作られない〈`article-cover` が skipped〉。書くなら Strapi の書き込みトークンも要る。キーの形〈`sk-`〉が違うのは警告。`CONTROL_COVER_MAX_PER_RUN`〈1〜10〉・`CONTROL_OPENAI_IMAGE_SIZE` の形が違うときだけ止まる）— manual 7.7
- [ ] 〔警告〕**人・端末** `next-js-prod:gemini` Gemini API のキー `GEMINI_API_KEY` を `prod.conf` に書く（任意。2026-12-25。無いとキャンペーンの動画の BGM が作られない〈`campaign-video-render` が skipped〉。1 回ごとに課金される。キーの形〈`AIza`〉が違うのは警告。`CONTROL_MUSIC_MODEL`〈既定 `lyria-4`〉の形が違うときだけ止まる）— manual 7.12
- [ ] 〔警告〕**人・端末** `next-js-prod:video-render` 動画の書き出しの道具を監視アプリのマシンに入れる（任意。2026-12-25。hyperframes の CLI〈pnpm 11 は `$PNPM_HOME/bin` を PATH に足す〉・Chrome〈`hyperframes browser ensure`〉・ffmpeg/ffprobe・docker と書き出しのイメージ `comegin-video-render:<版>`〈上流の `hyperframes-renderer:<版>` の build はネットワークが要るので、人が信頼できる見本のプロジェクトで `hyperframes render --docker` を 1 回。その上に `docker build --pull=false --network none -t comegin-video-render:0.10.59 onprem/video-render` で root 以外の uid で書き出せる派生を作る〉。書き出しは docker の `--network none` でしか行わない。`CONTROL_VIDEO_RENDER_DOCKER=true` で監視アプリに書き出させるならユニットの `User` を docker グループに入れる〈root 相当。選ぶのは人〉。`true` のときに docker・イメージ・docker グループが欠けるのは警告。`false`（既定。人が端末で書き出す）のときと、CLI・`doctor` は参考の表示だけ。`CONTROL_VIDEO_RENDER_*`・`CONTROL_VIDEO_MAX_BITRATE` の形が違うときだけ止まる。テレメトリを止める `HYPERFRAMES_NO_TELEMETRY=1` は推奨で、止めるかは人が決める）— manual 7.13
- [ ] 〔未検査〕**人・端末** 記事の動画の部品 `shared.video` を足した版で本番の Strapi を再ビルド・再起動し（`node onprem/build.mjs strapi` → `sudo systemctl restart comegin-strapi`）、管理画面の Article の Blocks に Video が出ることを見る。MCP 用の Admin トークンは `blocks` の許可で足りる見込みなので、`node onprem/strapi/check-article-video.mjs` で `create_article`・`update_article` が ✓ になることを確かめる（✗ なら Article の Create・Read・Update に `blocks` を足す。audience と違い、部品の項目を 1 つずつ足すことはない）。書き込みトークンは変えない — onprem「記事の動的ゾーン `blocks` に動画の部品 `shared.video` を足したとき」
- [ ] 〔警告〕**人・端末** `next-js-prod:mautic-reader` Mautic の参照専用の API 認証情報を control-plane 用に別に発行し、`CONTROL_MAUTIC_CLIENT_ID`・`CONTROL_MAUTIC_CLIENT_SECRET` を `prod.conf` に書く（任意。無いとキャンペーンの項目の中身と送信の開始の確認が出ない。片方だけ・ほかの用途と同じ値のときだけ止まる）— manual 7.9
- [ ] 〔警告〕**人・端末** `next-js-prod:mautic-publish` Mautic の送信の API 認証情報（`campaign-send` 用）を別に発行し、`CONTROL_MAUTIC_PUBLISH_CLIENT_ID`・`CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET` を `prod.conf` に書く（任意。無いか、送信の前提〈バウンスと苦情の処理・SES のメールの種類・クリックの追跡〉がそろわないと `campaign-send` は送らない。片方だけ・参照用の組が無い・ほかの用途と同じ ID のときは止まる）— onprem「監視アプリの送信の資格情報」
- [ ] **人・端末** `next-js-prod:prod-values` `prod.conf` に `ANTHROPIC_API_KEY`・`CHATWOOT_ACCOUNT_ID`・`CHATWOOT_AGENT_TOKEN`（P7）・`PUBLIC_SITE_URL` と、任意で `GITHUB_TOKEN`・`GITHUB_REPOSITORY`・`I13_ISSUE_NUMBER`・`I13_REVIEWER`（I-13 の起票。無いと `next-js-prod:i13-github` の `!` が出る。トークンの作り方〈Resource owner は `ComeGin`・Organization の承認・Contents と Pull requests の Read and write〉・Issue とレビュアーの決め方・画面に出さない確かめ方は onprem「I-13 の起票を有効にする（`GITHUB_TOKEN`）」）を書く。Google のクライアント・許可リストは、`CONTROL_GOOGLE_*`・`CONTROL_ADMIN_EMAILS` が無ければ今の監視アプリ（作業ツリーの `.env`）から引き継ぐ。**開く URL は `CONTROL_PUBLIC_URL`、無ければ `http://127.0.0.1:3200`**（作業ツリーからは引き継がない。以前は引き継いで開発の ngrok の URL が入り、`127.0.0.1:3200` で開くと `Invalid origin` だった。2026-11-03。手元以外の URL は警告。onprem「開く（監視アプリ）」） → **自動**（チェックアウトの `.env` を書く。`CONTROL_SCHEDULER_ENABLED=true`・本番の Chatwoot の突き合わせ・E-15 のバケット・設定の状況の `CONTROL_SETUP_STATUS_ENABLED=true` と `CONTROL_STATUS_*`〈主体のキーとトークンのファイルの場所・知らせのトピック `OpsAlertTopicArn`・リンクの根は `BETTER_AUTH_URL` と同じ〉）
- [ ] **人・端末** `next-js-prod:systemd`・`systemd-dir`・`restart` `onprem/systemd/comegin-control.service` を書き換えて `/etc/systemd/system/` に置き、`enable --now`（`.env` を書き換えた後は `restart`）— onprem「常駐させる」
- [ ] **人・ブラウザ** `http://127.0.0.1:3200` を開き、Google でログインできる（別の端末からは `ssh -L 3200:127.0.0.1:3200`。本番は ngrok で外に出さない）。`next-js-prod` だけを実行し直すときは `node setup/setup.mjs --target prod --phase operate --only next-js-prod`（`--phase operate` が要る）— onprem「開く（監視アプリ）」
- [ ] 〔警告〕**人・端末** OpenSEO（`127.0.0.1:3001`）が常駐している（コンテナが running・再起動の設定が `unless-stopped`・systemd のユニット `comegin-openseo` が enabled かつ active で `WorkingDirectory` が作業ツリーの `middleware/open-seo-main`）と、本番のプロジェクトと Search Console・GA4 の接続が揃っていることを `openseo` が確かめる（2026-11-04 から。止まっていれば `docker compose up -d` で上げ直し、ほかは警告だけ。エージェントが夜に MCP で読むため。ユニットの雛形は `onprem/systemd/comegin-openseo.service` で、置くのは人）— onprem「常駐させる（OpenSEO）」・manual 7.6
- [ ] **人・端末** `openseo:image` OpenSEO のコンテナが、環境変数ファイルの `OPEN_SEO_IMAGE`（コードの `PINNED_IMAGE` で固定した版。設定の `OPEN_SEO_IMAGE` があればそれ）で作られ、環境変数ファイルを書き換えた後に作り直されている（版を上げた・同じ名前で取り直した・書き換えたのに作り直していない、を `openseo` が見つける。2026-11-12）。版を上げたら `node setup/setup.mjs --target prod --phase google --only openseo`（書いて作り直す）、書いてあるのに古いなら `middleware/open-seo-main` で `docker compose up -d --force-recreate open-seo` — onprem「常駐させる（OpenSEO）」
- [ ] 〔警告〕アラーム `comegin-prod-onprem-heartbeat` が OK に戻る（起動から 15 分ほど）— cloud 4.13
- [ ] 〔警告〕**人・GitHub** 有効な定期実行が 0 本のうちは警告が出る。`ops/schedules/*.yaml` の `enabled: true` を PR で段階的に main に入れ、チェックアウトを合わせる（順の目安は onprem「監視アプリ（改善ループ）を本番で動かす」の 5）。**`heartbeat.yaml` は有効にしない**（有効にすると警告。2026-11-02 に、まとめて有効にした中に入っていて、PR #58 で戻した）。`daily-n8n-export` は [6 節](#6-判断が残っている項目r1)の判断の後に有効にする
- [ ] **人・画面** 最初の定期実行の後、監視アプリの画面（または `journalctl -u comegin-control`）で `success`・`skipped` の理由を見る。いつ何が動くかは onprem「監視アプリ…」の 5 の表（**2026-11-03 からすべて 0〜8 時〈JST〉に起動し、07:10 までに終わる**。`ops/README.md` の「時刻の決め方」）
- [ ] 〔未検査〕**人・端末** オンプレのマシン（VM ならホストも）が夜（0〜8 時）も動いている。止まっていた時刻の実行は、起動した後に取り戻されない（2026-11-03 は VM が 11:28 に起動し、最初の夜の実行が 1 本も動かなかった）。翌朝に `journalctl -u comegin-control --since "<その日> 00:00" | grep -a 'engine 起動'` で確かめる — onprem「監視アプリ…」の 5
- [ ] **人・端末** 本番の n8n のスケジュール（週次の棚卸しは月曜 07:00）をリポジトリの JSON に合わせる: `node setup/setup.mjs --target prod --only n8n-prod` → 公開済みなら画面で公開し直す — onprem「監視アプリ…」の 5

### P15. 段階 `operate`: 運用開始の仕上げ

同じ `--phase operate` の `cloud` が読み取りで確かめ、済んでいなければ手順を出して **`yes` を待つ**（2026-11-10 から。それまでは止めずに警告だけだった）。**古いキーの残りと `prod.conf` の初期設定用の値は削除の注意なので、聞かずに進む**。

- [ ] 〔警告〕**人・端末** 配信用の主体（許可セット `ComeginProdDeploy`）がある — cloud 4.5.1
- [ ] 〔警告〕**人・端末** IAM ユーザー（`onprem-strapi-media`・`onprem-n8n-sns`・`control-plane`）の有効なキーが 1 つだけ（入れ替えた後の古いキーは、使っている側に新しいキーが入っていることと `get-access-key-last-used` を確かめ、Inactive → 動作確認 → 削除。警告は `n8n-prod` ではなく段階 `operate` の `cloud` が出す）— cloud 4.5「古いキーを止めて消す」
- [ ] 〔警告〕**人・端末** 初期設定が終わったら、`prod.conf` から `CHATWOOT_ADMIN_TOKEN` と `MAUTIC_SETUP_CLIENT_*` を消し、Mautic の初期設定用の API 認証情報を画面で消す — cloud 7.3・7.4
  - 〔未検査〕スクリプトが確かめるのは `prod.conf` から消えたことだけ。Mautic の画面（歯車 → API Credentials）から消したかは確かめない（消した後は、その値で読み取りを試せない）。一覧に `comegin-prod-n8n`・エージェント用・参照専用だけが残っていることを、目で見て確かめる。`CHATWOOT_ADMIN_TOKEN` は、`chatwoot-prod`・`n8n-prod` を再実行するときだけ一時的に戻す
  - `MAUTIC_SETUP_CLIENT_*` を消した後も、`mautic-prod` は止まらない（フォーム consult・自動返信・社内通知・セグメント mql と email-optin の ID と、登録のフォームをやめた印 `MAUTIC_OPTIN_FORM_RETIRED` が状態にそろっていれば、初期設定を飛ばして cron の台数だけを確かめる。2026-11-03 に直した。以前は「`prod.conf` に無い」で `mautic-prod:settings` に止まり、この手順と矛盾していた）。初期設定をやり直すときと、初期設定の定義を変えたとき（2026-11-09 の社内通知、2026-12-29 の自動返信の再開のリンクと登録のフォームの廃止。`mautic-prod:setup-client` で止まる）だけ、認証情報を作り直して書き、終わったらまた消す — cloud 7.4
- [ ] 〔警告〕**人・画面** SES の本番アクセス（P12 で申請したもの）が承認されている — cloud 4.9.2
- [ ] 〔未検査〕**人・画面** ほかの担当者を Chatwoot の受信箱「Web サイト」のメンバーにし、各自のプロフィールで「新しい会話が作成されたとき」のメール通知を有効にする（2026-11-03 の時点で、ユーザーは管理者とエージェント専用ユーザーの 2 人だけ。担当者を足したときに行う）— cloud 4.17 の 5・cloud 7.3
- [ ] **判断** [6 節](#6-判断が残っている項目r1)の項目

### P16. 段階 `operate`: 音声 SEO BI（任意。ADR-33）

2026-12-03 に追加。運用者が監視アプリの `/voice` で、音声で SEO の BI と話す機能（`backend/livekit-agent`。設計は ADR-33）。**任意**の機能で、使わない環境では作らなくてよい。
動く場所は 2 か所で、SFU（WebRTC の中継の `livekit-server`）は AWS の EC2、エージェントはオンプレの systemd（`comegin-livekit-agent`）で動く。エージェントから SFU へは外向きにつなぐので、AWS からオンプレへ入る線は増えない。
前提は P13（OpenSEO の本番のプロジェクト）と P14（承認済みの main のチェックアウト・監視アプリ）。

**`--phase operate` は、音声を使わない環境でもモジュール `livekit-agent` を動かし、SFU が無いと `livekit-agent:sfu-stack` で止まる。** 使わないなら `--skip livekit-agent` を付ける。

**手順 0〜7 は設定スクリプトに組み込んである（2026-12-03）。** `--only livekit-agent` を実行すると、次の順に確かめ、人の作業が残っていればその手前で止まってコマンドを出す。案内のとおりに済ませ、同じコマンドを実行し直す。止まる id の一覧は [`manual-steps.md`](manual-steps.md) の 0 節。

| 順 | スクリプトが確かめること | 止まる id | 人が行うこと |
|---|---|---|---|
| 0 | チェックアウトに `backend/livekit-agent` があり、origin/main から音声のエージェントの変更（ユニットの雛形を含む）が遅れていない | `checkout`・`checkout-stale` | main へのマージと、チェックアウトを origin/main に合わせる（git） |
| 1 | 本番スタックに SFU がある（出力 `LivekitSfuAutoScalingGroupName`）。出力 `LivekitUrl` と `LIVEKIT_URL` が同じ | `sfu-stack`・`prod-values` | `LivekitSfuEnabled=true` で `node cloud/deploy.mjs`（ホスト名を変えたら `prod.conf` の `LIVEKIT_URL`） |
| 2 | SFU の鍵の組（無ければ**作って状態ファイルに置く**）が SSM にあり、`prod.conf` の `LIVEKIT_SSM_STORED` が今の指紋と同じ | `ssm`・`prod-format` | 案内に出る `--show … \| aws ssm put-parameter` の 2 行と、指紋の記入 |
| 3 | 音声専用の OpenAI のキー（`VOICE_OPENAI_API_KEY`）。アイキャッチのキーで代用していれば「!」 | `openai-key`・`openai-shared`（yes で共用のまま進む） | 規約の確認とキーの発行 |
| 4 | `uv sync --locked --no-dev` と環境変数ファイル（**自動**） | `prod-values`・`uv` | — |
| 5 | 値を入れたユニット（`~/.config/comegin/setup/comegin-livekit-agent.service`）を書き、置かれたものと同じで、有効・稼働中 | `unit` | `sudo install` → `daemon-reload` → `enable --now`（雛形やパスが変わったら置き直し） |
| 6 | コード・依存・環境変数ファイルが、動いているエージェントの起動より新しくない。ヘルスが応える | `restart` | `sudo systemctl restart comegin-livekit-agent`（会話の無いときに） |
| 7 | SFU の状態（起動中か・停止中か・起動テンプレートの古い版のインスタンスが残っていないか）と、初めての接続の確認 | `sfu-stale`（yes で古い版のまま進む）・`first-call` | `node cloud/livekit-sfu.mjs start` → `/voice` → `stop` |
| 8 | チャット欄の添付（2026-12-10。任意）: 本番スタックの出力 `VoiceAttachmentBucketName` を `VOICE_ATTACHMENT_BUCKET` に、`command -v ffmpeg` の絶対パスを `FFMPEG_PATH` に**自動**で写す。出力が無い・`prod.conf` に `DOCLING_MCP_COMMAND`（絶対パス）が無い・ffmpeg か ffprobe が無ければ「!」。監視アプリの側（`next-js-prod:voice-attachments`）も同じ出力を写す | `attachments`（yes で進む。直すまで毎回聞く） | `node cloud/deploy.mjs`（`VoiceAttachmentStack`）・docling-mcp と ffmpeg を入れる・`prod.conf` に `DOCLING_MCP_COMMAND` |

**AWS は読むだけ**（`describe-stacks`・`ssm describe-parameters`〈値は読まない・復号しない〉・`autoscaling describe-auto-scaling-groups`・`describe-warm-pool`）。デプロイ・SSM への書き込み・`/etc` への書き込み・SFU の起動と停止は人が行う。
監視アプリの「設定の状況」も同じ項目（`livekit-agent.*`）を 10 分ごとに読む。主体の権限は `cloud/stacks/iam.yaml` の `StatusReaderPolicy` にある（2026-12-03 に足した。**デプロイするまで、SFU と SSM の項目は ?**）。

**デプロイし直す・起動し直すタイミング**（どれも「設定の状況」と `--check` に ✗ か ! で出る）:

| 変えたもの | 出る項目 | すること |
|---|---|---|
| SFU のテンプレート（`cloud/stacks/livekit-sfu.yaml`） | `cloud.stack-commit`（P2） | `node cloud/deploy.mjs`。その後 warm pool のインスタンスが起動テンプレートの古い版のままなら `livekit-agent.sfu` が ! を出す（作り直しは cloud 4.20 の手順 4） |
| `/voice`（`frontend/next-js`） | `next-js-prod.build`（P14） | ビルドと `restart comegin-control` |
| エージェント（`backend/livekit-agent`） | `livekit-agent.checkout` → 合わせると `livekit-agent.restart` | チェックアウトを origin/main に合わせ、`--only livekit-agent`（依存と環境変数ファイル）→ `restart comegin-livekit-agent` |
| ユニットの雛形（`onprem/systemd/comegin-livekit-agent.service`） | `livekit-agent.unit` | 値を入れ直したユニットを置き直す |
| 鍵の組 | `livekit-agent.ssm` と `next-js-prod` の注記 | SSM に入れ直して指紋を書き直す・監視アプリに写して restart・エージェントを restart |
| 添付の置き場（`cloud/stacks/voice-attachments.yaml`）・`DOCLING_MCP_COMMAND`・ffmpeg | `livekit-agent.attachments`・`next-js-prod.voice-attachments`（!） | `node cloud/deploy.mjs` → `--phase operate`（出力 `VoiceAttachmentBucketName` を両方に写す）→ 両方を restart |

**SFU の作り直しと証明書**（2026-12-10。cloud 4.20 の手順 4 の補足）:

- SFU は **warm pool**（止めたインスタンスを消さずに待たせておく置き場）で動く。`node cloud/livekit-sfu.mjs stop` はインスタンスを止めて warm pool に戻すだけ、`start` は止めたものを開始するだけ。ディスク（EBS）が残るので、TLS の証明書（Caddy。`/opt/livekit/caddy_data`）も起動のたびに取り直さない。
- **起動テンプレート**（AMI・インスタンスタイプ・UserData〈docker・livekit-server と Caddy の版・systemd のユニットの導入〉）は、インスタンスを**作るとき**にだけ使う。デプロイで変えても、warm pool に止めてあるインスタンスは古い版で作られたままで、`start` しても効かない（UserData も最初の起動で 1 回動くだけ）。食い違いは `livekit-agent.sfu` の ! で出る。
- 効かせるには、**止めた状態で** warm pool のインスタンスを終了する。Auto Scaling が新しい版で warm pool に作り直す（最大 1 台まで用意する設定）。動いている（InService）ときに終了すると、会話が切れ、代わりがすぐ起動して稼働の費用がかかる。手順:
  1. `node cloud/livekit-sfu.mjs stop`
  2. `aws autoscaling describe-warm-pool --auto-scaling-group-name comegin-prod-livekit-sfu --region ap-northeast-1 --profile comegin-prod-admin --query 'Instances[].[InstanceId,LifecycleState,LaunchTemplate.Version]'`
  3. `aws ec2 terminate-instances --instance-ids <i-…> --region ap-northeast-1 --profile comegin-prod-admin`
  4. `node cloud/livekit-sfu.mjs status` で、新しいインスタンスが `Warmed:Stopped` になるのを待つ
  5. 使うときに `node cloud/livekit-sfu.mjs start`（初回は証明書の取得で数分）
- SSM の鍵の組の変更は、起動のたびに `comegin-livekit-boot` が読むので、作り直さず `stop` → `start` で足りる。Elastic IP も起動のたびに付け直すので、作り直しても DNS は変わらない。
- **証明書は取り直しになる**: 証明書はインスタンスのディスクにあり、終了すると消える。次の `start` で Caddy が Let's Encrypt から `rtc.comegin.com`・`rtc-turn.comegin.com` の組を取り直す。Let's Encrypt は**同じ名前の組で 7 日間に 5 枚まで**で、超えると数日 `wss://` でつなげない（`/voice` が使えない）。作り直しは変更をまとめて 1 回にし、試行錯誤で繰り返さない。起動の処理が 600 秒で終わらずライフサイクルフックが ABANDON になったとき（自動の作り直し）も 1 枚使う。

**SFU が止まっているあいだのエージェント**（2026-12-10）: エージェントは再接続を試し続ける（`src/agent.py` の `max_retry`。間隔は最大 10 秒）。以前は LiveKit Agents の既定の 16 回（約 10 分）で諦め、worker が終了コード 0 で終わっていた。ユニットは `Restart=on-failure` なので起動し直されず、`livekit-agent.unit` が ✗（止まっている）になる。この変更が入る前のチェックアウトで止まっていたら、`sudo systemctl start comegin-livekit-agent`。

**添付の docling MCP の起動コマンドは絶対パスで書く**（2026-12-10。`prod.conf` の `DOCLING_MCP_COMMAND`。例と理由は `setup/setup.conf.example`）: ユニットの PATH は「uv の場所:/usr/local/bin:/usr/bin:/bin」だけ。エージェントはシェルを通さずに起動するので、`~` や `$HOME` は展開されず、相対パスはユニットの作業ディレクトリが基準になる。venv の `bin/python` と `launcher.py` を絶対パスで書く（リンク先の python 本体を書くと venv が効かず、docling が見つからない）。ffmpeg は setup が `command -v ffmpeg` の絶対パスを `FFMPEG_PATH` に写す。

**別の環境（別の AWS アカウント・ドメイン・マシン）で作るときに変わる値**:

| 値 | どこで決めるか | 既定（この環境の値） |
|---|---|---|
| シグナリングと TURN のホスト名 | `samconfig.toml` の `LivekitHost`・`LivekitTurnHost`（親スタックのホストゾーンの中の名前。2 つは別にする） | `rtc.comegin.com`・`rtc-turn.comegin.com` |
| エージェントと監視アプリの接続先 | `prod.conf` の `LIVEKIT_URL`（`wss://<LivekitHost>`。スタックの出力 `LivekitUrl` と違えば `sfu-stack` の項目が ✗ になり、apply は止まる） | `wss://rtc.comegin.com`。**ホスト名を変えたら必ず書く** |
| SFU の API キーとシークレット | 空なら設定スクリプトが作って prod の状態ファイルに置く。`prod.conf` の `LIVEKIT_API_KEY`・`LIVEKIT_API_SECRET` に書けばそちらが正 | 作った値 |
| SFU の API キーとシークレットの置き場 | SSM の `/comegin/<EnvName>/livekit/api-key`・`api-secret`（スタックの出力 `LivekitApiKeyParameterName`・`LivekitApiSecretParameterName`。設定スクリプトは出力の名前を使う） | `/comegin/prod/livekit/…` |
| SFU の起動と停止の主体 | `node cloud/livekit-sfu.mjs <start\|stop\|status> --profile <名前>`（スタックを読み、Auto Scaling グループの希望の台数を変えられる主体） | `comegin-prod-admin`。**スタック名 `comegin-prod` とリージョン `ap-northeast-1` はスクリプトに固定**で、変えるときはスクリプトを直す |
| ユニットの実行ユーザーとパス | 設定スクリプトが、実行したユーザー・`CONTROL_MAIN_CHECKOUT`・`command -v uv` から作る（雛形の `User`・`WorkingDirectory`・`PATH`・`ExecStart` の uv のパスを差し替える） | 雛形にはこの環境の値（`kamegin`・`/home/kamegin/ComeGin/main-checkout/backend/livekit-agent`・`/home/kamegin/.local/bin/uv`）が書いてある |
| 呼び出すエージェントの名前 | `prod.conf` の `LIVEKIT_AGENT_NAME`（監視アプリとエージェントで共用） | `comegin-seo-bi` |
| 会話の要約（E-12）の書き先 | `prod.conf` の `VOICE_AUDIT_DIR`（絶対パス） | `<CONTROL_WORKTREE>/docs/audits/voice` |

```bash
node setup/setup.mjs --target prod --phase operate --only livekit-agent --check   # 何も変えずに確かめる（0〜7 の項目が ✓ ✗ ! ? で出る）
node setup/setup.mjs --target prod --phase operate --only livekit-agent           # 止まったら案内に従い、同じコマンドを実行し直す
```

- [ ] **人・端末** 0. 音声のエージェントの変更を main にマージし、承認済みの main のチェックアウトを origin/main に合わせる（`git -C <チェックアウト> checkout --detach origin/main`。設定スクリプトは git を動かさない）。遅れていれば `livekit-agent:checkout-stale` で止まる。最初に `node setup/setup.mjs --target prod --phase operate --check` で、P14・P15 が済んでいることも確かめる
- [ ] **人・画面** 3. OpenAI の規約を確かめる。音声と、聞かれたときの画面の 1 フレームが OpenAI（米国）に渡る（ADR-33 のリスク受容）。記事のアイキャッチとは**プロジェクトを分けて**音声専用の API キーを発行し、`prod.conf` の `VOICE_OPENAI_API_KEY` に書く。無ければ `livekit-agent:openai-key` で止まる。`OPENAI_API_KEY` しか無いときは代用して進み、! で分けるよう知らせる — onprem「常駐させる（音声 SEO BI エージェント）」
- [ ] **人・端末** 1. SFU のスタックを作る。`samconfig.toml` の `parameter_overrides` に `LivekitSfuEnabled=true` を足し（別のドメインなら `LivekitHost`・`LivekitTurnHost` も）、`node cloud/deploy.mjs` を実行する。無ければ `livekit-agent:sfu-stack` で止まる。作った直後は、warm pool に止まった EC2 が 1 台ある。止めている間も EBS と Elastic IP の費用がかかる。**同じデプロイで、設定の状況の主体に SFU と SSM を読む権限が付く** — cloud 4.20
- [ ] **人・端末** 2. SFU の鍵の組を SSM の SecureString に入れる。**自動**: `prod.conf` に `LIVEKIT_API_KEY`・`LIVEKIT_API_SECRET` が無ければ、設定スクリプトが作って状態ファイルに置く（値は画面に出さない）。`livekit-agent:ssm` で止まったら、案内に出る `node setup/setup.mjs --target prod --show LIVEKIT_API_KEY | tr -d '\n' | aws ssm put-parameter … --value file:///dev/stdin` の 2 行を本番の管理者の資格情報で実行し、案内に出る 8 文字の指紋を `prod.conf` の `LIVEKIT_SSM_STORED` に書く。CloudFormation は SecureString を作れないので人が入れる — cloud 4.20 の手順 2
- 再実行で **自動**（4. `uv sync --locked --no-dev` とエージェントの環境変数ファイル。`prod.conf` と状態ファイルが正で、値が変わったら上書きする。形が違えば書く前に止まる〈`livekit-agent:prod-format`〉）
- [ ] **人・端末** 4. 監視アプリに写す。`node setup/setup.mjs --target prod --phase operate --only next-js-prod` を実行し、`sudo systemctl restart comegin-control` する（`next-js-prod` も `prod.conf` → 状態ファイルの順に鍵の組を読む）。`/voice` は同じ鍵の組でトークンを作る。値が無いと `/voice` は「環境変数が設定されていません」と出す — P14
- [ ] **人・端末** 5. エージェントのユニットを置く。**自動**: 設定スクリプトが雛形に `User`・`WorkingDirectory`・uv のパス・`PATH` を入れたものを `~/.config/comegin/setup/comegin-livekit-agent.service` に書く。`livekit-agent:unit` で止まったら、中身を見て `sudo install -m 644 ~/.config/comegin/setup/comegin-livekit-agent.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now comegin-livekit-agent` する（置き直しは `enable --now` の代わりに `restart`）。uv が無ければ先に入れる（`livekit-agent:uv`）— onprem「常駐させる（音声 SEO BI エージェント）」
- [ ] **人・端末** 6. 起動し直す。チェックアウトや鍵の組を変えた後は `livekit-agent:restart` で止まるので、会話の無いときに `sudo systemctl restart comegin-livekit-agent` する。ヘルス（`127.0.0.1:8081`）が応えれば済み。SFU が止まっている間は再接続のログが出続けるが、異常ではない
- [ ] 〔未検査〕**人・端末** オンプレのマシンから SFU へ外向きに出られることを確かめる。シグナリングの `443/tcp` に加えて、音声の経路（`50000-60000/udp`。出られなければ `7881/tcp` か、TURN/TLS の `rtc-turn.` の `443/tcp`）が要る。社内のファイアウォールで UDP を止めていると、接続はできても音が届かない・遅いことがある。SFU の側で開けるポートは cloud 4.20
- [ ] **人・端末** 7. 使うときだけ SFU を起動する。初めては `livekit-agent:first-call` で止まり、手順が出る: `node cloud/livekit-sfu.mjs start`（SSM の値があるかを先に確かめる。初回は証明書の取得で数分かかる）→ 監視アプリの `/voice` で接続し、接続した直後にブリーフィングが始まれば通っている → yes（状態ファイルに残し、次からは聞かない）。**初回は** `stop` → `start` の後も Elastic IP と証明書がそのままで接続できることも確かめる。失敗したら SSM Session Manager で EC2 に入り、`journalctl -u comegin-livekit-boot -b` を見る — cloud 4.20 の手順 3・5・6
- [ ] **人・端末** 使い終わったら `node cloud/livekit-sfu.mjs stop` する。起動中かどうかは `livekit-agent.sfu` の項目に出る。3 時間起動したままだと、SNS の `ops` に止め忘れの通知が来る — cloud 4.20 の手順 3

### 運用開始の後: 記事の下書きから公開・配信まで（1 ループ 1 テーマ・週 2 回）

設定の後の毎回の作業は、1 周の全体（PR の承認 → 確かめ → 公開 → 配信 → メール）が [`docs/runbooks/03-manual-improvement-cycle.md`](../docs/runbooks/03-manual-improvement-cycle.md)、記事の公開と配信の細かい手順が [`10-article-publishing.md`](10-article-publishing.md)。新しい記事はテーマの `E-13` から出る（1 テーマに最大 2 本）。キーワードの経路は、手で起動したときだけ動く（2026-12-29。ADR-41）。

## 4. 設定スクリプトが確かめる範囲

以前はどれもスクリプトが確かめず、抜けると後の段階で別の名前のエラーとして現れていた（右の列）。2026-10-28 から、読み取りで確かめられるものは確かめる（2026-11-02 に段階 `operate` を足した）。

| 手順 | 今のスクリプト | 抜けたときの見え方 | 詳細 |
|---|---|---|---|
| DB とアプリ用ユーザーの作成（db-init） | **止める**（`cloud:db-init`。タスクのログ） | admin-auth の migrate の失敗・Strapi の `password authentication failed`・Chatwoot の移行の失敗 | cloud 4.8 |
| Chatwoot の DesiredCount | **止める**（`chatwoot-prod:ecs`） | `chatwoot-prod` が本番の Chatwoot に届かない | cloud 4.11 |
| Mautic の DesiredCount（web → インストール → cron） | **止める**（`mautic-prod:ecs-web`・`ecs-cron`） | `/installer` が開かない／キャンペーンとメールが動かない | cloud 4.10・4.11 |
| 本番の n8n の provision | **行う**（`n8n-prod`） | Webhook が n8n に届かない | onprem「本番の n8n」 |
| SNS 用の IAM のキーがそのユーザーのものか | **止める**（`n8n-prod:aws-key`） | 通知とハートビートが失敗する／強い権限のキーが n8n に入る | cloud 4.5 |
| global の 2 回目（フラットレートプラン） | 警告（`cloud`） | 何も起きない（CloudFront が従量課金のまま。月 約 $9 増える） | cloud 4.3 |
| SNS の購読（`--authenticate-on-unsubscribe` 付きか） | 警告（`cloud`） | アラームが誰にも届かない／誰でも購読を解除できる | cloud 4.4 |
| SES の本番アクセス・DKIM・MAIL FROM・DMARC | 警告（`cloud`） | 顧客にメールが届かない | cloud 4.9 |
| バウンス・苦情の Mautic への反映（ADR-30） | **止める**（`mautic-prod:ses-feedback`。2026-12-24 に実装・未デプロイ。スタックの出力と、Secret に値が入っているか〈版があるかだけを見る。値は読まない〉を確かめる） | Mautic のコンタクトの状態が実際と食い違う（キャンペーンの自動送信は送らない） | cloud 4.9.9 |
| SMTP の Secret | 警告（`cloud`） | Chatwoot・Mautic のタスクが起動しない | cloud 4.6 |
| WireGuard の AMI の固定 | 警告（`cloud`） | 後のデプロイで EC2 が置き換わり、鍵が変わってトンネルが切れる | cloud 4.2.1 |
| 本番スタック・global・Lambda のコードの古さ（`DeployedCommit` の後に関係するパスが `origin/main` で変わった・記録が無い）と、`samconfig.toml` とスタックのパラメータの食い違い | 設定の状況の項目だけ（`cloud.global-commit`・`cloud.stack-commit`・`cloud.lambda-code`・`cloud.stack-params`。止める判定には混ぜない。git に届かないときは「確かめられない」） | マージした変更（テンプレート・Lambda）やタグの書き換えが本番に反映されないまま、古いものが動き続ける | cloud 4.2 |
| オンプレの Strapi・n8n のイメージの古さ（`origin/main` より古い・ビルドしたが再起動していない）と、n8n の版・ダイジェストのずれ（`.env`・動いているコンテナ・`.env.example`） | 設定の状況の項目だけ（`onprem.strapi-image`・`onprem.n8n-image`・`onprem.n8n-version`。止める判定には混ぜない。docker に届かないときは「確かめられない」） | 変更や新しい n8n の版が本番に反映されないまま、古いコードが動き続ける | onprem 2・3 |
| オンプレの IAM ユーザーのアクセスキー | 警告（`cloud`。無いのは段階 `apps`、古いキーの残りは段階 `operate`） | Strapi のメディアのアップロードと n8n の通知が失敗する | cloud 4.5 |
| n8n のハートビート | 警告（`n8n-prod`。アラームの状態） | n8n が止まっても気づけない | cloud 4.10 |
| `db:chatwoot_prepare` | 確かめない（`chatwoot-prod:ecs` の案内に出る） | Chatwoot が 500 を返す | cloud 4.10 |
| 初期設定にだけ使う値（`CHATWOOT_ADMIN_TOKEN`・`MAUTIC_SETUP_CLIENT_*`）の残り | 警告（`cloud` の段階 `operate`） | 漏れたときの影響が大きい管理者の値が残り続ける | cloud 7.3・7.4 |
| Strapi の最初の管理者とトークン | 確かめない（足りないと `mcp-prod:prod-values`・`verdant-virgo:prod-values` で止まる） | 同左 | onprem「本番の MCP」 |
| Webhook の試し送信 | 確かめない | Mautic・Chatwoot のイベントが欠ける | onprem「本番の Webhook の試し送信」 |
| オンプレのマシンの夜間の稼働 | 確かめない | 0〜8 時の定期実行が動かず、改善の提案が出ない（取り戻しもしない） | onprem「監視アプリ…」の 5 |
| 管理ポリシー 2 本（`comegin-prod-deploy`・`comegin-prod-control-plane`）の付与先 | 配信用は警告（`cloud` の段階 `apps`・`operate`）、監視アプリ用は**止める**（`next-js-prod:principal`。キーの主体まで確かめる） | 配信の手順 3 で切り替える主体が無い／監視アプリが 403 でハートビートと写しを送れない | cloud 4.5.1・4.5.2 |
| 監視アプリの本番の設定・常駐・定期実行の有効化 | **止める・行う**（`next-js-prod`。段階 `operate`。改善の周の設定は、作業場・起点・Strapi の読み取り・配信の値の欠落は周のジョブを有効にした後に止め（誤りは常に止める）、OpenAI・Strapi の書き込み・Mautic の参照用は警告。定期実行の有効化とハートビートのアラームは警告） | アラーム `onprem-heartbeat` が ALARM のまま・E-15 の写しが 0 件・改善の提案が 1 件も出ない | P14 |
| 設定の状況の主体（`comegin-prod-status-reader`）と、参照専用の GitHub のトークン | **止める**（`next-js-prod:status-principal`・`status-github`。キーの主体・付いているポリシーまで確かめる。トークンは fine-grained PAT で読めることまで。Read-only かは確かめられない）。有効なキーの数は警告（`cloud` の段階 `operate`） | 監視アプリの「設定の状況」が 403 で確認できない（画面が `?`）／知らせのメールが届かない／書き込みできるトークンが渡る（Read-only かは人が選ぶ。機械では確かめられない） | cloud 4.5.3・P14 |
| 本番の設定の状況（`/setup-status`）が常に確かめること | **監視アプリが 1 時間ごとに確かめる**（`--check` の `items` とカタログ〈`setup/status/steps.mjs`〉。製品の API も 1 時間に 1 回。2026-11-04 に 10 分から改めた。すぐ見たいときは画面の「今すぐ確かめる」）。5.3 のずれ（チェックアウトが `origin/main` より遅れている・ビルドが古い・本番の n8n が JSON と違う・公開サイトの再配信が要る〈`site-redeploy`〉）も「更新が必要」で出す。記事の公開・更新・取り下げと配信のずれは `site-articles` で確かめる（本番の Strapi の公開済みの記事と、配信中の `build-info.json` の `articles` を slug で比べる。**48 時間の猶予**を過ぎたものがあるときだけ「更新が必要」。猶予中は ✓ のまま「配信待ち」と添える。Strapi の読み取りの設定が無ければ ◇、届かなければ ?）。この 2 つは監視アプリだけが確かめる（`--check` には出ない） | 人が `git fetch` や `--check` を実行しないとずれに気づけない（PR のマージ・再配信・n8n の公開し直しの忘れ） | 仕様 5.3・P12・P14 |
| 音声 SEO BI（任意。P16）の SFU のスタック・SSM の鍵の組と `prod.conf` の一致・オンプレの外向きの通信・SFU の起動 | 一部だけ（`livekit-agent`。段階 `operate`。`prod.conf` の値の有無と形・チェックアウトの依存・ユニット・ヘルスは**止める**。SFU のスタック・SSM と `prod.conf` が同じ値か・UDP の外向きは確かめない。SSM の値の有無だけは `node cloud/livekit-sfu.mjs start` が起動の前に確かめる） | `/voice` でつないでもエージェントが入ってこない（鍵の組が違う・SFU が止まっている・`LIVEKIT_URL` がホスト名と違う）／音が届かない・遅い（UDP が出られない） | P16・cloud 4.20 |
| 公開サイトのビルドと配信の手順そのもの（`dist` の中身・同期・無効化） | 確かめない（古さだけは上の `site-redeploy`・`site-articles` が知らせる） | `--phase google` の所有権の確認が通らない・FAQ ボットが答えない。作業ツリーでビルドした `dist` を上げると、フォームが「送信できませんでした」、チャットが「チャットを表示できませんでした」になり、sitemap と canonical が開発の ngrok を指す | cloud 4.14 |

### 導入の直後は「記録が無い」の ● がまとめて出る

ビルド・デプロイの記録（`DeployedCommit`・`<タグ>-rev-<コミット>`・イメージのラベル・`build-info.json` の `articles`）は、この仕組みを入れた後の最初のデプロイから付く。**入れる前に作った本番には記録が無い**ので、設定の状況に次の 9 つが「更新が必要」(●) で出る（確かめられないのではなく、記録付きでやり直すという人の作業が残っているため）。それぞれ**記録付きでやり直すと消える**。リソースに変更が無くても、記録だけは新しくなる。

| ● の項目 | 記録付きでやり直す方法 | 正本 |
|---|---|---|
| global（`cloud.global-commit`） | `node cloud/deploy.mjs --config-env global` | cloud 4.1 |
| 本番スタック（`cloud.stack-commit`） | `node cloud/deploy.mjs` | cloud 4.2 |
| Lambda のコード（`cloud.lambda-code`） | 上の本番スタックと同じ `node cloud/deploy.mjs`（同じ記録を読む。`sam build` も含む） | cloud 4.2 |
| Chatwoot のイメージ・Mautic のイメージ（`cloud.image-commit`。2 つのうち重いほうが出て、根拠に両方の状態が並ぶ） | 製品ごとに、タグの末尾の連番を上げる（ECR のタグは上書きできない）→ 設定ファイル（`cloud/samconfig.toml`）に書く → `node cloud/images/build-push.mjs <chatwoot または mautic>` → `node cloud/deploy.mjs`（**push が先**。ECR に無いタグをデプロイすると、動いているサービスがタスクを起動できずスタックごと戻される。順は cloud 4.7・4.12 のとおり）。`cloud.stack-params` は、タグを書いたのにデプロイしていない間だけ出る | cloud 4.7・4.12 |
| Strapi のイメージ（`onprem.strapi-image`） | `node onprem/build.mjs strapi`（未コミットの変更があると止まり、`GIT_COMMIT=<HEAD>` を付けて `docker compose build` する）→ `sudo systemctl restart comegin-strapi` | onprem 2 |
| n8n のイメージ（`onprem.n8n-image`） | `node onprem/build.mjs n8n` → `sudo systemctl restart comegin-n8n` | onprem 3 |
| 監視アプリのビルド（`next-js-prod.build`。2026-11-12 に追加） | `node <チェックアウト>/onprem/build.mjs control`（承認済みの main のチェックアウトにある包み）→ `sudo systemctl restart comegin-control` | onprem「ビルドする（監視アプリ）」 |
| 記事（`site-articles`。`articles` の記録が無い古いビルド） | 次の公開サイトの配信（P12。`build-info.json` に `articles` が入る）。急ぐなら、承認済みの main のチェックアウトでビルドし直して配信する | cloud 4.14 |

- 上の 9 つ（イメージを 2 つに数える）が全部消えたら、導入は終わり。順番は決まっていない。ただし、ビルドとデプロイは **`origin/main` に入れたコミット**から行う（未コミットの変更があると、包みのスクリプトが止まる）。
- `onprem.n8n-version`・`cloud.stack-params` は記録に頼らない検査なので、導入の直後に「記録が無い」とは出ない（版・パラメータが、動いているものと違うときだけ出る）。
- 記録付きのデプロイは、**生の `sam deploy`・`docker build`・`docker push`・`docker compose build`・監視アプリの `pnpm build` では付かない**（包みのスクリプト `node cloud/deploy.mjs`・`node cloud/images/build-push.mjs`・`node onprem/build.mjs` を使う）。生のデプロイをすると記録は前のまま残り、その後の変更が ● として出続ける（包みで上げ直すと消える）。
- 消えない ● が残ったら、まず根拠の「何を実行すれば直るか」の行を実行する。それでも残るときは、記録のコミットが `origin/main` の履歴に無い（ブランチからデプロイした）ことが多い。この場合は ! で出るので、main で記録付きでやり直す。

## 5. 申告制のフラグ（`prod.conf`）

設定や状態が製品の DB や EFS の中にあり、外から読み取りだけでは確かめられないもの。**書くとスクリプトは確かめずに先へ進む。**

| フラグ | 書いてよい状態 | 詳細 |
|---|---|---|
| `ADMIN_AUTH_PROD_READY=yes` | migrate と register-alb-client が `{"ok":true}` で、Google でログインして戻れた | cloud 7.2 |
| `FAQ_BOT_SECRETS_STORED=<指紋>` | FAQ ボットの 2 つの値を Secrets Manager に入れた（ボットを作り直したら入れ直す） | cloud 7.3 |
| `MAUTIC_PROD_SETTINGS_DONE=yes` | インストールと画面の設定（API・Webhook・CORS・メール）が済んだ | cloud 7.4 |
| `MAUTIC_PROD_NIGHT_EMAIL_DONE=yes` | 配信停止の文言を夜間の停止に合わせた（2026-11-25） | cloud 4.11 |
| `MAUTIC_PROD_TRACKABLE_URLS_DONE=yes` | クリックの追跡を戻した（Disable trackable urls を No。2026-12-24） | cloud 4.11 |
| `MAUTIC_PROD_UNSUBSCRIBE_MESSAGE_DONE=yes` | 配信の停止の後に出る文を日本語にした（2026-12-29） | cloud 7.4 |
| `MAUTIC_PROD_RESUBSCRIBE_MESSAGE_DONE=yes` | 配信の再開の後に出る文を日本語にした（2026-12-28） | cloud 7.4 |

`OPENSEO_GSC_CONNECTED`・`OPENSEO_GA4_CONNECTED` は 2026-11-04 に申告制をやめた（OpenSEO の MCP の無料のツールで接続を確かめる。manual 7.6）。書いてあっても使わない。

## 6. 判断が残っている項目（R1）

既定のまま動く。決めたら `samconfig.toml` などに書いてデプロイする。

| 項目 | 今の既定 | 判断の材料 | 詳細 |
|---|---|---|---|
| **DB をサーバーレスのままにするか、クラスター（プロビジョンド）にするか** | Aurora Serverless v2（MySQL・PostgreSQL とも。最小 0.5・最大 2 ACU） | 下の「DB のコストの比較」 | cloud 6 |
| WAF の Common ルールを Count から Block に | Count | WAF のログで管理画面の保存・アップロードが Count に入っていないか | cloud 4.16 |
| n8n の親（I-11・I-12）の公開 | **公開**（2026-11-03 に決定。同じ日に試し送信で `200` を確認） | 受け口の疎通と署名の検証を確かめたか（確かめ方は onprem「本番の Webhook の試し送信」） | provision README |
| `daily-n8n-export`（本番の n8n のワークフローの書き出し）の API キー | **有効**（2026-11-02 に PR #56 でほかの定期実行とまとめて有効にした。判断の記録は無い）。コミュニティ版の n8n はキーにスコープを付けられないので、監視アプリの env に全権限のキーがある | 全権限のキーを監視アプリの env に置き続けてよいか（エージェントの env には渡らない）。受け入れないなら `enabled: false` に戻す PR を出す | `backend/control-plane/README.md` の n8n-export・`ops/README.md` |
| SES の TLS を必須のままにするか | `REQUIRE` | TLS で受けられない宛先が業務に要るか | cloud 4.9 |
| バウンス・苦情を Mautic に返す Lambda（ADR-30）をいつ作るか | **決定・実装済み**（2026-12-24 に `backend/ses-feedback` として実装。**未デプロイ**。キャンペーンの自動送信〈ADR-36〉の前提で、`mautic-prod:ses-feedback` が確かめる） | — （デプロイと Secret の値の投入が残り。cloud 4.9.9） | AA-05 の ADR-30・cloud 4.9.9 |
| SES の Mail type を Marketing に改めるか | **MARKETING に決定**（2026-12-24。ADR-36 でキャンペーンの自動送信を始めるため。旧: Transactional〈2026-10-28 のユーザーの決定〉） | — （変更は人が CLI で行う。`mautic-prod:ses-mail-type` が確かめる） | cloud 4.9.2 |
| 費用を下げる手段（Savings Plans・Fargate の ARM・mautic-cron の縮小・夜間の停止の時刻） | 夜間の停止は有効（2026-11-25 から mautic-web・mautic-cron・chatwoot-web・chatwoot-worker の 4 つを 0 時〜7 時 50 分。Chatwoot・Mautic を使う定期実行は手動）。ほかは未適用 | 1〜2 か月の実績 | cloud 3.1 |
| 公開サイトの CSP をどこで付けるか | 付けていない | CloudFront の応答ヘッダーか Astro か | cloud 5 |

### DB のコストの比較（後で判断する）

方針は「アプリケーション側に互換がある場合はサーバーレス、それ以外はクラスター。サーバーレスとクラスターでコストを比較し、後で判断する」。
単価は AWS の Pricing API の東京（`ap-northeast-1`）の値（2026-10-28 に取得。公表は 2026-10-26。月 730 時間）。1 クラスターあたり、ストレージと I/O を除く。

| 構成 | 単価 | 月額 | 向いている使われ方 |
|---|---|---:|---|
| Serverless v2・平均 0.5 ACU（今の最小） | $0.15/ACU 時 | $55 | 夜や休日に負荷がほぼ無い |
| Serverless v2・平均 1 ACU | 同上 | $110 | |
| Serverless v2・平均 2 ACU（今の上限） | 同上 | $219 | |
| クラスター・db.t4g.medium × 1 | $0.113/時 | $82 | 平均 0.75 ACU 以上で常に動く（CPU クレジットを超えると $0.09/vCPU 時が加わる） |

- **損益分岐は平均 0.75 ACU**（$0.113 ÷ $0.15）。これを超え続けるならクラスターのほうが安い。
- どちらのエンジンもサーバーレスに互換がある（Mautic は MySQL、Chatwoot・admin-auth・Strapi・n8n は PostgreSQL。2026-10-27 に東京で `db.serverless` を確認済み）。Valkey だけはサーバーレスに互換が無く（Chatwoot の Sidekiq が Redis Cluster に対応しない）、ノード 1 つ（cache.t4g.micro）にしてある。
- **判断のしかた**: 1〜2 か月動かした後、Cost Explorer の使用タイプ `Aurora:ServerlessV2Usage` と、CloudWatch の `ServerlessDatabaseCapacity`（ACU の実数）の月平均を見る（`ACUUtilization` は最大 ACU に対する % なので、2 ACU 上限なら 37.5% が 0.75 ACU）。平均が 0.75 ACU を超え続けていたら、そのクラスターだけプロビジョンドに切り替える（`cloud/stacks/data.yaml` の `DBInstanceClass: db.serverless` を直す。パラメータは無いのでテンプレートの変更になり、インスタンスの置き換えで短く止まる）。

## 7. 置き場所の方針（確認用）

| 置き場所 | もの | 理由 |
|---|---|---|
| **オンプレ** | 再帰的自己改善の仕組み: Strapi・n8n（本番）、監視アプリ（next-js ＋ control-plane）、MCP サーバ、OpenSEO、公開サイトのビルド | ADR-21 |
| **クラウド（計算）** | 成果物（正本を持つシステム）: Mautic・Chatwoot は ECS on Fargate、自作の consent-api・admin-auth・faq-bot・ses-feedback は Lambda、Astro は S3 ＋ CloudFront | ADR-21・ADR-26 |
| **クラウド（データの置き場）** | Aurora（MySQL・PostgreSQL）・ElastiCache（Valkey）・S3・EFS。オンプレの Strapi・n8n も RDS と S3 を使う | ADR-21 |
| 例外 | WireGuard の終端だけ EC2（t4g.nano）。Fargate はカーネルのモジュールと `NET_ADMIN` を持てず、Lambda は常駐できないため | cloud 6 |
