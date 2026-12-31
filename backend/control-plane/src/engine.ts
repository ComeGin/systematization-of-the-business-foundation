// 1 回の起動（定期実行・手動）を E-15 の 1 件として扱うエンジン。
//
// 起動の流れ:
//   1. 見送りの判定（after の未達・設定が無い・エージェント定義が無い・前回が実行中）→ skipped を記録して返す
//   2. 相関 ID（ULID）を起動の直前に発行し、running の行を先に E-15 に書く
//   3. エージェントまたは builtin を実行（手動の起動は完了を待たずに返す）
//   4. 結果を PII 検査にかけて E-15 に確定し、リースを返し、S3 への写しを試みる
// E-15 に書くのはこのエンジン（監視アプリのサーバー側）だけ。実行側（エージェント）には書かせない。
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { BUILTIN_HANDLERS, missingConfigFor } from "./builtin/index.js";
import type { EngineContext, RunResult } from "./context.js";
import { CAMPAIGN_ASSETS_DIR, CAMPAIGN_MANIFEST_FILE, PROPOSALS_DIR, VERDANT_VIRGO_DIR } from "./constants/paths.js";
import { MANUAL_AGENT_DEFAULTS } from "./constants/timeouts.js";
import type { BuiltinJob, CycleItemKind, CycleStage, ManualRunAccepted, ProposalKind, RunTrigger } from "./contract.js";
import { shellQuote } from "./cycle/commands.js";
import { distributableLines, rejectedDistributableLines } from "./cycle/dist-lines.js";
import {
  inProgressReason,
  parseDistributableIdentifier,
  type DistributableTarget,
  introducedSlugOf,
  LEGACY_BUNDLE,
  publishedVersions,
  resolveDistributableTarget,
} from "./cycle/distributable.js";
import { runGit } from "./cycle/git.js";
import { loopLine, loopStateOf } from "./cycle/loop-line.js";
import { AgentDefinitionError, loadAgentDefinition } from "./definitions/agent-def.js";
import type { Proposal, SupportArticle } from "./definitions/proposal.js";
import type { ScheduleDefinition } from "./definitions/schedules.js";
import { IntegrationError } from "./integrations/http.js";
import { type ContentPlan, type PublishedArticle, StrapiClient } from "./integrations/strapi.js";
import { logLine } from "./log.js";
import { redactPii, redactSummary, SUMMARY_MAX_LENGTH } from "./pii.js";
import { type AgentRunInput, runAgent } from "./runner/agent.js";
import { cycleOf } from "./cycle/calendar.js";
import { candidateProposals, itemShapeOf, noCandidateReason, readProposals, readProposalText } from "./cycle/proposals.js";
import { sentCampaignLines } from "./cycle/sent-lines.js";
import { pickSupportArticle, SUPPORT_APPROVAL_STATES, SUPPORT_TARGET_PREFIX, supportRef } from "./cycle/support.js";
import { pickThemeForPlans, type PlanNeed, planNeedsOf, planStatusOf, planWaitingReason, queriesOf, supersededBy } from "./cycle/theme-plans.js";
import { jstDayStart, toIsoJst } from "./time.js";
import { ulid } from "./ulid.js";

/** リースの余裕。リース時間 = timeout_sec + この値（実行中の印が先に切れて二重起動しないため） */
const LEASE_GRACE_MS = 60_000;
/** 項目の題・要約に使う、E-13 の change.description の先頭の文字数 */
const ITEM_TITLE_MAX = 100;
/** 支える記事を選ぶときに見る、配布物を作った実行の日数 */
const SUPPORT_RUN_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;
/** 全文を渡せない E-13 を起動しない理由 */
const PROPOSAL_UNREADABLE = "承認済みの E-13 の全文を読めなかった";
/** 確かめ済みの配布物の版（DIST: の行）を渡すエージェント。配布物の起票と、配布物ごとの観測に使う */
const DIST_LINE_AGENTS: readonly string[] = ["proposal-writer", "analytics-reporter"];
/** 起動した実行の要約に足す、飛ばした E-13 の理由の長さの上限 */
const SKIPPED_NOTE_MAX = 200;
/** 要約の中の `CREATED: <種類>=<値>`（previews.ts の createdOf と同じ形） */
const CREATED_IN_SUMMARY = /CREATED:\s*[a-z]+=[^\s。、]+/g;
/** stop() が実行中の終了を待つ上限 */
const STOP_WAIT_MS = 10_000;
/** 作業場の git status の打ち切り */
const GIT_STATUS_TIMEOUT_MS = 30_000;
/** 企画を読めないときの見送りの理由 */
const PLANS_UNREADABLE = "企画（E-03）の承認を確かめられない（Strapi の設定が無いか、読めない）";
/** 起動の前の Strapi の読み取り（公開済みの記事・企画の一覧。ページ送りと再試行を含む全体）の打ち切り */
const STRAPI_STARTUP_TIMEOUT_MS = 30_000;
/** code の項目を作る E-13 の種類（proposals.ts の itemShapeOf で code になるもの） */
const CODE_PROPOSAL_KINDS: readonly ProposalKind[] = ["technical_seo", "accessibility", "cta_swap", "internal_link"];

