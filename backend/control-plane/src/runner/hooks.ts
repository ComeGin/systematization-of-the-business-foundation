// Agent SDK の PreToolUse フック。
// settingSources: [] にすると ~/.claude のフックも読まれなくなるため、拒否のルールをここで入れ直す（ADR-18）。
// 方針は 2 段:
//   1. ファイルツール（Read / Write / Edit / Glob / Grep ほか）を CONTROL_WORKTREE の realpath の内側に閉じ込める。
//   2. そのうえで、内側にあっても秘匿ファイルと .git を拒否する。
//   3. 書き込み系ツールは、さらに「実行される・実行条件を決める」場所（package.json・*rc.js・*.config.*・dev/*.sh・
//      Dockerfile・compose・node_modules・.claude・ops・cloud など）も拒否する（constants/write-denylist.ts）。
//   4. エージェント固有の守り（inspectAgentSpecific。改善の周の distributable-builder・campaign-planner・content-planner・content-writer・design-implementer）。
//      定義の tools の許可リストに加えた 2 重目で、公開・送信の手段を入力の中身まで見て塞ぐ。
// 限界（README にも書く）: Grep が作業ツリーの中を再帰的に読むとき、秘匿ファイルを避けるのは ripgrep が
// .gitignore を尊重することに頼る。直接のパス指定はここで必ず拒否する。
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import type { HookCallback, HookJSONOutput, PreToolUseHookInput } from "@anthropic-ai/claude-agent-sdk";
import { CAMPAIGN_ASSETS_DIR } from "../constants/paths.js";
import {
  WRITE_DENY_BASENAMES,
  WRITE_DENY_PATTERNS,
  WRITE_DENY_PREFIXES,
  WRITE_DENY_SCRIPT_DIR,
  WRITE_DENY_SEGMENTS,
  WRITE_TOOLS,
} from "../constants/write-denylist.js";
import { RESUBSCRIBE_URL_TOKEN, UNSUBSCRIBE_TEXT_TOKEN, checkEmailContent } from "./email-guard.js";

export interface GuardPaths {
  worktree: string;
  dataDir: string;
  mainCheckout: string;
  /** 実ホーム（~/.aws と ~/.config/comegin を守る） */
  realHome: string;
  /** SDK の子プロセスに渡す HOME。分けていれば null でない */
  agentHome: string | null;
  /** 実行中のエージェント定義の name。エージェント固有の守り（inspectAgentSpecific）に使う。エージェント以外の呼び出しは null */
  agentName: string | null;
  /**
   * キャンペーンの送信先に許す、お知らせ希望のセグメント（email-optin）の ID（config.campaignSend.segmentId。設計書 6.2 の 6 番）。
   * campaign-planner がキャンペーンを作るとき、lists がこの 1 つだけかを見る。設定に無ければ null で、キャンペーンを作らせない
   */
  campaignSegmentId: number | null;
  /** 公開サイトのベース URL（config.siteUrl）。campaign-planner のメールに書ける URL を、この下の記事だけにする。設定に無ければ null で、メールを作らせない */
  siteUrl: string | null;
  /**
   * distributable-builder の実行の対象（engine.ts が起動の直前に決める）。省略（対象の E-13 が無い起動）なら記事の作成・更新とファイルの書き込みを拒む。
   * - proposalId: この起動の E-13。ファイルを書けるのは `campaign-assets/<proposalId>/` の下だけ（前の版の原稿は読むだけ）
   * - resume: 「続きから」。作業場に `campaign-assets/<proposal_id>/manifest.yaml` があった（記事と原稿は作り済み）。作成・更新・書き込みをすべて拒む
   * - revisionDocumentId: 改訂する記事の documentId（この記事の更新だけを許す）。新規なら null（作成だけを許す）
   * - planId: 新規の記事を結ぶ、承認済みの企画（E-03）の documentId。その article の関連だけを更新できる。改訂は null（企画を更新できない）
   * - themeSlug: この E-13 のテーマの slug。新規の記事の slug はこれだけを許す（解説記事の URL を /blog/<テーマ>/ にする）。省略すると slug を見ない
   */
  distributable?: { proposalId: string; resume: boolean; revisionDocumentId: string | null; themeSlug?: string; planId?: string | null };
  /**
   * content-writer の支える記事の実行（engine.ts が起動の直前に決める）。slug は作ってよい記事の slug。
   * あるときは、この slug の下書きの作成だけを許す（更新は拒む）。
   * planId は記事を結ぶ企画（E-03）の documentId で、その article の関連だけを更新できる。null なら企画の更新をすべて拒む
   * （Web のページの中の指示に従っても、人の承認欄 plan_state やほかの企画を書き換えられないようにする）。
   * 省略（企画の経路・記事の書き直し・手動の起動）なら、記事の下書きの作成と更新・企画の article の更新だけを許す。プロンプトの中の行では決めない
   */
  supportArticle?: { slug: string; planId: string | null };
  /**
   * content-planner のテーマの企画の実行（engine.ts が起動の直前に決める）。queries は、Keyword（E-01）を作ってよい語句。
   * 省略（採用済みの語から選ぶ経路・手動の起動）なら Keyword を作らせない
   */
  themePlans?: { queries: string[] };
}

