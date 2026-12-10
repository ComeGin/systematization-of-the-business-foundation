// 音声 SEO BI エージェント（backend/livekit-agent。LiveKit セルフホスト × GPT-Live × OpenSEO MCP）の設定。setup/lib/core.mjs の契約に従う。
// 設計: docs/superpowers/specs/2026-11-21-voice-seo-bi-design.md（4 節 (e)・5.1・5.7）、計画: docs/superpowers/plans/2026-11-21-voice-seo-bi.md（D9・D10）。
// 本番の手順の全体: setup/00-setup-overview.md の P16（このモジュールが 0〜7 の順に確かめ、人の作業の手前で止まって案内する）。
//
// 開発（dev）:
//   1. 開発の SFU（backend/livekit-system/compose.yml。livekit-server --dev。127.0.0.1:7880）を docker compose up -d で上げ、7880 が応えるまで待つ
//   2. uv sync --locked（.venv。lock が古ければ止まる。uv lock は人かエージェントの担当が行う）
//   3. 環境変数ファイル（.env.local。src/agent.py が読む。.env.example を写して作る）に、空のキーだけ書く:
//      LIVEKIT_URL=ws://127.0.0.1:7880・LIVEKIT_API_KEY=devkey・LIVEKIT_API_SECRET=secret（開発モードの固定の値。公開されている値で、本番には使わない）、
//      VOICE_AUDIT_DIR=<作業ツリー>/docs/audits/voice（監視アプリが作業ツリーの E-12 を読む）、
//      OPENAI_API_KEY（dev.conf の VOICE_OPENAI_API_KEY、無ければ OPENAI_API_KEY。どちらも無ければ人が入れる手順を出して yes を待つ）
//   check は、環境変数ファイルのキー・.venv・7880 の応答を確かめる（読むだけ）。
//
// 本番（prod。段階 operate）: エージェントはオンプレで常駐し（onprem/systemd/comegin-livekit-agent.service）、AWS の SFU（wss://rtc.comegin.com）へ外向きにつなぐ。
//   監視アプリと同じく、承認済みの main のチェックアウト（CONTROL_MAIN_CHECKOUT。空なら SITE_BUILD_CHECKOUT）から動かす（ADR-18）。
//   apply は次の順に進み、人の作業が残っていればそこで止まって手順を出す（P16 の 0〜7。2026-12-03）:
//   0. チェックアウトに backend/livekit-agent があり、origin/main から音声のエージェントの変更が遅れていないこと（git は人が動かす）
//   1. 本番スタックに SFU があること（出力 LivekitSfuAutoScalingGroupName）。無ければ LivekitSfuEnabled=true でのデプロイを案内して止まる（人）。
//      出力 LivekitUrl と、エージェントに渡す LIVEKIT_URL（prod.conf。既定 wss://rtc.comegin.com）が違えば止まる（別のドメインで作ったとき）
//   2. SFU の API キーとシークレット: prod.conf に LIVEKIT_API_KEY・LIVEKIT_API_SECRET があればそれを、無ければ作って状態ファイルに置く
//      （どちらの場合も状態ファイルに写す。--show で SSM に流し込めるように）。SSM の SecureString（出力の 2 つの名前）にあることと、
//      prod.conf の LIVEKIT_SSM_STORED が今の鍵の組の指紋（SHA-256 の先頭 8 文字。秘密値ではない）と同じことを確かめ、違えば
//      put-parameter のコマンドを出して止まる（人。AWS に書くのは人。値は画面に出ない）。鍵を作り直すと指紋が変わり、もう一度入れるよう案内する
//   3. 音声専用の OpenAI の API キー（prod.conf の VOICE_OPENAI_API_KEY）。無ければ規約の確認と発行の手順を出して止まる
//      （共用の OPENAI_API_KEY しか無いときは代用して進み、分けるよう ! で知らせる）
//   4. uv sync --locked --no-dev（チェックアウトの .venv）と、チェックアウトの環境変数ファイル（prod.conf と状態ファイルが正。値が変わったら上書き。値は表示しない）。
//      書く前に形を確かめる（LIVEKIT_URL が wss://・キーとシークレットが SFU の受け付ける形。check も同じ検査）。
//      監視アプリ（/voice）に同じ鍵の組を写すのは next-js-prod モジュール（段階 operate で先に動く。状態ファイルの鍵も読む）
//   5. systemd のユニット: 雛形に User・WorkingDirectory・uv のパスを入れたものを ~/.config/comegin/setup/comegin-livekit-agent.service に書き、
//      /etc に置かれていない・中身が違う（雛形やパスが変わった）・有効でない・止まっていれば、sudo install のコマンドを出して止まる（人）
//   6. 起動し直しの検知: コード（src/）・依存（pyproject.toml・uv.lock）・環境変数ファイルが、動いているプロセスの起動より新しければ
//      restart を案内して yes を待つ（チェックアウトを更新しただけでは、動いているエージェントは古いコードのまま）。ヘルス（127.0.0.1:8081）を待つ
//   7. SFU の状態（起動中か・warm pool の Stopped か・起動テンプレートの古い版のインスタンスが残っていないか）を読み、
//      初めてのときは「起動 → /voice でつながる → 停止」の手順を出して yes を待つ（yes を状態ファイルに残し、次からは聞かない）。
//      SFU の起動と停止は人が node cloud/livekit-sfu.mjs start|stop で行う。SFU が止まっていても、エージェントは接続を再試行し続けるだけで、異常ではない。
//   8. チャット欄の添付（2026-12-10。任意の機能。4 の環境変数ファイルと一緒に書き、確認は 4 の後に行う）: 添付の置き場のバケットを本番スタックの出力
//      VoiceAttachmentBucketName から VOICE_ATTACHMENT_BUCKET に写す（prod.conf ではなく出力が正。エージェントは届いた URL をこのバケットと突き合わせる）。
//      ffmpeg は command -v の絶対パスを FFMPEG_PATH に写す（ユニットの PATH に依存しない）。出力が無い・prod.conf に DOCLING_MCP_COMMAND が無い
//      ・ffmpeg か ffprobe が無いときは、手順を出して yes を待つ（直すまで毎回聞く）。check は warn（「!」）で出す
//   AWS は読むだけ（cloudformation describe-stacks・ssm describe-parameters〈値は読まない・復号しない〉・autoscaling describe-auto-scaling-groups・describe-warm-pool）。
//   設定の状況（監視アプリ）の主体には、この読み取りを cloud/stacks/iam.yaml の StatusReaderPolicy で与えている。
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { REGION, awsJson, describeStack, isAwsUnavailable, outputOf, settleAwsUnavailable } from "../../../cloud/setup/aws.mjs";
import { commitDrift, describeChanges } from "../../../setup/lib/drift.mjs";

export const meta = { id: "livekit-agent", title: "音声 SEO BI エージェント（LiveKit。開発の SFU・uv・環境変数・本番の SFU・SSM・常駐）", targets: ["dev", "prod"], phases: ["operate"], after: [] };

