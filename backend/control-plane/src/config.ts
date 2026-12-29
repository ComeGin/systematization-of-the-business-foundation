import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import * as z from "zod/v4";
import { isMondayJst } from "./cycle/calendar.js";
import { logLine } from "./log.js";

// env ファイルに `VAR=` と書かれた空の値は未設定として扱う
const emptyToUndefined = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value);
const optionalString = z.preprocess(emptyToUndefined, z.string().optional());

function expandHome(value: string): string {
  return value === "~" ? homedir() : value.startsWith("~/") ? join(homedir(), value.slice(2)) : value;
}

/** CONTROL_DATA_DIR の解決（未設定なら ~/.local/share/comegin-control）。監視アプリのログイン用 DB の置き場にも使う。 */
export function resolveDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.CONTROL_DATA_DIR?.trim();
  return raw ? expandHome(raw) : join(homedir(), ".local/share/comegin-control");
}

// 相対パスは cwd 次第で作業ツリーの中を指しうる（E-15 は作業ツリーの外に置く約束）ため、任意のものも絶対パスに限る
const optionalPath = z
  .preprocess(emptyToUndefined, z.string().optional())
  .transform((value) => (value === undefined ? undefined : expandHome(value)))
  .refine((value) => value === undefined || isAbsolute(value), "絶対パスにしてください");
const requiredPath = z
  .preprocess(emptyToUndefined, z.string().min(1, "必須です").transform(expandHome))
  .refine((value) => isAbsolute(value), "絶対パスにしてください");

