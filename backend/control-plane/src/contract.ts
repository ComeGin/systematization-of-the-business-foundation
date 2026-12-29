// control-plane と監視アプリ（frontend/next-js）の境界の型。
// このファイルはリードが所有する（変更はリードに依頼する）。実装は control-plane 側で行い、
// next-js はここで export した型と createControlPlane だけを使う。
//
// 出典: DA-01 の図 3（E-15 AgentRun）、DD-01 の 3 節（相関 ID）・4.2 節（失敗分類）、
//       TA-07 の 3.5・3.6 節（定期実行・実行記録）、DD-06 の 1.2 節（skipped）

/** ULID（26 文字、Crockford Base32）。E-15 の run_id であり、E-12/E-13 に埋め込む相関 ID。 */
export type Ulid = string;

/** 起動の種類（DA-01 図 3 の trigger）。 */
export type RunTrigger = "schedule" | "manual" | "proposal";

/**
 * 実行の成否（DA-01 図 3 の outcome に DD-06 1.2 の skipped を足したもの）。
 * - partial: 一部の取得が truncated などで欠けたが成果物は出た
 * - skipped: 起動しなかった（前回が実行中・after の未達・起票前チェックで停止など）。理由は skipReason
 */
export type RunOutcome = "success" | "failure" | "partial" | "skipped";

/** 失敗分類 9 値（DD-01 4.2）。判定順は 4.4 に従う。 */
export type FailureClass =
  | "ok"
  | "empty_but_ok"
  | "timeout"
  | "unreachable"
  | "auth_failed"
  | "permission_denied"
  | "rate_limited"
  | "truncated"
  | "invalid_response";

/** 実行中は outcome が未確定。 */
export type RunStatus = "running" | "finished";

/**
 * E-15 AgentRun の 1 件（監視アプリの実行記録。正本はローカルの SQLite）。
 * ツールの結果は持たない。summary と targetIds だけを残す（ADR-18 の追加の決定 4）。
 */
export interface RunRecord {
  runId: Ulid;
  /** 定期実行の定義の id（ops/schedules/<id>.yaml）。手動の指示なら null。 */
  jobId: string | null;
  /** kind=agent のときのエージェント名（agent/ を付けない）。builtin なら null。 */
  agentName: string | null;
  /** kind=builtin のときの処理名。 */
  builtin: BuiltinJob | null;
  trigger: RunTrigger;
  status: RunStatus;
  startedAt: string; // ISO 8601（タイムゾーン付き）
  finishedAt: string | null;
  outcome: RunOutcome | null;
  /** 個人情報を含まない要約。PII 検査を通した後の値。 */
  summary: string | null;
  /** PII 検査で伏せ字にしたかどうか。 */
  summaryRedacted: boolean;
  /** 触れた対象の ID（E-09 の id、E-10 の display_id、E-04 の documentId など）。 */
  targetIds: string[];
  /** outcome=skipped のときの理由（個人情報を含まない）。 */
  skipReason: string | null;
  /** outcome=failure/partial のときの分類。 */
  failureClass: FailureClass | null;
  /** Agent SDK の結果メッセージの subtype。builtin なら null。 */
  sdkSubtype: string | null;
  costUsd: number | null;
  /**
   * 実行に使ったモデル（2026-11-12）。エージェントは Agent SDK の init が返したモデル（返らなければ渡したもの）、
   * builtin の article-cover は OpenAI の画像のモデル。それ以外・この欄を足す前の実行は null（または欠ける）。
   */
  model?: string | null;
  /** S3 への写しが済んだ時刻。未送なら null。 */
  copiedAt: string | null;
}

/** エージェントを使わない、決まった処理（ops/schedules の builtin）。 */
export type BuiltinJob =
  | "heartbeat"
  | "i13-file"
  | "miswrite-check"
  | "silence-check"
  | "lighthouse"
  | "a11y"
  | "published-article-check"
  | "runlog-flush"
  | "n8n-export"
  | "cycle-open"
  | "cycle-collect"
  | "cycle-close"
  | "article-cover"
  | "campaign-asset-upload"
  | "campaign-video-render"
  | "campaign-send"
  | "backup";

/** 改善ループの周の ID（C-<起点の日付>。例 C-2026-11-16。周の長さは cycle/calendar.ts） */
export type CycleId = string;

/** E-13 の change.kind（docs/proposals/README.md）。実体の一覧は definitions/proposal.ts の PROPOSAL_KINDS */
export type ProposalKind =
  | "content_rewrite"
  | "cta_swap"
  | "internal_link"
  | "technical_seo"
  | "experiment_start"
  | "config_change"
  | "accessibility"
  | "email_campaign"
  | "distributable";

/** 改善ループの中の段階（ops/schedules の stage。画面の表示名は next-js が持つ）。 */
export type JobStage = "measure" | "observe" | "propose" | "file" | "create" | "check" | "maintain" | "monitor";