const DIR = "backend/livekit-agent";
const SFU_DIR = "backend/livekit-system";
// src/agent.py が load_dotenv で読むファイル（スターターのまま。名前を変えるときは agent.py・README・systemd のユニットと一緒に）
const ENV_FILE = ".env.local";
const SFU_URL = "http://127.0.0.1:7880/";
const HEALTH_URL = "http://127.0.0.1:8081/";
const UNIT = "comegin-livekit-agent.service";
const UNIT_TEMPLATE = "onprem/systemd/comegin-livekit-agent.service";
const DEV_KEYS = { LIVEKIT_URL: "ws://127.0.0.1:7880", LIVEKIT_API_KEY: "devkey", LIVEKIT_API_SECRET: "secret" };
const PROD_LIVEKIT_URL = "wss://rtc.comegin.com"; // cloud/template.yaml の LivekitHost の既定
const REQUIRED = ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "OPENAI_API_KEY"];
/** SFU の鍵の組。prod.conf にあればそれ、無ければ apply が作って状態ファイルに置く（監視アプリの setup も ctx.value で同じ値を読む） */
export const LIVEKIT_KEY_NAMES = ["LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"];
/** 初めて /voice でつながったことを確かめた日時（状態ファイル。秘密値ではない） */
const FIRST_CALL_KEY = "LIVEKIT_FIRST_CALL_AT";
const STEP = "P16";
const SFU_COMMAND = "node cloud/livekit-sfu.mjs";
const OVERVIEW = "setup/00-setup-overview.md の P16";

const ITEM_TITLES = {
  checkout: "チェックアウトに音声のエージェントの origin/main の変更が入っている",
  "sfu-stack": "本番スタックに SFU がある（LivekitSfuEnabled=true でデプロイ済み・LivekitUrl が LIVEKIT_URL と同じ）",
  ssm: "SFU の API キーとシークレットが SSM にあり、今の鍵の組を入れたと申告されている",
  sfu: "SFU の状態（起動中か停止中か・起動テンプレートの版）",
  openai: "音声専用の OpenAI の API キーがある",
  "prod-values": "エージェントの環境変数ファイルが本番の値（prod.conf・状態ファイルと同じ）",
  unit: "systemd のユニットが置かれ、有効で、今の雛形・パスと同じ",
  restart: "変更（コード・依存・環境変数ファイル）の後にエージェントを起動し直している",
  health: "エージェントのヘルス（127.0.0.1:8081）が応える",
  "first-call": "/voice で SFU につながることを一度確かめた",
  attachments: "チャット欄の添付を読む準備（置き場のバケット・docling MCP・ffmpeg）がそろっている",
};

/**
 * 音声のエージェントの OpenAI の API キー。記事のアイキャッチ（監視アプリ。ADR-32）とは別のキーにする（2026-11-23。ADR-33 の決定）。
 * OpenAI の画面でプロジェクトを分けて発行すると、使用量を分けて見られ、片方だけを止められる。
 * VOICE_OPENAI_API_KEY が無いときは共用の OPENAI_API_KEY で代用する（前の設定のままでも動くように）。shared が true ならその場合。
 */
function voiceOpenAiKey(ctx) {
  if (ctx.conf.VOICE_OPENAI_API_KEY) return { key: ctx.conf.VOICE_OPENAI_API_KEY, shared: false };
  return { key: ctx.conf.OPENAI_API_KEY || undefined, shared: Boolean(ctx.conf.OPENAI_API_KEY) };
}

const checkoutOf = (ctx) => ctx.conf.CONTROL_MAIN_CHECKOUT || ctx.conf.SITE_BUILD_CHECKOUT;
/** 動かす場所: dev は人の作業ツリー、prod は承認済みの main のチェックアウト */
const appDir = (ctx) => (ctx.target === "prod" ? join(checkoutOf(ctx) ?? "", DIR) : join(ctx.WORKTREE, DIR));
const envPath = (ctx) => join(appDir(ctx), ENV_FILE);
/** 値を入れたユニット（人が sudo install で /etc に置く元。秘密値は入らない） */
const renderedUnitPath = (ctx) => join(ctx.CONFIG_DIR, "setup", UNIT);
const digestOf = (value) => createHash("sha256").update(String(value ?? "")).digest("hex");

/** 鍵の組の指紋（SHA-256 の先頭 8 文字）。SSM に入れた値と今の値が同じかを、値を出さずに確かめる（FAQ ボットの FAQ_BOT_SECRETS_STORED と同じ考え方） */
export const keyFingerprint = (key, secret) => digestOf(`${key}\n${secret}`).slice(0, 8);

async function answers(ctx, url) {
  try {
    const res = await ctx.http("LiveKit", url, { raw: true, timeoutMs: 5_000 });
    return res.status < 500;
  } catch {
    return false;
  }
}

/** 環境変数ファイルの必須キーのうち、空のもの（値は返さない） */
function missingKeys(ctx) {
  const env = ctx.readEnvFile(envPath(ctx));
  return REQUIRED.filter((k) => !env[k]);
}

function prodValues(ctx) {
  const worktree = ctx.conf.CONTROL_WORKTREE;
  return {
    LIVEKIT_URL: ctx.conf.LIVEKIT_URL || PROD_LIVEKIT_URL,
    // prod.conf が正。無ければ apply が作って状態ファイルに置いた値（ctx.value は prod.conf → 状態ファイルの順に読む）
    LIVEKIT_API_KEY: ctx.value("LIVEKIT_API_KEY") || undefined,
    LIVEKIT_API_SECRET: ctx.value("LIVEKIT_API_SECRET") || undefined,
    OPENAI_API_KEY: voiceOpenAiKey(ctx).key,
    // 監視アプリと共用のキー（setup/setup.conf.example の「音声 SEO BI エージェント」）。空なら .env.example の既定 comegin-seo-bi のまま
    LIVEKIT_AGENT_NAME: ctx.conf.LIVEKIT_AGENT_NAME || undefined,
    VOICE_AUDIT_DIR: ctx.conf.VOICE_AUDIT_DIR || (worktree ? join(worktree, "docs/audits/voice") : undefined),
    // チャット欄の添付を docling MCP で Markdown にするコマンド（任意。2026-12-10。setup/setup.conf.example）
    DOCLING_MCP_COMMAND: ctx.conf.DOCLING_MCP_COMMAND || undefined,
    // 添付を読むバケット（VOICE_ATTACHMENT_BUCKET）は本番スタックの出力が正で、check・apply が sfuOutputs の結果から入れる。
    // 動画の切り出しの ffmpeg（FFMPEG_PATH）は attachmentTools が絶対パスにして入れる
  };
}

/**
 * 8. チャット欄の添付を読む道具（2026-12-10）。systemd のユニットの PATH は uv の場所と /usr/local/bin・/usr/bin・/bin だけなので、
 * ffmpeg は絶対パスにして FFMPEG_PATH で渡し、docling MCP の起動コマンドも絶対パスで書いてもらう。
 * 戻り値: { ffmpeg: 絶対パス | null, problems: 「!」で出す文 }（パスは出すが、秘密値は扱わない）
 */
