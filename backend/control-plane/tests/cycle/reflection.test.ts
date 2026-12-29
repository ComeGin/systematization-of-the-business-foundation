// 版を含む配信の判定（includingDeploy）と反映の記録（markReflections）の、配布物（distributable）の分。
// 配信の項目とスナップショットは :memory: の E-15 と kv に置く。
import { describe, expect, it } from "vitest";
import { SNAPSHOT_KEY, itemSnapshotKey } from "../../src/builtin/published-article-check.js";
import type { CycleItem, CycleItemPreview } from "../../src/contract.js";
import { countReflection, includingDeploy, listRecentItems, markReflections } from "../../src/cycle/reflection.js";
import { makeConfig, makeCtx } from "../helpers/runner.js";

const SITE = "https://comegin.example";
const ARTICLE = `${SITE}/blog/kiroku/`;
const DRAFTED = "2020-01-02T10:00:00+09:00";
const PUBLISHED = "2020-01-03T10:00:00+09:00";
const CYCLE = "C-2026-12-21";

const distributablePreview: CycleItemPreview = {
  kind: "distributable",
  documentId: "doc1",
  slug: "kiroku",
  titleText: "記録の下書きを助ける Plugin",
  description: "説明",
  markdown: "本文",
  coverUrl: "https://cms.example.com/uploads/cover.png",
  draftUpdatedAt: DRAFTED,
  theme: "care-plan",
  version: 2,
  reader: "welfare_partner",
  pluginChanged: true,
  assets: [],
  lostKinds: [],
  plugin: null,
};

const snapshotOf = (publishedAt: string) => JSON.stringify([{ documentId: "doc1", slug: "kiroku", publishedAt, updatedAt: publishedAt }]);

/** 配布物の項目を置く。state の executed は「実行した」を押して配信を待っている形 */
function setup(state: "executed" | "confirmed" = "confirmed") {
  const ctx = makeCtx(makeConfig({ siteUrl: SITE }));
  ctx.cycles.openCycle(CYCLE, "2020-01-01T00:00:00+09:00", "2099-01-01T00:00:00+09:00", false);
  const created = ctx.cycles.upsertItem({
    cycleId: CYCLE,
    kind: "distributable",
    stage: "draft",
    sourceRef: "PRP-2026-0010",
    proposalId: "PRP-2026-0010",
    title: "配布物",
    summary: "配布物",
    evidence: [],
    preview: distributablePreview,
    state: "awaiting_review",
  });
  if (state === "confirmed") {
    ctx.cycles.transition(created.itemId, ["awaiting_review"], "confirmed", "確かめた");
  } else {
    ctx.cycles.transition(created.itemId, ["awaiting_review"], "approved", null);
    ctx.cycles.transition(created.itemId, ["approved"], "executed", "実行した");
  }
  const item = (): CycleItem => ctx.cycles.getItem(created.itemId)!;
  const deps = { kv: ctx.kv, siteUrl: SITE };
  return { ctx, item, deps };
}

/** 確かめ済みの配信の項目を置く。snapshot が null なら項目のスナップショットを残さない */
function addDeploy(ctx: ReturnType<typeof setup>["ctx"], sourceRef: string, snapshot: string | null, changes: string[] = [ARTICLE]): CycleItem {
  const item = ctx.cycles.upsertItem({
    cycleId: CYCLE,
    kind: "deploy",
    stage: "deploy",
    sourceRef,
    proposalId: null,
    title: "配信",
    summary: "配信",
    evidence: [],
    preview: {
      kind: "deploy",
      commitSha: "abc",
      distPath: "dist",
      lighthouse: { performance: 1, accessibility: 1, bestPractices: 1, seo: 1 },
      changes,
      blocked: null,
    },
    state: "awaiting_review",
  });
  ctx.cycles.transition(item.itemId, ["awaiting_review"], "confirmed", "確かめた");
  if (snapshot !== null) ctx.kv.set(itemSnapshotKey(sourceRef), snapshot);
  return ctx.cycles.getItem(item.itemId)!;
}

const find = (s: ReturnType<typeof setup>) => includingDeploy(s.item(), listRecentItems(s.ctx.cycles), s.deps);

describe("includingDeploy（正常系）", () => {
  it("入力: changes に記事の URL があり、スナップショットの publishedAt が下書き以後の配信を返す", () => {
    const s = setup();
    const deploy = addDeploy(s.ctx, "deploy:1", snapshotOf(PUBLISHED));
    expect(find(s)?.itemId).toBe(deploy.itemId);
  });

  it("入力: 最後に確かめた配信は、項目のスナップショットが無ければ確かめた配信のスナップショットを読む", () => {
    const s = setup();
    const deploy = addDeploy(s.ctx, "deploy:1", null);
    s.ctx.kv.set(SNAPSHOT_KEY, snapshotOf(PUBLISHED));
    expect(find(s)?.itemId).toBe(deploy.itemId);
  });
});

