// テーマの記事の企画（E-03）の判定。Strapi・SQLite には繋がず、企画と項目は値で渡す。
import { describe, expect, it } from "vitest";
import type { CycleItem, CycleItemState } from "../../src/contract.js";
import { pickThemeForPlans, planItemStateOf, planNeedsOf, planPreviewOf, planStatusOf, planWaitingReason, queriesOf, supersededBy } from "../../src/cycle/theme-plans.js";
import { type Proposal, parseProposal } from "../../src/definitions/proposal.js";
import type { ContentPlan } from "../../src/integrations/strapi.js";
import { proposalText } from "../helpers/runner.js";

const PRP = "PRP-2026-0011";
const NEXT = "PRP-2026-0012";
const NONE = "企画を書くテーマが無い";

function proposal(id = PRP, options: { explainer?: boolean; version?: number; state?: string; query?: string } = {}): Proposal {
  const { explainer = true, version = 1, state = "approved", query = `解説 ${id}` } = options;
  const extra = explainer
    ? `  explainer: { query: ${query}, question: 問い 1 }\n  support_articles: [{ slug: support-a, query: 支える ${id}, question: 問い 2 }]\n`
    : "";
  const parsed = parseProposal(
    proposalText({ id, state, identifier: `distributable:care-plan@v${version}` })
      .replace("kind: technical_seo", "kind: distributable")
      .replace("  diff_ref: null", `${extra}  diff_ref: null`),
  );
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.value;
}

const plan = (phrase: string, overrides: Partial<ContentPlan> = {}): ContentPlan => ({
  documentId: "p1",
  phrase,
  monthlyVolume: 90,
  titleDraft: "題",
  outline: "構成",
  planState: "approved",
  articleDocumentId: null,
  articleSlug: null,
  updatedAt: "2026-12-29T00:00:00.000Z",
  ...overrides,
});

const NEEDS = planNeedsOf(proposal());
const [EXPLAINER, SUPPORT] = NEEDS as [(typeof NEEDS)[number], (typeof NEEDS)[number]];
const statuses = (explainer: string | null, support: string | null) => [
  planStatusOf(EXPLAINER, explainer === null ? [] : [plan(EXPLAINER.query, { planState: explainer })]),
  planStatusOf(SUPPORT, support === null ? [] : [plan(SUPPORT.query, { planState: support })]),
];

describe("planNeedsOf・queriesOf", () => {
  it("正常系: 解説記事（テーマの slug）と支える記事の順に返す", () => {
    expect(NEEDS).toEqual([
      { role: "explainer", slug: "care-plan", query: `解説 ${PRP}`, question: "問い 1" },
      { role: "support", slug: "support-a", query: `支える ${PRP}`, question: "問い 2" },
    ]);
    expect(queriesOf([proposal(), proposal()])).toEqual([`解説 ${PRP}`, `支える ${PRP}`]);
  });

  it("空入力: change.explainer の無い E-13 と改訂は空", () => {
    expect(planNeedsOf(proposal(PRP, { explainer: false }))).toEqual([]);
    expect(planNeedsOf(proposal(PRP, { explainer: false, version: 2 }))).toEqual([]);
  });
});

describe("planStatusOf・planWaitingReason", () => {
  describe("正常系", () => {
    it("同じ語句の企画が複数あれば、承認済み・新しいものを選ぶ", () => {
      const plans = [
        plan(EXPLAINER.query, { documentId: "back", planState: "sent_back" }),
        plan(EXPLAINER.query, { documentId: "old" }),
        plan(EXPLAINER.query, { documentId: "new", updatedAt: "2026-12-30T00:00:00.000Z" }),
        plan(EXPLAINER.query, { documentId: "draft", planState: "drafted", updatedAt: "2026-12-31T00:00:00.000Z" }),
      ];
      expect(planStatusOf(EXPLAINER, plans)).toMatchObject({ state: "approved", plan: { documentId: "new" } });
    });

    it("承認済みで記事が無ければ、待つ理由は無い", () => {
      expect(planWaitingReason(planStatusOf(EXPLAINER, [plan(EXPLAINER.query)]))).toBeNull();
    });

    it("解説記事は、同じ slug の記事が結ばれていても通す（続きから）", () => {
      expect(planWaitingReason(planStatusOf(EXPLAINER, [plan(EXPLAINER.query, { articleDocumentId: "a1", articleSlug: "care-plan" })]))).toBeNull();
    });
  });

  describe("異常系", () => {
    it.each([
      ["別の語句の企画だけ", [plan("別の語")], "まだ無い"],
      ["drafted", [plan(SUPPORT.query, { planState: "drafted" })], "承認待ち"],
      ["pending_approval", [plan(SUPPORT.query, { planState: "pending_approval" })], "承認待ち"],
      ["sent_back", [plan(SUPPORT.query, { planState: "sent_back" })], "差し戻されている"],
      ["記事が結ばれている", [plan(SUPPORT.query, { articleDocumentId: "a1", articleSlug: "support-a" })], "もう記事が結ばれている"],
    ])("入力: %sなら、支える記事を待たせる理由を返す", (_label, plans, reason) => {
      expect(planWaitingReason(planStatusOf(SUPPORT, plans))).toContain(reason);
    });
  });
});

