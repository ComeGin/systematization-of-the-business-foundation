// campaign-send: OK 済み（approved）の campaign の項目を、条件がそろったときだけ Mautic で公開する（設計書 6.2〜6.4）。
// - 人の OK は送信の予約。条件（6.2 の表の 1〜9。0 番の前提はジョブ〈builtin/campaign-send.ts〉が見る）を確かめ、
//   すべてそろったときだけ、メール → キャンペーンの順に公開する（キャンペーンを公開した時点で送信が始まる）。
// - 待ち（wait）は 1・2・3・7・8。項目は approved のまま、理由に「そろっていない条件」を書く。
//   失敗（fail）は 5・6・9（時間が経っても直らない）。項目を failed_check にする。
//   4 番: キャンペーンが公開済みなら送らずに確認へ回す（already_published）。メールだけが公開済みならメールの公開を飛ばす（6.4 の最後の段落）。
// - 判定は安い順に: 1（時刻）が欠けたら Mautic と公開サイトに触れない（夜間は Mautic が止まっている。起動の始めのしるしの片づけも同じ）。
//   読めた範囲で 5・6・9 のどれかが欠ければ、待ちの条件があっても失敗を先に返す（直らない問題を早く画面に出す）。
// - 2 通目を送らない守り: 公開の直前に、await を挟まない同期の範囲で時刻（1 番）・最後に送った時刻（8 番）・送信中のしるし
//   （inflightKey）を読み直し、しるしを書く。キャンペーンの公開に失敗した・結果が分からないときは、その起動ではほかの項目へ進まない
//   （メールの公開の失敗では止めない）。持ち主の項目が approved でなくなったしるし（持ち主が 5・6・9 番の失敗に落ちたときを含む。
//   失敗の判定では外さない）は、起動の始めに片づける（settleOrphanInflight。しるしが CLAIM_TTL_MS より古く、同じプロセスで公開中でないときだけ）。
// - 送信の資格情報（MauticPublisher）はこのファイルからだけ使う。確認の処理（confirm.ts）は参照専用の資格情報のまま。
// - 要約・項目の理由・ログには件数とセグメントの名前（email-optin）だけを書く（メールアドレス・氏名を書かない）。
// - confirm.ts とは互いに取り込む。どちらも相手の値を関数の中でだけ使う（モジュールの読み込みのときには使わない）。
import type { EngineContext } from "../context.js";
import type { CycleItem, CycleItemPreview } from "../contract.js";
import { IntegrationError } from "../integrations/http.js";
import { campaignStateOf } from "../integrations/mautic.js";
import { MauticPublisher } from "../integrations/mautic-publish.js";
import type { KvStore } from "../store/kv.js";
import { toIsoJst } from "../time.js";
import { buildConfirmDeps, campaignSiteProblem, confirmExecutedItem, defaultHttpStatus } from "./confirm.js";
import { isLegacyCampaign } from "./distributable.js";
import { type CampaignSnapshot, FINGERPRINT_CHANGED, campaignFingerprint, snapshotFrom } from "./fingerprint.js";
import { deployConfirmedUrls, withoutQuery } from "./urls.js";

type CampaignPreview = Extract<CycleItemPreview, { kind: "campaign" }>;

/** 送信先のセグメントの alias（設計書 7.2。backend/mautic-system/dev/setup/index.mjs の SEGMENT_EMAIL_OPTIN） */
export const SEGMENT_ALIAS = "email-optin";
/** 同じセグメントに送る間隔（6.2 の 8 番） */
const SEND_INTERVAL_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
/** 項目を取ったしるし（理由）。別の起動はこの理由で CLAIM_TTL_MS 以内の項目を飛ばす */
const CLAIM_REASON = "送信を確かめている";
/** 公開の直前に取り直したしるし */
const SENDING_REASON = "送信している";
/**
 * 取りの有効期間。途中で止まった起動の取りは、これを過ぎたら次の起動が取り直す。
 * 送信中のしるしも、書いてからこれを過ぎるまでは片づけない（公開の応答を待っている途中かもしれない）。
 * 最悪の公開の時間の見積もり（integrations/mautic-publish.ts の TIMEOUT_MS と http.ts の再試行）: 1 回 15 秒・再試行の総予算 30 秒＋最後の 1 回、
 * トークンの取り直し 1 回を含めて request 1 回は約 2 分。しるしの at からメールとキャンペーンの公開（例外の後の読み直しを含む）が
 * 両方終わるまで約 8 分で、余裕は約 2 分。時間切れ・再試行・予算を延ばすときは、この値を見直す。
 * 画面の「実行した」の後の送信（service.ts）は、この値を signal の上限にする
 */
export const CLAIM_TTL_MS = 10 * 60 * 1000;
/**
 * このプロセスで公開の途中の項目（しるしを書いてから、メール・キャンペーンの公開の結果が出るまで）。
 * 起動の始めの片づけは、ここにある項目のしるしを消さない（CLAIM_TTL_MS と両方で守る）
 */
const publishingItems = new Set<string>();

/**
 * 6.2 の 6 番で、セグメントのフィルターに必ず入っていること（backend/mautic-system/dev/setup/index.mjs の SEGMENT_EMAIL_OPTIN と同じ）。
 * Mautic は真偽を 1・0 の数で返す。文字列の "1"・"true" と "0"・"false" も同じ値とみなす。欄の名前は厳密に比べる
 */