async function attachmentTools(ctx) {
  const problems = [];
  let ffmpeg = ctx.conf.FFMPEG_PATH || null;
  if (!ffmpeg) {
    try {
      const found = (await ctx.run("sh", ["-c", "command -v ffmpeg"], { timeoutMs: 10_000 })).trim();
      ffmpeg = found.startsWith("/") ? found : null;
    } catch {
      ffmpeg = null;
    }
  }
  if (!ffmpeg) problems.push("ffmpeg が無い（動画の画面の切り出しと大きい画像の縮小ができない）");
  else if (!ffmpeg.startsWith("/")) problems.push("prod.conf の FFMPEG_PATH が絶対パスでない（systemd のユニットの PATH では見つからないことがある）");
  else if (!existsSync(ffmpeg)) problems.push(`FFMPEG_PATH の ${ffmpeg} が無い`);
  else if (!existsSync(join(dirname(ffmpeg), "ffprobe"))) problems.push(`ffmpeg と同じディレクトリ（${dirname(ffmpeg)}）に ffprobe が無い（動画の長さを測れない）`);
  const command = ctx.conf.DOCLING_MCP_COMMAND;
  if (!command) problems.push("prod.conf に DOCLING_MCP_COMMAND が無い（Office〈docx・xlsx・pptx〉・HTML・音声・動画・32 MB を超える PDF の添付は「読めない」と答える）");
  else {
    const words = command.trim().split(/\s+/);
    if (!words[0].startsWith("/")) problems.push("DOCLING_MCP_COMMAND の先頭が絶対パスでない（systemd のユニットの PATH では見つからないことがある。venv の python などを絶対パスで書く）");
    const absent = words.filter((w) => w.startsWith("/") && !existsSync(w));
    if (absent.length) problems.push(`DOCLING_MCP_COMMAND のファイルが無い: ${absent.join("・")}`);
  }
  return { ffmpeg: ffmpeg?.startsWith("/") && existsSync(ffmpeg) ? ffmpeg : null, problems };
}

/** 8. 添付の準備が足りないときの手順（apply の livekit-agent:attachments。yes で進む） */
const attachmentSteps = [
  "置き場: 本番の管理者の資格情報が使える端末で node cloud/deploy.mjs（VoiceAttachmentStack と ControlPlane のポリシーの変更を含む。変更セットを見て y。cloud/README.md の 4.20 の「チャット欄の添付の一時置き場」）。出力 VoiceAttachmentBucketName は、このモジュールと監視アプリ（next-js-prod）が自動で写す",
  "docling MCP: 本番のマシンに docling-mcp を入れ、起動コマンドを絶対パスで prod.conf に書く（DOCLING_MCP_COMMAND=<venv>/bin/python <dir>/launcher.py --transport stdio。setup/setup.conf.example）。変換はこのマシンの中で動き、モデルは初回にダウンロードされる",
  "ffmpeg: sudo apt install ffmpeg（ffprobe も入る）。別の場所に置いたなら prod.conf に FFMPEG_PATH=<絶対パス>（同じディレクトリに ffprobe が要る）",
  "同じコマンドを実行し直す（環境変数ファイルに写り、restart を案内される）",
  "添付（またはその一部の種類）をまだ使わないと判断したなら yes（直すまで毎回聞く）",
];

/** 置き場の出力が無いときの文（check と apply で同じ） */
const NO_ATTACHMENT_BUCKET = "本番スタックに添付の置き場が無い（出力 VoiceAttachmentBucketName が無い。VoiceAttachmentStack を含む版をまだデプロイしていない。それまでエージェントは添付をすべて断る）";

/**
 * 本番の値の形を確かめる（値は返さない。キーの名前と理由だけ）。空のキーは missingKeys が扱うので、ここでは見ない。
 * SFU の側（cloud/stacks/livekit-sfu.yaml の comegin-livekit-boot）が受け付ける形と同じにする:
 *   API キーは英数字と _ - の 3〜64 文字、シークレットは英数字と _ + / = - の 32 文字以上。URL は wss://（本番の SFU は TLS だけ）
 */
export function prodValueProblems(values) {
  const problems = [];
  const url = values.LIVEKIT_URL;
  if (url && !/^wss:\/\/[^\s/]+\/?$/.test(url)) problems.push("LIVEKIT_URL が wss://<ホスト名> の形ではない（本番の SFU は wss だけ。既定 wss://rtc.comegin.com）");
  const key = values.LIVEKIT_API_KEY;
  if (key && !/^[A-Za-z0-9_-]{3,64}$/.test(key)) problems.push("LIVEKIT_API_KEY の形が違う（英数字と _ - の 3〜64 文字）");
  const secret = values.LIVEKIT_API_SECRET;
  if (secret && !/^[A-Za-z0-9_+/=-]{32,}$/.test(secret)) problems.push("LIVEKIT_API_SECRET の形が違う（英数字と _ + / = - の 32 文字以上）");
  return problems;
}

const sameUrl = (a, b) => String(a ?? "").replace(/\/+$/, "") === String(b ?? "").replace(/\/+$/, "");

// ---------------------------------------------------------------------------
// 本番: 読み取りの部品（check と apply で同じものを使う）
// ---------------------------------------------------------------------------

/** 0. チェックアウトの HEAD から origin/main までに、音声のエージェント（とユニットの雛形）の変更があるか。git は読むだけ */
async function checkoutDrift(ctx, main) {
  const head = (await ctx.run("git", ["-C", main, "rev-parse", "HEAD"])).trim();
  return commitDrift(ctx, { recorded: head, paths: [DIR, UNIT_TEMPLATE] });
}

/** 1. 本番スタックの SFU の出力。スタックが無ければ { stack: false }、SFU が無ければ { stack: true, asg: undefined } */
async function sfuOutputs(ctx) {
  const main = await describeStack(ctx);
  if (!main) return { stack: false };
  return {
    stack: true,
    asg: outputOf(main, "LivekitSfuAutoScalingGroupName"),
    url: outputOf(main, "LivekitUrl"),
    keyParam: outputOf(main, "LivekitApiKeyParameterName"),
    secretParam: outputOf(main, "LivekitApiSecretParameterName"),
    // チャット欄の添付の置き場（2026-12-10。cloud/stacks/voice-attachments.yaml。SFU の有無に関わらず作る）
    attachmentBucket: outputOf(main, "VoiceAttachmentBucketName"),
  };
}

/** 2. SSM のパラメータのうち、無いもの（describe-parameters。名前・型・更新日時のメタデータだけで、値は読まない） */
async function missingParameters(ctx, names) {
  const res = await awsJson(ctx, ["ssm", "describe-parameters", "--region", REGION, "--parameter-filters", `Key=Name,Values=${names.join(",")}`]);
  const found = new Set((res?.Parameters ?? []).map((p) => p.Name));
  return names.filter((n) => !found.has(n));
}

/** 今の鍵の組を SSM に入れたと、prod.conf の LIVEKIT_SSM_STORED で申告されているか（指紋が一致） */
function ssmDeclared(ctx) {
  const key = ctx.value("LIVEKIT_API_KEY");
  const secret = ctx.value("LIVEKIT_API_SECRET");
  return Boolean(key && secret) && String(ctx.conf.LIVEKIT_SSM_STORED ?? "").trim() === keyFingerprint(key, secret);
}

/** 7. SFU の状態（cloud/livekit-sfu.mjs の status と同じ読み方）。ASG が無ければ null */
async function sfuState(ctx, asg) {
  const g = (await awsJson(ctx, ["autoscaling", "describe-auto-scaling-groups", "--region", REGION, "--auto-scaling-group-names", asg]))?.AutoScalingGroups?.[0];
  if (!g) return null;
  const warm = await awsJson(ctx, ["autoscaling", "describe-warm-pool", "--region", REGION, "--auto-scaling-group-name", asg]);
  const version = String(g.LaunchTemplate?.Version ?? g.MixedInstancesPolicy?.LaunchTemplate?.LaunchTemplateSpecification?.Version ?? "");
  const inGroup = (g.Instances ?? []).map((i) => ({ id: i.InstanceId, state: i.LifecycleState, template: i.LaunchTemplate?.Version }));
  const pool = (warm?.Instances ?? []).map((i) => ({ id: i.InstanceId, state: i.LifecycleState, template: i.LaunchTemplate?.Version }));
  const stale = [...inGroup, ...pool].filter((i) => i.template && version && version !== "$Latest" && String(i.template) !== version);
  return { desired: g.DesiredCapacity ?? 0, inService: inGroup.filter((i) => i.state === "InService"), inGroup, pool, version, stale };
}

