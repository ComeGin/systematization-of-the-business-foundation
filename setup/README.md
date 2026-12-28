# バックエンド・フロントエンド全体の設定スクリプト（setup/）

オンプレの開発環境（`--target dev`）を、1 本のコマンドで最初から最後まで用意する。
各製品の起動・管理者の作成・トークンの発行・MCP の env ファイル・n8n のワークフローの取り込みまでを、**公式の CLI と API だけで**行う。
画面でしかできない操作に当たると、手順を表示して止まる。終わったら同じコマンドを実行し直せば、済んだ手順は飛ばして続きから進む。

本番（`--target prod`）は、外部の値の形式の確認（GA4）・OpenSEO・admin-auth の確認・オンプレの確認・本番の Chatwoot と Mautic の API でできる初期設定（`chatwoot-prod`・`mautic-prod`）・本番の MCP の env ファイル（`mcp-prod`）と、段階 `operate` の改善ループ（監視アプリ）の常駐（`next-js-prod`）・運用開始の仕上げの確認まで。画面でしかできないこと（Chatwoot の onboarding、Mautic のインストールと設定）と AWS への書き込み（Secrets Manager・運用の Lambda）は、案内して止まり、人が行う。

**全体の順番（設定スクリプトが確かめない AWS・オンプレの手順を含む）と、人が行う作業の一覧は [`setup/00-setup-overview.md`](../setup/00-setup-overview.md)。** 段階 `apps` の前提（DB の作成・ECS の台数）と本番の n8n の provision は、2026-10-28 からスクリプトが確かめる・行う。それでも確かめられない手順（公開サイトのビルドと配信など）は、そちらの 4 節にある。**設定の後の毎週の運用（記事の下書きから公開・配信まで。週 2 本）は [`setup/10-article-publishing.md`](10-article-publishing.md)。**

