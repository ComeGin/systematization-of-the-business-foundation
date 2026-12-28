# cloud（AWS 本番環境の IaC。AWS SAM）

本番（`ap-northeast-1`）を CloudFormation（AWS SAM）で定義する。設計は `docs/RequirementDefinition/TA/06-aws-runtime.md`（主）、`TA/04`・`TA/05`・`TA/02`・`TA/01`。
**このディレクトリは「書いただけ」の状態である。`sam deploy` は一度も実行しておらず、AWS の API も呼んでいない。** 検証は `sam validate --lint` と cfn-guard の静的検査だけで、
実機で初めて分かることは「5. TODO 一覧」と各テンプレートの `TODO(未検証)` に残した。

**ADR-21（2026-10-05）で、Strapi と n8n をクラウドから外した。** 再帰的自己改善の仕組み（Strapi・n8n・監視アプリ・MCP・ビルド）はオンプレ、
成果物（Astro・Mautic・Chatwoot と、例外の `consent-api`・`admin-auth`）はクラウド、データの置き場（RDS・ElastiCache・S3・EFS）は AWS に置く。
オンプレと VPC は、小さな EC2 の WireGuard（`stacks/wireguard.yaml`）でつなぐ。構成は 1.1。

**ADR-25（2026-10-06）で、Umami をクラウドから外した。** アクセス解析の正本は GA4（SaaS。Google LLC）にし、クラウドに置くものは無い（`stats.` のホストも無い）。外したものは 6 節。

**ADR-33（2026-11-21）で、音声 SEO BI の SFU（`livekit-server`）を EC2 1 台で足した**（`stacks/livekit-sfu.yaml`。ADR-26 の例外。親のパラメータ `LivekitSfuEnabled` が `true` のときだけ作る。既定は `false`）。常駐させず、**起動と停止は人が `node cloud/livekit-sfu.mjs start|stop` で行う**。エージェントはオンプレ。4.20。

収益化（`points-api`・`I-26`〜`I-30`・`E-19` の S3 Object Lock）は作っていない（本システムの完成後。ポート 3106 とフォルダ名を予約しているだけ）。

**設定スクリプト（`setup/`）・オンプレ（`onprem/`）と合わせた本番の全体の順番と、人が行う作業の一覧は [`setup/00-setup-overview.md`](../setup/00-setup-overview.md)。** この README の 4 節は、その各手順の詳細（コマンドと注意）。**クラウドの設定の手順はこの README にまとめる**（2026-11-02。ユーザーの決定）。設定スクリプトが本番のクラウドで止まったときの操作（AWS のデプロイ・admin-auth・Chatwoot・Mautic）は 7 節。オンプレの本番の手順は `onprem/README.md`。

## 1. 構成

```
cloud/
  template.yaml              親。子を AWS::Serverless::Application で呼び、!GetAtt <Child>.Outputs.<Name> でつなぐ（Export と ImportValue は使わない）。パラメータ DeployedCommit（デプロイしたコミットの記録）と、それを持つ SSM パラメータ /comegin/<env>/deployed-commit（4.2）
  samconfig.toml.example     samconfig.toml の雛形（実体は追跡しない）
  deploy.mjs                 sam deploy の包み。DeployedCommit を記録してデプロイする（4.1・4.2）
  global/template.yaml       us-east-1 の別スタック。CloudFront 用の ACM 証明書と WAF、フラットレートプランの購読。DeployedCommit と SSM パラメータ /comegin/<env>/global-deployed-commit（4.1）
  stacks/
    network.yaml             VPC、2AZ の public / private、NAT 1 台、S3 ゲートウェイエンドポイント、セキュリティグループ（すべて。WireGuard の EC2 の SG を含む）
    wireguard.yaml           オンプレとの WireGuard の終端（EC2 t4g.nano 1 台、Elastic IP、private サブネットの経路、SSM のパラメータ）
    ecr.yaml                 ECR（Mautic・Chatwoot の 2 本。自作のサービス〈admin-auth・consent-api・faq-bot・ses-feedback〉は Lambda で ECR を使わない）
    observability.yaml       SNS（comegin-lead-alert / comegin-ops-alert）、ハートビートのアラーム 2 つ（オンプレの監視アプリ、オンプレの n8n のスケジュール実行）
    runlog-archive.yaml      E-15（実行記録）の写し・E-15 の SQLite のスナップショット・観測 E-12 の写しのバケット。追記だけ
    iam.yaml                 監視アプリ用とデプロイ用の管理ポリシー、オンプレの Strapi・n8n 用の IAM ユーザー 2 つ（アクセスキーは作らない）
    secrets.yaml             Secrets Manager（22 個。faq-bot の 2 個と ses-feedback の 2 個を含む）
    data.yaml                Aurora Serverless v2（MySQL 8.4 互換〈Mautic〉と PostgreSQL 16 互換〈4 アプリで共有〉）、Valkey、EFS、S3
    cluster.yaml             ECS クラスター、ロググループ（Service Connect は使わない）
    edge.yaml                ACM、ALB、リスナールール、WAF、Route 53
    cdn.yaml                 Astro の配信（CloudFront、OAC、Route 53）
    ses.yaml                 SES のドメイン ID と DKIM、バウンスと苦情を EventBridge に出す送り先
    ops-tasks.yaml           運用者が RunTask で起動する DB 作成のタスク
    alarms.yaml              CloudWatch アラームと RDS のイベント通知
    services/<svc>.yaml      ECS のサービス 4 本（mautic-web・mautic-cron・chatwoot-web・chatwoot-worker）
    services/faq-bot.yaml    faq-bot（Lambda。VPC の外。関数 URL。ADR-26。4.17）
    services/consent-api.yaml consent-api（Lambda。VPC の中。ALB のターゲットとターゲットグループを持つ。ADR-26。4.18）
    services/admin-auth.yaml  admin-auth（Lambda 2 つ: 本体〈ALB のターゲット〉と運用〈admin-auth-ops〉。VPC の中。ADR-26。4.19）
    services/ses-feedback.yaml  ses-feedback（EventBridge のルール・SQS のキューと置き場・Lambda〈VPC の外〉。SES のバウンスと苦情を Mautic の配信停止に返す。ADR-30。4.9.9）
    livekit-sfu.yaml         LiveKit の SFU（EC2 1 台。Auto Scaling グループ〈0〜1 台〉・warm pool〈Stopped〉・ライフサイクルフック・Elastic IP・Route 53 の rtc.・rtc-turn.・インスタンスロール。SG は network.yaml。LivekitSfuEnabled=true のときだけ。ADR-33。4.20）
  livekit-sfu.mjs            SFU の起動・停止・状態（start|stop|status。--profile・--wait・--yes・--help。希望の台数を 0 と 1 で切り替える。人が実行する。4.20）
  images/<製品>/Dockerfile   RDS の CA を足した派生イメージ（mautic・chatwoot。4.7）。上流の版の正本は images/<製品>/upstream.json
  images/build-push.mjs      docker build と push の包み。ビルドしたコミットを <タグ>-rev-<コミット> のタグに残す（4.7）
```

### 1.1 オンプレとの接続（ADR-21）

```
オンプレ                                              AWS（ap-northeast-1）
  Strapi（本番。127.0.0.1:1338）   ─┐                   ┌─ RDS PostgreSQL（strapi・n8n ほか）
  n8n（本番。127.0.0.1:5679）      ─┤ wg0 10.99.0.2     │     ▲ 5432（EC2 で SNAT）
  Webhook の受け口（リバースプロキシ。 ├──UDP 51820──►  EC2 t4g.nano（WireGuard。wg0 10.99.0.1。public サブネット・Elastic IP）
   10.99.0.2:5680 の /webhook/* だけ） ┘                    │     ▲ 10.99.0.0/24 の経路（private サブネットの経路表 → この EC2 の ENI）
                                                            │     └─ mautic-web・mautic-cron・chatwoot-web・chatwoot-worker（Webhook を送る）
  S3（Strapi のメディア）と SNS（通知）は、トンネルを通さず、IAM ユーザーのキーでインターネット越しに使う
```

- **オンプレ → AWS**: Strapi・n8n が RDS の `strapi`・`n8n` データベースに届く。EC2 の nftables は、`wg0` から VPC への転送を **tcp 5432 だけ**許す（既定は drop）。どのデータベースに入れるかは、DB ユーザーの権限（ops-tasks の `REVOKE ALL ON DATABASE ... FROM PUBLIC` と、データベースごとのオーナー）で絞る。
- **AWS → オンプレ**: Mautic・Chatwoot のタスクから `http://10.99.0.2:5680/webhook/...` に届く。WireGuard の EC2 の SG は、この 4 つの SG からだけ、その 1 ポートだけを受ける。nftables も `10.99.0.2:5680/tcp` 以外への転送を落とす。**エディター・API・MCP は、クラウドから届かない**（オンプレのリバースプロキシが `/webhook/*` だけを n8n に通す）。
- **NAT の向き**: どちらの向きも EC2 で masquerade する。オンプレから見える送信元は `10.99.0.1` だけになる（オンプレに VPC のタスクの IP への経路を持たせないため。送信元ごとのレート制限は、実質的に全体での制限になる）。
- **n8n（オンプレ）から Chatwoot・Mautic の API**: ALB の機械向けのルール（`edge.yaml` の 201・202。製品側のトークンと WAF のレート制限で守る）を、公開ホスト（`ChatHost`・`MktHost`）経由で呼ぶ。VPC の内部経路は無い（Service Connect は廃止した）。
- **Strapi（`cms.`）と n8n（`n8n.`）は ALB にホストもルールも持たない。** DNS のレコードも、ACM の証明書の名前も無い。

### デプロイの順序と依存

```
global（us-east-1）→ 本番（親）→ global（2 回目。DistributionArn を入れる）
親の中: network → ecr / observability / runlog-archive / secrets → data → cluster → edge → cdn / ses / ops-tasks / wireguard / services / alarms / iam
```

### 名前の約束

- スタックの Outputs とパラメータはパスカルケース。一覧はカンマ区切りの String（`PrivateSubnetIds`）。サービス固有の名前は `<Svc><Item>`。
- Secret の名前は `comegin/<env>/<サービス>/<変数名>`。1 つの Secret に値を 1 つだけ入れる（平文）。ECS の `secrets` には「名前」を書く。`<prefix>` は親が子に渡す（`SecretNamePrefix`）。
- ECS のサービス名は `comegin-<env>-<svc>`、タスク定義のファミリーも同じ。固定名なので、アラームは名前だけで対象を指せる。
- データを持つリソース（RDS・EFS・S3・Secrets・ElastiCache・ECR・SNS）は `DeletionPolicy: Retain` と `UpdateReplacePolicy: Retain`。

## 2. 前提

- AWS CLI、SAM CLI（1.154 以上）、Docker（イメージのビルドとミラー用）。AWS の認証は環境（SSO・プロファイル）に任せ、`samconfig.toml` にキーを書かない。
- **デプロイは運用者が実行する。** エージェントに ECS・RDS・CloudFormation の変更権限を渡さない（TA-06 の 8 節）。
- AWS アカウントは単一（`798560359429`）。**AWS Free Tier の期間内のアカウントは、CloudFront のフラットレートプランを購読できない**（公式の制約。アカウントは 2026-09-16 作成。初回で確かめる）。
- **Lambda の同時実行数の上限**: このアカウントの `ConcurrentExecutions` は新しいアカウントの初期値の **10** だったが、2026-10-26 に Service Quotas（「AWS Lambda → Concurrent executions」`L-B99A9384`）で 1,000 を申請し、**2026-10-27 に `aws lambda get-account-settings` で 1,000 を確認した**。Lambda は予約していない枠を常に 100 残すことを求めるので、上限が 123 未満のアカウントでは、予約同時実行数を付けた関数（consent-api 10・admin-auth 5・admin-auth-ops 1・faq-bot 5・ses-feedback 2。計 23）の作成が失敗する。別のアカウントに出すときは先に確かめる。待てない場合だけ、親のパラメータ `ConsentApiReservedConcurrency`・`AdminAuthReservedConcurrency`・`AdminAuthOpsReservedConcurrency`・`FaqBotReservedConcurrency` を 0（予約を付けない）にできる（そのあいだは、関数 URL への大量の要求〈faq-bot〉がアカウント全体の枠を使い切り、同意の受け口とログインまで止まりうる。運用の Lambda を同時に 2 回呼ばない）。**ses-feedback の予約（2）は固定で、パラメータが無く外せない**（4.9.9）。上限が 102 未満のアカウント（新しいアカウントの初期値の 10 を含む）では、ほかを 0 にしても ses-feedback の作成が失敗し、親のスタックのデプロイが失敗するので、先に上限を引き上げる。
- `RunLogAdminPrincipalArns` に、**デプロイに使う主体（IAM ユーザー `comegin-iam`、または CloudFormation のサービスロール）の ARN** を入れること。入れないと、E-15 の写しのバケットポリシーが自分自身の更新を拒否して詰む。
- **`capabilities` は `CAPABILITY_NAMED_IAM CAPABILITY_AUTO_EXPAND`**（`samconfig.toml.example` のとおり）。IAM ロールとユーザーに固定の名前（`comegin-<env>-...`）を付けているため、`CAPABILITY_IAM` だけでは拒否される。
- `cp samconfig.toml.example samconfig.toml` して値を入れる。`samconfig.toml` は `cloud/.gitignore` で除外している。

### 重要: パラメータは `samconfig.toml` にすべて書く

**既存のスタックでは、`samconfig.toml` に書かなかったパラメータは前の値のまま残る**（SAM CLI が、`parameter_overrides` に無いパラメータを `UsePreviousValue: true` で渡す。4.2.0 の出典）。既定値に戻るのではない。
そのため、手で（コンソールや別の端末から）変えた値が `samconfig.toml` に無いと、どの値で動いているかを `samconfig.toml` から読めなくなり、別の端末から作り直したときに食い違う。**既定値に戻すには、既定値を `samconfig.toml` に明示して書く**（消しただけでは前の値が残る）。
**既定値と違う値（`DesiredCount`・イメージのタグ・`GoogleClientId` など）は、すべて `samconfig.toml` の `parameter_overrides` に書き、それを正本にする。**
`aws ecs update-service --desired-count` で台数を直接変えない（CloudFormation の値とずれ、次のデプロイで上書きされる）。
**テンプレートの既定値を変えただけでは、既存のスタックには届かない**（上の `UsePreviousValue` のため）。2026-11-25 に `NightlyStopSchedule` の既定値を 22 時から 0 時に変えてデプロイしたが、`samconfig.toml` に書いていなかったので 22 時のまま残り、その夜 22 時に 4 つとも止まった。既定値を変えたパラメータは `samconfig.toml` にも書く。
**空白を含む値（cron 式など）は、値全体を `\"` で囲む**（例: `"NightlyStopSchedule=\"cron(0 0 * * ? *)\"",`）。SAM CLI は引用符の無い値を空白で切り（`cron(0` になる）、囲んだ引用符は外して渡す（SAM CLI 1.154.0 の `samcli/cli/types.py` の `CfnParameterOverridesType`）。2026-11-25 に囲まずに書いて、デプロイが「Invalid schedule expression」で失敗して戻された。`node cloud/deploy.mjs` は、囲んでいない値があると `sam` を呼ぶ前に名前だけを出して止まる。

## 3. 費用

### 3.1 見積もり（2026-10-26）

**月 約 $359（税抜き。消費税 10% 込みで約 $395、年 約 $4,740）**（2026-10-27 に PostgreSQL も Aurora Serverless v2 にした後。MySQL の Serverless v2 と Fargate の夜間の停止は 2026-10-26。**2026-11-04 に夜間の停止の再開を 8 時から 3 時 45 分に早めて、月 $16 前後増えた。2026-11-12 に Chatwoot〈chatwoot-web・chatwoot-worker〉を夜間の停止から外して、さらに月 $16 前後増えた。2026-11-25 に mautic-web・mautic-cron・chatwoot-web・chatwoot-worker の 4 つとも 0 時〜7 時 50 分に止めて、月 $39 前後下がった**〈4.11 の「夜間の停止」〉）。単価は AWS の Pricing API の東京リージョン（`ap-northeast-1`）の値（2026-10-26 に取得）、数量はこのテンプレートの既定値、使用量は立ち上げ期の想定（下の表の「前提」）。月 730 時間で換算。

| 区分 | 項目 | 月額（USD） | 前提・単価 |
|---|---|---:|---|
| 計算 | ECS Fargate mautic-web（1 vCPU・2 GB、x86、毎日 0 時〜7 時 50 分は 0 台） | 30.30 | vCPU $0.05056/時・GB $0.00553/時。1 日 16 時間 10 分（常時なら $44.98） |
| 計算 | ECS Fargate chatwoot-web・chatwoot-worker（計 1.5 vCPU・3 GB、x86、毎日 0 時〜7 時 50 分は 0 台。2026-11-12〜11-24 は常時） | 45.45 | 同上。1 日 16 時間 10 分（常時なら $67.47） |
| 計算 | ECS Fargate mautic-cron（0.5 vCPU・1 GB、x86、毎日 0 時〜7 時 50 分は 0 台） | 15.15 | 同上。1 日 16 時間 10 分（常時なら $22.49。2026-11-24 までは 22 時〜翌 3 時 45 分に止めて $17.10） |
| 計算 | EC2 t4g.nano（WireGuard）＋EBS gp3 8 GB | 4.71 | $0.0054/時・$0.096/GB 月 |
| 計算 | Lambda（5 関数。arm64） | 0 | 常時無料枠（月 100 万リクエスト・40 万 GB 秒）に収まる想定 |
| DB | Aurora PostgreSQL Serverless v2（Chatwoot・admin-auth・Strapi・n8n が共有。最小 0.5 ACU・最大 2 ACU） | 54.75 | $0.15/ACU 時。最小のまま動く想定（上限は 2 ACU で月 $219） |
| DB | Aurora MySQL Serverless v2（Mautic。最小 0.5 ACU・最大 2 ACU） | 54.75 | $0.15/ACU 時。最小のまま動く想定（山で伸びると増える。上限は 2 ACU で月 $219） |
| DB | Aurora ストレージ（各 10 GB）と I/O（計 4,000 万回/月） | 12.00 | $0.12/GB 月・$0.24/100 万回 |
| DB | ElastiCache Valkey cache.t4g.micro × 1 | 14.60 | $0.02/時 |
| DB | EFS（2 GB・日次バックアップ）・S3（計 5 GB） | 2.02 | $0.36/GB 月・$0.025/GB 月 |
| ネットワーク | ALB（平均 0.5 LCU） | 20.66 | $0.0243/時・$0.008/LCU 時 |
| ネットワーク | NAT Gateway（処理 30 GB/月） | 47.12 | $0.062/時・$0.062/GB |
| ネットワーク | パブリック IPv4 × 4（NAT・WireGuard・ALB の 2 AZ） | 14.60 | $0.005/時 |
| ネットワーク | CloudFront・インターネットへの転送 | 0 | フラットレートの Free プラン。転送は月 100 GB の無料枠内の想定（超過は $0.114/GB） |
| ネットワーク | Route 53（ホストゾーン 1） | 0.50 | 作成済み |
| セキュリティ | WAF（ALB 用。Web ACL 1・ルール 8・100 万リクエスト） | 13.60 | $5/ACL・$1/ルール・$0.60/100 万（CloudFront 用はプランに含まれる） |
| セキュリティ | Secrets Manager（24 個） | 9.65 | $0.40/個（$9.60）＋API の呼び出し |
| 運用 | CloudWatch（アラーム 30〈課金はアラームの中のメトリクスの数で 37〉・Container Insights 標準 約 60 メトリクス・ログ 6 GB） | 18.66 | $0.10/アラームのメトリクス・$0.30/メトリクス・$0.76/GB（無料枠を引いた） |
| 運用 | ECR（計 4 GB）・SES（3,000 通/月）・SNS・ACM | 0.70 | |
| | **合計** | **359.23** | |

- **固定費（時間課金）が 9 割**（2026-11-25 の夜間の停止の後。Fargate 25%・Aurora 34%・NAT と IPv4 17%・ALB 6%）。トラフィックが 10 倍になっても、合計は大きくは変わらない（ALB の LCU・WAF のリクエスト・転送が増える）。**Aurora の 2 つが平均 1 ACU で動くと月 約 $469**（それぞれ ＋$55）。
- **立ち上げ直後（サービスの DesiredCount が 0 のあいだ）は月 約 $268**（Fargate が無い）。
- **（2026-12-25。ADR-30）上の表に入っている ses-feedback（4.9.9）の分は Secret 2 個（月 $0.80）だけ。** アラーム 2 個（月 $0.20）は入っていない。SQS・Lambda・EventBridge はこの量なら無料枠の内の想定。
- **（2026-11-21。ADR-33）上の表に、音声 SEO BI の SFU（4.20）は入っていない。** `LivekitSfuEnabled=true` にしたときだけ増える。止めているあいだは EBS（ルートボリューム 8 GB）と Elastic IP（パブリック IPv4。月 $3.65 前後）だけ。起動しているあいだは EC2（既定の `t4g.small`）の時間課金と、メディアのインターネットへの転送が加わる。見積もりは未実施（5 節）。AWS の外では、OpenAI の GPT-Live（セッションの時間）と Responses（ビジョン）の従量課金が増える。
- **CloudFront のフラットレートのプランが使えない場合**（Free Tier の期間のアカウントは購読できない。4.3）、CloudFront 用の WAF の分（$5＋ルール 4＋リクエスト）で月 約 $9 増える。
- 含めていないもの: 消費税、AWS サポートのプラン、新規アカウントの Free Tier のクレジット（あれば最初の月々から差し引かれる）、オンプレ（Strapi・n8n・監視アプリ・OpenSEO）と外部 SaaS（Anthropic・PostHog・GA4・Cal.com・DataForSEO・Google Workspace）。
- **下げる余地**（いずれも未適用。判断は R1）: Fargate の Compute Savings Plans（Aurora Serverless v2 にはリザーブドインスタンスが効かない）、Fargate の ARM（Graviton。2 つの公式イメージは arm64 に対応。月 $27 前後下がる。2026-10-26 は x86 のままと決めた）、mautic-cron を 0.25 vCPU・0.5 GB に下げる（実測の後）。インターフェースの VPC エンドポイントで NAT を置き換えるのは、エンドポイント 1 つ × 2 AZ で月 $20 前後かかり、この規模では NAT より高い。

固定費がかかる要素: ALB、WAF（ALB 用。フラットレートプランの対象外）、Fargate（4 サービス〈mautic-web・mautic-cron・chatwoot-web・chatwoot-worker〉。タスクは各 1。自作のサービスは Lambda〈ADR-26〉）、Aurora（MySQL・PostgreSQL とも Serverless v2 で最小 0.5 ACU〈各 月 $55 前後〉＋ストレージと I/O）、ElastiCache（1 ノード）、NAT Gateway（1 つ）、EFS、
**EC2 t4g.nano（WireGuard。1 台）と Elastic IP（public IPv4 の課金）と EBS 8 GB（gp3）**、
Secrets Manager（22 個 + RDS が管理するマスターの 2 個 = 24 個。1 個あたり月 $0.40 前後）、CloudWatch（アラーム 32 個〈`alarms.yaml` の 28 個と `observability.yaml` のハートビートの 2 個と `services/ses-feedback.yaml` の 2 個〉、ログ、メトリクス）。

**ADR-21 による増減（概算。単価は見積もりで確かめる）**: Fargate のサービスが 2 つ減る（Strapi と n8n が各 1 vCPU・2 GB。東京の公表単価からの概算で、1 つあたり月 $45 前後。n8n は runners のサイドカー分も減る）。
EC2 t4g.nano（月 $4 前後）、Elastic IP（public IPv4 は 1 つ月 $3.65）、EBS 8 GB（月 $1 未満）が増える。Secrets Manager が 9 個減る（月 $3.6 前後）。アラームは 4 つ減って 2 つ増える（さらに n8n のハートビートのアラームが 1 つ増える）。
**ADR-25 による増減**: Fargate のサービスが 1 つ減る（Umami。0.5 vCPU・1 GB）。Secret が 3 個減る（`umami/DB_PASSWORD`・`APP_SECRET`・`DATABASE_URL`）。アラームが 2 つ減る。ECR が 1 本、ALB のリスナールールが 3 つ、ターゲットグループが 1 つ、Route 53 のレコードが 1 つ減る。
オンプレから RDS への通信は WireGuard の EC2 を通り、NAT Gateway は通らない。RDS の応答と Webhook（AWS からインターネットへ出る分）は、インターネットへのデータ転送料の対象（Strapi の記事とワークフローの規模なら小さい見込みだが、見積もりに入れる）。

**このリポジトリの設計で増える費用（見積もりに入れること）**

- **Container Insights**（`cluster.yaml`）: ECS のタスク数のアラームに必要。メトリクスとログの分が増える。
- **WAF のログ**（`edge.yaml`。CloudWatch Logs）: Count のルールの誤検知を確かめるために出す。ブロックと Count だけを残す。
- **Secrets Manager**: 1 値 1 Secret にしたため、設計書の「約 18 個」より多い（Chatwoot 4 個など。CloudFormation の `GenerateSecretString` は 1 つの Secret に生成値を 1 つしか作れない）。
- **RDS のログ**（エラー・スロークエリ・PostgreSQL ログ）: ロググループを作って 30 日で消す。
- CloudFront は Free プラン（$0）の想定。WAF は CloudFront 用がプランに含まれ、ALB 用は別に課金される。

## 4. デプロイ手順

以降のコマンドの `<...>` は置き換える。値はスタックの出力から読む（`aws cloudformation describe-stacks --stack-name comegin-prod --query 'Stacks[0].Outputs'`）。

### 4.1 global（us-east-1）: ACM 証明書と CloudFront 用 WAF

```bash
node cloud/deploy.mjs --config-env global     # リポジトリのルートから（どこからでもよい）。sam deploy --config-env global の包み
aws cloudformation describe-stacks --region us-east-1 --stack-name comegin-global-prod --query 'Stacks[0].Outputs'
```

出力の `CertificateArn` と `WebAclArn` を、`samconfig.toml` の本番のパラメータ `CloudFrontCertificateArn` と `CloudFrontWebAclArn` に書く（必須。既定なし）。
ACM の証明書は DNS 検証。Route 53 に検証用のレコードが自動で作られ、検証が通るまで数分待つ。

**デプロイは生の `sam deploy` ではなく `node cloud/deploy.mjs --config-env global` で行う。** global のスタックにも、親と同じパラメータ `DeployedCommit`（デプロイしたときの git のコミット。既定 `unrecorded`）がある。記録の意味と仕組みは 4.2 のとおり。global の記録は SSM パラメータ `/comegin/<env>/global-deployed-commit` にも入る（変更セットに必ず 1 件出るようにするためで、読むのはスタックの `Parameters`）。global のテンプレート（`cloud/global`）を変えたコミットが `origin/main` に入ったのに、記録のコミットがそれより前だと、設定の状況の項目 `cloud.global-commit` が「更新が必要」になる。直すのは同じコマンド。
global の 2 回目（`DistributionArn` を足してのデプロイ。4.3）も同じコマンドで行う。

### 4.2 本番スタック（ap-northeast-1）

```bash
node cloud/deploy.mjs     # リポジトリのルートから（どこからでもよい）。sam build → sam deploy を順に行う。初回は RDS・ElastiCache・ACM の検証で 30 分前後かかる
```

**デプロイは生の `sam build`・`sam deploy` ではなく、必ず `node cloud/deploy.mjs` で行う。** 中で行うこと:

1. 関係するパス（`cloud/` と、Lambda の 4 パッケージ `backend/faq-bot`・`backend/consent-api`・`backend/admin-auth`・`backend/ses-feedback`）に未コミットの変更があれば止まる（HEAD のコミットの名前で記録するため。記録が実態と食い違わないようにする）。
2. `sam build`（必須。2026-10-11 から。faq-bot・consent-api・admin-auth・ses-feedback の Lambda を各 Makefile〈pnpm と esbuild〉でまとめる。開発機に pnpm 11 が要る）。
3. `sam deploy`（`confirm_changeset = true` のまま。変更セットを人が確かめて答える）。`samconfig.toml` の `[default.deploy.parameters]` の `parameter_overrides` を読み、`DeployedCommit=<HEAD の 40 桁>` を足して、コマンドラインの `--parameter-overrides` で全部を渡す（コマンドラインの `parameter_overrides` が設定ファイルのものを置き換える前提。合わさる場合も同じ値を渡すだけなので結果は同じ）。**パラメータの値は画面に出さない**（個数と短い SHA だけ）。**`samconfig.toml` から読めたパラメータが 0 個なら、`sam` を呼ばずに止まる**（表 `[default.deploy.parameters]`〈global は `[global.deploy.parameters]`〉が無い・`parameter_overrides` のキーが無い・ドット区切りのキー〈`deploy.parameters.parameter_overrides = …`〉で書いてある、のどれか。このまま進むと `DeployedCommit` だけを渡し、ほかのパラメータは前の値のまま残って、`samconfig.toml` の変更が黙って反映されない）。

**`sam build` を飛ばすと、faq-bot（4.17）・consent-api（4.18）・admin-auth（4.19）・ses-feedback（4.9.9）の `CodeUri`（TypeScript のソースと開発用の依存）がそのまま zip になり、`index.handler` が無いまま作られる。** 親のテンプレートは 4 つのスタックを無条件で作るため、使わない場合でも build は省けない（faq-bot は受信箱にボットを接続しない限り、訪問者には影響しない。consent-api と admin-auth は ALB から呼ばれるので、build を飛ばすと同意の受け口とログインが 502 になる。ses-feedback はバウンスと苦情を Mautic に返せない）。スクリプトが `sam build` を必ず先に実行するので、通常は意識しなくてよい。

作られるもの: ネットワーク、**WireGuard の EC2（Elastic IP つき）と、private サブネットの経路**、ECR、SNS、データストア、Secrets、ALB と WAF、CloudFront、SES のドメイン ID、アラーム、デプロイの記録の SSM パラメータ `/comegin/<env>/deployed-commit`（4.2.0）、
**IAM ユーザー 2 つ（オンプレの Strapi・n8n 用。アクセスキーは無い）**、ECS のサービス（**すべて DesiredCount 0**）。
サービスは 0 台のまま作られ、イメージがまだ無くても問題ない（タスク定義はイメージの存在を検査しない）。
WireGuard の EC2 は、デプロイの直後から起動する（オンプレの公開鍵が空のあいだは、ピアを持たず、トンネルは張れない）。次の 4.2.1 で鍵を受け渡す。

#### 4.2.0 デプロイの記録（`DeployedCommit`）と、デプロイ忘れの検知

親のスタックと global のスタックは、パラメータ `DeployedCommit`（文字列。既定 `unrecorded` = 記録なし。形は `^(unrecorded|[0-9a-f]{40})$`。NoEcho ではない）を持つ。`node cloud/deploy.mjs` が、デプロイしたときの HEAD の 40 桁のコミットをここに入れる。SSM パラメータ `/comegin/<env>/deployed-commit`（global は `/comegin/<env>/global-deployed-commit`。`String`）が同じ値を持つ。**パラメータだけを変えると、リソースに変更が無いとき変更セットが空になって記録が残らない**ので、値を小さなリソース（この SSM パラメータ）に渡し、記録が変わるたびに変更セットへ必ず 1 件出るようにしてある（リソースに変更が無くても、デプロイし直せば記録は新しくなる）。

監視アプリの「設定の状況」（と `node setup/setup.mjs --target prod --phase deploy --check`）は、`cloudformation:DescribeStacks` の `Parameters` の `DeployedCommit` を読み（SSM は読まない。権限を足さない）、そのコミットから `origin/main` までに、関係するパスを変えたコミットがあるかを調べる。`*.md`・テスト（`*.test.*`・`tests/`・`integration/`・`e2e/`）だけの変更は数えない。結果は 4 つの項目（止める判定には混ぜない。段階 `deploy` の `ok` は変わらない）:

| 項目（key） | 比べるパス | 「更新が必要」のとき |
|---|---|---|
| `cloud.global-commit` | `cloud/global` | `node cloud/deploy.mjs --config-env global` |
| `cloud.stack-commit` | `cloud/template.yaml`・`cloud/stacks` | `node cloud/deploy.mjs` |
| `cloud.lambda-code` | `backend/faq-bot`・`backend/consent-api`・`backend/admin-auth`・`backend/ses-feedback` の `src`・`package.json`・`pnpm-lock.yaml`・`pnpm-workspace.yaml`・`Makefile`・`tsconfig.json`（`sam build` の入力。faq-bot が実行時に読む Astro の `faq.json` は含めない） | `node cloud/deploy.mjs`（`cloud.stack-commit` と同じコマンドで直る。何が古いかを分けて示す） |
| `cloud.stack-params` | `samconfig.toml`（作業ツリーの追跡しないファイル）の `parameter_overrides` と、スタックの `Parameters` の値の食い違い。**名前だけ**を出し、値は出さない。NoEcho（値が `****`）と `DeployedCommit` は比べない | タグなどを書き換えたのにデプロイしていない。`node cloud/deploy.mjs`（global は `--config-env global`） |