export interface StartRequest {
  trigger: RunTrigger;
  /** 定期実行の定義から起動する */
  job?: ScheduleDefinition;
  /** 手動の指示でエージェントを起動する */
  adHoc?: { agent: string; prompt: string };
}

interface Prepared {
  jobId: string | null;
  agentName: string | null;
  builtin: BuiltinJob | null;
  /** E-15 に残す起動の種類。承認済みの E-13 を渡して起動したときだけ "proposal"（無ければ request.trigger） */
  trigger?: RunTrigger;
  leaseKey: string;
  timeoutSec: number;
  execute: (runId: string, signal: AbortSignal, startedAt: string) => Promise<RunResult>;
}

export class Engine {
  private readonly active = new Map<string, { controller: AbortController; done: Promise<void> }>();

  constructor(private readonly ctx: EngineContext) {}

  /** 起動する。見送ったときは skipped の記録を作り accepted=false で返す。実行の完了は待たない。 */
  async start(request: StartRequest): Promise<ManualRunAccepted> {
    const runId = ulid();
    const startedAt = toIsoJst();

    let prepared: Prepared | { skip: string };
    try {
      prepared = await this.prepare(request);
    } catch (error) {
      logLine("ERROR", "engine", `起動の準備に失敗: ${error instanceof Error ? error.message : "不明"}`, runId);
      prepared = { skip: "起動の準備に失敗したため見送った" };
    }

    const identity = this.identityOf(request);
    if ("skip" in prepared) return this.recordSkipped(runId, startedAt, request, identity, prepared.skip);

    const leased = this.ctx.leases.acquire(prepared.leaseKey, runId, prepared.timeoutSec * 1000 + LEASE_GRACE_MS);
    if (!leased) {
      return this.recordSkipped(runId, startedAt, request, identity, "前回の実行が継続中のため起動を見送った");
    }

    try {
      this.ctx.runs.insertRunning({
        runId,
        jobId: prepared.jobId,
        agentName: prepared.agentName,
        builtin: prepared.builtin,
        trigger: prepared.trigger ?? request.trigger,
        startedAt,
      });
    } catch (error) {
      // 記録できないまま実行はしない。リースを返さないと、リース時間の間同じ定義の起動がすべて見送られる
      this.ctx.leases.release(prepared.leaseKey, runId);
      throw error;
    }
    logLine("INFO", "engine", `起動 job=${prepared.jobId ?? "-"} agent=${prepared.agentName ?? "-"} builtin=${prepared.builtin ?? "-"}`, runId);

    const controller = new AbortController();
    // done を reject させない。監視アプリと 1 プロセスで動くため、未処理の reject はプロセスごと落とす
    const done = this.run(runId, startedAt, prepared, controller)
      .catch((error: unknown) =>
        logLine("ERROR", "engine", `実行の後始末に失敗: ${error instanceof Error ? error.message : "不明"}`, runId),
      )
      .finally(() => this.active.delete(runId));
    this.active.set(runId, { controller, done });
    return { runId, accepted: true };
  }

  /** 実行中をすべて打ち切り、終了を待つ。未送の写しは E-15 に残る。 */
  async stopAll(): Promise<void> {
    for (const { controller } of this.active.values()) controller.abort();
    const pending = [...this.active.values()].map((entry) => entry.done);
    await Promise.race([Promise.allSettled(pending), new Promise((resolve) => setTimeout(resolve, STOP_WAIT_MS).unref())]);
  }

  get activeCount(): number {
    return this.active.size;
  }

  private identityOf(request: StartRequest) {
    return {
      jobId: request.job?.id ?? null,
      agentName: request.job?.agent ?? request.adHoc?.agent ?? null,
      builtin: request.job?.builtin ?? null,
    };
  }

