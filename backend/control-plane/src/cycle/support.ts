// 支える記事（承認済みの E-13〈配布物の新規〉の change.support_articles。同じテーマの 2 本目の記事）を作る対象を選ぶ（2026-12-29）。
// 1 つの E-13 に項目が 2 つできる: 配布物（sourceRef は proposal_id）と、支える記事（sourceRef は <proposal_id>#<slug>）。
// どの記事を書くかはここで決め、エージェントには選ばせない。

import type { CycleItem, CycleItemPreview, CycleItemState, RunRecord } from "../contract.js";
import type { Proposal, SupportArticle } from "../definitions/proposal.js";
import type { ContentPlan } from "../integrations/strapi.js";
import type { CycleStore } from "../store/cycles.js";
import { createdOf } from "./previews.js";
import { planNeedsOf, planStatusOf, planWaitingReason } from "./theme-plans.js";
import { siteBase, withoutQuery } from "./urls.js";

/** 実行の targetIds に入れる、支える記事の印（`support:<slug>`） */
export const SUPPORT_TARGET_PREFIX = "support:";

/** 支える記事を作ってよい E-13 の状態。applied は人が配信の後に付けるので、先に applied になっても、まだ作っていない支える記事は作る */
export const SUPPORT_APPROVAL_STATES: readonly Proposal["approval"]["state"][] = ["approved", "applied"];

const SUPPORT_REF = /^PRP-\d{4}-\d{4}#[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PROPOSAL_ID = /^PRP-\d{4}-\d{4}$/;
const BUILDER_AGENT = "distributable-builder";
/** 項目は実行の始まりの直後に作られる。実行の開始が項目の作成より前でも、この差までは同じ起動とみなす（cycle-collect と同じ幅） */
const ITEM_RUN_GRACE_MS = 60_000;

/** 配布物ができている項目の状態。実行の記録を見ずに、支える記事へ進んでよい */
const BUILT_STATES: readonly CycleItemState[] = ["awaiting_review", "approved", "executed", "confirmed"];

/** 支える記事の項目の sourceRef */
export const supportRef = (proposalId: string, slug: string): string => `${proposalId}#${slug}`;

/** 支える記事の項目の sourceRef（PRP-YYYY-NNNN#<slug>）か */
export const isSupportRef = (sourceRef: string): boolean => SUPPORT_REF.test(sourceRef);

type Explainer = NonNullable<Extract<CycleItemPreview, { kind: "article" }>["explainer"]>;