- **記録が無い**（`unrecorded`、または 40 桁の16進でない値）: 「更新が必要」。この仕組みより前のデプロイで、記録がまだ一度も入っていない。直すのは記録付きのデプロイ。確かめられない（`?`）のではなく、人の作業が残っている状態として扱う。
- **`cloud.stack-params` が比べるのは、`samconfig.toml` に書いたキーだけ。** 書いていないパラメータは、既存のスタックでは前の値のまま残る（下の出典）ので、手で変えた値が `samconfig.toml` に無くても食い違いとしては出ない。既定値に戻したいパラメータは、既定値を `samconfig.toml` に明示して書く（2 節の「重要」）。
- **生の `sam deploy` でデプロイすると、記録は前のまま残る**（既定の `unrecorded` に戻るのではない）。SAM CLI は、`parameter_overrides` に無いテンプレートのパラメータを `UsePreviousValue: true`（既存のスタックでは前の値を使う）で渡すため。そのため `DeployedCommit` を渡さない生のデプロイをしても、古い記録のコミットが残り、その後の変更が「更新が必要」として出続ける（`node cloud/deploy.mjs` でデプロイし直すと消える）。出典: SAM CLI のソース `samcli/commands/deploy/deploy_context.py` の `merge_parameters`（`key in parameter_overrides` なら `ParameterValue`、そうでなければ `UsePreviousValue = True`）と、`samcli/lib/deploy/deployer.py` の `create_changeset`（`UsePreviousValue` を外すのは、新しく作るスタックと、既存のテンプレートに無いパラメータだけ）（https://github.com/aws/aws-sam-cli。2026-11-11 に確かめた）。
- **失敗して戻されたスタック**（`ROLLBACK_COMPLETE`）の記録は信用しない。試みたときの `DeployedCommit` が `Parameters` に残るが、動いているものは無い。`cloud.stack-commit`・`cloud.lambda-code`・`cloud.global-commit` は「更新が必要」（消して作り直す）になる。更新中や `*_FAILED` などのときは「確かめられない」。記録を信用するのは `CREATE_COMPLETE`・`UPDATE_COMPLETE`・`UPDATE_ROLLBACK_COMPLETE`・`IMPORT_COMPLETE` だけ。
- **記録のコミットが `origin/main` の履歴に無い**（ブランチからデプロイした、`git fetch` していない）: 「警告」。マージ前のブランチからデプロイした後にマージすれば、履歴に入って比べられる。それでも出るなら、main のチェックアウトで記録付きでデプロイし直すと消える。
- git が使えない・`origin/main` が読めないときは、その項目だけ「確かめられない」。`origin/main` を新しくするのは監視アプリ（1 時間ごと）か、人が直接確かめるときの `git fetch`。
- **導入の直後**（この仕組みを入れた直後）は、スタックの記録が無いので 3 つの項目がまとめて「記録が無い」と出る。`node cloud/deploy.mjs --config-env global` と `node cloud/deploy.mjs` を 1 回ずつ実行して、記録付きでデプロイし直すと消える（テンプレートに `DeployedCommit` と SSM パラメータを足した変更の最初のデプロイで、変更セットに SSM パラメータの作成が出る）。

#### 4.2.1 WireGuard（オンプレとの接続）: 鍵の受け渡しとオンプレ側の設定

鍵は、EC2 の秘密鍵が EC2 の外に出ない形で受け渡す。**秘密鍵を CloudFormation・SSM・Secrets Manager・チャットに載せない。** 渡すのは公開鍵だけ（秘密鍵ではないので、CloudFormation のパラメータと SSM のパラメータに載せてよい）。
下の手順は、2026-10-28 に本番でトンネルが通った順番。オンプレ側の詳細は `onprem/wireguard/README.md`。

```
オンプレ（10.99.0.2）                                 AWS（VPC 10.20.0.0/16）
 ├ 秘密鍵: ~/.config/comegin/wireguard/private.key     ├ WireGuard の EC2（wg0 = 10.99.0.1 / Elastic IP = 出力 WireguardPublicIp）
 │   （このマシンから出さない）                         │   秘密鍵: /etc/wireguard/server.key（EC2 から出さない）
 └ wg0 ──── UDP 51820（オンプレから外向きに接続）───▶   ├ オンプレ → RDS の 5432 だけを通す
          ◀─── Webhook（10.99.0.2:5680 だけ）────────   └ Mautic・Chatwoot → n8n の Webhook だけを通す
```

| 値 | 作る場所 | 渡し方 |
|---|---|---|
| EC2 の公開鍵 | EC2 の中（user-data が初回の起動で作る） | EC2 が SSM の `/comegin/<env>/wireguard/server-public-key` に書く → オンプレが読む |
| オンプレの公開鍵 | オンプレ（`onprem/wireguard/dev/gen-keys.sh`） | SSM の `/comegin/<env>/wireguard/onprem-public-key` と `samconfig.toml` の `OnpremWireguardPublicKey` → EC2 が 2 分ごとに読んでピアにする（`wg-peer-sync.timer`） |
| Elastic IP | CloudFormation | スタックの出力 `WireguardPublicIp` → オンプレの `Endpoint`（ポートは `WireguardPort`。既定 51820） |

| アドレス | 中身 |
|---|---|
| `10.99.0.0/24`（`OnpremWireguardCidr`） | トンネルの中だけで使うアドレス帯。VPC（`VpcCidr`。既定 `10.20.0.0/16`）の外で、重ならない値として決めた（AWS が割り当てたものではない） |
| `10.99.0.1`（`WireguardServerAddress`） | EC2 の `wg0`（仮想の NIC）。EC2 の本物の NIC（ENI）は VPC のアドレス（`10.20.0.x`）と Elastic IP を持ち、それとは別 |
| `10.99.0.2`（`OnpremPeerAddress`） | オンプレの `wg0`。Mautic・Chatwoot の Webhook の宛先（`10.99.0.2:5680`） |

以下のコマンドは、次の関数を定義してから使う（スタックの出力を読む）:

```bash
OUT() { aws cloudformation describe-stacks --region ap-northeast-1 --stack-name comegin-prod --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
```

**1. EC2 の公開鍵と Elastic IP を取り出す**（初回のデプロイのあと数分。`OnpremWireguardPublicKey` は空のままでよい）

```bash
aws ssm get-parameter --region ap-northeast-1 --name "$(OUT WireguardServerPublicKeyParameterName)" --query Parameter.Value --output text
OUT WireguardPublicIp
```

- 公開鍵が `ParameterNotFound` のままなら、EC2 の user-data が途中で止まっている（下の「つまずいたとき」）。

**2. オンプレで鍵を作る**（前提: `sudo apt install wireguard-tools`）

```bash
cd onprem/wireguard && ./dev/gen-keys.sh
```

- 秘密鍵は `~/.config/comegin/wireguard/private.key`（600）に置かれ、画面には公開鍵だけが出る。何度実行しても、既にある鍵は作り直さない。
- オンプレの LAN が `10.99.0.0/24` や `10.20.0.0/16` と重なっていないことを、`ip -br addr` と `ip route` で確かめる（重なると経路が食い違う。重なるなら上の 3 つのパラメータと `onprem/wireguard/wg0.conf.example` をそろえて変える）。

**3. オンプレの公開鍵を AWS に渡す**（**SSM と `samconfig.toml` の両方に入れる**）

```bash
# すぐ効く。EC2 は 2 分ごとにこの値を読み直して、ピアを足す
aws ssm put-parameter --region ap-northeast-1 --name "$(OUT OnpremPublicKeyParameterName)" \
  --type String --overwrite --value '<手順 2 で表示された公開鍵>'
```

同じ値を `cloud/samconfig.toml` の `parameter_overrides` に書く。あわせて AMI も固定する（次の `sam deploy` で反映。デプロイは急がなくてよい）:

```
"OnpremWireguardPublicKey=<手順 2 で表示された公開鍵>",
"WireguardFixedAmiId=<下のコマンドの値>",
```

```bash
aws ec2 describe-instances --region ap-northeast-1 --instance-ids "$(OUT WireguardInstanceId)" --query 'Reservations[0].Instances[0].ImageId' --output text
```

- **SSM だけに入れると、CloudFormation の管理値（`UNSET`）とずれ、次の `sam deploy` で `UNSET` に戻ってトンネルが切れる。** `samconfig.toml` だけだと、反映が次のデプロイまで待ちになる。
- **渡すのを忘れると、EC2 はオンプレを知らないので、要求を黙って捨てる**（オンプレの `wg show` に `latest handshake` が出ず、`0 B received` のまま。2026-10-28 の初回で起きた）。
- **AMI の固定は初回のデプロイのあとに必ず行う。** 既定は SSM の「最新」の AMI で、新しい AMI が出たあとのデプロイでインスタンスが置き換わると、**EC2 の秘密鍵が失われ、公開鍵が変わる**（オンプレの設定の作り直しが要る）。空でなければ SSM の「最新」より優先される。
- このデプロイに `UserData` の変更（2026-10-27 のスワップの追加など）も入っていると、EC2 は 1 回停止・起動する（置き換えはしない）。鍵とスワップはディスクに残るので、トンネルは数十秒で戻る。

**4. オンプレの設定を作って置く**

```bash
./dev/render-conf.sh --endpoint <手順 1 の Elastic IP> --server-public-key <手順 1 の EC2 の公開鍵>
sudo install -m 600 -o root -g root ~/.config/comegin/wireguard/wg0.conf /etc/wireguard/wg0.conf
```

- `render-conf.sh` は雛形 `onprem/wireguard/wg0.conf.example` に値を入れる。秘密鍵はファイルから直接読み、コマンドラインにも画面にも出さない。作られる設定の形:

```ini
[Interface]
Address = 10.99.0.2/32
PrivateKey = <オンプレの秘密鍵>
MTU = 1380
[Peer]
PublicKey = <EC2 の公開鍵>
Endpoint = <WireguardPublicIp>:51820
AllowedIPs = 10.20.0.0/16, 10.99.0.1/32
PersistentKeepalive = 25
```

- `AllowedIPs` は VPC の CIDR（`VpcCidr`。RDS への経路）と EC2 のアドレス（`10.99.0.1/32`）。**`PersistentKeepalive` が要る**（EC2 から先にオンプレへ送れない。オンプレの送信元ポートは NAT で変わる）。`ListenPort` は書かない（オンプレから外向きに接続する。`wg show` の `listening port` が毎回変わるのは正常）。
- **`MTU = 1380` は EC2 側と同じ値**（自動に任せると EC2 側が 8921 になり、PPPoE〈1454〉や DS-Lite・MAP-E〈1460〉の回線で外側の UDP が分割される）。
- EC2 側のピアの `AllowedIPs` は `10.99.0.2/32`（`OnpremPeerAddress`）だけ。EC2 は、オンプレからの通信も VPC からの通信も masquerade するので、オンプレに VPC のタスクの IP への経路は要らない（オンプレから見た Webhook の送信元は常に `10.99.0.1`）。

**5. 起動する**

```bash
sudo systemctl enable --now wg-quick@wg0
```

- 再起動後も自動で上がる。Strapi・n8n より先に上がる必要がある（`onprem/README.md` の「起動の順番」）。

**6. 疎通を確かめる**（手順 3 から数分以内）

| 場所 | コマンド | 合格の目安 |
|---|---|---|
| オンプレ | `sudo wg show wg0` | `latest handshake` が 2 分以内に出ていて、`transfer` の `received` が 0 B でない |
| オンプレ | `ping -c 3 10.99.0.1` | EC2 まで届く |
| オンプレ | `psql "host=<PostgresEndpoint> dbname=strapi user=strapi sslmode=verify-full sslrootcert=<RDS の CA 束>"` | RDS に繋がる（TLS の検証は 4.7 と同じ CA 束。接続先は RDS のエンドポイント名のまま。名前は VPC の private IP に解決される） |
| EC2（`aws ssm start-session --region ap-northeast-1 --target "$(OUT WireguardInstanceId)"`） | `sudo wg show` | ピアが 1 つ（オンプレの公開鍵）で、`latest handshake` がある |
| EC2 | `sudo nft list ruleset` | forward の既定が drop で、許可が、戻りの通信（`ct state established,related accept`）と新しい接続の 2 行の、計 3 行だけ |

**7. その後**

- Strapi・n8n を立ち上げる（WireGuard → Strapi → n8n の順。`onprem/README.md`）。設定スクリプトでは、段階 apps の `onprem` モジュールが手順 2〜6 と立ち上げを案内する。
- n8n の受け口が起動したら、各製品の管理画面で Webhook の送信先を設定する: Mautic は `http://10.99.0.2:5680/webhook/mautic-event`、Chatwoot は `http://10.99.0.2:5680/webhook/chatwoot-event`。HTTP だが、WireGuard の内側を通る。署名の検証（`I-11` `I-12`）は引き続き n8n 側で必須。
  Mautic・Chatwoot のタスクは、宛先が VPC の外（`10.99.0.0/24`）なので、private サブネットの経路表（`PrivateRouteToOnprem`）で EC2 に届く。届かないときは、SG（`WireguardSecurityGroup` の ingress が 4 つの SG から tcp 5680 か）、EC2 の送信元／宛先チェックが無効か、nftables のカウンターを順に見る。

**つまずいたとき**（上の 2 つは 2026-10-27〜28 の初回で起きた）:

| 症状 | 原因 | 対処 |
|---|---|---|
| 手順 1 の EC2 の公開鍵が `ParameterNotFound` のまま | user-data が途中で止まっている。初回は t4g.nano（512 MiB）で `dnf install` がメモリ不足で強制終了され（`Out of memory: Killed process ... (dnf)`）、鍵の生成から先が一つも実行されなかった | 下の「user-data が止まったとき」 |
| オンプレの `wg show` に `latest handshake` が無く、`0 B received`（`ping 10.99.0.1` は 100% loss） | **オンプレの公開鍵が EC2 に渡っていない**（SSM の `onprem-public-key` が `UNSET`）。WireGuard は知らない相手の要求を黙って捨てるので、オンプレからは「送っているのに返事が無い」としか見えない | 手順 3 を行う。`aws ssm get-parameter --region ap-northeast-1 --name "$(OUT OnpremPublicKeyParameterName)" --query Parameter.Value --output text` が、オンプレの `wg show` の `interface:` の `public key` と同じか確かめる |
| 上と同じ症状で、鍵は合っている | EC2 の公開鍵か Endpoint の取り違え／UDP 51820 の外向きを、オンプレの回線・ルーター・仮想マシンの NAT が止めている | オンプレの `[Peer] PublicKey` が手順 1 の値と同じか、`Endpoint` が手順 1 の Elastic IP か。EC2 の SG（`WireguardSecurityGroup`）は UDP 51820 を `WireguardIngressCidr`（既定 `0.0.0.0/0`）から受ける |
| handshake はあるが RDS に届かない | RDS の SG が WireGuard の EC2 からの 5432 を許していない／DB 名の違い（DB ユーザーの権限は `strapi` `n8n` だけ） | `network.yaml` の SG。EC2 で `sudo nft list ruleset` のカウンター |
| `/var/log/wireguard-setup.log` の最後が `FAILED to publish` | EC2 が公開鍵を SSM に書けなかった | インスタンスのロールと、public サブネットのインターネットへの経路を確かめ、下の手順で user-data を実行し直す |

**user-data が止まったとき**: SSM で入らなくても、`aws ec2 get-console-output --region ap-northeast-1 --instance-id "$(OUT WireguardInstanceId)" --latest --output text | grep -E 'part-001|Killed|FAILED'` で起動時の出力が読める（読み取りだけ）。テンプレートは、dnf の前に 1 GiB のスワップファイル（`/swapfile`）を作るように直してある。**user-data は初回の起動でしか流れない**（テンプレートの `UserData` の変更をデプロイすると EC2 は停止・起動するが、流れ直さない）ので、既に動いている EC2 は SSM で入って直す:

```bash
aws ssm start-session --region ap-northeast-1 --target "$(OUT WireguardInstanceId)"
# （EC2 の中。テンプレートの user-data の冒頭と同じことを手で行ってから、user-data をもう一度実行する。どれも何度実行しても同じ結果になる）
sudo bash -c 'if [ ! -f /swapfile ]; then dd if=/dev/zero of=/swapfile bs=1M count=1024 status=none; chmod 600 /swapfile; mkswap /swapfile; fi; swapon --show=NAME --noheadings | grep -qx /swapfile || swapon /swapfile; grep -q "^/swapfile " /etc/fstab || echo "/swapfile none swap defaults 0 0" >> /etc/fstab'
free -m                                                  # Swap の total が 1023 前後になる
sudo bash /var/lib/cloud/instance/scripts/part-001       # 最後に「wireguard setup: done」（数分かかる）
sudo wg show                                             # interface: wg0 と listening port: 51820（ピアは手順 3 まで無い）
```

**運用**:

- ENI は別のリソースで、EC2 に差している。**インスタンスの置き換え（AMI やインスタンスタイプの変更）は、新しい EC2 が同じ ENI を使おうとして「使用中」で失敗し、ロールバックする見込み**（未検証）。意図せず鍵が入れ替わることを防ぐ副作用でもある。意図して置き換えるときは、古い EC2 を手で終了（`aws ec2 terminate-instances`）してから `sam deploy` する。ENI・Elastic IP・経路は引き継がれるので、オンプレの `Endpoint` は変わらない。**新しい EC2 の公開鍵（手順 1）でオンプレの設定を作り直し（`./dev/render-conf.sh ... --force`）、`sudo systemctl restart wg-quick@wg0` する。**
- **ロールは Session Manager の最小権限だけ**（2026-11-23。`AmazonSSMManagedInstanceCore` を外した。TA-06 の 11 節）。`aws ssm start-session` と RDS へのポートフォワードは使えるが、Run Command（`aws ssm send-command`）・State Manager・Patch Manager は使えない（使わない）。**この変更を含む最初のデプロイのあとに、`aws ssm start-session --region ap-northeast-1 --target "$(OUT WireguardInstanceId)"` で入れることを確かめる**（入れないときは、Fleet Manager でインスタンスが `Online` か〈SSM Agent が `ssm:UpdateInstanceInformation` を呼べているか〉を見る。トンネルそのものはロールに関係なく動き続ける）。
- OS の更新: SSM Session Manager で入り、`sudo dnf upgrade --security -y`（スワップがあるので t4g.nano でも足りる）。カーネルが更新されたときは再起動（ENI・Elastic IP・秘密鍵・nftables・systemd のユニットは変わらない。短く止まる）。止まっている間は、オンプレの Strapi・n8n が RDS に届かず、Webhook が欠落する（TA-05 の縮退運転）。
- 停止（ステータスチェックの失敗）は ops トピックに通知される。システム側の障害は自動復旧する（`WireguardSystemRecoverAlarm`）。トンネルそのもの（`latest handshake` の途絶）の監視は作っていない（5 節）。

### 4.3 global の 2 回目: フラットレートプランの購読

本番スタックの出力 `DistributionArn` を、global の `DistributionArn` に入れて更新する。`samconfig.toml` の `[global.deploy.parameters]` の `parameter_overrides` に `"DistributionArn=<ARN>"` を足す。

```bash
node cloud/deploy.mjs --config-env global
```

- `PlanTier` の既定は FREE（即時に有効。$0）。有料のティアは `PENDING_APPROVAL` になり、`ApprovePaidSubscription` を呼ぶまで課金されない（CloudFormation は承認しない）。
- Free プランの WAF のルールは 5 つまで（このテンプレートは 4 つ）。
- **TODO(未検証)**: `AWS::PricingPlanManager::Subscription` を実機で作ったことがない。作れない（Free Tier のアカウントなど）場合は、購読を外して従量課金で運用する（CloudFront と WAF の費用が出る）。

### 4.4 通知先の購読（SNS）

トピックの作成と購読の設定は人間（R1）が行う。購読は自動では作らない。

```bash
OPS_TOPIC=<出力の OpsAlertTopicArn>
aws sns subscribe --region ap-northeast-1 --topic-arn "$OPS_TOPIC" --protocol email --notification-endpoint <通知先のメールアドレス>
# 確認メールの「Confirm subscription」の URL から Token を取り出し、次を実行する（メールのリンクは踏まない）
aws sns confirm-subscription --region ap-northeast-1 --topic-arn "$OPS_TOPIC" --token <Token> --authenticate-on-unsubscribe true
```

**`--authenticate-on-unsubscribe true` が要点。** SNS の通知メールには購読解除のリンクが付いており、転送を受けた人でも解除できてしまう。
これを防ぐのは、トピックポリシーではなく、購読の確認時にこのフラグを付けること（公式: Amazon SNS security best practices）。
**トピックポリシーで `sns:Unsubscribe` は制限できない**（SNS がトピックポリシーで受け付ける action に無く、書くと作成に失敗する。2026-10-27 の初回のデプロイで判明し、Deny を外した。公式: Valid Amazon SNS policy actions）。`comegin-lead-alert` も同じ手順で購読する。
TA-05 の「AWS コンソールで確認 URL を貼り付けて確認する」方法では、このフラグを付けられない。

購読の状態（`Confirmed` の数）の監視（TA-05 の項目 8）は作っていない。通知経路そのものが壊れた場合に SNS では知らせられないため、SNS 以外の手段が要る（未決定。5 節）。

### 4.5 IAM の管理ポリシーを付ける・オンプレの IAM ユーザーのキーを発行する

`iam.yaml` は、管理ポリシー 3 本（3 本目は設定の状況用。4.5.3）と、オンプレの Strapi・n8n 用の IAM ユーザー 2 つを作る。**アクセスキーは作らない**（キーを CloudFormation の出力や状態に残さないため）。管理ポリシーの付与先の主体も、人間が作る（手順は 4.5.1〜4.5.3。**作るまで、どのポリシーもどの主体にも付いていない**。2026-11-02 の監査で、2 本とも付与先が無く、配信の手順〈4.14〉の `comegin-prod-deploy` の主体と、監視アプリのハートビートの送り手が存在しなかった）。

| ポリシー（出力） | 付ける先 | 許すこと | 作り方 |
|---|---|---|---|
| `ControlPlanePolicyArn` | 監視アプリ（ローカル）の写し用の主体。**Claude Code の実行環境には渡さない** | E-15 の写しへの追記（`runs/`・`backups/`〈E-15 の SQLite のスナップショット〉・`audits/`〈観測 E-12 の写し〉の `s3:PutObject` だけ。2026-11-12 に後ろの 2 つを足した）、名前空間 `ComeGin/Onprem` への `cloudwatch:PutMetricData` だけ。削除・読み取り・設定変更・アラームの操作は不可 | 4.5.2（IAM ユーザー。常駐するプロセスが使うのでアクセスキー） |
| `DeployPolicyArn` | Astro の配信を承認して実行する人間の主体。**Claude Code の実行環境に置かない** | Astro バケットへの Put / Delete / List と、そのディストリビューションの `cloudfront:CreateInvalidation` だけ | 4.5.1（IAM Identity Center の許可セット。人が都度ログインするので長期のキーを作らない） |
| `StatusReaderPolicyArn` | 監視アプリの「設定の状況」（設定スクリプトの `--check` を 10 分ごとに子プロセスで実行）専用の主体。**監視アプリの主体（`ControlPlanePolicyArn`）とは別のユーザー**。Claude Code の実行環境には渡さない | `--check` が読む本番の設定の読み取りだけ（スタック・ECS・ECR・ログ・SES・SNS の購読・IAM のキーの一覧・アラーム。Secret は `DescribeSecret` まで）と、`comegin-ops-alert` への `sns:Publish` だけ。書き込み・Secret の値の読み取り・購読やアラームの変更は不可 | 4.5.3（IAM ユーザー。常駐するプロセスが使うのでアクセスキー） |

**どの主体も `RunLogAdminPrincipalArns`（4.2・E-15 のバケットの拒否を免除する主体）に入れない。** 入れると、監視アプリや配信の主体が写しを消せるようになる（2026-11-02 時点の値は `comegin-iam` だけで正しい）。

#### 4.5.1 配信用の主体（`DeployPolicyArn`）を作る（IAM Identity Center。1 回だけ）

このアカウント（`798560359429`）は組織の管理アカウントで、IAM Identity Center のインスタンスを `ap-northeast-1` に持つ（許可セットは `AdministratorAccess` だけ。2026-11-02 に確認）。配信用には、管理ポリシー `comegin-prod-deploy` **だけ**を参照する許可セットを足し、配信を行う人に割り当てる。**IAM ユーザーとアクセスキーは作らない**（配信は人が承認して都度行うので、ログインのたびに短い期限の資格情報が出る SSO で足りる。長期のキーを端末に置かない）。

**人が自分の端末で、管理者（`AdministratorAccess` の SSO、または `comegin-iam`）で実行する。Claude Code の実行環境では実行しない。**

```bash
export AWS_PROFILE=comegin-prod-admin    # 管理者のプロファイル（4.14 の表）
REGION=ap-northeast-1                    # Identity Center のリージョン
ACCOUNT=798560359429
INSTANCE=$(aws sso-admin list-instances --region "$REGION" --query 'Instances[0].InstanceArn' --output text)
STORE=$(aws sso-admin list-instances --region "$REGION" --query 'Instances[0].IdentityStoreId' --output text)
echo "INSTANCE=$INSTANCE STORE=$STORE"   # どちらも空でないこと

# 1. 許可セットを作る（セッションは 1 時間。配信は数分で終わる）
#    description は ASCII と Latin-1 の文字だけ（日本語は ValidationException になる。2026-11-02 に起きた）
PS=$(aws sso-admin create-permission-set --region "$REGION" --instance-arn "$INSTANCE" \
  --name ComeginProdDeploy --session-duration PT1H \
  --description 'Astro deploy only: S3 sync and CloudFront invalidation (managed policy comegin-prod-deploy)' \
  --query 'PermissionSet.PermissionSetArn' --output text)
echo "PS=$PS"   # arn:aws:sso:::permissionSet/... であること。空なら次へ進まない

# 2. 管理ポリシー comegin-prod-deploy を参照させる（カスタマー管理ポリシーの参照。名前とパスがアカウントの実物と一致すること）
aws sso-admin attach-customer-managed-policy-reference-to-permission-set --region "$REGION" \
  --instance-arn "$INSTANCE" --permission-set-arn "$PS" \
  --customer-managed-policy-reference Name=comegin-prod-deploy,Path=/

# 3. 配信を行う人（Identity Center のユーザー）に、このアカウントで割り当てる
USER_ID=$(aws identitystore get-user-id --region "$REGION" --identity-store-id "$STORE" \
  --alternate-identifier '{"UniqueAttribute":{"AttributePath":"userName","AttributeValue":"<Identity Center のユーザー名>"}}' \
  --query UserId --output text)
aws sso-admin create-account-assignment --region "$REGION" --instance-arn "$INSTANCE" \
  --target-id "$ACCOUNT" --target-type AWS_ACCOUNT \
  --permission-set-arn "$PS" --principal-type USER --principal-id "$USER_ID"
#  → 返る RequestId の状態を describe-account-assignment-creation-status で見て、SUCCEEDED になれば済み

# 4. 付いたことを確かめる（ポリシーの付与先に AWSReservedSSO_ComeginProdDeploy_… のロールが 1 つ出る）
aws iam list-entities-for-policy --policy-arn "arn:aws:iam::$ACCOUNT:policy/comegin-prod-deploy" \
  --query 'PolicyRoles[].RoleName' --output text
```

`~/.aws/config` に配信用のプロファイルを足す（4.14 の `comegin-prod-deploy`）。`sso_start_url` は管理者のプロファイルと同じ値を使う。

```ini
[profile comegin-prod-deploy]
sso_session = comegin
sso_account_id = 798560359429
sso_role_name = ComeginProdDeploy
region = ap-northeast-1

# 既に管理者のプロファイルで同じ sso-session を使っているなら、この節は足さなくてよい
[sso-session comegin]
sso_start_url = <IAM Identity Center の AWS アクセスポータルの URL>
sso_region = ap-northeast-1
sso_registration_scopes = sso:account:access
```

- 配信のたびに `aws sso login --profile comegin-prod-deploy` でログインし、4.14 の手順 3 の `aws sts get-caller-identity` で `…:assumed-role/AWSReservedSSO_ComeginProdDeploy_…/<ユーザー名>` になることを確かめる。終わったら `aws sso logout`。
- 許可セットの権限を確かめる: このプロファイルで `aws cloudformation describe-stacks --stack-name comegin-prod` が **AccessDenied になるのが正しい**（4.14 の手順 1 を管理者で行う理由）。
- 管理ポリシー `comegin-prod-deploy` はスタックが持つ。スタックがポリシーを作り直すと（名前の変更など）参照が切れるので、そのときは手順 2 をやり直して `provision-permission-set` する。
- SSO を使えない人に配信を任せるときだけ、代わりに IAM ユーザー `comegin-prod-deploy` を作ってポリシーを付け、キーを 4.5.2 と同じやり方で発行する（キーはその人の端末の `~/.aws/credentials` だけに置く）。

#### 4.5.2 監視アプリの主体（`ControlPlanePolicyArn`）を作り、キーを発行する（1 回だけ）

監視アプリ（オンプレで常駐。`setup/00-setup-overview.md` の P14）は、5 分ごとのハートビートと E-15 の写しを、人がいなくても送り続ける。SSO の資格情報は期限で切れて止まるので、**IAM ユーザーとアクセスキー**を使う。権限はハートビートと写しの追記だけ（上の表）なので、漏れても消せる・読めるものは無い。

```bash
# 人が自分の端末で、管理者で実行する（Claude Code の実行環境では実行しない）
export AWS_PROFILE=comegin-prod-admin
ACCOUNT=798560359429
aws iam create-user --user-name comegin-prod-control-plane \
  --tags Key=purpose,Value=onprem-control-plane-heartbeat-and-runlog
aws iam attach-user-policy --user-name comegin-prod-control-plane \
  --policy-arn "arn:aws:iam::$ACCOUNT:policy/comegin-prod-control-plane"
aws iam list-attached-user-policies --user-name comegin-prod-control-plane   # comegin-prod-control-plane の 1 つだけ

# キーは、監視アプリだけが読む資格情報ファイルに直接書く（画面に出さない）。
# ~/.aws/credentials には入れない（管理者のプロファイルと混ざり、Claude Code やほかのツールが既定で読む場所のため）。
# 作業ツリーの中にも置かない（エージェントは作業ツリーを cwd にして動く）
( umask 077
  mkdir -p ~/.config/comegin/control-plane
  aws iam create-access-key --user-name comegin-prod-control-plane \
    --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text \
  | awk -F'\t' '{print "[comegin-prod-control-plane]"; print "aws_access_key_id = " $1; print "aws_secret_access_key = " $2}' \
    > ~/.config/comegin/control-plane/aws-credentials )
```

- 監視アプリの `.env`（P14 のチェックアウトの `frontend/next-js/.env`）に、`AWS_PROFILE=comegin-prod-control-plane` と `AWS_SHARED_CREDENTIALS_FILE=/home/<ユーザー>/.config/comegin/control-plane/aws-credentials`（絶対パス）を書く。AWS SDK はこの 2 つで上のファイルの節を読む（`backend/control-plane/src/integrations/aws.ts` の `fromIni`）。値（キー）は `.env` に書かない。
- このファイルは `shred` しない（監視アプリが読み続ける）。ローテーションは上の「キーは 1 ユーザーあたり 2 つまで」と同じで、新しいキーをこのファイルに書いて監視アプリを起動し直し、ハートビートが届き続けることを確かめてから古いキーを止めて消す。
- 確かめ方: 監視アプリの起動のログに `heartbeat=on`、5〜15 分後にアラーム `comegin-prod-onprem-heartbeat` が OK（4.13）、最初の実行の後に `s3://comegin-prod-runlog-archive-<アカウント ID>/runs/` にオブジェクトが増える。毎朝 07:20 の `nightly-backup` の後に `backups/e15/` と `audits/` にも増える（2026-11-12。`node cloud/deploy.mjs` で権限とバケットのポリシーを入れた後から。それまでは `nightly-backup` が `permission_denied` で失敗する）。403 で `permission_denied` が出たら、ポリシーが付いていないか、`RUNLOG_BUCKET`・`AWS_REGION` が違う。

**オンプレの IAM ユーザー（ADR-21）**: 次の 2 つは、スタックが作る（ポリシーも付いている）。アクセスキーは人が発行する。

| IAM ユーザー | 許すこと | 使う場所 |
|---|---|---|
| `comegin-<env>-onprem-strapi-media` | Strapi のメディアのバケット（`comegin-<env>-strapi-media-<アカウント ID>`）への `s3:GetObject`・`PutObject`・`DeleteObject` と、`s3:ListBucket` だけ | オンプレの Strapi（`onprem/strapi` の秘匿ファイルの `AWS_ACCESS_KEY_ID`・`AWS_SECRET_ACCESS_KEY`。Strapi の S3 プロバイダーは SDK の既定の探索でこれを読む） |
| `comegin-<env>-onprem-n8n-sns` | `comegin-ops-alert`・`comegin-lead-alert` への `sns:Publish` と、名前空間 `ComeGin/OnpremN8n` だけへの `cloudwatch:PutMetricData`（n8n のスケジュール実行のハートビート）。購読の変更・トピックの設定変更・アラームの操作・監視アプリの名前空間（`ComeGin/Onprem`）への送信は不可 | オンプレの n8n の AWS の資格情報「AWS SNS 発行（アクセスキー）」（SNS のノードとハートビートの HTTP Request ノードで同じ資格情報を使う。前回の Assume Role と Use System Credentials は使わない）。**人はキーを `~/.config/comegin/setup/prod.conf` の `AWS_ACCESS_KEY_ID`・`AWS_SECRET_ACCESS_KEY` に書くだけ**で、設定スクリプトの `n8n-prod` が、このユーザーの有効なキーかを確かめてから n8n に入れる（`onprem/README.md` の「本番の n8n」。エディターでは入れない） |

アクセスキーの発行（**人が自分の端末で実行する。Claude Code の実行環境では実行しない。キーを画面に出さず、ファイルに直接書く**）。
キーのファイルは**リポジトリの外（ホームディレクトリ）に作る**。リポジトリの中に作ると、`.gitignore` に無い `*.key` を誤ってコミットしたり、Claude Code が読んだりしうる。

```bash
# Strapi 用
( umask 077
  aws iam create-access-key --user-name comegin-prod-onprem-strapi-media \
    --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text > ~/strapi-media.key )

# n8n 用
( umask 077
  aws iam create-access-key --user-name comegin-prod-onprem-n8n-sns \
    --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text > ~/n8n-sns.key )
```

- `umask 077` でファイルは 600（自分だけが読み書きできる）になる。サブシェル `( ... )` の中なので、端末の umask は変わらない。
- 中身は 1 行で「アクセスキー ID〈タブ〉シークレット」。**シークレットが返るのは作成のこの 1 回だけ**（後から AWS に聞いても取り出せない）。
- 写し先:

  | ファイル | 写し先 | 写した後 |
  |---|---|---|
  | `~/strapi-media.key` | `onprem/strapi/.env` の `AWS_ACCESS_KEY_ID`・`AWS_SECRET_ACCESS_KEY` | `docker compose up -d` で読み込ませ、管理画面から画像を 1 枚アップロードできることを確かめる（4.13） |
  | `~/n8n-sns.key` | `~/.config/comegin/setup/prod.conf` の `AWS_ACCESS_KEY_ID`・`AWS_SECRET_ACCESS_KEY` | `node setup/setup.mjs --target prod --only n8n-prod` で n8n の資格情報に入る |