  /** 見送りの判定と、実行の組み立て。 */
  private async prepare(request: StartRequest): Promise<Prepared | { skip: string }> {
    const { config } = this.ctx;
    const job = request.job;

    // after: 先に終わっている必要があるジョブが、当日（日本時間）に success で終わっていなければ見送る。
    // 手動の起動は人の判断なので対象外。
    if (job && request.trigger === "schedule" && job.after.length > 0) {
      const dayStart = toIsoJst(jstDayStart());
      const unmet = job.after.filter((id) => !this.ctx.runs.hasSuccessSince(id, dayStart));
      if (unmet.length > 0) return { skip: `after が未達（当日に success が無い: ${unmet.join(", ")}）` };
    }

    // cycle_days: 周の何日目に動かすか。手動の起動は人の判断なので対象外
    if (job && request.trigger === "schedule" && job.cycleDays) {
      if (!config.cycleAnchor) return { skip: "CONTROL_CYCLE_ANCHOR が無いため見送った" };
      const { day } = cycleOf(new Date(), config.cycleAnchor);
      if (!job.cycleDays.includes(day)) return { skip: `周の ${day} 日目は対象外` };
    }

    if (job?.kind === "builtin" || (job === undefined && !request.adHoc)) {
      const builtin = job?.builtin;
      if (!builtin) return { skip: "builtin の指定が無い" };
      const missing = missingConfigFor(builtin, config);
      if (missing.length > 0) return { skip: `設定が無いため見送った（${missing.join(", ")}）` };
      const timeoutSec = job?.timeoutSec ?? MANUAL_AGENT_DEFAULTS.timeoutSec;
      return {
        jobId: job?.id ?? null,
        agentName: null,
        builtin,
        leaseKey: job ? `job:${job.id}` : `builtin:${builtin}`,
        timeoutSec,
        execute: (runId, signal) =>
          BUILTIN_HANDLERS[builtin]({ ctx: this.ctx, runId, signal, timeoutSec, job: job ?? null }),
      };
    }

    // エージェント
    const agent = job?.agent ?? request.adHoc?.agent;
    const prompt = job?.prompt ?? request.adHoc?.prompt;
    if (!agent || !prompt?.trim()) return { skip: "エージェント名またはプロンプトが無い" };
    if (!config.anthropic) return { skip: "設定が無いため見送った（ANTHROPIC_API_KEY）" };
    let definition;
    try {
      definition = await loadAgentDefinition(config.mainCheckout, agent);
    } catch (error) {
      if (error instanceof AgentDefinitionError) return { skip: error.message };
      throw error;
    }
    const timeoutSec = job?.timeoutSec ?? MANUAL_AGENT_DEFAULTS.timeoutSec;
    const maxTurns = job?.maxTurns ?? MANUAL_AGENT_DEFAULTS.maxTurns;

    // proposal_kinds: 作用のジョブ。承認済みで、まだ項目が無い E-13 を 1 件だけ選んで渡す（選ぶのはエージェントではなくここ）
    let picked: Proposal | null = null;
    let target: DistributableTarget | null = null;
    // 選んだ E-13 の全文（main のチェックアウトのもの）
    let pickedText = "";
    // 支える記事のジョブで選んだ記事（E-13 は picked）
    let support: SupportArticle | null = null;
    // 記事を結ぶ承認済みの企画（E-03）の documentId（新規の配布物・支える記事）
    let planId: string | null = null;
    // テーマの企画のジョブで、企画を書く記事（E-13 は picked）
    let planNeeds: PlanNeed[] = [];
    // 起動できずに飛ばした E-13 と理由（E-13 の順）
    const reasons: string[] = [];
    const passOver = (proposalId: string, reason: string) => {
      reasons.push(`${proposalId}: ${reason}`);
      logLine("WARN", "engine", redactSummary(`${proposalId} を見送る: ${reason}`).text);
    };
    if (job?.proposalKinds) {
      // 起点が無いと項目を作れず、同じ E-13 が毎回選ばれる（I3）。手動の起動でも見送る
      if (!config.cycleAnchor) return { skip: "CONTROL_CYCLE_ANCHOR が無いため見送った" };
      // コードの種類を扱うジョブ（cycle-apply-code）は、作業場の公開サイトのソースに未コミットの差分があれば見送る（spec 5.2。I1）。
      // 前の差分の上に次の E-13 の差分を重ねると、code の項目のファイルと PR がずれる
      if (job.proposalKinds.some((kind) => CODE_PROPOSAL_KINDS.includes(kind))) {
        const status = await runGit(config.worktree, ["status", "--porcelain", "--", `${VERDANT_VIRGO_DIR}/src`], { timeoutMs: GIT_STATUS_TIMEOUT_MS });
        if (!status.ok) return { skip: `作業場の git status を読めなかったため見送った（${VERDANT_VIRGO_DIR}/src の未コミットの差分を確かめられない）` };
        if (status.stdout.trim() !== "") {
          return {
            skip:
              `作業場の ${VERDANT_VIRGO_DIR}/src に未コミットの差分がある。人がコミットするか、code の項目を差し戻して作業場の差分を捨ててから` +
              `（git -C ${shellQuote(config.worktree)} restore --source=HEAD --staged --worktree -- ${VERDANT_VIRGO_DIR}/src と、未追跡のファイルの削除）、次の E-13 に進む`,
          };
        }
      }
      // 承認済みの絞り込みは candidateProposals が行う。ほかの状態の E-13 は、作業中の配布物のテーマを引くためだけに使う
      const proposals = await readProposals(config.mainCheckout);
      const identifiers = identifiersOf(proposals);
      // 待つ読み取り（公開済みの記事・候補の全文）は先に済ませる。項目の有無を読んでから選ぶまでの間には await を挟まない
      const prospects = candidateProposals(proposals, job.proposalKinds, this.ctx.cycles.listProposalIdsWithItems());
      // 紹介する記事の確かめが要る候補があるときだけ、公開済みの記事を読む
      const needsPublished = prospects.some((proposal) => introducedSlugToCheck(proposal) !== null);
      const published = needsPublished ? await this.listPublishedForStart() : null;
      const queries = queriesOf(prospects);
      const plans = await this.listPlansForStart(queries);
      const texts = await readProposalTexts(config.mainCheckout, prospects);
      const candidates = candidateProposals(proposals, job.proposalKinds, this.ctx.cycles.listProposalIdsWithItems());
      if (candidates.length === 0) {
        return { skip: noCandidateReason(proposals, job.proposalKinds, this.ctx.cycles.listProposalIdsWithItems()) };
      }
      // 起動できない E-13 は項目を作らずに飛ばし、次の E-13 を試す（準備中の項目を作ると、直しても選び直されなくなる）
      for (const candidate of candidates) {
        // 全文を渡せない E-13 も起動できない（作業場の写しは承認の前のままのことがある）
        const text = texts.get(candidate.proposal_id);
        if (text === undefined) {
          passOver(candidate.proposal_id, PROPOSAL_UNREADABLE);
          continue;
        }
        const newer = supersededBy(candidate, proposals);
        if (newer !== null) {
          passOver(candidate.proposal_id, `同じ語句の新しい E-13（${newer}）があるので作らない`);
          continue;
        }
        const resolved = this.resolveStart(candidate, published, plans, identifiers);
        if ("skip" in resolved) {
          passOver(candidate.proposal_id, resolved.skip);
          continue;
        }
        picked = candidate;
        target = resolved.target;
        planId = resolved.planId;
        pickedText = text;
        break;
      }
      if (!picked) return { skip: reasons.join("。") };
    }
    // support_articles: 支える記事のジョブ。配布物ができた E-13 から、まだ作っていない支える記事を 1 件だけ選んで渡す
    if (job?.supportArticles) {
      // 起点が無いと項目を作れず、同じ記事が毎晩作られる。手動の起動でも見送る
      if (!config.cycleAnchor) return { skip: "CONTROL_CYCLE_ANCHOR が無いため見送った" };
      // 待つ読み取り（全文）は先に済ませる。項目の有無を読んでから選ぶまでの間には await を挟まない
      let proposals = await readProposals(config.mainCheckout);
      const themes = proposals.filter((p) => SUPPORT_APPROVAL_STATES.includes(p.approval.state) && p.change.support_articles.length > 0);
      const texts = await readProposalTexts(config.mainCheckout, themes);
      const plans = await this.listPlansForStart(queriesOf(themes));
      if (plans === null) return { skip: PLANS_UNREADABLE };
      const runs = this.ctx.runs.startedSince(toIsoJst(new Date(Date.now() - SUPPORT_RUN_LOOKBACK_MS)));
      while (!picked) {
        const chosen = pickSupportArticle(proposals, this.ctx.cycles, runs, plans);
        if ("skip" in chosen) return { skip: [...reasons, chosen.skip].join("。") };
        const { proposal, article } = chosen;
        const text = texts.get(proposal.proposal_id);
        if (text === undefined) {
          // 項目を作らずに飛ばし、次の E-13 を試す（読めるようになれば選び直される）
          passOver(proposal.proposal_id, PROPOSAL_UNREADABLE);
          proposals = proposals.filter((p) => p.proposal_id !== proposal.proposal_id);
          continue;
        }
        picked = proposal;
        pickedText = text;
        support = article;
        planId = chosen.planId;
      }
    }
    // theme_plans: テーマの企画のジョブ。承認済みのテーマから、企画がまだ無いものを 1 件だけ選んで渡す
    if (job?.themePlans) {
      // 起点が無いと項目を作れず、できなかった企画を毎晩作り直す。手動の起動でも見送る
      if (!config.cycleAnchor) return { skip: "CONTROL_CYCLE_ANCHOR が無いため見送った" };
      const proposals = await readProposals(config.mainCheckout);
      const plans = await this.listPlansForStart(queriesOf(proposals.filter((p) => p.approval.state === "approved")));
      if (plans === null) return { skip: PLANS_UNREADABLE };
      const chosen = pickThemeForPlans(proposals, this.ctx.cycles, plans, request.trigger === "manual");
      if ("skip" in chosen) return chosen;
      const { proposal_id } = chosen.proposal;
      const text = (await readProposalTexts(config.mainCheckout, [chosen.proposal])).get(proposal_id);
      if (text === undefined) return { skip: `${proposal_id}: ${PROPOSAL_UNREADABLE}` };
      picked = chosen.proposal;
      pickedText = text;
      planNeeds = chosen.needs;
    }

    return {
      jobId: job?.id ?? null,
      agentName: agent,
      builtin: null,
      trigger: picked ? "proposal" : undefined,
      leaseKey: job ? `job:${job.id}` : `agent:${agent}`,
      timeoutSec,
      execute: async (runId, signal, startedAt) => {
        if (picked) {
          const item = support ? supportItemOf(picked, support) : planNeeds.length > 0 ? planItemOf(picked) : proposalItemOf(picked);
          this.openPreparingItem(picked, item, runId);
        }
        const proposalsBefore = agent === "proposal-writer" ? await this.countProposals() : 0;
        // 改訂の対象は監視アプリが確かめ済みの項目から決めて渡す（エージェントには選ばせない）
        const revision = target?.kind === "revision" ? target : null;
        const revisionLine = revision
          ? `\nREVISION: document_id=${revision.documentId} previous_proposal_id=${revision.previousProposalId} previous_version=${revision.previousVersion} plugin_proposal_id=${revision.pluginProposalId}`
          : "";
        // 支える記事も同じく、書く記事と、リンクする解説記事（配布物の紹介記事）を監視アプリが決めて渡す
        const supportLine =
          picked && support
            ? `\nSUPPORT: slug=${support.slug} plan_id=${planId} explainer=/blog/${parseDistributableIdentifier(picked.target.identifier)!.theme}/`
            : planId
              ? `\nPLAN: document_id=${planId}`
              : "";
        // 企画を書く記事（役割・slug・語句・問い）。語句と問いは人が承認した E-13 の値で、1 行の JSON で渡す
        const needsLine = planNeeds.length > 0 ? `\nTHEME_PLANS: ${JSON.stringify(planNeeds)}` : "";
        const withProposal = picked ? `${prompt}\n\nPRP: ${picked.proposal_id}${revisionLine}${supportLine}${needsLine}` : prompt;
        // 公開サイトのベース URL（メールのリンクなどに使う）。設定があるときだけ、末尾の / を除いて全エージェントに渡す
        const siteUrl = config.siteUrl?.replace(/\/+$/, "");
        // 観測には、直近に送ったキャンペーンの行を足す（次の提案が開封・クリック・配信停止の結果を使えるように。設計書 7.6）
        const sent = agent === "analytics-reporter" ? sentCampaignLines(this.ctx, new Date()) : [];
        // 起票と観測には、確かめ済みの配布物の版の行を足す（配布物の設計書 6.2）
        const dist = DIST_LINE_AGENTS.includes(agent) ? distributableLines(this.ctx) : [];
        // 起票には、差し戻した版の行（次の番号の改訂を起票できるように）と、LOOP: の行（新規のテーマを起票するかの判断）も足す
        const forProposal = agent === "proposal-writer";
        const mainProposals = forProposal ? await readProposals(config.mainCheckout) : [];
        if (forProposal) dist.push(...rejectedDistributableLines(this.ctx, identifiersOf(mainProposals)));
        const loop = forProposal ? await this.loopLineFor(mainProposals, runId) : "";
        // 承認済みの E-13 の全文は必ず最後に置く（本文の中の PRP: などの行が、監視アプリの行より先に読まれないように）
        const proposalText = picked ? `PROPOSAL: ${picked.proposal_id}\n${pickedText}` : "";
        const agentPrompt = [withProposal, siteUrl ? `SITE_URL: ${siteUrl}` : "", sent.join("\n"), dist.join("\n"), loop, proposalText]
          .filter(Boolean)
          .join("\n\n");
        // distributable-builder の対象と「続きから」: 作業場に campaign-assets/<proposal_id>/manifest.yaml があれば、記事と原稿は作り済み。
        // フックで記事の作成・更新とファイルの書き込みを拒む（定義の分岐と同じ条件を、エージェントに頼らずに守る）。
        // 対象の E-13 が無い起動（手動など）は渡さず、フックが作成と書き込みをすべて拒む
        let distributable: AgentRunInput["distributable"];
        if (agent === "distributable-builder" && picked && target) {
          const resume = await hasCampaignManifest(config.worktree, picked.proposal_id);
          if (resume) logLine("INFO", "engine", `続きから: ${picked.proposal_id} の ${CAMPAIGN_MANIFEST_FILE} があるため、記事の作成・更新とファイルの書き込みを拒む`, runId);
          // 新規の記事の slug は E-13 の識別子のテーマ（支える記事のリンク先 /blog/<テーマ>/ と同じ）。プロンプトの文字からは取らない
          const { theme } = parseDistributableIdentifier(picked.target.identifier)!;
          distributable = { proposalId: picked.proposal_id, resume, revisionDocumentId: revision?.documentId ?? null, themeSlug: theme, planId };
        }
        // 作ってよい記事の slug と、結ぶ企画。フックがこの slug の下書きの作成とこの企画への結びつけだけを許す
        const supportArticle = support ? { slug: support.slug, planId } : undefined;
        const themePlans = planNeeds.length > 0 ? { queries: planNeeds.map((need) => need.query) } : undefined;
        const result = await runAgent({
          ctx: this.ctx,
          runId,
          startedAt,
          definition,
          prompt: agentPrompt,
          timeoutSec,
          maxTurns,
          signal,
          distributable,
          supportArticle,
          themePlans,
        });
        // 起票前チェックで止めた事実を skipped として残す（DD-06 の 1.2）。
        // 判定は決定論的に行う: proposal-writer が success で終わったのに E-13 が 1 件も増えていない。
        if (agent === "proposal-writer" && result.outcome === "success" && (await this.countProposals()) <= proposalsBefore) {
          return { ...result, outcome: "skipped", skipReason: result.summary };
        }
        if (!picked) return result;
        // 選んだ E-13 を先頭に置く（実行と項目の結びつけは最初の PRP を見る。エージェントの出力の順番に頼らない）
        // 支える記事の印（support:<slug>）は監視アプリだけが付ける。エージェントが書いたものは残さない
        const pickedId = picked.proposal_id;
        const targetIds = [
          pickedId,
          ...(support ? [`${SUPPORT_TARGET_PREFIX}${support.slug}`] : []),
          ...result.targetIds.filter((id) => id !== pickedId && !id.startsWith(SUPPORT_TARGET_PREFIX)),
        ];
        return { ...result, targetIds, summary: reasons.length > 0 ? withSkipped(result.summary, reasons) : result.summary };
      },
    };
  }

