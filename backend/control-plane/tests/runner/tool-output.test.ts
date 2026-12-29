// MCP の大きい応答の縮小（src/runner/tool-output.ts）。ネットワークには繋がない。
import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it, vi } from "vitest";
import { createToolOutputSlimmer, slimToolOutput, usesLargeOutputTools } from "../../src/runner/tool-output.js";

const RESEARCH = "mcp__openseo__research_keywords";
const SERP = "mcp__openseo__get_serp_results";
const trend = Array.from({ length: 12 }, (_, i) => ({ year: 2026, month: i + 1, searchVolume: 10 }));
const keywordRow = (keyword: string) => ({ keyword, searchVolume: 590, trend, cpc: null, competition: 0, keywordDifficulty: 0, intent: "informational" });
const run = (hook: HookCallback, tool_name: string, tool_response: unknown) =>
  hook({ hook_event_name: "PostToolUse", tool_name, tool_response } as never, undefined, { signal: new AbortController().signal });

describe("slimToolOutput", () => {
  describe("正常系", () => {
    it("research_keywords は語・検索数・KD・意図だけにする。5 シード × 150 行が 5 万文字に収まる", () => {
      const seeds = ["a", "b", "c", "d", "e"].map((seed) => ({
        seed,
        ok: true,
        rowCount: 150,
        rows: Array.from({ length: 150 }, (_, i) => keywordRow(`生産性向上推進体制加算 ${seed}${i}`)),
      }));
      const response = JSON.stringify({ results: seeds });
      const out = slimToolOutput(RESEARCH, response)!;
      expect(response.length).toBeGreaterThan(400_000);
      expect(out.length).toBeLessThan(50_000);
      expect(out).toContain("## a（150 件）\n生産性向上推進体制加算 a0 | 590 | 0 | informational");
      expect(out).not.toContain("year");
    });

    it("get_serp_results は転送 URL を落とし、そのドメイン（google.com）を値なしにする。実の URL は残す", () => {
      const items = [
        { type: "organic", rank: 2, title: "題 | 名\n続き", url: "https://google.com/goto?url=CAES&gsessionid=x", domain: "google.com", description: "あ".repeat(300) },
        { type: "organic", rank: 3, title: "様式", url: "https://www.mhlw.go.jp/a", domain: "www.mhlw.go.jp", description: null },
      ];
      const out = slimToolOutput(SERP, { results: [{ keyword: "加算 要件", ok: true, items }] })!;
      expect(out).toContain(`2 | organic | - | 題 名 続き | ${"あ".repeat(80)} | -`);
      expect(out).toContain("3 | organic | www.mhlw.go.jp | 様式 | - | https://www.mhlw.go.jp/a");
      expect(out).not.toContain("google.com");
    });

    it("Strapi の一覧は本文・画像の情報・作成者を落とし、ほかの項目とページの情報は変えない", () => {
      const article = {
        id: 1,
        documentId: "a1",
        title: "題",
        slug: "care-plan",
        blocks: [{ __component: "shared.rich-text", body: "本文".repeat(5000) }],
        cover: { documentId: "c1", formats: { large: { url: "https://cdn.example.com/x" } } },
        category: { documentId: "cat1" },
        createdBy: { firstname: "名", email: "admin@example.com" },
        updatedBy: { email: "admin@example.com" },
        localizations: [],
        locale: null,
        publishedAt: null,
        status: "draft",
      };
      const pagination = { page: 1, pageSize: 100, pageCount: 1, total: 1 };
      const out = slimToolOutput("mcp__strapi-prod__list_article", JSON.stringify({ results: [article], pagination }))!;
      expect(JSON.parse(out)).toEqual({
        results: [
          {
            documentId: "a1",
            title: "題",
            slug: "care-plan",
            blocks: "（監視アプリが省略。空ではない。中身は get_article で読む）",
            cover: { documentId: "c1" },
            category: { documentId: "cat1" },
            publishedAt: null,
            status: "draft",
          },
        ],
        pagination,
      });
    });

    it("企画の一覧は構成案だけを省き、状態・語句・記事との結びつきを残す", () => {
      const plan = { documentId: "p1", title_draft: "題", outline: "## 見出し", plan_state: "approved", keyword: { documentId: "k1" }, article: null };
      const out = JSON.parse(slimToolOutput("mcp__strapi-prod__list_content-plan", { results: [plan] })!);
      expect(out.results[0]).toEqual({ ...plan, outline: expect.stringContaining("get_content-plan で読む") });
    });

    it("対象のツールを持つエージェントだけを見分ける", () => {
      expect(usesLargeOutputTools(["Read", SERP])).toBe(true);
      expect(usesLargeOutputTools(["Read", "mcp__openseo__get_audit_issues"])).toBe(false);
    });
  });

  describe("異常系", () => {
    it("空入力: 0 件は 0 件と出し、値の無い項目は 0 でなく - にする", () => {
      expect(slimToolOutput(SERP, { results: [{ keyword: "k", ok: true, items: [] }] })).toContain("## k（0 件）");
      const rows = [{ keyword: "k", searchVolume: null, keywordDifficulty: null, intent: null }];
      expect(slimToolOutput(RESEARCH, { results: [{ seed: "s", ok: true, rows }] })).toContain("k | - | - | -");
    });

    it("空入力: Strapi の一覧の 0 件と、空の本文は、そのまま空で渡す", () => {
      expect(JSON.parse(slimToolOutput("mcp__strapi-prod__list_keyword", { results: [], pagination: { total: 0 } })!)).toEqual({ results: [], pagination: { total: 0 } });
      const out = JSON.parse(slimToolOutput("mcp__strapi-prod__list_article", { results: [{ documentId: "a", blocks: [], cover: null }] })!);
      expect(out.results[0]).toEqual({ documentId: "a", blocks: [], cover: null });
    });

    it("サーバ: 一部の失敗は、理由ごと残す（0 件と取り違えさせない）", () => {
      const out = slimToolOutput(RESEARCH, { results: [{ seed: "s", ok: false, error: "rate limited" }] });
      expect(out).toContain("## s: 失敗\nrate limited");
    });

    it("入力: 想定の形でなければ差し替えずに知らせる。ほかのツールは素通しする", async () => {
      const onUnexpected = vi.fn();
      const hook = createToolOutputSlimmer(onUnexpected);
      expect(await run(hook, RESEARCH, "Error: unauthorized")).toEqual({});
      expect(onUnexpected).toHaveBeenCalledWith(RESEARCH);
      expect(await run(hook, "mcp__strapi-prod__list_article", { error: "Forbidden" })).toEqual({});
      expect(await run(hook, "mcp__openseo__whoami", "{}")).toEqual({});
      expect(onUnexpected).toHaveBeenCalledTimes(2);
      expect(await run(hook, SERP, JSON.stringify({ results: [] }))).toMatchObject({
        hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: expect.stringContaining("列: 順位") },
      });
    });
  });
});
