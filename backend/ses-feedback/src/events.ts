import * as z from "zod/v4";

// SQS のメッセージ本文（EventBridge が入れる SES のイベントの JSON）を、Mautic にする操作に変える。副作用なし

/** reason は Mautic の DoNotContact の値（1=配信停止、2=バウンス） */
export type FeedbackAction =
  | { kind: "dnc"; reason: 1 | 2; recipients: string[]; emailId: number | null }
  | { kind: "ignore"; why: "transient" | "not_spam" | "not_ses" | "invalid" };

const Envelope = z.object({ source: z.unknown().optional(), detail: z.unknown().optional() });

const Recipients = z.array(z.object({ emailAddress: z.string().min(1) })).min(1);
const Detail = z.discriminatedUnion("eventType", [
  z.object({
    eventType: z.literal("Bounce"),
    bounce: z.object({ bounceType: z.string(), bouncedRecipients: Recipients }),
    mail: z.unknown().optional(),
  }),
  z.object({
    eventType: z.literal("Complaint"),
    complaint: z.object({ complainedRecipients: Recipients, complaintFeedbackType: z.unknown().optional() }),
    mail: z.unknown().optional(),
  }),
]);

// ヘッダーが読めなくても配信停止は付けるので、宛先とは分けて読む
const Mail = z.object({ headers: z.array(z.unknown()) });
const Header = z.object({ name: z.string(), value: z.string() });

export function parseFeedback(body: string): FeedbackAction {
  const envelope = Envelope.safeParse(parseJson(body));
  if (!envelope.success) return { kind: "ignore", why: "invalid" };
  if (envelope.data.source !== "aws.ses") return { kind: "ignore", why: "not_ses" };

  const detail = Detail.safeParse(envelope.data.detail);
  // バウンス・苦情でないイベントと、宛先の読めないイベント
  if (!detail.success) return { kind: "ignore", why: "invalid" };
  const event = detail.data;
  const emailId = emailIdOf(event.mail);

  if (event.eventType === "Complaint") {
    // not-spam は、受信者が迷惑メールの扱いを取り消した報告
    if (event.complaint.complaintFeedbackType === "not-spam") return { kind: "ignore", why: "not_spam" };
    return dnc(1, event.complaint.complainedRecipients, emailId);
  }
  // 恒久的なバウンスだけ。一時的なもの・判定できないものは、次の配信で届くことがある
  if (event.bounce.bounceType !== "Permanent") return { kind: "ignore", why: "transient" };
  return dnc(2, event.bounce.bouncedRecipients, emailId);
}

/** 宛先が「名前 <アドレス>」の形なら <> の中だけを使う。使える宛先が無ければ何もしない */
function dnc(reason: 1 | 2, list: { emailAddress: string }[], emailId: number | null): FeedbackAction {
  const recipients = list
    .map(({ emailAddress }) => /<([^<>]*)>\s*$/.exec(emailAddress)?.[1]?.trim() ?? emailAddress)
    .filter((address) => address !== "");
  return recipients.length > 0 ? { kind: "dnc", reason, recipients, emailId } : { kind: "ignore", why: "invalid" };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Mautic が送るメールに付ける X-EMAIL-ID（メールの ID）。無い・正の整数でなければ null */
function emailIdOf(mail: unknown): number | null {
  const parsed = Mail.safeParse(mail);
  if (!parsed.success) return null;
  for (const raw of parsed.data.headers) {
    const header = Header.safeParse(raw);
    if (!header.success || header.data.name.toLowerCase() !== "x-email-id") continue;
    const value = header.data.value.trim();
    return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
  }
  return null;
}