  /** 起票に渡す LOOP: の行。周の起点が無い・作れないときは空（行が無ければ proposal-writer は新規のテーマを起票しない） */
  private async loopLineFor(main: Proposal[], runId: string): Promise<string> {
    const { config, cycles } = this.ctx;
    if (!config.cycleAnchor) return "";
    try {
      const worktree = await readProposals(config.worktree);
      return loopLine(loopStateOf({ now: new Date(), anchor: config.cycleAnchor, worktree, main, cycles }));
    } catch (error) {
      logLine("WARN", "engine", `LOOP: の行を作れない（${error instanceof Error ? error.name : "不明"}）`, runId);
      return "";
    }
  }

  /**
   * 起動の前に読む、公開済みの記事の一覧。設定が無い・読めないときは null（公開済みとみなして進めない）。
   * ログには失敗の分類だけを出す
   */
  private async listPublishedForStart(): Promise<PublishedArticle[] | null> {
    const { strapi } = this.ctx.config;
    if (!strapi) return null;
    try {
      const client = new StrapiClient(strapi.baseUrl, strapi.readToken, null);
      return await client.listPublishedArticles(AbortSignal.timeout(STRAPI_STARTUP_TIMEOUT_MS));
    } catch (error) {
      const failure = error instanceof IntegrationError ? error.failureClass : error instanceof Error ? error.name : "不明";
      logLine("WARN", "engine", `起動の前に公開済みの記事を読めなかった（${failure}）`);
      return null;
    }
  }