- 写すときはエディタで行う（vim なら写し先を開いて `:r ~/strapi-media.key` で取り込み、2 行に分ける）。`echo KEY=... >> .env` はシェルの履歴に値が残るので使わない。画面に一度も出さずに写すなら、値を引数ではなく環境変数で渡す（`ps` に出ない）:

  ```bash
  ( umask 077
    IFS=$'\t' read -r AWS_ID AWS_SECRET < ~/strapi-media.key
    export AWS_ID AWS_SECRET
    awk '/^AWS_ACCESS_KEY_ID=/     {print "AWS_ACCESS_KEY_ID=" ENVIRON["AWS_ID"]; next}
         /^AWS_SECRET_ACCESS_KEY=/ {print "AWS_SECRET_ACCESS_KEY=" ENVIRON["AWS_SECRET"]; next}
         {print}' onprem/strapi/.env > onprem/strapi/.env.tmp && mv onprem/strapi/.env.tmp onprem/strapi/.env )
  ```

- **写したら、キーのファイルを消す**: `shred -u ~/strapi-media.key ~/n8n-sns.key`（中身を上書きしてから消す。`rm` は名前を消すだけで中身がディスクに残る）。SSD やジャーナル・スナップショットのあるファイルシステムでは上書きが効かないことがある（`man shred`）ので、漏れた疑いがあれば下のとおりキーを止める。
- 写す前にファイルをなくしたら、シークレットは取り出せないので、`aws iam delete-access-key --user-name <ユーザー> --access-key-id <アクセスキー ID>` で消してから作り直す。

- キーは 1 ユーザーあたり 2 つまで。ローテーションは、新しいキーを作って切り替え、古いキーを `aws iam update-access-key --status Inactive` で止めて動作を確かめてから、`aws iam delete-access-key` で消す。手順は次の「古いキーを止めて消す」。

**古いキーを止めて消す（ローテーションの後。人が自分の端末で行う）**

有効なキーが 2 つあるあいだは、段階 `operate` の `cloud` が「IAM ユーザー … に有効なアクセスキーが 2 つある」と警告を出す。一方、`n8n-prod` の確認は「`prod.conf` のキーが、このユーザーの**有効な**キーか」しか見ない。そのため、古いキーが `prod.conf` に残っていても、両方が有効なあいだは通ってしまう。古いキーを消せば、残っていたときに `n8n-prod:aws-key` で確実に止まる。Inactive を挟むのは、元に戻せるようにするため（`--status Active` で戻せる。消したキーは戻せない）。

```bash
export AWS_PROFILE=comegin-prod-admin
IAM_USER=comegin-prod-onprem-n8n-sns      # Strapi は comegin-prod-onprem-strapi-media、監視アプリは comegin-prod-control-plane

# 1. 使っている側に新しいキーが入っていることを確かめる（ID の末尾 4 文字だけを見る。シークレットは出さない）
grep '^AWS_ACCESS_KEY_ID=' ~/.config/comegin/setup/prod.conf | tail -c 5    # n8n。Strapi は onprem/strapi の秘匿ファイル、監視アプリは 4.5.2 の aws-credentials

# 2. キーの一覧と、最後に使われた日時を見る（古いほうが N/A か、切り替えより前で止まっていれば止めてよい）
aws iam list-access-keys --user-name "$IAM_USER" --query 'AccessKeyMetadata[].[AccessKeyId,Status,CreateDate]' --output table
aws iam get-access-key-last-used --access-key-id <キーの ID> --query 'AccessKeyLastUsed.[LastUsedDate,ServiceName]' --output text

# 3. 古いキーを止める
aws iam update-access-key --user-name "$IAM_USER" --access-key-id <古いキーの ID> --status Inactive

# 4. 止めた状態で 15〜30 分、動いていることを確かめる（n8n はハートビートのアラームが OK のまま。4.10）
aws cloudwatch describe-alarms --region ap-northeast-1 --alarm-names comegin-prod-onprem-n8n-schedule-heartbeat \
  --query 'MetricAlarms[0].StateValue' --output text

# 5. 古いキーを消す
aws iam delete-access-key --user-name "$IAM_USER" --access-key-id <古いキーの ID>

# 6. 警告が消えたことを確かめる（キーの数の警告は n8n-prod ではなく、段階 operate の cloud が出す）
node setup/setup.mjs --target prod --phase operate --only cloud --check
```

- `get-access-key-last-used` の日時は、反映が数時間遅れることがあり、時刻も細かくは出ない。新しいキーで動いているかは、ハートビートなどのデータ点（CloudWatch）で見る。
- 古いキーのシークレットを書いたファイル（`~/n8n-sns.key`・`prod.conf` の写しなど）が残っていても、キーを消せば無効になる。
- **2026-11-02 の例**: `onprem-n8n-sns` に、10-28 と 11-01 に作ったキーが 2 つ有効で残っていた。10-28 のキーは一度も使われておらず（`N/A`）、11-01 のキーがハートビート（cloudwatch）で使われていた。10-28 のキーを止めてから消し、段階 `operate` の警告が消えたことを確かめた。
- **キーを Claude Code の環境変数に引き継がない**（監視アプリの許可リスト方式の `env` のとおり）。キーが漏れた疑いがあれば、すぐに `delete-access-key` する（権限は上の 1 バケットか 2 トピックだけ）。
- スタックは、ユーザーとポリシーを作るだけで、キーの有無を知らない。キーを作っても、CloudFormation の状態にも出力にも残らない。

#### 4.5.3 設定の状況の主体（`StatusReaderPolicyArn`）を作り、キーを発行する（1 回だけ）

監視アプリの「設定の状況」（`/setup-status`）は、設定スクリプトの読み取り専用の確認（`node setup/setup.mjs --target prod --check`）を 10 分ごとに子プロセスで実行し、ずれがあればメール（SNS `comegin-ops-alert`）で知らせる。その子プロセスと知らせに使う、**専用の IAM ユーザー `comegin-prod-status-reader`** を作る。`comegin-prod-control-plane`（4.5.2）の権限は広げない（ハートビートと写しの送り手に、スタックや IAM の読み取りを持たせないため）。

許すこと（`iam.yaml` の `StatusReaderPolicy`。リソースは `comegin-prod` の範囲に絞ってある）:

- 読み取り: `cloudformation:DescribeStacks`（`comegin-prod`・`comegin-global-prod`）、`secretsmanager:DescribeSecret`（`comegin/prod/*`。値は読めない）、`ecs:DescribeServices`、`logs:FilterLogEvents`（`/comegin/prod/tasks` だけ）、`ecr:DescribeImages`、`ses:GetEmailIdentity`・`ses:GetAccount`、`sns:ListSubscriptionsByTopic`・`sns:GetSubscriptionAttributes`（ops・lead の 2 トピック）、`iam:ListAccessKeys`・`iam:GetUser`・`iam:ListAttachedUserPolicies`・`iam:ListEntitiesForPolicy`（`comegin-prod` のユーザーとポリシーだけ）、`cloudwatch:DescribeAlarms`（ハートビートのアラーム 2 つ）
- 発行: `sns:Publish` を `comegin-ops-alert` の 1 トピックだけ
- 与えない: 書き込み全般、Secret の値の読み取り、`sns:Subscribe`・`SetTopicAttributes` などの購読・トピックの変更、アラームの変更、S3 のオブジェクトの読み取り。**`RunLogAdminPrincipalArns`（4.2）には入れない**

```bash
# 先に node cloud/deploy.mjs でポリシーを作る（人が自分の端末で行う）。
# 以降も人が自分の端末で、管理者で実行する（Claude Code の実行環境では実行しない）
export AWS_PROFILE=comegin-prod-admin
ACCOUNT=798560359429
aws iam create-user --user-name comegin-prod-status-reader \
  --tags Key=purpose,Value=onprem-setup-status-reader
aws iam attach-user-policy --user-name comegin-prod-status-reader \
  --policy-arn "arn:aws:iam::$ACCOUNT:policy/comegin-prod-status-reader"
aws iam list-attached-user-policies --user-name comegin-prod-status-reader   # comegin-prod-status-reader の 1 つだけ

# キーは、監視アプリのサーバーだけが読む資格情報ファイルに直接書く（画面に出さない。一時ファイルを作らない）。
# プロファイル名は default（子プロセスは AWS_SHARED_CREDENTIALS_FILE とこのプロファイルでキーを解決する）。
# ~/.aws/credentials にも作業ツリーの中にも置かない（4.5.2 と同じ理由）
# 失敗したとき（create-access-key が落ちたとき）に、今ある資格情報ファイルを空にしないよう、いったん .new に書いて、成功したときだけ置き換える
( umask 077
  set -o pipefail
  D=~/.config/comegin/status-reader
  mkdir -p "$D"
  aws iam create-access-key --user-name comegin-prod-status-reader \
    --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text \
  | awk -F'\t' '{print "[default]"; print "aws_access_key_id = " $1; print "aws_secret_access_key = " $2}' \
    > "$D/aws-credentials.new" \
  && mv "$D/aws-credentials.new" "$D/aws-credentials" \
  || { rm -f "$D/aws-credentials.new"; echo 'キーの発行に失敗した（既存の資格情報ファイルはそのまま）' >&2; } )
stat -c '%a %U' ~/.config/comegin/status-reader/aws-credentials   # 600 と自分のユーザー名
```

- 確かめ方（シークレットは出ない。人が自分の端末で、管理者のプロファイルを引き継がないようにして行う）:

  ```bash
  env -u AWS_PROFILE -u AWS_ACCESS_KEY_ID -u AWS_SECRET_ACCESS_KEY -u AWS_SESSION_TOKEN \
    AWS_SHARED_CREDENTIALS_FILE="$HOME/.config/comegin/status-reader/aws-credentials" AWS_CONFIG_FILE=/dev/null AWS_REGION=ap-northeast-1 \
    sh -c 'aws sts get-caller-identity --query Arn --output text                       # .../user/comegin-prod-status-reader
            aws cloudformation describe-stacks --stack-name comegin-prod --query "Stacks[0].StackStatus" --output text   # 読める
            aws s3 ls                                                                  # AccessDenied になる（読み取り専用の確認）'
  ```

- 一時ファイル（`~/status-reader.key` など）にキーを写してしまったときは、`shred -u` で消す（`shred` の限界は 4.5 と同じ。漏れた疑いがあれば `aws iam delete-access-key` で消して作り直す）。
- ローテーションは 4.5.2 と同じ（新しいキーをこのファイルに書く → 次の確認が通ることを確かめる → 古いキーを `update-access-key --status Inactive` → 確かめてから `delete-access-key`。キーは 1 ユーザーに 2 つまで）。有効なキーが 2 つ残っていないかは、段階 `operate` の `cloud` が警告する（`comegin-prod-status-reader` も対象。ユーザーがまだ無いときは何も出さない）。確認の主体と GitHub のトークンは、設定スクリプトの `next-js-prod` が `next-js-prod:status-principal`・`next-js-prod:status-github` で止めて確かめる（onprem/README.md の「設定の状況を有効にする」）。
- このキーの置き場（`~/.config/comegin/status-reader/aws-credentials`）は、監視アプリが起動するエージェントの環境に渡さない（子プロセスの環境にだけ渡す。設計は `docs/superpowers/specs/2026-11-03-setup-status-design.md` の 6・6.1）。

### 4.6 Secrets の値を入れる（プレースホルダ 9 個）

`secrets.yaml` の Secret のうち 13 個は自動生成（英数字のみ）。次の 9 個は値なしで作られるので、人間が入れる。**値を入れる前にそのサービスの DesiredCount を上げない**（ECS がタスクの起動に失敗する）。
生成された値を変えない（暗号化の鍵・ソルトを変えると既存のデータを復号できなくなる）。**Secrets Manager の値を消したり作り直したりしない。**
Strapi と n8n の鍵類（`APP_KEYS`・`ENCRYPTION_KEY`・`N8N_ENCRYPTION_KEY`・PostHog のトークンなど）は、オンプレで動かす（ADR-21）ので、Secrets Manager に置かない。オンプレの秘匿ファイルにだけ置く。

| Secret | 入れる値 | 出どころ |
|---|---|---|
| `comegin/<env>/admin-auth/GOOGLE_CLIENT_SECRET` | Google の OAuth クライアントのシークレット | Google Cloud（Workspace の「内部」）。承認済みのリダイレクト URI は `https://<AuthHost>/api/auth/callback/google`。クライアント ID は親のパラメータ `GoogleClientId` |
| `comegin/<env>/mautic/SMTP_USERNAME` `SMTP_PASSWORD` | Mautic 用の SES の SMTP 認証情報 | 4.9 |
| `comegin/<env>/chatwoot/SMTP_USERNAME` `SMTP_PASSWORD` | Chatwoot 用の SES の SMTP 認証情報（Mautic とは別に発行） | 4.9 |
| `comegin/<env>/faq-bot/CHATWOOT_BOT_TOKEN` `CHATWOOT_BOT_SECRET` | Chatwoot のエージェントボット「FAQ ボット」の access_token と secret | 4.17 |
| `comegin/<env>/ses-feedback/MAUTIC_CLIENT_ID` `MAUTIC_CLIENT_SECRET` | ses-feedback 専用の Mautic の API 認証情報の Public Key と Secret Key | 4.9.9 |

値は、シェルの履歴に残らない方法で入れる:

```bash
read -rs SECRET_VALUE   # 入力が画面に出ない
aws secretsmanager put-secret-value --region ap-northeast-1 --secret-id comegin/prod/admin-auth/GOOGLE_CLIENT_SECRET --secret-string "$SECRET_VALUE"
unset SECRET_VALUE
```

### 4.7 イメージを ECR に置く

イメージは ECR に置く（Docker Hub の取得回数の制限と、上流のタグの付け替えの影響を避けるため）。**タグは不変**（同じタグを上書きできない）。**`latest` は使わない**（パラメータが拒否する）。
**Fargate は X86_64 で動かす。** 開発機が ARM（Apple Silicon など）の場合は `--platform linux/amd64` を必ず付ける。

```bash
ACCOUNT=<AWS のアカウント ID>
REGION=ap-northeast-1
ECR=$ACCOUNT.dkr.ecr.$REGION.amazonaws.com
aws ecr get-login-password --region $REGION | docker login --username AWS --password-stdin $ECR
```

#### すべてのサービスが DB の証明書を検証して接続する

暗号化だけで証明書を検証しない設定（証明書の検証を切る指定、`no-verify` の指定など）は入れていない。

- **RDS の CA**（`https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem`）は、DB に接続する各イメージが持つ。上流のイメージは、薄い**派生イメージ**（`cloud/images/<製品>/Dockerfile`）にして ECR に置く。
  `FROM <上流>:<固定のタグ>` に CA を足すだけで、Mautic だけは設定ファイルへの小さなパッチも入る（下の表）。**Strapi と n8n はオンプレで動かす（ADR-21）ので、ECR に置かない。** オンプレの Strapi・n8n も、同じ CA 束（下の SHA-256 で確かめたもの）で RDS の証明書とホスト名を検証して接続する（`onprem/` 側の設定）。
- CA の取得はビルド時（`ADD --checksum=sha256:...`）で、**SHA-256 は `90a6f1a7978a1b1b096dca6c57511ca48d3b8cf052f8e704baf358f34ea2f21b`**（2026-10-28 に取得した 114 証明書の束。配信元の更新日は 2026-10-14）。履歴: 2026-10-04 の 111 証明書の束（`fe45bbebf92a…`）→ 2026-10-28 に、オンプレの Strapi のビルドが `digest mismatch` で止まって更新に気づいた。増えた 3 枚は sa-west-1 の Amazon RDS のルート CA（RSA2048・RSA4096・ECC384。発行日 2026-09-02）で、114 枚すべてが O=Amazon Web Services・OU=Amazon RDS の自己署名のルート CA、東京（ap-northeast-1）の 3 枚も入っていることを確かめた。
  AWS が束を更新すると、**ビルドも ops-tasks のタスクも失敗する（意図した動作。改ざんの検知と、CA の更新を人が確かめるため）。** 更新の手順:
  気づき方: `docker compose build`（オンプレの Strapi・n8n）や派生イメージのビルドが `failed to solve: digest mismatch sha256:<今の束>: sha256:<固定した値>` で止まる。DB 作成のタスク（4.8）はログに `sha256sum: WARNING: 1 computed checksum did NOT match` が出て `exitCode` が 1 になる。
  1. 束を取得し、**中身が正規の更新か**を確かめる（2026-10-28 に行った手順）:

     ```bash
     mkdir -p /tmp/rds-ca && cd /tmp/rds-ca
     curl -fsS -o a.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
     curl -fsS -o b.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem   # 2 回取って同じか
     sha256sum a.pem b.pem                                     # ビルドのエラーの「今の束」の値と一致するか
     curl -fsSI https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem | grep -i last-modified
     grep -c 'BEGIN CERTIFICATE' a.pem                         # 枚数（前回から何枚増えたか）
     awk '/BEGIN CERT/{n++} {print > ("c" n ".pem")}' a.pem
     for f in c*.pem; do openssl x509 -in "$f" -noout -subject -issuer -startdate -nameopt RFC2253 | paste -sd'|'; done > certs.txt
     grep -vc 'O=Amazon Web Services' certs.txt                # 0 であること（ほかの発行者が混ざっていない）
     grep -c 'ap-northeast-1 Root CA' certs.txt                # 3 であること（本番の RDS の CA が残っている）
     sort -t'|' -k3 -r certs.txt | head -5                     # 新しい証明書（増えた分）が何か
     ```

     合格の目安: すべてが `O=Amazon Web Services`・`OU=Amazon RDS` の自己署名のルート CA（subject と issuer が同じ）で、増えた分が新しいリージョンのものなど説明のつくもの。説明のつかない発行者や中間 CA が混ざっていたら、値を更新せずに止まって調べる。
  2. `sha256sum` の値を、次の **8 か所** に反映する（7 か所はリポジトリ。どれも `ADD --checksum` か `sha256sum -c` で照合する）:
     - `cloud/images/chatwoot/Dockerfile`・`cloud/images/mautic/Dockerfile` の `RDS_CA_SHA256`
     - `onprem/n8n/Dockerfile`・`backend/strapi-system/Dockerfile` の `RDS_CA_SHA256`（オンプレ。2026-10-27 に Strapi も照合する形にそろえた）
     - `cloud/template.yaml` の親のパラメータ `RdsCaSha256` の既定値と、`cloud/stacks/ops-tasks.yaml` の `RdsCaSha256` の既定値
     - この節の上の SHA-256 の値（と履歴）
     - **`samconfig.toml` の `parameter_overrides` の `RdsCaSha256`**（書いてある場合。**テンプレートの既定値より優先されるので、ここが古いままだとデプロイしても反映されない**。2026-10-28 に、既定値だけを直してデプロイし、タスク定義が古い値のまま残った）。`grep -n RdsCaSha256 cloud/samconfig.toml` で確かめる
  3. `node cloud/deploy.mjs` で、DB 作成のタスク定義を新しい版にする。反映されたかは、次の値が新しい SHA-256 になっていることで確かめる:

     ```bash
     aws ecs describe-task-definition --region ap-northeast-1 --task-definition comegin-prod-db-init-postgres \
       --query "taskDefinition.containerDefinitions[0].environment[?name=='RDS_CA_SHA256'].value | [0]" --output text
     ```

     待てないときは `aws ecs run-task` に `--overrides '{"containerOverrides":[{"name":"psql","environment":[{"name":"RDS_CA_SHA256","value":"<新しい値>"}]}]}'` を付けて 1 回だけ新しい値で照合できる（CloudFormation の値とずれるので、あとで必ずデプロイする）。
  4. オンプレの Strapi・n8n をビルドし直す（`node onprem/build.mjs strapi --no-cache`・`node onprem/build.mjs n8n --no-cache`。生の `docker compose build` ではビルドしたコミットの記録が残らない。`onprem/README.md` の「起動の順番」）。2 つの派生イメージは、次に版を上げるときに、ビルドの連番を上げたタグでビルドし直して push する（古い束でも東京〈ap-northeast-1〉の CA が入っていれば、動いているイメージはそのままでよい）。
- ElastiCache（`rediss://`）は、Amazon の公開 CA で署名されており、Node（consent-api）と Ruby（Chatwoot）の既定の信頼ストアで検証される。検証を無効にする設定は入れていない。
- 自作の admin-auth（Lambda。ADR-26）は、Lambda の実行環境の `/var/runtime/ca-cert.pem`（RDS の CA を含む）を `NODE_EXTRA_CA_CERTS` で読む（2026-10-12 まではイメージに同梱していた）。

| 接続元 | 検証のしかた（テンプレートの設定） | 検証の状況 |
|---|---|---|
| Chatwoot（Rails・libpq） | `PGSSLMODE=verify-full`、`PGSSLROOTCERT=/etc/rds/global-bundle.pem` | libpq は、自作の CA のローカルの PostgreSQL で確認済み（正しいとき接続、CA が無いときとホスト名が違うときは失敗）。Chatwoot の Rails 本体では未 |
| Mautic（Doctrine・PDO と起動時の `mysqladmin ping`、インストーラー） | `config.php` に `PDO::MYSQL_ATTR_SSL_CA` と `PDO::MYSQL_ATTR_SSL_VERIFY_SERVER_CERT` を足し（Dockerfile の 2。2 か所に入ったことと `php -l` を確かめ、確かめられなければビルドが失敗する）、インストーラーの `SchemaHelper` にも同じ指定を足す（3）。mariadb-admin の設定（`/etc/mysql/conf.d/rds-ssl.cnf`）に `ssl-ca` と `ssl-verify-server-cert`（1）。Aurora MySQL は `require_secure_transport=ON`（`data.yaml`） | **1・2 を入れた時点の派生イメージのビルドは確認済み。PHP 8.3 の PDO と `mysqladmin` は、自作の CA のローカルの TLS つき MySQL で確認済み**（正しいとき接続、CA が違うときとホスト名が違うときは失敗）。**3〜5（2026-10-26 に追加）は、取り込み済みの 7.2.0 のソースと上流の cron の定義の写しでパッチが当たることだけを確かめ、通しのビルドは未**。Mautic 本体の起動は未 |
| admin-auth | `DATABASE_SSL=true`（CA は `NODE_EXTRA_CA_CERTS=/var/runtime/ca-cert.pem`。Lambda の実行環境のもの） | edge が実装済み。実機では未 |
| オンプレの Strapi・n8n（WireGuard 経由） | `onprem/` の設定（Strapi は `DATABASE_SSL=true`、n8n は `DB_POSTGRESDB_SSL_CA_FILE` と `REJECT_UNAUTHORIZED=true`）。接続先は RDS のエンドポイント名（ホスト名の検証が通る） | 未（実機で、トンネルを張ってから確かめる） |
| ops-tasks の DB 作成タスク | 起動時に CA を取得して SHA-256 を照合し、`PGSSLMODE=verify-full`（MySQL は `--ssl-mode=VERIFY_IDENTITY`） | CA の取得と照合は、各イメージで確認済み |

**重要（Prisma）**: Prisma の Rust のエンジン（起動時の `prisma migrate deploy`）は、`sslmode` が `require` でも `verify-full` でも証明書を検証しない（上のローカルの実験で、CA が無くても繋がった）。
検証するのは `sslaccept=strict` を付けたときだけ。外すと、暗号化だけで検証しない設定に戻る。いま Prisma を使うサービスは無い（以前の Umami で確かめた。ADR-25 で外した）。Prisma の製品を足すときは URL に `sslaccept=strict` を付ける。
なお、Node の pg は sslmode の `require` を `verify-full` の別名として扱うが、pg v9 では libpq 互換（検証しない）に変わる予定なので、`verify-full` と明示している。

#### 派生イメージ（2 本。上流をタグとダイジェストで固定してビルドする）

タグは `<上流のタグ>-<ビルドの連番>`（再ビルドするときは連番を上げる。ECR のタグは上書きできない）。
上流は **タグとダイジェストの両方**で固定する（`UPSTREAM_TAG` と `UPSTREAM_DIGEST`。どちらも必須。上流のタグは付け替えられうるので、CA の更新などで作り直したときに別の中身を取り込まないため。ダイジェストがあれば Docker はそれを使う）。
**上流の版の正本は `cloud/images/<製品>/upstream.json`**（`{ "tag": …, "digest": … }`）。ビルドの包み（`cloud/images/build-push.mjs`）と `node setup/setup.mjs --target prod --phase images` の案内（`cloud/setup/index.mjs` の `IMAGES`）は、ここから読む。上流の版を上げるときは、このファイルの 2 つの値だけを変える（この README の表には版を書かない）。ダイジェストは `docker buildx imagetools inspect <イメージ>:<タグ>` の `Digest`（読み取りだけ）。

| 製品 | Dockerfile | 上流の版（正本） | ECR のリポジトリ | パラメータの例 |
|---|---|---|---|---|
| Chatwoot | `cloud/images/chatwoot` | `cloud/images/chatwoot/upstream.json`（**4.12 以上**。署名つき Webhook の `X-Chatwoot-Signature` は 4.12 以降。API チャネルとエージェントボットの署名は 4.13 以降） | `comegin/<env>/chatwoot` | `ChatwootImageTag=v4.18.0-1` |
| Mautic | `cloud/images/mautic` | `cloud/images/mautic/upstream.json`（`7.2.0-apache` のような `-apache` のタグ。公式に 7.x のタグがある。取り込み済みのソースは 7.2.0） | `comegin/<env>/mautic` | `MauticImageTag=7.2.0-3`（`-1` は 7 が無く DB に TLS で接続しない。`-2` は 6 が無くメールを作ると 500。どちらも使わない） |

ビルドと push は **`node cloud/images/build-push.mjs <chatwoot|mautic>`** で行う（生の `docker build`・`docker push` は使わない）。ECR へのログイン（上の `docker login`）は先に済ませておく。

```bash
node cloud/images/build-push.mjs chatwoot
node cloud/images/build-push.mjs mautic
```

スクリプトは次の順に行う。
1. `cloud/images/<製品>` に未コミットの変更があれば止める（HEAD のコミットの名前で記録するため）。
2. タグを、デプロイの設定ファイル（`cloud/samconfig.toml`）の `ChatwootImageTag`・`MauticImageTag` から読む。**先にタグを `samconfig.toml` に書いておく。デプロイ（`node cloud/deploy.mjs`）は push の後**（4.12）。ECR に無いタグをデプロイすると、動いているサービス（DesiredCount 1 以上）がタスクのイメージを pull できず、ECS のサーキットブレーカーが親スタックごと `UPDATE_ROLLBACK` にする（`DeployedCommit` もタグも前に戻り、設定の状況の ● も消えない）。デプロイが先でよいのは、ECR のリポジトリがまだ無い初回（4.2 の 1 回目。サービスは 0 台）だけ。
3. `--platform linux/amd64`（Fargate は X86_64）・`--build-arg UPSTREAM_TAG`・`UPSTREAM_DIGEST`（`upstream.json` の値）・ラベル `org.opencontainers.image.revision`（HEAD のコミット）を付けて `docker build` する。
4. **2 つのタグ**を push する: 本来のタグ `<タグ>`（スタックのパラメータが指す）と、ビルドしたコミットを残す記録のタグ `<タグ>-rev-<40 桁のコミット>`。

記録のタグがある理由: 監視アプリの「設定の状況」（`cloud.image-commit`）が、スタックのパラメータが指すタグのイメージについた `-rev-` のタグからビルドしたコミットを読み、そのコミットから `origin/main` までに `cloud/images/<製品>` が変わっていないかを調べる。ECR のリポジトリは `ImageTagMutability: IMMUTABLE`（`stacks/ecr.yaml`）で、既存のタグへの push は拒否されるが、新しい名前のタグを足すのは拒否されない。`rev-<コミット>` だけにすると、同じコミットで本来のタグだけを上げて作り直したときに既にあって失敗するので、本来のタグを含めて名前を一意にしている（docker のタグは 128 文字まで。超えるならスクリプトが止まる）。記録のタグが無いイメージ（この仕組みより前の push、生の `docker push`）は「記録が無い」と出るので、記録付きでビルドし直す。

**push で `file integrity checksum failed for "<パス>"` が出たとき**: 手元の Docker（overlay2）に置かれた層のファイルが、pull したときの中身から変わっている（壊れている）。
Docker は push のときに層を組み立て直し、pull のときに記録した各ファイルのチェックサムと照合するので、壊れた中身が ECR に送られることはない（それまでに送れた層も正しい）。
直し方は、壊れた層を手元から消して上流から取り直すこと。`--no-cache` だけでは上流の層を取り直さない（ビルドのキャッシュが層を持ち続ける）。
マニフェストまで届いていなければ ECR にタグはできていないので、同じタグで push し直せる（`aws ecr describe-images --repository-name comegin/prod/mautic --image-ids imageTag=<タグ>` が `ImageNotFoundException` なら未作成）。

```bash
IMG=$ECR/comegin/prod/mautic:7.2.0-1
SHA=$(git rev-parse HEAD)          # build-push.mjs と同じ。記録のタグ <タグ>-rev-<コミット> も付ける（付けないと「記録が無い」と出る）
UP=cloud/images/mautic/upstream.json
docker image rm "$IMG"
docker builder prune -a -f        # 上流の層を持つビルドのキャッシュを消す（ほかのビルドのキャッシュも消える）
docker build --pull --no-cache --platform linux/amd64 --label org.opencontainers.image.revision=$SHA \
  --build-arg UPSTREAM_TAG=$(node -p "require('./$UP').tag") --build-arg UPSTREAM_DIGEST=$(node -p "require('./$UP').digest") \
  -t "$IMG" -t "$IMG-rev-$SHA" cloud/images/mautic
docker save "$IMG" > /dev/null && echo 層はすべて読み直せる   # push と同じ照合をする。エラーなら push も失敗する
docker push "$IMG" && docker push "$IMG-rev-$SHA"
```

取り直してもまた壊れるときは、VM（VirtualBox）のメモリかディスクを疑う（2026-10-28 に、Mautic のイメージで少なくとも 2 つのファイルが壊れていた。そのうち 1 つは Docker Hub の層と比べて 1 ビットだけ違っていた）。

Mautic の派生イメージが足すもの（`cloud/images/mautic/Dockerfile` の 1〜7）: 1 `mysqladmin` の TLS、2 Doctrine の PDO の TLS、3 インストーラーの PDO の TLS、4 cron に `mautic:webhooks:process`（毎分）、5 `MAUTIC_TRUSTED_PROXIES` を `config/parameters_local.php` に写す entrypoint のラッパー（`comegin-entrypoint.sh`）、6 上流の 7.2.0 が入れ忘れた依存 `symfony/dom-crawler`・`css-selector`（`composer require`。版を固定）、7 Symfony のキャッシュの作り直し（`cache:warmup`。手元の VM で 1 分半ほどかかる）。
**7 が無いと 2 は効かない。** 上流のイメージは `var/cache/prod` を焼き込んであり、本番の Symfony は `config.php` が変わってもキャッシュを作り直さない。その場合、Mautic は TLS を使わずに接続し、どの画面も 500（「The site is currently offline…」）になる。`var/logs/prod-*.php` の内側の例外は `[3159] Connections using insecure transport are prohibited while --require_secure_transport=ON` になる（2026-10-29。`7.2.0-1` で起きた）。**6 が無いと、メールの保存が 500 になる**（API の `POST /api/emails/new` も画面も。`var/logs/prod-*.php` に `Class "Symfony\Component\DomCrawler\Crawler" not found`。2026-10-30。`7.2.0-2` で起きた。メールの中のリンクを検査する `ValidEmailLinksValidator` が使うのに、公式イメージの `composer.json` に無い）。起動のログの `MySQL is alive and well.` は、`mysqladmin`（1 の経路）が応答を受けたというだけで、PHP から接続できる証拠にはならない。
Mautic の PHP のエラーは CloudWatch に出ず、コンテナの中の `var/logs/` にだけ書かれる。読むときは ECS Exec を使う（手元に Session Manager のプラグインが要る）。
`aws ecs execute-command --region ap-northeast-1 --cluster comegin-prod --task <タスク> --container mautic --interactive --command "bash -c 'tail -c 3000 /var/www/html/var/logs/prod-<日付>.php'"`。原因は、いちばん内側の `PDOException` に書かれている。
**Mautic のタスク定義に `DEBUG=true` を入れない**（上流の起動の検査が、DB のパスワードなどの環境変数をログに出すため）。上流の cron の entrypoint は `MAUTIC_*` の環境変数をコンテナの中の `/tmp/cron.env` に書く（上流の挙動。コンテナの外には出ない）。

タグを設定ファイル（`samconfig.toml`）に書いてデプロイする（`REPLACE-WITH-FIXED-TAG` のままでは起動しない）。

#### 自作のサービス

自作のサービス（admin-auth・consent-api・faq-bot・ses-feedback）は Lambda（ADR-26）で、イメージを作らない（`sam build` が zip にする。4.9.9・4.17〜4.19）。

### 4.8 データベースとアプリ用ユーザーを作る（1 回だけ）

PostgreSQL に `chatwoot` / `admin_auth` / `strapi` / `n8n` のデータベースとユーザー（同じ名前）を、MySQL に `mautic` を作る。パスワードは Secrets Manager のアプリ用の値に揃える。
`strapi` と `n8n` は、オンプレの Strapi・n8n が WireGuard 経由で使う（ADR-21）。作り方は同じで、使うのはオンプレ側だけ。
冪等なので、何度実行してもよい（パスワードを Secret の値に揃え直す）。chatwoot のデータベースには拡張（`vector`・`pg_trgm`・`pg_stat_statements`）も入れる。

手順（2026-10-28 に本番で通した形。端末の幅で長い行が折り返されても壊れないよう、1 行を短くして `\` でつないである。`\` の後ろに空白を入れない）:

```bash
# 1. 変数を用意する（関数の定義と変数の設定は行を分ける。端末を開き直したら、ここからやり直す）
REGION=ap-northeast-1
OUT() {
  aws cloudformation describe-stacks \
    --region "$REGION" \
    --stack-name comegin-prod \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" \
    --output text
}
CLUSTER=$(OUT ClusterName)
SUBNETS=$(OUT PrivateSubnetIds)
OPS_SG=$(OUT OpsTasksSecurityGroupId)
echo "CLUSTER=$CLUSTER"     # comegin-prod
echo "SUBNETS=$SUBNETS"     # subnet-...,subnet-...（private サブネット 2 つ）
echo "OPS_SG=$OPS_SG"       # sg-...