const REQUIRED_FILTERS: readonly { field: string; label: string; accepts: readonly string[] }[] = [
  { field: "email_optin", label: "email_optin = 1", accepts: ["1", "true"] },
  { field: "dnc_unsubscribed", label: "dnc_unsubscribed = 0", accepts: ["0", "false"] },
  { field: "dnc_bounced", label: "dnc_bounced = 0", accepts: ["0", "false"] },
  { field: "dnc_manual_email", label: "dnc_manual_email = 0", accepts: ["0", "false"] },
];

/**
 * そろっていない（待ちの）条件。no は設計書 6.2 の表の番号。
 * inflightOwner は、送信中のしるしによる 8 番の待ちのときだけ、しるしの持ち主の項目 ID（SUMMARY で 14 日の待ちと分けて出す）
 */
export type Blocker = { no: 1 | 2 | 3 | 4 | 7 | 8; text: string; inflightOwner?: string };

export type SendOutcome = {
  itemId: string;
  proposalId: string | null;
  result: "sent" | "waiting" | "failed" | "already_published";
  blockers: Blocker[];
  reason: string | null;
  segmentCount: number | null;
};

export type SendVerdict =
  | { kind: "send"; snapshot: CampaignSnapshot; count: number; emailPublished: boolean }
  | { kind: "wait"; blockers: Blocker[] }
  | { kind: "fail"; reason: string }
  | { kind: "already_published" };

export interface SendDeps {
  now: Date;
  /** JST の時（from 以上 to 未満） */
  hours: { from: number; to: number };
  /** 送信先の email-optin のセグメントの ID（CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID） */
  segmentId: number;
  publisher: Pick<MauticPublisher, "getRaw" | "segmentCount" | "publish">;
  /** URL の HTTP ステータス（届かなければ null） */
  httpStatus: (url: string, signal: AbortSignal) => Promise<number | null>;
  siteUrl: string;
  /** そのセグメントに campaign-send が最後に送った時刻（無ければ null） */
  lastSentAt: (segmentAlias: string) => string | null;
  /** 確かめ済み（confirmed）の deploy の項目に含まれる記事の URL（urls.ts の deployConfirmedUrls。旧い形の 2 番の条件） */
  deployedUrls: ReadonlySet<string>;
  signal: AbortSignal;
}

/** kv: そのセグメントに最後に送った時刻（ISO 8601 +09:00） */
export const lastSentKey = (segmentAlias: string): string => `campaign-send:last:${segmentAlias}`;
/** kv: 項目ごとの送った記録（JSON の SentRecord） */
export const sentRecordKey = (itemId: string): string => `campaign-send:sent:${itemId}`;
/**
 * kv: 送信中のしるし（JSON の { itemId, campaignId, at }）。公開の直前に書き、次の 3 つのときに外す:
 * 送れた・既に公開済みだった（どちらも last を書いた）、メールの公開に失敗した（キャンペーンの公開を試していないので未公開が確か）、
 * キャンペーンが未公開と確定した
 * （確定は、しるしの at から CLAIM_TTL_MS を過ぎた後の片づけでの読み取りだけ。キャンペーンの公開の例外の直後の読み直しの「未公開」も、
 * 持ち主の項目の次の判定で 5・6・9 番の失敗に落ちたときの「未公開」も、Mautic〈PHP〉の遅れた反映がありうるので確定とみなさない〈R18〉）。
 * 結果が分からないまま残ったしるしは期限で切れない（送りすぎを防ぐ側）。別の項目のしるしがある間、ほかの項目は送らない（8 番の待ち）。
 * 持ち主の項目が approved でなくなった（差し戻し・失敗。campaign の項目は「実行した」を受け付けない〈service.ts〉）しるしは、書いてから CLAIM_TTL_MS を過ぎた後の起動の始めに
 * Mautic のキャンペーンを読んで片づける（settleOrphanInflight）。読めない間と、campaignId の無い古い形のしるしは残る。
 * 人が解くとき: しるしの項目のキャンペーンを Mautic の管理画面で確かめる。公開済み（送られた）なら、先に kv の campaign-send:last:email-optin に
 * 公開した時刻（ISO 8601 +09:00）を書いてから、このキーを kv から消す。公開されていない（送られていない）なら、このキーを消すだけでよい
 */
export const inflightKey = (segmentAlias: string): string => `campaign-send:inflight:${segmentAlias}`;

/** 送った記録（kv の campaign-send:sent:<itemId>）。sentCount は確認の処理（confirm.ts）が Mautic のメールの送信数で埋める */
export interface SentRecord {
  sentAt: string;
  emailId: number;
  campaignId: number;
  segment: string;
  segmentCount: number;
  sentCount: number | null;
}

