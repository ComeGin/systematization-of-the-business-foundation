// 周の項目を集める（builtin `cycle-collect`。spec 5.2・5.3・5.10）。毎日、今の周に次を行う:
//   1. 作業場の docs/proposals の draft・review の E-13 を proposal の項目に（PR の状態は GitHub で見る）。
//      main で承認済みになったら confirmed、却下・閉じられたら rejected。PR がマージされただけ（承認の欄が draft・review のまま、
//      main のチェックアウトが古い）では進めず、承認待ちのまま理由を付ける（作用のジョブは main の approval.state だけを見るため）
//   2. main の承認済みで未適用（applied_at が null）の config_change を manual の項目に
//   3. 作用のジョブの E-15（trigger が proposal）の CREATED: と targetIds から、article・campaign・code の中身を埋めて awaiting_review に。
//      失敗・見送り・成果物の無い partial／success で終わった実行の準備中の項目は failed_check に（差し戻せる。I2）。
//      支える記事（targetIds に support:<slug>。項目の sourceRef は <proposal_id>#<slug>）の article には、解説記事の公開とリンクの状態を足す。
//      OK を待つ支える記事は、作った実行が対象の期間から外れた後も、項目の記事の ID から中身を作り直す（解説記事の公開はいつになるか分からないため）
//      テーマの記事の企画（plan の項目。cycle-content-plan）は、実行の記録ではなく本番の Strapi の企画と plan_state から、中身と状態を決める
//   4. キーワードの経路の下書き（content-writer の通常の実行）を article の項目に（sourceRef は strapi:article:<documentId>）
//   5. article-cover の cover-pending・campaign-asset-upload の asset の印を、項目の中身（手順の元）に入れる
//   6. executed の項目を確かめ（confirmed／failed_check）、確かめ済みの article・distributable・code が配信に含まれたら反映を記録する
//      （配信の項目を先に確かめる。deploy を確かめた直後に、配信を待っていた distributable の確かめ直しと campaign の送信の判定が走り、
//      送ったら要約に出す。cycle/confirm.ts）。
//      送った記録（kv）がある campaign の failed_check は、executed に戻して確かめ直す（campaign は「実行した」を受け付けないため。
//      確かめるだけで、公開〈送信〉はしない）
//   7. OK の後に Mautic の中身が変わって送らなかった campaign（failed_check。理由が FINGERPRINT_CHANGED で始まる）を、
//      中身と指紋を作り直して承認待ちに戻す（設計書 6.2。人はもう一度 OK を押す。差し戻し〈rejected〉は取り消しのまま）
// 最初に、期間が終わったのに閉じていない周があれば閉じる（cycle-close と共通の関数。Ruling 32）。
// 最後に、作業場の docs/cycles/<周 ID>.md に項目と差し戻しの理由の要約を書き出す（理由は周を問わず、この周の期間に更新された項目）。
// awaiting_review より先に進んだ項目の中身は書き換えない（承認した内容と画面の表示がずれないように。Ruling 4）。
// 外部の設定が無い・失敗したときは、その項目（か段）だけを飛ばして続け、要約に理由を書く。
import type { BuiltinHandler, EngineContext, RunResult } from "../context.js";
import type { CycleItem, CycleItemKind, FailureClass, RunRecord } from "../contract.js";
import { cycleOf } from "../cycle/calendar.js";
import { buildConfirmDeps, confirmExecutedItem } from "../cycle/confirm.js";
import { withoutSystemRejections, writeCycleDoc } from "../cycle/cycle-doc.js";
import { sentRecordKey } from "../cycle/campaign-send.js";
import { introducedSlugOf, linkedSlugOf, parseDistributableIdentifier } from "../cycle/distributable.js";
import { FINGERPRINT_CHANGED } from "../cycle/fingerprint.js";
import {
  type PreviewOutcome,
  type PreviewSources,
  articlePreview,
  campaignPreview,
  codePreview,
  createdOf,
  distributablePreview,
  markdownOf,
  segmentNameOf,
} from "../cycle/previews.js";
import { evidenceOf, proposalItemInput, titleOf } from "../cycle/proposal-item.js";
import { itemShapeOf, readProposals } from "../cycle/proposals.js";
import { listRecentItems, markReflections } from "../cycle/reflection.js";
import { explainerStateOf, isSupportRef, SUPPORT_TARGET_PREFIX, supportRef } from "../cycle/support.js";
import { planItemStateOf, planNeedsOf, planPreviewOf, planStatusOf, queriesOf, supersededBy } from "../cycle/theme-plans.js";
import type { Proposal } from "../definitions/proposal.js";
import { GitHubClient } from "../integrations/github.js";
import { IntegrationError } from "../integrations/http.js";
import { MauticReader } from "../integrations/mautic.js";
import { StrapiClient } from "../integrations/strapi.js";
import { logLine } from "../log.js";
import { redactPii } from "../pii.js";
import type { UpsertCycleItemInput } from "../store/cycles.js";
import { toIsoJst } from "../time.js";
import { closeStaleCycles, skipped } from "./cycle.js";