describe("supersededBy", () => {
  const same = (id: string, state = "approved") => proposal(id, { query: "同じ語句", state });

  it("正常系: 同じ語句の後の承認済みの E-13 のうち、番号の最も大きいもの", () => {
    const all = [same(PRP), same(NEXT), same("PRP-2026-0013", "applied"), proposal("PRP-2026-0014")];
    expect(all.map((entry) => supersededBy(entry, all))).toEqual(["PRP-2026-0013", "PRP-2026-0013", null, null]);
  });

  it("入力: 後の E-13 が承認前・却下なら、前のものを止めない", () => {
    expect(supersededBy(same(PRP), [same(PRP), same(NEXT, "draft"), same("PRP-2026-0013", "rejected")])).toBeNull();
  });

  it("空入力: change.explainer の無い E-13 どうしは、同じ語句とみなさない", () => {
    const old = proposal(PRP, { explainer: false });
    expect(supersededBy(old, [old, proposal(NEXT, { explainer: false })])).toBeNull();
  });
});

describe("pickThemeForPlans", () => {
  const cyclesOf = (states: Record<string, CycleItemState> = {}) => ({
    findItem: (_kind: string, ref: string) => (states[ref] ? ({ state: states[ref] } as CycleItem) : null),
  });
  const pick = (proposals: Proposal[], plans: ContentPlan[] = [], states: Record<string, CycleItemState> = {}, manual = false) =>
    pickThemeForPlans(proposals, cyclesOf(states), plans, manual);

  describe("正常系", () => {
    it("番号の小さい E-13 から、企画の無い記事だけを渡す", () => {
      expect(pick([proposal(NEXT), proposal()], [plan(EXPLAINER.query, { planState: "drafted" })])).toMatchObject({ proposal: { proposal_id: PRP }, needs: [SUPPORT] });
    });

    it("手動の起動は、できていない E-13 をやり直す", () => {
      expect(pick([proposal()], [], { [PRP]: "failed_check" }, true)).toMatchObject({ proposal: { proposal_id: PRP }, needs: NEEDS });
    });
  });

  describe("異常系", () => {
    it("空入力: 企画がそろっていれば選ばない", () => {
      expect(pick([proposal()], NEEDS.map((need) => plan(need.query)))).toEqual({ skip: NONE });
      expect(pick([])).toEqual({ skip: NONE });
    });

    it.each(["draft", "review", "rejected", "applied"])("入力: 承認の欄が %s の E-13 は選ばない", (state) => {
      expect(pick([proposal(PRP, { state })])).toEqual({ skip: NONE });
    });

    it("入力: 定期の起動は 1 度起動した E-13 を選び直さず、できていないものを理由に残す", () => {
      expect(pick([proposal()], [], { [PRP]: "failed_check" })).toEqual({ skip: `${NONE}。止まっている E-13: ${PRP}（前回できていない。手で起動するとやり直す）` });
      expect(pick([proposal()], [], { [PRP]: "preparing" })).toEqual({ skip: NONE });
    });

    it("入力: 同じ語句の新しい E-13 があれば、古いほうの企画は書かない", () => {
      const query = "同じ語句";
      expect(pick([proposal(PRP, { query }), proposal(NEXT, { query })])).toMatchObject({ proposal: { proposal_id: NEXT } });
    });

    it("入力: 人が閉じたテーマは、手動の起動でも選ばない", () => {
      expect(pick([proposal()], [], { [PRP]: "rejected" }, true)).toEqual({ skip: NONE });
    });
  });
});

describe("planItemStateOf・planPreviewOf", () => {
  it.each([
    ["drafted", "drafted", "awaiting_review"],
    ["approved", "drafted", "awaiting_review"],
    ["approved", "approved", "confirmed"],
    ["approved", "sent_back", "confirmed"],
    ["approved", null, "confirmed"],
    ["sent_back", "approved", "rejected"],
    [null, "drafted", "failed_check"],
  ])("解説記事が %s・支える記事が %s なら %s", (explainer, support, state) => {
    expect(planItemStateOf(statuses(explainer, support)).state).toBe(state);
  });

  it("支える記事の企画だけができていなければ、理由に残す", () => {
    expect(planItemStateOf(statuses("approved", null)).reason).toContain("支える記事の企画ができていない");
    expect(planItemStateOf(statuses("approved", "sent_back")).reason).toBeNull();
  });

  it("中身: 企画のある記事だけを出し、文字は伏せ字を通し、長い構成案は切り詰める", () => {
    const [status] = [planStatusOf(EXPLAINER, [plan(EXPLAINER.query, { outline: "あ".repeat(20_001) })]), planStatusOf(SUPPORT, [])];
    const preview = planPreviewOf([status!, planStatusOf(SUPPORT, [])], "https://cms.example.com", (text) => text.replace("題", "＊"));
    expect(preview.plans).toHaveLength(1);
    expect(preview.plans[0]!.titleDraft).toBe("＊");
    expect(preview.plans[0]!.outline).toMatch(/^あ{20000}…/);
  });
});