/** ジョブの入出力（ops/schedules の io。人が書き起こした文。1 行 1 つ）。 */
export interface JobIo {
  reads: string[];
  writes: string[];
  /** 書かないもの（誤解されやすいものだけ）。yaml では does_not_write */
  doesNotWrite: string[];
}

/** 定期実行の定義（承認済み main のチェックアウトから読んだもの）。 */
export interface JobDefinition {
  id: string;
  description: string;
  enabled: boolean;
  cron: string;
  kind: "agent" | "builtin";
  agent: string | null;
  builtin: BuiltinJob | null;
  after: string[];
  timeoutSec: number;
  maxTurns: number | null;
  /** kind=agent のときの Agent への指示（画面に出す）。builtin では null */
  prompt: string | null;
  /** 周の何日目（0〜3）に起動するか。null なら周を見ない。定期実行のときだけ見る（手動は見ない） */
  cycleDays: number[] | null;
  /** kind=agent のとき、起票してよい E-13 の change.kind。null なら制限しない */
  proposalKinds: ProposalKind[] | null;
  /**
   * 支える記事を作るジョブか（yaml の support_articles。2026-12-29）。true なら、承認済みの E-13 の change.support_articles から
   * まだ作っていない記事を監視アプリが 1 件選び、エージェントに渡す。kind=agent だけで、proposalKinds とは同時に使わない
   */
  supportArticles: boolean;
  /**
   * テーマの企画を書くジョブか（yaml の theme_plans。2026-12-29）。true なら、承認済みの E-13（change.explainer のある新規の配布物）から
   * 企画がまだ無いものを監視アプリが 1 件選び、語句と問いをエージェントに渡す。kind=agent だけで、proposalKinds・supportArticles とは同時に使わない
   */
  themePlans: boolean;
  /** 処理の概要（2〜4 文）。書かれていなければ null */
  overview: string | null;
  stage: JobStage | null;
  /** 入出力。書かれていなければ null */
  io: JobIo | null;
  /**
   * 毎日、人が手動で起動するジョブか（yaml の daily_manual。2026-11-26）。画面の「毎日の運用」に並べるためだけの欄で、
   * 起動の可否には使わない。本番の Chatwoot・Mautic が夜間に止まるため手動にしたジョブに付ける。書かれていなければ false
   */
  dailyManual: boolean;
}

/** ツールの参照／書き込みの目安（表示だけに使う。権限の判定には使わない）。 */
export type ToolAccess = "read" | "write" | "unknown";

/** Agent のツールを接続先ごとにまとめたもの。 */
export interface AgentToolGroup {
  /** null は組み込みのツール（Read・Write など） */
  server: string | null;
  /** 登録表（ops/mcp-registry.yaml）の access_level。組み込みと登録表に無い接続先は null */
  accessLevel: string | null;
  /** name は完全名（mcp__…）か組み込みの名前。定義に書かれた順 */
  tools: { name: string; access: ToolAccess }[];
}

/** Agent の定義（承認済み main の .claude/agents/<name>.md）と、それを使うジョブ。 */
export interface AgentInfo {
  name: string;
  description: string;
  model: string | null;
  disallowedTools: string[];
  /** 組み込みを先頭に、MCP は接続先の名前の順 */
  toolGroups: AgentToolGroup[];
  /** frontmatter を除いた本文（手順） */
  body: string;
  /** この Agent を agent に持つジョブの id（id の順） */
  jobIds: string[];
}

export interface AgentListing {
  /** 名前の順 */
  agents: AgentInfo[];
  /** 読めない定義（ファイル名と理由。値は含めない） */
  errors: { file: string; reason: string }[];
}

/** 観測（E-12）1 件の要約（frontmatter だけ。本文は読まない）。 */
export interface ObservationSummary {
  auditId: string;
  source: string | null;
  createdBy: string | null;
  /** fetch.outcome をそのまま（9 値以外も捨てない）。読めなければ null */
  outcome: string | null;
  /** fetch.note（エージェントが書いた理由の文） */
  note: string | null;
  /** fetch.measured_at */
  measuredAt: string | null;
  /** ファイルが見つかったか（対象にした観測で、作業ツリーにも main にも無ければ false） */
  found: boolean;
}

/** 1 回の実行の観測。written は fetch.correlation_id が runId と一致するもの、referenced は targetIds だけにあるもの。 */
export interface RunObservations {
  runId: Ulid;
  written: ObservationSummary[];
  referenced: ObservationSummary[];
}

export interface JobStatus {
  definition: JobDefinition;
  nextRunAt: string | null;
  lastRun: RunRecord | null;
}

/** 実行記録（E-15）が変わったことの知らせ。中身（要約など）は載せない。受け取った側が listRuns・listJobs で読み直す（2026-12-29） */
export interface RunEvent {
  runId: Ulid;
  jobId: string | null;
  /** running は起動した、finished は結果が確定した（見送りは両方が続けて届く） */
  status: RunRecord["status"];
}