const DAY_MS = 24 * 60 * 60 * 1000;
/** 実行の記録を見る範囲（今の周の始まりから遡る日数。前の周の終わりに動いた作用のジョブを拾う） */
const RUN_LOOKBACK_DAYS = 14;
const PROPOSAL_ID = /^PRP-\d{4}-\d{4}$/;
/** 作用のジョブのエージェントと、作る項目の種類 */
const AGENT_KIND: Record<string, CycleItemKind> = {
  "content-writer": "article",
  "campaign-planner": "campaign",
  "distributable-builder": "distributable",
  "design-implementer": "code",
};
/** キーワードの経路で、CREATED: が無い古い実行の targetIds から記事を探すときに試す数の上限 */
const KEYWORD_FALLBACK_MAX = 3;
/** 中身を書き換えてよい状態 */
const OPEN_STATES: readonly CycleItem["state"][] = ["preparing", "awaiting_review"];
/** 作り直して承認待ちに戻したときの理由 */
const REBUILT_REASON = "作り直した（OK をやり直す）";

/**
 * 作り直す campaign の項目か。送信の直前に指紋が違って failed_check にした項目（理由が FINGERPRINT_CHANGED で始まる）だけ。
 * ほかの理由の failed_check（送り先が違う・作用のジョブが止まった）と差し戻し（rejected）は作り直さない
 */
const isRebuildable = (item: CycleItem): boolean =>
  item.kind === "campaign" && item.state === "failed_check" && (item.stateReason ?? "").startsWith(FINGERPRINT_CHANGED);

const isFinishedOk = (run: RunRecord) => run.status === "finished" && (run.outcome === "success" || run.outcome === "partial");

class Collector {
  readonly notes: string[] = [];
  readonly counts = { proposals: 0, manual: 0, filled: 0, keyword: 0, confirmed: 0, failedCheck: 0, reflected: 0, rechecked: 0 };
  /** 配信の確認の直後に送ったキャンペーン（要約に出す。提案の ID だけ） */
  readonly sentCampaigns: string[] = [];
  failureClass: FailureClass | null = null;
  failed = false;

  constructor(
    readonly ctx: EngineContext,
    readonly cycleId: string,
    readonly runId: string,
  ) {}

  /** この実行の作用の実行で扱った項目の sourceRef。支える記事の作り直しで、もう一度扱わない（準備中にした項目を承認待ちに戻さない） */
  readonly handled = new Set<string>();
  private published: Promise<ReadonlySet<string> | null> | null = null;

  /** 公開済みの記事の slug。1 回の実行で 1 度だけ読む。読めなければ null（実行は partial にする） */
  publishedSlugs(strapi: StrapiClient, signal: AbortSignal): Promise<ReadonlySet<string> | null> {
    this.published ??= strapi.listPublishedArticles(signal).then(
      (articles) => new Set(articles.map((article) => article.slug)),
      (error: unknown) => {
        if (!(error instanceof IntegrationError)) throw error;
        this.failed = true;
        this.failureClass ??= error.failureClass;
        logLine("WARN", "cycle-collect", `公開済みの記事の一覧: ${error.message}`, this.runId);
        return null;
      },
    );
    return this.published;
  }

  /** 1 つの段・項目の失敗を記録して続ける（外部の失敗以外は内部エラーとして上に返す） */
  async step(label: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (error) {
      if (!(error instanceof IntegrationError)) throw error;
      this.failed = true;
      this.failureClass ??= error.failureClass;
      this.notes.push(`${label}: 外部の呼び出しに失敗（${error.failureClass}）`);
      logLine("WARN", "cycle-collect", `${label}: ${error.message}`, this.runId);
    }
  }

  /**
   * 中身を書き換えてよい項目だけを upsert する（Ruling 4）。書いたら項目、書かなければ null。
   * 作り直す campaign（isRebuildable）も書き、書いた版のまま承認待ちに戻す（upsertItem は failed_check を動かさない）
   */
  upsertIfOpen(input: Omit<UpsertCycleItemInput, "cycleId">): CycleItem | null {
    const { cycles } = this.ctx;
    const existing = cycles.findItem(input.kind, input.sourceRef);
    if (existing && !OPEN_STATES.includes(existing.state) && !isRebuildable(existing)) return null;
    const written = cycles.upsertItem({ ...input, cycleId: this.cycleId });
    if (!existing || !isRebuildable(existing)) return written;
    if (cycles.transitionIfUnchanged(written.itemId, ["failed_check"], "awaiting_review", REBUILT_REASON, written.updatedAt)) {
      this.notes.push(`${input.sourceRef}: OK の後に変わったので中身を作り直した（OK をやり直す）`);
    }
    return cycles.getItem(written.itemId) ?? written;
  }
}

/** PR はマージ済みなのに、main の E-13 が承認済みでない理由（人が次に何をするか）。mainState は main に無ければ undefined */
function mergedButNotApproved(mainState: Proposal["approval"]["state"] | undefined): string {
  return mainState === undefined
    ? "PR はマージ済みだが、監視アプリが読む main のチェックアウトにこの E-13 がまだ無い。チェックアウトを更新してから、cycle-collect をもう一度動かす"
    : `PR はマージ済みだが、main の E-13 の承認の欄（approval.state）が ${mainState} のままなので、作用のジョブは拾わない。approved に書き換える PR をマージし、main のチェックアウトを更新する`;
}

