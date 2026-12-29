// builtin campaign-video-render（キャンペーンの動画の書き出し。2026-12-25）の単体テスト。
// docker（node:child_process の spawn・execFile）と Gemini の BGM（integrations/gemini-music）は差し替え、実 docker・実ネットワークに繋がない。
// ファイルは一時ディレクトリ（作業場の写し）だけに置く。
import { EventEmitter } from "node:events";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BuiltinInput } from "../../src/context.js";
import { IntegrationError } from "../../src/integrations/http.js";
import { toIsoJst } from "../../src/time.js";
import { makeConfig, makeCtx, makeJob, seedBundleItem, tempDir, writeAt } from "../helpers/runner.js";

// ---------- 差し替え ----------

type DockerReply = { code?: number | null; stdout?: string | Buffer; stderr?: string; hang?: boolean };
type DockerKind = "version" | "inspect" | "gsap" | "render" | "probe" | "poster" | "other";

const state = vi.hoisted(() => ({
  calls: [] as { cmd: string; args: string[]; env: NodeJS.ProcessEnv }[],
  killed: [] as string[][],
  spawnImpl: null as null | ((cmd: string, args: string[], options: { env: NodeJS.ProcessEnv }) => unknown),
}));
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return {
    ...actual,
    spawn: vi.fn((cmd: string, args: string[], options: { env: NodeJS.ProcessEnv }) => {
      state.calls.push({ cmd, args: [...args], env: { ...options.env } });
      return state.spawnImpl!(cmd, args, options);
    }),
    execFile: vi.fn((_cmd: string, args: string[], _options: unknown, callback?: (e: Error | null) => void) => {
      state.killed.push([...args]);
      callback?.(null);
    }),
  };
});

const music = vi.hoisted(() => ({
  createGeminiClient: vi.fn((_key: string) => ({ fake: true })),
  generateMusic: vi.fn(async (): Promise<Uint8Array> => Uint8Array.from([0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0])),
}));
vi.mock("../../src/integrations/gemini-music.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/integrations/gemini-music.js")>()),
  createGeminiClient: music.createGeminiClient,
  generateMusic: music.generateMusic,
}));

const { bitrateKbps, campaignVideoRender, checkProbe, externalReferenceIn, videoBitrateFor, GSAP_PROJECT_PATH } = await import(
  "../../src/builtin/campaign-video-render.js"
);

// ---------- 偽の docker ----------

const RUN_ID = "01K6PZ3T8Q4M2N7R9S5V1W3X6Y";
const PRP = "PRP-2026-0007";
const IMAGE = "comegin-video-render:0.10.59";
const GSAP_BODY = "/*!\n * GSAP 3.15.0\n * https://gsap.com\n */\nvar gsap={};\n";
const MP4 = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
const probeJson = (overrides: { video?: Record<string, unknown>; audio?: Record<string, unknown>[] | null; duration?: string } = {}) =>
  JSON.stringify({
    streams: [
      { codec_type: "video", codec_name: "h264", width: 1920, height: 1080, pix_fmt: "yuv420p", ...overrides.video },
      ...(overrides.audio === null ? [] : (overrides.audio ?? [{ codec_type: "audio", codec_name: "aac" }])),
    ],
    format: { duration: overrides.duration ?? "90.0" },
  });

function kindOfCall(args: string[]): DockerKind {
  if (args[0] === "version") return "version";
  if (args[0] === "image") return "inspect";
  if (args[0] !== "run") return "other";
  const at = args.indexOf("--entrypoint");
  const entrypoint = at >= 0 ? args[at + 1] : null;
  if (entrypoint === "cat") return "gsap";
  if (entrypoint === "ffprobe") return "probe";
  if (entrypoint === "ffmpeg") return "poster";
  return "render";
}
const volume = (args: string[], target: string): string | null => {
  for (const arg of args) {
    const match = new RegExp(`^(.*):${target}(?::ro)?$`).exec(arg);
    if (match) return match[1]!;
  }
  return null;
};

/** 写しの中身（書き出しの瞬間に記録する。相対パスの一覧） */
let stagedListing: string[] = [];
let stagedGsap: string | null = null;
let overrides: Partial<Record<DockerKind, (args: string[]) => DockerReply>> = {};

function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else out.push(relative(root, abs));
    }
  };
  walk(root);
  return out.sort();
}

function defaultReply(kind: DockerKind, args: string[]): DockerReply {
  switch (kind) {
    case "version":
      return { stdout: "27.3.1\n" };
    case "inspect":
      return { stdout: "sha256:abc\n" };
    case "gsap":
      return { stdout: GSAP_BODY };
    case "render": {
      const project = volume(args, "/project")!;
      stagedListing = listFiles(project);
      stagedGsap = existsSync(join(project, GSAP_PROJECT_PATH)) ? readFileSync(join(project, GSAP_PROJECT_PATH), "utf8") : null;
      writeFileSync(join(volume(args, "/output")!, "video.mp4"), MP4);
      return { code: 0 };
    }
    case "probe":
      return { stdout: probeJson() };
    case "poster":
      writeFileSync(join(volume(args, "/output")!, "poster.jpg"), JPEG);
      return { code: 0 };
    default:
      return { code: 1 };
  }
}

function fakeChild(reply: DockerReply) {
  const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; kill: (signal?: string) => boolean };
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  let closed = false;
  const close = (code: number | null) => {
    if (closed) return;
    closed = true;
    child.emit("close", code);
  };
  child.kill = vi.fn(() => {
    setImmediate(() => close(null));
    return true;
  });
  setImmediate(() => {
    if (reply.hang) return;
    if (reply.stdout !== undefined) child.stdout.emit("data", Buffer.isBuffer(reply.stdout) ? reply.stdout : Buffer.from(reply.stdout));
    if (reply.stderr) child.stderr.emit("data", Buffer.from(reply.stderr));
    close(reply.code ?? 0);
  });
  return child;
}

state.spawnImpl = (cmd, args) => {
  if (cmd !== "docker") throw new Error(`docker 以外が呼ばれた: ${cmd}`);
  const kind = kindOfCall(args);
  return fakeChild(overrides[kind]?.(args) ?? defaultReply(kind, args));
};

const callsOf = (kind: DockerKind) => state.calls.filter((call) => kindOfCall(call.args) === kind);

