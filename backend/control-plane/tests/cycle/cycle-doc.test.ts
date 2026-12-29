import { describe, expect, it } from "vitest";
import type { CycleItem } from "../../src/contract.js";
import { renderCycleDoc } from "../../src/cycle/cycle-doc.js";

const row = (startsAt: string, endsAt: string) => ({ cycleId: `C-${startsAt}`, startsAt: `${startsAt}T00:00:00+09:00`, endsAt: `${endsAt}T00:00:00+09:00`, manual: false, closedAt: null, close: null });

describe("周の書き出しの期間（正常系）", () => {
  it.each([
    ["2026-12-28", "2027-01-11", 14],
    ["2027-01-11", "2027-01-14", 3],
    ["2027-01-14", "2027-01-18", 4],
  ])("%s から %s の周は %i 日と書く", (startsAt, endsAt, days) => {
    expect(renderCycleDoc(row(startsAt, endsAt), [], [])).toContain(`- 期間: ${startsAt} から ${days} 日（JST。終わりは ${endsAt} の 0 時）`);
  });
});

describe("周の書き出しの支える記事（正常系）", () => {
  const cycle = row("2027-01-11", "2027-01-14");
  const item = (sourceRef: string, state: CycleItem["state"]): CycleItem => ({
    itemId: "01JITEM0000000000000000000",
    cycleId: cycle.cycleId,
    kind: "article",
    stage: "draft",
    sourceRef,
    proposalId: "PRP-2026-0009",
    title: "題",
    summary: "概要",
    evidence: [],
    preview: { kind: "pending" },
    state,
    stateReason: state === "rejected" ? "内容が違う" : null,
    createdAt: "2027-01-11T09:00:00+09:00",
    updatedAt: "2027-01-11T09:00:00+09:00",
    reflectedAt: null,
  });

  it("改修案の欄と差し戻しの行は「<PRP> の支える記事」と書く", () => {
    const support = item("PRP-2026-0009#care-wage", "rejected");
    const doc = renderCycleDoc(cycle, [support], [support]);
    expect(doc).toContain("| 記事 | PRP-2026-0009 の支える記事 | 題 | 差し戻し | — |");
    expect(doc).toContain("- PRP-2026-0009 の支える記事（記事・差し戻し）: 内容が違う");
  });

  it("支える記事でない項目は proposal_id だけを書く", () => {
    const other = item("PRP-2026-0009", "rejected");
    const doc = renderCycleDoc(cycle, [other], [other]);
    expect(doc).toContain("| 記事 | PRP-2026-0009 | 題 | 差し戻し | — |");
    expect(doc).not.toContain("支える記事");
  });
});