/** 1. 起票中の E-13 と、その PR の状態 */
async function collectProposals(
  c: Collector,
  github: GitHubClient | null,
  repository: string | null,
  worktreeProposals: Proposal[],
  mainById: Map<string, Proposal>,
  recent: CycleItem[],
): Promise<void> {
  const { cycles } = c.ctx;
  const prNumberOf = (proposal: Proposal | undefined) => {
    const match = /PR #(\d+)/.exec(proposal?.change.diff_ref ?? "");
    return match ? Number(match[1]) : null;
  };
  const targets = new Map<string, Proposal | undefined>();
  for (const proposal of worktreeProposals) {
    if (proposal.approval.state === "draft" || proposal.approval.state === "review") targets.set(proposal.proposal_id, proposal);
  }
  // 作業場のファイルが main の版に置き換わった（cycle-open の合わせ）後も、開いている項目は確かめ続ける
  for (const item of recent) {
    if (item.kind === "proposal" && OPEN_STATES.includes(item.state) && !targets.has(item.sourceRef)) targets.set(item.sourceRef, undefined);
  }

  for (const [proposalId, draft] of targets) {
    await c.step(proposalId, async () => {
      const main = mainById.get(proposalId);
      const existing = cycles.findItem("proposal", proposalId);
      const prNumber = prNumberOf(draft) ?? prNumberOf(main) ?? (existing?.preview.kind === "proposal" ? existing.preview.prNumber : null);
      const pull = github && prNumber !== null ? await github.getPullRequest(prNumber) : null;
      const prState = pull ? (pull.merged ? "merged" : pull.state === "closed" ? "closed" : pull.approved ? "approved" : "open") : null;
      const source = draft ?? main;
      let item = existing;
      if (source) {
        const written = c.upsertIfOpen(proposalItemInput(source, c.cycleId, { number: prNumber, state: prState, repository }));
        if (written) {
          item = written;
          c.counts.proposals++;
        }
      }
      if (!item || !OPEN_STATES.includes(item.state)) return;
      const mainState = main?.approval.state;
      if (mainState === "approved" || mainState === "applied" || mainState === "rolled_back") {
        cycles.transition(item.itemId, [...OPEN_STATES], "confirmed", "PR がマージされた（main で承認済み）");
      } else if (mainState === "rejected" || prState === "closed") {
        cycles.transition(item.itemId, [...OPEN_STATES], "rejected", "PR が閉じられた・E-13 が却下された");
      } else if (prState === "merged") {
        cycles.transition(item.itemId, [...OPEN_STATES], "awaiting_review", mergedButNotApproved(mainState));
        c.notes.push(`${proposalId}: PR はマージ済みだが、main で承認済みになっていない（${mainState ?? "main のチェックアウトに無い"}）`);
      }
    });
  }
}

/** 2. 承認済みで未適用の config_change（人が手で行う） */
function collectManual(c: Collector, mainProposals: Proposal[]): void {
  for (const proposal of mainProposals) {
    if (proposal.approval.state !== "approved" || proposal.change.kind !== "config_change" || proposal.applied_at !== null) continue;
    const written = c.upsertIfOpen({
      kind: "manual",
      stage: "publish",
      sourceRef: proposal.proposal_id,
      proposalId: proposal.proposal_id,
      title: titleOf(proposal.change.description),
      summary: titleOf(`config_change: ${proposal.target.entity} ${proposal.target.identifier}`),
      evidence: evidenceOf(proposal),
      preview: { kind: "manual", description: titleOf(proposal.change.description) },
      state: "awaiting_review",
    });
    if (written) c.counts.manual++;
  }
}

/**
 * 作用の実行の E-13 と、項目の sourceRef。targetIds の proposal_id（支える記事は support:<slug> の印も。sourceRef は <proposal_id>#<slug>）。
 * targetIds が無い（内部エラー）ときは、実行の開始と同じ時刻に作られた同じ種類の項目。
 * 配布物と支える記事は種類が違うので取り違えない
 */
export function actionRefOf(run: RunRecord, kind: CycleItemKind, recent: CycleItem[]): { proposalId: string; sourceRef: string } | null {
  const proposalId = run.targetIds.find((id) => PROPOSAL_ID.test(id));
  if (proposalId) {
    const support = run.targetIds.find((id) => id.startsWith(SUPPORT_TARGET_PREFIX));
    return { proposalId, sourceRef: support ? supportRef(proposalId, support.slice(SUPPORT_TARGET_PREFIX.length)) : proposalId };
  }
  const started = Date.parse(run.startedAt);
  // 改修案の反映と支える記事（どちらも article）が続けて落ちることがあるので、開始にいちばん近い項目を選ぶ
  const distance = (item: CycleItem) => Math.abs(Date.parse(item.createdAt) - started);
  const [match] = recent.filter((item) => item.kind === kind && item.proposalId && distance(item) < 60_000).sort((a, b) => distance(a) - distance(b));
  return match?.proposalId ? { proposalId: match.proposalId, sourceRef: match.sourceRef } : null;
}

