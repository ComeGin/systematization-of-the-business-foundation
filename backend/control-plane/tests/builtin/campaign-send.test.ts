// builtin campaign-send（設計書 6.2〜6.4）。送信の判定と送る処理（cycle/campaign-send.ts の runCampaignSend）は vi.mock で差し替え、
// ジョブの結果（outcome・summary・targetIds）と、前提・設定が無いときの見送りを確かめる。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { campaignSend } from "../../src/builtin/campaign-send.js";
import { missingConfigFor } from "../../src/builtin/index.js";
import type { ControlPlaneConfig } from "../../src/config.js";
import type { BuiltinInput, RunResult } from "../../src/context.js";
import type { SendOutcome } from "../../src/cycle/campaign-send.js";
import { Engine } from "../../src/engine.js";
import { makeConfig, makeCtx, makeJob } from "../helpers/runner.js";

const mocks = vi.hoisted(() => ({ runCampaignSend: vi.fn() }));

vi.mock("../../src/cycle/campaign-send.js", () => ({ runCampaignSend: mocks.runCampaignSend, recordSentCount: vi.fn(), SEGMENT_ALIAS: "email-optin" }));

const NOT_READY = "送信の前提（バウンスと苦情の処理・メールの種類・クリックの追跡）が済んでいない";

/** campaign-send が動くのに必要な設定がそろった形 */
function fullConfig(overrides: Partial<ControlPlaneConfig> = {}): ControlPlaneConfig {
  return makeConfig({
    siteUrl: "https://comegin.example",
    mautic: { baseUrl: "https://mautic.example.com", clientId: "read-id", clientSecret: "read-secret" },
    mauticPublish: { baseUrl: "https://mautic.example.com", clientId: "publish-id", clientSecret: "publish-secret" },
    campaignSend: { ready: true, segmentId: 3, hours: { from: 9, to: 23 } },
    ...overrides,
  });
}

const outcome = (itemId: string, result: SendOutcome["result"]): SendOutcome => ({
  itemId,
  proposalId: "PRP-2026-0003",
  result,
  blockers: [],
  reason: null,
  segmentCount: result === "sent" ? 8 : null,
});

const run = (config: ControlPlaneConfig, signal = new AbortController().signal): Promise<RunResult> =>
  campaignSend({ ctx: makeCtx(config), runId: "01K6PZ3T8Q4M2N7R9S5V1W3X6Y", signal, timeoutSec: 300, job: null } satisfies BuiltinInput);

beforeEach(() => {
  mocks.runCampaignSend.mockReset();
  mocks.runCampaignSend.mockResolvedValue({ outcomes: [], summary: "送れる項目は無い" });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => vi.useRealTimers());

describe("builtin campaign-send（正常系）", () => {
  it("送ったら success で、targetIds は送った項目の sent:email-optin:<itemId> だけ", async () => {
    mocks.runCampaignSend.mockResolvedValue({
      outcomes: [outcome("item-already", "already_published"), outcome("item-sent", "sent"), outcome("item-wait", "waiting")],
      summary: "PRP-2026-0003 を送った（セグメント email-optin、8 件）",
    });
    const controller = new AbortController();
    const config = fullConfig();
    await expect(run(config, controller.signal)).resolves.toMatchObject({
      outcome: "success",
      summary: "PRP-2026-0003 を送った（セグメント email-optin、8 件）",
      targetIds: ["sent:email-optin:item-sent"],
    });
    expect(mocks.runCampaignSend).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ config }), controller.signal);
  });

  it("入力: 待ちだけなら success（要約は runCampaignSend のもの）", async () => {
    mocks.runCampaignSend.mockResolvedValue({ outcomes: [outcome("item-wait", "waiting")], summary: "送れる項目は無い（待ち 1 件: 条件 7）" });
    await expect(run(fullConfig())).resolves.toMatchObject({ outcome: "success", summary: "送れる項目は無い（待ち 1 件: 条件 7）", targetIds: [] });
  });

  it("空入力: 項目が無ければ success", async () => {
    await expect(run(fullConfig())).resolves.toMatchObject({ outcome: "success", summary: "送れる項目は無い", targetIds: [] });
  });
});

describe("builtin campaign-send（異常系）", () => {
  it("入力: 前提（ready）が済んでいなければ skipped で、判定も送信もしない", async () => {
    const config = fullConfig({ campaignSend: { ready: false, segmentId: 3, hours: { from: 9, to: 23 } } });
    await expect(run(config)).resolves.toEqual({ outcome: "skipped", summary: NOT_READY, targetIds: [], skipReason: NOT_READY });
    expect(mocks.runCampaignSend).not.toHaveBeenCalled();
  });

  it("サーバ: 失敗がある（送ったものがあっても）なら partial", async () => {
    mocks.runCampaignSend.mockResolvedValue({ outcomes: [outcome("item-failed", "failed"), outcome("item-sent", "sent")], summary: "失敗 1 件" });
    await expect(run(fullConfig())).resolves.toMatchObject({ outcome: "partial", targetIds: ["sent:email-optin:item-sent"] });
  });
});

describe("campaign-send の設定の不足（missingConfigFor）", () => {
  const PUBLISH = "送信の資格情報（CONTROL_MAUTIC_PUBLISH_CLIENT_*）";
  const READ = "読み取りの資格情報（CONTROL_MAUTIC_CLIENT_*）";
  const SEGMENT = "送信先のセグメントの ID（CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID）";
  const noSegment = { ready: true, segmentId: null, hours: { from: 9, to: 23 } };

  it("そろっていれば何も挙げない（ready は見ない）", () => {
    expect(missingConfigFor("campaign-send", fullConfig())).toEqual([]);
    expect(missingConfigFor("campaign-send", fullConfig({ campaignSend: { ready: false, segmentId: 3, hours: { from: 9, to: 23 } } }))).toEqual([]);
  });

  it.each([
    [{ mauticPublish: null }, [PUBLISH]],
    [{ mautic: null }, [READ]],
    [{ campaignSend: noSegment }, [SEGMENT]],
    [{ siteUrl: null }, ["SITE_URL"]],
  ] satisfies [Partial<ControlPlaneConfig>, string[]][])("入力: 欠けた設定だけを挙げる（%j）", (overrides, expected) => {
    expect(missingConfigFor("campaign-send", fullConfig(overrides))).toEqual(expected);
  });

  it("空入力: 何も無ければ 4 つとも挙げる", () => {
    expect(missingConfigFor("campaign-send", makeConfig())).toEqual([PUBLISH, READ, SEGMENT, "SITE_URL"]);
  });

  it("入力: 資格情報が無ければ engine が見送り、ハンドラは動かない", async () => {
    const ctx = makeCtx(fullConfig({ mauticPublish: null }));
    const accepted = await new Engine(ctx).start({ job: makeJob({ id: "campaign-send", builtin: "campaign-send" }), trigger: "manual" });
    expect(accepted.accepted).toBe(false);
    expect(ctx.runs.get(accepted.runId)).toMatchObject({ outcome: "skipped", skipReason: `設定が無いため見送った（${PUBLISH}）` });
    expect(mocks.runCampaignSend).not.toHaveBeenCalled();
  });
});
