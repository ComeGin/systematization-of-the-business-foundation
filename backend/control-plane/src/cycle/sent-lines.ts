// 観測（analytics-reporter）に渡す、直近に送ったキャンペーンの行（設計書 7.6）。
// - エージェントは E-15（周の項目・kv）を読めないので、監視アプリがプロンプトの末尾に 1 件 1 行で渡す（組み立ては engine.ts）。
// - 対象は confirmed の campaign の項目のうち、送った記録（kv の campaign-send:sent:<itemId>）の sentAt が 35 日以内のもの。
//   メール・キャンペーン・セグメントと送った時刻は送った記録から、提案の ID と記事の URL は項目から取る。
// - 記録が無い・壊れている・欄が欠けている項目は飛ばす（例外を投げない。起動を止めない）。
// - 行に入れる値は形を確かめたものだけ（ID・alias・時刻・記事のパス）。メールアドレス・氏名・件名・本文は入れない。
import type { EngineContext } from "../context.js";
import type { CycleItem } from "../contract.js";
import { sentRecordKey, type SentRecord } from "./campaign-send.js";

const WINDOW_MS = 35 * 24 * 60 * 60 * 1000;
const PROPOSAL_ID = /^PRP-\d{4}-\d{4}$/;
const SEGMENT = /^[a-z0-9_-]+$/i;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

type SentValues = Pick<SentRecord, "sentAt" | "emailId" | "campaignId" | "segment">;

const isId = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/** 送った記録のうち行に使う値。読めなければ null */
function sentValuesOf(raw: string | null): SentValues | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { sentAt, emailId, campaignId, segment } = value as Record<string, unknown>;
  if (typeof sentAt !== "string" || !ISO_TIME.test(sentAt)) return null;
  if (typeof segment !== "string" || !SEGMENT.test(segment)) return null;
  if (!isId(emailId) || !isId(campaignId)) return null;
  return { sentAt, emailId, campaignId, segment };
}

/** 記事の URL のパス（クエリと # を除く）。campaign のプレビューでない・http(s) の URL として読めなければ null */
function articlePathOf(item: CycleItem): string | null {
  if (item.preview.kind !== "campaign") return null;
  const url = URL.parse(item.preview.linkUrl);
  return url && (url.protocol === "https:" || url.protocol === "http:") ? url.pathname : null;
}

/** 直近 35 日に送ったキャンペーンの SENT: の行。送った時刻の古い順。無ければ空 */
export function sentCampaignLines(ctx: Pick<EngineContext, "cycles" | "kv">, now: Date): string[] {
  const found: { at: number; line: string }[] = [];
  for (const item of ctx.cycles.listItemsByKind("campaign", ["confirmed"])) {
    const sent = sentValuesOf(ctx.kv.get(sentRecordKey(item.itemId)));
    const path = articlePathOf(item);
    if (!sent || path === null || item.proposalId === null || !PROPOSAL_ID.test(item.proposalId)) continue;
    const at = Date.parse(sent.sentAt);
    // 読めない日付（13 月など）は NaN になり、ここで落ちる
    if (!(now.getTime() - at <= WINDOW_MS)) continue;
    found.push({
      at,
      line: `SENT: proposal_id=${item.proposalId} email_id=${sent.emailId} campaign_id=${sent.campaignId} segment=${sent.segment} sent_at=${sent.sentAt} article_path=${path}`,
    });
  }
  return found.sort((a, b) => a.at - b.at).map((entry) => entry.line);
}