/** 作用の実行が成果物を残したか（CREATED: の行。code は targetIds の公開サイトのファイルも数える） */
function hasArtifacts(run: RunRecord, kind: CycleItemKind): boolean {
  if (createdOf(run).size > 0) return true;
  return kind === "code" && run.targetIds.some((id) => id.startsWith("frontend/"));
}

const OUTCOME_LABEL: Record<NonNullable<RunRecord["outcome"]>, string> = {
  success: "成功（成果物なし）",
  failure: "失敗",
  partial: "一部の失敗（成果物なし）",
  skipped: "見送り",
};

/** 作用のジョブが止まった準備中の項目を failed_check にする（理由に実行の結果と run_id の先頭） */
function markActionFailed(c: Collector, item: CycleItem, run: RunRecord): void {
  const outcome = run.outcome ? OUTCOME_LABEL[run.outcome] : "不明";
  const detail = run.summary ? `。${Array.from(run.summary).slice(0, 80).join("")}` : "";
  const reason = `作用のジョブが「${outcome}」で終わった（実行 ${run.runId.slice(0, 10)}${detail}）。差し戻すと閉じる（この E-13 は作用のジョブに選び直されない）`;
  if (c.ctx.cycles.transition(item.itemId, ["preparing"], "failed_check", reason)) {
    c.counts.failedCheck++;
    c.notes.push(`${item.sourceRef}: 作用のジョブが「${outcome}」で終わったため、確かめられなかった項目にした`);
  }
}

/** article の中身。支える記事には、解説記事の状態を足す（確かめられなければ中身を作らない） */
async function articleItemPreview(
  c: Collector,
  sourceRef: string,
  documentId: string,
  proposal: Proposal | undefined,
  src: PreviewSources,
): Promise<PreviewOutcome<CycleItem["preview"]>> {
  const outcome = await articlePreview(documentId, src);
  if ("note" in outcome || !isSupportRef(sourceRef)) return outcome;
  const theme = proposal ? parseDistributableIdentifier(proposal.target.identifier)?.theme : undefined;
  if (!theme) return { note: "E-13 が承認済み main に無いか、識別子からテーマを読めないため、解説記事を確かめられない" };
  // articlePreview が中身を返したので、Strapi の設定はある
  const published = await c.publishedSlugs(src.strapi!, src.signal);
  if (!published) return { note: "公開済みの記事の一覧を読めないため、解説記事の公開を確かめられない" };
  const explainer = explainerStateOf(markdownOf(outcome.article!, src.strapiBaseUrl!), theme, published, src.siteUrl);
  return { preview: { ...outcome.preview, explainer } };
}

/** 作った中身を項目に入れて承認待ちにする。作れなければ準備中にして理由を出す。source は理由に添える実行 */
function applyPreview(c: Collector, item: CycleItem, outcome: PreviewOutcome<CycleItem["preview"]>, source = ""): void {
  if ("note" in outcome) {
    // 中身を作れない。準備中に戻して理由を出す（作用のジョブが止まった理由は E-15 の要約にある）。
    // OK 待ちの項目も準備中に戻す（今の中身を作れないのに、前に作った中身のまま OK を出させない。I4）
    c.ctx.cycles.transition(item.itemId, [...OPEN_STATES], "preparing", `${outcome.note}${source}`);
    c.notes.push(`${item.sourceRef}: ${outcome.note}`);
    return;
  }
  c.upsertIfOpen({
    kind: item.kind,
    stage: item.stage,
    sourceRef: item.sourceRef,
    proposalId: item.proposalId,
    title: item.title,
    summary: item.summary,
    evidence: item.evidence,
    preview: outcome.preview,
    state: "awaiting_review",
  });
  // 支える記事は、中身を作れなかったときの理由（一覧を読めないなど）を、承認待ちに戻した後に残さない
  if (item.state === "preparing" && isSupportRef(item.sourceRef)) {
    c.ctx.cycles.transition(item.itemId, ["awaiting_review"], "awaiting_review", null);
  }
  c.counts.filled++;
}

/** 起点が無いまま起動して準備中の項目が作られなかった実行。E-13 から形を決めて作る。作れないときは null */
function createActionItem(c: Collector, kind: CycleItemKind, proposalId: string, sourceRef: string, proposal: Proposal | undefined): CycleItem | null {
  if (!proposal) return null;
  const support = isSupportRef(sourceRef);
  const shape = support ? ({ kind: "article", stage: "draft" } as const) : itemShapeOf(proposal.change.kind);
  if (!shape || shape.kind !== kind) return null;
  const question = proposal.change.support_articles.find(({ slug }) => supportRef(proposalId, slug) === sourceRef)?.question;
  const title = titleOf(support ? `${proposalId} の支える記事: ${question ?? sourceRef}` : proposal.change.description);
  return c.ctx.cycles.upsertItem({
    cycleId: c.cycleId,
    kind,
    stage: shape.stage,
    sourceRef,
    proposalId,
    title,
    summary: title,
    evidence: evidenceOf(proposal),
    preview: { kind: "pending" },
  });
}

