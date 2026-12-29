// 支える記事（承認済みの E-13 の change.support_articles）の選び方。記録は :memory: の SQLite、外部には繋がない。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CycleItemKind, CycleItemState, RunRecord } from "../../src/contract.js";
import { explainerStateOf, isSupportRef, pickSupportArticle, SUPPORT_TARGET_PREFIX, supportBlocked, supportRef } from "../../src/cycle/support.js";
import { type Proposal, parseProposal } from "../../src/definitions/proposal.js";
import type { ContentPlan } from "../../src/integrations/strapi.js";
import { memoryStores, proposalText } from "../helpers/runner.js";

const PRP = "PRP-2026-0009";
const NEXT = "PRP-2026-0010";
const ARTICLE = {
  slug: "care-wage-allowance-requirements",
  query: "処遇改善加算 要件",
  question: "どの区分の要件を満たせばよいか",
};
const PLAN = "abcdefghij0123456789";
const CREATED = "created:article=abcdefghij0123456789";
const NONE = "支える記事を作れる E-13 が無い";

let stores: ReturnType<typeof memoryStores>;
beforeEach(() => {
  stores = memoryStores();
});

/** 配布物の新規（@v1）の E-13。既定は承認済みで、支える記事が 1 件ある */
function proposal(id = PRP, options: { state?: string; supports?: (typeof ARTICLE)[]; explainer?: boolean } = {}): Proposal {
  const { state = "approved", supports = [ARTICLE], explainer = true } = options;
  const text = proposalText({ id, state, identifier: `distributable:theme-${id.slice(-4)}@v1` })
    .replace("kind: technical_seo", "kind: distributable")
    .replace("  diff_ref: null", `${explainer ? "  explainer: { query: 処遇改善加算 チェックリスト, question: 何を確かめればよいか }\n" : ""}  support_articles: ${JSON.stringify(supports)}\n  diff_ref: null`);
  const parsed = parseProposal(text);
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.value;
}

function item(kind: CycleItemKind, sourceRef: string, state: CycleItemState, proposalId = PRP) {
  stores.cycles.openCycle("C-2027-01-11", "2027-01-11T00:00:00+09:00", "2027-01-14T00:00:00+09:00", false);
  stores.cycles.upsertItem({
    cycleId: "C-2027-01-11",
    kind,
    stage: "draft",
    sourceRef,
    proposalId,
    title: "項目",
    summary: "項目",
    evidence: [],
    preview: { kind: "pending" },
    state,
  });
}

function run(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    runId: "01K6PZ3T8Q4M2N7R9S5V1W3X6Y",
    jobId: "cycle-distributable",
    agentName: "distributable-builder",
    builtin: null,
    trigger: "proposal",
    status: "finished",
    startedAt: "2027-01-11T10:00:00+09:00",
    finishedAt: "2027-01-11T10:20:00+09:00",
    outcome: "success",
    summary: "作った",
    summaryRedacted: false,
    targetIds: [PRP, CREATED],
    skipReason: null,
    failureClass: null,
    sdkSubtype: null,
    costUsd: null,
    ...overrides,
  };
}

/** 支える記事の企画。既定は承認済みで、記事はまだ無い */
const plan = (overrides: Partial<ContentPlan> = {}): ContentPlan => ({
  documentId: PLAN,
  phrase: ARTICLE.query,
  monthlyVolume: null,
  titleDraft: "題",
  outline: "構成",
  planState: "approved",
  articleDocumentId: null,
  articleSlug: null,
  updatedAt: "2027-01-12T00:00:00.000Z",
  ...overrides,
});

const pick = (proposals: Proposal[], runs: RunRecord[] = [], plans: ContentPlan[] = [plan()]) => pickSupportArticle(proposals, stores.cycles, runs, plans);
const pickedId = (result: ReturnType<typeof pick>) => ("skip" in result ? result : result.proposal.proposal_id);

