import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { loadConfig } from "./config.js";
import { processBatch, type BatchResult, type SqsRecord } from "./handler.js";
import { MauticDncClient } from "./mautic.js";

// 本番の入口（Lambda の SQS のイベントソースマッピング。ReportBatchItemFailures）。
// SAM の Handler は index.handler（bundle が dist-lambda/index.mjs を作る）
export interface SqsEvent {
  readonly Records?: SqsRecord[];
}

type Process = (records: SqsRecord[]) => Promise<BatchResult>;

/** コールドスタートで 1 回だけ読む。値はログに出さない（名前だけ） */
export async function loadSecrets(client: SecretsManagerClient, prefix: string): Promise<{ clientId: string; clientSecret: string }> {
  if (!prefix) throw new Error("SECRETS_PREFIX が未設定");
  const read = async (name: string) => {
    const out = await client.send(new GetSecretValueCommand({ SecretId: `${prefix}/${name}` }));
    if (!out.SecretString) throw new Error(`${prefix}/${name} に値が無い`);
    return out.SecretString;
  };
  const [clientId, clientSecret] = await Promise.all([read("MAUTIC_CLIENT_ID"), read("MAUTIC_CLIENT_SECRET")]);
  return { clientId, clientSecret };
}

/** 初期化は最初の呼び出しで 1 回だけ（失敗したら次の呼び出しでやり直す）。例外はそのまま投げる（バッチ全体がキューに残る） */
export function createLambdaHandler(init: () => Promise<Process>): (event: SqsEvent) => Promise<BatchResult> {
  let ready: Promise<Process> | null = null;
  return async (event) => {
    ready ??= init().catch((error: unknown) => {
      ready = null;
      throw error;
    });
    const run = await ready;
    return run(event.Records ?? []);
  };
}

async function defaultInit(): Promise<Process> {
  const { clientId, clientSecret } = await loadSecrets(new SecretsManagerClient({}), process.env.SECRETS_PREFIX ?? "");
  const config = loadConfig({ ...process.env, MAUTIC_CLIENT_ID: clientId, MAUTIC_CLIENT_SECRET: clientSecret });
  // クライアントは呼び出しをまたいで使い回す（トークンのキャッシュ）
  const client = new MauticDncClient({
    baseUrl: config.MAUTIC_BASE_URL,
    clientId: config.MAUTIC_CLIENT_ID,
    clientSecret: config.MAUTIC_CLIENT_SECRET,
  });
  return (records) => processBatch(records, { client });
}

export const handler = createLambdaHandler(defaultInit);
