# onprem（オンプレの本番 Strapi・n8n・WireGuard と、改善ループの本番の設定手順）

ADR-21（`docs/RequirementDefinition/AA/05-application-decisions.md`）に従い、**再帰的自己改善の仕組みである Strapi と n8n の本番をオンプレで動かし、データは AWS（RDS・S3）に置く**ためのモジュール。**オンプレの本番の設定の手順はこの README にまとめる**（2026-11-02。ユーザーの決定。監視アプリ〈改善ループ〉の本番・本番の MCP・本番の n8n の設定スクリプトで止まったときの操作もここ。全体の順番は `setup/00-setup-overview.md`、クラウドの手順は `cloud/README.md`）。クラウドの製品（Mautic・Chatwoot・Astro。Umami は ADR-25 で廃止）と、クラウドに残す部品（`consent-api`・`admin-auth`・`faq-bot`。Cal.com は ADR-24 で SaaS〈cal.com〉に変わり、クラウドに置かない）は `cloud/` が作る。

| ディレクトリ | 内容 |
|---|---|
| `wireguard/` | オンプレと AWS の VPC をつなぐ WireGuard のオンプレ側。設定の雛形・鍵の生成・手順（[README](wireguard/README.md)） |
| `strapi/` | 本番の Strapi の compose。`backend/strapi-system` の Dockerfile でビルドし、RDS の `strapi` と S3 のメディアのバケットを使う |
| `n8n/` | 本番の n8n の compose（本体・runners・Webhook の受け口のリバースプロキシ）。RDS の `n8n` を使う |
| `video-render/` | 動画の書き出し（`campaign-video-render`）のイメージ `comegin-video-render:<版>` の Dockerfile。上流の `hyperframes-renderer:<版>` の上に、root 以外の uid で Chrome を起動できるようにする 1 層だけを足す（2026-12-25。人が 1 回 `docker build`。下の「動画の書き出しのイメージ」） |
| `systemd/` | 起動時に WireGuard のあとで Strapi・n8n を上げるユニットと、監視アプリ（`comegin-control`）・OpenSEO（`comegin-openseo`。WireGuard に依存しない）・音声 SEO BI エージェント（`comegin-livekit-agent`。2026-11-21。ADR-33。WireGuard に依存しない。main のチェックアウトから動かす）を常駐させるユニットの雛形（インストールは人が行う） |

## 構成

```
                    クラウド（AWS）                                      オンプレ（このマシン）
  ┌────────────────────────────────────────┐                  ┌──────────────────────────────────────────┐
  │ Mautic・Chatwoot（ECS）                │  UDP 51820       │ wg0 = 10.99.0.2                          │
  │   │ POST http://10.99.0.2:5680/webhook/*│ ◀───────────────▶ │   │                                      │
  │   ▼                                    │  WireGuard        │   ▼                                      │
  │ WireGuard の EC2（10.99.0.1）           │  （オンプレから   │ webhook-proxy（nginx）10.99.0.2:5680     │
  │                                        │   外向きに接続）  │   │ POST /webhook/* だけ（ほかは 404）   │
  │ RDS（PostgreSQL: strapi・n8n）◀────────┼──────────────────┼─ Strapi（127.0.0.1:1338）                │
  │   ▲ 5432（EC2 で SNAT）                │                  │   │                                      │
  │   └─────────────────────────────────── ┼──────────────────┼─ n8n（127.0.0.1:5679。runners と一緒）    │
  │ S3（Strapi のメディア）◀───────────────┼── インターネット越しの API（トンネルを通さない）── Strapi       │
  │ SNS（通知）◀───────────────────────────┼── インターネット越しの API ───────────────────── n8n          │
  └────────────────────────────────────────┘                  └──────────────────────────────────────────┘
```

- **オンプレ → AWS**: Strapi・n8n が RDS（5432）に届く。**トンネルを通れるのは RDS の 5432 だけ**（EC2 の forward がそれ以外を落とす）。n8n・Strapi から Mautic・Chatwoot の API を呼ぶときは、トンネルを通らず、ALB の公開ホスト名（`mkt.`・`chat.`）を使う。使える DB は DB ユーザーの権限で `strapi` `n8n` だけ。接続は TLS で、RDS の CA を検証する（Strapi は `backend/strapi-system/Dockerfile` の `NODE_EXTRA_CA_CERTS`、n8n は `n8n/Dockerfile` の派生イメージ）。
- **AWS → オンプレ**: クラウドの Mautic・Chatwoot が、n8n の Webhook（`I-11` `I-12`）に届く。**WireGuard のアドレスには n8n 本体を開かない。** 開くのは `webhook-proxy` の 5680 だけで、エディター・API・MCP はクラウドから届かない。
- **S3・SNS**: インターネット越しの API。用途ごとに権限を絞った IAM ユーザー（`comegin-<env>-onprem-strapi-media` は Strapi のメディアのバケットだけ、`comegin-<env>-onprem-n8n-sns` は SNS の 2 トピックへの発行だけ）のアクセスキーで使う。キーは人が発行して、オンプレの秘匿ファイルにだけ置く（Claude Code の環境変数には引き継がない）。

## 起動の順番

本番の全体（AWS のデプロイから公開サイトの配信まで）の中での位置は [`setup/00-setup-overview.md`](../setup/00-setup-overview.md) の P6。

**WireGuard → Strapi → n8n** の順に上げる。下の手順は 2026-10-28 に本番で通した順番。

### 前提（AWS 側。`cloud/README.md`）

| 済ませること | 節 | 済んだかの確かめ方 |
|---|---|---|
| 本番スタックのデプロイ。RDS の CA 束のハッシュ（`RdsCaSha256`）が今の束と合っている | 4.2・4.7 | DB 作成のタスク定義の `RDS_CA_SHA256` が今の束の SHA-256（4.7 の手順 3） |
| WireGuard の接続 | 4.2.1 | `sudo wg show wg0` に `latest handshake` が出ていて、`received` が 0 B でない |
| DB とアプリ用ユーザーの作成（`db-init-postgres`） | 4.8 | `aws logs tail /comegin/prod/tasks` の最後が `db-init-postgres: done` |
| Strapi のメディア用の IAM ユーザーのキー | 4.5 | 発行して控えてある |

### 1. WireGuard

`sudo systemctl enable --now wg-quick@wg0`。手順は `cloud/README.md` の 4.2.1 と [wireguard/README.md](wireguard/README.md)。`ping -c 3 10.99.0.1` が通ってから次へ進む。

### 2. Strapi（`strapi/`）

```bash
cd onprem/strapi
./dev/init-env.sh             # .env（600）を作り、鍵類を生成する。既にある値は変えない
```

`.env` に人が入れる値（エディタで書く。画面に出さない）:

| キー | 値の出どころ |
|---|---|
| `DATABASE_HOST` | `aws rds describe-db-clusters --region ap-northeast-1 --db-cluster-identifier comegin-prod-postgres --query 'DBClusters[0].Endpoint' --output text`（IP アドレスで書かない） |
| `DATABASE_PASSWORD` | Secrets Manager の `comegin/prod/strapi/DB_PASSWORD`（`cloud/README.md` の 4.8。**DB 作成のあとに取り出す**。スタックを作り直すと値が変わる） |
| `AWS_ACCESS_KEY_ID`・`AWS_SECRET_ACCESS_KEY` | Strapi のメディア用の IAM ユーザーのキー（4.5） |
| バケット名・PostHog のトークンなど | `.env.example` のコメント |

```bash
node ../build.mjs strapi      # onprem/build.mjs。docker compose build の包み。RDS の CA 束を取得して SHA-256 を照合する（合わなければ止まる。下の「つまずいたとき」）
docker compose up -d
docker compose logs -f        # エラーが繰り返されないことを見て Ctrl+C
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:1338/_health   # 204
```

**ビルドは生の `docker compose build` ではなく `node onprem/build.mjs strapi`（`onprem/strapi` からは `node ../build.mjs strapi`）で行う**（2026-11-11）。中で行うこと: (1) `backend/strapi-system`・`onprem/strapi` に未コミットの変更があれば止まる（HEAD のコミットの名前で記録するため）、(2) HEAD が `origin/main` の履歴に無ければ警告だけ出す（設定の状況で ! になる）、(3) `GIT_COMMIT=<HEAD の 40 桁>` を付けて `docker compose -f onprem/strapi/compose.yml build strapi`、(4) 再起動の案内を出す。`compose.yml` の `build.labels` が、このコミットをイメージのラベル `org.opencontainers.image.revision` に残す。「設定の状況」（`onprem.strapi-image`）はこのラベルから `origin/main` までに `backend/strapi-system`・`onprem/strapi` を変えたコミット（`*.md`・テスト類を除く）があるかを調べ、あれば ●（ビルドし直しが要る）にする。生の `docker compose build`（`GIT_COMMIT` なし）ではラベルが空になり「記録が無い」と ● になる。`origin/main` に入れたものからビルドするのが基本。**ビルドしただけでは動いているコンテナは入れ替わらない。** ビルドの後は `sudo systemctl restart comegin-strapi`（systemd で常駐させていないときは `docker compose up -d`）で再起動する。ビルドしたが再起動していないと、同じ項目が「再起動していない」で ● になる（動いているコンテナのイメージ ID を、ビルドしたイメージの ID と比べる）。

**アップロードの許可を変えたときは、本番の Strapi を再ビルド・再起動する**（2026-11-09。キャンペーンの配布物〈Agent Plugins の zip〉を builtin `campaign-asset-upload` がアップロードするため、`backend/strapi-system/config/plugins.ts` の許可するメディアの種類に `application/zip` を足した。**設定は起動時に読まれるので、このイメージで本番を作り直して再起動するまで、zip のアップロードは拒否される**）。イメージは `backend/strapi-system/Dockerfile` でビルドされる（`onprem/strapi/compose.yml` の `build.context`）ので、この変更が入った `origin/main` のチェックアウトで `node onprem/build.mjs strapi` → `sudo systemctl restart comegin-strapi`（常駐させていないときは `onprem/strapi` で `docker compose up -d`）する。再起動後、管理画面の Media Library に zip を試しに 1 つアップロードして通ることを確かめる（試しのファイルは消す）。この再起動を済ませる前に `campaign-asset-upload` を有効にしない（アップロードが失敗して、周の項目が止まる）。

**keyword（`E-01`）に読者の項目 `audience` を足したときも、本番の Strapi を再ビルド・再起動する**（2026-12-25。`docs/superpowers/specs/2026-12-25-icp-market-research-design.md` の 7 節）。新しい `keyword-researcher` は `create_keyword` に `audience` を必ず渡すので、古い Strapi のままだと作成が失敗し、失敗した作成はやり直さない規則のためその週の候補が 0 件になる。次の順で行う。

1. **マージは月曜 02:50（`weekly-keyword-research` の終了の目安）より後に行い、同じ週の日曜までに 2〜3 を済ませる。** 定期実行の定義は承認済みの main から読まれるので、マージした時点で次の月曜の実行が新しい定義になる。日曜までに済ませられないと分かったら、`ops/schedules/weekly-keyword-research.yaml` を `enabled: false` にする PR を先にマージし、3 の後に戻す（監視アプリの画面には、ジョブを 1 本だけ止める操作が無い）
2. **`comegin-strapi` のユニットの `WorkingDirectory` があるチェックアウト**（`systemctl cat comegin-strapi` で見る。`onprem/strapi` に本番の環境変数ファイルがある場所）を、この変更が入った `origin/main` の版にしてから `node onprem/build.mjs strapi` → `sudo systemctl restart comegin-strapi`（常駐させていないときは `onprem/strapi` で `docker compose up -d`）。別のチェックアウト（環境変数ファイルが無い場所）でビルドすると、compose が `ADMIN_JWT_SECRET` の未設定で止まる。ビルドの記録の版（`strapi: コミット <sha> でビルドする`）が main と同じ中身かを確かめる
3. 次の 2 つを確かめる
   - 本番の管理画面（オンプレのマシンのブラウザで `http://127.0.0.1:1338/admin`。別の端末からは `ssh -L 1338:127.0.0.1:1338 <オンプレのマシン>` の後に同じ URL）の Content Manager → Keyword で、既存の語を開くか Create new entry を押し、「audience」の項目（`midsize_owner`・`small_owner`・`field_staff`・`welfare_partner` の 4 つ）が選べる。新しい語は保存しない
   - **エージェントのトークンで `audience` が通る。** オンプレのマシンで `( set -a; . ~/.config/comegin/mcp/strapi-prod.env; set +a; node onprem/strapi/check-keyword-audience.mjs )` を動かし、`create_keyword`・`update_keyword` の 2 行がどちらも `✓ … audience あり … 値: midsize_owner・small_owner・field_staff・welfare_partner` になることを見る（エージェントと同じトークンで本番の MCP の `tools/list` を読むだけで、何も書かない。2 の前に動かすと `✗ … intent_code はあるが audience が無い` になる）。**画面で作った Admin トークンでは、2 の後も ✗ のままになる**（2026-12-25 に本番で起きた）。Strapi の MCP は、トークンの権限で許された項目だけから入力の定義を作る（`@strapi/content-manager` の `dist/server/mcp/permissions.js` の `getPermittedFields`）。画面で作ったトークンは、作った時点の項目を 1 つずつ許可しているので、後から足した項目は許可されない。管理画面の Settings → Administration Panel の API tokens で MCP 用のトークン（`STRAPI_PROD_TOKEN`）を開き、Keyword の Create・Read・Update に `audience` を足して保存する（下書きまでの権限のまま。Publish・Delete は付けない。ADR-17）。トークンの値は変わらないので、env ファイルは書き換えない。保存したら、もう一度このスクリプトで ✓ を確かめる。**ほかのコンテンツタイプに項目を足したときも同じ**（開発の setup が作るトークンは項目を指定しないので、開発ではこの問題は起きない）
4. 3 の後に、OpenSEO の Context を設定スクリプト（下の「OpenSEO の Context（正本）」）で反映する

**記事（`E-04`）の動的ゾーン `blocks` に動画の部品 `shared.video` を足したときも、本番の Strapi を再ビルド・再起動する**（2026-12-25。キャンペーンの動画〈`campaign-assets/<E-13 の ID>/video.mp4`〉を builtin `campaign-asset-upload` が記事に付けるため。部品は `backend/strapi-system/src/components/shared/video.json`〈`file`〈videos〉・`poster`・`title`・`description`・`transcript`・`duration_seconds`〉）。古い Strapi のままだと、動画の部品を含む記事の更新が失敗する。次の順で行う。

1. この変更が入った `origin/main` を、`comegin-strapi` のユニットの `WorkingDirectory` があるチェックアウトに合わせ、`node onprem/build.mjs strapi` → `sudo systemctl restart comegin-strapi`（上の audience の 2 と同じ。別のチェックアウトでビルドしない）
2. 本番の管理画面（`http://127.0.0.1:1338/admin`）の Content Manager → Article で記事を 1 つ開き、Blocks の「Add a component」に **Video** が出ることを見る（保存しない）。mp4 のアップロードは前から許可してある（`config/plugins.ts` の `video/*`。上限は Strapi の既定の 1 GB で、動画は 50 MB 以下）ので、設定の変更は要らない
3. **トークンの項目の許可は、audience と違って足さなくてよい見込み。** `shared.video` は新しい項目ではなく、前からある項目 `blocks`（動的ゾーン）の中の部品で、画面で作った Admin トークン（MCP の `STRAPI_PROD_TOKEN`）の項目の許可は `blocks` の 1 つで決まる（`@strapi/admin` 5.53.0 の `getNestedFields` は component の項目だけを分け、dynamiczone は分けない）。オンプレのマシンで `( set -a; . ~/.config/comegin/mcp/strapi-prod.env; set +a; node onprem/strapi/check-article-video.mjs )` を動かし、`create_article`・`update_article` の 2 行がどちらも `✓ … blocks あり` になることを確かめる（`tools/list` を読むだけで、何も書かない）。✗ なら、管理画面の Settings → Administration Panel の API tokens で MCP 用のトークンを開き、Article の Create・Read・Update に `blocks` を足して保存する（下書きまでの権限のまま。Publish・Delete は付けない。ADR-17。トークンの値は変わらない）。MCP の入力の定義は動的ゾーンを「何でも入る配列」として出すので、部品の名前はこのスクリプトでは見えない（Strapi の版は 2 で見る）
4. 書き込みトークン（`CONTROL_STRAPI_WRITE_TOKEN`。Settings → API Tokens の Custom。`setup/manual-steps.md` の 7.8）と、公開サイトのビルドの読み取りトークン（`SITE_STRAPI_API_TOKEN`）は、操作の単位（Upload の upload・Article の update・find・findOne）で許可していて、項目の単位の設定が無いので変えない。動画のアップロードが通るかは、監視アプリの `/runs` で `campaign-asset-upload` を「今すぐ実行」した結果で確かめる（失敗したら結果の理由を見る。認証の 403 なら 7.8 の権限を見直す）

**記事（`E-04`）に初回の公開日 `first_published_at` を足したときも、本番の Strapi を再ビルド・再起動する**（2026-12-27。`docs/superpowers/specs/2026-12-27-icp-campaign-and-reader-categories-design.md` の 6.9）。公開（管理画面の Publish・MCP）のときに空なら Strapi が埋め（`backend/strapi-system/src/index.ts`）、公開サイトが記事の公開日に使う。次の順で行う。

1. この変更が入った `origin/main` を、`comegin-strapi` のユニットの `WorkingDirectory` があるチェックアウトに合わせ、`node onprem/build.mjs strapi` → `sudo systemctl restart comegin-strapi`（上の audience の 2 と同じ。別のチェックアウトでビルドしない）。列の追加は Strapi が起動時に行う
2. 本番の管理画面（`http://127.0.0.1:1338/admin`）の Content Manager → Article で記事を 1 つ開き、「first_published_at」の項目が出ることを見る（保存しない）
3. オンプレのマシンで `( set -a; . ~/.config/comegin/mcp/strapi-prod.env; set +a; node onprem/strapi/check-article-first-published.mjs )` を動かし、`create_article`・`update_article` の 2 行がどちらも `✓ … first_published_at あり` になることを確かめる（`tools/list` を読むだけで、何も書かない）。✗ なら、管理画面の Settings → Administration Panel の API tokens で MCP 用のトークン（`STRAPI_PROD_TOKEN`）を開き、Article の Create・Read・Update に `first_published_at` を足して保存する（audience と同じで、画面で作った Admin トークンは後から足した項目を許可しない。下書きまでの権限のまま。Publish・Delete は付けない。ADR-17。トークンの値は変わらない）