/** 誤った書き込みの候補（エージェント専用ユーザーの送信のうち、どの E-13 にも対応しないもの）。 */
export interface MiswriteCandidate {
  /** Chatwoot の会話の display_id。 */
  conversationDisplayId: number;
  messageId: number;
  sentAt: string;
  /** 送信時刻の前後で見つかった E-15 の run_id（無ければ null）。 */
  nearestRunId: Ulid | null;
  /** 理由（個人情報を含まない）。例: "no matching proposal" */
  reason: string;
}

export interface ListRunsQuery {
  limit?: number; // 既定 50、上限 200
  before?: Ulid; // この run_id より古いもの
  jobId?: string;
  outcome?: RunOutcome;
}

/** 手動の指示（監視アプリの画面から）。 */
export interface ManualRunRequest {
  /** 起動するエージェント名、または定期実行の定義の id。 */
  target: { kind: "agent"; agent: string; prompt: string } | { kind: "job"; jobId: string };
}

export interface ManualRunAccepted {
  runId: Ulid;
  /** 前回が実行中などで起動しなかった場合は skipped の記録が作られ、accepted=false になる。 */
  accepted: boolean;
}

/**
 * 設定の状況（setup/status の手順の一覧を、本番の状態に当てた結果）の判定。
 * ok=済み／action=人が対応する／warn=警告／manual=自動では確かめられない（申告・判断を含む）／unknown=確かめられなかった
 */
export type SetupStatusLevel = "ok" | "action" | "warn" | "manual" | "unknown";

export interface SetupStatusItemView {
  id: string;
  title: string;
  who: string;
  kind: string;
  level: SetupStatusLevel;
  /** 根拠（秘密値・個人情報を含まない短い文） */
  evidence: string;
  /** 設定スクリプトが止まるときの id（setup/manual-steps.md の早見表で引ける） */
  stopId: string | null;
  docs: { file: string; heading: string }[];
  checkedAt: string | null;
}

export interface SetupStatusStepView {
  id: string;
  title: string;
  level: SetupStatusLevel;
  items: SetupStatusItemView[];
}

export interface SetupStatusView {
  /** false なら steps は空で、reason に「本番の監視アプリだけで動く」など */
  enabled: boolean;
  /** カタログを読めない・設定が無いなど（値なし） */
  reason: string | null;
  checkedAt: string | null;
  nextCheckAt: string | null;
  running: boolean;
  counts: Record<SetupStatusLevel, number>;
  /** 直近の知らせの送信の失敗（種類だけ） */
  notifyError: string | null;
  steps: SetupStatusStepView[];
  /**
   * 実行の順番と、止まったときの案内（承認済み main の setup/status/steps.mjs と setup/manual-steps.md から、見るたびに読む）。
   * 確認の結果ではないので保存しない。無効のとき・カタログを読めないときは null（古いカタログで RUN_ORDER が無ければ runOrder は空）
   */
  guide?: SetupGuide | null;
}

/** 実行の順番の 1 行（setup/README.md の「本番の段階」のコマンド） */
export interface SetupRunOrderEntry {
  id: string;
  /** 実行するコマンド。人が行う手順（配信）は null */
  command: string | null;
  /** 何をするか */
  note: string;
  /** そのコマンドで進める段階の id */
  steps: string[];
  /** steps の判定のうち最も重いもの（steps が空・まだ確かめていなければ null） */
  level: SetupStatusLevel | null;
}

/** 止まったときの案内（setup/manual-steps.md の 0 節の早見表の 1 行。どれも Markdown の 1 行で、リンクは文字にしてある） */
export interface SetupStopGuide {
  /** 1 列目（同じ行にまとめた id） */
  ids: string;
  /** いつ止まるか */
  when: string;
  /** 何をするか */
  what: string;
  /** 正本の節 */
  section: string;
}

export interface SetupGuide {
  runOrder: SetupRunOrderEntry[];
  /** 段階の id → その段階を進める（止まったあとにやり直す）コマンド。空の配列は人だけが行う段階。古いカタログで commands の無い段階は入らない */
  stepCommands: Record<string, string[]>;
  /** 止まる id（例 cloud:secrets）→ 早見表の行 */
  stopGuides: Record<string, SetupStopGuide>;
  /** 早見表を読めなかった理由（読めたら null） */
  stopTableError: string | null;
}

/** 手順書（Markdown）の 1 節。 */
export interface SetupDocSection {
  file: string;
  heading: string;
  markdown: string;
}

// ---- 改善ループ（周）の項目と承認 ----

/** 周の項目の種類。manual は config_change（人が行う作業。spec 5.11 の 4）。distributable は配布物（Agent 用の Plugin とその紹介記事）。plan はテーマの記事の企画（承認は Strapi の plan_state） */
export type CycleItemKind = "plan" | "article" | "campaign" | "distributable" | "code" | "deploy" | "proposal" | "manual";

/** 項目の状態（spec 5.3） */
export type CycleItemState =
  | "preparing"
  | "awaiting_review"
  | "approved"
  | "executed"
  | "confirmed"
  | "rejected"
  | "failed_check";