# 2. タスク定義の CA 束のハッシュが、今の束と同じかを確かめる（4.7。違うと手順 3 のタスクが照合で失敗する）
aws ecs describe-task-definition \
  --region "$REGION" \
  --task-definition comegin-prod-db-init-postgres \
  --query "taskDefinition.containerDefinitions[0].environment[?name=='RDS_CA_SHA256'].value | [0]" \
  --output text

# 3. PostgreSQL（chatwoot・admin_auth・strapi・n8n）
TASK=$(aws ecs run-task \
  --region "$REGION" \
  --cluster "${CLUSTER:?CLUSTER が空}" \
  --launch-type FARGATE \
  --task-definition comegin-prod-db-init-postgres \
  --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$OPS_SG],assignPublicIp=DISABLED}" \
  --query 'tasks[0].taskArn' \
  --output text)
echo "TASK=$TASK"           # arn:aws:ecs:...（None なら --query を外して実行し、failures を見る）

aws ecs wait tasks-stopped \
  --region "$REGION" --cluster "$CLUSTER" --tasks "$TASK"      # 止まるまで待つだけ（成否は次で見る。最長 10 分）

aws ecs describe-tasks \
  --region "$REGION" --cluster "$CLUSTER" --tasks "$TASK" \
  --query 'tasks[0].[containers[0].exitCode, stoppedReason]'
#  → [0, "Essential container in task exited"] なら成功

aws logs tail /comegin/prod/tasks --region "$REGION" --since 15m
#  → CREATE ROLE・CREATE DATABASE・CREATE EXTENSION（chatwoot の 3 つ）の後に「db-init-postgres: done」

# 4. MySQL（mautic）。手順 3 の --task-definition を comegin-prod-db-init-mysql にして同じことを行う
#    → ログの最後が「db-init-mysql: done」
```

| 症状 | 原因 | 対処 |
|---|---|---|
| `ClusterNotFoundException: Cluster not found` | 変数 `CLUSTER` が空（端末を開き直した・手順 1 を飛ばした）。空の `--cluster` は `default` のクラスターを探しに行く | 手順 1 からやり直す。`${CLUSTER:?...}` の書き方なら、空のときは AWS を呼ぶ前に止まる |
| `bash: 予期しないトークン ... 周辺に構文エラー` | 関数の定義の `}` の後ろに `;` が無いまま、同じ行で次のコマンドを続けた | 手順 1 のとおり行を分ける |
| `aws: error: argument --query: expected one argument` と「コマンドが見つかりません」 | 貼り付けたときに長い行が `--query` の直後で折り返され、改行が入った | 手順 1 の、行を短くして `\` でつないだ形を使う |
| `exitCode` が 1 で、ログに `sha256sum: WARNING: 1 computed checksum did NOT match` | タスク定義の `RDS_CA_SHA256` が今の束と違う | 4.7 の更新の手順（特に `samconfig.toml` の `RdsCaSha256`） |
| `exitCode` が `null` で `stoppedReason` に `CannotPullContainerError` | Docker Hub のイメージを取得できない | private サブネットの NAT の経路 |
| ログに `password authentication failed` か `could not connect` | RDS のマスターの資格情報か、ops-tasks の SG から RDS への 5432 | `ops-tasks.yaml`・`network.yaml` |

- このタスクは、Docker Hub の公開イメージ（`postgres:16.15-alpine`、`mysql:8.4.11`。マイナーまで固定）を NAT 経由で取得し、**起動時に RDS の CA 束を取得して SHA-256 を照合したうえで、サーバー証明書とホスト名を検証して接続する**（PostgreSQL は `verify-full`、MySQL は `VERIFY_IDENTITY`）。AWS が束を更新すると照合に失敗する（4.7 の更新の手順）。
- **RDS のマスターの資格情報を読めるのは、このタスクの実行ロール（`comegin-<env>-ops-tasks-execution`）だけ。どのサービスのタスク定義からも参照しない。** 運用者が RunTask で起動したときだけ読まれる。
- TODO(未検証): `MYSQL_PWD` は非推奨だが 8.4 でも使える想定。使えなければ `--defaults-extra-file` に替える。

**`strapi` と `n8n` のパスワードをオンプレに渡す**（人が実行する。画面に出さず、ファイルに直接書く）。DB 作成のあと（パスワードが Secret の値に揃ったあと）に、オンプレの秘匿ファイルの `DATABASE_PASSWORD`（Strapi）と `DB_POSTGRESDB_PASSWORD`（n8n）に写す。
ファイルは**リポジトリの外（ホームディレクトリ）に作る**（4.5 のキーと同じ理由。リポジトリの中だと、`.gitignore` に無い `*.pw` を誤ってコミットしたり、Claude Code が読んだりしうる）:

```bash
( umask 077
  aws secretsmanager get-secret-value --region ap-northeast-1 --secret-id comegin/prod/strapi/DB_PASSWORD --query SecretString --output text > ~/strapi-db.pw
  aws secretsmanager get-secret-value --region ap-northeast-1 --secret-id comegin/prod/n8n/DB_PASSWORD --query SecretString --output text > ~/n8n-db.pw )
```

| ファイル | 写し先 |
|---|---|
| `~/strapi-db.pw` | `onprem/strapi/.env` の `DATABASE_PASSWORD` |
| `~/n8n-db.pw` | `onprem/n8n/.env` の `DB_POSTGRESDB_PASSWORD` |

- 中身はパスワードだけの 1 行（`--output text` が末尾に改行を付ける）。写し方は 4.5 と同じで、エディタで行う（vim なら写し先を開いて `:r ~/strapi-db.pw` で取り込み、`DATABASE_PASSWORD=` の後ろにつなげる）。`echo ... >> .env` はシェルの履歴に値が残るので使わない。
- 写したら消す: `shred -u ~/strapi-db.pw ~/n8n-db.pw`（4.5 の `shred` の限界の注意も同じ）。パスワードは Secrets Manager に残っているので、なくしても取り出し直せる。

あわせて、オンプレの秘匿ファイルの `DATABASE_HOST`（Strapi）と `DB_POSTGRESDB_HOST`（n8n）には、PostgreSQL のクラスターのエンドポイントを入れる（親スタックの出力には無い。IP アドレスで書かない。TLS の検証はこのホスト名で行う）:

```bash
aws rds describe-db-clusters --region ap-northeast-1 --db-cluster-identifier comegin-prod-postgres --query 'DBClusters[0].Endpoint' --output text
```

Secret は、スタックを作り直すと新しい値になる（2026-10-27 の作り直しで変わった）。**前に写した値は使わず、DB 作成のあとに取り出し直す。** オンプレの起動の手順は `onprem/README.md` の「起動の順番」。

この 2 つの Secret は、ECS のどのタスク定義も参照しない（`ops-tasks` の DB 作成タスクだけが読む）。**値を変えたら、`db-init-postgres` を再実行して RDS 側のユーザーのパスワードを揃え、オンプレの秘匿ファイルも更新する。**

運用者が DB に入る必要があるときは、**踏み台を置かない**。ECS Exec か Session Manager のポートフォワードを使う（TA-06 の 5.6）:

```bash
aws ecs execute-command --cluster "$CLUSTER" --task <タスク ARN> --container <コンテナ名> --interactive --command "/bin/sh"
```

### 4.9 SES: 本番アクセスの申請と SMTP 認証情報

SES の送信元は `comegin.com`（ドメイン ID。`ses.yaml`）。CloudFormation で作れるのはドメイン ID・DKIM・MAIL FROM・設定セットまでで、**本番アクセスの申請・SMTP 認証情報の発行・DMARC は人が行う**（API・コンソールでしかできない、または Google Workspace と共有する DNS のため）。
手順は 2026-10-28 に AWS の公式文書（Request production access・Obtaining Amazon SES SMTP credentials・Complying with DMARC）と、上流の Mautic 7.2 のソース（メールの設定の画面）で確かめた。

| 順 | すること | だれが | いつまでに |
|---|---|---|---|
| 1 | ドメインの検証（DKIM・MAIL FROM）が通ったかを確かめる | 人・端末（読み取り） | デプロイの直後 |
| 2 | 本番アクセス（サンドボックスの解除）を申請する | 人・画面 | **公開サイトを配信した後**（4.14。2026-10-28 のユーザーの決定）。審査は最初の応答まで最大 96 時間かかるので、配信したらすぐ |
| 3 | SMTP 認証情報を Mautic 用と Chatwoot 用で別々に発行する | 人・画面 | Chatwoot・Mautic の DesiredCount を上げる前（4.11） |
| 4 | SMTP 認証情報を Secrets Manager に入れる | 人・端末 | 同上 |
| 5 | Chatwoot（環境変数。自動）と Mautic（管理画面）に設定する | 人・画面 | 各製品の起動の後 |
| 6 | apex の DMARC を設定する | 人・画面（Route 53） | 顧客へ送り始める前 |
| 7 | 送信を確かめる | 人・画面 | 5 の後 |

設定スクリプトの段階 `apps`（`cloud`）は、本番アクセス・DKIM・MAIL FROM・DMARC・SMTP の Secret の値の有無を読み取りで確かめ、済んでいなければ `!` と手順を出して `yes` を待つ（2026-11-10 から。`yes` 以外なら止まる。本番アクセスは公開サイトの配信の後に申請するので、配信の前は申請せずに `yes` で進めてよい）。

#### 4.9.1 ドメインの検証を確かめる

`ses.yaml` が DKIM の CNAME 3 つと、MAIL FROM（`bounce.comegin.com`）の MX・SPF を Route 53 に作る。DNS が行き渡ると、SES が自動で検証する（数分〜72 時間）。

```bash
aws sesv2 get-email-identity --region ap-northeast-1 --email-identity comegin.com \
  --query '{Sendable:VerifiedForSendingStatus, Dkim:DkimAttributes.Status, MailFrom:MailFromAttributes.MailFromDomainStatus}'
#  → Sendable true・Dkim "SUCCESS"・MailFrom "SUCCESS" なら済み
#    （--query の {名前:式} の名前は英数字だけ。日本語にすると「Bad jmespath expression: Unknown token」で失敗する）
```

- `PENDING` のまま 72 時間を過ぎたら、Route 53 のホストゾーン `comegin.com` に `ses.yaml` のレコードがあるか（`dig CNAME <トークン>._domainkey.comegin.com`、`dig MX bounce.comegin.com`）を見る。
- **検証が通っていても、サンドボックスのあいだは検証済みの宛先にしか送れない**（次の 4.9.2）。

#### 4.9.2 本番アクセスを申請する（サンドボックスの解除）

新しいアカウントは、リージョンごとにサンドボックスに置かれる。サンドボックスの制限: **検証済みのアドレス・ドメイン（とメールボックスシミュレーター）にしか送れない、24 時間で 200 通、毎秒 1 通**。顧客向けのメール（フォームの自動返信・Chatwoot の返信・BA-04 のトスアップのキャンペーン）を送る前に解除する。**申請は東京（`ap-northeast-1`）で行う**（us-east-1 などほかのリージョンの状態は関係ない）。

**申請するのは、公開サイト（`https://comegin.com`）を配信した後**（4.14。2026-10-28 のユーザーの決定）。審査は Web サイトの URL から送るメールの種類を見るため。ドメインの検証（4.9.1）も先に済ませる（承認が早い。公式）。審査のあいだ（最大 96 時間）は、顧客向けのメールが送れないので、フォームの自動返信やチャットのメール通知を使う運用は、承認を待ってから始める。

コンソールでの手順:

1. SES のコンソール（リージョンは **アジアパシフィック（東京）**）→ 左の **Account dashboard**
2. 上の「Your Amazon SES account is in the sandbox」の右の **View Get set up page** → **Request production access**
3. 入力する:

   | 項目 | 入れる値 |
   |---|---|
   | **Mail type** | **Marketing**（2026-12-24 から。ADR-36 で、改善ループのキャンペーンのメールを監視アプリが `email-optin` のセグメントに送るようになったため。下の「メールの種類を Marketing に変える」）。〔旧: **Transactional**（2026-10-28 のユーザーの決定。立ち上げ期は、フォームの自動返信・問い合わせの返信・担当者への通知が大半。1 対 1 で、相手の操作がきっかけ）。最初の申請はこの値で行い、承認された〕 |
   | **Website URL** | `https://comegin.com` |
   | **Additional contacts** | SES からの連絡を受けるアドレス（カンマ区切りで 4 つまで。運用の共有アドレスなど） |
   | **Preferred contact language** | **Japanese** |
   | **Acknowledgement** | 「明示的に求めた人にだけ送る」「バウンスと苦情を処理する仕組みがある」に同意する（下の「バウンスと苦情の扱い」を満たしてから） |

4. **Submit request**。AWS サポートのケースが作られ、**最初の応答まで最大 96 時間**（公式）。追加の情報を求められたら、サポートのケースに返信する。審査中は内容を直せない。

**申請の画面に使い方の説明を書く欄は無い**（API の `UseCaseDescription` も廃止。2026-11-02 に公式の PutAccountDetails のリファレンスで確かめた）。次の文案は申請には使わず、**審査で使い方の説明を求められたときに、サポートセンターのそのケースへ返信する**ためのもの（そのまま、または事情に合わせて直して返信する）:

```
comegin.com は当社（SaaS の販売）の Web サイトです。SES からは次のメールを送ります。
1. 問い合わせフォーム（Mautic）の送信者への自動返信（1 通／送信）
2. Web サイトのチャット（Chatwoot）で、担当者が訪問者に返す返信と、会話の記録
3. 問い合わせを受けた社内の担当者への通知
4. 無料相談のフォームで「ComeGin からのお知らせメールを受け取る（いつでも配信を停止できます）」に自分でチェックを入れた方への、事業に関するお知らせ（マーケティングのメール。Mautic のキャンペーン。各メールに配信停止のリンクを付ける）
お知らせの宛先は、希望した方（Mautic のセグメント email-optin。配信停止・バウンス・苦情の方は除く）だけです。それ以外の宛先は、当社のフォームやチャットに自分でアドレスを入力した人と、社内の担当者だけです。名簿の購入・収集はしません。
お知らせのキャンペーンは、同じ宛先に 14 日に 1 通まで、1 回に 1 件だけ送ります（担当者の承認の後に、送信の時間帯の中で送ります）。
バウンスと苦情は、SES のアカウント単位の抑制リストで以後の送信を止め、さらに SES のイベントを Mautic の配信停止（Do Not Contact）に返して、以後のキャンペーンの宛先から外します（恒久的なバウンスと苦情。ses-feedback）。バウンス率と苦情率は CloudWatch のアラームで監視しています（SES の審査の基準より手前で通知）。
配信停止の申し出は Mautic の配信停止のリンクで受け付け、以後のキャンペーンから外します。
想定の送信数は、立ち上げ期で 1 日あたり数十〜数百通です（お知らせは 14 日に 1 回、希望した方の数だけ）。
```

CLI で申請する場合（コンソールと同じ。`--production-access-enabled` を付けると申請になる。`--use-case-description` は廃止された引数なので付けない。上の文案はケースへの返信に使う）:

```bash
aws sesv2 put-account-details --region ap-northeast-1 \
  --production-access-enabled --mail-type MARKETING \
  --website-url https://comegin.com --contact-language JA \
  --additional-contact-email-addresses <連絡先のアドレス>
```

状態の確かめ方（読み取りだけ）:

```bash
aws sesv2 get-account --region ap-northeast-1 \
  --query '{Production:ProductionAccessEnabled, Review:Details.ReviewDetails.Status, Quota:SendQuota, Suppression:SuppressionAttributes.SuppressedReasons}'
#  → Production true になれば解除済み。Review は審査の状態。Quota（Max24HourSend・MaxSendRate）は承認のときに決まる
```

**メールの種類を Marketing に変える**（2026-12-24 に追加。ADR-36。人が行う）:

本番アクセスは Transactional で申請して承認された（2026-12-24 に AWS で確かめた: `GRANTED`、送信は有効）。**キャンペーンの自動送信は、マーケティングのメール（お知らせを希望した人への一斉送信）を送るので、申請の種類を Marketing に改めてから始める。** 申請の内容と実際の送信がずれると、審査の前提と違う使い方になるため（SES の申請は送るメールの種類を申告するもの）。

1. CLI で変える（読み取り以外の操作。人が行う）。**コンソールで変える場所（Account dashboard のアカウントの詳細の編集か）は確かめていない**ので、CLI を正とする:

   ```bash
   aws sesv2 put-account-details --region ap-northeast-1 \
     --mail-type MARKETING --website-url https://comegin.com --contact-language JA
   # 追加の連絡先を登録しているなら --additional-contact-email-addresses <連絡先のアドレス> も付ける（渡した値で上書きされる）
   ```

   `--production-access-enabled` は付けない（本番アクセスの申請の引数。付け直すと申請の扱いになるおそれがある）。`put-account-details` は**渡した値でアカウントの詳細を上書きする**ので、Website URL と連絡の言語は今の値（上の申請と同じ）を渡す。種類を変えると**審査がやり直しになることがある**（その間の扱いは SES からの連絡に従う）
2. 確かめる（読み取りだけ）: `aws sesv2 get-account --region ap-northeast-1 --query 'Details.MailType' --output text` が `MARKETING`
3. 設定スクリプトの `node setup/setup.mjs --target prod --only mautic-prod` を実行し直す（`mautic-prod` の apply は、メールの種類が `MARKETING` でないと `!` で止まる〈`ses-mail-type`〉。`MARKETING` を確かめたときだけ、監視アプリの送信の前提の 1 つ〈`SES_PROD_MAIL_TYPE_MARKETING`〉を記録する）。続けて `--phase operate --only next-js-prod` で監視アプリの環境ファイルを書き直し、`sudo systemctl restart comegin-control`（`onprem/README.md` の「監視アプリの送信の資格情報」）

`put-account-details` は `--mail-type` と `--website-url` が必須なので、種類だけを変えるときも、今の Website URL（と連絡の言語・追加の連絡先）を一緒に渡す（上の 1）。

**バウンスと苦情の扱い**（申請の Acknowledgement の前提。今あるものと無いもの）:

- **アカウント単位の抑制リスト**: 2019-11-25 より後に SES を使い始めたアカウントは、バウンスと苦情の両方で既定で有効（公式）。ハードバウンスと苦情のアドレスには、以後 SES が送らない。上の `get-account` の `Suppression` が `["BOUNCE","COMPLAINT"]` であることを確かめる。無効なら `aws sesv2 put-account-suppression-attributes --region ap-northeast-1 --suppressed-reasons BOUNCE COMPLAINT`。
  - **配信の停止（Mautic の DNC）とは別のもの。** 自分で配信を停止した人は抑制リストに入らないので、前に届いたお知らせのメールか、無料相談の自動返信の再開のリンクで戻れる（2026-12-29。ADR-40）。**バウンス・苦情で外れた人は抑制リストに残っているので、もう一度申し込んでも自動返信は届かない。** Mautic の再開のリンクは停止の理由を見ずに解くが、抑制リストに残るかぎり、次の送信で SES が「恒久的なバウンス」を返し、`ses-feedback` がまた停止を付ける
  - 本人から「届かないので戻してほしい」と連絡があったときだけ、人が次の順で戻す: 本人の意思とアドレスを確かめる → 抑制リストから外す → 本人に、前に届いたお知らせのメールの再開のリンクを開いてもらう（手元に無ければ、無料相談のフォームをもう一度送ってもらい、自動返信のリンクを開いてもらう）

    ```bash
    aws sesv2 get-suppressed-destination --region ap-northeast-1 --email-address <アドレス>      # 入っているか・理由
    aws sesv2 delete-suppressed-destination --region ap-northeast-1 --email-address <アドレス>   # 外す（大文字・小文字も一覧のとおりに書く）
    ```
- **率の監視**: `alarms.yaml` の `ses-bounce-rate`（4%）と `ses-complaint-rate`（0.08%）が ops に通知する（SES の審査の基準 5%・0.1% より手前）。
- **Mautic のコンタクトへの反映**（バウンス・苦情のアドレスを Mautic で「連絡しない（DNC）」にする）は **ADR-30 で決めた**（2026-10-28）: SES の設定セット → EventBridge → Lambda `ses-feedback` → Mautic の REST API。恒久的なバウンスは理由「バウンス」、苦情は理由「配信停止」。**実装した**（`backend/ses-feedback`・`services/ses-feedback.yaml`。4.9.9）。デプロイと Secret の投入が済むまでは、抑制リストが送信を止める（申請の条件は満たす）。SES のイベントを社内の通知（ops）に流さない方針は変えない（宛先のメールアドレスが載るため）。

#### 4.9.3 SMTP 認証情報を発行する（Mautic 用と Chatwoot 用で別々に）

SMTP 認証情報は IAM ユーザーのアクセスキーから作られる（**AWS のシークレットアクセスキーそのものではない。リージョンごとに別**）。2 つに分けるのは、片方が漏れたときに、もう片方を止めずに作り直せるようにするため。発行する人の主体には、IAM のユーザー・グループの作成とアクセスキーの作成の権限が要る（`iam:CreateUser`・`iam:CreateGroup`・`iam:PutGroupPolicy`・`iam:AddUserToGroup`・`iam:CreateAccessKey`）。

1. SES のコンソール（**東京**）→ 左の **SMTP settings**。SMTP endpoint が `email-smtp.ap-northeast-1.amazonaws.com` であることを確かめる
2. 右上の **Create SMTP credentials**（IAM のコンソールが開く）
3. **User Name** に `comegin-prod-ses-smtp-mautic` を入れて **Create user**
4. 画面の **Download .csv file** で保存する（**この画面を閉じると二度と見られない**）。**Show** で画面に出さない
5. Chatwoot 用も同じ手順で、名前は `comegin-prod-ses-smtp-chatwoot`

- コンソールが作るユーザーは、グループ `AWSSESSendingGroupDoNotRename`（ポリシーは `ses:SendRawEmail` だけ）に入る（2024-09-06 以降の公式の動き）。グループの名前を変えない。
- 保存した CSV は、ブラウザのダウンロードの場所（`~/Downloads` など。**リポジトリの外**）に置く。1 行目が見出し、2 行目が「IAM のユーザー名, SMTP のユーザー名, SMTP のパスワード」（列の順は `head -1 <CSV>` で見出しだけを見て確かめる。見出しに値は無い）。
- SMTP のユーザー名は `AKIA` で始まる文字列、パスワードは 44 文字前後。**どちらも秘密値として扱う**（ユーザー名はアクセスキー ID）。

#### 4.9.4 Secrets Manager に入れる

CSV から読み、値を画面にもコマンドラインの引数にも出さずに入れる（`printf` はシェルの組み込みなので `ps` に出ない。`file:///dev/stdin` で標準入力から渡す）。人が自分の端末で実行する:

```bash
put_smtp() {  # 使い方: put_smtp <CSV のパス> <mautic|chatwoot>
  ( IFS=, read -r _ SMTP_USER SMTP_PASS < <(sed -n 2p "$1" | tr -d '\r"')
    printf %s "$SMTP_USER" | aws secretsmanager put-secret-value --region ap-northeast-1 \
      --secret-id "comegin/prod/$2/SMTP_USERNAME" --secret-string file:///dev/stdin --query Name --output text
    printf %s "$SMTP_PASS" | aws secretsmanager put-secret-value --region ap-northeast-1 \
      --secret-id "comegin/prod/$2/SMTP_PASSWORD" --secret-string file:///dev/stdin --query Name --output text )
}
put_smtp ~/Downloads/<Mautic 用の CSV>.csv mautic
put_smtp ~/Downloads/<Chatwoot 用の CSV>.csv chatwoot
shred -u ~/Downloads/<Mautic 用の CSV>.csv ~/Downloads/<Chatwoot 用の CSV>.csv
```

- 表示されるのは Secret の名前だけ（`--query Name`）。CSV の列の順が違ったら（4.9.3 の見出しで確かめる）、`read` の変数の並びを合わせる。
- `shred` の限界は 4.5 と同じ。漏れた疑いがあれば、IAM のコンソールでその SMTP ユーザーを消し、4.9.3 からやり直す（**SMTP のパスワードを変える方法は、ユーザーを消して作り直すことだけ**。公式）。

#### 4.9.5 アプリに設定する

| 製品 | 設定のしかた | 送信元 |
|---|---|---|
| **Chatwoot** | **人の作業は無い。** タスク定義が `SMTP_ADDRESS`（`email-smtp.ap-northeast-1.amazonaws.com`）・`SMTP_PORT`（587）・STARTTLS・証明書の検証（`SMTP_OPENSSL_VERIFY_MODE=peer`）を環境変数で持ち、`SMTP_USERNAME`・`SMTP_PASSWORD` を Secret から読む（`services/chatwoot-*.yaml`）。**Secret はタスクの起動時に読まれる**ので、4.9.4 の後に DesiredCount を上げる（4.11）。既に動いているなら、`aws ecs update-service --region ap-northeast-1 --cluster comegin-prod --service comegin-prod-chatwoot-web --force-new-deployment`（worker も同じ。台数は変わらない） | 親のパラメータ `ChatwootMailerSenderEmail`（既定 `Chatwoot <no-reply@comegin.com>`） |
| **Mautic** | **管理画面で設定する**（環境変数では渡していない。`services/mautic-web.yaml` の冒頭）。右上の歯車 → **Configuration**（設定）→ **Email Settings**（メール設定）→ **Mail Send Settings** の **Email DSN** に、**Scheme** `smtp`・**Host** `email-smtp.ap-northeast-1.amazonaws.com`・**Port** `587`・**User** と **Password** に 4.9.4 の Mautic 用の値（Secrets Manager から人が写す。下）。Path・Options は空。**Save** の後に **Send test email**。`smtp` の Scheme は 587 で STARTTLS を使う（Mautic 7 は Symfony Mailer。`smtps` は 465 の暗黙の TLS で、ここでは使わない） | 同じ画面の **E-mail address to send mail from**・**Name to send mail as**（`@comegin.com` のアドレス。例 `info@comegin.com`） |

Mautic の画面に入れる値の取り出し方（画面に出るのは、そのときだけ。人のいない場所で行い、入れたら端末を閉じる）:

```bash
aws secretsmanager get-secret-value --region ap-northeast-1 --secret-id comegin/prod/mautic/SMTP_USERNAME --query SecretString --output text
aws secretsmanager get-secret-value --region ap-northeast-1 --secret-id comegin/prod/mautic/SMTP_PASSWORD --query SecretString --output text
```

- 送信元は **`comegin.com` のアドレスならどれでもよい**（ドメインごと検証済み）。返信を受けるなら、そのアドレスが Google Workspace に実在すること（`no-reply@` への返信は届かない）。
- 送信のすべてに、ドメインの既定の設定セット `comegin-prod`（TLS は必須・評判のメトリクス）が効く。

#### 4.9.6 apex の DMARC を設定する（SPF は足さなくてよい）

- **apex（`comegin.com`）の SPF に `include:amazonses.com` を足す必要は無い。** SES のメールは、エンベロープの送信元が MAIL FROM のサブドメイン `bounce.comegin.com` になり、SPF はそちらの TXT（`ses.yaml` が作る）で評価される。DMARC の SPF の照合は、サブドメインでも「緩い照合」で通る（公式: Complying with DMARC）。DKIM も `comegin.com` の Easy DKIM で通る。apex の SPF は Google Workspace のもののまま触らない（10 回の DNS 参照の上限を使わないため）。
- **DMARC の TXT は apex に 1 つ必要**（Gmail・Yahoo は一斉送信の送り手に DMARC を求め、無いと迷惑メールに入りやすい）。`comegin.com` は Google Workspace と共有なので、既にあるかを先に見る:

  ```bash
  dig +short TXT _dmarc.comegin.com
  ```

  無ければ、Route 53 のホストゾーン `comegin.com` に TXT を足す（まず監視だけの `p=none` から始め、集計レポートで SES と Workspace の両方が通ることを確かめてから `quarantine` に上げる）:

  ```
  名前: _dmarc.comegin.com   種類: TXT
  値:   "v=DMARC1; p=none; rua=mailto:<集計レポートを受けるアドレス>"
  ```

- **`aspf=s`（SPF の厳しい照合）を入れない。** 入れると、MAIL FROM がサブドメインの SES のメールが SPF の照合に落ちる（公式）。`adkim=s` も入れない。既にあるレコードにこれらがあれば外す。
- このレコードは CloudFormation の外（Workspace と共有するため）。設定スクリプトの段階 `apps` は、DMARC の TXT が無い・`aspf=s` があるときに、この節の手順を出して `yes` を待つ。

#### 4.9.7 送信を確かめる

- **サンドボックスのあいだ**: 宛先も検証済みでなければ届かない。確かめたいアドレスを一時的に検証する（SES のコンソール → **Verified identities** → **Create identity** → **Email address**。届いたメールのリンクを開く）。終わったら、その ID を消す。メールボックスシミュレーター（`success@simulator.amazonses.com`）への送信は、サンドボックスでも数に入らずに試せる。
- **Mautic**: 4.9.5 の **Send test email**（ログインしている管理者のアドレスに届く）。
- **Chatwoot**: 管理画面のパスワードの再設定のメールや、担当者への「新しい会話」の通知（4.17 の 5）が届くこと。届かないときは、Sidekiq（`chatwoot-worker`）のログで SMTP の応答（`535 Authentication Credentials Invalid` はユーザー名・パスワードの誤り、`554 Message rejected: Email address is not verified` はサンドボックスか送信元のドメインの誤り）を見る。
- 届いたメールのヘッダー（Gmail なら「メッセージのソースを表示」）で、`SPF: PASS`（`bounce.comegin.com`）・`DKIM: PASS`（`comegin.com`）・`DMARC: PASS` を確かめる。

#### 4.9.8 運用

- **受信サーバーへの TLS は必須（`SesTlsPolicy=REQUIRE`）**。TLS で繋がらない受信先には送らない（問い合わせの内容や氏名を平文で流さない）。届かない宛先が業務に要ると分かったら、`R1` の判断でデプロイの設定ファイルに `SesTlsPolicy=OPTIONAL` を書いてデプロイする。
- **送信の上限**（`SendQuota`）を超えると送信が拒否される。Mautic のキャンペーンで一斉に送るときは、上の `get-account` の上限を先に見る。上限の引き上げは SES のコンソールの **Account dashboard** から申請する。
- **SMTP 認証情報の入れ替え**: 新しい SMTP ユーザーを作る（4.9.3）→ Secret に入れる（4.9.4）→ Chatwoot は新しいデプロイ、Mautic は画面で入れ直す → 送信を確かめる → 古い SMTP ユーザーを IAM のコンソールで消す。
- バウンスと苦情を Mautic のコンタクトに返す経路は 4.9.9（ADR-30）。

#### 4.9.9 バウンスと苦情を Mautic の配信停止に返す（ses-feedback。ADR-30）

**流れ**:

```
SES（設定セット comegin-prod の送り先。BOUNCE・COMPLAINT だけ）
  → EventBridge（既定のバス。ルール comegin-prod-ses-feedback）
  → SQS（comegin-prod-ses-feedback。保持 4 日）
  → Lambda comegin-prod-ses-feedback（VPC の外）
  → Mautic の REST API（https://<MktHost>/api/*）
```

恒久的なバウンスは DNC の理由「バウンス」、苦情は理由「配信停止」。一時的なバウンスと、苦情の取り消し（`not-spam`）は何もしない。Mautic にそのアドレスのコンタクトが無ければ何もしない。動きとログの詳細は `backend/ses-feedback/README.md`。

**Chatwoot のメールも対象になる**: 設定セット `comegin-prod` はドメイン `comegin.com` の既定なので（4.9.5）、Mautic のメールだけでなく、Chatwoot の返信・会話の記録のメールへのバウンスと苦情も ses-feedback に流れる。その宛先が Mautic のコンタクトにあれば、Mautic でも配信停止（DNC）になる（キャンペーンの宛先から外れる。届かない・迷惑と言われた宛先にお知らせを送らない、保守的な扱い）。

**夜間の停止とキューの再試行**: Mautic は 0 時〜7 時 50 分に止まる（4.11）。そのあいだの 503・接続の失敗は、Lambda が失敗として返し、メッセージはキューに残って **30 分ごと**に届き直す。**24 回**（約 12 時間）受け取っても処理できないものは、置き場（`comegin-prod-ses-feedback-dlq`。保持 14 日）に移る。401・403・408・429 とトークンの取得の失敗も同じ扱い（権限や Secret を直せば通る）。EventBridge がキューに送り込めなかったイベントも、同じ置き場に入る。

**1. デプロイする**（人。`node cloud/deploy.mjs`。4.2）。`ses.yaml` の送り先・`services/ses-feedback.yaml`・Secret 2 個（値なし）が作られる。

**2. Mautic の API 認証情報を作る**（人・画面。**管理者で**ログインする）: 右上の歯車 → **API Credentials** → **New** → Authorization Protocol `OAuth 2`・Name `ses-feedback`・Redirect URI `https://localhost`（必須の欄だが使わない）→ 保存 → 一覧の **Public Key**（クライアント ID）と **Secret Key**（シークレット）を使う。

- **ses-feedback 専用にする**（ほかの認証情報と共有しない。片方を失効しても、もう片方を止めないため）。Mautic の client_credentials の権限は、作った管理者のロールになり、絞れない（`onprem/README.md` の「本番の MCP」）。

**3. Secret に入れる**（人・端末。値はシェルの履歴に残さない）:

```bash
read -rs SECRET_VALUE   # Public Key を貼って Enter（画面に出ない）
aws secretsmanager put-secret-value --region ap-northeast-1 --secret-id comegin/prod/ses-feedback/MAUTIC_CLIENT_ID --secret-string "$SECRET_VALUE"
read -rs SECRET_VALUE   # Secret Key
aws secretsmanager put-secret-value --region ap-northeast-1 --secret-id comegin/prod/ses-feedback/MAUTIC_CLIENT_SECRET --secret-string "$SECRET_VALUE"
unset SECRET_VALUE
```