// ---------- 作業場 ----------

let work: { dir: string; cleanup: () => void };
let stderr: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  work = tempDir("cp-video-");
  state.calls.length = 0;
  state.killed.length = 0;
  stagedListing = [];
  stagedGsap = null;
  overrides = {};
  music.createGeminiClient.mockClear();
  music.generateMusic.mockReset();
  music.generateMusic.mockResolvedValue(Uint8Array.from([0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0]));
  stderr = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => work.cleanup());

const proposalDir = (id = PRP, root = work.dir) => join(root, "campaign-assets", id);
const videoDir = (id = PRP, root = work.dir) => join(proposalDir(id, root), "video");

function project(id = PRP, files: Record<string, string> = {}, root = work.dir): string {
  const dir = videoDir(id, root);
  writeAt(dir, "index.html", files["index.html"] ?? '<!doctype html><script src="assets/gsap.min.js"></script><div id="stage"></div>');
  for (const [name, content] of Object.entries(files)) if (name !== "index.html") writeAt(dir, name, content);
  return dir;
}

function manifest(id: string, durationSeconds: number, root = work.dir): void {
  writeAt(
    proposalDir(id, root),
    "manifest.yaml",
    [
      `proposal_id: ${id}`,
      "article_document_id: abc123",
      "files: []",
      "video:",
      "  source: video.mp4",
      "  poster: poster.jpg",
      "  transcript: transcript.md",
      "  title: 動画",
      "  description: 説明",
      `  duration_seconds: ${durationSeconds}`,
    ].join("\n"),
  );
}

const dockerOn = { docker: true, image: IMAGE, maxBitrate: "4M" };
const dockerOff = { docker: false, image: IMAGE, maxBitrate: "4M" };
const GEMINI = { apiKey: "AIzaSyTEST-SECRET-KEY-0000", musicModel: "lyria-4" };

function input(configOverrides: Parameters<typeof makeConfig>[0] = {}, signal = new AbortController().signal): BuiltinInput {
  const ctx = makeCtx(makeConfig({ worktree: work.dir, videoRender: dockerOn, ...configOverrides }));
  return { ctx, runId: RUN_ID, signal, timeoutSec: 1800, job: null };
}

/** 定期実行の入力（job を持ち、runs の行の trigger が schedule）。同じ ctx を使うので、kv の印は前の実行から残る */
function scheduled(built: BuiltinInput, runId: string): BuiltinInput {
  built.ctx.runs.insertRunning({ runId, jobId: "campaign-video-render", agentName: null, builtin: "campaign-video-render", trigger: "schedule", startedAt: toIsoJst() });
  return { ...built, runId, job: makeJob({ id: "campaign-video-render" }) };
}

const NIGHT_1 = "01K6PZ3T8Q4M2N7R9S5V1W3X71";
const NIGHT_2 = "01K6PZ3T8Q4M2N7R9S5V1W3X72";
const BGM_MARK = `campaign-video-render:bgm-attempt:${PRP}`;
const rateLimited = () => new IntegrationError("rate_limited", "Gemini の音楽生成: rate_limited (HTTP 429)");

const logged = () => stderr.mock.calls.map((call) => String(call[0])).join("\n");

/** 書き出し済みの動画とポスターを、原稿より新しい時刻で置く */
function placeOutputs(id = PRP, { posterOlder = false } = {}) {
  const future = Date.now() / 1000 + 3600;
  writeFileSync(join(proposalDir(id), "video.mp4"), MP4);
  writeFileSync(join(proposalDir(id), "poster.jpg"), JPEG);
  utimesSync(join(proposalDir(id), "video.mp4"), future, future);
  const posterTime = posterOlder ? future - 1800 : future + 10;
  utimesSync(join(proposalDir(id), "poster.jpg"), posterTime, posterTime);
}

// ---------- 純粋な関数 ----------

describe("externalReferenceIn", () => {
  describe("正常系", () => {
    it("空入力: 空のテキストは参照なし", () => {
      expect(externalReferenceIn("", ".html")).toBeNull();
    });

    it("入力: 相対パス・データ URI・ブロックコメントと HTML のコメントの中の URL・SVG の名前空間は数えない", () => {
      expect(externalReferenceIn('<img src="assets/a.png"><img src="data:image/png;base64,AA==">', ".html")).toBeNull();
      expect(externalReferenceIn("/* https://example.com */ const a = 1;", ".js")).toBeNull();
      expect(externalReferenceIn("<!-- https://example.com --><p>x</p>", ".html")).toBeNull();
      expect(externalReferenceIn('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"></svg>', ".svg")).toBeNull();
      expect(externalReferenceIn("a { background: url(assets/x.png); }", ".css")).toBeNull();
    });
  });

  describe("異常系", () => {
    it.each([
      ['<script src="https://cdn.example.com/gsap.js"></script>', ".html"],
      ['<img src="http://example.com/a.png">', ".html"],
      ['new WebSocket("wss://example.com")', ".js"],
      ['const u = "ws://127.0.0.1:3001/mcp"', ".js"],
      ['fetch("ftp://example.com/x")', ".js"],
      ['import x from "HTTPS://EXAMPLE.COM/x.js"', ".mjs"],
    ])("入力: スキーム付きの URL（%s）は参照あり", (text, extension) => {
      expect(externalReferenceIn(text, extension)).toBe("http(s)・ws(s)・ftp の URL");
    });

    it.each([
      ['<script src="//cdn.example.com/a.js"></script>', ".html"],
      ["a { background: url(//example.com/a.png) }", ".css"],
      ['<img srcset="a.png 1x, //example.com/b.png 2x">', ".html"],
      ["location = //example.com/x", ".js"],
      ["const s = '//example.com'", ".js"],
    ])("入力: // で始まる URL（%s）は参照あり", (text, extension) => {
      expect(externalReferenceIn(text, extension)).toBe("// で始まる URL");
    });

    it("入力: .md ではブロックコメントを外さない（コメントの書式でない）", () => {
      expect(externalReferenceIn("/* https://example.com */", ".md")).not.toBeNull();
    });

    it("入力: w3.org でも名前空間でない URL は参照あり", () => {
      expect(externalReferenceIn('<script src="https://www.w3.org/scripts/x.js"></script>', ".html")).not.toBeNull();
    });
  });
});

