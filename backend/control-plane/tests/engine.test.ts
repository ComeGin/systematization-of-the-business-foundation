// エージェントの起動（runner/agent の runAgent）と builtin の実行（BUILTIN_HANDLERS）は vi.mock で差し替え、
// Agent SDK・GitHub・AWS・Chatwoot には繋がない。E-15 は makeCtx の :memory: の SQLite（基準 D の例外: 記録の中身を確かめるのが本質）。
// エージェント定義と E-13 の数え上げは、エンジン自身のファイル操作なので os.tmpdir() の下の一時ディレクトリで確かめる。
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ControlPlaneConfig } from "../src/config.js";
import type { BuiltinInput, RunResult } from "../src/context.js";
import type { BuiltinJob, CycleItemState, ProposalKind } from "../src/contract.js";
import { createdOf } from "../src/cycle/previews.js";
import { readProposals, readProposalText } from "../src/cycle/proposals.js";
import { Engine } from "../src/engine.js";
import { type ContentPlan, StrapiClient } from "../src/integrations/strapi.js";
import type { RunLogCopier } from "../src/integrations/runlog.js";
import type { AgentRunInput } from "../src/runner/agent.js";
import { ULID_PATTERN } from "../src/ulid.js";
import { deferred, makeConfig, makeCtx, makeJob, proposalText, tempDir, writeAt } from "./helpers/runner.js";

const mocks = vi.hoisted(() => ({
  runAgent: vi.fn(),
  handlers: {} as Record<string, ReturnType<typeof vi.fn>>,
}));
vi.mock("../src/runner/agent.js", () => ({ runAgent: mocks.runAgent }));
// E-13 の全文の読み込みは本物を使い、読めない場合のテストだけ 1 回分を差し替える
vi.mock("../src/cycle/proposals.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/cycle/proposals.js")>();
  return { ...actual, readProposals: vi.fn(actual.readProposals), readProposalText: vi.fn(actual.readProposalText) };
});
vi.mock("../src/builtin/index.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/builtin/index.js")>()),
  BUILTIN_HANDLERS: mocks.handlers,
}));

const PROPOSALS = "docs/proposals";
const BUILTINS: BuiltinJob[] = [
  "heartbeat",
  "i13-file",
  "miswrite-check",
  "silence-check",
  "lighthouse",
  "published-article-check",
  "runlog-flush",
  "n8n-export",
  "a11y",
  "article-cover",
  "campaign-asset-upload",
  "campaign-send",
  "cycle-open",
  "cycle-collect",
  "cycle-close",
  "backup",
];

let root: string;
let cleanup: () => void;
let ctx: ReturnType<typeof makeCtx>;
let engine: Engine;

const ok = (summary = "完了"): RunResult => ({ outcome: "success", summary, targetIds: [] });

function writeAgent(name: string) {
  writeAt(join(root, "main"), `.claude/agents/${name}.md`, `---\nname: ${name}\ndescription: d\ntools: Read, Write\n---\n本文\n`);
}

async function finished(runId: string) {
  await vi.waitFor(() => expect(ctx.runs.get(runId)?.status).toBe("finished"));
  return ctx.runs.get(runId)!;
}

const logged = () => vi.mocked(console.error).mock.calls.map((call) => String(call[0])).join("\n");

/** 周の起点のある設定でエンジンを作り直す（作用のジョブの項目が作られる） */
function setupCycleEngine(overrides: Partial<ControlPlaneConfig> = {}) {
  ctx = makeCtx(
    makeConfig({
      mainCheckout: join(root, "main"),
      worktree: join(root, "wt"),
      anthropic: { apiKey: "sk-ant-test" },
      cycleAnchor: "2026-12-21",
      strapi: { baseUrl: "https://cms.example.com", readToken: "strapi-read", writeToken: null },
      ...overrides,
    }),
  );
  engine = new Engine(ctx);
}

const PLAN = "abcdefghij0123456789";

/** Strapi の企画。既定は承認済みで、記事はまだ無い */
const planOf = (phrase: string, overrides: Partial<ContentPlan> = {}): ContentPlan => ({
  documentId: PLAN,
  phrase,
  monthlyVolume: null,
  titleDraft: "題",
  outline: "構成",
  planState: "approved",
  articleDocumentId: null,
  articleSlug: null,
  updatedAt: "2026-12-29T00:00:00.000Z",
  ...overrides,
});

/** 起動の前に読む企画を差し替える（既定は、求めた語句のすべてに承認済みの企画がある） */
const stubPlans = (plans?: ContentPlan[]) =>
  vi.spyOn(StrapiClient.prototype, "listContentPlans").mockImplementation(async (phrases) => plans ?? phrases.map((phrase) => planOf(phrase)));

/** 新規の配布物の解説記事の語句（change.explainer.query） */
const explainerQuery = (id: string) => `解説の語 ${id}`;

const NEW_DISTRIBUTABLE = { identifier: "distributable:care-plan@v1", description: "読者: midsize_owner\n版: 新規\nPlugin の変更: あり" };

/** 承認済みの E-13 を main に置く。種類・識別子・change.description を差し替える */
function writeProposal(id: string, kind: ProposalKind, options: { identifier: string; description: string; explainer?: boolean; query?: string }) {
  // 新規の配布物には、解説記事の語句と問いを書く（explainer: false なら、企画の経路より前の形）
  const explainer = (options.explainer ?? true) && kind === "distributable" && options.identifier.endsWith("@v1");
  const text = proposalText({ id, state: "approved", identifier: options.identifier })
    .replace("kind: technical_seo", `kind: ${kind}`)
    .replace('description: "変更の説明"', `description: ${JSON.stringify(options.description)}`)
    .replace("  diff_ref: null", `${explainer ? `  explainer: { query: ${options.query ?? explainerQuery(id)}, question: 何を確かめればよいか }\n` : ""}  diff_ref: null`);
  writeAt(join(root, "main"), `${PROPOSALS}/${id}.md`, text);
}

/** プロンプトの最後に付く、main の E-13 の全文 */
const proposalBlock = (id: string) => `PROPOSAL: ${id}\n${readFileSync(join(root, "main", PROPOSALS, `${id}.md`), "utf8")}`;

/** 確かめ済みの distributable の項目（テーマ care-plan） */
function seedDistributable(
  target: ReturnType<typeof makeCtx>,
  proposalId: string,
  version: number,
  documentId: string,
  state: CycleItemState = "confirmed",
) {
  target.cycles.openCycle("C-2026-12-07", "2026-12-07T00:00:00+09:00", "2026-12-21T00:00:00+09:00", false);
  target.cycles.upsertItem({
    cycleId: "C-2026-12-07",
    kind: "distributable",
    stage: "draft",
    sourceRef: proposalId,
    proposalId,
    title: "配布物",
    summary: "配布物",
    evidence: [],
    preview: {
      kind: "distributable",
      documentId,
      slug: "care-plan",
      titleText: "題",
      description: "説明",
      coverUrl: null,
      bodyMarkdown: "本文",
      theme: "care-plan",
      version,
      reader: "midsize_owner",
      pluginChanged: true,
      assets: [],
      lostKinds: [],
      plugin: null,
    },
    state,
  });
}

