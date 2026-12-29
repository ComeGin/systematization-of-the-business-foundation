// 承認済みの E-13 の選択と、項目の種類への対応（改善ループ。spec 5.9）。
// どの E-13 を作用のジョブに渡すかはエンジンが決める。エージェントには選ばせない（取得の範囲を定義に固定する ADR-05 の理由）。
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { PROPOSALS_DIR } from "../constants/paths.js";
import type { CycleItemKind, CycleStage, ProposalKind } from "../contract.js";
import { type Proposal, parseProposal } from "../definitions/proposal.js";
import { logLine } from "../log.js";

const PROPOSAL_FILE = /^PRP-\d{4}-\d{4}\.md$/;
const PROPOSAL_ID = /^PRP-\d{4}-\d{4}$/;

/**
 * チェックアウト（main か作業ツリー）の docs/proposals の E-13 すべて（状態を問わない）。proposal_id の昇順。
 * 作用のジョブに渡す E-13 は、承認済み main のチェックアウトから読む（作業ツリーからは読まない。ADR-18）。
 * 読めないファイル・ファイル名と proposal_id が違うものは WARN（ファイル名と理由だけ）で飛ばす。
 */
export async function readProposals(checkout: string): Promise<Proposal[]> {
  const dir = join(checkout, PROPOSALS_DIR);
  let names: string[];
  try {
    names = (await readdir(dir)).filter((name) => PROPOSAL_FILE.test(name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const proposals: Proposal[] = [];
  for (const name of names) {
    let text: string;
    try {
      text = await readFile(join(dir, name), "utf8");
    } catch (error) {
      logLine("WARN", "proposals", `${name} を読めないので飛ばす: ${error instanceof Error ? error.name : "不明"}`);
      continue;
    }
    const parsed = parseProposal(text);
    if (!parsed.ok) {
      logLine("WARN", "proposals", `${name} を E-13 として読めないので飛ばす: ${parsed.reason}`);
      continue;
    }
    if (`${parsed.value.proposal_id}.md` !== name) {
      logLine("WARN", "proposals", `${name} の proposal_id がファイル名と一致しないので飛ばす`);
      continue;
    }
    proposals.push(parsed.value);
  }
  return proposals.sort((a, b) => (a.proposal_id < b.proposal_id ? -1 : a.proposal_id > b.proposal_id ? 1 : 0));
}

/**
 * チェックアウトの 1 件の E-13 のファイルの全文（frontmatter と本文）。
 * ID の形が違う（置き場の外を読ませない）・ファイルが無いときは null。ほかの読み込みの失敗は投げる。
 */
export async function readProposalText(checkout: string, proposalId: string): Promise<string | null> {
  if (!PROPOSAL_ID.test(proposalId)) return null;
  try {
    return await readFile(join(checkout, PROPOSALS_DIR, `${proposalId}.md`), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/**
 * 次に作用させる E-13 の候補。kinds に含まれる種類の承認済みのうち、項目がまだ無い（taken に無い）もの。proposal_id の昇順。
 * taken は項目の proposalId の集合（どの周のものも含む。前の周で作用させた E-13 を選び直さない）。
 */
export function candidateProposals(proposals: Proposal[], kinds: ProposalKind[], taken: Set<string>): Proposal[] {
  return proposals
    .filter((proposal) => proposal.approval.state === "approved")
    .filter((proposal) => kinds.includes(proposal.change.kind))
    .filter((proposal) => !taken.has(proposal.proposal_id))
    .sort((a, b) => (a.proposal_id < b.proposal_id ? -1 : a.proposal_id > b.proposal_id ? 1 : 0));
}

/**
 * 候補が無いときの見送りの理由。承認の欄が draft・review のまま main に入っている E-13 があれば、その ID を添える
 * （PR をマージしても approval.state を書き換えていなければ、作用のジョブは拾わない。人が気づけるようにする）
 */
export function noCandidateReason(proposals: Proposal[], kinds: ProposalKind[], taken: Set<string>): string {
  const waiting = proposals
    .filter((proposal) => kinds.includes(proposal.change.kind) && !taken.has(proposal.proposal_id))
    .filter((proposal) => proposal.approval.state === "draft" || proposal.approval.state === "review")
    .map((proposal) => `${proposal.proposal_id}（${proposal.approval.state}）`)
    .sort();
  const reason = "承認済みで未着手の E-13 が無い";
  if (waiting.length === 0) return reason;
  return `${reason}。main にあるが承認の欄（approval.state）が approved でない E-13: ${waiting.join("・")}`;
}

/** change.kind から、作る項目の種類と段階を決める。項目を作らない種類（config_change・experiment_start）は null */
export function itemShapeOf(kind: ProposalKind): { kind: CycleItemKind; stage: CycleStage } | null {
  switch (kind) {
    case "content_rewrite":
      return { kind: "article", stage: "draft" };
    case "email_campaign":
      return { kind: "campaign", stage: "draft" };
    case "distributable":
      return { kind: "distributable", stage: "draft" };
    case "technical_seo":
    case "accessibility":
    case "cta_swap":
    case "internal_link":
      return { kind: "code", stage: "evaluate" };
    case "experiment_start":
    case "config_change":
      return null;
  }
}
