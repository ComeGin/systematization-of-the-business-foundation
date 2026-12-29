import { beforeEach, describe, expect, it, vi } from "vitest";
import { closeCycleAndNotify, closeStaleCycles } from "../../src/builtin/cycle.js";
import type { CycleCloseResult } from "../../src/contract.js";
import { RECENT_CYCLES } from "../../src/cycle/reflection.js";
import { makeConfig, makeCtx } from "../helpers/runner.js";

const mocks = vi.hoisted(() => ({ sendNotifications: vi.fn() }));

vi.mock("../../src/status/notify.js", () => ({ sendNotifications: mocks.sendNotifications }));

const RUN_ID = "01K6PZ3T8Q4M2N7R9S5V1W3X6Y";
const NOW = new Date("2027-01-19T00:05:00+09:00");
/** 古い順に続けて並ぶ周（月曜始まり 3 日・木曜始まり 4 日） */
const MON = ["C-2027-01-11", "2027-01-11T00:00:00+09:00", "2027-01-14T00:00:00+09:00"] as const;
const THU = ["C-2027-01-14", "2027-01-14T00:00:00+09:00", "2027-01-18T00:00:00+09:00"] as const;

const STATUS = { region: "ap-northeast-1", linkBase: "http://127.0.0.1:3200" } as NonNullable<ReturnType<typeof makeConfig>["status"]>;

const closed = (reflected: Partial<CycleCloseResult> = {}): CycleCloseResult => ({
  reflectedFromProposals: 0,
  reflectedFromKeywords: 0,
  stuck: { no_proposal: 1, pr_not_approved: 0, awaiting_review: 0, not_executed: 0, not_deployed: 0 },
  ...reflected,
});

const signal = new AbortController().signal;

function setup(options: { status?: boolean; cycles?: (readonly [string, string, string])[] } = {}) {
  const ctx = makeCtx(makeConfig({ status: options.status === false ? null : STATUS }));
  for (const [id, startsAt, endsAt] of options.cycles ?? [MON, THU]) ctx.cycles.openCycle(id, startsAt, endsAt, false);
  return ctx;
}

const sentBody = (): string => (mocks.sendNotifications.mock.calls[0]![0] as { body: string }[])[0]!.body;

beforeEach(() => {
  mocks.sendNotifications.mockReset().mockResolvedValue({ ok: true });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("周の閉じ方（正常系）", () => {
  it("古い周から閉じ、0 件が 2 ループ続いた新しい方だけが知らせの対象になる", async () => {
    const ctx = setup({ status: false });
    const notes = await closeStaleCycles(ctx, signal, RUN_ID, NOW);
    expect(notes).toHaveLength(2);
    expect(notes[0]).toContain("C-2027-01-11 を閉じた");
    expect(notes[0]).toContain("反映 0 件（1 ループ目なので知らせない）");
    expect(notes[1]).toContain("C-2027-01-14 を閉じた");
    expect(notes[1]).toContain("知らせの設定が無い");
  });

  it("2 ループ続けて 0 件なら、知らせを 1 通だけ送る", async () => {
    const ctx = setup();
    const notes = await closeStaleCycles(ctx, signal, RUN_ID, NOW);
    expect(notes[1]).toContain("反映 0 件の知らせを送った");
    expect(mocks.sendNotifications).toHaveBeenCalledTimes(1);
    expect((mocks.sendNotifications.mock.calls[0]![0] as { subject: string }[])[0]!.subject).toBe("[ComeGin 改善ループ] 2 ループ続けて反映できなかった");
    expect(sentBody()).toContain("2 ループ続けて反映が 0 件だった");
    expect(sentBody()).toContain("C-2027-01-14（2027-01-14 から 4 日）");
    expect(sentBody()).toContain("http://127.0.0.1:3200/cycle/C-2027-01-14");
  });

  it.each([
    ["E-13 由来", { reflectedFromProposals: 1 }],
    ["キーワード由来", { reflectedFromKeywords: 1 }],
  ])("直前の周に %s の反映があれば送らない", async (_label, reflected) => {
    const ctx = setup();
    ctx.cycles.closeCycle(MON[0], closed(reflected));
    const notes = await closeStaleCycles(ctx, signal, RUN_ID, NOW);
    expect(notes).toEqual([expect.stringContaining("反映 0 件（1 ループ目なので知らせない）")]);
    expect(mocks.sendNotifications).not.toHaveBeenCalled();
  });
});

describe("周を閉じる対象", () => {
  describe("正常系", () => {
    it("反映を数える周の数（RECENT_CYCLES）の範囲にある、閉じていない古い周も閉じる", async () => {
      // 21 周より前の周（画面を長く開かなかった後など）も、数える範囲にある限り閉じる
      const day = 24 * 60 * 60 * 1000;
      const first = Date.parse("2026-10-01T00:00:00+09:00");
      const cycles = Array.from({ length: RECENT_CYCLES }, (_, index) => {
        const startsAt = new Date(first + index * 3 * day).toISOString();
        return [`C-${startsAt.slice(0, 10)}`, startsAt, new Date(first + (index + 1) * 3 * day).toISOString()] as const;
      });
      const ctx = setup({ status: false, cycles });
      const notes = await closeStaleCycles(ctx, signal, RUN_ID, NOW);
      expect(notes).toHaveLength(RECENT_CYCLES);
    });
  });
});

describe("周の閉じ方（異常系）", () => {
  const skippedNote = "反映 0 件（1 ループ目なので知らせない）";
  const close = async (ctx: ReturnType<typeof setup>): Promise<string> =>
    closeCycleAndNotify(ctx, ctx.cycles.getCycle(THU[0])!, signal, RUN_ID);

  it("入力: 直前の周の行が無ければ送らない", async () => {
    const ctx = setup({ cycles: [THU] });
    await expect(close(ctx)).resolves.toContain(skippedNote);
    expect(mocks.sendNotifications).not.toHaveBeenCalled();
  });

  it("入力: 直前の周がまだ閉じていなければ送らない", async () => {
    const ctx = setup();
    await expect(close(ctx)).resolves.toContain(skippedNote);
    expect(mocks.sendNotifications).not.toHaveBeenCalled();
  });

  it("入力: 終わりがこの周の始まりと一致しない周は、直前の周とみなさない", async () => {
    const ctx = setup({ cycles: [["C-2027-01-07", "2027-01-07T00:00:00+09:00", "2027-01-11T00:00:00+09:00"], THU] });
    ctx.cycles.closeCycle("C-2027-01-07", closed());
    await expect(close(ctx)).resolves.toContain(skippedNote);
    expect(mocks.sendNotifications).not.toHaveBeenCalled();
  });

  it("サーバ: 知らせを送れなかったら、理由を要約に残す", async () => {
    mocks.sendNotifications.mockResolvedValue({ ok: false, reason: "throttled" });
    const ctx = setup();
    ctx.cycles.closeCycle(MON[0], closed());
    await expect(close(ctx)).resolves.toContain("反映 0 件の知らせを送れなかった（throttled）");
  });
});
