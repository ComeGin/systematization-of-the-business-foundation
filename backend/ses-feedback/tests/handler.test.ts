import { describe, expect, it, vi } from "vitest";
import { processBatch } from "../src/handler.js";
import { MauticRejectedError, MauticUnavailableError } from "../src/mautic.js";
import { bounce, complaint, sesEvent } from "./helpers/events.js";

const bounceRecord = (messageId: string, ...addresses: string[]) => ({
  messageId,
  body: sesEvent("Bounce", bounce(addresses), [{ name: "X-EMAIL-ID", value: "12" }]),
});

const setup = (ids: (email: string) => number[] | Error = () => [3]) => {
  const lines: Record<string, unknown>[] = [];
  const client = {
    findContactIds: vi.fn(async (email: string) => {
      const result = ids(email);
      if (result instanceof Error) throw result;
      return result;
    }),
    addDnc: vi.fn(async (_contactId: number, _reason: 1 | 2, _channelId: number | null): Promise<void> => {}),
  };
  return { client, lines, deps: { client, log: (e: Record<string, unknown>) => void lines.push(e) } };
};

describe("processBatch", () => {
  describe("正常系", () => {
    it("入力: 一致するコンタクトがすべてに DNC を付ける", async () => {
      const { client, lines, deps } = setup(() => [3, 7]);
      expect(await processBatch([bounceRecord("m1", "a@example.com")], deps)).toEqual({ batchItemFailures: [] });
      expect(client.addDnc.mock.calls).toEqual([
        [3, 2, 12],
        [7, 2, 12],
      ]);
      expect(lines).toEqual([
        { messageId: "m1", kind: "dnc", reason: 2, recipients: 1, contactIds: [3, 7], emailId: 12, outcome: "dnc" },
      ]);
    });

    it("入力: 苦情は理由 1、メールの ID が無ければ null を渡す", async () => {
      const { client, deps } = setup();
      await processBatch([{ messageId: "m1", body: sesEvent("Complaint", complaint(["a@example.com"])) }], deps);
      expect(client.addDnc.mock.calls).toEqual([[3, 1, null]]);
    });

    it("入力: コンタクトが無ければ何もしない", async () => {
      const { client, lines, deps } = setup(() => []);
      expect(await processBatch([bounceRecord("m1", "a@example.com")], deps)).toEqual({ batchItemFailures: [] });
      expect(client.addDnc).not.toHaveBeenCalled();
      expect(lines).toMatchObject([{ outcome: "no_contact", contactIds: [] }]);
    });

    it("入力: 何もしないイベントは Mautic を呼ばず、成功にする", async () => {
      const { client, lines, deps } = setup();
      const records = [
        { messageId: "m1", body: sesEvent("Bounce", bounce(["a@example.com"], "Transient")) },
        { messageId: "m2", body: "これは JSON でない a@example.com" },
      ];
      expect(await processBatch(records, deps)).toEqual({ batchItemFailures: [] });
      expect(client.findContactIds).not.toHaveBeenCalled();
      expect(lines).toEqual([
        { messageId: "m1", kind: "ignore", outcome: "transient" },
        { messageId: "m2", kind: "ignore", outcome: "invalid" },
      ]);
    });

    it("空入力: レコードが無ければ失敗も無い", async () => {
      expect(await processBatch([], setup().deps)).toEqual({ batchItemFailures: [] });
    });

    it("入力: ログの出力先を省くと 1 メッセージ 1 行の JSON を標準エラーに出す", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      await processBatch([bounceRecord("m1", "a@example.com")], { client: setup().client });
      expect(error).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(error.mock.calls[0]?.[0]))).toMatchObject({ messageId: "m1", outcome: "dnc" });
    });
  });

  describe("異常系", () => {
    it("サーバ: Mautic が 503 ならそのメッセージだけを失敗として返す", async () => {
      const { deps } = setup((email) => (email === "a@example.com" ? new MauticUnavailableError("HTTP 503") : [3]));
      const result = await processBatch([bounceRecord("m1", "a@example.com"), bounceRecord("m2", "b@example.com")], deps);
      expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: "m1" }] });
    });

    it("サーバ: 宛先の 1 つでも届かなければメッセージ全体を失敗にする", async () => {
      const { lines, deps } = setup((email) => (email === "b@example.com" ? new MauticUnavailableError("HTTP 503") : [3]));
      const result = await processBatch([bounceRecord("m1", "a@example.com", "b@example.com")], deps);
      expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: "m1" }] });
      expect(lines).toMatchObject([{ outcome: "unavailable", recipients: 2, contactIds: [3] }]);
    });

    it("サーバ: DNC を付ける途中で届かなくなれば失敗にする", async () => {
      const { client, deps } = setup(() => [3]);
      client.addDnc.mockRejectedValueOnce(new MauticUnavailableError("接続の失敗"));
      expect(await processBatch([bounceRecord("m1", "a@example.com")], deps)).toEqual({ batchItemFailures: [{ itemIdentifier: "m1" }] });
    });

    it("サーバ: 4xx は失敗にしない", async () => {
      const { lines, deps } = setup(() => new MauticRejectedError(400));
      expect(await processBatch([bounceRecord("m1", "a@example.com")], deps)).toEqual({ batchItemFailures: [] });
      expect(lines).toMatchObject([{ outcome: "rejected", status: 400 }]);
      expect(JSON.stringify(lines)).not.toContain("@");
    });

    it("サーバ: 失敗として返すときも、状態があればログに出す", async () => {
      const { lines, deps } = setup(() => new MauticUnavailableError("Mautic が応答できない", 403));
      expect(await processBatch([bounceRecord("m1", "a@example.com")], deps)).toEqual({ batchItemFailures: [{ itemIdentifier: "m1" }] });
      expect(lines).toMatchObject([{ outcome: "unavailable", status: 403 }]);
      expect(JSON.stringify(lines)).not.toContain("@");
    });

    it("サーバ: 接続の失敗のログには status を入れない", async () => {
      const { lines, deps } = setup(() => new MauticUnavailableError("Mautic に接続できない"));
      await processBatch([bounceRecord("m1", "a@example.com")], deps);
      expect(lines[0]).not.toHaveProperty("status");
      expect(lines[0]).not.toHaveProperty("errorName");
    });

    it("サーバ: 4xx のコンタクトがあっても、ほかのコンタクトと宛先には付ける", async () => {
      const { client, lines, deps } = setup((email) => (email === "a@example.com" ? [3, 7] : [9]));
      client.addDnc.mockRejectedValueOnce(new MauticRejectedError(404));
      expect(await processBatch([bounceRecord("m1", "a@example.com", "b@example.com")], deps)).toEqual({ batchItemFailures: [] });
      expect(client.addDnc.mock.calls.map(([id]) => id)).toEqual([3, 7, 9]);
      expect(lines).toMatchObject([{ outcome: "rejected", status: 404, contactIds: [3, 7, 9] }]);
    });

    it("サーバ: 想定していない例外は失敗として返し、次のメッセージは処理する", async () => {
      const { client, lines, deps } = setup((email) => (email === "a@example.com" ? new TypeError("a@example.com で失敗") : [3]));
      const result = await processBatch([bounceRecord("m1", "a@example.com"), bounceRecord("m2", "b@example.com")], deps);
      expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: "m1" }] });
      expect(client.addDnc).toHaveBeenCalledTimes(1);
      expect(lines[0]).toMatchObject({ outcome: "error", errorName: "TypeError" });
      expect(JSON.stringify(lines)).not.toContain("@");
    });

    it("ログに宛先のアドレスが出ない", async () => {
      const { lines, deps } = setup((email) => {
        if (email.startsWith("down")) return new MauticUnavailableError("HTTP 503");
        if (email.startsWith("ng")) return new MauticRejectedError(400);
        if (email.startsWith("none")) return [];
        return [3];
      });
      const records = ["ok", "down", "ng", "none"].map((name, i) => bounceRecord(`m${i}`, `${name}@example.com`));
      records.push({ messageId: "m9", body: "x@example.com" });
      await processBatch(records, deps);
      expect(lines).toHaveLength(records.length);
      expect(JSON.stringify(lines)).not.toContain("@");
    });
  });
});