describe("includingDeploy（異常系）", () => {
  it.each<[string, string | null, string[]]>([
    ["スナップショットの publishedAt が下書きより前の配信", snapshotOf("2019-12-01T10:00:00+09:00"), [ARTICLE]],
    ["changes に記事の URL が無い配信", snapshotOf(PUBLISHED), [`${SITE}/blog/betsu/`]],
    ["スナップショットに記事が無い配信", "[]", [ARTICLE]],
    ["スナップショットが読めない配信", "壊れた値", [ARTICLE]],
  ])("入力: %s は数えない", (_label, snapshot, changes) => {
    const s = setup();
    addDeploy(s.ctx, "deploy:1", snapshot, changes);
    expect(find(s)).toBeNull();
  });

  it("入力: 配信の項目が無ければ null", () => {
    expect(find(setup())).toBeNull();
  });

  it("入力: SITE_URL が無ければ null", () => {
    const s = setup();
    addDeploy(s.ctx, "deploy:1", snapshotOf(PUBLISHED));
    expect(includingDeploy(s.item(), listRecentItems(s.ctx.cycles), { kv: s.ctx.kv, siteUrl: null })).toBeNull();
  });

  it("入力: article・distributable でない項目は null", () => {
    const s = setup();
    const deploy = addDeploy(s.ctx, "deploy:1", snapshotOf(PUBLISHED));
    expect(includingDeploy(deploy, listRecentItems(s.ctx.cycles), s.deps)).toBeNull();
  });
});

describe("markReflections の distributable（正常系）", () => {
  const mark = (s: ReturnType<typeof setup>) =>
    markReflections(s.ctx.cycles, listRecentItems(s.ctx.cycles), { ...s.deps, github: null, issueNumber: null });

  it("入力: 含んだ配信の確かめた時刻を reflectedAt にし、E-13 を 1 件と数える", async () => {
    const s = setup();
    const deploy = addDeploy(s.ctx, "deploy:1", snapshotOf(PUBLISHED));
    await expect(mark(s)).resolves.toEqual(new Map([[deploy.itemId, ["PRP-2026-0010"]]]));
    expect(s.item().reflectedAt).toBe(deploy.updatedAt);
    const cycle = s.ctx.cycles.getCycle(CYCLE)!;
    expect(countReflection(listRecentItems(s.ctx.cycles), cycle)).toMatchObject({ reflectedFromProposals: 1, reflectedFromKeywords: 0 });
    // 2 回目は記録しない
    await expect(mark(s)).resolves.toEqual(new Map());
  });

  it("入力: 版を含む配信を待っている項目は記録せず、止まっている場所は not_executed", async () => {
    const s = setup("executed");
    addDeploy(s.ctx, "deploy:1", snapshotOf("2019-12-01T10:00:00+09:00"));
    await mark(s);
    expect(s.item().reflectedAt).toBeNull();
    const { stuck } = countReflection(listRecentItems(s.ctx.cycles), s.ctx.cycles.getCycle(CYCLE)!);
    expect(stuck).toMatchObject({ not_executed: 1, not_deployed: 0 });
  });
});

/** 配布物と同じ E-13 の支える記事を、確かめ済みで置く（下書きは doc2） */
function addSupport(s: ReturnType<typeof setup>): () => CycleItem {
  const created = s.ctx.cycles.upsertItem({
    cycleId: CYCLE,
    kind: "article",
    stage: "draft",
    sourceRef: "PRP-2026-0010#care-wage",
    proposalId: "PRP-2026-0010",
    title: "支える記事",
    summary: "支える記事",
    evidence: [],
    preview: {
      kind: "article",
      documentId: "doc2",
      slug: "care-wage",
      titleText: "支える記事",
      description: "説明",
      coverUrl: "https://cms.example.com/uploads/cover.png",
      bodyMarkdown: "本文",
      draftUpdatedAt: DRAFTED,
    },
    state: "awaiting_review",
  });
  s.ctx.cycles.transition(created.itemId, ["awaiting_review"], "confirmed", "確かめた");
  return () => s.ctx.cycles.getItem(created.itemId)!;
}

describe("markReflections の支える記事", () => {
  const SUPPORT_URL = `${SITE}/blog/care-wage/`;
  const both = JSON.stringify(
    [
      ["doc1", "kiroku"],
      ["doc2", "care-wage"],
    ].map(([documentId, slug]) => ({ documentId, slug, publishedAt: PUBLISHED, updatedAt: PUBLISHED })),
  );
  const mark = (s: ReturnType<typeof setup>) =>
    markReflections(s.ctx.cycles, listRecentItems(s.ctx.cycles), { ...s.deps, github: null, issueNumber: null });

  describe("正常系", () => {
    it("入力: 解説記事と支える記事を含む配信は、両方の reflectedAt を記録し、E-13 は 1 件だけ返す", async () => {
      const s = setup();
      const support = addSupport(s);
      const deploy = addDeploy(s.ctx, "deploy:1", both, [ARTICLE, SUPPORT_URL]);
      await expect(mark(s)).resolves.toEqual(new Map([[deploy.itemId, ["PRP-2026-0010"]]]));
      expect(s.item().reflectedAt).toBe(deploy.updatedAt);
      expect(support().reflectedAt).toBe(deploy.updatedAt);
      expect(countReflection(listRecentItems(s.ctx.cycles), s.ctx.cycles.getCycle(CYCLE)!).reflectedFromProposals).toBe(1);
    });
  });

  describe("異常系", () => {
    it("入力: 支える記事だけを含む配信は reflectedAt を記録するが、E-13 は返さない（applied_at の案内を出さない）", async () => {
      const s = setup("executed");
      const support = addSupport(s);
      const deploy = addDeploy(s.ctx, "deploy:1", both, [SUPPORT_URL]);
      await expect(mark(s)).resolves.toEqual(new Map());
      expect(support().reflectedAt).toBe(deploy.updatedAt);
    });
  });
});
