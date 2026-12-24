import { parseFeedback, type FeedbackAction } from "./events.js";
import { MauticRejectedError, MauticUnavailableError, type MauticDncClient } from "./mautic.js";

// SQS のメッセージを 1 つずつ Mautic の配信停止にする。失敗として返したメッセージはキューに残り、後で届き直す。
// ログは 1 メッセージ 1 行。宛先のアドレスは出さない（件数・コンタクトの ID・HTTP の状態・例外の名前だけ。例外の文は出さない）

export type SqsRecord = { messageId: string; body: string };

export type BatchResult = { batchItemFailures: { itemIdentifier: string }[] };

export interface Deps {
  client: Pick<MauticDncClient, "findContactIds" | "addDnc">;
  log?: (entry: Record<string, unknown>) => void;
}

type DncAction = Extract<FeedbackAction, { kind: "dnc" }>;

const logToStderr = (entry: Record<string, unknown>) => console.error(JSON.stringify(entry));

export async function processBatch(records: SqsRecord[], deps: Deps): Promise<BatchResult> {
  const log = deps.log ?? logToStderr;
  const batchItemFailures: BatchResult["batchItemFailures"] = [];

  for (const { messageId, body } of records) {
    const action = parseFeedback(body);
    if (action.kind === "ignore") {
      log({ messageId, kind: action.kind, outcome: action.why });
      continue;
    }

    const contactIds: number[] = [];
    let result: { outcome: string; status?: number; errorName?: string };
    try {
      const [status] = await addDncToRecipients(action, deps.client, contactIds);
      if (status !== undefined) result = { outcome: "rejected", status };
      else result = { outcome: contactIds.length > 0 ? "dnc" : "no_contact" };
    } catch (error) {
      // 想定していない例外も失敗にする（捨てずに、やり直してから置き場に移す）
      batchItemFailures.push({ itemIdentifier: messageId });
      result = describeFailure(error);
    }
    log({
      messageId,
      kind: action.kind,
      reason: action.reason,
      recipients: action.recipients.length,
      contactIds,
      emailId: action.emailId,
      ...result,
    });
  }

  return { batchItemFailures };
}

function describeFailure(error: unknown): { outcome: string; status?: number; errorName?: string } {
  if (error instanceof MauticUnavailableError) {
    return { outcome: "unavailable", ...(error.status === undefined ? {} : { status: error.status }) };
  }
  return { outcome: "error", errorName: error instanceof Error ? error.name : typeof error };
}

/**
 * 宛先に一致するすべてのコンタクトに DNC を付ける。MauticRejectedError（何度やっても同じ 4xx）はそのコンタクト（か宛先）を
 * 飛ばして続け、状態を集めて返す。それ以外の例外（401・403・408・429 を含む MauticUnavailableError）はそのまま投げる（メッセージ全体をやり直す）
 */
async function addDncToRecipients(action: DncAction, client: Deps["client"], contactIds: number[]): Promise<number[]> {
  const rejected: number[] = [];
  const skipRejected = async (run: () => Promise<void>) => {
    try {
      await run();
    } catch (error) {
      if (!(error instanceof MauticRejectedError)) throw error;
      rejected.push(error.status);
    }
  };

  for (const email of action.recipients) {
    await skipRejected(async () => {
      for (const id of await client.findContactIds(email)) {
        contactIds.push(id);
        await skipRejected(() => client.addDnc(id, action.reason, action.emailId));
      }
    });
  }
  return rejected;
}