- 値を入れる前に届いたイベントは、関数が失敗して（`ses-feedback-errors` のアラーム）キューに残り、値を入れた後の届き直しで処理される。
- **値を入れ替えたとき**: Lambda は起動している環境が値を持ち続ける。古い認証情報は、新しい値での動作を確かめてから消す（古い値が消されていれば、トークンが取れず失敗として返るので、イベントは失われない）。すぐに読み直させるには `node cloud/deploy.mjs` でのデプロイか、環境が入れ替わるのを待つ。

**4. 動いたことを確かめる**（人。**8 時〜24 時の Mautic が動いているあいだに**）:

1. 本番の Mautic で、テスト用のコンタクトを作る（メール `bounce@simulator.amazonses.com`。コンタクトが無いと何も付かない）。
2. SES のメールボックスシミュレーターに送る（送信元は検証済みのドメインのアドレス。ドメインの既定の設定セットが効くので、指定しない。シミュレーターは、サンドボックスでも使え、バウンス率に数えない）:

   ```bash
   aws sesv2 send-email --region ap-northeast-1 \
     --from-email-address info@comegin.com \
     --destination 'ToAddresses=bounce@simulator.amazonses.com' \
     --content '{"Simple":{"Subject":{"Data":"ses-feedback test"},"Body":{"Text":{"Data":"test"}}}}'
   ```

3. 数分後、コンタクトに「連絡しない」（理由はバウンス）が付き、ログに `"outcome":"dnc"` が出ることを確かめる（ログに宛先のアドレスは出ない）:

   ```bash
   aws logs tail /aws/lambda/comegin-prod-ses-feedback --region ap-northeast-1 --since 15m
   ```

4. 終わったら、テスト用のコンタクトを消す。苦情も確かめるなら、`complaint@simulator.amazonses.com` で同じことをする（理由は配信停止）。

**置き場にたまったとき**（アラーム `comegin-prod-ses-feedback-dlq`）:

1. 原因を直す。ログの `outcome` と `status` を見る: `unavailable` で `status` が 400・401・403 なら Secret の値か Mautic の認証情報、`status` が無い・5xx なら Mautic の停止や不調。ログに何も無ければ、EventBridge がキューに送り込めなかった分（メッセージの属性 `ERROR_CODE` を見る）。
2. 置き場のメッセージを元のキューに戻す（Mautic が動いているあいだに）:

   ```bash
   ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
   QUEUE_ARN="arn:aws:sqs:ap-northeast-1:${ACCOUNT_ID}:comegin-prod-ses-feedback"
   aws sqs start-message-move-task --region ap-northeast-1 --source-arn "${QUEUE_ARN}-dlq" --destination-arn "$QUEUE_ARN"
   ```

- 置き場のメッセージは、キューに入った時から 14 日で消える。消えても、SES のアカウント単位の抑制リストが以後の送信を止める（Mautic の DNC は付かないので、必要なら人が画面で付ける）。
- **メッセージの本文には宛先のメールアドレスが載る。** 中身をチャットや Issue に貼らない。

### 4.10 マイグレーションとアプリの初期設定

**移行を Web のタスクの起動処理に入れない**（タスクが複数起動すると並行して走るため。TA-06 の 3.3）。製品ごとに、次のとおりにする。
RunTask でサービスのタスク定義のコマンドを上書きする場合の書式（Chatwoot の例）:

```bash
# 変数を用意する（4.8 と同じ関数。関数の定義と変数の設定は行を分ける。端末を開き直したら、ここからやり直す）
REGION=ap-northeast-1
OUT() {
  aws cloudformation describe-stacks \
    --region "$REGION" \
    --stack-name comegin-prod \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" \
    --output text
}
CLUSTER=$(OUT ClusterName)
SUBNETS=$(OUT PrivateSubnetIds)
CHATWOOT_SG=$(OUT ChatwootWebSecurityGroupId)
# 3 つとも空でないことを確かめてから進む（認証切れ・別アカウント・権限不足でも空になる）
echo "CLUSTER=$CLUSTER SUBNETS=$SUBNETS CHATWOOT_SG=$CHATWOOT_SG"

TASK=$(aws ecs run-task --region "$REGION" --cluster "$CLUSTER" --launch-type FARGATE --task-definition comegin-prod-chatwoot-web \
  --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$CHATWOOT_SG],assignPublicIp=DISABLED}" \
  --overrides '{"containerOverrides":[{"name":"chatwoot","command":["bundle","exec","rails","db:chatwoot_prepare"]}]}' \
  --query 'tasks[0].taskArn' --output text)
aws ecs wait tasks-stopped --region "$REGION" --cluster "$CLUSTER" --tasks "$TASK"
aws ecs describe-tasks --region "$REGION" --cluster "$CLUSTER" --tasks "$TASK" --query 'tasks[0].containers[0].exitCode'   # 0 であること
```

| サービス | 手順 |
|---|---|
| **Chatwoot** | 上の `db:chatwoot_prepare`（entrypoint は `docker/entrypoints/rails.sh` のまま、`command` だけ上書き）。**初回とイメージを更新するたびに、サービスを起動する前に実行する。** Webhook（オンプレの n8n。`10.99.0.2:5680`）を送れるよう、タスク定義に `SAFE_FETCH_ALLOW_PRIVATE_NETWORK=true` を入れてある（宛先ごとの許可が無いので、Chatwoot の SG の出口を 443・587・RDS・Valkey・`10.99.0.2:5680` だけに絞っている。`network.yaml`）。 |
| **admin-auth** | **運用の Lambda で行う**（4.19。RunTask は使わない）。① `{"action":"migrate"}`（許可リストの初期値も入る）② `{"action":"register-alb-client"}`。**① のあとでないと、ログインの判定が 500 になる** |
| **Mautic** | **RunTask は要らない。** 公式の entrypoint が、インストール済み（`config/local.php` に `db_driver` と `site_url` がある）なら、web ロールの起動のたびに `doctrine:migrations:migrate` を実行する。未インストールのあいだは何もせず、cron は**インストールが終わるまで待つ**。初回は、`mautic-web` を起動し、ログインした管理者がブラウザで `https://<MktHost>/installer` を開いてインストールする（`/installer` は OIDC の内側）。`local.php` は EFS の `config` に保存され、再起動で消えない。CLI でするなら ECS Exec（`su -s /bin/sh www-data -c 'cd /var/www/html && php ./bin/console mautic:install https://<MktHost> --admin_email=<…> --admin_password=<…>'`。未検証）。管理者のパスワードは Secrets Manager に置かず、インストール時に人間が決める。**信頼するプロキシ（ALB）は、派生イメージの entrypoint が起動のたびに `config/parameters_local.php` に書く**（`MAUTIC_TRUSTED_PROXIES` から。環境変数だけでは Mautic が読まない。`cloud/images/mautic/comegin-entrypoint.sh`）。インストールの前に効いているので、`site_url` は `https://` で保存される（インストール後に「設定 > システム設定」の Site URL が `https://<MktHost>` であることを確かめる）。インストーラーの DB 接続も派生イメージで TLS にしてある（Dockerfile の 3）。**DB の画面のパスワードを空のまま送らない**（上流 7.2 の不具合。2026-10-29 に本番で起きた）: 接続の確認は環境変数の値で補って通るが、`config/local.php` には空のパスワードを保存するため、次のテーブルの作成が `[1045] Access denied … (using password: NO)` になる。起きたら、ECS Exec で `local.php` の `db_password` を環境変数 `MAUTIC_DB_PASSWORD` の値に書き直してから `/installer/step/1.1` を開く（DB の画面からやり直すとまた空で保存される）。**インストール後に管理画面で行う設定**（開発は `backend/mautic-system/dev/setup` が同じことをする。`setup/README.md` の「Webhook の送り先と SSRF 対策」）: ①設定 > Webhook 設定 の「キューモード」を `command_process`（送るのは mautic-cron の毎分の `mautic:webhooks:process`。派生イメージの cron に入れてある）②同じ画面の「私設アドレスの許可」に **`10.99.0.2` だけ**（範囲では許可しない）③「失敗での自動停止」は無効にしない ④設定 > システム設定 > CORS 設定 に本番の公開サイトのオリジンだけ（「ドメインを制限する」は Yes のまま）。 |
| **Strapi・n8n（オンプレ）** | オンプレで動かす（ADR-21）。起動時に自分で RDS の `strapi`・`n8n` データベースを移行する。WireGuard が張れていて、4.8 のパスワードを渡してから起動する。 |

**移行が失敗したら、サービスのイメージを更新しない**（古いイメージのまま動かし続ける）。

#### n8n の AWS の資格情報（SNS への発行）

オンプレの n8n の AWS ノードには、IAM ユーザー `comegin-<env>-onprem-n8n-sns` のアクセスキーを入れる（4.5 で発行）。キーを `~/.config/comegin/setup/prod.conf` の `AWS_ACCESS_KEY_ID`・`AWS_SECRET_ACCESS_KEY` に書いて `node setup/setup.mjs --target prod --only n8n-prod` を実行すると、provision が AWS の資格情報「AWS SNS 発行（アクセスキー）」（認証は**アクセスキー**、リージョンは `ap-northeast-1`）を作り、ワークフローの SNS ノードに割り当てる（エディターで手で作らない。`onprem/README.md` の「本番の n8n」）。ハートビートの HTTP Request ノード（`PutMetricData`）も同じ資格情報で署名する（次の節）。
前回の Assume Role・Use System Credentials・`N8N_AWS_SYSTEM_CREDENTIALS_ACCESS_ENABLED` は使わない（ロール `sns-publisher` は無い）。引き受けや購読の変更の権限は、このユーザーに無い（2 トピックへの `sns:Publish` と、名前空間 `ComeGin/OnpremN8n` への `PutMetricData` だけ。TA-04 の 1 節）。

#### n8n のスケジュール実行のハートビート（TA-05 の 4 節の項目 3）

n8n 自身は止まったことを知らせられないので、n8n は 5 分ごとに生存信号を **送るだけ** にして、止まったかの判定は CloudWatch のアラーム `comegin-<env>-onprem-n8n-schedule-heartbeat`（`observability.yaml`）が行う（欠損を違反として扱う）。

| n8n の `ops_settings` | 値 | 注意 |
|---|---|---|
| `heartbeatEnabled` | 既定 `false`。`true` にして初めて送る | `false` のあいだは信号が無いので、アラームは ALARM のまま（開発環境の n8n では `false` のまま） |
| `heartbeatNamespace` | `ComeGin/OnpremN8n` | 親スタックの出力 `N8nHeartbeatNamespace` と一致させる。ずれると IAM の条件で `AccessDenied` になり、アラームが欠損で発火する |
| メトリクス名・値 | `ScheduleHeartbeat`・1 | `observability.yaml` のパラメータ `N8nHeartbeatMetricName` と一致させる |
| ディメンション | **付けない** | 付けるとアラームのメトリクスに合わず、欠損のままになる |
| リージョン・送信先 | `ap-northeast-1` の CloudWatch（`PutMetricData`） | |

有効にする順序: ①スタックをデプロイする（アラームは信号が無いので ALARM から始まる）→ ②アクセスキーを発行して n8n の資格情報に入れる（4.5）→ ③`heartbeatEnabled` を `true` にして、ハートビートのワークフローを公開する → ④アラームの状態が `OK` に戻り、復旧の通知が `comegin-ops-alert` に届くことを確かめる。

**③ と ④ の画面での操作（本番の n8n 2.39。人が行う）**

1. オンプレ機のブラウザで `http://127.0.0.1:5679` を開き、オーナーでログインする。メールは `ADMIN_EMAIL`。パスワードは自分の端末で `node setup/setup.mjs --target prod --show N8N_OWNER_PASSWORD` を実行して見る（Claude Code の `!` では実行しない。値が会話に残る）。
2. 左のサイドバーの **Overview** → **Data tables** → `ops_settings` を開き、key が `heartbeatEnabled` の行の `value` を **`true`** にする。小文字だけで、引用符と空白は入れない。分岐「ハートビートが有効か」は、値を文字列 `"true"` と大文字小文字を区別して厳密に比べる。`True`・前後の空白・行が無い場合は、何も送らない。同じ表の `heartbeatNamespace` が `ComeGin/OnpremN8n` であることも見る。
3. **Workflows** →「n8n スケジュール実行のハートビート」を開き、公開する前に **Execute workflow** で 1 回だけ手で動かす（下の表で結果を見分ける）。
4. エディターの右上の **Publish** で公開する（n8n 2.x では、以前の Active の切り替えが Publish に変わった）。以後 5 分ごとに送る。
5. **5〜15 分**でアラームが `OK` になり、`comegin-ops-alert` を購読しているメールに OK の通知が届く。3 期間すべてが欠けたときにだけ ALARM になる設定なので、最初の 1 点が届けば OK に戻る（逆に、止まってから ALARM になるまでは 15 分かかる）。最後に `node setup/setup.mjs --target prod --only n8n-prod --check` で、ハートビートの `!` 警告が消えたことを確かめる。

| 手で動かした結果 | 意味 |
|---|---|
| 4 つのノードがすべて緑で、`CloudWatch に PutMetricData` の出力に `PutMetricDataResponse`（`RequestId`）がある | 成功 |
| 「ハートビートが有効か」で false の側に流れ、PutMetricData まで進まない | 値が `"true"` になっていない（大文字が混じっている・空白がある・保存されていない） |
| PutMetricData が 403 `AccessDenied` | `heartbeatNamespace` の綴りが違う、または資格情報のキーが別のユーザーのもの（4.5） |
| PutMetricData が `InvalidClientTokenId`・`SignatureDoesNotMatch` | キーが無効（Inactive・削除済み）、またはシークレットが違う |

- このワークフローは `saveDataSuccessExecution: none` にしてあり、**成功した実行は Executions の一覧に残らない**（5 分ごとの記録で DB が膨らまないように）。一覧が空なら正常で、失敗したときだけ記録が残る。動いているかは CloudWatch で見る（読み取りだけ）:

  ```bash
  aws cloudwatch get-metric-statistics --region ap-northeast-1 --namespace ComeGin/OnpremN8n \
    --metric-name ScheduleHeartbeat --statistics SampleCount --period 300 \
    --start-time "$(date -u -d '-30 min' +%FT%TZ)" --end-time "$(date -u +%FT%TZ)"   # 5 分ごとに SampleCount 1
  ```

- **2026-11-02 の例**: アラームは 2026-10-27 のデプロイから ALARM のままで、名前空間 `ComeGin/OnpremN8n` のメトリクスは 0 件だった（`heartbeatEnabled` が `false` のままで、一度も送っていなかった）。上の手順で有効にすると、20:45 JST から 5 分ごとにデータ点が届き、20:49 に OK になった。

### 4.11 DesiredCount を上げる順

1 つ上げるたびに、4.13 の確認と、CloudWatch のアラームが鳴っていないことを見る。`samconfig.toml` の `parameter_overrides` に書いてデプロイする。

| 順 | サービス | 条件・注意 |
|---|---|---|
| 1 | `ChatwootWebDesiredCount=1` → `ChatwootWorkerDesiredCount=1` | `db:chatwoot_prepare` のあと。SMTP の Secret を入れてから。コマンドは 4.17 の「前提」。**Webhook の送信先（4.2.1）は、オンプレの n8n の受け口が起動してから設定する** |
| 2 | `MauticWebDesiredCount=1` → `MauticCronDesiredCount=1` | イメージと初期設定のあと。**cron は 1 に固定**（2 つ動くとキャンペーンとメールが二重になる） |

**夜間の停止（2026-10-26。ユーザーの決定。2026-11-25 に 4 つとも 0 時〜7 時 50 分にした）**: `mautic-web`・`mautic-cron`・`chatwoot-web`・`chatwoot-worker` を、毎日 0 時に 0 台にして 7 時 50 分に DesiredCount に戻す（日本時間。各サービスのテンプレートの `NightlyStopScalableTarget`。Application Auto Scaling のスケジュール）。
- **4 つとも止める理由（2026-11-25。ユーザーの決定）**: 費用を下げるため（月 $39 前後下がる。3.1）。2026-11-12〜11-24 は、改善ループの定期実行が Chatwoot を読み書きするため Chatwoot と mautic-web を止めていなかった。その衝突は、Chatwoot・Mautic を使う定期実行を**手動にする**ことで避けた（`daily-observe-conversations`・`daily-miswrite-check`・`daily-observe-analytics`。8 時以降に監視アプリの「手動で起動」で動かす。実行記録・ジョブの画面の上の「毎日の運用」に並ぶ。`daily-propose` の `after` からは会話と集計を外した。`ops/README.md`）。本番の n8n の `weekly-inquiry-inventory`（月曜 7 時に Chatwoot を読む）も手動にする（`onprem/README.md`）。
- **再開を 7 時 50 分にしている理由**: タスクの起動とヘルスチェック（数分）を終えて、8 時に受け付けを始めるため。公開サイトは 0 時〜8 時を受付時間外として扱う（`frontend/verdant-virgo/src/modules/service-hours`。時刻を変えるときは一緒に直す）。
- **夜間の影響**: 公開サイトの無料相談のフォームは送信ボタンを押せなくして受付時間外の案内を出し、チャットはウィジェットを読み込まずに案内を出す（配布ファイルのある記事のお知らせメールの登録も同じ〈2026-12-28。ダウンロードはできる〉。確認のメールの停止・再開のリンクも、この時間は開けない。夜間の申し込みは取りこぼす。預かって朝に送る仕組みは作らない。設計は `docs/superpowers/specs/2026-11-25-night-stop-chatwoot-mautic-design.md`）。Mautic の API・FAQ ボットも使えない。**メールは夜間でも読める形にする**（2026-11-25。`mautic-prod:night-email`）: ①〔2026-12-24 に改めた。ADR-36〕~~記事などへのリンクを Mautic の `/r/` で中継しない（Disable trackable urls。流入は UTM で GA4 が測り、当時は Mautic のクリック数を指標に使っていなかった）~~ → **「Disable trackable urls」を No に戻し、メールのリンクを Mautic の `/r/` で中継する**。キャンペーンの自動送信の効果を Mautic のクリックで数えるため（`EMAIL-click-rate`。改善ループの `email_campaign` の主な指標。DA-02 の 4.2）。**夜間（0:00〜7:50）に押されたリンクは 503 になり、クリックにも数えられないことを受け入れる**（ユーザーの決定。送信は 8:00〜23:00（23 時台は送らない）なので、押されるのは大半が昼。流入は UTM でも GA4 が測る）。済んだら `MAUTIC_PROD_TRACKABLE_URLS_DONE=yes`（`mautic-prod:trackable-urls`）②配信停止の文言（`{unsubscribe_text}`）に、0 時〜8 時は止まっていることと、`kamegin4@comegin.com` への返信でも受け付けることを書く（特定電子メール法の配信停止の連絡先の表示にもなる。campaign-planner のメールは本文にこのトークンを必ず入れ、control-plane のフックが検査する）。それでも、夜間に配信停止のリンク（List-Unsubscribe のワンクリックを含む）を押すと 503 になり、開封の計測の画像は数えられない。n8n（I-11）への Webhook・リードの通知（R3）・キャンペーン・セグメントの更新と、Chatwoot の Webhook（I-12）・メールは 7 時 50 分以降にまとめて処理される。ALB は正常なターゲットが無いので 503 を返す（アラームの対象から外してある）。
- 止める・戻す時刻は親のパラメータ `NightlyStopSchedule`・`NightlyStartSchedule`（cron 式）・`NightlyStopTimezone`、止めないなら `NightlyStopEnabled=false`（4 つに同じ値を渡す）。**DesiredCount が 0 のサービスには作らない**（朝に勝手に起動しないため）。
- **時刻は `samconfig.toml` に引用符で囲んで書く**: `"NightlyStopSchedule=\"cron(0 0 * * ? *)\"",`・`"NightlyStartSchedule=\"cron(50 7 * * ? *)\"",`（`samconfig.toml.example` のとおり）。本番のスタックは 2026-10-26 からの 22 時〜8 時の値を持っているので、書かないとテンプレートの既定値（0 時〜7 時 50 分）が届かず 22 時に止まる。囲まないとデプロイが失敗して戻される（2 節の「重要」。どちらも 2026-11-25 に起きた）。
- 台数を変えるのは Application Auto Scaling で、CloudFormation の DesiredCount は昼の台数のまま。**デプロイは 8 時〜24 時に行う。切り替え（`NightlyStopEnabled`・DesiredCount・時刻の変更、4 つにする 2026-11-25 の変更の最初のデプロイ）は、変える前の時刻でも動いているあいだ（2026-11-25 の変更なら 8 時〜22 時）に行う**。夜間に行うと、①`NightlyStopEnabled=false` にしたり、スケジュールを消したり、DesiredCount を 0 にしたりすると、スケジュールが消えてもタスクの数は 0 のまま残り、朝になっても起動しない（CloudFormation は変わっていない DesiredCount を送り直さない見込み）②DesiredCount を変えると、最小と最大がすぐ昼の台数になり、その夜は止まらない。①になったら `aws ecs update-service --region ap-northeast-1 --cluster <ClusterName> --service comegin-prod-<svc> --desired-count 1` で CloudFormation の値に戻す（設定スクリプトの chatwoot-prod・mautic-prod もこの手順を案内する）。夜間にほかの変更だけを `sam deploy` しても、止めたタスクが起きるかは未確認（起きても次の 0 時に止まり直す）。
- 実行中のタスク数のアラームは「希望の数 − 実行中の数」なので、夜間（希望 0）は鳴らない。**①で 0 台のまま残ったときは、どのアラームも鳴らない**（希望が 0。ALB の 5xx の比率は ALB 自身の 503 を除き、正常でないターゲットの数はターゲットが無いので 0）。気づけるのは設定スクリプトの `--check`（chatwoot-prod・mautic-prod の「動いているタスクが 0」。8 時を過ぎても 0 なら①）と、朝の公開サイトの送信の失敗だけ。
- Application Auto Scaling は、サービスにリンクされた IAM ロール（`AWSServiceRoleForApplicationAutoScaling_ECSService`）を使う。初回のデプロイで自動で作られる（デプロイの主体に `iam:CreateServiceLinkedRole` が要る）。

**Aurora Serverless v2 の最大 ACU を変えるとき**: `max_connections` は最大 ACU から決まり（2 ACU で 100 前後〈MySQL〉）、**インスタンスを再起動するまで反映されない**（静的なパラメータ）。`MysqlMaxCapacity`・`PostgresMaxCapacity` を変えて `sam deploy` した後、`aws rds reboot-db-instance --db-instance-identifier comegin-prod-mysql-1`（PostgreSQL は `comegin-prod-postgres-1`）を人が実行する（数十秒止まる）。張り付きは `ACUUtilization` のアラーム（`alarms.yaml`）で知る。Mautic（Apache）の同時処理数の既定は 150 で、2 ACU の接続数の上限を超えうる。`/mtc/event` が多いときに接続が足りなくなったら、最大 ACU を上げる。

consent-api と admin-auth は Lambda（ADR-26）で DesiredCount を持たない。`sam deploy` の時点で ALB から呼ばれる（4.18・4.19）。**admin-auth は 4.19 の migrate と登録が済むまで、管理画面に誰も入れない**（Chatwoot・Mautic を起動する前に済ませる）。
`mautic-web` と `mautic-cron` の DesiredCount は 0 か 1 しか受け付けない（テンプレートが拒否する）。
WireGuard の EC2 は DesiredCount の対象ではない（常時 1 台。4.2.1）。オンプレの Strapi・n8n の起動は、ここの対象外（`onprem/` の README）。

### 4.12 イメージの更新

1. 新しいイメージを ECR に置く（4.7。連番を上げた新しいタグを `cloud/samconfig.toml` に書き、`node cloud/images/build-push.mjs <chatwoot|mautic>` で push する）。**デプロイは push の後**（ECR に無いタグをデプロイすると、動いているサービスがタスクを起動できず、サーキットブレーカーで親スタックごと `UPDATE_ROLLBACK` になる）。
2. **DB のスキーマが変わる製品（Chatwoot・Mautic）**（Mautic は RunTask ではなく、mautic-web の起動時に entrypoint が移行する〈4.10〉。移行が長いとヘルスチェックの猶予〈180 秒〉を超えて途中で入れ替えられるので、版を上げるときは、その間だけ親のパラメータ `MauticWebHealthCheckGracePeriodSeconds`〈例 1800〉をデプロイの設定ファイルに書いて延ばし、移行が終わったら戻す。ECS Exec で `php bin/console doctrine:migrations:migrate` を先に済ませてもよい）: 先にそのサービスを `DesiredCount=0` にして、新しいタグでデプロイする（タスク定義の新しいリビジョンができる）。マイグレーションの RunTask（4.10）が成功したら、`DesiredCount=1` に戻してデプロイする。止まっている間は、その製品の機能が止まる。
3. **スキーマが変わらない更新**: 手順 1 で新しいタグを push した後に、`node cloud/deploy.mjs` でデプロイするだけ（ローリング更新。サーキットブレーカーが、新しいタスクの起動が失敗し続けたときに直前に戻す。push の前にデプロイすると、この巻き戻しで親スタックごと戻る）。
4. Strapi と n8n の更新は、オンプレで行う（ADR-21。`onprem/` の README）。このスタックの対象外。
5. **4.13 の確認をデプロイごとに行う。** 製品を更新すると訪問者向けのパスが変わりうる。許可リスト方式なので、変わると機能が止まる側に倒れる（管理画面が開く側には倒れない）。
6. **admin-auth（Lambda）**: `node cloud/deploy.mjs` のあと、スキーマが変わる版なら運用の Lambda で `{"action":"migrate"}` を呼ぶ（4.19）。

### 4.13 デプロイ後の確認

```bash
# 訪問者向け: 認証なしで 200（パスは edge.yaml の許可リスト）
curl -s -o /dev/null -w '%{http_code}\n' https://<ChatHost>/widget                      # 200 か製品の応答（Chatwoot のウィジェット）
# ウィジェットの JS（/vite/assets/*。edge.yaml のルール 103）。302 なら認証の内側に落ちていて、ウィジェットが空になる
curl -s "https://<ChatHost>/widget?website_token=<website_token>" | grep -o '/vite/assets/widget-[^"]*\.js' | head -1 \
  | xargs -I{} curl -s -o /dev/null -w '%{http_code}\n' "https://<ChatHost>{}"           # 200

# Chatwoot の API はヘッダー api-access-token（ハイフン）で通る。api_access_token（アンダースコア）は ALB が捨てて 401 になる
curl -s -o /dev/null -w '%{http_code}\n' -H 'api-access-token: <トークン>' https://<ChatHost>/api/v1/profile   # 200
curl -s -o /dev/null -w '%{http_code}\n' https://<ConsentHost>/v1/consent               # 200（同意の状態の取得）

# 機械向けの API: トークン無しでは製品側が拒否する（401）
curl -s -o /dev/null -w '%{http_code}\n' https://<ChatHost>/api/v1/accounts/1/conversations
curl -s -o /dev/null -w '%{http_code}\n' https://<MktHost>/api/contacts

# 管理画面: 302 で auth. に飛ぶ（200 が返ったら認証が外れている。最優先で直す）
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' https://<ChatHost>/app/
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' https://<MktHost>/s/login

# 許可リストの外は閉じている
curl -s -o /dev/null -w '%{http_code}\n' https://<ConsentHost>/healthz                  # 404（/healthz は外に出さない）
curl -s -o /dev/null -w '%{http_code}\n' https://<ConsentHost>/                         # 404

# cms.・n8n.（ADR-21）と stats.（ADR-25）はもう無い。DNS にレコードが無いこと（名前が引けない）を確かめる
dig +short cms.comegin.com
dig +short n8n.comegin.com
dig +short stats.comegin.com
```

**Strapi のメディア（オンプレの Strapi から）**: 管理画面で画像を 1 枚アップロードし、署名付き URL（有効 1 時間）で取得できること。S3 のバケットが非公開のままであること（バケットのパブリックアクセスのブロックが全部オンであること）。アップロードは IAM ユーザー `onprem-strapi-media` のキーで行われる（CloudTrail で確かめられる）。

**WireGuard**: 4.2.1 の確認（`latest handshake`、RDS への接続、Webhook の疎通）。Mautic・Chatwoot の管理画面から Webhook を試し送信して、オンプレの n8n に届くこと。EC2 の `sudo nft list ruleset` で forward の許可が、戻りの通信（`ct state established,related accept`）と新しい接続の 2 行の、計 3 行だけであること。

**ハートビートのアラーム**（ともに ops トピックへ。ALARM と OK の両方で通知。5 分 × 3 期間・欠損は違反。`HeartbeatAlarmActionsEnabled` を共有）:

| アラーム | 名前空間・メトリクス | 送り手 | 見るもの |
|---|---|---|---|
| `comegin-<env>-onprem-heartbeat` | `ComeGin/Onprem`・`Heartbeat` | 監視アプリ（IAM ユーザー `comegin-prod-control-plane` のキー。4.5.2。常駐は runbook の P14） | 監視アプリ（改善ループ）の停止、オンプレの全滅 |
| `comegin-<env>-onprem-n8n-schedule-heartbeat` | `ComeGin/OnpremN8n`・`ScheduleHeartbeat` | オンプレの n8n（`onprem-n8n-sns` のキー。4.10） | n8n のスケジュール実行の停止（問い合わせの棚卸しなど） |

ブラウザで: 管理画面（`chat.`・`mkt.`）の URL を開くと Google のログインに転送され、許可リストに載っているアカウントだけが入れること、ALB のセッションが 12 時間であること。
`/oauth2/idpresponse` の登録が足りないと、ログインのあとで ALB がエラーを返す（`ALB_PROTECTED_HOSTS` とリスナールールのホストを一致させる）。

### 4.14 Astro の配信

ビルドはオンプレで行い、配信（同期と無効化）は人間が承認して実行する（ADR-15。`DeployPolicyArn` を付けた主体で）。**同期 → 無効化の順を入れ替えない**（逆にすると更新が一巡遅れる）。

**この節の手順 1〜5 は `node cloud/deploy-site.mjs` が 1 本で行う（2026-11-19）。** 人がオンプレの端末で実行する（Claude Code の実行環境では実行しない）。

**監視アプリの配信の項目を待たずに配るときは、先に `node cloud/build-site.mjs` で本番用にビルドする（2026-11-21）。** 下の「ビルドの前提」を 1 本で守るためのもの。

- 前提を確かめる: チェックアウト（`SITE_BUILD_CHECKOUT`。空なら `CONTROL_MAIN_CHECKOUT`）が作業ツリーと重ならない・`frontend/verdant-virgo/.env.production` がある（中身は読まない）・同じチェックアウトで astro・lhci が動いていない（動いていれば止める）。JST 0〜8 時（監視アプリの夜のジョブの時間帯）は `yes` を待つ
- `git fetch` して、HEAD が `origin/main` と違えば、未コミットの変更が無いことを確かめて `yes` で `checkout --detach origin/main`
- `yes` で `pnpm install --frozen-lockfile`・`pnpm build`。夜のビルド（`published-article-check`）と同じく `BUILD_COMMIT_SHA`（HEAD）を渡すので、`dist/_build.json` が入る（2 本目の同期の `--delete` で公開中の `_build.json` を消さない）。環境変数は許可リスト（`PATH`・`HOME`・プロキシなど）だけを渡し、端末に export された開発の値が `.env.production` より優先されないようにする
- できた `dist` を `deploy-site.mjs` と同じ手順 2-0〜2-5 で確かめ、`_build.json` の commit が HEAD と同じことも確かめる。通れば `<CONTROL_DATA_DIR>/deploy-manual/<コミット 12 桁>-<UTC の日時>/dist` に写す（配るまでの間に夜のジョブがチェックアウトの `dist/` を作り直しても中身が変わらないように。新しい 3 つだけ残す）
- 最後に `node cloud/deploy-site.mjs --dist <写した dist>` を出し、`yes` ならそのまま起動する。`deploy-site.mjs` を引数なしで実行したときも、この写しが候補に出る（監視アプリの写しの次）
- `--check` は確かめるだけ（`git fetch` だけ。ビルドしない）。Lighthouse は測らない（夜のビルドの `pnpm lh` と違う）。手で配っても監視アプリの「最後に確かめた配信」は進まないので、次の 00:00 の `published-article-check` が同じ内容の配信の項目を作ることがある（そのまま確かめて閉じてよい）

- 配る `dist` は候補から番号で選ぶ（監視アプリの写し〈新しい順〉→ main のチェックアウトの `dist`）か、`--dist <絶対パス>` で指定する。**監視アプリの配信の項目があるなら、項目に出た `dist`（監視アプリの写し）を配る。** 項目の「実行した」は公開サイトの `/_build.json` のコミットで確かめるが、`_build.json` は夜のビルドの `dist` にだけ入る。手でビルドした `dist` を配ると、2 本目の同期の `--delete` で公開中の `_build.json` が消え、項目を確かめられなくなる（スクリプトは警告して `yes` を待つ）
- 値は `prod.conf` から読む（`PUBLIC_SITE_URL`・`CALCOM_LINK`・`GA4_MEASUREMENT_ID`・`SITE_BUILD_CHECKOUT`〈空なら `CONTROL_MAIN_CHECKOUT`〉・`CONTROL_DATA_DIR`・`CONTROL_DEPLOY_*`）。バケット名とディストリビューション ID が `prod.conf` に無ければ、管理者のプロファイル（`--admin-profile`。既定 `comegin-prod-admin`）で手順 1 の出力を読む
- 手順 2-0〜2-5 を確かめ、通らなければ止める。main のチェックアウトの `dist` を選び、チェックアウトが `origin/main` と違うか `dist` が古いときだけ、`checkout --detach origin/main` と `pnpm install --frozen-lockfile`・`pnpm build` を `yes` で行える（夜のジョブが同じチェックアウトを使う 0〜8 時は避ける）
- **入力待ち（`yes` 以外なら何もせずに終了コード 3）**: `dist` の選択・チェックアウトを合わせる・ビルドし直す・警告（`_build.json` が無い・`origin/main` より古いビルド）・配信の実行・`aws sso login`（セッションが切れているときだけ）・`aws sso logout`
- 主体が配信用（`AWSReservedSSO_ComeginProdDeploy_…`。または IAM ユーザー `comegin-prod-deploy`）でなければ止める。同期 2 本と無効化の後、公開サイトの `build-info.json` が配ったビルドに変わるまで最長 10 分待ち（配信用の主体は `GetInvalidation` を持たないので、公開サイトの側で待つ）、`sitemap-0.xml`・`robots.txt`・`_build.json` を確かめる（手順 5）
- **記事の動画（`/files/<ハッシュ>/<名前>.mp4`。Strapi の部品 `shared.video` をビルドが `dist/` に取り込んだもの。2026-12-25）は、同期のコマンドを変えずに配る。** Content-Type は `aws s3 sync` が拡張子から `video/mp4` にし、Cache-Control はほかの配布ファイル（zip・PDF）と同じ 2 本目の `public,max-age=0,must-revalidate`。**CloudFront は Range のリクエストを既定で受け（`Managed-CachingOptimized` のまま）、206 で返すので、シークに追加の設定は要らない。** `deploy-site.mjs` は `dist` に mp4 があれば、手順 5 でその 1 本を `Range: bytes=0-0` で読み、206 と `video/mp4` を確かめる（違えば ✗。Content-Type が違うときは、その 1 本だけ `aws s3 cp <dist のファイル> s3://<バケット>/files/… --content-type video/mp4 --cache-control public,max-age=0,must-revalidate` で上げ直して無効化する）
- `--check` は確かめるだけ（AWS に触れない。チェックアウトは `git fetch` だけ）。監視アプリの画面に出る 4 本のコマンドを手で実行してもよい（同じ操作。確かめは手順 2・5 を手で行う）

