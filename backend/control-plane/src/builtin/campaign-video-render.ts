// キャンペーンの動画の書き出し（builtin `campaign-video-render`。2026-12-25。2026-12-29 から夜に自動で起動する。画面の「今すぐ実行」でも動く）。
//
// 作業場の `campaign-assets/<proposal_id>/video/`（hyperframes のプロジェクト。index.html があるもの）を対象に:
//   (a) `video/bgm.prompt.md` があり `video/assets/bgm.mp3` が無ければ、Gemini の Lyria で BGM（instrumental）を作って置く（既にあれば作らない）。
//       GEMINI_API_KEY が無ければ、その一式は BGM も書き出しも見送る（BGM の無い動画を作らない）。
//       生成は 1 回ごとに課金されるので、呼ぶ前に kv に印（proposal の ID と指示文のハッシュ）を書き、BGM を置けたら消す。
//       印が残っている（前回の生成が失敗したか、途中で落ちた）ものは、定期実行では呼ばずに見送る。手の起動はやり直す。
//       指示文を変えれば、定期実行でも 1 回は試す（2026-12-29。夜の自動にしても、失敗した生成を毎晩くり返さないため）。
//   (b) `video/` を一時ディレクトリに写し（シンボリックリンク・公開してはいけない名前・特殊ファイルは拒む。renders/ と、
//       hyperframes のプレビュー・検査が自動で作るキャッシュ〈.hyperframes/ など。TOOL_OWNED_DIRS〉は写さない）、
//       外部への参照（`http://`・`https://`・`ws(s)://`・引用符や `(`・`=` の直後の `//`）が無いことを確かめてから、
//       書き出しのイメージ（CONTROL_VIDEO_RENDER_IMAGE。既定 comegin-video-render:<版>＝上流の hyperframes-renderer の上に onprem/video-render/Dockerfile で
//       root 以外の uid から Chrome を起動できるようにした派生）を `docker run --network none` で動かして `video.mp4` に書き出す。
//       写しの video/assets/gsap.min.js には、同じイメージの中の hyperframes が同梱する GSAP（GSAP_IN_IMAGE）を置く（エージェントの原稿は
//       <script src="assets/gsap.min.js"> で読む。無いと hyperframes が CDN に書き換え、ネットワークなしでは動かない。作業場には置かない）。
//       日本語の字形は、イメージの fonts-noto-cjk（Noto Sans CJK JP）を原稿の @font-face の local() で使う（hyperframes は宣言済みの
//       family を Google Fonts へ取りに行かない。0.10.59 の injectDeterministicFontFaces で確認）。フォントのファイルは置かない。
//   (c) 同じイメージの ffmpeg（ネットワークなし）で `poster.jpg`（1 フレーム）を切り出す。
//   (d) 書き出した mp4 を、同じイメージの ffprobe（ネットワークなし）で確かめる: 映像が H.264・yuv420p・1920x1080、50 MB 以下、先頭が ftyp。
//   書き出しの前に、manifest の duration_seconds から映像のビットレートの上限を決める（設定の CONTROL_VIDEO_MAX_BITRATE を超えない。
//   音声と余裕を引いて 50 MB に収まる値まで下げる。下げても MIN_VIDEO_KBPS に届かない長さは書き出さない。2026-12-25 のレビューの 12）。
//
// 守り（取り決め 6 節）:
//   - エージェントが書いた HTML と JS を Chrome で動かすので、このプロセスでは動かさない。docker の `--network none` の中だけで動かす
//     （localhost の無認証の OpenSEO の /mcp や host-relay に届かせない）。hyperframes の `render --docker` は docker run に --network を
//     渡さない（0.10.59 で確認。既定の bridge で外に出られる）ため使わず、同じイメージを自前の引数で動かす。`--pull never` で取りに行かない。
//   - docker を使うのは CONTROL_VIDEO_RENDER_DOCKER=true のときだけ。false・docker が無い・イメージが無いときは書き出さず、
//     人が端末で実行するコマンド（絶対パス入り）を結果に出す（outcome は skipped）。
//   - コンテナはこのプロセスの uid:gid（--user）・読み取り専用のルート（--read-only。書けるのは --tmpfs の /tmp と /output だけ）・
//     メモリ 4 GB（スワップなし）で動かす（2026-12-25 のレビューの 4・11）。/output（このプロセスの 0700 の一時ディレクトリ）に書けるのは
//     同じ uid だから（chmod 777 にしない）。rootless docker・userns-remap では uid がずれて書けないので、そのときは人が確かめる。
//   - コンテナには環境変数を渡さない（PRODUCER_RESTRICT_PAGE_NETWORK=true・HOME=/tmp・PRODUCER_RENDERS_DIR=/output/renders だけ）。
//     docker の CLI には PATH・HOME と DOCKER_* だけを渡す。
//     API キー・トークンはどこにも渡さない。ログにも結果にも出さない。
//   - 書き出しの結果は、作業場へ一時の名前で書いてから rename で置き換える（置き場のシンボリックリンクをたどらない）。
//     人が実行するコマンドも同じ（mktemp で作った一時の名前へ cp してから mv -fT。2026-12-25 のレビューの 4）。
//   - docker の -v に渡すパスは SAFE_PATH で確かめる（`:` を含むと -v の区切りと誤解される。TMPDIR に依る）。
//   - video.mp4 が video/ のどのファイルより新しければ作り直さない。poster.jpg は video.mp4 より新しければ作り直さない。
//     作り直した動画を Strapi に上げ直すのは campaign-asset-upload の kv の印を消してから（人の判断）。
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, open, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import type { BuiltinHandler, RunResult } from "../context.js";
import type { FailureClass } from "../contract.js";
import { CAMPAIGN_ASSETS_DIR } from "../constants/paths.js";
import { rejectedBundles } from "../cycle/distributable.js";
import { IntegrationError } from "../integrations/http.js";
import { MAX_MUSIC_PROMPT_CHARS, createGeminiClient, generateMusic } from "../integrations/gemini-music.js";
import { resolveMusicModel } from "../models/service.js";
import { logLine } from "../log.js";
import { isManualRun } from "./cycle.js";
import {
  AssetError,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  POSTER_SOURCE,
  VIDEO_SOURCE,
  isForbiddenPublishName,
  isJpeg,
  isMp4,
  readManifest,
} from "./campaign-asset-upload.js";