beforeEach(() => {
  ({ dir: root, cleanup } = tempDir("cp-engine-"));
  ctx = makeCtx(
    makeConfig({ mainCheckout: join(root, "main"), worktree: join(root, "wt"), anthropic: { apiKey: "sk-ant-test" } }),
  );
  engine = new Engine(ctx);
  for (const builtin of BUILTINS) mocks.handlers[builtin] = vi.fn(async () => ok());
  mocks.runAgent.mockImplementation(async () => ok("エージェントが完了"));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  stubPlans();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("Engine.start の起動の流れ", () => {
  describe("正常系", () => {
    it("running の行を先に書いてから実行し、結果で確定してリースを返す", async () => {
      let seenDuringRun: unknown;
      mocks.handlers["silence-check"]!.mockImplementation(async ({ runId }: BuiltinInput) => {
        seenDuringRun = ctx.runs.get(runId);
        return ok("沈黙なし");
      });
      const accepted = await engine.start({ trigger: "schedule", job: makeJob() });
      expect(accepted.accepted).toBe(true);
      expect(accepted.runId).toMatch(ULID_PATTERN);

      const record = await finished(accepted.runId);
      expect(seenDuringRun).toMatchObject({ status: "running", outcome: null, jobId: "sample-job", builtin: "silence-check" });
      expect(record).toMatchObject({ status: "finished", outcome: "success", summary: "沈黙なし", trigger: "schedule" });
      expect(ctx.leases.acquire("job:sample-job", "other", 1_000)).toBe(true);
    });

    it("リース時間は timeout_sec + 60 秒", async () => {
      const acquire = vi.spyOn(ctx.leases, "acquire");
      const { runId } = await engine.start({ trigger: "schedule", job: makeJob({ timeoutSec: 120 }) });
      expect(acquire).toHaveBeenCalledWith("job:sample-job", runId, 180_000);
      await finished(runId);
    });

    it("builtin に runId・打ち切りの signal・timeout_sec・定義を渡す", async () => {
      const job = makeJob({ timeoutSec: 45 });
      const { runId } = await engine.start({ trigger: "schedule", job });
      await finished(runId);
      const args = mocks.handlers["silence-check"]!.mock.calls[0]![0] as BuiltinInput;
      expect(args).toMatchObject({ runId, timeoutSec: 45, job });
      expect(args.signal).toBeInstanceOf(AbortSignal);
    });

    it("完了を待たずに返す", async () => {
      const gate = deferred<RunResult>();
      mocks.handlers["silence-check"]!.mockReturnValue(gate.promise);
      const { runId, accepted } = await engine.start({ trigger: "manual", job: makeJob() });
      expect(accepted).toBe(true);
      expect(ctx.runs.get(runId)!.status).toBe("running");
      expect(engine.activeCount).toBe(1);
      gate.resolve(ok());
      await finished(runId);
      await vi.waitFor(() => expect(engine.activeCount).toBe(0));
    });

    it("終了時と見送り時に S3 への写しを試みる", async () => {
      const flush = vi.fn(async () => ({ sent: 1, alreadyCopied: 0, remaining: 0, failureClass: null }));
      ctx.copier = { flush } as unknown as RunLogCopier;
      const { runId } = await engine.start({ trigger: "schedule", job: makeJob() });
      await finished(runId);
      await vi.waitFor(() => expect(flush).toHaveBeenCalledTimes(1));
      await engine.start({ trigger: "schedule", job: makeJob({ builtin: "i13-file" }) });
      await vi.waitFor(() => expect(flush).toHaveBeenCalledTimes(2));
    });

    it("空入力: AWS が無効（copier が null）なら写しを試みずに終わる", async () => {
      ctx.copier = null;
      const { runId } = await engine.start({ trigger: "schedule", job: makeJob() });
      expect((await finished(runId)).outcome).toBe("success");
    });
  });

  describe("異常系", () => {
    it("サーバ: S3 への写しの失敗は実行の記録に影響せず、ログには例外の名前だけを出す", async () => {
      const flush = vi.fn(async () => {
        throw new Error("S3 down: AKIASECRETKEYVALUE");
      });
      ctx.copier = { flush } as unknown as RunLogCopier;
      const { runId } = await engine.start({ trigger: "schedule", job: makeJob() });
      expect((await finished(runId)).outcome).toBe("success");
      await vi.waitFor(() => expect(flush).toHaveBeenCalledTimes(1));
      await engine.start({ trigger: "schedule", job: makeJob({ builtin: "i13-file" }) });
      await vi.waitFor(() => expect(flush).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(logged()).toContain("写しの試行に失敗: Error"));
      expect(logged()).not.toContain("AKIASECRETKEYVALUE");
    });

    it("サーバ: running の記録（insertRunning）が DB の例外で失敗したら、start は reject して実行しない", async () => {
      vi.spyOn(ctx.runs, "insertRunning").mockImplementationOnce(() => {
        throw new Error("database is locked");
      });
      await expect(engine.start({ trigger: "schedule", job: makeJob() })).rejects.toThrow("database is locked");
      expect(mocks.handlers["silence-check"]).not.toHaveBeenCalled();
      expect(engine.activeCount).toBe(0);
    });

    // insertRunning が投げたら、取ったリースを返してから投げ直す（返さないと timeout_sec + 60 秒の間、同じ定義が見送られる）
    it("サーバ: running の記録が DB の例外で失敗したら、取ったリースを返し、次の起動を見送らない", async () => {
      vi.spyOn(ctx.runs, "insertRunning").mockImplementationOnce(() => {
        throw new Error("database is locked");
      });
      await expect(engine.start({ trigger: "schedule", job: makeJob() })).rejects.toThrow("database is locked");
      const next = await engine.start({ trigger: "schedule", job: makeJob() });
      expect(next.accepted).toBe(true);
      expect((await finished(next.runId)).outcome).toBe("success");
    });

    // finish が投げても done は reject しない（監視アプリと 1 プロセスのため、未処理の reject はプロセスごと落とす）
    it("サーバ: 結果の確定が DB の例外で失敗しても unhandled rejection にせず、ログに残してリースを返す", async () => {
      const unhandled = vi.fn();
      process.on("unhandledRejection", unhandled);
      try {
        vi.spyOn(ctx.runs, "finish").mockImplementationOnce(() => {
          throw new Error("database is locked");
        });
        mocks.handlers["silence-check"]!.mockResolvedValueOnce(ok("秘密の要約 sk-ant-SHOULD-NOT-LEAK"));
        const { runId } = await engine.start({ trigger: "schedule", job: makeJob() });
        await vi.waitFor(() => expect(engine.activeCount).toBe(0));
        await new Promise((resolve) => setImmediate(resolve));

        expect(unhandled).not.toHaveBeenCalled();
        expect(ctx.runs.get(runId)?.status).toBe("running");
        expect(logged()).toContain("結果の確定に失敗（running のまま残る） outcome=success: database is locked");
        expect(logged()).not.toContain("sk-ant-SHOULD-NOT-LEAK");
        // リースは返っているので、同じ定義を再び起動できる
        expect((await engine.start({ trigger: "schedule", job: makeJob() })).accepted).toBe(true);
      } finally {
        process.off("unhandledRejection", unhandled);
      }
    });

    it("サーバ: 後始末（リースの返却）が投げても unhandled rejection にせず、ログに残す", async () => {
      const unhandled = vi.fn();
      process.on("unhandledRejection", unhandled);
      try {
        vi.spyOn(ctx.leases, "release").mockImplementationOnce(() => {
          throw new Error("disk I/O error");
        });
        const { runId } = await engine.start({ trigger: "schedule", job: makeJob() });
        await vi.waitFor(() => expect(engine.activeCount).toBe(0));
        await new Promise((resolve) => setImmediate(resolve));

        expect(unhandled).not.toHaveBeenCalled();
        expect(ctx.runs.get(runId)?.status).toBe("finished");
        expect(logged()).toContain("実行の後始末に失敗: disk I/O error");
      } finally {
        process.off("unhandledRejection", unhandled);
      }
    });
  });
});

describe("Engine.start の多重起動防止", () => {
  describe("正常系", () => {
    it("前回が終われば、同じ定義を再び起動できる", async () => {
      const first = await engine.start({ trigger: "schedule", job: makeJob() });
      await finished(first.runId);
      await vi.waitFor(() => expect(engine.activeCount).toBe(0));
      expect((await engine.start({ trigger: "schedule", job: makeJob() })).accepted).toBe(true);
    });

    it("別の定義は同時に起動できる", async () => {
      const gate = deferred<RunResult>();
      mocks.handlers["silence-check"]!.mockReturnValue(gate.promise);
      await engine.start({ trigger: "schedule", job: makeJob({ id: "a" }) });
      expect((await engine.start({ trigger: "schedule", job: makeJob({ id: "b" }) })).accepted).toBe(true);
      gate.resolve(ok());
    });
  });

  describe("異常系", () => {
    it("入力: 前回が実行中なら起動を見送り、skipped を記録して accepted=false を返す", async () => {
      const gate = deferred<RunResult>();
      mocks.handlers["silence-check"]!.mockReturnValueOnce(gate.promise);
      const first = await engine.start({ trigger: "schedule", job: makeJob() });
      const second = await engine.start({ trigger: "schedule", job: makeJob() });

      expect(second.accepted).toBe(false);
      expect(ctx.runs.get(second.runId)).toMatchObject({
        status: "finished",
        outcome: "skipped",
        skipReason: "前回の実行が継続中のため起動を見送った",
        jobId: "sample-job",
        builtin: "silence-check",
      });
      expect(mocks.handlers["silence-check"]).toHaveBeenCalledTimes(1);

      gate.resolve(ok());
      await finished(first.runId);
      expect((await engine.start({ trigger: "schedule", job: makeJob() })).accepted).toBe(true);
    });

    it("入力: 手動で定義を起動しても、同じ定義の定期実行と同じ印を使う", async () => {
      const gate = deferred<RunResult>();
      mocks.handlers["silence-check"]!.mockReturnValueOnce(gate.promise);
      await engine.start({ trigger: "schedule", job: makeJob() });
      expect((await engine.start({ trigger: "manual", job: makeJob() })).accepted).toBe(false);
      gate.resolve(ok());
    });

    it("入力: 手動のエージェント起動は同じエージェント名で重ねない", async () => {
      writeAgent("seo-auditor");
      const gate = deferred<RunResult>();
      mocks.runAgent.mockReturnValueOnce(gate.promise);
      const first = await engine.start({ trigger: "manual", adHoc: { agent: "seo-auditor", prompt: "p" } });
      const second = await engine.start({ trigger: "manual", adHoc: { agent: "seo-auditor", prompt: "p" } });
      expect([first.accepted, second.accepted]).toEqual([true, false]);
      expect(ctx.runs.get(second.runId)!.agentName).toBe("seo-auditor");
      gate.resolve(ok());
    });
  });
});

describe("Engine.start の見送りの判定", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-05T07:00:00+09:00"));
  });

  function dependencyRun(startedAt: string, outcome: "success" | "failure") {
    const runId = `01K6PZ3T8Q4M2N7R9S5V1W3X${outcome === "success" ? "A" : "B"}${startedAt.slice(9, 10)}`;
    ctx.runs.insertRunning({ runId, jobId: "dep", agentName: null, builtin: "lighthouse", trigger: "schedule", startedAt });
    ctx.runs.finish(runId, {
      finishedAt: startedAt,
      outcome,
      summary: "s",
      summaryRedacted: false,
      targetIds: [],
      skipReason: null,
      failureClass: null,
      sdkSubtype: null,
      costUsd: null,
    });
  }

  describe("正常系", () => {
    it("after のジョブが当日（日本時間）に success なら起動する", async () => {
      dependencyRun("2026-10-05T00:00:00.000+09:00", "success");
      expect((await engine.start({ trigger: "schedule", job: makeJob({ after: ["dep"] }) })).accepted).toBe(true);
    });

    it("手動の起動は after を見ない（人の判断）", async () => {
      expect((await engine.start({ trigger: "manual", job: makeJob({ after: ["dep"] }) })).accepted).toBe(true);
    });

    it("空入力: after が空配列なら判定せずに起動する", async () => {
      const hasSuccessSince = vi.spyOn(ctx.runs, "hasSuccessSince");
      expect((await engine.start({ trigger: "schedule", job: makeJob({ after: [] }) })).accepted).toBe(true);
      expect(hasSuccessSince).not.toHaveBeenCalled();
    });
  });

  describe("異常系", () => {
    it("入力: after のジョブが当日に success で終わっていなければ見送る", async () => {
      dependencyRun("2026-10-05T06:00:00.000+09:00", "failure");
      dependencyRun("2026-10-04T06:00:00.000+09:00", "success");
      const result = await engine.start({ trigger: "schedule", job: makeJob({ after: ["dep"] }) });
      expect(result.accepted).toBe(false);
      expect(ctx.runs.get(result.runId)!.skipReason).toBe("after が未達（当日に success が無い: dep）");
      expect(mocks.handlers["silence-check"]).not.toHaveBeenCalled();
    });

    it("空入力: builtin に必要な設定が無ければ、変数名だけを理由にして見送る", async () => {
      const result = await engine.start({ trigger: "schedule", job: makeJob({ builtin: "i13-file" }) });
      expect(result.accepted).toBe(false);
      expect(ctx.runs.get(result.runId)!.skipReason).toBe(
        "設定が無いため見送った（GITHUB_TOKEN, GITHUB_REPOSITORY, I13_ISSUE_NUMBER, I13_REVIEWER）",
      );
      expect(mocks.handlers["i13-file"]).not.toHaveBeenCalled();
    });

    it("空入力: n8n-export に必要な設定（n8n と GitHub）が無ければ、6 つの変数名を理由にして見送る", async () => {
      const result = await engine.start({ trigger: "schedule", job: makeJob({ builtin: "n8n-export" }) });
      expect(result.accepted).toBe(false);
      expect(ctx.runs.get(result.runId)!.skipReason).toBe(
        "設定が無いため見送った（CONTROL_N8N_EXPORT_URL, CONTROL_N8N_EXPORT_API_KEY, GITHUB_TOKEN, GITHUB_REPOSITORY, I13_ISSUE_NUMBER, I13_REVIEWER）",
      );
      expect(mocks.handlers["n8n-export"]).not.toHaveBeenCalled();
    });

    it("空入力: builtin の指定が無い定義・定義もエージェントも無い依頼は見送る", async () => {
      const noBuiltin = await engine.start({ trigger: "schedule", job: makeJob({ builtin: null }) });
      expect(ctx.runs.get(noBuiltin.runId)!.skipReason).toBe("builtin の指定が無い");
      const empty = await engine.start({ trigger: "manual" });
      expect(ctx.runs.get(empty.runId)).toMatchObject({ outcome: "skipped", skipReason: "builtin の指定が無い" });
    });

    it("空入力: ANTHROPIC_API_KEY が無ければエージェントを見送る", async () => {
      ctx.config.anthropic = null;
      const result = await engine.start({ trigger: "manual", adHoc: { agent: "seo-auditor", prompt: "p" } });
      expect(ctx.runs.get(result.runId)!.skipReason).toBe("設定が無いため見送った（ANTHROPIC_API_KEY）");
      expect(mocks.runAgent).not.toHaveBeenCalled();
    });

    it("入力: エージェント定義が main に無ければ見送る", async () => {
      const result = await engine.start({ trigger: "manual", adHoc: { agent: "seo-auditor", prompt: "p" } });
      expect(ctx.runs.get(result.runId)!.skipReason).toBe("エージェント定義が見つからない: seo-auditor");
    });

    it("空入力: プロンプトが空白だけなら見送る", async () => {
      writeAgent("seo-auditor");
      const result = await engine.start({ trigger: "manual", adHoc: { agent: "seo-auditor", prompt: "   " } });
      expect(ctx.runs.get(result.runId)!.skipReason).toBe("エージェント名またはプロンプトが無い");
    });

    it("空入力: エージェント名が空文字なら見送る", async () => {
      const result = await engine.start({ trigger: "manual", adHoc: { agent: "", prompt: "p" } });
      expect(ctx.runs.get(result.runId)).toMatchObject({ outcome: "skipped", skipReason: "エージェント名またはプロンプトが無い" });
      expect(mocks.runAgent).not.toHaveBeenCalled();
    });

    it("空入力: エージェントの定義に prompt が無ければ見送る", async () => {
      writeAgent("seo-auditor");
      const job = makeJob({ kind: "agent", agent: "seo-auditor", builtin: null, prompt: null });
      const result = await engine.start({ trigger: "schedule", job });
      expect(ctx.runs.get(result.runId)).toMatchObject({ skipReason: "エージェント名またはプロンプトが無い", jobId: job.id });
    });

    it("サーバ: 準備中の想定外の例外は、詳細を記録せず見送りにする", async () => {
      mkdirSync(join(root, "main/.claude/agents/seo-auditor.md"), { recursive: true }); // 読むと EISDIR
      const result = await engine.start({ trigger: "manual", adHoc: { agent: "seo-auditor", prompt: "p" } });
      const record = ctx.runs.get(result.runId)!;
      expect(record).toMatchObject({ outcome: "skipped", skipReason: "起動の準備に失敗したため見送った" });
      expect(JSON.stringify(record)).not.toContain("EISDIR");
    });
  });
});