function describeSfu(s) {
  if (s.inService.length) return `起動中（InService ${s.inService.map((i) => i.id).join(", ")}）。使い終わったら ${SFU_COMMAND} stop（動いている間は EC2 の時間課金。3 時間続くと ops にメール）`;
  if (s.desired > 0 || s.inGroup.length) return `起動・停止の途中（希望 ${s.desired}・グループの中 ${s.inGroup.map((i) => `${i.id} ${i.state}`).join(", ") || "なし"}）。${SFU_COMMAND} status で見る`;
  if (s.pool.length) return `停止中（warm pool: ${s.pool.map((i) => `${i.id} ${i.state}`).join(", ")}）。使うときに ${SFU_COMMAND} start`;
  return `停止中（warm pool にインスタンスが無い。次の ${SFU_COMMAND} start で作られ、証明書を取り直す）`;
}

const staleSfuText = (s) =>
  `起動テンプレートの古い版（今は ${s.version}）で作られたインスタンスが残っている（${s.stale.map((i) => `${i.id} 版 ${i.template}`).join(", ")}）。` +
  "デプロイで変えた SFU の設定（livekit-server の版・UserData など）が反映されていない。止めた状態で warm pool のインスタンスを終了して作り直す（証明書は取り直し。Let's Encrypt は同じ名前で週 5 回まで。cloud/README.md の 4.20）";

/** systemd のユニットの状態（読むだけ）。systemctl が無ければ null */
async function unitState(ctx) {
  if (!(await ctx.commandExists("systemctl"))) return null;
  const show = async (prop) => {
    try {
      return (await ctx.run("systemctl", ["show", "-p", prop, "--value", UNIT], { timeoutMs: 10_000 })).trim();
    } catch {
      return "";
    }
  };
  if ((await show("LoadState")) !== "loaded") return { installed: false };
  const active = (await show("ActiveState")) === "active";
  const enabled = (await show("UnitFileState")) === "enabled";
  const fragment = await show("FragmentPath");
  let startedAt = null;
  const pid = await show("MainPID");
  if (active && pid && pid !== "0") {
    try {
      const secs = Number((await ctx.run("ps", ["-o", "etimes=", "-p", pid], { timeoutMs: 10_000 })).trim());
      if (Number.isFinite(secs)) startedAt = Date.now() - secs * 1000;
    } catch {
      /* 読めなければ時刻の比較を飛ばす */
    }
  }
  return { installed: true, active, enabled, fragment, startedAt };
}

async function uvPath(ctx) {
  try {
    const out = (await ctx.run("sh", ["-c", "command -v uv"], { timeoutMs: 10_000 })).trim();
    return out.startsWith("/") ? out : null;
  } catch {
    return null;
  }
}

/**
 * 5. 雛形（チェックアウトの onprem/systemd/comegin-livekit-agent.service）に、このマシンの値を入れたユニットの中身。
 * 差し替えるのは User・WorkingDirectory・Environment=PATH・ExecStart の uv のパスだけ（ほかの行は雛形のまま）
 */
function renderUnit(ctx, main, uv) {
  const template = readFileSync(join(main, UNIT_TEMPLATE), "utf8");
  const uvDir = dirname(uv);
  const path = [...new Set([uvDir, "/usr/local/bin", "/usr/bin", "/bin"])].join(":");
  return template
    .replace(/^User=.*$/m, `User=${userInfo().username}`)
    .replace(/^WorkingDirectory=.*$/m, `WorkingDirectory=${join(main, DIR)}`)
    .replace(/^Environment=PATH=.*$/m, `Environment=PATH=${path}`)
    .replace(/^ExecStart=\S+/m, `ExecStart=${uv}`);
}

/** 置かれているユニットが、今の雛形とパスで作ったものと違う理由（同じなら null） */
function unitDiffers(unit, rendered) {
  if (!unit.fragment || !existsSync(unit.fragment)) return "置かれているユニットのファイルを読めない";
  return readFileSync(unit.fragment, "utf8").trim() === rendered.trim() ? null : `置かれているユニット（${unit.fragment}）が、今の雛形・パスで作ったものと違う`;
}

/** 6. 動いているエージェントが読むもの（コード・依存・環境変数ファイル）のうち、いちばん新しい更新時刻 */
function newestInputAt(ctx) {
  const dir = appDir(ctx);
  let newest = 0;
  const visit = (p) => {
    if (!existsSync(p)) return;
    const st = statSync(p);
    if (st.isDirectory()) {
      for (const name of readdirSync(p)) if (name !== "__pycache__") visit(join(p, name));
    } else if (st.mtimeMs > newest) newest = st.mtimeMs;
  };
  for (const p of ["src", "pyproject.toml", "uv.lock", ENV_FILE]) visit(join(dir, p));
  return newest;
}

const restartNeeded = (ctx, unit) => Boolean(unit?.active && unit.startedAt && newestInputAt(ctx) > unit.startedAt);

function ssmSteps(ctx, out) {
  const fp = keyFingerprint(ctx.value("LIVEKIT_API_KEY"), ctx.value("LIVEKIT_API_SECRET"));
  const put = (key, name) =>
    `node setup/setup.mjs --target prod --show ${key} | tr -d '\\n' | aws ssm put-parameter --region ${REGION} --name ${name} --type SecureString --overwrite --value file:///dev/stdin`;
  return [
    "本番の管理者の資格情報が使える端末で（例: AWS_PROFILE=comegin-prod-admin）、次の 2 つを実行する（値は状態ファイルから流し込み、画面には出ない。--overwrite なので入れ直しにも使える）:",
    put("LIVEKIT_API_KEY", out.keyParam),
    put("LIVEKIT_API_SECRET", out.secretParam),
    `~/.config/comegin/setup/prod.conf に LIVEKIT_SSM_STORED=${fp} を書く（今の鍵の組の指紋。秘密値ではない。鍵を作り直すと変わり、もう一度入れるよう案内する）`,
    `SFU が起動中なら ${SFU_COMMAND} stop → start で SSM を読み直させる（起動のたびに comegin-livekit-boot が読む）`,
    "同じコマンドを実行し直す",
  ];
}

const sfuStackSteps = [
  "cloud/samconfig.toml の parameter_overrides に LivekitSfuEnabled=true を足す（別のドメインで作るときは LivekitHost・LivekitTurnHost も。cloud/README.md の 4.20）",
  "本番の管理者の資格情報が使える端末で node cloud/deploy.mjs（変更セットを見て y。作成の直後は warm pool に止まった EC2 が 1 台ある）",
  "本番スタックが UPDATE_COMPLETE になったことを確かめる",
  "同じコマンドを実行し直す（音声を使わない環境なら、段階 operate に --skip livekit-agent を付ける）",
];

const openAiKeySteps = [
  "OpenAI の利用規約・利用ポリシー・API のデータの扱い（保持・学習への利用）を読み、会話の音声と、聞かれたときの画面のフレームが OpenAI（米国）に渡ることを了承する（ADR-33。docs/RequirementDefinition/AA/05-application-decisions.md）",
  "OpenAI の画面で音声専用のプロジェクトを作り、API キーを発行する（記事のアイキャッチの OPENAI_API_KEY とは分ける。使用量を分けて見られ、片方だけを止められる）",
  "~/.config/comegin/setup/prod.conf に VOICE_OPENAI_API_KEY=<キー> を書く",
  "同じコマンドを実行し直す",
];