/** 周の中の段階（画面の ①〜⑦） */
export type CycleStage = "collect" | "propose" | "draft" | "review" | "publish" | "evaluate" | "deploy";

/** 配布物とキャンペーンの読み手（E-13 の change.description の `読者:` の行） */
export type Reader = "midsize_owner" | "welfare_partner";

/** 項目の種類ごとの確認用の内容。pending は準備中（まだ中身が無い）の項目に使う */
export type CycleItemPreview =
  | { kind: "pending" }
  | {
      kind: "plan";
      /** テーマの記事ごとの企画（E-03）。解説記事が先頭。承認は Strapi の管理画面（adminUrl）で plan_state を approved にする */
      plans: {
        role: "explainer" | "support";
        slug: string;
        /** 狙う語句（E-13 の query。結ばれた Keyword の語句と同じ） */
        query: string;
        state: "waiting" | "approved" | "sent_back" | "used";
        documentId: string;
        titleDraft: string;
        outline: string;
        monthlyVolume: number | null;
        adminUrl: string;
      }[];
    }
  | {
      kind: "article";
      documentId: string;
      slug: string;
      titleText: string;
      description: string;
      coverUrl: string | null;
      bodyMarkdown: string;
      /** アップロード済みで cover に結べていない画像のファイル ID（article-cover の cover-pending。手順に「表紙に結ぶ」を出す）。無ければ null か省略 */
      coverPendingFileId?: number | null;
      /** 中身を作ったときの下書きの updatedAt（公開の確認と反映の基準。Ruling 35）。この欄を足す前に作った項目では欠ける */
      draftUpdatedAt?: string;
      /**
       * 支える記事（sourceRef が <proposal_id>#<slug>）だけが持つ、解説記事の状態（cycle/support.ts。2026-12-29）。
       * path は解説記事のパス、published は Strapi で公開済みか、linked は本文にそのパスへのリンクがあるか。両方が真になるまで OK できない
       */
      explainer?: { path: string; published: boolean; linked: boolean };
    }
  | {
      kind: "campaign";
      articleDocumentId: string;
      linkUrl: string;
      emailId: number;
      emailSubject: string;
      emailBody: string;
      /** メールの差出人の名前とアドレス（Mautic で空なら ""。Mautic の既定の差出人になる）。この欄を足す前に作った古い項目では欠けうる。読む側は undefined を null と同じに扱う */
      fromName: string;
      fromAddress: string;
      campaignId: number;
      /** 送信先のセグメントの ID（キャンペーンの lists がちょうど 1 つのときだけ。ほかは null）。この欄を足す前に作った古い項目では欠けうる。読む側は undefined を null と同じに扱う */
      segmentId: number | null;
      segmentName: string;
      segmentCount: number;
      /**
       * OK のときの指紋（cycle/fingerprint.ts の campaignFingerprint。設計書 6.3）。送信の直前に作り直して比べる。
       * lists が 1 つでない・A/B か翻訳のメールである・配信の設定のページがある・Mautic を読めない・応答の形が違うときは null で、OK できない。この欄を足す前に作った古い項目では欠けうる。読む側は undefined を null と同じに扱う
       */
      fingerprint: string | null;
      /** url は公開サイトでの配布ファイルの URL。記事にまだ結ばれていなければ null（手順に「記事に結ぶ」を出す） */
      assets: { name: string; url: string | null }[];
      /** キャンペーンの記事の、cover に結べていない画像のファイル ID（article と同じ） */
      coverPendingFileId?: number | null;
      /** キャンペーンの記事のアイキャッチ画像の URL（無ければ null。承認の条件。この欄を足す前に作った項目では欠ける） */
      coverUrl?: string | null;
      /** 公開済みの記事を紹介する新しい形（記事と配布ファイルはこの項目で作らない）。欠けていれば旧い形 */
      introduces?: true;
    }
  | {
      kind: "distributable";
      /** 配布物を紹介する記事。以下の coverUrl・bodyMarkdown・coverPendingFileId・draftUpdatedAt は article と同じ */
      documentId: string;
      slug: string;
      titleText: string;
      description: string;
      coverUrl: string | null;
      bodyMarkdown: string;
      coverPendingFileId?: number | null;
      draftUpdatedAt?: string;
      /** テーマの slug と版（E-13 の target.identifier の distributable:<theme>@v<version>） */
      theme: string;
      version: number;
      reader: Reader;
      /** この版で Plugin を変えたか（E-13 の `Plugin の変更:` の行） */
      pluginChanged: boolean;
      /** 配布ファイル。url は公開サイトでの URL で、記事にまだ結ばれていなければ null */
      assets: { name: string; url: string | null }[];
      /** 公開版にあって下書きに無い配布ファイルの種類（改訂で消えかけているもの） */
      lostKinds: ("zip" | "pdf" | "video")[];
      /**
       * 下書きにある配布ファイルのうち、この版が上げたものでも公開版にあるものでもないもの（「<名前>（id <Strapi のファイル id>）」。
       * 差し戻した版の残りなど）。あれば OK できない。この欄を足す前に作った項目では欠ける
       */
      foreignFiles?: string[];
      /** Plugin の原稿の要約。原稿が無い・読めないときは null。bundle は束ねの記録の状態 */
      plugin: { name: string; version: string; skills: string[]; mcpTools: string[]; bundle: "none" | "waiting" | "ready" } | null;
    }
  | { kind: "code"; proposalId: string; files: string[]; diffStat: string }
  | {
      kind: "deploy";
      commitSha: string;
      distPath: string;
      lighthouse: { performance: number; accessibility: number; bestPractices: number; seo: number };
      changes: string[];
      blocked: string | null;
    }
  | {
      kind: "proposal";
      prNumber: number | null;
      prState: "open" | "approved" | "merged" | "closed" | null;
      /** PR の URL（GitHub の設定があり、PR の番号があるときだけ。無ければ null。この欄を足す前に作った項目では欠ける） */
      prUrl: string | null;
    }
  | { kind: "manual"; description: string };

