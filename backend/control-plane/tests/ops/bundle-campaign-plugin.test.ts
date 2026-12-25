// ops/scripts/bundle-campaign-plugin.mjs（キャンペーンの Plugin の MCP サーバの束ね。2026-12-25）の単体テスト。
// スクリプトは export の無い CLI なので、process.execPath で子プロセスとして起動し、終了コード・出力・作業場とデータディレクトリの中身を確かめる。
// 本物の pnpm install・esbuild・ネットワークは使わない。PATH の先頭に偽の pnpm を置き、install では node_modules/typescript を
// 手元の typescript 5 系（frontend/next-js の node_modules。雛形の 7 系の typescript/sync が無いときの切り替えの経路）へのリンクで作り、
// exec tsc は成功させ、exec esbuild は設定の JSON のとおりに dist/server.mjs と metafile を書く。
// 作業場・データディレクトリ・TMPDIR はすべて一時ディレクトリに置き、afterAll で消す。
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLUGIN_NETWORK_PATTERNS } from "../../src/builtin/campaign-asset-upload.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..", "..", "..");
const SCRIPT = join(REPO, "ops", "scripts", "bundle-campaign-plugin.mjs");
const TEMPLATE = join(REPO, "ops", "templates", "plugin-server");
/** 構文木の検査に使う typescript（5 系。createSourceFile がある） */
const TYPESCRIPT_5 = join(REPO, "frontend", "next-js", "node_modules", "typescript");
const PRP = "PRP-2026-0099";

let root: string;
let serial = 0;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "cp-bundle-test-"));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

// ---------- 補助 ----------

interface FakeEsbuild {
  /** dist/server.mjs に書く中身 */
  bundle?: string;
  /** meta.json に書く中身（省略は入口 src/index.ts だけ） */
  meta?: unknown;
  /** exec esbuild の終了コード */
  exitCode?: number;
}
interface FakeConfig {
  /** install で node_modules/typescript を張る先（null なら張らない） */
  typescript: string | null;
  esbuild: FakeEsbuild;
}
interface Case {
  dir: string;
  worktree: string;
  pluginDir: string;
  dataDir: string;
  bin: string;
  tmp: string;
}
interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
  /** 偽の pnpm が受け取った呼び出し（引数・cwd・env の名前） */
  calls: { args: string[]; cwd: string; envKeys: string[] }[];
}

/** 偽の pnpm（CommonJS。シェルを通さず spawn で起動されるので、シバンに node の絶対パスを書く） */
function fakePnpmSource(): string {
  return `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const config = JSON.parse(fs.readFileSync(path.join(__dirname, "fake-pnpm.json"), "utf8"));
const args = process.argv.slice(2);
fs.appendFileSync(path.join(__dirname, "calls.log"), JSON.stringify({ args, cwd: process.cwd(), envKeys: Object.keys(process.env) }) + "\\n");
if (args[0] === "install") {
  if (config.typescript) {
    fs.mkdirSync(path.join(process.cwd(), "node_modules"), { recursive: true });
    fs.symlinkSync(config.typescript, path.join(process.cwd(), "node_modules", "typescript"));
  }
  process.exit(0);
}
if (args[0] === "exec" && args[1] === "tsc") process.exit(0);
if (args[0] === "exec" && args[1] === "esbuild") {
  const e = config.esbuild || {};
  if (e.exitCode) process.exit(e.exitCode);
  const out = args.find((a) => a.startsWith("--outfile=")).slice("--outfile=".length);
  const meta = args.find((a) => a.startsWith("--metafile=")).slice("--metafile=".length);
  fs.mkdirSync(path.dirname(path.join(process.cwd(), out)), { recursive: true });
  fs.writeFileSync(path.join(process.cwd(), out), e.bundle ?? "export const ok = 1;\\n");
  fs.writeFileSync(path.join(process.cwd(), meta), JSON.stringify(e.meta ?? { inputs: { "src/index.ts": { bytes: 1, imports: [] } } }));
  process.exit(0);
}
process.exit(9);
`;
}