あわせて、Content API の読み取りトークン 2 つ（`SITE_STRAPI_API_TOKEN`・`CONTROL_STRAPI_READ_TOKEN`。Settings → API Tokens）に、Content-plan と Keyword の `find` を足す（公開サイトのビルドがこの 2 つを読む。足りないとビルドが 403 で止まるので、その版の公開サイトをビルドする前に済ませる）。この 2 つは項目ごとの許可が無いので、`first_published_at` の項目は足さなくてよい。

### 3. n8n（`n8n/`）

```bash
cd onprem/n8n
./dev/init-env.sh             # .env（600）を作り、暗号化キーなどを生成する。N8N_ENCRYPTION_KEY は別の場所にも控える
```

`.env` に人が入れる値: `DB_POSTGRESDB_HOST`（Strapi の `DATABASE_HOST` と同じエンドポイント）と `DB_POSTGRESDB_PASSWORD`（Secrets Manager の `comegin/prod/n8n/DB_PASSWORD`。4.8）。

```bash
node ../build.mjs n8n         # onprem/build.mjs。onprem/n8n に未コミットの変更があると止まり、GIT_COMMIT を付けてビルドする
docker compose up -d
docker compose ps             # n8n・runners・webhook-proxy の 3 つが動いている（webhook-proxy は wg0 の 10.99.0.2 にバインドする）
docker compose logs -f n8n    # エラーが繰り返されないことを見て Ctrl+C
curl -s http://127.0.0.1:5679/healthz                                            # {"status":"ok"}
```

**n8n も `node onprem/build.mjs n8n` でビルドし、ビルドの後に再起動する**（2026-11-11。考え方は上の Strapi と同じ。未コミットを確かめるのは `onprem/n8n`。再起動は `sudo systemctl restart comegin-n8n`）。ラベルには、コミットのほかに取り込んだ n8n の版とダイジェスト（`com.comegin.n8n-version`・`com.comegin.n8n-digest`）も残る。「設定の状況」は次の 2 つの項目で調べる。

- `onprem.n8n-image`: ラベルのコミットから `origin/main` までに `onprem/n8n/Dockerfile`・`onprem/n8n/compose.yml` を変えたコミットがあるか。ビルドしたが再起動していないか。
- `onprem.n8n-version`: `.env` の `N8N_VERSION`・`N8N_DIGEST`・`N8N_RUNNERS_DIGEST`（**この 3 つだけを読む。ほかの値は読まず、画面にも出さない**）が、動いている n8n のラベル・runners のイメージ（版のタグとダイジェスト）と一致するか、`origin/main` の `.env.example` と一致するか。違うと ●（`.env` を上げたが作り直していない／雛形が上がったが `.env` が古い）。`.env` のほうが雛形より新しい（人が先に上げた）ときは ! で、雛形の更新を促す。n8n と runners の版が違うときも ●。
- **n8n の版を上げるとき**: `.env.example` と `.env` の `N8N_VERSION`・`N8N_DIGEST`・`N8N_RUNNERS_DIGEST` を同じ値に直し、`node onprem/build.mjs n8n` → `sudo systemctl restart comegin-n8n`（runners も入れ替わる）の順に行う（`.env.example` の変更はコミットしてから。未コミットだと止まる）。

本番の n8n の Compose のプロジェクト名は `comegin-prod-n8n`、Strapi は `comegin-prod-strapi`（`compose.yml` の `name:`）。開発の `middleware/n8n`（プロジェクト名 `n8n`）とボリュームを分けるため（下の表）。

### つまずいたとき（どれも 2026-10-28 の初回で起きた）

| 症状 | 原因 | 対処 |
|---|---|---|
| `docker compose build` が `failed to solve: digest mismatch sha256:<今の束>: sha256:<固定した値>` | AWS が RDS の CA 束を更新した（意図して止めている。改ざんの検知のため） | `cloud/README.md` の 4.7 の更新の手順（中身を確かめてから、8 か所の値を更新する。コミットする）→ `node onprem/build.mjs <strapi または n8n> --no-cache` |
| Strapi のログに `password authentication failed for user "strapi"` が繰り返される | RDS にまだ `strapi` ユーザーが無い（PostgreSQL はユーザーが無いときも同じ文言で断る）か、パスワードが Secret と違う | `cloud/README.md` の 4.8 の `db-init-postgres`（`/comegin/prod/tasks` にログが無ければ未実施）→ パスワードを取り出し直して `.env` に写す → `docker compose up -d` |
| n8n のログに `Mismatching encryption keys. The encryption key in the settings file /home/node/.n8n/config does not match the N8N_ENCRYPTION_KEY env var` | **本番の n8n が、開発の n8n のボリュームを読んだ。** プロジェクト名を書いていなかったころは、`onprem/n8n` も `middleware/n8n` もディレクトリ名から `n8n` になり、ボリューム `n8n_n8n-data`（開発の暗号化キー入り）を共有した | 今の `compose.yml` は `name:` で分けてある。古い名前で上げたコンテナが残っていれば `docker compose -p n8n down`（Strapi は `docker compose -p strapi down`）で止めてから `docker compose up -d`。**`-v` と `--remove-orphans` は付けない**（`n8n_n8n-data`・`n8n_db-data` は開発の n8n のデータ） |
| `dependency failed to start: container ... is unhealthy` | n8n 本体が起動に失敗している（runners・webhook-proxy は n8n の health を待つ） | `docker compose logs n8n` で、上の 2 行の原因を見る |
| n8n のログに `DB_POSTGRESDB_SSL_CA_FILE contained leading or trailing whitespace; the value was trimmed` | n8n は末尾が `_FILE` の環境変数をファイルの中身として読む。CA の PEM の末尾の改行を取り除いたという知らせ | 無害。対処は要らない |
| `webhook-proxy` が起動しない（`cannot assign requested address`） | wg0 が上がっておらず、`10.99.0.2` にバインドできない | 手順 1 の WireGuard を先に上げる |

### 順番の理由

- Strapi・n8n は起動時に RDS につなぐ。WireGuard が上がっていないと DB に届かず、起動に失敗する。
- **`webhook-proxy` は WireGuard のアドレス（`10.99.0.2`）にバインドする。wg0 が上がっていないと Docker がバインドできず、起動に失敗する。** `restart: unless-stopped` が再試行するが、基本は WireGuard を先に上げる。
- Strapi と n8n は互いに依存しない。順番は運用の慣習で、Strapi を先にするのは RDS の疎通を先に確かめられるため。

### 常駐させる（systemd）

`systemd/` の雛形は、`wg-quick@wg0.service` のあとに Strapi・n8n を上げる。`Requires=` なので、`wg-quick@wg0` を止める・再起動すると Strapi・n8n も止まる・再起動される（アドレスが消えるとバインドが無効になるため）。**インストールは人が行う**（`/etc` への書き込みは Claude Code では行わない）。

監視アプリ（改善ループの起動元）の雛形 `systemd/comegin-control.service` も同じ場所にある。こちらは承認済みの main のチェックアウトの `frontend/next-js` で `pnpm start` を常駐させるもので、本番の値の `.env` とビルドを済ませてから置く（`setup/00-setup-overview.md` の P14）。OpenSEO の雛形 `systemd/comegin-openseo.service` の置き方は、下の「常駐させる（OpenSEO）」。

```bash
# CHANGE_ME / CHANGE/ME を自分の環境に合わせて書き換えてから置く
sudo install -m 644 systemd/comegin-strapi.service systemd/comegin-n8n.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now comegin-strapi.service comegin-n8n.service
```

### 常駐させる（OpenSEO）

OpenSEO（`middleware/open-seo-main`。`127.0.0.1:3001`）も、オンプレで常駐させる道具（2026-11-04 に、この節を追加）。改善ループのエージェント（`seo-auditor`・`analytics-reporter`・`keyword-researcher`・`knowledge-scout`）が、夜の定期実行の中で MCP の `openseo` で Search Console・GA4・DataForSEO を読むため、止まっているとその夜の観測が欠ける。開発と本番で 1 つを共用するので、`onprem/` には置かず `middleware/` のまま動かす（TA-07 の 3.7）。設定の全体の順番は `setup/manual-steps.md` の 7.6。

**Strapi・n8n と同じく、systemd のユニット `comegin-openseo` で常駐させる**（2026-11-04 に、Docker の再起動の設定だけから改めた）。ユニットが起動のときに `docker compose up -d`、停止のときに `docker compose stop` を実行する。上流の `compose.yaml` の `restart: unless-stopped` は、動いている間に落ちたときの回復として残る。

- **Strapi・n8n との違い**: WireGuard にも RDS にも依存しない（データはこのマシンの Docker のボリューム。外へは Google と DataForSEO にインターネット越しにつなぐだけ）。そのため `Requires=` は `docker.service` だけで、`wg-quick@wg0` を止めても OpenSEO は止まらない。監視アプリのユニット（`comegin-control`）も、OpenSEO を `Wants=` に入れない（OpenSEO が止まっても、監視アプリと他の定期実行は動かし続ける）。
- **なぜユニットにしたか**: `unless-stopped` だけでは、人が `docker compose stop` したままマシンを再起動すると上がらない。ユニットなら起動のたびに `up -d` するので、止めた理由にかかわらず上がる。`systemctl status comegin-strapi comegin-n8n comegin-openseo` で、まとめて見られる。
- **`WorkingDirectory` は作業ツリーの `middleware/open-seo-main`**（設定スクリプトが環境変数ファイルを書いた場所）。監視アプリと違って main のチェックアウトにしない。環境変数ファイルはディレクトリごとにあり（`compose.yaml` の `env_file`）、別の場所に無ければ起動に失敗し、別の値で作られていれば `BETTER_AUTH_SECRET` が違うので Google の接続が切れる。

```bash
# 前提: node setup/setup.mjs --target dev --only openseo が済んでいる（環境変数ファイルの作成とイメージの取得）
# 1. 雛形の User と WorkingDirectory を自分の環境に合わせて書き換えてから置く（人が行う。/etc への書き込みは Claude Code では行わない）
sudo install -m 644 systemd/comegin-openseo.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now comegin-openseo.service
systemctl status comegin-openseo   # active (exited) なら正しい（Type=oneshot。コンテナは Docker が動かしている）
# 2. 確かめる（ユニット・コンテナ・本番のプロジェクトと接続を見る。足りなければ手順を出して yes を待つ）
node setup/setup.mjs --target prod --phase operate --only openseo
```

既に `docker compose up -d` で動いているところにユニットを入れても、`enable --now` の `up -d` は何もせず終わる（コンテナを作り直さない）。

**版を上げたら、コンテナを作り直す**（2026-11-12）。イメージは `middleware/open-seo-main/dev/setup/index.mjs` の `PINNED_IMAGE` で版とダイジェストを固定していて、設定スクリプトが環境変数ファイルの `OPEN_SEO_IMAGE` に書く（書いた回は `--force-recreate` で作り直す）。**環境変数ファイルは、コンテナを作るときにしか読まれない**ので、手で書き換えた・取り直した・書いた後に作り直しが失敗した、のどれでも、動いているコンテナは前のままになる。「設定の状況」の `openseo.image`（P14。止まる id `openseo:image`）が次の 4 つを見て、どれかなら ● にする: (1) 環境変数ファイルの `OPEN_SEO_IMAGE` が固定した版と違う（版を上げた後に書いていない → `node setup/setup.mjs --target prod --phase google --only openseo`）、(2) 動いているコンテナを作ったときのイメージの指定が、環境変数ファイルのものと違う、(3) 同じ名前のローカルのイメージを取り直したのに、コンテナが前のイメージ、(4) 環境変数ファイルの更新がコンテナを作った時刻より後。(2)〜(4) は `middleware/open-seo-main` で `docker compose up -d --force-recreate open-seo`（`systemctl restart comegin-openseo` は、指定が同じだと作り直さない）。作り直すと数十秒〜1〜2 分止まるので、夜の定期実行（JST 0〜8 時）と重ねない。

守ること:

- **作業で止めるときは `sudo systemctl stop comegin-openseo`、戻すときは `sudo systemctl start comegin-openseo`。** `docker compose stop` で止めると、ユニットは active のまま残り、`systemctl start` しても何もしない（`RemainAfterExit=yes`）。そのときは `sudo systemctl restart comegin-openseo` か、`middleware/open-seo-main` で `docker compose up -d` で戻す。
- 環境変数ファイルを書き換えた後の作り直し（`--force-recreate`）は、これまでどおり設定スクリプト（`--only openseo`）が行う。ユニットを通さなくてよい。
- **`docker compose down -v` をしない。** ボリューム `open-seo-main_open_seo_data` に、プロジェクトと Search Console・GA4 の OAuth のトークンが入っている。消すと、プロジェクトの作成と接続をやり直すことになる（`setup/manual-steps.md` の 7.6）。
- **環境変数ファイルの `BETTER_AUTH_SECRET` を変えない**（保存済みのトークンの暗号鍵。変えると接続が全部切れる）。
- **トンネルを張らない**（`local_noauth` で認証が無い。費用の出るツールも同じ `/mcp` にある）。別の端末から画面を開くときは `ssh -L 3001:127.0.0.1:3001` を使い、ブラウザでは `http://localhost:3001` を開く（Google の OAuth のリダイレクト URI に合わせる）。
- 夜（JST 0〜8 時）もマシンが動いていること（監視アプリと同じ。「監視アプリ（改善ループ）を本番で動かす」の 5）。

### OpenSEO の Context（正本）

OpenSEO の本番のプロジェクト（Domain が `comegin.com`）の Project settings → Context（事業の概要・いまの目標・立ち位置・書き方・自由欄・競合・主要ページ）の正本は `onprem/openseo/project-context.json`（2026-12-23 に追加）。SAM と改善ループのエージェント（`keyword-researcher`・`knowledge-scout`・`seo-auditor` ほか）が、SEO の作業の前に `get_project_context` で読む。

- 書くのは設定スクリプト: `node setup/setup.mjs --target prod --phase google --only openseo` が、正本と違えば MCP の `update_project_context`（費用は出ない）で書く。`--check` と段階 operate は比べるだけ（違えば ✗）。
- **画面や SAM で文を直したら、正本にも写す。** 写さないと、次の apply で正本の文に戻る。正本に無い競合・主要ページ・自由欄（SAM やエージェントが足したもの）は消さない。
- 調査記録（research log）は記録なので正本に置かない（エージェントと SAM が `appendResearchLog` で足す）。
- 料金は税別で書く（創業計画書の料金表が正）。
- 2026-12-25 に、`current_goal` の優先 2・4 を読者の枠（A 中規模企業の経営者 4・B 小規模事業者 2・C 現場・技術 2・D 提携先 2。A・B・D は KD 45 まで）に改め、`operating-rules` に「キーワードに読者を付ける・『大阪』を入れない」を足した（`docs/superpowers/specs/2026-12-25-icp-market-research-design.md`）。反映は下の Strapi の再起動の後に、上の設定スクリプトで行う

### 常駐させる（音声 SEO BI エージェント）

音声で話せる SEO の BI の担当（`backend/livekit-agent`。LiveKit Agents の Python）も、オンプレで常駐させる（2026-11-21 に、この節を追加。ADR-33。設計は `docs/RequirementDefinition/TA/07-onprem-control-plane.md` の 3.8）。運用者が監視アプリの `/voice` で接続すると、AWS の SFU から dispatch（`agent_name="comegin-seo-bi"`）を受けてルームに入り、OpenSEO の MCP（`127.0.0.1:3001/mcp`。無料の参照系だけ）を読んで話す。

- **動かすのは承認済みの main のチェックアウトの `backend/livekit-agent`**（ADR-18。監視アプリ `comegin-control` と同じ）。環境変数のファイルは、そのチェックアウトの `backend/livekit-agent/.env.local`（`src/agent.py` が読む。600。setup が作る）。
- **コンテナに入れず、このマシンで直接動かす。** OpenSEO は `127.0.0.1:3001` だけで受け、Host が localhost 系でないと 403 を返すため。
- **SFU へは外向きにつなぐ**（wss）。AWS からこのマシンへ入る線は増えない（ADR-21）。WireGuard も使わない。受けるのはヘルスの `127.0.0.1:8081` だけ。
- **`Requires=` を付けていない**（`After=comegin-openseo` で順番だけそろえる）。SFU（AWS）や OpenSEO が止まっていても、エージェントは動き続ける。**SFU が止まっているあいだは再接続のログが出続けるが、異常ではない**（プロセスは落ちない。SFU は使うときだけ人が起動する。`cloud/README.md` の 4.20）。
- 監視アプリ（`comegin-control`）とも互いに依存しない。
- **別のマシンに作るとき**（2026-12-03）:
  - ユニットの雛形の `User`・`WorkingDirectory`・`ExecStart` の uv のパス・`PATH` は、この環境の値（`kamegin`・`/home/kamegin/...`）。設定スクリプトが、実行したユーザー・`CONTROL_MAIN_CHECKOUT`・`command -v uv` で差し替えたものを `~/.config/comegin/setup/comegin-livekit-agent.service` に書くので、それを置く（2026-12-03）。
  - 外向きの通信は wss（443/tcp）だけでは足りない。音声の経路（SFU の `50000-60000/udp`。出られなければ `7881/tcp` か、TURN/TLS〈`rtc-turn.` の 443/tcp〉）にも出られるようにする。UDP を止めていると、接続はできても音が届かない・遅いことがある。
  - 全体の順番と、人が行う作業は `setup/00-setup-overview.md` の P16。

人が行うこと（Claude Code は `/etc` に書き込まない・起動しない）:

```bash
# 前提: OpenSEO が常駐している（上の「常駐させる（OpenSEO）」。本番のプロジェクト comegin.com と GSC・GA4 が接続済み）。
# 1. 設定スクリプトを実行する。SFU のスタック → SSM → OpenAI のキー → 依存と環境変数ファイル → ユニット → 起動し直し → 初めての接続の順に
#    確かめ、人の作業の手前で止まってコマンドを出す（setup/00-setup-overview.md の P16）。止まったら案内のとおりにして、同じコマンドを実行し直す
node setup/setup.mjs --target prod --phase operate --only livekit-agent
# 2. livekit-agent:unit で止まったら、値を入れたユニット（設定スクリプトが書く。中身を見てから）を置いて常駐させる
sudo install -m 644 ~/.config/comegin/setup/comegin-livekit-agent.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now comegin-livekit-agent
systemctl status comegin-livekit-agent                 # active (running) なら正しい
journalctl -u comegin-livekit-agent -n 50 --no-pager   # SFU が止まっていれば、再接続のログが出続ける（異常ではない）
# 3. もう一度 1 を実行する。初めては livekit-agent:first-call で止まり、SFU の起動 → /voice で接続 → 停止の手順が出る（接続した直後にブリーフィングが始まれば通っている）
```