**ビルドの前提（どれかが欠けると、壊れたサイトか開発のサイトが公開される）**

- **ビルドは承認済みの `main` のチェックアウト（`SITE_BUILD_CHECKOUT`。空なら `CONTROL_MAIN_CHECKOUT`）で行う。作業ツリーでビルドしない。** 本番の値の `.env.production` は `node setup/frontend.mjs --target prod` がそのチェックアウトにだけ書く（**公開サイトを Route 53 から配信した後は、いつも `--phase google` を付ける。** 省くと GA4 の測定 ID が空になる）。作業ツリーでビルドすると、開発の `.env` の値（`SITE_URL`・Mautic・Chatwoot が開発の ngrok、記事が開発の Strapi の試験記事）がそのまま焼き込まれる。開発の `.env` には `BUILD_TARGET=production` が無いため、「本番のビルドが開発の Strapi を読んだら止める」検査（`src/modules/blog/integration.ts`）も働かず、ビルドは成功してしまう（2026-11-02 に、この経路で開発の値のサイトが本番に配信された。フォームの送信とチャットが失敗し、sitemap と canonical が開発の ngrok を指していた）。
- **チェックアウトを `origin/main` に合わせてから、ビルドし直す（PR をマージするたび）。** ビルドがマージより先だと、`dist` には修正が入らない。チェックアウトを後から進めても `dist` は作り直されない。2026-11-02 には、`robots.txt` と同意 Cookie の修正（PR #52）のマージとほぼ同時（06:38）にビルドした `dist` が配信された。そのため `robots.txt` が 404 のままで、同意 Cookie の修正も本番に入っていなかった。合わせてビルドし直し、16:29 に配信し直して解消した。下の手順 2-0 で確かめる。
- **本番の Strapi に、公開済みの記事が 1 本以上ある。** 0 件ならビルドは意図して止まる（DD-05 の 1.2。「公開済みの記事が 0 件です」）。記事の公開は `R2` が本番の管理画面（`http://127.0.0.1:1338/admin`）で行う（エージェントは下書きまで。ADR-17）。カテゴリは `management`・`welfare`・`practice` の 3 つの slug で作る（読者の 3 分類。2026-12-27。ADR-38。`frontend/verdant-virgo/src/modules/blog/lib/categories.ts`。ほかの slug の記事は警告を出し、カテゴリのページには出さない〈すべての記事の一覧には出る〉）。ビルドの読み取りトークン（`SITE_STRAPI_API_TOKEN`）には、記事の検索意図を引くために content-plan・keyword の `find` も要る（無いとビルドが止まる）。
- **`prod.conf` の `UPLOAD_S3_BUCKET` は Strapi のメディアのバケット（`comegin-prod-strapi-media-<アカウント ID>`）にする。** 下の手順 1 の `AstroBucketName`（`comegin-prod-astro-…`。同期先）と取り違えない。親スタックの出力にはメディアのバケット名が無い（入れ子の DataStack の出力 `StrapiMediaBucketName`）。ビルドは記事の画像を、Strapi が返す署名付き URL で取り込む。取り込みの許可（`image.remotePatterns`）と `dist` の検査は、このバケット名から作る（`src/modules/blog/integration.ts`）。取り違えると、画像が取り込まれずに署名付き URL のまま HTML に出る。そのためビルドは最後に「dist/ に Strapi・S3 の URL が残っています（… `X-Amz-Signature` …）」で止まる（2026-11-02 に起きた。止まらなければ 1 時間で切れる URL が公開されていた）。直したら `node setup/frontend.mjs --target prod --only verdant-virgo` で `.env.production` を書き直してから、ビルドし直す。形が違えば設定スクリプトが止める。
- **同期の前に `dist/build-info.json` があること**（下の手順 2-0。ビルドのとき `frontend/verdant-virgo/src/modules/build-info` が書く。コミット・ビルドの日時・ビルドに含めた公開済みの記事の slug と日時（`articles`）だけで、秘密値・documentId は無い）。同期すると `https://<SiteHost>/build-info.json` で公開され、監視アプリの `/setup-status` が「配信中のビルドより後に、公開サイトの変更が `origin/main` に入っていないか」を見て、入っていれば「再配信が必要」と知らせる（PR をマージした後に再配信を忘れる事故の検知。2026-11-03 の PR #60 で起きた）。あわせて `articles` と Strapi の公開済みの記事を突き合わせ、公開したのに入っていない記事があれば同じく知らせる（`articles` はビルドの開始時に Strapi から取る。取れなかったビルドは `null` で、記事の未配信は判定できない）。
- **監視アプリが画面に出す配信のコマンド（改善の周。2026-11-09）は、この節の手順 3〜4 と同じ 4 本のコマンドに、次の値を埋めたものである**（監視アプリは**配信を実行しない**。人が承認して実行する。新しい AWS のリソースは作らない）。値の出どころ:
  - `CONTROL_DEPLOY_BUCKET` ＝ 親スタック `comegin-prod` の出力 **`AstroBucketName`**（下の手順 1 の `BUCKET`。`cloud/template.yaml` の Outputs。実体は `DataStack` の出力）
  - `CONTROL_DEPLOY_DISTRIBUTION_ID` ＝ 同じ親スタックの出力 **`DistributionId`**（手順 1 の `DIST`。実体は `CdnStack` の出力）
  - `CONTROL_DEPLOY_AWS_PROFILE` ＝ **人が `aws sso login` で使っている SSO のプロファイル名**（許可セット `ComeginProdDeploy`。この節の表の `comegin-prod-deploy` は呼び方の例で、実際の名前は人の `~/.aws/config` による）。監視アプリは値をコマンドに埋めるだけで、プロファイルを使って AWS を呼ばない
  - `next-js-prod` は、`prod.conf` に `CONTROL_DEPLOY_BUCKET`・`CONTROL_DEPLOY_DISTRIBUTION_ID` が無ければ、上の 2 つの出力を読んで `.env` に書く（`CONTROL_DEPLOY_AWS_PROFILE` だけは `prod.conf` に必須。無いと `next-js-prod:deploy-values` で止まる。`setup/manual-steps.md` の早見表）
  - 画面に出す配る dist は、ビルドの成功後に `<CONTROL_DATA_DIR>/deploy/<コミット 12 桁>-<記事の一覧のハッシュ 12 桁>/dist` へ写したもの（`SITE_DIST` に当たる。main のチェックアウトの `dist/` ではない）
- 同期元は、下の手順で **`dist` の絶対パス（`SITE_DIST`）** を使う。`frontend/verdant-virgo/dist/` のような相対パスにしない（作業ツリーのルートで実行すると、作業ツリーにある開発用の `dist` が上がる）。

使う AWS CLI のプロファイルは 2 つ（名前はこの手順での呼び方。`~/.aws/config` に作る。SSO でもアクセスキーでもよい）。

| プロファイル | 主体 | ここで使う操作 |
|---|---|---|
| `comegin-prod-admin` | スタックをデプロイした主体（`sam deploy` を実行する人。SSO の `AdministratorAccess` か `comegin-iam`） | `cloudformation:DescribeStacks`（バケット名とディストリビューション ID を取るだけ） |
| `comegin-prod-deploy` | 管理ポリシー `comegin-prod-deploy`（`DeployPolicyArn`）だけを参照する SSO の許可セット `ComeginProdDeploy`（**初回は 4.5.1 で作る**。作るまでこのプロファイルは使えない） | S3 への同期と CloudFront の無効化。`DescribeStacks` は持たないので `OUT` は使えない。手順 3 の前に `aws sso login --profile comegin-prod-deploy` |

```bash
# 1. バケット名とディストリビューション ID を取る（4.8 と同じ関数。関数の定義と変数の設定は行を分ける。端末を開き直したら、ここからやり直す）
#    DeployPolicyArn の主体は cloudformation:DescribeStacks を持たない（配信の 3 操作だけ）ので、ここはスタックをデプロイした主体で行う
export AWS_PROFILE=comegin-prod-admin
REGION=ap-northeast-1
OUT() {
  aws cloudformation describe-stacks \
    --region "$REGION" \
    --stack-name comegin-prod \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" \
    --output text
}
BUCKET=$(OUT AstroBucketName)
DIST=$(OUT DistributionId)
# 両方が空でないことを確かめてから進む（空のまま進めると s3:// に向かって失敗する。認証切れ・別アカウント・権限不足でも空になる）
echo "BUCKET=$BUCKET DIST=$DIST"
[ -n "$BUCKET" ] && [ -n "$DIST" ] || echo '出力が取れない。プロファイル・リージョン・スタック名を確かめる'

# 2. 同期元を決め、開発の値が焼き込まれていないことを確かめる（承認済みの main のチェックアウトの dist。絶対パス）
SITE_DIST=/home/kamegin/ComeGin/main-checkout/frontend/verdant-virgo/dist   # SITE_BUILD_CHECKOUT（空なら CONTROL_MAIN_CHECKOUT）の下
SITE_URL=https://comegin.com                                               # prod.conf の PUBLIC_SITE_URL と同じ値
# 2-0. チェックアウトが origin/main と同じで、dist がそのコミットより後に作られていること（「同じ」と「新しい」が出れば通過）
#      dist が古いままだと、マージ済みの修正が配信されない（2026-11-02 に robots.txt が 404 のままになった。上の「ビルドの前提」）
CHECKOUT=${SITE_DIST%/frontend/verdant-virgo/dist}
git -C "$CHECKOUT" fetch -q origin main
[ "$(git -C "$CHECKOUT" rev-parse HEAD)" = "$(git -C "$CHECKOUT" rev-parse origin/main)" ] && echo 同じ || echo 'チェックアウトが origin/main と違う。checkout --detach origin/main で合わせてビルドし直す'
[ "$(stat -c %Y "$SITE_DIST/index.html")" -gt "$(git -C "$CHECKOUT" log -1 --format=%ct)" ] && echo 新しい || echo 'dist がコミットより古い。ビルドし直す'
test -f "$SITE_DIST/robots.txt" || echo 'dist に robots.txt が無い（804863e2 より前のビルド）'
test -f "$SITE_DIST/build-info.json" || echo 'dist に build-info.json が無い。監視アプリが再配信の要否を判定できない（この機能より前のビルド）。ビルドし直す'
#      build-info.json は { "commit": <ビルドしたときの HEAD>, "builtAt": <日時>, "articles": [{ "slug", "publishedAt", "updatedAt" }, …] | null }。commit が null なら git を読めなかったビルド、articles が null なら Strapi から記事の一覧を取れなかったビルド（どちらも判定できない）。2-0 の HEAD と同じ commit であること
# 2-1. 開発の接続先（ngrok・ポート付きの localhost／127.0.0.1）が 1 つも無いこと。出力が空なら通過
#      （ポートを付けずに localhost だけで探すと、ライブラリの中の判定の文字列に当たるので、ポート付きで探す）
rg -l -e 'ngrok' -e 'localhost:[0-9]' -e '127\.0\.0\.1:[0-9]' "$SITE_DIST"
# 2-2. sitemap と canonical のホストが本番の URL だけであること。出力が SITE_URL の 1 行だけなら通過
rg -o --no-filename '<loc>https?://[^/<]+' "$SITE_DIST"/sitemap-*.xml | sed 's/<loc>//' | sort -u
rg -o --no-filename '<link rel="canonical" href="https?://[^/"]+' "$SITE_DIST" -g '*.html' | sed 's/.*href="//' | sort -u
# 2-3. 本番の受け口が焼き込まれていること（chat.・mkt.・consent. の 3 行が出れば通過）
rg -o --no-filename -e 'https://(chat|mkt|consent)\.comegin\.com' "$SITE_DIST/_astro" | sort -u
# 2-4. 完了画面の予約枠の Cal.com のイベントが焼き込まれていること（prod.conf の CALCOM_LINK。ファイル名が 1 行以上出れば通過）
#      https://app.cal.com だけでは判定できない（既定値なので、CALCOM_LINK が空でも焼き込まれる。空だと予約枠は毎回「予約枠を表示できませんでした」になる。2026-11-02 に起きた）
CALCOM_LINK=<ユーザー名>/<イベントの slug>                                  # prod.conf の CALCOM_LINK と同じ値
rg -l -F "$CALCOM_LINK" "$SITE_DIST/_astro"
# 2-5. GA4 の測定 ID が焼き込まれていること（段階 google の後だけ。prod.conf の GA4_MEASUREMENT_ID。ファイル名が 1 行以上出れば通過）
#      空のままビルドすると ga4.ts の早期 return でタグのコードごと消え、ビルドもほかの検査も通ってしまう（2026-11-02 に起きた）。
#      段階 google の前（apps）の配信では、出力が空なのが正しい（タグを出さない）
GA4_MEASUREMENT_ID=G-4ZXN1J3013                                             # prod.conf の GA4_MEASUREMENT_ID と同じ値
rg -l -F "$GA4_MEASUREMENT_ID" "$SITE_DIST/_astro"
# どれかが通らなければ、ここで止める（ビルドのチェックアウトと .env.production を確かめてビルドし直す）

# 3. 配信用の主体（DeployPolicyArn を付けた主体）に切り替える。BUCKET・DIST・SITE_DIST はシェル変数なので切り替えても残る
export AWS_PROFILE=comegin-prod-deploy
aws sso login --profile comegin-prod-deploy             # 許可セット ComeginProdDeploy（4.5.1）。セッションは 1 時間
aws sts get-caller-identity --query Arn --output text   # …:assumed-role/AWSReservedSSO_ComeginProdDeploy_…/<ユーザー名> であること

# 4. 同期 → 無効化
# ハッシュ付きの資産は長期キャッシュ（immutable）
aws s3 sync "$SITE_DIST/" s3://$BUCKET --exclude '*' --include '_astro/*' --cache-control 'public,max-age=31536000,immutable'
# それ以外（HTML など）は都度検証。--delete で古いページを消す（孤児ページが公開され続けないように）
aws s3 sync "$SITE_DIST/" s3://$BUCKET --exclude '_astro/*' --delete --cache-control 'public,max-age=0,must-revalidate'
aws cloudfront create-invalidation --distribution-id "$DIST" --paths '/*'

# 5. 配信後、本番で同じことを確かめる（無効化の完了を待ってから。数分かかる）
curl -s "$SITE_URL/sitemap-0.xml" | rg -o '<loc>https?://[^/<]+' | sort -u   # SITE_URL の 1 行だけ
curl -s "$SITE_URL/robots.txt" | rg '^Sitemap:'                             # Sitemap: $SITE_URL/sitemap-index.xml の 1 行（2026-11-02 に追加。出なければ古い dist が配信されている。手順 2-0）
```

- **`SITE_URL` 未設定のビルドは意図的に停止する**（canonical と sitemap に localhost が焼き込まれるのを防ぐため）。
- **GA4（ADR-25）の測定 ID は、本番のビルドの環境変数 `PUBLIC_GA4_MEASUREMENT_ID`（`G-` で始まる。秘密値ではない）で渡す。** 未設定ならタグを出さない。開発のビルドには設定しない。ビルドはオンプレなので、このスタックには測定 ID のパラメータを持たない（以前の Umami の環境変数もこのスタックには無かった）。
- **CSP はこのスタックで付けていない**（`Managed-SecurityHeadersPolicy` は CSP を含まない。`cdn.yaml` の注記）。付けるなら GA4 のホストを Google の CSP ガイド（https://developers.google.com/tag-platform/security/guides/csp）に合わせる。5 節。
- CloudFront のキャッシュポリシーはマネージド（Free プランで使える既定のルール）で、オリジンの `Cache-Control` を尊重する。上の同期の `--cache-control` が、長さを決める。
- **旧カテゴリの URL の 301（2026-12-27。ADR-38）。** ブログのカテゴリを読者の 3 つに改めたので、旧 URL（`/blog/category/know-the-issues`・`compare-methods`・`consider-adoption` とその配下）は CloudFront Function（`stacks/cdn.yaml` の `RewriteIndexFunction`）が `/blog/` へ 301 で返す。**この関数は上の配信（同期と無効化）では反映されない。`node cloud/deploy.mjs`（スタックのデプロイ。人が実行する）が要る。** 反映後は `curl -sI "$SITE_URL/blog/category/know-the-issues/"` が `301` と `location: /blog/` を返すことを確かめる。順番は、新しいカテゴリの公開サイトを配信する前か、配信の直後にする（先に反映しても安全で、旧カテゴリのページが `/blog/` に移るだけ）。
- ディレクトリ形式（`/about/` → `about/index.html`）は CloudFront Function が補う。404 ページ（`/404.html`）は `frontend/verdant-virgo` にまだ無い（5 節）。

### 4.15 開発機を意図的に止めるとき（休日など）

止める前にオンプレのハートビートのアラーム 2 つ（監視アプリと n8n のスケジュール実行。n8n もオンプレなので一緒に止まる）のアクションを無効にし、再開予定の時刻に有効に戻す 1 回限りのスケジュールを**先に**作る（有効に戻し忘れると、オンプレの全滅が知らされない状態が続く）。無効にするのはこの 2 つのハートビートのアラームだけで、本番のアラームは止めない。手順は TA-05 の 4 節の表。

```bash
aws cloudwatch disable-alarm-actions --alarm-names comegin-prod-onprem-heartbeat comegin-prod-onprem-n8n-schedule-heartbeat
# 再開予定の時刻に enable-alarm-actions を呼ぶ 1 回限りのスケジュールを EventBridge Scheduler で作る（TA-05 の手順 2）
```

### 4.16 WAF の Common ルールを Block にする

`WafCommonRuleSetAction` の既定は **Count**（Mautic・Chatwoot の管理画面は HTML を本文に含めて保存するため、XSS 系のルールで誤検知しやすい）。
**Count から Block への切り替えを判断するのは `R1`。** 次の確認をしてから行う（CloudWatch Logs Insights。対象のロググループは `aws-waf-logs-comegin-<env>`。ログに残るのは Block と Count だけで、Cookie と Authorization は伏せてある）:

```
# どのルールで Block と Count が起きているか（件数）
fields action, terminatingRuleId
| stats count(*) as n by action, terminatingRuleId
| sort n desc

# Common ルールが Count した本物のリクエスト（管理画面の保存・アップロードが入っていないか）
fields @timestamp, httpRequest.clientIp, httpRequest.uri, httpRequest.args, ruleGroupList.0.ruleGroupId
| filter @message like /AWSManagedRulesCommonRuleSet/ and @message like /COUNT/
| sort @timestamp desc
| limit 100

# Block されたリクエスト（レート制限の誤爆がないか）
fields @timestamp, httpRequest.clientIp, httpRequest.uri, terminatingRuleId
| filter action = "BLOCK"
| stats count(*) as n by terminatingRuleId, httpRequest.uri
| sort n desc
```

フィールド名は WAF のログの形式（公式: AWS WAF log examples）に基づく。**未検証**（実機のログで確かめる）。
管理画面の保存・アップロード（Mautic のメールの本文、Chatwoot の添付）が Count に入っていなければ、Block にしてよい。入っていれば、そのルールだけを Count の上書き（`RuleActionOverrides`）に足してから Block にする。

ALB 用の WAF のレート制限のしきい値は暫定値（5 分あたり・送信元 IP あたり。consent 100〈2026-10-26 に 30 から上げた。CGNAT で正規の同意の記録が欠けないよう。1 回の同意は 2 リクエスト〉、フォーム 100、API 1000、`auth.` 300、その他 2000）。同じログで実測して決める。

### 4.17 faq-bot（Chatwoot の FAQ ボット。ADR-26）

Lambda（VPC の外。関数 URL）。仕様は `docs/superpowers/specs/2026-10-11-faq-bot-design.md`。**`sam build` は `backend/faq-bot/Makefile` を使い、pnpm と esbuild でまとめる**（開発機に pnpm 11 が要る。npm は使わない）。

#### 前提: 本番の Chatwoot を起動する（移行 → `chatwoot-web` → `chatwoot-worker`）

下の 1〜8 は本番の Chatwoot の管理画面で行うので、先に Chatwoot を動かす（2026-11-01 に追加）。2 つのサービスは 0 台で作られる（`template.yaml` の `ChatwootWebDesiredCount`・`ChatwootWorkerDesiredCount` は既定 0）。順番は 4.11 の表の 1 と同じで、ここでは手順を書き下す。

- **台数は `cloud/samconfig.toml` の `parameter_overrides` で上げる。** `aws ecs update-service --desired-count` で直接変えない（次の `sam deploy` で 0 に戻る。2 節の「重要」）。
- **8 時〜24 時に行う。** 2026-11-25 から Chatwoot は 0 時〜7 時 50 分に止まる（4.11 の「夜間の停止」）。止まっているあいだは画面も API も使えない。
- **web を先、worker を後にする。** web（Rails。画面・API・ウィジェット・ALB のヘルスチェック）が動かないと、onboarding も 4.13 の確認もできない。worker（Sidekiq）は、メールの送信・Webhook・エージェントボットへのイベントの送信を処理する。worker が 0 台のあいだは、会話は作られても FAQ ボットにイベントが届かずに答えず、メールも出ない（ジョブは Valkey に溜まり、worker が起動すると処理される）。
- **1 つ上げるたびにデプロイし、確かめてから次に進む**（4.11）。

① 前提を確かめる。

- Chatwoot のイメージが ECR にあり、パラメータ `ChatwootImageTag` のタグと一致している（4.7。`node setup/setup.mjs --target prod --phase images --check`）
- データベース `chatwoot` とユーザーがある（4.8。段階 `apps` の `cloud` が `cloud:db-init` で止める）
- SMTP の Secret（`comegin/prod/chatwoot/SMTP_USERNAME`・`SMTP_PASSWORD`）に値を入れてある（4.9.4）。**Secret はタスクの起動時に読まれる**ので、台数を上げる前に入れる（後から入れたら、4.9.5 の `--force-new-deployment`）
- admin-auth の migrate と `register-alb-client` が済んでいる（4.19。済んでいないと `chat.` の管理画面に入れない）

② 移行（`db:chatwoot_prepare`）を RunTask で実行する。**初回とイメージを更新するたびに、台数を上げる前に行う**（4.10。entrypoint はそのまま、`command` だけ上書きする）。

```bash
# 変数を用意する（4.8 と同じ。端末を開き直したら、ここからやり直す）
REGION=ap-northeast-1
OUT() {
  aws cloudformation describe-stacks \
    --region "$REGION" \
    --stack-name comegin-prod \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" \
    --output text
}
CLUSTER=$(OUT ClusterName)
SUBNETS=$(OUT PrivateSubnetIds)
CHATWOOT_SG=$(OUT ChatwootWebSecurityGroupId)

# 移行を実行して、終わるまで待つ
TASK=$(aws ecs run-task \
  --region "$REGION" \
  --cluster "$CLUSTER" \
  --launch-type FARGATE \
  --task-definition comegin-prod-chatwoot-web \
  --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$CHATWOOT_SG],assignPublicIp=DISABLED}" \
  --overrides '{"containerOverrides":[{"name":"chatwoot","command":["bundle","exec","rails","db:chatwoot_prepare"]}]}' \
  --query 'tasks[0].taskArn' \
  --output text)
aws ecs wait tasks-stopped --region "$REGION" --cluster "$CLUSTER" --tasks "$TASK"
aws ecs describe-tasks \
  --region "$REGION" \
  --cluster "$CLUSTER" \
  --tasks "$TASK" \
  --query 'tasks[0].containers[0].exitCode'   # 0 であること
```

0 でなければ、台数を上げない（CloudWatch Logs の chatwoot-web のロググループで、そのタスクのログを見る）。

③ `chatwoot-web` を起動する。`cloud/samconfig.toml` の `parameter_overrides` に `"ChatwootWebDesiredCount=1",` を足して、デプロイする。

```bash
node cloud/deploy.mjs
aws ecs wait services-stable \
  --region "$REGION" \
  --cluster "$CLUSTER" \
  --services comegin-prod-chatwoot-web
```

確かめる: 4.13 の Chatwoot の行（`/widget` が 200、`/app/` が 302 で `auth.` に飛ぶ）と、アラーム `comegin-prod-chatwoot-web-unhealthy-hosts` が鳴っていないこと。Rails の初回の起動は遅いので、`services-stable` が終わるまで数分かかる。

④ `chatwoot-worker` を起動する。同じく `"ChatwootWorkerDesiredCount=1",` を足して、デプロイする。

```bash
node cloud/deploy.mjs
aws ecs wait services-stable \
  --region "$REGION" \
  --cluster "$CLUSTER" \
  --services comegin-prod-chatwoot-worker
aws ecs describe-services \
  --region "$REGION" \
  --cluster "$CLUSTER" \
  --services comegin-prod-chatwoot-web comegin-prod-chatwoot-worker \
  --query 'services[].[serviceName,desiredCount,runningCount]' \
  --output table   # どちらも 1・1
```

⑤ ブラウザで `https://<ChatHost>/` を開き、admin-auth（Google）でログインした後に Chatwoot の onboarding の画面が出ることを確かめる（onboarding は下の 1 で行う）。

設定スクリプト（`node setup/setup.mjs --target prod --only chatwoot-prod`）は、2 つの DesiredCount が 0 なら ②〜④ を案内して止まる（`chatwoot-prod:ecs`）。移行の終了コードと ③④ の確認は、スクリプトでは確かめない。

#### FAQ ボットの設定

受信箱・ラベル・ボット・マクロは**設定スクリプト（`chatwoot-prod`。段階 `apps`）が Chatwoot の API で作る**（2026-11-01 に、手作業の手順からスクリプトの手順に書き直した。開発の `chatwoot` と同じ関数〈`backend/chatwoot-system/setup/index.mjs` の `ensure*`〉を本番に向けて呼ぶ）。人が行うのは、画面でしかできない最初の 2 人と、AWS への書き込み（Secrets Manager・公開サイトの配信）だけ。止まる id と案内の正本は `cloud/README.md` の 7.3。

1. **人・画面** 最初の 2 人（管理者と AI エージェント）を作り、値を `~/.config/comegin/setup/prod.conf` に書く（`chatwoot-prod:onboarding`）。画面は日本語で出る（英語の名前を括弧に添える）。

   **(a) 管理者とアカウント**（onboarding）

   - `https://<ChatHost>/` を開き、admin-auth（Google）でログインした後、onboarding の画面で氏名・メール・パスワード・アカウント名を入れる。ここで作った管理者は、インスタンス全体の SuperAdmin にもなる
   - 作り終わると、アカウントの管理画面（`/app/accounts/<数字>/dashboard`）が開く。**この `<数字>` が `CHATWOOT_ACCOUNT_ID`**
   - 左下のアバター → プロフィール設定 の下の「アクセストークン」の「コピー」で、**`CHATWOOT_ADMIN_TOKEN`** を控える
   - `/super_admin`（Super Admin Console。左上に「Super Admin Console」と出る画面）は、インスタンス全体の管理画面で、ここでは使わない。担当者の招待・受信トレイ・ラベルは、アカウントの管理画面（`https://<ChatHost>/app/`）で行う

   **(b) エージェント専用ユーザー「AI エージェント」**（ADR-17。本番の MCP〈`mcp-prod`〉と共用）

   - アカウントの管理画面の左のメニュー **設定 → 担当者**（Settings → Agents）→ 右上の **担当者を追加**（Add Agent）で、次のとおり入れて追加する:

     | 項目 | 値 |
     |---|---|
     | 名前 | `AI エージェント` |
     | 役割 | **担当者**（Agent）。「管理者」にしない（ほかの権限だと 2 で止まる） |
     | メールアドレス | 管理者のメールに `+` を付けたもの（例: `kamegin4+ai-agent@comegin.com`。同じ受信箱に届き、SES のサンドボックスでも `@comegin.com` 宛てなので届く） |

   - 届いた招待メールのリンクを開き、パスワードを決める（このユーザー専用。パスワードマネージャーに保存する）
   - **シークレットウィンドウ**で `https://<ChatHost>/app/login` を開き、admin-auth の Google ログイン（許可リストの自分のアカウント）を通った後、Chatwoot のログイン画面で **AI エージェントのメールとパスワード**でログインする（今のウィンドウには管理者のセッションが残っているため）
   - 左下のアバター → プロフィール設定 の「アクセストークン」をコピーし、**`CHATWOOT_AGENT_TOKEN`** として控える
   - 招待メールが届かないとき: 招待メールは worker（Sidekiq）が SMTP（SES）で送る。前提の ④ の `describe-services` で `chatwoot-worker` の `runningCount` が 1 か、SMTP の Secret が入っているか（前提の ①）を見る。送信のエラーは `chatwoot-worker` のログに出る（4.9.7）

   **(c) `prod.conf` に書く**

   ```bash
   cd ~/ComeGin/systematization-of-the-business-foundation   # リポジトリのルート
   aws sso login                  # 2 で ECS の台数を読むのに AWS の認証が要る（読み取りだけ）
   aws sts get-caller-identity    # Account が 798560359429 であること

   # faq-bot の関数 URL（1 回目の sam deploy でできている。末尾は / で終わる）
   aws cloudformation describe-stacks \
     --region ap-northeast-1 \
     --stack-name comegin-prod \
     --query "Stacks[0].Outputs[?OutputKey=='FaqBotFunctionUrl'].OutputValue" \
     --output text
   # 例: https://abcd1234.lambda-url.ap-northeast-1.on.aws/ → 書く値は末尾に webhook を足したもの

   chmod 600 ~/.config/comegin/setup/prod.conf
   ```

   トークンをシェルの履歴に残さないよう、`echo` ではなくエディタで書く:

   ```ini
   CHATWOOT_ADMIN_TOKEN=<(a) の管理者のアクセストークン>
   CHATWOOT_ACCOUNT_ID=<(a) の URL の数字>
   CHATWOOT_AGENT_TOKEN=<(b) の AI エージェントのアクセストークン>
   PUBLIC_SITE_URL=https://comegin.com
   FAQ_BOT_WEBHOOK_URL=https://<id>.lambda-url.ap-northeast-1.on.aws/webhook
   # CHATWOOT_BASE_URL は書かなくてよい（既定 https://chat.comegin.com）
   ```

   スクリプトは実行の前に形式を確かめる（URL は `https://`、アカウント ID は数字だけ、`FAQ_BOT_WEBHOOK_URL` は `https://<id>.lambda-url.<リージョン>.on.aws/webhook`）。

2. **自動** 設定スクリプトを実行する。Chatwoot が動いているときに行う（2026-11-25 から 0 時〜7 時 50 分は夜間の停止で届かない。8 時〜24 時に行う。4.11）。

   ```bash
   node setup/setup.mjs --target prod --check --only chatwoot-prod   # まず何も変えずに見る
   node setup/setup.mjs --target prod --only chatwoot-prod           # 実行する
   ```

   `--check` の 1 回目は「受信箱がまだ状態に無い」「FAQ のラベルが無い」などの「まだ」が並ぶ（作る前なので正しい）。`DesiredCount が 0`（前提の ③④ が未了）か `prod.conf に無いキー`（1 の (c) の書き漏れ）が出たら、先に直す。

   実行すると、管理者のトークンが管理者の、AI エージェントのトークンが担当者（`agent`）のものかを確かめてから、次を行う（どれも作り済みなら名前で見つけて飛ばすので、何度実行してもよい）:
   - 受信箱「Web サイト」（Web ウィジェット。`website_url` は `PUBLIC_SITE_URL`）を作り、`website_token` を prod の状態（`CHATWOOT_WEBSITE_TOKEN`）に置く。公開サイトの本番のビルドがそれを読む（4）
   - **解決した会話への書き込みを許さない**（`allow_messages_after_resolved: false`）。解決後はウィジェットに「新しいチャットを開始する」が出て、新しい会話になる（既定のままだと、解決した会話が開き直される）
   - **管理者と AI エージェントを受信箱のメンバーにする**。担当者の権限のユーザーは、所属した受信箱の会話しか見えない。ボットから担当者への引き継ぎ（`faq-handoff`・`faq-unmatched`。`pending` → `open`）の通知は、受信箱のメンバーにだけ作られる（管理者でもメンバーでなければ届かない）
   - ラベル 4 つ: `faq-answered`・`faq-unmatched`・`faq-handoff`・`faq-ask-resolved`
   - エージェントボット「FAQ ボット」（送り先は `FAQ_BOT_WEBHOOK_URL`。違っていれば直す）を作り、受信箱に接続する（**これで新しい会話は pending で始まり、ボットが先に答える**。外すと元に戻る）。ボットの access_token と secret は prod の状態（`CHATWOOT_FAQ_BOT_TOKEN`・`CHATWOOT_FAQ_BOT_SECRET`。600）にだけ置き、画面に出さない
   - マクロ「解決の確認を送る」（全員で共有。動作は「ラベルを追加: `faq-ask-resolved`」だけ）。担当者が返信の後にこのマクロを押すと、ボットが訪問者に［解決しました］ボタンを送る。ボタンが出ずにラベルが残っていたら、ラベルを外してから押し直す（`docs/superpowers/specs/2026-10-12-faq-bot-ask-resolved-design.md`）。**マクロは会話画面の右の欄にあり、右の欄は最初は閉じている**（ユーザーごとの画面の設定 `is_contact_sidebar_open` が未設定のため）。会話を開き、右端の人の形のボタン（または `Alt+O`）で右の欄を開いてから、見出し「マクロ」を開くと出る（開閉はユーザーごとに覚える）。返信欄で `#` を打っても選べる（プライベートメモでも同じ）。設定 → マクロの一覧にも出る
   - **管理者**の「新しい会話が作成された時」のメール通知を有効にする（引き継ぎで作られる通知の種類が「新しい会話」〈`conversation_creation`〉のため。画面で手で入れなくてよい）

   1 回目は Secrets Manager の手前で「画面での操作が必要: FAQ ボットの access_token と secret を Secrets Manager に入れる」と出て、終了コード `3` で止まる（3 に進む）。

   | 止まったときの表示 | 原因と直し方 |
   |---|---|
   | `CHATWOOT_ADMIN_TOKEN で…認証できない（401）` | トークンの写し間違い。プロフィール設定から写し直す |
   | `…アカウント N の管理者ではない`／`…担当者（agent）ではない` | 2 つのトークンを逆に書いた、または AI エージェントの役割が「管理者」。設定 → 担当者 で役割を直す |
   | `本番の Chatwoot に届かない` | Chatwoot が止まっている（0 時〜7 時 50 分は夜間の停止。8 時を過ぎても届かないなら、夜間に行ったデプロイで 0 台のまま残った場合を含む。4.11 の「夜間の停止」の①） |
   | `ECS の台数を確かめられない`（`--check` では「? 確かめられない」。2026-11-04 から、ほかに欠けが無ければ ● にしない） | AWS の認証が切れている（`aws sso login`） |

