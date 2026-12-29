// 「実行した」の後に、システムが結果を確かめる（spec 5.3 の表の右端の列）。
//   article:  Strapi の公開版の publishedAt が、下書きを取り込んだ後の時刻で入った
//   distributable: article と同じ公開版の確認の後、その版を含む配信（deploy の項目）が確かめ済みで、記事と配布ファイルの URL が 200
//             （改訂の記事の URL は前の版で既に 200 を返す。配信を待つ間は pending として executed のまま）
//   campaign: 記事の URL と配布ファイルの URL が公開サイトで 200、Mautic のメールとキャンペーンがどちらも isPublished
//             （送った記録〈kv の campaign-send:sent:<itemId>〉がある項目なら、その sentCount をメールの送信数で書き直す。送った記録は、
//             campaign-send が公開して送った項目のほか、ここで公開していないが送られたとみなした項目〈already_published と、送信中のしるしの片づけ〉
//             にも campaign-send が書く。記録が無ければ何もしない。
//             反映済みの判定は isPublished だけで、sentCount は待たない。設計書 6.4 の 4）
//   code:     GitHub で PR がマージされた（開いたままなら pending として executed のまま次回に確かめ直す）
//   deploy:   公開サイトの /_build.json の commit が項目と一致し、changes の URL が 200
//             （確かめたら kv の deployed-sha と「確かめた配信のスナップショット」を、この項目のものにする。Ruling 31）
//   manual:   常に ok（人の申告）
// deploy を confirmed にしたら、続けて配信を待っていた distributable を確かめ直し、campaign の送信の判定（runCampaignSend）を走らせる
// （記事が公開サイトに出るのを待っていた項目を進める）。
// 外部の設定が無いときは、その項目だけを確かめられない理由つきで返す（ジョブ全体は止めない）。
import type { EngineContext } from "../context.js";
import type { CycleItem, CycleItemPreview } from "../contract.js";
import { DEPLOYED_SHA_KEY, SNAPSHOT_KEY, itemSnapshotKey } from "../builtin/published-article-check.js";
import { GitHubClient } from "../integrations/github.js";
import { IntegrationError } from "../integrations/http.js";
import { MauticReader } from "../integrations/mautic.js";
import { StrapiClient } from "../integrations/strapi.js";
import type { KvStore } from "../store/kv.js";
import { toIsoJst } from "../time.js";
import { RECENT_CYCLES, includingDeploy, listRecentItems } from "./reflection.js";
import { articleBaseTime, articlePublicUrl, isAtOrAfterBase, siteBase, withoutQuery } from "./urls.js";
// campaign-send.ts とは互いに取り込む。どちらも相手の値を関数の中でだけ使う（モジュールの読み込みのときには使わない）
import { recordSentCount, runCampaignSend } from "./campaign-send.js";

const URL_CHECK_TIMEOUT_MS = 15_000;

/** send は、deploy の確認の直後に campaign の送信の判定を走らせたときの結果（走らせなければ欠ける） */
export type ConfirmResult = { ok: true; send?: Awaited<ReturnType<typeof runCampaignSend>> } | { ok: false; reason: string; pending?: boolean };

export interface ConfirmDeps {
  siteUrl: string | null;
  strapi: StrapiClient | null;
  mautic: MauticReader | null;
  github: GitHubClient | null;
  issueNumber: number | null;
  kv: Pick<KvStore, "get" | "set" | "delete">;
  signal: AbortSignal;
  /** 直近の周の項目（distributable の確かめが、版を含む配信の項目を探す。呼ぶたびに読み直す） */
  recentItems: () => readonly CycleItem[];
  /** URL の HTTP ステータス（届かなければ null）。既定は GET（テストで差し替える） */
  httpStatus?: (url: string, signal: AbortSignal) => Promise<number | null>;
  /** 公開サイトの /_build.json の commit（読めなければ null）。既定は GET（テストで差し替える） */
  buildCommit?: (siteUrl: string, signal: AbortSignal) => Promise<string | null>;
}