const RawSchema = z.object({
  // 中核（必須）
  CONTROL_DATA_DIR: optionalPath,
  CONTROL_MAIN_CHECKOUT: requiredPath,
  CONTROL_WORKTREE: requiredPath,
  CONTROL_SCHEDULER_ENABLED: z.preprocess(emptyToUndefined, z.enum(["true", "false"]).default("false")),
  CONTROL_AGENT_HOME: optionalPath,
  // 改善ループの周の起点（2027-01-11 より前の 14 日の周を区切る。以後は曜日で決まる）。JST の月曜の日付（YYYY-MM-DD）。未設定なら cycle_days のジョブは skipped
  CONTROL_CYCLE_ANCHOR: optionalString,
  // エージェントに渡す唯一の秘密値
  ANTHROPIC_API_KEY: optionalString,
  // Lighthouse CI（builtin lighthouse）の計測対象。astro build が必須とする SITE_URL を、子プロセスに渡す
  SITE_URL: z.preprocess(emptyToUndefined, z.url().optional()),
  // I-13（GitHub）
  GITHUB_TOKEN: optionalString,
  GITHUB_REPOSITORY: z.preprocess(
    emptyToUndefined,
    z.string().regex(/^[\w.-]+\/[\w.-]+$/, "owner/repo の形にしてください").optional(),
  ),
  GITHUB_BASE_BRANCH: optionalString,
  I13_ISSUE_NUMBER: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().optional()),
  I13_REVIEWER: optionalString,
  // S3 への写しとハートビート
  AWS_REGION: optionalString,
  AWS_PROFILE: optionalString,
  RUNLOG_BUCKET: optionalString,
  // 音声 BI のチャット欄の添付の一時置き場（cloud/stacks/voice-attachments.yaml。2026-12-10）。AWS_REGION・AWS_PROFILE を共用する
  VOICE_ATTACHMENT_BUCKET: optionalString,
  VOICE_ATTACHMENT_PREFIX: optionalString,
  HEARTBEAT_NAMESPACE: optionalString,
  // 誤った書き込みの突き合わせ（参照専用トークン）
  MISWRITE_CHATWOOT_BASE_URL: z.preprocess(emptyToUndefined, z.url().optional()),
  MISWRITE_CHATWOOT_ACCOUNT_ID: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().optional()),
  MISWRITE_CHATWOOT_API_TOKEN: optionalString,
  MISWRITE_AGENT_USER_ID: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().optional()),
  // 本番の n8n のワークフローの書き出し（builtin n8n-export）。2 つ揃ったときだけ有効（片方だけなら skipped）
  CONTROL_N8N_EXPORT_URL: z.preprocess(emptyToUndefined, z.url().optional()),
  CONTROL_N8N_EXPORT_API_KEY: optionalString,
  // 本番の Strapi（builtin published-article-check の読み取りと、cover・配布ファイルの書き込み）。URL と読み取りトークンはグループ
  CONTROL_STRAPI_URL: z.preprocess(emptyToUndefined, z.url().optional()),
  CONTROL_STRAPI_READ_TOKEN: optionalString,
  // 書き込みトークン（任意。article-cover・campaign-asset-upload だけが使う）。無ければ書き込みは行わず skipped
  CONTROL_STRAPI_WRITE_TOKEN: optionalString,
  // アイキャッチ画像の生成（builtin article-cover。OpenAI の Images API）。キーが無ければ article-cover は skipped
  OPENAI_API_KEY: optionalString,
  // 画像のモデルと横長のサイズ。既定は下の定数（2026-11-09 に OpenAI の公式ドキュメントで確認）
  CONTROL_OPENAI_IMAGE_MODEL: optionalString,
  CONTROL_OPENAI_IMAGE_SIZE: z.preprocess(
    emptyToUndefined,
    z.string().regex(/^\d{3,4}x\d{3,4}$/, "幅x高さ（例 1536x1024）の形にしてください").optional(),
  ),
  // 1 回の実行で作る枚数の上限（費用の上限）。1〜10
  CONTROL_COVER_MAX_PER_RUN: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(10).default(3)),
  // キャンペーンの動画の BGM（builtin campaign-video-render。Gemini API の Lyria）。キーが無ければ BGM は作らない（2026-12-25）
  GEMINI_API_KEY: optionalString,
  // 音楽のモデル（既定 lyria-4）
  CONTROL_MUSIC_MODEL: z.preprocess(
    emptyToUndefined,
    z.string().regex(/^[a-z0-9][a-z0-9.-]{0,63}$/, "英小文字・数字・ピリオド・ハイフンのモデル名にしてください").optional(),
  ),
  // 動画の書き出し（builtin campaign-video-render）を、このプロセスから docker（--network none）で行うか。既定 false。
  // false なら書き出さず、人が端末で実行するコマンドを結果に出す（docker を使える利用者は docker グループ＝root 相当になるため、明示して有効にする）
  CONTROL_VIDEO_RENDER_DOCKER: z.preprocess(emptyToUndefined, z.enum(["true", "false"]).default("false")),
  // 書き出しに使う docker のイメージ（hyperframes の render --docker が作るものの上に onprem/video-render/Dockerfile で作る派生）
  CONTROL_VIDEO_RENDER_IMAGE: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^[a-z0-9][a-z0-9._/-]{0,127}(?::[A-Za-z0-9._-]{1,128})?(?:@sha256:[a-f0-9]{64})?$/, "docker のイメージ名（名前:タグ）にしてください")
      .optional(),
  ),
  // 動画の映像のビットレートの上限（50 MB に収めるため。例 4M）
  CONTROL_VIDEO_MAX_BITRATE: z.preprocess(emptyToUndefined, z.string().regex(/^[1-9]\d{0,4}[kM]$/, "数字と k か M（例 4M）にしてください").optional()),
  // 配信（deploy の項目に出す aws のコマンドの埋め込み先）。3 つともグループ
  CONTROL_DEPLOY_BUCKET: optionalString,
  CONTROL_DEPLOY_DISTRIBUTION_ID: optionalString,
  CONTROL_DEPLOY_AWS_PROFILE: optionalString,
  // 本番の Mautic の読み取り（cycle-collect が campaign の項目の中身と送信の確認に使う。参照専用ロールの API 認証情報）。3 つともグループ
  CONTROL_MAUTIC_URL: z.preprocess(emptyToUndefined, z.url().optional()),
  CONTROL_MAUTIC_CLIENT_ID: optionalString,
  CONTROL_MAUTIC_CLIENT_SECRET: optionalString,
  // 本番の Mautic の送信（campaign-send がメール・キャンペーンを公開する。URL は CONTROL_MAUTIC_URL を共用。2 つで 1 組）。
  // 管理者の権限になる資格情報で、参照用とは分ける（設計書 7.3）
  CONTROL_MAUTIC_PUBLISH_CLIENT_ID: optionalString,
  CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET: optionalString,
  // 送信の前提（バウンスと苦情の処理・メールの種類・クリックの追跡）が済んでいるか。yes のときだけ送る
  CONTROL_CAMPAIGN_SEND_READY: optionalString,
  // 送信先のセグメント email-optin の ID
  CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().optional()),
  // 送信の時間帯（JST の時。<from>-<to>。既定 8-23）。結合テストが 0-24 にするためだけに置く
  CONTROL_CAMPAIGN_SEND_HOURS: z.preprocess(
    emptyToUndefined,
    z.string().regex(/^\d{1,2}-\d{1,2}$/, "開始-終了（例 8-23）の形にしてください").optional(),
  ),
  // cycle-open が周の始まりに作業場（CONTROL_WORKTREE）を origin/main に合わせるか。既定 true（未コミットの変更があれば合わせない）
  CONTROL_WORKTREE_SYNC: z.preprocess(emptyToUndefined, z.enum(["true", "false"]).default("true")),
  // 設定の状況（設定の状況の画面）。CONTROL_SETUP_STATUS_ENABLED=true のときだけ、残りと AWS_REGION・SITE_URL が必須。
  // ここでは文字列として受けるだけにし、形の検査は transform で行う（誤りがあっても ConfigError にせず、この機能だけを止める。spec 7）
  CONTROL_SETUP_STATUS_ENABLED: optionalString,
  CONTROL_STATUS_AWS_CREDENTIALS_FILE: optionalString,
  CONTROL_STATUS_AWS_PROFILE: optionalString,
  CONTROL_STATUS_GITHUB_TOKEN_FILE: optionalString,
  CONTROL_STATUS_ALERT_TOPIC_ARN: optionalString,
  CONTROL_STATUS_LINK_BASE: optionalString,
  // 設定の確認に渡す作業ツリー（SETUP_WORKTREE）。追跡しないファイル（cloud/samconfig.toml・onprem/*/.env など）を読む、人が開発している
  // リポジトリ。CONTROL_WORKTREE（エージェント専用の作業場。改善の周の設計 4 の 10）とは別の場所なので、そちらを流用しない
  CONTROL_STATUS_WORKTREE: optionalString,
});