  /** 起動の前に読む、語句に結ばれた企画の一覧。設定が無い・読めないときは null（承認済みとみなして進めない） */
  private async listPlansForStart(queries: string[]): Promise<ContentPlan[] | null> {
    if (queries.length === 0) return [];
    const { strapi } = this.ctx.config;
    if (!strapi) return null;
    try {
      const client = new StrapiClient(strapi.baseUrl, strapi.readToken, null);
      return await client.listContentPlans(queries, AbortSignal.timeout(STRAPI_STARTUP_TIMEOUT_MS));
    } catch (error) {
      const failure = error instanceof IntegrationError ? error.failureClass : error instanceof Error ? error.name : "不明";
      logLine("WARN", "engine", `起動の前に企画を読めなかった（${failure}）`);
      return null;
    }
  }

  /** 候補の E-13 を起動できるか。distributable は対象（新規・改訂）も決め、新規は解説記事の企画の承認を確かめる */
  private resolveStart(
    proposal: Proposal,
    published: PublishedArticle[] | null,
    plans: ContentPlan[] | null,
    identifiers: ReadonlyMap<string, string>,
  ): { target: DistributableTarget | null; planId: string | null } | { skip: string } {
    if (proposal.change.kind === "distributable") {
      const target = resolveDistributableTarget(proposal, publishedVersions(this.ctx.cycles));
      if ("skip" in target) return target;
      const { theme } = parseDistributableIdentifier(proposal.target.identifier)!;
      const busy = inProgressReason(this.ctx.cycles, theme, proposal.proposal_id, identifiers);
      if (busy !== null) return { skip: `${proposal.target.identifier}: ${busy}` };
      // 改訂は、公開中の記事を E-13 の範囲だけ直すので、企画を使わない
      if (target.kind === "revision") return { target, planId: null };
      const need = planNeedsOf(proposal).find(({ role }) => role === "explainer");
      if (!need) return { skip: "change.explainer が無い（企画の経路より前の形の E-13 なので作らない）" };
      if (plans === null) return { skip: PLANS_UNREADABLE };
      const status = planStatusOf(need, plans);
      const reason = planWaitingReason(status);
      return reason === null ? { target, planId: status.plan!.documentId } : { skip: reason };
    }
    if (proposal.change.kind !== "email_campaign" || proposal.proposal_id === LEGACY_BUNDLE.proposalId) return { target: null, planId: null };
    const slug = introducedSlugToCheck(proposal);
    if (slug === null) return { skip: "change.description の 2 行目に紹介する記事の行（紹介する記事: /blog/<slug>/）が無い" };
    if (published === null) return { skip: "紹介する記事が公開済みかを確かめられない（Strapi の設定が無いか、読めない）" };
    const count = published.filter((article) => article.slug === slug).length;
    if (count === 0) return { skip: `紹介する記事（/blog/${slug}/）が公開されていない` };
    if (count > 1) return { skip: `紹介する記事（/blog/${slug}/）が公開済みに ${count} 件あり、1 件に決まらない` };
    return { target: null, planId: null };
  }

