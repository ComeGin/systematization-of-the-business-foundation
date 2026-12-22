// 起票中の E-13 の項目（kind: proposal）の中身。cycle-collect と i13-file の共通部分。
// i13-file は PR を作った時点でこの項目を作り、PR 番号を cycle_items に残す。
// PR 番号のもう 1 つの置き場（作業場の写しの diff_ref）は、作業場を origin/main に合わせると消える
// （main の版は diff_ref: null。cycle-open の合わせ・人の手の checkout のどちらでも）ため、ここに残しておかないと
// cycle-collect がマージを確かめられなくなる。
import type { CycleItem } from "../contract.js";
import type { Proposal } from "../definitions/proposal.js";
import { redactSummary } from "../pii.js";
import type { UpsertCycleItemInput } from "../store/cycles.js";

const TITLE_MAX = 100;

/** 項目の見出し・要約に使う文。先頭の 100 文字を、個人情報を伏せて返す */
export function titleOf(text: string): string {
  return redactSummary(Array.from(text).slice(0, TITLE_MAX).join("")).text;
}

export function evidenceOf(proposal: Proposal): CycleItem["evidence"] {
  return proposal.evidence.map((e) => ({ auditId: e.audit_id, summary: redactSummary(e.summary).text }));
}

export type ProposalPrState = "merged" | "closed" | "approved" | "open";

/** 起票中の E-13 の項目の upsert の入力（state は awaiting_review＝R2 の PR のレビュー待ち） */
export function proposalItemInput(
  proposal: Proposal,
  cycleId: string,
  pr: { number: number | null; state: ProposalPrState | null; repository: string | null },
): UpsertCycleItemInput {
  return {
    cycleId,
    kind: "proposal",
    stage: "propose",
    sourceRef: proposal.proposal_id,
    proposalId: proposal.proposal_id,
    title: titleOf(proposal.change.description),
    summary: titleOf(`${proposal.change.kind}: ${proposal.target.entity} ${proposal.target.identifier}`),
    evidence: evidenceOf(proposal),
    preview: {
      kind: "proposal",
      prNumber: pr.number,
      prState: pr.state,
      prUrl: pr.repository && pr.number !== null ? `https://github.com/${pr.repository}/pull/${pr.number}` : null,
    },
    state: "awaiting_review",
  };
}