**チェックアウトを更新した後は、setup（手順 1）をもう一度実行してから `sudo systemctl restart comegin-livekit-agent` する**（依存と環境変数のファイルをそろえるため）。忘れても、コード・依存・環境変数ファイルがプロセスの起動より新しいことを `livekit-agent.restart` が検知し、`--check` と監視アプリの「設定の状況」に ✗ で出る（2026-12-03）。

守ること:

- **止める・restart するのは会話の無いときにする。** `TimeoutStopSec=150`。止めると、新しいジョブを受けずに会話の終わりを最大 60 秒待ち（drain）、それでも終わらなければ会話（最長 30 分）を打ち切って、終わりの処理（usage のログ・`E-12` の書き出し）の応答を最大 30 秒、プロセスの終了を最大 30 秒待つ。**最悪は 60＋30＋30＝120 秒で、ふだんは 90 秒前後**。
- **開発（`uv run src/agent.py dev`）と同時に動かさない。** ヘルスのポート 8081 が同じで衝突する。開発で試すときは `sudo systemctl stop comegin-livekit-agent` してから行い、終わったら `start` で戻す。
- **秘密値（`LIVEKIT_API_SECRET`・`OPENAI_API_KEY`）を画面とログに出さない。** ユニットにも書かない。
- **画面共有に個票（Mautic のコンタクト・Chatwoot の会話・フォームの本文）を映さない。** 聞かれたときの画面の 1 フレームは OpenAI（米国）に渡る（ADR-33 のリスク受容）。
- 対話の要約（`E-12`。`source: voice`）は `VOICE_AUDIT_DIR`（監視アプリの作業場の `docs/audits/voice/`）に書かれる。未設定なら書かれない（起動のときに警告が 1 回出る）。

## 監視アプリ（改善ループ）を本番で動かす

再帰的自己改善の起動元は、オンプレの監視アプリ（`frontend/next-js` ＋ `backend/control-plane`。`127.0.0.1:3200`）だけ（TA-07 の 3.5。本番の n8n はローカルのエージェントを起動できない）。監視アプリは開発と本番の区別が無い 1 つのインスタンスで、**エージェントが書き込む先が本番（`*-prod` の MCP）なので、このインスタンスを本番の値で常駐させる**。2026-11-02 の監査で、監視アプリが起動しておらず、アラーム `comegin-prod-onprem-heartbeat` が ALARM、E-15 の写しが 0 件だった。

設定スクリプトの段階 `operate` のモジュール `next-js-prod`（`frontend/next-js/setup/prod/index.mjs`）が、この節の手順を確かめ・行う。人の作業に当たると止まって案内する（下の表）。

```bash
node setup/setup.mjs --target prod --phase operate --check   # 何も変えずに、どこまで用意できているか
node setup/setup.mjs --target prod --phase operate           # 止まったら案内に従い、同じコマンドを実行し直す
```

### 守ること

- 動かすのは**承認済みの main のチェックアウト**（`CONTROL_MAIN_CHECKOUT`。空なら `SITE_BUILD_CHECKOUT`）の `frontend/next-js`。作業ツリーで `pnpm dev` したものを本番の起動元にしない（ADR-18。作業ツリーの未承認の変更が管制のコードに効いてしまう。定期実行の定義とエージェント定義をそのチェックアウトから読むのと同じ考え方）。チェックアウトの `.env` は `next-js-prod` が書き、作業ツリーの `.env`（開発のモジュールが書く）とは別のファイル
- 秘密値（AWS のキー・`GITHUB_TOKEN`・`MISWRITE_*`・`CONTROL_N8N_EXPORT_API_KEY`）は監視アプリのサーバー側だけに置き、エージェントの子プロセスには渡らない（許可リストの `env`。`backend/control-plane/README.md`）。**Claude Code に `.env` や資格情報ファイルを書かせない・読ませない**
- AWS のキーは、監視アプリ専用の資格情報ファイル（既定 `~/.config/comegin/control-plane/aws-credentials`。600）にだけ置く。`~/.aws/credentials`（管理者のキーと混ざる）や作業ツリーの中（エージェントの cwd）に置かない（`cloud/README.md` の 4.5.2）
- **`CONTROL_SCHEDULER_ENABLED=true` にすると、`ops/schedules/*.yaml` のうち `enabled: true` のジョブ（2026-12-29 の時点で 36 本中 22 本。費用の出るものを含む）が、その日の夜から動く。** 有効・無効を変えるのは人が PR で行う（下の手順 5。一覧は `ops/README.md`）

### ビルドする（監視アプリ）

**ビルドは生の `pnpm build` ではなく、承認済みの main のチェックアウトにある包みで `node <チェックアウト>/onprem/build.mjs control` と行う**（2026-11-12。Strapi・n8n の `node onprem/build.mjs <名前>` と同じ考え方）。包みは、自分のファイルの場所のリポジトリをビルドするので、**作業ツリーの `onprem/build.mjs` を実行しない**（作業ツリーをビルドしてしまう）。**チェックアウトの更新・ビルド・再起動は、同じ日の日中に続けて行う**（間に夜を挟まない）。ADR-41（週 2 回の周）の分は **2027-01-11 0:00 より前**に行う（理由と手順は [`setup/manual-steps.md` の 7.10](../setup/manual-steps.md)）。中で行うこと:

1. `backend/control-plane`・`frontend/next-js` に未コミットの変更があれば止まる（HEAD のコミットの名前で記録するため）
2. HEAD が `origin/main` の履歴に無ければ警告だけ出す（設定の状況で ! になる）
3. `backend/control-plane` → `frontend/next-js` の順に `pnpm install --frozen-lockfile && pnpm build`（next-js は control-plane の `dist` を取り込むので、この順。lockfile は書き換えない）
4. ビルドしたコミットを `frontend/next-js/.next/comegin-build.json` に書く
5. 再起動の案内を出す。**ビルドしただけでは、動いている監視アプリは前のビルドのまま**（`sudo systemctl restart comegin-control`）

「設定の状況」の `next-js-prod.build` は、記録のコミットから `origin/main` までに `backend/control-plane`・`frontend/next-js`（`*.md`・テスト類・`frontend/next-js/setup` を除く）を変えたコミットがあれば ● にする。`next build` は `.next/` を作り直すので、包まずに `pnpm build` すると記録が消えて「記録が無い」の ● になる。定義（`ops/schedules`・`.claude/agents`）と設定の状況のカタログは、動いている監視アプリが読み直すので、定義だけの PR ではビルドも再起動も要らない（チェックアウトを `origin/main` に合わせるだけ）。`next-js-prod.systemd` は、ビルドや依存の入れ直しの後に起動し直していないと ●（`next-js-prod:restart`）になる。

### 止まる id と、人が行うこと

| 表示の id | いつ止まるか | すること |
|---|---|---|
| `next-js-prod:checkout` | `CONTROL_MAIN_CHECKOUT` が無い・作業ツリーと同じ・`origin/main` と違うコミット | `git -C <作業ツリー> fetch origin && git -C <チェックアウト> checkout --detach origin/main`（setup は git を書き換えない。`setup/manual-steps.md` の 6 節） |
| `next-js-prod:build` | `backend/control-plane/dist/`・`frontend/next-js/.next/` が無い・ビルドしたコミットの記録（`frontend/next-js/.next/comegin-build.json`）が無い・記録から `origin/main` までに `backend/control-plane`・`frontend/next-js` のコードが変わった・依存が `pnpm-lock.yaml` と違う（`node_modules/.pnpm/lock.yaml` と比べる）・依存を入れ直す前のビルド・control-plane をビルドし直す前の next-js のビルド | **チェックアウトにある**包みで `node <チェックアウト>/onprem/build.mjs control`（下の「ビルドする（監視アプリ）」）→ `sudo systemctl restart comegin-control` |
| `next-js-prod:principal` | IAM ユーザー `comegin-prod-control-plane` が無い・管理ポリシー `comegin-prod-control-plane` 以外も付いている・資格情報ファイルが無い／600 でない・そのキーの主体が違う | `cloud/README.md` の 4.5.2（ユーザーの作成・ポリシーの付与・キーの発行を人が自分の端末で）。別の場所に置いたなら `prod.conf` に `CONTROL_AWS_CREDENTIALS_FILE=` |
| `next-js-prod:status-principal` | IAM ユーザー `comegin-prod-status-reader` が無い・管理ポリシー `comegin-prod-status-reader` 以外も付いている・資格情報ファイルが無い／600 でない・そのキーの主体が違う | `cloud/README.md` の 4.5.3（下の「設定の状況を有効にする」の 1）。別の場所に置いたなら `prod.conf` に `CONTROL_STATUS_AWS_CREDENTIALS_FILE=` |
| `next-js-prod:status-github` | 参照専用の GitHub のトークンのファイルが無い／600 でない／空・`github_pat_` で始まらない（classic など）・トークンでリポジトリを読めない（401・403・404）・応答に `X-OAuth-Scopes` が付く（classic の印） | 下の「設定の状況を有効にする」の 2。別の場所に置いたなら `prod.conf` に `CONTROL_STATUS_GITHUB_TOKEN_FILE=` |
| `next-js-prod:agent-worktree` | **周のジョブが 1 本でも有効（`enabled: true`）なとき**、`prod.conf` に `CONTROL_WORKTREE`（エージェント専用の作業場）が無い・git のチェックアウトでない。**開発のリポジトリ（作業ツリー）か main のチェックアウトと同じ場所・絶対パスでないときは、周のジョブが無効でも常に止まる**（周のジョブがすべて無効で無いだけなら警告） | 人が `git -C <開発のリポジトリ> fetch origin && git -C <開発のリポジトリ> worktree add --detach ~/ComeGin/agent-worktree origin/main` で作り、`CONTROL_WORKTREE` に書く（`setup/manual-steps.md` の 6.2）。**3 つの場所は互いに別** |
| `next-js-prod:cycle` | `YYYY-MM-DD` の形でない・月曜の日付でない（**常に止まる**）。`CONTROL_CYCLE_ANCHOR` が無いだけなら、**周のジョブが 1 本でも有効なとき**だけ止まる（すべて無効なら警告） | 周の起点（JST の月曜）を決めて書く（`setup/manual-steps.md` の 7.10） |
| `next-js-prod:strapi-tokens` | `CONTROL_STRAPI_URL` が開発の Strapi（:1337）や URL でない・書き込みトークンだけがあり読み取りが無い・書き込みトークンが読み取り（か MCP の `STRAPI_PROD_TOKEN`）と同じ値（**常に止まる**）。`CONTROL_STRAPI_READ_TOKEN` が無いだけなら、**周のジョブが 1 本でも有効なとき**だけ止まる（無い間は `CONTROL_STRAPI_URL` も環境変数ファイルに書かない。片方だけだと監視アプリが起動時に例外にするため）。書き込みトークンが**無いだけ**なら止まらず警告（アイキャッチと配布ファイルのアップロードが `skipped`） | 本番の Strapi で読み取り・書き込みの API トークンを発行して書く（`setup/manual-steps.md` の 7.8。書き込みに公開の権限を付けず、開発の Strapi で公開できないことを確かめる） |
| `next-js-prod:deploy-values` | **周のジョブが 1 本でも有効なとき**、`CONTROL_DEPLOY_AWS_PROFILE` が無い・バケット／ディストリビューション ID が `prod.conf` にもスタックの出力にも無い（すべて無効なら警告。スタックを読めないときは ? になる）。3 つで 1 組なので、1 つでも欠けるあいだは 3 つとも環境変数ファイルに書かない | `CONTROL_DEPLOY_AWS_PROFILE` に人の SSO のプロファイル名を書く（`cloud/README.md` の 4.14。バケットは出力 `AstroBucketName`、ID は `DistributionId`） |
| `next-js-prod:openai` | **任意の機能**。`OPENAI_API_KEY` が無いだけ・`sk-` で始まらないときは止まらず警告（`article-cover` が `skipped`・認証で失敗）。`CONTROL_COVER_MAX_PER_RUN` が 1〜10 でない・`CONTROL_OPENAI_IMAGE_SIZE` の形が違うときに止まる | `setup/manual-steps.md` の 7.7（Images だけのプロジェクトキーと月の上限） |
| `next-js-prod:gemini` | **任意の機能**（2026-12-25）。`GEMINI_API_KEY` が無いだけ・`AIza` で始まらないときは止まらず警告（BGM が作られず `campaign-video-render` が `skipped`・認証で失敗）。`CONTROL_MUSIC_MODEL` の形が違うときだけ止まる | `setup/manual-steps.md` の 7.12（Google AI Studio のキー。Lyria は 1 回ごとに課金される） |
| `next-js-prod:video-render` | **任意の機能**（2026-12-25）。`CONTROL_VIDEO_RENDER_DOCKER=true` のときだけ、docker・書き出しのイメージ（`docker image inspect`）・ユニットの `User` の docker グループ・ユニットの PATH の docker を確かめ、欠けると警告（`yes` で進む）。`false`（既定）のときの docker・イメージと、hyperframes の CLI・`doctor` は参考の表示だけ。`CONTROL_VIDEO_RENDER_DOCKER`・`CONTROL_VIDEO_RENDER_IMAGE`・`CONTROL_VIDEO_MAX_BITRATE` の形が違うときだけ止まる | `setup/manual-steps.md` の 7.13 |
| `next-js-prod:mautic-reader` | **任意の機能**。認証情報が 2 つとも無いだけなら止まらず警告（`cycle-collect` が campaign の項目の中身を埋めず、送信の開始を確かめない）。片方だけ・`MAUTIC_CLIENT_ID`・`MAUTIC_RO_CLIENT_ID`・`MAUTIC_SETUP_CLIENT_ID`・`N8N_MAUTIC_CLIENT_ID` と同じ値・URL の形が違うときに止まる | `setup/manual-steps.md` の 7.9（control-plane 用に別に発行） |
| `next-js-prod:mautic-publish` | **任意の機能**。認証情報が 2 つとも無い・送信の前提がそろわないだけなら止まらず警告（`campaign-send` は送らない）。片方だけ・参照用の組が無く `CONTROL_MAUTIC_URL` が空になる・ほかの用途と同じ ID のときに止まる | 下の「監視アプリの送信の資格情報」 |
| `next-js-prod:prod-values` | 下の表の必須の値が `prod.conf` に無い | 表示されたキーを `prod.conf` に書く |
| `next-js-prod:i13-github` | **任意の機能。止まらず `!` で確認を求める**。`GITHUB_TOKEN` が `.env` に無い（I-13 の起票・n8n の書き出しが `skipped`、改修案のマージを確かめられない） | 下の「I-13 の起票を有効にする（`GITHUB_TOKEN`）」。まだ使わないなら yes で進む |
| `next-js-prod:systemd`・`systemd-dir` | ユニット `comegin-control` が無い・動いていない・チェックアウト以外で動いている | 下の「常駐させる（監視アプリ）」 |
| `next-js-prod:restart` | `.env` を書き換えた後、またはビルド・依存の入れ直しの後に `comegin-control` を起動し直していない（ビルドと `node_modules/.pnpm/lock.yaml` の日時を、動いているプロセスの起動時刻と比べる。2026-11-12） | `sudo systemctl restart comegin-control` |
| `next-js-prod:start` | ユニットは active だが 3200 が応答しない | `journalctl -u comegin-control -n 50` で起動の失敗を見る（control-plane の設定不正は変数名だけが出る） |

### チェックアウトの `.env` に書く値

`next-js-prod` が `prod.conf`・状態・スタックの出力から書く（`prod.conf` が正本なので、`.env` を手で直しても次の実行で戻る。`BETTER_AUTH_SECRET` は `dev/init-env.sh` が作り、触らない）。