describe("Engine.start のエージェントの起動", () => {
  describe("正常系", () => {
    it("定義の timeout_sec・max_turns と、E-15 と同じ startedAt を runAgent に渡す", async () => {
      writeAgent("seo-auditor");
      const job = makeJob({ kind: "agent", agent: "seo-auditor", builtin: null, prompt: "監査して", timeoutSec: 300, maxTurns: 12 });
      const { runId } = await engine.start({ trigger: "schedule", job });
      const record = await finished(runId);
      const args = mocks.runAgent.mock.calls[0]![0] as AgentRunInput;
      expect(args).toMatchObject({ runId, startedAt: record.startedAt, prompt: "監査して", timeoutSec: 300, maxTurns: 12 });
      expect(args.definition.name).toBe("seo-auditor");
      expect(record).toMatchObject({ agentName: "seo-auditor", jobId: job.id, builtin: null, summary: "エージェントが完了" });
    });

    it("手動の起動は既定（900 秒・40 ターン）を使う", async () => {
      writeAgent("seo-auditor");
      const { runId } = await engine.start({ trigger: "manual", adHoc: { agent: "seo-auditor", prompt: "p" } });
      await finished(runId);
      expect(mocks.runAgent.mock.calls[0]![0]).toMatchObject({ timeoutSec: 900, maxTurns: 40 });
      expect(ctx.runs.get(runId)).toMatchObject({ trigger: "manual", jobId: null });
    });

    it("proposal-writer が success でも E-13 が増えていなければ skipped（理由は要約）", async () => {
      writeAgent("proposal-writer");
      writeAt(join(root, "wt"), `${PROPOSALS}/PRP-2026-0001.md`, proposalText());
      mocks.runAgent.mockResolvedValueOnce(ok("起票前チェック 3 で止めた"));
      const { runId } = await engine.start({ trigger: "manual", adHoc: { agent: "proposal-writer", prompt: "p" } });
      expect(await finished(runId)).toMatchObject({ outcome: "skipped", skipReason: "起票前チェック 3 で止めた" });
    });

    it("proposal-writer が E-13 を 1 件起票すれば success", async () => {
      writeAgent("proposal-writer");
      mocks.runAgent.mockImplementationOnce(async () => {
        writeAt(join(root, "wt"), `${PROPOSALS}/PRP-2026-0002.md`, proposalText({ id: "PRP-2026-0002" }));
        return ok("1 件起票した");
      });
      const { runId } = await engine.start({ trigger: "manual", adHoc: { agent: "proposal-writer", prompt: "p" } });
      expect((await finished(runId)).outcome).toBe("success");
    });

    it("空入力: proposals のディレクトリが無く、増えもしなければ skipped（0 件から 0 件）", async () => {
      writeAgent("proposal-writer");
      mocks.runAgent.mockResolvedValueOnce(ok("根拠が足りない"));
      const { runId } = await engine.start({ trigger: "manual", adHoc: { agent: "proposal-writer", prompt: "p" } });
      expect(await finished(runId)).toMatchObject({ outcome: "skipped", skipReason: "根拠が足りない" });
    });
  });

  describe("異常系", () => {
    it("入力: E-13 の命名（PRP-<西暦>-<4 桁>.md）に合わないファイルは件数に数えない", async () => {
      writeAgent("proposal-writer");
      mocks.runAgent.mockImplementationOnce(async () => {
        writeAt(join(root, "wt"), `${PROPOSALS}/draft.md`, "x");
        writeAt(join(root, "wt"), `${PROPOSALS}/PRP-2026-1.md`, "x");
        return ok("起票した");
      });
      const { runId } = await engine.start({ trigger: "manual", adHoc: { agent: "proposal-writer", prompt: "p" } });
      expect((await finished(runId)).outcome).toBe("skipped");
    });

    it("サーバ: proposals の場所を読めなければ（ENOTDIR）、詳細を残さず failure にする", async () => {
      writeAgent("proposal-writer");
      mkdirSync(join(root, "wt/docs"), { recursive: true });
      writeFileSync(join(root, "wt", PROPOSALS), "not a directory");
      const { runId } = await engine.start({ trigger: "manual", adHoc: { agent: "proposal-writer", prompt: "p" } });
      const record = await finished(runId);
      expect(record).toMatchObject({ outcome: "failure", summary: "実行中に内部エラーが発生した" });
      expect(JSON.stringify(record)).not.toContain("ENOTDIR");
      expect(mocks.runAgent).not.toHaveBeenCalled();
    });

    it("サーバ: runAgent が例外を投げたら failure にし、リースを返す", async () => {
      writeAgent("seo-auditor");
      mocks.runAgent.mockRejectedValueOnce(new Error("mcp-registry.yaml が不正です"));
      const { runId } = await engine.start({ trigger: "manual", adHoc: { agent: "seo-auditor", prompt: "p" } });
      expect(await finished(runId)).toMatchObject({ outcome: "failure", summary: "実行中に内部エラーが発生した" });
      expect(ctx.leases.acquire("agent:seo-auditor", "other", 1_000)).toBe(true);
    });
  });
});

describe("Engine の distributable-builder の続きから（作業場の manifest.yaml の判定。2026-12-28）", () => {
  const PRP = "PRP-2026-0010";
  const manifestDir = () => join(root, "wt", "campaign-assets", PRP);
  const manifestPath = () => join(manifestDir(), "manifest.yaml");

  /** 承認済みの新規の distributable の E-13 を main に置き、作用のジョブ（cycle-distributable 相当）を返す */
  function setupBuilderJob(agent = "distributable-builder") {
    setupCycleEngine();
    writeAgent(agent);
    writeProposal(PRP, "distributable", NEW_DISTRIBUTABLE);
    mkdirSync(join(root, "wt"), { recursive: true });
    return makeJob({ id: "cycle-distributable", kind: "agent", agent, builtin: null, prompt: "配布物を作る", proposalKinds: ["distributable"] });
  }

  async function runAndArgs(job: ReturnType<typeof makeJob>) {
    const { runId, accepted } = await engine.start({ trigger: "schedule", job });
    expect(accepted).toBe(true);
    await finished(runId);
    expect(mocks.runAgent).toHaveBeenCalledTimes(1);
    return mocks.runAgent.mock.calls[0]![0] as AgentRunInput;
  }

  const resumeOf = async (job: ReturnType<typeof makeJob>) => (await runAndArgs(job)).distributable?.resume;

  describe("正常系", () => {
    it("入力: 作業場に campaign-assets/<PRP>/manifest.yaml があれば resume: true で起動し、INFO のログを出す", async () => {
      const job = setupBuilderJob();
      writeAt(manifestDir(), "manifest.yaml", `proposal_id: ${PRP}\n`);
      const args = await runAndArgs(job);
      expect(args.distributable).toEqual({ proposalId: PRP, resume: true, revisionDocumentId: null, themeSlug: "care-plan", planId: PLAN });
      expect(args.prompt).toContain(`PRP: ${PRP}`);
      expect(logged()).toContain(`続きから: ${PRP} の manifest.yaml があるため、記事の作成・更新とファイルの書き込みを拒む`);
    });

    it("空入力: manifest.yaml が無ければ resume: false で、続きからのログを出さない", async () => {
      const job = setupBuilderJob();
      expect(await resumeOf(job)).toBe(false);
      expect(logged()).not.toContain("続きから:");
    });

    it("空入力: 作業場に campaign-assets/ 自体が無くても false", async () => {
      expect(await resumeOf(setupBuilderJob())).toBe(false);
    });

    it("入力: 別の PRP の manifest.yaml だけがあっても false（選んだ E-13 の置き場だけを見る）", async () => {
      const job = setupBuilderJob();
      writeAt(join(root, "wt", "campaign-assets", "PRP-2026-0001"), "manifest.yaml", "proposal_id: PRP-2026-0001\n");
      expect(await resumeOf(job)).toBe(false);
    });

    it("入力: distributable-builder でないエージェントには distributable を渡さない", async () => {
      const job = setupBuilderJob("content-writer");
      writeAt(manifestDir(), "manifest.yaml", `proposal_id: ${PRP}\n`);
      expect((await runAndArgs(job)).distributable).toBeUndefined();
    });

    it("入力: campaign-planner は manifest.yaml があっても判定せず、distributable を渡さない", async () => {
      setupCycleEngine();
      writeAgent("campaign-planner");
      writeProposal("PRP-2026-0007", "email_campaign", { identifier: "segment:email-optin", description: "変更の説明" });
      writeAt(join(root, "wt", "campaign-assets", "PRP-2026-0007"), "manifest.yaml", "proposal_id: PRP-2026-0007\n");
      const job = makeJob({ id: "cycle-campaign", kind: "agent", agent: "campaign-planner", builtin: null, prompt: "作る", proposalKinds: ["email_campaign"] });
      expect((await runAndArgs(job)).distributable).toBeUndefined();
      expect(logged()).not.toContain("続きから:");
    });

    it("空入力: E-13 を選ばない手動の起動（エージェントだけ）は distributable を渡さない（フックが作成と書き込みを拒む）", async () => {
      setupBuilderJob();
      writeAt(manifestDir(), "manifest.yaml", `proposal_id: ${PRP}\n`);
      const { runId } = await engine.start({ trigger: "manual", adHoc: { agent: "distributable-builder", prompt: "続けて" } });
      await finished(runId);
      expect((mocks.runAgent.mock.calls[0]![0] as AgentRunInput).distributable).toBeUndefined();
    });
  });

  describe("異常系", () => {
    it("入力: manifest.yaml がシンボリックリンク（壊れたリンクも）なら、たどらずに「ある」とみなす（拒む側に倒す）", async () => {
      const job = setupBuilderJob();
      mkdirSync(manifestDir(), { recursive: true });
      symlinkSync(join(root, "nowhere.yaml"), manifestPath());
      expect(await resumeOf(job)).toBe(true);
    });

    it("入力: manifest.yaml がディレクトリでも「ある」とみなす", async () => {
      const job = setupBuilderJob();
      mkdirSync(manifestPath(), { recursive: true });
      expect(await resumeOf(job)).toBe(true);
    });

    it("入力: 途中（campaign-assets/<PRP>）が通常のファイルで ENOTDIR なら「無い」（false）", async () => {
      const job = setupBuilderJob();
      writeAt(join(root, "wt", "campaign-assets"), PRP, "ファイル");
      expect(await resumeOf(job)).toBe(false);
    });

    it("サーバ: lstat が ENOENT・ENOTDIR 以外のエラー（権限など）なら「ある」とみなす", async () => {
      // 本物の EACCES を起こす（node:fs/promises の名前空間は ESM で spyOn できない）。root では権限の検査が効かないので確かめられない
      if (process.getuid?.() === 0) return;
      const job = setupBuilderJob();
      mkdirSync(manifestDir(), { recursive: true });
      chmodSync(manifestDir(), 0o000);
      try {
        expect(await resumeOf(job)).toBe(true);
      } finally {
        chmodSync(manifestDir(), 0o700);
      }
    });
  });
});

