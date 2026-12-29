// E-13 ImprovementProposal の frontmatter（docs/proposals/README.md の形）を zod で検証する。
import { parse as parseYaml } from "yaml";
import * as z from "zod/v4";
import type { ProposalKind } from "../contract.js";
import { parseDistributableIdentifier } from "../cycle/distributable.js";
import { ULID_PATTERN } from "../ulid.js";

/** E-13 の change.kind の全値。email_campaign は 2026-11-09 に追加（改善ループ）。distributable（配布物）は 2026-12-28 に追加。experiment_start は値として残す */
export const PROPOSAL_KINDS = [
  "content_rewrite",
  "cta_swap",
  "internal_link",
  "technical_seo",
  "experiment_start",
  "config_change",
  "accessibility", // 2026-10-18 に追加（ADR-27。AA-04 の 2.2）
  "email_campaign",
  "distributable",
] as const satisfies readonly ProposalKind[];

const nullableString = z.string().nullable();

/** 1 件の E-13 が持てる支える記事（配布物の紹介記事と同じテーマの 2 本目の記事）の数 */
export const SUPPORT_ARTICLES_MAX = 1;

// 作るエージェントへのプロンプトの行に入る値なので、改行（行を分ける U+0085・U+2028・U+2029 も）と空白だけの値を許さない
const oneLine = z.string().regex(/^(?=.*\S)[^\r\n\u0085\u2028\u2029]+$/, "空でない 1 行にしてください");

const SupportArticleSchema = z.object({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "英小文字・数字をハイフンでつないでください"),
  /** 狙う語句 */
  query: oneLine,
  /** この記事だけが答える問い */
  question: oneLine,
  /** 使う承認済みの企画（E-03 の documentId）。合うものが無ければ null */
  plan_id: z.string().regex(/^[a-z0-9]{20,32}$/, "E-03 の documentId か null にしてください").nullable().default(null),
});

export type SupportArticle = z.infer<typeof SupportArticleSchema>;

export const ProposalSchema = z.object({
  proposal_id: z.string().regex(/^PRP-\d{4}-\d{4}$/, "PRP-<西暦>-<連番 4 桁> にしてください"),
  created_at: z.string().min(1),
  created_by: z.string().min(1),
  agent_run_id: z.string().regex(ULID_PATTERN, "ULID にしてください"),
  evidence: z
    .array(
      z.object({
        audit_id: z.string().min(1),
        source: z.string().min(1),
        ref: z.string().min(1),
        summary: z.string(),
      }),
    )
    .min(1, "evidence は 1 件以上必要です"),
  target: z.object({
    entity: z.string().min(1),
    identifier: z.string().min(1),
    also_affects: z.array(z.string()).default([]),
  }),
  change: z.object({
    kind: z.enum(PROPOSAL_KINDS),
    description: z.string().min(1),
    diff_ref: nullableString,
    /** 支える記事。配布物の新規（@v1）だけに書ける */
    support_articles: z.array(SupportArticleSchema).max(SUPPORT_ARTICLES_MAX, `支える記事は ${SUPPORT_ARTICLES_MAX} 件までです`).default([]),
  }),
  expectation: z.object({
    metric: z.string().min(1),
    baseline: z.union([z.number(), z.string()]).nullable(),
    target: z.union([z.number(), z.string()]).nullable(),
    judge_after: z.string().min(1),
    judge_by: z.string().min(1),
  }),
  risk: z.object({
    level: z.enum(["low", "medium", "high"]),
    description: z.string(),
    blast_radius: z.string(),
  }),
  approval: z.object({
    state: z.enum(["draft", "review", "approved", "rejected", "applied", "rolled_back"]),
    approver: nullableString,
    decided_at: nullableString,
    record_ref: nullableString,
  }),
  applied_at: nullableString,
  verification: z.object({
    state: z.enum(["pending", "improved", "no_change", "degraded"]),
    verified_at: nullableString,
    result: nullableString,
    audit_ref: nullableString,
  }),
  rollback: z.object({
    procedure: z.string().min(1),
    reversible: z.boolean(),
    deadline: z.string().min(1),
  }),
}).superRefine((proposal, context) => {
  const supports = proposal.change.support_articles;
  if (supports.length === 0) return;
  const target =
    proposal.change.kind === "distributable" ? parseDistributableIdentifier(proposal.target.identifier) : null;
  if (target?.version !== 1) {
    context.addIssue({
      code: "custom",
      path: ["change", "support_articles"],
      message: "distributable の新規（target.identifier が @v1）にだけ書けます",
    });
    return;
  }
  supports.forEach((support, index) => {
    // テーマの slug は紹介記事の URL になるので、支える記事には使えない
    if (support.slug !== target.theme) return;
    context.addIssue({
      code: "custom",
      path: ["change", "support_articles", index, "slug"],
      message: "テーマの slug と違う slug にしてください",
    });
  });
});

export type Proposal = z.infer<typeof ProposalSchema>;

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;

export type ParsedProposal = { ok: true; value: Proposal } | { ok: false; reason: string };

export function parseProposal(text: string): ParsedProposal {
  const match = FRONTMATTER.exec(text);
  if (!match?.[1]) return { ok: false, reason: "frontmatter が無い" };
  let raw: unknown;
  try {
    raw = parseYaml(match[1]);
  } catch {
    return { ok: false, reason: "frontmatter が YAML として読めない" };
  }
  const parsed = ProposalSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      reason: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "),
    };
  }
  return { ok: true, value: parsed.data };
}

/** frontmatter の change.diff_ref の行だけを書き換える（他の行・本文には触れない）。 */
export function setDiffRef(text: string, diffRef: string): string | null {
  const match = FRONTMATTER.exec(text);
  if (!match?.[1]) return null;
  const front = match[1];
  const replaced = front.replace(/^([ \t]+diff_ref:).*$/m, (_line, key: string) => `${key} ${JSON.stringify(diffRef)}`);
  if (replaced === front) return null;
  return text.replace(front, () => replaced);
}
