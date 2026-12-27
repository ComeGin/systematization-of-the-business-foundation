// 「✗ 更新が必要」の項目の、詳しい直し方（端末の表示だけ。--json の結果と監視アプリの画面には載せない）。
// runner.mjs が、--check の最後と、実行（--check なし）で ✗ が出て止めるときに出す。
//
// 直し方は 3 つから組み立てる（上ほど優先）:
//   1. FIX_STEPS: 項目の key ごとの手順。デプロイ忘れの検知（cloud・onprem）の項目は止まる id を持たず、
//      根拠の文にはコマンドが 1 つ入っているだけなので、前後の手順（作業ツリーをそろえる・再起動・確かめ方）をここに書く
//   2. 止まる id（stopId）があれば、setup/manual-steps.md の 0 節（早見表）の行（いつ・何を・節）。監視アプリの「止まったとき」と同じ表
//   3. 段階（step。P2 など）があれば、setup/00-setup-overview.md の「### P<n>.」の見出し（詳しい手順の場所）
// どれも無ければ、根拠の文（evidence）だけになる（根拠の文の後半に直し方が書いてある）。
//
// 確かめ直すコマンドと続きから実行するコマンドは runner.mjs が足す（モジュール・段階・親スクリプトで変わるため）。

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stopIdsInCell } from "../status/verify-steps.mjs";
import { W } from "./core.mjs";

const MANUAL = "setup/manual-steps.md";
const OVERVIEW = "setup/00-setup-overview.md";

// 記録（DeployedCommit・イメージの rev タグ・ラベル）は HEAD のコミットで書かれ、origin/main と比べられる。
// main 以外の HEAD や未コミットの変更があると、包みのスクリプトが止まるか、記録が origin/main の履歴に無く「!」になる
const syncWorktree = (paths) =>
  `開発のリポジトリ（samconfig.toml・onprem の環境変数ファイルがある作業ツリー）を origin/main にそろえる: 作業中の変更はコミットか git stash で退ける → git fetch origin → git switch main && git pull --ff-only → git status で ${paths} に未コミットの変更が無いことを確かめる（あると包みのスクリプトが止まる。main 以外の HEAD でデプロイ・ビルドすると、記録が origin/main の履歴に無く「!」になる）`;

const ECS_AFTER_DEPLOY =
  "デプロイの後、ECS のサービスが動いているかを確かめる: node setup/setup.mjs --target prod --check --only cloud,chatwoot-prod,mautic-prod（デプロイは 8 時〜24 時に行う。夜間〈0 時〜7 時 50 分は夜間の停止〉にデプロイすると Chatwoot・Mautic が 0 台のまま残ることがあり、そのときは表示される aws ecs update-service … --desired-count で CloudFormation の値に戻す。cloud/README.md の 4.11）";

const DEPLOY_DEFAULT = [
  syncWorktree("cloud/・backend/faq-bot・backend/consent-api・backend/admin-auth・backend/ses-feedback"),
  "AWS の資格情報（本番のアカウント）が使える端末で、node cloud/deploy.mjs を実行する（sam build → sam deploy。変更セットが表示されたら中身を見て y で答える。生の sam deploy は使わない〈記録 DeployedCommit が前のままで、✗ が出続ける〉）",
  "CloudFormation で本番スタックが UPDATE_COMPLETE になったことを確かめる（UPDATE_ROLLBACK_COMPLETE なら、イベントで失敗の理由を見て直す。cloud/README.md の 4.12）",
  ECS_AFTER_DEPLOY,
];