/** 作業場（campaign-assets/<PRP>/plugin/server/src/）・データディレクトリ・偽の pnpm を作る */
function makeCase(sources: Record<string, string> | null, config: Partial<FakeConfig> = {}): Case {
  const dir = join(root, `case-${++serial}`);
  const worktree = join(dir, "worktree");
  const pluginDir = join(worktree, "campaign-assets", PRP, "plugin");
  const dataDir = join(dir, "data");
  const bin = join(dir, "bin");
  const tmp = join(dir, "tmp");
  mkdirSync(worktree, { recursive: true });
  mkdirSync(bin);
  mkdirSync(tmp);
  if (sources) {
    mkdirSync(join(pluginDir, "server", "src"), { recursive: true });
    for (const [rel, text] of Object.entries(sources)) {
      mkdirSync(dirname(join(pluginDir, "server", "src", rel)), { recursive: true });
      writeFileSync(join(pluginDir, "server", "src", rel), text);
    }
  }
  writeFileSync(join(bin, "pnpm"), fakePnpmSource());
  chmodSync(join(bin, "pnpm"), 0o755);
  writeFileSync(join(bin, "fake-pnpm.json"), JSON.stringify({ typescript: TYPESCRIPT_5, esbuild: {}, ...config }));
  writeFileSync(join(bin, "calls.log"), "");
  return { dir, worktree, pluginDir, dataDir, bin, tmp };
}

/** スクリプトを起動する（env は PATH〈偽の pnpm が先頭〉・HOME・TMPDIR と、子プロセスに渡らないことを確かめる秘密値だけ） */
function runScript(c: Case, args: string[], script: string = SCRIPT): RunResult {
  const result = spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    timeout: 120_000,
    env: {
      PATH: `${c.bin}:${process.env.PATH ?? ""}`,
      HOME: c.dir,
      TMPDIR: c.tmp,
      CONTROL_TEST_SECRET_TOKEN: "do-not-pass",
    },
  });
  const log = readFileSync(join(c.bin, "calls.log"), "utf8");
  const calls = log
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as RunResult["calls"][number]);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, calls };
}

const standardArgs = (c: Case) => ["--worktree", c.worktree, "--data-dir", c.dataDir, PRP];
const recordPath = (c: Case) => join(c.dataDir, "plugin-bundles", `${PRP}.json`);
const distPath = (c: Case) => join(c.pluginDir, "dist", "server.mjs");

/** 検査を通る原稿（process の許可のメンバー・arrow のリスナーの process.on・server.connect を含む） */
const CLEAN_INDEX = [
  'import { helper } from "./lib/helper.js";',
  'import { z } from "zod/v4";',
  'import { McpServer } from "@modelcontextprotocol/server";',
  'import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";',
  "console.error(typeof z, typeof McpServer, typeof StdioServerTransport);",
  "const server = { connect: (n: number) => n };",
  "server.connect(1);",
  'const level = process.env.LOG_LEVEL ?? "info";',
  "const args = process.argv.length;",
  'process.on("SIGINT", () => { process.exit(0); });',
  'console.error("ready", level, args, helper());',
  "",
].join("\n");
const CLEAN_SOURCES = { "index.ts": CLEAN_INDEX, "lib/helper.ts": "export const helper = (): string => \"ok\";\n" };

/** スクリプトの本文から NETWORK_PATTERNS の表を取り出す（正規表現のリテラルと文字列とコメントだけの配列） */
function scriptNetworkPatterns(): [RegExp, string][] {
  const text = readFileSync(SCRIPT, "utf8");
  const start = text.indexOf("const NETWORK_PATTERNS = [");
  const end = text.indexOf("\n];", start);
  if (start < 0 || end < 0) throw new Error("NETWORK_PATTERNS が見つからない");
  const literal = text.slice(start + "const NETWORK_PATTERNS = ".length, end + 2);
  // 評価するのはリポジトリの中のスクリプトの配列のリテラルだけ（外部の入力は入らない）。export が無いので本文から取り出す
  return new Function(`return ${literal};`)() as [RegExp, string][];
}

/** スクリプトと雛形を一時ディレクトリの ops/ に写す（CHECKOUT はスクリプトの 2 つ上）。replace で写しのスクリプトの本文を変える */
function copiedScript(dir: string, options: { template?: boolean; replace?: [string, string] } = {}): string {
  const copy = join(dir, "checkout");
  mkdirSync(join(copy, "ops", "scripts"), { recursive: true });
  let text = readFileSync(SCRIPT, "utf8");
  if (options.replace) {
    const [from, to] = options.replace;
    if (!text.includes(from)) throw new Error(`写しのスクリプトに ${from} が無い`);
    text = text.replace(from, to);
  }
  const script = join(copy, "ops", "scripts", "bundle-campaign-plugin.mjs");
  writeFileSync(script, text);
  if (options.template !== false) cpSync(TEMPLATE, join(copy, "ops", "templates", "plugin-server"), { recursive: true });
  return script;
}

// ---------- 前提 ----------

describe("テストの前提", () => {
  describe("正常系", () => {
    it("入力: 構文木の検査に使う typescript 5 系が手元にある", () => {
      const version = JSON.parse(readFileSync(join(TYPESCRIPT_5, "package.json"), "utf8")).version as string;
      expect(version).toMatch(/^5\./);
    });
  });
});