| 変数 | 本番の値 | 出どころ |
|---|---|---|
| `BETTER_AUTH_URL`・`GOOGLE_CLIENT_*`・`CONTROL_ADMIN_EMAILS` | `BETTER_AUTH_URL` は `prod.conf` の `CONTROL_PUBLIC_URL`、**無ければ `http://127.0.0.1:3200`**（作業ツリーの `.env` からは引き継がない。手元以外の URL なら警告。下の「開く（監視アプリ）」）。`GOOGLE_CLIENT_*`・`CONTROL_ADMIN_EMAILS` は `prod.conf` の `CONTROL_GOOGLE_CLIENT_*`・`CONTROL_ADMIN_EMAILS`、無ければ今の監視アプリ（作業ツリーの `.env`）の値を引き継ぐ。Google のクライアントの Authorized redirect URIs に `<BETTER_AUTH_URL>/api/auth/callback/google` があること | `setup/manual-steps.md` の 7.2 |
| `CONTROL_MAIN_CHECKOUT`・`CONTROL_WORKTREE` | 承認済み main のチェックアウトと、**エージェント専用の作業場**（開発のリポジトリとは別の 3 本目の `git worktree`。周のジョブを有効にするなら必須。3 つは互いに別の場所）の絶対パス（`CONTROL_DATA_DIR`・`CONTROL_AGENT_HOME` は `prod.conf` にあれば）。`CONTROL_WORKTREE_SYNC`（任意。空なら `true`）は、周の始まりに作業場を `origin/main` に合わせるか | `setup/manual-steps.md` の 6・6.2 節 |
| `CONTROL_CYCLE_ANCHOR` | **周のジョブを有効にするなら必須**（すべて無効なら無くても警告だけ）。改善の周の起点。JST の月曜の日付 `YYYY-MM-DD`。周の ID は `C-<始まりの日付>`。2027-01-11 からの週 2 回の周では計算に使わないが、消さない（無いと `skipped`） | `setup/manual-steps.md` の 7.10 |
| `CONTROL_STRAPI_URL`・`CONTROL_STRAPI_READ_TOKEN`・`CONTROL_STRAPI_WRITE_TOKEN` | URL は `prod.conf` の `CONTROL_STRAPI_URL`、空なら `http://127.0.0.1:1338`（オンプレの本番の Strapi）。**読み取りトークンは周のジョブを有効にするなら必須**（`article`・`category` の find・findOne〈下書きを含む〉と `content-plan`・`keyword` の find。配信用のビルドの `STRAPI_API_TOKEN` にもなる）。書き込みトークンは任意（アップロードと `article` の更新だけ。公開の権限なし。無ければ `article-cover`・`campaign-asset-upload` が `skipped`）。URL と読み取りは 2 つで 1 組 | `setup/manual-steps.md` の 7.8 |
| `CONTROL_DEPLOY_BUCKET`・`CONTROL_DEPLOY_DISTRIBUTION_ID`・`CONTROL_DEPLOY_AWS_PROFILE` | **周のジョブを有効にするなら必須**（3 つで 1 組）。画面に出す配信のコマンドに埋める値。バケット・ディストリビューション ID は `prod.conf` に無ければスタックの出力 `AstroBucketName`・`DistributionId`。プロファイル名は `prod.conf` の `CONTROL_DEPLOY_AWS_PROFILE`（人の SSO のプロファイル名）。監視アプリは値を埋めるだけで、配信しない・AWS を呼ばない | `cloud/README.md` の 4.14 |
| `OPENAI_API_KEY`・`CONTROL_OPENAI_IMAGE_MODEL`・`CONTROL_OPENAI_IMAGE_SIZE`・`CONTROL_COVER_MAX_PER_RUN` | 任意（アイキャッチ画像用。`OPENAI_API_KEY` が無ければ `article-cover` は `skipped`）。**モデルは監視アプリの「実行モデル」（`/models`）で選ぶ**（2026-11-12。選ぶとすぐ次の実行から効き、起動し直しは要らない）。`CONTROL_OPENAI_IMAGE_MODEL` は、画面でまだ選んでいないときの初期値。モデル・サイズは空なら既定（`gpt-image-2.5-sunburst`・`1536x1024`）、枚数の上限は 1〜10（既定 3）。**上げるなら `ops/schedules/article-cover.yaml` の `timeout_sec` も上げる**。費用が出る | `setup/manual-steps.md` の 7.7 |
| `GEMINI_API_KEY`・`CONTROL_MUSIC_MODEL` | 任意（キャンペーンの動画の BGM。2026-12-25。Gemini API の Lyria）。キーが無ければ BGM が作られず、`campaign-video-render` は `skipped`。モデルは監視アプリの「実行モデル」（`/models`）の選択が優先し、選んでいなければこの値、空なら既定 `lyria-4`（2026-12-27）。1 回ごとに費用が出る（再試行はしない）。キーは監視アプリのプロセスだけが持ち、エージェントにも書き出しのコンテナにも渡さない | `setup/manual-steps.md` の 7.12 |
| `CONTROL_VIDEO_RENDER_DOCKER`・`CONTROL_VIDEO_RENDER_IMAGE`・`CONTROL_VIDEO_MAX_BITRATE` | 任意（動画の書き出しの方式。2026-12-25）。**書き出しは docker の `--network none` でしか行わない**（エージェントが書いた HTML と JS を Chrome で動かすため）。既定の `false` では監視アプリは書き出さず、人が端末で実行するコマンドを結果に出す。`true` にすると監視アプリが自分で `docker run` する（ユニットの `User` を docker グループに入れることになり、docker グループは root 相当）。イメージは空なら `comegin-video-render:0.10.59`（`video-render/` の派生。hyperframes の CLI の版と合わせる）、映像のビットレートの上限は空なら `4M`（50 MB に収めるため） | `setup/manual-steps.md` の 7.13 |
| `CONTROL_MAUTIC_URL`・`CONTROL_MAUTIC_CLIENT_ID`・`CONTROL_MAUTIC_CLIENT_SECRET` | 任意（3 つで 1 組。無ければ `cycle-collect` が campaign の項目の中身を埋めず、送信の開始を確かめない）。control-plane 用に別に発行した、Mautic の参照用の API 認証情報。URL は空なら `MAUTIC_BASE_URL`、無ければ `https://mkt.comegin.com` | `setup/manual-steps.md` の 7.9 |
| `CONTROL_SCHEDULER_ENABLED` | `true`（`enabled: true` のジョブがその日の夜から動く。`enabled: false` のジョブは登録されない） | — |
| `ANTHROPIC_API_KEY` | **必須**。本番の運用に使う API キー（費用はここに付く） | `setup/manual-steps.md` の 7.3 |
| `SITE_URL` | `prod.conf` の `PUBLIC_SITE_URL`（`weekly-lighthouse` の計測対象） | — |
| `AWS_REGION`・`AWS_PROFILE`・`AWS_SHARED_CREDENTIALS_FILE`・`RUNLOG_BUCKET` | `ap-northeast-1`・`comegin-prod-control-plane`・資格情報ファイルの絶対パス・スタックの出力 `RunLogBucketName` | `cloud/README.md` の 4.5.2 |
| `CONTROL_SETUP_STATUS_ENABLED`・`CONTROL_STATUS_AWS_CREDENTIALS_FILE`・`CONTROL_STATUS_AWS_PROFILE`・`CONTROL_STATUS_GITHUB_TOKEN_FILE`・`CONTROL_STATUS_ALERT_TOPIC_ARN`・`CONTROL_STATUS_LINK_BASE`・`CONTROL_STATUS_WORKTREE` | `true`・`~/.config/comegin/status-reader/aws-credentials` の絶対パス・`default`・`~/.config/comegin/status-reader/github-token` の絶対パス・スタックの出力 `OpsAlertTopicArn`・`BETTER_AUTH_URL` と同じ値（メールのリンクの根）・apply を実行した開発のリポジトリ（作業ツリー）の絶対パス（設定の確認が `cloud/samconfig.toml`・`onprem/*/.env` などの追跡しないファイルを読む場所。エージェント専用の作業場 `CONTROL_WORKTREE` には無いので、そこを使うと「無い」と出る）。ファイルの中身は書かない。画面の使い方は下の「設定の状況を有効にする」 | `cloud/README.md` の 4.5.3・`backend/control-plane/README.md` |
| `MISWRITE_CHATWOOT_BASE_URL`・`..._ACCOUNT_ID`・`..._API_TOKEN`・`MISWRITE_AGENT_USER_ID` | `https://chat.comegin.com`（`CHATWOOT_BASE_URL`）・`CHATWOOT_ACCOUNT_ID`・`CHATWOOT_AGENT_TOKEN`・状態の `CHATWOOT_AGENT_USER_ID`（`chatwoot-prod` が置く）。**開発の `127.0.0.1:3100` の値にしない** | `cloud/README.md` の 7.3 |
| `GITHUB_TOKEN`・`GITHUB_REPOSITORY`・`I13_ISSUE_NUMBER`・`I13_REVIEWER` | 任意（無ければ I-13 の起票が skipped）。fine-grained PAT（このリポジトリだけ。Contents と Pull requests を Read and write）・リポジトリは空なら `origin` の URL から・起票をまとめる Issue の番号・レビュアーの GitHub のユーザー名。1 つでも書いたら 4 つとも要る。作り方は下の「I-13 の起票を有効にする（`GITHUB_TOKEN`）」 | `backend/control-plane/README.md` の I-13 |
| `CONTROL_N8N_EXPORT_URL`・`CONTROL_N8N_EXPORT_API_KEY` | **判断の後で** `prod.conf` に書く。`http://127.0.0.1:5679` と本番の n8n の API キー（コミュニティ版は全権限になる） | `backend/control-plane/README.md` の n8n-export |

**動画の書き出しのイメージ**（`campaign-video-render`。2026-12-25。任意）は、監視アプリのマシンで**人が 1 回だけ作る**（イメージの build はネットワークが要るので、監視アプリには作らせない）。`pnpm add -g hyperframes@0.10.59` の後、**信頼できる見本のプロジェクト**（hyperframes の雛形。エージェントが書いた構成は使わない）で `hyperframes render --docker` を 1 回実行すると、`hyperframes-renderer:0.10.59` ができる（`cd "$(mktemp -d)" && hyperframes init sample --example blank --non-interactive --skip-skills && hyperframes render --docker sample`）。その上に、**root 以外の uid で書き出せるようにする派生のイメージ**を作る: `docker build --pull=false --network none -t comegin-video-render:0.10.59 onprem/video-render`（`video-render/Dockerfile`。上流のイメージは Chrome を 0700 の `/root` の下に置くので、`--user` の uid からは見えない。ネットワークを使う手順は無い）。`docker image inspect comegin-video-render:0.10.59` が通り、`docker run --rm --pull never --network none --user "$(id -u):$(id -g)" --read-only --entrypoint cat comegin-video-render:0.10.59 /usr/local/lib/node_modules/hyperframes/dist/vendor/npm/gsap@3.15.0/dist/gsap.min.js > /dev/null` が 0 で終われば済み。書き出しそのものは、監視アプリも人も `docker run --rm --pull never --network none --cap-drop ALL --user <uid>:<gid> --read-only --tmpfs /tmp …` で行う（hyperframes・Chromium・ffmpeg・ffprobe はすべてコンテナの中。監視アプリがホストで呼ぶのは docker だけで、ユニットの PATH に docker〈/usr/bin〉が要る）。`CONTROL_VIDEO_RENDER_DOCKER=true`（監視アプリに書き出させる）にするときは、ユニットの `User` を docker グループに入れる。**docker グループは root 相当**（監視アプリが乗っ取られるとホストを握られる）なので、選ぶのは人。既定の `false` のままなら、`campaign-video-render` は人が端末で実行するコマンドを結果に出す。手順の全体は `setup/manual-steps.md` の 7.13。

**Plugin の MCP サーバの束ね**（`cycle-distributable` の後・`campaign-asset-upload` の前。2026-12-25。ADR-37 の決定 8。MCP サーバのある Plugin の一式だけ）は、監視アプリのマシンで**人が端末から**行う（監視アプリとエージェントは npm も esbuild も実行しない）。`campaign-asset-upload` の結果の summary に出るコマンドをそのまま実行する: `node <CONTROL_MAIN_CHECKOUT>/ops/scripts/bundle-campaign-plugin.mjs --worktree <CONTROL_WORKTREE> --data-dir <監視アプリのデータディレクトリ> <PRP-YYYY-NNNN>`。監視アプリと同じユーザーで実行する（3 つの値は次の表。2026-12-26）。

| 置き換える所 | 中身 | 値の出どころと確かめ方 |
|---|---|---|
| `<CONTROL_MAIN_CHECKOUT>` | 承認済みの main のチェックアウト。束ねのスクリプトと雛形（`ops/templates/plugin-server/`）はここのものを使う（開発のリポジトリのものは使わない。ADR-18） | `prod.conf` の `CONTROL_MAIN_CHECKOUT`。監視アプリのユニットの `WorkingDirectory`（`systemctl cat comegin-control`）から `/frontend/next-js` を除いた所と同じ。`git -C <そこ> rev-parse HEAD` が `origin/main` と同じこと（配布物の E-13 の PR のマージの後に更新してから束ねる） |
| `<CONTROL_WORKTREE>` | エージェント専用の作業場。`campaign-assets/<PRP>/plugin/` があり、束ねた `dist/server.mjs` はここに書かれる | `prod.conf` の `CONTROL_WORKTREE`（例 `/home/<ユーザー>/ComeGin/agent-worktree`。開発のリポジトリ・main のチェックアウトとは別の 3 本目） |
| `<監視アプリのデータディレクトリ>` | 監視アプリの E-15 の SQLite（`e15.sqlite`）と束ねの記録（`plugin-bundles/`）の置き場 | 監視アプリの `.env` の `CONTROL_DATA_DIR`（`prod.conf` から写る）。空なら `~/.local/share/comegin-control`。確かめ方: `grep '^CONTROL_DATA_DIR=' <CONTROL_MAIN_CHECKOUT>/frontend/next-js/.env` で何も出ないか空なら既定、値があればその場所。そのディレクトリに `e15.sqlite` があること。**監視アプリと違う場所を渡すと、`campaign-asset-upload` が記録を見つけられず「束ね直しが要る」のまま進まない** |

スクリプトは作業場に `plugin/dist/server.mjs` だけを書き、その sha256（と PRP・束ねた時刻・雛形の版）を**作業場の外**の `<データディレクトリ>/plugin-bundles/<PRP>.json`（ディレクトリ 700・ファイル 600）に記録する。データディレクトリは `--data-dir`、無ければ `CONTROL_DATA_DIR`、無ければ `~/.local/share/comegin-control`（監視アプリの E-15 の SQLite と同じ所。エージェントは読み書きできない）。作業場の中を指すと束ねる前に止まる。`campaign-asset-upload` は zip の前に作業場の dist とこの記録を照合し、**記録が無い・一致しない dist は「束ね直しが要る」として zip だけを次回に回す**（エージェントが束ねを経ずに dist を書いても配られない）。束ねた後に、監視アプリの `/jobs` で `campaign-asset-upload` を今すぐ実行する（しなければ、次の 06:00 に自動で動く）。記録には `server/src` の各ファイルの sha256 も入り、束ねた後に原稿が書き換えられたときも「束ね直しが要る」になる。記録は E-15 と同じく人が消さない（消すと束ね直しが要るだけで、ほかに影響は無い）。スクリプトが終了コード 3 で止まったときは構文木の検査そのものが働いていない（雛形の `typescript` の版を変えた後など）ので、検査を直すまで束ねない。**記事を公開する前に、人が Strapi に上げた zip を開き、中の `server/src` と `skills/` を読む**（作業場ではなく配るもの）。配る MCP サーバは Node の permission model（`--permission`）で起動するので、使う人の Node は 22.13 以上が要る

### 常駐させる（監視アプリ）

`systemd/comegin-control.service` の User・WorkingDirectory（チェックアウトの `frontend/next-js`）・Environment の PATH（`command -v node pnpm`）を書き換えて置く。**インストールは人が行う**。

```bash
sudo install -m 644 systemd/comegin-control.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now comegin-control.service
journalctl -u comegin-control -n 50   # 「開始 scheduler=on heartbeat=on」。heartbeat=off(AWS 未設定) なら AWS の 4 変数が読めていない
```

- 作業ツリーで監視アプリを開発するときは、このユニットを止めてから `pnpm dev` する（どちらも 3200 を使う）
- ハートビートは定義の `heartbeat.yaml` に関係なく、AWS の設定があれば起動時から 5 分ごとに送られる。15 分ほどでアラーム `comegin-prod-onprem-heartbeat` が OK に戻る（`cloud/README.md` の 4.13）。**`heartbeat.yaml` は `enabled: false` のままにする**（有効にすると二重に送り、E-15 に 1 日 288 件の記録が増える。`next-js-prod` が警告する）

### 開く（監視アプリ）

本番の監視アプリは **`http://127.0.0.1:3200`** で開く（`127.0.0.1` にだけバインドしている）。ログインは Google（Workspace）だけで、許可リスト `CONTROL_ADMIN_EMAILS` のメールだけが通る。

- **オンプレの機械の上**: ブラウザで `http://127.0.0.1:3200` を開く。
- **別の端末から**: `ssh -L 3200:127.0.0.1:3200 <オンプレの機械>` でトンネルを張り、手元のブラウザで同じ `http://127.0.0.1:3200` を開く（ブラウザが送る `Origin` が `BETTER_AUTH_URL` と一致するので通る）。
- **本番は ngrok で外に出さない。** ADR-23 は開発の監視アプリだけを ngrok で公開するリスクを受け入れたもので、「定期実行を有効にするとき」を見直す条件にしている（2026-11-02 に有効にした）。本番の監視アプリは本番の資格情報を持ち、エージェントを起動できる。
- **auth.comegin.com（admin-auth）は使わない。** ALB の `authenticate-oidc` は ALB の後ろのターゲット（クラウドの Mautic・Chatwoot）にだけ効き、オンプレの監視アプリは ALB の後ろにいない。ALB からオンプレへ転送させると、WireGuard で `10.99.0.2:5680` だけに絞っている閉じ方が崩れる（2026-11-03 に検討して見送った）。

**ブラウザで開く URL と `BETTER_AUTH_URL` は 1 文字も違えない。** Better Auth は、Cookie を持つ要求の `Origin` が `BETTER_AUTH_URL` と違うと `403 Invalid origin` を返す（`127.0.0.1` と `localhost` は同じものとして扱う）。Google でログインした後の戻り先（リダイレクト URI）も `BETTER_AUTH_URL` から作られる。

開く URL を変えるとき（直すとき）の手順:

1. `prod.conf` の `CONTROL_PUBLIC_URL` を `http://127.0.0.1:3200` にする（空でも同じ。`next-js-prod` の既定）。`--check` は、チェックアウトの `.env` の `BETTER_AUTH_URL` がこの値と違えば ✗ を出し、手元以外の URL なら `!` で警告する。
2. Google Cloud で、監視アプリが使う OAuth クライアント（`CONTROL_GOOGLE_CLIENT_ID`）の Authorized redirect URIs に `http://127.0.0.1:3200/api/auth/callback/google` があることを確かめる（無ければ足す。`setup/manual-steps.md` の 7.2）。
3. `next-js-prod` だけを実行し直して、チェックアウトの `.env` を書き直す。**`next-js-prod` は段階 `operate` にあるので、`--phase operate` を付ける**（付けないと既定の段階 env〜apps の中だけを探し、「`--only の next-js-prod が見つからない`」で止まる）。

   ```bash
   node setup/setup.mjs --target prod --phase operate --only next-js-prod
   sudo systemctl restart comegin-control   # .env は起動したときに読まれる
   ```

4. ブラウザで `http://127.0.0.1:3200` を開き、Google でログインできることを確かめる。

| 症状 | 原因 | 直し方 |
|---|---|---|
| `Invalid origin`（403） | 開いた URL と `BETTER_AUTH_URL` が違う | 上の手順 1〜3 |
| Google が `redirect_uri_mismatch` で止める | Google のクライアントに `<BETTER_AUTH_URL>/api/auth/callback/google` が無い | 上の手順 2 |
| ngrok の URL を開くと 404 | 開発の ngrok のトンネルが張られていない（本番では使わない） | 本番は `http://127.0.0.1:3200` で開く |
| 「ログインできませんでした」で `/login` に戻る | `hd`・`email_verified`・`CONTROL_ADMIN_EMAILS` のどれかで拒否された | `journalctl -u comegin-control -n 50` の `[auth] login refused: …` で理由の種類を見る |

`BETTER_AUTH_URL` の今の値は、`.env` を開かずに確かめられる。`Origin` を付けて `sign-in/social` に投げ、返る Google の認可 URL の `redirect_uri` を見る（ログインはしない）。`Cookie` を付けないとオリジンの検査が飛ばされて 200 になるので、ダミーの `Cookie` を付ける。