/** 画面に出ない部分（コードの囲み・行内のコード・HTML のコメント）。中のリンクは数えない */
const UNRENDERED_MARKDOWN = /^[ \t]*(```|~~~)[\s\S]*?(?:^[ \t]*\1|$(?![\s\S]))|`[^`\n]*`|<!--[\s\S]*?-->/gm;
/** Markdown の行内のリンク `[文字](行き先 "題")` の行き先。画像（`![…](…)`）は除く。文字の中の [ ] は 1 段まで */
const MARKDOWN_LINK = /(?<!!)\[(?:[^[\]]|\[[^[\]]*\])*\]\(\s*<?([^\s)>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;

/**
 * 解説記事（配布物の紹介記事。/blog/<テーマの slug>/）の状態。リンクは、相対パスか公開サイトの絶対 URL（# と ? は付いてよい）
 */
export function explainerStateOf(bodyMarkdown: string, theme: string, publishedSlugs: ReadonlySet<string>, siteUrl: string | null): Explainer {
  const path = `/blog/${theme}/`;
  const targets = siteUrl === null ? [path] : [path, `${siteBase(siteUrl)}${path}`];
  const linked = [...bodyMarkdown.replace(UNRENDERED_MARKDOWN, " ").matchAll(MARKDOWN_LINK)].some(([, href]) => targets.includes(withoutQuery(href!)));
  return { path, published: publishedSlugs.has(theme), linked };
}

/**
 * 支える記事で OK を出せない理由（リンク切れと、解説記事に送れない記事を防ぐ）。支える記事でない項目と、条件がそろえば null。
 * 画面（frontend/next-js の CycleItemPanel）も同じ条件と文言を持つ
 */
export function supportBlocked(item: Pick<CycleItem, "sourceRef" | "preview">): string | null {
  if (!isSupportRef(item.sourceRef)) return null;
  const explainer = item.preview.kind === "article" ? item.preview.explainer : undefined;
  const name = explainer ? `解説記事（${explainer.path}）` : "解説記事";
  if (!explainer?.published) {
    return `${name}がまだ公開されていない。先に解説記事を公開し、⑤ の cycle-collect を動かして中身が更新されてから OK を押す`;
  }
  if (!explainer.linked) {
    return `本文に${name}へのリンクが無い。Strapi の下書きにリンクを足し、⑤ の cycle-collect を動かして中身が更新されてから OK を押す`;
  }
  return null;
}

/**
 * 支える記事を作る E-13 を、番号の小さい順に 1 件選ぶ。配布物（解説記事を含む）がまだ無い・支える記事の企画が承認されていない E-13 は待たせ、
 * 番号と理由を skip に書く。企画が差し戻された支える記事は書かない（待たない）。
 * @param runs 直近 14 日の実行（古い順）。項目が準備中のときに、配布物を作った最後の実行を見るために使う
 */
export function pickSupportArticle(
  proposals: Proposal[],
  cycles: Pick<CycleStore, "findItem">,
  runs: RunRecord[],
  plans: readonly ContentPlan[],
): { proposal: Proposal; article: SupportArticle; planId: string } | { skip: string } {
  const waiting: string[] = [];
  const ordered = proposals
    .filter((proposal) => SUPPORT_APPROVAL_STATES.includes(proposal.approval.state))
    .sort((a, b) => a.proposal_id.localeCompare(b.proposal_id));
  for (const proposal of ordered) {
    const article = proposal.change.support_articles.find(({ slug }) => !cycles.findItem("article", supportRef(proposal.proposal_id, slug)));
    const need = planNeedsOf(proposal).find(({ role, slug }) => role === "support" && slug === article?.slug);
    // 企画の経路より前の E-13（change.explainer が無い）は、need が無いので対象にしない
    if (!article || !need) continue;
    const status = planStatusOf(need, plans);
    if (status.state === "sent_back") continue;
    const reason = waitingReason(proposal.proposal_id, cycles, runs) ?? planWaitingReason(status);
    if (reason === null) return { proposal, article, planId: status.plan!.documentId };
    waiting.push(`${proposal.proposal_id}（${reason}）`);
  }
  const none = "支える記事を作れる E-13 が無い";
  return { skip: waiting.length > 0 ? `${none}。待っている E-13: ${waiting.join("・")}` : none };
}

/** 配布物がまだできていない理由。できていれば null */
function waitingReason(proposalId: string, cycles: Pick<CycleStore, "findItem">, runs: RunRecord[]): string | null {
  const item = cycles.findItem("distributable", proposalId);
  if (!item) return "配布物の項目がまだ無い";
  if (BUILT_STATES.includes(item.state)) return null;
  if (item.state === "rejected") return "配布物が差し戻し済み";
  if (item.state !== "preparing") return "配布物の項目が確かめられなかった状態";
  // 準備中: 集約（cycle-collect）は朝なので、夜のうちは実行の記録で、配布物ができたかを見る
  // 項目より前の実行は数えない。項目を消して作り直した実行が内部エラーで終わると targetIds が空で見つからず、前の項目のときの成功を拾ってしまう
  const since = Date.parse(item.createdAt) - ITEM_RUN_GRACE_MS;
  const last = runs.filter((run) => isBuilderRunOf(run, proposalId) && Date.parse(run.startedAt) >= since).at(-1);
  if (!last) return "配布物を作った実行が直近に無い";
  if (last.outcome !== "success") return "配布物の最後の実行が成功していない";
  return createdOf(last).get("article")?.length ? null : "配布物の最後の実行が記事を作っていない";
}

/**
 * その E-13 の配布物を作った、終わった実行か。実行の E-13 は targetIds の最初の PRP（監視アプリが先頭に置く。cycle-collect と同じ見方）。
 * 後ろの番号は、エージェントが触れただけの E-13 のことがある
 */
function isBuilderRunOf(run: RunRecord, proposalId: string): boolean {
  return (
    run.agentName === BUILDER_AGENT &&
    run.trigger === "proposal" &&
    run.status === "finished" &&
    run.targetIds.find((id) => PROPOSAL_ID.test(id)) === proposalId
  );
}
