// テーマ（承認済みの E-13〈配布物の新規〉）の記事ごとの企画（E-03）を、本番の Strapi から引いて判定する（2026-12-29。ADR-42）。
// - 企画は、結ばれた Keyword（E-01）の語句が E-13 の query と同じもので特定する（E-13 にも企画にも相手の ID を書かない）。
// - 承認の状態（plan_state）は写しを持たず、使う直前に読む（朝の集約の後に人が承認しても、その夜に効くように）。
// - change.explainer の無い E-13 は、企画の経路より前の形なので対象にしない。
import type { CycleItem, CycleItemPreview } from "../contract.js";
import type { Proposal } from "../definitions/proposal.js";
import type { ContentPlan } from "../integrations/strapi.js";
import type { CycleStore } from "../store/cycles.js";
import { parseDistributableIdentifier } from "./distributable.js";

/** 記事 1 本に要る企画。role は解説記事（配布物の紹介記事）か、支える記事か */
export interface PlanNeed {
  role: "explainer" | "support";
  slug: string;
  query: string;
  question: string;
}

/**
 * 記事の企画の状態。
 *   missing   企画が無い
 *   waiting   承認待ち（drafted・pending_approval）
 *   approved  承認済みで、記事はまだ無い
 *   sent_back 差し戻し（この記事は書かない）
 *   used      承認済みで、記事が結ばれている
 */
export type PlanStatus = { need: PlanNeed; state: "missing"; plan: null } | { need: PlanNeed; state: "waiting" | "approved" | "sent_back" | "used"; plan: ContentPlan };

/** 人が承認した状態 */
const LIVE_STATES: readonly Proposal["approval"]["state"][] = ["approved", "applied"];

/** テーマの記事に要る企画。解説記事が先頭。テーマ（change.explainer のある新規の配布物）でなければ空 */
export function planNeedsOf(proposal: Proposal): PlanNeed[] {
  const { explainer, kind, support_articles: supports } = proposal.change;
  const target = kind === "distributable" ? parseDistributableIdentifier(proposal.target.identifier) : null;
  if (!explainer || target?.version !== 1) return [];
  return [
    { role: "explainer", slug: target.theme, ...explainer },
    ...supports.map(({ slug, query, question }) => ({ role: "support" as const, slug, query, question })),
  ];
}

/**
 * 同じ語句（解説記事の query）で、後から承認された E-13 の番号。無ければ null。
 * 捨てたテーマは、企画を消せばもう一度起票できる（2026-12-30）。企画は語句で引くので、新しい E-13 の企画が承認されると、
 * 捨てた古い E-13 まで承認済みに見える。動かすのは番号の最も大きいものだけにする
 */
export function supersededBy(proposal: Proposal, proposals: readonly Proposal[]): string | null {
  const query = proposal.change.explainer?.query;
  if (query === undefined) return null;
  const newer = proposals.filter(
    ({ proposal_id, approval, change }) =>
      change.explainer?.query === query && LIVE_STATES.includes(approval.state) && proposal_id.localeCompare(proposal.proposal_id) > 0,
  );
  return newer.map(({ proposal_id }) => proposal_id).sort().at(-1) ?? null;
}

const stateOf = (plan: ContentPlan): Exclude<PlanStatus["state"], "missing"> => {
  if (plan.planState === "sent_back") return "sent_back";
  if (plan.planState !== "approved") return "waiting";
  return plan.articleDocumentId === null ? "approved" : "used";
};

/** 同じ語句の企画が複数あるときに選ぶ順（人が承認したものを先に使う） */
const PREFERENCE: readonly PlanStatus["state"][] = ["approved", "used", "waiting", "sent_back"];

/** 記事に使う企画と状態。同じ語句の企画が複数あれば PREFERENCE の順、同じなら更新の新しいもの */
export function planStatusOf(need: PlanNeed, plans: readonly ContentPlan[]): PlanStatus {
  const [best] = plans
    .filter((plan) => plan.phrase === need.query)
    .map((plan) => ({ plan, state: stateOf(plan) }))
    .sort((a, b) => PREFERENCE.indexOf(a.state) - PREFERENCE.indexOf(b.state) || Date.parse(b.plan.updatedAt) - Date.parse(a.plan.updatedAt));
  return best ? { need, ...best } : { need, state: "missing", plan: null };
}

const ROLE_LABEL: Record<PlanNeed["role"], string> = { explainer: "解説記事", support: "支える記事" };

/**
 * この企画でまだ記事を作れない理由。作れれば null。
 * 解説記事だけは、同じ slug の記事が結ばれていても通す（配布物の「続きから」。二重に作らないのは distributable-builder とフックが守る）
 */