/** 送った記録の sentCount を書き直す（記録が無い・壊れていれば何もしない）。confirm.ts の campaign の確認が呼ぶ */
export function recordSentCount(kv: Pick<KvStore, "get" | "set">, itemId: string, sentCount: number | null): void {
  const raw = kv.get(sentRecordKey(itemId));
  if (raw === null) return;
  let record: unknown;
  try {
    record = JSON.parse(raw);
  } catch {
    return;
  }
  if (typeof record !== "object" || record === null || Array.isArray(record)) return;
  kv.set(sentRecordKey(itemId), JSON.stringify({ ...record, sentCount }));
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Mautic の一覧の値（配列か、ID をキーにしたオブジェクト）の行。どちらでもなければ null */
function rowsOf(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (isRecord(value)) return Object.values(value);
  return null;
}

/** 数（数の文字列も許す）。読めなければ undefined */
function num(value: unknown): number | undefined {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

/** 計算機のタイムゾーンによらない JST の時（0〜23） */
function jstHour(now: Date): number {
  return new Date(now.getTime() + JST_OFFSET_MS).getUTCHours();
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** 1 番: JST の時が from 以上 to 未満でなければ待ちの文 */
function hoursBlocker(now: Date, hours: SendDeps["hours"]): Blocker | null {
  const hour = jstHour(now);
  if (hour >= hours.from && hour < hours.to) return null;
  return { no: 1, text: `送信の時間帯（JST ${pad2(hours.from)}:00〜${pad2(hours.to)}:00）の外` };
}

/** 8 番: 最後に送った時刻から 14 日以内なら待ちの文。記録が読めなければ送りすぎとみなす */
function intervalBlocker(last: string | null, now: Date): Blocker | null {
  if (last === null) return null;
  const at = Date.parse(last);
  if (!Number.isFinite(at)) return { no: 8, text: `同じセグメント（${SEGMENT_ALIAS}）に最後に送った記録の時刻が読めない` };
  if (now.getTime() - at >= SEND_INTERVAL_DAYS * DAY_MS) return null;
  return { no: 8, text: `同じセグメント（${SEGMENT_ALIAS}）に ${SEND_INTERVAL_DAYS} 日以内に送った（${last}）` };
}

/** 6 番: キャンペーンの lists が [segmentId] にちょうど等しいか（読めない行があれば等しくない） */
function listsAreOnly(rawCampaign: Record<string, unknown>, segmentId: number): boolean {
  const rows = rowsOf(rawCampaign.lists);
  if (rows === null || rows.length !== 1) return false;
  const row = rows[0];
  return num(isRecord(row) ? row.id : row) === segmentId;
}

/**
 * 6 番: セグメントが email-optin の定義どおりか。違えば理由、合っていれば null。
 * alias・公開・全体向け・フィルター（REQUIRED_FILTERS が演算子 = で入っていて、つなぎがすべて and）を見る。
 * 定義に無いフィルターが and で足されているのは、送信先が狭まるだけなので許す
 */
function segmentProblem(raw: Record<string, unknown>): string | null {
  const where = `送信先のセグメント（id ${String(raw.id)}）`;
  if (raw.alias !== SEGMENT_ALIAS) return `${where}の alias が ${SEGMENT_ALIAS} でない`;
  if (raw.isPublished !== true) return `${where}が未公開（公開されていないと Mautic がセグメントの中身を更新しない）`;
  if (raw.isGlobal !== true) return `${where}が全体向け（isGlobal）でない`;
  const rows = rowsOf(raw.filters);
  if (rows === null) return `${where}のフィルターを読めない`;
  const filters = rows.map((row) => {
    if (!isRecord(row)) return null;
    const properties = isRecord(row.properties) ? row.properties : {};
    const value = "filter" in properties ? properties.filter : row.filter;
    return { glue: row.glue, field: row.field, operator: row.operator, value: typeof value === "object" ? null : String(value) };
  });
  if (filters.some((filter) => filter === null)) return `${where}のフィルターを読めない`;
  // つなぎに or があると、配信停止の除外が効かない組み合わせを作れる
  if (filters.some((filter) => filter!.glue !== "and")) return `${where}のフィルターのつなぎ（glue）に and でないものがある`;
  const missing = REQUIRED_FILTERS.filter(
    (required) =>
      !filters.some(
        (filter) => filter!.field === required.field && filter!.operator === "=" && filter!.value !== null && required.accepts.includes(filter!.value),
      ),
  );
  if (missing.length > 0) return `${where}のフィルターに ${missing.map((m) => m.label).join("・")} が無い`;
  return null;
}

/** Mautic の読み取りの失敗（3 番）。外部の失敗以外の例外はそのまま投げる */
function unreachable(error: unknown): Blocker {
  if (error instanceof IntegrationError) return { no: 3, text: `Mautic に届かない（${error.failureClass}）` };
  throw error;
}

const byNo = (a: Blocker, b: Blocker) => a.no - b.no;
const wait = (blockers: Blocker[]): SendVerdict => ({ kind: "wait", blockers: [...blockers].sort(byNo) });
const fail = (reason: string): SendVerdict => ({ kind: "fail", reason });

/**
 * 項目を送ってよいかを判定する（設計書 6.2。公開はしない）。
 * 1・8 → 2 → 3（メールとキャンペーンの読み取り）→ 4 → 5 → 6（lists）→ 3（セグメントの読み取り）→ 6（セグメント）→ 9 → 7（件数）の順に確かめる
 */
export async function evaluateSend(item: CycleItem, deps: SendDeps): Promise<SendVerdict> {
  const preview = item.preview;
  if (preview.kind !== "campaign") return fail("項目の中身が campaign でない");
  const blockers: Blocker[] = [];

  // 1. 送信の時間帯（JST）。欠ければ外に触れずに返す（夜間は Mautic が止まっている）
  const outside = hoursBlocker(deps.now, deps.hours);
  if (outside) blockers.push(outside);
  // 8. 送りすぎていない（kv の最後に送った時刻。外に触れない）
  const interval = intervalBlocker(deps.lastSentAt(SEGMENT_ALIAS), deps.now);
  if (interval) blockers.push(interval);
  if (blockers.some((blocker) => blocker.no === 1)) return wait(blockers);

  // 2. 旧い形: 記事が確かめ済みの配信に含まれ、記事と配布ファイルが公開サイトで 200。
  //    公開済みの記事を紹介する形（introduces）: 記事の URL が公開サイトで 200 だけ（この項目のための配信は無い）
  const articleUrl = withoutQuery(preview.linkUrl);
  if (!isLegacyCampaign(preview)) {
    if ((await deps.httpStatus(articleUrl, deps.signal)) !== 200) {
      blockers.push({ no: 2, text: `紹介する記事（${articleUrl}）が公開サイトで 200 を返さない` });
    }
  } else if (!deps.deployedUrls.has(articleUrl)) {
    blockers.push({ no: 2, text: `記事（${articleUrl}）を含む配信がまだ確かめられていない` });
  } else {
    const problem = await campaignSiteProblem(preview, deps.httpStatus, deps.signal);
    if (problem) blockers.push({ no: 2, text: problem });
  }

  // 3. Mautic に届き、メールとキャンペーンが読める
  let rawEmail: Record<string, unknown> | null;
  let rawCampaign: Record<string, unknown> | null;
  try {
    rawEmail = await deps.publisher.getRaw("emails", preview.emailId);
    rawCampaign = await deps.publisher.getRaw("campaigns", preview.campaignId);
  } catch (error) {
    return wait([...blockers, unreachable(error)]);
  }
  // 無いものは時間が経っても現れない（消された）ので失敗にする
  if (!rawEmail) return fail(`Mautic にメール（id ${preview.emailId}）が無い`);
  if (!rawCampaign) return fail(`Mautic にキャンペーン（id ${preview.campaignId}）が無い`);

  // 4. キャンペーンが公開済みなら送らない（確認へ回す）。メールだけが公開済みなら、メールの公開を飛ばして送る（6.4）
  if (rawCampaign.isPublished === true) return { kind: "already_published" };
  const emailPublished = rawEmail.isPublished === true;

  // 5. キャンペーンが送るのは作ったメールだけ（previews.ts の I4 と同じ検査）
  const sends = campaignStateOf(rawCampaign).emailSendIds ?? [];
  if (sends.length === 0) return fail(`キャンペーン（id ${preview.campaignId}）にメールを送るイベント（email.send）が無い`);
  if (sends.some((id) => id !== preview.emailId)) {
    return fail(`キャンペーン（id ${preview.campaignId}）が、作ったメール（id ${preview.emailId}）以外のメールを送る`);
  }

  // 6. 送信先が email-optin の 1 つだけで、セグメントが定義どおり
  if (!listsAreOnly(rawCampaign, deps.segmentId)) {
    return fail(`キャンペーン（id ${preview.campaignId}）の送信先が ${SEGMENT_ALIAS}（id ${deps.segmentId}）の 1 つだけでない`);
  }
  let rawSegment: Record<string, unknown> | null;
  try {
    rawSegment = await deps.publisher.getRaw("segments", deps.segmentId);
  } catch (error) {
    return wait([...blockers, unreachable(error)]);
  }
  if (!rawSegment) return fail(`送信先のセグメント（id ${deps.segmentId}）が Mautic に無い`);
  const problem = segmentProblem(rawSegment);
  if (problem) return fail(problem);

  // 9. OK のときから変わっていない（指紋）。指紋を作れない形（A/B・翻訳・配信の設定のページ・応答の形の違い）になったのも変わったとみなす
  if (!preview.fingerprint) return fail(`${FINGERPRINT_CHANGED}（項目に OK のときの指紋が無い）`);
  const snapshot = snapshotFrom(rawEmail, rawCampaign, rawSegment);
  if (!snapshot) {
    return fail(`${FINGERPRINT_CHANGED}（指紋を作れない形になった: A/B・翻訳のメール、配信の設定のページ、応答の形の違いのどれか）`);
  }
  if (campaignFingerprint(snapshot) !== preview.fingerprint) return fail(FINGERPRINT_CHANGED);

  // 7. 送信先が 1 件以上（件数だけを読む）
  let count: number;
  try {
    count = await deps.publisher.segmentCount(deps.segmentId);
  } catch (error) {
    return wait([...blockers, unreachable(error)]);
  }
  if (count < 1) blockers.push({ no: 7, text: `送信先のセグメント ${SEGMENT_ALIAS} が 0 件` });

  if (blockers.length > 0) return wait(blockers);
  return { kind: "send", snapshot, count, emailPublished };
}

/** 公開の結果。unknown は、例外の後の読み直しも失敗して、公開されたかどうか分からないこと */
type PublishResult = "published" | "not_published" | "unknown";

/**
 * 公開する。例外（外部の失敗）のときは読み直し、公開済み（isPublished が true）なら published とみなす
 * （PATCH は Mautic で効いたのに応答が失われた場合）。読み直しで未公開なら not_published、読み直しも失敗したら unknown。
 * キャンペーンの not_published は遅れて反映されうるので、呼び出し側は unknown と同じに扱う（しるしを残す）
 */
async function publishStep(publisher: SendDeps["publisher"], resource: "emails" | "campaigns", id: number): Promise<PublishResult> {
  try {
    await publisher.publish(resource, id);
    return "published";
  } catch (error) {
    if (!(error instanceof IntegrationError)) throw error;
    try {
      return (await publisher.getRaw(resource, id))?.isPublished === true ? "published" : "not_published";
    } catch (reread) {
      if (reread instanceof IntegrationError) return "unknown";
      throw reread;
    }
  }
}

/** 別の起動が確かめている途中（取りが CLAIM_TTL_MS 以内）か */
function claimedByOther(item: CycleItem, now: Date): boolean {
  if (item.stateReason !== CLAIM_REASON && item.stateReason !== SENDING_REASON) return false;
  const at = Date.parse(item.updatedAt);
  return Number.isFinite(at) && now.getTime() - at < CLAIM_TTL_MS;
}

/** 送信中のしるし。raw は kv の値そのもの（片づけるときに、読んだ後で書き替わっていないかを比べる） */
type InflightMark = { raw: string; itemId: string; campaignId: number | null; at: string | null };

/** 送信中のしるし（kv の campaign-send:inflight:<segmentAlias>）。無ければ null。読めない・古い形（campaignId が無い）なら itemId は読めた値か "（読めない）"・campaignId は null */
function readInflight(kv: Pick<KvStore, "get">): InflightMark | null {
  const raw = kv.get(inflightKey(SEGMENT_ALIAS));
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (isRecord(value) && typeof value.itemId === "string") {
      const campaignId = num(value.campaignId);
      return {
        raw,
        itemId: value.itemId,
        campaignId: campaignId !== undefined && Number.isInteger(campaignId) && campaignId > 0 ? campaignId : null,
        at: typeof value.at === "string" ? value.at : null,
      };
    }
  } catch {
    // 読めないしるしは、別の項目のしるしとみなす（送りすぎを防ぐ側）
  }
  return { raw, itemId: "（読めない）", campaignId: null, at: null };
}

/** 送信中のしるしの持ち主の項目 ID。しるしが無ければ null */
function inflightOwner(kv: Pick<KvStore, "get">): string | null {
  return readInflight(kv)?.itemId ?? null;
}

/** 最後に送った時刻を at にする（今の値が at より新しければ変えない） */
function recordLastAt(kv: Pick<KvStore, "get" | "set">, at: Date): void {
  const last = kv.get(lastSentKey(SEGMENT_ALIAS));
  if (last === null || !(Date.parse(last) >= at.getTime())) kv.set(lastSentKey(SEGMENT_ALIAS), toIsoJst(at));
}

/**
 * ここでは公開していないが送られたとみなす項目（already_published と、しるしの片づけ）の送った記録を、気づいた時刻 at で書く
 * （無いと、観測の SENT: の行〈sent-lines.ts〉が出ない）。sentAt は気づいた時刻で、実際の送信より遅いことがある。
 * segmentCount は OK のときの件数。記録が既にあれば上書きしない。項目が無い・項目のキャンペーンが campaignId と違う
 * （emailId が分からない）ときは書かない
 */
function recordNoticedSend(kv: Pick<KvStore, "get" | "set">, item: CycleItem | null, campaignId: number, at: Date): void {
  if (!item || item.preview.kind !== "campaign" || item.preview.campaignId !== campaignId) return;
  if (kv.get(sentRecordKey(item.itemId)) !== null) return;
  const record: SentRecord = {
    sentAt: toIsoJst(at),
    emailId: item.preview.emailId,
    campaignId,
    segment: SEGMENT_ALIAS,
    segmentCount: item.preview.segmentCount,
    sentCount: null,
  };
  kv.set(sentRecordKey(item.itemId), JSON.stringify(record));
}

/**
 * 持ち主の項目が approved でなくなった送信中のしるしを片づける（起動の始め。項目のループの前で、同期の範囲の外）。
 * approved でない項目（無い・rejected・executed・confirmed・failed_check）を新たに公開し始める起動は無い（取るのは approved だけ）。
 * ただし人の差し戻しは、公開の応答を待っている途中（SENDING_REASON）の項目もそのまま遷移させるので、
 * approved を出た後も、出る前に始めた公開が続いていることがある。その公開は CLAIM_TTL_MS 以内に終わる（fetch の時間切れ）
 * とみなし、しるしが CLAIM_TTL_MS より新しい間は片づけない。同じプロセスの公開中の項目（publishingItems）も除く（両方で守る）。
 * 時間帯（1 番）の外では Mautic に触れない（片づけない）。
 * - 公開済み（送られた）→ last を（今の値より新しいときだけ）気づいた時刻で書き、送った記録を書いて（recordNoticedSend）、しるしを外す
 * - 未公開と確定 → しるしを外す
 * - キャンペーンが Mautic に無い（消された）→ 送られたかどうか分からないが、待ち続けても直らないので、公開済みと同じに扱う（送りすぎを防ぐ側）
 * - 読めない → 残す。campaignId の無い古い形・読めないしるしも残す（人が解く。inflightKey のコメント）
 * 外すのは、読んだ後もしるしが同じ値のときだけ（ほかの起動が片づけた後に書いた、新しいしるしを消さない）
 */
async function settleOrphanInflight(
  ctx: EngineContext,
  publisher: SendDeps["publisher"],
  clock: () => Date,
  hours: SendDeps["hours"],
): Promise<void> {
  const mark = readInflight(ctx.kv);
  if (!mark || mark.campaignId === null) return;
  if (publishingItems.has(mark.itemId)) return;
  if (ctx.cycles.getItem(mark.itemId)?.state === "approved") return;
  // 時刻は片づける候補があるときだけ読む（しるしが無い起動では、時刻を読む回数を変えない）
  const now = clock();
  if (hoursBlocker(now, hours)) return;
  // at が読めないしるしは新しいものとみなす（片づけない）
  const at = mark.at === null ? Number.NaN : Date.parse(mark.at);
  if (!(now.getTime() - at >= CLAIM_TTL_MS)) return;
  let campaign: Record<string, unknown> | null;
  try {
    campaign = await publisher.getRaw("campaigns", mark.campaignId);
  } catch (error) {
    if (error instanceof IntegrationError) return;
    throw error;
  }
  if (ctx.kv.get(inflightKey(SEGMENT_ALIAS)) !== mark.raw) return;
  if (campaign === null || campaign.isPublished === true) {
    recordLastAt(ctx.kv, now);
    recordNoticedSend(ctx.kv, ctx.cycles.getItem(mark.itemId), mark.campaignId, now);
  }
  ctx.kv.delete(inflightKey(SEGMENT_ALIAS));
}

/** 送信中のしるしが itemId のものなら外す */
function clearInflight(kv: Pick<KvStore, "get" | "delete">, itemId: string): void {
  if (inflightOwner(kv) === itemId) kv.delete(inflightKey(SEGMENT_ALIAS));
}

/** 確認の処理を走らせる（executed のときだけ）。例外は送信の結果を変えないので、ログに出して続ける */
async function confirmAfter(ctx: EngineContext, itemId: string, signal: AbortSignal): Promise<void> {
  const item = ctx.cycles.getItem(itemId);
  if (!item || item.state !== "executed") return;
  try {
    await confirmExecutedItem(ctx, item, buildConfirmDeps(ctx, signal));
  } catch (error) {
    console.error(`[campaign-send] 項目 ${itemId} の確認の処理が失敗した（${error instanceof Error ? error.name : "不明"}）`);
  }
}

function outcomeOf(item: CycleItem, result: SendOutcome["result"], extra: Partial<SendOutcome> = {}): SendOutcome {
  return { itemId: item.itemId, proposalId: item.proposalId, result, blockers: [], reason: null, segmentCount: null, ...extra };
}

/** 項目を待ち（approved のまま）にする。判定の間に差し戻された（遷移しなかった）ときは結果を返さない（SUMMARY に数えない） */
function toWaiting(ctx: EngineContext, item: CycleItem, blockers: Blocker[]): SendOutcome | null {
  const list = blockers.map((blocker) => `${blocker.no} ${blocker.text}`).join("／");
  if (!ctx.cycles.transition(item.itemId, ["approved"], "approved", `送信の予約中。そろっていない条件: ${list}`)) return null;
  return outcomeOf(item, "waiting", { blockers });
}

/**
 * 1 項目の結果。stop は、この起動ではほかの項目へ進まないこと。止めるのはキャンペーンの公開が not_published・unknown のときだけ（どちらもしるしを残す）
 * （メールの公開の失敗は、結果が分からなくてもキャンペーンを公開していないので送られておらず、止めない）
 */
type HandleResult = { outcome: SendOutcome | null; stop: boolean };

/** 取った 1 項目を判定し、送る。別の起動に取られた・途中で差し戻されたときは outcome が null */
async function handleItem(ctx: EngineContext, item: CycleItem, deps: SendDeps, clock: () => Date): Promise<HandleResult> {
  const { cycles, kv } = ctx;
  const id = item.itemId;
  const verdict = await evaluateSend(item, deps);
  switch (verdict.kind) {
    case "wait":
      return { outcome: toWaiting(ctx, item, verdict.blockers), stop: false };
    case "fail":
      // 自分がしるしの持ち主のまま失敗に落ちても（前回の結果が分からなかった項目）、しるしは外さない。直前に未公開と読めていても、
      // Mautic（PHP）の遅れた反映で公開が効きうる（R18 と同じ理由）。しるしは、項目が approved でなくなった後の起動の始めの
      // 片づけ（settleOrphanInflight。しるしの at から CLAIM_TTL_MS の後）が Mautic を読み直して外す
      if (!cycles.transition(id, ["approved"], "failed_check", verdict.reason)) return { outcome: null, stop: false };
      return { outcome: outcomeOf(item, "failed", { reason: verdict.reason }), stop: false };
    case "already_published": {
      // 送った時刻は分からないが、同じセグメントへの送りすぎを防ぐため、気づいた時刻を最後に送った時刻にする
      // （人が管理画面で公開した場合と、こちらの公開の結果が分からないまま残ったしるしの項目）。しるしがこの項目のものなら外す
      recordLastAt(kv, deps.now);
      // 確認の処理（confirmAfter）が sentCount を埋めるので、その前に送った記録を書く
      recordNoticedSend(kv, item, (item.preview as CampaignPreview).campaignId, deps.now);
      clearInflight(kv, id);
      const reason = "Mautic でキャンペーンが既に公開されていた（ここでは公開していない。確認へ回す）";
      if (!cycles.transition(id, ["approved"], "executed", reason)) return { outcome: null, stop: false };
      await confirmAfter(ctx, id, deps.signal);
      return { outcome: outcomeOf(item, "already_published", { reason }), stop: false };
    }
    case "send":
      break;
  }

  // ---- 公開の直前の同期の範囲（ここから kv のしるしを書くまで await を挟まない） ----
  // E-15（node:sqlite）は同期の API で、監視アプリの 1 プロセスの中でだけ使う。await を挟まない範囲にはほかの起動
  // （定期・手動のジョブ、配信の確認の直後のきっかけ）が割り込めないので、項目の取り直し・時刻と間隔としるしの読み直し・しるしの書き込みが原子的になる。
  // 判定（evaluateSend）の間に別の起動が別の項目を送り始めた・送り終えたことを、ここで見つける（2 通目を送らない）。
  if (!cycles.transitionIfUnchanged(id, ["approved"], "approved", SENDING_REASON, item.updatedAt)) return { outcome: null, stop: false };
  const preview = item.preview as CampaignPreview;
  const at = clock();
  const blockers = [hoursBlocker(at, deps.hours), intervalBlocker(kv.get(lastSentKey(SEGMENT_ALIAS)), at)].filter((b): b is Blocker => b !== null);
  const owner = inflightOwner(kv);
  if (owner !== null && owner !== id) {
    blockers.push({
      no: 8,
      text: `送信中のしるしが残っている（項目 ${owner}）: 別のキャンペーンを送っている途中か、送った結果を確かめられていない（kv の ${inflightKey(SEGMENT_ALIAS)}）`,
      inflightOwner: owner,
    });
  }
  if (blockers.length > 0) return { outcome: toWaiting(ctx, item, blockers.sort(byNo)), stop: false };
  // しるしの外し方・片づけ・人が解く手順は inflightKey のコメントを見る
  kv.set(inflightKey(SEGMENT_ALIAS), JSON.stringify({ itemId: id, campaignId: preview.campaignId, at: toIsoJst(at) }));
  // ---- 同期の範囲ここまで ----

  // 公開の結果が出るまで、このプロセスの片づけからしるしを守る
  publishingItems.add(id);
  let emailResult: PublishResult = "published";
  let campaignResult: PublishResult = "not_published";
  try {
    if (!verdict.emailPublished) emailResult = await publishStep(deps.publisher, "emails", preview.emailId);
    if (emailResult === "published") campaignResult = await publishStep(deps.publisher, "campaigns", preview.campaignId);
  } finally {
    publishingItems.delete(id);
  }

  // メールだけを公開しても送られない（template のメールは単独では送られない）ので、メールの公開が not_published でも unknown でも
  // しるしを外し、この起動のほかの項目へ進む（止めるのはキャンペーンの公開の失敗だけ）
  if (emailResult !== "published") {
    clearInflight(kv, id);
    const reason = "メールの公開に失敗した（次のきっかけでやり直す）";
    cycles.transition(id, ["approved"], "approved", reason);
    return { outcome: outcomeOf(item, "failed", { reason }), stop: false };
  }
  if (campaignResult !== "published") {
    // not_published（PATCH の例外の直後の読み直しで未公開）も unknown と同じに扱う（R18）。PATCH が時間切れでも、Mautic（PHP）は
    // クライアントが切った後も処理を続けて遅れて反映しうるので、直後の「未公開」は確定ではない。しるしを残し、この起動は止める。
    // しるしは、この項目の次の判定（4 番で公開済み → last を書いて外す／未公開のまま → しるしの持ち主として公開し直す。同じ項目なので 1 通）
    // か、持ち主が approved でなくなった（差し戻し・5・6・9 番の失敗）後の片づけ（CLAIM_TTL_MS の後）で外れる
    const reason =
      campaignResult === "unknown"
        ? "キャンペーンの公開の結果を確かめられなかった（送られたかもしれない。次のきっかけで確かめるまで、ほかのキャンペーンは送らない）"
        : "キャンペーンの公開に失敗した（遅れて反映されることがあるので、次のきっかけで確かめるまで、ほかのキャンペーンは送らない）";
    cycles.transition(id, ["approved"], "approved", reason);
    return { outcome: outcomeOf(item, "failed", { reason }), stop: true };
  }

  // 6.4 の 3: sent_at はキャンペーンを公開する直前に取った時刻（8 番の間隔と観測の起点）
  const sentAt = toIsoJst(at);
  const record: SentRecord = {
    sentAt,
    emailId: preview.emailId,
    campaignId: preview.campaignId,
    segment: SEGMENT_ALIAS,
    segmentCount: verdict.count,
    sentCount: null,
  };
  kv.set(lastSentKey(SEGMENT_ALIAS), sentAt);
  kv.set(sentRecordKey(id), JSON.stringify(record));
  clearInflight(kv, id);
  if (!cycles.transition(id, ["approved"], "executed", `送った（${sentAt}）`)) {
    // 公開の間に差し戻された。送信は始まっているので、送った記録は残す
    console.error(`[campaign-send] 項目 ${id} を送った後、項目が approved でなくなっていた（送信は始まっている）`);
  }
  await confirmAfter(ctx, id, deps.signal);
  return { outcome: outcomeOf(item, "sent", { segmentCount: verdict.count }), stop: false };
}

/** 実行記録の要約（件数・条件の番号・提案の ID・セグメントの名前だけ） */
function summarize(outcomes: SendOutcome[]): string {
  const of = (result: SendOutcome["result"]) => outcomes.filter((outcome) => outcome.result === result);
  const [sent, waiting, failed, already] = [of("sent"), of("waiting"), of("failed"), of("already_published")];
  const parts: string[] = [];
  if (sent.length > 0) {
    parts.push(
      sent.map((o) => `${o.proposalId ?? o.itemId} を送った（セグメント ${SEGMENT_ALIAS}、${o.segmentCount} 件）`).join("。"),
    );
  } else if (waiting.length > 0) {
    const nos = [...new Set(waiting.flatMap((o) => o.blockers.map((b) => b.no)))].sort((a, b) => a - b);
    parts.push(`送れる項目は無い（待ち ${waiting.length} 件: 条件 ${nos.join("・")}）`);
  } else {
    parts.push("送れる項目は無い");
  }
  // しるしによる待ちは、14 日の間隔の待ち（同じ 8 番）と分けて出す
  const owners = new Set(waiting.flatMap((o) => o.blockers.flatMap((b) => (b.inflightOwner === undefined ? [] : [b.inflightOwner]))));
  if (owners.size > 0) parts.push(`送信中のしるしが残っている（項目 ${[...owners].join("・")}）`);
  if (already.length > 0) parts.push(`既に公開済みで確認へ回した ${already.length} 件`);
  if (failed.length > 0) parts.push(`失敗 ${failed.length} 件`);
  return parts.join("。");
}

/**
 * approved の campaign の項目を古い順（updatedAt）に判定し、送る（最大 maxSends 件。既定 1）。送信中のしるしの持ち主の項目は先に判定する。
 * 各項目は transitionIfUnchanged で取ってから判定する（取れなければ別の起動が扱っているので飛ばす）。
 * 送った数が maxSends に達したら、残りは判定しない（状態も変えない）。キャンペーンの公開に失敗した・結果が分からないときも、
 * この起動ではほかの項目へ進まない（メールの公開の失敗では止めない）。項目のループの前に、持ち主が approved でない送信中のしるしを片づける。
 * 送信の資格情報・セグメントの ID・SITE_URL のどれかが無ければ何もしない（ジョブの見送りは builtin 側が決める）。
 * clock は時刻（既定は今の時刻。テストで差し替える）。判定の始めと公開の直前に読む
 */
export async function runCampaignSend(
  ctx: EngineContext,
  signal: AbortSignal,
  opts: { maxSends?: number; clock?: () => Date } = {},
): Promise<{ outcomes: SendOutcome[]; summary: string }> {
  const { mauticPublish, campaignSend, siteUrl } = ctx.config;
  if (!mauticPublish || campaignSend.segmentId === null || !siteUrl) {
    return { outcomes: [], summary: "送信の設定（送信の資格情報・送信先のセグメントの ID・SITE_URL）が無いため確かめていない" };
  }
  const maxSends = opts.maxSends ?? 1;
  const clock = opts.clock ?? (() => new Date());
  const publisher = new MauticPublisher(mauticPublish, signal);
  const deployedUrls = deployConfirmedUrls(ctx.cycles.listItemsByKind("deploy", ["confirmed"]));
  await settleOrphanInflight(ctx, publisher, clock, campaignSend.hours);
  // 送信中のしるしの持ち主の項目を先に判定する（公開したかもしれない項目を先に確かめ、送れたなら last を書いてから、ほかの項目を 8 番で待たせる）
  const owner = inflightOwner(ctx.kv);
  const items = ctx.cycles
    .listItemsByKind("campaign", ["approved"])
    .sort((a, b) => Number(b.itemId === owner) - Number(a.itemId === owner) || a.updatedAt.localeCompare(b.updatedAt) || a.itemId.localeCompare(b.itemId));

  const outcomes: SendOutcome[] = [];
  let sent = 0;
  for (const listed of items) {
    if (sent >= maxSends || signal.aborted) break;
    const now = clock();
    if (claimedByOther(listed, now)) continue;
    if (!ctx.cycles.transitionIfUnchanged(listed.itemId, ["approved"], "approved", CLAIM_REASON, listed.updatedAt)) continue;
    const item = ctx.cycles.getItem(listed.itemId);
    if (!item) continue;
    const deps: SendDeps = {
      now,
      hours: campaignSend.hours,
      segmentId: campaignSend.segmentId,
      publisher,
      httpStatus: defaultHttpStatus,
      siteUrl,
      lastSentAt: (alias) => ctx.kv.get(lastSentKey(alias)),
      deployedUrls,
      signal,
    };
    let handled: HandleResult;
    try {
      handled = await handleItem(ctx, item, deps, clock);
    } catch (error) {
      // 想定外の例外。項目の取りのしるしを外して（次のきっかけで取り直せるように）上に返す。
      // 送信中のしるし（kv）は外さない（公開の途中なら、結果が分からないため）
      ctx.cycles.transition(item.itemId, ["approved"], "approved", "送信の判定の途中で失敗した（次のきっかけでやり直す）");
      throw error;
    }
    if (handled.outcome) {
      outcomes.push(handled.outcome);
      if (handled.outcome.result === "sent") sent += 1;
    }
    if (handled.stop) break;
  }
  return { outcomes, summary: summarize(outcomes) };
}
