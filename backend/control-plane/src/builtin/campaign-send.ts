// OK 済みのキャンペーンの送信（builtin `campaign-send`。設計書 6.2〜6.4）。監視アプリの「毎日の運用」から手で起動する。
// 判定と送る処理は cycle/campaign-send.ts の runCampaignSend（配信の確認の直後にも同じものを呼ぶ。cycle/confirm.ts）。
// ここは 0 番の前提（CONTROL_CAMPAIGN_SEND_READY）を見て、結果を実行記録にするだけ。設定の不足は engine が missingConfigFor で見送る。
import type { BuiltinHandler, RunResult } from "../context.js";
import { runCampaignSend, SEGMENT_ALIAS } from "../cycle/campaign-send.js";

const NOT_READY = "送信の前提（バウンスと苦情の処理・メールの種類・クリックの追跡）が済んでいない";

export const campaignSend: BuiltinHandler = async ({ ctx, signal }): Promise<RunResult> => {
  if (!ctx.config.campaignSend.ready) return { outcome: "skipped", summary: NOT_READY, targetIds: [], skipReason: NOT_READY };
  const { outcomes, summary } = await runCampaignSend(ctx, signal);
  // 待ちだけ・項目が無いのは success（要約で分かる）
  return {
    outcome: outcomes.some((outcome) => outcome.result === "failed") ? "partial" : "success",
    summary,
    targetIds: outcomes.filter((outcome) => outcome.result === "sent").map((outcome) => `sent:${SEGMENT_ALIAS}:${outcome.itemId}`),
  };
};