describe("supportRef・isSupportRef", () => {
  describe("正常系", () => {
    it("項目の sourceRef は <proposal_id>#<slug> で、isSupportRef が見分ける", () => {
      const ref = supportRef(PRP, ARTICLE.slug);
      expect(ref).toBe(`${PRP}#${ARTICLE.slug}`);
      expect(isSupportRef(ref)).toBe(true);
      expect(SUPPORT_TARGET_PREFIX).toBe("support:");
    });
  });

  describe("異常系", () => {
    it.each(["", PRP, `${PRP}#`, `${PRP}#Care`, `${PRP}#a#b`, `${PRP}#a\n`, `x${PRP}#a`, "strapi:article:abc#a"])("入力: %j は支える記事の sourceRef でない", (ref) => {
      expect(isSupportRef(ref)).toBe(false);
    });
  });
});

describe("pickSupportArticle", () => {
  // 項目の createdAt は、既定の実行（10:00:00 に開始）の直後にする
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-11T10:00:01+09:00"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("正常系", () => {
    it.each(["awaiting_review", "approved", "executed", "confirmed"] as const)("配布物の項目が %s なら、実行の記録が無くても選ぶ", (state) => {
      item("distributable", PRP, state);
      expect(pick([proposal()])).toMatchObject({ proposal: { proposal_id: PRP }, article: ARTICLE, planId: PLAN });
    });

    it("配布物の項目が準備中でも、最後の実行が成功して記事を作っていれば選ぶ", () => {
      item("distributable", PRP, "preparing");
      expect(pickedId(pick([proposal()], [run()]))).toBe(PRP);
    });

    it("前の実行が失敗でも、最後の実行が成功なら選ぶ", () => {
      item("distributable", PRP, "preparing");
      expect(pickedId(pick([proposal()], [run({ outcome: "failure", targetIds: [PRP] }), run()]))).toBe(PRP);
    });

    it("最後の実行は、ほかの E-13 の実行・ほかのエージェント・実行中のものを数えずに決める", () => {
      item("distributable", PRP, "preparing");
      const runs = [
        run(),
        run({ outcome: "failure", targetIds: [NEXT, PRP] }),
        run({ agentName: "content-writer", outcome: "failure", targetIds: [PRP] }),
        run({ status: "running", outcome: null, targetIds: [] }),
      ];
      expect(pickedId(pick([proposal()], runs))).toBe(PRP);
    });

    it("項目を作るより 60 秒前までに始まった実行は、その項目の実行として数える", () => {
      item("distributable", PRP, "preparing");
      expect(pickedId(pick([proposal()], [run({ startedAt: "2027-01-11T09:59:01+09:00" })]))).toBe(PRP);
    });

    it("並びによらず、番号の小さい E-13 から選ぶ", () => {
      item("distributable", PRP, "awaiting_review");
      item("distributable", NEXT, "awaiting_review", NEXT);
      expect(pickedId(pick([proposal(NEXT), proposal(PRP)]))).toBe(PRP);
    });

    it("入力: 承認の欄が applied（人が配信の後に付ける）の E-13 も選ぶ", () => {
      item("distributable", PRP, "confirmed");
      expect(pickedId(pick([proposal(PRP, { state: "applied" })]))).toBe(PRP);
    });

    it("先の E-13 の配布物がまだなら、次の E-13 を選ぶ", () => {
      item("distributable", NEXT, "confirmed", NEXT);
      expect(pickedId(pick([proposal(PRP), proposal(NEXT)]))).toBe(NEXT);
    });
  });

  describe("異常系", () => {
    it("空入力: E-13 が無ければ、待っている E-13 を書かずに見送る", () => {
      expect(pick([])).toEqual({ skip: NONE });
    });

    it("空入力: support_articles が空の E-13 は、配布物ができていても選ばない", () => {
      item("distributable", PRP, "confirmed");
      expect(pick([proposal(PRP, { supports: [] })])).toEqual({ skip: NONE });
    });

    it.each(["draft", "review", "rejected", "rolled_back"])("入力: 承認の欄が %s の E-13 は選ばない", (state) => {
      item("distributable", PRP, "confirmed");
      expect(pick([proposal(PRP, { state })])).toEqual({ skip: NONE });
    });

    it("入力: 支える記事の項目があれば、その状態によらず選び直さない", () => {
      item("distributable", PRP, "confirmed");
      item("article", supportRef(PRP, ARTICLE.slug), "rejected");
      expect(pick([proposal()])).toEqual({ skip: NONE });
    });

    it("入力: 配布物の項目が無ければ見送り、番号と理由を返す", () => {
      expect(pick([proposal()], [run()])).toEqual({ skip: `${NONE}。待っている E-13: ${PRP}（配布物の項目がまだ無い）` });
    });

    it.each([
      ["rejected", "配布物が差し戻し済み"],
      ["failed_check", "配布物の項目が確かめられなかった状態"],
    ] as const)("入力: 配布物の項目が %s なら見送る", (state, reason) => {
      item("distributable", PRP, state);
      expect(pick([proposal()], [run()])).toEqual({ skip: `${NONE}。待っている E-13: ${PRP}（${reason}）` });
    });

    it.each([
      ["終わった実行が無い", [], "配布物を作った実行が直近に無い"],
      ["最後の実行が失敗", [run(), run({ outcome: "failure", targetIds: [PRP] })], "配布物の最後の実行が成功していない"],
      ["最後の実行が一部の失敗", [run({ outcome: "partial" })], "配布物の最後の実行が成功していない"],
      ["最後の実行が成功でも記事が無い", [run({ targetIds: [PRP] })], "配布物の最後の実行が記事を作っていない"],
    ])("入力: 準備中で%sなら見送る", (_label, runs, reason) => {
      item("distributable", PRP, "preparing");
      expect(pick([proposal()], runs)).toEqual({ skip: `${NONE}。待っている E-13: ${PRP}（${reason}）` });
    });

    it("サーバ: 作り直した項目の実行が内部エラーで E-13 を残さず終わっていれば、項目より前の古い成功では選ばない", () => {
      item("distributable", PRP, "preparing");
      const runs = [run({ startedAt: "2027-01-10T10:00:00+09:00" }), run({ outcome: "failure", targetIds: [] })];
      expect(pick([proposal()], runs)).toEqual({ skip: `${NONE}。待っている E-13: ${PRP}（配布物を作った実行が直近に無い）` });
    });

    it("入力: 項目を作るより 60 秒を超えて前に始まった実行は数えない", () => {
      item("distributable", PRP, "preparing");
      expect(pickedId(pick([proposal()], [run({ startedAt: "2027-01-11T09:59:00+09:00" })]))).toMatchObject({ skip: expect.stringContaining("直近に無い") });
    });

    it("入力: change.explainer の無い E-13（企画の経路より前の形）は、配布物ができていても対象にしない", () => {
      item("distributable", PRP, "confirmed");
      expect(pick([proposal(PRP, { explainer: false })])).toEqual({ skip: NONE });
    });

    it.each([
      ["企画が無い", [], "支える記事の企画（処遇改善加算 要件）がまだ無い（cycle-content-plan が作る）"],
      ["企画が承認待ち", [plan({ planState: "drafted" })], "支える記事の企画（処遇改善加算 要件）が承認待ち（Strapi で plan_state を approved にする）"],
      ["企画に別の記事が結ばれている", [plan({ articleDocumentId: "a1", articleSlug: ARTICLE.slug })], "支える記事の企画（処遇改善加算 要件）にはもう記事が結ばれている"],
    ])("入力: %sなら見送り、理由を返す", (_label, plans, reason) => {
      item("distributable", PRP, "awaiting_review");
      expect(pick([proposal()], [], plans)).toEqual({ skip: `${NONE}。待っている E-13: ${PRP}（${reason}）` });
    });

    it("入力: 企画が差し戻された支える記事は書かず、待っている E-13 にも出さない", () => {
      item("distributable", PRP, "awaiting_review");
      expect(pick([proposal()], [], [plan({ planState: "sent_back" })])).toEqual({ skip: NONE });
    });

    it("入力: 待っている E-13 が複数あれば、番号順に並べる", () => {
      item("distributable", PRP, "rejected");
      expect(pick([proposal(NEXT), proposal(PRP)])).toEqual({
        skip: `${NONE}。待っている E-13: ${PRP}（配布物が差し戻し済み）・${NEXT}（配布物の項目がまだ無い）`,
      });
    });
  });
});