function unitSteps(ctx, unit, why) {
  const rendered = renderedUnitPath(ctx);
  const install = `sudo install -m 644 ${rendered} /etc/systemd/system/${UNIT} && sudo systemctl daemon-reload`;
  return [
    `いまの状態: ${why}`,
    `値を入れたユニットを ${rendered} に書いた（User・WorkingDirectory・uv のパスはこのマシンの値。秘密値は入っていない。中身を見てから置く）`,
    unit?.installed && unit.enabled
      ? `人が自分の端末で置き直す（/etc への書き込み。Claude Code では行わない）: ${install} && sudo systemctl restart ${UNIT}（会話の途中なら打ち切られるので、使っていないときに）`
      : `人が自分の端末で置く（/etc への書き込み。Claude Code では行わない）: ${install} && sudo systemctl enable --now ${UNIT}`,
    `開発のエージェント（uv run src/agent.py dev）を同じマシンで動かしているなら先に止める（ヘルスの 8081 が同じ）`,
    "同じコマンドを実行し直す",
  ];
}

function firstCallSteps() {
  return [
    "監視アプリにも同じ鍵の組が写っていること（node setup/setup.mjs --target prod --phase operate --only next-js-prod。restart を案内されたら sudo systemctl restart comegin-control）",
    `${SFU_COMMAND} start（SSM の値を確かめ、yes で起動。InService と https の 200 を待つ。初回は Caddy の証明書の取得で数分かかる）`,
    "監視アプリの /voice を開いて接続し、マイクを許可する → 冒頭のブリーフィング（直近の SEO の状況）が話されること、話しかけて割り込めることを確かめる",
    `つながらないとき: journalctl -u ${UNIT} を見る。オンプレから外向きに 443/tcp と 50000-60000/udp（使えなければ 7881/tcp か TURN/TLS の 443）に出られるか（cloud/README.md の 4.20）`,
    `使い終わったら ${SFU_COMMAND} stop（warm pool の Stopped に戻る。インスタンスは消えない）`,
    "確かめたら yes（状態ファイルに残し、次からは聞かない）",
  ];
}

// ---------------------------------------------------------------------------
// check（読むだけ）
// ---------------------------------------------------------------------------

export async function check(ctx) {
  if (ctx.target === "prod") return checkProd(ctx);

  const sfu = await answers(ctx, SFU_URL);
  const hasEnv = existsSync(envPath(ctx));
  const missing = hasEnv ? missingKeys(ctx) : REQUIRED;
  const venv = existsSync(join(appDir(ctx), ".venv"));
  // チャット欄の添付（任意。開発では ok を落とさず、状態だけを出す）
  const env = hasEnv ? ctx.readEnvFile(envPath(ctx)) : {};
  const attachmentNote = `チャット欄の添付: 置き場 ${env.VOICE_ATTACHMENT_BUCKET ? "あり" : "なし（VOICE_ATTACHMENT_BUCKET が空なので添付を断る。dev.conf に cloud の出力 VoiceAttachmentBucketName を書いて apply）"}・docling MCP ${env.DOCLING_MCP_COMMAND ? "あり" : "なし（Office・音声・動画は読めない。dev.conf の DOCLING_MCP_COMMAND）"}`;
  return {
    ok: sfu && hasEnv && missing.length === 0 && venv,
    notes: [
      `開発の SFU（${SFU_URL}）: ${sfu ? "応答あり" : "応答なし（apply で cd backend/livekit-system && docker compose up -d）"}`,
      `環境変数ファイル（${DIR}/${ENV_FILE}）: ${!hasEnv ? "まだ（apply で .env.example から作る）" : missing.length ? `空のキー ${missing.join(", ")}` : "必須のキーが入っている"}`,
      `.venv: ${venv ? "ある" : "まだ（apply で uv sync --locked）"}`,
      attachmentNote,
    ],
  };
}