export interface CycleItem {
  itemId: Ulid;
  cycleId: CycleId;
  kind: CycleItemKind;
  stage: CycleStage;
  /** 項目の同一性を決める参照。例 "PRP-2026-0012"・"strapi:article:<documentId>"・"deploy:<sha>" */
  sourceRef: string;
  proposalId: string | null;
  title: string;
  summary: string;
  evidence: { auditId: string; summary: string }[];
  preview: CycleItemPreview;
  state: CycleItemState;
  stateReason: string | null;
  createdAt: string;
  updatedAt: string;
  reflectedAt: string | null;
  /**
   * campaign の項目を監視アプリ（campaign-send）が送った記録（kv の campaign-send:sent:<itemId>）。画面（getCycle）の campaign の項目にだけ付く。
   * まだ送っていない・記録を読めないときは null。sentAt は送った時刻、segmentName は送信先のセグメント名、segmentCount は OK のときの件数、
   * sentCount は Mautic のメールの送信数（確認の処理が書く。まだ無ければ null）。ほかの種類の項目と、保存の行（CycleStore）では欠ける
   */
  campaignSend?: { sentAt: string; segmentName: string; segmentCount: number; sentCount: number | null } | null;
}

/** 項目への人の操作の記録 */
export interface CycleApproval {
  itemId: Ulid;
  action: "approve" | "reject" | "execute";
  actor: string;
  checked: string[];
  reason: string | null;
  at: string;
}

/** 周の締めの結果 */
export interface CycleCloseResult {
  reflectedFromProposals: number;
  reflectedFromKeywords: number;
  stuck: Record<"no_proposal" | "pr_not_approved" | "awaiting_review" | "not_executed" | "not_deployed", number>;
}

export interface CycleRow {
  cycleId: CycleId;
  startsAt: string;
  endsAt: string;
  manual: boolean;
  closedAt: string | null;
  close: CycleCloseResult | null;
}

/** 画面の「改善ループ」の 1 周分。cycle が null のときは reason に理由（設定が無い・まだ開かれていない）が入り、ほかは空 */
/** 改善ループの段階の「今すぐ実行」1 回分（2026-11-12）。段階のジョブを順に 1 本ずつ起動する */
export interface CycleStageRun {
  startedAt: string;
  /** 全部終わった（または止まった）時刻。実行中は null */
  finishedAt: string | null;
  /** 押した人（メール） */
  actor: string;
  /** 残りを起動せずに止まった理由（監視アプリの停止・待つ時間を過ぎた）。無ければ null */
  stoppedReason: string | null;
  /** 起動する順。state: waiting（まだ）・running・finished・not_run（止まったので起動しなかった） */
  jobs: { jobId: string; runId: Ulid | null; state: "waiting" | "running" | "finished" | "not_run"; outcome: RunOutcome | null }[];
}