  /**
   * 作用のジョブの起動時に、準備中（preparing）の項目を作る。中身は作用のジョブが完成させる。
   * 起点（CONTROL_CYCLE_ANCHOR）が無いときは prepare で見送るので、ここには来ない（念のため作らずに返す）。作れなくても起動は止めない。
   * 画面に出す文字なので、要約と同じ PII 検査を通す。
   */
  private openPreparingItem(proposal: Proposal, item: PreparingItem | null, runId: string): void {
    const { config, cycles } = this.ctx;
    if (!item) return;
    if (!config.cycleAnchor) {
      logLine("WARN", "engine", "CONTROL_CYCLE_ANCHOR が無いため、項目を作らずに起動する", runId);
      return;
    }
    try {
      const text = redactSummary(Array.from(item.text).slice(0, ITEM_TITLE_MAX).join("")).text;
      cycles.upsertItem({
        cycleId: cycleOf(new Date(), config.cycleAnchor).cycleId,
        kind: item.kind,
        stage: item.stage,
        sourceRef: item.sourceRef,
        proposalId: proposal.proposal_id,
        title: text,
        summary: text,
        evidence: proposal.evidence.map((e) => ({ auditId: e.audit_id, summary: redactSummary(e.summary).text })),
        preview: { kind: "pending" },
      });
    } catch (error) {
      logLine("WARN", "engine", `項目を作れなかった: ${error instanceof Error ? error.name : "不明"}`, runId);
    }
  }