async function checkProd(ctx) {
  const items = [];
  const notes = [];
  let awsDown = null;
  const item = (name, level, evidence, stopId) =>
    items.push({ key: `livekit-agent.${name}`, step: STEP, level, title: ITEM_TITLES[name], evidence, ...(stopId ? { stopId: `livekit-agent:${stopId}` } : {}) });
  const awsFailed = (name, e) => {
    if (!isAwsUnavailable(e)) throw e;
    awsDown ??= `AWS を確かめられない（${String(e.message).split("\n")[0]}）`;
    item(name, "unknown", "AWS に問い合わせられない（資格情報の失効・権限。設定の状況の主体なら、cloud/stacks/iam.yaml の StatusReaderPolicy をデプロイしたか）");
  };

  // 0. チェックアウト
  const main = checkoutOf(ctx);
  if (!main || !existsSync(join(main, DIR, "pyproject.toml"))) {
    item("checkout", "action", `main のチェックアウトに ${DIR} が無い（prod.conf の CONTROL_MAIN_CHECKOUT〈${main ?? "未設定"}〉を確かめ、origin/main に合わせる）`, main ? "checkout-stale" : "checkout");
    return { ok: false, notes, items };
  }
  try {
    const drift = await checkoutDrift(ctx, main);
    if (drift.kind === "changed") item("checkout", "action", `チェックアウトが origin/main より古く、音声のエージェントの変更 ${describeChanges(drift.entries)} が入っていない（git は人が動かす）`, "checkout-stale");
    else if (drift.kind === "outside-main") item("checkout", "warn", "チェックアウトの HEAD が origin/main の履歴に無い（git fetch していないだけなら、作業ツリーで fetch すると消える）", "checkout-unverified");
    else item("checkout", "ok", "音声のエージェントは origin/main と同じ");
  } catch (e) {
    item("checkout", "unknown", `origin/main と比べられない（${String(e.message).split("\n")[0]}）`, "checkout-unverified");
  }

  // 1〜2. SFU のスタックと SSM（AWS は読むだけ）
  const values = prodValues(ctx);
  let out = null;
  try {
    out = await sfuOutputs(ctx);
    if (!out.stack) item("sfu-stack", "action", "本番スタック comegin-prod が無い（先に段階 deploy）", "sfu-stack");
    else if (!out.asg) item("sfu-stack", "action", "本番スタックに SFU が無い（LivekitSfuEnabled=true でデプロイしていない）", "sfu-stack");
    else if (out.url && !sameUrl(out.url, values.LIVEKIT_URL)) item("sfu-stack", "action", `スタックの出力 LivekitUrl（${out.url}）と、エージェントに渡す LIVEKIT_URL（${values.LIVEKIT_URL}）が違う（prod.conf の LIVEKIT_URL を出力に合わせる）`, "prod-values");
    else item("sfu-stack", "ok", `SFU: ${out.url ?? values.LIVEKIT_URL}（ASG ${out.asg}）`);
  } catch (e) {
    awsFailed("sfu-stack", e);
  }
  // 添付の置き場は本番スタックの出力が正（エージェントは届いた URL のホストを、このバケットと突き合わせる）
  if (out?.attachmentBucket) values.VOICE_ATTACHMENT_BUCKET = out.attachmentBucket;
  if (out?.asg) {
    try {
      const missing = await missingParameters(ctx, [out.keyParam, out.secretParam].filter(Boolean));
      if (missing.length) item("ssm", "action", `SSM に無い: ${missing.join("・")}（apply の案内のとおり put-parameter で入れる）`, "ssm");
      else if (!ctx.value("LIVEKIT_API_KEY") || !ctx.value("LIVEKIT_API_SECRET")) item("ssm", "action", "SSM にはあるが、prod.conf にも状態ファイルにも鍵の組が無い（apply で作るか、SSM に入れた値を prod.conf に書く）", "ssm");
      else if (!ssmDeclared(ctx)) item("ssm", "action", "SSM にはあるが、今の鍵の組を入れたと申告されていない（prod.conf の LIVEKIT_SSM_STORED が今の指紋と違う。鍵を作り直したなら入れ直す）", "ssm");
      else item("ssm", "ok", "SSM にあり、今の鍵の組を入れたと申告されている（指紋が一致）");
    } catch (e) {
      awsFailed("ssm", e);
    }
    try {
      const s = await sfuState(ctx, out.asg);
      if (!s) item("sfu", "action", `ASG ${out.asg} が見つからない（スタックの出力と実体が食い違っている）`, "sfu-stack");
      else if (s.stale.length) item("sfu", "warn", `${describeSfu(s)}。${staleSfuText(s)}`, "sfu-stale");
      else item("sfu", "ok", describeSfu(s));
    } catch (e) {
      awsFailed("sfu", e);
    }
  }

  // 3. OpenAI のキー
  const openai = voiceOpenAiKey(ctx);
  if (!openai.key) item("openai", "action", "prod.conf に VOICE_OPENAI_API_KEY が無い（規約を確かめ、音声専用のキーを発行する）", "openai-key");
  else if (openai.shared) item("openai", "warn", "記事のアイキャッチの OPENAI_API_KEY で代用している（ADR-33 の決定どおり、音声専用のキーを VOICE_OPENAI_API_KEY に分ける）", "openai-shared");
  else item("openai", "ok", "VOICE_OPENAI_API_KEY がある（アイキャッチとは別のキー）");

  // 8 の道具（ffmpeg の絶対パスは環境変数ファイルにも書くので、4 の比較より前に決める）
  const tools = await attachmentTools(ctx);
  if (tools.ffmpeg) values.FFMPEG_PATH = tools.ffmpeg;

  // 4. 環境変数ファイル（動いているエージェントが読む値）と、次の apply で書く値
  const env = existsSync(envPath(ctx)) ? ctx.readEnvFile(envPath(ctx)) : null;
  const confProblems = prodValueProblems(values);
  const venv = existsSync(join(appDir(ctx), ".venv"));
  if (confProblems.length) item("prod-values", "action", `prod.conf の ${confProblems.join("／")}`, "prod-format");
  else if (!values.LIVEKIT_API_KEY || !values.LIVEKIT_API_SECRET) item("prod-values", "action", "鍵の組がまだ無い（apply で作って状態ファイルに置く。prod.conf に書いてもよい）", "prod-values");
  else if (!env) item("prod-values", "action", `チェックアウトに ${ENV_FILE} が無い（apply で作る）`, "prod-values");
  else {
    const missing = REQUIRED.filter((k) => !env[k]);
    const differs = Object.entries(values)
      .filter(([k, v]) => v !== undefined && (LIVEKIT_KEY_NAMES.includes(k) || k === "OPENAI_API_KEY" ? digestOf(v) !== digestOf(env[k]) : v !== env[k]))
      .map(([k]) => k);
    const envProblems = prodValueProblems(env);
    if (missing.length) item("prod-values", "action", `${ENV_FILE} に空のキー: ${missing.join("・")}`, "prod-values");
    else if (envProblems.length) item("prod-values", "action", `${ENV_FILE} の ${envProblems.join("／")}`, "prod-format");
    else if (differs.length) item("prod-values", "action", `${ENV_FILE} の ${differs.join("・")} が prod.conf・状態ファイルと違う（apply で写して restart する）`, "prod-values");
    else if (!venv) item("prod-values", "action", "チェックアウトの .venv が無い（apply で uv sync --locked --no-dev）", "prod-values");
    else item("prod-values", "ok", `${ENV_FILE} は本番の値（LIVEKIT_URL: ${env.LIVEKIT_URL}）`);
  }

  // 5〜6. 常駐
  const unit = await unitState(ctx);
  if (!unit) item("unit", "unknown", "systemctl が無いので確かめられない");
  else if (!unit.installed) item("unit", "action", `${UNIT} がまだ置かれていない`, "unit");
  else if (!unit.enabled || !unit.active) item("unit", "action", `${UNIT} が${unit.enabled ? "" : "有効でなく、"}${unit.active ? "稼働している" : "止まっている"}`, "unit");
  else {
    const uv = await uvPath(ctx);
    const why = uv ? unitDiffers(unit, renderUnit(ctx, main, uv)) : null;
    if (why) item("unit", "action", `${why}（雛形かパスが変わった。apply が書いた ~/.config/comegin/setup/${UNIT} を置き直す）`, "unit");
    else item("unit", "ok", `${UNIT}: 有効・稼働中${uv ? "" : "（uv が PATH に無いので中身は比べていない）"}`);
  }
  if (unit?.active) {
    if (restartNeeded(ctx, unit)) item("restart", "action", `コード・依存・${ENV_FILE} が、動いているエージェントの起動より新しい（sudo systemctl restart ${UNIT}。会話の無いときに）`, "restart");
    else item("restart", "ok", unit.startedAt ? `起動 ${new Date(unit.startedAt).toISOString()} の後に変更は無い` : "起動の時刻を読めないので比べていない");
    const health = await answers(ctx, HEALTH_URL);
    if (health) item("health", "ok", "応答あり");
    else item("health", "action", `応答なし（journalctl -u ${UNIT}。設定の検証で止まっていれば、変数名と理由が出ている）`, "restart");
  }

  // 7. 初めての接続の確認
  const firstCall = ctx.state.get(FIRST_CALL_KEY);
  if (firstCall) item("first-call", "ok", `確かめた: ${firstCall}`);
  else item("first-call", "warn", `まだ一度も確かめていない（apply の最後に「${SFU_COMMAND} start → /voice → stop」の手順が出る）`, "first-call");

  // 8. チャット欄の添付（任意の機能なので止めない。「!」で知らせる）
  const attachmentProblems = [...(out?.stack && !out.attachmentBucket ? [NO_ATTACHMENT_BUCKET] : []), ...tools.problems];
  if (attachmentProblems.length) item("attachments", "warn", attachmentProblems.join("／"), "attachments");
  else if (!out) item("attachments", "unknown", "AWS を読めないので、添付の置き場（スタックの出力）を確かめていない");
  else item("attachments", "ok", `置き場 ${out.attachmentBucket}・docling MCP・ffmpeg（${tools.ffmpeg}）がそろっている`);

  notes.push(`SFU の起動・停止は人が ${SFU_COMMAND} start|stop で行う（このモジュールは状態を読むだけ）。手順の全体は ${OVERVIEW}`);
  const ok = !items.some((i) => i.level === "action");
  return settleAwsUnavailable({ ok, notes, items }, awsDown);
}

// ---------------------------------------------------------------------------
// apply（何度実行しても同じ結果になる）
// ---------------------------------------------------------------------------

async function uvSync(ctx, args) {
  if (!(await ctx.commandExists("uv"))) {
    ctx.manual("uv", "uv が無い", ["uv を入れる（https://docs.astral.sh/uv/getting-started/installation/）", "同じコマンドを実行し直す"]);
  }
  try {
    await ctx.run("uv", ["sync", "--locked", ...args], { cwd: appDir(ctx) });
  } catch (e) {
    throw new Error(
      `uv sync --locked が失敗した（uv.lock が pyproject.toml に追いついていない、など）。${DIR} で uv lock を実行してコミットしてから実行し直す\n${e.message}`,
    );
  }
}

