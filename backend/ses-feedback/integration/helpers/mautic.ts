import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// 開発の Mautic と、結合テストのコンタクトの作成・確認・削除。
// 資格情報は setup が使う 2 つのファイルから、状態ファイル → 設定ファイルの順に読む。秘密値は画面にも例外の文にも出さない

export const MAUTIC = "http://127.0.0.1:8000";

const CONFIG_DIR = join(homedir(), ".config/comegin/setup");

function readOptional(file: string): string {
  try {
    return readFileSync(join(CONFIG_DIR, file), "utf8");
  } catch {
    return "";
  }
}

/** ~/.config/comegin/setup/dev.state.json の values と、dev.conf の KEY=VALUE の行 */
export function readCredentials(): { clientId: string; clientSecret: string } {
  const state = (JSON.parse(readOptional("dev.state.json") || "{}") as { values?: Record<string, string | undefined> }).values ?? {};
  const conf = Object.fromEntries(
    readOptional("dev.conf")
      .split(/\r?\n/)
      .flatMap((line) => {
        const match = /^\s*([A-Z0-9_]+)\s*=(.*)$/.exec(line);
        return match ? [[match[1]!, match[2]!.trim().replace(/^(["'])(.*)\1$/, "$2")]] : [];
      }),
  );
  const need = (key: string) => {
    const value = state[key] || conf[key];
    if (!value) throw new Error(`${key} が dev.state.json にも dev.conf にも無い（node setup/setup.mjs --target dev --only mautic）`);
    return value;
  };
  return { clientId: need("MAUTIC_CLIENT_ID"), clientSecret: need("MAUTIC_CLIENT_SECRET") };
}

/** 使い捨てのテスト用のアドレス */
export const testAddress = () => `it-ses-feedback-${randomBytes(6).toString("hex")}@example.com`;

export interface Dnc {
  reason: number | string;
  channel: string;
  channelId: number | string | null;
  comments: string | null;
}

let token: Promise<string> | null = null;

export async function fetchToken(): Promise<string> {
  const { clientId, clientSecret } = readCredentials();
  const response = await fetch(`${MAUTIC}/oauth/v2/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Mautic のトークンが取れない（HTTP ${response.status}。dev.conf の MAUTIC_CLIENT_ID・MAUTIC_CLIENT_SECRET を確かめる）`);
  return ((await response.json()) as { access_token: string }).access_token;
}

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  token ??= fetchToken();
  const response = await fetch(`${MAUTIC}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${await token}`, accept: "application/json", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  // パスには検索の語（アドレス）が入りうるので、例外の文には ? より前だけを出す
  if (!response.ok) throw new Error(`Mautic の ${method} ${path.split("?")[0]} に失敗（HTTP ${response.status}）`);
  return (await response.json()) as T;
}

export async function createContact(email: string): Promise<number> {
  const body = await api<{ contact: { id: number } }>("POST", "/contacts/new", { email });
  return Number(body.contact.id);
}

export async function getDnc(contactId: number): Promise<Dnc[]> {
  const body = await api<{ contact: { doNotContact: Dnc[] } }>("GET", `/contacts/${contactId}`);
  return body.contact.doNotContact;
}

export async function deleteContact(contactId: number): Promise<void> {
  await api("DELETE", `/contacts/${contactId}/delete`);
}