export interface CycleView {
  cycle: CycleRow | null;
  /**
   * cycle が null の理由。cycle があるときは、確認項目の定義を読めない（承認できない）などの警告があれば入る。無ければ null
   */
  reason: string | null;
  /** 7 段階すべて（collect → deploy の順）。count はその段階の項目の数。jobIds は定期実行の定義にある、その段階のジョブの id */
  stages: {
    stage: CycleStage;
    /** in_progress は「作成中・確認中の項目がある、またはその段階のジョブが実行中」（2026-11-20） */
    status: "done" | "awaiting" | "in_progress" | "not_started" | "stuck";
    count: number;
    /** その段階のジョブの id。並びは「今すぐ実行」で起動する順（after の依存 → 定期実行の時刻 → id） */
    jobIds: string[];
    /** この段階の項目を、どのジョブがいつ作るか（段階ごとに決まった説明。2026-11-20） */
    itemSource: string;
    /** 項目が作られない・「作成中」から進まない理由（cycle-collect が無効など）。無ければ null */
    itemBlocked: string | null;
    /** その段階のジョブ（jobIds と同じ順）の有効・無効と、直近の実行（定期・手動を問わない。周をまたぐ） */
    jobs: {
      id: string;
      enabled: boolean;
      /** この段階の項目を作るジョブか（作らないジョブの結果は、実行の記録と E-12 に残る） */
      makesItems: boolean;
      lastRun: Pick<RunRecord, "runId" | "status" | "outcome" | "startedAt" | "finishedAt" | "summary"> | null;
    }[];
    /** 「今すぐ実行」の直近の実行（実行中・終わったもの。監視アプリを起動し直すと消える）。無ければ null か欠ける */
    run?: CycleStageRun | null;
  }[];
  items: (CycleItem & {
    /** その種類の確認項目（ops/approval-checklists.yaml。OK は全部入れたときだけ押せる） */
    checklist: { id: string; label: string }[];
    /** OK の後に表示する手順（コピーできるコマンド付き） */
    steps: { text: string; command: string | null }[];
    approvals: CycleApproval[];
    /** 記事を Strapi の管理画面で開く URL（article・campaign の記事。本番の Strapi の設定が無い・中身がまだ無いときは null） */
    strapiAdminUrl: string | null;
  })[];
  summary: {
    /** この周の項目に結びつく E-13 の数（改修案から作った項目。manual・proposal の項目は除く） */
    proposals: number;
    /** 反映の日がこの周の期間に入る E-13 の数（周をまたいで起票したものを含む。cycle-close と同じ数え方） */
    reflected: number;
    /** 準備中・OK 待ちの E-13 の数 */
    awaiting: number;
    rejected: number;
    /** 確かめられなかった（failed_check）か、確認の途中で理由が付いている E-13 の数 */
    stuck: number;
    /** 反映の日がこの周の期間に入る、E-13 に結びつかない記事（キーワード由来）の数 */
    keywordReflected: number;
  };
  /** 前の周に反映した E-13 の、30 日後の判定（承認済み main の E-13 の verification） */
  previousVerification: { proposalId: string; state: string; result: string | null }[];
}

// ---- 実行モデルの選択（2026-11-12。監視アプリの「実行モデル」の画面） ----

/**
 * 音声 BI のエージェント（backend/livekit-agent。LiveKit Agents）が使う OpenAI のモデルの用途（2026-12-10）。
 * live は声で話す GPT-Live、backend は裏の Responses（OpenSEO のツールを呼ぶ・問いの要約）、vision は画面共有・カメラの 1 枚を読む
 */
export type LiveKitModelUse = "live" | "backend" | "vision";

/**
 * 選ぶ単位。"anthropic:default" は全体の既定、"anthropic:agent:<名前>" はエージェントごとの上書き、
 * "openai:image" はアイキャッチ画像（builtin article-cover）、"gemini:music" はキャンペーンの動画の BGM（builtin campaign-video-render。
 * Gemini API の Lyria。2026-12-27）、"livekit:<用途>" は音声 BI のエージェントのモデル。
 */
export type ModelSettingScope =
  | "anthropic:default"
  | `anthropic:agent:${string}`
  | "openai:image"
  | "gemini:music"
  | `livekit:${LiveKitModelUse}`;

/** 変える対象（API の入力）。agent が null なら Anthropic の全体の既定 */
export type ModelSettingTarget =
  | { provider: "anthropic"; agent: string | null }
  | { provider: "openai"; use: "image" }
  | { provider: "gemini"; use: "music" }
  | { provider: "livekit"; use: LiveKitModelUse };

/**
 * 次の音声 BI のセッションでエージェントに渡すモデル（画面で選んだ用途だけ）。トークンの dispatch の metadata に入れ、
 * エージェントはそのセッションだけ設定を差し替える。入っていない用途は、エージェントの設定（環境変数・既定）のまま
 */
export type LiveKitModelSelection = Partial<Record<LiveKitModelUse, string>>;

/** 音声 BI のチャット欄の添付を送り始める（2026-12-10）。room は app/api/livekit/token が作った voice-<uuid> */
export interface VoiceAttachmentUploadRequest {
  room: string;
  /** ファイル名（拡張子で種類を決める。キーには入れない） */
  name: string;
  /** バイト数（5 GiB まで） */
  size: number;
}

/** 送り方。64 MiB までは 1 回の PUT、超えたらマルチパート（partSize ごとに partUrls の順に PUT し、応答の ETag を集める） */
export type VoiceAttachmentUpload =
  | { mode: "single"; key: string; url: string }
  | { mode: "multipart"; key: string; uploadId: string; partSize: number; partUrls: string[] };

export interface VoiceAttachmentCompleteRequest {
  key: string;
  /** マルチパートの ID（1 回の PUT なら null） */
  uploadId: string | null;
  parts: { partNumber: number; etag: string }[];
}