type Raw = z.infer<typeof RawSchema>;

export interface ControlPlaneConfig {
  /** E-15 の SQLite・Better Auth の SQLite を置く場所（作業ツリーの外） */
  dataDir: string;
  /** 承認済み main の別チェックアウト（エージェント定義・ops/ をここから読む） */
  mainCheckout: string;
  /** 作業ツリー（エージェントの cwd。成果物を書く場所） */
  worktree: string;
  schedulerEnabled: boolean;
  /** SDK の子プロセスに HOME として渡すディレクトリ。null なら実ホーム */
  agentHome: string | null;
  /** 周の起点（JST の月曜の日付 YYYY-MM-DD）。未設定なら null（cycle_days のジョブは skipped） */
  cycleAnchor: string | null;
  anthropic: { apiKey: string } | null;
  /** Lighthouse CI の子プロセスに渡す SITE_URL（無ければ渡さない） */
  siteUrl: string | null;
  github: { token: string; repository: string; baseBranch: string; issueNumber: number; reviewer: string } | null;
  aws: { region: string; profile: string | null; runlogBucket: string; heartbeatNamespace: string } | null;
  /** 音声 BI の添付の置き場。VOICE_ATTACHMENT_BUCKET と AWS_REGION があるときだけ非 null（無ければ画面の添付は使えない） */
  voiceAttachments: { region: string; profile: string | null; bucket: string; prefix: string } | null;
  miswrite: { baseUrl: string; accountId: number; apiToken: string; agentUserId: number } | null;
  /** 本番の n8n の Public API（読み取り）。どちらかが未設定なら null（n8n-export は skipped）。キーはエージェントに渡さない */
  n8nExport: { baseUrl: string; apiKey: string } | null;
  /** 本番の Strapi。URL と読み取りトークンが揃ったときだけ非 null。トークンはエージェントに渡さない。writeToken は書き込む builtin だけが使う */
  strapi: { baseUrl: string; readToken: string; writeToken: string | null } | null;
  /** アイキャッチ画像の生成（OpenAI）。OPENAI_API_KEY があるときだけ非 null。キーはエージェントに渡さない */
  openai: { apiKey: string; imageModel: string; imageSize: string; maxPerRun: number } | null;
  /** キャンペーンの動画の BGM（Gemini の Lyria）。GEMINI_API_KEY があるときだけ非 null。キーはエージェントにも子プロセスにも渡さない */
  gemini: { apiKey: string; musicModel: string } | null;
  /**
   * キャンペーンの動画の書き出し（builtin campaign-video-render）。docker が true のときだけ、このプロセスから docker（--network none）で書き出す。
   * image は hyperframes のイメージ、maxBitrate は映像のビットレートの上限（hyperframes の --max-bitrate）
   */
  videoRender: { docker: boolean; image: string; maxBitrate: string };
  /** 配信の埋め込み先（バケット・ディストリビューション ID・aws の SSO プロファイル）。3 つ揃ったときだけ非 null */
  deploy: { bucket: string; distributionId: string; awsProfile: string } | null;
  /** 本番の Mautic の読み取り（参照専用ロールの OAuth2 client_credentials）。3 つ揃ったときだけ非 null。エージェントには渡さない */
  mautic: { baseUrl: string; clientId: string; clientSecret: string } | null;
  /** 本番の Mautic の送信（メール・キャンペーンの公開だけに使う）。URL と 2 つの値が揃ったときだけ非 null。エージェントには渡さない */
  mauticPublish: { baseUrl: string; clientId: string; clientSecret: string } | null;
  /** campaign-send の設定。ready は CONTROL_CAMPAIGN_SEND_READY=yes のときだけ true。hours は JST の時（from 以上 to 未満） */
  campaignSend: { ready: boolean; segmentId: number | null; hours: { from: number; to: number } };
  /** cycle-open が周の始まりに作業場を origin/main に合わせるか（CONTROL_WORKTREE_SYNC。既定 true） */
  worktreeSync: boolean;
  /**
   * 設定の状況（setup/status）。CONTROL_SETUP_STATUS_ENABLED=true のときだけ非 null。
   * 資格情報・トークンは「ファイルの場所」だけを持つ（値は確認のたびにファイルから読む。ここには置かない）。
   */
  status: {
    awsCredentialsFile: string;
    awsProfile: string;
    githubTokenFile: string;
    /**
     * 設定の確認の子プロセスに SETUP_WORKTREE として渡す作業ツリー（CONTROL_STATUS_WORKTREE）。追跡しないファイルと突き合わせの基点。
     * エージェント専用の作業場（worktree）には追跡しないファイルが無いので、それとは分ける
     */
    worktree: string;
    alertTopicArn: string;
    /** 知らせのメールに載せる、監視アプリの画面の URL の根（末尾の / なし） */
    linkBase: string;
    region: string;
    repository: string;
    siteUrl: string;
  } | null;
  /**
   * 設定の状況を有効にした（CONTROL_SETUP_STATUS_ENABLED=true）のに、その変数に誤りがあって動かせない理由。
   * 変数名と理由だけ（値は入れない）。このときも他の機能は動かす（status は null。画面に理由を出す。spec 7）。誤りが無ければ null
   */
  statusConfigError: string | null;
}

