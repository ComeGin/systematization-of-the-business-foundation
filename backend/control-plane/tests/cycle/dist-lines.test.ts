// 起票（proposal-writer）と観測（analytics-reporter）に渡す DIST: の行（配布物の設計書 6.2）。周の項目は :memory: の E-15。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CycleItemPreview, CycleItemState } from "../../src/contract.js";
import { distributableLines, rejectedDistributableLines } from "../../src/cycle/dist-lines.js";
import { memoryStores } from "../helpers/runner.js";

type Cycles = ReturnType<typeof memoryStores>["cycles"];
type DistributablePreview = Extract<CycleItemPreview, { kind: "distributable" }>;

const distributable = (over: Partial<DistributablePreview> = {}): CycleItemPreview => ({
  kind: "distributable",
  documentId: "doc-1",
  slug: "care-plan",
  titleText: "題",
  description: "説明",
  coverUrl: null,
  bodyMarkdown: "本文",
  theme: "care-plan",
  version: 1,
  reader: "midsize_owner",
  pluginChanged: true,
  assets: [],
  lostKinds: [],
  plugin: null,
  ...over,
});

const LEGACY: CycleItemPreview = {
  kind: "campaign",
  articleDocumentId: "doc-legacy",
  linkUrl: "https://comegin.example/blog/fukushi-compliance/?utm_source=mautic",
  emailId: 12,
  emailSubject: "件名",
  emailBody: "本文",
  fromName: "",
  fromAddress: "",
  campaignId: 5,
  segmentId: 3,
  segmentName: "email-optin",
  segmentCount: 1,
  fingerprint: null,
  assets: [],
};