describe("Engine の起動の前の対象の解決と見送り（2026-12-28）", () => {
  const STRAPI = { baseUrl: "https://cms.example.com", readToken: "strapi-read", writeToken: null };
  const emailProposal = (slug: string) => ({
    identifier: "segment:email-optin",
    description: `読者: midsize_owner\n紹介する記事: /blog/${slug}/\n本文`,
  });

  /** Strapi の公開済みの記事の一覧の応答を、fetch の差し替えで返す */
  function stubPublished(slugs: string[]) {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      // 本物の fetch と同じく、打ち切り済みの signal では失敗する
      init?.signal?.throwIfAborted();
      return new Response(
        JSON.stringify({
          data: slugs.map((slug, index) => ({
            documentId: `doc-${index}`,
            slug,
            publishedAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z",
          })),
          meta: { pagination: { page: 1, pageCount: 1 } },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  function setupCampaignJob(strapi: typeof STRAPI | null = STRAPI) {
    setupCycleEngine({ strapi });
    writeAgent("campaign-planner");
    return makeJob({ id: "cycle-campaign", kind: "agent", agent: "campaign-planner", builtin: null, prompt: "作る", proposalKinds: ["email_campaign"] });
  }

  async function startAndPrompt(job: ReturnType<typeof makeJob>) {
    const { runId, accepted } = await engine.start({ trigger: "schedule", job });
    expect(accepted).toBe(true);
    await finished(runId);
    return (mocks.runAgent.mock.calls[0]![0] as AgentRunInput).prompt;
  }

  async function startSkipped(job: ReturnType<typeof makeJob>) {
    const result = await engine.start({ trigger: "schedule", job });
    expect(result.accepted).toBe(false);
    expect(mocks.runAgent).not.toHaveBeenCalled();
    return ctx.runs.get(result.runId)!.skipReason!;
  }

  afterEach(() => vi.unstubAllGlobals());

  describe("正常系", () => {
    it("入力: 紹介する記事がちょうど 1 件公開されている email_campaign は起動する", async () => {
      const job = setupCampaignJob();
      writeProposal("PRP-2026-0010", "email_campaign", emailProposal("kiroku"));
      stubPublished(["other", "kiroku"]);
      expect(await startAndPrompt(job)).toBe(`作る\n\nPRP: PRP-2026-0010\n\n${proposalBlock("PRP-2026-0010")}`);
    });

    it("入力: PRP-2026-0007 は紹介する記事の行が無くても起動し、Strapi を読まない", async () => {
      const job = setupCampaignJob(null);
      writeProposal("PRP-2026-0007", "email_campaign", { identifier: "segment:email-optin", description: "変更の説明" });
      const fetchMock = stubPublished([]);
      expect(await startAndPrompt(job)).toContain("PRP: PRP-2026-0007");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("入力: 改訂のプロンプトには PRP: の後に REVISION: の行が入り、フックに対象の記事の ID を渡す", async () => {
      setupCycleEngine();
      writeAgent("distributable-builder");
      seedDistributable(ctx, "PRP-2026-0009", 1, "doc-v1");
      writeProposal("PRP-2026-0010", "distributable", {
        identifier: "distributable:care-plan@v2",
        description: "読者: midsize_owner\n版: 改訂\nPlugin の変更: なし",
      });
      const job = makeJob({ id: "cycle-distributable", kind: "agent", agent: "distributable-builder", builtin: null, prompt: "作る", proposalKinds: ["distributable"] });
      expect(await startAndPrompt(job)).toBe(
        `作る\n\nPRP: PRP-2026-0010\nREVISION: document_id=doc-v1 previous_proposal_id=PRP-2026-0009 previous_version=1 plugin_proposal_id=PRP-2026-0009\n\n${proposalBlock("PRP-2026-0010")}`,
      );
      expect((mocks.runAgent.mock.calls[0]![0] as AgentRunInput).distributable).toEqual({ proposalId: "PRP-2026-0010", resume: false, revisionDocumentId: "doc-v1", themeSlug: "care-plan", planId: null });
      expect(ctx.cycles.findItem("distributable", "PRP-2026-0010")).toMatchObject({ state: "preparing", stage: "draft" });
    });

    it("入力: 前の改訂が差し戻しなら、その次の番号の改訂を、確かめ済みの版を元に起動する", async () => {
      setupCycleEngine();
      writeAgent("distributable-builder");
      seedDistributable(ctx, "PRP-2026-0008", 1, "doc-v1");
      seedDistributable(ctx, "PRP-2026-0009", 2, "doc-v1", "rejected");
      writeProposal("PRP-2026-0010", "distributable", {
        identifier: "distributable:care-plan@v3",
        description: "読者: midsize_owner\n版: 改訂\nPlugin の変更: なし",
      });
      const job = makeJob({ id: "cycle-distributable", kind: "agent", agent: "distributable-builder", builtin: null, prompt: "作る", proposalKinds: ["distributable"] });
      expect(await startAndPrompt(job)).toContain("REVISION: document_id=doc-v1 previous_proposal_id=PRP-2026-0008 previous_version=1 ");
    });

    it("入力: 選んだ E-13 を targetIds の先頭に置き、エージェントが先に書いた別の E-13 は後ろに残す（重複させない）", async () => {
      const job = setupCampaignJob();
      writeProposal("PRP-2026-0010", "email_campaign", emailProposal("kiroku"));
      stubPublished(["kiroku"]);
      mocks.runAgent.mockImplementationOnce(async () => ({ ...ok(), targetIds: ["PRP-2026-0009", "created:email=12", "PRP-2026-0010"] }));
      const { runId } = await engine.start({ trigger: "schedule", job });
      expect((await finished(runId)).targetIds).toEqual(["PRP-2026-0010", "PRP-2026-0009", "created:email=12"]);
    });

    it("空入力: エージェントが TARGET_IDS を書かなくても、選んだ E-13 は targetIds に残る", async () => {
      const job = setupCampaignJob();
      writeProposal("PRP-2026-0010", "email_campaign", emailProposal("kiroku"));
      stubPublished(["kiroku"]);
      const { runId } = await engine.start({ trigger: "schedule", job });
      expect((await finished(runId)).targetIds).toEqual(["PRP-2026-0010"]);
    });

    it("入力: 新規のプロンプトには REVISION: の行が入らず、解説記事の承認済みの企画の PLAN: の行が入る", async () => {
      setupCycleEngine();
      writeAgent("distributable-builder");
      writeProposal("PRP-2026-0010", "distributable", NEW_DISTRIBUTABLE);
      const job = makeJob({ id: "cycle-distributable", kind: "agent", agent: "distributable-builder", builtin: null, prompt: "作る", proposalKinds: ["distributable"] });
      expect(await startAndPrompt(job)).toBe(`作る\n\nPRP: PRP-2026-0010\nPLAN: document_id=${PLAN}\n\n${proposalBlock("PRP-2026-0010")}`);
    });
  });

  describe("異常系", () => {
    it("入力: 紹介する記事が公開されていない email_campaign は項目を作らず見送り、次の E-13 を起動する", async () => {
      const job = setupCampaignJob();
      writeProposal("PRP-2026-0010", "email_campaign", emailProposal("draft-only"));
      writeProposal("PRP-2026-0011", "email_campaign", emailProposal("kiroku"));
      const fetchMock = stubPublished(["kiroku"]);
      const prompt = await startAndPrompt(job);
      expect(prompt).toContain("PRP: PRP-2026-0011");
      expect(prompt).not.toContain("PRP-2026-0010");
      expect(ctx.cycles.findItem("campaign", "PRP-2026-0010")).toBeNull();
      expect(ctx.cycles.findItem("campaign", "PRP-2026-0011")).not.toBeNull();
      // 公開済みの記事の一覧は、起動 1 回につき 1 回だけ読む
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(logged()).toContain("PRP-2026-0010 を見送る");
      // 起動した実行の記録にも残す（ログを見なくても、進んでいない E-13 と理由が分かるように）
      const run = ctx.runs.list({ limit: 10 }).find((entry) => entry.agentName === "campaign-planner")!;
      expect(run).toMatchObject({ outcome: "success", skipReason: null });
      expect(run.summary).toBe("エージェントが完了 （見送った E-13: PRP-2026-0010: 紹介する記事（/blog/draft-only/）が公開されていない）");
    });

    it("入力: エージェントの要約が長くても、見送りの理由は切れずに残る", async () => {
      const job = setupCampaignJob();
      writeProposal("PRP-2026-0010", "email_campaign", emailProposal("draft-only"));
      writeProposal("PRP-2026-0011", "email_campaign", emailProposal("kiroku"));
      stubPublished(["kiroku"]);
      mocks.runAgent.mockImplementationOnce(async () => ok("あ".repeat(600)));
      const { runId } = await engine.start({ trigger: "schedule", job });
      const { summary } = await finished(runId);
      expect(summary).toHaveLength(500);
      expect(summary).toMatch(/^あ+ （見送った E-13: PRP-2026-0010: .*公開されていない）$/);
    });

    it.each([
      ["短い要約", "作った。CREATED: article=doc-1 CREATED: files=a.zip,b.pdf"],
      ["詰める要約（値の途中で切れる長さ）", `${"あ".repeat(380)} CREATED: article=doc-1 CREATED: files=a.zip,b.pdf`],
      ["500 文字を超える要約", `${"あ".repeat(600)} CREATED: article=doc-1 CREATED: files=a.zip,b.pdf`],
    ])("入力: 要約の末尾の CREATED: は、見送りの理由を足しても正しい値で読める（%s）", async (_label, summary) => {
      const job = setupCampaignJob();
      writeProposal("PRP-2026-0010", "email_campaign", emailProposal("draft-only"));
      writeProposal("PRP-2026-0011", "email_campaign", emailProposal("kiroku"));
      stubPublished(["kiroku"]);
      mocks.runAgent.mockImplementationOnce(async () => ok(summary));
      const { runId } = await engine.start({ trigger: "schedule", job });
      const run = await finished(runId);
      expect(run.summary).toContain("（見送った E-13: PRP-2026-0010: ");
      expect(run.summary!.length).toBeLessThanOrEqual(500);
      expect(createdOf(run)).toEqual(new Map([["article", ["doc-1"]], ["file", ["a.zip", "b.pdf"]]]));
    });

    it("入力: 同じテーマに作業中の配布物があれば、項目を作らず理由を残して見送る", async () => {
      setupCycleEngine();
      writeAgent("distributable-builder");
      seedDistributable(ctx, "PRP-2026-0008", 1, "doc-v1");
      seedDistributable(ctx, "PRP-2026-0009", 2, "doc-v1", "awaiting_review");
      writeProposal("PRP-2026-0010", "distributable", {
        identifier: "distributable:care-plan@v3",
        description: "読者: midsize_owner\n版: 改訂\nPlugin の変更: なし",
      });
      const job = makeJob({ id: "cycle-distributable", kind: "agent", agent: "distributable-builder", builtin: null, prompt: "作る", proposalKinds: ["distributable"] });
      expect(await startSkipped(job)).toContain("care-plan@v2（PRP-2026-0009）");
      expect(ctx.cycles.findItem("distributable", "PRP-2026-0010")).toBeNull();
    });

    it("入力: 起動できる E-13 が無ければ、見送りの理由をつなげて残し、項目を作らない", async () => {
      const job = setupCampaignJob();
      writeProposal("PRP-2026-0010", "email_campaign", emailProposal("draft-only"));
      writeProposal("PRP-2026-0011", "email_campaign", { identifier: "segment:email-optin", description: "紹介する記事の行が無い" });
      writeProposal("PRP-2026-0012", "email_campaign", emailProposal("twice"));
      stubPublished(["twice", "twice"]);
      const reason = await startSkipped(job);
      expect(reason).toContain("PRP-2026-0010: 紹介する記事（/blog/draft-only/）が公開されていない");
      expect(reason).toContain("PRP-2026-0011: change.description の 2 行目に紹介する記事の行");
      expect(reason).toContain("PRP-2026-0012: 紹介する記事（/blog/twice/）が公開済みに 2 件");
      expect(ctx.cycles.listProposalIdsWithItems().size).toBe(0);
    });

    it("入力: Strapi を読んでいる間に項目ができた E-13 は選び直さず、次の E-13 を起動する", async () => {
      const job = setupCampaignJob();
      writeProposal("PRP-2026-0010", "email_campaign", emailProposal("kiroku"));
      writeProposal("PRP-2026-0011", "email_campaign", emailProposal("kiroku"));
      // 待つ間に別の実行が 1 件目の項目を作る
      const published = stubPublished(["kiroku"]).getMockImplementation()!;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string, init?: RequestInit) => {
          ctx.cycles.openCycle("C-2026-12-21", "2026-12-21T00:00:00+09:00", "2027-01-04T00:00:00+09:00", false);
          ctx.cycles.upsertItem({
            cycleId: "C-2026-12-21",
            kind: "campaign",
            stage: "draft",
            sourceRef: "PRP-2026-0010",
            proposalId: "PRP-2026-0010",
            title: "先に起動した実行の項目",
            summary: "s",
            evidence: [],
            preview: { kind: "pending" },
            state: "preparing",
          });
          return published(url, init);
        }),
      );
      const prompt = await startAndPrompt(job);
      expect(prompt).toContain("PRP: PRP-2026-0011");
      expect(prompt).not.toContain("PRP-2026-0010");
      expect(ctx.cycles.findItem("campaign", "PRP-2026-0010")!.title).toBe("先に起動した実行の項目");
    });

    it("空入力: Strapi の設定が無ければ email_campaign は項目を作らず見送る", async () => {
      const job = setupCampaignJob(null);
      writeProposal("PRP-2026-0010", "email_campaign", emailProposal("kiroku"));
      expect(await startSkipped(job)).toContain("紹介する記事が公開済みかを確かめられない");
      expect(ctx.cycles.findItem("campaign", "PRP-2026-0010")).toBeNull();
    });

    it("サーバ: Strapi が 500 なら email_campaign は項目を作らず見送る", async () => {
      const job = setupCampaignJob();
      writeProposal("PRP-2026-0010", "email_campaign", emailProposal("kiroku"));
      vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
      expect(await startSkipped(job)).toContain("紹介する記事が公開済みかを確かめられない");
      expect(ctx.cycles.findItem("campaign", "PRP-2026-0010")).toBeNull();
    });

    it("サーバ: Strapi の読み取りが打ち切られたら（時間切れ）、公開済みとみなさず見送る", async () => {
      const job = setupCampaignJob();
      writeProposal("PRP-2026-0010", "email_campaign", emailProposal("kiroku"));
      stubPublished(["kiroku"]);
      const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort(new DOMException("timeout", "TimeoutError")));
      expect(await startSkipped(job)).toContain("紹介する記事が公開済みかを確かめられない");
      expect(ctx.cycles.findItem("campaign", "PRP-2026-0010")).toBeNull();
      timeout.mockRestore();
    });

    it("サーバ: 起動の前の Strapi の読み取りには 30 秒の上限を付ける", async () => {
      const job = setupCampaignJob();
      writeProposal("PRP-2026-0010", "email_campaign", emailProposal("kiroku"));
      stubPublished(["kiroku"]);
      const timeout = vi.spyOn(AbortSignal, "timeout");
      await startAndPrompt(job);
      expect(timeout).toHaveBeenCalledWith(30_000);
      timeout.mockRestore();
    });

    it("入力: 前の版が確かめ済みでない改訂の distributable は、項目を作らず理由を残して見送る", async () => {
      setupCycleEngine();
      writeAgent("distributable-builder");
      writeProposal("PRP-2026-0010", "distributable", {
        identifier: "distributable:care-plan@v2",
        description: "読者: midsize_owner\n版: 改訂\nPlugin の変更: なし",
      });
      const job = makeJob({ id: "cycle-distributable", kind: "agent", agent: "distributable-builder", builtin: null, prompt: "作る", proposalKinds: ["distributable"] });
      expect(await startSkipped(job)).toContain("PRP-2026-0010: distributable:care-plan@v2");
      expect(ctx.cycles.findItem("distributable", "PRP-2026-0010")).toBeNull();
    });
  });
});

describe("Engine の承認済みの E-13 の全文（プロンプトの PROPOSAL:。2026-12-29）", () => {
  const PRP = "PRP-2026-0010";
  const NEXT = "PRP-2026-0011";
  const UNREADABLE = "承認済みの E-13 の全文を読めなかった";
  const REWRITE = { identifier: "url_path=/blog/kiroku/", description: "変更の説明" };

  function setupContentJob(ids: string[] = [PRP], agent = "content-writer", overrides: Partial<ControlPlaneConfig> = {}) {
    setupCycleEngine(overrides);
    writeAgent(agent);
    for (const id of ids) writeProposal(id, "content_rewrite", REWRITE);
    return makeJob({ id: "cycle-apply-content", kind: "agent", agent, builtin: null, prompt: "直す", proposalKinds: ["content_rewrite"] });
  }

  const promptOfRun = () => (mocks.runAgent.mock.calls[0]![0] as AgentRunInput).prompt;

  async function startAndPrompt(job: ReturnType<typeof makeJob>) {
    const { runId, accepted } = await engine.start({ trigger: "schedule", job });
    expect(accepted).toBe(true);
    await finished(runId);
    return { prompt: promptOfRun(), run: ctx.runs.get(runId)! };
  }

  describe("正常系", () => {
    it("PRP: の行の後の一番最後に、PROPOSAL: の行と main の全文を付ける（作業場の写しは使わない）", async () => {
      const job = setupContentJob();
      // 作業場の写しは承認の前のまま
      writeAt(join(root, "wt"), `${PROPOSALS}/${PRP}.md`, proposalText({ id: PRP, state: "draft" }));
      const { prompt } = await startAndPrompt(job);
      expect(prompt).toBe(`直す\n\nPRP: ${PRP}\n\n${proposalBlock(PRP)}`);
      expect(prompt).toContain("state: approved");
      expect(prompt).not.toContain("state: draft");
      expect(prompt.endsWith("# 提案の説明\n")).toBe(true);
    });

    it("SITE_URL:・DIST: の行よりも後に置く", async () => {
      const job = setupContentJob([PRP], "analytics-reporter", { siteUrl: "https://comegin.example" });
      seedDistributable(ctx, "PRP-2026-0009", 1, "doc-v1");
      const { prompt } = await startAndPrompt(job);
      expect(prompt).toMatch(/\n\nSITE_URL: https:\/\/comegin\.example\n\nDIST: [^\n]+\n\nPROPOSAL: PRP-2026-0010\n---\n/);
      expect(prompt.endsWith(proposalBlock(PRP))).toBe(true);
    });

    it("E-13 を選ばないジョブの起動には付けない", async () => {
      setupContentJob();
      const job = makeJob({ id: "plain", kind: "agent", agent: "content-writer", builtin: null, prompt: "書く" });
      expect((await startAndPrompt(job)).prompt).toBe("書く");
      expect(readProposalText).not.toHaveBeenCalled();
    });

    it("個別の手動の起動には付けない", async () => {
      setupContentJob();
      const { runId } = await engine.start({ trigger: "manual", adHoc: { agent: "content-writer", prompt: "書く" } });
      await finished(runId);
      expect(promptOfRun()).toBe("書く");
    });
  });

  describe("異常系", () => {
    it.each([
      ["サーバ: 全文の読み込みが失敗した", async () => Promise.reject(Object.assign(new Error("denied"), { code: "EACCES" }))],
      ["入力: 全文が無い（一覧を読んだ後に消えた）", async () => null],
    ])("%s E-13 は、項目を作らず理由を残して次の E-13 を起動する", async (_label, read) => {
      const job = setupContentJob([PRP, NEXT]);
      vi.mocked(readProposalText).mockImplementationOnce(read);
      const { prompt, run } = await startAndPrompt(job);
      expect(prompt).toBe(`直す\n\nPRP: ${NEXT}\n\n${proposalBlock(NEXT)}`);
      expect(ctx.cycles.findItem("article", PRP)).toBeNull();
      expect(ctx.cycles.findItem("article", NEXT)).not.toBeNull();
      expect(run.summary).toBe(`エージェントが完了 （見送った E-13: ${PRP}: ${UNREADABLE}）`);
      expect(logged()).toContain(`${PRP} を見送る: ${UNREADABLE}`);
    });

    it("サーバ: 全文を読める E-13 が無ければ、起動せず理由を残し、項目を作らない", async () => {
      const job = setupContentJob();
      vi.mocked(readProposalText).mockImplementationOnce(async () => Promise.reject(new Error("denied")));
      const result = await engine.start({ trigger: "schedule", job });
      expect(result.accepted).toBe(false);
      expect(mocks.runAgent).not.toHaveBeenCalled();
      expect(ctx.runs.get(result.runId)!.skipReason).toBe(`${PRP}: ${UNREADABLE}`);
      expect(ctx.cycles.listProposalIdsWithItems().size).toBe(0);
    });

    it("入力: 全文を読んでいる間に項目ができた E-13 は選び直さず、次の E-13 を起動する", async () => {
      const job = setupContentJob([PRP, NEXT]);
      vi.mocked(readProposalText).mockImplementationOnce(async () => {
        // 待つ間に別の実行が 1 件目の項目を作る
        ctx.cycles.openCycle("C-2026-12-21", "2026-12-21T00:00:00+09:00", "2027-01-04T00:00:00+09:00", false);
        ctx.cycles.upsertItem({
          cycleId: "C-2026-12-21",
          kind: "article",
          stage: "draft",
          sourceRef: PRP,
          proposalId: PRP,
          title: "先に起動した実行の項目",
          summary: "s",
          evidence: [],
          preview: { kind: "pending" },
          state: "preparing",
        });
        return "全文";
      });
      const { prompt } = await startAndPrompt(job);
      expect(prompt).toBe(`直す\n\nPRP: ${NEXT}\n\n${proposalBlock(NEXT)}`);
      expect(ctx.cycles.findItem("article", PRP)!.title).toBe("先に起動した実行の項目");
    });
  });
});

describe("Engine の支える記事の起動（support_articles のジョブ。2026-12-29）", () => {
  const PRP = "PRP-2026-0009";
  const NEXT = "PRP-2026-0010";
  const SLUG = "care-wage-allowance-requirements";
  const QUESTION = "どの区分の要件を満たせばよいか";
  const QUERY = "処遇改善加算 要件";
  const UNREADABLE = "承認済みの E-13 の全文を読めなかった";
  const NONE = "支える記事を作れる E-13 が無い";

  /** 承認済みの配布物の新規の E-13（支える記事が 1 件）を main に置く */
  function writeSupported(id: string, article: Record<string, unknown> = {}) {
    writeProposal(id, "distributable", { ...NEW_DISTRIBUTABLE, identifier: `distributable:theme-${id.slice(-4)}@v1` });
    const file = join(root, "main", PROPOSALS, `${id}.md`);
    const support = { slug: SLUG, query: QUERY, question: QUESTION, ...article };
    writeFileSync(file, readFileSync(file, "utf8").replace("  diff_ref: null", `  support_articles: ${JSON.stringify([support])}\n  diff_ref: null`));
  }

  function setup(ids: string[] = [PRP], overrides: Partial<ControlPlaneConfig> = {}) {
    setupCycleEngine(overrides);
    writeAgent("content-writer");
    for (const id of ids) {
      writeSupported(id);
      seedDistributable(ctx, id, 1, `doc-${id}`, "awaiting_review");
    }
    return makeJob({ id: "cycle-support-article", kind: "agent", agent: "content-writer", builtin: null, prompt: "書く", supportArticles: true });
  }

  const inputOfRun = () => mocks.runAgent.mock.calls[0]![0] as AgentRunInput;

  async function startAndFinish(job: ReturnType<typeof makeJob>) {
    const { runId, accepted } = await engine.start({ trigger: "schedule", job });
    expect(accepted).toBe(true);
    return finished(runId);
  }

  async function skipReasonOf(job: ReturnType<typeof makeJob>) {
    const { runId, accepted } = await engine.start({ trigger: "schedule", job });
    expect(accepted).toBe(false);
    expect(mocks.runAgent).not.toHaveBeenCalled();
    return ctx.runs.get(runId)!.skipReason;
  }

  describe("正常系", () => {
    it("PRP: の次の行に SUPPORT: の行を置き、最後に E-13 の全文を付けて、フックに slug を渡す", async () => {
      const job = setup([PRP], { siteUrl: "https://comegin.example" });
      const run = await startAndFinish(job);
      expect(inputOfRun().prompt).toBe(
        `書く\n\nPRP: ${PRP}\nSUPPORT: slug=${SLUG} plan_id=${PLAN} explainer=/blog/theme-0009/\n\nSITE_URL: https://comegin.example\n\n${proposalBlock(PRP)}`,
      );
      expect(inputOfRun().supportArticle).toEqual({ slug: SLUG, planId: PLAN });
      expect(inputOfRun().distributable).toBeUndefined();
      expect(run.trigger).toBe("proposal");
    });

    it("同じ語句の企画が複数あれば、承認済みのものを渡す", async () => {
      const job = setup();
      stubPlans([planOf(QUERY, { documentId: "drafted-plan", planState: "drafted" }), planOf(QUERY)]);
      await startAndFinish(job);
      expect(inputOfRun().supportArticle).toEqual({ slug: SLUG, planId: PLAN });
    });

    it("準備中の項目を article・draft・<proposal_id>#<slug> で作り、配布物の項目には触れない", async () => {
      const job = setup();
      await startAndFinish(job);
      expect(ctx.cycles.findItem("article", `${PRP}#${SLUG}`)).toMatchObject({
        stage: "draft",
        state: "preparing",
        proposalId: PRP,
        title: `${PRP} の支える記事: ${QUESTION}`,
        preview: { kind: "pending" },
      });
      expect(ctx.cycles.findItem("article", PRP)).toBeNull();
      expect(ctx.cycles.findItem("distributable", PRP)!.state).toBe("awaiting_review");
    });

    it("項目の題は 100 文字まで", async () => {
      const job = setup();
      writeSupported(PRP, { question: "問".repeat(150) });
      await startAndFinish(job);
      const { title } = ctx.cycles.findItem("article", `${PRP}#${SLUG}`)!;
      expect(Array.from(title)).toHaveLength(100);
      expect(title.startsWith(`${PRP} の支える記事: 問`)).toBe(true);
    });

    it("targetIds の先頭は E-13 と support:<slug>。エージェントが書いたものは後ろに残し、重複と support: の行は残さない", async () => {
      const job = setup();
      mocks.runAgent.mockResolvedValueOnce({ ...ok(), targetIds: ["support:other", "a1", PRP, "created:article=a1"] });
      expect((await startAndFinish(job)).targetIds).toEqual([PRP, `support:${SLUG}`, "a1", "created:article=a1"]);
    });

    it("1 回に 1 件だけ、番号の小さい E-13 から作り、次の起動で次の E-13 に進む", async () => {
      const job = setup([NEXT, PRP]);
      expect((await startAndFinish(job)).targetIds[0]).toBe(PRP);
      expect(ctx.cycles.findItem("article", `${NEXT}#${SLUG}`)).toBeNull();
      expect((await startAndFinish(job)).targetIds[0]).toBe(NEXT);
      expect((await engine.start({ trigger: "schedule", job })).accepted).toBe(false);
    });

    it("配布物の項目が準備中でも、14 日以内の最後の実行が成功して記事を作っていれば起動する", async () => {
      const job = setup([]);
      writeSupported(PRP);
      writeAgent("distributable-builder");
      mocks.runAgent.mockResolvedValueOnce({ ...ok(), targetIds: ["created:article=doc1"] });
      await startAndFinish(makeJob({ id: "cycle-distributable", kind: "agent", agent: "distributable-builder", builtin: null, prompt: "作る", proposalKinds: ["distributable"] }));
      expect(ctx.cycles.findItem("distributable", PRP)!.state).toBe("preparing");
      expect((await startAndFinish(job)).targetIds).toEqual([PRP, `support:${SLUG}`]);
    });

    it("支える記事の項目だけがある E-13 も、配布物のジョブは選べる", async () => {
      const job = setup();
      await startAndFinish(job);
      expect(ctx.cycles.listProposalIdsWithItems()).toEqual(new Set([PRP]));
      ctx.db.prepare("DELETE FROM cycle_items WHERE kind = 'distributable'").run();
      expect(ctx.cycles.listProposalIdsWithItems().size).toBe(0);
    });

    it("E-13 の承認の欄が applied でも、まだ作っていない支える記事は作る", async () => {
      const job = setup();
      const file = join(root, "main", PROPOSALS, `${PRP}.md`);
      writeFileSync(file, readFileSync(file, "utf8").replace("state: approved", "state: applied"));
      expect((await startAndFinish(job)).targetIds).toEqual([PRP, `support:${SLUG}`]);
      expect(inputOfRun().prompt).toContain("state: applied");
    });

    it("支える記事でない起動には、SUPPORT: の行も supportArticle も渡さない", async () => {
      setup();
      writeProposal(NEXT, "content_rewrite", { identifier: "url_path=/blog/kiroku/", description: "変更の説明" });
      mocks.runAgent.mockResolvedValueOnce({ ...ok(), targetIds: ["support:other"] });
      const run = await startAndFinish(
        makeJob({ id: "cycle-apply-content", kind: "agent", agent: "content-writer", builtin: null, prompt: "直す", proposalKinds: ["content_rewrite"] }),
      );
      expect(inputOfRun().prompt).toBe(`直す\n\nPRP: ${NEXT}\n\n${proposalBlock(NEXT)}`);
      expect(inputOfRun().supportArticle).toBeUndefined();
      expect(run.targetIds).toEqual([NEXT]);
    });
  });

  describe("異常系", () => {
    it("空入力: 周の起点が無ければ、手動の起動でも見送る", async () => {
      const job = setup([PRP], { cycleAnchor: null });
      const { runId, accepted } = await engine.start({ trigger: "manual", job });
      expect(accepted).toBe(false);
      expect(ctx.runs.get(runId)!.skipReason).toBe("CONTROL_CYCLE_ANCHOR が無いため見送った");
      expect(readProposals).not.toHaveBeenCalled();
    });

    it("空入力: 支える記事のある E-13 が無ければ見送る", async () => {
      expect(await skipReasonOf(setup([]))).toBe(NONE);
    });

    it("入力: 配布物がまだ無ければ、待っている E-13 を理由に残して見送り、項目を作らない", async () => {
      const job = setup([]);
      writeSupported(PRP);
      expect(await skipReasonOf(job)).toBe(`${NONE}。待っている E-13: ${PRP}（配布物の項目がまだ無い）`);
      expect(ctx.cycles.findItem("article", `${PRP}#${SLUG}`)).toBeNull();
    });

    it("入力: 企画が承認待ちなら見送り、項目を作らない（承認した後の夜に作れる）", async () => {
      const job = setup();
      stubPlans([planOf(QUERY, { planState: "drafted" })]);
      expect(await skipReasonOf(job)).toContain(`${PRP}（支える記事の企画（${QUERY}）が承認待ち`);
      expect(ctx.cycles.findItem("article", `${PRP}#${SLUG}`)).toBeNull();
    });

    it("サーバ: 企画を読めなければ、承認済みとみなさずに見送る", async () => {
      const job = setup();
      vi.spyOn(StrapiClient.prototype, "listContentPlans").mockRejectedValue(new Error("down"));
      expect(await skipReasonOf(job)).toBe("企画（E-03）の承認を確かめられない（Strapi の設定が無いか、読めない）");
    });

    it("サーバ: 全文を読めない E-13 は項目を作らずに飛ばし、理由を残して次の E-13 を起動する", async () => {
      const job = setup([PRP, NEXT]);
      vi.mocked(readProposalText).mockImplementationOnce(async () => Promise.reject(Object.assign(new Error("denied"), { code: "EACCES" })));
      const run = await startAndFinish(job);
      expect(run.targetIds[0]).toBe(NEXT);
      expect(run.summary).toBe(`エージェントが完了 （見送った E-13: ${PRP}: ${UNREADABLE}）`);
      expect(ctx.cycles.findItem("article", `${PRP}#${SLUG}`)).toBeNull();
      expect(logged()).toContain(`${PRP} を見送る: ${UNREADABLE}`);
    });

    it("入力: applied の E-13 は、配布物のジョブは選ばない（applied を足すのは支える記事だけ）", async () => {
      setup();
      writeAgent("distributable-builder");
      const file = join(root, "main", PROPOSALS, `${PRP}.md`);
      writeFileSync(file, readFileSync(file, "utf8").replace("state: approved", "state: applied"));
      ctx.db.prepare("DELETE FROM cycle_items").run();
      const job = makeJob({ id: "cycle-distributable", kind: "agent", agent: "distributable-builder", builtin: null, prompt: "作る", proposalKinds: ["distributable"] });
      expect(await skipReasonOf(job)).toBe("承認済みで未着手の E-13 が無い");
    });

    it("サーバ: 全文を読める E-13 が無ければ、理由を残して見送る", async () => {
      const job = setup();
      vi.mocked(readProposalText).mockImplementationOnce(async () => null);
      expect(await skipReasonOf(job)).toBe(`${PRP}: ${UNREADABLE}。${NONE}`);
    });

    it("入力: 全文を読んでいる間に支える記事の項目ができた E-13 は選び直さない", async () => {
      const job = setup([PRP, NEXT]);
      vi.mocked(readProposalText).mockImplementationOnce(async () => {
        ctx.cycles.upsertItem({
          cycleId: "C-2026-12-07",
          kind: "article",
          stage: "draft",
          sourceRef: `${PRP}#${SLUG}`,
          proposalId: PRP,
          title: "先に起動した実行の項目",
          summary: "s",
          evidence: [],
          preview: { kind: "pending" },
        });
        return "全文";
      });
      expect((await startAndFinish(job)).targetIds[0]).toBe(NEXT);
      expect(ctx.cycles.findItem("article", `${PRP}#${SLUG}`)!.title).toBe("先に起動した実行の項目");
    });
  });
});

describe("Engine の記事の企画（ADR-42。2026-12-29）", () => {
  const PRP = "PRP-2026-0011";
  const NEXT = "PRP-2026-0012";
  const UNREADABLE_PLANS = "企画（E-03）の承認を確かめられない（Strapi の設定が無いか、読めない）";

  function setup(agent: "content-planner" | "distributable-builder", ids = [PRP]) {
    setupCycleEngine();
    writeAgent(agent);
    for (const id of ids) writeProposal(id, "distributable", { ...NEW_DISTRIBUTABLE, identifier: `distributable:theme-${id.slice(-4)}@v1` });
    return agent === "content-planner"
      ? makeJob({ id: "cycle-content-plan", kind: "agent", agent, builtin: null, prompt: "企画", themePlans: true })
      : makeJob({ id: "cycle-distributable", kind: "agent", agent, builtin: null, prompt: "作る", proposalKinds: ["distributable"] });
  }

  const inputOfRun = () => mocks.runAgent.mock.calls.at(-1)![0] as AgentRunInput;
  const start = (job: ReturnType<typeof makeJob>, trigger: "schedule" | "manual" = "schedule") => engine.start({ trigger, job });

  async function startAndFinish(job: ReturnType<typeof makeJob>, trigger: "schedule" | "manual" = "schedule") {
    const { runId, accepted } = await start(job, trigger);
    expect(accepted).toBe(true);
    return finished(runId);
  }

  async function skipReasonOf(job: ReturnType<typeof makeJob>, trigger: "schedule" | "manual" = "schedule") {
    const { runId, accepted } = await start(job, trigger);
    expect(accepted).toBe(false);
    return ctx.runs.get(runId)!.skipReason;
  }

  describe("正常系", () => {
    it("企画の無いテーマの語句と問いを THEME_PLANS: の行で渡し、フックに語句を渡して、準備中の plan の項目を作る", async () => {
      const job = setup("content-planner");
      stubPlans([]);
      const run = await startAndFinish(job);
      const needs = [{ role: "explainer", slug: "theme-0011", query: explainerQuery(PRP), question: "何を確かめればよいか" }];
      expect(inputOfRun().prompt).toBe(`企画\n\nPRP: ${PRP}\nTHEME_PLANS: ${JSON.stringify(needs)}\n\n${proposalBlock(PRP)}`);
      expect(inputOfRun().themePlans).toEqual({ queries: [explainerQuery(PRP)] });
      expect(run.trigger).toBe("proposal");
      expect(ctx.cycles.findItem("plan", PRP)).toMatchObject({ stage: "draft", state: "preparing", proposalId: PRP });
    });

    it("企画の項目があっても、配布物のジョブはその E-13 を選べる", async () => {
      const planner = setup("content-planner");
      stubPlans([]);
      await startAndFinish(planner);
      stubPlans();
      writeAgent("distributable-builder");
      const builder = makeJob({ id: "cycle-distributable", kind: "agent", agent: "distributable-builder", builtin: null, prompt: "作る", proposalKinds: ["distributable"] });
      await startAndFinish(builder);
      expect(inputOfRun().prompt).toContain(`\nPRP: ${PRP}\nPLAN: document_id=${PLAN}\n`);
      expect(inputOfRun().distributable).toMatchObject({ proposalId: PRP, planId: PLAN });
      expect(ctx.cycles.findItem("distributable", PRP)!.state).toBe("preparing");
    });

    it("定期の起動は 1 度起動した E-13 を選び直さず、手動の起動はやり直す", async () => {
      const job = setup("content-planner", [PRP, NEXT]);
      stubPlans([]);
      expect((await startAndFinish(job)).targetIds[0]).toBe(PRP);
      expect((await startAndFinish(job)).targetIds[0]).toBe(NEXT);
      expect(await skipReasonOf(job)).toBe("企画を書くテーマが無い");
      expect((await startAndFinish(job, "manual")).targetIds[0]).toBe(PRP);
    });

    it("先のテーマの企画が承認待ちなら、承認済みの次のテーマの配布物を作り、待っている理由を残す", async () => {
      const job = setup("distributable-builder", [PRP, NEXT]);
      stubPlans([planOf(explainerQuery(PRP), { planState: "drafted" }), planOf(explainerQuery(NEXT))]);
      const run = await startAndFinish(job);
      expect(run.targetIds[0]).toBe(NEXT);
      expect(run.summary).toContain(`${PRP}: 解説記事の企画（${explainerQuery(PRP)}）が承認待ち`);
    });

    it("捨てたテーマと同じ語句の新しい E-13 があれば、承認済みの企画で動かすのは新しいほうだけ", async () => {
      const job = setup("distributable-builder", [PRP]);
      writeProposal(NEXT, "distributable", { ...NEW_DISTRIBUTABLE, identifier: "distributable:theme-again@v1", query: explainerQuery(PRP) });
      const run = await startAndFinish(job);
      expect(run.targetIds[0]).toBe(NEXT);
      expect(run.summary).toContain(`${PRP}: 同じ語句の新しい E-13（${NEXT}）があるので作らない`);
    });
  });

  describe("異常系", () => {
    it.each([
      ["企画が無い", [], "がまだ無い"],
      ["承認待ち", [{ planState: "drafted" }], "が承認待ち"],
      ["差し戻し", [{ planState: "sent_back" }], "が差し戻されている"],
      ["別の記事に使用済み", [{ articleDocumentId: "a1", articleSlug: "other" }], "にはもう記事が結ばれている"],
    ])("入力: 解説記事の企画が%sなら、配布物を作らない", async (_label, overrides, reason) => {
      const job = setup("distributable-builder");
      stubPlans(overrides.map((override) => planOf(explainerQuery(PRP), override)));
      expect(await skipReasonOf(job)).toContain(`（${explainerQuery(PRP)}）${reason}`);
      expect(ctx.cycles.findItem("distributable", PRP)).toBeNull();
    });

    it("入力: change.explainer の無い E-13（前の形）は、配布物も企画も作らない", async () => {
      const builder = setup("distributable-builder", []);
      writeProposal(PRP, "distributable", { ...NEW_DISTRIBUTABLE, explainer: false });
      expect(await skipReasonOf(builder)).toContain("change.explainer が無い");
      writeAgent("content-planner");
      const planner = makeJob({ id: "cycle-content-plan", kind: "agent", agent: "content-planner", builtin: null, prompt: "企画", themePlans: true });
      expect(await skipReasonOf(planner)).toBe("企画を書くテーマが無い");
    });

    it.each(["content-planner", "distributable-builder"] as const)("サーバ: 企画を読めなければ %s を起動しない", async (agent) => {
      const job = setup(agent);
      vi.spyOn(StrapiClient.prototype, "listContentPlans").mockRejectedValue(new Error("down"));
      expect(await skipReasonOf(job)).toContain(UNREADABLE_PLANS);
      expect(mocks.runAgent).not.toHaveBeenCalled();
    });

    it("サーバ: 全文を読めなければ、企画の項目を作らずに見送る", async () => {
      const job = setup("content-planner");
      stubPlans([]);
      vi.mocked(readProposalText).mockImplementationOnce(async () => null);
      expect(await skipReasonOf(job)).toBe(`${PRP}: 承認済みの E-13 の全文を読めなかった`);
      expect(ctx.cycles.findItem("plan", PRP)).toBeNull();
    });

    it("空入力: 周の起点が無ければ、手動の起動でも企画を作らない", async () => {
      const job = setup("content-planner");
      ctx.config.cycleAnchor = null;
      expect(await skipReasonOf(job, "manual")).toBe("CONTROL_CYCLE_ANCHOR が無いため見送った");
    });
  });
});

describe("Engine の観測への SENT: の行（設計書 7.6）", () => {
  const line = (proposalId: string, sentAt: string) =>
    `SENT: proposal_id=${proposalId} email_id=12 campaign_id=5 segment=email-optin sent_at=${sentAt} article_path=/blog/kiroku/`;

  function seedSent(target: ReturnType<typeof makeCtx>, proposalId: string): string {
    const sentAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const item = target.cycles.upsertItem({
      cycleId: "C-2026-12-14",
      kind: "campaign",
      stage: "publish",
      sourceRef: proposalId,
      proposalId,
      title: "お知らせ",
      summary: "お知らせ",
      evidence: [],
      preview: {
        kind: "campaign",
        articleDocumentId: "doc-1",
        linkUrl: "https://comegin.example/blog/kiroku/?utm_source=mautic",
        emailId: 12,
        emailSubject: "件名",
        emailBody: "本文",
        fromName: "ComeGin",
        fromAddress: "info@example.com",
        campaignId: 5,
        segmentId: 3,
        segmentName: "email-optin",
        segmentCount: 40,
        fingerprint: null,
        assets: [],
      },
      state: "confirmed",
    });
    target.kv.set(
      `campaign-send:sent:${item.itemId}`,
      JSON.stringify({ sentAt, emailId: 12, campaignId: 5, segment: "email-optin", segmentCount: 40, sentCount: 40 }),
    );
    return sentAt;
  }

  async function promptOf(agentName: string, siteUrl: string | undefined) {
    ctx = makeCtx(
      makeConfig({ mainCheckout: join(root, "main"), worktree: join(root, "wt"), anthropic: { apiKey: "sk-ant-test" }, siteUrl }),
    );
    engine = new Engine(ctx);
    writeAgent(agentName);
    // 旧い形の PRP-2026-0007 は DIST: の行にもなるので、別の ID にする
    const sentAt = seedSent(ctx, "PRP-2026-0008");
    const job = makeJob({ kind: "agent", agent: agentName, builtin: null, prompt: "観測して" });
    const { runId } = await engine.start({ trigger: "schedule", job });
    await finished(runId);
    return { prompt: (mocks.runAgent.mock.calls[0]![0] as AgentRunInput).prompt, sentAt };
  }

  describe("正常系", () => {
    it("analytics-reporter のプロンプトは SITE_URL の行の後に空行をはさんで SENT: の行が続く", async () => {
      const { prompt, sentAt } = await promptOf("analytics-reporter", "https://comegin.example/");
      expect(prompt).toBe(`観測して\n\nSITE_URL: https://comegin.example\n\n${line("PRP-2026-0008", sentAt)}`);
    });

    it("空入力: SITE_URL の設定が無くても、空行をはさんで SENT: の行を足す", async () => {
      const { prompt, sentAt } = await promptOf("analytics-reporter", undefined);
      expect(prompt).toBe(`観測して\n\n${line("PRP-2026-0008", sentAt)}`);
    });

    it("入力: ジョブを通さない個別の起動でも SENT: の行が付く", async () => {
      writeAgent("analytics-reporter");
      const sentAt = seedSent(ctx, "PRP-2026-0008");
      const { runId } = await engine.start({ trigger: "manual", adHoc: { agent: "analytics-reporter", prompt: "観測して" } });
      await finished(runId);
      expect((mocks.runAgent.mock.calls[0]![0] as AgentRunInput).prompt).toBe(`観測して\n\n${line("PRP-2026-0008", sentAt)}`);
    });

    it("空入力: 送ったキャンペーンが無ければ何も足さない", async () => {
      writeAgent("analytics-reporter");
      const job = makeJob({ kind: "agent", agent: "analytics-reporter", builtin: null, prompt: "観測して" });
      const { runId } = await engine.start({ trigger: "schedule", job });
      await finished(runId);
      expect((mocks.runAgent.mock.calls[0]![0] as AgentRunInput).prompt).toBe("観測して");
    });
  });

  describe("異常系", () => {
    it("入力: analytics-reporter 以外のジョブのプロンプトには出さない", async () => {
      const { prompt } = await promptOf("seo-auditor", "https://comegin.example");
      expect(prompt).toBe("観測して\n\nSITE_URL: https://comegin.example");
    });
  });
});

describe("Engine の起票と観測への DIST: の行（2026-12-28）", () => {
  /** 確かめ済みの配布物（confirmed なら 1 件）がある状態で起動したときのプロンプト */
  async function promptOf(agentName: string, confirmed = true) {
    setupCycleEngine({ siteUrl: "https://comegin.example" });
    writeAgent(agentName);
    if (confirmed) seedDistributable(ctx, "PRP-2026-0009", 1, "doc-v1");
    const job = makeJob({ kind: "agent", agent: agentName, builtin: null, prompt: "指示" });
    const { runId } = await engine.start({ trigger: "schedule", job });
    await finished(runId);
    return (mocks.runAgent.mock.calls[0]![0] as AgentRunInput).prompt;
  }

  describe("正常系", () => {
    it.each(["proposal-writer", "analytics-reporter"])("入力: %s のプロンプトは SITE_URL の行の後に空行をはさんで DIST: の行が続く", async (agentName) => {
      expect(await promptOf(agentName)).toMatch(
        /^指示\n\nSITE_URL: https:\/\/comegin\.example\n\nDIST: theme=care-plan version=1 proposal_id=PRP-2026-0009 reader=midsize_owner article_path=\/blog\/care-plan\/ plugin_changed=yes confirmed_at=\S+(\n\nLOOP: [^\n]+)?$/,
      );
    });

    it("入力: ジョブを通さない個別の起動でも DIST: の行が付く", async () => {
      setupCycleEngine();
      writeAgent("proposal-writer");
      seedDistributable(ctx, "PRP-2026-0009", 1, "doc-v1");
      const { runId } = await engine.start({ trigger: "manual", adHoc: { agent: "proposal-writer", prompt: "指示" } });
      await finished(runId);
      expect((mocks.runAgent.mock.calls[0]![0] as AgentRunInput).prompt).toMatch(/^指示\n\nDIST: theme=care-plan version=1 /);
    });

    it("入力: 差し戻した配布物は DIST-REJECTED: の行で proposal-writer にだけ渡す（中身ができる前の差し戻しは E-13 の識別子から）", async () => {
      const promptFor = async (agentName: string) => {
        setupCycleEngine();
        writeAgent(agentName);
        writeProposal("PRP-2026-0010", "distributable", { identifier: "distributable:care-plan@v2", description: "読者: midsize_owner\n版: 改訂\nPlugin の変更: あり" });
        ctx.cycles.openCycle("C-2026-12-07", "2026-12-07T00:00:00+09:00", "2026-12-21T00:00:00+09:00", false);
        ctx.cycles.upsertItem({
          cycleId: "C-2026-12-07",
          kind: "distributable",
          stage: "draft",
          sourceRef: "PRP-2026-0010",
          proposalId: "PRP-2026-0010",
          title: "配布物",
          summary: "配布物",
          evidence: [],
          preview: { kind: "pending" },
          state: "rejected",
        });
        mocks.runAgent.mockClear();
        const { runId } = await engine.start({ trigger: "schedule", job: makeJob({ kind: "agent", agent: agentName, builtin: null, prompt: "指示" }) });
        await finished(runId);
        return (mocks.runAgent.mock.calls[0]![0] as AgentRunInput).prompt;
      };
      expect((await promptFor("proposal-writer")).replace(/\n\nLOOP: [^\n]+$/, "")).toBe("指示\n\nDIST-REJECTED: theme=care-plan version=2 proposal_id=PRP-2026-0010");
      expect(await promptFor("analytics-reporter")).toBe("指示");
    });

    it("空入力: 確かめ済みの配布物が無ければ何も足さない", async () => {
      expect((await promptOf("proposal-writer", false)).replace(/\n\nLOOP: [^\n]+$/, "")).toBe("指示\n\nSITE_URL: https://comegin.example");
    });
  });

  describe("異常系", () => {
    it("入力: seo-auditor のプロンプトには出さない", async () => {
      expect(await promptOf("seo-auditor")).toBe("指示\n\nSITE_URL: https://comegin.example");
    });
  });
});

describe("Engine の起票への LOOP: の行（2026-12-29）", () => {
  const NEW_THEME = { identifier: "distributable:care-plan@v1", description: "読者: welfare_partner\n版: 新規\nPlugin の変更: あり" };
  const LINE = "LOOP: id=C-2026-12-28 day=1 open_themes=1 open=PRP-2026-0009 next_reader=welfare_partner";

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-29T12:00:00+09:00"));
  });
  afterEach(async () => {
    const actual = await vi.importActual<typeof import("../src/cycle/proposals.js")>("../src/cycle/proposals.js");
    vi.mocked(readProposals).mockImplementation(actual.readProposals);
  });

  /** 起票の日を指定した新規のテーマを、指定のチェックアウトに置く */
  function writeTheme(checkout: "main" | "wt", id = "PRP-2026-0009") {
    const text = proposalText({ id, state: "approved", identifier: NEW_THEME.identifier, createdAt: "2026-12-29T09:00:00+09:00" })
      .replace("kind: technical_seo", "kind: distributable")
      .replace('description: "変更の説明"', `description: ${JSON.stringify(NEW_THEME.description)}`)
      .replace("  diff_ref: null", "  explainer: { query: 語句, question: 問い }\n  diff_ref: null");
    writeAt(join(root, checkout), `${PROPOSALS}/${id}.md`, text);
  }

  async function promptOf(agentName = "proposal-writer", overrides: Partial<ControlPlaneConfig> = {}) {
    setupCycleEngine({ cycleAnchor: "2026-12-28", ...overrides });
    writeAgent(agentName);
    const job = makeJob({ kind: "agent", agent: agentName, builtin: null, prompt: "指示" });
    const { runId, accepted } = await engine.start({ trigger: "schedule", job });
    expect(accepted).toBe(true);
    await finished(runId);
    return (mocks.runAgent.mock.calls[0]![0] as AgentRunInput).prompt;
  }

  describe("正常系", () => {
    it("proposal-writer のプロンプトの末尾に、作業場と main の E-13 から数えた LOOP: の行が付く", async () => {
      writeTheme("main");
      writeTheme("wt");
      expect(await promptOf()).toBe(`指示\n\n${LINE}`);
    });
  });

  describe("異常系", () => {
    it("空入力: 周の起点が無ければ行を出さない", async () => {
      writeTheme("main");
      expect(await promptOf("proposal-writer", { cycleAnchor: null })).toBe("指示");
    });

    it("入力: proposal-writer でないエージェントには出さない", async () => {
      writeTheme("main");
      expect(await promptOf("analytics-reporter")).toBe("指示");
    });

    it("サーバ: 作業場の E-13 を読めなければ行を出さず WARN を残し、起動はする", async () => {
      const actual = await vi.importActual<typeof import("../src/cycle/proposals.js")>("../src/cycle/proposals.js");
      vi.mocked(readProposals).mockImplementation(async (checkout) => {
        if (checkout === join(root, "wt")) throw Object.assign(new Error("denied"), { code: "EACCES" });
        return actual.readProposals(checkout);
      });
      expect(await promptOf()).toBe("指示");
      expect(logged()).toMatch(/WARN.*LOOP: の行を作れない/);
    });
  });
});