/** 3. 作用のジョブの成果物から、article・campaign・distributable・code の中身を埋める */
async function collectActionRuns(
  c: Collector,
  runs: RunRecord[],
  src: PreviewSources,
  mainById: Map<string, Proposal>,
  recent: CycleItem[],
): Promise<void> {
  const { cycles } = c.ctx;
  const seen = new Set<string>();
  // 新しい実行を先に見る（同じ項目〈種類と sourceRef〉は、いちばん新しい終わった実行の 1 回だけ）
  for (const run of [...runs].reverse()) {
    if (run.trigger !== "proposal" || run.status !== "finished" || !run.agentName) continue;
    const kind = AGENT_KIND[run.agentName];
    if (!kind) continue;
    const ref = actionRefOf(run, kind, recent);
    if (!ref || seen.has(`${kind}:${ref.sourceRef}`)) continue;
    seen.add(`${kind}:${ref.sourceRef}`);
    const { proposalId, sourceRef } = ref;

    // 作用のジョブが失敗・見送り・成果物の無い partial／success で終わったら、準備中の項目を failed_check にする（I2。準備中のまま止めない）。
    // 差し戻せる。差し戻しても E-13 は項目を持つので、作用のジョブに選び直されない。
    // success でも成果物（CREATED: の行・code は公開サイトのファイル）が無ければ中身を作れない（エージェントが入力を読めずに
    // 「何も書かずに止まる」と success で返す。2026-11-19 の PRP-2026-0001）。中身を埋めに進むと、項目が準備中のまま残り画面から差し戻せない
    const failed =
      run.outcome === "failure" ||
      run.outcome === "skipped" ||
      ((run.outcome === "partial" || run.outcome === "success") && !hasArtifacts(run, kind));
    if (failed) {
      const item = cycles.findItem(kind, sourceRef);
      if (item?.state === "preparing") markActionFailed(c, item, run);
      continue;
    }

    await c.step(sourceRef, async () => {
      const proposal = mainById.get(proposalId);
      const item = cycles.findItem(kind, sourceRef) ?? createActionItem(c, kind, proposalId, sourceRef, proposal);
      if (!item || !OPEN_STATES.includes(item.state)) return;
      c.handled.add(sourceRef);

      const created = createdOf(run);
      let outcome: PreviewOutcome<CycleItem["preview"]>;
      if (kind === "article") {
        const documentId = created.get("article")?.[0];
        outcome = documentId
          ? await articleItemPreview(c, sourceRef, documentId, proposal, src)
          : { note: "作用のジョブの結果に記事の ID（CREATED: article=）が無い" };
      } else if (kind === "campaign") {
        const segment = proposal ? segmentNameOf(proposal.target.identifier) : null;
        outcome = await campaignPreview(proposalId, created, segment, src, proposal ? introducedSlugOf(proposal.change.description) : null);
      } else if (kind === "distributable") {
        const documentId = created.get("article")?.[0];
        if (!proposal) outcome = { note: "E-13 が承認済み main に無いため、配布物のテーマと版を読めない" };
        else if (!documentId) outcome = { note: "作用のジョブの結果に記事の ID（CREATED: article=）が無い" };
        else outcome = await distributablePreview(proposal, documentId, src);
      } else {
        const files = [...(created.get("file") ?? []), ...run.targetIds.filter((id) => id.startsWith("frontend/"))];
        outcome = await codePreview(proposalId, files, src.worktree, src.signal);
      }

      applyPreview(c, item, outcome, `（実行 ${run.runId}）`);
    });
  }
}

/**
 * OK を待つ支える記事のうち、作用の実行で扱っていないものを、項目の記事の ID から作り直す（実行の記録は使わない）。
 * 解説記事の公開は、支える記事を作った実行が対象の期間（RUN_LOOKBACK_DAYS）から外れた後のこともあり、作り直さないと OK を押せないままになる
 */
async function refreshSupportItems(c: Collector, src: PreviewSources, mainById: Map<string, Proposal>): Promise<void> {
  for (const item of c.ctx.cycles.listItemsByKind("article", [...OPEN_STATES])) {
    if (src.signal.aborted) return;
    const preview = item.preview;
    if (!isSupportRef(item.sourceRef) || c.handled.has(item.sourceRef) || preview.kind !== "article") continue;
    await c.step(item.sourceRef, async () => {
      const proposal = item.proposalId ? mainById.get(item.proposalId) : undefined;
      applyPreview(c, item, await articleItemPreview(c, item.sourceRef, preview.documentId, proposal, src));
    });
  }
}

/** 企画の項目のうち、毎朝 Strapi と合わせるもの。差し戻しの後に人が企画を直して承認することがあるので、rejected も見る */
const PLAN_SYNC_STATES: readonly CycleItem["state"][] = ["preparing", "awaiting_review", "failed_check", "rejected"];

/**
 * テーマの記事の企画の項目を、本番の Strapi の企画（語句で引く）と plan_state に合わせる。人の承認は Strapi だけで行う。
 * 変わっていない項目は書かない（更新時刻が変わると、差し戻しの理由が毎朝の要約に出続けるため）
 */