describe("bitrateKbps・videoBitrateFor", () => {
  describe("正常系", () => {
    it("入力: 4M は 4000、3500k は 3500", () => {
      expect(bitrateKbps("4M")).toBe(4000);
      expect(bitrateKbps("3500k")).toBe(3500);
    });

    it("空入力: 長さが分からなければ設定の値のまま", () => {
      expect(videoBitrateFor("4M", null)).toEqual({ bitrate: "4M", lowered: false });
      expect(videoBitrateFor("4M", 0)).toEqual({ bitrate: "4M", lowered: false });
    });

    it("入力: 短い動画は設定の値のまま、90 秒は 50 MB に収まるまで下げる", () => {
      expect(videoBitrateFor("4M", 60)).toEqual({ bitrate: "4M", lowered: false });
      expect(videoBitrateFor("4M", 90)).toEqual({ bitrate: "3874k", lowered: true });
    });
  });

  describe("異常系", () => {
    it.each(["4", "4m", "0M", "x"])("入力: 設定の形が違う（%s）なら error", (value) => {
      expect(bitrateKbps(value)).toBeNull();
      expect(videoBitrateFor(value, 60)).toHaveProperty("error");
    });

    it("入力: 長すぎて 1000k 未満にしないと収まらない長さは error", () => {
      expect(videoBitrateFor("4M", 600)).toEqual({ error: expect.stringContaining("動画を短くする") });
    });
  });
});

describe("checkProbe", () => {
  describe("正常系", () => {
    it("入力: H.264・yuv420p・1920x1080・AAC なら問題なし、長さを読む", () => {
      expect(checkProbe(probeJson({ duration: "91.5" }))).toEqual({ problems: [], notes: [], durationSeconds: 91.5 });
    });

    it("入力: 音声が無いのは問題にせず、メモに残す", () => {
      expect(checkProbe(probeJson({ audio: null }))).toMatchObject({ problems: [], notes: ["音声が無い（BGM を入れていない）"] });
    });
  });

  describe("異常系", () => {
    it("空入力: 空の文字列は読めない", () => {
      expect(checkProbe("").problems).toEqual(["ffprobe の結果を読めない"]);
    });

    it("空入力: streams が無ければ映像が無い", () => {
      expect(checkProbe("{}").problems).toEqual(["映像が無い"]);
    });

    it.each([
      [{ codec_name: "hevc" }, "H.264 でない"],
      [{ pix_fmt: "yuv444p" }, "yuv420p でない"],
      [{ width: 1280, height: 720 }, "1920x1080 でない"],
    ])("入力: 映像 %j は問題あり", (video, message) => {
      expect(checkProbe(probeJson({ video })).problems.join()).toContain(message);
    });

    it("入力: 音声が AAC でなければ問題あり", () => {
      expect(checkProbe(probeJson({ audio: [{ codec_type: "audio", codec_name: "mp3" }] })).problems).toEqual(["音声が AAC でない"]);
    });
  });
});

// ---------- builtin ----------