  private async countProposals(): Promise<number> {
    try {
      return (await readdir(join(this.ctx.config.worktree, PROPOSALS_DIR))).filter((name) => /^PRP-\d{4}-\d{4}\.md$/.test(name)).length;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
      throw error;
    }
  }

  private recordSkipped(
    runId: string,
    startedAt: string,
    request: StartRequest,
    identity: { jobId: string | null; agentName: string | null; builtin: BuiltinJob | null },
    reason: string,
  ): ManualRunAccepted {
    this.ctx.runs.insertRunning({ runId, ...identity, trigger: request.trigger, startedAt });
    const summary = redactSummary(reason);
    this.ctx.runs.finish(runId, {
      finishedAt: toIsoJst(),
      outcome: "skipped",
      summary: summary.text,
      summaryRedacted: summary.redacted,
      targetIds: [],
      skipReason: summary.text,
      failureClass: null,
      sdkSubtype: null,
      costUsd: null,
    });
    logLine("INFO", "engine", `見送り: ${summary.text}`, runId);
    void this.copyBestEffort();
    return { runId, accepted: false };
  }

  private async run(runId: string, startedAt: string, prepared: Prepared, controller: AbortController): Promise<void> {
    let result: RunResult;
    try {
      result = await prepared.execute(runId, controller.signal, startedAt);
    } catch (error) {
      // 内部エラーの詳細は stderr だけに出し、E-15 には残さない（上流のエラー文に個人情報が混ざりうる）
      logLine("ERROR", "engine", `実行中に内部エラー: ${error instanceof Error ? error.message : "不明"}`, runId);
      result = { outcome: "failure", summary: "実行中に内部エラーが発生した", targetIds: [], failureClass: null };
    }
    // 停止要求（stop()）で打ち切った run は failure（timeout）に確定する（契約の stop）。打ち切りで途中までしか見ていない builtin
    // （例: miswrite-check は会話を 1 件も読まずに抜ける）が success を返しても、それを成功として残さない
    if (controller.signal.aborted && (result.outcome === "success" || result.outcome === "partial")) {
      result = { ...result, outcome: "failure", summary: "停止要求で中断した", failureClass: "timeout" };
    }
    try {
      const summary = redactSummary(result.summary ?? "");
      this.ctx.runs.finish(runId, {
        finishedAt: toIsoJst(),
        outcome: result.outcome,
        summary: result.summary === null ? null : summary.text,
        summaryRedacted: summary.redacted,
        targetIds: result.targetIds,
        skipReason: result.outcome === "skipped" ? redactSummary(result.skipReason ?? result.summary ?? "").text : null,
        failureClass: result.failureClass ?? null,
        sdkSubtype: result.sdkSubtype ?? null,
        costUsd: result.costUsd ?? null,
        model: result.model ?? null,
      });
      logLine("INFO", "engine", `終了 outcome=${result.outcome} class=${result.failureClass ?? "-"}`, runId);
    } catch (error) {
      // 確定できなかった run は running のまま残り、次のプロセスの起動時（interruptStaleRuns）に中断として確定する。
      // 例外の本文は SQLite のもの（束縛した値は含まない）。summary などの中身はログに出さない
      logLine(
        "ERROR",
        "engine",
        `結果の確定に失敗（running のまま残る） outcome=${result.outcome}: ${error instanceof Error ? error.message : "不明"}`,
        runId,
      );
    } finally {
      this.ctx.leases.release(prepared.leaseKey, runId);
    }
    await this.copyBestEffort();
  }