// ---------- 使い方の誤り ----------

describe("bundle-campaign-plugin.mjs の引数", () => {
  describe("正常系", () => {
    it("入力: --help は使い方を出して終了コード 2", () => {
      const c = makeCase(null);
      const result = runScript(c, ["--help"]);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("使い方: node ops/scripts/bundle-campaign-plugin.mjs --worktree");
    });
  });

  describe("異常系", () => {
    it("空入力: 引数が無ければ終了コード 2", () => {
      const c = makeCase(null);
      const result = runScript(c, []);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("--worktree に作業場の絶対パスを渡す");
    });

    it.each([
      ["相対パスの --worktree", ["--worktree", "worktree", PRP], "--worktree に作業場の絶対パスを渡す"],
      ["PRP の形でない proposal_id", ["--worktree", "/abs", "PRP-26-1"], "PRP-YYYY-NNNN の形の proposal_id を渡す"],
      ["知らないオプション", ["--worktree", "/abs", "--force", PRP], "知らないオプション --force"],
      ["引数が多すぎる", ["--worktree", "/abs", PRP, "PRP-2026-0100"], "引数が多すぎる"],
      ["--worktree の値が無い", ["--worktree"], "--worktree の値が無い"],
      ["相対パスの --data-dir", ["--worktree", "/abs", "--data-dir", "data", PRP], "--data-dir（CONTROL_DATA_DIR）は絶対パスにする"],
    ])("入力: %s は終了コード 2", (_name, args, message) => {
      const c = makeCase(null);
      const result = runScript(c, args);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain(message);
      expect(result.calls).toEqual([]);
    });
  });
});

// ---------- 作業場の形 ----------

describe("bundle-campaign-plugin.mjs の作業場の確かめ", () => {
  describe("異常系", () => {
    it("空入力: 作業場に campaign-assets/<PRP> が無ければ終了コード 1", () => {
      const c = makeCase(null);
      const result = runScript(c, standardArgs(c));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`campaign-assets/${PRP} が作業場に無い`);
      expect(result.calls).toEqual([]);
    });

    it("空入力: plugin/server/src が無ければ終了コード 1", () => {
      const c = makeCase(null);
      mkdirSync(c.pluginDir, { recursive: true });
      const result = runScript(c, standardArgs(c));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("plugin/server/src がディレクトリとして無い");
    });

    it("入力: データディレクトリが作業場の中なら、束ねる前に終了コード 1", () => {
      const c = makeCase(CLEAN_SOURCES);
      const result = runScript(c, ["--worktree", c.worktree, "--data-dir", join(c.worktree, "data"), PRP]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("データディレクトリが作業場の中にある");
      expect(result.calls).toEqual([]);
      expect(existsSync(distPath(c))).toBe(false);
    });

    it("入力: plugin までの途中のディレクトリがシンボリックリンクなら終了コード 1", () => {
      const c = makeCase(null);
      const outside = join(c.dir, "outside-plugin");
      mkdirSync(join(outside, "server", "src"), { recursive: true });
      writeFileSync(join(outside, "server", "src", "index.ts"), CLEAN_INDEX);
      mkdirSync(join(c.worktree, "campaign-assets", PRP), { recursive: true });
      symlinkSync(outside, c.pluginDir);
      const result = runScript(c, standardArgs(c));
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/plugin がディレクトリとして無い|途中にシンボリックリンクがある/);
      expect(result.calls).toEqual([]);
    });

    it("入力: src の中のシンボリックリンクは拒む（終了コード 1）", () => {
      const c = makeCase({ "index.ts": "export const a = 1;\n" });
      const secret = join(c.dir, "secret.ts");
      writeFileSync(secret, "export const s = 1;\n");
      symlinkSync(secret, join(c.pluginDir, "server", "src", "link.ts"));
      const result = runScript(c, standardArgs(c));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("link.ts: シンボリックリンクは使えない");
      expect(result.calls).toEqual([]);
    });

    it.each([
      ["入口の index.ts が無い", { "main.ts": "export const a = 1;\n" }, "入口の server/src/index.ts が無い"],
      [".ts 以外のファイル", { "index.ts": "export const a = 1;\n", "x.js": "1;\n" }, "x.js: .ts 以外のファイルは置けない"],
      [".d.ts のファイル", { "index.ts": "export const a = 1;\n", "x.d.ts": "export {};\n" }, "x.d.ts: .ts 以外のファイルは置けない"],
      ["src の外を指す相対の import", { "index.ts": 'import { a } from "../../secret.js";\n' }, "../../secret.js が server/src の外を指している"],
      ["JSON の相対の import", { "index.ts": 'import a from "./data.json";\n' }, "./data.json は .ts の原稿ではない"],
      ["絶対パスの import", { "index.ts": 'import a from "/etc/passwd";\n' }, "/etc/passwd は使えない（絶対パス・URL の形の指定子）"],
      ["URL の形の import", { "index.ts": 'import a from "https://x.example/a.js";\n' }, "は使えない（絶対パス・URL の形の指定子）"],
      ["雛形に無いパッケージ", { "index.ts": 'import a from "lodash";\n' }, "lodash は使えない（"],
      ["雛形の devDependencies（esbuild）", { "index.ts": 'import a from "esbuild";\n' }, "esbuild は使えない（"],
      ["許可していないサブパス（zod/v4/core）", { "index.ts": 'import a from "zod/v4/core";\n' }, "zod/v4/core は使えない（"],
      ["許可していないサブパス（SDK の内部）", { "index.ts": 'import a from "@modelcontextprotocol/server/dist/x.js";\n' }, "@modelcontextprotocol/server/dist/x.js は使えない（"],
    ])("入力: %s は束ねない（終了コード 1・install しない）", (_name, sources, message) => {
      const c = makeCase(sources);
      const result = runScript(c, standardArgs(c));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("原稿に問題がある");
      expect(result.stderr).toContain(message);
      expect(result.calls).toEqual([]);
    });

    it("サーバ: 雛形（ops/templates/plugin-server）が無ければ終了コード 1", () => {
      const c = makeCase(CLEAN_SOURCES);
      const script = copiedScript(c.dir, { template: false });
      const result = runScript(c, standardArgs(c), script);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("雛形 ops/templates/plugin-server が無い");
      expect(result.calls).toEqual([]);
    });

    it("サーバ: 雛形の package.json に typescript が無ければ終了コード 1（構文木の検査なしで進めない）", () => {
      const c = makeCase(CLEAN_SOURCES);
      const script = copiedScript(c.dir);
      const pkgPath = join(c.dir, "checkout", "ops", "templates", "plugin-server", "package.json");
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      delete pkg.devDependencies.typescript;
      writeFileSync(pkgPath, JSON.stringify(pkg));
      const result = runScript(c, standardArgs(c), script);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("雛形の package.json に typescript が無い");
      expect(result.calls).toEqual([]);
    });
  });
});