/** 置き終えた添付。downloadUrl はエージェントが読む GET の署名付き URL（expiresAt まで） */
export interface VoiceAttachmentReady {
  key: string;
  size: number;
  downloadUrl: string;
  expiresAt: string;
}

/** 選べるモデルの一覧（各社の API から読む。ok=false のときは reason に理由〈キーの値やエラーの本文は含めない〉） */
export interface AvailableModels {
  ok: boolean;
  reason: string | null;
  models: { id: string; displayName: string; createdAt: string | null }[];
}

/** 画面で選んだ値（誰が・いつ） */
export interface ModelChoice {
  model: string;
  actor: string;
  updatedAt: string;
}

export interface ModelSettingChange {
  scope: ModelSettingScope;
  /** null は選択を外した（定義・環境変数の値に戻した） */
  model: string | null;
  previous: string | null;
  actor: string;
  at: string;
}

export interface ModelSettingsView {
  anthropic: {
    /** ANTHROPIC_API_KEY があるか */
    configured: boolean;
    available: AvailableModels;
    /** 一覧の id のほかに選べる、Agent SDK のエイリアス（SDK の版が決める最新のモデルを指す） */
    aliases: string[];
    default: ModelChoice | null;
    /**
     * エージェントごと（名前の順）。effective は次の実行で使うモデル。source はその出所:
     * agent（エージェントごとの選択）→ default（全体の既定）→ definition（定義の model）→ sdk（どれも無い。SDK の既定）
     */
    agents: {
      agent: string;
      definitionModel: string | null;
      override: ModelChoice | null;
      effective: string | null;
      source: "agent" | "default" | "definition" | "sdk";
    }[];
  };
  openai: {
    /** OPENAI_API_KEY があるか（無ければアイキャッチ画像は skipped） */
    configured: boolean;
    available: AvailableModels;
    image: {
      override: ModelChoice | null;
      /** 画面で選んでいないときの値（環境変数 CONTROL_OPENAI_IMAGE_MODEL、無ければ既定）。キーが無ければ null */
      fallback: string | null;
      effective: string | null;
      source: "screen" | "fallback";
    };
  };
  /** キャンペーンの動画の BGM（Gemini API の Lyria。builtin campaign-video-render。2026-12-27） */
  gemini: {
    /** GEMINI_API_KEY があるか（無ければ BGM は作らず、BGM の要る一式は書き出しも見送る） */
    configured: boolean;
    /** Gemini API の models.list のうち、音楽のモデル（lyria-。リアルタイムの音楽のモデルは除く） */
    available: AvailableModels;
    music: {
      override: ModelChoice | null;
      /** 画面で選んでいないときの値（環境変数 CONTROL_MUSIC_MODEL、無ければ既定 lyria-4）。キーが無ければ null */
      fallback: string | null;
      effective: string | null;
      source: "screen" | "fallback";
    };
  };
  /**
   * 音声 BI のエージェント（2026-12-10）。モデルは OpenAI の一覧から選ぶ（監視アプリの OPENAI_API_KEY で一覧を読む。
   * エージェントは自分のキーで呼ぶ）。選んだ値は次に「開始」したセッションから効く（エージェントの再起動は要らない）
   */
  livekit: {
    /** 一覧を読む OPENAI_API_KEY が監視アプリにあるか */
    configured: boolean;
    /** live は GPT-Live の声のモデル、text は Responses・画像の読み取りに使える文章のモデル */
    available: { live: AvailableModels; text: AvailableModels };
    uses: {
      use: LiveKitModelUse;
      override: ModelChoice | null;
      /** 画面で選んでいないときにエージェントが使う値の出どころ（環境変数の名前と、それも無いときの既定） */
      agentEnv: string;
      agentDefault: string;
      /** 画面で選んだ値（選んでいなければ null。エージェントの環境変数・既定を使う） */
      effective: string | null;
      source: "screen" | "agent";
    }[];
  };
  /** 変更の履歴（新しい順。最大 50 件） */
  history: ModelSettingChange[];
}