/** 項目の key → 手順（文字列の配列。番号は runner が振る） */
export const FIX_STEPS = {
  "next-js-prod.strapi-tokens": [
    "「いまの状態」に content-plan と keyword の find が無いとあれば、本番の Strapi の管理画面（http://127.0.0.1:1338/admin）→ Settings → API Tokens で CONTROL_STRAPI_READ_TOKEN のトークンを開き、Content-plan と Keyword の find を足して保存する（値は変わらないので prod.conf は直さない）",
    "それ以外（URL・トークンが無い・書き込みトークンが読み取りと同じ）は、setup/manual-steps.md の 7.8 のとおり直して ~/.config/comegin/setup/prod.conf に書き（値は画面に出さない）、node setup/frontend.mjs --target prod --phase operate を実行する",
  ],
  "cloud.global-commit": [
    syncWorktree("cloud/"),
    "AWS の資格情報（本番のアカウント）が使える端末で、node cloud/deploy.mjs --config-env global を実行する（us-east-1 の CloudFront 用の ACM と WAF。sam deploy だけ。変更セットが表示されたら中身を見て y で答える）",
    "CloudFormation（us-east-1）で global のスタックが UPDATE_COMPLETE になったことを確かめる（cloud/README.md の 4.1）",
  ],
  "cloud.stack-commit": DEPLOY_DEFAULT,
  "cloud.lambda-code": DEPLOY_DEFAULT,
  "cloud.stack-params": [
    "上の行の「名前」のパラメータについて、cloud/samconfig.toml の値が正しいかを確かめる（スタックを手で変えたのなら、samconfig.toml の側を正しい値に直す。値は画面に出さない）",
    "本番スタックの名前が出ていれば node cloud/deploy.mjs、global の名前が出ていれば node cloud/deploy.mjs --config-env global で反映する（変更セットに y で答える）",
    ECS_AFTER_DEPLOY,
  ],
  "cloud.image-commit": [
    syncWorktree("cloud/images/<製品>"),
    "上の行で ✗ の製品（Chatwoot・Mautic）ごとに、cloud/samconfig.toml の ChatwootImageTag・MauticImageTag の連番を 1 つ上げる（ECR のタグは上書きできない。同じタグのままだと push が拒否される）",
    "ECR にログインする: aws ecr get-login-password --region ap-northeast-1 | docker login --username AWS --password-stdin <アカウント>.dkr.ecr.ap-northeast-1.amazonaws.com",
    "node cloud/images/build-push.mjs chatwoot（または mautic。✗ の製品だけ）。<タグ> と <タグ>-rev-<コミット> の 2 つが push される",
    "push が終わってから node cloud/deploy.mjs（順番を逆にすると、ECR に無いタグのタスクを起動できず、スタックごと UPDATE_ROLLBACK になる。cloud/README.md の 4.7・4.12）",
    ECS_AFTER_DEPLOY,
  ],
  "onprem.strapi-image": [
    syncWorktree("backend/strapi-system・onprem/strapi"),
    "node onprem/build.mjs strapi（生の docker compose build は使わない〈ビルドしたコミットのラベルが付かず、✗ が出続ける〉）",
    "sudo systemctl restart comegin-strapi（ビルドしただけでは動いているコンテナは入れ替わらない）",
    "systemctl status comegin-strapi が active (running) になったことを確かめる（127.0.0.1:1338 の待ち受けは、下の「確かめ直す」で見る）",
  ],
  "onprem.n8n-image": [
    syncWorktree("onprem/n8n"),
    "node onprem/build.mjs n8n（生の docker compose build は使わない〈ビルドしたコミットのラベルが付かず、✗ が出続ける〉）",
    "sudo systemctl restart comegin-n8n（ビルドしただけでは動いているコンテナは入れ替わらない）",
    "systemctl status comegin-n8n が active (running) になったことを確かめる（127.0.0.1:5679 の待ち受けは、下の「確かめ直す」で見る）",
  ],
  "onprem.n8n-version": [
    syncWorktree("onprem/n8n"),
    "onprem/n8n/.env.example（origin/main の雛形）の N8N_VERSION・N8N_DIGEST・N8N_RUNNERS_DIGEST の 3 つが onprem/n8n の環境変数ファイルと違えば、雛形の値を同じ行に写す（「いまの状態」が版・ダイジェストの違いでなく「記録が無い」だけなら写さなくてよい。ほかの行は変えない。N8N_ENCRYPTION_KEY を変えると既存のデータを復号できなくなる）",
    "node onprem/build.mjs n8n",
    "sudo systemctl restart comegin-n8n（n8n と runners の版は必ずそろえる。compose が両方を作り直す）",
    "systemctl status comegin-n8n が active (running) になったことを確かめる（127.0.0.1:5679 の待ち受けは、下の「確かめ直す」で見る）",
  ],
  // 音声 SEO BI（backend/livekit-agent/setup/index.mjs。P16 の 0〜7。2026-12-03）。音声を使わない環境なら、段階 operate に --skip livekit-agent を付ける
  "livekit-agent.checkout": [
    "音声のエージェントの変更が main にマージ済みであることを確かめる",
    "承認済みの main のチェックアウトを origin/main に合わせる: git -C <作業ツリー> fetch origin && git -C <CONTROL_MAIN_CHECKOUT> checkout --detach origin/main（setup は git を動かさない）",
    "node setup/setup.mjs --target prod --phase operate --only livekit-agent（依存と環境変数ファイルを入れ直し、restart を案内する）",
  ],
  "livekit-agent.sfu-stack": [
    "cloud/samconfig.toml の parameter_overrides に LivekitSfuEnabled=true を足す（別のドメインなら LivekitHost・LivekitTurnHost も。ホスト名を変えたら prod.conf の LIVEKIT_URL も wss://<LivekitHost> に）",
    "本番の管理者の資格情報が使える端末で node cloud/deploy.mjs（変更セットを見て y）→ 本番スタックが UPDATE_COMPLETE になったことを確かめる（cloud/README.md の 4.20）",
  ],
  "livekit-agent.ssm": [
    "node setup/setup.mjs --target prod --phase operate --only livekit-agent を実行する（鍵の組が無ければ作って状態ファイルに置き、livekit-agent:ssm で止まって put-parameter の 2 行と 8 文字の指紋が出る）",
    "本番の管理者の資格情報で、出た 2 行を実行する（値は画面に出ない）→ prod.conf に LIVEKIT_SSM_STORED=<指紋> を書く",
    "SFU が起動中なら node cloud/livekit-sfu.mjs stop → start で SSM を読み直させる。監視アプリとエージェントは、続けて出る restart の案内に従う",
  ],
  "livekit-agent.openai": [
    "OpenAI の規約・API のデータの扱いを確かめ、音声と画面のフレームが OpenAI（米国）に渡ることを了承する（ADR-33）",
    "OpenAI で音声専用のプロジェクトを作ってキーを発行し、prod.conf に VOICE_OPENAI_API_KEY=<キー> を書く → node setup/setup.mjs --target prod --phase operate --only livekit-agent",
    "当面アイキャッチのキーで代用すると決めたなら、apply の livekit-agent:openai-shared で yes（直すまで毎回聞かれる）",
  ],
  "livekit-agent.sfu": [
    "使っていないときに node cloud/livekit-sfu.mjs stop（warm pool の Stopped に戻す）",
    "cloud/README.md の 4.20 の手順 4 のとおり、warm pool の古い版のインスタンスを終了する（Auto Scaling が新しい起動テンプレートで作り直す。証明書は取り直しになる）",
    "古い版のままでよい（SFU に効かない設定だけを変えた）なら、apply の livekit-agent:sfu-stale で yes",
  ],
  "livekit-agent.prod-values": [
    "node setup/setup.mjs --target prod --phase operate --only livekit-agent（鍵の組を作るか prod.conf から写し、uv sync と環境変数ファイルを書く。足りない値があれば止まって案内する）",
  ],
  "livekit-agent.unit": [
    "node setup/setup.mjs --target prod --phase operate --only livekit-agent（値を入れたユニットを ~/.config/comegin/setup/comegin-livekit-agent.service に書き直す）",
    "中身を見てから、人が自分の端末で置く: sudo install -m 644 ~/.config/comegin/setup/comegin-livekit-agent.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now comegin-livekit-agent（置き直しなら最後を sudo systemctl restart comegin-livekit-agent に。会話の無いときに）",
  ],
  "livekit-agent.restart": [
    "チェックアウトを更新したなら、先に node setup/setup.mjs --target prod --phase operate --only livekit-agent（依存と環境変数ファイルをそろえる）",
    "会話の無いときに sudo systemctl restart comegin-livekit-agent（止めるのに最長 150 秒）→ journalctl -u comegin-livekit-agent -n 50 で設定の検証の失敗が無いことを見る",
  ],
  "livekit-agent.health": [
    "journalctl -u comegin-livekit-agent -n 50 --no-pager を見る（設定の検証で止まっていれば、変数名と理由が出ている）",
    "開発のエージェント（uv run src/agent.py dev）を同じマシンで動かしていないか（ヘルスの 8081 が同じ）",
    "直したら sudo systemctl restart comegin-livekit-agent",
  ],
  // チャット欄の添付（2026-12-10。任意の機能。apply は livekit-agent:attachments・next-js-prod:voice-attachments で yes を待つ）
  "livekit-agent.attachments": [
    "置き場が無いなら、本番の管理者の資格情報が使える端末で node cloud/deploy.mjs（VoiceAttachmentStack を含む版。cloud/README.md の 4.20 の「チャット欄の添付の一時置き場」）。出力 VoiceAttachmentBucketName は setup が写す（prod.conf に書かない）",
    "docling MCP を入れ、prod.conf に DOCLING_MCP_COMMAND=<絶対パスの python> <絶対パスの launcher.py> --transport stdio を書く（setup/setup.conf.example）。ffmpeg が無ければ sudo apt install ffmpeg",
    "node setup/setup.mjs --target prod --phase operate --only livekit-agent（環境変数ファイルに写し、restart を案内する）",
  ],
  "next-js-prod.voice-attachments": [
    "本番の管理者の資格情報が使える端末で node cloud/deploy.mjs（VoiceAttachmentStack と ControlPlane のポリシーの変更を含む。cloud/README.md の 4.20 の「チャット欄の添付の一時置き場」）",
    "node setup/setup.mjs --target prod --phase operate（監視アプリとエージェントの両方に VOICE_ATTACHMENT_BUCKET が写り、restart を案内される）",
  ],
};

