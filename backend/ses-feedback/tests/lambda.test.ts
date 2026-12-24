import type { SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { describe, expect, it, vi } from "vitest";
import { createLambdaHandler, loadSecrets } from "../src/lambda.js";

const EVENT = { Records: [{ messageId: "m1", body: "{}" }] };
const OK = { batchItemFailures: [] };

const secrets = (values: Record<string, string | undefined | Error>) =>
  ({
    send: vi.fn(async (command: { input: { SecretId: string } }) => {
      const value = values[command.input.SecretId];
      if (value instanceof Error) throw value;
      return { SecretString: value };
    }),
  }) as unknown as SecretsManagerClient;

describe("loadSecrets", () => {
  describe("正常系", () => {
    it("接頭辞の下の 2 つの Secret を読む", async () => {
      const client = secrets({ "comegin/prod/ses-feedback/MAUTIC_CLIENT_ID": "cid", "comegin/prod/ses-feedback/MAUTIC_CLIENT_SECRET": "sec" });
      expect(await loadSecrets(client, "comegin/prod/ses-feedback")).toEqual({ clientId: "cid", clientSecret: "sec" });
    });
  });

  describe("異常系", () => {
    it("空入力: 接頭辞が空なら例外", async () => {
      await expect(loadSecrets(secrets({}), "")).rejects.toThrow("SECRETS_PREFIX");
    });

    it("サーバ: 値の無い Secret は名前だけを出して例外", async () => {
      const client = secrets({ "p/MAUTIC_CLIENT_ID": "cid", "p/MAUTIC_CLIENT_SECRET": undefined });
      await expect(loadSecrets(client, "p")).rejects.toThrow("p/MAUTIC_CLIENT_SECRET");
    });

    it("サーバ: Secrets Manager の例外はそのまま投げる", async () => {
      const denied = Object.assign(new Error("not authorized"), { name: "AccessDeniedException" });
      await expect(loadSecrets(secrets({ "p/MAUTIC_CLIENT_ID": denied, "p/MAUTIC_CLIENT_SECRET": "s" }), "p")).rejects.toMatchObject({
        name: "AccessDeniedException",
      });
    });
  });
});

describe("createLambdaHandler", () => {
  describe("正常系", () => {
    it("初期化は 1 回だけで、SQS のレコードを渡して結果を返す", async () => {
      const run = vi.fn(async () => OK);
      const init = vi.fn(async () => run);
      const lambda = createLambdaHandler(init);
      await lambda(EVENT);
      expect(await lambda(EVENT)).toEqual(OK);
      expect(init).toHaveBeenCalledTimes(1);
      expect(run).toHaveBeenLastCalledWith(EVENT.Records);
    });
  });

  describe("異常系", () => {
    it("サーバ: 初期化に失敗したら例外にし、次の呼び出しで初期化をやり直す", async () => {
      const init = vi.fn().mockRejectedValueOnce(new Error("AccessDenied")).mockResolvedValueOnce(async () => OK);
      const lambda = createLambdaHandler(init);
      await expect(lambda(EVENT)).rejects.toThrow("AccessDenied");
      expect(await lambda(EVENT)).toEqual(OK);
      expect(init).toHaveBeenCalledTimes(2);
    });
  });
});