// アイキャッチ画像の既定（2026-11-09 に OpenAI の公式ドキュメントで確認）。確認したのは Images API のリファレンス（POST /images/generations）と Image prompting のガイド。
// モデル: GPT Image 2.5 の品質重視の base モデル `gpt-image-2.5-sunburst`（速度重視の小さいモデルは `gpt-image-2.5-flare`。`gpt-image-1` は 2026-10-23 に提供終了）。
// サイズ: `1536x1024`（GPT Image の全モデルが対応する標準の横長 3:2。記事の OGP の 1200x630 へ切り出しやすい）。応答は常に base64（b64_json）。
const DEFAULT_OPENAI_IMAGE_MODEL = "gpt-image-2.5-sunburst";
const DEFAULT_OPENAI_IMAGE_SIZE = "1536x1024";

// キャンペーンの動画（2026-12-25）。
// 音楽のモデル: Gemini API の Lyria（interactions API。2026-12-25 に Gemini API のドキュメントで確認）。
// イメージ: hyperframes 0.10.59 の render --docker が作る hyperframes-renderer:<版> の上に、onprem/video-render/Dockerfile で
// root 以外の uid で書き出せるようにした派生のイメージ（comegin-video-render:<版>。2026-12-25）。hyperframes の版を上げたら合わせる。
// ビットレート: 90 秒で映像 4 Mbps ≒ 45 MB。音声（AAC）を足しても 50 MB（公開サイトの取り込みの上限）に収まる。
const DEFAULT_MUSIC_MODEL = "lyria-4";
const DEFAULT_VIDEO_RENDER_IMAGE = "comegin-video-render:0.10.59";
const DEFAULT_VIDEO_MAX_BITRATE = "4M";