  /** 各実行の終了時の写し。失敗しても E-15 に未送として残り、後で再送される。 */
  private async copyBestEffort(): Promise<void> {
    try {
      await this.ctx.copier?.flush();
    } catch (error) {
      logLine("WARN", "engine", `写しの試行に失敗: ${error instanceof Error ? error.name : "不明"}`);
    }
  }
}

/** 起動の時に作る項目の形。text は題と要約（ITEM_TITLE_MAX 文字までに切る） */
type PreparingItem = { kind: CycleItemKind; stage: CycleStage; sourceRef: string; text: string };

/** E-13 そのものの項目の形。項目を作らない種類なら null */
function proposalItemOf(proposal: Proposal): PreparingItem | null {
  const shape = itemShapeOf(proposal.change.kind);
  return shape && { ...shape, sourceRef: proposal.proposal_id, text: proposal.change.description };
}

/** テーマの記事の企画の項目の形（1 つの E-13 に 1 件。配布物の項目とは種類で分かれる） */
const planItemOf = (proposal: Proposal): PreparingItem => ({
  kind: "plan",
  stage: "draft",
  sourceRef: proposal.proposal_id,
  text: `${proposal.proposal_id} の記事の企画: ${proposal.change.explainer!.question}`,
});

/** 支える記事の項目の形（同じ E-13 の配布物の項目とは別に作る） */
function supportItemOf(proposal: Proposal, article: SupportArticle): PreparingItem {
  return {
    kind: "article",
    stage: "draft",
    sourceRef: supportRef(proposal.proposal_id, article.slug),
    text: `${proposal.proposal_id} の支える記事: ${article.question}`,
  };
}

/** 候補の E-13 の全文（proposal_id → 全文）。無い・読めないものは入れない。ログには失敗の分類だけを出す */
async function readProposalTexts(checkout: string, proposals: Proposal[]): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  for (const { proposal_id } of proposals) {
    try {
      const text = await readProposalText(checkout, proposal_id);
      if (text !== null) texts.set(proposal_id, text);
    } catch (error) {
      const failure = (error as NodeJS.ErrnoException).code ?? "不明";
      logLine("WARN", "engine", `${proposal_id} の全文を読めなかった（${failure}）`);
    }
  }
  return texts;
}

/** proposal_id → target.identifier */
const identifiersOf = (proposals: Proposal[]): Map<string, string> => new Map(proposals.map((p) => [p.proposal_id, p.target.identifier]));

/**
 * 起動した実行の要約の後ろに、飛ばした E-13 と理由を足す（画面から、進んでいない E-13 に気づけるように）。
 * 要約は SUMMARY_MAX_LENGTH で後ろが切れるので、長いときはエージェントの要約の側を詰める（切る前に伏せ字にする）。
 * 要約に書かれた `CREATED: <種類>=<値>` は previews.ts の createdOf が空白・句読点までを値として読むので、
 * 理由との間に空白を置き、詰めるときも値の途中で切らない（切ると別の ID として読まれる）
 */
function withSkipped(summary: string | null, reasons: string[]): string {
  const joined = redactSummary(reasons.join("。")).text;
  const note = `（見送った E-13: ${joined.length > SKIPPED_NOTE_MAX ? `${joined.slice(0, SKIPPED_NOTE_MAX - 1)}…` : joined}）`;
  if (!summary) return note;
  const room = SUMMARY_MAX_LENGTH - note.length - 1;
  if (summary.length <= room) return `${summary} ${note}`;
  // CREATED: は要約の末尾にあるので、ここでは長さで切らずに個人情報だけを伏せる（500 文字への切り詰めは下で行う）
  const own = redactPii(summary).text;
  const created = (own.match(CREATED_IN_SUMMARY) ?? []).join(" ");
  const text = own.replace(CREATED_IN_SUMMARY, "").trim();
  const textRoom = room - (created ? created.length + 1 : 0);
  return [text.slice(0, Math.max(0, textRoom)), created, note].filter(Boolean).join(" ");
}

/** 起動の前に公開を確かめる、紹介する記事の slug。確かめが要らない E-13（旧い形を含む）・行が無い E-13 は null */
function introducedSlugToCheck(proposal: Proposal): string | null {
  if (proposal.change.kind !== "email_campaign" || proposal.proposal_id === LEGACY_BUNDLE.proposalId) return null;
  return introducedSlugOf(proposal.change.description);
}

/**
 * 作業場に `campaign-assets/<proposal_id>/manifest.yaml` があるか（distributable-builder の「続きから」の判定）。
 * シンボリックリンクもたどらずに「ある」と数える（拒む側に倒す）。読めない（権限など）ときも「ある」とする
 */
async function hasCampaignManifest(worktree: string, proposalId: string): Promise<boolean> {
  try {
    await lstat(join(worktree, CAMPAIGN_ASSETS_DIR, proposalId, CAMPAIGN_MANIFEST_FILE));
    return true;
  } catch (error) {
    return !(error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR"));
  }
}
