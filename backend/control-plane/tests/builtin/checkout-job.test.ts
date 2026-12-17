// runPnpmScript のプロセスの止め方（2026-12-17。Task 4A）。
// weekly-a11y が時間切れになったとき、pnpm だけを止めて孫（playwright・chromium・astro preview）が stderr のパイプを
// 握ったまま動き続け、close を待つ実行が窓を大きく超えた（11-30〜12-14 は開始から 53〜59 分後に終わった）。
// ここでは spawn を差し替えず、本物の pnpm に「孫を残す小さなスクリプト」を動かして確かめる（外のサービスには繋がない）。
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { childEnv, runPnpmScript } from "../../src/builtin/checkout-job.js";
import { tempDir } from "../helpers/runner.js";

let root: string;
let cleanup: () => void;
/** テストが作ったプロセス（失敗したときの後片付け用） */
let spawned: number[] = [];

/**
 * 孫を作って pid を書き出すスクリプト。孫は stderr を受け継ぐ（パイプを握る）。mode が exit なら自分はすぐ終わる。
 * mode が session なら、孫を新しいセッション（detached）で起こす。Playwright の webServer（astro preview）と同じ形で、
 * プロセスのグループに送っただけでは届かない（2026-12-17 に本物の pnpm a11y:ci で、preview が 4323 を握ったまま残った）
 */
const MIDDLE = `
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
const [, , pidFile, mode] = process.argv;
const grandchild = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: ["ignore", "inherit", "inherit"], detached: mode === "session" });
writeFileSync(pidFile, JSON.stringify({ middle: process.pid, grandchild: grandchild.pid }));
if (mode === "exit") process.exit(0);
setInterval(() => {}, 1000);
`;

function writeProject(mode: "hang" | "exit" | "session") {
  writeFileSync(join(root, "middle.mjs"), MIDDLE);
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "cp-kill-fixture", private: true, scripts: { job: `node middle.mjs pids.json ${mode}` } }),
  );
}

function readPids(): { middle: number; grandchild: number } {
  const pids = JSON.parse(readFileSync(join(root, "pids.json"), "utf8")) as { middle: number; grandchild: number };
  spawned.push(pids.middle, pids.grandchild);
  return pids;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** pid が消えるまで待つ（止まった直後は親に回収されるまでの間だけ残ることがある） */
async function gone(pid: number, withinMs = 3_000): Promise<boolean> {
  const deadline = Date.now() + withinMs;
  while (Date.now() < deadline) {
    if (!alive(pid)) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return !alive(pid);
}

/** 待ちが limitMs のうちに解けたか。解けなければ "hung" */
function within<T>(promise: Promise<T>, limitMs: number): Promise<T | "hung"> {
  return Promise.race([promise, new Promise<"hung">((r) => setTimeout(() => r("hung"), limitMs).unref())]);
}

const run = (overrides: { timeoutSec?: number; signal?: AbortSignal } = {}) =>
  runPnpmScript({
    cwd: root,
    script: "job",
    env: childEnv(join(root, "home"), null),
    timeoutSec: overrides.timeoutSec ?? 60,
    signal: overrides.signal ?? new AbortController().signal,
  });

/** pids.json ができるまで待つ（pnpm の起動を待つ） */
async function waitForPids(): Promise<{ middle: number; grandchild: number }> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      return readPids();
    } catch {
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  throw new Error("pids.json が作られなかった");
}

beforeEach(() => {
  ({ dir: root, cleanup } = tempDir("cp-kill-"));
  spawned = [];
});
afterEach(() => {
  for (const pid of spawned) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // もう止まっている
    }
  }
  cleanup();
});

describe("runPnpmScript のプロセスの止め方", () => {
  describe("正常系", () => {
    it("子が自分で終われば、孫が stderr のパイプを握っていても待ちが解け、残った孫も止める", async () => {
      writeProject("exit");
      const result = await within(run(), 12_000);
      expect(result).not.toBe("hung");
      expect(result).toMatchObject({ code: 0, timedOut: false });
      const { grandchild } = readPids();
      expect(await gone(grandchild, 8_000)).toBe(true);
    });
  });

  describe("異常系", () => {
    it("空入力: package.json に無いスクリプトなら、0 以外の終了コードですぐに返る", async () => {
      writeFileSync(join(root, "package.json"), JSON.stringify({ name: "cp-kill-fixture", private: true, scripts: {} }));
      const result = await within(run(), 12_000);
      expect(result).not.toBe("hung");
      expect(result).toMatchObject({ timedOut: false });
      expect((result as { code: number | null }).code).not.toBe(0);
    });

    it("サーバ: timeout_sec を過ぎたら、子だけでなく孫まで止め、待ちは上限 + 数秒で解ける", async () => {
      writeProject("hang");
      const startedAt = Date.now();
      // pnpm の起動に 1〜2 秒かかる。孫ができてから上限に届くよう、上限は 4 秒にする
      const running = within(run({ timeoutSec: 4 }), 15_000);
      const { middle, grandchild } = await waitForPids();
      const result = await running;
      expect(result).not.toBe("hung");
      expect(result).toMatchObject({ timedOut: true });
      // 上限 4 秒 + 数秒（孫は SIGTERM で止まるので、SIGKILL までの 5 秒は待たない）
      expect(Date.now() - startedAt).toBeLessThan(9_000);
      expect(await gone(middle)).toBe(true);
      expect(await gone(grandchild)).toBe(true);
    });

    it("サーバ: 孫が新しいセッションに移っていても（Playwright の webServer の形）、時間切れで止める", async () => {
      writeProject("session");
      const running = within(run({ timeoutSec: 4 }), 15_000);
      const { middle, grandchild } = await waitForPids();
      const result = await running;
      expect(result).not.toBe("hung");
      expect(result).toMatchObject({ timedOut: true });
      expect(await gone(middle)).toBe(true);
      expect(await gone(grandchild)).toBe(true);
    });

    it("入力: 停止要求でも孫まで止める", async () => {
      writeProject("hang");
      const stop = new AbortController();
      const running = run({ signal: stop.signal });
      const { middle, grandchild } = await waitForPids();
      stop.abort();
      const result = await within(running, 10_000);
      expect(result).not.toBe("hung");
      expect(await gone(middle)).toBe(true);
      expect(await gone(grandchild)).toBe(true);
    });
  });
});