3. **人・端末** FAQ ボットの access_token と secret を Secrets Manager の `comegin/prod/faq-bot/CHATWOOT_BOT_TOKEN`・`CHATWOOT_BOT_SECRET` に入れる（`chatwoot-prod:faq-bot-secrets`）。

   **これは AI エージェント（人のユーザー）の値ではなく、2 でスクリプトが作ったエージェントボット「FAQ ボット」の値**で、画面から写すものは無い。Chatwoot の中の 3 つの「誰」:

   | | 何か | 値 | 置き場所 | 使うもの |
   |---|---|---|---|---|
   | 管理者 | 人のユーザー | アクセストークン | `prod.conf` の `CHATWOOT_ADMIN_TOKEN` | 設定スクリプト（初期設定のあいだだけ） |
   | AI エージェント | 人と同じ種類のユーザー（担当者の権限） | アクセストークン | `prod.conf` の `CHATWOOT_AGENT_TOKEN` | 本番の MCP（`conversation-triage` など） |
   | FAQ ボット | エージェントボット（ユーザーではない。設定 → ボット） | access_token と secret | 状態ファイル → Secrets Manager | faq-bot（Lambda） |

   access_token は、faq-bot が返信・ラベル・担当者への引き継ぎで Chatwoot の API を呼ぶ認証に使う（返信は「FAQ ボット」の名前で送られる）。secret は、Chatwoot が faq-bot への Webhook に付ける署名（`X-Chatwoot-Signature`。4.13 以降）の鍵で、faq-bot は署名が合わないリクエストを拒む。

   案内に出る 2 行を、そのまま貼り付けて実行する（値は画面にもシェルの履歴にもコマンドラインにも出ず、状態ファイルからパイプで渡る。`--show` は末尾に改行を付けるので `tr` で落とす）。成功するとそれぞれ `ARN`・`VersionId` が返る:

   ```bash
   node setup/setup.mjs --target prod --show CHATWOOT_FAQ_BOT_TOKEN | tr -d '\n' \
     | aws secretsmanager put-secret-value --region ap-northeast-1 \
         --secret-id comegin/prod/faq-bot/CHATWOOT_BOT_TOKEN --secret-string file:///dev/stdin
   node setup/setup.mjs --target prod --show CHATWOOT_FAQ_BOT_SECRET | tr -d '\n' \
     | aws secretsmanager put-secret-value --region ap-northeast-1 \
         --secret-id comegin/prod/faq-bot/CHATWOOT_BOT_SECRET --secret-string file:///dev/stdin
   ```

   続けて、案内に出るトークンの指紋（SHA-256 の先頭 8 文字。秘密値ではない）を `prod.conf` に `FAQ_BOT_SECRETS_STORED=<指紋>` と書き、2 の実行のコマンドをもう一度実行する（作り済みのものは飛ばし、`✓ 終わった`〈終了コード `0`〉）。ボットが作り直されてトークンが変わると指紋が合わなくなり、もう一度入れるよう案内される。faq-bot はコールドスタートのたびに Secret を読むので、入れ直しても `sam deploy` は要らない
4. **人・端末** `node setup/frontend.mjs --target prod`（`.env.production` に `website_token` が入る。公開サイトを配信した後なら `--phase google` を付ける。省くと GA4 の測定 ID が空になる）→ 公開サイトを `faq.json` 入りでビルドして配信する（4.14。`https://<SiteHost>/faq.json` が JSON を返すこと）
5. **人・画面** ほかの担当者（人）を受信箱「Web サイト」のメンバーにし（「設定 → 受信トレイ → Web サイト」の共同作業者〈Collaborators〉のタブ）、**各担当者が自分のプロフィールの通知設定で「新しい会話が作成された時」のメールを有効にする**（本人のトークンでしか変えられないので、スクリプトは管理者の分だけ行う）。受信箱の自動割り当てが有効なら、続けて「会話が自分に割り当てられた時」の通知も来る（両方有効だと引き継ぎごとにメールが 2 通）。メールは Chatwoot の SMTP（本番は SES。4.9）から送られる
6. 確かめる: `node setup/setup.mjs --target prod --check --only chatwoot-prod` が通る（台数・2 つのトークンの権限・受信箱の設定とメンバー・ボットの接続と送り先・ラベル・マクロ・管理者の通知・Secrets Manager の申告）。ウィジェットで「料金は税込ですか？」と送り、回答・ラベル `faq-answered` を見る。「営業時間は？」で担当者に回る（`open`・`faq-unmatched`）と、担当者にメールが届く。CloudWatch の `comegin-prod-faq-bot-errors` が OK のまま

初期設定が終わったら、`prod.conf` から `CHATWOOT_ADMIN_TOKEN` を消してよい（その後の `chatwoot-prod` は止まって案内する。`cloud/README.md` の 7.3）。

- **faq-bot が失敗すると（Lambda の例外は関数 URL で 502）、Chatwoot は送り直さずに会話を `open` にする。** 訪問者は担当者に回り、アラームが `ops` に届く。
- しきい値（`FaqMatchHigh`・`FaqMatchLow`・`FaqMatchMargin`）は仕様 11 節の評価で決めた値が既定。変えるときは `backend/faq-bot/tests/matcher-eval.test.ts` で評価し直してから、パラメータで渡す。

### 4.18 consent-api（Cookie 同意の受け口。ADR-26）

VPC の中の Lambda（ALB のターゲット）。仕様は `docs/superpowers/specs/2026-10-12-consent-api-lambda-design.md`。**`sam build` は `backend/consent-api/Makefile` を使い、pnpm と esbuild でまとめる。** ターゲットグループ（`comegin-<env>-consent-api`）は `services/consent-api.yaml` が持ち、edge のルール 106 に渡す。

1. `node cloud/deploy.mjs`（Secrets の `shared/VALKEY_AUTH_TOKEN` は secrets.yaml が作る。人が入れる値は無い）。
2. 確かめる: 公開サイトのバナーで同意し、`comegin_consent` の Cookie が書かれること。`curl -s https://<ConsentHost>/v1/consent` が `{"state":"unset"}` を返すこと（4.13）。
3. CloudWatch のアラーム `consent-api-errors`・`consent-api-throttles`・`consent-api-target-5xx` が鳴っていないこと。ロググループ `/aws/lambda/comegin-<env>-consent-api` に 1 件 1 行のログが出て、識別子と IP が無いこと。

- **初回の呼び出し（コールドスタート）は、Secrets Manager と Valkey への接続のぶん遅い。** 訪問者はバナーの応答を待たない（DD-02 の 8.3）。
- 予約同時実行数（`ConsentApiReservedConcurrency`。既定 10）とタイムアウト（10 秒）は暫定値。`Throttles` のアラームが鳴ったら上げる。
- **ALB が呼ぶのは `live` のエイリアスで、`$LATEST` ではない**（2026-12-29）。SAM は `AutoPublishAlias` の版を作り直すかを、環境変数の書いてある文面で決める。`!Ref` のままだと、パラメータの値（`ConsentPolicyVersion` など）だけを変えたデプロイで `$LATEST` だけが変わり、`live` は古い版に残る。2026-12-29 に、公開サイトは新しい同意の版、`live` は `2026-10-01` のままになり、「同意する」を選んでもページを移るたびにバナーが出た（consent-api の応答の `Set-Cookie` が、サイトの書いた Cookie を古い版で上書きするため）。`services/consent-api.yaml` の `Transform` に `AWS::LanguageExtensions` を先に置いて直した（外さない）。確かめるときは `--qualifier live` を付ける（`setup/manual-steps.md` の 8.1 の 4）
- **手で `publish-version` をしない。** 同じ中身の版が先にあると、次のデプロイで CloudFormation が版を作れずに失敗しうる
- **`services/admin-auth.yaml` も同じ書き方で、まだ直していない**（いまは `live` と `$LATEST` が同じ）。`GoogleClientId`・`AuthHost` などの値だけを変えるときは、`Transform` に同じ 1 行を足してからデプロイする。値もコードも変えずに `Transform` だけを足すと、同じ中身の版を作ろうとして失敗しうる
- **ターゲットグループの名前は固定**（`comegin-<env>-consent-api`。ALB からの呼び出しの許可を名前で絞るため）。置き換えの要る変更（`TargetType` など）は、名前の衝突で CloudFormation の更新が失敗する。そのときは `services/consent-api.yaml` の名前を変えてデプロイする（許可の `SourceArn` も同じ名前から作られる）。

### 4.19 admin-auth（管理画面の関門。ADR-26）

VPC の中の Lambda 2 つ。本体（`comegin-<env>-admin-auth`。ALB のターゲット）と運用（`comegin-<env>-admin-auth-ops`。ALB にはつながない）。仕様は `docs/superpowers/specs/2026-10-12-admin-auth-lambda-design.md`。**`sam build` は `backend/admin-auth/Makefile` の 2 つのターゲットを使う。** ターゲットグループ（`comegin-<env>-admin-auth`。マルチバリューヘッダー有効）は `services/admin-auth.yaml` が持ち、edge のルール 300 に渡す。

1. `node cloud/deploy.mjs`。Secrets の `admin-auth/GOOGLE_CLIENT_SECRET`（4.6）と、親のパラメータ `GoogleClientId`・`AdminBootstrapEmails`（管理者の許可リストの初期値。カンマ区切り。空のまま migrate すると誰もログインできない）を `samconfig.toml` に入れておく。
2. DB とアプリ用ユーザーを作る（4.8 の共有のタスク）。
3. 移行（許可リストの初期値もここで入る）と、ALB の登録:

   ```bash
   OPS=$(OUT AdminAuthOpsFunctionName)
   aws lambda invoke --region ap-northeast-1 --function-name "$OPS" --cli-binary-format raw-in-base64-out --payload '{"action":"migrate"}' /dev/stdout
   aws lambda invoke --region ap-northeast-1 --function-name "$OPS" --cli-binary-format raw-in-base64-out --payload '{"action":"register-alb-client","authMethod":"client_secret_post"}' /dev/stdout
   ```

   結果の JSON が `{"ok":true,…}` であること。`{"ok":false,…}` は入力の誤り、`FunctionError` は実行の失敗（ロググループ `/aws/lambda/comegin-<env>-admin-auth-ops`）。
   `OUT` は CloudFormation の出力を名前で 1 つ取り出すシェル関数（`OUT() { aws cloudformation describe-stacks --region ap-northeast-1 --stack-name comegin-prod --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }`。貼り付けで途中が改行されると壊れる）。

   **ALB のクライアント認証は `client_secret_post`**（2026-10-29 に本番で確定）。既定の `client_secret_basic` で登録すると、管理画面が **`561 Authentication Error`** になる（ALB の `ELBAuthError` が増え、admin-auth のログは `GET /api/auth/oauth2/authorize` が 302、`POST /api/auth/oauth2/token` が **400**。Better Auth は登録と違う方式のクライアントを拒否し、Basic なら 401、それ以外は 400 を返す）。basic で登録してしまったら、上の post の行を送り直せばよい（デプロイは要らない）。

   **Google でログインした後に `https://auth.comegin.com/` の `not found` に落ちるとき**: ログインの後に保留中の認可を続ける oauth-provider の after フックが、本番で効かなかった（2026-10-29。原因は未特定。`backend/admin-auth/README.md` の「実地で未確認」）。セッションは作られているので、管理画面を開き直せば通る。2026-10-29 の修正（`/sign-in` の戻り先を、元の認可リクエストで認可エンドポイントを開き直す URL にした。`src/pages.ts`）を含む版をデプロイすれば起きない。

   **Google の画面で `エラー 400: redirect_uri_mismatch` が出たとき**: admin-auth（Better Auth）が Google に送る戻り先は **`https://<AuthHost>/api/auth/callback/google`**（既定 `https://auth.comegin.com/api/auth/callback/google`。`BETTER_AUTH_URL` ＋ basePath `/api/auth` ＋ `/callback/google`。`backend/admin-auth/src/auth.ts`・`constants.ts`）。これを、親のパラメータ `GoogleClientId` の OAuth クライアントの **「承認済みのリダイレクト URI」** に登録する（Google Cloud Console → Google Auth Platform → Clients → そのクライアント）。
   - エラーの画面の「このエラーの詳細」に、Google が受け取った `redirect_uri` と `client_id` が出る。`client_id` が `GoogleClientId` と同じクライアントか、`redirect_uri` が登録した値と**完全に**同じか（`https`・大文字小文字・末尾の `/`）を見る。
   - よくある取り違え: 開発のクライアント（`comegin-admin-auth-dev`。ngrok の URI だけ）の ID を `GoogleClientId` に書いた／URI を「承認済みの JavaScript 生成元」の欄に入れた／ALB の `https://<ChatHost>/oauth2/idpresponse` を Google に登録した（これは ALB と admin-auth のあいだの戻り先で、`register-alb-client` が admin-auth に登録するもの。Google には登録しない）。
   - 登録してから効くまで、**5 分〜数時間**かかることがある（Google の公式）。AWS 側の変更（デプロイ）は要らない。
   - クライアントを作り直したり別のクライアントに替えたりしたら、`GoogleClientId`（samconfig.toml → `node cloud/deploy.mjs`）と Secret `admin-auth/GOOGLE_CLIENT_SECRET`（4.6）を**同じクライアントの値**にそろえる（片方だけだと、次は `invalid_client` になる）。
4. 確かめる: 管理画面（`chat.`・`mkt.`）を開き、`auth.` に飛んで Google でログインし、戻ってこられること。**ALB の認証のメトリクス（`AWS/ApplicationELB` の `ELBAuthError`・`ELBAuthFailure` が 0 であること）と、IdP の呼び出しの所要時間（`ELBAuthLatency`）**を見る（ALB のアクセスログは未設定〈5 章〉。原因を詳しく見るときは一時的に有効にして `error_reason` を見る）。アラーム `admin-auth-errors`・`admin-auth-throttles`・`admin-auth-target-5xx` が鳴っていないこと。

- **ALB の IdP の呼び出し（トークン・UserInfo）が待つ時間は公式文書で確かめられていない。** 呼び出しの数秒前にブラウザが同じ関数を呼ぶため、起動済みである見込み（仕様の D1）。遅い・失敗するときは `AdminAuthProvisionedConcurrency=1` にしてデプロイする（常時 1 つ起動。月 4〜5 USD 前後）。
- 予約同時実行数（`AdminAuthReservedConcurrency`。既定 5）・タイムアウト（10 秒）・アイドルの判定（60 秒）は暫定値。
- ターゲットグループの名前は固定（4.18 と同じ注意。置き換えの要る変更は名前を変えてデプロイする）。

### 4.20 LiveKit の SFU（音声 SEO BI。EC2。ADR-33）

2026-11-21 に追加。運用者が監視アプリの `/voice` で音声の SEO BI と話すための WebRTC の SFU（`livekit-server` v1.13.11）と Caddy（`livekit/caddyl4` v2.11.3。どちらもダイジェストで固定）を、**EC2 1 台**で動かす（ADR-26 の例外。設計は TA-06 の 3.4）。テンプレートは `stacks/livekit-sfu.yaml`（親に入れ子。SG は `network.yaml` の `LivekitSfuSecurityGroup`）、起動と停止は `livekit-sfu.mjs`、設定の雛形は `backend/livekit-system/prod/`。エージェントはオンプレ（`onprem/README.md` の「常駐させる（音声 SEO BI エージェント）」）で、SFU へ外向きにつなぐ。仕様は `docs/superpowers/specs/2026-11-21-voice-seo-bi-design.md`。

**作りの要点**:

- **Auto Scaling グループ（0〜1 台）と warm pool（Stopped・ReuseOnScaleIn）。** 停止はインスタンスを消さずに止め、起動はそれを開始する。EBS が残るので、Caddy の TLS の証明書を毎回取り直さない。
- **`DesiredCapacity` はテンプレートに書かない。** 書くと、`node cloud/deploy.mjs` のたびに手で決めた値が戻る。**SFU を使っているあいだにデプロイしても止まらない**のはこのため。
- **起動のたびの処理は oneshot の `comegin-livekit-boot`。** user data は最初の 1 回しか動かない。行き先が warm pool なら `CONTINUE` だけを返し、InService なら EIP の付け替え → SSM → `livekit.yaml`・`caddy.yaml` を作る → サービスの起動 → 7880 の応答を待つ → `CONTINUE`。**600 秒以内に終わらなければ `ABANDON` になり、インスタンスが作り直されて証明書が失われる。** そのため `start` は SSM の値があるかを先に確かめる。
- **開けるのは 80・443・7881/tcp と 3478・50000-60000/udp だけ。7880 と 22 は開けない**（入るときは SSM Session Manager）。
- DNS（`rtc.`・`rtc-turn.` の A レコード）と Elastic IP も同じスタックで作る（`edge.yaml` と同じ流儀）。

**別の環境（別のアカウント・ドメイン）に作るとき**（2026-12-03）: 全体の順番と人が行う作業は `setup/00-setup-overview.md` の P16 にまとめてあり、設定スクリプト（`--only livekit-agent`）が 0〜7 の順に確かめて、人の作業（デプロイ・SSM への書き込み・ユニットの設置・起動と停止）の手前で止まる。変わる値は次のとおり。

- ホスト名は `LivekitHost`・`LivekitTurnHost`（親スタックのホストゾーンの中の名前。2 つは別にする）。変えたら、`prod.conf` の `LIVEKIT_URL` も `wss://<LivekitHost>` にする（既定は `wss://rtc.comegin.com` のまま）。
- `livekit-sfu.mjs` は、スタック名 `comegin-prod` とリージョン `ap-northeast-1` が固定で、`--profile` だけを変えられる。
- Let's Encrypt の証明書は、名前ごとに週 5 回までしか取れない。warm pool のインスタンスを作り直すたびに取り直しになるので、試すときに作り直しを繰り返さない。

**人が行うこと**（Claude Code はデプロイも起動もしない）:

1. **デプロイ**: `samconfig.toml` の `parameter_overrides` に `LivekitSfuEnabled=true` を足して、`node cloud/deploy.mjs`（4.2）。既定は `false`（止めている間も EBS と EIP の費用がかかるため）。**作成の直後は、warm pool に止まった EC2 が 1 台ある。**
2. **API キーとシークレットを SSM の SecureString に入れる。** CloudFormation は SecureString を作れないので、人が入れる。**値をコマンドの引数に直接書かない**（`--value "<値>"` と書くと、シェルの履歴とプロセスの一覧に残る）。

   **設定スクリプトに任せる（2026-12-03。推奨）**: `node setup/setup.mjs --target prod --phase operate --only livekit-agent` が、`prod.conf` に `LIVEKIT_API_KEY`・`LIVEKIT_API_SECRET` が無ければ作って prod の状態ファイルに置き（値は画面に出さない）、`livekit-agent:ssm` で止まって次の形のコマンドを出す（名前はスタックの出力 `LivekitApiKeyParameterName`・`LivekitApiSecretParameterName`）。本番の管理者の資格情報で実行し、案内に出る 8 文字の指紋（秘密値ではない）を `prod.conf` の `LIVEKIT_SSM_STORED` に書く。鍵の組が変わると指紋が合わなくなり、入れ直すよう案内される。

   ```bash
   node setup/setup.mjs --target prod --show LIVEKIT_API_KEY | tr -d '\n' | aws ssm put-parameter --region ap-northeast-1 --name /comegin/prod/livekit/api-key --type SecureString --overwrite --value file:///dev/stdin
   node setup/setup.mjs --target prod --show LIVEKIT_API_SECRET | tr -d '\n' | aws ssm put-parameter --region ap-northeast-1 --name /comegin/prod/livekit/api-secret --type SecureString --overwrite --value file:///dev/stdin
   ```

   同じ鍵の組を、エージェント（`livekit-agent`）と監視アプリ（`next-js-prod`）の設定スクリプトがそれぞれの環境変数ファイルに写す（どちらも `prod.conf` → 状態ファイルの順に読む）。値を入れ直したら、監視アプリとエージェントを再起動し、SFU が起動中なら `stop` → `start` で SSM を読み直させる。
   手で作って入れたいときは、値を `prod.conf` の `LIVEKIT_API_KEY`（英数字と `_` `-` の 3〜64 文字）・`LIVEKIT_API_SECRET`（32 文字以上）に書けば、そちらが正になる（上のコマンドで同じ値が流し込まれる）。
3. **起動・停止・状態**（`--profile`〈既定 `comegin-prod-admin`〉・`--wait`〈既定 900 秒〉・`--yes`。詳しくは `--help`）:

   ```bash
   node cloud/livekit-sfu.mjs status   # 読むだけ
   node cloud/livekit-sfu.mjs start    # SSM の値を確かめてから希望を 1 にし、InService と https の応答を待つ
   node cloud/livekit-sfu.mjs stop     # 希望を 0 にし、warm pool の Warmed:Stopped を待つ（インスタンスは消えない）
   ```

   **初回の `start` は、証明書の取得で数分かかる。** 使い終わったら `stop` する（止め忘れると EC2 の稼働の費用が続く。知らせる仕組みはまだ無い。TA-05 の項目 25）。
4. **起動テンプレートを変えたら**、止めた状態で warm pool のインスタンスを終了して作り直す。**証明書は取り直しになる**（Let's Encrypt は同じ名前で週 5 回まで）。
5. **確かめる**: `start` の後、監視アプリの `/voice` で接続し、接続した直後にブリーフィングが始まること。`stop` → `status` で Warmed:Stopped に戻り、もう一度 `start` して、Elastic IP と証明書がそのままで接続できること。
6. **調べ方**（起動に失敗したとき）: SSM Session Manager で入り、`journalctl -u comegin-livekit-boot -b`、`journalctl -u livekit-server -u livekit-caddy`、`/var/log/livekit-setup.log`（user data の導入）を見る。

**出力**: `LivekitSfuAutoScalingGroupName`（`livekit-sfu.mjs` が使う）・`LivekitSfuPublicIp`（A レコードの値）・`LivekitUrl`（`LIVEKIT_URL`）・`LivekitApiKeyParameterName`・`LivekitApiSecretParameterName`。

- **止めているあいだも費用がかかる**: EBS（ルートボリューム 8 GB）と Elastic IP（パブリック IPv4 の時間課金）。3 節。
- **SFU が止まっているあいだ、オンプレのエージェントは再接続のログを出し続ける。これは異常ではない**（プロセスは落ちない。TA-05 の項目 25）。監視アプリの `/voice` は「SFU が停止中（`node cloud/livekit-sfu.mjs start`）」と表示する。
- **1 台なので Redis は持たない。** 複数台にするときは ElastiCache を使う（開発の 6379 は Chatwoot と衝突する）。

**チャット欄の添付の一時置き場（`stacks/voice-attachments.yaml`。2026-12-10）**: `/voice` のチャット欄の添付（1 ファイル 5 GiB まで）を置く S3 のバケット `comegin-<env>-voice-attachments-<アカウント ID>`。SFU の有無に関わらず常に作る（空なら費用はかからない）。

- 流れ: 画面 →（監視アプリが作る PUT の署名付き URL。64 MiB を超えたらマルチパート）→ S3 → 監視アプリが GET の署名付き URL（6 時間）を作る → LiveKit のテキストの stream でオンプレのエージェントへ → エージェントが HTTPS で読む。**中身は SFU も監視アプリのサーバーも通らない**。エージェントは AWS の資格情報を持たない。
- 権限: 監視アプリの主体（`ControlPlane` ポリシー）に `attachments/*` の `PutObject`・`AbortMultipartUpload`・`GetObject` だけを足した（`VoiceAttachmentPresign`）。削除は渡さない。
- 保持: ライフサイクルで 1 日で消す。途中で止まったマルチパートも 1 日で片付ける。バージョニングは付けない（消したはずの添付を古い版に残さない）。
- CORS: ブラウザの PUT を `VoiceAttachmentAllowedOrigins`（既定 `http://127.0.0.1:3200`・`http://localhost:3200`・開発の ngrok）にだけ許す。監視アプリを開く URL（`BETTER_AUTH_URL`）を変えたら、ここにも足してデプロイし直す。`ETag` を見せる（マルチパートの完了に要る）。
- デプロイ後: 出力 `VoiceAttachmentBucketName` を監視アプリの `VOICE_ATTACHMENT_BUCKET` に入れる（本番は `next-js-prod` の setup が写す）。

## 5. TODO 一覧

設計書の「未決定事項」のうち、インフラで決まるもの、実機で確かめるもの、他のメンバーの作業待ちのもの。`(未検証)` は一度も実機で動かしていないという意味。

| 領域 | TODO | どこに書いたか |
|---|---|---|
| **訪問者向けパス** | TA-06 の 5.3 の想定値で入れてある。各製品のバージョンで DevTools により実測して確定する（Chatwoot は `/packs/*` 以外のアセットのパスがあるか、Mautic は `/form/generate.js` などの埋め込み用のパス）。ヘルスチェックのパスも実測 | `edge.yaml` |
| **SES** | 本番アクセスの申請（4.9.2。公開サイトの配信の後。Transactional で申請して承認済み。2026-12-24 から種類を Marketing に改める）、apex の DMARC（4.9.6。Google Workspace と共有）、`ses-feedback` のデプロイと Mautic の API 認証情報の投入（4.9.9。ADR-30。実装済み）。SMTP 認証情報の IAM ユーザーは CloudFormation の外（コンソールが作る。4.9.3） | 4.9、`ses.yaml`、`services/ses-feedback.yaml` |
| **E-15 の写し** | 頻度と形式、`runs/` の保持期間とライフサイクル（決まるまで設定しない。`backups/`・`audits/` は 2026-11-12 に 30 日と決めて設定済み）、Object Lock（保持期間が決まってから）。`If-None-Match` を必須にするバケットポリシーの Deny は実機未検証（書き込みは単発の `PutObject` で、マルチパートを使わないこと） | `runlog-archive.yaml` |
| **SNS の購読** | `AuthenticateOnUnsubscribe` を付けた確認（4.4）。購読状態（`Confirmed` の数）の監視は未作成（SNS 以外の手段が要る。TA-05 の項目 8） | 4.4 |
| **外形監視** | 訪問者向けパスが認証なしで 200 を返すこと、管理画面が 302 を返すこと（200 は認証が外れた異常）、`cms.`・`n8n.`・`stats.` の名前が引けないことの定期確認は未作成（TA-05 の項目 6・7。CloudWatch Synthetics か Route 53 のヘルスチェックの案）。4.13 を手で行う | — |
| **WireGuard（ADR-21）** | ①**実機で一度も動かしていない**。AL2023 のカーネルに `wireguard` のモジュールがあるか、`wireguard-tools` が core のリポジトリにあるか（無ければ user-data が失敗し、`/var/log/wireguard-setup.log` に残る）。②nftables のルール（forward の既定 drop、両方向の masquerade）と、WireGuard の応答が SG の egress の許可なしで通るか（SG はステートフルなので通る想定。オンプレの `PersistentKeepalive` が通信を保つ）。③`ec2:recover`（`WireguardSystemRecoverAlarm`）が t4g で使えるか。④**トンネルそのもの（`latest handshake` の途絶）の監視は未作成**（EC2 の中から `PutMetricData` する案。IAM と名前空間を足す必要がある）。EC2 の死活（ステータスチェック）だけを見ている。⑤Webhook の再送の有無（Mautic・Chatwoot がオンプレの停止中に取りこぼした分を後から送るか）は、DD-07 の縮退運転で確かめる。⑥OS の更新は手動（4.2.1）。自動更新は入れていない。⑦AMI の変更で EC2 を置き換えると、ENI が「使用中」で失敗する見込み（未検証。4.2.1）。⑧`WireguardIngressCidr` は `0.0.0.0/0`（オンプレの IP が固定でないため）。固定の IP が使えるなら絞る | `wireguard.yaml`、`network.yaml`、4.2.1 |
| **n8n のハートビート** | 実機で確かめる: ①n8n の HTTP Request ノードが、AWS の資格情報（アクセスキー）で `PutMetricData`（CloudWatch の Query API）に署名でき、`ComeGin/OnpremN8n` で通ること（名前空間の綴りの違いは `AccessDenied`）。②n8n を 15 分止めるとアラームが ALARM になり、再開で OK に戻り、どちらも ops に通知が届くこと。③5 分の送信間隔と 5 分の期間の境目で、1 期間のデータが 0 になる揺れがあっても、3 期間連続でなければ発火しないこと。④`heartbeatEnabled` が `false` の環境（開発）では、ALARM のままになること（意図どおり） | `observability.yaml`、`iam.yaml`、4.10 |
| **オンプレの IAM ユーザー** | アクセスキーの発行（4.5）。S3 の署名付き URL（Strapi の S3 プロバイダー）が、IAM ユーザーのキーで動くこと。ローテーションの運用（キーは 1 ユーザー 2 つまで）。Strapi のアップロードの ACL（`BucketOwnerEnforced` のバケットなので、ACL を付けない設定が要る。`strapi-system` 側） | `iam.yaml`、4.5 |
| **Mautic** | ①`MAUTIC_SITE_URL` の設定名と形式（公式の「local.php の設定は `MAUTIC_<大文字の名前>`」に基づく想定）。`trusted_proxies` は 2026-10-26 に、環境変数では効かない（`TrustMiddleware` は local.php と parameters_local.php だけを読む）と分かり、派生イメージの entrypoint で parameters_local.php に書く形にした（実機では未確認。インストール後の Site URL が `https://` であることで確かめる）。②メールの設定名（SMTP は管理画面で設定する）。③非同期のキューを使うなら `mautic_worker` のサービスを足す。④`mautic-web` を 2 タスク以上にするには、セッションの保存先（Valkey か RDS）を決める。⑤派生イメージの `config.php` のパッチは、上流の版を上げるとパターンが合わなくなりうる（そのときはビルドが失敗する。黙って検証なしにはならない）。⑥Mautic 本体の起動と、`/installer` でのインストール | `services/mautic-*.yaml`、`images/mautic/Dockerfile` |
| **Chatwoot** | `SAFE_FETCH_ALLOW_PRIVATE_NETWORK=true` で、管理画面から Webhook を試し送信して `10.99.0.2:5680` に届くこと（SG の出口を絞ったので、届かないときは SG の出口と WireGuard の SG を見る）。S3 をタスクロールで使えるか（`AWS_ACCESS_KEY_ID` を空のまま SDK の既定の探索に倒れるか。倒れなければ専用の IAM ユーザーのキーを Secret に）。有効にする拡張を採用バージョンの `db/schema.rb` で確かめる。Rails 本体で `PGSSLMODE=verify-full` が効くか | `services/chatwoot-*.yaml`、`ops-tasks.yaml` |
| **RDS への TLS** | すべてのサービスが検証つきで接続する形にした（4.7 の表）。**実機の RDS で、各製品が検証つきで繋がること**（とくにオンプレの Strapi と n8n・Chatwoot の Rails・Mautic 本体）。繋がらない製品があっても、`PostgresForceSsl` を 0 にしたり検証を外したりする前に、製品側の設定を探す | `data.yaml`、4.7 |
| **エンジンのバージョン** | Aurora は `8.4.mysql_aurora.8.4.8` と `16.15`（2026-10-26 時点の東京の最新。マイナーは自動で上がる）。Valkey は `8.0`（CloudFormation と ElastiCache が受け付けるかを実機で確かめる。無ければ 7.2。開発は `valkey/valkey:8-alpine`）。Chatwoot の Sidekiq に問題が出たら、同じノードタイプのまま Redis OSS 7.1 に切り替える | `data.yaml` |
| **admin-auth** | PKCE は今は必須にしていない（ALB が送るか確認できないため。Wave 4 で確かめる）。**許可リストから外しても、ALB のセッション Cookie は最大 12 時間有効**（`OidcSessionTimeoutSeconds` を短くするかの検討を含む）。ALB のクライアント認証は `client_secret_post`（2026-10-29 に本番で確定。basic では 561。4.19）。ログインの後に認可が続かない件（after フック）の本番だけの原因は未特定（戻り先を変えて回避済み）。ALB と Better Auth の組み合わせの実地確認 | `edge.yaml`、`services/admin-auth.yaml` |
| **フラットレートプラン** | 購読の実機での確認（Free Tier のアカウントは不可）。apex か `www` か（プランは 1 apex まで）。allowance を超えた後の挙動。標準アクセスログは Pro 以上（Free は無し）。`/404.html` を `frontend/verdant-virgo` に作る | `global/template.yaml`、`cdn.yaml` |
| **WAF** | Common ルールの Count から Block への切り替え（判断は R1。4.16）、しきい値の実測、WAF のログの配信権限（デプロイ主体に `logs:CreateLogDelivery` と `logs:PutResourcePolicy` などが要る見込み）。ALB のアクセスログは未設定 | `edge.yaml`、4.16 |
| **ネットワーク** | タスクのセキュリティグループの外向きは tcp の全ポートを `0.0.0.0/0` に開けている（ECR・Secrets Manager・SES が呼ぶ外部 API）。**Chatwoot の 2 つだけは 2026-10-26 に宛先で絞った**（443・587・RDS・Valkey・`10.99.0.2:5680`。`SAFE_FETCH_ALLOW_PRIVATE_NETWORK` で製品側の SSRF 対策が外れるため）。ほかのタスクは未着手 | `network.yaml` |
| **データの保全** | EFS の復元手順の確認（日次の自動バックアップ）。Aurora の Enhanced Monitoring・Performance Insights は付けていない。Aurora はクラスターなので、止まった時間の実績を見て、読み取りの複製（フェイルオーバーの先）をクラスターに足すだけで冗長化できる（TA-06 の 4.6） | `data.yaml` |
| **見積もり** | 費用の見積もり（TA-06 の 9 節）。アラームの数、Container Insights、WAF のログ、WireGuard の EC2 と Elastic IP、インターネットへのデータ転送（RDS の応答・Webhook）を含める。3 節の増減の概算は未確認の単価に基づく | 3 節 |
| **CSP（ADR-25）** | 公開サイトの `Content-Security-Policy` をどこで付けるか（CloudFront のカスタムの応答ヘッダーポリシーか、Astro 側か）。CloudFront で付けるなら、フラットレートプランの Free で独自の応答ヘッダーポリシーが使えるかを確かめる。GA4 の許可は Google の CSP ガイドの表に合わせる | `cdn.yaml` |
| **未着手の設計** | 収益化（`points-api`・3106・`E-19` の S3 Object Lock）。オンプレの **Strapi** のハートビートのアラーム（監視アプリと n8n のスケジュール実行のハートビートはある）。`consent-api` の TTL とバックアップ（TA-06 の 11 節） | — |
| **音声 SEO BI の SFU（ADR-33）** | ①**実機で一度も動かしていない**（warm pool からの起動でライフサイクルフックが待機に入り、`comegin-livekit-boot` が 600 秒以内に `CONTINUE` を返すこと。Elastic IP の付け替え。Caddy の証明書が停止・起動のあとも残ること）。②SSM の SecureString のパラメータの作成と、エージェント・監視アプリへの同じ値の配布（人）。③費用の見積もり（3 節）。④止め忘れのアラーム（2026-11-23 に決定。InService が 3 時間〈`RunningAlarmHours`〉続いたら `ops` に知らせる `RunningTooLongAlarm`。起動の失敗はアラームにせず、`livekit-sfu.mjs start` がその場で知らせる。TA-05 の項目 25。**未デプロイ**） | 4.20、`stacks/livekit-sfu.yaml` |