// 送信の時間帯の既定（毎日 8:00〜23:00 JST。設計書 6.2 の 1 番。2026-12-25 に 9 時から 8 時に改めた〈毎日の運用の 8 時に合わせる〉）
const DEFAULT_CAMPAIGN_SEND_HOURS = { from: 8, to: 23 };

/** 同じグループの変数は、全部未設定（そのグループは無効）か、全部設定のどちらか。全部設定なら true。 */
function groupIssues(
  group: string,
  env: Raw,
  names: readonly (keyof Raw)[],
  addIssue: (name: string, message: string) => void,
): boolean {
  const unset = names.filter((name) => env[name] === undefined);
  if (unset.length === names.length) return false;
  for (const name of unset) addIssue(name, `${group} の他の変数が設定されているため必須です`);
  return unset.length === 0;
}

/**
 * 設定の状況のグループ。無効（未設定・false）なら他の変数は見ない。
 * 有効なのに誤りがあれば zod の issue にはせず（他の機能まで止めない）、status=null と理由（変数名と理由だけ。値は入れない）を返す。
 */
function statusGroup(env: Raw): { status: ControlPlaneConfig["status"]; statusConfigError: string | null } {
  const enabled = env.CONTROL_SETUP_STATUS_ENABLED;
  if (enabled === undefined || enabled === "false") return { status: null, statusConfigError: null };
  const problems: string[] = [];
  const problem = (name: string, message: string) => problems.push(`${name}: ${message}`);
  if (enabled !== "true") {
    problem("CONTROL_SETUP_STATUS_ENABLED", "true か false にしてください");
  } else {
    const required: readonly (keyof Raw)[] = [
      "CONTROL_STATUS_AWS_CREDENTIALS_FILE",
      "CONTROL_STATUS_GITHUB_TOKEN_FILE",
      "CONTROL_STATUS_ALERT_TOPIC_ARN",
      "CONTROL_STATUS_WORKTREE",
      "AWS_REGION",
      "SITE_URL",
    ];
    for (const name of required) {
      if (env[name] === undefined) problem(name, "CONTROL_SETUP_STATUS_ENABLED=true のため必須です");
    }
    for (const name of ["CONTROL_STATUS_AWS_CREDENTIALS_FILE", "CONTROL_STATUS_GITHUB_TOKEN_FILE", "CONTROL_STATUS_WORKTREE"] as const) {
      const value = env[name];
      if (value !== undefined && !isAbsolute(expandHome(value))) problem(name, "絶対パスにしてください");
    }
    const arn = env.CONTROL_STATUS_ALERT_TOPIC_ARN;
    if (arn !== undefined && !arn.startsWith("arn:aws:sns:")) {
      problem("CONTROL_STATUS_ALERT_TOPIC_ARN", "arn:aws:sns: で始まる SNS トピックの ARN にしてください");
    }
    const linkBase = env.CONTROL_STATUS_LINK_BASE;
    if (linkBase !== undefined && !z.url().safeParse(linkBase).success) problem("CONTROL_STATUS_LINK_BASE", "URL の形にしてください");
  }
  if (problems.length > 0) {
    return {
      status: null,
      statusConfigError: `設定の状況の環境変数が不正なため、この機能だけを止めている: ${problems.join("／")}`,
    };
  }
  return {
    status: {
      awsCredentialsFile: expandHome(env.CONTROL_STATUS_AWS_CREDENTIALS_FILE!),
      awsProfile: env.CONTROL_STATUS_AWS_PROFILE ?? "default",
      githubTokenFile: expandHome(env.CONTROL_STATUS_GITHUB_TOKEN_FILE!),
      worktree: expandHome(env.CONTROL_STATUS_WORKTREE!),
      alertTopicArn: env.CONTROL_STATUS_ALERT_TOPIC_ARN!,
      linkBase: (env.CONTROL_STATUS_LINK_BASE ?? "http://127.0.0.1:3200").replace(/\/+$/, ""),
      region: env.AWS_REGION!,
      repository: env.GITHUB_REPOSITORY ?? "ComeGin/systematization-of-the-business-foundation",
      siteUrl: env.SITE_URL!,
    },
    statusConfigError: null,
  };
}