export async function apply(ctx) {
  if (ctx.target === "prod") return applyProd(ctx);

  const dir = appDir(ctx);

  // 1. 開発の SFU
  await ctx.run("docker", ["compose", "up", "-d"], { cwd: join(ctx.WORKTREE, SFU_DIR) });
  if (!(await ctx.waitForHttp(SFU_URL, { timeoutMs: 60_000 }))) {
    throw new Error(`開発の SFU が ${SFU_URL} で応えない。cd ${SFU_DIR} && docker compose logs livekit を見る（7880・7881・7882 を別のプロセスが使っていないか）`);
  }
  ctx.log("開発の SFU（livekit-server --dev）が 127.0.0.1:7880 で応えている");

  // 2. 依存
  await uvSync(ctx, []);
  ctx.log("uv sync --locked: 済み");

  // 3. 環境変数ファイル（空のキーだけ書く。人が入れた値は変えない）
  const values = { ...DEV_KEYS, VOICE_AUDIT_DIR: join(ctx.WORKTREE, "docs/audits/voice") };
  if (ctx.conf.DOCLING_MCP_COMMAND) values.DOCLING_MCP_COMMAND = ctx.conf.DOCLING_MCP_COMMAND;
  if (ctx.conf.VOICE_ATTACHMENT_BUCKET) values.VOICE_ATTACHMENT_BUCKET = ctx.conf.VOICE_ATTACHMENT_BUCKET;
  const voiceKey = voiceOpenAiKey(ctx).key;
  if (voiceKey) values.OPENAI_API_KEY = voiceKey;
  const changed = ctx.writeEnvFile(envPath(ctx), values, { template: join(dir, ".env.example") });
  ctx.log(changed.length ? `環境変数ファイルに書いた: ${changed.join(", ")}` : "環境変数ファイルは用意できている");

  const missing = missingKeys(ctx);
  if (missing.length) {
    await ctx.confirm("env", `${DIR}/${ENV_FILE} に空のキーがある: ${missing.join(", ")}`, [
      "OPENAI_API_KEY は ~/.config/comegin/setup/dev.conf に VOICE_OPENAI_API_KEY として書いて実行し直すか、環境変数ファイルに直接入れる（GPT-Live とビジョンに使う。音声と画面のフレームが OpenAI〈米国〉に渡る。ADR-33）",
      "空のままでもエージェントの起動前の準備は進められる（起動すると設定の検証で止まる）",
    ]);
  }
  ctx.log(`起動: cd ${DIR} && uv run src/agent.py dev（OpenSEO が 127.0.0.1:3001 で動いていること）`);
}

/**
 * 2. 鍵の組を状態ファイルにそろえる。prod.conf にあればその値を写し、無ければ作る（キーは comegin- ＋ 12 文字、シークレットは 64 文字。
 * どちらも SFU の受け付ける形）。状態ファイルに置くのは、--show で SSM に流し込むため（prod.conf の値も同じ経路で入れられるように）
 */
function ensureKeys(ctx) {
  const made = [];
  for (const k of LIVEKIT_KEY_NAMES) {
    let desired = ctx.conf[k] || ctx.state.get(k);
    if (!desired) {
      desired = k === "LIVEKIT_API_KEY" ? `comegin-${ctx.randomSecret(9)}` : ctx.randomSecret(48);
      made.push(k);
    }
    if (ctx.state.get(k) !== desired) ctx.state.set(k, desired, { secret: true });
  }
  return made;
}