export interface ControlPlane {
  /** スケジューラとハートビートを開始する（CONTROL_SCHEDULER_ENABLED=false ならハートビートと写しの再送だけ）。冪等。 */
  start(): Promise<void>;
  /** 実行中のエージェントを打ち切り、未送の写しを残して止める。冪等。 */
  stop(): Promise<void>;
  /** 手動で 1 回起動する。完了を待たずに返す。 */
  runNow(request: ManualRunRequest): Promise<ManualRunAccepted>;
  listRuns(query?: ListRunsQuery): Promise<RunRecord[]>;
  getRun(runId: Ulid): Promise<RunRecord | null>;
  listJobs(): Promise<JobStatus[]>;
  /**
   * 実行記録（E-15）の変化を受け取る（2026-12-29）。このプロセスが書いた分だけ（E-15 に書くのは監視アプリだけ）。
   * 返り値を呼ぶと受け取りをやめる。listener の例外は実行に影響しない
   */
  subscribeRuns(listener: (event: RunEvent) => void): () => void;
  /** 実行ごとの観測。入力の順。ULID でない id・E-15 に無い run は含めない。先頭の 200 件まで。 */
  listRunObservations(runIds: Ulid[]): Promise<RunObservations[]>;
  /** Agent の定義の一覧（承認済み main）。 */
  listAgents(): Promise<AgentListing>;
  /** Agent 1 件。名前が不正・定義が無い・読めないときは null。 */
  getAgent(name: string): Promise<AgentInfo | null>;
  listMiswriteCandidates(): Promise<MiswriteCandidate[]>;
  /** 設定の状況（直近の確認結果）。無効のときは enabled=false で steps は空。 */
  getSetupStatus(): Promise<SetupStatusView>;
  /** 設定の状況の確認を今すぐ始める。完了を待たずに返す。確認中なら accepted=false。 */
  refreshSetupStatus(): Promise<{ accepted: boolean }>;
  /** カタログの docs に現れる手順書の 1 節。許可されないファイル・見つからない見出しは null。 */
  readSetupDoc(file: string, heading: string): Promise<SetupDocSection | null>;
  /** 改善ループの 1 周分。cycleId を省くと今日の周（C-YYYY-MM-DD 以外は ControlPlaneInputError）。 */
  getCycle(cycleId?: CycleId): Promise<CycleView>;
  /** 周の一覧（新しい周から）。 */
  listCycles(): Promise<CycleRow[]>;
  /**
   * 項目の OK。awaiting_review の項目だけ。checked は種類の確認項目の id の集合と過不足なく一致させる
   * （違えば ControlPlaneInputError）。proposal の項目・配信できない deploy の項目は受け付けない。actor は承認した人（メール）。
   * expectedUpdatedAt は画面で見た項目の updatedAt。確認の後に項目の中身が差し替えられていれば ControlPlaneInputError
   */
  approveCycleItem(itemId: Ulid, checked: string[], actor: string, expectedUpdatedAt: string): Promise<CycleView>;
  /** 差し戻し。理由は 1〜500 文字（PII 検査を通して保存）。awaiting_review・approved・failed_check の項目だけ */
  rejectCycleItem(itemId: Ulid, reason: string, actor: string): Promise<CycleView>;
  /** 「実行した」。approved・failed_check の項目を executed にし、確かめを非同期で始める（完了は待たない） */
  markCycleItemExecuted(itemId: Ulid, actor: string): Promise<{ accepted: boolean }>;
  /** 今日の周を手動で開く（既に開いていれば何もしない）。 */
  startCycle(actor: string): Promise<CycleView>;
  /**
   * 段階（①〜⑦）のジョブを今すぐ実行する（2026-11-12）。段階のジョブを決めた順に 1 本ずつ手動で起動し、前が終わってから次を起動する。
   * 完了は待たない。実行中の段階・ジョブの無い段階は accepted=false と理由。段階名が不正なら ControlPlaneInputError
   */
  runCycleStage(stage: CycleStage, actor: string): Promise<{ accepted: boolean; reason: string | null }>;
  /** 実行モデルの選択と、選べる一覧（各社の API から読む。10 分覚える）。 */
  getModelSettings(): Promise<ModelSettingsView>;
  /**
   * 実行モデルを選ぶ（model が null なら選択を外す）。次の実行から効く。model は各社の API の一覧にあるもの
   * （Anthropic はエイリアスも可）だけ。一覧を読めないとき・一覧に無いとき・エージェント名が不正・定義が無いときは ControlPlaneInputError。
   * actor は選んだ人（メール）。変更は履歴に残る
   */
  setModelSetting(target: ModelSettingTarget, model: string | null, actor: string): Promise<ModelSettingsView>;
  /** 次の音声 BI のセッションに渡すモデル（画面で選んだ用途だけ。外へは出ない。トークンの発行のたびに読む） */
  getLiveKitModelSelection(): Promise<LiveKitModelSelection>;
  /**
   * 音声 BI の添付を送り始める（署名付き URL を返す。2026-12-10）。置き場（VOICE_ATTACHMENT_BUCKET）が無いとき・
   * 種類や大きさが受け付けられないときは ControlPlaneInputError。ブラウザは返った URL に直接 PUT する
   */
  createVoiceAttachmentUpload(request: VoiceAttachmentUploadRequest): Promise<VoiceAttachmentUpload>;
  /** 送り終えた添付を確かめ、エージェントが読む GET の署名付き URL を返す */
  completeVoiceAttachmentUpload(request: VoiceAttachmentCompleteRequest): Promise<VoiceAttachmentReady>;
  /** 送るのをやめる（マルチパートの途中の部品を消す） */
  abortVoiceAttachmentUpload(key: string, uploadId: string | null): Promise<void>;
}

/**
 * 設定は control-plane が環境変数から zod で検証して作る（loadControlPlaneConfig）。
 * next-js は環境変数を直接読まず、この関数に任せる。
 */
export type CreateControlPlane = (options?: { env?: NodeJS.ProcessEnv }) => ControlPlane;