describe("Engine の結果の確定", () => {
  describe("正常系", () => {
    it("空入力: summary が null ならそのまま null で、skipped 以外では skipReason を残さない", async () => {
      mocks.handlers["silence-check"]!.mockResolvedValueOnce({ outcome: "success", summary: null, targetIds: ["x"], skipReason: "無視" });
      const { runId } = await engine.start({ trigger: "schedule", job: makeJob() });
      expect(await finished(runId)).toMatchObject({ summary: null, summaryRedacted: false, skipReason: null, targetIds: ["x"] });
    });

    it("失敗の分類・SDK の subtype・費用を記録する", async () => {
      mocks.handlers["silence-check"]!.mockResolvedValueOnce({
        outcome: "partial",
        summary: "s",
        targetIds: [],
        failureClass: "truncated",
        sdkSubtype: "error_max_turns",
        costUsd: 1.25,
      });
      const { runId } = await engine.start({ trigger: "schedule", job: makeJob() });
      expect(await finished(runId)).toMatchObject({ failureClass: "truncated", sdkSubtype: "error_max_turns", costUsd: 1.25 });
    });

    it("空入力: skipped で skipReason が無ければ要約を理由にし、どちらも無ければ空文字", async () => {
      mocks.handlers["silence-check"]!.mockResolvedValueOnce({ outcome: "skipped", summary: "対象なし", targetIds: [] });
      const first = await engine.start({ trigger: "schedule", job: makeJob({ id: "a" }) });
      expect(await finished(first.runId)).toMatchObject({ skipReason: "対象なし" });
      mocks.handlers["silence-check"]!.mockResolvedValueOnce({ outcome: "skipped", summary: null, targetIds: [] });
      const second = await engine.start({ trigger: "schedule", job: makeJob({ id: "b" }) });
      expect(await finished(second.runId)).toMatchObject({ summary: null, skipReason: "" });
    });
  });

  describe("異常系", () => {
    it("入力: 要約と見送りの理由に PII があれば伏せてから記録する", async () => {
      mocks.handlers["silence-check"]!.mockResolvedValueOnce({
        outcome: "skipped",
        summary: "taro@example.com に連絡",
        skipReason: "090-1234-5678 が不明",
        targetIds: [],
      });
      const { runId } = await engine.start({ trigger: "schedule", job: makeJob() });
      expect(await finished(runId)).toMatchObject({
        summary: "[redacted:email] に連絡",
        summaryRedacted: true,
        skipReason: "[redacted:phone] が不明",
      });
    });

    it("サーバ: 実行中の例外は failure にし、エラー文（個人情報が混ざりうる）を E-15 に残さない", async () => {
      mocks.handlers["silence-check"]!.mockRejectedValueOnce(new Error("upstream said taro@example.com"));
      const { runId } = await engine.start({ trigger: "schedule", job: makeJob() });
      const record = await finished(runId);
      expect(record).toMatchObject({ outcome: "failure", summary: "実行中に内部エラーが発生した", failureClass: null });
      expect(JSON.stringify(record)).not.toContain("taro@example.com");
      expect(ctx.leases.acquire("job:sample-job", "other", 1_000)).toBe(true);
    });

    it("サーバ: Error でない値で reject されても failure にする", async () => {
      mocks.handlers["silence-check"]!.mockRejectedValueOnce("string rejection");
      const { runId } = await engine.start({ trigger: "schedule", job: makeJob() });
      expect(await finished(runId)).toMatchObject({ outcome: "failure", summary: "実行中に内部エラーが発生した" });
      expect(logged()).toContain("実行中に内部エラー: 不明");
    });
  });
});