const ENV_FILE = /^\.env(\..+)?$/;
const ENV_FILE_TEMPLATE = /\.(example|sample|template)$/;
const SHELL_TOOLS = new Set(["Bash", "PowerShell", "BashOutput", "KillShell"]);

/** 存在しないパス（これから作るファイル）も判定できるよう、存在する最も近い祖先を realpath にして残りをつなぐ。 */
function resolveReal(path: string): string {
  const lexical = resolve(path);
  let existing = lexical;
  const rest: string[] = [];
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) break;
    rest.unshift(basename(existing));
    existing = parent;
  }
  let real: string;
  try {
    real = realpathSync(existing);
  } catch {
    real = existing;
  }
  return join(real, ...rest);
}

/** 行き先の無いシンボリックリンクを通るパスを拒む理由（モデルに返す） */
const UNRESOLVED_LINK_REASON = "this path goes through a symbolic link that cannot be resolved";

/**
 * 途中か末尾に、行き先の無い（実体へたどれない）シンボリックリンクがあるか。
 * resolveReal はそのリンクを「まだ無いファイル」とみなすため、行き先が作業ツリーの外でも内側に見える。
 * 行き先は後から作られうるので拒む。確かめられない（権限が無いなど）ときも、あるとみなす
 */
function hasUnresolvedLink(path: string): boolean {
  let current = resolve(path);
  while (!existsSync(current)) {
    try {
      if (lstatSync(current).isSymbolicLink()) return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") return true;
    }
    const parent = dirname(current);
    if (parent === current) return false;
    current = parent;
  }
  return false;
}

function within(parent: string, child: string): boolean {
  return child === parent || child.startsWith(parent + sep);
}

function protectedByName(path: string): string | null {
  const segments = path.split(sep).filter(Boolean);
  const name = segments.at(-1) ?? "";
  if (ENV_FILE.test(name) && !ENV_FILE_TEMPLATE.test(name)) return "environment files are not accessible";
  if (name === "samconfig.toml") return "samconfig.toml is not accessible";
  if (segments.includes("secrets")) return "secrets/ is not accessible";
  if (segments.includes(".git")) return ".git is not accessible";
  return null;
}

/** 拒否するなら理由（モデルに返す英語の短文）、許すなら null。 */
export function checkPathAccess(rawPath: string, paths: GuardPaths): string | null {
  const base = resolveReal(paths.worktree);
  const absolute = isAbsolute(rawPath) ? rawPath : join(paths.worktree, rawPath);
  const lexicalReason = protectedByName(resolve(absolute));
  if (lexicalReason) return lexicalReason;
  if (hasUnresolvedLink(absolute)) return UNRESOLVED_LINK_REASON;

  const real = resolveReal(absolute);
  const realReason = protectedByName(real);
  if (realReason) return realReason;

  const forbidden = [
    resolveReal(paths.dataDir),
    resolveReal(paths.mainCheckout),
    resolveReal(join(paths.realHome, ".aws")),
    resolveReal(join(paths.realHome, ".config", "comegin")),
    ...(paths.agentHome ? [resolveReal(paths.agentHome)] : []),
  ];
  if (forbidden.some((dir) => within(dir, real))) return "this location is not accessible";
  if (!within(base, real)) return "file access is limited to the working tree";
  return null;
}

