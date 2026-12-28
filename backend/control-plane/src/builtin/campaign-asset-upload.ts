// 配布物のアップロード（builtin `campaign-asset-upload`。spec 5.8・5.8.1）。
//
// 作業ツリーの `campaign-assets/<proposal_id>/` に `distributable-builder`（ジョブ cycle-distributable）が書いた原稿
// （`manifest.yaml` ＋ `plugin/`・`summary.md`。旧い形の PRP-2026-0007 の原稿も扱う）を、
// 配布物（Plugin の zip・1 次資料のまとめの PDF）にまとめて本番の Strapi のメディアライブラリへ上げ、配布物の紹介記事の下書きに結ぶ。
//   - 対象は `manifest.yaml` があり、kv の `campaign-asset-upload:done:<proposal_id>` が無い proposal。全ファイルを上げて結べたら done を残す。
//     周の項目が差し戻しの proposal は外す（cycle/distributable.ts の rejectedBundles。項目が無いものは外さない）。
//   - zip にする前に、`plugin/plugin.json` を Agent Plugins 1.0.0 のスキーマ（承認済み main の写し。ADR-18。ネットワークから取らない）で検証する。
//     違反があれば、その proposal は 1 つもアップロードしない（失敗として項目の理由に出す）。
//   - PDF は playwright-core の Chromium（実ホームの ~/.cache/ms-playwright）で、summary.md を最小の HTML にして印刷する。
//     Chromium が無ければ PDF だけ見送る（zip は続ける。その proposal は done にせず、次回に PDF だけ再試行する）。
//   - 1 ファイル 20 MB を超えたらアップロードしない。
//   - アップロード済みのファイルは kv（`file:`・`attached:`）に覚え、やり直しても二重にアップロード・添付しない。
//   - 原稿は作業ツリーにあり、エージェントが書ける場所なので、manifest.yaml は zod で厳密に検証し、シンボリックリンクはたどらない。
//   - Strapi のトークン・ファイルのバイト列はログにも結果にも出さない。
//
// 改訂の引き継ぎ（`carry_over`。2026-12-28）: 公開済みの記事の改訂では、エージェントは下書きの本文のブロックだけを書くので、
// 前の版の配布ファイルは下書きから消える。残す種類（zip・pdf・video）を `carry_over` に書くと、公開版の該当するブロックを
// 下書きに写す（上げ直さない）。足す順は、引き継ぎ → 新しい配布ファイル → 動画。印は `attached:<pid>:carry:<種類>`。
// 公開版に無い種類があれば、その一式は失敗にする（done を残さず、次の起動でやり直す）。
//
// manifest v2（2026-12-25。取り決め 3 節。v1 はそのまま通る）:
//   - `cover`（任意）: cover.png（PNG・10 MB まで）を上げて記事の下書きの cover に結ぶ。alt はメディアの代替テキストにする。
//     article-cover は、cover.png が作業場にあって PNG のときだけこの記事の画像を作らない（判定は article-cover.ts の中。レビューの 10）。
//   - `video`（任意）: video.mp4（先頭の ftyp を確かめる・50 MB まで）と poster.jpg（JPEG・10 MB まで）を上げ、
//     記事の下書きの blocks の末尾に shared.video（file・poster・title・description・transcript〈transcript.md の中身〉・duration_seconds）を 1 つ足す。
//   - `files` は空でもよい（cover・video だけの一式）。ただし cover・video・files・carry_over のどれか 1 つは要る。
//   - 二重のアップロード・添付の防止は配布ファイルと同じ kv（`file:<pid>:<cover.png|video.mp4|poster.jpg>`・`attached:<pid>:<cover.png|video.mp4>`）。
//     E-15 の targetIds は `asset-media:<pid>:<cover|video|poster>:<fileId>`（配布ファイルの `asset:` と分ける。周の項目の配布ファイルの一覧に出さない）。
//   - Plugin: zip にする前に plugin/mcp.json があれば、Agent Plugins 1.0.0 の mcp.json のスキーマ（plugin.json と同じく main の写し）で検証し、
//     最上位は $schema と mcpServers だけ・各サーバは type stdio・command node・args が PLUGIN_MCP_ARGS（--disallow-code-generation-from-strings・
//     --permission・--allow-fs-read=<dist>・dist）と完全一致（env・cwd などは書けない。zip の mcp.json はこの固定の形から作る）・$schema の版が plugin.json の $schema の版と同じことを確かめる
//     （版が違うとクライアントが MCP を無効にする。2026-12-25）。そこから参照される dist/server.mjs などが通常のファイルとしてあることも確かめる。
//     plugin/ の JavaScript（.js・.mjs・.cjs。束ねた dist/server.mjs など）に外部への通信の痕跡（http・https・net・tls・dgram・dns・
//     child_process・ws・undici などの import・require、fetch・WebSocket・XMLHttpRequest・EventSource の使用）があれば zip にしない（取り決め 6 節）。
//   - zip に入れるファイルは許可リストだけ（最上位の plugin.json・mcp.json・LICENSE・README.md・THIRD_PARTY_LICENSES.md、skills/ の下の
//     .md・.txt・.json、dist/server.mjs、server/src/ の下の .ts。2026-12-25）。hooks/・scripts/・.claude/・.npmrc などは入れない。
//   - 動画の書き出し待ち・束ね待ちだけのときは success にしない（何も上げていなければ skipped、一部なら partial）。
//   - 束ね待ち（2026-12-25。リードの判断）: files に zip があり、plugin/server/src はあるが plugin/dist/server.mjs が無いときは、失敗にせず
//     zip だけを次回に回し、人が端末で実行するコマンド（main の ops/scripts/bundle-campaign-plugin.mjs）を summary に出す。
//     監視アプリは npm も esbuild も実行しない。
//   - 1 回だけ読む（2026-12-25。最終レビューの H3）: plugin/ は readPluginSnapshot でメモリに読み、検証・照合・zip を同じバイト列で行う。
//     plugin.json の欄と SKILL.md の frontmatter の欄は許可リストだけ（H4）。束ねの記録は server/src の各 .ts の sha256 とも照合する（H1）。
//   - 束ねの記録との照合（2026-12-25。MEDIUM 6 件目）: plugin/dist/server.mjs は、束ねのスクリプトが作業場の外
//     （<CONTROL_DATA_DIR>/plugin-bundles/<proposal_id>.json。エージェントは読み書きできない）に書いた sha256 と一致するものだけを zip にする。
//     記録が無い・読めない・一致しないときは束ね待ちと同じ扱い（「束ね直しが要る」とコマンドを出す）。zip に読み込んだ中身も同じ値と照合する。
import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, mkdtemp, open, readFile, readdir, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { zipSync } from "fflate";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { ErrorObject } from "ajv";
import { parse as parseYaml } from "yaml";
import * as z from "zod/v4";
import type { BuiltinHandler, RunResult } from "../context.js";
import type { FailureClass } from "../contract.js";
import {
  AGENT_PLUGINS_MCP_SCHEMA_FILE,
  AGENT_PLUGINS_SCHEMA_FILE,
  CAMPAIGN_ASSETS_DIR,
  PLAYWRIGHT_BROWSERS_SUBDIR,
  PLUGIN_BUNDLE_RECORDS_SUBDIR,
} from "../constants/paths.js";
import { rejectedBundles } from "../cycle/distributable.js";
import { IntegrationError } from "../integrations/http.js";
import { CARRY_KINDS, StrapiClient, StrapiRequestError } from "../integrations/strapi.js";
import { logLine } from "../log.js";

/** 1 ファイルの大きさの上限（公開サイトのビルドが取り込む上限と同じ。frontend/verdant-virgo の blog/lib/articles.ts） */
export const MAX_ASSET_BYTES = 20 * 1024 * 1024;
/** 動画（video.mp4）の上限（公開サイトのビルドが取り込む mp4 の上限と同じ。取り決め 3・5 節） */
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
/** アイキャッチ・ポスターの上限 */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** 書き起こし（transcript.md）の上限 */
const MAX_TRANSCRIPT_BYTES = 200 * 1024;
/** plugin/ の下のファイル数の上限（想定外に大きい・深いものを拒む） */
const MAX_PLUGIN_FILES = 2000;
const MAX_PLUGIN_DEPTH = 8;

export const DONE_KEY_PREFIX = "campaign-asset-upload:done:";
/** アップロード済みのファイルの印（値は Strapi のファイルの id）。`<pid>:<name>` */
export const FILE_KEY_PREFIX = "campaign-asset-upload:file:";
/** 記事に結べた印。`<pid>:<name>` */
export const ATTACHED_KEY_PREFIX = "campaign-asset-upload:attached:";

const PROPOSAL_DIR = /^PRP-\d{4}-\d{4}$/;
const MANIFEST_FILE = "manifest.yaml";
const PLUGIN_SOURCE = "plugin";
const SUMMARY_SOURCE = "summary.md";
/** zip の中のファイルの更新日時（再現できる zip にするため固定） */
const ZIP_MTIME = new Date("2026-01-01T00:00:00Z");

const PLUGIN_NAME = /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const CHROMIUM_DIR = /^chromium(?:_headless_shell)?-\d+$/;

/** 原稿の誤り（manifest・plugin・大きさ）。失敗の分類は invalid_response */
export class AssetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssetError";
  }
}

// ---------- manifest ----------

const FileName = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, "name は英数字・ピリオド・ハイフン・アンダースコアの 1〜64 文字にしてください")
  .refine((value) => !value.includes(".."), "name に .. を含めないでください");

const ManifestFileSchema = z
  .strictObject({
    name: FileName,
    description: z.string().min(1).max(500),
    format: z.enum(["zip", "pdf"]),
    source: z.string().min(1).max(100),
  })
  .superRefine((file, ctx) => {
    // source は決まった 2 つだけ。パスの組み立てに manifest の値を使わないので、.. や絶対パスはここで落ちる
    const expected = file.format === "zip" ? [PLUGIN_SOURCE, `${PLUGIN_SOURCE}/`] : [SUMMARY_SOURCE];
    if (!expected.includes(file.source)) {
      ctx.addIssue({
        code: "custom",
        path: ["source"],
        message: file.format === "zip" ? "zip の source は plugin/ だけ" : "pdf の source は summary.md だけ",
      });
    }
  });

/** アイキャッチ・動画の原稿の置き場（固定。パスの組み立てに manifest の値を使わない） */
export const COVER_SOURCE = "cover.png";
export const VIDEO_SOURCE = "video.mp4";
export const POSTER_SOURCE = "poster.jpg";
export const TRANSCRIPT_SOURCE = "transcript.md";

/** 一行の文字列（改行・制御文字を入れない。前後の空白は落とす） */
const oneLine = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), "改行・制御文字を含めないでください");

const ManifestCoverSchema = z.strictObject({
  source: z.literal(COVER_SOURCE, `cover の source は ${COVER_SOURCE} だけ`),
  alt: oneLine(1, 125),
});

const ManifestVideoSchema = z.strictObject({
  source: z.literal(VIDEO_SOURCE, `video の source は ${VIDEO_SOURCE} だけ`),
  poster: z.literal(POSTER_SOURCE, `video の poster は ${POSTER_SOURCE} だけ`),
  transcript: z.literal(TRANSCRIPT_SOURCE, `video の transcript は ${TRANSCRIPT_SOURCE} だけ`),
  title: oneLine(1, 100),
  description: oneLine(1, 200),
  duration_seconds: z.number().int().min(1).max(600),
});