```bash
curl -s -X POST http://127.0.0.1:3200/api/auth/sign-in/social \
  -H 'Origin: http://127.0.0.1:3200' -H 'Cookie: x=1' -H 'content-type: application/json' \
  -d '{"provider":"google","callbackURL":"/"}'
# 403 {"code":"INVALID_ORIGIN"} … BETTER_AUTH_URL が http://127.0.0.1:3200 ではない
# 200 {"url":"https://accounts.google.com/...&redirect_uri=http%3A%2F%2F127.0.0.1%3A3200%2Fapi%2Fauth%2Fcallback%2Fgoogle..."} … そろっている
```

**2026-11-03 の例**: `prod.conf` に `CONTROL_PUBLIC_URL` が無かった。そのため、作業ツリーの `.env` にあった開発の ngrok の URL（`https://comegin-next-js-dev.ngrok.app`）が、本番のチェックアウトの `BETTER_AUTH_URL` に引き継がれていた。`http://127.0.0.1:3200` で開くと `Invalid origin`、ngrok はトンネルが無く 404 で、どちらからも入れなかった。上の手順 1〜3 で `http://127.0.0.1:3200` にそろえ、ログインできた。同じ日に `next-js-prod` を直し、開く URL を作業ツリーから引き継がない（既定 `http://127.0.0.1:3200`）ようにして、`--check` に食い違いの検査と、手元以外の URL の警告を足した。

### 設定の状況を有効にする（/setup-status）

監視アプリの「設定の状況」画面（`/setup-status`）は、設定スクリプトの読み取り専用の確認（`node setup/setup.mjs --target prod --check`）を **1 時間ごとに子プロセスで**実行して、本番の設定の手順（`setup/00-setup-overview.md` の P1〜P16・6 節）が今どうなっているかを出す。ずれ（● 更新が必要・! 警告）が新しくなったときと、残っているあいだの 1 日 1 回のまとめを、SNS `comegin-ops-alert` のメールで知らせる。**本番の監視アプリだけで有効**（開発の `next-js` モジュールは `CONTROL_SETUP_STATUS_ENABLED=false` のまま。画面は「本番の監視アプリだけで動く」と出す）。設計は `docs/superpowers/specs/2026-11-03-setup-status-design.md`。

有効にするために、人が用意するものは 2 つ。どちらも `next-js-prod` が確かめ、無いと止まる（`next-js-prod:status-principal`・`next-js-prod:status-github`）。確かめた後、チェックアウトの `.env` に `CONTROL_SETUP_STATUS_ENABLED=true` ほか（上の表）を書く。

1. **読み取り専用の AWS の主体**（`next-js-prod:status-principal`）。IAM ユーザー `comegin-prod-status-reader` に管理ポリシー `comegin-prod-status-reader`（`cloud/stacks/iam.yaml` の `StatusReaderPolicy`）**だけ**を付け、アクセスキーを `~/.config/comegin/status-reader/aws-credentials`（600。プロファイル名 `default`）に直接書く。**監視アプリの主体（`comegin-prod-control-plane`）とは別のユーザー**にする（ハートビートと写しの送り手に、スタックや IAM の読み取りを持たせないため）。手順は `cloud/README.md` の 4.5.3（先に `sam deploy` で管理ポリシーを作る）。スクリプトは、そのキーだけで `sts get-caller-identity`（`user/comegin-prod-status-reader` で終わること）、`iam list-attached-user-policies`（`comegin-prod-status-reader` の 1 つだけ）を確かめる。
2. **参照専用の GitHub のトークン**（`next-js-prod:status-github`）。main の最新を監視アプリが自分で取るために使う（人が `git fetch` しなくても、PR のマージに気づけるようにする）。I-13 の起票用の `GITHUB_TOKEN`（Read and write）とは**別のトークン**にする。
   - GitHub の Settings → Developer settings → Fine-grained personal access tokens で作る。**Repository access は `ComeGin/systematization-of-the-business-foundation` の 1 つだけ**、**Repository permissions は Contents: Read-only と Pull requests: Read-only だけ**（Metadata は自動で Read）。有効期限を決め、切れる前に作り直す日を控える（切れると `next-js-prod:status-github` が止まり、画面が `?` になる）。
   - トークンは `~/.config/comegin/status-reader/github-token` に 1 行で、画面に出さずに直接書く（600）:

     ```bash
     ( umask 077; mkdir -p ~/.config/comegin/status-reader
       read -rs GH_STATUS_TOKEN && printf '%s\n' "$GH_STATUS_TOKEN" > ~/.config/comegin/status-reader/github-token; unset GH_STATUS_TOKEN )
     stat -c '%a %U' ~/.config/comegin/status-reader/github-token   # 600 と自分のユーザー名
     ```

   - スクリプトは、トークンが `github_pat_` で始まる（fine-grained）ことと、`GET https://api.github.com/repos/<GITHUB_REPOSITORY。無ければ ComeGin/systematization-of-the-business-foundation>` を `Authorization: Bearer` で呼んで **200** になり、応答に **`X-OAuth-Scopes` が付かない**（classic のトークンは付く）ことを確かめる。トークンの値は表示しない。classic のトークン（`ghp_` など）は止まる。
   - **Contents と Pull requests を Read-only にしたかは、スクリプトでは確かめられない。** `GET /repos` の `permissions` はトークンの範囲ではなく認証ユーザーの役割（所有者なら常に `push: true`）なので、判定に使えない。人が、作るときに両方を **Read-only** にし、ほかの権限・ほかのリポジトリを付けていないことを、トークンの設定画面で目で確かめる。

別の場所に置いたときは、`prod.conf` に `CONTROL_STATUS_AWS_CREDENTIALS_FILE=`・`CONTROL_STATUS_GITHUB_TOKEN_FILE=`（絶対パス）を書く。2 つのファイルの場所は `.env` に書くが、**中身（キー・トークン）は `.env` にも `prod.conf` にも書かない**。監視アプリの子プロセスの環境にだけ渡り、エージェントの環境には入れない（`backend/control-plane/README.md`）。

有効にした後の確かめ方:

```bash
node setup/setup.mjs --target prod --phase operate --only next-js-prod   # 2 つの id が止まらず、.env に CONTROL_SETUP_STATUS_ENABLED=true が書かれる
sudo systemctl restart comegin-control                                  # .env は起動したときに読まれる
journalctl -u comegin-control -n 50                                     # 設定の状況の確認の開始・結果の行（秘密値は出ない）
```

ブラウザで `http://127.0.0.1:3200/setup-status` を開き、「有効」の表示と、項目の状態（✓・●・!・?・◇）が出ることを確かめる。`?`（確かめられなかった）が続くときは、まず主体のキーが生きているか（`cloud/README.md` の 4.5.3 の確かめ方）と、トークンの期限を見る。

**AWS に届かないとき（キーの失効・権限・AWS の障害）は、AWS を読む項目がまとめて `?` になる**（P1・P2〜P4・P7〜P9 など。2026-11-04 から。以前は P1・P7・P8・P9 が ● になり、「更新が必要」のメールが誤って出た）。`?` は ● と違ってすぐにはメールにならず、1 時間以上続いたときに「確かめられない状態が続いている」が 1 通だけ出る。項目の根拠は「確かめられなかった: …。AWS 以外の確認は通っている」。AWS 以外に欠けがあれば、その項目は ● のままで、根拠の最後に AWS の分が付く（● の理由はほかの欠けのほう）。キーが失効したときは、`next-js-prod.status-principal`（P14）だけが ● になり、「キーで認証できない」と出る（直すのは人。`cloud/README.md` の 4.5.3 でキーを発行し直す）。

（任意）**origin の URL をリポジトリの今の名前に合わせる。** リポジトリの改名前に clone した作業ツリーは、origin が旧名（例: `https://github.com/kamegin4-aws/systematization-of-the-business-foundation.git`）のままのことがある。監視アプリは、origin の名前が設定のリポジトリ（`GITHUB_REPOSITORY`。無ければ `ComeGin/systematization-of-the-business-foundation`）と違うと、GitHub の API でその名前の転送先（`full_name`）を確かめ、同じリポジトリのときだけ `git fetch` する（プロセスの中で覚え、起動のたびに 1 回だけ API を呼ぶ）。動きはするが、`next-js-prod` の確認は `next-js-prod.status-github` を `!` 警告にし、直し方を出す（止めない）。人が自分の端末で直す（チェックアウトは作業ツリーと `.git` を共有しているので、作業ツリーで 1 回直せば両方に効く）:

```bash
git -C <作業ツリー> remote get-url origin                                                     # 今の URL
git -C <作業ツリー> remote set-url origin https://github.com/ComeGin/systematization-of-the-business-foundation.git
git -C <作業ツリー> remote get-url origin                                                     # 直った URL
```

### I-13 の起票を有効にする（`GITHUB_TOKEN`）

`next-js-prod` が `! GITHUB_TOKEN などが無い。I-13 の起票（daily-i13-file）は skipped になる` と出したときの手順（`next-js-prod:i13-github`。止まらずに確認を求める）。4 つの値がそろうまで、次の処理が GitHub に届かない:

| 処理 | 値が無いとき |
|---|---|
| `daily-i13-file`（I-13）。`docs/proposals/` の draft の E-13 からブランチ・コミット・PR を作り、レビュアーを付けて、PR 番号を E-13 の `change.diff_ref` に書き戻す | `skipped`（改善の提案が PR にならない） |
| 改善の周の `cycle-collect`・実行の確認。改修案（code）の PR がマージされたかを GitHub で確かめる | 確かめられない（「GitHub の設定が無いため確かめられない」） |
| `daily-n8n-export`。本番の n8n のワークフローの書き出しを PR にする（`CONTROL_N8N_EXPORT_*` も要る） | `skipped` |

**設定の状況用の参照専用のトークン（`~/.config/comegin/status-reader/github-token`）とは別のトークン**にする（こちらは Read and write。用途ごとに分けておくと、片方が漏れたときに片方だけを失効させられる）。トークンを Claude Code に作らせない・書かせない・読ませない。

#### 1. fine-grained personal access token を作る（人・ブラウザ）

1. GitHub に**起票の PR の作成者にしてよいアカウント**でログインし、右上のアイコン → **Settings** → 左の一番下の **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token** を開く（直接 `https://github.com/settings/personal-access-tokens/new` でもよい）。
2. 次のように入れる。

   | 項目 | 値 |
   |---|---|
   | Token name | `comegin-prod-i13`（何のトークンか分かる名前） |
   | Description | 例: 「本番の監視アプリの I-13 の起票・n8n の書き出し・改修案のマージの確認」 |
   | **Resource owner** | **`ComeGin`**（自分の個人アカウントではない。Organization が出てこないときは、Organization が fine-grained のトークンを禁止している。Organization の Settings → Personal access tokens で許可する） |
   | Expiration | 期限を決める（例: 90 日）。**切れる前に作り直す日をカレンダーに控える** |
   | **Repository access** | **Only select repositories** → `ComeGin/systematization-of-the-business-foundation` の 1 つだけ |
   | **Repository permissions** | **Contents: Read and write**（ブランチ・コミット）と **Pull requests: Read and write**（PR の作成・レビュアーの指定・マージの確認）だけ。Metadata: Read-only は自動で付く。Issues・Workflows・Administration など、ほかは付けない |
   | Account permissions | 何も付けない |

3. **Generate token** を押し、出たトークン（`github_pat_` で始まる）をコピーする。この画面を閉じると二度と表示されないので、すぐに次の 3 で `prod.conf` に書く。
4. **Organization が承認を求めている場合**（Organization の既定は「承認が要る」）、トークンは **pending** になり、承認されるまで非公開のリポジトリを読めない（API が 404）。Organization のオーナーが Organization の **Settings** → **Personal access tokens** → **Pending requests** で承認する。**作った人が Organization のオーナーなら自動で承認される**。承認の状態は、自分の Settings → Developer settings → Fine-grained tokens の一覧で確かめられる。

#### 2. 起票をまとめる Issue とレビュアーを決める（人・端末）

- **`I13_ISSUE_NUMBER`**: 起票のブランチ名の頭に付ける Issue の番号（ブランチは `<番号>-feature-proposal-<proposal_id>`。リポジトリの「Issue 番号付きのブランチ」の決まりに合わせるため）。開いたままにする Issue を 1 つ作る。番号の存在はスクリプトも監視アプリも確かめないので、作ってから書く。

  ```bash
  gh issue create --repo ComeGin/systematization-of-the-business-foundation \
    --title "改善提案の起票（I-13）" \
    --body "監視アプリの I-13 が作る PR のブランチ名（<この番号>-feature-proposal-<proposal_id>）に使う。閉じない。"
  # 出た URL の末尾の数字が I13_ISSUE_NUMBER
  ```

- **`I13_REVIEWER`**: PR のレビュアーにする人の GitHub のユーザー名（R2）。`@` は付けない。リポジトリの共同作業者（Organization のメンバーで書き込み権限がある人）であること。
  - **トークンを作ったアカウントと同じ人にはできない**（GitHub は PR の作成者にレビューを依頼できない）。同じにすると、PR は作られるが、レビュアーの指定だけ失敗し、監視アプリのログに `Reviewer を指定できなかった（PR #n は作成済み）` の WARN が出る（実行は止まらない）。運用する人が 1 人なら、それを承知で同じ名前を書くか、起票専用のアカウントでトークンを作る。
  - 共同作業者か確かめる（自分の `gh` の認証で。204 なら `ok`）:

    ```bash
    gh api repos/ComeGin/systematization-of-the-business-foundation/collaborators/<ユーザー名> --silent && echo ok
    ```

#### 3. `prod.conf` に 4 つを書く（人・端末）

`~/.config/comegin/setup/prod.conf` をエディタで開き、次の 4 行を足す（既にある行は書き換える）。**`echo` やコマンドの引数でトークンを書かない**（シェルの履歴と `ps` に残る）。

```bash
${EDITOR:-nano} ~/.config/comegin/setup/prod.conf
```

```ini
GITHUB_TOKEN=github_pat_...（1 でコピーしたもの。引用符で囲まない）
GITHUB_REPOSITORY=ComeGin/systematization-of-the-business-foundation
I13_ISSUE_NUMBER=<2 で作った Issue の番号>
I13_REVIEWER=<2 で決めたユーザー名>
```

- **1 つでも書いたら 4 つとも要る**（欠けると `next-js-prod:prod-values` で止まる。監視アプリも、一部だけなら起動時に例外にする）。
- `GITHUB_REPOSITORY` は空なら `origin` の URL から補われるが、**明示して書く**。`origin` が改名前の名前（`kamegin4-aws/...`）のままだと、その名前が入り、GitHub の転送に頼ることになる。この値は設定の状況（`/setup-status`）の対象のリポジトリにも使われる。
- base のブランチは既定で `main`。変えるときだけ `GITHUB_BASE_BRANCH=` を足す。
- 保存したら権限を確かめる: `stat -c '%a' ~/.config/comegin/setup/prod.conf` が `600`（違えば `chmod 600`）。

#### 4. トークンを確かめる（人・端末。任意だが推奨）

`next-js-prod` は 4 つがそろっているかだけを見て、**このトークンで GitHub に書けるかは確かめない**（設定の状況用のトークンと違い、ここで書き込みを試すと本物のブランチができるため）。最初の起票で失敗に気づくのを避けるため、読める範囲だけ先に確かめる。トークンは画面にも `ps` にも出ない（ヘッダーは標準入力から渡す）:

```bash
(
  GH_T=$(sed -n 's/^GITHUB_TOKEN=//p' ~/.config/comegin/setup/prod.conf)
  REPO=ComeGin/systematization-of-the-business-foundation
  gh_api() { printf 'Authorization: Bearer %s\n' "$GH_T" | curl -sS -H @- -H 'X-GitHub-Api-Version: 2022-11-28' "$@"; }
  gh_api -o /dev/null -w 'リポジトリ: HTTP %{http_code}\n' "https://api.github.com/repos/$REPO"   # 200 が正しい
  gh_api -D - -o /dev/null "https://api.github.com/repos/$REPO" | grep -i '^x-oauth-scopes' || echo 'classic ではない（正しい）'
  gh_api "https://api.github.com/user" | jq -r '"トークンの持ち主: " + .login'                     # I13_REVIEWER と違う名前か
)
```

| 結果 | 意味と直し方 |
|---|---|
| リポジトリが `404` | Organization の承認待ち（1 の 4）か、Repository access でこのリポジトリを選び忘れた・Resource owner が個人アカウントになっている |
| リポジトリが `401` | トークンの貼り間違い・期限切れ・取り消し済み。作り直して `prod.conf` を書き換える |
| `x-oauth-scopes:` が出た | classic のトークン（`ghp_`）を貼っている。fine-grained で作り直す |
| 持ち主が `I13_REVIEWER` と同じ | 2 の注意のとおり、レビュアーの指定だけが毎回失敗する |

**Contents と Pull requests が Read and write かは、ここでも確かめられない**（`GET /repos` の `permissions` はトークンではなくユーザーの役割を表すため）。トークンの設定画面で目で確かめる。

#### 5. 監視アプリに反映する（人・端末）

```bash
node setup/setup.mjs --target prod --phase operate --only next-js-prod   # i13-github の ! が出ず、チェックアウトの .env に 4 つが写る
sudo systemctl restart comegin-control                                  # .env は起動したときに読まれる（next-js-prod:restart で案内される）
journalctl -u comegin-control -n 50                                     # 起動の失敗が無いこと（4 つの一部だけなら、変数名だけの例外が出る）
```

`http://127.0.0.1:3200/jobs/daily-i13-file` を開き、「手動で起動」で 1 回動かす。起票する E-13 が無いときは `success`（`I-13: 起票対象なし`）になる。`skipped` のままなら `.env` に写っていないか、再起動していない。draft の E-13 があるときは本物の PR ができる（`add: 改善提案 PRP-...`）ので、手動で動かすのはそれを承知のときだけにする。

`daily-i13-file` は `ops/schedules/daily-i13-file.yaml` で `enabled: true`（毎日 05:30）。値を書いた翌朝から自動で起票が始まる。

#### トークンの期限が切れたとき・作り直すとき