async function collectPlans(c: Collector, runs: RunRecord[], src: PreviewSources, mainById: Map<string, Proposal>): Promise<void> {
  const { cycles } = c.ctx;
  const items = cycles.listItemsByKind("plan", [...PLAN_SYNC_STATES]);
  if (items.length === 0) return;
  const { strapi, strapiBaseUrl } = src;
  if (!strapi || !strapiBaseUrl) {
    c.notes.push("記事の企画: Strapi の読み取りの設定が無いため確かめなかった");
    return;
  }
  // 企画を書いている途中の項目を「できていない」と数えない
  const running = runs.some((run) => run.agentName === "content-planner" && run.status !== "finished");
  await c.step("記事の企画", async () => {
    const plans = await strapi.listContentPlans(queriesOf(items.flatMap((item) => mainById.get(item.sourceRef) ?? [])), src.signal);
    for (const item of items) {
      const proposal = mainById.get(item.sourceRef);
      const needs = proposal ? planNeedsOf(proposal) : [];
      if (needs.length === 0 || (running && item.state === "preparing")) continue;
      // 同じ語句の企画は新しい E-13 のもの。捨てた古いテーマの項目を、それで生き返らせない
      if (proposal && supersededBy(proposal, [...mainById.values()]) !== null) continue;
      const statuses = needs.map((need) => planStatusOf(need, plans));
      const { state, reason } = planItemStateOf(statuses);
      // 企画が無いまま人が閉じたテーマは、閉じたままにする
      if (item.state === "rejected" && state === "failed_check") continue;
      const preview = planPreviewOf(statuses, strapiBaseUrl, (text) => redactPii(text).text);
      if (item.state === state && item.stateReason === reason && JSON.stringify(item.preview) === JSON.stringify(preview)) continue;
      const { kind, stage, sourceRef, proposalId, title, summary, evidence } = item;
      cycles.upsertItem({ cycleId: c.cycleId, kind, stage, sourceRef, proposalId, title, summary, evidence, preview });
      cycles.transition(item.itemId, [item.state], state, reason);
      if (state === "failed_check") c.counts.failedCheck++;
      else c.counts.filled++;
    }
  });
}

/**
 * 7. OK の後に中身が変わって送らなかった campaign を作り直す。作り直すのは中身に記録した記事・メール・キャンペーンの ID から
 * （作用のジョブの実行が見る範囲〈RUN_LOOKBACK_DAYS〉より古くても作り直せるように、実行の記録は使わない。ID は実行の CREATED: と同じもの）。
 * 作れなかった（Mautic を読めない・メールが無い）ときは failed_check のまま残し、次の cycle-collect でまたやり直す
 */
async function rebuildChangedCampaigns(c: Collector, src: PreviewSources, mainById: Map<string, Proposal>): Promise<void> {
  for (const item of c.ctx.cycles.listItemsByKind("campaign", ["failed_check"]).filter(isRebuildable)) {
    if (src.signal.aborted) return;
    const preview = item.preview;
    if (preview.kind !== "campaign") continue;
    await c.step(item.sourceRef, async () => {
      const created = new Map([
        ["article", [preview.articleDocumentId]],
        ["email", [String(preview.emailId)]],
        ["campaign", [String(preview.campaignId)]],
      ]);
      const proposal = item.proposalId ? mainById.get(item.proposalId) : undefined;
      // 公開済みの記事を紹介する形は、中身のリンク先の slug で記事を引き直す（E-13 が読めなくても形を変えない）
      const introducedSlug = preview.introduces ? linkedSlugOf(preview.linkUrl) : null;
      if (preview.introduces && introducedSlug === null) {
        c.notes.push(`${item.sourceRef}: 中身のリンク先から紹介する記事を読めないため作り直せない`);
        return;
      }
      const segment = proposal ? segmentNameOf(proposal.target.identifier) : null;
      const outcome = await campaignPreview(item.proposalId ?? item.sourceRef, created, segment, src, introducedSlug);
      if ("note" in outcome) {
        c.notes.push(`${item.sourceRef}: 作り直せなかった（${outcome.note}）`);
        return;
      }
      const written = c.upsertIfOpen({
        kind: "campaign",
        stage: item.stage,
        sourceRef: item.sourceRef,
        proposalId: item.proposalId,
        title: item.title,
        summary: item.summary,
        evidence: item.evidence,
        preview: outcome.preview,
        state: "awaiting_review",
      });
      if (written) c.counts.filled++;
    });
  }
}