/** URL を GET してステータスだけを返す（本文は読まずに捨てる）。キャッシュを避けるため no-store */
export async function defaultHttpStatus(url: string, signal: AbortSignal): Promise<number | null> {
  try {
    const response = await fetch(url, {
      method: "GET",
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(URL_CHECK_TIMEOUT_MS)]),
    });
    await response.body?.cancel().catch(() => undefined);
    return response.status;
  } catch {
    return null;
  }
}

/** 公開サイトのビルドの印（dist/_build.json の commit）。CloudFront のキャッシュを避けるため問い合わせごとにクエリを変える */
export async function defaultBuildCommit(siteUrl: string, signal: AbortSignal): Promise<string | null> {
  try {
    const response = await fetch(`${siteBase(siteUrl)}/_build.json?t=${Date.now()}`, {
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(URL_CHECK_TIMEOUT_MS)]),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    const data: unknown = await response.json();
    const commit = typeof data === "object" && data !== null ? (data as { commit?: unknown }).commit : null;
    return typeof commit === "string" ? commit : null;
  } catch {
    return null;
  }
}

/** 設定から確認に使う連携を組み立てる。設定が無い連携は null（その種類の項目だけが確かめられない） */
export function buildConfirmDeps(ctx: EngineContext, signal: AbortSignal): ConfirmDeps {
  const { config } = ctx;
  return {
    siteUrl: config.siteUrl,
    strapi: config.strapi ? new StrapiClient(config.strapi.baseUrl, config.strapi.readToken, null) : null,
    mautic: config.mautic ? new MauticReader(config.mautic, signal) : null,
    github: config.github ? new GitHubClient(config.github, signal) : null,
    issueNumber: config.github?.issueNumber ?? null,
    kv: ctx.kv,
    signal,
    recentItems: () => listRecentItems(ctx.cycles),
  };
}

function fail(reason: string): ConfirmResult {
  return { ok: false, reason };
}

type HttpStatus = (url: string, signal: AbortSignal) => Promise<number | null>;

/** URL のうち 200 を返さないもの */
async function notOk(urls: string[], status: HttpStatus, signal: AbortSignal): Promise<string[]> {
  const bad: string[] = [];
  for (const url of urls) {
    if ((await status(url, signal)) !== 200) bad.push(url);
  }
  return bad;
}

/** 記事の URL と配布ファイルが公開サイトに出ているか。出ていなければ理由、出ていれば null */
async function siteProblem(
  articleUrl: string,
  assets: readonly { url: string | null }[],
  status: HttpStatus,
  signal: AbortSignal,
): Promise<string | null> {
  const unattached = assets.filter((asset) => asset.url === null);
  if (unattached.length > 0) return `配布ファイルが記事に結ばれていない（${unattached.length} 件）`;
  const bad = await notOk([articleUrl, ...assets.map((asset) => asset.url!)], status, signal);
  if (bad.length > 0) return `公開サイトで 200 を返さない URL がある（${bad.join("・")}）`;
  return null;
}

/**
 * campaign の記事（メールのリンク先からクエリを除いた URL）と配布ファイルが公開サイトに出ているか。
 * 出ていなければ理由、出ていれば null。確認の処理（confirmCampaign）と、送信の判定（campaign-send.ts の 6.2 の 2 番）が共用する
 */
export async function campaignSiteProblem(
  preview: Extract<CycleItemPreview, { kind: "campaign" }>,
  status: HttpStatus,
  signal: AbortSignal,
): Promise<string | null> {
  return siteProblem(withoutQuery(preview.linkUrl), preview.assets, status, signal);
}