- 期限が切れると、`daily-i13-file` が `failure`（`auth_failed`。401 は再試行しない）になり、`/runs` に出る。改修案のマージの確認も止まる。
- GitHub の Fine-grained tokens の一覧でトークンを開き、**Regenerate token** で期限を延ばして新しい値を出す（権限の設定は引き継がれる。古い値はすぐに使えなくなる）。3 の `GITHUB_TOKEN=` の行だけを書き換え、5 を行う。
- 漏れた疑いがあるときは、そのトークンを **Delete** し、1 から作り直す。設定の状況用のトークンは別なので、そちらは影響を受けない。
- 起票をやめるときは、4 つの行を `prod.conf` から消して 5 を行い、`next-js-prod` の `!` に yes で進む（`daily-i13-file` は `skipped` に戻る）。

### 監視アプリの送信の資格情報

自動配信（`campaign-send`）が、承認済みのキャンペーンのメールとキャンペーンを公開するための Mautic の API 認証情報（設計は `docs/superpowers/specs/2026-12-24-campaign-auto-send-design.md` の 7.3）。`setup/setup.mjs --target prod` の `mautic-prod` が、無いと `mautic-prod:publish-client` で止まる。

1. 本番の Mautic（`https://mkt.comegin.com`）の歯車 → API Credentials → New で、Authorization Protocol `OAuth 2`・Name `control-plane-publish`・Redirect URI `https://localhost`（client_credentials では使わない）の認証情報を作る。
2. ほかの認証情報（エージェント・`mautic-prod-ro`・初期設定・n8n・control-plane の参照用の `CONTROL_MAUTIC_CLIENT_*`・`ses-feedback`）と**共有しない**（片方を失効しても、もう片方を止めないため）。エージェントには渡さない。
3. Public Key と Secret Key を `~/.config/comegin/setup/prod.conf` の `CONTROL_MAUTIC_PUBLISH_CLIENT_ID`・`CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET` に書く（エディタで。`chmod 600`）。URL は `CONTROL_MAUTIC_URL` を共用する。
4. `node setup/setup.mjs --target prod --only mautic-prod` を実行し直す（`mautic-prod:publish-client` を越える。送信の前提〈クリックの追跡・SES のメールの種類・`ses-feedback`〉も、ここまでに順に止まって案内される）。
5. `node setup/setup.mjs --target prod --phase operate --only next-js-prod` → `sudo systemctl restart comegin-control`。`next-js-prod` がチェックアウトの `.env` に、送信の組・セグメント `email-optin` の ID（`CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID`）・送信の前提（`CONTROL_CAMPAIGN_SEND_READY`。3 つがそろったときだけ `yes`、欠ければ空）を書く。`.env` は起動したときに読まれるので、restart するまで前の値のまま動く。

| 変数 | 意味 |
|---|---|
| `CONTROL_MAUTIC_PUBLISH_CLIENT_ID`・`CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET` | 送信の資格情報（2 つで 1 組。片方だけなら監視アプリは起動時に例外）。**上流の権限は管理者**（Mautic のロールで絞れない）なので、監視アプリの `campaign-send` だけが、許可リストの API（メール・キャンペーンの公開など）に限って使う。エージェントには渡らない |
| `CONTROL_CAMPAIGN_SEND_READY` | `yes` のときだけ送る。`next-js-prod` が setup の状態（`MAUTIC_PROD_SES_FEEDBACK_DONE`・`SES_PROD_MAIL_TYPE_MARKETING`・申告の `MAUTIC_PROD_TRACKABLE_URLS_DONE`）から書く。人は書かない |
| `CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID` | 送信先のセグメント `email-optin` の ID（`mautic-prod` が作って状態に置いたもの） |
| `CONTROL_CAMPAIGN_SEND_HOURS` | 送信の時間帯（任意。既定 `8-23`。JST の時で、開始以上・終了未満）。本番では書かない |

**送信の前提が崩れたとき**（SES のメールの種類を戻した・`ses-feedback` の Secret を消した・クリックの追跡を無効にした など）: `mautic-prod` の apply は始めに前提の状態を空にし、確かめられないところで止まる。**続けて `node setup/setup.mjs --target prod --phase operate --only next-js-prod` を実行し、`sudo systemctl restart comegin-control` する。** そうしないと、監視アプリの `.env` の `CONTROL_CAMPAIGN_SEND_READY=yes` が残り、送れる状態が続く（`mautic-prod` の止まりどころの案内にも同じ文がある）。

### キャンペーンの自動送信の運用

2026-12-24 から（ADR-36。設計は `docs/superpowers/specs/2026-12-24-campaign-auto-send-design.md`）、改善ループの画面で `campaign` の項目に OK を押すと、それが**送信の予約**になる。監視アプリの builtin `campaign-send`（`ops/schedules/campaign-send.yaml`。定期実行は無効で、日中に「毎日の運用」から手動で起動する。配信の項目が `confirmed` になった直後にも同じ判定が走る）が、条件がそろったときだけ Mautic のメールとキャンペーンを公開して送る。送るのは JST の 8:00〜23:00（23 時台は送らない）・1 回の起動で最大 1 件・同じセグメント（`email-optin`）に 14 日に 1 通まで。判定と記録は `backend/control-plane/README.md` の builtin の表。

- **監視アプリを 2 つ同時に動かさない。** E-15（`<CONTROL_DATA_DIR>/e15.sqlite`）を使うのは監視アプリの 1 プロセスだけ、という前提で、送信の判定の割り込まれない区間（最後に送った時刻と送信中のしるしを読み直して、しるしを書くまで）が成り立っている。別のプロセスが同じ E-15 で送ると、2 通目を防げない。
- **送った後の確認が失敗した `campaign` の項目**（`failed_check`）は、毎朝の `cycle-collect` が送った記録（kv の `campaign-send:sent:<項目 ID>`）を見て確かめ直す（送信はしない）。`campaign` の項目に「実行した」のボタンは無い（送るのは監視アプリなので、人が押すものが無い）。
- **`already_published`**（公開の結果が分からないまま終わり、後で Mautic を読んで公開済みと分かったもの）は、最後に送った時刻と送った記録の時刻が「気づいた時刻」になり、実際の送信より遅いことがある（14 日の間隔と観測の期間の始まりが、その分だけ遅れる）。

#### 送信中のしるし（kv の `campaign-send:inflight:email-optin`）

- **何のためか**: 2 つの起動（手動の起動と、配信の確認の直後の判定など）が、別々のキャンペーンを 14 日以内に同じセグメントへ送らないため。公開の直前に書き、送った記録と最後に送った時刻を書いたら外す。
- **残るとき**: キャンペーンの公開に失敗した・結果が分からない（応答が来ない など）とき。残っているあいだ、ほかの `email-optin` 宛てのキャンペーンは送られない（安全側。画面の項目の理由に「送信中のしるしが残っている（項目 …）」と出る）。しるしの持ち主の項目が待ち（記事が 404 など）のまま残っても、ほかは送れない（設計どおり）。
- **自動で解けるとき**: 持ち主の項目が `approved` のままなら、次の起動でその項目を先に判定する。持ち主の項目が `approved` でなくなった（差し戻し・失敗）しるしは、書いてから 10 分（`CLAIM_TTL_MS`）を過ぎた後の起動の始めに（送信の時間帯の中だけ）Mautic を読み、キャンペーンが公開済みなら最後に送った時刻と送った記録を書いて外す。未公開なら外す。読めなければ残す。
- **人が解く手順**（自動で解けないとき。例: Mautic が読めない・しるしの形が古い）:
  1. しるしの中身を見る（持ち主の項目 ID・キャンペーンの ID・書いた時刻。個人情報は入っていない）。
  2. 本番の Mautic の管理画面で、そのキャンペーンが公開済み（送られた）かを確かめる。
  3. 監視アプリを止める（`sudo systemctl stop comegin-control`。動いたまま書き換えない）。
  4. **公開済みなら、先に**最後に送った時刻を書いてから、しるしを消す。**未公開なら**しるしを消すだけ。
  5. 監視アプリを起動する（`sudo systemctl start comegin-control`）。

```bash
# 監視アプリを動かしているユーザーで。sqlite3 が無ければ sudo apt install sqlite3
# systemd の環境ファイル（チェックアウトの環境ファイル）に CONTROL_DATA_DIR があれば、その値を D にする
D=${CONTROL_DATA_DIR:-$HOME/.local/share/comegin-control}
sqlite3 "$D/e15.sqlite" "SELECT value, updated_at FROM kv WHERE key = 'campaign-send:inflight:email-optin';"   # 1. しるしの中身
sqlite3 "$D/e15.sqlite" "SELECT value FROM kv WHERE key = 'campaign-send:last:email-optin';"                     # いまの最後に送った時刻

# 4. 公開済みのときだけ: 公開した時刻（ISO 8601 の +09:00。Mautic の画面の公開の時刻）を書く
sqlite3 "$D/e15.sqlite" "INSERT INTO kv (key, value, updated_at) VALUES ('campaign-send:last:email-optin', '2026-12-25T10:03:00+09:00', '2026-12-25T15:00:00+09:00') ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;"
# 4. しるしを消す（公開済みでも未公開でも）
sqlite3 "$D/e15.sqlite" "DELETE FROM kv WHERE key = 'campaign-send:inflight:email-optin';"
```

表は `kv(key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)`（`backend/control-plane/src/store/migrations.ts`・`src/store/kv.ts`）。時刻の値は例なので、実際の時刻に置き換える。公開済みのときに最後に送った時刻を書かずにしるしだけを消すと、14 日の間隔が守られず、同じセグメントに続けて送ることがある。

**手で解いた後の送った記録**: しるしの持ち主の項目が `approved` のままなら、次の起動（送信の時間帯の中で、Mautic が読めるとき）でその項目を判定し、キャンペーンが公開済みなので `already_published` として送った記録（`campaign-send:sent:<項目 ID>`）を書き、`executed` にして確認へ回す（確認が通れば `confirmed` に進み、`EMAIL-*` の観測〈`SENT:` の行〉に出る）。このとき最後に送った時刻は、手で書いた値から気づいた時刻に進む（14 日の間隔がその分だけ遅れて始まる）。送った記録が書かれないのは、持ち主の項目が差し戻し（`rejected`）・失敗（`failed_check`）のときだけで、その送信は `EMAIL-*` の観測に出ない（`campaign-send.ts` が判定〈`evaluateSend`〉するのは `approved` の項目だけで、しるしが無ければ起動の始めの片づけも走らない）。ただし失敗のうち、理由が「OK の後にメール・キャンペーン・セグメントのどれかが変わった」（指紋の違い）のものは例外で、毎朝の `cycle-collect` が中身と指紋を作り直して承認待ちに戻す。人がもう一度 OK すると `approved` になり、次の起動の判定でキャンペーンが公開済み（4 番は指紋〈9 番〉より先に見る）として `already_published` になり、送った記録が書かれる。また、公開の最中に人が差し戻した項目は、送った記録は残るが `confirmed` にならないので、`SENT:` の行に出ない（観測から落ちる）。

#### 開発での画面の確認（本番の最初の 1 通の前に）

開発の監視アプリ（`127.0.0.1:3200`）の改善ループの画面（`/cycles`）で、`campaign` の項目を目で確かめる（2026-12-24 の実装の時点で未確認）:

1. OK の前に、差出人が出る（`名前 <アドレス>`、無ければ「Mautic の既定の差出人」）。件数が読めないときは「件数は不明」。
2. OK を押すと「キャンペーンの送信を予約する」のダイアログが開き、決まった文・セグメント名・件数が出る。キャンセルで閉じる。エラーはダイアログの中に出る。件数が 0 のときは「送信先が 0 件です…」と出る。
3. OK の後、見出しが「OK 済み（送信の予約中）」になり、黄色の枠の「送信の予約中…」と理由が 1 回だけ出る。
4. キャンペーンには「実行した」のボタンが無く、差し戻しは出る。
5. 手順は ① と ② だけで、③ は出ない。
6. 確かめ済み（`confirmed`）になった後、送った時刻・セグメント名・OK のときの件数と、送った数（`sentCount`）が出る。
7. ヘルプの文の 1 文目と、キャンペーンに「実行した」が無いことの行。

#### 本番の最初の 1 通

前提: 上の「監視アプリの送信の資格情報」の 1〜5 が済み、`journalctl -u comegin-control` に起動の失敗が無く、`campaign-send` を手動で起動したときの要約が「送信の前提…が済んでいない」でないこと。最初は、送信先の件数が少ないうちに、中身を自分で確かめたキャンペーンで行う。

1. 改善ループの画面で `campaign` の項目の中身（件名・本文・リンク先・セグメント名と件数）を確かめて OK を押す。記事を公開し、配信の項目を OK・配信・「実行した」まで進める（手順 ① と ②）。
2. 配信の項目が `confirmed` になった直後の判定か、日中（8:00〜23:00。23 時台は送らない）に「毎日の運用」から `campaign-send` を手動で起動したときに送られる。待ちのときは、項目の理由にそろっていない条件が出る。
3. 送られたら確かめる:
   - 画面の送った数と、Mautic のメールの `sentCount` が合う（Mautic の cron が順に送るので、合うまで時間がかかることがある）。
   - **MailHog ではなく実際の受信箱に届く**（自分のアドレスを `email-optin` に入れておく）。
   - メールのリンクを押すと、Mautic の `/r/` を通って記事に着き、URL に `utm_campaign=<proposal_id>` が付いている。
   - メールの配信停止のリンクを押すと、そのコンタクトが Mautic で「連絡しない」になる（確かめた後、自分のアドレスの「連絡しない」を戻すかは自分で決める）。
4. 送った結果は、`daily-observe-analytics`（日中に手動）が `EMAIL-*` の `E-12` に書く（DA-02 の 4.2。送信から 3 日たつまでは送信数・配信停止・バウンスだけ）。

### 5. 定期実行を段階的に有効にする

`ops/schedules/<id>.yaml` の `enabled: true` を PR で main にマージ → チェックアウトを `checkout --detach origin/main` で合わせる（定義は 1 時間ごとに読み直される。すぐ効かせるなら `sudo systemctl restart comegin-control`）。順の目安:

1. 費用の出ない builtin: `runlog-flush`・`daily-silence-check`・`daily-miswrite-check`
2. 観測のエージェント 4 本（`daily-observe-*`）→ 数日 `success` が続いたら `daily-propose`・`daily-i13-file`（起票の PR が出始める）
3. Lighthouse・a11y（`weekly-lighthouse`・`weekly-observe-lighthouse`・`weekly-a11y`・`weekly-observe-a11y`。a11y はチェックアウトで `pnpm exec playwright install chromium` の後。DD-09 の 7 節）、`weekly-observe-serp-audit`・`published-article-check`
4. 費用が出る・本番の正本に書くもの（`loop-market-research`〈OpenSEO のクレジット〉・`cycle-content-plan`〈本番の Strapi に企画〉・`cycle-distributable`・`cycle-support-article`〈どちらも本番の Strapi に下書き〉・`campaign-video-render`〈Gemini API〉・`campaign-asset-upload`・`monthly-analysis`）。〔2026-12-29 の注記: キーワードの経路の 4 本 `weekly-keyword-research`・`monthly-market-research`・`weekly-content-plan`・`weekly-content-draft` は無効にした。有効に戻さない。ADR-41〕
5. `daily-n8n-export` は、本番の n8n の API キーのスコープを判断してから（`setup/00-setup-overview.md` の 6 節）
6. **改善の周（2026-11-09。`ops/README.md` の「改善の周」）。** 前提は、`next-js-prod` の周の設定（`agent-worktree`・`cycle`・`strapi-tokens`〈読み取り〉・`deploy-values`）が止まらないこと。周を開くのは `cycle-collect`（毎日 07:00）が行う。順に、数日〜1 周 `success`・`skipped` の理由を見てから次へ:
   1. 費用の出ない周のジョブ: `cycle-open`（月曜・木曜 00:00。無効のままでよい）→ `cycle-collect`（毎日 07:00。**2026-11-20 に有効にした**。周を開く・期間の終わった周を閉じるのも行うので、`cycle-open`・`cycle-close` が無効でも周は回る）→ `cycle-close`（月曜・木曜 00:05。無効のままでよい）。`cycle-open`・`cycle-close` は処理の中で判定する（0 日目でない・閉じる周が無いときは `skipped` で正常）。`published-article-check`（3 で有効にしたもの）も `CONTROL_CYCLE_ANCHOR` と `SITE_URL` が要る
   2. 承認済みの E-13 から作る作用のジョブ（本番の正本・作業場に書く）: `cycle-apply-content`（本番の Strapi に下書き）・`cycle-apply-code`（作業場にコードの差分）。**2026-12-29 に 2 本とも有効にした**（毎日 06:30 と毎日 05:00。承認した翌晩に自動で動く）。承認済みで未実行の E-13 が無ければ `skipped`
   3. **費用が出る**: `article-cover`（月曜以外の 03:00。OpenAI。`OPENAI_API_KEY`・Strapi の書き込みトークンが要る。無ければ費用を出す前に `skipped`）。最初は `CONTROL_COVER_MAX_PER_RUN` を既定の 3 のままにする
   4. キャンペーン: `cycle-campaign`（公開済みの記事を紹介するメールを作る。ADR-39）と `campaign-send` は、**定期実行を有効にしない**。日中に「毎日の運用」から手動で起動する（本番の Mautic が 0:00〜7:50 に止まるため。`ops/README.md`。`campaign-send` は上の「キャンペーンの自動送信の運用」）。配布物の `cycle-distributable`・`campaign-video-render`・`campaign-asset-upload` は、2026-12-29 から夜の定期実行（この節の 4。ADR-41）。順番は `docs/runbooks/03-manual-improvement-cycle.md`。前提は、送信先のセグメントが Mautic に先に作ってあること（エージェントは作れない）・`SITE_URL`・Strapi の書き込みトークン・**本番の Strapi を `application/zip` の許可で再起動済みであること**（上の「2. Strapi」）
   - 公開・送信・配信・コミットは、どのジョブも行わない（人が画面の手順で行う）。〔2026-12-24 の注記: キャンペーンの送信だけは、人の OK の後に `campaign-send` が行う（ADR-36）〕