describe("explainerStateOf", () => {
  const SITE = "https://comegin.com";
  const state = (body: string, published = ["a"]) => explainerStateOf(body, "a", new Set(published), SITE);

  describe("正常系", () => {
    it.each([
      "詳しくは [解説](/blog/a/) を参照。",
      "[解説](https://comegin.com/blog/a/#x)",
      "[解説](/blog/a/?utm_source=x)",
      '[解説](/blog/a/ "解説記事")',
      "[解説 [PDF]](/blog/a/)",
      "[![図](https://cms.example.com/a.png)](/blog/a/)",
    ])("%s はリンクあり", (body) => {
      expect(state(body)).toEqual({ path: "/blog/a/", published: true, linked: true });
    });

    it("公開済みの slug にテーマが無ければ未公開", () => {
      expect(state("[解説](/blog/a/)", ["a-b"])).toEqual({ path: "/blog/a/", published: false, linked: true });
    });
  });

  describe("異常系", () => {
    it.each([
      ["別の記事", "[解説](/blog/a-b/)"],
      ["別のサイト", "[解説](https://example.com/blog/a/)"],
      ["ただの文字", "解説は /blog/a/ にある"],
      ["画像", "![解説](/blog/a/)"],
      ["コードの中", "`[解説](/blog/a/)`"],
      ["コードの囲みの中", "```md\n[解説](/blog/a/)\n```"],
      ["コメントの中", "<!-- [解説](/blog/a/) -->"],
    ])("入力: %sはリンクなし", (_label, body) => {
      expect(state(body).linked).toBe(false);
    });

    it("空入力: SITE_URL が無ければ、絶対 URL はリンクと数えない", () => {
      expect(explainerStateOf("[解説](https://comegin.com/blog/a/)", "a", new Set(), null).linked).toBe(false);
    });
  });
});