/** 記事の公開版が、確認した下書きより後に公開されたか。article と distributable の紹介記事で同じ */
async function confirmPublished(item: CycleItem, documentId: string, deps: ConfirmDeps): Promise<ConfirmResult> {
  if (!deps.strapi) return fail("Strapi の読み取りの設定（CONTROL_STRAPI_URL・CONTROL_STRAPI_READ_TOKEN）が無いため確かめられない");
  const published = await deps.strapi.getArticle(documentId, "published", deps.signal);
  if (!published?.publishedAt) return fail("記事の公開版が無い（まだ公開されていない）");
  // 既に公開済みの記事の書き直しでは、古い公開版の publishedAt が残っている。確認した下書き（項目を作ったときの下書きの updatedAt）
  // 以後の公開だけを数える（Ruling 35。項目の createdAt を基準にすると、集約より前に公開した記事が確かめられない）。
  // Strapi 5 の公開で下書きの updatedAt が進みうるため、基準から許容幅（BASE_TIME_TOLERANCE_MS）を引いて比べる
  if (!isAtOrAfterBase(published.publishedAt, articleBaseTime(item))) {
    return fail("公開版が、下書きを取り込む前の版のまま（書き直した版がまだ公開されていない）");
  }
  return { ok: true };
}

async function confirmArticle(item: CycleItem, deps: ConfirmDeps): Promise<ConfirmResult> {
  if (item.preview.kind !== "article") return fail("項目の中身がまだ無い");
  return confirmPublished(item, item.preview.documentId, deps);
}

/**
 * 配布物の紹介記事。改訂では記事の URL が前の版で既に 200 を返すので、公開版を確かめた後、その版を含む配信を確かめ済みになるまで待つ。
 * 反映の記録は markReflections（reflection.ts）が同じ判定で行う
 */
async function confirmDistributable(item: CycleItem, deps: ConfirmDeps): Promise<ConfirmResult> {
  if (item.preview.kind !== "distributable") return fail("項目の中身がまだ無い");
  const published = await confirmPublished(item, item.preview.documentId, deps);
  if (!published.ok) return published;
  // SITE_URL が無いと、配信も URL も確かめられない（配信を待つ形にすると、いつまでも理由が分からない）
  if (!deps.siteUrl) return fail("SITE_URL が無いため確かめられない");
  if (!includingDeploy(item, deps.recentItems(), deps)) {
    return { ok: false, reason: "公開は確かめた。この版を含む配信（deploy の項目）を待っている", pending: true };
  }
  const url = articlePublicUrl(deps.siteUrl, item.preview.slug);
  const problem = await siteProblem(url, item.preview.assets, deps.httpStatus ?? defaultHttpStatus, deps.signal);
  if (!problem) return { ok: true };
  // 時間切れ・停止で打ち切った後の URL の失敗は、公開サイトの失敗とみなさない
  if (deps.signal.aborted) return { ok: false, reason: "確かめを途中で打ち切った（次の確認で確かめ直す）", pending: true };
  return fail(problem);
}

async function confirmCampaign(item: CycleItem, deps: ConfirmDeps): Promise<ConfirmResult> {
  if (item.preview.kind !== "campaign") return fail("項目の中身がまだ無い");
  const preview = item.preview;
  if (!deps.mautic) return fail("Mautic の読み取りの設定（CONTROL_MAUTIC_*）が無いため確かめられない");
  const problem = await campaignSiteProblem(preview, deps.httpStatus ?? defaultHttpStatus, deps.signal);
  if (problem) return fail(problem);
  const [email, campaign] = [await deps.mautic.getEmail(preview.emailId), await deps.mautic.getCampaign(preview.campaignId)];
  if (!email) return fail(`Mautic にメール（id ${preview.emailId}）が無い`);
  if (!campaign) return fail(`Mautic にキャンペーン（id ${preview.campaignId}）が無い`);
  const unpublished = [email.isPublished ? null : "メール", campaign.isPublished ? null : "キャンペーン"].filter((x) => x !== null);
  if (unpublished.length > 0) return fail(`Mautic で ${unpublished.join("と")} がまだ公開されていない（送信は監視アプリの campaign-send がメール、キャンペーンの順に公開して始める。Mautic で手で公開しない）`);
  recordSentCount(deps.kv, item.itemId, email.sentCount ?? null);
  return { ok: true };
}