const ManifestSchema = z
  .strictObject({
    proposal_id: z.string().regex(/^PRP-\d{4}-\d{4}$/),
    article_document_id: z.string().regex(/^[A-Za-z0-9]{1,64}$/, "article_document_id は英数字だけ"),
    // v2（2026-12-25）: cover・video だけの一式のために空を許す（下で、どれか 1 つは要るとする）
    files: z.array(ManifestFileSchema).max(10),
    cover: ManifestCoverSchema.optional(),
    video: ManifestVideoSchema.optional(),
    // 公開版の記事から下書きに引き継ぐ配布の種類（改訂だけ。2026-12-28）
    carry_over: z.array(z.enum(CARRY_KINDS)).default([]),
  })
  .superRefine((manifest, ctx) => {
    if (manifest.files.length === 0 && !manifest.cover && !manifest.video && manifest.carry_over.length === 0) {
      ctx.addIssue({ code: "custom", path: ["files"], message: "cover・video・files のどれか 1 つは要る（改訂の引き継ぎだけなら carry_over）" });
    }
    manifest.carry_over.forEach((kind, index) => {
      const issue = (message: string) => ctx.addIssue({ code: "custom", path: ["carry_over", index], message });
      if (manifest.carry_over.indexOf(kind) !== index) issue(`${kind} が重複している`);
      // 新しく上げるものと引き継ぐものの両方があると、記事に同じ種類が 2 つ並ぶ
      if (manifest.files.some((file) => file.format === kind)) issue(`${kind} は files と同時に書けない`);
      if (kind === "video" && manifest.video) issue("video は video と同時に書けない");
    });
    const seen = new Set<string>();
    manifest.files.forEach((file, index) => {
      const key = `${file.name}.${file.format}`;
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: ["files", index, "name"], message: `${key} が重複している` });
      seen.add(key);
    });
  });
export type Manifest = z.infer<typeof ManifestSchema>;

function zodMessage(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join(" / ");
}

/** 通常のファイルか（シンボリックリンクはたどらない）。無ければ null、通常のファイルでなければ "other" */
async function fileKind(path: string): Promise<"file" | "dir" | "symlink" | "other" | null> {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink()) return "symlink";
    if (info.isFile()) return "file";
    if (info.isDirectory()) return "dir";
    return "other";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** `<dir>/manifest.yaml` を読んで検証する。`dir` は `campaign-assets/<proposal_id>/`。違反は AssetError */
export async function readManifest(dir: string): Promise<Manifest> {
  // lstat の後に読むのではなく、O_NOFOLLOW で開いて fstat で確かめる（2026-12-25。最終レビューの M3）
  const raw = textOf(await readRegularFile(join(dir, MANIFEST_FILE), MANIFEST_FILE, 64 * 1024));
  let data: unknown;
  try {
    data = parseYaml(raw);
  } catch {
    throw new AssetError(`${MANIFEST_FILE} を YAML として読めない`);
  }
  const parsed = ManifestSchema.safeParse(data);
  if (!parsed.success) throw new AssetError(`${MANIFEST_FILE} の形が違う（${zodMessage(parsed.error)}）`);
  return parsed.data;
}

// ---------- plugin の検証 ----------

interface TreeEntry {
  /** dir からの相対パス（/ 区切り） */
  rel: string;
  abs: string;
  /** 列挙したときの lstat の dev・ino（開いた後の fstat と比べる。すり替えの検出。2026-12-25。最終レビューの M3） */
  dev: number;
  ino: number;
}

/** 公開してはいけない名前（ファイルでもディレクトリでも）。環境変数のファイル（.example・.sample・.template は除く）・.git・node_modules・secrets・samconfig.toml */
const ENV_TEMPLATE_SUFFIXES = new Set(["example", "sample", "template"]);
const FORBIDDEN_NAMES = new Set([".git", "node_modules", "secrets", "samconfig.toml"]);

export function isForbiddenPublishName(name: string): boolean {
  const lower = name.toLowerCase();
  if (FORBIDDEN_NAMES.has(lower)) return true;
  if (lower === ".env") return true;
  if (lower.startsWith(".env.")) return !ENV_TEMPLATE_SUFFIXES.has(lower.slice(".env.".length));
  return false;
}

/**
 * dir の下のファイルを列挙する。シンボリックリンク・通常のファイルとディレクトリ以外は problems に入れ、たどらない。
 * 公開してはいけない名前（isForbiddenPublishName）も problems に入れ、そのディレクトリの中には入らない。
 */
async function walkTree(dir: string, problems: string[]): Promise<TreeEntry[]> {
  const files: TreeEntry[] = [];
  const visit = async (abs: string, rel: string, depth: number): Promise<void> => {
    if (depth > MAX_PLUGIN_DEPTH) {
      problems.push(`${rel}: ディレクトリが深すぎる（${MAX_PLUGIN_DEPTH} 階層まで）`);
      return;
    }
    const entries = await readdir(abs, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const childRel = rel === "" ? entry.name : `${rel}/${entry.name}`;
      const childAbs = join(abs, entry.name);
      if (isForbiddenPublishName(entry.name)) problems.push(`公開してはいけないファイル: ${childRel}`);
      else if (entry.isSymbolicLink()) problems.push(`${childRel}: シンボリックリンクは入れられない`);
      else if (entry.isDirectory()) await visit(childAbs, childRel, depth + 1);
      else if (entry.isFile()) {
        const info = await lstat(childAbs);
        if (!info.isFile()) {
          problems.push(`${childRel}: 列挙の間に通常のファイルでなくなった`);
          continue;
        }
        files.push({ rel: childRel, abs: childAbs, dev: info.dev, ino: info.ino });
        if (files.length > MAX_PLUGIN_FILES) throw new AssetError(`ファイルが ${MAX_PLUGIN_FILES} 個を超えている`);
      } else problems.push(`${childRel}: 通常のファイルでもディレクトリでもない`);
    }
  };
  await visit(dir, "", 0);
  return files;
}

/**
 * plugin/ を 1 回だけ読んだもの（2026-12-25。最終レビューの H3）。検証・束ねの照合・zip は、すべてこの同じバイト列で行う
 * （検証の後に作業場の mcp.json を command: bash などに差し替えられても、zip には検証した中身しか入らない）。
 * files は許可リストの外のものも含む（違反は検証で出す）。problems は列挙のときの違反（シンボリックリンク・公開してはいけない名前など）
 */
export interface PluginSnapshot {
  files: ReadonlyMap<string, Uint8Array>;
  problems: readonly string[];
}

/**
 * plugin/ の通常のファイルを全部メモリに読む。各ファイルは O_NOFOLLOW で開き、開いた後の fstat が通常のファイルで、
 * 列挙のときの lstat と dev・ino が同じことを確かめる（すり替えの検出）。合計が maxBytes を超えるときは AssetError
 */
export async function readPluginSnapshot(dir: string, maxBytes: number = MAX_ASSET_BYTES): Promise<PluginSnapshot> {
  const rootKind = await fileKind(dir);
  if (rootKind !== "dir") return { files: new Map(), problems: [`plugin/ がディレクトリとして無い（${rootKind ?? "無い"}）`] };
  const problems: string[] = [];
  const tree = await walkTree(dir, problems);
  const files = new Map<string, Uint8Array>();
  let total = 0;
  for (const entry of tree) {
    const data = await readRegularFile(entry.abs, `plugin/${entry.rel}`, maxBytes, { allowEmpty: true, expect: { dev: entry.dev, ino: entry.ino } });
    total += data.length;
    if (total > maxBytes) throw new AssetError(`plugin/ の合計が上限（${Math.floor(maxBytes / 1024 / 1024)} MB）を超えている`);
    files.set(entry.rel, data);
  }
  return { files, problems };
}

const UTF8 = new TextDecoder("utf-8");
const textOf = (data: Uint8Array): string => UTF8.decode(data);

/** スナップショットの JSON のファイル。無ければ undefined、JSON でなければ null */
function snapshotJson(snapshot: PluginSnapshot, rel: string): unknown {
  const data = snapshot.files.get(rel);
  if (data === undefined) return undefined;
  try {
    return JSON.parse(textOf(data)) as unknown;
  } catch {
    return null;
  }
}

/** plugin/ の最上位に置けるファイル（ほかは skills/・dist/server.mjs・server/src/ の下だけ） */
const PLUGIN_TOP_FILES = new Set(["plugin.json", "mcp.json", "LICENSE", "README.md", "THIRD_PARTY_LICENSES.md"]);
/** skills/ の下に置ける拡張子 */
const SKILL_FILE_EXTENSIONS = new Set([".md", ".txt", ".json"]);

/**
 * zip に入れてよいファイルか（2026-12-25。レビューの指摘 2）。入れられなければ理由、よければ null。
 * 許可するのは、最上位の plugin.json・mcp.json・LICENSE・README.md・THIRD_PARTY_LICENSES.md、skills/ の下の .md・.txt・.json、
 * dist/server.mjs、server/src/ の下の .ts だけ。hooks/・scripts/・.claude/・.npmrc などは入れない（Plugin の読み込み時に
 * 実行される・設定として読まれるものを配らない）。. で始まる名前はどこでも拒む。
 */
export function pluginPathProblem(rel: string): string | null {
  const parts = rel.split("/");
  if (parts.some((part) => part.startsWith("."))) return `${rel}: . で始まる名前は入れられない`;
  if (parts.length === 1) return PLUGIN_TOP_FILES.has(rel) ? null : `${rel}: 最上位に置けるのは ${[...PLUGIN_TOP_FILES].join("・")} だけ`;
  const top = parts[0];
  const extension = (parts.at(-1) ?? "").match(/\.[^.]+$/)?.[0]?.toLowerCase() ?? "";
  if (top === "skills") {
    return parts.length >= 3 && SKILL_FILE_EXTENSIONS.has(extension) ? null : `${rel}: skills/ の下に置けるのは <Skill 名>/ の中の .md・.txt・.json だけ`;
  }
  if (top === "dist") return rel === PLUGIN_BUNDLE_FILE ? null : `${rel}: dist/ に置けるのは ${PLUGIN_BUNDLE_FILE} だけ`;
  if (top === "server") {
    return rel.startsWith(`${PLUGIN_SERVER_SOURCE_DIR}/`) && extension === ".ts" ? null : `${rel}: server/ に置けるのは ${PLUGIN_SERVER_SOURCE_DIR}/ の下の .ts だけ`;
  }
  return `${rel}: ${top}/ は入れられない（skills/・dist/・server/src/ だけ）`;
}

/** 木の中の、zip に入れてはいけないファイルの一覧（理由つき） */
export function pluginPathProblems(rels: readonly string[]): string[] {
  return rels.flatMap((rel) => {
    const problem = pluginPathProblem(rel);
    return problem === null ? [] : [problem];
  });
}