親スクリプトは 2 本ある。**バックエンド全体**（`setup/setup.mjs`）を先に、**フロントエンド全体**（`setup/frontend.mjs`。公開サイトと監視アプリ）を後に実行する（[フロントエンド全体](#フロントエンド全体setupfrontendmjs)）。オプション・終了コード・設定ファイル・状態ファイルは 2 本で共通（引数の解釈と実行の順番は `setup/lib/runner.mjs`）。

## 使い方

```bash
cd ~/ComeGin/systematization-of-the-business-foundation   # リポジトリのルート

# 1. 設定ファイルを用意する（最初の 1 回。必須は ADMIN_EMAIL だけ）
mkdir -p ~/.config/comegin/setup && chmod 700 ~/.config/comegin/setup
cp setup/setup.conf.example ~/.config/comegin/setup/dev.conf && chmod 600 ~/.config/comegin/setup/dev.conf
#    → エディタで ADMIN_EMAIL を書く

# 2. 何も変えずに、どこまで用意できているかを見る
node setup/setup.mjs --target dev --check

# 3. 実行する（止まったら案内に従い、同じコマンドを実行し直す）
node setup/setup.mjs --target dev
```

| オプション | 意味 |
|---|---|
| `--phase <段階>` | **prod だけ**。その段階だけを実行する（下の「本番の段階」）。省略すると `env` から `apps` までを順に進める。`google` は明示したときだけ動く。**`--phase all` は `--check` のときだけ**で、`env` から `operate` までのすべての段階を確かめる。dev に付けたとき・無い段階のとき・`--check` なしの `--phase all` は、何もせずに `1` で終わる |
| `--check` | 何も変えずに、各モジュールの状態を表示する。**状態ファイルにも書かない**（`ctx.state.set` は「check の中で状態を書こうとした: <key>」を投げ、そのモジュールは「? 確かめられない」になって次へ進む）。モジュールが返す `items` のうち `action`・`warn`・`unknown` も「✗ 更新が必要」「! 警告」「? 確かめられない」の行で出し（デプロイ忘れの検知のように `ok` と `notes` に混ぜない項目があるため。監視アプリの「設定の状況」と同じ項目）、✗ と ! の項目ごとの**詳しい直し方**（下の「✗ 更新が必要で止まったとき」）と、最後に件数をまとめる。`--check` なしの実行では、各モジュールの実行の後に読み取りだけの確認をして同じ行を出し、**✗ が 1 つでもあればそのモジュールで止まる**（終了コード `4`）。**まだ確かめていない ! があれば手順を出して `yes` を待つ**（`yes` 以外は終了コード `3`） |
| `--json` | **`--check` のときだけ**（監視アプリが子プロセスとして読む）。人向けの表示をすべて標準エラーに回し、標準出力の最後の 1 行に結果の JSON を出す。形は下の「`--json` の結果」。終了コードは確かめた結果に関わらず `0`。`--check` なしや `--list`・`--show` との組み合わせは `1` |
| `--only <id,...>` | 指定したモジュールだけ（id は `--list` で見る） |
| `--skip <id,...>` | 指定したモジュールを飛ばす（id は `--list` で見る。`--json` の結果には `skipped: true` で残る） |
| `--from <id>` | 指定したモジュールから後ろだけ（失敗したあとに続きから） |
| `--list` | モジュールの一覧と順番 |
| `--show <KEY>` | 状態ファイルの値を 1 つ表示する（作った管理者のパスワードなど。**秘密値も表示する**） |
| `--config <path>` | 設定ファイルの場所を変える（指定したファイルが無ければ、何も実行せずに `1` で終わる。省略時の既定の場所に無いのは初回として空の設定で進む） |

`--only`・`--skip`・`--from`・`--show`・`--config` の値が無い・空・次のオプション（`-` で始まる）のとき、`--only`・`--skip`・`--from` に `--list` に無い id（この target では動かないものを含む）を渡したときは、何も実行せずに `1` で終わる。

終了コード: `0` 終わった／`1` 失敗（直してから `--from <id>`）／`3` 画面の操作が必要か、「!」の確認（モジュールの中のものと、実行の後の確認で見つかったもの）で `yes` が入力されなかった（案内に従って再実行）／`4` 実行の後の確認で「✗ 更新が必要」が残った（下の「✗ 更新が必要で止まったとき」。直してから `--from <id>`）。

### ✗ 更新が必要で止まったとき（2026-11-16）

`--check` なしの実行では、各モジュールの `apply` が通った後に、そのモジュールの `check` を**読み取りだけ**でもう一度動かす。`items` に `action`（✗ 更新が必要）が 1 つでもあれば、**後ろのモジュールを実行せずに止まる**（終了コード `4`）。デプロイ・ビルドの忘れ（スタック・Lambda・ECR のイメージ・オンプレの Strapi と n8n）を残したまま、古い前提で後ろの設定を進めないため。`?`（確かめられない。確認そのものが失敗したときを含む）では止まらない。

**`!`（警告）は「未対応のままでよい」という意味ではない。** 人が対応するか、このまま進めてよいかを判断することを表す。実行の後の確認で見つかった `!` も、上の「!」の確認と同じ扱いにする（2026-11-16）: ✗ が無ければ、`!` ごとに手順（「対応が必要な警告」）を出して `yes` を待ち、`yes` 以外・端末でないときは**後ろのモジュールを実行せずに止まる**（終了コード `3`。手順を済ませてから `--from <id>` で続きから実行し、聞かれたら `yes`）。次の 2 つは聞かない。

- そのモジュールの apply の中で、もう `yes` で確かめた `!`（同じ文。2 回は聞かない）
- 削除の注意（`ctx.warn`。「削除の注意」を含む文。今までどおり止めずに進む）

`!` の例と対応:

| `!` の例 | 対応 |
|---|---|
| 記録のコミットが origin/main の履歴に無い（P2・P3・P6・監視アプリのビルド） | `git fetch origin` で直ることが多い。残れば main で記録付きでやり直す（表示の「やり直すときの参考」） |
| n8n の版が origin/main の雛形より新しい（P6） | 人が先に上げたなら、雛形 `onprem/n8n/.env.example` を同じ版に上げて PR にする |
| n8n・runners のコンテナが動いていないので比べられない（P6） | `sudo systemctl status comegin-n8n` で止まっている理由を見て起動する（意図して止めているなら、そう判断して `yes`） |
| 監視アプリの設定（周のジョブが無効なので止めない など。P14） | 表示の文と `setup/manual-steps.md` の早見表の行に従う |

止まったときの表示（例。本番のスタックのデプロイ忘れ）:

```
■ AWS（本番のスタック。…）（cloud・deploy）
  ✓ 終わった
    ✗ 更新が必要（P2）: global（us-east-1）のデプロイが origin/main に追いついている — デプロイしたコミットの記録が無い（…）。記録付きでデプロイし直す: node cloud/deploy.mjs --config-env global

━━ 直し方（✗ 更新が必要 1 件。上から順に行う）

  ✗ 1. global（us-east-1）のデプロイが origin/main に追いついている（cloud・deploy・P2）
     いまの状態: デプロイしたコミットの記録が無い（…）
     手順:
       1) 開発のリポジトリを origin/main にそろえる: …
       2) node cloud/deploy.mjs --config-env global を実行する（…）
       3) CloudFormation（us-east-1）で global のスタックが UPDATE_COMPLETE になったことを確かめる
     詳しくは: setup/00-setup-overview.md の「P2. 段階 deploy: スタックを作る」
     確かめ直す: node setup/setup.mjs --target prod --check --phase deploy --only cloud（この項目が ✗ でなくなれば済み）

✗ 更新が必要な項目が 1 件あるので、cloud・deploy で止めた（後ろのモジュールは実行していない。終了コード 4）
  1. 上の「直し方」の手順を、✗ の項目ごとに行う（…）
  2. 続きから実行する: node setup/setup.mjs --target prod --from cloud
  直さずに先へ進めると判断したときだけ、このモジュールを飛ばして続ける（すべての段階で飛ばす）: node setup/setup.mjs --target prod --from cloud --skip cloud
```

操作の順番:

1. **「直し方」の手順を、✗ の項目ごとに上から行う。** 手順は次の 3 つから組み立てる（`setup/lib/fix-guides.mjs`）。
   - 項目ごとの手順（デプロイ・ビルド忘れの 8 項目。下の表）。作業ツリーをそろえる → 包みのスクリプト → 反映（再起動・デプロイ）→ 確かめる、の順。
   - 止まる id（`stopId`）がある項目は、`setup/manual-steps.md` の 0 節（早見表）の行（何をするか・いつ止まるか・節）。監視アプリの「止まったとき」と同じ表。
   - 段階（`P2` など）がある項目は、`setup/00-setup-overview.md` の「### P<n>.」の節を「詳しくは」に出す。
2. **項目ごとの「確かめ直す」で、✗ が消えたことを確かめる**（`--check --phase <段階> --only <モジュール>`。何も変えない）。
3. **「続きから実行する」のコマンドで再開する**（`--from <止まったモジュール>`。止まったモジュールから後ろをもう一度実行する。段階を複数持つモジュールは最初の段階から通り直すが、apply は冪等）。
4. 直せない・直さないと判断したときだけ、`--skip <モジュール>` を付けて先へ進める（そのモジュールの apply ごと飛ばす。段階を複数持つモジュールは、すべての段階で飛ぶ）。✗ は監視アプリの「設定の状況」に残り続ける。

| 項目（key） | 段階 | 直し方の要点（全文は `setup/lib/fix-guides.mjs`） |
|---|---|---|
| `cloud.global-commit` | P2 | origin/main にそろえる → `node cloud/deploy.mjs --config-env global` → us-east-1 のスタックが `UPDATE_COMPLETE` |
| `cloud.stack-commit`・`cloud.lambda-code` | P2 | origin/main にそろえる → `node cloud/deploy.mjs`（生の `sam deploy` は使わない）→ `UPDATE_COMPLETE` → ECS が動いているか（昼にデプロイする。cloud/README.md の 4.11） |
| `cloud.stack-params` | P2 | 違うパラメータの名前を見て `cloud/samconfig.toml` を確かめる → 本番は `node cloud/deploy.mjs`、global は `--config-env global` |
| `cloud.image-commit` | P3 | origin/main にそろえる → `samconfig.toml` のタグの連番を上げる → ECR にログイン → `node cloud/images/build-push.mjs <chatwoot\|mautic>` → **push の後に** `node cloud/deploy.mjs` |
| `onprem.strapi-image` | P6 | origin/main にそろえる → `node onprem/build.mjs strapi` → `sudo systemctl restart comegin-strapi` |
| `onprem.n8n-image` | P6 | origin/main にそろえる → `node onprem/build.mjs n8n` → `sudo systemctl restart comegin-n8n` |
| `onprem.n8n-version` | P6 | 版・ダイジェストが違えば雛形（`onprem/n8n/.env.example`）の 3 つの値を写す → `node onprem/build.mjs n8n` → `sudo systemctl restart comegin-n8n` |

- `--check` でも、最後に同じ「直し方」と「対応が必要な警告」を出す（止まらない。聞かない。`--json` のときは出さない〈標準出力の JSON と監視アプリの画面は変えない〉）。
- 項目を足すとき: デプロイ・ビルド忘れのように止まる id を持たない `action` の項目は、`FIX_STEPS` に key で手順を足す。止まる id を持つ項目は、早見表の行を書けばそれが出る。

### 「!」の確認（2026-11-10）

`!` で始まる行は、人の作業が残っている・任意の値が空など、**人が判断すること**。apply（`--check` でない実行）では、`!` の題名の下に**詳しい操作の手順**を番号付きで出し、`yes` の入力を待つ。

```
  [cloud] ! SNS comegin-ops-alert を誰も購読していない（確認待ち 0 件）。アラームが誰にも届かない（cloud/README.md の 4.4）
  [cloud]     1. 購読を申し込む: aws sns subscribe --region ap-northeast-1 --topic-arn arn:aws:sns:… --protocol email --notification-endpoint <通知を受けるメールアドレス>
  [cloud]     2. …
  [cloud] ! 上の手順を済ませた（または、この状態のまま進めると判断した）なら yes と入力する。それ以外は止める:
```

| 入力 | 動き |
|---|---|
| `yes`（小文字だけ） | `! 確認済み（yes）` と出して先へ進む |
| それ以外（空・`y`・`YES` を含む） | 「確認が必要（yes が入力されなかったので止めた）」と出し、終了コード `3` で止まる。手順を済ませてから、同じコマンドを実行し直す |
| 端末でない（標準入力がパイプ・`/dev/null`・cron など） | 聞かずに止まる（終了コード `3`）。**apply は端末から実行する** |

- `yes` は覚えない。再実行すると、まだ残っている `!` はもう一度聞く（済ませれば出なくなる）。手順を飛ばして進めるのは、その `!` の最後の手順に書いた「…と判断したときだけ yes」に当てはまるときだけにする。
- **変数・キー・ファイルの削除（消し忘れ）の `!` だけは聞かずに進む**（行の末尾に「削除の注意。止めずに進む」）。対象は、`prod.conf` に残った初期設定用の値（`CHATWOOT_ADMIN_TOKEN`・`MAUTIC_SETUP_CLIENT_*`）・IAM ユーザーの古いアクセスキー・作業ツリーの `.env.production`。
- スクリプトが自分で直したこと（止まっていたコンテナを上げ直した・無効なトークンを取り直した・DB のパスワードをそろえた・環境変数を書き換えた）は `!` を付けずに普通の行で出す。
- `--check` は今までどおり `!` を表示するだけで、聞かない（監視アプリが子プロセスで動かすため）。
- 設定ファイル（`<target>.conf`）がほかのユーザーも読める権限のときも、apply では `chmod 600` の手順を出して `yes` を待つ。
- モジュールの書き方: 人の判断が要るものは `await ctx.confirm(id, 題名, 手順[])`、削除の注意だけ `ctx.warn(文)`、自分で直した報告は `ctx.log(文)`（`setup/lib/core.mjs` の冒頭）。

### `--json` の結果

```bash
node setup/setup.mjs --target prod --check --json --phase all [--skip a,b] 2>/dev/null | tail -n 1
```

標準出力の最後の 1 行が次の JSON（`frontend.mjs` も同じ。`script` が `setup/frontend.mjs` になる）。出力は `mask()` を通してあり、秘密値は出ない。

```ts
type SetupCheckReport = {
  version: 1; target: "prod"; script: "setup/setup.mjs" | "setup/frontend.mjs";
  startedAt: string; finishedAt: string; // ISO 8601（+09:00）
  results: Array<{
    moduleId: string; phase: string | null; ok: boolean; notes: string[];
    items: StatusItem[];  // モジュールが返さなければ []
    error: string | null; // check が投げたときの message（投げても次のモジュールへ進む）
    skipped: boolean;     // --skip で飛ばした
  }>;
};
type StatusItem = {
  key: string;   // 例 "cloud.sns-subscription"
  step: string;  // 例 "P2"・"P15"・"R1"
  level: "ok" | "action" | "warn" | "manual" | "unknown";
  title: string; evidence: string;
  stopId?: string; // 例 "next-js-prod:build"
};
```

- `ctx.WORKTREE`: 追跡しないファイルと突き合わせの基点。環境変数 `SETUP_WORKTREE`（絶対パス）があればそれ、無ければ `REPO`（相対パスは `1` で止める）
- `ctx.checkOnly`: `--check` のとき `true`

## 本番の段階（`--target prod`）

本番は次の 6 段階の順に進める（2026-10-27。ユーザーの決定。6 の `operate` は 2026-11-02 に足した）。`google` と `operate` は `--phase` で明示したときだけ動く。各モジュールは `meta.phases` で自分の段階を宣言し、親スクリプトが段階の順 → `MODULES` の順に並べて呼ぶ。AWS への書き込み（デプロイ・プッシュ・Secret の値）と画面の操作は、案内して止まる（スクリプトは読み取りで確かめるだけ）。

| 順 | 段階（`--phase`） | すること | モジュール |
|---|---|---|---|
| 1 | `env` | 本番用の環境変数の設定: 道具（aws・sam 1.154 以上・docker・pnpm 11）・AWS の認証とアカウント・`cloud/samconfig.toml` の必須の値（`RunLogAdminPrincipalArns`・`GoogleClientId`・`AdminBootstrapEmails`） | `cloud` |
| 2 | `deploy` | `node cloud/deploy.mjs`（`sam build` → `sam deploy` の包み。デプロイしたコミットを `DeployedCommit` に記録し、監視アプリの「設定の状況」が `origin/main` との差で古さを知らせる）の 1 回目: global（`--config-env global`。us-east-1）→ その出力を `CloudFrontCertificateArn`・`CloudFrontWebAclArn` に書く → 本番スタック → 人が入れる Secret の値（`admin-auth/GOOGLE_CLIENT_SECRET` は必須、SMTP の 4 つは DesiredCount を上げる前でよいので警告だけ） | `cloud` |
| 3 | `images` | 派生イメージ（Chatwoot・Mautic）の `node cloud/images/build-push.mjs <製品>`（`docker build`・`push` の包み。ビルドしたコミットを `<タグ>-rev-<コミット>` のタグに残し、監視アプリの「設定の状況」が `origin/main` との差で古さを知らせる）による ECR へのプッシュ。本番スタックのパラメータ `ChatwootImageTag`・`MauticImageTag` のタグが ECR にあるかを見る（タグを変えるときは `samconfig.toml` に書く → push → `node cloud/deploy.mjs` の順。ECR に無いタグをデプロイすると、動いているサービスがタスクを起動できずスタックごと戻される） | `cloud` |
| 4 | `apps` | 本番のアプリの設定。先頭の `cloud` が前提を確かめる（DB 作成のタスクのログ〈無ければ止まる〉、global の 2 回目・SNS の購読・SES・DMARC・WireGuard の AMI の固定・オンプレの IAM のキー・SMTP の Secret〈警告だけ〉）。`chatwoot-prod`・`mautic-prod` は ECS の台数（親のパラメータの DesiredCount）を確かめ、0 なら上げる手順を案内して止まる | `cloud`・`admin-auth`・`onprem`・`chatwoot-prod`・`mautic-prod`・`n8n-prod`・`mcp-prod`／（frontend.mjs）`verdant-virgo` |
| 5 | `google` | 公開サイトが Route 53 から配信された後（`cloud/README.md` の 4.14）に `--phase google` で行う。GA4 のプロパティ・OpenSEO の本番のプロジェクトと Search Console・GA4 の接続（MCP で確かめる）・公開サイトの測定 ID と Search Console の所有権 | `ga4`・`openseo`／（frontend.mjs）`ga4`・`verdant-virgo` |
| 6 | `operate` | `google` の後に `--phase operate` で行う。改善ループ（監視アプリ）を本番の値で常駐させる: 承認済みの main のチェックアウトとビルド・監視アプリの IAM の主体とキー（キーで `sts get-caller-identity`）・チェックアウトの `frontend/next-js/.env`（本番の値で書く）・**改善の周の設定**（エージェント専用の作業場〈開発のリポジトリ・main のチェックアウトと 3 つとも別〉・周の起点 `CONTROL_CYCLE_ANCHOR`〈月曜〉・本番の Strapi の読み取りトークン・配信の値が無いと止まる。OpenAI のキー・Strapi の書き込みトークン・Mautic の参照用の認証情報は任意で、無ければ警告だけ）・systemd のユニット `comegin-control`・応答と Google ログイン（止まる）、ハートビートのアラーム・有効な定期実行の数（警告だけ）。`cloud` が運用開始の仕上げ（配信用の主体・IAM の古いキーの残り・`prod.conf` に残った初期設定用の値・SES）を、`openseo` が OpenSEO の常駐（コンテナ・再起動の設定・systemd のユニット `comegin-openseo`）と本番のプロジェクト・接続を、警告だけで確かめる。`livekit-agent` が音声 SEO BI（任意。2026-11-21）のエージェントの依存・環境変数ファイル・常駐を確かめ・行う（**使わない環境では `--skip livekit-agent`**。SFU のデプロイ・SSM・ユニットの設置・SFU の起動は人。`00-setup-overview.md` の P16） | `openseo`・`cloud`・`next-js-prod`・`livekit-agent`／（frontend.mjs）`next-js-prod` |

**ECR のリポジトリは `sam deploy` が作る**（`cloud/stacks/ecr.yaml`）ので、イメージのプッシュはデプロイの後になる。ECS のサービスは 0 台で作られ、タスク定義はイメージの有無を検査しないので、イメージが無くても 1 回目のデプロイは通る（`cloud/README.md` の 4.2）。admin-auth・consent-api・faq-bot は Lambda で、ECR を使わない（`sam build` がまとめる）。

```bash
node setup/setup.mjs --target prod --check          # 段階 env〜apps の状態を見る（AWS には読み取りだけ）
node setup/setup.mjs --target prod                  # env → deploy → images → apps（止まったら案内に従い、同じコマンドを実行し直す）
node setup/setup.mjs --target prod --phase images   # 1 つの段階だけ
node setup/frontend.mjs --target prod               # 段階 apps: 公開サイトの .env.production（測定 ID は空。タグを出さない）
# 公開サイトを配信し、Route 53 で届くようになったら
node setup/setup.mjs --target prod --phase google
node setup/frontend.mjs --target prod --phase google   # 測定 ID を入れて書き直す（そのあとビルドし直す。これより後に書き直すときも、いつも --phase google を付ける）
# 測定 ID 入りで配信し直したら、改善ループを動かす
node setup/setup.mjs --target prod --phase operate --check
node setup/setup.mjs --target prod --phase operate
# 音声 SEO BI（任意。00-setup-overview.md の P16。使わないなら operate に --skip livekit-agent）。SFU のデプロイ → SSM → OpenAI のキー → 依存と環境変数ファイル →
# ユニット → 起動し直し → 初めての接続の順に確かめ、人の作業の手前で止まってコマンドを出す（済ませて同じコマンドを実行し直す）
node setup/setup.mjs --target prod --phase operate --only livekit-agent
```

## モジュール（実行の順）

| id | 場所 | 自動でやること | 止まって頼むこと（manual） |
|---|---|---|---|
| `host-relay` | `middleware/host-relay/setup/` | 中継の起動（172.17.0.1 の 8000・1025・5678・3100・3001・3107） | なし |
| `chatwoot` | `backend/chatwoot-system/setup/` | init-env・DB の準備（イメージが変わったときだけ）・起動・Webhook の私設アドレスへの送信の許可（下の「Webhook の送り先と SSRF 対策」）・管理者とアカウント・管理者のトークン・エージェント専用ユーザー（担当者の権限）とトークン・Web サイトの受信箱とメンバー（エージェント専用ユーザーと管理者）・解決後は新しいチャットにする（`allow_messages_after_resolved: false`）・ラベル 4 つ（`faq-answered` ほか）・エージェントボット「FAQ ボット」と受信箱への接続・マクロ「解決の確認を送る」（ラベル `faq-ask-resolved` を付ける）・担当者への引き継ぎのメール通知（管理者の「新しい会話」のメール。届き先は Chatwoot の MailHog〈8026〉）。onboarding 画面を閉じる | 管理者が既にいてパスワードが分からない（`CHATWOOT_ADMIN_PASSWORD` を書くか `CHATWOOT_RESET_ADMIN_PASSWORD=yes`） |
| `mautic` | `backend/mautic-system/dev/setup/` | MySQL・MailHog と PHP サーバーの起動（端末から切り離す。ログは `~/.config/comegin/setup/mautic-serve.log`）・未インストールならインストール・Webhook の設定（送り先の私設アドレスの許可・失敗での自動停止の無効化）・カスタム項目 5 つ（同意の 3 つと、無料相談の従業員数・IT の担当部署）・フォーム `consult`（`source_dl` は 2026-10-20 にやめた）・受付の自動返信（配信を再開するリンク付き）・停止と再開の後に出る文・作り済みの登録のフォーム `optin` と確認のメールの非公開化（2026-12-29。ADR-40）・セグメント `mql` と `email-optin`（自動配信の送信先。作成済みの `email-optin` のフィルター・公開・全体向けが定義と違えば、手順を出して yes を待つ。`mql` のフィルターの違いは知らせるだけ。どちらも書き換えない） | **API 資格情報の作成**（画面だけ。下の「画面での操作」） |
| `ga4` | `middleware/ga4/setup/`（dev・prod） | **dev**: 開発の Astro の環境変数に測定 ID が無いことの確認だけ（あれば失敗）。**prod**: `GA4_PROPERTY_ID`（数字）と `GA4_MEASUREMENT_ID`（`G-…`）の形式の確認（GA4 は SaaS。API は呼ばない。ADR-25）。prod は段階 `google` | prod だけ: 本番の GA4 プロパティの作成と設定（`ga4:property`） |
| `openseo` | `middleware/open-seo-main/dev/setup/`（dev・prod） | 環境変数ファイル（空のキーだけ。`BETTER_AUTH_SECRET` を生成、`AUTH_MODE=local_noauth`）・起動・`/api/health` の確認 | DataForSEO のキー／**prod だけ**（prod は段階 `google`。dev は AWS に展開されていないので飛ばす）: Search Console と GA4 用の OAuth クライアント（GA4 は Analytics Admin API・Data API の有効化と `/api/ga4/oauth/callback` を含む）／Domain が `comegin.com` のプロジェクト（画面）／Search Console の接続（画面）／GA4 の接続（画面。本番のプロパティだけ。ADR-25）。接続は OpenSEO の MCP の無料のツールで確かめる（2026-11-04）。段階 `operate` では常駐を警告だけで確かめる（`setup/manual-steps.md` の 7.6） |
| `strapi` | `backend/strapi-system/setup/` | 環境変数ファイル（PostHog に送らない設定にそろえる。2026-12-24 より前に作ったものは、`node setup/setup.mjs --target dev --only strapi` をもう一度動かすと直る）・`pnpm install`・管理者（0 人のときだけ）・MCP 用の Admin トークン（下書きまで）・ビルド用の読み取りトークン → `strapi-dev.env` | 開発サーバーの起動（別の端末で `pnpm dev`）／既にいる管理者のパスワード |
| `n8n` | `middleware/n8n/setup/` | init-env・起動・オーナー・公開 API のキー・MCP の有効化とトークン → `n8n-dev.env`・provision（Data Table・Mautic と Chatwoot の Webhook・資格情報・ワークフローの取り込みと子の公開） | 既にいるオーナーのパスワード／作成済みの MCP トークン（写すか `N8N_MCP_ROTATE=true`） |
| `consent-api` | `backend/consent-api/setup/` | 環境変数ファイル・起動（Valkey 付き）・`/healthz` | なし |
| `cloud` | `cloud/setup/`（prod だけ。段階 `env`・`deploy`・`images`・`apps`・`operate`。AWS を読む部品は `cloud/setup/aws.mjs` で、`chatwoot-prod`・`mautic-prod`・`n8n-prod` も使う） | 読み取りだけの確認（上の「本番の段階」）: 道具・AWS の認証とアカウント（既定 `798560359429`。違えば `prod.conf` の `AWS_ACCOUNT_ID`）・`samconfig.toml` の必須の値（値は表示しない）・global と本番のスタックの状態・人が入れる Secret に値があるか（値は読まない）・ECR のタグ／段階 `apps`: DB 作成のタスクの成功のログ（今のスタックの作成の後。確かめたら状態に残す。ログは 30 日で消えるため）と、警告だけの 8 項目（配信用の主体を含む）／段階 `operate`: 運用開始の仕上げの警告だけ | `cloud:env`・`cloud:global`・`cloud:cloudfront-params`・`cloud:sam-deploy`・`cloud:secrets`・`cloud:push`・`cloud:db-init`（`cloud/README.md` の 7.1） |
| `admin-auth` | `backend/admin-auth/setup/`（dev・prod） | **dev**: init-env・起動・discovery と JWKS の確認。許可リストに `ADMIN_EMAIL`。**prod**: 本番の discovery を読むだけ（AWS には書き込まない） | dev: なし（Google の資格情報は任意。無ければ警告だけ）／prod: 運用の Lambda での `migrate`・`register-alb-client`（人が実行して `ADMIN_AUTH_PROD_READY=yes`。`cloud/README.md` の 7.2） |
| `chatwoot-mcp` | `backend/chatwoot-mcp/setup/` | `pnpm install`・`pnpm build`・トークンの確認 → `chatwoot-dev.env` | なし |
| `faq-bot` | `backend/faq-bot/setup/` | 状態のボットのトークンと secret を環境変数ファイルに写す・`pnpm install`・開発サーバーの死活の表示 | 開発サーバーの起動（別の端末で `pnpm dev`） |
| `mautic-mcp` | `backend/mautic-mcp/setup/` | `pnpm install`・`pnpm build`・資格情報の確認 → `mautic-dev.env` | なし（資格情報が無ければ失敗。mautic を先に） |
| `control-plane` | `backend/control-plane/setup/` | Node と pnpm の版の確認・`pnpm install`・`pnpm build`・E-15 の置き場（700） | なし |
| `next-js` | `frontend/next-js/setup/` | init-env・`CONTROL_*` の値・Google の資格情報と許可リスト（`CONTROL_ADMIN_EMAILS`）・`pnpm install`・Google ログインを始められるかの確認（認可 URL の `hd` とリダイレクト URI）。キャンペーンの動画の `GEMINI_API_KEY`・`CONTROL_MUSIC_MODEL`・`CONTROL_VIDEO_*` は `dev.conf` にあれば写し、キーが空・`true` なのに docker やイメージが欠けるのは警告だけ（`false` のときと CLI・`doctor` は参考の表示。`next-js:video-render-optional` で手順を出して `yes` を待つ。2026-12-25） | `CONTROL_MAIN_CHECKOUT` が無い（失敗として止まる）／**Google の OAuth クライアントの作成**／監視アプリの起動・起動し直し（別の端末で `pnpm dev`） |
| `next-js-prod` | `frontend/next-js/setup/prod/`（prod だけ。段階 `operate`） | 承認済みの main のチェックアウトの `frontend/next-js/.env` を本番の値で書く（`CONTROL_SCHEDULER_ENABLED=true`・本番の Chatwoot の突き合わせ・E-15 のバケット・監視アプリ専用の資格情報ファイル・設定の状況の `CONTROL_SETUP_STATUS_ENABLED=true` と `CONTROL_STATUS_*`〈主体のキーと GitHub のトークンのファイルの場所・知らせのトピック・リンクの根〉。Google のクライアントは無ければ今の監視アプリから引き継ぐ。開く URL〈`BETTER_AUTH_URL`〉は `CONTROL_PUBLIC_URL`、無ければ `http://127.0.0.1:3200` で、引き継がない）。チェックアウトが `origin/main` か・ビルドが `origin/main` に追いついているか（`node <チェックアウト>/onprem/build.mjs control` が残すコミットの記録と比べる）・依存が lockfile と同じか・ビルドの後に起動し直したか・IAM の主体とキー・設定の状況の読み取り専用の主体〈`comegin-prod-status-reader`。キーの主体と付いているポリシーまで〉と参照専用の GitHub のトークン〈fine-grained PAT の `github_pat_` で `GET /repos/<リポジトリ>` が 200・`X-OAuth-Scopes` なし。Read-only かは確かめられず人が選ぶ。値は表示しない〉・systemd・応答と Google ログインを確かめる。ハートビートのアラームと有効な定期実行の数は警告だけ。改善の周の値は `prod.conf` の `CONTROL_WORKTREE`・`CONTROL_CYCLE_ANCHOR`・`CONTROL_STRAPI_READ_TOKEN`（と任意の `CONTROL_STRAPI_WRITE_TOKEN`・`CONTROL_STRAPI_URL`）・`CONTROL_DEPLOY_AWS_PROFILE`（バケットとディストリビューション ID は書かなければ親スタックの出力）・`OPENAI_API_KEY`（任意。モデル・サイズ・枚数の上限も）・`GEMINI_API_KEY`・`CONTROL_MUSIC_MODEL`（任意。キャンペーンの動画の BGM。2026-12-25）・`CONTROL_VIDEO_RENDER_DOCKER`・`CONTROL_VIDEO_RENDER_IMAGE`・`CONTROL_VIDEO_MAX_BITRATE`（任意。動画の書き出しの方式）・`CONTROL_MAUTIC_CLIENT_ID`・`CONTROL_MAUTIC_CLIENT_SECRET`（任意）から書く。動画の書き出しは、`CONTROL_VIDEO_RENDER_DOCKER=true` のときだけ docker・書き出しのイメージ（`docker image inspect`）・ユニットの `User` の docker グループ・ユニットの PATH を警告にし、`false` のときと hyperframes の CLI・`doctor` は参考の表示だけ（`frontend/next-js/setup/video-tools.mjs`。開発の `next-js` も同じ） | `next-js-prod:checkout`・`build`・`principal`・`status-principal`・`status-github`・`agent-worktree`・`cycle`・`strapi-tokens`・`deploy-values`・`openai`・`gemini`・`video-render`・`mautic-reader`・`mautic-publish`・`prod-values`・`systemd`・`systemd-dir`・`restart`・`start`（`onprem/README.md` の「監視アプリ（改善ループ）を本番で動かす」） |
| `livekit-agent` | `backend/livekit-agent/setup/`（dev・prod。段階 `operate`。音声 SEO BI。任意） | dev: 開発の SFU（`backend/livekit-system`。`127.0.0.1:7880`）の起動・`uv sync --locked`・`.env.local`（空のキーだけ。SFU の固定の開発用の鍵と `VOICE_AUDIT_DIR`・`dev.conf` の `VOICE_OPENAI_API_KEY`）。prod（P16 の 0〜7 の順。2026-12-03）: チェックアウトが origin/main から音声のエージェントの変更で遅れていないか・本番スタックの SFU（出力の `LivekitUrl` と `LIVEKIT_URL`）・SFU の鍵の組（`prod.conf` に無ければ作って状態ファイルに置く）が SSM にあり `LIVEKIT_SSM_STORED` の指紋と合うか・音声専用の OpenAI のキー・`uv sync --locked --no-dev` と `backend/livekit-agent/.env.local`（`LIVEKIT_*` は `next-js-prod` と共用）・値を入れたユニットを `~/.config/comegin/setup/` に書き、置かれたものと同じで有効・稼働中か・コードや値がプロセスの起動より新しくないか・ヘルス・SFU の状態（起動テンプレートの古い版）・初めての接続。AWS は読むだけ（`describe-stacks`・`ssm describe-parameters`・`autoscaling describe-*`。値は読まない） | prod: `livekit-agent:checkout`・`checkout-stale`・`sfu-stack`・`ssm`・`openai-key`・`uv`・`prod-format`・`prod-values`・`unit`・`restart`・`first-call`（`00-setup-overview.md` の P16・`onprem/README.md` の「常駐させる（音声 SEO BI エージェント）」）。デプロイ・SSM への書き込み・ユニットを `/etc` に置くこと・SFU の起動と停止は人（止まってコマンドを出す。`cloud/README.md` の 4.20）／dev: `uv`・`env`（OpenAI のキーが空。`yes` で進む） |
| `onprem` | `onprem/setup/`（prod だけ） | 読むだけの確認（wg0・systemd・待ち受け） | 本番の立ち上げ手順の案内（枠だけ） |
| `chatwoot-prod` | `backend/chatwoot-system/setup/prod/`（prod だけ） | 最初に ECS の `chatwoot-web`・`chatwoot-worker` の DesiredCount（親のパラメータ）が 1 以上か（0 なら `db:chatwoot_prepare` と台数の上げ方を案内して止まる）。開発の `chatwoot` と同じ API の手順を、本番（`https://chat.comegin.com`。ALB のルール 201）に向けて行う: 受信箱「Web サイト」（解決後は新しいチャット・管理者とエージェント専用ユーザーをメンバーに）・FAQ のラベル 4 つ・FAQ ボット（送り先は本番の faq-bot の関数 URL）と受信箱への接続・マクロ・管理者の引き継ぎのメール通知。website_token を prod の状態に置く（公開サイトの本番のビルドが読む） | `chatwoot-prod:ecs`（台数を上げる）／最初の管理者（画面の onboarding）とエージェント専用ユーザーとそれぞれのトークン／FAQ ボットのトークンと secret を Secrets Manager に入れる（`cloud/README.md` の 7.3） |
| `mautic-prod` | `backend/mautic-system/dev/setup/prod/`（prod だけ） | 最初に `mautic-web` の DesiredCount が 1 か、最後に `mautic-cron` の DesiredCount が 1 か（インストールの後に上げる）。開発の `mautic` と同じ API の手順を、本番（`https://mkt.comegin.com`。ALB のルール 202）に向けて行う: カスタム項目 5 つ（同意の 3 つと、無料相談の従業員数・IT の担当部署）・フォーム consult と自動返信・社内通知（`kamegin4@comegin.com`。個人情報を載せない）・作り済みの登録のフォーム optin と確認のメールの非公開化（2026-12-29。ADR-40）・セグメント mql と email-optin。フォームの ID を prod の状態に置く | `mautic-prod:ecs-web`・`mautic-prod:ecs-cron`（台数を上げる）／インストール（`/installer`）と画面の設定（API・Webhook のキューモードと私設アドレス `10.99.0.2`・CORS・メール）と初期設定用の API 認証情報（`cloud/README.md` の 7.4）／最後に、夜間向けの配信停止の文言と、自動配信の送信の前提（クリックの追跡を戻す・SES のメールの種類 `MARKETING`・`ses-feedback` の Secret・送信の API 認証情報。`mautic-prod:night-email`・`trackable-urls`・`ses-mail-type`・`ses-feedback`・`publish-client`）と、配信の停止・再開の後に出る文（`unsubscribe-message`・`resubscribe-message`。送信の前提ではない）。SES と Secret は読み取りだけで確かめ、済みを prod の状態（`SES_PROD_MAIL_TYPE_MARKETING`・`MAUTIC_PROD_SES_FEEDBACK_DONE`）に置く |
| `n8n-prod` | `middleware/n8n/setup/prod/`（prod だけ） | オンプレの本番の n8n（`127.0.0.1:5679`）に、開発の `n8n` と同じ手順でオーナー（未作成なら作る）・公開 API のキー・MCP のトークン（`N8N_PROD_TOKEN`。`mcp-prod` が `n8n-prod.env` に書く）を用意し、provision（Data Table・Mautic と Chatwoot の Webhook〈送り先 `http://10.99.0.2:5680/webhook/...`〉・資格情報・ワークフロー。子だけ公開）を行う。SNS のトピックは本番スタックの出力から。SNS 用のキーがその IAM ユーザーのものか、ハートビートのアラームの状態（警告だけ）も見る | `n8n-prod:mautic-api-credentials`（n8n 用の Mautic の API 認証情報）・`n8n-prod:chatwoot-admin-token`・`n8n-prod:aws-key`（`onprem/README.md` の「本番の n8n」）／親の公開（R1）とハートビートの有効化 |
| `mcp-prod` | `ops/setup/`（prod だけ） | 本番の MCP の env ファイル 6 つ（`chatwoot-prod`・`mautic-prod`・`mautic-prod-ro`・`strapi-prod`・`n8n-prod`・`posthog-prod`）を `prod.conf` から書く（600）。読み取りだけで確かめる（Chatwoot の `/api/v1/profile`、Mautic の client_credentials、Strapi と n8n の MCP の `tools/list`。strapi-prod に公開・非公開化・削除のツールが出たら失敗） | トークンと API 認証情報の発行（本番の各管理画面。エージェント専用のアカウント。`onprem/README.md` の「本番の MCP」） |

## フロントエンド全体（setup/frontend.mjs）

公開サイト（`frontend/verdant-virgo`。Astro）と監視アプリ（`frontend/next-js`）を用意する。**公開サイトの環境変数は、バックエンドのモジュールが状態に置いた値から写す**ので、`setup/setup.mjs` を先に終わらせておく。

```bash
node setup/frontend.mjs --target dev --check   # 何も変えずに、どこまで用意できているかを見る
node setup/frontend.mjs --target dev           # 実行する（止まったら案内に従い、同じコマンドを実行し直す）
node setup/frontend.mjs --target prod          # 段階 apps: 本番のビルド用の .env.production（測定 ID は空。ビルドと配信はしない）
node setup/frontend.mjs --target prod --phase google   # 公開サイトが Route 53 から配信された後: 測定 ID と Search Console の所有権
node setup/frontend.mjs --target prod --phase operate  # google の後: 監視アプリを本番の値で常駐させる（setup.mjs の --phase operate と同じモジュール）
```

| id | 場所 | 自動でやること | 止まって頼むこと（manual） |
|---|---|---|---|
| `ga4` | `middleware/ga4/setup/` | バックエンドと同じモジュール（開発の環境変数に測定 ID が無いことの確認。prod は ID の形式） | prod だけ: `ga4:property` |
| `verdant-virgo` | `frontend/verdant-virgo/setup/` | **dev**: `.env`（600）を書く（下の表）・`pnpm install`・Lighthouse CI の Chrome の確認・a11y の検査の Chromium（`pnpm exec playwright install chromium`）・受け口の確認（Strapi の公開記事の件数・Chatwoot のウィジェット・Mautic のフォーム・consent-api。止まっていても警告だけ）・dev サーバーの起動（`astro dev --background`。環境変数を書き換えたら `astro dev stop` してから起動し直す）。**prod**: 承認済みの `main` のチェックアウトに `.env.production`（600）を `prod.conf` から書く・そこで `pnpm install`・本番の Strapi（`127.0.0.1:1338`）を読めるかと公開記事の件数（警告だけ）・Search Console の所有権の TXT を DNS で確かめる（prod は段階 `apps` と `google` の 2 回動く。`apps` は測定 ID を空で書いて所有権の確認を飛ばし、`google` で測定 ID を入れて所有権を確かめる） | dev: `verdant-virgo:restart-dev`（前景の `pnpm dev` が動いていて止められない）／prod: `verdant-virgo:prod-values`（本番の値が足りない）・`verdant-virgo:gsc-domain`（ドメインプロパティの所有権） |
| `next-js` | `frontend/next-js/setup/` | バックエンドと同じモジュール（監視アプリ） | `next-js:google-client`・`next-js:start-app`・`next-js:restart-app` |
| `next-js-prod` | `frontend/next-js/setup/prod/` | バックエンドと同じモジュール（監視アプリの本番。段階 `operate`） | `next-js-prod:*`（上の表） |

`ga4`・`next-js`・`next-js-prod` はバックエンドの `setup.mjs` にもある（どちらから実行しても同じ結果になる）。

**公開サイトの環境変数の出どころ**（dev。状態・設定にある値は、ファイルの今の値より優先して書き換える。既定値は空のキーだけ）:

| 環境変数 | 出どころ |
|---|---|
| `SITE_URL` | 設定の `PUBLIC_SITE_URL`（空なら `http://localhost:4321`。`.env.example` の `https://example.com` のままなら書き換える） |
| `STRAPI_API_TOKEN` | 状態の `STRAPI_BUILD_TOKEN`（strapi） |
| `PUBLIC_CHATWOOT_WEBSITE_TOKEN` | 状態の `CHATWOOT_WEBSITE_TOKEN`（chatwoot） |
| `MAUTIC_FORM_ID_CONSULT` | 状態の `MAUTIC_FORM_ID_CONSULT`（mautic） |
| `CONSENT_POLICY_VERSION`・`PUBLIC_CONSENT_COOKIE_DOMAIN` | `backend/consent-api` の環境変数ファイルの `CONSENT_POLICY_VERSION`・`COOKIE_DOMAIN`（同じ値にそろえる決まり） |
| `PUBLIC_POSTHOG_PROJECT_TOKEN`・`PUBLIC_POSTHOG_HOST` | **dev ではトークンを空にする**（2026-12-24。PostHog は無料プランでプロジェクトが本番用の 1 つだけ。`dev.conf` の `SITE_POSTHOG_PROJECT_TOKEN` は使わない。ほかの開発の環境変数ファイルにあれば `--check` が ✗、apply は止まる）。ホストは既定の `https://us.i.posthog.com`。prod は `prod.conf` の `SITE_POSTHOG_PROJECT_TOKEN`。詳しくは [`manual-steps.md`](manual-steps.md) の 7.11 |
| `PUBLIC_CALCOM_LINK` | 設定の `CALCOM_LINK`（任意。**prod では必須**で、空なら `verdant-virgo:prod-values` で止まる） |
| `PUBLIC_GA4_MEASUREMENT_ID` | **書かない**（開発ではタグを出さない。ADR-25。あれば失敗） |

- **`.env.production` は承認済みの `main` のチェックアウト（`SITE_BUILD_CHECKOUT`。空なら `CONTROL_MAIN_CHECKOUT`）にだけ書く。** `astro build` は production モードで、`.env.production` を `.env` より優先して読む（`astro.config.mjs` の `loadEnv` は `NODE_ENV` で読むので、`--mode` では逃がせない）。作業ツリーに置くと `pnpm lh` などの開発のビルドまで本番の値で焼かれるため、作業ツリーと同じ場所は止める。dev の `--check` は作業ツリーにこのファイルがあると警告する。そのチェックアウトの監視アプリの builtin の `lighthouse`・`a11y` も本番の値でビルドされる（同意の前は GA4・PostHog を読み込まないので、計測で本番の数値は汚れない）
- **本番の `STRAPI_URL` は `http://127.0.0.1:1338`**（オンプレの本番の Strapi。ADR-21。`cms.comegin.com` は ADR-21 で ALB から外した）。記事はビルドのときに読んで `dist/` に取り込み、公開サイトは実行時に Strapi を読まない。配信用のビルドは開発の Strapi（localhost の 1338 以外・`comegin-strapi-dev.ngrok.app`）を止める（`src/modules/blog/integration.ts`）。開発で ngrok の Strapi を読むなら `dev.conf` に `SITE_STRAPI_URL=https://comegin-strapi-dev.ngrok.app`
- 計測（`pnpm lh`・`pnpm a11y:ci`）とビルドは実行しない（人が指示したときだけ）。配信は人間が承認して実行する（`cloud/README.md` の 4.14）

## 画面での操作（このスクリプトでは自動にできないもの）

**止まったときの操作は [`manual-steps.md`](manual-steps.md) にまとめてある**（表示の id から引ける早見表・パスワードを忘れたとき・n8n の MCP のトークン・監視アプリの main のチェックアウト・任意の外部サービス・ログイン先の一覧）。以下は要点だけ。

1. **Mautic の API 資格情報**（`mautic` で止まる）: Mautic（http://127.0.0.1:8000）に管理者でログイン → 右上の歯車 → **API Credentials** → **New** → Authorization Protocol **OAuth 2**、Name `comegin-dev`、Redirect URI `http://localhost` → 一覧の **Public Key** と **Secret Key** を `dev.conf` の `MAUTIC_CLIENT_ID`・`MAUTIC_CLIENT_SECRET` に書く。
   CLI の `fos:oauth-server:create-client` は名前と権限（role）を付けられず、role の無いクライアントでは client_credentials が動かないため、画面で作る
2. **常駐プロセスの起動**（`strapi`・`next-js` で止まる）: 別の端末で `pnpm dev` を起動したままにする。スクリプトは常駐プロセスを抱えない（Mautic の PHP サーバーだけは例外で、端末から切り離して起動する）
3. **既に管理者がいる製品のパスワード**: 以前に手で作った管理者がいると、そのパスワードを `dev.conf` に書くよう止まる（スクリプトは既存の管理者を勝手に作り直さない）

## 作られる値

**状態ファイル**（`~/.config/comegin/setup/dev.state.json`、600）。`--show <KEY>` で 1 つずつ見る。✔ は秘密値。

| キー | 作る | 用途 |
|---|---|---|
| `CHATWOOT_ADMIN_PASSWORD`✔・`CHATWOOT_ADMIN_TOKEN`✔・`CHATWOOT_ACCOUNT_ID` | chatwoot | 管理者のログイン／n8n の Webhook の作成 |
| `CHATWOOT_AGENT_USER_ID`・`CHATWOOT_AGENT_TOKEN`✔ | chatwoot | エージェント専用ユーザー（ADR-17）。chatwoot-mcp と監視アプリの突き合わせ |
| `CHATWOOT_INBOX_ID`・`CHATWOOT_WEBSITE_TOKEN` | chatwoot | 公開サイトのチャットウィジェット |
| `MAUTIC_ADMIN_PASSWORD`✔ | mautic | 未インストールから入れたときだけ（ユーザー名は `admin`） |
| `MAUTIC_FORM_ID_CONSULT`・`MAUTIC_SEGMENT_ID_MQL` | mautic | 公開サイト（Astro の環境変数）に写す（`MAUTIC_FORM_ID_SOURCE_DL` は 2026-10-20 にやめた。以前の状態に残っていても使わない） |
| `MAUTIC_SEGMENT_ID_EMAIL_OPTIN` | mautic | 自動配信の送信先のセグメント `email-optin` の ID（監視アプリが使う） |
| `STRAPI_ADMIN_PASSWORD`✔・`STRAPI_DEV_TOKEN`✔・`STRAPI_BUILD_TOKEN`✔ | strapi | 管理者のログイン／strapi-mcp／Astro のビルド |
| `N8N_OWNER_PASSWORD`✔・`N8N_API_KEY`✔・`N8N_DEV_TOKEN`✔ | n8n | オーナーのログイン／provision／n8n の MCP |

管理者のメールアドレスはすべて `ADMIN_EMAIL`（Chatwoot のエージェント専用ユーザーだけは `+ai-agent` 付き）。

**本番の状態ファイル**（`~/.config/comegin/setup/prod.state.json`、600。`--target prod --show <KEY>`）:

| キー | 作る | 用途 |
|---|---|---|
| `CHATWOOT_ACCOUNT_ID`・`CHATWOOT_AGENT_USER_ID`・`CHATWOOT_INBOX_ID`・`CHATWOOT_WEBSITE_TOKEN` | chatwoot-prod | 受信箱・メンバー。website_token は公開サイトの本番のビルド（verdant-virgo の `.env.production`）が読む |
| `CHATWOOT_FAQ_BOT_ID`・`CHATWOOT_FAQ_BOT_TOKEN`✔・`CHATWOOT_FAQ_BOT_SECRET`✔ | chatwoot-prod | FAQ ボット。トークンと secret は人が Secrets Manager に入れる（`cloud/README.md` の 7.3） |
| `MAUTIC_FORM_ID_CONSULT`・`MAUTIC_SEGMENT_ID_MQL`・`MAUTIC_SEGMENT_ID_EMAIL_OPTIN`・`MAUTIC_EMAIL_ID_CONSULT_AUTO_REPLY`・`MAUTIC_FORM_ACTION_ID_CONSULT_NOTICE`・`MAUTIC_OPTIN_FORM_RETIRED`（登録のフォームをやめた印。`yes`。ADR-40） | mautic-prod | フォーム consult の ID は公開サイトの本番のビルドが読む |
| `MAUTIC_PROD_SES_FEEDBACK_DONE`・`SES_PROD_MAIL_TYPE_MARKETING` | mautic-prod（apply） | 自動配信の送信の前提を AWS で確かめた結果。`apply` の初めに空にし、確かめられたときだけ `yes` を置く。監視アプリの本番の設定が読む |
| `N8N_OWNER_PASSWORD`✔・`N8N_API_KEY`✔・`N8N_PROD_TOKEN`✔ | n8n-prod | 本番の n8n のオーナーのログイン（作ったときだけ）／provision／本番の n8n の MCP（mcp-prod が `n8n-prod.env` に書く。`prod.conf` に同じキーがあればそちらが優先） |
| `DB_INIT_POSTGRES_STACK_CREATED`・`DB_INIT_MYSQL_STACK_CREATED` | cloud（段階 apps） | DB 作成のタスクの成功を確かめた本番スタックの作成時刻（スタックを作り直すと確かめ直す） |

本番の管理者のトークン（`CHATWOOT_ADMIN_TOKEN`）と、Mautic の初期設定用の API 認証情報は、`prod.conf` にだけ置く（状態には写さない）。

**MCP の env ファイル**（`~/.config/comegin/mcp/`、600。`ops/mcp-registry.yaml` が参照する）: 開発は `chatwoot-dev.env`・`mautic-dev.env`・`strapi-dev.env`・`n8n-dev.env`（`umami-dev.env` は ADR-25 で Umami を廃止したので作らない。前に作られたものは自分で消す）。本番は `mcp-prod` が `chatwoot-prod.env`・`mautic-prod.env`・`mautic-prod-ro.env`・`strapi-prod.env`・`n8n-prod.env`・`posthog-prod.env` を `prod.conf` から書く。

**各プロジェクトの環境変数ファイル**: 既存の `dev/init-env.sh` と同じく、**空のキーだけを書く**（暗号化の鍵などを上書きしない）。

## Webhook の送り先と SSRF 対策

Mautic と Chatwoot は、私設アドレスへの Webhook を既定で送らない（SSRF 対策）。n8n の受け口（I-11・I-12）は開発も本番も私設アドレスなので、許可が要る。

| | 開発（このスクリプトが設定する） | 本番（ADR-21。宛先は WireGuard 越しの `10.99.0.2:5680`。人が設定する） |
|---|---|---|
| Mautic | `config/local.php` の `webhook_allowed_private_addresses` に `127.0.0.1`（`MAUTIC_WEBHOOK_TARGET` のホスト）を足す（`dev/allow-webhook-private-addresses.php`。キャッシュも捨てる） | 同じ項目（設定 > Webhook 設定）に **`10.99.0.2` だけ**を入れる。範囲（`10.0.0.0/8` など）では許可しない |
| Mautic の自動停止 | `disable_auto_unpublish` を `true`（`dev/disable-webhook-auto-unpublish.php`）。開発は I-11 が未公開（404）なのが既定なので、失敗で「n8n I-11」が止まらないようにする | **`false` のまま**（失敗が続いた Webhook は止まる）。止まったら n8n の provision を実行し直して公開に戻す（非公開の「n8n I-11」を公開にする） |
| Mautic のキューモード | `queue_mode` を `command_process`（`dev/queue-webhooks.php`）。Webhook をフォームの送信などの要求の中で送らず、キューに積む。送るのは `dev/serve.sh` の 60 秒ごとの `mautic:webhooks:process`（`WEBHOOK_INTERVAL` で変えられる）。要求の中で n8n を待つと、公開サイトのフォームが 10 秒で打ち切られる | 同じ値。`mautic-cron` が `mautic:webhooks:process` を毎分実行する（TA-06 の 3.1） |
| Mautic の CORS（Webhook ではないが同じ `local.php` を書く） | `cors_valid_domains` に公開サイトの開発のオリジン（`http://localhost:4321`・`http://localhost:4322`・`https://comegin-astro-dev.ngrok.app`。`dev.conf` の `MAUTIC_CORS_VALID_DOMAINS` で変えられる）を足す（`dev/allow-cors-domains.php`）。無いとフォームの応答を読めず、画面は「送信できませんでした」になる | 同じ項目（設定 > システム設定 > CORS 設定）に**本番の公開サイトのオリジンだけ**を入れる。「ドメインを制限する」は Yes のまま |
| Chatwoot | `.env` の `SAFE_FETCH_ALLOW_PRIVATE_NETWORK=true`（`dev/init-env.sh`）。rails と sidekiq を作り直して反映する | 宛先ごとの許可が無く、私設アドレス全体を開ける切り替えしか無い。**本番でも `true` が要る**ので、Chatwoot のタスクのセキュリティグループの出口を、必要な私設アドレス（RDS・ElastiCache と `10.99.0.2:5680`）だけに絞る |

許可が無いと、Mautic は webhook_logs に `Access to private addresses is not allowed.` を、Chatwoot は Sidekiq のログに `has no public ip addresses` を残すだけで、n8n には何も届かない（Chatwoot は再送しない）。

## 秘密値の扱い

- 生成した秘密値は状態ファイルにだけ置き、画面・ログ・例外の文に出さない（`--show` で明示したときだけ表示）
- 子プロセスに秘密値を渡すときは、コマンドライン引数ではなく標準入力か環境変数を使う（`ps` に出さない）。Strapi の管理者は CLI（`admin:create-user`）がパスワードを引数でしか受けないため、管理 API（`/admin/register-admin`）で作る
- 子プロセスの出力は貯めておき、失敗したときだけ最後の 20 行を伏せ字にして表示する

## 設定の状況のカタログ（`setup/status/`）

監視アプリの「設定の状況」画面（`/setup-status`）が、本番の手順を 1 項目ずつどう確かめるかを持つ一覧。`00-setup-overview.md` の 3 節（P1〜P16）のチェック項目と 6 節（R1）の表の各行を、1 行 1 項目で写してある。**人が読む正本は `00-setup-overview.md`** で、カタログはそれに合わせる。

| ファイル | 中身 |
|---|---|
| `setup/status/steps.mjs` | 一覧本体。`STEPS`（段階 → 項目。段階ごとに、進める・やり直すコマンドの `commands`）・`RUN_ORDER`（上の「本番の段階」のコードブロックのコマンドの並び。画面の上の「実行の順番」に出す。2026-11-09）・`KNOWN_ITEM_KEYS`（各モジュールの `check()` が `items` で返す `(key, step)`）・`PRODUCT_API_MODULES`（製品の API を呼ぶ＝1 時間に 1 回までのモジュール）・`CATALOG_VERSION`。副作用のない ESM で、`default` は export しない。監視アプリが承認済みの main のチェックアウトから `import()` で読む |
| `setup/status/verify-steps.mjs` | 一覧と `00-setup-overview.md` のずれの検査。あわせて、`RUN_ORDER` のコマンドがこの README の行の先頭にそのままあること（人の手順の行は `note` が README にあること）、段階の `commands` が `00-setup-overview.md` かこの README にあること、項目の `stopId` が `manual-steps.md` の早見表にあることも確かめる |

項目の形（`steps.mjs` の冒頭のコメントが正）:

- `overviewText`: 該当の行にだけ含まれる部分文字列（その段階の節で 1 回だけ現れること）。検査が行との対応に使う
- `probe`: 確かめ方。`item`（モジュールの `items` のうち `key` が一致し、`step` がこの段階のもの）／`items`（1 行が複数の key にまたがるとき。`keys` の項目をすべて見て、level は最も重いもの、evidence は「／」でつなぐ。`keys` は空にしない）／`module`（モジュールの `ok`・`notes` 全体）／`drift`（`site-redeploy`・`n8n-workflows`。設定スクリプトが見ていない「ずれ」）／`none`（◇。〔未検査〕・〔申告〕・判断・確かめる手段が無いもの）
- `docs`: 正本の節（`{ file, heading }`）。`heading` は見出し（`#` を除く）の先頭に一致し、**1 つだけ**当たること。末尾が数字のときは後ろに数字が続く見出しに当たらない（`4.1` は `4.10` に当たらない）。見出しが同名で 3 つあるもの（onprem の「常駐させる」）は `（systemd）`・`（OpenSEO）`・`（監視アプリ）` まで書く
- チェック項目の行 = 3 節の各 P の、字下げのない `- [ ] `・`- 〔`（〔未検査〕〔警告〕〔申告〕）・`- 再実行で **自動**` の行。字下げした補足と「守ること」は数えない。字下げのない `- ` の行でどれにも当たらないものは数えず、検査が「注意:」として出す（新しい手順を `[ ]` なしで書いたときに気づくため）

```bash
node setup/status/verify-steps.mjs [--root <dir>]   # 0: 一致／1: 不一致（理由を 1 行ずつ）
cd setup && pnpm exec vitest run tests/status       # 検査そのものの単体テスト
```

**`00-setup-overview.md` の P1〜P16・6 節、上の「本番の段階」のコマンド、`manual-steps.md` の早見表を直したら、`steps.mjs` も直し、`verify-steps.mjs` を通す。** 行を足す・消す・言い回しを変えると、`overviewText` が当たらなくなって検査が止まる。`check()` が新しい `key` を `items` で返すようにしたら、`KNOWN_ITEM_KEYS` にも足す（同じ `key` を 2 つの段階に出すなら、両方の段階を `steps` に書く）。

## モジュールを足すとき

1. `<モジュール>/setup/index.mjs` に、`setup/lib/core.mjs` の冒頭に書いた形（`meta`・`check`・`apply`）で書く。見本は `middleware/host-relay/setup/index.mjs`
2. `setup/setup.mjs`（フロントエンドのモジュールなら `setup/frontend.mjs`）の `MODULES` に、依存の順で 1 行足す
3. `check` は読むだけにする（`--check` では `ctx.state.set` が例外になる）。監視アプリの「設定の状況」に出す項目は、戻り値に `items`（`{ key, step, level, title, evidence, stopId? }` の配列。上の「`--json` の結果」）を足す。返さなくても、`ok` と `notes` から手順に当てはめられる
   - **確かめられなかった（AWS・製品の API に問い合わせられない）ときは、`ok: false` にせず例外を投げる**（2026-11-04）。監視アプリは `ok: false` を ●（更新が必要。すぐメール）、例外（`error`）を ?（確かめられない。1 時間続いたらメール）にする。AWS の認証の失効や障害で ● とメールが出ないようにするため。AWS は `cloud/setup/aws.mjs` の `awsJson` が、対象が無いときは `null`、問い合わせられないときは `AwsUnavailable` を投げる。受け止めて続けたいときは `isAwsUnavailable(e)` で見分けて覚えておき、最後に `settleAwsUnavailable(result, awsDown)` で返す（ほかの確認がすべて通っていれば例外にし、ほかに欠けがあれば `ok: false` のまま `notes` に足す）。使っている例は `cloud` の段階 env・`chatwoot-prod`・`mautic-prod`・`n8n-prod`
4. 新しい設定のキーは `setup.conf.example` に、新しい状態のキーはこの README の「作られる値」に足す

## 既知の未確認（最初の実行で分かる）

各モジュールの API の応答の形は、動いているコンテナの中のソースから確かめたもので、認証が要る呼び出しはまだ実機で通していない。失敗したら、表示された HTTP の状態と理由を添えて知らせる。直してから `--from <id>` で続きから実行する。