async function confirmCode(item: CycleItem, deps: ConfirmDeps): Promise<ConfirmResult> {
  if (item.preview.kind !== "code") return fail("項目の中身がまだ無い");
  if (!deps.github || deps.issueNumber === null) return fail("GitHub の設定（GITHUB_TOKEN・I13_ISSUE_NUMBER など）が無いため確かめられない");
  const branch = `${deps.issueNumber}-feature-${item.preview.proposalId}`;
  const number = await deps.github.findPullRequest(branch);
  if (number === null) return fail(`ブランチ ${branch} の PR が見つからない`);
  const pull = await deps.github.getPullRequest(number);
  if (!pull) return fail(`PR #${number} が見つからない`);
  if (pull.merged) return { ok: true };
  if (pull.state === "closed") return fail(`PR #${number} がマージされずに閉じられた`);
  return { ok: false, reason: `PR #${number} はまだマージされていない（次の確認で確かめ直す）`, pending: true };
}

async function confirmDeploy(item: CycleItem, deps: ConfirmDeps): Promise<ConfirmResult> {
  if (item.preview.kind !== "deploy") return fail("項目の中身がまだ無い");
  const preview = item.preview;
  if (preview.blocked) return fail(`配信できない項目（${preview.blocked}）`);
  if (!deps.siteUrl) return fail("SITE_URL が無いため確かめられない");
  const commit = await (deps.buildCommit ?? defaultBuildCommit)(deps.siteUrl, deps.signal);
  if (commit === null) return fail("公開サイトの /_build.json を読めなかった");
  if (commit !== preview.commitSha) {
    return fail(`公開サイトの /_build.json のコミット（${commit.slice(0, 7)}）が項目のコミット（${preview.commitSha.slice(0, 7)}）と違う`);
  }
  const bad = await notOk(preview.changes, deps.httpStatus ?? defaultHttpStatus, deps.signal);
  if (bad.length > 0) return fail(`公開サイトで 200 を返さない記事の URL がある（${bad.join("・")}）`);
  // 配信を確かめたコミットと記事の一覧を残す（published-article-check が次に差分を作る基準。Ruling 31）。
  // 項目のスナップショットが無い（この仕組みの前に作った項目）ときは、記事の一覧の基準は変えない
  // 項目のスナップショットは消さない（後の配信を確かめた後でも、この配信がどの版を含んだかを includingDeploy が読む。
  // 消すと、後から「実行した」を押した distributable が配信待ちのまま残る）。古い周の分は pruneOldDeploySnapshots が消す
  deps.kv.set(DEPLOYED_SHA_KEY, preview.commitSha);
  const snapshot = deps.kv.get(itemSnapshotKey(item.sourceRef));
  if (snapshot !== null) deps.kv.set(SNAPSHOT_KEY, snapshot);
  return { ok: true };
}

/** 項目を確かめる。外部の失敗は理由つきの ok: false にする（例外にしない） */
export async function confirmItem(item: CycleItem, deps: ConfirmDeps): Promise<ConfirmResult> {
  try {
    switch (item.kind) {
      case "article":
        return await confirmArticle(item, deps);
      case "campaign":
        return await confirmCampaign(item, deps);
      case "distributable":
        return await confirmDistributable(item, deps);
      case "code":
        return await confirmCode(item, deps);
      case "deploy":
        return await confirmDeploy(item, deps);
      case "manual":
        return { ok: true };
      case "plan":
        return fail("企画は Strapi の plan_state の承認で進む（実行の確認は無い）");
      case "proposal":
        return fail("改修案は GitHub の PR の承認とマージで進む（実行の確認は無い）");
    }
  } catch (error) {
    if (error instanceof IntegrationError) return { ok: false, reason: `確かめる途中で外部の呼び出しに失敗した（${error.failureClass}。次の確認で確かめ直す）`, pending: true };
    throw error;
  }
}

/**
 * 配信の確認の直後のきっかけ。前提（ready）・送信と読み取りの資格情報・セグメントの ID・SITE_URL がそろっているときだけ送信の判定を走らせる。
 * E-15 の実行記録は作らない（呼んだ側の処理の中で起きる。送った記録は kv に残る）。失敗はログに出すだけで、配信の確認の結果は変えない
 */