// ---------- 原稿の正規表現の段（install の前に止まる） ----------

describe("bundle-campaign-plugin.mjs の原稿の正規表現の検査", () => {
  describe("異常系", () => {
    it.each([
      ["fetch の参照", "const f = fetch;", "fetch"],
      ["fetch の呼び出し", 'fetch("https://x.example");', "外部への通信の痕跡がある（fetch の呼び出し）"],
      ["globalThis", "const g = globalThis;", "globalThis・global"],
      ["global", "const g = global;", "globalThis・global"],
      ["eval", 'eval("1");', "eval・Function"],
      ["Function(", 'const f = new Function("return 1");', "eval・Function"],
      ["Reflect", "Reflect.ownKeys({});", "Reflect・__proto__"],
      ["__proto__", "const p = ({}).__proto__;", "Reflect・__proto__"],
      ["getPrototypeOf", "Object.getPrototypeOf({});", "Reflect・__proto__"],
      ["constructor（クラス）", "class A { constructor() {} }", "constructor"],
      ["文字列のキーの constructor", 'const { "constructor": F } = () => {};', "constructor"],
      ["binding", "const b = (o: any) => o.binding(1);", "binding・_linkedBinding・dlopen"],
      ["process.dlopen", "process.dlopen({}, \"x\");", "process.binding・_linkedBinding・dlopen"],
      ["mainModule", "const m = process.mainModule;", "binding・_linkedBinding・dlopen・mainModule"],
      ["process の計算されたアクセス", 'const e = process["env"];', "process の計算されたアクセス（process[...]）"],
      ["process?.[...]", 'const e = process?.["env"];', "process の計算されたアクセス（process[...]）"],
      ["文字列リテラルの import()", 'const m = await import("./lib.js");', "動的な import()"],
      ["変数の import()", "const name = \"./lib.js\"; const m = await import(name);", "動的な import()"],
      ["node:fs の import", 'import { appendFileSync } from "node:fs";', "node:fs は使えない（許可した node: の組み込みだけ"],
      ["node:fs/promises の import", 'import { readFile } from "node:fs/promises";', "node:fs/promises は使えない"],
      ["node:os の import", 'import { homedir } from "node:os";', "node:os は使えない"],
      ["node:process の import", 'import proc from "node:process";', "node:process は使えない"],
      ["node: の無い組み込みの import", 'import fs from "fs";', "index.ts: fs は使えない（"],
      ["node:http の import", 'import http from "node:http";', "外部への通信の痕跡がある（通信・子プロセスのモジュールの読み込み）"],
      ["child_process の import", 'import { spawn } from "child_process";', "通信・子プロセスのモジュールの読み込み"],
      ["process.stdin.connect", 'process.stdin.connect(1, "x");', "process の stdin・stdout・stderr の connect"],
      ["process?.stdout?.connect", "const p = 1; process?.stdout?.connect(p);", "process の stdin・stdout・stderr の connect"],
      ["process . stderr . connect（空白入り）", "process . stderr . connect(2);", "process の stdin・stdout・stderr の connect"],
      ["__require", "const __require = 1;", "束ねの内部の名前（__require・__comegin で始まる識別子）"],
      ["__comegin で始まる名前", "const __cominginX = 1; const __comeginX = 2;", "束ねの内部の名前"],
      ["createRequire", 'import { createRequire } from "node:module";', "require・createRequire"],
      ["require", 'const r = require("zod");', "require・createRequire"],
      ["getBuiltinModule", 'const m = process.getBuiltinModule("node:http");', "process.getBuiltinModule"],
      ["\\u のエスケープ", String.raw`const s = "\u0063onstructor";`, "\\u・\\x のエスケープ"],
      ["\\x のエスケープ", String.raw`const s = "\x63";`, "\\u・\\x のエスケープ"],
      ["import の属性（with）", 'import t from "./a.ts" with { type: "text" };', "import の属性（with { type: ... }）"],
      ["三重スラッシュの指示", '/// <reference path="../../../secret.d.ts" />\nexport {};', "三重スラッシュの指示（/// <reference>）"],
      ["コメントの中の fetch", "// ここでは fetch しない\nexport const a = 1;", "fetch"],
    ])("入力: %s は install の前に止まる（終了コード 1）", (_name, code, message) => {
      const c = makeCase({ "index.ts": `${code}\n` });
      const result = runScript(c, standardArgs(c));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("原稿に問題がある");
      expect(result.stderr).toContain(message);
      expect(result.calls).toEqual([]);
      expect(existsSync(distPath(c))).toBe(false);
      expect(existsSync(recordPath(c))).toBe(false);
    });

    it("入力: 入口以外のファイルの違反も見つける", () => {
      const c = makeCase({ "index.ts": 'import { a } from "./deep/a.js";\nconsole.error(a);\n', "deep/a.ts": "export const a = globalThis;\n" });
      const result = runScript(c, standardArgs(c));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("deep/a.ts: 使えない書き方がある（globalThis・global）");
    });
  });
});