/** Markdown のリンクを文字だけにする（端末ではリンクにならないため） */
const unlink = (s) => s.replace(/\[([^\]]*)\]\(([^)]*)\)/g, "$1");

let stopTable;
/** setup/manual-steps.md の 0 節（早見表）の 止まる id → { when, what, section }。読めなければ空 */
export function stopGuides(root = W) {
  if (stopTable && root === W) return stopTable;
  const table = {};
  const file = join(root, MANUAL);
  if (existsSync(file)) {
    const lines = readFileSync(file, "utf8").split("\n");
    const start = lines.findIndex((l) => /^## 0\. 早見表/.test(l));
    let separatorSeen = false;
    for (const line of start < 0 ? [] : lines.slice(start + 1)) {
      if (/^## /.test(line)) break;
      if (!line.startsWith("|")) continue;
      if (/^\|[\s:|-]+\|?\s*$/.test(line)) {
        separatorSeen = true;
        continue;
      }
      if (!separatorSeen) continue;
      const cells = line.split("|").slice(1, -1).map((c) => c.trim());
      if (cells.length < 4) continue;
      const [ids, when, what, section] = cells;
      for (const id of stopIdsInCell(ids)) table[id] ??= { when: unlink(when), what: unlink(what), section: unlink(section) };
    }
  }
  if (root === W) stopTable = table;
  return table;
}

/** setup/00-setup-overview.md の「### P<n>.」の見出しの文字（無ければ null） */
export function overviewHeading(step, root = W) {
  if (!step) return null;
  const file = join(root, OVERVIEW);
  if (!existsSync(file)) return null;
  const line = readFileSync(file, "utf8").split("\n").find((l) => l.startsWith(`### ${step}. `));
  return line ? line.slice(4).replaceAll("`", "").trim() : null;
}

/**
 * 項目 1 つの直し方。{ steps: string[], refs: string[] }。
 * steps は番号を振って出す手順、refs は「詳しくは」の参照（早見表の行・概要の節）
 */
export function fixGuide(item, { level = "action", root = W } = {}) {
  const refs = [];
  // 警告（!）は、根拠の文に書いてある対応が先。key の手順は ✗ のときのやり直しの手順なので、参考として後ろに付ける
  // （例: 記録のコミットが origin/main の履歴に無い → まず git fetch。それでも残れば、main で記録付きでやり直す）
  if (level === "warn") {
    const steps = [
      item.evidence
        ? "上の「いまの状態」の文に書いてある対応を行う（git fetch・雛形の更新など）。対応が要らない状態だと判断したなら、その判断で進めてよい"
        : "上の文に書いてある対応を行う。対応が要らない状態だと判断したなら、その判断で進めてよい",
      ...(FIX_STEPS[item.key] ?? []).map((s) => `（やり直すときの参考）${s}`),
    ];
    if (item.stopId) refs.push(`${MANUAL} の 0 節（早見表）の ${item.stopId}`);
    const heading = overviewHeading(item.step, root);
    if (heading) refs.push(`${OVERVIEW} の「${heading}」`);
    return { steps, refs };
  }
  const steps = [...(FIX_STEPS[item.key] ?? [])];
  if (item.stopId) {
    const g = stopGuides(root)[item.stopId];
    if (g) {
      if (!steps.length) steps.push(`${g.what}（止まる id ${item.stopId}。いつ: ${g.when}）`);
      refs.push(`${MANUAL} の ${g.section} 節（早見表の ${item.stopId}）`);
    } else {
      refs.push(`${MANUAL} の 0 節（早見表）で ${item.stopId} を引く`);
    }
  }
  if (!steps.length) steps.push("上の「いまの状態」の文の後半に書いてある直し方を行う");
  const heading = overviewHeading(item.step, root);
  if (heading) refs.push(`${OVERVIEW} の「${heading}」`);
  return { steps, refs };
}