const TAG = "campaign-video-render";
const PROPOSAL_DIR = /^PRP-\d{4}-\d{4}$/;
const VIDEO_PROJECT_DIR = "video";
const INDEX_FILE = "index.html";
const BGM_PROMPT_FILE = "bgm.prompt.md";
const BGM_DIR = "assets";
const BGM_FILE = "bgm.mp3";
/** BGM の生成を始めて、まだ置けていないことの kv の印（値は指示文の SHA-256） */
const bgmAttemptKey = (proposalId: string) => `${TAG}:bgm-attempt:${proposalId}`;
/**
 * video/ の直下の、原稿ではないディレクトリ。写さず、検査にも新しさの比較にも入れない（人のコマンドでも消す）。
 *   - renders: hyperframes の書き出しの既定の置き場（古い書き出しを中に入れない）
 *   - ほかは hyperframes の preview・check・snapshot・render が自動で作るキャッシュと記録（0.10.59 の APP_OWNED_DIRS と同じ名前）。
 *     プレビューの HTML（.hyperframes/preview/）は hyperframes のランタイムを埋め込んだもので URL を含み、.hyperframes/video-state.json は
 *     書き出しの直後に更新されて video.mp4 より新しくなる（2026-12-27。外部参照の誤検知と、要らない作り直しの原因だった）。
 *     CLI の render は .hyperframes/ の Studio の手動の編集（studio-manual-edits.json など）を読まないので、除いても書き出しは変わらない
 */
const TOOL_OWNED_DIRS: readonly string[] = ["renders", ".hyperframes", ".thumbnails", ".transcode-cache", ".waveform-cache"];

const MAX_PROJECT_FILES = 2000;
const MAX_PROJECT_DEPTH = 8;
const MAX_PROJECT_BYTES = 300 * 1024 * 1024;
const MAX_PROJECT_FILE_BYTES = 100 * 1024 * 1024;
/** 外部参照を探すテキストの拡張子（これ以外でも、先頭に NUL が無い小さなファイルは探す） */
const TEXT_EXTENSIONS = new Set([".html", ".htm", ".js", ".mjs", ".cjs", ".css", ".svg", ".json", ".xml", ".md", ".txt", ".vtt", ".srt"]);
const MAX_SNIFF_BYTES = 8 * 1024;

/**
 * イメージの中の、hyperframes が同梱する GSAP（hyperframes 0.10.59 は gsap 3.15.0。npm install -g の置き場）。
 * イメージ（CONTROL_VIDEO_RENDER_IMAGE）の hyperframes の版を上げたら合わせる
 */
const GSAP_IN_IMAGE = "/usr/local/lib/node_modules/hyperframes/dist/vendor/npm/gsap@3.15.0/dist/gsap.min.js";
const GSAP_VERSION = "3.15.0";
/** 写しに置く GSAP の場所（video/ からの相対） */
export const GSAP_PROJECT_PATH = "assets/gsap.min.js";
const MAX_GSAP_BYTES = 1024 * 1024;

const STDERR_TAIL_CHARS = 400;
const MAX_STDOUT_BYTES = 256 * 1024;
const DOCKER_CHECK_TIMEOUT_MS = 15_000;
const PROBE_TIMEOUT_MS = 120_000;
const POSTER_TIMEOUT_MS = 180_000;
/** 書き出しの打ち切りを、builtin の timeout_sec より少し前にする（後片付けの時間） */
const RENDER_MARGIN_MS = 60_000;
/** 書き出しの並列数（1 つで Chrome 約 256 MB。開発機・オンプレの機械のメモリに合わせて控えめにする） */
const RENDER_WORKERS = "2";
/** コンテナのメモリの上限（スワップなし）。--shm-size の 2 GB と /tmp の tmpfs もこの中に数えられる */
const CONTAINER_MEMORY = "4g";
/** 読み取り専用のルートの中で書ける /tmp（Chrome・fontconfig・hyperframes の一時の置き場。exec は許さない） */
// hyperframes は書き出す前に /tmp の空きを調べ、足りないと始めずに終了コード 1 で止まる。1g では起動の直後の数 KB で空きが 1 GB を割って止まった（2026-12-29）。
// size は上限で、予約ではない（実際に使うのは数 MB。CONTAINER_MEMORY の中に数えられる）
const CONTAINER_TMPFS = "/tmp:rw,noexec,nosuid,nodev,size=2g";
/** 50 MB（MAX_VIDEO_BYTES）のうち映像に回す割合（コンテナの箱・ビットレートの揺れの余裕） */
const VIDEO_SIZE_MARGIN = 0.9;
/** 音声（AAC）に見込むビットレート（kbps。hyperframes の既定より多めに見る） */
const AUDIO_ALLOWANCE_KBPS = 320;
/** これより低い映像のビットレートにしないと 50 MB に収まらない長さは書き出さない（1080p の文字が崩れる） */
const MIN_VIDEO_KBPS = 1000;
const EXPECTED_PIX_FMT = "yuv420p";
const EXPECTED_WIDTH = 1920;
const EXPECTED_HEIGHT = 1080;
/** コマンドに埋め込んでよいパス（シェルの特殊文字を含まない。cycle/commands.ts と同じ） */
const SAFE_PATH = /^\/[A-Za-z0-9._\-/@+~]+$/;
const SAFE_IMAGE = /^[a-z0-9][a-z0-9._/-]{0,127}(?::[A-Za-z0-9._-]{1,128})?(?:@sha256:[a-f0-9]{64})?$/;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type Kind = "file" | "dir" | "symlink" | "other" | null;

async function kindOf(path: string): Promise<Kind> {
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

/** 通常のファイルを読む（O_NOFOLLOW。上限を超えたら AssetError）。mtime も返す */
async function readRegular(path: string, label: string, maxBytes: number): Promise<{ data: Uint8Array; mtimeMs: number }> {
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
    if (info.size > maxBytes) throw new AssetError(`${label} が上限（${Math.floor(maxBytes / 1024 / 1024)} MB）を超えている`);
    const data = new Uint8Array(await handle.readFile());
    if (data.length > maxBytes) throw new AssetError(`${label} が上限（${Math.floor(maxBytes / 1024 / 1024)} MB）を超えている`);
    return { data, mtimeMs: info.mtimeMs };
  } finally {
    await handle.close();
  }
}

/**
 * 作業場（エージェントが書ける場所）の dir/name に書く。一時の名前（O_EXCL）で書いてから rename で置き換える。
 * rename は置き場のシンボリックリンクをたどらない（リンクそのものが置き換わる）。置き場がディレクトリなら AssetError
 */
