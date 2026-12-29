// 起票（proposal-writer）に渡す LOOP: の行。1 ループ 1 テーマ（新しい配布物 = distributable の @v1）の判断に使う値を、監視アプリが数える。
// - エージェントは周の項目を読めず、作業場の E-13 の写しは承認の状態が古いことがあるので、自分では数えさせない。
// - E-13 は作業場（起票したばかりのもの）と main（承認の状態）の両方から読み、同じ ID は main を使う（読むのは engine.ts）。
import type { CycleId } from "../contract.js";
import type { Proposal } from "../definitions/proposal.js";
import type { CycleStore } from "../store/cycles.js";
import { cycleOf } from "./calendar.js";
import { parseDistributableHeader, parseDistributableIdentifier, publishedVersions, type Reader, rejectedVersions } from "./distributable.js";

/** 未公開に数える承認の状態 */
const OPEN_STATES: readonly Proposal["approval"]["state"][] = ["draft", "review", "approved"];
/** 次の読者を決めるのに数える承認の状態 */
const COUNTED_STATES: readonly Proposal["approval"]["state"][] = ["approved", "applied"];

export interface LoopState {
  cycleId: CycleId;
  /** 周の何日目か（0 始まり） */
  day: number;
  /** 今の周に起票した新規のテーマ（人が捨てたものは除く。複数あれば番号の最小）。無ければ null */
  theme: string | null;
  /** 今の周に起票した新規のテーマのうち、人が捨てた（却下・差し戻し）もの。番号順。代わりのテーマを同じ周に起票できる */
  dropped: string[];
  /** まだ公開していない新規のテーマの数 */
  openThemes: number;
  nextReader: Reader;
}

/** 新規のテーマ（distributable の @v1 で 版: 新規。change.explainer がある）なら、その読者。テーマでなければ null（企画の経路より前の E-13 も数えない） */
function themeReaderOf(proposal: Proposal): Reader | null {
  if (proposal.change.kind !== "distributable" || !proposal.change.explainer) return null;
  if (parseDistributableIdentifier(proposal.target.identifier)?.version !== 1) return null;
  const header = parseDistributableHeader(proposal.change.description);
  return header?.edition === "new" ? header.reader : null;
}

const byId = (a: Proposal, b: Proposal): number => a.proposal_id.localeCompare(b.proposal_id);

/** 起票の新しい順（同じなら番号の大きい順）。日付として読めないものは最も古い扱い */
const newestFirst = (a: Proposal, b: Proposal): number =>
  (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0) || byId(b, a);

export function loopStateOf(input: {
  now: Date;
  anchor: string;
  worktree: Proposal[];
  main: Proposal[];
  cycles: Pick<CycleStore, "listItemsByKind">;
}): LoopState {
  const { cycles, main } = input;
  const cycle = cycleOf(input.now, input.anchor);
  const merged = [...new Map([...input.worktree, ...main].map((proposal) => [proposal.proposal_id, proposal])).values()];
  const themes = merged.filter((proposal) => themeReaderOf(proposal) !== null).sort(byId);

  const startsAt = Date.parse(cycle.startsAt);
  const endsAt = Date.parse(cycle.endsAt);
  const inCycle = themes.filter((proposal) => {
    const createdAt = Date.parse(proposal.created_at);
    return createdAt >= startsAt && createdAt < endsAt;
  });

  // 画面で差し戻した版。中身ができる前の差し戻しは、E-13 の識別子からテーマと版を引く
  const rejected = rejectedVersions(cycles, new Map(merged.map((proposal) => [proposal.proposal_id, proposal.target.identifier])));
  // 解説記事の企画を差し戻したテーマも、捨てたテーマに数える
  const plansRejected = cycles.listItemsByKind("plan", ["rejected"]).map((item) => item.proposalId ?? item.sourceRef);
  const sentBack = new Set([...rejected.versions.map((entry) => entry.proposalId), ...rejected.unreadable, ...plansRejected]);
  // PR を閉じて却下した E-13（main に入らないので、作業場の写しは draft のまま残る）
  const declined = new Set(cycles.listItemsByKind("proposal", ["rejected"]).map((item) => item.proposalId ?? item.sourceRef));
  const isDropped = ({ proposal_id, approval }: Proposal): boolean =>
    approval.state === "rejected" || sentBack.has(proposal_id) || declined.has(proposal_id);
  const closed = new Set([...sentBack, ...declined, ...publishedVersions(cycles).map((entry) => entry.proposalId)]);
  const openThemes = themes.filter((proposal) => OPEN_STATES.includes(proposal.approval.state) && !closed.has(proposal.proposal_id)).length;

  // 直近の 2 件がどちらも福祉なら ICP（配分は福祉 2：ICP 1）
  const recent = main
    .filter((proposal) => themeReaderOf(proposal) !== null && COUNTED_STATES.includes(proposal.approval.state) && !sentBack.has(proposal.proposal_id))
    .sort(newestFirst)
    .slice(0, 2);
  const nextReader: Reader =
    recent.length === 2 && recent.every((proposal) => themeReaderOf(proposal) === "welfare_partner") ? "midsize_owner" : "welfare_partner";

  return {
    cycleId: cycle.cycleId,
    day: cycle.day,
    theme: inCycle.find((proposal) => !isDropped(proposal))?.proposal_id ?? null,
    dropped: inCycle.filter(isDropped).map((proposal) => proposal.proposal_id),
    openThemes,
    nextReader,
  };
}

export function loopLine(state: LoopState): string {
  const dropped = state.dropped.length > 0 ? state.dropped.join(",") : "none";
  return `LOOP: id=${state.cycleId} day=${state.day} theme=${state.theme ?? "none"} dropped=${dropped} open_themes=${state.openThemes} next_reader=${state.nextReader}`;
}
