// 開発スタックのうち、この結合テストが使う n8n・Chatwoot と、改善ループ（improvement-cycle.test.ts）が使う Strapi・Mautic・MailHog
// （と状態ファイル）だけの疎通を先に確かめる。確認の本体は integration の共通の global-setup（IT_SERVICES で対象を絞れる。
// 例: 改善ループだけを走らせるなら IT_SERVICES=strapi,mautic,mailhog）。
// Mautic を使うときは、キャンペーンの送信先のセグメント（email-optin）が開発の状態にあることも確かめる（改善ループのキャンペーンの送り先）。
import sharedGlobalSetup from "../../../integration/tests/helpers/global-setup.ts";
import { STATE_FILE, stateValues } from "../../../integration/tests/helpers/env.ts";

export default async function globalSetup(): Promise<void> {
  process.env.IT_SERVICES ??= "n8n,chatwoot,strapi,mautic,mailhog";
  await sharedGlobalSetup();
  const services = process.env.IT_SERVICES.split(",").map((s) => s.trim());
  const segmentId = Number(stateValues().MAUTIC_SEGMENT_ID_EMAIL_OPTIN ?? "");
  if (services.includes("mautic") && (!Number.isInteger(segmentId) || segmentId <= 0)) {
    throw new Error(
      `開発スタックの準備が足りない:\n- MAUTIC_SEGMENT_ID_EMAIL_OPTIN が ${STATE_FILE} に無いか正の整数でない（Task 4 の setup を先に: Mautic の setup が email-optin のセグメントを作る。node setup/setup.mjs --target dev）`,
    );
  }
}