async function writeIntoWorktree(dir: string, name: string, data: Uint8Array, runId: string): Promise<void> {
  if ((await kindOf(dir)) !== "dir") throw new AssetError(`${dir} がディレクトリでない`);
  const target = join(dir, name);
  const targetKind = await kindOf(target);
  if (targetKind === "dir" || targetKind === "other") throw new AssetError(`${name} の置き場が通常のファイルでない`);
  const temporary = join(dir, `.${name}.${runId}.tmp`);
  await writeFile(temporary, data, { flag: "wx", mode: 0o644 });
  try {
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

// ---------- 外部への参照 ----------

/** SVG・XHTML の名前空間（読み込みではない） */
const W3C_NAMESPACES = /https?:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink|1999\/xhtml|XML\/1998\/namespace|2000\/xmlns\/?)/g;
const SCHEME_URL = /\b(?:https?|wss?|ftp):\/\//i;
/** プロトコル相対の URL（`src="//host"`・`url(//host)`・`srcset="a.png 1x, //host/b.png"`・`= //host`） */
const PROTOCOL_RELATIVE = /(?:["'`(=]|,\s)\s*\/\/[A-Za-z0-9[]/;

/**
 * テキストの中の、外部への参照の種類（無ければ null）。ブロックコメント（`/* *\/`）・HTML のコメント・SVG の名前空間は除く。
 * 行コメント（`// https://…`）は区別しない（エージェントの定義で書かない約束にする）。中身の URL は返さない（結果に出さない）
 */
export function externalReferenceIn(text: string, extension: string): string | null {
  let body = text;
  if ([".js", ".mjs", ".cjs", ".css", ".html", ".htm", ".svg"].includes(extension)) body = body.replace(/\/\*[\s\S]*?\*\//g, " ");
  if ([".html", ".htm", ".svg", ".xml"].includes(extension)) body = body.replace(/<!--[\s\S]*?-->/g, " ");
  body = body.replace(W3C_NAMESPACES, " ");
  if (SCHEME_URL.test(body)) return "http(s)・ws(s)・ftp の URL";
  if (PROTOCOL_RELATIVE.test(body)) return "// で始まる URL";
  return null;
}

function looksBinary(data: Uint8Array): boolean {
  const end = Math.min(data.length, MAX_SNIFF_BYTES);
  for (let index = 0; index < end; index++) if (data[index] === 0) return true;
  return false;
}

interface StagedProject {
  files: number;
  bytes: number;
  newestMtimeMs: number;
  problems: string[];
}

/**
 * video/ を dest（このプロセスの一時ディレクトリ）に写し、外部への参照を確かめる。写したものを docker に読み取り専用で渡す
 * （検査したものと動かすものを同じにする）。dest のディレクトリは 0755・ファイルは 0644（コンテナの利用者が読めるように）
 */
async function stageProject(source: string, dest: string): Promise<StagedProject> {
  const staged: StagedProject = { files: 0, bytes: 0, newestMtimeMs: 0, problems: [] };
  const visit = async (abs: string, out: string, rel: string, depth: number): Promise<void> => {
    if (depth > MAX_PROJECT_DEPTH) {
      staged.problems.push(`${rel}: ディレクトリが深すぎる（${MAX_PROJECT_DEPTH} 階層まで）`);
      return;
    }
    await mkdir(out, { mode: 0o755 });
    await chmod(out, 0o755);
    const entries = await readdir(abs, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const childRel = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (rel === "" && TOOL_OWNED_DIRS.includes(entry.name)) continue;
      // GSAP は書き出しの直前にイメージの版で置き換えるので、作業場のもの（プレビュー用の写し）は写さず検査もしない（新しさの比較にも入れない）
      if (childRel === GSAP_PROJECT_PATH) continue;
      if (isForbiddenPublishName(entry.name)) {
        staged.problems.push(`入れてはいけないファイル: ${childRel}`);
        continue;
      }
      if (entry.isSymbolicLink()) {
        staged.problems.push(`${childRel}: シンボリックリンクは入れられない`);
        continue;
      }
      if (entry.isDirectory()) {
        await visit(join(abs, entry.name), join(out, entry.name), childRel, depth + 1);
        continue;
      }
      if (!entry.isFile()) {
        staged.problems.push(`${childRel}: 通常のファイルでもディレクトリでもない`);
        continue;
      }
      staged.files++;
      if (staged.files > MAX_PROJECT_FILES) throw new AssetError(`video/ のファイルが ${MAX_PROJECT_FILES} 個を超えている`);
      const { data, mtimeMs } = await readRegular(join(abs, entry.name), childRel, MAX_PROJECT_FILE_BYTES);
      staged.bytes += data.length;
      if (staged.bytes > MAX_PROJECT_BYTES) throw new AssetError(`video/ の合計が ${Math.floor(MAX_PROJECT_BYTES / 1024 / 1024)} MB を超えている`);
      staged.newestMtimeMs = Math.max(staged.newestMtimeMs, mtimeMs);
      const extension = extname(entry.name).toLowerCase();
      if (TEXT_EXTENSIONS.has(extension) || (!looksBinary(data) && data.length <= 5 * 1024 * 1024 && !isKnownBinary(extension))) {
        const found = externalReferenceIn(new TextDecoder("utf-8").decode(data), extension);
        if (found) staged.problems.push(`${childRel}: 外部への参照（${found}）がある`);
      }
      await writeFile(join(out, entry.name), data, { flag: "wx", mode: 0o644 });
    }
  };
  await visit(source, dest, "", 0);
  return staged;
}

const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".ico",
  ".woff", ".woff2", ".ttf", ".otf",
  ".mp3", ".wav", ".m4a", ".aac", ".ogg", ".opus", ".flac",
  ".mp4", ".webm", ".mov", ".m4v",
]);
function isKnownBinary(extension: string): boolean {
  return BINARY_EXTENSIONS.has(extension);
}

// ---------- docker ----------

/** docker の CLI に渡す env（許可リスト）。秘密値は渡さない。HOME は docker のコンテキスト（~/.docker）を読むため実ホーム */
function dockerEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin" };
  for (const name of ["HOME", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG"] as const) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  return env;
}

/** コンテナの守りの共通の引数（ネットワークなし・権限なし・取りに行かない） */
const CONTAINER_GUARD_ARGS = [
  "--rm",
  "--pull",
  "never",
  "--network",
  "none",
  "--cap-drop",
  "ALL",
  "--security-opt",
  "no-new-privileges",
  "--pids-limit",
  "4096",
];

/**
 * 守りの引数に、利用者（uid:gid）・読み取り専用のルート・tmpfs の /tmp・メモリの上限を足したもの。
 * user は "uid:gid"（人のコマンドでは置き換え用の印）
 */
function containerArgs(user: string): string[] {
  return [
    ...CONTAINER_GUARD_ARGS,
    "--user",
    user,
    "--read-only",
    "--tmpfs",
    CONTAINER_TMPFS,
    "--memory",
    CONTAINER_MEMORY,
    "--memory-swap",
    CONTAINER_MEMORY,
    "-e",
    "HOME=/tmp",
  ];
}

/** このプロセスの uid:gid（Linux 以外で取れなければ null） */
function processUser(): string | null {
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  return uid === undefined || gid === undefined ? null : `${uid}:${gid}`;
}

/** "4M"・"3500k" を kbps に（形が違えば null） */
export function bitrateKbps(value: string): number | null {
  const match = /^([1-9]\d{0,4})([kM])$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * (match[2] === "M" ? 1000 : 1);
}

/**
 * 映像のビットレートの上限を、長さから決める（50 MB に収める）。設定の値を超えない。
 * 長さが分からなければ設定の値のまま（書き出した後の 50 MB の確認だけで守る）。下げても MIN_VIDEO_KBPS に届かなければ error
 */
export function videoBitrateFor(configured: string, durationSeconds: number | null): { bitrate: string; lowered: boolean } | { error: string } {
  const configuredKbps = bitrateKbps(configured);
  if (configuredKbps === null) return { error: `CONTROL_VIDEO_MAX_BITRATE（${configured}）の形が違う` };
  if (durationSeconds === null || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return { bitrate: configured, lowered: false };
  const budgetKbps = Math.floor((MAX_VIDEO_BYTES * 8 * VIDEO_SIZE_MARGIN) / durationSeconds / 1000) - AUDIO_ALLOWANCE_KBPS;
  if (budgetKbps < MIN_VIDEO_KBPS) {
    return {
      error: `動画の長さ（${durationSeconds} 秒）では、映像を ${MIN_VIDEO_KBPS}k 以上にすると ${Math.floor(MAX_VIDEO_BYTES / 1024 / 1024)} MB に収まらない（収まるのは ${budgetKbps}k まで）。動画を短くする`,
    };
  }
  return budgetKbps < configuredKbps ? { bitrate: `${budgetKbps}k`, lowered: true } : { bitrate: configured, lowered: false };
}

interface DockerRun {
  code: number | null;
  timedOut: boolean;
  stdout: Buffer;
  /** stdout が MAX_STDOUT_BYTES を超えた（超えた分は捨てた） */
  stdoutTruncated: boolean;
  stderrTail: string;
}

async function runDocker(
  args: string[],
  options: { timeoutMs: number; signal: AbortSignal; containerName?: string; captureStdout?: boolean; maxStdoutBytes?: number },
): Promise<DockerRun> {
  const child = spawn("docker", args, { env: dockerEnv(), stdio: ["ignore", options.captureStdout ? "pipe" : "ignore", "pipe"] });
  const stdoutChunks: Buffer[] = [];
  let stdoutBytes = 0;
  let stdoutTruncated = false;
  let stderrTail = "";
  const maxStdout = options.maxStdoutBytes ?? MAX_STDOUT_BYTES;
  child.stdout?.on("data", (chunk: Buffer) => {
    stdoutBytes += chunk.length;
    if (stdoutBytes <= maxStdout) stdoutChunks.push(chunk);
    else stdoutTruncated = true;
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-STDERR_TAIL_CHARS);
  });
  let timedOut = false;
  const stop = () => {
    // CLI を止めてもコンテナは止まらないので、名前で止める（--rm で消える）
    if (options.containerName) execFile("docker", ["kill", options.containerName], { env: dockerEnv(), timeout: DOCKER_CHECK_TIMEOUT_MS }, () => {});
    child.kill("SIGTERM");
  };
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, options.timeoutMs);
  options.signal.addEventListener("abort", stop, { once: true });
  const code = await new Promise<number | null>((resolve) => {
    child.once("error", () => resolve(-1));
    child.once("close", (exitCode) => resolve(exitCode));
  });
  clearTimeout(timer);
  options.signal.removeEventListener("abort", stop);
  return { code, timedOut: timedOut || options.signal.aborted, stdout: Buffer.concat(stdoutChunks), stdoutTruncated, stderrTail };
}

/** docker が使えて、イメージが手元にあるか。使えなければ理由 */
async function dockerReadiness(image: string, signal: AbortSignal): Promise<string | null> {
  const server = await runDocker(["version", "--format", "{{.Server.Version}}"], { timeoutMs: DOCKER_CHECK_TIMEOUT_MS, signal, captureStdout: true });
  if (server.code !== 0) return "docker を使えない（docker が無い・デーモンが動いていない・docker グループに入っていない）";
  const inspect = await runDocker(["image", "inspect", "--format", "{{.Id}}", image], { timeoutMs: DOCKER_CHECK_TIMEOUT_MS, signal, captureStdout: true });
  if (inspect.code !== 0) return `イメージ ${image} が手元に無い（ネットワークのある所で hyperframes render --docker を信頼できるプロジェクトで 1 回実行して上流の hyperframes-renderer を作り、リポジトリのルートで docker build --pull=false --network none -t ${image} onprem/video-render で派生を作る。setup/manual-steps.md の 7.13 の 5）`;
  return null;
}

/** イメージの中の GSAP を取り出す（ネットワークなし）。GSAP の本体か（先頭の版の印・大きさ）を確かめる。取れなければ理由 */
async function gsapFromImage(image: string, user: string, signal: AbortSignal): Promise<{ data: Buffer } | { error: string }> {
  const run = await runDocker(["run", ...containerArgs(user), "--entrypoint", "cat", image, GSAP_IN_IMAGE], {
    timeoutMs: DOCKER_CHECK_TIMEOUT_MS * 4,
    signal,
    captureStdout: true,
    maxStdoutBytes: MAX_GSAP_BYTES,
  });
  if (run.code !== 0) return { error: `イメージの中に GSAP（${GSAP_IN_IMAGE}）が無い（イメージの hyperframes の版を確かめる）` };
  if (run.stdoutTruncated || run.stdout.length === 0) return { error: "イメージの中の GSAP の大きさが想定と違う" };
  if (!run.stdout.subarray(0, 200).toString("utf8").includes(`GSAP ${GSAP_VERSION}`)) return { error: `イメージの中の GSAP が ${GSAP_VERSION} でない` };
  return { data: run.stdout };
}

/** 書き出しの引数（hyperframes の render のイメージの ENTRYPOINT は hf-render。/project の index.html を /output/video.mp4 に） */
function renderArgs(input: { image: string; projectDir: string; outputDir: string; maxBitrate: string; user: string; containerName?: string }): string[] {
  return [
    "run",
    ...containerArgs(input.user),
    ...(input.containerName ? ["--name", input.containerName] : []),
    "--shm-size=2g",
    "-e",
    "PRODUCER_RESTRICT_PAGE_NETWORK=true",
    // 既定の置き場（イメージの node_modules の中）は読み取り専用なので、書ける /output に向ける（hyperframes の --debug と同じ置き方）
    "-e",
    "PRODUCER_RENDERS_DIR=/output/renders",
    "-v",
    `${input.projectDir}:/project:ro`,
    "-v",
    `${input.outputDir}:/output`,
    input.image,
    "/project",
    "--output",
    `/output/${VIDEO_SOURCE}`,
    "--format",
    "mp4",
    "--quality",
    "looks",
    "--max-bitrate",
    input.maxBitrate,
    "--workers",
    RENDER_WORKERS,
    "--no-browser-gpu",
    "--no-best-effort",
    "--strict",
    "--refuse-outside-files",
    "--quiet",
  ];
}

function posterArgs(input: { image: string; outputDir: string; second: number; user: string; containerName?: string }): string[] {
  return [
    "run",
    ...containerArgs(input.user),
    ...(input.containerName ? ["--name", input.containerName] : []),
    "--entrypoint",
    "ffmpeg",
    "-v",
    `${input.outputDir}:/output`,
    input.image,
    "-v",
    "error",
    "-y",
    "-ss",
    String(input.second),
    "-i",
    `/output/${VIDEO_SOURCE}`,
    "-frames:v",
    "1",
    "-q:v",
    "2",
    `/output/${POSTER_SOURCE}`,
  ];
}

function probeArgs(input: { image: string; outputDir: string; user: string; containerName?: string }): string[] {
  return [
    "run",
    ...containerArgs(input.user),
    ...(input.containerName ? ["--name", input.containerName] : []),
    "--entrypoint",
    "ffprobe",
    "-v",
    `${input.outputDir}:/output:ro`,
    input.image,
    "-v",
    "error",
    "-show_entries",
    "stream=codec_type,codec_name,width,height,pix_fmt:format=duration",
    "-of",
    "json",
    `/output/${VIDEO_SOURCE}`,
  ];
}

const shellQuote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

/** ポスターを切り出す位置（動画の 1/4。1 秒以上、終わりの 0.5 秒前まで） */
function posterSecond(durationSeconds: number | null): number {
  if (durationSeconds === null || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return 3;
  const second = Math.max(1, Math.round(durationSeconds * 0.25 * 10) / 10);
  return Math.max(0, Math.min(second, Math.floor((durationSeconds - 0.5) * 10) / 10));
}

/** 人のコマンドで、端末の利用者の uid:gid に置き換える印 */
const USER_PLACEHOLDER = "@USER@";
const HUMAN_USER = '"$(id -u):$(id -g)"';

/**
 * 人が端末で実行するコマンド（作業場の video/ を一時ディレクトリに写して GSAP を足し、読み取り専用で渡す。一時ディレクトリ〈0700〉に書き出してから、
 * 作業場の同じディレクトリに mktemp で作った一時の名前へ cp し、mv -fT で置き換える〈置き場のシンボリックリンクをたどらない〉）
 */
function humanCommand(input: { image: string; videoDir: string; proposalDir: string; maxBitrate: string; durationSeconds: number | null }): string | null {
  if (!SAFE_PATH.test(input.videoDir) || !SAFE_PATH.test(input.proposalDir) || !SAFE_IMAGE.test(input.image)) return null;
  const out = '"$OUT"';
  const render = renderArgs({ image: input.image, projectDir: "@PROJ@", outputDir: "@OUT@", maxBitrate: input.maxBitrate, user: USER_PLACEHOLDER })
    .map((arg) =>
      arg === USER_PLACEHOLDER
        ? HUMAN_USER
        : arg.startsWith("@OUT@")
          ? `${out}${arg.slice("@OUT@".length)}`
          : arg.startsWith("@PROJ@")
            ? `"$PROJ"${arg.slice("@PROJ@".length)}`
            : arg.includes("/") || arg.includes("=")
              ? shellQuote(arg)
              : arg,
    )
    .join(" ");
  const poster = posterArgs({ image: input.image, outputDir: "@OUT@", second: posterSecond(input.durationSeconds), user: USER_PLACEHOLDER })
    .map((arg) =>
      arg === USER_PLACEHOLDER
        ? HUMAN_USER
        : arg.startsWith("@OUT@")
          ? `${out}${arg.slice("@OUT@".length)}`
          : arg.includes("/") || arg.includes("=")
            ? shellQuote(arg)
            : arg,
    )
    .join(" ");
  const dir = shellQuote(input.proposalDir);
  const gsapTarget = `"$PROJ/${GSAP_PROJECT_PATH}"`;
  return [
    'PROJ="$(mktemp -d)"',
    `cp -R ${shellQuote(input.videoDir)}/. "$PROJ"/`,
    `rm -rf ${TOOL_OWNED_DIRS.map((name) => `"$PROJ/${name}"`).join(" ")}`,
    'mkdir -p "$PROJ/assets"',
    `rm -f ${gsapTarget}`,
    `docker run --rm --pull never --network none --user ${HUMAN_USER} --read-only --entrypoint cat ${input.image} ${GSAP_IN_IMAGE} > ${gsapTarget}`,
    'chmod -R a+rX "$PROJ"',
    // 0700 のまま（コンテナは同じ uid で動くので書ける）
    'OUT="$(mktemp -d)"',
    `docker ${render}`,
    `docker ${poster}`,
    `TV="$(mktemp -p ${dir} .${VIDEO_SOURCE}.XXXXXX)"`,
    `cp "$OUT/${VIDEO_SOURCE}" "$TV"`,
    'chmod 644 "$TV"',
    `mv -fT "$TV" ${shellQuote(join(input.proposalDir, VIDEO_SOURCE))}`,
    `TP="$(mktemp -p ${dir} .${POSTER_SOURCE}.XXXXXX)"`,
    `cp "$OUT/${POSTER_SOURCE}" "$TP"`,
    'chmod 644 "$TP"',
    `mv -fT "$TP" ${shellQuote(join(input.proposalDir, POSTER_SOURCE))}`,
    'rm -rf "$PROJ" "$OUT"',
  ].join(" && ");
}

interface ProbeResult {
  problems: string[];
  notes: string[];
  durationSeconds: number | null;
}

/** ffprobe の JSON を確かめる（映像が H.264・yuv420p・1920x1080。音声は AAC か無し） */
export function checkProbe(json: string): ProbeResult {
  const result: ProbeResult = { problems: [], notes: [], durationSeconds: null };
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    result.problems.push("ffprobe の結果を読めない");
    return result;
  }
  const record = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  const streams = Array.isArray(record.streams) ? record.streams.filter((s): s is Record<string, unknown> => typeof s === "object" && s !== null) : [];
  const video = streams.find((stream) => stream.codec_type === "video");
  if (!video) result.problems.push("映像が無い");
  else {
    if (video.codec_name !== "h264") result.problems.push(`映像が H.264 でない（${String(video.codec_name)}）`);
    // yuv420p でないと Safari・iOS・古い Android で再生できない（yuv444p・yuvj420p など）
    if (video.pix_fmt !== EXPECTED_PIX_FMT) result.problems.push(`映像の画素の形式が ${EXPECTED_PIX_FMT} でない（${String(video.pix_fmt)}）`);
    if (video.width !== EXPECTED_WIDTH || video.height !== EXPECTED_HEIGHT) {
      result.problems.push(`映像の大きさが ${EXPECTED_WIDTH}x${EXPECTED_HEIGHT} でない（${String(video.width)}x${String(video.height)}）`);
    }
  }
  const audio = streams.filter((stream) => stream.codec_type === "audio");
  if (audio.length === 0) result.notes.push("音声が無い（BGM を入れていない）");
  else if (audio.some((stream) => stream.codec_name !== "aac")) result.problems.push("音声が AAC でない");
  const format = typeof record.format === "object" && record.format !== null ? (record.format as Record<string, unknown>) : {};
  const duration = Number(format.duration);
  if (Number.isFinite(duration) && duration > 0) result.durationSeconds = duration;
  return result;
}

// ---------- builtin ----------

/** 作業場の campaign-assets/ の下の、video/index.html のある proposal のディレクトリ名（昇順） */
async function listVideoProjects(root: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const names: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !PROPOSAL_DIR.test(entry.name)) continue;
    if ((await kindOf(join(root, entry.name, VIDEO_PROJECT_DIR))) !== "dir") continue;
    if ((await kindOf(join(root, entry.name, VIDEO_PROJECT_DIR, INDEX_FILE))) !== "file") continue;
    names.push(entry.name);
  }
  return names.sort();
}

