// 定期実行の定義（ops/schedules/<job-id>.yaml）の読み込み。形式は固定シート 7 節。
// 読み先は承認済み main のチェックアウト（CONTROL_MAIN_CHECKOUT）。作業ツリーからは読まない（ADR-18）。
import { readFile, readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { Cron } from "croner";
import { parse as parseYaml } from "yaml";
import * as z from "zod/v4";
import { SCHEDULES_DIR } from "../constants/paths.js";
import type { BuiltinJob, JobDefinition, JobStage } from "../contract.js";
import { logLine } from "../log.js";
import { PROPOSAL_KINDS } from "./proposal.js";
import { TIMEZONE } from "../time.js";

const BUILTIN_JOBS = [
  "heartbeat",
  "i13-file",
  "miswrite-check",
  "silence-check",
  "lighthouse",
  "a11y",
  "published-article-check",
  "runlog-flush",
  "n8n-export",
  "cycle-open",
  "cycle-collect",
  "cycle-close",
  "article-cover",
  "campaign-asset-upload",
  "campaign-video-render",
  "campaign-send",
  "backup",
] as const satisfies readonly BuiltinJob[];

/** 改善ループの中の段階（設計 2026-11-06 の 4 節。画面ではこの順に並べる） */
export const JOB_STAGES = ["measure", "observe", "propose", "file", "create", "check", "maintain", "monitor"] as const satisfies readonly JobStage[];

const KEBAB_CASE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

function isValidCron(expression: string): boolean {
  if (expression.trim().split(/\s+/).length !== 5) return false; // 5 フィールドだけ許す
  try {
    new Cron(expression, { timezone: TIMEZONE, paused: true });
    return true;
  } catch {
    return false;
  }
}

const ScheduleFileSchema = z
  .object({
    id: z.string().regex(KEBAB_CASE, "kebab-case にしてください"),
    description: z.string().default(""),
    enabled: z.boolean().default(false),
    cron: z.string().refine(isValidCron, "5 フィールドの cron 式にしてください（Asia/Tokyo）"),
    kind: z.enum(["agent", "builtin"]),
    agent: z.string().regex(KEBAB_CASE).nullable().default(null),
    builtin: z.enum(BUILTIN_JOBS).nullable().default(null),
    after: z.array(z.string()).default([]),
    prompt: z.string().nullable().default(null),
    timeout_sec: z.number().int().positive().default(900),
    max_turns: z.number().int().positive().nullable().default(null),
    // 周の何日目（0〜3）に起動するか。無ければ周を見ない（定期実行のときだけ。手動の起動は見ない）
    cycle_days: z.array(z.number().int().min(0).max(3)).nullable().default(null),
    // 起票してよい E-13 の change.kind（kind=agent のときだけ）
    proposal_kinds: z.array(z.enum(PROPOSAL_KINDS)).nullable().default(null),
    // 承認済みの E-13 の change.support_articles から、支える記事を 1 件選んで渡すジョブ（kind=agent のときだけ。proposal_kinds とは同時に書けない）
    support_articles: z.boolean().default(false),
    // 承認済みの E-13 から、企画（E-03）がまだ無いテーマを 1 件選んで渡すジョブ（kind=agent のときだけ。上の 2 つとは同時に書けない）
    theme_plans: z.boolean().default(false),
    // 画面に出す説明（2026-11-06）。すべて任意（main に入る順番に依存させない）。
    // 表示のためだけの欄なので、ここでは形を問わず、下の displayFields で欄ごとに検査する（誤りでジョブを止めない。2026-11-09）
    overview: z.unknown().optional(),
    stage: z.unknown().optional(),
    io: z.unknown().optional(),
    // 毎日、人が手動で起動するジョブ（画面の「毎日の運用」に並べる。2026-11-26）。表示だけの欄
    daily_manual: z.unknown().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === "agent") {
      if (!value.agent) ctx.addIssue({ code: "custom", message: "kind=agent では必須です", path: ["agent"] });
      if (!value.prompt?.trim()) ctx.addIssue({ code: "custom", message: "kind=agent では必須です", path: ["prompt"] });
    } else if (!value.builtin) {
      ctx.addIssue({ code: "custom", message: "kind=builtin では必須です", path: ["builtin"] });
    }
    if (value.kind !== "agent" && value.proposal_kinds !== null) {
      ctx.addIssue({ code: "custom", message: "kind=agent のときだけ書けます", path: ["proposal_kinds"] });
    }
    if (value.support_articles && value.kind !== "agent") {
      ctx.addIssue({ code: "custom", message: "kind=agent のときだけ書けます", path: ["support_articles"] });
    }
    if (value.theme_plans && value.kind !== "agent") {
      ctx.addIssue({ code: "custom", message: "kind=agent のときだけ書けます", path: ["theme_plans"] });
    }
    if (value.theme_plans && (value.proposal_kinds !== null || value.support_articles)) {
      ctx.addIssue({ code: "custom", message: "proposal_kinds・support_articles と同時には書けません（どの選び方で起動するかが決まらない）", path: ["theme_plans"] });
    }
    if (value.support_articles && value.proposal_kinds !== null) {
      ctx.addIssue({ code: "custom", message: "proposal_kinds と同時には書けません（どちらの選び方で起動するかが決まらない）", path: ["support_articles"] });
    }
  });

