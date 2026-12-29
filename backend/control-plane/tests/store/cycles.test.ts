import { beforeEach, describe, expect, it } from "vitest";
import type { CycleItemKind } from "../../src/contract.js";
import { CycleStore } from "../../src/store/cycles.js";
import { memoryE15 } from "../helpers/store.js";

let cycles: CycleStore;
beforeEach(() => {
  cycles = new CycleStore(memoryE15());
  cycles.openCycle("C-2027-01-11", "2027-01-11T00:00:00+09:00", "2027-01-14T00:00:00+09:00", false);
});

function put(kind: CycleItemKind, sourceRef: string, proposalId: string | null) {
  cycles.upsertItem({
    cycleId: "C-2027-01-11",
    kind,
    stage: "draft",
    sourceRef,
    proposalId,
    title: "項目",
    summary: "項目",
    evidence: [],
    preview: { kind: "pending" },
  });
}

describe("CycleStore.listProposalIdsWithItems", () => {
  describe("正常系", () => {
    it("作用の項目がある E-13 の番号を返す", () => {
      put("distributable", "PRP-2026-0009", "PRP-2026-0009");
      put("article", "PRP-2026-0010", "PRP-2026-0010");
      expect(cycles.listProposalIdsWithItems()).toEqual(new Set(["PRP-2026-0009", "PRP-2026-0010"]));
    });

    it("配布物と支える記事の両方の項目がある E-13 は返す", () => {
      put("article", "PRP-2026-0009#care-wage", "PRP-2026-0009");
      put("distributable", "PRP-2026-0009", "PRP-2026-0009");
      expect(cycles.listProposalIdsWithItems()).toEqual(new Set(["PRP-2026-0009"]));
    });

    it("項目が無ければ空", () => {
      expect(cycles.listProposalIdsWithItems().size).toBe(0);
    });
  });

  describe("異常系", () => {
    it("入力: 支える記事の項目だけの E-13 は返さない（配布物のジョブが選べるままにする）", () => {
      put("article", "PRP-2026-0009#care-wage", "PRP-2026-0009");
      expect(cycles.listProposalIdsWithItems().size).toBe(0);
    });

    it("入力: 起票中の項目（proposal）と、E-13 に結びつかない項目は返さない", () => {
      put("proposal", "PRP-2026-0009", "PRP-2026-0009");
      put("article", "strapi:article:abc", null);
      expect(cycles.listProposalIdsWithItems().size).toBe(0);
    });
  });
});