// ---------- 構文木の段（正規表現をすり抜ける形） ----------

describe("bundle-campaign-plugin.mjs の構文木の検査", () => {
  describe("正常系", () => {
    it("入力: 検査を通る原稿は、install → 構文木 → tsc → esbuild の順に進み、dist と記録を書く（終了コード 0）", () => {
      const bundle = "#!/usr/bin/env node\nconst server = { connect: (n) => n };\nserver.connect(1);\n";
      const c = makeCase(CLEAN_SOURCES, { esbuild: { bundle } });
      const result = runScript(c, standardArgs(c));
      expect(result.stderr).not.toContain("エラー:");
      expect(result.status).toBe(0);
      expect(result.stderr).toContain("構文木の検査の陽性の対照: 囮で 5 件の違反（期待どおり）");
      expect(result.stdout).toContain(`書いた: ${distPath(c)}`);

      // 偽の pnpm への呼び出しの順と引数
      expect(result.calls.map((call) => call.args.slice(0, 2))).toEqual([
        ["install", "--frozen-lockfile"],
        ["exec", "tsc"],
        ["exec", "esbuild"],
      ]);
      expect(result.calls[0]!.args).toEqual(["install", "--frozen-lockfile", "--ignore-scripts"]);
      const esbuildArgs = result.calls[2]!.args;
      expect(esbuildArgs).toContain("--bundle");
      expect(esbuildArgs).toContain("--metafile=meta.json");
      expect(esbuildArgs).toContain("--legal-comments=none");
      expect(esbuildArgs).toContain("--target=node22");
      expect(esbuildArgs.some((arg) => arg.startsWith("--banner"))).toBe(false);

      // 子プロセスの env は許可リストだけ（秘密値は渡らない）
      for (const call of result.calls) {
        expect(call.envKeys).not.toContain("CONTROL_TEST_SECRET_TOKEN");
        expect(call.envKeys).toContain("PATH");
        expect(call.envKeys).toContain("npm_config_ignore_scripts");
      }

      // 作業場の dist と、作業場の外の記録（700・600。sources は server/src の各ファイル）
      expect(readFileSync(distPath(c), "utf8")).toBe(bundle);
      const record = JSON.parse(readFileSync(recordPath(c), "utf8"));
      expect(record.proposal_id).toBe(PRP);
      expect(record.bytes).toBe(Buffer.byteLength(bundle));
      expect(record.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(Object.keys(record.sources)).toEqual(["server/src/index.ts", "server/src/lib/helper.ts"]);
      expect(record.template.devDependencies.typescript).toBeDefined();
      expect(statSync(recordPath(c)).mode & 0o777).toBe(0o600);
      expect(statSync(join(c.dataDir, "plugin-bundles")).mode & 0o777).toBe(0o700);

      // 一時ディレクトリ（node_modules を含む）は消える
      expect(readdirSync(c.tmp)).toEqual([]);
    });
  });

  describe("異常系", () => {
    it.each([
      ["process.stdin.write", 'process.stdin.write("x");', "process.stdin は使えない"],
      ["process.stdin.on（connect の正規表現には当たらない）", 'process.stdin.on("data", () => {});', "process.stdin は使えない"],
      ["process.stdout", 'process.stdout.write("x");', "process.stdout は使えない"],
      ["process.stderr", 'process.stderr.write("x");', "process.stderr は使えない"],
      ["process の許可外のメンバー", "const c = process.cwd();", "process.cwd は使えない"],
      ["process のそのままの参照", "const p = process;", "process をそのまま使っている"],
      ["function 式のリスナーの process.on", 'process.on("SIGINT", function () {});', "process.on は"],
      ["戻り値を使う process.once", 'const r = process.once("SIGTERM", () => {});', "process.once は"],
      ["キーが変数の計算されたアクセス", 'const t: Record<string, number> = { a: 1 }; const k = "a"; console.error(t[k]);', "計算されたアクセス（a[b] のキーが文字列・数値のリテラルでない）"],
      ["計算されたプロパティ名", 'const k = "a"; const o = { [k]: 1 }; console.error(o);', "計算されたプロパティ名（[式]）は使えない"],
      ["Object.entries", "console.error(Object.entries({}));", "Object.entries は使えない"],
      ["Object のそのままの参照", "const O = Object; console.error(O);", "Object をそのまま使っている"],
      ["navigator", "console.error(navigator.userAgent);", "navigator への参照"],
      ["zod の core（z.core.Doc は文字列からコードを作る）", "declare const z: { core: unknown }; console.error(z.core);", "core への参照"],
      ["zod の Doc", "declare const Doc: unknown; console.error(Doc);", "Doc への参照"],
      ["zod の compile（Doc の compile は new Function）", "declare const d: { compile(): unknown }; console.error(d.compile());", "compile への参照"],
      ["z.core.Doc の連鎖", "declare const z: { core: { Doc: unknown } }; console.error(z.core.Doc);", "core への参照"],
      ["文字列の WebSocket", 'const w = "WebSocket"; console.error(w);', '文字列 "WebSocket"'],
      ["分割の束縛の values", "const o = { values: 1 }; const { values: v } = o; console.error(v);", "分割の束縛で values を取り出している"],
      ["文字列のキーの entries", 'const o = { "entries": 1 }; console.error(o);', '文字列のキー "entries"'],
    ])("入力: %s は構文木の検査で止まる（終了コード 1・esbuild に進まない）", (_name, code, message) => {
      const c = makeCase({ "index.ts": `${code}\n` });
      const result = runScript(c, standardArgs(c));
      expect(result.status).toBe(1);
      expect(result.stderr).not.toContain("原稿に問題がある");
      expect(result.stderr).toContain("原稿の構文木の検査に通らない");
      expect(result.stderr).toContain(message);
      expect(result.calls.map((call) => call.args[0])).toEqual(["install"]);
      expect(existsSync(distPath(c))).toBe(false);
      expect(existsSync(recordPath(c))).toBe(false);
      expect(readdirSync(c.tmp)).toEqual([]);
    });

    it("サーバ: 構文木の API（typescript）を読み込めなければ束ねない（検査のプロセスは 3 で終わり、スクリプトは終了コード 1）", () => {
      const c = makeCase(CLEAN_SOURCES, { typescript: null });
      const result = runScript(c, standardArgs(c));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("typescript の構文木の API を読み込めない");
      expect(result.stderr).toContain("構文木の検査が終了コード 3 で失敗した");
      expect(result.calls.map((call) => call.args[0])).toEqual(["install"]);
      expect(existsSync(distPath(c))).toBe(false);
    });

    it("サーバ: 囮の違反の件数が期待と違えば終了コード 3（検査が働いていないので進めない）", () => {
      const c = makeCase(CLEAN_SOURCES);
      const script = copiedScript(c.dir, { replace: ["const AST_DECOY_EXPECTED = 5;", "const AST_DECOY_EXPECTED = 6;"] });
      const result = runScript(c, standardArgs(c), script);
      expect(result.status).toBe(3);
      expect(result.stderr).toContain("構文木の検査の陽性の対照（囮）で決まった違反が出ない（5 件・4 行。期待は 6 件・4 行）");
      expect(result.calls.map((call) => call.args[0])).toEqual(["install"]);
      expect(existsSync(distPath(c))).toBe(false);
      expect(existsSync(recordPath(c))).toBe(false);
    });

    it("サーバ: 囮の行数が期待と違っても終了コード 3", () => {
      const c = makeCase(CLEAN_SOURCES);
      const script = copiedScript(c.dir, { replace: ["const AST_DECOY_LINES = 4;", "const AST_DECOY_LINES = 3;"] });
      const result = runScript(c, standardArgs(c), script);
      expect(result.status).toBe(3);
      expect(result.stderr).toContain("期待は 5 件・3 行");
    });
  });
});

// ---------- 束ねた後の検査（esbuild の出力と metafile） ----------

describe("bundle-campaign-plugin.mjs の束ねた後の検査", () => {
  describe("異常系", () => {
    it.each([
      ["__require の shim", "var __require = (x) => x;\n__require(\"a\");\n", "実行時に require を使う（esbuild の __require の shim がある）"],
      ["Dynamic require of の文", 'throw Error("Dynamic require of \\"x\\" is not supported");\n', "実行時に require を使う"],
      ["変数の import()", "const name = 'x'; await import(name);\n", "文字列リテラルでない import() がある"],
      ["${} のあるテンプレートの import()", "const n = 'x'; await import(`./${n}.js`);\n", "文字列リテラルでない import() がある"],
      ["fetch の呼び出し", 'fetch("https://x.example");\n', "外部への通信の痕跡がある（fetch の呼び出し）"],
      ["process.stdin.connect", 'process.stdin.connect(1, "x");\n', "外部への通信の痕跡がある（process の stdin・stdout・stderr の connect）"],
      ["node:http の import", 'import http from "node:http";\n', "通信・子プロセスのモジュールの読み込み"],
    ])("入力: 束ねた出力に %s があれば作業場に書かない（終了コード 1）", (_name, bundle, message) => {
      const c = makeCase(CLEAN_SOURCES, { esbuild: { bundle } });
      const result = runScript(c, standardArgs(c));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(message);
      expect(existsSync(distPath(c))).toBe(false);
      expect(existsSync(recordPath(c))).toBe(false);
      expect(readdirSync(c.tmp)).toEqual([]);
    });

    it("入力: 束ねた出力の文字列リテラルの import() は止めない", () => {
      const c = makeCase(CLEAN_SOURCES, { esbuild: { bundle: 'const m = await import("./a.js");\n' } });
      const result = runScript(c, standardArgs(c));
      expect(result.status).toBe(0);
      expect(existsSync(distPath(c))).toBe(true);
    });

    it("入力: metafile が src・node_modules の外のファイルを読み込んでいれば止める", () => {
      const c = makeCase(CLEAN_SOURCES);
      const outside = join(c.dir, "prod.conf.json");
      writeFileSync(outside, "{}");
      writeFileSync(
        join(c.bin, "fake-pnpm.json"),
        JSON.stringify({ typescript: TYPESCRIPT_5, esbuild: { meta: { inputs: { "src/index.ts": { imports: [] }, [outside]: { imports: [] } } } } }),
      );
      const result = runScript(c, standardArgs(c));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("束ねに入ったファイルが境界の外にある");
      expect(result.stderr).toContain("一時ディレクトリの src・node_modules の外のファイルを読み込んでいる");
      expect(existsSync(distPath(c))).toBe(false);
    });

    it.each([
      ["外部のままの node:http", { "src/index.ts": { imports: [{ path: "node:http", kind: "import-statement", external: true }] } }, "外部のままの node:http は使えない"],
      ["import の属性付きの読み込み", { "src/index.ts": { imports: [{ path: "x", kind: "import-statement", with: { type: "text" } }] } }, "import の属性付きで読み込んでいる"],
      ["require-resolve の読み込み", { "src/index.ts": { imports: [{ path: "x", kind: "require-resolve" }] } }, "require-resolve の読み込みは使えない"],
      ["実体の無い名前空間付きのキー", { "src/index.ts": { imports: [] }, "data:text/plain,abc": { imports: [] } }, "実体のファイルが無い"],
      ["入口の無い metafile", { "src/lib/helper.ts": { imports: [] } }, "metafile に入口の src/index.ts が無い"],
    ])("入力: metafile に %s があれば止める", (_name, inputs, message) => {
      const c = makeCase(CLEAN_SOURCES, { esbuild: { meta: { inputs } } });
      const result = runScript(c, standardArgs(c));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(message);
      expect(existsSync(distPath(c))).toBe(false);
    });

    it("空入力: metafile の inputs が空なら止める", () => {
      const c = makeCase(CLEAN_SOURCES, { esbuild: { meta: { inputs: {} } } });
      const result = runScript(c, standardArgs(c));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("metafile に inputs が無い");
    });

    it("サーバ: esbuild が失敗すれば終了コード 1（作業場に書かない）", () => {
      const c = makeCase(CLEAN_SOURCES, { esbuild: { exitCode: 1 } });
      const result = runScript(c, standardArgs(c));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("pnpm exec が終了コード 1 で失敗した");
      expect(existsSync(distPath(c))).toBe(false);
    });

    it("入力: plugin/dist がシンボリックリンクなら書かない", () => {
      const c = makeCase(CLEAN_SOURCES);
      const elsewhere = join(c.dir, "elsewhere");
      mkdirSync(elsewhere);
      symlinkSync(elsewhere, join(c.pluginDir, "dist"));
      const result = runScript(c, standardArgs(c));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("plugin/dist がディレクトリでない（シンボリックリンクなど）");
      expect(readdirSync(elsewhere)).toEqual([]);
      expect(existsSync(recordPath(c))).toBe(false);
    });
  });
});

// ---------- 通信の痕跡の正規表現の表 ----------

describe("NETWORK_PATTERNS（束ねのスクリプト）と PLUGIN_NETWORK_PATTERNS（campaign-asset-upload）", () => {
  const patterns = scriptNetworkPatterns();
  const tracesIn = (text: string) => patterns.filter(([pattern]) => pattern.test(text)).map(([, label]) => label);
  const CONNECT = "process の stdin・stdout・stderr の connect";

  describe("正常系", () => {
    it("入力: 2 つの表は同じ正規表現（source と flags）とラベルを同じ順に持つ", () => {
      expect(patterns.length).toBe(PLUGIN_NETWORK_PATTERNS.length);
      patterns.forEach(([pattern, label], index) => {
        const [other, otherLabel] = PLUGIN_NETWORK_PATTERNS[index]!;
        expect(pattern.source, label).toBe(other.source);
        expect(pattern.flags, label).toBe(other.flags);
        expect(label).toBe(otherLabel);
      });
    });

    it.each(['process.stdin.connect(1,"x")', "process?.stdout?.connect(p)", "process . stderr . connect"])("入力: %s は process の std*.connect に当たる", (text) => {
      expect(tracesIn(text)).toContain(CONNECT);
    });

    it.each(["server.connect(transport)", 'process.stdin.on("data")', "this.server.connect(transport)", "process.stdout.write(x)"])(
      "入力: %s は process の std*.connect に当たらない",
      (text) => {
        expect(tracesIn(text)).not.toContain(CONNECT);
      },
    );

    it("空入力: 空の文字列はどの痕跡にも当たらない", () => {
      expect(tracesIn("")).toEqual([]);
    });
  });

  describe("異常系", () => {
    it.each([
      ["x.binding.call(p)", "binding・_linkedBinding・dlopen"],
      ["a?.binding?.(1)", "binding・_linkedBinding・dlopen"],
      ["q._linkedBinding", "binding・_linkedBinding・dlopen"],
      ["q.dlopen", "binding・_linkedBinding・dlopen"],
      ["process.binding('fs')", "process.binding・_linkedBinding・dlopen"],
      ['import("node:child_process")', "通信・子プロセスのモジュールの読み込み"],
      ['__require("ws")', "通信・子プロセスのモジュールの読み込み"],
      ["var __require = 1", "実行時の require（createRequire・__require）"],
      ['import { createRequire } from "node:module"', "実行時の require（createRequire・__require）"],
      ["new WebSocket(u)", "WebSocket"],
      ["navigator.sendBeacon(u)", "sendBeacon"],
    ])("入力: %s は痕跡（%s）として当たる", (text, label) => {
      expect(tracesIn(text)).toContain(label);
    });

    it.each(["y.bindings(1)", "o.binding = 1"])("入力: %s は binding の痕跡に当たらない（誤検知しない）", (text) => {
      expect(tracesIn(text)).not.toContain("binding・_linkedBinding・dlopen");
    });
  });
});