const OverviewSchema = z.string().nullable();
const StageSchema = z.enum(JOB_STAGES).nullable();
const IoSchema = z
  .object({
    reads: z.array(z.string()).default([]),
    writes: z.array(z.string()).default([]),
    does_not_write: z.array(z.string()).default([]),
  })
  .nullable();
const DailyManualSchema = z.boolean().nullable();

/**
 * 表示のための欄（overview・stage・io・daily_manual）。形が違う欄は null（daily_manual は false）にして WARN に欄の名前だけを出す（値は出さない）。
 * 誤りで定義ごと読めなくなると、本番のジョブが黙って止まるため（2026-11-09。最終レビューの指摘）
 */
function displayFields(
  file: string,
  value: { overview?: unknown; stage?: unknown; io?: unknown; daily_manual?: unknown },
): Pick<JobDefinition, "overview" | "stage" | "io" | "dailyManual"> {
  const warn = (field: string) => logLine("WARN", "schedules", `${file}: 表示のための欄 ${field} を読めないので出さない（ジョブは動かす）`);
  const overview = OverviewSchema.safeParse(value.overview ?? null);
  if (!overview.success) warn("overview");
  const stage = StageSchema.safeParse(value.stage ?? null);
  if (!stage.success) warn("stage");
  const io = IoSchema.safeParse(value.io ?? null);
  if (!io.success) warn("io");
  const dailyManual = DailyManualSchema.safeParse(value.daily_manual ?? null);
  if (!dailyManual.success) warn("daily_manual");
  const text = overview.success ? overview.data?.trim() : "";
  return {
    overview: text ? text : null,
    stage: stage.success ? stage.data : null,
    io: io.success && io.data ? { reads: io.data.reads, writes: io.data.writes, doesNotWrite: io.data.does_not_write } : null,
    dailyManual: dailyManual.success ? dailyManual.data === true : false,
  };
}

/** 読み込んだ定義。prompt も画面に出すので、公開の JobDefinition と同じ形（2026-11-06） */
export type ScheduleDefinition = JobDefinition;

export interface LoadedSchedules {
  jobs: ScheduleDefinition[];
  /** 読めなかった定義（ファイル名と理由。値は含めない） */
  errors: { file: string; reason: string }[];
}

export async function loadSchedules(mainCheckout: string): Promise<LoadedSchedules> {
  const dir = join(mainCheckout, SCHEDULES_DIR);
  let files: string[];
  try {
    files = (await readdir(dir)).filter((name) => name.endsWith(".yaml")).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { jobs: [], errors: [] };
    throw error;
  }

  const jobs: ScheduleDefinition[] = [];
  const errors: LoadedSchedules["errors"] = [];
  for (const file of files) {
    try {
      const parsed = ScheduleFileSchema.safeParse(parseYaml(await readFile(join(dir, file), "utf8")));
      if (!parsed.success) {
        const reason = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
        errors.push({ file, reason });
        continue;
      }
      const value = parsed.data;
      if (value.id !== basename(file, ".yaml")) {
        errors.push({ file, reason: "id がファイル名と一致しません" });
        continue;
      }
      jobs.push({
        id: value.id,
        description: value.description,
        enabled: value.enabled,
        cron: value.cron,
        kind: value.kind,
        agent: value.kind === "agent" ? value.agent : null,
        builtin: value.kind === "builtin" ? value.builtin : null,
        after: value.after,
        timeoutSec: value.timeout_sec,
        maxTurns: value.max_turns,
        prompt: value.kind === "agent" ? value.prompt : null,
        cycleDays: value.cycle_days,
        proposalKinds: value.kind === "agent" ? value.proposal_kinds : null,
        supportArticles: value.support_articles,
        themePlans: value.theme_plans,
        ...displayFields(file, value),
      });
    } catch (error) {
      errors.push({ file, reason: error instanceof Error ? error.message : "読み込みに失敗しました" });
    }
  }

  const ids = new Set(jobs.map((job) => job.id));
  for (const job of jobs) {
    for (const dependency of job.after) {
      if (!ids.has(dependency)) logLine("WARN", "schedules", `${job.id}: after の ${dependency} が定義に無い`);
    }
  }
  for (const error of errors) logLine("WARN", "schedules", `${error.file} を読み込めない: ${error.reason}`);
  return { jobs, errors };
}