async function sendAfterDeploy(ctx: EngineContext, signal: AbortSignal): Promise<Awaited<ReturnType<typeof runCampaignSend>> | undefined> {
  const { campaignSend, mauticPublish, mautic, siteUrl } = ctx.config;
  if (!campaignSend.ready || !mauticPublish || campaignSend.segmentId === null || !mautic || !siteUrl) return undefined;
  try {
    return await runCampaignSend(ctx, signal);
  } catch (error) {
    console.error(`[confirm] 配信の確認の後の campaign-send が失敗した（${error instanceof Error ? error.name : "不明"}）`);
    return undefined;
  }
}

/**
 * 配信の確認の直後に、配信を待っていた distributable を確かめ直す（反映の記録は markReflections が行う）。
 * 失敗はログに出すだけで、配信の確認の結果と送信の判定は変えない（項目は executed のまま、次の cycle-collect が確かめ直す）
 */
async function confirmWaitingDistributables(ctx: EngineContext, deps: ConfirmDeps): Promise<void> {
  for (const item of ctx.cycles.listItemsByKind("distributable", ["executed"])) {
    if (deps.signal.aborted) return;
    try {
      await confirmExecutedItem(ctx, item, deps);
    } catch (error) {
      console.error(`[confirm] 配信の確認の後の配布物の確かめが失敗した（${error instanceof Error ? error.name : "不明"}）`);
    }
  }
}

/**
 * 古い周の確かめ済みの配信の、項目ごとのスナップショットを消す（残し続けると kv が配信のたびに増える）。
 * includingDeploy が見るのは直近 RECENT_CYCLES 周の配信だけで、周は古くなる一方なので、それより前の分はもう読まれない
 * （確かめていない配信の分は、これから確かめるときに読むので残す）。失敗はログに出すだけで、配信の確認の結果は変えない
 */
function pruneOldDeploySnapshots(ctx: EngineContext, kv: ConfirmDeps["kv"]): void {
  try {
    const recent = new Set(ctx.cycles.listCycles(RECENT_CYCLES).map((cycle) => cycle.cycleId));
    for (const item of ctx.cycles.listItemsByKind("deploy", ["confirmed"])) {
      if (!recent.has(item.cycleId)) kv.delete(itemSnapshotKey(item.sourceRef));
    }
  } catch (error) {
    console.error(`[confirm] 古い配信の記事の一覧の掃除に失敗した（${error instanceof Error ? error.name : "不明"}）`);
  }
}

/**
 * executed の項目を確かめて、状態を進める（cycle-collect と画面の「実行した」が使う）。
 *   ok → confirmed（campaign はこの時点で反映済み）／ ok: false → failed_check（pending なら executed のまま理由だけ更新）
 * executed でない項目には何もしない。結果を返す。
 * sendSignal は deploy の確認の直後の送信を中断する signal（既定は確認と同じ deps.signal）。確認の時間切れが短い呼び出し側は、
 * 公開の途中で打ち切らないように別に渡す（service.ts の confirmInBackground）
 */
export async function confirmExecutedItem(
  ctx: EngineContext,
  item: CycleItem,
  deps: ConfirmDeps,
  sendSignal: AbortSignal = deps.signal,
): Promise<ConfirmResult | null> {
  if (item.state !== "executed") return null;
  const result = await confirmItem(item, deps);
  if (result.ok) {
    if (ctx.cycles.transition(item.itemId, ["executed"], "confirmed", "確かめた")) {
      if (item.kind === "campaign") ctx.cycles.setReflected(item.itemId, toIsoJst());
      if (item.kind === "deploy") {
        await confirmWaitingDistributables(ctx, deps);
        pruneOldDeploySnapshots(ctx, deps.kv);
        const send = await sendAfterDeploy(ctx, sendSignal);
        if (send) return { ok: true, send };
      }
    }
  } else if (result.pending) {
    ctx.cycles.transition(item.itemId, ["executed"], "executed", result.reason);
  } else {
    ctx.cycles.transition(item.itemId, ["executed"], "failed_check", result.reason);
  }
  return result;
}