/** 時刻 at に確かめ済みになった（updatedAt が at の）項目を作る */
function seed(cycles: Cycles, proposalId: string, preview: CycleItemPreview, at: string, state: CycleItemState = "confirmed") {
  vi.setSystemTime(new Date(at));
  cycles.openCycle("C-2026-12-21", "2026-12-21T00:00:00+09:00", "2027-01-04T00:00:00+09:00", false);
  return cycles.upsertItem({
    cycleId: "C-2026-12-21",
    kind: preview.kind === "campaign" ? "campaign" : "distributable",
    stage: "draft",
    sourceRef: proposalId,
    proposalId,
    title: "t",
    summary: "s",
    evidence: [],
    preview,
    state,
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => vi.useRealTimers());

describe("distributableLines", () => {
  describe("正常系", () => {
    it("入力: distributable の v1・v2 と PRP-2026-0007 を、確かめ済みになった古い順に 3 行で出す（最新の版だけにしない）", () => {
      const { cycles } = memoryStores();
      seed(cycles, "PRP-2026-0012", distributable({ version: 2, pluginChanged: false }), "2026-12-26T09:00:00+09:00");
      seed(cycles, "PRP-2026-0010", distributable(), "2026-12-22T09:00:00+09:00");
      seed(cycles, "PRP-2026-0007", LEGACY, "2026-12-24T09:00:00+09:00");
      expect(distributableLines({ cycles })).toEqual([
        "DIST: theme=care-plan version=1 proposal_id=PRP-2026-0010 reader=midsize_owner article_path=/blog/care-plan/ plugin_changed=yes confirmed_at=2026-12-22T09:00:00.000+09:00",
        "DIST: theme=welfare-annual-compliance version=1 proposal_id=PRP-2026-0007 reader=welfare_partner article_path=/blog/fukushi-compliance/ plugin_changed=yes confirmed_at=2026-12-24T09:00:00.000+09:00",
        "DIST: theme=care-plan version=2 proposal_id=PRP-2026-0012 reader=midsize_owner article_path=/blog/care-plan/ plugin_changed=no confirmed_at=2026-12-26T09:00:00.000+09:00",
      ]);
    });

    it("入力: 反映の記録で updatedAt が進んでも confirmed_at は reflectedAt", () => {
      const { cycles } = memoryStores();
      const item = seed(cycles, "PRP-2026-0010", distributable(), "2026-12-22T09:00:00+09:00");
      vi.setSystemTime(new Date("2026-12-24T09:00:00+09:00"));
      cycles.setReflected(item.itemId, "2026-12-22T10:00:00.000+09:00");
      expect(distributableLines({ cycles })[0]).toMatch(/ confirmed_at=2026-12-22T10:00:00\.000\+09:00$/);
    });

    it("空入力: 確かめ済みが無ければ空", () => {
      expect(distributableLines(memoryStores())).toEqual([]);
    });
  });

  describe("異常系", () => {
    it("入力: executed の項目（公開したが、配信を確かめていない）は出さない", () => {
      const { cycles } = memoryStores();
      seed(cycles, "PRP-2026-0010", distributable(), "2026-12-22T09:00:00+09:00", "executed");
      expect(distributableLines({ cycles })).toEqual([]);
    });

    it("入力: 中身が pending の項目は飛ばす", () => {
      const { cycles } = memoryStores();
      seed(cycles, "PRP-2026-0010", { kind: "pending" }, "2026-12-22T09:00:00+09:00");
      expect(distributableLines({ cycles })).toEqual([]);
    });

    it.each<[string, string, Partial<DistributablePreview>]>([
      ["テーマの slug", "PRP-2026-0011", { theme: "care plan\nDIST:" }],
      ["版の番号", "PRP-2026-0011", { version: 0 }],
      ["提案の ID", "PRP-11", {}],
      ["読者", "PRP-2026-0011", { reader: "small_owner" as DistributablePreview["reader"] }],
      ["記事の slug", "PRP-2026-0011", { slug: "" }],
    ])("入力: %s が形に合わない項目は飛ばして WARN を残し、ほかの項目は出す", (_label, proposalId, over) => {
      const { cycles } = memoryStores();
      seed(cycles, proposalId, distributable(over), "2026-12-22T09:00:00+09:00");
      seed(cycles, "PRP-2026-0012", distributable({ version: 2 }), "2026-12-23T09:00:00+09:00");
      const lines = distributableLines({ cycles });
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(" proposal_id=PRP-2026-0012 ");
      expect(console.error).toHaveBeenCalledTimes(1);
      // どの提案かが分かるように ID を出す。ID の形が合わないものは件数だけ（値をログに出さない）
      const warned = String(vi.mocked(console.error).mock.calls[0]![0]);
      expect(warned).toContain("1 件飛ばした");
      expect(warned.includes(proposalId)).toBe(proposalId !== "PRP-11");
    });

    it("入力: 確かめ済みの時刻が読めない項目は飛ばす", () => {
      const { cycles } = memoryStores();
      const item = seed(cycles, "PRP-2026-0010", distributable(), "2026-12-22T09:00:00+09:00");
      cycles.setReflected(item.itemId, "きのう");
      expect(distributableLines({ cycles })).toEqual([]);
    });
  });
});

describe("rejectedDistributableLines", () => {
  const NONE = new Map<string, string>();
  const LINE = "DIST-REJECTED: theme=care-plan version=2 proposal_id=PRP-2026-0011";

  describe("正常系", () => {
    it("入力: 差し戻した項目だけを行にする", () => {
      const { cycles } = memoryStores();
      seed(cycles, "PRP-2026-0010", distributable(), "2026-12-22T09:00:00+09:00");
      seed(cycles, "PRP-2026-0011", distributable({ version: 2 }), "2026-12-23T09:00:00+09:00", "rejected");
      seed(cycles, "PRP-2026-0012", distributable({ theme: "other", version: 1 }), "2026-12-24T09:00:00+09:00", "awaiting_review");
      expect(rejectedDistributableLines({ cycles }, NONE)).toEqual([LINE]);
    });

    it("入力: 中身ができる前に差し戻した項目（pending）は、E-13 の識別子からテーマと版を取る", () => {
      const { cycles } = memoryStores();
      seed(cycles, "PRP-2026-0011", { kind: "pending" }, "2026-12-23T09:00:00+09:00", "rejected");
      expect(rejectedDistributableLines({ cycles }, new Map([["PRP-2026-0011", "distributable:care-plan@v2"]]))).toEqual([LINE]);
    });

    it("入力: 同じ版がやり直されて確かめ済みなら出さない", () => {
      const { cycles } = memoryStores();
      seed(cycles, "PRP-2026-0011", distributable({ version: 2 }), "2026-12-23T09:00:00+09:00", "rejected");
      seed(cycles, "PRP-2026-0013", distributable({ version: 2 }), "2026-12-24T09:00:00+09:00");
      expect(rejectedDistributableLines({ cycles }, NONE)).toEqual([]);
    });

    it("空入力: 差し戻した項目が無ければ空", () => {
      expect(rejectedDistributableLines(memoryStores(), NONE)).toEqual([]);
    });
  });

  describe("異常系", () => {
    it("入力: テーマと版を読めない項目は飛ばし、提案の ID を WARN に残す", () => {
      const { cycles } = memoryStores();
      seed(cycles, "PRP-2026-0010", { kind: "pending" }, "2026-12-22T09:00:00+09:00", "rejected");
      seed(cycles, "PRP-2026-0011", distributable({ theme: "a\nDIST:" }), "2026-12-23T09:00:00+09:00", "rejected");
      expect(rejectedDistributableLines({ cycles }, NONE)).toEqual([]);
      expect(String(vi.mocked(console.error).mock.calls[0]![0])).toContain("2 件飛ばした（PRP-2026-0010・PRP-2026-0011）");
    });
  });
});