/** 4. キーワードの経路の下書き（content-writer の通常の実行） */
async function collectKeywordDrafts(c: Collector, runs: RunRecord[], src: PreviewSources): Promise<void> {
  if (!src.strapi) {
    if (runs.some((run) => run.agentName === "content-writer" && run.trigger !== "proposal" && isFinishedOk(run))) {
      c.notes.push("キーワード由来の記事: Strapi の読み取りの設定が無いため集めなかった");
    }
    return;
  }
  const seen = new Set<string>();
  for (const run of [...runs].reverse()) {
    if (run.agentName !== "content-writer" || run.trigger === "proposal" || !isFinishedOk(run)) continue;
    const created = createdOf(run).get("article");
    // CREATED: が無い古い実行は、targetIds（企画の documentId と記事の documentId）を下書きとして引いてみる
    const candidates = created ?? run.targetIds.filter((id) => /^[A-Za-z0-9]{8,64}$/.test(id)).slice(0, KEYWORD_FALLBACK_MAX);
    for (const documentId of candidates) {
      if (seen.has(documentId)) continue;
      seen.add(documentId);
      const sourceRef = `strapi:article:${documentId}`;
      const existing = c.ctx.cycles.findItem("article", sourceRef);
      if (existing && !OPEN_STATES.includes(existing.state)) continue;
      await c.step(sourceRef, async () => {
        const outcome = await articlePreview(documentId, src);
        if ("note" in outcome) return;
        c.upsertIfOpen({
          kind: "article",
          stage: "draft",
          sourceRef,
          proposalId: null,
          title: titleOf(`記事: ${outcome.preview.titleText || documentId}`),
          summary: "キーワードの経路（キーワード → 企画 → 下書き）の記事の下書き",
          evidence: [],
          preview: outcome.preview,
          state: "awaiting_review",
        });
        c.counts.keyword++;
      });
    }
  }
}

/** 5. article-cover・campaign-asset-upload の印 */
function markersOf(runs: RunRecord[]): { coverPending: Map<string, number>; uploadedAssets: Map<string, Set<number>> } {
  const coverPending = new Map<string, number>();
  const uploadedAssets = new Map<string, Set<number>>();
  for (const run of runs) {
    for (const id of run.targetIds) {
      const cover = /^cover-pending:([A-Za-z0-9]+):(\d+)$/.exec(id);
      if (run.builtin === "article-cover" && cover) coverPending.set(cover[1]!, Number(cover[2]));
      const asset = /^asset:(PRP-\d{4}-\d{4}):(\d+)$/.exec(id);
      if (run.builtin === "campaign-asset-upload" && asset) {
        uploadedAssets.set(asset[1]!, (uploadedAssets.get(asset[1]!) ?? new Set()).add(Number(asset[2])));
      }
    }
  }
  return { coverPending, uploadedAssets };
}

/**
 * 送った後の確認に失敗した campaign（送った記録〈kv の sentRecordKey〉がある failed_check）を executed に戻す。
 * 戻した項目は、続く confirmAndReflect の確認（confirmExecutedItem。Mautic と公開サイトを読むだけ）が confirmed か failed_check にする。
 * campaign は「実行した」を受け付けない（service.ts）ので、人の操作では確かめ直せない。ここは公開（送信）をしない。
 * 送った記録の無い failed_check（送る前の失敗。FINGERPRINT_CHANGED の作り直しの対象など）は触らない。戻した件数を返す
 */
function reopenSentCampaigns(c: Collector): number {
  const { ctx } = c;
  let reopened = 0;
  for (const item of listRecentItems(ctx.cycles)) {
    if (item.kind !== "campaign" || item.state !== "failed_check") continue;
    if (ctx.kv.get(sentRecordKey(item.itemId)) === null) continue;
    if (ctx.cycles.transition(item.itemId, ["failed_check"], "executed", null)) reopened++;
  }
  return reopened;
}

/** 6. executed の項目を確かめ、反映を記録する */
async function confirmAndReflect(c: Collector, signal: AbortSignal): Promise<void> {
  const { ctx } = c;
  const deps = buildConfirmDeps(ctx, signal);
  const confirmedDeploys: string[] = [];
  c.counts.rechecked = reopenSentCampaigns(c);
  // 配信の項目を先に確かめる。配信を待つ distributable は配信の確認の中で確かめ直し、そこで状態が進んだ項目は下でもう一度確かめない
  // （待ちのままの項目は下でもう一度確かめる）
  const executed = listRecentItems(ctx.cycles)
    .filter((i) => i.state === "executed")
    .sort((a, b) => Number(b.kind === "deploy") - Number(a.kind === "deploy"));
  for (const listed of executed) {
    if (signal.aborted) return;
    const item = ctx.cycles.getItem(listed.itemId);
    if (item?.state !== "executed") {
      // 配信の確認の中で先に確かめ直された項目は、もう一度確かめずに結果の状態だけを数える
      if (item?.state === "confirmed") c.counts.confirmed++;
      else if (item?.state === "failed_check") c.counts.failedCheck++;
      continue;
    }
    const result = await confirmExecutedItem(ctx, item, deps);
    if (!result) continue;
    if (result.ok) {
      c.counts.confirmed++;
      if (item.kind === "deploy") confirmedDeploys.push(item.itemId);
      // deploy の確認の直後に送った campaign（confirmExecutedItem が runCampaignSend を呼んだときだけ）
      for (const outcome of result.send?.outcomes ?? []) {
        if (outcome.result === "sent") c.sentCampaigns.push(`キャンペーン ${outcome.proposalId ?? outcome.itemId} を送った`);
      }
      // campaign は送信の確認の時点で反映済み（confirmExecutedItem が記録した）
      if (item.kind === "campaign") c.counts.reflected++;
    } else if (!result.pending) {
      c.counts.failedCheck++;
    }
  }
  await c.step("反映の記録", async () => {
    const byDeploy = await markReflections(ctx.cycles, listRecentItems(ctx.cycles), {
      kv: ctx.kv,
      siteUrl: ctx.config.siteUrl,
      github: deps.github,
      issueNumber: deps.issueNumber,
    });
    for (const [deployId, proposalIds] of byDeploy) {
      c.counts.reflected += proposalIds.length;
      // 今回確かめた deploy には、含まれた E-13 を理由に残す（手順に applied_at の記録を出す）
      if (confirmedDeploys.includes(deployId)) {
        ctx.cycles.transition(deployId, ["confirmed"], "confirmed", `確かめた。含まれる E-13: ${[...new Set(proposalIds)].join(", ")}`);
      }
    }
  });
}

