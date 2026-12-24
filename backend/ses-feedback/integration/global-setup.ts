import { fetchToken, MAUTIC, readCredentials } from "./helpers/mautic.js";

/** 開発の Mautic に届いて、API を使えることを確かめる。欠けていれば理由を出して止まる */
export default async function setup(): Promise<void> {
  const stop = (reason: string) => new Error(`結合テストの前提が足りない:\n  - ${reason}`);
  const response = await fetch(`${MAUTIC}/api/contacts?limit=1`, { redirect: "manual", signal: AbortSignal.timeout(30_000) }).catch(() => null);
  if (!response) throw stop(`Mautic が ${MAUTIC} で動いていない（backend/mautic-system/dev/serve.sh で起動する）`);
  // 有効な API は、認証の無い要求に 401 を返す（未インストールはリダイレクト、API が無効なら 403）
  if (response.status !== 401) throw stop(`Mautic の API が使えない（HTTP ${response.status}。node setup/setup.mjs --target dev --only mautic --check）`);
  try {
    readCredentials();
    await fetchToken();
  } catch (error) {
    throw stop((error as Error).message);
  }
}