function failureClassOf(error: unknown): FailureClass {
  return error instanceof IntegrationError ? error.failureClass : "invalid_response";
}

export const campaignVideoRender: BuiltinHandler = async (input): Promise<RunResult> => {
  const { ctx, runId, signal, timeoutSec } = input;
  const { config } = ctx;
  const manual = isManualRun(input);
  const started = Date.now();
  const deadline = started + timeoutSec * 1000 - RENDER_MARGIN_MS;
  const root = join(config.worktree, CAMPAIGN_ASSETS_DIR);
  const found = await listVideoProjects(root);
  // 差し戻した一式は書き出さない（BGM の生成の費用も出さない）
  const rejected = rejectedBundles(ctx.cycles);
  const projects = found.filter((name) => !rejected.has(name));
  const excluded = found.length - projects.length;
  if (projects.length === 0) {
    const note = excluded > 0 ? `（差し戻しで外した ${excluded} 件）` : "";
    return { outcome: "success", summary: `書き出す動画のプロジェクト（campaign-assets/<PRP>/video/index.html）は無かった${note}`, targetIds: [] };
  }

  const { image, maxBitrate } = config.videoRender;
  const notes: string[] = [];
  const commands: string[] = [];
  const targetIds: string[] = [];
  let rendered = 0;
  let posterOnly = 0;
  let upToDate = 0;
  let failed = 0;
  let waiting = 0;
  // BGM のモデル: 監視アプリの「実行モデル」の画面の選択 → 環境変数 CONTROL_MUSIC_MODEL（無ければ既定 lyria-4）。2026-12-27。
  // 1 回の実行の途中で画面の選択が変わっても、同じ回の一式はすべて同じモデルで作る（最初に 1 回だけ決める）
  const musicModel = config.gemini ? (resolveMusicModel(ctx.models, config) ?? config.gemini.musicModel) : null;
  let musicGenerated = false;
  let bgmHeld = false;
  let firstFailureClass: FailureClass | null = null;
  let dockerChecked: string | null | undefined;

  const fail = (proposalId: string, reason: string, failureClass: FailureClass) => {
    failed++;
    firstFailureClass ??= failureClass;
    notes.push(`${proposalId}: ${reason}`);
    logLine("WARN", TAG, `${proposalId}: ${reason}`, runId);
  };

  for (const [index, proposalId] of projects.entries()) {
    if (signal.aborted) break;
    const proposalDir = join(root, proposalId);
    const videoDir = join(proposalDir, VIDEO_PROJECT_DIR);

    // manifest の動画の長さ（あれば。ポスターの位置と長さの突き合わせに使う。無い・誤りは書き出しを止めない）
    let manifestDuration: number | null = null;
    try {
      manifestDuration = (await readManifest(proposalDir)).video?.duration_seconds ?? null;
    } catch {
      manifestDuration = null;
    }

    // (a) BGM
    const promptKind = await kindOf(join(videoDir, BGM_PROMPT_FILE));
    const bgmDir = join(videoDir, BGM_DIR);
    const bgmKind = await kindOf(join(bgmDir, BGM_FILE));
    if (bgmKind !== null && bgmKind !== "file") {
      fail(proposalId, `video/${BGM_DIR}/${BGM_FILE} が通常のファイルでない`, "invalid_response");
      continue;
    }
    if (promptKind === "file" && bgmKind === null) {
      if (!config.gemini || !musicModel) {
        waiting++;
        notes.push(`${proposalId}: BGM の指示（${BGM_PROMPT_FILE}）があるが GEMINI_API_KEY が無いため、BGM と書き出しを見送った`);
        continue;
      }
      try {
        const { data } = await readRegular(join(videoDir, BGM_PROMPT_FILE), BGM_PROMPT_FILE, MAX_MUSIC_PROMPT_CHARS * 4);
        const prompt = new TextDecoder("utf-8").decode(data);
        const promptHash = createHash("sha256").update(prompt.trim()).digest("hex");
        if (!manual && ctx.kv.get(bgmAttemptKey(proposalId)) === promptHash) {
          waiting++;
          bgmHeld = true;
          notes.push(
            `${proposalId}: BGM の生成が前回できていないため、定期実行では呼ばずに BGM と書き出しを見送った（生成は 1 回ごとに課金される）。原因を確かめて、手で起動するとやり直す（${BGM_PROMPT_FILE} を変えれば、次の定期実行でも 1 回試す）`,
          );
          continue;
        }
        const client = createGeminiClient(config.gemini.apiKey);
        musicGenerated = true;
        // 呼ぶ前に印を書く（途中で落ちても、定期実行が呼び直さない）
        ctx.kv.set(bgmAttemptKey(proposalId), promptHash);
        const music = await generateMusic(client, prompt, musicModel, signal);
        const assetsKind = await kindOf(bgmDir);
        if (assetsKind === null) await mkdir(bgmDir);
        else if (assetsKind !== "dir") throw new AssetError(`video/${BGM_DIR} がディレクトリでない`);
        await writeIntoWorktree(bgmDir, BGM_FILE, music, runId);
        ctx.kv.delete(bgmAttemptKey(proposalId));
        notes.push(`${proposalId}: BGM を作った（${musicModel}・${Math.round(music.length / 1024)} KB）`);
      } catch (error) {
        fail(proposalId, `BGM を作れなかった（${error instanceof IntegrationError ? error.message : errorText(error)}）`, failureClassOf(error));
        continue;
      }
    } else if (promptKind !== null && promptKind !== "file") {
      fail(proposalId, `video/${BGM_PROMPT_FILE} が通常のファイルでない`, "invalid_response");
      continue;
    }

    // (b) 写して検査する
    const base = await mkdtemp(join(tmpdir(), "campaign-video-"));
    try {
      const stageDir = join(base, "project");
      const outDir = join(base, "out");
      let staged: StagedProject;
      try {
        staged = await stageProject(videoDir, stageDir);
      } catch (error) {
        fail(proposalId, `video/ を写せなかった（${errorText(error)}）`, "invalid_response");
        continue;
      }
      if (staged.problems.length > 0) {
        fail(proposalId, `video/ に書き出せないものがある（${staged.problems.slice(0, 5).join(" / ")}）。書き出さなかった`, "invalid_response");
        continue;
      }

      // 作り直しが要るか（video.mp4 が video/ のどのファイルより新しければ要らない）
      const videoOut = join(proposalDir, VIDEO_SOURCE);
      const posterOut = join(proposalDir, POSTER_SOURCE);
      const videoKind = await kindOf(videoOut);
      const posterKind = await kindOf(posterOut);
      if ((videoKind !== null && videoKind !== "file") || (posterKind !== null && posterKind !== "file")) {
        fail(proposalId, `${VIDEO_SOURCE} か ${POSTER_SOURCE} の置き場が通常のファイルでない`, "invalid_response");
        continue;
      }
      const videoMtime = videoKind === "file" ? (await lstat(videoOut)).mtimeMs : 0;
      const posterMtime = posterKind === "file" ? (await lstat(posterOut)).mtimeMs : 0;
      const renderNeeded = videoKind === null || videoMtime <= staged.newestMtimeMs;
      const posterNeeded = renderNeeded || posterKind === null || posterMtime < videoMtime;
      if (!renderNeeded && !posterNeeded) {
        upToDate++;
        continue;
      }

      // 映像のビットレートの上限を長さから決める（50 MB に収まらない長さは書き出す前に止める）
      // （ポスターだけのときも、人のコマンドは書き出しからやり直すので、同じ値を使う）
      const decided = videoBitrateFor(maxBitrate, manifestDuration);
      const bitrate = "error" in decided ? maxBitrate : decided.bitrate;
      if (renderNeeded) {
        if ("error" in decided) {
          fail(proposalId, `${decided.error}。書き出さなかった`, "invalid_response");
          continue;
        }
        if (decided.lowered) notes.push(`${proposalId}: 50 MB に収めるため、映像のビットレートの上限を ${maxBitrate} から ${bitrate} に下げた`);
        if (manifestDuration === null) notes.push(`${proposalId}: manifest に動画の長さが無いため、ビットレートを長さで決めていない（書き出した後の 50 MB の確認だけで守る）`);
      }

      // 書き出す手段（docker を使わない設定・docker が無い・イメージが無いなら、人のコマンドを出す）
      if (dockerChecked === undefined) {
        dockerChecked = config.videoRender.docker ? await dockerReadiness(image, signal) : "CONTROL_VIDEO_RENDER_DOCKER が true でない";
      }
      if (dockerChecked !== null) {
        waiting++;
        const command = humanCommand({ image, videoDir, proposalDir, maxBitrate: bitrate, durationSeconds: manifestDuration });
        commands.push(
          command
            ? `${proposalId}: 書き出しは人が端末で行う（${dockerChecked}）。外部への参照が無いことは、この実行で確かめた時点の作業場の video/ の内容について確かめた（実行するまでに書き換えられていれば、その分は確かめていない。2026-12-25。最終レビューの L2）。実行するコマンド: ${command}`
            : `${proposalId}: 書き出しは人が端末で行う（${dockerChecked}）。パスかイメージ名に使えない文字があるため、コマンドを出せない`,
        );
        continue;
      }

      // -v に渡すパス（`:` などを含むと -v の区切りと誤解される。TMPDIR に依る）
      if (!SAFE_PATH.test(stageDir) || !SAFE_PATH.test(outDir)) {
        fail(proposalId, "一時ディレクトリのパスに docker の -v に渡せない文字がある（TMPDIR を確かめる）。書き出さなかった", "invalid_response");
        continue;
      }
      const user = processUser();
      if (user === null) {
        fail(proposalId, "このプロセスの uid・gid が取れない（Linux で動かす）。書き出さなかった", "invalid_response");
        continue;
      }
      // 0700 のまま。コンテナはこのプロセスと同じ uid:gid で動くので書ける（ほかの利用者は届かない）
      await mkdir(outDir, { mode: 0o700 });
      const name = (step: string) => `comegin-video-${runId.toLowerCase()}-${index}-${step}`;
      let durationSeconds: number | null = manifestDuration;

      if (renderNeeded) {
        // 写しに GSAP を置く（エージェントが同じ名前のファイルを置いていても、イメージの版で置き換える）
        const gsap = await gsapFromImage(image, user, signal);
        if ("error" in gsap) {
          fail(proposalId, gsap.error, "invalid_response");
          continue;
        }
        await mkdir(join(stageDir, "assets"), { recursive: true, mode: 0o755 });
        await rm(join(stageDir, ...GSAP_PROJECT_PATH.split("/")), { force: true });
        await writeFile(join(stageDir, ...GSAP_PROJECT_PATH.split("/")), gsap.data, { flag: "wx", mode: 0o644 });
        const timeoutMs = Math.max(60_000, deadline - Date.now());
        const run = await runDocker(renderArgs({ image, projectDir: stageDir, outputDir: outDir, maxBitrate: bitrate, user, containerName: name("render") }), {
          timeoutMs,
          signal,
          containerName: name("render"),
        });
        if (run.code !== 0) {
          logLine("WARN", TAG, `${proposalId}: 書き出しが失敗: code=${run.code} stderr(末尾)=${run.stderrTail}`, runId);
          fail(proposalId, run.timedOut ? "書き出しが時間切れか停止要求で止まった" : `書き出しが失敗した（終了コード ${run.code}。ログを見る）`, run.timedOut ? "timeout" : "invalid_response");
          continue;
        }
        // (d) 確かめる
        let video: Uint8Array;
        try {
          video = (await readRegular(join(outDir, VIDEO_SOURCE), VIDEO_SOURCE, MAX_VIDEO_BYTES)).data;
          if (!isMp4(video)) throw new AssetError(`${VIDEO_SOURCE} が mp4（先頭の ftyp）でない`);
        } catch (error) {
          fail(proposalId, `書き出した動画を使えない（${errorText(error)}）`, "invalid_response");
          continue;
        }
        const probe = await runDocker(probeArgs({ image, outputDir: outDir, user, containerName: name("probe") }), {
          timeoutMs: PROBE_TIMEOUT_MS,
          signal,
          containerName: name("probe"),
          captureStdout: true,
        });
        if (probe.code !== 0) {
          logLine("WARN", TAG, `${proposalId}: ffprobe が失敗: code=${probe.code} stderr(末尾)=${probe.stderrTail}`, runId);
          fail(proposalId, "書き出した動画を ffprobe で確かめられなかった", probe.timedOut ? "timeout" : "invalid_response");
          continue;
        }
        const checked = checkProbe(probe.stdout.toString("utf8"));
        if (checked.problems.length > 0) {
          fail(proposalId, `書き出した動画が取り決めに合わない（${checked.problems.join(" / ")}）。作業場に置かなかった`, "invalid_response");
          continue;
        }
        durationSeconds = checked.durationSeconds ?? durationSeconds;
        if (manifestDuration !== null && checked.durationSeconds !== null && Math.abs(checked.durationSeconds - manifestDuration) > 2) {
          notes.push(`${proposalId}: 動画の長さ（${checked.durationSeconds.toFixed(1)} 秒）が manifest の duration_seconds（${manifestDuration}）と 2 秒以上違う`);
        }
        notes.push(...checked.notes.map((note) => `${proposalId}: ${note}`));
        try {
          await writeIntoWorktree(proposalDir, VIDEO_SOURCE, video, runId);
        } catch (error) {
          fail(proposalId, `${VIDEO_SOURCE} を作業場に置けなかった（${errorText(error)}）`, "invalid_response");
          continue;
        }
      } else {
        // 動画は新しい。ポスターだけ作り直すので、作業場の動画を写す
        try {
          const { data } = await readRegular(videoOut, VIDEO_SOURCE, MAX_VIDEO_BYTES);
          await writeFile(join(outDir, VIDEO_SOURCE), data, { flag: "wx", mode: 0o644 });
        } catch (error) {
          fail(proposalId, `${VIDEO_SOURCE} を読めなかった（${errorText(error)}）`, "invalid_response");
          continue;
        }
      }

      // (c) ポスター
      const poster = await runDocker(posterArgs({ image, outputDir: outDir, second: posterSecond(durationSeconds), user, containerName: name("poster") }), {
        timeoutMs: POSTER_TIMEOUT_MS,
        signal,
        containerName: name("poster"),
      });
      if (poster.code !== 0) {
        logLine("WARN", TAG, `${proposalId}: ポスターの切り出しが失敗: code=${poster.code} stderr(末尾)=${poster.stderrTail}`, runId);
        fail(proposalId, `${POSTER_SOURCE} を作れなかった${renderNeeded ? "（動画は作業場に置いた）" : ""}`, poster.timedOut ? "timeout" : "invalid_response");
        if (renderNeeded) rendered++;
        continue;
      }
      try {
        const { data } = await readRegular(join(outDir, POSTER_SOURCE), POSTER_SOURCE, MAX_IMAGE_BYTES);
        if (!isJpeg(data)) throw new AssetError(`${POSTER_SOURCE} が JPEG でない`);
        await writeIntoWorktree(proposalDir, POSTER_SOURCE, data, runId);
      } catch (error) {
        fail(proposalId, `${POSTER_SOURCE} を作業場に置けなかった（${errorText(error)}）`, "invalid_response");
        if (renderNeeded) rendered++;
        continue;
      }
      if (renderNeeded) rendered++;
      else posterOnly++;
      targetIds.push(`campaign-video:${proposalId}`);
    } finally {
      // コンテナはこのプロセスと同じ uid で動くので、中で作られたファイルも消せる。消せなければログにだけ残す
      await rm(base, { recursive: true, force: true }).catch((error: unknown) => {
        logLine("WARN", TAG, `${proposalId}: 一時ディレクトリを消せなかった（${errorText(error)}）`, runId);
      });
    }
  }

  const aborted = signal.aborted;
  const summary = [
    `動画の書き出し: 書き出した ${rendered}・ポスターだけ作り直した ${posterOnly}・最新のまま ${upToDate}・人の作業待ち ${waiting}・失敗 ${failed}（対象 ${projects.length} 件${excluded > 0 ? `・差し戻しで外した ${excluded} 件` : ""}）`,
    ...notes,
    ...commands,
    aborted ? "停止要求かタイムアウトで残りは次回に回した" : null,
  ]
    .filter((line) => line !== null)
    .join("。");
  const done = rendered + posterOnly;
  const outcome: RunResult["outcome"] =
    failed > 0
      ? done === 0 && waiting === 0
        ? "failure"
        : "partial"
      : waiting > 0 || aborted
        ? done > 0
          ? "partial"
          : "skipped"
        : "success";
  return {
    outcome,
    summary,
    targetIds,
    ...(outcome === "skipped"
      ? { skipReason: dockerChecked ?? (bgmHeld ? "BGM の生成が前回できていない（手で起動するとやり直す）" : "BGM の設定（GEMINI_API_KEY）が無い") }
      : {}),
    failureClass: failed > 0 ? firstFailureClass : aborted ? "timeout" : null,
    model: musicGenerated ? musicModel : null,
  };
};