export const cycleCollect: BuiltinHandler = async ({ ctx, runId, signal }): Promise<RunResult> => {
  const { config, cycles } = ctx;
  if (!config.cycleAnchor) return skipped("cycle-collect", "CONTROL_CYCLE_ANCHOR が無い");
  const now = cycleOf(new Date(), config.cycleAnchor);
  cycles.openCycle(now.cycleId, now.startsAt, now.endsAt, false);
  const c = new Collector(ctx, now.cycleId, runId);
  // 期間が終わったのに閉じていない周があれば、cycle-close と同じ数え方と知らせで閉じる（cycle-open・cycle-close が動かなかったとき。Ruling 32）
  c.notes.push(...(await closeStaleCycles(ctx, signal, runId)));

  const runs = ctx.runs.startedSince(toIsoJst(new Date(Date.parse(now.startsAt) - RUN_LOOKBACK_DAYS * DAY_MS)));
  const [worktreeProposals, mainProposals] = [await readProposals(config.worktree), await readProposals(config.mainCheckout)];
  const mainById = new Map(mainProposals.map((proposal) => [proposal.proposal_id, proposal]));
  const github = config.github ? new GitHubClient(config.github, signal) : null;
  const markers = markersOf(runs);
  const src: PreviewSources = {
    strapi: config.strapi ? new StrapiClient(config.strapi.baseUrl, config.strapi.readToken, null) : null,
    strapiBaseUrl: config.strapi?.baseUrl ?? null,
    mautic: config.mautic ? new MauticReader(config.mautic, signal) : null,
    siteUrl: config.siteUrl,
    worktree: config.worktree,
    dataDir: config.dataDir,
    cycles,
    kv: ctx.kv,
    ...markers,
    signal,
  };

  if (!github) c.notes.push("GitHub の設定が無いため、PR の状態を読まなかった");
  await collectProposals(c, github, config.github?.repository ?? null, worktreeProposals, mainById, listRecentItems(cycles));
  collectManual(c, mainProposals);
  if (!signal.aborted) await collectActionRuns(c, runs, src, mainById, listRecentItems(cycles));
  if (!signal.aborted) await refreshSupportItems(c, src, mainById);
  if (!signal.aborted) await collectPlans(c, runs, src, mainById);
  if (!signal.aborted) await collectKeywordDrafts(c, runs, src);
  if (!signal.aborted) await rebuildChangedCampaigns(c, src, mainById);
  if (!signal.aborted) await confirmAndReflect(c, signal);

  const cycle = cycles.getCycle(now.cycleId);
  let docWritten = false;
  if (cycle) {
    try {
      docWritten = await writeCycleDoc(
        config.worktree,
        cycle,
        cycles.listItems(now.cycleId),
        // システムが行った置き換えの差し戻しは、差し戻しの節に載せない（人の判断ではなく、次の周への雑音になるため）
        withoutSystemRejections(cycles, cycles.listItemsUpdatedBetween(cycle.startsAt, cycle.endsAt)),
      );
    } catch (error) {
      c.failed = true;
      c.notes.push("docs/cycles の書き出しに失敗した");
      logLine("WARN", "cycle-collect", `docs/cycles の書き出しに失敗: ${error instanceof Error ? error.message : "不明"}`, runId);
    }
  }

  const { counts } = c;
  const summary = [
    `${now.cycleId}（${now.day} 日目）: 改修案 ${counts.proposals}・手作業 ${counts.manual}・中身を埋めた ${counts.filled}・キーワード由来 ${counts.keyword}・確かめた ${counts.confirmed}・確かめられなかった ${counts.failedCheck}・反映を記録した E-13 ${counts.reflected}`,
    counts.rechecked > 0 ? `送った後の確認をやり直した ${counts.rechecked} 件` : null,
    docWritten ? "docs/cycles を書き出した" : null,
    signal.aborted ? "停止要求かタイムアウトで途中までにした" : null,
    ...c.sentCampaigns,
    ...c.notes.slice(0, 10),
  ]
    .filter((line) => line !== null)
    .join("。");
  return { outcome: c.failed ? "partial" : "success", summary, targetIds: [now.cycleId], failureClass: c.failed ? c.failureClass : null };
};