- **定義（`ops/schedules/`・`.claude/agents/`）だけの PR なら、チェックアウトの更新だけでよい。** ビルドは要らない。エージェントの定義は起動のたびに、定期実行の定義は 1 時間ごとに読み直す（`cron`・`enabled` の変更をすぐ効かせたいときは `sudo systemctl restart comegin-control`）。
- **監視アプリのコード（`backend/control-plane`・`frontend/next-js`）が変わった PR なら、上の「ビルドする（監視アプリ）」の `onprem/build.mjs control` でビルドし、`sudo systemctl restart comegin-control` する。** `next-js-prod:build` は、ビルドしたコミットから `origin/main` までにこの 2 つのコードが変わったかを見る（2026-11-12 から。それまでは日時で比べていた）。**チェックアウトの更新・ビルド・再起動は、同じ日の日中に続けて行う。ADR-41 の分は 2027-01-11 0:00 より前**（[`setup/manual-steps.md` の 7.10](../setup/manual-steps.md)）。
- **`heartbeat.yaml` は有効にしない**（上の「常駐させる」）。一度にまとめて有効にするときも外す。

**2026-11-02 の例**: PR #56 で 21 本を一度に `enabled: true` にした。その中に `heartbeat.yaml` も入っていて、`next-js-prod` が二重送信を警告した。PR #58 で `heartbeat.yaml` だけを `false` に戻し、チェックアウトを合わせてビルドし直し、restart した。これで段階 `operate` はすべて ✓ になった。残りの 20 本は有効のままなので、最初の実行は時刻ごとに分けて見る。

**2026-11-03 に、定期実行をすべて 0〜8 時（JST）に移した**（ユーザーの指示。時刻の決め方と終わりの上限は `ops/README.md` の「時刻の決め方」）。**PR が main に入ったら、上と同じくチェックアウトを合わせ、ビルドし直して restart する**（スケジューラは定義を読み直すが、`next-js-prod:build` の日時の比べで「まだ」と出るため）。〔2026-11-12 からは日時で比べないので、定義だけの PR ならビルドは要らない。上の項目〕

| 実行（JST） | 動くもの | 見ること |
|---|---|---|
| 毎日 00:00 | `published-article-check` | 記事の一覧が最後に確かめた配信と同じで、`frontend/verdant-virgo` にも変更が無ければ `success`（何もしない）。変わっていれば本番の値でビルドと計測を行い、周の deploy の項目（OK 待ち）が出る（承認前の古い deploy の項目は置き換えられる。公開サイトに関係しないコミットでは作り直さない。OK 済み・実行済み・確かめられなかった〈`failed_check`〉の古い項目があるあいだは `skipped`。`failed_check` は人が差し戻すまで残る。同じ差分を配信し直すなら、差し戻さずに（failed_check のまま）この項目で「実行した」を押し直す。差し戻した場合は、新しい記事の公開か公開サイト（frontend/verdant-virgo）の変更があったときだけ、次の夜に新しい配信の項目が作られる（変更が無いあいだは作られない）。）。`CONTROL_STRAPI_*`・`SITE_URL`・`CONTROL_CYCLE_ANCHOR` が無ければ `skipped`。`timeout_sec` は 1500 |
| 月曜 00:30〜02:15 | Lighthouse → a11y → 観測 3 本（lighthouse・a11y・SERP 監査） | Lighthouse と a11y は時刻で重ねない。観測は `after` で計測の成功を待つ |
| 毎日 01:00 | `cycle-content-plan`（2026-12-29 に追加。ADR-42） | **本番の Strapi に Keyword と企画を書く**（企画は `drafted`）。企画の無いテーマが無ければ `skipped`。監視アプリの読み取りトークンに `content-plan`・`keyword`・`article` の `find` が要る（無いと企画を読めず、配布物と支える記事も見送られる） |
| 毎日 01:30 | `cycle-distributable`（2026-12-29 から自動。ADR-41） | **本番の Strapi に解説記事の下書きを書く**。承認済みの `distributable` の E-13 が無い・解説記事の企画が承認されていない・同じテーマの配布物が作業中なら `skipped` |
| 毎日 02:15 | `cycle-support-article`（2026-12-29 に追加） | **本番の Strapi に支える記事の下書きを書く**。作る対象が無ければ `skipped`（待っている E-13 と理由が出る） |
| 月曜・木曜 02:30 | `loop-market-research`（2026-12-29 に追加） | **OpenSEO の費用が出る**（見積もり 750 クレジット。上限 900）。`docs/audits/market/` に語ごとの E-12 が出たか |
| 毎日 04:00 | 観測のエージェント 2 本（`daily-observe-seo`・`daily-observe-ops`。会話〈`daily-observe-conversations`〉と集計〈`daily-observe-analytics`〉は 2026-11-25 から手動。本番の Chatwoot・Mautic が 0 時〜7 時 50 分に止まるため、8 時以降に今すぐ実行する） | E-12 が `docs/audits/` に出るか。`success` か `skipped` か |
| 毎日 04:30 | `daily-propose` | 起票前チェックを通った E-13 が draft で出るか（根拠が少なければ出なくて正常）。公開していないテーマが 2 件あるあいだは、新しいテーマは出ない |
| 月曜・木曜 00:00（無効） | `cycle-open` | 周の 0 日目だけ周を開く。それ以外は `skipped`（「周の <n> 日目」）で正常 |
| 月曜・木曜 00:05（無効） | `cycle-close` | 期間が終わった周だけ閉じる。閉じる周が無ければ `skipped` で正常。閉じる前に今日の周を開く（冪等） |
| 日・火〜土 03:00 | `article-cover` | **OpenAI の費用が出る**。月曜は動かさない（保守の窓）。cover の無い下書きが無ければ何もしない。公開版に cover があり下書きの cover だけが空の記事は、画像を作らず公開版の cover を結ぶだけ（費用なし） |
| 毎日 03:30 | `campaign-video-render`（2026-12-29 から自動） | **Gemini API の費用が出る**（BGM。一式ごとに 1 回）。`CONTROL_VIDEO_RENDER_DOCKER=true` でなければ `skipped` でコマンドが出るので、人が端末で書き出す |
| 日中（手動。2026-12-24 まで火曜 04:00） | `cycle-campaign` | 承認済みの `email_campaign` の E-13 が無い・紹介する記事が公開されていないなら `skipped` |
| 毎日 05:00（2026-12-29 から自動） | `cycle-apply-code` | 承認済みのコードの差分の E-13 が無い・作業場の `frontend/verdant-virgo/src` に未コミットの差分があるときは `skipped`（人がコミットするか、code の項目を差し戻して差分を捨てる〈手順は差し戻した項目の画面〉と、次に進む） |
| 毎日 06:00 | `campaign-asset-upload`（2026-12-29 から自動） | 結び終えていない配布物の原稿が無ければ何もしない（`success`）。「束ね待ち」が出たら、人が束ねてからもう一度起動する |
| 毎日 06:30（2026-12-29 から自動） | `cycle-apply-content` | 承認済みの `content_rewrite` の E-13 が無ければ `skipped` |
| 毎日 07:00 | `cycle-collect` | 周を開く・閉じる。周の項目を集める。`CONTROL_CYCLE_ANCHOR` が無ければ `skipped` |
| 毎月 1 日 05:00 | `monthly-analysis` | — |
| 毎日 05:30〜06:15 | `daily-i13-file`・`daily-silence-check`・`daily-n8n-export`（`daily-miswrite-check` は 2026-11-25 から手動） | builtin。i13 と n8n-export は GitHub に PR を作ることがある |

**オンプレのマシンは夜（0〜8 時）も動かしておく。** スケジューラは監視アプリのプロセスの中にあり（cron 式は Asia/Tokyo）、マシンが止まっていた時刻の実行は、起動した後に取り戻さない。2026-11-03 は、マシン（VirtualBox の VM）が 11:28 に起動したため、最初の夜の実行（00:00〜06:15）は 1 本も動かなかった。VM の中のアイドル時の休止は無効（`gsettings get org.gnome.settings-daemon.plugins.power sleep-inactive-ac-timeout` が `0`）でも、ホストの電源・休止と VM の自動起動はホスト側で設定する（VM の中からは確かめられない）。翌朝に `journalctl -u comegin-control --since "<その日> 00:00" | grep -a 'engine 起動'` で、0〜6 時の実行が出ていることを確かめる。

改善ループの本体はすべて 07:10 までに終わる（`timeout_sec` で打ち切られた場合も。最長の上限は `cycle-collect`。`ops/README.md` の「時刻の決め方」）。`runlog-flush`（写しの送り直し）も 0〜8 時の 15 分ごとで、07:50 までに終わる。昼に動くのは、監視アプリのハートビート（5 分ごと）と写しの再送だけ（どちらも改善の処理ではない）。朝 8 時以降に監視アプリの画面か `journalctl -u comegin-control --since today` で、その夜の結果をまとめて見る。

**本番の n8n の `weekly-inquiry-inventory`（月曜 07:00。Chatwoot の未割り当ての会話を数える）は、2026-11-25 から手動で実行する。** 本番の Chatwoot は 0 時〜7 時 50 分に止まる（`cloud/README.md` の 4.11）ので、公開したままだと 7:00 に Chatwoot の 503 で取得に失敗し、I-21 で「取得の状態」の通知が出る。provision は棚卸しを公開しない（`publish: never`）ので、**本番で公開済みなら n8n の画面で非公開にし、月曜の 8 時以降に画面からワークフローを実行する**（スケジュールのトリガーのままでも、画面からの実行はできる）。

**本番の n8n の 2 本（`weekly-inquiry-inventory` を月曜 09:00 → 07:00、開発だけの `ops-monitor` の証明書の確認を 09:10 → 07:10）は、リポジトリの JSON を直しただけでは本番に入らない。** main に入った後、`node setup/setup.mjs --target prod --only n8n-prod`（provision が同名のワークフローを更新する）を実行する。provision は棚卸しを公開しない（`publish: never`）ので、**本番で公開済みなら n8n の画面で開き直して公開し直す**（公開中の版は、公開し直すまで古い時刻のまま動く）。反映しないと、`daily-n8n-export` が本番の 09:00 の版との差分を PR にして、リポジトリを古い時刻へ戻そうとする。

最初の定期実行の後、監視アプリの画面で `success`・`skipped` の理由を見る（`skipped` の理由は足りない変数名だけを出す）。`s3://comegin-prod-runlog-archive-<アカウント ID>/runs/` にオブジェクトが増えていること（`backend/control-plane/README.md` の「S3 への写し」）。

## 設定スクリプトが止まったときの操作（本番のオンプレ）

2026-11-02 に `setup/manual-steps.md` の 8.2・8.6・6.1 から移した（置き場所の決まりは `setup/00-setup-overview.md` の冒頭）。表示の id の早見表は `setup/manual-steps.md` の 0 節。

### 本番の MCP（`mcp-prod`）

`ops/mcp-registry.yaml` の本番の登録 6 つの env ファイル（`~/.config/comegin/mcp/<名前>` の env ファイル、600）を `prod.conf` から書く。**Chatwoot・Strapi・n8n・PostHog はエージェント専用のアカウントで発行する**（人間の管理者のトークンを使わない。ADR-17。操作の主体と権限を分けるため）。

**Mautic は例外**: Mautic の API 認証情報は、だれのものでも上流の権限は管理者になる（client_credentials は管理者が作ったときだけ付き、ロールは作った人のものが付く。2026-10-27 に上流の ApiBundle の ClientController で確認）。エージェント用（`mcp-prod`）と analytics-reporter 用（`mcp-prod-ro`）の違いは、MCP サーバの ACCESS_LEVEL（登録表）とエージェント定義の tools の許可リストだけで、Mautic 側では絞れない。認証情報を 2 つに分けるのは、片方を失効・入れ替えしても、もう片方を止めないため。

| `prod.conf` のキー | 発行するところ | 注意 |
|---|---|---|
| `CHATWOOT_AGENT_TOKEN`・`CHATWOOT_ACCOUNT_ID` | 本番の Chatwoot で、エージェント専用のユーザー（担当者の権限）を作ってログインし、プロフィール設定のアクセストークン | 担当者（agent）の権限でないと失敗にする（`chatwoot-prod` と同じ）。管理者のトークン（`CHATWOOT_ADMIN_TOKEN`）と同じ値も失敗にする |
| `MAUTIC_CLIENT_ID`・`MAUTIC_CLIENT_SECRET` | 本番の Mautic の 設定 > API 認証情報（OAuth 2。**管理者がログインして作る**。名前は `comegin-prod-mcp` など）。`setup/manual-steps.md` の 2 節と同じ手順 | 上流の権限は管理者。初期設定用（`MAUTIC_SETUP_CLIENT_*`）と同じ値は失敗にする |
| `MAUTIC_RO_CLIENT_ID`・`MAUTIC_RO_CLIENT_SECRET` | 同じ画面で、もう 1 つ作る（`mautic-prod-ro`。analytics-reporter 専用。名前は `comegin-prod-mcp-ro` など） | 上流の権限は管理者（読み取りだけに絞るのは ACCESS_LEVEL の `read_only`）。`mautic-prod` と同じ値は失敗にする |
| `STRAPI_PROD_TOKEN` | オンプレの本番の Strapi（`127.0.0.1:1338`）の管理画面で、MCP 用の Admin トークン（**下書きまで**。公開・非公開化・削除の権限を与えない） | `tools/list` に `publish_`・`unpublish_`・`delete_` が出たら失敗にする |
| `N8N_PROD_TOKEN` | オンプレの本番の n8n（`127.0.0.1:5679`）の 設定 > MCP のアクセストークン | n8n のトークンでは `publish_workflow`・`execute_workflow` を絞れない。これらを tools に含むエージェント定義は control-plane が起動しない（警告も出る） |
| `POSTHOG_PROD_API_KEY`・`POSTHOG_PROD_PROJECT_ID` | PostHog の個人 API キー（「MCP Server」のプリセットで、本番のプロジェクトの読み取りだけ）とプロジェクトの数値 ID | `phx_` で始まる個人 API キー（プロジェクトのトークン `phc_` ではない） |

確かめるのはデータの読み取りだけ（Chatwoot の `/api/v1/profile`、Mautic の client_credentials と連絡先 1 件、Strapi と n8n の MCP の `tools/list`）。`--check` でも、認証のための Mautic のトークンの発行と MCP のセッションの作成・終了は行う。env ファイルの中身が `prod.conf` と違えば `--check` が知らせる（apply で書き直す）。n8n の MCP のトークンでは公開・実行のツールを絞れないので、それらを tools に含むエージェント定義は control-plane が起動しない（`backend/control-plane/src/runner/agent.ts`）。`chatwoot-prod`・`mautic-prod*` は承認済みの main のチェックアウト（`CONTROL_MAIN_CHECKOUT`）の `dist` で動くので、そこで `pnpm install && pnpm build` が済んでいないか、chatwoot-mcp がアンダースコアのヘッダーで送る古い版（2026-10-26 より前）だと案内が出る（パッケージごとのビルドと、古い版の 3 通りの直し方は下の「MCP サーバの dist をビルドする」。修正がまだ main に入っていなければ、PR のマージが先）。

### MCP サーバの dist をビルドする（`mcp-prod:finish`）

登録表（`ops/mcp-registry.yaml`）の `chatwoot-prod`・`mautic-prod`・`mautic-prod-ro` は、このチェックアウトの `dist/index.js` を起動する。作業ツリーでビルドしても効かない。
`backend/chatwoot-mcp` と `backend/mautic-mcp` はそれぞれ自分の `pnpm-workspace.yaml`（`packages: ['.']`）を持つ別のプロジェクトなので、**片方で `pnpm install` しても、もう片方の `node_modules` はできない。パッケージごとに行う**。

```bash
git -C ~/ComeGin/systematization-of-the-business-foundation fetch origin
git -C ~/ComeGin/main-checkout checkout --detach origin/main
(cd ~/ComeGin/main-checkout/backend/chatwoot-mcp && pnpm install && pnpm build)
(cd ~/ComeGin/main-checkout/backend/mautic-mcp && pnpm install && pnpm build)
node setup/setup.mjs --target prod   # 作業ツリーで。終わった手順は飛ばす
```

PR が main にマージされてこのチェックアウトを更新したときは、**変更のあったパッケージのビルドもし直す**（`checkout` は `dist` を作り直さない）。

`mcp-prod:finish` の「アンダースコアのヘッダー（`api_access_token`）で送る古い版」は、直し方が 3 通りに分かれる。スクリプト（`ops/setup/index.mjs` の `distProblems`）がどれかを見分けて案内する。

| 案内 | 状態 | 直し方 |
|---|---|---|
| ソースは直っていて dist だけが古い | チェックアウトは新しいが、ビルドしていない | `backend/chatwoot-mcp` で `pnpm install && pnpm build` |
| チェックアウトが origin/main より古い | `origin/main` には修正があるが、チェックアウトが前のコミットを指している | 上の `checkout --detach origin/main` で合わせてからビルド |
| 修正がまだ origin/main に入っていない | 修正が作業ブランチにしか無い（**ビルドし直しても直らない**） | 修正を含むブランチを PR で main にマージしてから、上の手順でビルド |

**2026-11-02 の例**: ヘッダーの修正（ハイフンの `api-access-token`。本番の ALB の `drop_invalid_header_fields` がアンダースコアのヘッダーを捨てるため。コミット `96ea0170`）がブランチ `45-feature-dockerfile-samテンプレート` にしか無く、当時の案内（「main を最新にしてビルドし直す」）に従っても 401 のままだった。PR #48 のマージ → `checkout --detach origin/main` → `chatwoot-mcp` のビルドで解消した。続けて、`mautic-mcp` は `node_modules`・`dist` とも無く（一度も install していなかった）、同じチェックアウトで `pnpm install && pnpm build` して解消した。

### 本番の n8n（`n8n-prod`）

オンプレの本番の n8n（`http://127.0.0.1:5679`。`onprem/n8n`）に、開発の `n8n` と同じ手順でオーナー・公開 API のキー・MCP のトークンを用意し、provision（`middleware/n8n/provision`）を `--target prod` で行う（2026-10-28 から設定スクリプトに入った。以前は provision を別に実行していた）。`onprem`・`chatwoot-prod`・`mautic-prod` の後に動く。