describe("campaignVideoRender", () => {
  describe("正常系", () => {
    it("空入力: campaign-assets が無ければ何もせず success（docker も呼ばない）", async () => {
      const result = await campaignVideoRender(input());
      expect(result).toEqual({ outcome: "success", summary: expect.stringContaining("無かった"), targetIds: [] });
      expect(state.calls).toEqual([]);
    });

    it("空入力: index.html の無い video/・PRP の形でないディレクトリは対象にしない", async () => {
      writeAt(videoDir("PRP-2026-0008"), "README.md", "x");
      writeAt(join(work.dir, "campaign-assets", "draft", "video"), "index.html", "<p></p>");
      const result = await campaignVideoRender(input());
      expect(result.outcome).toBe("success");
      expect(state.calls).toEqual([]);
    });

    it("入力: docker で書き出し、ffprobe で確かめ、ポスターを切り出して作業場に置く（success・targetIds は campaign-video:<PRP>）", async () => {
      project();
      const result = await campaignVideoRender(input());
      expect(result).toMatchObject({ outcome: "success", targetIds: [`campaign-video:${PRP}`], failureClass: null, model: null });
      expect(result.summary).toContain("書き出した 1");
      expect(readFileSync(join(proposalDir(), "video.mp4"))).toEqual(MP4);
      expect(readFileSync(join(proposalDir(), "poster.jpg"))).toEqual(JPEG);
      // 一時の名前のファイルが残っていない
      expect(readdirSync(proposalDir()).filter((name) => name.endsWith(".tmp"))).toEqual([]);
      expect(callsOf("version")).toHaveLength(1);
      expect(callsOf("inspect")[0]!.args).toEqual(["image", "inspect", "--format", "{{.Id}}", IMAGE]);
      expect(callsOf("render")).toHaveLength(1);
      expect(callsOf("probe")).toHaveLength(1);
      expect(callsOf("poster")).toHaveLength(1);
    });

    it("入力: 書き出しの docker run は取り決めの守りの引数を全部持つ（ネットワークなし・取りに行かない・権限なし・読み取り専用・利用者・:ro）", async () => {
      project();
      await campaignVideoRender(input());
      const args = callsOf("render")[0]!.args;
      const pair = (flag: string) => args[args.indexOf(flag) + 1];
      expect(args[0]).toBe("run");
      expect(args).toContain("--rm");
      expect(pair("--pull")).toBe("never");
      expect(pair("--network")).toBe("none");
      expect(pair("--cap-drop")).toBe("ALL");
      expect(pair("--security-opt")).toBe("no-new-privileges");
      expect(pair("--pids-limit")).toBe("4096");
      expect(args).toContain("--read-only");
      expect(pair("--tmpfs")).toBe("/tmp:rw,noexec,nosuid,nodev,size=1g");
      expect(pair("--memory")).toBe("4g");
      expect(pair("--memory-swap")).toBe("4g");
      expect(pair("--user")).toBe(`${process.getuid!()}:${process.getgid!()}`);
      expect(args).toContain("--shm-size=2g");
      expect(pair("--name")).toBe(`comegin-video-${RUN_ID.toLowerCase()}-0-render`);
      // コンテナに渡す環境変数は 3 つだけ（秘密値なし）
      const envs = args.flatMap((arg, i) => (arg === "-e" ? [args[i + 1]] : []));
      expect(envs.sort()).toEqual(["HOME=/tmp", "PRODUCER_RENDERS_DIR=/output/renders", "PRODUCER_RESTRICT_PAGE_NETWORK=true"]);
      // プロジェクトは写しを読み取り専用で、出力は一時ディレクトリ（作業場ではない）
      const projectVolume = args.find((arg) => arg.endsWith(":/project:ro"))!;
      expect(projectVolume.startsWith(work.dir)).toBe(false);
      expect(args.some((arg) => /:\/output$/.test(arg) && !arg.startsWith(work.dir))).toBe(true);
      expect(args).not.toContain("--network=host");
      expect(args).not.toContain("--privileged");
      // hyperframes の引数
      expect(args.slice(args.indexOf(IMAGE))).toEqual([
        IMAGE,
        "/project",
        "--output",
        "/output/video.mp4",
        "--format",
        "mp4",
        "--quality",
        "looks",
        "--max-bitrate",
        "4M",
        "--workers",
        "2",
        "--no-browser-gpu",
        "--no-best-effort",
        "--strict",
        "--refuse-outside-files",
        "--quiet",
      ]);
    });

    it("入力: GSAP の取り出し・ffprobe・ポスターの docker run も --network none・--pull never・--cap-drop ALL・--read-only・--user で動かす（ffprobe は出力を :ro）", async () => {
      project();
      await campaignVideoRender(input());
      for (const kind of ["gsap", "probe", "poster"] as const) {
        const args = callsOf(kind)[0]!.args;
        const pair = (flag: string) => args[args.indexOf(flag) + 1];
        expect(pair("--network"), kind).toBe("none");
        expect(pair("--pull"), kind).toBe("never");
        expect(pair("--cap-drop"), kind).toBe("ALL");
        expect(pair("--security-opt"), kind).toBe("no-new-privileges");
        expect(args, kind).toContain("--read-only");
        expect(args, kind).toContain("--rm");
        expect(pair("--user"), kind).toMatch(/^\d+:\d+$/);
      }
      expect(callsOf("gsap")[0]!.args.slice(-2)).toEqual([IMAGE, "/usr/local/lib/node_modules/hyperframes/dist/vendor/npm/gsap@3.15.0/dist/gsap.min.js"]);
      expect(callsOf("probe")[0]!.args.some((arg) => arg.endsWith(":/output:ro"))).toBe(true);
    });

    it("入力: docker の CLI に渡す環境変数は PATH・HOME・DOCKER_* だけ（API キー・トークンは渡さない）", async () => {
      vi.stubEnv("GEMINI_API_KEY", "AIzaLEAK");
      vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-LEAK");
      vi.stubEnv("DOCKER_HOST", "unix:///run/docker.sock");
      project();
      await campaignVideoRender(input());
      for (const call of state.calls) {
        for (const name of Object.keys(call.env)) expect(["PATH", "HOME", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG"]).toContain(name);
        expect(JSON.stringify(call.env)).not.toContain("LEAK");
      }
      expect(state.calls[0]!.env.DOCKER_HOST).toBe("unix:///run/docker.sock");
    });

    it("入力: 写しには renders/ と作業場の GSAP を入れず、イメージの GSAP を置く（作業場には GSAP を置かない）", async () => {
      // 作業場の renders/ と assets/gsap.min.js には外部への参照があるが、写さないので検査にも当たらない
      project(PRP, {
        "renders/old.html": '<script src="https://cdn.example.com/x.js"></script>',
        [GSAP_PROJECT_PATH]: "/* preview copy */ //# sourceMappingURL=https://cdn.example.com/gsap.map",
        "assets/logo.svg": '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      });
      const result = await campaignVideoRender(input());
      expect(result.outcome).toBe("success");
      expect(stagedListing).toEqual(["assets/gsap.min.js", "assets/logo.svg", "index.html"]);
      expect(stagedGsap).toBe(GSAP_BODY);
      expect(readFileSync(join(videoDir(), GSAP_PROJECT_PATH), "utf8")).toContain("preview copy");
    });

    it("入力: video.mp4 と poster.jpg が原稿より新しければ作り直さない（最新のまま・docker を呼ばない）", async () => {
      project();
      placeOutputs();
      const result = await campaignVideoRender(input());
      expect(result).toMatchObject({ outcome: "success", targetIds: [] });
      expect(result.summary).toContain("最新のまま 1");
      expect(state.calls).toEqual([]);
    });

    it("入力: 動画は新しくポスターだけ古ければ、ポスターだけ作り直す（書き出しも GSAP の取り出しもしない）", async () => {
      project();
      placeOutputs(PRP, { posterOlder: true });
      const result = await campaignVideoRender(input());
      expect(result).toMatchObject({ outcome: "success", targetIds: [`campaign-video:${PRP}`] });
      expect(result.summary).toContain("ポスターだけ作り直した 1");
      expect(callsOf("render")).toEqual([]);
      expect(callsOf("gsap")).toEqual([]);
      expect(callsOf("poster")).toHaveLength(1);
    });

    it("入力: manifest の長さが 90 秒なら、50 MB に収めるためビットレートを下げて書き出し、要約に出す", async () => {
      project();
      manifest(PRP, 90);
      overrides.probe = () => ({ stdout: probeJson({ duration: "90.2" }) });
      const result = await campaignVideoRender(input());
      const args = callsOf("render")[0]!.args;
      expect(args[args.indexOf("--max-bitrate") + 1]).toBe("3874k");
      expect(result.summary).toContain("4M から 3874k に下げた");
      expect(result.summary).not.toContain("2 秒以上違う");
    });

    it("入力: 書き出した長さが manifest と 2 秒以上違えば要約に出す（止めない）", async () => {
      project();
      manifest(PRP, 60);
      overrides.probe = () => ({ stdout: probeJson({ duration: "75" }) });
      const result = await campaignVideoRender(input());
      expect(result.outcome).toBe("success");
      expect(result.summary).toContain("2 秒以上違う");
    });

    it("入力: BGM の指示があり bgm.mp3 が無ければ、Gemini で作って video/assets/bgm.mp3 に置き、写しにも入れる（model は音楽のモデル）", async () => {
      project(PRP, { "bgm.prompt.md": "calm piano, instrumental" });
      const result = await campaignVideoRender(input({ gemini: GEMINI }));
      expect(music.createGeminiClient).toHaveBeenCalledWith(GEMINI.apiKey);
      expect(music.generateMusic).toHaveBeenCalledWith(expect.anything(), "calm piano, instrumental", "lyria-4", expect.any(AbortSignal));
      expect(readFileSync(join(videoDir(), "assets", "bgm.mp3")).subarray(0, 3).toString()).toBe("ID3");
      expect(stagedListing).toContain("assets/bgm.mp3");
      expect(result).toMatchObject({ outcome: "success", model: "lyria-4" });
      expect(result.summary).toContain("BGM を作った（lyria-4");
      expect(result.summary + logged()).not.toContain(GEMINI.apiKey);
    });

    it("入力: BGM を作れたら印は残らない", async () => {
      project(PRP, { "bgm.prompt.md": "calm" });
      const built = input({ gemini: GEMINI });
      await campaignVideoRender(scheduled(built, NIGHT_1));
      expect(music.generateMusic).toHaveBeenCalledTimes(1);
      expect(built.ctx.kv.get(BGM_MARK)).toBeNull();
    });

    it("入力: 生成が失敗した後でも、手で起動すればやり直し、成功で印が消える", async () => {
      project(PRP, { "bgm.prompt.md": "calm" });
      const built = input({ gemini: GEMINI });
      music.generateMusic.mockRejectedValueOnce(rateLimited());
      await campaignVideoRender(scheduled(built, NIGHT_1));
      expect(built.ctx.kv.get(BGM_MARK)).not.toBeNull();

      const result = await campaignVideoRender(built);
      expect(music.generateMusic).toHaveBeenCalledTimes(2);
      expect(result).toMatchObject({ outcome: "success", model: "lyria-4", targetIds: [`campaign-video:${PRP}`] });
      expect(built.ctx.kv.get(BGM_MARK)).toBeNull();
    });

    it("入力: 生成が失敗した後でも、指示文が変われば定期実行で 1 回は試す", async () => {
      project(PRP, { "bgm.prompt.md": "calm" });
      const built = input({ gemini: GEMINI });
      music.generateMusic.mockRejectedValue(rateLimited());
      await campaignVideoRender(scheduled(built, NIGHT_1));
      writeAt(videoDir(), "bgm.prompt.md", "bright strings");

      await campaignVideoRender(scheduled(built, NIGHT_2));
      expect(music.generateMusic).toHaveBeenCalledTimes(2);
      expect(music.generateMusic).toHaveBeenLastCalledWith(expect.anything(), "bright strings", "lyria-4", expect.any(AbortSignal));

      // 変えた指示文でも失敗したら、次の定期実行は呼ばない
      await campaignVideoRender(scheduled(built, "01K6PZ3T8Q4M2N7R9S5V1W3X73"));
      expect(music.generateMusic).toHaveBeenCalledTimes(2);
    });

    it("入力: 差し戻した一式は BGM も動画も作らず、ほかの一式だけを書き出す（外した件数を要約に出す）", async () => {
      project("PRP-2026-0008", { "bgm.prompt.md": "calm" });
      project("PRP-2026-0009");
      const built = input({ gemini: GEMINI });
      seedBundleItem(built.ctx.cycles, "distributable", "PRP-2026-0008", "rejected");
      const result = await campaignVideoRender(built);
      expect(music.generateMusic).not.toHaveBeenCalled();
      expect(result).toMatchObject({ outcome: "success", targetIds: ["campaign-video:PRP-2026-0009"] });
      expect(result.summary).toContain("対象 1 件・差し戻しで外した 1 件");
      expect(existsSync(join(proposalDir("PRP-2026-0008"), "video.mp4"))).toBe(false);
    });

    it("入力: 旧い一式（PRP-2026-0007）は、campaign の項目が差し戻しなら書き出さない（docker も呼ばない）", async () => {
      project(PRP, { "bgm.prompt.md": "calm" });
      const built = input({ gemini: GEMINI });
      seedBundleItem(built.ctx.cycles, "campaign", PRP, "rejected");
      const result = await campaignVideoRender(built);
      expect(result).toMatchObject({ outcome: "success", summary: expect.stringContaining("無かった（差し戻しで外した 1 件）"), targetIds: [] });
      expect(music.generateMusic).not.toHaveBeenCalled();
      expect(state.calls).toEqual([]);
    });

    it("入力: bgm.mp3 が既にあれば Gemini を呼ばない（model は null）", async () => {
      project(PRP, { "bgm.prompt.md": "calm", "assets/bgm.mp3": "ID3xxxx" });
      const result = await campaignVideoRender(input({ gemini: GEMINI }));
      expect(music.generateMusic).not.toHaveBeenCalled();
      expect(result).toMatchObject({ outcome: "success", model: null });
    });

    it("入力: docker を使わない設定（既定）なら書き出さず、人が実行するコマンドを要約に出して skipped（docker を呼ばない）", async () => {
      project();
      const result = await campaignVideoRender(input({ videoRender: dockerOff }));
      expect(result).toMatchObject({ outcome: "skipped", skipReason: "CONTROL_VIDEO_RENDER_DOCKER が true でない", targetIds: [], failureClass: null });
      expect(state.calls).toEqual([]);
      expect(existsSync(join(proposalDir(), "video.mp4"))).toBe(false);
      const summary = result.summary;
      expect(summary).toContain("人の作業待ち 1");
      expect(summary).toContain("実行するコマンド: ");
      expect(summary).toContain("この実行で確かめた時点の作業場の video/ の内容について確かめた");
      // 人のコマンドも同じ守り（ネットワークなし・取りに行かない・読み取り専用・利用者・:ro）
      expect(summary).toContain("--rm --pull never --network none --cap-drop ALL --security-opt no-new-privileges");
      expect(summary).toContain('--user "$(id -u):$(id -g)" --read-only');
      expect(summary).toContain('"$PROJ":/project:ro');
      expect(summary).toContain("'PRODUCER_RESTRICT_PAGE_NETWORK=true'");
      expect(summary).toContain(`cp -R '${videoDir()}'/. "$PROJ"/`);
      expect(summary).toContain('rm -rf "$PROJ/renders"');
      expect(summary).toContain(`mv -fT "$TV" '${join(proposalDir(), "video.mp4")}'`);
      expect(summary).not.toContain("chmod 777");
      // GSAP の取り出しも --network none
      expect(summary).toMatch(/docker run --rm --pull never --network none --user "\$\(id -u\):\$\(id -g\)" --read-only --entrypoint cat /);
    });

    it("入力: docker が使えないときは理由とコマンドを出して skipped", async () => {
      project();
      overrides.version = () => ({ code: 1, stderr: "Cannot connect" });
      const result = await campaignVideoRender(input());
      expect(result.outcome).toBe("skipped");
      expect(result.skipReason).toContain("docker を使えない");
      expect(result.summary).toContain("実行するコマンド: ");
      expect(callsOf("inspect")).toEqual([]);
      expect(callsOf("render")).toEqual([]);
    });

    it("入力: イメージが手元に無いときは作り方とコマンドを出して skipped（取りに行かない）", async () => {
      project();
      overrides.inspect = () => ({ code: 1 });
      const result = await campaignVideoRender(input());
      expect(result.outcome).toBe("skipped");
      expect(result.skipReason).toContain(`イメージ ${IMAGE} が手元に無い`);
      expect(result.summary).toContain("docker build --pull=false --network none");
      expect(state.calls.some((call) => call.args.includes("pull"))).toBe(false);
      expect(callsOf("render")).toEqual([]);
    });

    it("入力: docker の確かめは 1 回の実行で 1 回だけ（対象が 2 件でも）", async () => {
      project("PRP-2026-0007");
      project("PRP-2026-0008");
      overrides.version = () => ({ code: 1 });
      const result = await campaignVideoRender(input());
      expect(callsOf("version")).toHaveLength(1);
      expect(result.summary).toContain("人の作業待ち 2");
      expect(result.summary.match(/実行するコマンド: /g)).toHaveLength(2);
    });

    it("入力: 1 件が書き出せ 1 件が外部参照で止まれば partial（failureClass は最初の失敗の分類）", async () => {
      project("PRP-2026-0007");
      project("PRP-2026-0008", { "index.html": '<script src="https://cdn.example.com/a.js"></script>' });
      const result = await campaignVideoRender(input());
      expect(result).toMatchObject({ outcome: "partial", failureClass: "invalid_response", targetIds: ["campaign-video:PRP-2026-0007"] });
      expect(callsOf("render")).toHaveLength(1);
    });

    it("入力: 1 件が書き出せ 1 件が人の作業待ち（BGM のキーが無い）なら partial", async () => {
      project("PRP-2026-0007");
      project("PRP-2026-0008", { "bgm.prompt.md": "calm" });
      const result = await campaignVideoRender(input());
      expect(result).toMatchObject({ outcome: "partial", failureClass: null });
    });
  });

  describe("異常系", () => {
    it("空入力: BGM の指示があるのに GEMINI_API_KEY が無ければ、BGM も書き出しも見送って skipped（docker も Gemini も呼ばない）", async () => {
      project(PRP, { "bgm.prompt.md": "calm piano" });
      const result = await campaignVideoRender(input({ gemini: null }));
      expect(result).toMatchObject({ outcome: "skipped", skipReason: "BGM の設定（GEMINI_API_KEY）が無い", model: null });
      expect(result.summary).toContain("GEMINI_API_KEY が無いため、BGM と書き出しを見送った");
      expect(music.generateMusic).not.toHaveBeenCalled();
      expect(state.calls).toEqual([]);
    });

    it("サーバ: BGM の生成の失敗は分類して failure（キーも応答の本文も要約・ログに出さない。書き出さない）", async () => {
      project(PRP, { "bgm.prompt.md": "calm piano" });
      music.generateMusic.mockRejectedValueOnce(new IntegrationError("rate_limited", "Gemini の音楽生成: rate_limited (HTTP 429)"));
      const result = await campaignVideoRender(input({ gemini: GEMINI }));
      expect(result).toMatchObject({ outcome: "failure", failureClass: "rate_limited", model: "lyria-4" });
      expect(result.summary).toContain("BGM を作れなかった");
      expect(result.summary + logged()).not.toContain(GEMINI.apiKey);
      expect(existsSync(join(videoDir(), "assets", "bgm.mp3"))).toBe(false);
      expect(state.calls).toEqual([]);
    });

    it("サーバ: BGM の生成が失敗した後の定期実行は、生成を呼ばずに見送る（手で起動するとやり直すと出す）", async () => {
      project(PRP, { "bgm.prompt.md": "calm" });
      const built = input({ gemini: GEMINI });
      music.generateMusic.mockRejectedValueOnce(rateLimited());
      const first = await campaignVideoRender(scheduled(built, NIGHT_1));
      expect(first).toMatchObject({ outcome: "failure", failureClass: "rate_limited" });

      const second = await campaignVideoRender(scheduled(built, NIGHT_2));
      expect(music.generateMusic).toHaveBeenCalledTimes(1);
      expect(second).toMatchObject({ outcome: "skipped", failureClass: null, model: null, targetIds: [] });
      expect(second.skipReason).toContain("BGM の生成が前回できていない");
      expect(second.summary).toContain(PRP);
      expect(second.summary).toContain("手で起動するとやり直す");
      expect(state.calls).toEqual([]);
    });

    it("サーバ: 生成を呼ぶ前に印を書く（呼び出しの途中でプロセスが落ちても残り、定期実行は呼び直さない）", async () => {
      project(PRP, { "bgm.prompt.md": "calm" });
      const built = input({ gemini: GEMINI });
      let markedDuringCall: string | null = null;
      music.generateMusic.mockImplementationOnce(async () => {
        markedDuringCall = built.ctx.kv.get(BGM_MARK);
        throw new Error("途中で落ちた");
      });
      await campaignVideoRender(scheduled(built, NIGHT_1));
      expect(markedDuringCall).toMatch(/^[0-9a-f]{64}$/);
      expect(built.ctx.kv.get(BGM_MARK)).toBe(markedDuringCall);

      await campaignVideoRender(scheduled(built, NIGHT_2));
      expect(music.generateMusic).toHaveBeenCalledTimes(1);
    });

    it("サーバ: 生成はできたが作業場に置けなかったとき（課金は済み）も、定期実行は呼び直さない", async () => {
      project(PRP, { "bgm.prompt.md": "calm" });
      const built = input({ gemini: GEMINI });
      music.generateMusic.mockImplementationOnce(async () => {
        // assets がディレクトリでなくファイルになり、bgm.mp3 を置けない
        writeFileSync(join(videoDir(), "assets"), "x");
        return Uint8Array.from([0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0]);
      });
      const first = await campaignVideoRender(scheduled(built, NIGHT_1));
      expect(first.outcome).toBe("failure");
      rmSync(join(videoDir(), "assets"));

      const second = await campaignVideoRender(scheduled(built, NIGHT_2));
      expect(second.outcome).toBe("skipped");
      expect(music.generateMusic).toHaveBeenCalledTimes(1);
    });

    it("入力: bgm.mp3 の置き場がディレクトリなら失敗", async () => {
      project(PRP, { "bgm.prompt.md": "calm" });
      mkdirSync(join(videoDir(), "assets", "bgm.mp3"), { recursive: true });
      const result = await campaignVideoRender(input({ gemini: GEMINI }));
      expect(result).toMatchObject({ outcome: "failure" });
      expect(result.summary).toContain("bgm.mp3 が通常のファイルでない");
      expect(music.generateMusic).not.toHaveBeenCalled();
    });

    it.each([
      ['<script src="https://cdn.example.com/gsap.js"></script>', "http(s)・ws(s)・ftp の URL"],
      ['<link href="//fonts.example.com/a.css" rel="stylesheet">', "// で始まる URL"],
    ])("入力: index.html に外部への参照（%s）があれば書き出さずに失敗（docker run を呼ばない）", async (html, kind) => {
      project(PRP, { "index.html": html });
      const result = await campaignVideoRender(input());
      expect(result).toMatchObject({ outcome: "failure", failureClass: "invalid_response", targetIds: [] });
      expect(result.summary).toContain(`index.html: 外部への参照（${kind}）がある`);
      expect(result.summary).not.toContain("example.com");
      expect(state.calls.filter((call) => call.args[0] === "run")).toEqual([]);
    });

    it("入力: 拡張子の無いテキストの中の参照も見つける", async () => {
      project(PRP, { "data/config": 'url="wss://example.com/socket"' });
      const result = await campaignVideoRender(input());
      expect(result.summary).toContain("data/config: 外部への参照");
    });

    it("入力: video/ の中のシンボリックリンクは拒む（リンク先を写さない）", async () => {
      project();
      writeAt(work.dir, "outside/secret.txt", "secret");
      symlinkSync(join(work.dir, "outside", "secret.txt"), join(videoDir(), "linked.txt"));
      const result = await campaignVideoRender(input());
      expect(result.outcome).toBe("failure");
      expect(result.summary).toContain("linked.txt: シンボリックリンクは入れられない");
      expect(callsOf("render")).toEqual([]);
    });

    it("入力: 公開してはいけない名前（node_modules・.git）は拒む", async () => {
      project(PRP, { "node_modules/x/index.js": "x", ".git/HEAD": "ref" });
      const result = await campaignVideoRender(input());
      expect(result.summary).toContain("入れてはいけないファイル: .git");
      expect(result.summary).toContain("入れてはいけないファイル: node_modules");
    });

    it("入力: 特殊ファイル（FIFO）は拒む", async () => {
      project();
      execFileSync("mkfifo", [join(videoDir(), "pipe")]);
      const result = await campaignVideoRender(input());
      expect(result.summary).toContain("pipe: 通常のファイルでもディレクトリでもない");
      expect(callsOf("render")).toEqual([]);
    });

    it("入力: 8 階層より深いディレクトリは拒む", async () => {
      project(PRP, { "a/b/c/d/e/f/g/h/i/deep.txt": "x" });
      const result = await campaignVideoRender(input());
      expect(result.summary).toContain("ディレクトリが深すぎる（8 階層まで）");
    });

    it("入力: ファイルが 2000 個を超えたら写さずに失敗", async () => {
      const dir = project();
      mkdirSync(join(dir, "many"));
      for (let i = 0; i < 2000; i++) writeFileSync(join(dir, "many", `f${i}.txt`), "x");
      const result = await campaignVideoRender(input());
      expect(result.summary).toContain("video/ を写せなかった（video/ のファイルが 2000 個を超えている）");
      expect(callsOf("render")).toEqual([]);
    });

    it("入力: manifest の長さでは 50 MB に収まらないなら書き出さずに失敗（docker も呼ばない）", async () => {
      project();
      manifest(PRP, 600);
      const result = await campaignVideoRender(input());
      expect(result.outcome).toBe("failure");
      expect(result.summary).toContain("動画を短くする");
      expect(state.calls).toEqual([]);
    });

    it("入力: パスにシェルの特殊文字があるときは、人のコマンドを出さない", async () => {
      const odd = tempDir("cp video $x-");
      try {
        project(PRP, {}, odd.dir);
        const ctx = makeCtx(makeConfig({ worktree: odd.dir, videoRender: dockerOff }));
        const result = await campaignVideoRender({ ctx, runId: RUN_ID, signal: new AbortController().signal, timeoutSec: 1800, job: null });
        expect(result.outcome).toBe("skipped");
        expect(result.summary).toContain("パスかイメージ名に使えない文字があるため、コマンドを出せない");
        expect(result.summary).not.toContain("docker run");
      } finally {
        odd.cleanup();
      }
    });

    it("入力: イメージ名にシェルの特殊文字があるときは、人のコマンドを出さない", async () => {
      project();
      const result = await campaignVideoRender(input({ videoRender: { docker: false, image: "img;touch /tmp/x", maxBitrate: "4M" } }));
      expect(result.summary).toContain("コマンドを出せない");
      expect(result.summary).not.toContain("touch /tmp/x");
    });

    it("入力: イメージの中に GSAP が無い・版が違うときは書き出さずに失敗", async () => {
      project();
      overrides.gsap = () => ({ code: 1 });
      expect((await campaignVideoRender(input())).summary).toContain("GSAP（/usr/local/lib/node_modules/hyperframes");
      expect(callsOf("render")).toEqual([]);
      state.calls.length = 0;
      overrides.gsap = () => ({ stdout: "/*! GSAP 3.12.0 */" });
      expect((await campaignVideoRender(input())).summary).toContain("GSAP が 3.15.0 でない");
      expect(callsOf("render")).toEqual([]);
    });

    it("サーバ: 書き出しの docker が失敗したら failure（stderr はログにだけ、作業場に置かない）", async () => {
      project();
      overrides.render = () => ({ code: 1, stderr: "Chrome crashed" });
      const result = await campaignVideoRender(input());
      expect(result).toMatchObject({ outcome: "failure", failureClass: "invalid_response" });
      expect(result.summary).toContain("書き出しが失敗した（終了コード 1。ログを見る）");
      expect(result.summary).not.toContain("Chrome crashed");
      expect(logged()).toContain("Chrome crashed");
      expect(existsSync(join(proposalDir(), "video.mp4"))).toBe(false);
    });

    it("サーバ: 書き出したものが mp4（ftyp）でなければ作業場に置かない", async () => {
      project();
      overrides.render = (args) => {
        writeFileSync(join(volume(args, "/output")!, "video.mp4"), "not a video at all");
        return { code: 0 };
      };
      const result = await campaignVideoRender(input());
      expect(result.outcome).toBe("failure");
      expect(result.summary).toContain("mp4（先頭の ftyp）でない");
      expect(existsSync(join(proposalDir(), "video.mp4"))).toBe(false);
      expect(callsOf("probe")).toEqual([]);
    });

    it("サーバ: 書き出したものが 50 MB を超えたら作業場に置かない", async () => {
      project();
      overrides.render = (args) => {
        const file = join(volume(args, "/output")!, "video.mp4");
        writeFileSync(file, MP4);
        truncateSync(file, 50 * 1024 * 1024 + 1);
        return { code: 0 };
      };
      const result = await campaignVideoRender(input());
      expect(result.outcome).toBe("failure");
      expect(result.summary).toContain("上限（50 MB）を超えている");
      expect(existsSync(join(proposalDir(), "video.mp4"))).toBe(false);
    });

    it.each([
      [{ video: { codec_name: "vp9" } }, "H.264 でない"],
      [{ video: { width: 1080, height: 1920 } }, "1920x1080 でない"],
      [{ audio: [{ codec_type: "audio", codec_name: "opus" }] }, "音声が AAC でない"],
    ])("サーバ: ffprobe の結果が取り決めに合わない（%j）なら作業場に置かない", async (shape, message) => {
      project();
      overrides.probe = () => ({ stdout: probeJson(shape) });
      const result = await campaignVideoRender(input());
      expect(result.outcome).toBe("failure");
      expect(result.summary).toContain(message);
      expect(existsSync(join(proposalDir(), "video.mp4"))).toBe(false);
      expect(callsOf("poster")).toEqual([]);
    });

    it("サーバ: ffprobe が失敗したら作業場に置かない", async () => {
      project();
      overrides.probe = () => ({ code: 1 });
      const result = await campaignVideoRender(input());
      expect(result.summary).toContain("ffprobe で確かめられなかった");
      expect(existsSync(join(proposalDir(), "video.mp4"))).toBe(false);
    });

    it("サーバ: ポスターの切り出しが失敗したら、動画は作業場に置き、失敗に数えて partial（targetIds には入れない）", async () => {
      project();
      overrides.poster = () => ({ code: 1 });
      const result = await campaignVideoRender(input());
      expect(result).toMatchObject({ outcome: "partial", targetIds: [] });
      expect(result.summary).toContain("poster.jpg を作れなかった（動画は作業場に置いた）");
      expect(existsSync(join(proposalDir(), "video.mp4"))).toBe(true);
      expect(existsSync(join(proposalDir(), "poster.jpg"))).toBe(false);
    });

    it("サーバ: ポスターが JPEG でなければ置かない", async () => {
      project();
      overrides.poster = (args) => {
        writeFileSync(join(volume(args, "/output")!, "poster.jpg"), "PNG?");
        return { code: 0 };
      };
      const result = await campaignVideoRender(input());
      expect(result.summary).toContain("poster.jpg が JPEG でない");
      expect(existsSync(join(proposalDir(), "poster.jpg"))).toBe(false);
    });

    it("入力: video.mp4 の置き場がディレクトリなら失敗", async () => {
      project();
      mkdirSync(join(proposalDir(), "video.mp4"));
      const result = await campaignVideoRender(input());
      expect(result.summary).toContain("置き場が通常のファイルでない");
      expect(callsOf("render")).toEqual([]);
    });

    it("入力: video.mp4 の置き場がシンボリックリンクなら止まり、リンク先を書き換えない", async () => {
      project();
      const target = writeAt(work.dir, "outside/victim.mp4", "victim");
      utimesSync(target, 0, 0);
      symlinkSync(target, join(proposalDir(), "video.mp4"));
      const result = await campaignVideoRender(input());
      expect(readFileSync(target, "utf8")).toBe("victim");
      expect(result.outcome).toBe("failure");
      expect(statSync(target).size).toBe(6);
    });

    it("サーバ: 書き出しの途中で停止要求が来たら、コンテナを名前で止めて timeout の failure（残りは次回）", async () => {
      project("PRP-2026-0007");
      project("PRP-2026-0008");
      const controller = new AbortController();
      overrides.render = () => {
        setImmediate(() => controller.abort());
        return { hang: true };
      };
      const result = await campaignVideoRender(input({}, controller.signal));
      expect(state.killed).toContainEqual(["kill", `comegin-video-${RUN_ID.toLowerCase()}-0-render`]);
      expect(result).toMatchObject({ outcome: "failure", failureClass: "timeout" });
      expect(result.summary).toContain("書き出しが時間切れか停止要求で止まった");
      expect(result.summary).toContain("停止要求かタイムアウトで残りは次回に回した");
      expect(callsOf("render")).toHaveLength(1);
    });

    it("入力: 一時ディレクトリは成功でも失敗でも消す", async () => {
      project();
      let outDir = "";
      overrides.probe = (args) => {
        outDir = volume(args, "/output")!;
        return { code: 1 };
      };
      await campaignVideoRender(input());
      expect(outDir).not.toBe("");
      expect(existsSync(outDir)).toBe(false);
    });
  });
});