async function applyProd(ctx) {
  // 0. チェックアウト（git は人が動かす）
  const main = checkoutOf(ctx);
  if (!main) {
    ctx.manual("checkout", "CONTROL_MAIN_CHECKOUT（承認済みの main のチェックアウトの絶対パス）が prod.conf に無い", [
      "~/.config/comegin/setup/prod.conf に CONTROL_MAIN_CHECKOUT=<チェックアウトの絶対パス> を書く（空なら SITE_BUILD_CHECKOUT を使う。監視アプリと同じ）",
      "同じコマンドを実行し直す",
    ]);
  }
  const alignSteps = [
    `音声のエージェントの変更（BVC など）が main にマージ済みであることを確かめる`,
    `チェックアウトを origin/main に合わせる（git -C ${ctx.WORKTREE} fetch origin && git -C ${main} checkout --detach origin/main。setup は git を書き換えない）`,
    "同じコマンドを実行し直す（依存と環境変数ファイルを入れ直し、restart を案内する）",
  ];
  if (!existsSync(join(main, DIR, "pyproject.toml"))) ctx.manual("checkout-stale", `チェックアウト（${main}）に ${DIR} が無い`, alignSteps);
  let drift = null;
  let driftError = null;
  try {
    drift = await checkoutDrift(ctx, main);
  } catch (e) {
    driftError = String(e.message).split("\n")[0];
  }
  if (drift?.kind === "changed") ctx.manual("checkout-stale", `チェックアウトが origin/main より古い（音声のエージェントの変更 ${describeChanges(drift.entries)}）`, alignSteps);
  // 「!」は人が確かめて yes で進む（setup/lib/core.mjs。yes は覚えないので、直らない限り毎回聞く）
  if (driftError || drift?.kind === "outside-main") {
    await ctx.confirm(
      "checkout-unverified",
      driftError ? `チェックアウトを origin/main と比べられない（${driftError}）` : "チェックアウトの HEAD が origin/main の履歴に無い（承認済みの main かどうか分からない）",
      [
        `git -C ${ctx.WORKTREE} fetch origin を実行してから、同じコマンドを実行し直す（fetch していないだけなら、これで消える）`,
        `消えなければ git -C ${main} log -1 で HEAD を見て、承認済みの main でなければ origin/main に合わせる（git -C ${main} checkout --detach origin/main）`,
        "承認済みの main だと確かめたなら yes（比べずに進む）",
      ],
    );
  }

  // 1. SFU のスタック（デプロイは人）
  const out = await sfuOutputs(ctx);
  if (!out.stack || !out.asg) ctx.manual("sfu-stack", out.stack ? "本番スタックに SFU が無い（LivekitSfuEnabled=false のまま）" : "本番スタック comegin-prod が無い", sfuStackSteps);
  const url = ctx.conf.LIVEKIT_URL || PROD_LIVEKIT_URL;
  if (out.url && !sameUrl(out.url, url)) {
    ctx.manual("prod-values", `スタックの出力 LivekitUrl（${out.url}）と、エージェントに渡す LIVEKIT_URL（${url}）が違う`, [
      `~/.config/comegin/setup/prod.conf に LIVEKIT_URL=${out.url} を書く（監視アプリの /voice も同じキーを読む）`,
      "同じコマンドを実行し直す",
    ]);
  }
  ctx.log(`SFU のスタック: ${out.url ?? url}（ASG ${out.asg}）`);

  // 2. 鍵の組（形は書く前に確かめる。値は出さない）
  const confProblems = prodValueProblems({ LIVEKIT_URL: url, LIVEKIT_API_KEY: ctx.conf.LIVEKIT_API_KEY, LIVEKIT_API_SECRET: ctx.conf.LIVEKIT_API_SECRET });
  if (confProblems.length) {
    ctx.manual("prod-format", `prod.conf の本番の値の形が違う: ${confProblems.join("／")}`, [
      "~/.config/comegin/setup/prod.conf の該当のキーを直す（監視アプリの setup も同じキーを読む）。鍵の組は書かずに空にすると、この setup が作る",
      "同じコマンドを実行し直す",
    ]);
  }
  const made = ensureKeys(ctx);
  if (made.length) ctx.log(`SFU の鍵の組を作り、状態ファイルに置いた: ${made.join("・")}（値は表示しない。--show で SSM に流し込む）`);
  const missingParams = await missingParameters(ctx, [out.keyParam, out.secretParam].filter(Boolean));
  if (missingParams.length || !ssmDeclared(ctx)) {
    ctx.manual(
      "ssm",
      missingParams.length ? `SFU の SSM パラメータが無い: ${missingParams.join("・")}` : "SSM に、今の鍵の組を入れたと申告されていない（prod.conf の LIVEKIT_SSM_STORED が今の指紋と違う）",
      ssmSteps(ctx, out),
    );
  }
  ctx.log("SSM の SecureString に、今の鍵の組を入れたと申告されている");

  // 3. OpenAI のキー
  const openai = voiceOpenAiKey(ctx);
  if (!openai.key) ctx.manual("openai-key", "音声専用の OpenAI の API キー（prod.conf の VOICE_OPENAI_API_KEY）が無い", openAiKeySteps);
  if (openai.shared) {
    await ctx.confirm("openai-shared", "OpenAI のキーを記事のアイキャッチと共用している（prod.conf に VOICE_OPENAI_API_KEY が無い。分けると決めた〈ADR-33〉）", [
      ...openAiKeySteps,
      "まだ発行できず、当面アイキャッチのキーで代用すると決めたなら yes（共用のまま進む。直すまで毎回聞く）",
    ]);
  }

  // 4. 依存（本番は dev の依存を入れない）と環境変数ファイル（prod.conf と状態ファイルが正。値が変わったら上書きする。値は表示しない）
  await uvSync(ctx, ["--no-dev"]);
  ctx.log("チェックアウトで uv sync --locked --no-dev: 済み");
  const values = prodValues(ctx);
  if (out.attachmentBucket) values.VOICE_ATTACHMENT_BUCKET = out.attachmentBucket;
  const tools = await attachmentTools(ctx);
  if (tools.ffmpeg) values.FFMPEG_PATH = tools.ffmpeg;
  const changed = ctx.writeEnvFile(envPath(ctx), values, { template: join(appDir(ctx), ".env.example"), onlyIfEmpty: false });
  ctx.log(changed.length ? `チェックアウトの環境変数ファイルに書いた: ${changed.join(", ")}` : "チェックアウトの環境変数ファイルは prod.conf・状態ファイルと同じ");
  const missing = missingKeys(ctx);
  if (missing.length || !values.VOICE_AUDIT_DIR) {
    ctx.manual("prod-values", `本番の値が足りない: ${[...missing, ...(values.VOICE_AUDIT_DIR ? [] : ["VOICE_AUDIT_DIR"])].join(", ")}`, [
      "VOICE_AUDIT_DIR は既定で <CONTROL_WORKTREE>/docs/audits/voice（監視アプリが E-12 を読む作業場）。CONTROL_WORKTREE が無ければ prod.conf に VOICE_AUDIT_DIR を絶対パスで書く",
      "同じコマンドを実行し直す",
    ]);
  }

  // 8. チャット欄の添付（任意の機能。足りなければ手順を見せて yes で進む。直すまで毎回聞く）。
  // 環境変数ファイルを書いた後・restart の案内の前に置く（写した値が restart の案内に載るように）
  const attachmentProblems = [...(out.attachmentBucket ? [] : [NO_ATTACHMENT_BUCKET]), ...tools.problems];
  if (attachmentProblems.length) await ctx.confirm("attachments", `チャット欄の添付を読む準備が足りない: ${attachmentProblems.join("／")}`, attachmentSteps);
  else ctx.log(`チャット欄の添付: 置き場 ${out.attachmentBucket}・docling MCP・ffmpeg（${tools.ffmpeg}）がそろっている`);

  // 5. 常駐（値を入れたユニットを書くまで。/etc に置くのは人）
  const unit = await unitState(ctx);
  if (unit) {
    const uv = await uvPath(ctx);
    if (!uv) ctx.manual("uv", "uv の絶対パスを command -v uv で取れない", ["uv を入れ、PATH に通す（https://docs.astral.sh/uv/getting-started/installation/）", "同じコマンドを実行し直す"]);
    const rendered = renderUnit(ctx, main, uv);
    const path = renderedUnitPath(ctx);
    if (!existsSync(path) || readFileSync(path, "utf8") !== rendered) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, rendered, { mode: 0o644 });
      ctx.log(`値を入れたユニットを書いた: ${path}`);
    }
    const why = !unit.installed
      ? `${UNIT} がまだ置かれていない`
      : !unit.enabled || !unit.active
        ? `${UNIT} が${unit.enabled ? "" : "有効でなく、"}${unit.active ? "稼働している" : "止まっている"}`
        : unitDiffers(unit, rendered);
    if (why) ctx.manual("unit", why, unitSteps(ctx, unit, why));

    // 6. 起動し直し（コード・依存・環境変数ファイルが、動いているプロセスより新しい）
    if (restartNeeded(ctx, unit)) {
      await ctx.confirm("restart", `コード・依存・環境変数ファイル${changed.length ? `（${changed.join(", ")}）` : ""}が、動いているエージェントの起動より新しい。動いているのは古いまま`, [
        `sudo systemctl restart ${UNIT}（会話の途中なら打ち切られるので、使っていないときに。止めるのに最長 150 秒かかる）`,
      ]);
    }
  } else {
    await ctx.confirm("unit", "systemctl が無いので、常駐（systemd のユニット）を確かめられない", [
      "本番はオンプレの systemd で常駐させる（onprem/README.md の「常駐させる（音声 SEO BI エージェント）」）。このマシンが本番のマシンか確かめる",
      `systemd の無いマシンで別の方法で常駐させていて、ヘルス（${HEALTH_URL}）だけを確かめればよいなら yes`,
    ]);
  }
  if (!(await ctx.waitForHttp(HEALTH_URL, { timeoutMs: 30_000 }))) {
    throw new Error(`エージェントのヘルス（${HEALTH_URL}）が応えない。journalctl -u ${UNIT} を見る（設定の検証で止まっていれば、変数名と理由が出ている）`);
  }
  ctx.log(`${UNIT} が稼働し、ヘルスが応えている`);

  // 7. SFU の状態と、初めての接続の確認（起動・停止は人）
  const s = await sfuState(ctx, out.asg);
  if (s) {
    ctx.log(`SFU: ${describeSfu(s)}`);
    if (s.stale.length) {
      await ctx.confirm("sfu-stale", "SFU のインスタンスが、起動テンプレートの古い版のまま", [
        staleSfuText(s),
        `作り直す: ${SFU_COMMAND} stop の後、cloud/README.md の 4.20 の手順 4 のとおり warm pool の古いインスタンスを終了する（Auto Scaling が新しい版で作り直す）→ 同じコマンドを実行し直す`,
        "古い版のままでよい（変えたのが SFU に効かない設定だけ）と確かめたなら yes",
      ]);
    }
  }
  if (!ctx.state.get(FIRST_CALL_KEY)) {
    await ctx.confirm("first-call", "まだ一度も /voice で SFU につないでいない（起動 → 接続 → 停止を一度確かめる）", firstCallSteps());
    ctx.state.set(FIRST_CALL_KEY, new Date().toISOString());
  }
  if (s?.inService.length) ctx.log(`SFU は起動中。使い終わったら ${SFU_COMMAND} stop`);
}