/** パターン（glob）に `..` や絶対パスで作業ツリーの外を指す書き方が無いか。 */
function checkPattern(pattern: string, paths: GuardPaths): string | null {
  if (pattern.split(/[\\/]/).includes("..")) return "patterns must not contain '..'";
  if (isAbsolute(pattern)) {
    const staticPrefix = pattern.split(/[*?[{]/)[0] ?? "";
    return checkPathAccess(staticPrefix.endsWith(sep) ? staticPrefix : dirname(staticPrefix), paths);
  }
  return null;
}

/** 書き込み系ツールだけの追加の拒否。理由（モデルに返す英語の短文）か null。 */
export function checkWriteAccess(rawPath: string, paths: GuardPaths): string | null {
  const base = resolveReal(paths.worktree);
  const real = resolveReal(isAbsolute(rawPath) ? rawPath : join(paths.worktree, rawPath));
  if (!within(base, real)) return null; // 外は checkPathAccess が拒否する
  const relative = real.slice(base.length + 1);
  const segments = relative.split(sep).filter(Boolean);
  const name = segments.at(-1) ?? "";
  if (WRITE_DENY_PREFIXES.some((prefix) => relative === prefix || relative.startsWith(`${prefix}${sep}`))) {
    return "this directory is managed by humans and cannot be written by agents";
  }
  if (segments.some((segment) => WRITE_DENY_SEGMENTS.includes(segment))) return "dependencies cannot be written";
  if (WRITE_DENY_BASENAMES.has(name)) return "package and build configuration cannot be written";
  const matched = WRITE_DENY_PATTERNS.find(({ pattern }) => pattern.test(name));
  if (matched) return `${matched.reason} cannot be written`;
  if (name.endsWith(".sh") && segments.slice(0, -1).includes(WRITE_DENY_SCRIPT_DIR)) return "scripts cannot be written";
  return null;
}

const PATH_KEYS = ["file_path", "notebook_path", "path"] as const;

// --- エージェント固有の守り（改善の周。spec 5.8・5.11 の 3） ---

/** campaign-planner が作ってよい Mautic のリソース（作成だけ。セグメントは作らない＝既存のものを指すだけ） */
const CAMPAIGN_PLANNER_MAUTIC_RESOURCES: ReadonlySet<string> = new Set(["emails", "campaigns"]);
/**
 * campaign-planner が組んでよいキャンペーンのイベントの型。
 * Mautic に「待つ」という独立したイベントの型は無い（待ちは各イベントの triggerMode: immediate / interval / date と
 * triggerInterval 等の欄で表す。backend/mautic-system の CampaignBundle・EmailBundle で確認）。
 * 「公開後すぐに送る」は triggerMode: immediate の `email.send` だけで足りるため、許す型はこれ 1 つだけにする。
 */
export const CAMPAIGN_EVENT_TYPES_ALLOWED: ReadonlySet<string> = new Set(["email.send"]);
/** campaign-planner がメールに渡してよい欄（bccAddress・headers など、送り先や中身を増やせる欄を渡せないようにする） */
const EMAIL_KEYS: ReadonlySet<string> = new Set(["name", "subject", "emailType", "template", "isPublished", "customHtml", "lists"]);
/** campaign-planner がキャンペーンに渡してよい欄。forms を渡すと、お知らせを希望していないフォームの送信者にも届く */
const CAMPAIGN_KEYS: ReadonlySet<string> = new Set(["name", "isPublished", "lists", "events", "canvasSettings"]);
/** campaign-planner が読んでよい Mautic のツールとリソース（Web を読む実行に、個人の情報を渡さない） */
const CAMPAIGN_PLANNER_MAUTIC_READ_TOOL = /^mcp__mautic(?:-[a-z0-9-]+)?__mautic_(?:list_records|get_record)$/;
const CAMPAIGN_PLANNER_MAUTIC_READS: ReadonlySet<string> = new Set(["emails", "campaigns", "segments"]);
/** Mautic の作成・更新・削除のツール（mautic / mautic-prod など、サーバー名によらず） */
const MAUTIC_RECORD_WRITE_TOOL = /^mcp__mautic(?:-[a-z0-9-]+)?__mautic_(create|update|delete)_record$/;
/** Strapi の公開・非公開化・削除・下書きの破棄（定義に無くても念のため） */
const STRAPI_HUMAN_ONLY_TOOL = /^mcp__strapi(?:-[a-z0-9-]+)?__(publish|unpublish|delete|discard)_/;

/** 提案の番号の形（書き込み先のディレクトリの名前になる） */
const PROPOSAL_ID = /^PRP-\d{4}-\d{4}$/;
/** 更新で変えてよくない記事の項目（distributable-builder の改訂と content-writer。URL・表紙・初回の公開日。指定そのものを拒む） */
const ARTICLE_KEYS_NOT_UPDATABLE = ["slug", "cover", "first_published_at"] as const;
/** distributable-builder が改訂で blocks に書いてよい部品（配布ファイル・動画は監視アプリの処理が結ぶ） */
const ARTICLE_BLOCKS_ALLOWED: ReadonlySet<string> = new Set(["shared.rich-text", "shared.quote"]);
/** Strapi の記事の作成・更新のツール（strapi / strapi-prod など、サーバー名によらず） */
const STRAPI_ARTICLE_WRITE_TOOL = /^mcp__strapi(?:-[a-z0-9-]+)?__(create|update)_article$/;
/** Strapi の企画（E-03）の更新のツール */
const STRAPI_CONTENT_PLAN_UPDATE_TOOL = /^mcp__strapi(?:-[a-z0-9-]+)?__update_content-plan$/;
/** Strapi の企画（E-03）の作成のツール */
const STRAPI_CONTENT_PLAN_CREATE_TOOL = /^mcp__strapi(?:-[a-z0-9-]+)?__create_content-plan$/;
/** Strapi の Keyword（E-01）の作成のツール */
const STRAPI_KEYWORD_CREATE_TOOL = /^mcp__strapi(?:-[a-z0-9-]+)?__create_keyword$/;
/** content-planner が Keyword に渡してよい項目 */
const KEYWORD_KEYS: ReadonlySet<string> = new Set(["phrase", "monthly_volume", "adoption_status", "intent_code", "audience"]);
/** content-planner が企画に渡してよい項目 */
const PLAN_DRAFT_KEYS: ReadonlySet<string> = new Set(["title_draft", "outline", "plan_state", "assignee_role", "keyword"]);
/** content-writer が企画の更新に入れてよい項目と、断る理由（checkPlanLinkOnly） */
const PLAN_LINK_KEYS: ReadonlySet<string> = new Set(["article", "title_draft", "plan_state"]);
const PLAN_LINK_REASON =
  "a content plan can only be linked to its article: send article (documentId) with the current title_draft and plan_state approved, and nothing else";
/** Strapi の読み取り（list_・get_）以外のツール */
const STRAPI_NON_READ_TOOL = /^mcp__strapi(?:-[a-z0-9-]+)?__(?!list_|get_)/;
/** campaign-planner のメールの template の値（Mautic の「Code Mode」） */
const EMAIL_TEMPLATE_CODE_MODE = "mautic_code_mode";
/** design-implementer の書き込み先 */
export const DESIGN_IMPLEMENTER_WRITE_ROOT = "frontend/verdant-virgo/src";

export function inspectToolCall(toolName: string, toolInput: unknown, paths: GuardPaths): string | null {
  if (SHELL_TOOLS.has(toolName)) return "shell tools are not available";
  if (toolName.startsWith("mcp__")) return null; // MCP は許可リストと上流側の ACCESS_LEVEL で守る
  const input = (toolInput ?? {}) as Record<string, unknown>;
  for (const key of PATH_KEYS) {
    const value = input[key];
    if (typeof value === "string" && value) {
      const reason = checkPathAccess(value, paths) ?? (WRITE_TOOLS.has(toolName) ? checkWriteAccess(value, paths) : null);
      if (reason) return reason;
    }
  }
  const pattern = toolName === "Glob" ? input.pattern : toolName === "Grep" ? input.glob : undefined;
  if (typeof pattern === "string" && pattern) return checkPattern(pattern, paths);
  return null;
}

/** 書き込み系のファイルツールが、作業ツリーの直下からの `root` の下だけを指すか。理由か null。 */
function checkWriteRoot(toolName: string, toolInput: unknown, root: string, paths: GuardPaths, subdir?: string): string | null {
  if (!WRITE_TOOLS.has(toolName)) return null;
  const input = (toolInput ?? {}) as Record<string, unknown>;
  // subdir はリンクをたどらずに root の実体の下に置く（subdir が別の場所へのシンボリックリンクなら、書き込み先が外になって拒む）
  const base = resolveReal(join(paths.worktree, root));
  const allowed = subdir ? join(base, subdir) : base;
  const shown = subdir ? `${root}/${subdir}` : root;
  for (const key of PATH_KEYS) {
    const value = input[key];
    if (typeof value !== "string" || !value) continue;
    const absolute = isAbsolute(value) ? value : join(paths.worktree, value);
    if (hasUnresolvedLink(absolute)) return UNRESOLVED_LINK_REASON;
    const real = resolveReal(absolute);
    if (!within(allowed, real)) return `file writes are limited to ${shown}/`;
  }
  return null;
}

/** mautic_create_record の data は、オブジェクトでも JSON 文字列でも渡りうる。どちらも見る。 */
function parseCreateData(data: unknown): Record<string, unknown> | null {
  let value = data;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** isPublished は「明示的な false」だけを許す（Mautic の既定が公開の場合に、省略で公開されるのを防ぐ）。 */
function isExplicitlyUnpublished(value: unknown): boolean {
  return value === false || value === 0 || value === "false" || value === "0";
}

/** キャンペーンのイベント（子の events を持つ入力も含めて）の型がすべて許可リストの中か。 */
function checkCampaignEvents(events: unknown): string | null {
  if (events === undefined) return null;
  if (!Array.isArray(events)) return "campaign events must be an array";
  for (const event of events) {
    if (event === null || typeof event !== "object") return "campaign events must be objects";
    const record = event as Record<string, unknown>;
    if (typeof record.type !== "string" || !CAMPAIGN_EVENT_TYPES_ALLOWED.has(record.type)) {
      return `campaign event types are limited to: ${[...CAMPAIGN_EVENT_TYPES_ALLOWED].join(", ")}`;
    }
    const nested = checkCampaignEvents(record.children);
    if (nested) return nested;
  }
  return null;
}

/** lists の要素の id が、送信先のセグメントの ID と同じ数か（文字列の数も許す。Mautic の API はどちらも受け取る） */
function isSegmentRef(entry: unknown, segmentId: number): boolean {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return false;
  const id = (entry as Record<string, unknown>).id;
  if (typeof id === "number") return id === segmentId;
  return typeof id === "string" && /^\d+$/.test(id) && Number(id) === segmentId;
}

/**
 * キャンペーンの送信先（lists）は、お知らせ希望のセグメント（email-optin）の 1 つだけ（設計書 6.2 の 6 番。作成の段階でも、ほかのセグメントを指すものを通さない）。
 * 監視アプリは OK の後にキャンペーンを公開して送るので、ここで送信先を絞る。セグメントの ID が設定に無ければ、キャンペーンを作らせない。
 * 理由はほかの拒否（英語の短文）と違い日本語の短文（メールの template の理由も同じ。tests/runner/hooks.test.ts がこの文で比べる）
 */
function checkCampaignLists(lists: unknown, segmentId: number | null): string | null {
  if (segmentId === null) return "送信先のセグメントの ID が設定に無い";
  if (!Array.isArray(lists) || lists.length !== 1 || !isSegmentRef(lists[0], segmentId)) return "キャンペーンの送信先は email-optin のセグメントだけ";
  return null;
}

/**
 * メールはキャンペーンから送るテンプレートのメール（emailType が template）で、送信先のセグメント（lists）を持たないものだけ（I5）。
 * emailType が list のメールは、公開するとセグメントへ一斉に送れる（キャンペーンの承認を経ない送信の経路になる）。
 * lists は省略か空の配列だけを許す。
 * template は mautic_code_mode だけ。空だと、配信停止の後の「再購読」の画面が HTTP 500 になる（Mautic の PublicController::resubscribeAction）。
 * 本文（customHtml）には配信停止の文言のトークン {unsubscribe_text} を必ず入れる（2026-11-25）。Mautic は本文にこのトークン（か {unsubscribe_url}）が
 * 無いと List-Unsubscribe の見出しも付けない（MailHelper::isUnsubscribeHeadersRequired）。文言は本番の Mautic の設定にあり、
 * 0〜8 時は Mautic が止まっていること・メールで配信停止を受け付けることを書いてある（cloud/README.md の 4.11）。
 * 配信を再開するリンク {resubscribe_url} も必ず入れる（2026-12-29。ADR-40。停止と再開の両方を、受け取ったメールからできるようにする）
 * 本文と件名の書き方・URL は checkEmailContent が見る（2026-12-29。Web を読めるようにした代わり）
 */
function checkTemplateEmail(data: Record<string, unknown>, siteUrl: string | null): string | null {
  if (data.emailType !== "template") return "Mautic emails must be created with emailType template";
  if (data.lists !== undefined && !(Array.isArray(data.lists) && data.lists.length === 0)) return "Mautic emails must not have lists";
  if (typeof data.customHtml !== "string" || !data.customHtml.includes(UNSUBSCRIBE_TEXT_TOKEN)) {
    return `Mautic emails must include the ${UNSUBSCRIBE_TEXT_TOKEN} token in customHtml`;
  }
  if (!data.customHtml.includes(`href="${RESUBSCRIBE_URL_TOKEN}"`)) {
    return `メールの本文（customHtml）に、配信を再開するリンク（<a href="${RESUBSCRIBE_URL_TOKEN}">）を入れる`;
  }
  if (data.template !== EMAIL_TEMPLATE_CODE_MODE) {
    return `メールの template は ${EMAIL_TEMPLATE_CODE_MODE} にする（空だと、配信停止の後の再購読の画面がエラーになる）`;
  }
  if (siteUrl === null) return "公開サイトの URL（SITE_URL）が設定に無い";
  if (typeof data.subject !== "string") return "subject must be a string";
  return checkEmailContent(data.customHtml, data.subject, siteUrl);
}

/** Strapi の記事の作成が公開を含んでいないか。publishedAt（null 以外）・status が published は、入力の最上位と data の中の両方を見る。 */
function checkStrapiDraftOnly(toolInput: unknown): string | null {
  const input = (toolInput ?? {}) as Record<string, unknown>;
  const candidates = [input, parseCreateData(input.data) ?? {}];
  for (const candidate of candidates) {
    if (candidate.publishedAt !== undefined && candidate.publishedAt !== null) return "Strapi articles must be created as drafts (publishedAt)";
    if (typeof candidate.status === "string" && candidate.status.toLowerCase() === "published") {
      return "Strapi articles must be created as drafts (status)";
    }
  }
  return null;
}

/** 改訂の blocks が、許す部品だけの配列か */
function checkArticleBlocks(blocks: unknown): string | null {
  const allowed =
    Array.isArray(blocks) &&
    blocks.every((block: unknown) => {
      if (block === null || typeof block !== "object" || Array.isArray(block)) return false;
      const component = (block as Record<string, unknown>).__component;
      return typeof component === "string" && ARTICLE_BLOCKS_ALLOWED.has(component);
    });
  return allowed ? null : `article blocks are limited to: ${[...ARTICLE_BLOCKS_ALLOWED].join(", ")}`;
}

/**
 * 改訂の更新に、題・説明文・本文が 3 つともそろっているか。足りない・空の項目があれば理由。
 * 送らなかった項目は下書きの値のまま残る。差し戻した前の改訂の題や説明文が、今回の本文と一緒に公開されるのを防ぐ
 */
function checkRevisionComplete(data: Record<string, unknown>): string | null {
  const missing = ["title", "description"].filter((key) => {
    const value = data[key];
    return typeof value !== "string" || value.trim() === "";
  });
  if (!Array.isArray(data.blocks) || data.blocks.length === 0) missing.push("blocks");
  if (missing.length === 0) return null;
  return `a revision must send title, description and blocks together (missing or empty: ${missing.join(", ")}): copy unchanged values from the published article, not from the draft`;
}

/** distributable-builder の記事の作成（新規だけ）と更新（改訂の対象の記事だけ）。どちらも下書きだけ */
function checkDistributableArticle(operation: string, toolInput: unknown, scope: NonNullable<GuardPaths["distributable"]>): string | null {
  const input = (toolInput ?? {}) as Record<string, unknown>;
  const data = parseCreateData(input.data);
  if (operation === "create") {
    if (scope.revisionDocumentId !== null) return "a revision run updates the existing article: creating articles is not allowed";
    if (!data) return "data must be a JSON object";
    if (scope.themeSlug !== undefined && data.slug !== scope.themeSlug) return `the article slug must be ${scope.themeSlug}`;
    return checkStrapiDraftOnly(toolInput);
  }
  if (scope.revisionDocumentId === null || input.documentId !== scope.revisionDocumentId) {
    return "only the article of the revision target can be updated";
  }
  if (!data) return "data must be a JSON object";
  const key = ARTICLE_KEYS_NOT_UPDATABLE.find((name) => Object.hasOwn(data, name));
  if (key) return `updating the article ${key} is not allowed`;
  if (Object.hasOwn(data, "blocks")) {
    const reason = checkArticleBlocks(data.blocks);
    if (reason) return reason;
  }
  return checkStrapiDraftOnly(toolInput) ?? checkRevisionComplete(data);
}

function inspectDistributableBuilder(toolName: string, toolInput: unknown, paths: GuardPaths): string | null {
  if (toolName.startsWith("mcp__mautic")) return "this agent does not use Mautic";
  if (STRAPI_HUMAN_ONLY_TOOL.test(toolName)) return "publishing or deleting Strapi content is not allowed";
  const operation = STRAPI_ARTICLE_WRITE_TOOL.exec(toolName)?.[1];
  // 企画は、渡した 1 件に記事を結ぶことだけ（「続きから」でも、結び忘れを直せるように許す）
  if (STRAPI_CONTENT_PLAN_UPDATE_TOOL.test(toolName)) return checkSupportPlanUpdate(toolInput, paths.distributable?.planId ?? null);
  if (!operation && STRAPI_NON_READ_TOOL.test(toolName)) return "this agent can only write its article draft and link it to its content plan";
  if (!operation && !WRITE_TOOLS.has(toolName)) return null;
  const scope = paths.distributable;
  if (!scope) return "no distributable proposal was selected for this run: writing is not allowed";
  // 番号は書き込み先のディレクトリの名前になる。空や「..」が来ると、許す範囲が campaign-assets/ の全体や外に広がる
  if (!PROPOSAL_ID.test(scope.proposalId)) return "the proposal id of this run is invalid: writing is not allowed";
  // 続きから: 記事と原稿は作り済み。2 本目の記事と上書きを、定義の分岐に頼らず止める
  if (scope.resume) {
    return operation
      ? "this run resumes an existing distributable (manifest.yaml exists): creating or updating articles is not allowed"
      : "this run resumes an existing distributable (manifest.yaml exists): file writes are not allowed";
  }
  if (operation) return checkDistributableArticle(operation, toolInput, scope);
  return checkWriteRoot(toolName, toolInput, CAMPAIGN_ASSETS_DIR, paths, scope.proposalId);
}

function inspectCampaignPlanner(toolName: string, toolInput: unknown, paths: GuardPaths): string | null {
  if (STRAPI_HUMAN_ONLY_TOOL.test(toolName)) return "publishing or deleting Strapi content is not allowed";
  // 記事と配布ファイルは distributable-builder が作る。メールのエージェントは記事もファイルも書かない（Web は読める。2026-12-29 のユーザーの決定）
  if (STRAPI_ARTICLE_WRITE_TOOL.test(toolName)) return "this agent does not create or update Strapi articles";
  if (WRITE_TOOLS.has(toolName)) return "this agent does not write files";
  if (MAUTIC_RECORD_WRITE_TOOL.test(toolName)) {
    if (!toolName.endsWith("_create_record")) return "only creating Mautic records is allowed";
    const input = (toolInput ?? {}) as Record<string, unknown>;
    const resource = input.resource;
    if (typeof resource !== "string" || !CAMPAIGN_PLANNER_MAUTIC_RESOURCES.has(resource)) {
      return "only emails and campaigns can be created in Mautic";
    }
    const data = parseCreateData(input.data);
    if (!data) return "data must be a JSON object";
    if (!isExplicitlyUnpublished(data.isPublished)) return "Mautic records must be created with isPublished false";
    const keys = resource === "campaigns" ? CAMPAIGN_KEYS : EMAIL_KEYS;
    const extra = Object.keys(data).find((key) => !keys.has(key));
    if (extra !== undefined) return `Mautic ${resource} must not set ${extra}`;
    if (resource === "campaigns") return checkCampaignLists(data.lists, paths.campaignSegmentId) ?? checkCampaignEvents(data.events);
    return checkTemplateEmail(data, paths.siteUrl);
  }
  if (toolName.startsWith("mcp__mautic")) {
    const resource = ((toolInput ?? {}) as Record<string, unknown>).resource;
    const readable = CAMPAIGN_PLANNER_MAUTIC_READ_TOOL.test(toolName) && typeof resource === "string" && CAMPAIGN_PLANNER_MAUTIC_READS.has(resource);
    return readable ? null : "this agent can only read emails, campaigns and segments in Mautic";
  }
  return null;
}

/** テーマの企画の実行での Keyword の作成: 監視アプリが渡した語句だけ（人が E-13 で承認した語なので adopted で作る） */
function checkThemeKeyword(toolInput: unknown, queries: readonly string[]): string | null {
  const data = parseCreateData(((toolInput ?? {}) as Record<string, unknown>).data);
  if (!data) return "data must be a JSON object";
  if (typeof data.phrase !== "string" || !queries.includes(data.phrase)) return `the keyword phrase must be one of: ${queries.join(" / ")}`;
  if (data.adoption_status !== "adopted") return "the keyword must be created with adoption_status adopted";
  const extra = Object.keys(data).find((key) => !KEYWORD_KEYS.has(key));
  return extra === undefined ? null : `the keyword must not set ${extra}`;
}

/**
 * content-planner の Strapi の書き込み: 新しい企画の起案（plan_state が drafted）と、テーマの企画の実行での Keyword の作成だけ。
 * Web を読むので、ページの中の指示で人の承認の欄（approved）が埋まらず、既存の企画（人が書き足した素材を含む）も書き換わらないようにする
 */
function inspectContentPlanner(toolName: string, toolInput: unknown, paths: GuardPaths): string | null {
  if (!STRAPI_NON_READ_TOOL.test(toolName)) return null;
  if (STRAPI_KEYWORD_CREATE_TOOL.test(toolName) && paths.themePlans) return checkThemeKeyword(toolInput, paths.themePlans.queries);
  const data = STRAPI_CONTENT_PLAN_CREATE_TOOL.test(toolName) ? parseCreateData(((toolInput ?? {}) as Record<string, unknown>).data) : null;
  const allowed = data !== null && data.plan_state === "drafted" && Object.keys(data).every((key) => PLAN_DRAFT_KEYS.has(key));
  return allowed ? null : "this agent can only create content plans with plan_state drafted";
}

/**
 * content-writer の企画の更新: 記事を結ぶことだけ。
 * Strapi の MCP は更新でも必須の title_draft・plan_state を求める（article だけでは拒まれる）ので、この 2 つも通す。
 * ただし article は必ず空でない値、plan_state は approved だけにする。記事の結ばれた企画は二度と執筆に選ばれないため、
 * 未承認の企画を approved にされても、そこから記事は作られない。結びつきを外す（null）と二重作成になるので拒む
 */
function checkPlanLinkOnly(toolInput: unknown): string | null {
  const data = parseCreateData(((toolInput ?? {}) as Record<string, unknown>).data) ?? {};
  const allowed =
    Object.keys(data).every((key) => PLAN_LINK_KEYS.has(key)) &&
    isDocumentRef(data.article) &&
    (data.plan_state === undefined || data.plan_state === "approved") &&
    (data.title_draft === undefined || isFilled(data.title_draft));
  return allowed ? null : PLAN_LINK_REASON;
}

const isFilled = (value: unknown): boolean => typeof value === "string" && value.trim() !== "";

/** 関連の値が、1 件の documentId を指すか（文字列か { documentId }） */
const isDocumentRef = (value: unknown): boolean =>
  isFilled(value) || (value !== null && typeof value === "object" && isFilled((value as Record<string, unknown>).documentId));

/** content-writer の記事の書き込み: 下書きだけ。表紙・初回の公開日は渡せず、更新では slug も変えられない（公開したときに URL と公開日が変わる） */
function checkWriterArticle(operation: string, toolInput: unknown): string | null {
  const data = parseCreateData(((toolInput ?? {}) as Record<string, unknown>).data);
  if (!data) return "data must be a JSON object";
  const key = ARTICLE_KEYS_NOT_UPDATABLE.find((name) => Object.hasOwn(data, name) && !(operation === "create" && name === "slug"));
  return key ? `setting the article ${key} is not allowed` : checkStrapiDraftOnly(toolInput);
}

/** 支える記事の実行での企画の更新: 渡した企画の article の関連だけ */
function checkSupportPlanUpdate(toolInput: unknown, planId: string | null): string | null {
  if (planId === null) return "this run has no content plan: updating content plans is not allowed";
  if (((toolInput ?? {}) as Record<string, unknown>).documentId !== planId) return `only the content plan ${planId} can be updated in this run`;
  return checkPlanLinkOnly(toolInput);
}

/**
 * 支える記事でない実行（企画の経路・記事の書き直し・手動の起動）の書き込み: 記事の下書きの作成と更新・企画に記事を結ぶことだけ。
 * この実行も Web を読むので、ページの中の指示が人の承認の欄（plan_state）や、ほかの種類のデータに届かないようにする。
 * どの記事・企画を触るかは起動のときに決まらない（エージェントが選ぶ）ため、ここでは絞れない
 */
function checkContentWriterWrite(toolName: string, toolInput: unknown): string | null {
  const operation = STRAPI_ARTICLE_WRITE_TOOL.exec(toolName)?.[1];
  if (operation) return checkWriterArticle(operation, toolInput);
  if (STRAPI_CONTENT_PLAN_UPDATE_TOOL.test(toolName)) return checkPlanLinkOnly(toolInput);
  return STRAPI_NON_READ_TOOL.test(toolName) ? "this agent can only write article drafts and link them to their content plan" : null;
}

function inspectContentWriter(toolName: string, toolInput: unknown, paths: GuardPaths): string | null {
  const support = paths.supportArticle;
  if (!support) return checkContentWriterWrite(toolName, toolInput);
  const operation = STRAPI_ARTICLE_WRITE_TOOL.exec(toolName)?.[1];
  if (!operation) {
    if (STRAPI_CONTENT_PLAN_UPDATE_TOOL.test(toolName)) return checkSupportPlanUpdate(toolInput, support.planId);
    return STRAPI_NON_READ_TOOL.test(toolName) ? "a support article run can only create its draft and link it to its content plan" : null;
  }
  if (operation === "update") return "a support article run only creates one draft: updating articles is not allowed";
  const data = parseCreateData(((toolInput ?? {}) as Record<string, unknown>).data);
  if (!data) return "data must be a JSON object";
  if (data.slug !== support.slug) return `the article slug must be ${support.slug}`;
  return checkWriterArticle(operation, toolInput);
}

/**
 * エージェント固有の追加の拒否。理由（モデルに返す短文。ほとんどは英語で、キャンペーンの送信先〈checkCampaignLists〉とメールの template の理由だけは日本語）か null。
 * inspectToolCall が通ったあとに呼ぶ。
 * - distributable-builder: Mautic は使えない。記事は新規の下書きの作成（slug はテーマの slug〈scope.themeSlug〉）か、改訂の対象の記事の本文の更新だけ（URL・表紙・初回の公開日は変えない。
 *   blocks は ARTICLE_BLOCKS_ALLOWED だけ）。ファイルの書き込みはその起動の campaign-assets/<proposal_id>/ の下だけ。企画は渡した planId の article の関連の更新だけ。「続きから」と対象の E-13 が無い実行では作成・更新・書き込みを拒む
 * - campaign-planner: Mautic は emails・campaigns の未公開の作成だけ（emails は emailType が template で lists が無く、本文に {unsubscribe_text} と {resubscribe_url} のリンクがあり、template が mautic_code_mode のもの、
 *   campaigns は lists が email-optin のセグメント〈paths.campaignSegmentId〉の 1 つだけで、イベントは CAMPAIGN_EVENT_TYPES_ALLOWED だけ）、
 *   更新・削除は不可。渡せる欄は EMAIL_KEYS・CAMPAIGN_KEYS だけ。メールの書き方と URL は email-guard.ts で絞る。読めるのは emails・campaigns・segments だけ。
 *   ファイルの書き込み・Strapi の記事の作成と更新・Strapi の公開・削除系は不可。WebSearch・WebFetch は使える（2026-12-29。ユーザーの決定）。
 * - content-planner: Strapi の書き込みは、plan_state が drafted の企画の作成（更新は不可）と、テーマの企画の実行（paths.themePlans）で渡した語句の Keyword の作成だけ。WebSearch・WebFetch は使える（同上）。
 * - content-writer: 支える記事の実行（paths.supportArticle）では、記事は渡した slug の下書きの作成だけで、更新は不可。企画は渡した planId の article の関連の更新だけで、
 *   Strapi のほかの書き込みは不可。ほかの実行（企画の経路・記事の書き直し）では、記事の下書きの作成と更新・企画の article の関連の更新だけで、
 *   Strapi のほかの書き込みは不可。WebSearch・WebFetch はどの実行でも使える（2026-12-29。ユーザーの決定）。
 * - design-implementer: ファイルの書き込みは frontend/verdant-virgo/src/ の下だけ。
 * - それ以外のエージェントは従来どおり（null）。
 */
export function inspectAgentSpecific(agentName: string | null, toolName: string, toolInput: unknown, paths: GuardPaths): string | null {
  if (agentName === "distributable-builder") return inspectDistributableBuilder(toolName, toolInput, paths);
  if (agentName === "campaign-planner") return inspectCampaignPlanner(toolName, toolInput, paths);
  if (agentName === "content-planner") return inspectContentPlanner(toolName, toolInput, paths);
  if (agentName === "content-writer") return inspectContentWriter(toolName, toolInput, paths);
  if (agentName === "design-implementer") return checkWriteRoot(toolName, toolInput, DESIGN_IMPLEMENTER_WRITE_ROOT, paths);
  return null;
}

export function createPreToolUseGuard(paths: GuardPaths, onDeny?: (toolName: string, reason: string) => void): HookCallback {
  return async (input): Promise<HookJSONOutput> => {
    const call = input as PreToolUseHookInput;
    const reason =
      inspectToolCall(call.tool_name, call.tool_input, paths) ??
      inspectAgentSpecific(paths.agentName, call.tool_name, call.tool_input, paths);
    if (reason === null) return {};
    onDeny?.(call.tool_name, reason);
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: `Denied by control-plane guard: ${reason}`,
      },
    };
  };
}