describe("Engine.stopAll", () => {
  describe("正常系", () => {
    it("実行中をすべて打ち切り、終了を待つ", async () => {
      mocks.handlers["silence-check"]!.mockImplementation(
        ({ signal }: BuiltinInput) =>
          new Promise<RunResult>((resolve) =>
            signal.addEventListener("abort", () => resolve({ outcome: "failure", summary: "中断", targetIds: [], failureClass: "timeout" })),
          ),
      );
      const a = await engine.start({ trigger: "schedule", job: makeJob({ id: "a" }) });
      const b = await engine.start({ trigger: "schedule", job: makeJob({ id: "b" }) });
      expect(engine.activeCount).toBe(2);
      await engine.stopAll();
      expect(engine.activeCount).toBe(0);
      expect(ctx.runs.get(a.runId)).toMatchObject({ outcome: "failure", failureClass: "timeout" });
      expect(ctx.runs.get(b.runId)!.status).toBe("finished");
    });

    // 回帰: 打ち切りを受けて途中で抜けた builtin が success を返すと、その run が成功として残っていた
    it("打ち切りの後に success・partial を返した実行も failure（timeout）に確定し、targetIds は残す", async () => {
      mocks.handlers["silence-check"]!.mockImplementation(
        ({ signal }: BuiltinInput) =>
          new Promise<RunResult>((resolve) =>
            signal.addEventListener("abort", () => resolve({ outcome: "success", summary: "会話 0 件を確認", targetIds: ["job:x"] })),
          ),
      );
      mocks.handlers["i13-file"]!.mockImplementation(
        ({ signal }: BuiltinInput) =>
          new Promise<RunResult>((resolve) =>
            signal.addEventListener("abort", () => resolve({ outcome: "skipped", summary: "見送り", targetIds: [], skipReason: "見送り" })),
          ),
      );
      const success = await engine.start({ trigger: "schedule", job: makeJob({ id: "a" }) });
      const skipped = await engine.start({ trigger: "schedule", job: makeJob({ id: "b", builtin: "i13-file" }) });
      await engine.stopAll();
      expect(ctx.runs.get(success.runId)).toMatchObject({
        outcome: "failure",
        failureClass: "timeout",
        summary: "停止要求で中断した",
        targetIds: ["job:x"],
      });
      // skipped（と failure）はそのまま
      expect(ctx.runs.get(skipped.runId)).toMatchObject({ outcome: "skipped" });
    });

    it("空入力: 実行中が無ければすぐ終わる", async () => {
      await expect(engine.stopAll()).resolves.toBeUndefined();
    });
  });

  describe("異常系", () => {
    it("サーバ: 打ち切りに応じない実行は 10 秒で待つのをやめ、running のまま残す（次の起動時に中断として確定する）", async () => {
      const gate = deferred<RunResult>();
      mocks.handlers["silence-check"]!.mockReturnValue(gate.promise);
      const { runId } = await engine.start({ trigger: "schedule", job: makeJob() });
      vi.useFakeTimers({ toFake: ["setTimeout"] });
      const stopping = engine.stopAll();
      await vi.advanceTimersByTimeAsync(9_999);
      let settled = false;
      void stopping.then(() => (settled = true));
      await Promise.resolve();
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(stopping).resolves.toBeUndefined();
      expect(ctx.runs.get(runId)!.status).toBe("running");
      vi.useRealTimers();
      gate.resolve(ok());
      await finished(runId);
    });
  });
});
