import { afterAll, describe, expect, it } from "vitest";
import { processBatch } from "../src/handler.js";
import { MauticDncClient } from "../src/mautic.js";
import { bounce, complaint, sesEvent } from "../tests/helpers/events.js";
import { createContact, deleteContact, getDnc, MAUTIC, readCredentials, testAddress } from "./helpers/mautic.js";

// SES のイベントは作った値。コンタクトの検索と DNC の追加は、開発の Mautic を本物として使う

const client = new MauticDncClient({ baseUrl: MAUTIC, ...readCredentials() });
const created: number[] = [];

async function newContact(): Promise<{ id: number; email: string }> {
  const email = testAddress();
  const id = await createContact(email);
  created.push(id);
  return { id, email };
}

/** 1 件のメッセージを処理し、結果とログを返す */
async function run(body: string) {
  const logs: Record<string, unknown>[] = [];
  const result = await processBatch([{ messageId: "it-1", body }], { client, log: (entry) => logs.push(entry) });
  return { result, logs };
}

const emailDnc = async (contactId: number) => (await getDnc(contactId)).filter((dnc) => dnc.channel === "email");

afterAll(async () => {
  for (const id of created) await deleteContact(id);
});

describe("正常系（開発の Mautic）", () => {
  it("入力: 恒久的なバウンスでコンタクトに理由 2 の配信停止が付く", async () => {
    const contact = await newContact();
    const headers = [{ name: "X-EMAIL-ID", value: "999999" }];
    const { result, logs } = await run(sesEvent("Bounce", bounce([contact.email]), headers));

    expect(result.batchItemFailures).toEqual([]);
    expect(logs).toEqual([expect.objectContaining({ outcome: "dnc", contactIds: [contact.id], emailId: 999999 })]);
    const dnc = await emailDnc(contact.id);
    expect(dnc).toHaveLength(1);
    expect(Number(dnc[0]!.reason)).toBe(2);
    expect(Number(dnc[0]!.channelId)).toBe(999999);
    expect(dnc[0]!.comments).toBe("ses-feedback");
  });

  it("入力: 苦情で理由 1", async () => {
    const contact = await newContact();
    const { result, logs } = await run(sesEvent("Complaint", complaint([contact.email])));

    expect(result.batchItemFailures).toEqual([]);
    expect(logs).toEqual([expect.objectContaining({ outcome: "dnc", contactIds: [contact.id] })]);
    const dnc = await emailDnc(contact.id);
    expect(dnc).toHaveLength(1);
    expect(Number(dnc[0]!.reason)).toBe(1);
  });

  it("入力: 同じイベントを 2 回処理しても配信停止は 1 つ", async () => {
    const contact = await newContact();
    const body = sesEvent("Bounce", bounce([contact.email]));
    expect((await run(body)).result.batchItemFailures).toEqual([]);
    expect((await run(body)).result.batchItemFailures).toEqual([]);

    const dnc = await emailDnc(contact.id);
    expect(dnc).toHaveLength(1);
    expect(Number(dnc[0]!.reason)).toBe(2);
  });

  it("入力: 一時的なバウンスでは付かない", async () => {
    const contact = await newContact();
    const { result, logs } = await run(sesEvent("Bounce", bounce([contact.email], "Transient")));

    expect(result.batchItemFailures).toEqual([]);
    expect(logs).toEqual([expect.objectContaining({ kind: "ignore", outcome: "transient" })]);
    expect(await getDnc(contact.id)).toEqual([]);
  });

  it("入力: Mautic に無いアドレスは失敗にしない", async () => {
    const email = testAddress();
    const { result, logs } = await run(sesEvent("Bounce", bounce([email])));

    expect(result.batchItemFailures).toEqual([]);
    expect(logs).toEqual([expect.objectContaining({ outcome: "no_contact", contactIds: [] })]);
    expect(JSON.stringify(logs)).not.toContain(email);
  });
});