const Schema = RawSchema.transform((env, ctx): ControlPlaneConfig => {
  const addIssue = (name: string, message: string) => ctx.addIssue({ code: "custom", message, path: [name] });

  const anthropic = env.ANTHROPIC_API_KEY ? { apiKey: env.ANTHROPIC_API_KEY } : null;

  const githubOk = groupIssues(
    "GitHub（I-13）",
    env,
    ["GITHUB_TOKEN", "GITHUB_REPOSITORY", "I13_ISSUE_NUMBER", "I13_REVIEWER"],
    addIssue,
  );
  const awsOk = groupIssues("AWS（写しとハートビート）", env, ["AWS_REGION", "RUNLOG_BUCKET"], addIssue);
  const miswriteOk = groupIssues(
    "誤った書き込みの突き合わせ",
    env,
    [
      "MISWRITE_CHATWOOT_BASE_URL",
      "MISWRITE_CHATWOOT_ACCOUNT_ID",
      "MISWRITE_CHATWOOT_API_TOKEN",
      "MISWRITE_AGENT_USER_ID",
    ],
    addIssue,
  );
  // AWS_PROFILE だけ設定されていて他が無いのは設定漏れの可能性が高い
  if (env.AWS_PROFILE !== undefined && env.AWS_REGION === undefined && env.RUNLOG_BUCKET === undefined) {
    addIssue("AWS_REGION", "AWS_PROFILE が設定されているため必須です");
    addIssue("RUNLOG_BUCKET", "AWS_PROFILE が設定されているため必須です");
  }

  if (env.VOICE_ATTACHMENT_BUCKET !== undefined && env.AWS_REGION === undefined) {
    addIssue("AWS_REGION", "VOICE_ATTACHMENT_BUCKET が設定されているため必須です");
  }
  const voicePrefix = env.VOICE_ATTACHMENT_PREFIX ?? "attachments/";
  if (!/^[a-z0-9][a-z0-9-]*\/$/.test(voicePrefix)) addIssue("VOICE_ATTACHMENT_PREFIX", "英小文字・数字・- で、/ で終わる形にしてください");

  const strapiOk = groupIssues("Strapi", env, ["CONTROL_STRAPI_URL", "CONTROL_STRAPI_READ_TOKEN"], addIssue);
  // 書き込みトークンだけが設定されていて読み取りが無いのは設定漏れ
  if (env.CONTROL_STRAPI_WRITE_TOKEN !== undefined && !strapiOk) {
    addIssue("CONTROL_STRAPI_URL", "CONTROL_STRAPI_WRITE_TOKEN が設定されているため必須です");
    addIssue("CONTROL_STRAPI_READ_TOKEN", "CONTROL_STRAPI_WRITE_TOKEN が設定されているため必須です");
  }
  const deployOk = groupIssues(
    "配信",
    env,
    ["CONTROL_DEPLOY_BUCKET", "CONTROL_DEPLOY_DISTRIBUTION_ID", "CONTROL_DEPLOY_AWS_PROFILE"],
    addIssue,
  );

  const mauticOk = groupIssues(
    "Mautic の読み取り",
    env,
    ["CONTROL_MAUTIC_URL", "CONTROL_MAUTIC_CLIENT_ID", "CONTROL_MAUTIC_CLIENT_SECRET"],
    addIssue,
  );

  const publishOk = groupIssues(
    "Mautic の送信",
    env,
    ["CONTROL_MAUTIC_PUBLISH_CLIENT_ID", "CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET"],
    addIssue,
  );
  // 読み取りと同じ ID かは、ここでは止めない（開発の結合テストは同じ資格情報を使う。本番は setup が止める）
  if (publishOk && env.CONTROL_MAUTIC_URL === undefined) {
    addIssue("CONTROL_MAUTIC_URL", "CONTROL_MAUTIC_PUBLISH_CLIENT_ID・CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET が設定されているため必須です");
  }

  let sendHours = DEFAULT_CAMPAIGN_SEND_HOURS;
  if (env.CONTROL_CAMPAIGN_SEND_HOURS !== undefined) {
    const [from, to] = env.CONTROL_CAMPAIGN_SEND_HOURS.split("-").map(Number) as [number, number];
    if (from < to && to <= 24) sendHours = { from, to };
    else addIssue("CONTROL_CAMPAIGN_SEND_HOURS", "0 ≤ 開始 < 終了 ≤ 24 にしてください");
  }

  const cycleAnchor = env.CONTROL_CYCLE_ANCHOR?.trim() || undefined;
  if (cycleAnchor !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cycleAnchor)) addIssue("CONTROL_CYCLE_ANCHOR", "YYYY-MM-DD の形にしてください");
    else if (!isMondayJst(cycleAnchor)) addIssue("CONTROL_CYCLE_ANCHOR", "月曜の日付にしてください");
  }

  const { status, statusConfigError } = statusGroup(env);

  return {
    dataDir: env.CONTROL_DATA_DIR ?? resolveDataDir({}),
    mainCheckout: env.CONTROL_MAIN_CHECKOUT,
    worktree: env.CONTROL_WORKTREE,
    schedulerEnabled: env.CONTROL_SCHEDULER_ENABLED === "true",
    agentHome: env.CONTROL_AGENT_HOME ?? null,
    cycleAnchor: cycleAnchor ?? null,
    anthropic,
    siteUrl: env.SITE_URL ?? null,
    github: githubOk
      ? {
          token: env.GITHUB_TOKEN!,
          repository: env.GITHUB_REPOSITORY!,
          baseBranch: env.GITHUB_BASE_BRANCH ?? "main",
          issueNumber: env.I13_ISSUE_NUMBER!,
          reviewer: env.I13_REVIEWER!,
        }
      : null,
    aws: awsOk
      ? {
          region: env.AWS_REGION!,
          profile: env.AWS_PROFILE ?? null,
          runlogBucket: env.RUNLOG_BUCKET!,
          heartbeatNamespace: env.HEARTBEAT_NAMESPACE ?? "ComeGin/Onprem",
        }
      : null,
    voiceAttachments:
      env.VOICE_ATTACHMENT_BUCKET !== undefined && env.AWS_REGION !== undefined
        ? { region: env.AWS_REGION, profile: env.AWS_PROFILE ?? null, bucket: env.VOICE_ATTACHMENT_BUCKET, prefix: voicePrefix }
        : null,
    miswrite: miswriteOk
      ? {
          baseUrl: env.MISWRITE_CHATWOOT_BASE_URL!.replace(/\/+$/, ""),
          accountId: env.MISWRITE_CHATWOOT_ACCOUNT_ID!,
          apiToken: env.MISWRITE_CHATWOOT_API_TOKEN!,
          agentUserId: env.MISWRITE_AGENT_USER_ID!,
        }
      : null,
    // groupIssues は使わない。片方だけの設定は例外にせず、n8n-export を skipped にする（固定シート 7 節）
    n8nExport:
      env.CONTROL_N8N_EXPORT_URL !== undefined && env.CONTROL_N8N_EXPORT_API_KEY !== undefined
        ? { baseUrl: env.CONTROL_N8N_EXPORT_URL.replace(/\/+$/, ""), apiKey: env.CONTROL_N8N_EXPORT_API_KEY }
        : null,
    strapi: strapiOk
      ? {
          baseUrl: env.CONTROL_STRAPI_URL!.replace(/\/+$/, ""),
          readToken: env.CONTROL_STRAPI_READ_TOKEN!,
          writeToken: env.CONTROL_STRAPI_WRITE_TOKEN ?? null,
        }
      : null,
    openai: env.OPENAI_API_KEY
      ? {
          apiKey: env.OPENAI_API_KEY,
          imageModel: env.CONTROL_OPENAI_IMAGE_MODEL ?? DEFAULT_OPENAI_IMAGE_MODEL,
          imageSize: env.CONTROL_OPENAI_IMAGE_SIZE ?? DEFAULT_OPENAI_IMAGE_SIZE,
          maxPerRun: env.CONTROL_COVER_MAX_PER_RUN,
        }
      : null,
    gemini: env.GEMINI_API_KEY ? { apiKey: env.GEMINI_API_KEY, musicModel: env.CONTROL_MUSIC_MODEL ?? DEFAULT_MUSIC_MODEL } : null,
    videoRender: {
      docker: env.CONTROL_VIDEO_RENDER_DOCKER === "true",
      image: env.CONTROL_VIDEO_RENDER_IMAGE ?? DEFAULT_VIDEO_RENDER_IMAGE,
      maxBitrate: env.CONTROL_VIDEO_MAX_BITRATE ?? DEFAULT_VIDEO_MAX_BITRATE,
    },
    deploy: deployOk
      ? {
          bucket: env.CONTROL_DEPLOY_BUCKET!,
          distributionId: env.CONTROL_DEPLOY_DISTRIBUTION_ID!,
          awsProfile: env.CONTROL_DEPLOY_AWS_PROFILE!,
        }
      : null,
    mautic: mauticOk
      ? {
          baseUrl: env.CONTROL_MAUTIC_URL!.replace(/\/+$/, ""),
          clientId: env.CONTROL_MAUTIC_CLIENT_ID!,
          clientSecret: env.CONTROL_MAUTIC_CLIENT_SECRET!,
        }
      : null,
    mauticPublish:
      publishOk && env.CONTROL_MAUTIC_URL !== undefined
        ? {
            baseUrl: env.CONTROL_MAUTIC_URL.replace(/\/+$/, ""),
            clientId: env.CONTROL_MAUTIC_PUBLISH_CLIENT_ID!,
            clientSecret: env.CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET!,
          }
        : null,
    campaignSend: {
      ready: env.CONTROL_CAMPAIGN_SEND_READY === "yes",
      segmentId: env.CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID ?? null,
      hours: sendHours,
    },
    worktreeSync: env.CONTROL_WORKTREE_SYNC === "true",
    status,
    statusConfigError,
  };
});

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

/**
 * 環境変数を zod で検証する。失敗したら変数名と理由だけを stderr に出して ConfigError を投げる（値は出さない）。
 * ライブラリなので exit(1) はせず、呼び出し側（監視アプリ）に例外で返す。
 */
export function loadControlPlaneConfig(env: NodeJS.ProcessEnv = process.env): ControlPlaneConfig {
  const result = Schema.safeParse(env);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`);
    const message = `環境変数が不正です:\n${issues.join("\n")}`;
    logLine("ERROR", "config", message);
    throw new ConfigError(message);
  }
  if (result.data.statusConfigError !== null) logLine("WARN", "config", result.data.statusConfigError);
  // Gemini の API キーの形は警告だけ（値は出さない。形が変わっても BGM 以外を止めない）
  if (result.data.gemini && !result.data.gemini.apiKey.startsWith("AIza")) {
    logLine("WARN", "config", "GEMINI_API_KEY が AIza で始まっていない（Gemini API のキーか確かめる）");
  }
  return result.data;
}