describe("supportBlocked", () => {
  const path = "/blog/theme-0009/";
  const preview = (explainer?: { path: string; published: boolean; linked: boolean }) => ({
    kind: "article" as const,
    documentId: "doc1",
    slug: ARTICLE.slug,
    titleText: "題",
    description: "説明",
    coverUrl: null,
    bodyMarkdown: "本文",
    ...(explainer ? { explainer } : {}),
  });
  const support = (explainer?: { path: string; published: boolean; linked: boolean }) =>
    supportBlocked({ sourceRef: supportRef(PRP, ARTICLE.slug), preview: preview(explainer) });

  describe("正常系", () => {
    it("解説記事が公開済みでリンクがあれば null", () => {
      expect(support({ path, published: true, linked: true })).toBeNull();
    });

    it("支える記事でない項目は、explainer が無くても null", () => {
      expect(supportBlocked({ sourceRef: PRP, preview: preview() })).toBeNull();
      expect(supportBlocked({ sourceRef: "strapi:article:abcdefghij0123456789", preview: preview() })).toBeNull();
    });
  });

  describe("異常系", () => {
    it("入力: 解説記事が未公開なら、公開を案内する", () => {
      expect(support({ path, published: false, linked: true })).toBe(
        `解説記事（${path}）がまだ公開されていない。先に解説記事を公開し、⑤ の cycle-collect を動かして中身が更新されてから OK を押す`,
      );
    });

    it("入力: 公開済みでもリンクが無ければ、リンクの追加を案内する", () => {
      expect(support({ path, published: true, linked: false })).toBe(
        `本文に解説記事（${path}）へのリンクが無い。Strapi の下書きにリンクを足し、⑤ の cycle-collect を動かして中身が更新されてから OK を押す`,
      );
    });

    it("空入力: explainer が欠けていれば未公開と同じに扱う", () => {
      expect(support()).toBe("解説記事がまだ公開されていない。先に解説記事を公開し、⑤ の cycle-collect を動かして中身が更新されてから OK を押す");
    });
  });
});