function frontmatterOf(text: string): Record<string, unknown> | null {
  const match = /^﻿?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) return null;
  try {
    const data = parseYaml(match[1] ?? "");
    return typeof data === "object" && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const nonEmptyString = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/** 束ねた JavaScript の上限（読んで検査する大きさ） */
const MAX_PLUGIN_SCRIPT_BYTES = 10 * 1024 * 1024;

/**
 * 外部への通信の痕跡（ops/scripts/bundle-campaign-plugin.mjs の NETWORK_PATTERNS と同じ。片方を変えたらもう片方も変える）。
 * 文字列の中の URL（SDK のエラー文・説明）は数えない。モジュールの読み込みと、通信の API の使用だけを見る。
 * 文字列を組み立てて呼ぶ（globalThis["fe" + "tch"] など）ものは見つけられない（書いた人の誤りではなく悪意への守りは、配る前の人の確認）。
 * 原稿（plugin/server/src）は束ねのスクリプトが TypeScript の構文木でも確かめるが、機械の検査には抜け道がありうるので、
 * zip を公開する前に人が plugin/server/src を読む（2026-12-25。ADR-37 の決定 8）
 */
export const PLUGIN_NETWORK_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /(?:\bfrom\s*|\bimport\s*\(\s*|\b(?:__)?require\s*\(\s*|\bimport\s+)["'`](?:node:)?(?:http|https|http2|net|tls|dgram|dns|dns\/promises|child_process|cluster|worker_threads|inspector|ws|undici|node-fetch|axios|got)["'`]/,
    "通信・子プロセスのモジュールの読み込み",
  ],
  [/\bfetch\s*\(/, "fetch の呼び出し"],
  [/\bnew\s+WebSocket\b|\bWebSocket\s*\(/, "WebSocket"],
  [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
  [/\bEventSource\b/, "EventSource"],
  [/\bnavigator\s*\.\s*sendBeacon\b/, "sendBeacon"],
  [/\bprocess\s*(?:\?\.|\.)\s*(?:binding|_linkedBinding|dlopen)\b/, "process.binding・_linkedBinding・dlopen"],
  // process.stdin・stdout・stderr は pipe の net.Socket なので connect で通信できる（Node 22 の --permission はネットワークを止めない。
  // 原稿には構文木の検査で stdin・stdout・stderr を使わせない。これは多層の守り。今の dist の .connect( は server.connect(transport) だけ。2026-12-25）
  [/\bprocess\s*(?:\?\.|\.)\s*(?:stdin|stdout|stderr)\s*(?:\?\.|\.)\s*connect\b/, "process の stdin・stdout・stderr の connect"],
  // 受け手を問わず、呼び出しに限らず参照も（process.on(...) の戻り値・リスナーの this からも届くため。binding は呼び出しと call・apply・bind だけ。
  // MCP SDK 2.6.0・zod 4.6.7 の出力に当たらないことを確かめた。2026-12-25）
  [/(?:\?\.|\.)\s*(?:_linkedBinding|dlopen)\b|(?:\?\.|\.)\s*binding\s*(?:\?\.\s*)?(?:\(|\.\s*(?:call|apply|bind)\b)/, "binding・_linkedBinding・dlopen"],
  [/\bgetBuiltinModule\b/, "process.getBuiltinModule"],
  // 実行時の CommonJS の require（2026-12-25）。束ねのスクリプトは --banner で require を差し込まなくなったので、
  // createRequire の banner 付きの古い dist や、esbuild の __require の shim を含む dist を zip の前に止める
  [/createRequire|\b__require\b|Dynamic require of/, "実行時の require（createRequire・__require）"],
];

/** テキストの中の通信の痕跡の種類（無ければ空） */
export function networkTracesIn(text: string): string[] {
  return PLUGIN_NETWORK_PATTERNS.filter(([pattern]) => pattern.test(text)).map(([, label]) => label);
}

/** plugin/ の JavaScript に外部への通信の痕跡が無いか（スナップショットのバイト列で）。違反の一覧を返す（空なら通過） */
function checkPluginNetworkTraces(snapshot: PluginSnapshot): string[] {
  const problems: string[] = [];
  for (const [rel, data] of snapshot.files) {
    if (!/\.(?:m?js|cjs)$/i.test(rel)) continue;
    if (data.length > MAX_PLUGIN_SCRIPT_BYTES) {
      problems.push(`${rel}: ${MAX_PLUGIN_SCRIPT_BYTES / 1024 / 1024} MB を超えていて確かめられない`);
      continue;
    }
    const found = networkTracesIn(textOf(data));
    if (found.length > 0) problems.push(`${rel}: 外部への通信の痕跡がある（${found.join("・")}）`);
  }
  return problems;
}

/** Plugin の MCP サーバの原稿と束ねた結果の場所（取り決め 2 節。束ねは人が ops/scripts/bundle-campaign-plugin.mjs で行う） */
export const PLUGIN_SERVER_SOURCE_DIR = "server/src";
export const PLUGIN_BUNDLE_FILE = "dist/server.mjs";
/** 束ねのスクリプト（承認済み main のチェックアウトから動かす） */
export const PLUGIN_BUNDLE_SCRIPT = "ops/scripts/bundle-campaign-plugin.mjs";

/** スナップショットの server/src の下のファイル（plugin/ からの相対パス） */
const sourceFilesOf = (snapshot: PluginSnapshot): string[] =>
  [...snapshot.files.keys()].filter((rel) => rel.startsWith(`${PLUGIN_SERVER_SOURCE_DIR}/`)).sort();

/** 束ね待ちか（plugin/server/src の下にファイルがあるが plugin/dist/server.mjs が無い） */
export function pluginBundleWaiting(snapshot: PluginSnapshot): boolean {
  return sourceFilesOf(snapshot).length > 0 && !snapshot.files.has(PLUGIN_BUNDLE_FILE);
}

/** コマンドに埋め込んでよいパス（シェルの特殊文字を含まない。cycle/commands.ts と同じ） */
const SAFE_COMMAND_PATH = /^\/[A-Za-z0-9._\-/@+~]+$/;

const sha256Hex = (data: Uint8Array): string => createHash("sha256").update(data).digest("hex");

/** 束ねの記録（ops/scripts/bundle-campaign-plugin.mjs が <データディレクトリ>/plugin-bundles/<proposal_id>.json に書く） */
const SHA256_HEX = /^[0-9a-f]{64}$/;
const pluginBundleRecordSchema = z.object({
  proposal_id: z.string(),
  sha256: z.string().regex(SHA256_HEX),
  // 束ねた原稿（plugin/ からの相対パス → sha256。2026-12-25。最終レビューの H1）。無い記録（古い版のスクリプト）は束ね直す
  sources: z.record(z.string().regex(/^server\/src\/[^\s]+\.ts$/), z.string().regex(SHA256_HEX)),
});

/** 束ねの記録と照合できた中身（zip でもう一度同じ値と比べる） */
export interface PluginBundleOk {
  kind: "ok";
  sha256: string;
  sources: Readonly<Record<string, string>>;
}

/** 束ねの記録との照合の結果。none は dist/server.mjs も server/src も無い（MCP サーバの無い Plugin）、stale は束ね直しが要る */
export type PluginBundleCheck = { kind: "none" } | PluginBundleOk | { kind: "stale"; reason: string };

/** server/src の .ts の集合とハッシュが、記録と完全に一致しないときの理由（一致すれば null） */
function sourceMismatch(snapshot: PluginSnapshot, sources: Readonly<Record<string, string>>): string | null {
  const actual = sourceFilesOf(snapshot);
  const recorded = Object.keys(sources).sort();
  const added = actual.filter((rel) => !(rel in sources));
  const removed = recorded.filter((rel) => !snapshot.files.has(rel));
  if (added.length > 0 || removed.length > 0) {
    return `plugin/${PLUGIN_SERVER_SOURCE_DIR} のファイルが束ねたときと違う（増えた ${added.length}・減った ${removed.length}）`;
  }
  const changed = actual.filter((rel) => sha256Hex(snapshot.files.get(rel) ?? new Uint8Array()) !== sources[rel]);
  if (changed.length > 0) return `plugin/${PLUGIN_SERVER_SOURCE_DIR} の中身が束ねたときと違う（${changed.slice(0, 3).join("・")}${changed.length > 3 ? " など" : ""}）`;
  return null;
}

/**
 * plugin/ のスナップショットの dist/server.mjs と server/src が、作業場の外の束ねの記録（<dataDir>/plugin-bundles/<proposal_id>.json）と
 * 一致するか（2026-12-25）。dist と原稿はエージェントが書ける場所にあるので、束ねのスクリプト（構文木・metafile の検査）を経ずに書かれた dist、
 * 束ねた後に書き換えた原稿（人が読む原稿と配る dist が食い違う。最終レビューの H1）を zip にしない。
 * 記録はエージェントが読み書きできないデータディレクトリにある（runner/hooks.ts）。記録が無い・読めない・一致しないときは stale
 */
export async function checkPluginBundleRecord(snapshot: PluginSnapshot, dataDir: string, proposalId: string): Promise<PluginBundleCheck> {
  const dist = snapshot.files.get(PLUGIN_BUNDLE_FILE);
  if (dist === undefined) {
    return sourceFilesOf(snapshot).length > 0 ? { kind: "stale", reason: `plugin/${PLUGIN_BUNDLE_FILE} がまだ無い（MCP サーバの束ね待ち）` } : { kind: "none" };
  }
  const recordPath = join(dataDir, PLUGIN_BUNDLE_RECORDS_SUBDIR, `${proposalId}.json`);
  if ((await fileKind(recordPath)) === null) return { kind: "stale", reason: "束ねの記録が無い（束ねのスクリプトを経ていない dist）" };
  let record: z.infer<typeof pluginBundleRecordSchema>;
  try {
    const parsed = pluginBundleRecordSchema.safeParse(JSON.parse(textOf(await readRegularFile(recordPath, "束ねの記録", 1024 * 1024))));
    if (!parsed.success) return { kind: "stale", reason: "束ねの記録の形が違う（古い版の束ねのスクリプトの記録なら束ね直す）" };
    record = parsed.data;
  } catch {
    return { kind: "stale", reason: "束ねの記録が読めない" };
  }
  if (record.proposal_id !== proposalId) return { kind: "stale", reason: "束ねの記録の proposal_id が違う" };
  if (dist.length > MAX_PLUGIN_SCRIPT_BYTES) return { kind: "stale", reason: `plugin/${PLUGIN_BUNDLE_FILE} が大きすぎる` };
  if (sha256Hex(dist) !== record.sha256) {
    return { kind: "stale", reason: `plugin/${PLUGIN_BUNDLE_FILE} が束ねの記録と一致しない（束ねた後に書き換えられた）` };
  }
  const mismatch = sourceMismatch(snapshot, record.sources);
  if (mismatch !== null) return { kind: "stale", reason: `${mismatch}。束ねた後に原稿が書き換えられた` };
  return { kind: "ok", sha256: record.sha256, sources: record.sources };
}

/**
 * 人が端末で実行する束ねのコマンド（パスに使えない文字があれば null）。--data-dir に監視アプリのデータディレクトリを入れ、
 * 束ねの記録が監視アプリの照合する場所に書かれるようにする（端末の CONTROL_DATA_DIR が監視アプリと違っても外れない。2026-12-25）
 */
export function bundleCommand(mainCheckout: string, worktree: string, proposalId: string, dataDir: string): string | null {
  const script = join(mainCheckout, PLUGIN_BUNDLE_SCRIPT);
  if (!SAFE_COMMAND_PATH.test(script) || !SAFE_COMMAND_PATH.test(worktree) || !SAFE_COMMAND_PATH.test(dataDir) || !PROPOSAL_DIR.test(proposalId)) {
    return null;
  }
  return `node ${script} --worktree ${worktree} --data-dir ${dataDir} ${proposalId}`;
}

/** mcp.json の中の、Plugin の中のファイルを指す文字列（`${PLUGIN_ROOT}/…`・`${CLAUDE_PLUGIN_ROOT}/…`・`./…`・`dist/…` で .mjs・.js・.cjs のもの） */
const PLUGIN_ROOT_REF = /^\$\{(?:CLAUDE_)?PLUGIN_ROOT\}\/(.+)$/;
const RELATIVE_SCRIPT = /^(?:\.\/)?((?:dist|server|bin)\/[^\s]+\.(?:mjs|cjs|js))$/;

function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((item) => collectStrings(item, out));
  else if (typeof value === "object" && value !== null) Object.values(value).forEach((item) => collectStrings(item, out));
}

/**
 * Plugin の `mcp.json` から参照される、Plugin の中のファイル（`dist/server.mjs` など）が通常のファイルとしてあるか（2026-12-25）。
 * zip に node_modules を入れられないので、MCP サーバは esbuild で 1 ファイルに束ねて同梱する約束（取り決め 2 節）。束ね忘れの zip を配らない。
 * mcp.json が無ければ検査しない（Skill だけの Plugin）。違反の一覧を返す（空なら通過）
 */
export function checkPluginEntrypoints(snapshot: PluginSnapshot): string[] {
  const data = snapshotJson(snapshot, "mcp.json");
  if (data === undefined) return [];
  if (data === null) return ["mcp.json を JSON として読めない"];
  const strings: string[] = [];
  collectStrings(data, strings);
  const refs = new Set<string>();
  for (const value of strings) {
    // --allow-fs-read=${PLUGIN_ROOT}/… のように、フラグの値として書いたものも参照として数える
    const candidate = value.replace(/^--[a-z-]+=/, "");
    const rel = PLUGIN_ROOT_REF.exec(candidate)?.[1] ?? RELATIVE_SCRIPT.exec(candidate)?.[1];
    if (rel) refs.add(rel);
  }
  const problems: string[] = [];
  for (const rel of [...refs].sort()) {
    if (rel.split("/").some((part) => part === ".." || part === "") || rel.startsWith("/")) {
      problems.push(`mcp.json の参照 ${rel} が Plugin の外を指している`);
      continue;
    }
    if (!snapshot.files.has(rel)) problems.push(`mcp.json が参照する ${rel} が通常のファイルとして無い（MCP サーバを 1 ファイルに束ねて同梱する）`);
  }
  return problems;
}

/** Agent Plugins のスキーマ（plugin.json 用と mcp.json 用。どちらも承認済み main の写し） */
export interface PluginSchemas {
  /** plugin.json 用。main に無ければ null（zip のある一式だけ検証の失敗にする。2026-12-25） */
  plugin: object | null;
  /** mcp.json 用。main に無ければ null（mcp.json のある一式だけ zip を止める。2026-12-25） */
  mcp: object | null;
}

/**
 * mcp.json の各サーバに書ける形（完全一致。2026-12-25。リードの判断）。env・cwd などは書けない。zip の mcp.json は、作業場のものではなく
 * この形から作る（generatedMcpJson。最終レビューの H3）。
 *   - --disallow-code-generation-from-strings: 検査をすり抜けた eval・new Function を実行時に止める
 *   - --permission と --allow-fs-read=<dist だけ>（Node の permission model。最終レビューの H2）: ファイルの書き込み・dist の外の読み取り・
 *     子プロセス・ワーカー・ネイティブアドオンを Node が拒む（ERR_ACCESS_DENIED）。Node 22.13 以上（--permission が安定の名前になった版）が要る。
 *     Node 22.23.3・24.22.1 で stdio と 4 ツールが動くことを確かめた
 */
export const PLUGIN_MCP_COMMAND = "node";
export const PLUGIN_MCP_ARGS: readonly string[] = [
  "--disallow-code-generation-from-strings",
  "--permission",
  "--allow-fs-read=${PLUGIN_ROOT}/dist/server.mjs",
  "${PLUGIN_ROOT}/dist/server.mjs",
];
const PLUGIN_MCP_SERVER_KEYS = new Set(["type", "command", "args"]);

/** `$schema` の URL から Agent Plugins の版を取り出す（`…/schemas/1.0.0/plugin.schema.json` → `1.0.0`）。形が違えば null */
const AGENT_PLUGINS_SCHEMA_URL = /^https:\/\/agent-plugins\.org\/schemas\/(\d+\.\d+\.\d+)\/(plugin|mcp)\.schema\.json$/;
export function agentPluginsSchemaVersion(value: unknown, kind: "plugin" | "mcp"): string | null {
  if (typeof value !== "string") return null;
  const match = AGENT_PLUGINS_SCHEMA_URL.exec(value);
  return match && match[2] === kind ? (match[1] ?? null) : null;
}

/** Ajv のエラーを 1 行ずつの日本語の指摘にする（`file` は plugin.json か mcp.json） */
function schemaProblems(file: string, errors: ReadonlyArray<ErrorObject> | null | undefined, skipPaths: ReadonlySet<string> = new Set()): string[] {
  const problems: string[] = [];
  for (const error of errors ?? []) {
    if (skipPaths.has(error.instancePath)) continue;
    const where = error.instancePath === "" ? file : `${file} の ${error.instancePath}`;
    const extra =
      error.keyword === "additionalProperties" && typeof error.params?.additionalProperty === "string"
        ? `（${error.params.additionalProperty}）`
        : error.keyword === "required" && typeof error.params?.missingProperty === "string"
          ? `（${error.params.missingProperty}）`
          : "";
    problems.push(`${where}: ${error.message ?? "スキーマに合わない"}${extra}`);
  }
  return problems;
}

/**
 * `mcp.json`（あれば）の検証（2026-12-25）。違反の一覧を返す（空なら通過。mcp.json が無ければ検査しない）。
 *   - Agent Plugins の mcp.json のスキーマ（`schema`。2020-12）に合う
 *   - 最上位は `$schema` と `mcpServers` だけ（`$schema` は必須）。各サーバの `type` は `stdio` だけ（リモートのサーバを配らない。取り決め 6 節）
 *   - 各サーバのキーは type・command・args だけで、command は node、args は PLUGIN_MCP_ARGS と完全一致（npx などで任意のものを起動させない。
 *     --disallow-code-generation-from-strings は多層の防御。2026-12-25）
 *   - mcp.json のスキーマが main に無ければ（schema が null）、検証できないことを違反として返す
 *   - `$schema` の版が plugin.json の `$schema` の版と同じ（違うとクライアントが MCP を無効にする）
 * 参照先のファイルの有無は checkPluginEntrypoints が見る。
 */
export function checkPluginMcpManifest(snapshot: PluginSnapshot, schema: object | null, pluginSchemaVersion: string | null): string[] {
  const data = snapshotJson(snapshot, "mcp.json");
  if (data === undefined) return [];
  if (schema === null) return ["mcp.json のスキーマ（ops/schemas/agent-plugins-1.0.0/mcp.schema.json）が main のチェックアウトに無いので、mcp.json を検証できない"];
  // JSON でないときの指摘は checkPluginEntrypoints が出す（同じ指摘を 2 回出さない）
  if (data === null) return [];
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  const problems = validate(data) ? [] : schemaProblems("mcp.json", validate.errors);
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    if (problems.length === 0) problems.push("mcp.json の最上位がオブジェクトでない");
    return problems;
  }
  const record = data as Record<string, unknown>;
  for (const key of Object.keys(record).sort()) {
    if (key !== "$schema" && key !== "mcpServers") problems.push(`mcp.json の最上位の ${key} は書けない（$schema と mcpServers だけ）`);
  }
  if (!("$schema" in record)) problems.push("mcp.json に $schema が無い");
  const servers = record.mcpServers;
  if (typeof servers === "object" && servers !== null && !Array.isArray(servers)) {
    for (const [name, server] of Object.entries(servers as Record<string, unknown>)) {
      if (typeof server !== "object" || server === null || Array.isArray(server)) {
        problems.push(`mcp.json の mcpServers.${name} がオブジェクトでない`);
        continue;
      }
      const entry = server as Record<string, unknown>;
      for (const key of Object.keys(entry).sort()) {
        if (!PLUGIN_MCP_SERVER_KEYS.has(key)) problems.push(`mcp.json の mcpServers.${name} の ${key} は書けない（type・command・args だけ）`);
      }
      if (entry.type !== "stdio") problems.push(`mcp.json の mcpServers.${name} の type は stdio だけ（リモートのサーバを配らない）`);
      if (entry.command !== PLUGIN_MCP_COMMAND) problems.push(`mcp.json の mcpServers.${name} の command は ${PLUGIN_MCP_COMMAND} だけ`);
      const args = entry.args;
      const argsMatch = Array.isArray(args) && args.length === PLUGIN_MCP_ARGS.length && args.every((value, index) => value === PLUGIN_MCP_ARGS.at(index));
      if (!argsMatch) {
        problems.push(`mcp.json の mcpServers.${name} の args は ${JSON.stringify(PLUGIN_MCP_ARGS)} だけ（束ねた 1 ファイルを、文字列からのコード生成と dist の外のファイル・子プロセスを禁じて起動する）`);
      }
    }
  }
  if ("$schema" in record) {
    const version = agentPluginsSchemaVersion(record.$schema, "mcp");
    if (version === null) problems.push("mcp.json の $schema が Agent Plugins の mcp.json のスキーマの URL でない");
    else if (pluginSchemaVersion === null) problems.push("plugin.json の $schema の版を読めないので、mcp.json の $schema の版と比べられない");
    else if (version !== pluginSchemaVersion) {
      problems.push(`mcp.json の $schema の版（${version}）が plugin.json の版（${pluginSchemaVersion}）と違う（クライアントが MCP を無効にする）`);
    }
  }
  return problems;
}

/** plugin.json に書ける欄（2026-12-25。最終レビューの H4）。スキーマの欄のうち extensions（クライアントごとの任意の設定。mcp.json の固定を迂回できる）は拒む */
const PLUGIN_JSON_KEYS = new Set(["$schema", "name", "version", "description", "author", "homepage", "repository", "license", "keywords"]);
/** SKILL.md の frontmatter に書ける欄（2026-12-25。最終レビューの H4）。allowed-tools などで Bash などを許させない */
const SKILL_FRONTMATTER_KEYS = new Set(["name", "description", "license"]);

/**
 * Plugin のディレクトリ（`plugin/`）の違反の一覧。空なら通過。中身は readPluginSnapshot で 1 回だけ読む（zip にも同じスナップショットを使うときは
 * validatePluginSnapshot を直接呼ぶ）。
 */
export async function validatePlugin(dir: string, schemas: PluginSchemas): Promise<string[]> {
  return validatePluginSnapshot(await readPluginSnapshot(dir), schemas);
}

/**
 * スナップショットの違反の一覧。空なら通過。
 *   - `plugin.json` が Agent Plugins 1.0.0 のスキーマ（`schemas.plugin`。2020-12）に合い、欄は PLUGIN_JSON_KEYS だけ（extensions は不可）
 *   - `mcp.json` があれば、mcp.json のスキーマ（`schemas.mcp`）・最上位の欄・各サーバの形（PLUGIN_MCP_ARGS と完全一致）・`$schema` の版を確かめる
 *   - `name` が 1〜64 文字・小文字の英数字・ハイフン・ピリオド・両端は英数字・`--` と `..` を含まない
 *   - `skills/*` の `SKILL.md` の frontmatter に `name`・`description` があり、欄は name・description・license だけ
 *   - `LICENSE` がある
 *   - シンボリックリンク・特殊ファイルが無い。ファイルは許可リスト（pluginPathProblem）の中だけ
 */
export function validatePluginSnapshot(snapshot: PluginSnapshot, schemas: PluginSchemas): string[] {
  const problems: string[] = [...snapshot.problems];
  problems.push(...pluginPathProblems([...snapshot.files.keys()]));

  // plugin.json
  let pluginSchemaVersion: string | null = null;
  const data = snapshotJson(snapshot, "plugin.json");
  if (data === undefined) problems.push("plugin.json が通常のファイルとして無い");
  else if (data === null) problems.push("plugin.json を JSON として読めない");
  else if (schemas.plugin === null) {
    problems.push("plugin.json のスキーマ（ops/schemas/agent-plugins-1.0.0/plugin.schema.json）が main のチェックアウトに無いので、plugin.json を検証できない");
  } else {
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    const validate = ajv.compile(schemas.plugin);
    const valid = validate(data);
    const record = typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : undefined;
    const nameValue = record?.name;
    pluginSchemaVersion = agentPluginsSchemaVersion(record?.$schema, "plugin");
    // name はあとで個別に書く（同じ指摘を 2 回出さない）
    if (!valid) problems.push(...schemaProblems("plugin.json", validate.errors, new Set(["/name"])));
    for (const key of Object.keys(record ?? {}).sort()) {
      if (!PLUGIN_JSON_KEYS.has(key)) problems.push(`plugin.json の ${key} は書けない（${[...PLUGIN_JSON_KEYS].join("・")} だけ）`);
    }
    if (typeof nameValue !== "string") problems.push("plugin.json の name が文字列でない");
    else {
      if (nameValue.length < 1 || nameValue.length > 64) problems.push("plugin.json の name は 1〜64 文字にしてください");
      if (!PLUGIN_NAME.test(nameValue)) {
        problems.push("plugin.json の name は小文字の英数字・ハイフン・ピリオドだけで、両端は英数字、-- と .. を含めないでください");
      }
    }
  }

  // LICENSE
  if (!snapshot.files.has("LICENSE")) problems.push("LICENSE が通常のファイルとして無い");

  // mcp.json のスキーマ・欄・版
  problems.push(...checkPluginMcpManifest(snapshot, schemas.mcp, pluginSchemaVersion));

  // mcp.json の参照先（dist/server.mjs など）
  problems.push(...checkPluginEntrypoints(snapshot));

  // JavaScript の外部への通信の痕跡（束ねた MCP サーバ）
  problems.push(...checkPluginNetworkTraces(snapshot));

  // skills/*/SKILL.md（skills/ の下のディレクトリごとに 1 つ要る）
  const skillNames = new Set(
    [...snapshot.files.keys()].flatMap((rel) => {
      const parts = rel.split("/");
      return parts[0] === "skills" && parts.length >= 3 && parts[1] ? [parts[1]] : [];
    }),
  );
  for (const skill of [...skillNames].sort()) {
    const rel = `skills/${skill}/SKILL.md`;
    const body = snapshot.files.get(rel);
    if (body === undefined) {
      problems.push(`${rel} が通常のファイルとして無い`);
      continue;
    }
    const meta = frontmatterOf(textOf(body));
    if (!meta) {
      problems.push(`${rel} に YAML の frontmatter が無い`);
      continue;
    }
    if (!nonEmptyString(meta.name)) problems.push(`${rel} の frontmatter に name が無い`);
    if (!nonEmptyString(meta.description)) problems.push(`${rel} の frontmatter に description が無い`);
    for (const key of Object.keys(meta).sort()) {
      if (!SKILL_FRONTMATTER_KEYS.has(key)) problems.push(`${rel} の frontmatter の ${key} は書けない（name・description・license だけ）`);
    }
  }

  return problems;
}

/**
 * zip に入れる mcp.json（2026-12-25。最終レビューの H3）。作業場の mcp.json は検証だけに使い、zip には固定の形（PLUGIN_MCP_COMMAND・
 * PLUGIN_MCP_ARGS）から作ったものを入れる。$schema とサーバの名前だけを検証済みのスナップショットから写す
 */
export function generatedMcpJson(snapshot: PluginSnapshot): Uint8Array {
  const data = snapshotJson(snapshot, "mcp.json");
  const record = typeof data === "object" && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  const servers = record?.mcpServers;
  if (!record || typeof record.$schema !== "string" || typeof servers !== "object" || servers === null || Array.isArray(servers)) {
    throw new AssetError("mcp.json の形が違う（zip の mcp.json を作れない）");
  }
  const names = Object.keys(servers).sort();
  if (names.length === 0) throw new AssetError("mcp.json にサーバが無い（zip の mcp.json を作れない）");
  const fixed = {
    $schema: record.$schema,
    mcpServers: Object.fromEntries(names.map((name) => [name, { type: "stdio", command: PLUGIN_MCP_COMMAND, args: [...PLUGIN_MCP_ARGS] }])),
  };
  return new TextEncoder().encode(`${JSON.stringify(fixed, null, 2)}\n`);
}

// ---------- markdown → 最小の HTML ----------

const escapeHtml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** 行の中の記法（`code`・**太字**・[リンク](http(s)://…)）。先にすべてエスケープし、許す記法だけをタグにする */
function inline(text: string): string {
  return text
    .split("`")
    .map((part, index) => {
      const escaped = escapeHtml(part);
      if (index % 2 === 1) return `<code>${escaped}</code>`;
      return escaped
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>');
    })
    .join("");
}

/** 見出し・段落・箇条書き・番号付きの箇条書き・コードブロック・引用・表だけを扱う、最小の Markdown の変換。外部の資源を読み込まない。 */
export function markdownToHtml(markdown: string): string {
  const lines = markdown.replaceAll("\r\n", "\n").split("\n");
  const out: string[] = [];
  let paragraph: string[] = [];
  let list: { tag: "ul" | "ol"; items: string[] } | null = null;
  let quote: string[] = [];
  let table: string[][] = [];
  const flush = () => {
    if (paragraph.length > 0) out.push(`<p>${inline(paragraph.join(" "))}</p>`);
    if (list) out.push(`<${list.tag}>${list.items.map((item) => `<li>${inline(item)}</li>`).join("")}</${list.tag}>`);
    if (quote.length > 0) out.push(`<blockquote><p>${inline(quote.join(" "))}</p></blockquote>`);
    if (table.length > 0) {
      const [head, ...rows] = table;
      const cells = (row: string[], tag: string) => row.map((cell) => `<${tag}>${inline(cell)}</${tag}>`).join("");
      out.push(
        `<table><thead><tr>${cells(head ?? [], "th")}</tr></thead><tbody>${rows.map((row) => `<tr>${cells(row, "td")}</tr>`).join("")}</tbody></table>`,
      );
    }
    paragraph = [];
    list = null;
    quote = [];
    table = [];
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";
    if (/^\s*```/.test(line)) {
      flush();
      const code: string[] = [];
      for (index++; index < lines.length && !/^\s*```/.test(lines[index] ?? ""); index++) code.push(lines[index] ?? "");
      out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
      continue;
    }
    if (line.trim() === "") {
      flush();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      flush();
      const level = heading[1]!.length;
      out.push(`<h${level}>${inline(heading[2] ?? "")}</h${level}>`);
      continue;
    }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || ordered) {
      const tag = bullet ? "ul" : "ol";
      if (!list || list.tag !== tag) {
        flush();
        list = { tag, items: [] };
      }
      list.items.push((bullet ?? ordered)![1] ?? "");
      continue;
    }
    const quoted = /^\s*>\s?(.*)$/.exec(line);
    if (quoted) {
      if (paragraph.length > 0 || list || table.length > 0) flush();
      quote.push(quoted[1] ?? "");
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (paragraph.length > 0 || list || quote.length > 0) flush();
      // 区切りの行（|---|---|）は捨てる
      if (!/^\s*\|[\s:|-]+\|\s*$/.test(line)) {
        table.push(line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim()));
      }
      continue;
    }
    if (list || quote.length > 0 || table.length > 0) flush();
    paragraph.push(line.trim());
  }
  flush();
  return out.join("\n");
}

const PDF_STYLE = `
  @page { size: A4; margin: 18mm 16mm; }
  body { font-family: "Noto Sans CJK JP", "Noto Sans JP", "Hiragino Sans", "Yu Gothic", sans-serif; font-size: 10.5pt; line-height: 1.7; color: #1a1a1a; }
  h1 { font-size: 20pt; margin: 0 0 12pt; } h2 { font-size: 14pt; margin: 18pt 0 6pt; border-bottom: 1px solid #bbb; padding-bottom: 2pt; }
  h3 { font-size: 12pt; margin: 14pt 0 4pt; } p, ul, ol, table, blockquote, pre { margin: 6pt 0; }
  code { font-family: monospace; font-size: 9.5pt; background: #f2f2f2; padding: 0 2pt; } pre { background: #f2f2f2; padding: 6pt; white-space: pre-wrap; }
  blockquote { border-left: 3px solid #bbb; margin-left: 0; padding-left: 10pt; color: #444; }
  table { border-collapse: collapse; } th, td { border: 1px solid #bbb; padding: 3pt 6pt; text-align: left; }
  a { color: #0b57d0; word-break: break-all; }
`;

export function summaryHtml(markdown: string): string {
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>1 次資料のまとめ</title><style>${PDF_STYLE}</style></head><body>${markdownToHtml(markdown)}</body></html>`;
}

// ---------- PDF ----------

async function hasChromium(browsersPath: string): Promise<boolean> {
  try {
    return (await readdir(browsersPath, { withFileTypes: true })).some((entry) => entry.isDirectory() && CHROMIUM_DIR.test(entry.name));
  } catch {
    return false;
  }
}

/**
 * PDF を作れなかった理由（呼び出し側は PDF だけ見送り、zip は続ける）。
 *   - no_chromium: ブラウザの置き場に Chromium が無い（人が playwright install chromium を実行する）
 *   - import_failed: playwright-core を読み込めない（監視アプリのバンドルで解決できない場合など）
 *   - launch_failed: Chromium の起動・印刷に失敗した（版が合わない・依存のライブラリが無いなど）
 * detail は原因のエラーメッセージ（秘密値を含まない）。
 */
export type PdfSkipKind = "no_chromium" | "import_failed" | "launch_failed";
export interface PdfSkip {
  skip: PdfSkipKind;
  detail: string;
}

/** HTML を PDF にする。作れなければ理由（PdfSkip）を返す。 */
export type PdfRenderer = (html: string) => Promise<Uint8Array | PdfSkip>;

const isPdfSkip = (value: Uint8Array | PdfSkip): value is PdfSkip => !(value instanceof Uint8Array);

/** 実ホームの ~/.cache/ms-playwright の Chromium で印刷する。JavaScript と外部への通信は止める。 */
export function chromiumPdfRenderer(browsersPath: string = join(homedir(), PLAYWRIGHT_BROWSERS_SUBDIR)): PdfRenderer {
  return async (html) => {
    if (!(await hasChromium(browsersPath))) return { skip: "no_chromium", detail: `${browsersPath} に Chromium が無い` };
    // playwright-core はブラウザの置き場を読み込み時の環境変数で決める
    process.env.PLAYWRIGHT_BROWSERS_PATH ??= browsersPath;
    let chromium: typeof import("playwright-core").chromium;
    try {
      // 文字列リテラルのまま（webpackIgnore は付けない。監視アプリのバンドルに任せる）
      ({ chromium } = await import("playwright-core"));
    } catch (error) {
      return { skip: "import_failed", detail: errorText(error) };
    }
    // ブラウザの env は許可リスト（control-plane の環境にある秘密値を渡さない）。HOME は使い捨て
    const home = await mkdtemp(join(tmpdir(), "campaign-pdf-"));
    try {
      const browser = await chromium.launch({ env: { PATH: process.env.PATH ?? "", HOME: home }, timeout: 30_000 });
      try {
        const context = await browser.newContext({ javaScriptEnabled: false });
        await context.route("**/*", (route) => route.abort());
        const page = await context.newPage();
        await page.setContent(html, { waitUntil: "load", timeout: 30_000 });
        return new Uint8Array(await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true }));
      } finally {
        await browser.close();
      }
    } catch (error) {
      // 起動できない（版が合わない・依存のライブラリが無いなど）ときも PDF だけを見送る
      return { skip: "launch_failed", detail: errorText(error) };
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  };
}

// ---------- パッケージ ----------

export interface PackagedAsset {
  name: string;
  mime: "application/zip" | "application/pdf";
  data: Uint8Array;
}

export interface PackageOptions {
  /** 作らないファイル（`<name>.<format>`）。アップロード済みのもの */
  skip?: ReadonlySet<string>;
  /** PDF を作る手段。既定は chromiumPdfRenderer() */
  renderPdf?: PdfRenderer;
  /** PDF を作れなかったときの通知（理由つき）。zip は続ける */
  onPdfSkip?: (fileName: string, skip: PdfSkip) => void;
  maxBytes?: number;
  /**
   * zip にする plugin/（2026-12-25。最終レビューの H1・H3）。検証（validatePluginSnapshot）と束ねの照合（checkPluginBundleRecord）を
   * 済ませたスナップショットと照合の結果。zip はこのバイト列から作り、作業場を読み直さない。zip のある manifest で無ければ AssetError
   */
  plugin?: { snapshot: PluginSnapshot; bundle: PluginBundleOk | { kind: "none" } };
}

/** 配布ファイルの名前（Strapi に上げる名前）。`<name>.zip`・`<name>.pdf` */
export const assetFileName = (file: { name: string; format: "zip" | "pdf" }): string => `${file.name}.${file.format}`;

/**
 * 検証済みのスナップショットから zip を作る。束ねの照合の結果（dist の sha256・server/src のハッシュ）とスナップショットがもう一度一致することを
 * 確かめ（一致しなければ AssetError）、mcp.json は固定の形から作ったものに差し替える（2026-12-25。最終レビューの H1・H3）
 */
function zipPlugin(snapshot: PluginSnapshot, rootName: string, maxBytes: number, bundle: PluginBundleOk | { kind: "none" }): Uint8Array {
  const problems = [...snapshot.problems, ...pluginPathProblems([...snapshot.files.keys()])];
  if (problems.length > 0) throw new AssetError(`plugin/ に入れられないものがある（${problems.slice(0, 3).join("、")}）`);
  const dist = snapshot.files.get(PLUGIN_BUNDLE_FILE);
  if (bundle.kind === "ok") {
    if (dist === undefined || sha256Hex(dist) !== bundle.sha256) {
      throw new AssetError(`plugin/${PLUGIN_BUNDLE_FILE} が束ねの記録と照合した中身と違う`);
    }
    const mismatch = sourceMismatch(snapshot, bundle.sources);
    if (mismatch !== null) throw new AssetError(`${mismatch}（束ねの記録と照合した原稿と違う）`);
  } else if (dist !== undefined || sourceFilesOf(snapshot).length > 0) {
    throw new AssetError(`plugin/${PLUGIN_BUNDLE_FILE} か ${PLUGIN_SERVER_SOURCE_DIR} があるのに、束ねの記録と照合していない`);
  }
  const entries: Record<string, [Uint8Array, { mtime: Date; level: 6 }]> = {};
  let total = 0;
  for (const [rel, original] of [...snapshot.files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const data = rel === "mcp.json" ? generatedMcpJson(snapshot) : original;
    total += data.length;
    if (total > maxBytes) throw new AssetError(`plugin/ の合計が上限（${Math.floor(maxBytes / 1024 / 1024)} MB）を超えている`);
    entries[`${rootName}/${rel}`] = [data, { mtime: ZIP_MTIME, level: 6 }];
  }
  const zipped = zipSync(entries);
  if (zipped.length > maxBytes) throw new AssetError(`${rootName}.zip が上限（${Math.floor(maxBytes / 1024 / 1024)} MB）を超えている`);
  return zipped;
}

/**
 * `dir`（`campaign-assets/<proposal_id>/`）の manifest.yaml に従って、配布物を作る。zip は plugin/、PDF は summary.md から。
 * 作った分だけを返す（options.skip のもの・Chromium が無くて作れなかった PDF は含まない）。
 * manifest・原稿の誤りと、1 ファイル 20 MB（options.maxBytes）の超過は AssetError。シンボリックリンクはたどらない。
 */
export async function packageAssets(dir: string, options: PackageOptions = {}): Promise<PackagedAsset[]> {
  const maxBytes = options.maxBytes ?? MAX_ASSET_BYTES;
  const manifest = await readManifest(dir);
  const renderPdf = options.renderPdf ?? chromiumPdfRenderer();
  const assets: PackagedAsset[] = [];
  for (const file of manifest.files) {
    const fileName = assetFileName(file);
    if (options.skip?.has(fileName)) continue;
    if (file.format === "zip") {
      if (!options.plugin) throw new AssetError("plugin/ の検証と束ねの照合を経ていないので zip にしない");
      const entrypointProblems = checkPluginEntrypoints(options.plugin.snapshot);
      if (entrypointProblems.length > 0) throw new AssetError(`plugin/ の MCP サーバの同梱が足りない（${entrypointProblems.slice(0, 3).join("、")}）`);
      assets.push({ name: fileName, mime: "application/zip", data: zipPlugin(options.plugin.snapshot, file.name, maxBytes, options.plugin.bundle) });
    } else {
      // lstat の後に読むのではなく、O_NOFOLLOW で開いて fstat で確かめる（2026-12-25。最終レビューの M3）
      const markdown = textOf(await readRegularFile(join(dir, SUMMARY_SOURCE), SUMMARY_SOURCE, maxBytes));
      const pdf = await renderPdf(summaryHtml(markdown));
      if (isPdfSkip(pdf)) {
        options.onPdfSkip?.(fileName, pdf);
        continue;
      }
      if (pdf.length > maxBytes) throw new AssetError(`${fileName} が上限（${Math.floor(maxBytes / 1024 / 1024)} MB）を超えている`);
      assets.push({ name: fileName, mime: "application/pdf", data: pdf });
    }
  }
  return assets;
}

// ---------- アイキャッチ・動画（manifest v2。2026-12-25） ----------

/** kv とファイルの種類の対応（kv の `file:<pid>:<key>`・`attached:<pid>:<key>` の key は原稿の置き場の名前） */
export type MediaKind = "cover" | "video" | "poster";
export const MEDIA_SOURCES: Readonly<Record<MediaKind, string>> = { cover: COVER_SOURCE, video: VIDEO_SOURCE, poster: POSTER_SOURCE };

export interface PackagedMedia {
  kind: MediaKind;
  /** kv の key（原稿の置き場の名前。cover.png・video.mp4・poster.jpg） */
  key: string;
  /** Strapi に上げる名前（`<proposal_id 小文字>-cover.png` など） */
  name: string;
  mime: "image/png" | "image/jpeg" | "video/mp4";
  data: Uint8Array;
  alternativeText?: string;
}

/** Strapi に上げるときのファイルの名前 */
export const mediaFileName = (proposalId: string, kind: MediaKind): string =>
  `${proposalId.toLowerCase()}-${kind}.${kind === "cover" ? "png" : kind === "video" ? "mp4" : "jpg"}`;

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function isPng(bytes: Uint8Array): boolean {
  return PNG_MAGIC.every((byte, index) => bytes[index] === byte);
}

export function isJpeg(bytes: Uint8Array): boolean {
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/** ISO BMFF（mp4）の先頭の box が ftyp か（4〜8 バイト目が "ftyp"） */
export function isMp4(bytes: Uint8Array): boolean {
  return bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
}

/**
 * 通常のファイルを読む（シンボリックリンクは O_NOFOLLOW で開かない。開いた後の fstat で通常のファイルか・大きさを確かめる）。
 * 無い・通常のファイルでない・上限を超えるときは AssetError
 */
/** 上限の表示（1 MB 未満は KB で） */
const limitText = (bytes: number): string => (bytes >= 1024 * 1024 ? `${Math.floor(bytes / 1024 / 1024)} MB` : `${Math.floor(bytes / 1024)} KB`);

async function readRegularFile(
  path: string,
  label: string,
  maxBytes: number,
  options: { allowEmpty?: boolean; expect?: { dev: number; ino: number } } = {},
): Promise<Uint8Array> {
  let handle;
  try {
    handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") throw new AssetError(`${label} が無い`);
    if (code === "ELOOP") throw new AssetError(`${label} がシンボリックリンク`);
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new AssetError(`${label} が通常のファイルでない`);
    if (info.size > maxBytes) throw new AssetError(`${label} が上限（${limitText(maxBytes)}）を超えている`);
    if (options.expect && (info.dev !== options.expect.dev || info.ino !== options.expect.ino)) {
      throw new AssetError(`${label} が列挙の後にすり替えられた`);
    }
    if (info.size === 0 && !options.allowEmpty) throw new AssetError(`${label} が空`);
    const data = new Uint8Array(await handle.readFile());
    if (data.length > maxBytes) throw new AssetError(`${label} が上限（${limitText(maxBytes)}）を超えている`);
    return data;
  } finally {
    await handle.close();
  }
}

export interface MediaPackage {
  media: PackagedMedia[];
  /** 書き起こし（video があり、まだ記事に結んでいないときだけ） */
  transcript: string | null;
  /**
   * manifest に video があるが、video.mp4 か poster.jpg がまだ無い（builtin campaign-video-render の書き出し待ち）。
   * このときは動画・ポスターを上げず、配布ファイルとアイキャッチだけを進める（失敗にしない。完了の印も付けない）
   */
  videoWaiting: boolean;
}

/**
 * manifest の cover・video に従って、アイキャッチ・動画・ポスターを読み、形（マジックバイト）と大きさを確かめる。
 * skip（kv の key。アップロード済みのもの）は読まない。needTranscript のときは transcript.md も読む（shared.video に写す）。
 * 誤りは AssetError（その proposal は 1 つもアップロードしない）
 */
export async function packageMedia(
  dir: string,
  manifest: Manifest,
  options: { skip?: ReadonlySet<string>; needTranscript?: boolean } = {},
): Promise<MediaPackage> {
  const media: PackagedMedia[] = [];
  const want = (kind: MediaKind) => !options.skip?.has(MEDIA_SOURCES[kind]);
  if (manifest.cover && want("cover")) {
    const data = await readRegularFile(join(dir, COVER_SOURCE), COVER_SOURCE, MAX_IMAGE_BYTES);
    if (!isPng(data)) throw new AssetError(`${COVER_SOURCE} が PNG でない`);
    media.push({ kind: "cover", key: COVER_SOURCE, name: mediaFileName(manifest.proposal_id, "cover"), mime: "image/png", data, alternativeText: manifest.cover.alt });
  }
  let transcript: string | null = null;
  let videoWaiting = false;
  if (manifest.video) {
    // 書き出し待ち（無いものだけを見る。あるが通常のファイルでないものは下の読み込みで誤りにする）
    for (const kind of ["video", "poster"] as const) {
      if (want(kind) && (await fileKind(join(dir, MEDIA_SOURCES[kind]))) === null) videoWaiting = true;
    }
  }
  if (manifest.video && !videoWaiting) {
    if (want("video")) {
      const data = await readRegularFile(join(dir, VIDEO_SOURCE), VIDEO_SOURCE, MAX_VIDEO_BYTES);
      if (!isMp4(data)) throw new AssetError(`${VIDEO_SOURCE} が mp4（先頭の ftyp）でない`);
      media.push({ kind: "video", key: VIDEO_SOURCE, name: mediaFileName(manifest.proposal_id, "video"), mime: "video/mp4", data });
    }
    if (want("poster")) {
      const data = await readRegularFile(join(dir, POSTER_SOURCE), POSTER_SOURCE, MAX_IMAGE_BYTES);
      if (!isJpeg(data)) throw new AssetError(`${POSTER_SOURCE} が JPEG でない`);
      media.push({
        kind: "poster",
        key: POSTER_SOURCE,
        name: mediaFileName(manifest.proposal_id, "poster"),
        mime: "image/jpeg",
        data,
        alternativeText: manifest.video.title,
      });
    }
    if (options.needTranscript) {
      const bytes = await readRegularFile(join(dir, TRANSCRIPT_SOURCE), TRANSCRIPT_SOURCE, MAX_TRANSCRIPT_BYTES);
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        throw new AssetError(`${TRANSCRIPT_SOURCE} が UTF-8 でない`);
      }
      text = text.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n").trim();
      if (text === "") throw new AssetError(`${TRANSCRIPT_SOURCE} が空`);
      transcript = text;
    }
  }
  return { media, transcript, videoWaiting };
}

// ---------- builtin ----------

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failureClassOf(error: unknown): FailureClass {
  return error instanceof IntegrationError ? error.failureClass : "invalid_response";
}

/**
 * Strapi が失敗の応答に付けた理由を、summary に足す形（「。Strapi の理由: …」）で返す。無ければ空（2026-12-27）。
 * 分類（invalid_response など）だけでは、400 の中身（どの項目が・なぜ）を人が調べ直す手間が要ったため
 */
function strapiReasonSuffix(error: unknown): string {
  return error instanceof StrapiRequestError ? `。Strapi の理由: ${error.reason}` : "";
}

/** 作業ツリーの campaign-assets/ の下の、manifest.yaml のある proposal のディレクトリ名（昇順） */
async function listProposalDirs(root: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const names: string[] = [];
  for (const entry of entries) {
    // シンボリックリンクのディレクトリは isDirectory() が false になるので入らない
    if (!entry.isDirectory() || !PROPOSAL_DIR.test(entry.name)) continue;
    if ((await fileKind(join(root, entry.name, MANIFEST_FILE))) === null) continue;
    names.push(entry.name);
  }
  return names.sort();
}

/** PDF を見送ったときの案内（理由ごと。原因の詳しい文言はログにだけ残す） */
const PDF_SKIP_NOTES: Record<PdfSkipKind, string> = {
  no_chromium: "PDF を作れなかった（Chromium が無い。人が main のチェックアウトで playwright install chromium を実行する）",
  import_failed: "PDF を作れなかった（playwright-core を読み込めない。監視アプリのバンドルで解決できていない可能性がある。ログを見る）",
  launch_failed: "PDF を作れなかった（Chromium の起動か印刷に失敗した。版や依存のライブラリを確かめる。ログを見る）",
};

export const campaignAssetUpload: BuiltinHandler = async ({ ctx, runId, signal }): Promise<RunResult> => {
  const { config, kv } = ctx;
  const skipped = (reason: string): RunResult => ({
    outcome: "skipped",
    summary: `配布物のアップロードを見送った（${reason}）`,
    targetIds: [],
    skipReason: reason,
  });
  if (!config.strapi) return skipped("CONTROL_STRAPI_URL・CONTROL_STRAPI_READ_TOKEN が無い");
  if (!config.strapi.writeToken) return skipped("CONTROL_STRAPI_WRITE_TOKEN が無い（アップロードできない）");

  const root = join(config.worktree, CAMPAIGN_ASSETS_DIR);
  const pending = (await listProposalDirs(root)).filter((name) => !kv.get(`${DONE_KEY_PREFIX}${name}`));
  const rejected = rejectedBundles(ctx.cycles);
  const dirs = pending.filter((name) => !rejected.has(name));
  const excluded = pending.length - dirs.length;
  if (dirs.length === 0) {
    return { outcome: "success", summary: `アップロードする配布物の原稿は無かった${excluded > 0 ? `（差し戻しで外した ${excluded} 件）` : ""}`, targetIds: [] };
  }

  // スキーマ（plugin.json 用・mcp.json 用）は承認済み main の写しから読む。作業ツリーのものは使わない。
  // どちらかが main に無いときは、それを使う一式（plugin.json 用は zip のある一式、mcp.json 用は mcp.json のある一式）の zip だけを
  // 検証の失敗にし（validatePlugin が違反にする）、cover・video だけの一式は進める（2026-12-25。レビューの指摘 8・リードの判断）
  const schemaFiles = [
    ["plugin", AGENT_PLUGINS_SCHEMA_FILE],
    ["mcp", AGENT_PLUGINS_MCP_SCHEMA_FILE],
  ] as const;
  const loaded: Partial<Record<"plugin" | "mcp", object>> = {};
  for (const [key, file] of schemaFiles) {
    try {
      loaded[key] = JSON.parse(await readFile(join(config.mainCheckout, file), "utf8")) as object;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      logLine("ERROR", "campaign-asset-upload", `スキーマを読めなかった（${file}）: ${errorText(error)}`, runId);
      return { outcome: "failure", summary: `${key}.json のスキーマを読めなかった`, targetIds: [], failureClass: "invalid_response" };
    }
  }
  const schemas: PluginSchemas = { plugin: loaded.plugin ?? null, mcp: loaded.mcp ?? null };

  const strapi = new StrapiClient(config.strapi.baseUrl, config.strapi.readToken, config.strapi.writeToken);
  const renderPdf = chromiumPdfRenderer();
  const targetIds: string[] = [];
  const notes: string[] = [];
  let done = 0;
  let failed = 0;
  let pdfSkipped = 0;
  let videoWaiting = 0;
  let bundleWaiting = 0;
  const commands: string[] = [];
  const pdfSkipKinds = new Set<PdfSkipKind>();
  let firstFailureClass: FailureClass | null = null;
  let fatalClass: FailureClass | null = null;

  const fail = (proposalId: string, reason: string, failureClass: FailureClass) => {
    failed++;
    firstFailureClass ??= failureClass;
    // 項目の理由に出す（個人情報を含まない。原稿の中身ではなく、違反の種類だけ）
    notes.push(`${proposalId}: ${reason}`);
    logLine("WARN", "campaign-asset-upload", `${proposalId}: ${reason}`, runId);
  };

  for (const proposalId of dirs) {
    if (signal.aborted || fatalClass) break;
    const dir = join(root, proposalId);
    let manifest: Manifest;
    try {
      manifest = await readManifest(dir);
      if (manifest.proposal_id !== proposalId) throw new AssetError("manifest の proposal_id がディレクトリ名と違う");
    } catch (error) {
      fail(proposalId, errorText(error), "invalid_response");
      continue;
    }

    // 1. アップロードの前に、原稿の検証とパッケージをすべて済ませる（違反があれば 1 つも上げない）
    const uploadedNames = new Set(
      manifest.files.map(assetFileName).filter((fileName) => kv.get(`${FILE_KEY_PREFIX}${proposalId}:${fileName}`) !== null),
    );
    // アイキャッチ・動画・ポスターのアップロード済み（kv の key は原稿の置き場の名前）
    const uploadedMedia = new Set(
      Object.values(MEDIA_SOURCES).filter((key) => kv.get(`${FILE_KEY_PREFIX}${proposalId}:${key}`) !== null),
    );
    const videoAttached = kv.get(`${ATTACHED_KEY_PREFIX}${proposalId}:${VIDEO_SOURCE}`) !== null;
    let assets: PackagedAsset[];
    let mediaPackage: MediaPackage;
    // 束ね待ちの zip は、検証もパッケージもせず次回に回す（人が束ねる）
    const zipPending = manifest.files.filter((file) => file.format === "zip" && !uploadedNames.has(assetFileName(file)));
    const skipNames = new Set(uploadedNames);
    // zip にする plugin/（1 回だけ読んだスナップショットと束ねの照合の結果。検証も zip もこの同じバイト列で行う）
    let pluginPackage: { snapshot: PluginSnapshot; bundle: PluginBundleOk | { kind: "none" } } | undefined;
    // 束ね待ち・束ね直しが要る一式は、zip だけを次回に回して人に束ねのコマンドを出す（ほかの配布物・cover・video は進める）
    const waitForBundle = (situation: string): void => {
      bundleWaiting++;
      for (const file of zipPending) skipNames.add(assetFileName(file));
      const command = bundleCommand(config.mainCheckout, config.worktree, proposalId, config.dataDir);
      commands.push(
        command
          ? `${proposalId}: ${situation}。zip は次回に回した。人が端末で実行するコマンド: ${command}`
          : `${proposalId}: ${situation}。パスに使えない文字があるため、コマンドを出せない（${PLUGIN_BUNDLE_SCRIPT} を人が実行する）`,
      );
    };
    try {
      if (zipPending.length > 0) {
        const snapshot = await readPluginSnapshot(join(dir, PLUGIN_SOURCE));
        if (pluginBundleWaiting(snapshot)) {
          waitForBundle(`plugin/${PLUGIN_BUNDLE_FILE} がまだ無い（MCP サーバの束ね待ち）`);
        } else {
          // dist と原稿は、作業場の外の束ねの記録と一致するものだけを zip にする（2026-12-25。束ねを経ずに書いた dist・束ねた後に書き換えた原稿を配らない）
          const check = await checkPluginBundleRecord(snapshot, config.dataDir, proposalId);
          if (check.kind === "stale") waitForBundle(`${check.reason}。束ね直しが要る`);
          else pluginPackage = { snapshot, bundle: check };
        }
      }
      mediaPackage = await packageMedia(dir, manifest, { skip: uploadedMedia, needTranscript: manifest.video !== undefined && !videoAttached });
      if (mediaPackage.videoWaiting) {
        videoWaiting++;
        notes.push(`${proposalId}: ${VIDEO_SOURCE}・${POSTER_SOURCE} がまだ無いので動画は次回に回した（campaign-video-render で書き出す）`);
      }
      if (pluginPackage && manifest.files.some((file) => file.format === "zip" && !skipNames.has(assetFileName(file)))) {
        const violations = validatePluginSnapshot(pluginPackage.snapshot, schemas);
        if (violations.length > 0) {
          fail(proposalId, `plugin/ が検証に通らない（${violations.slice(0, 5).join(" / ")}）。アップロードしなかった`, "invalid_response");
          continue;
        }
      }
      // MCP サーバのある Plugin の zip を作るときは、公開の前に人が原稿を読むよう結果に一言残す（機械の検査には抜け道がありうる）
      // Plugin の zip を作るときは、公開の前に人が中身を読むよう結果に一言残す（機械の検査には抜け道がありうる。2026-12-25。最終レビューの H1・H4:
      // 作業場ではなく Strapi に上げた zip の中の原稿と Skill を読む。作業場は上げた後にも書き換えられる）
      if (pluginPackage && manifest.files.some((file) => file.format === "zip" && !skipNames.has(assetFileName(file)))) {
        notes.push(
          pluginPackage.bundle.kind === "ok"
            ? `${proposalId}: Plugin に MCP サーバがある。記事を公開する前に、人が Strapi に上げた zip を開き、中の ${PLUGIN_SERVER_SOURCE_DIR} と skills/ を読んで通信・ファイルの読み書き・ツールの許可が無いことを確かめる（機械の検査には抜け道がありうる）`
            : `${proposalId}: 記事を公開する前に、人が Strapi に上げた zip を開き、中の skills/ を読む（機械の検査には抜け道がありうる）`,
        );
      }
      assets = await packageAssets(dir, {
        skip: skipNames,
        ...(pluginPackage ? { plugin: pluginPackage } : {}),
        renderPdf,
        onPdfSkip: (fileName, skip) => {
          pdfSkipped++;
          // 実際の原因をログに残す（案内は理由ごとに変える。見送りの note は理由の種類ごとに 1 回だけ）
          logLine("WARN", "campaign-asset-upload", `${proposalId}: ${fileName} の PDF を作れなかった（${skip.skip}: ${skip.detail}）`, runId);
          const note = PDF_SKIP_NOTES[skip.skip];
          if (!pdfSkipKinds.has(skip.skip)) {
            pdfSkipKinds.add(skip.skip);
            notes.push(`${proposalId}: ${note}`);
          }
        },
      });
    } catch (error) {
      fail(proposalId, `${errorText(error)}。アップロードしなかった`, "invalid_response");
      continue;
    }

    // 2. アップロードして記事に結ぶ。アップロード済み・結べた分は kv に覚え、やり直しても二重にしない
    let proposalFailed = false;
    for (const asset of assets) {
      if (signal.aborted) {
        proposalFailed = true;
        break;
      }
      let fileId: number;
      try {
        ({ id: fileId } = await strapi.uploadFile({ name: asset.name, mime: asset.mime, data: asset.data }, signal));
      } catch (error) {
        const failureClass = failureClassOf(error);
        fail(proposalId, `${asset.name} のアップロードに失敗した（${failureClass}）${strapiReasonSuffix(error)}`, failureClass);
        if (failureClass === "auth_failed" || failureClass === "permission_denied") fatalClass = failureClass;
        proposalFailed = true;
        break;
      }
      kv.set(`${FILE_KEY_PREFIX}${proposalId}:${asset.name}`, String(fileId));
      targetIds.push(`asset:${proposalId}:${fileId}`);
      uploadedNames.add(asset.name);
    }
    if (proposalFailed) continue;

    // アイキャッチ・動画・ポスター（manifest v2）。配布ファイルと同じく、上げた分は kv に覚える
    for (const item of mediaPackage.media) {
      if (signal.aborted) {
        proposalFailed = true;
        break;
      }
      let fileId: number;
      try {
        ({ id: fileId } = await strapi.uploadFile(
          { name: item.name, mime: item.mime, data: item.data, ...(item.alternativeText !== undefined ? { alternativeText: item.alternativeText } : {}) },
          signal,
        ));
      } catch (error) {
        const failureClass = failureClassOf(error);
        fail(proposalId, `${item.key} のアップロードに失敗した（${failureClass}）${strapiReasonSuffix(error)}`, failureClass);
        if (failureClass === "auth_failed" || failureClass === "permission_denied") fatalClass = failureClass;
        proposalFailed = true;
        break;
      }
      kv.set(`${FILE_KEY_PREFIX}${proposalId}:${item.key}`, String(fileId));
      // 配布ファイルの印（asset:）と分ける。周の項目の配布ファイルの一覧（cycle/previews.ts）は asset: だけを数える
      targetIds.push(`asset-media:${proposalId}:${item.kind}:${fileId}`);
    }
    if (proposalFailed) continue;

    // 改訂で残す配布ファイルを公開版から下書きに写す（新しい配布ファイルより先に足す）
    const carryKey = (kind: string) => `${ATTACHED_KEY_PREFIX}${proposalId}:carry:${kind}`;
    const pendingCarry = manifest.carry_over.filter((kind) => kv.get(carryKey(kind)) === null);
    if (pendingCarry.length > 0) {
      if (signal.aborted) continue;
      try {
        const missing = await strapi.carryOverBlocks(manifest.article_document_id, pendingCarry, signal);
        for (const kind of pendingCarry) if (!missing.includes(kind)) kv.set(carryKey(kind), "1");
        if (missing.length > 0) {
          fail(proposalId, `引き継ぐ ${missing.join("・")} が公開版の記事に無い`, "invalid_response");
          continue;
        }
      } catch (error) {
        const failureClass = failureClassOf(error);
        fail(proposalId, `公開版の配布ファイル（${pendingCarry.join("・")}）を下書きに引き継げなかった（${failureClass}）${strapiReasonSuffix(error)}`, failureClass);
        if (failureClass === "auth_failed" || failureClass === "permission_denied") fatalClass = failureClass;
        continue;
      }
    }

    // 結べていないファイルを、記事の下書きの blocks の末尾に足す
    for (const file of manifest.files) {
      const fileName = assetFileName(file);
      const fileId = kv.get(`${FILE_KEY_PREFIX}${proposalId}:${fileName}`);
      if (fileId === null || kv.get(`${ATTACHED_KEY_PREFIX}${proposalId}:${fileName}`) !== null) continue;
      if (signal.aborted) {
        proposalFailed = true;
        break;
      }
      try {
        await strapi.attachArticleFile(manifest.article_document_id, Number(fileId), signal);
        kv.set(`${ATTACHED_KEY_PREFIX}${proposalId}:${fileName}`, "1");
      } catch (error) {
        const failureClass = failureClassOf(error);
        fail(proposalId, `${fileName} を記事に結べなかった（${failureClass}）。アップロードは済んでいる${strapiReasonSuffix(error)}`, failureClass);
        if (failureClass === "auth_failed" || failureClass === "permission_denied") fatalClass = failureClass;
        proposalFailed = true;
        break;
      }
    }
    if (proposalFailed) continue;

    // アイキャッチを下書きの cover に結ぶ（manifest の cover が正。既にある cover も置き換える）
    const coverFileId = Number(kv.get(`${FILE_KEY_PREFIX}${proposalId}:${COVER_SOURCE}`));
    if (manifest.cover && Number.isInteger(coverFileId) && coverFileId > 0 && kv.get(`${ATTACHED_KEY_PREFIX}${proposalId}:${COVER_SOURCE}`) === null) {
      if (signal.aborted) continue;
      try {
        await strapi.setArticleCover(manifest.article_document_id, coverFileId, signal);
        kv.set(`${ATTACHED_KEY_PREFIX}${proposalId}:${COVER_SOURCE}`, "1");
      } catch (error) {
        const failureClass = failureClassOf(error);
        fail(proposalId, `${COVER_SOURCE} を記事の cover に結べなかった（${failureClass}）。アップロードは済んでいる${strapiReasonSuffix(error)}`, failureClass);
        if (failureClass === "auth_failed" || failureClass === "permission_denied") fatalClass = failureClass;
        continue;
      }
    }

    // 動画を下書きの blocks の末尾に shared.video として足す（動画とポスターの両方が上がってから）
    const videoFileId = Number(kv.get(`${FILE_KEY_PREFIX}${proposalId}:${VIDEO_SOURCE}`));
    const posterFileId = Number(kv.get(`${FILE_KEY_PREFIX}${proposalId}:${POSTER_SOURCE}`));
    if (manifest.video && !videoAttached && Number.isInteger(videoFileId) && videoFileId > 0 && Number.isInteger(posterFileId) && posterFileId > 0) {
      if (signal.aborted) continue;
      try {
        await strapi.attachArticleVideo(
          manifest.article_document_id,
          {
            fileId: videoFileId,
            posterId: posterFileId,
            title: manifest.video.title,
            description: manifest.video.description,
            transcript: mediaPackage.transcript ?? "",
            durationSeconds: manifest.video.duration_seconds,
          },
          signal,
        );
        kv.set(`${ATTACHED_KEY_PREFIX}${proposalId}:${VIDEO_SOURCE}`, "1");
      } catch (error) {
        const failureClass = failureClassOf(error);
        fail(proposalId, `${VIDEO_SOURCE} を記事に結べなかった（${failureClass}）。アップロードは済んでいる${strapiReasonSuffix(error)}`, failureClass);
        if (failureClass === "auth_failed" || failureClass === "permission_denied") fatalClass = failureClass;
        continue;
      }
    }

    const allDone =
      manifest.files.every((file) => {
        const fileName = assetFileName(file);
        return kv.get(`${ATTACHED_KEY_PREFIX}${proposalId}:${fileName}`) !== null;
      }) &&
      (!manifest.cover || kv.get(`${ATTACHED_KEY_PREFIX}${proposalId}:${COVER_SOURCE}`) !== null) &&
      (!manifest.video || kv.get(`${ATTACHED_KEY_PREFIX}${proposalId}:${VIDEO_SOURCE}`) !== null) &&
      manifest.carry_over.every((kind) => kv.get(carryKey(kind)) !== null);
    if (allDone) {
      kv.set(`${DONE_KEY_PREFIX}${proposalId}`, "1");
      done++;
    }
  }

  const aborted = signal.aborted && !fatalClass;
  const summary = [
    `配布物のアップロード: 完了 ${done}・失敗 ${failed}・PDF を見送った ${pdfSkipped}・動画の書き出し待ち ${videoWaiting}・束ね待ち ${bundleWaiting}（対象 ${dirs.length} 件${excluded > 0 ? `・差し戻しで外した ${excluded} 件` : ""}）`,
    ...notes,
    ...commands,
    aborted ? "停止要求かタイムアウトで残りは次回に回した" : null,
  ]
    .filter((line) => line !== null)
    .join("。");
  // 完了が 1 つも無くて失敗があれば failure、一部なら partial。PDF の見送りだけ（失敗なし）も partial（次回に再試行する）。
  // 動画の書き出し待ち・束ね待ち（人の作業待ち）は success にしない（2026-12-25。レビューの指摘 9。③ が緑で進まないように）:
  // 何も上げていなければ理由つきの skipped、一部でも上げていれば partial
  const waiting = videoWaiting + bundleWaiting;
  if (failed === 0 && !aborted && waiting > 0 && done === 0 && targetIds.length === 0) {
    const reason = `人の作業待ち（動画の書き出し待ち ${videoWaiting}・束ね待ち ${bundleWaiting}）`;
    return { outcome: "skipped", summary, targetIds, skipReason: reason };
  }
  const outcome =
    failed > 0 && done === 0 && targetIds.length === 0 ? "failure" : failed > 0 || pdfSkipped > 0 || aborted || waiting > 0 ? "partial" : "success";
  return {
    outcome,
    summary,
    targetIds,
    failureClass: fatalClass ?? (failed === 0 ? null : firstFailureClass),
  };
};