| 表示の id | すること |
|---|---|
| `n8n-prod:mautic-api-credentials` | 本番の Mautic に管理者でログインし、設定 > API 認証情報 で OAuth 2 の認証情報を **n8n 用に別に** 作る（名前 `comegin-prod-n8n`。`setup/manual-steps.md` の 2 節と同じ手順）→ `N8N_MAUTIC_CLIENT_ID=`・`N8N_MAUTIC_CLIENT_SECRET=`。エージェント用（`MAUTIC_CLIENT_*`）・参照専用（`MAUTIC_RO_CLIENT_*`）・初期設定用（`MAUTIC_SETUP_CLIENT_*`）と同じ値は失敗にする（片方を失効しても、もう片方を止めないため。上の「本番の MCP」） |
| `n8n-prod:chatwoot-admin-token` | `CHATWOOT_ADMIN_TOKEN=`（`cloud/README.md` の 7.3 と同じ値。Webhook を作る・secret をそろえるのに要る。初期設定の後に消したなら、この実行の間だけ戻す）。週次の棚卸し用に、会話を読むだけのユーザーのトークンを `CHATWOOT_N8N_API_TOKEN=` に書くのを勧める（空なら管理者のトークンが n8n に入り、警告が出る） |
| `n8n-prod:aws-key` | IAM ユーザー `comegin-prod-onprem-n8n-sns` のアクセスキーを発行して `AWS_ACCESS_KEY_ID=`・`AWS_SECRET_ACCESS_KEY=` に書く（`cloud/README.md` の 4.5。表示されたコマンドでリポジトリの外の `~/n8n-sns.key` に直接書き、写したら `shred -u ~/n8n-sns.key`）。スクリプトは、そのキーがこのユーザーの有効なキーかを `iam list-access-keys` で確かめる（強い権限の別のキーを n8n に入れさせない） |

- オーナーは、未作成ならスクリプトが作る（メールは `ADMIN_EMAIL`、パスワードは `--target prod --show N8N_OWNER_PASSWORD`）。先に画面で作ったなら、`prod.conf` に `N8N_OWNER_PASSWORD=` を書く（`setup/manual-steps.md` の 3.5 と同じ）。
- MCP のトークンは prod の状態の `N8N_PROD_TOKEN` に入り、続く `mcp-prod` が `~/.config/comegin/mcp/n8n-prod.env` に書く。画面で作ったトークンがあるなら、その値を `prod.conf` の `N8N_PROD_TOKEN=` に書くか、`N8N_MCP_ROTATE=true`（`setup/manual-steps.md` の 4 節と同じ）。
- SNS のトピックの ARN は本番スタックの出力から読む（書かなくてよい）。Mautic・Chatwoot の Webhook の送り先は `http://10.99.0.2:5680/webhook/...`（WireGuard 越し）。
- **親（I-11・I-12）は未公開のまま**取り込む。公開は R1 の判断で、`prod.conf` に `N8N_PUBLISH_PARENTS=true` を書いて再実行する。
- **ハートビート**: アラーム `comegin-prod-onprem-n8n-schedule-heartbeat` が OK でなければ警告が出る。n8n の画面で Data Table `ops_settings` の `heartbeatEnabled` を `true` にし、「n8n スケジュール実行のハートビート」を公開する（`middleware/n8n/workflows/GUIDE.md` の 9.7・`cloud/README.md` の 4.10）。値は小文字の `true` だけにし、公開の前に Execute workflow で 1 回試す。画面での操作と、つまずいたときの見分け方は `cloud/README.md` の 4.10「③ と ④ の画面での操作」（2026-11-02 に有効にした）。
- **キーの入れ替え**: 新しいキーを `prod.conf` に書いて `n8n-prod` を再実行した後、古いキーを止めて消す（`cloud/README.md` の 4.5「古いキーを止めて消す」）。`n8n-prod` は「`prod.conf` のキーがこのユーザーの有効なキーか」しか見ないので、古いキーが有効なまま残っていても通ってしまう。有効なキーが 2 つあるという警告は、段階 `operate` の `cloud` が出す。

## 開発環境との違い

開発環境（Strapi の `pnpm dev`、`middleware/n8n/compose.yml`）はそのまま動かせる。**同じマシンで本番と開発を同時に動かせるよう、ポートをずらしてある。**

| | 開発 | 本番（このモジュール） |
|---|---|---|
| Strapi | `127.0.0.1:1337`（SQLite・ローカルのアップロード） | `127.0.0.1:1338`（RDS・S3） |
| n8n（エディター・API・MCP） | `127.0.0.1:5678`（ローカルの PostgreSQL） | `127.0.0.1:5679`（RDS） |
| n8n の Webhook の受け口 | ngrok などのトンネルを手で張る | `10.99.0.2:5680`（WireGuard。`webhook-proxy`） |
| n8n のサンドボックス・SearXNG | あり | **なし**（privileged な Docker-in-Docker をオンプレの本番に置かない） |
| 環境変数ファイル | `backend/strapi-system/.env`、`middleware/n8n/.env` | `onprem/strapi/.env`、`onprem/n8n/.env`（別ファイル。値も別） |
| Compose のプロジェクト名とボリューム | `n8n`（`middleware/n8n`。ボリューム `n8n_n8n-data`・`n8n_db-data` など。開発の Strapi は Compose を使わない） | `comegin-prod-n8n`（ボリューム `comegin-prod-n8n_n8n-data`）・`comegin-prod-strapi`。`compose.yml` の `name:` で固定（2026-10-28。書かないとディレクトリ名から開発と同じ `n8n` になり、ボリュームを共有する） |
| 暗号化キー・鍵類 | 開発用 | **本番用を別に作る**。開発の値を流用しない |

MCP の登録は `ops/mcp-registry.yaml` の `strapi-prod`（`http://127.0.0.1:1338/mcp`）と `n8n-prod`（`http://127.0.0.1:5679/mcp-server/http`）。開発の `strapi-mcp`・`n8n` は 1337・5678 のまま。

## Webhook の受け口（`n8n/proxy/webhook-proxy.conf.template`）

- 通すのは **`POST /webhook/*` だけ**。`GET` など POST 以外、`/webhook-test/`・`/webhook-waiting/`、エディター・REST API・`/mcp-server/`・`/healthz`・`/` は、固定の短い本文（`not found`）の 404 を返す（nginx の既定のエラーページを出さず、そこに何があるかを教えない）。`/webhook`（末尾のスラッシュ無し）も 404。
- 本文・`Content-Type`・署名ヘッダーは書き換えずに通す。`I-11` `I-12` の署名検証は Raw Body を使うので、プロキシで本文を加工しない。署名の検証は引き続き n8n のワークフローの中で必須（この線が破られると全システムの資格情報を持つ n8n が狙われる。ADR-21 の帰結）。
- **送信元の制限: `10.99.0.1`（WireGuard の EC2）だけを受け付ける。** 許可されない送信元は、ほかと同じ 404（403 にしない。許可の有無を教えない）。EC2 が VPC からの通信を masquerade するので、本番の Webhook の送信元は**常に `10.99.0.1`**（ECS のタスクのアドレスではない）。許可する送信元は環境変数 `WEBHOOK_ALLOWED_SOURCES`（既定 `10.99.0.1`。空白区切りで複数可。IPv4 のアドレスか CIDR）で、`n8n/proxy/05-allowed-sources.sh` が起動時に nginx の `geo`（`conf.d/00-allowed-sources.conf`）へ展開する。値は形を検査し、空や不正な値なら nginx を起動せずに止める。**Docker のブリッジ（`172.16.0.0/12` など）と `127.0.0.1` は既定で許可しない**（許すと、同じマシンの別のコンテナ〈開発用のスタックを含む〉から本番の Webhook に届いてしまう。WireGuard から届く要求は、Docker が公開ポートで DNAT しても送信元の `10.99.0.1` を保って届く）。
- **流量の制限: 毎秒 20 件、バーストは 100 件、超えたら 429。** 送信元は常に `10.99.0.1` の 1 つなので、`limit_req` は送信元ごとではなく、**Mautic と Chatwoot の合計に対する全体の制限**になる。根拠: 通常のイベントは両方を合わせても毎秒 1〜2 件に届かない（Chatwoot は顧客のメッセージ 1 件ごと、Mautic はコンタクト・フォームのイベントごとに 1 件）。Mautic の一括取り込みや Chatwoot の一括処理で一時的に増えても 100 件のバーストで吸収でき、毎秒 20 件の継続は異常とみなして止める。実測した値ではなく概算なので、運用で 429 が出たら見直す。
- 本文は 1 MB まで（`client_max_body_size`）。
- ワークフローが**公開（publish）されていないと**、`/webhook/*` は n8n が 404 を返す（プロキシの 404 と見分けがつかない）。受け口の確認は、ワークフローを公開してから行う。

### 疎通の確かめ方

オンプレのマシンから、プロキシの確認をする。**既定では送信元が `10.99.0.1` 以外は 404 なので、ホスト自身からの `curl` はすべて 404 になる**（Docker のブリッジのアドレスから届くため）。確かめるときだけ、`n8n/.env` の `WEBHOOK_ALLOWED_SOURCES` にブリッジのアドレスを足し（`WEBHOOK_ALLOWED_SOURCES="10.99.0.1 172.16.0.0/12"`）、`docker compose up -d webhook-proxy` で反映する。**確かめたら、必ず `WEBHOOK_ALLOWED_SOURCES=10.99.0.1` に戻して再反映する**（ブリッジを許したままだと、同じマシンの別のコンテナから本番の Webhook に届く）。 n8n のワークフローが無くても確かめられる（未公開の `/webhook/*` への POST は n8n が 404 を返す。本文の違いで、プロキシの拒否と見分けられる）:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://10.99.0.2:5680/webhook/does-not-exist   # 404（n8n が返す。プロキシは通している）
curl -s -o /dev/null -w '%{http_code}\n' http://10.99.0.2:5680/                                  # 404（プロキシが返す）
curl -s -o /dev/null -w '%{http_code}\n' http://10.99.0.2:5680/rest/login                        # 404（プロキシが返す）
```

クラウドの側から届くことは、人が確かめる（ECS Exec で `mautic-web` のタスクに入り、`curl -X POST http://10.99.0.2:5680/webhook/does-not-exist` を送る。応答が 404 になる点はプロキシの拒否と同じなので、オンプレで `docker compose logs webhook-proxy` を見て、**送信元が `10.99.0.1` のリクエストが記録されていること**で確かめる（本文が n8n の JSON なら、プロキシを通って n8n まで届いている）。記録が無くタイムアウトなら、経路表・セキュリティグループ・EC2 内のファイアウォール・オンプレの `wg show` を順に確かめる。送信元が `10.99.0.1` 以外で記録されたら、EC2 の masquerade の設定を見直す。）

### 本番の Webhook の試し送信（I-11・I-12）

`setup/00-setup-overview.md` の P9 の〔未検査〕。本物のイベントを 1 つずつ起こし、Mautic・Chatwoot から WireGuard を通って n8n に届き、署名が合うことを確かめる。**本番の n8n は成功した実行を Executions に残さない**ので、届いたかは **`webhook-proxy` のアクセスログ**と **SNS `comegin-lead-alert` の通知メール**で見る（I-11・I-12 は、顧客からの要求〈フォームの送信・会話の開始〉で I-21 を呼び、`comegin-lead-alert` に送る）。前提: I-11・I-12 が公開済み（P9 の判断）・`comegin-lead-alert` を購読済み（`cloud/README.md` の 4.4）。

ログはオンプレの端末で、**末尾から**読む（`-f` で開いたまま送ってもよい）:

```bash
cd ~/ComeGin/systematization-of-the-business-foundation/onprem/n8n
docker compose logs --tail 3000 --no-log-prefix webhook-proxy | grep -a -v _proxy_health | grep -a 'POST /webhook'
```

- **`--tail` を付けずに頭から読まない。** マシンを電源断などで止めると、Docker のログのファイルに壊れた区間が残り、頭から読むとそこで黙って終わる（エラーも出ない）。2026-11-03 に、頭から読んだ出力が 11-01 14:42 で終わり、届いていた Webhook を「0 件」と読み違えた。`--tail` は末尾から読むので、壊れた区間より後ろなら読める（ヘルスチェックが 10 秒ごとに 1 行なので、3000 行でおよそ 8 時間分）。
- `grep -a` は、壊れた区間の NUL を含んでいても行を出させるため。

1. **Mautic → n8n（I-11）**: `https://comegin.com` のご相談フォームから、`@comegin.com` のテスト用アドレスで送る。Mautic はキューモードなので、`mautic-cron` の毎分の処理で 1〜2 分後に送られる。
   - ログに `10.99.0.1 … "POST /webhook/mautic-event HTTP/1.1" 200`
   - `comegin-lead-alert` の通知メールと、フォームの自動返信メールが届く
   - Mautic の歯車 → Webhooks → `n8n I-11` のログで、状態が `200`
2. **Chatwoot → n8n（I-12）**: `https://comegin.com` のチャットで、**FAQ に無い質問**（例「テストです。担当者につないでください」）を送る。Chatwoot はすぐ送る（1 つの会話で数件届く）。P12 の FAQ ボットの引き継ぎの確認を兼ねる。
   - ログに `10.99.0.1 … "POST /webhook/chatwoot-event HTTP/1.1" 200`
   - 会話の開始の通知メール（`comegin-lead-alert`）が届く
   - 会話にラベル `faq-unmatched` が付き、管理者に引き継ぎのメールが届く
3. 後片付け: Mautic のテストのコンタクトを消し、Chatwoot のテストの会話を解決にする。n8n の重複排除の表（`dedup_*`）は 7 日で消えるので触らない。

| ログの状態 | 意味 | 見直すところ |
|---|---|---|
| `200` | 届いて、署名も合った | — |
| `401` | 届いたが、署名が合わない | Mautic・Chatwoot の Webhook の secret と、n8n の Crypto 資格情報（`n8n-prod` の provision で作り直せる） |
| `404`（n8n が返す） | 届いたが、ワークフローが公開されていない | n8n で I-11・I-12 を公開する（P9 の判断） |
| `502` | プロキシまでは届いたが、n8n が起動していない | `docker compose ps`・`systemctl status comegin-n8n` |
| 行が出ない | 送る側で止まっている | Mautic の Webhook のログの `Access to private addresses is not allowed`（私設アドレスの許可は `10.99.0.2`）と、失敗続きでの自動停止。Chatwoot は CloudWatch の Sidekiq のログの `has no public ip addresses`。経路は上の ECS Exec の確認 |

**2026-11-03 の結果**: 18:23 に `mautic-event` が `200`、18:24 に `chatwoot-event` が `200`（4 件）。`comegin-lead-alert` の送信も CloudWatch の `NumberOfMessagesPublished` で確かめた。同じ日の昼には、マシンの起動の直後に Mautic のキューの送信が `502`（n8n がまだ起動していない。11:29）、親が未公開のあいだに Chatwoot が `404`（11:38）・Mautic が `404`（12:30）になっていた（下の「止まったときの影響」）。

## 止まったときの影響

- **オンプレのマシン・回線・WireGuard・`webhook-proxy`・n8n のどれかが止まると、クラウドの Mautic・Chatwoot からの Webhook が届かず欠落する**（`I-11` `I-12`）。Mautic の Webhook の再送の有無は未確認（縮退運転は DD-07 で扱う）。2026-11-03 に、マシンの起動の直後（n8n が起動する前）に Mautic のキューの送信が `502`、I-11・I-12 が未公開のあいだに Chatwoot と Mautic の送信が `404` になったのを、`webhook-proxy` のログで見た。**Chatwoot は送り直さない**ので、この間の会話の開始の通知は欠けている。マシンを起動するときは、WireGuard → Strapi → n8n が上がってから Mautic・Chatwoot のイベントが来る順になるとは限らない。
- 訪問者に届くサービス（Astro・Mautic・Chatwoot・`consent-api`・`admin-auth`・`faq-bot`）は止まらない（Cal.com は ADR-24 で SaaS になり、クラウドに置かないので、この一覧に入らない）。
- OpenSEO が止まると、SEO と GA4 の夜の観測（`daily-observe-seo`・`daily-observe-analytics`・`weekly-observe-serp-audit`）とキーワード調査が、その回の分だけ欠ける（取り戻さない）。公開サイトと訪問者には影響しない。OpenSEO の中のデータ（プロジェクト・接続）はオンプレの Docker のボリュームにだけあり、マシンを失うと作り直しになる（「常駐させる（OpenSEO）」）。
- 音声 SEO BI エージェント（`comegin-livekit-agent`）が止まると、監視アプリの `/voice` で接続してもエージェントが入ってこない（2026-11-21）。公開サイト・訪問者・夜の定期実行には影響しない。OpenSEO が止まっていると、エージェントは「取得できない」と 1 回だけ伝え、数値を話さない。
- Strapi が止まると、記事の制作・ビルドが止まる（公開済みのページは Astro に焼き込み済みなので止まらない）。データは RDS・S3 にあるので、マシンを失っても消えない（暗号化キー・鍵類を控えてあれば復旧できる）。

## 秘匿ファイルとキー

- `strapi/.env`・`n8n/.env` は追跡しない（`.gitignore` と 600）。`.env.example` が正本で、秘密値は空欄。
- **`N8N_ENCRYPTION_KEY`（n8n）と `ENCRYPTION_KEY`（Strapi）は一度作ったら変えない。** 変えると RDS に保存済みの資格情報・暗号化した値を復号できなくなる。生成したら `.env` とは別の場所（パスワードマネージャーなど）に控える。
- RDS のパスワード・IAM ユーザーのキーは人が入れる（スクリプトは作らない）。キーは Claude Code から読めない場所にだけ置く。

### AWS 側から人が取り出すもの（`cloud/README.md` に手順がある）

| 何を | どこから | 手順 |
|---|---|---|
| RDS の DB パスワード（`strapi/.env` の `DATABASE_PASSWORD`、`n8n/.env` の `DB_POSTGRESDB_PASSWORD`） | Secrets Manager の `comegin/prod/strapi/DB_PASSWORD`・`comegin/prod/n8n/DB_PASSWORD` | `cloud/README.md` の 4.8 |
| IAM ユーザーのアクセスキー（Strapi のメディア用は `strapi/.env` の `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`、SNS 用は n8n の資格情報） | IAM ユーザー名は親スタックの出力 `OnpremStrapiMediaUserName`・`OnpremN8nSnsUserName`。キーは人が発行する | `cloud/README.md` の 4.5 |
| WireGuard の EC2 の公開鍵・Elastic IP | 出力 `WireguardServerPublicKeyParameterName`（値は SSM の `/comegin/<env>/wireguard/server-public-key`）・`WireguardPublicIp` | [wireguard/README.md](wireguard/README.md) |
| オンプレの WireGuard の公開鍵を入れる SSM パラメータ | 出力 `OnpremPublicKeyParameterName` | `cloud/README.md` の 4.2.1（`aws ssm put-parameter --overwrite`。EC2 が 2 分ごとに読み直してピアを更新する） |