export function planWaitingReason({ need, state, plan }: PlanStatus): string | null {
  if (state === "used" && need.role === "explainer" && plan.articleSlug === need.slug) return null;
  const name = `${ROLE_LABEL[need.role]}の企画（${need.query}）`;
  switch (state) {
    case "approved":
      return null;
    case "missing":
      return `${name}がまだ無い（cycle-content-plan が作る）`;
    case "waiting":
      return `${name}が承認待ち（Strapi で plan_state を approved にする）`;
    case "sent_back":
      return `${name}が差し戻されている（書かない。使うなら直して approved にする）`;
    case "used":
      return `${name}にはもう記事が結ばれている`;
  }
}

/** 企画のジョブが扱える E-13 の語句（読む企画を絞るため） */
export const queriesOf = (proposals: readonly Proposal[]): string[] => [...new Set(proposals.flatMap(planNeedsOf).map((need) => need.query))];

/**
 * 企画を書く E-13 を、番号の小さい順に 1 件選ぶ。needs は企画がまだ無い記事だけ。
 * 1 度起動した E-13（企画の項目がある）は選び直さない（毎晩の作り直しで費用が出続けないように）。
 * 人が手で起動したときだけ、足りない企画を作り直す（人が閉じたもの〈rejected〉は除く）。同じ語句の新しい E-13 があるものは対象にしない
 */
export function pickThemeForPlans(
  proposals: readonly Proposal[],
  cycles: Pick<CycleStore, "findItem">,
  plans: readonly ContentPlan[],
  manual: boolean,
): { proposal: Proposal; needs: PlanNeed[] } | { skip: string } {
  const held: string[] = [];
  const ordered = proposals.filter((proposal) => proposal.approval.state === "approved").sort((a, b) => a.proposal_id.localeCompare(b.proposal_id));
  for (const proposal of ordered) {
    if (supersededBy(proposal, proposals) !== null) continue;
    const needs = planNeedsOf(proposal).filter((need) => planStatusOf(need, plans).state === "missing");
    if (needs.length === 0) continue;
    const item = cycles.findItem("plan", proposal.proposal_id);
    if (!item || (manual && item.state !== "rejected")) return { proposal, needs };
    if (item.state === "failed_check") held.push(`${proposal.proposal_id}（前回できていない。手で起動するとやり直す）`);
  }
  const none = "企画を書くテーマが無い";
  return { skip: held.length > 0 ? `${none}。止まっている E-13: ${held.join("・")}` : none };
}

type PlanPreview = Extract<CycleItemPreview, { kind: "plan" }>;

/**
 * 企画の項目の状態と理由。解説記事の企画が無ければ確かめられなかった項目、差し戻しならテーマを止める。
 * 支える記事の企画が無いだけなら、テーマは解説記事だけで進める（理由に残す）
 */
export function planItemStateOf(statuses: readonly PlanStatus[]): {
  state: Extract<CycleItem["state"], "awaiting_review" | "confirmed" | "rejected" | "failed_check">;
  reason: string | null;
} {
  const explainer = statuses.find(({ need }) => need.role === "explainer")?.state;
  if (explainer === "missing") return { state: "failed_check", reason: "解説記事の企画ができていない。理由は cycle-content-plan の実行の要約にある。手で起動するとやり直す" };
  if (explainer === "sent_back") return { state: "rejected", reason: "解説記事の企画が Strapi で差し戻された（このテーマは進めない）" };
  const reason = statuses.some(({ state }) => state === "missing")
    ? "支える記事の企画ができていない（解説記事だけで進む）。cycle-content-plan を手で起動するとやり直す"
    : null;
  return { state: statuses.some(({ state }) => state === "waiting") ? "awaiting_review" : "confirmed", reason };
}

/** 画面に出す構成案の上限（文字数） */
const OUTLINE_MAX = 20_000;

/** 項目の中身。文字は redact（PII の伏せ字）を通す */
export function planPreviewOf(statuses: readonly PlanStatus[], strapiBaseUrl: string, redact: (text: string) => string): PlanPreview {
  return {
    kind: "plan",
    plans: statuses.flatMap(({ need, state, plan }) => {
      if (plan === null) return [];
      const outline = Array.from(redact(plan.outline));
      return [
        {
          role: need.role,
          slug: need.slug,
          query: need.query,
          state,
          documentId: plan.documentId,
          titleDraft: redact(plan.titleDraft),
          outline: outline.length > OUTLINE_MAX ? `${outline.slice(0, OUTLINE_MAX).join("")}…（続きは Strapi で見る）` : outline.join(""),
          monthlyVolume: plan.monthlyVolume,
          adminUrl: `${strapiBaseUrl}/admin/content-manager/collection-types/api::content-plan.content-plan/${plan.documentId}`,
        },
      ];
    }),
  };
}