## 6. 設計書との差分と判断メモ

- **Secret が 22 個**（`secrets.yaml`。自動生成 13・人が入れる 9。ほかに RDS が管理するマスターの 2 個）。ADR-21 で Strapi と n8n の鍵類を外した（`DB_PASSWORD` の 2 個だけ残す）。ADR-24 で Cal.com の 4 個を、ADR-25 で Umami の 2 個（と `services/umami.yaml` が作っていた `DATABASE_URL` の 1 個）を外した。
- **ECR は 2 本**: Mautic と Chatwoot。**DB に接続する上流のイメージは、薄い派生イメージ**（RDS の CA を足したもの。4.7）にして置く。TA-06 の 3.2「イメージは ECR に置く」に従う。Strapi・n8n・n8n-runners は、オンプレで動かすので置かない（ADR-21）。自作のサービス（consent-api・admin-auth）は ADR-26 で Lambda になり、ECR を外した（2026-10-12）。
- **`cdn.yaml`・`ses.yaml`・`ops-tasks.yaml`・`alarms.yaml`**: 固定シートの一覧にないが必要なので足した（OAC 専用の Astro バケットとデプロイ用 IAM の対象、SES のドメイン ID、DB 作成のタスク、アラーム）。
- **イメージのタグは製品ごと**（2 個）: mautic-web と mautic-cron、chatwoot-web と chatwoot-worker のずれを防ぐ。タグは `<上流のタグ>-<ビルドの連番>`。
- **RDS のマスターの資格情報**: TA-06 の 7 節は「タスクには渡さない」とするが、アプリ用ユーザーを作る 1 回だけのタスクには要る。`ops-tasks.yaml` の専用の実行ロールだけが読める。
- **DB の TLS は、検証をしない形を作らない**: 暗号化だけにして逃がすことはしない。Prisma の Rust のエンジンが `sslmode` だけでは検証しない点は、実験で確かめて `sslaccept=strict` を付けた（4.7）。Mautic は上流が CA を渡す設定項目を持たないため、ビルド時にパッチを当て、当たったことを確かめられなければビルドを失敗させる。
- **Mautic の config は EFS で覆う（既定で有効）**: 公式イメージの `config/` には `.gitkeep` しか無く、覆っても既定のファイルは隠れない。`local.php` は entrypoint が無ければ作る。init コンテナは不要（イメージの中身を確かめた上での判断。4.10）。
- **n8n のハートビート**（TA-05 の 4 節の項目 3）: 監視アプリの名前空間（`ComeGin/Onprem`）とは別の `ComeGin/OnpremN8n` にした（n8n がオンプレの生存を偽れないように。TA-04 の 1 節）。期間（5 分）・期間数（3）・通知のスイッチ（`HeartbeatAlarmActionsEnabled`）は既存のハートビートと共有した（n8n も 5 分ごとに送るため）。そのため、開発機を止めるときは 2 つのアラームを一緒に無効にする（4.15）。送信の権限は、新しい IAM ユーザーを作らず、既存の `onprem-n8n-sns` の管理ポリシーに `PutMetricData`（`Resource: '*'`、条件 `cloudwatch:namespace`）の文を足した（ユーザーとポリシーの名前を変えないので、作り直しにならない）。`Resource: '*'` は、このアクションがリソースレベルの権限に対応しないための意図した例外。**ポリシーの `Description` を直した**が、`Description` は更新で置き換えになり、名前が固定のため**デプロイ後に変えると更新が失敗する**（未デプロイのうちに直した）。
- **n8n の SNS**: オンプレの n8n は、IAM ユーザー `onprem-n8n-sns` のアクセスキーで 2 トピックに発行する（前回のロール `sns-publisher` と、Assume Role・Use System Credentials は廃止。ADR-21）。キーは CloudFormation で作らず、人が発行する（4.5）。
- **Cal.com のセルフホストを外した**（ADR-24。ユーザーの決定による例外。TA-01 の 8 節の SaaS の基準は変えない）: Cal.com は SaaS（cal.com の無料プラン）にして、公開サイトに埋め込む。**デプロイ前に外した**（まだ一度もデプロイしていないので、Retain のリソースや Secret は AWS に残っていない）。**ADR-24 で SaaS に。cal.com への外向きの通信は訪問者のブラウザからだけで、AWS からは無い**（クラウド側から cal.com を呼ばない）。外したもの: `services/calcom.yaml`・`images/calcom/`、ECR の `calcom` リポジトリ、Secret 4 個（`calcom/DB_PASSWORD`・`NEXTAUTH_SECRET`・`CALENDSO_ENCRYPTION_KEY`・`GOOGLE_API_CREDENTIALS`）、RDS の `calcom` データベース（ops-tasks の作成も）、ALB の `cal.` のルール（OIDC）とターゲットグループ、ACM の SAN、Route 53 の `cal.`、WAF の `rate-limit-booking`（パラメータ `WafRateLimitBooking`）、SG（`CalcomSecurityGroup` と ALB・RDS からの許可）、ロググループ、アラーム 2 つ（実行中のタスク数・unhealthy）、`ALB_PROTECTED_HOSTS` の `cal.`、親の `CalcomService` とパラメータ（`CalHost`・`CalcomPort`・`CalcomImageTag`・`CalcomDesiredCount`・`CalcomCpu`・`CalcomMemory`）。ホスト名 `cal.comegin.com` は使わない（DNS にレコードを作らない）。デプロイ用の設定ファイルのパラメータの上書きに `Calcom*`・`CalHost`・`WafRateLimitBooking` を書いていたら、デプロイ前に消す（未知のパラメータは更新を失敗させる）。
- **Umami を外した**（ADR-25。ユーザーの決定による例外。TA-01 の 8 節の SaaS の基準は変えない）: アクセス解析の正本を GA4（SaaS）にした。**デプロイ前に外した**（まだ一度もデプロイしていないので、Retain の ECR と Secret は AWS に残っていない。前の版をデプロイ済みの環境では、`comegin/<env>/umami` の ECR と `comegin/<env>/umami/*` の Secret を手で消す。RDS の `umami` データベースも手で消す）。外したもの: `services/umami.yaml`（タスク定義・サービス・実行ロールとタスクロール・`umami/DATABASE_URL` の Secret）・`images/umami/`、ECR の `umami` リポジトリ、Secret 2 個（`umami/DB_PASSWORD`・`APP_SECRET`）、RDS の `umami` データベース（ops-tasks の作成も）、ALB の `stats.` のルール 3 つ（訪問者向け `/script.js`・`/api/send`、機械向け `/mcp`、OIDC）とターゲットグループ、ACM の SAN、Route 53 の `stats.`、WAF の `rate-limit-api` の `/mcp` の条件（`/mcp` を受けるサービスが無くなった）、SG（`UmamiSecurityGroup` と ALB・RDS からの許可。ALB の egress も）、ロググループ、アラーム 2 つ（実行中のタスク数・unhealthy）、`ALB_PROTECTED_HOSTS` の `stats.`、親の `UmamiService` とパラメータ（`StatsHost`・`UmamiPort`・`UmamiImageTag`・`UmamiDesiredCount`・`UmamiCpu`・`UmamiMemory`）。デプロイ用の設定ファイルのパラメータの上書きにこれらを書いていたら、デプロイ前に消す（未知のパラメータは更新を失敗させる）。**ACM の証明書は SAN が減るので置き換わる**（新しい証明書を DNS 検証してから差し替える）。**PostgreSQL の SG の `GroupDescription` を直したので、この SG も置き換わる**（未デプロイのうちに直した。デプロイ後に変えると RDS の SG の付け替えになる）。
- **Strapi・n8n を外した**（ADR-21）: `services/strapi.yaml`・`services/n8n.yaml`・`images/n8n/`、ALB の `cms.`・`n8n.` のルールとターゲットグループ、ACM の名前、Route 53 のレコード、WAF の `cms.` の API の分、ECR の 3 本、Strapi と n8n の鍵類の Secret（9 個）、アラーム 4 つ、ログのグループを外した。**ECR のリポジトリと Secret は `DeletionPolicy: Retain` なので、テンプレートから外しても AWS に残る**（ロググループは消える）。 まだ一度もデプロイしていないので実害は無いが、前の版をデプロイ済みの環境では、不要な ECR のリポジトリと Secret を手で消す。RDS の `strapi`・`n8n` データベースと、S3 の Strapi のメディアのバケットは、データの置き場として残した（ops-tasks の DB 作成もそのまま）。
- **Service Connect を廃止した**: n8n への Webhook と n8n からの API の呼び出しにしか使っていなかった。cluster の名前空間、4 つのサービスの設定とパラメータ、n8n 関連の SG のルールを外した。n8n（オンプレ）から Chatwoot・Mautic の API は ALB の機械向けのルール経由になる（1.1）。
- **データベースは Aurora Serverless v2**（2026-10-27。ユーザーの条件「アプリケーション側に互換がある場合はサーバーレス、それ以外はクラスター。サーバーレスとクラスターでコストを比較すること」）。単価は Pricing API の東京の値（月 730 時間）:
  - **互換**: MySQL（Mautic）も PostgreSQL（Chatwoot・admin-auth・Strapi・n8n）も、Aurora Serverless v2 に互換がある（同じ Aurora のエンジン。Chatwoot が使う pgvector も含む）。東京で Aurora MySQL 8.4 互換と Aurora PostgreSQL 16.15 の `db.serverless` が使えることを、2026-10-27 に `DescribeOrderableDBInstanceOptions` で確かめた → **どちらもサーバーレス**
  - **コストの比較**: サーバーレスは $0.15/ACU 時（最小 0.5 ACU で月 $55、平均 1 ACU で月 $110、上限の 2 ACU で月 $219）。クラスターのいちばん安い構成は db.t4g.medium（$0.113/時＝月 $82。db.t3.medium は $0.125/時）で、T 系は CPU クレジットの超過料金（$0.09/vCPU 時）がかかりうる。**損益分岐は平均 0.75 ACU**。どちらも一時停止はできない（自動の一時停止は接続がゼロの状態が続かないと効かず、Mautic の毎分の cron と、Chatwoot・n8n・Strapi の常時の接続で止まらない）。平均が 0.75 ACU を超え続けるならクラスターのほうが安いので、`ACUUtilization` のアラームと Cost Explorer（使用タイプ `Aurora:ServerlessV2Usage`）で見直す
  - **経緯**: 2026-10-26 は「高コストでなく互換があればサーバーレス」の方針で、MySQL はサーバーレス、PostgreSQL は「1 ACU 程度が要る」という想定でクラスターにした。その前は RDS の単一インスタンスと比べてサーバーレスを高コストとしたが、方針の選択肢に単一インスタンスは無いので撤回した。2026-10-27 に条件の文言（互換があればサーバーレス）に合わせ、PostgreSQL もサーバーレスにした
  - **1 つにまとめられない**: Aurora はクラスターごとにエンジンが 1 つで、Mautic は MySQL 専用（インストーラーのドライバーは `pdo_mysql` だけ）、Chatwoot は PostgreSQL 専用。PostgreSQL の側は、1 つのクラスターを 4 アプリで共有している
  - **Valkey はノードを持つクラスター**（cache.t4g.micro × 1）。ElastiCache Serverless は常にクラスターモードで、対応するクライアントしか使えず（公式の troubleshooting）、Chatwoot の Sidekiq は Redis Cluster に対応しないため、互換が無い
  - Aurora はストレージが自動で伸びるので、空き容量のアラーム 2 つを外した。RDS のイベントは、インスタンスとクラスターの 2 つの購読にした（ops トピックのポリシーも、発行元の `db:` と `cluster:` の両方を許す。`cluster:` が無いとクラスターのイベントが黙って拒否される）。最大 ACU への張り付きは `ACUUtilization` のアラームで知る
- **WireGuard の終端だけは EC2**（計算資源は、特に理由が無ければ ECS on Fargate か Lambda にする方針の例外）: Fargate では WireGuard を動かせない（カーネルのモジュールと `NET_ADMIN` の権限が要るが、Fargate のタスクには付けられない。経路表の宛先にする固定の ENI も持てない）。Lambda は常駐できない。AWS Site-to-Site VPN は、オンプレ側に固定のグローバル IP が要り（オンプレの IP は固定でない）、IP なしで使う証明書の認証には AWS Private CA の費用がかかる。そのため、いちばん小さい EC2（t4g.nano。月 $4 前後）を 1 台置く。
- **WireGuard の SG は `network.yaml` に置いた**: SG は子スタック間の循環参照を避けるため network.yaml にまとめる流儀に合わせた。`wireguard.yaml` には `WireguardSecurityGroupId` を渡す。経路（`AWS::EC2::Route`）は `wireguard.yaml` が持ち、`network.yaml` の `PrivateRouteTableId` を親が渡す。
- **WireGuard の ENI を別のリソースにした**: 経路表の宛先を ENI にして、送信元／宛先チェックの無効化と Elastic IP の関連付けも ENI に付ける（固定シートの「EC2 の ENI」）。
- **両方向の masquerade**（固定シートの「オンプレから VPC への通信は SNAT」に、VPC からオンプレの向きを足した）: オンプレに VPC のタスクの IP への経路を持たせないため。代わりに、オンプレの nginx から見える送信元が `10.99.0.1` だけになる。
- **forward は既定で drop、新しい接続の許可は 2 行**（ほかに戻りの通信の `ct state established,related accept` が 1 行）: オンプレから VPC は tcp 5432 だけ、VPC からオンプレは `10.99.0.2:5680/tcp` だけ（固定シートのとおり。オンプレから VPC は、ポートも 5432 に絞った）。
- **オンプレの公開鍵を SSM のパラメータにした**: user-data に鍵を埋めないため、鍵の入れ替えでインスタンスが置き換わらない。EC2 が 2 分ごとに読む（`wg-peer-sync`）。パラメータ `OnpremWireguardPublicKey`（固定シート）は、このパラメータの値になる。
- **`ec2:recover`**: `StatusCheckFailed_System` のアラームに自動復旧のアクションを付けた（固定シートの「StatusCheckFailed（ops トピック）」に足した）。
- **パラメータ名**: `OnpremWireguardCidr` は WireGuard のアドレス帯（`10.99.0.0/24`）。UDP の受信元は別名の `WireguardIngressCidr`（既定 `0.0.0.0/0`）。`OnpremWebhookPort`（5680）、`WireguardServerAddress`（10.99.0.1）、`WireguardInstanceType`、`WireguardAmiSsmId`・`WireguardFixedAmiId`（AMI の固定）を足した。
- **`CAPABILITY_NAMED_IAM`**: 既存のテンプレートが IAM ロールに固定の名前を付けていたのに、`samconfig.toml.example` は `CAPABILITY_IAM` だけだった（デプロイで拒否される）。IAM ユーザーも固定の名前なので、例を直した。
- **SNS の購読解除**: トピックポリシーだけでは止まらず、`AuthenticateOnUnsubscribe` が要る（4.4）。TA-04・TA-05 には、リードが訂正を追記済み。**2026-10-27**: 補助として残していたトピックポリシーの `sns:Unsubscribe` の Deny は、SNS が受け付けない action で初回のデプロイが失敗した（`Policy statement action out of service scope!`）ので外した。
- **PostgreSQL のデータベースは 4 つ**（`chatwoot`・`admin_auth`・`strapi`・`n8n`。`points` と、ADR-24 で外した `calcom`、ADR-25 で外した `umami` を除く。もとは 6 つで、TA-05 は 5 つ、TA-06 は 7 つと食い違っていた）。
- **mautic-web はローリング更新**、mautic-cron は止めてから起動する（二重実行の防止。更新中は短く止まる）。
- **WAF**: `auth.` ホストにもレート制限をかけた（Better Auth のレート制限は `X-Forwarded-For` を信頼するため、効き目は WAF に頼る）。
- **cfn-guard の指摘のうち意図した例外**: ALB の 443 を `0.0.0.0/0` に開ける、タスクの外向き、`Resource: '*'` しか書けないアクション（`ecr:GetAuthorizationToken`・`ssmmessages`・`PutMetricData`）、E-15 の写しの Object Lock・アクセスログ・レプリケーション、RDS の Multi-AZ とマスターユーザー名、S3 のアクセスログとレプリケーション。理由は各テンプレートのコメントにある。

## 7. 設定スクリプトが止まったときの操作（本番のクラウド）

2026-11-02 に `setup/manual-steps.md` の 8 節（8.1・8.3・8.4・8.5）から移した（置き場所の決まりは `setup/00-setup-overview.md` の冒頭）。表示の id の早見表は `setup/manual-steps.md` の 0 節。オンプレの本番（本番の MCP・MCP の dist・本番の n8n・監視アプリ）は `onprem/README.md` にある。

設定は `~/.config/comegin/setup/prod.conf`（雛形は同じ `setup/setup.conf.example`）。本番でスクリプトが行うのは、外部の値の形式の確認（GA4）・OpenSEO・admin-auth の確認・オンプレの確認・本番の Chatwoot と Mautic の API でできる初期設定・本番の MCP の env ファイルまで。画面でしかできないことと AWS への書き込みは、案内して止まる。`ga4`・`openseo` は prod でも動き、**Google の手順（`ga4:property`・`openseo:google-oauth-client`・`openseo:gsc-connect`・`openseo:ga4-connect`）は prod だけで出る**（`setup/manual-steps.md` の 7.4・7.5。AWS に展開して公開サイトが動いてから）。`onprem` は、AWS のデプロイ（`cloud/README.md`）の後に WireGuard → Strapi → n8n の順で人が立ち上げる手順を表示する。手順の正本は `onprem/README.md` と `onprem/wireguard/README.md`。

### 7.1 AWS のデプロイ（`cloud`）

本番の段階 `env`・`deploy`・`images` と、`apps` の最初・`operate` の確認は `cloud`（`cloud/setup/index.mjs`）が受け持つ（`setup/README.md` の「本番の段階」）。AWS には読み取り（`sts get-caller-identity`・`cloudformation describe-stacks`・`ecr describe-images`・`secretsmanager describe-secret`）しか行わず、デプロイ・プッシュ・Secret の値の書き込みは人が自分の端末で行う（`cloud/README.md` の 2 節）。`samconfig.toml` の値と Secret の値は表示しない。

| 表示の id | すること |
|---|---|
| `cloud:env` | AWS CLI・SAM CLI（1.154 以上）・Docker・pnpm 11 を入れる。AWS の認証は `AWS_PROFILE` か `aws sso login`（アカウントが既定の `798560359429` でなければ止まる。別のアカウントに出すなら `prod.conf` の `AWS_ACCOUNT_ID`）。`cp cloud/samconfig.toml.example cloud/samconfig.toml`（600）にして、`RunLogAdminPrincipalArns`・`GoogleClientId`・`AdminBootstrapEmails` を書く（CloudFront の 2 つは次の段階で書く） |
| `cloud:global` | `node cloud/deploy.mjs --config-env global`（`sam deploy` の包み。デプロイしたコミットを記録する。`cloud/README.md` の 4.1） |
| `cloud:cloudfront-params` | 表示された global の出力（`CertificateArn`・`WebAclArn`）を `samconfig.toml` の `CloudFrontCertificateArn`・`CloudFrontWebAclArn` に書く |
| `cloud:sam-deploy` | `node cloud/deploy.mjs`（`sam build`〈必須〉→ `sam deploy` を順に行い、デプロイしたコミットを記録する。未コミットの変更があると止まる。4.2）。ECR のリポジトリもここで作られる。実行中なら終わるまで待つ。失敗しているなら CloudFormation のイベントで原因を確かめる |
| `cloud:rollback` | 本番スタックが `ROLLBACK_COMPLETE`（初回の作成が失敗して戻された。更新できない）。イベントで原因を確かめてテンプレートを直し、`aws cloudformation delete-stack` → `wait stack-delete-complete` で消す（入れ子のスタックの Validation failure は `aws cloudformation describe-events --stack-name <その ARN> --filters FailedEvents=true` で見る） |
| `cloud:leftovers` | 本番スタックが無いのに、固定の名前の Retain のリソース（SNS 2・`comegin/prod/*` の Secret・runlog-archive の S3・ECR 2）が残っている。作成の失敗で戻されずに残ったもので、そのままでは `sam deploy` が名前の衝突で失敗する。中身が空なのを確かめてから、表示されたコマンドで消す（Secret は `--force-delete-without-recovery`。データがあるなら消さずに止まって、リソースのインポートを考える）。2026-10-27 の初回のデプロイで起きた |
| `cloud:secrets` | `comegin/prod/admin-auth/GOOGLE_CLIENT_SECRET` に値を入れる（4.6）。SMTP の 4 つ（4.9）は、製品ごとに `cloud:smtp-chatwoot`・`cloud:smtp-mautic` の `!` で手順を出して `yes` を待つ（Chatwoot・Mautic の DesiredCount を上げる前〈4.11〉に入れる。まだ上げないなら `yes` で進めてよい）。FAQ ボットの 2 つは `chatwoot-prod`（段階 `apps`）が案内する |
| `cloud:db-init` | 段階 `apps` の最初。`cloud/README.md` の 4.8 の手順で `comegin-prod-db-init-postgres` と `comegin-prod-db-init-mysql` を RunTask する（ログの最後が `db-init-<engine>: done`）。スクリプトはロググループ `/comegin/prod/tasks` を、今の本番スタックの作成の後に絞って読み、見つけたら状態に残す（ログは 30 日で消えるため。スタックを作り直すとパスワードが変わるので確かめ直す）。同じ段階で、global の 2 回目・SNS の購読（`--authenticate-on-unsubscribe` 付きか）・SES の本番アクセスと DKIM・MAIL FROM・`comegin.com` の DMARC（無い・厳しい照合）・WireGuard の AMI の固定・オンプレの IAM ユーザーのキー・SMTP の Secret を読み、済んでいなければ警告する（止めない） |
| `cloud:push` | 表示されたコマンド（ECR へのログイン → `node cloud/images/build-push.mjs <製品>`（chatwoot か mautic）。`docker build --platform linux/amd64` と 2 つのタグの `docker push` の包み）を実行する（4.7）。タグを変えるときは、`samconfig.toml` にタグを書く → push → `node cloud/deploy.mjs` の順（push が先）。タグは本番スタックのパラメータ `ChatwootImageTag`・`MauticImageTag` の今の値（スクリプトは `samconfig.toml` の同じ値を読む）。上流のタグとダイジェストの正本は `cloud/images/<製品>/upstream.json`（版を上げたらこのファイルだけを変える）。同じ段階の `cloud.image-commit`（設定の状況の項目。止める判定には混ぜない）が、記録のタグ `<タグ>-rev-<コミット>` と `origin/main` の差でビルド忘れを知らせる |

### 7.2 本番の admin-auth

`admin-auth` は、本番の discovery（`https://auth.comegin.com/.well-known/openid-configuration`。ほかのホストなら `prod.conf` の `AUTH_HOST`）を読んで確かめるだけで、AWS には書き込まない。DB の移行と ALB のクライアント登録は、表示された手順のとおり、人が自分の端末で運用の Lambda（`admin-auth-ops`）に `{"action":"migrate"}` と `{"action":"register-alb-client"}` を送る（`cloud/README.md` の 4.19）。管理画面に Google でログインできたら `ADMIN_AUTH_PROD_READY=yes` を書く（移行の有無は DB の中にあり、外から読み取りだけでは確かめられないため申告制）。

### 7.3 本番の Chatwoot（`chatwoot-prod`）

開発の `chatwoot` と同じ API の手順を、本番（`https://chat.comegin.com`）に向けて行う。本番は `rails runner` を使わないので、最初の 2 人は画面で作る。画面の操作・コマンド・止まったときの見方の詳細は `cloud/README.md` の 4.17 の 1〜3。

1. `cloud/README.md` の 4.17 の「前提」のとおり、`db:chatwoot_prepare` を済ませ、chatwoot-web → chatwoot-worker の順に起動しておく（4.10・4.11）
2. `https://chat.comegin.com` を開き（admin-auth の Google ログインの内側）、onboarding で最初の管理者とアカウントを作る。管理者のプロフィール設定のアクセストークンを `CHATWOOT_ADMIN_TOKEN=`、URL の `/app/accounts/<数字>/` を `CHATWOOT_ACCOUNT_ID=` に書く
3. 設定 → 担当者（英語の画面では Settings → Agents）の「担当者を追加」で、エージェント専用ユーザー（担当者の権限）を招待し、招待メールからパスワードを決めてログインする。そのユーザーのトークンを `CHATWOOT_AGENT_TOKEN=` に書く（`mcp-prod` と共用。ADR-17）
4. 親スタックの出力 `FaqBotFunctionUrl` の末尾に `webhook` を付けた URL を `FAQ_BOT_WEBHOOK_URL=`、本番の公開サイトの URL を `PUBLIC_SITE_URL=` に書いて、`node setup/setup.mjs --target prod --only chatwoot-prod` を実行する
5. 止まったら、表示されたコマンドで FAQ ボットの access_token と secret を Secrets Manager に入れ（値は画面に出さず、パイプで渡す）、案内に出るトークンの指紋（SHA-256 の先頭 8 文字。秘密値ではない）を `FAQ_BOT_SECRETS_STORED=<指紋>` に書いて実行し直す。ボットが作り直されてトークンが変わると指紋が合わなくなり、もう一度入れるよう案内される

管理者のトークン（`CHATWOOT_ADMIN_TOKEN`）は `prod.conf` だけに置き、状態ファイルには写さない。初期設定が終わったら `prod.conf` から消してよい（その後の `chatwoot-prod` は止まって案内する）。

ほかの担当者は、各自のプロフィールで「新しい会話が作成されたとき」のメール通知を有効にする（本人のトークンでしか変えられない。`cloud/README.md` の 4.17 の 5）。2026-11-03 の時点で、本番のユーザーは管理者とエージェント専用ユーザーの 2 人だけ（どちらも受信箱のメンバー）。担当者を足したときに、この手順を行う。

本番の Chatwoot の API を手で叩くときは、ヘッダーを **`api-access-token`（ハイフン）**にする。`api_access_token`（アンダースコア）は ALB を通る間に捨てられ、正しいトークンでも `401`（「続行するにはサインイン…」）になる（2026-11-03 に確かめた。設定スクリプトはハイフンで送っている）。

### 7.4 本番の Mautic（`mautic-prod`）

開発の `mautic` と同じ API の手順（カスタム項目・フォーム consult と自動返信・社内通知・作り済みの登録のフォーム optin と確認のメールの非公開化〈2026-12-29。ADR-40〉・セグメント mql と email-optin）を、本番（`https://mkt.comegin.com`）に向けて行う。本番の `config/local.php` は EFS にあり、開発のように PHP で書き換えないので、設定は画面で行う（止まったときの案内のとおり）。

- インストール（`/installer`）、API の有効化、Webhook のキューモード（`command_process`）と私設アドレスの許可（`10.99.0.2` だけ。オンプレのアドレスを変えたら `prod.conf` の `ONPREM_WEBHOOK_HOST`）、CORS（本番の公開サイトのオリジンだけ）、メール（SES の SMTP）
- 初期設定用の API 認証情報（管理者が作る）を `MAUTIC_SETUP_CLIENT_ID=`・`MAUTIC_SETUP_CLIENT_SECRET=` に書く（エージェント用の `MAUTIC_CLIENT_*`・analytics-reporter 用の `MAUTIC_RO_CLIENT_*` とは別の認証情報にする。どれも上流の権限は管理者〈`onprem/README.md` の「本番の MCP」〉。初期設定が終わったら `prod.conf` と画面から消す〈`setup/00-setup-overview.md` の P15〉。消した後は、フォーム consult・自動返信・社内通知・セグメント mql と email-optin の ID と、登録のフォームをやめた印 `MAUTIC_OPTIN_FORM_RETIRED` が状態にそろっていれば、`mautic-prod` は初期設定を飛ばして cron の台数だけを確かめる。初期設定をやり直すとき〈画面でフォームを消したなど〉と、初期設定の定義を変えたとき〈2026-11-09 の社内通知、2026-12-29 の自動返信の再開のリンクと登録のフォームの廃止。`mautic-prod:setup-client` で止まる〉だけ、作り直して書く）
- 済んだら `MAUTIC_PROD_SETTINGS_DONE=yes`（設定は EFS の中で、外から確かめられないため申告制）
- 夜間の停止（2026-11-25）に合わせた配信停止の文言（4.11 の「夜間の停止」）が済んだら `MAUTIC_PROD_NIGHT_EMAIL_DONE=yes`（`mautic-prod:night-email` で止まって案内する）
- 送信の API 認証情報（2026-12-24。ADR-36）: 歯車 → API Credentials → New で、名前 `control-plane-publish`（ほかの認証情報と共有しない。監視アプリの `campaign-send` だけが使う）。上流の権限は管理者になる（Mautic のロールで絞れない）ので、control-plane の許可リストのクライアントでメールとキャンペーンの公開などに限って使う。Public Key と Secret Key を `prod.conf` の `CONTROL_MAUTIC_PUBLISH_CLIENT_ID=`・`CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET=` に書く（ほかの `*_CLIENT_ID` と同じ値なら `mautic-prod:publish-client` で止まる）。監視アプリへの写しと起動し直しは `onprem/README.md` の「監視アプリの送信の資格情報」
- 自動配信の送信の前提（2026-12-24。この順に止まって案内する）: クリックの追跡を戻して（Disable trackable urls を No。夜間はメールのリンクが 503 になる）`MAUTIC_PROD_TRACKABLE_URLS_DONE=yes`（`mautic-prod:trackable-urls`）→ SES のメールの種類を `MARKETING` にする（`mautic-prod:ses-mail-type`。4.9.2）→ `ses-feedback` の API 認証情報と Secret（`mautic-prod:ses-feedback`。4.9.9）→ 送信の API 認証情報（`mautic-prod:publish-client`。`onprem/README.md` の「監視アプリの送信の資格情報」）
- 配信の停止の後・再開の後に出る文（2026-12-29。ADR-40。最後に `mautic-prod:unsubscribe-message`・`mautic-prod:resubscribe-message` の順に止まって案内する。送信の前提ではない）: 歯車 → Configuration → Email Settings の Unsubscribe Settings の「Unsubscribed confirmation message」・「Resubscribed confirmation message」を、案内に出る文（`backend/mautic-system/dev/setup/index.mjs` の `UNSUBSCRIBE_MESSAGE`・`RESUBSCRIBE_MESSAGE`）に置き換えて Save し、`MAUTIC_PROD_UNSUBSCRIBE_MESSAGE_DONE=yes`・`MAUTIC_PROD_RESUBSCRIBE_MESSAGE_DONE=yes`。上流の既定は英語で、メールの停止・再開のリンクを開いた人に見える
- **フォーム consult の「キオスクモード」を画面で外さない。** 外すと、同じアドレスを入力するだけで、配信を停止した人の停止が解ける（理由は ADR-39）。外れていたら、`mautic-prod` をやり直すと戻る（初期設定用の API 認証情報が要る）
- 相談のたびに、メールアドレスの無い匿名のコンタクトが 1 件残る（キオスクモードの副作用。ADR-39）。害は無いが、一覧の件数には数えられる

画面ごとの値・インストーラーの不具合（DB のパスワード欄を空で送ると 1045）の対処・つまずいたときの表は、`setup/00-setup-overview.md` の P8 にある（2026-10-30 に本番で通した手順）。
API 認証情報は、歯車 → API Credentials → New で Authorization Protocol `OAuth 2`・Redirect URI `https://localhost`（必須の欄だが client_credentials では使わない）。一覧の Public Key がクライアント ID、Secret Key がシークレット。`prod.conf` は `chmod 600` にする。

Mautic と Chatwoot から n8n（I-11・I-12）への Webhook は、オンプレの本番の n8n の provision が作る（`middleware/n8n/provision`。宛先は `http://10.99.0.2:5680/webhook/...`）。
