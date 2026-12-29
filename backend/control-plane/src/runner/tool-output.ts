// MCP の大きい応答（OpenSEO の調査・Strapi の一覧）を、エージェントに渡す前に縮める（PostToolUse フック）。
//
// なぜ: Claude Code は、MCP の応答が上限（既定で約 25,000 トークン）を超えると、本文の代わりに退避先のファイルのパスを渡す。
// 退避先は作業場の外で、エージェントは読めない（hooks.ts）。research_keywords は 5 シードで約 45 万文字あり、費用を払った結果がまるごと読めなかった。
// 大きさの大半は、使わない月別の推移（trend）と、SERP の転送 URL。上流（middleware/open-seo-main）は書き換えず、ここで落とす。
// Strapi の一覧は 1 件ごとに画像の情報・本文・構成案が丸ごと入り、記事 8 件・企画 9 件で上限を超えた。一覧は「あるか・どれか」を見るためのもので、中身は get_ で読む。
import type { HookCallback, HookJSONOutput, PostToolUseHookInput } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

const RESEARCH = "mcp__openseo__research_keywords";
const SERP = "mcp__openseo__get_serp_results";
/** Strapi の一覧のツールと、一覧では省く長い項目（中身を読むツールの名前つき） */
const STRAPI_LISTS: ReadonlyMap<string, { field: string; readWith: string } | null> = new Map([
  ["mcp__strapi-prod__list_article", { field: "blocks", readWith: "get_article" }],
  ["mcp__strapi-prod__list_content-plan", { field: "outline", readWith: "get_content-plan" }],
  ["mcp__strapi-prod__list_keyword", null],
]);
/** 一覧からいつも落とす項目。createdBy・updatedBy には管理者の氏名とメールが入る */
const STRAPI_DROPPED: ReadonlySet<string> = new Set(["id", "createdBy", "updatedBy", "localizations", "locale"]);
const TARGET_TOOLS: ReadonlySet<string> = new Set([RESEARCH, SERP, ...STRAPI_LISTS.keys()]);

/** フックが元の応答を受け取れるようにする上限（トークン）。ここが低いと、フックに届く前にファイルへ退避される */
export const RAISED_MAX_MCP_OUTPUT_TOKENS = "1000000";
const MAX_DESCRIPTION = 80;

/** この縮小が要るエージェントか（上限を上げるのは、要るエージェントだけにする） */
export const usesLargeOutputTools = (tools: readonly string[]): boolean => tools.some((tool) => TARGET_TOOLS.has(tool));

const failed = z.object({ ok: z.literal(false), error: z.string() });
const researchSchema = z.object({
  results: z.array(
    z.union([
      z.object({
        seed: z.string(),
        ok: z.literal(true),
        rows: z.array(
          z.object({
            keyword: z.string(),
            searchVolume: z.number().nullish(),
            keywordDifficulty: z.number().nullish(),
            intent: z.string().nullish(),
          }),
        ),
      }),
      failed.extend({ seed: z.string() }),
    ]),
  ),
});
const serpSchema = z.object({
  results: z.array(
    z.union([
      z.object({
        keyword: z.string(),
        ok: z.literal(true),
        items: z.array(
          z.object({
            type: z.string().nullish(),
            rank: z.number().nullish(),
            title: z.string().nullish(),
            url: z.string().nullish(),
            domain: z.string().nullish(),
            description: z.string().nullish(),
          }),
        ),
      }),
      failed.extend({ keyword: z.string() }),
    ]),
  ),
});

const strapiListSchema = z.looseObject({ results: z.array(z.record(z.string(), z.unknown())) });

/** 1 行 1 件の表の値。区切りと改行を含めない。無い値は「-」（0 と取り違えないように） */
const cell = (value: string | number | null | undefined): string => {
  const text = String(value ?? "")
    .replace(/[\s|]+/g, " ")
    .trim();
  return text === "" ? "-" : text;
};
const row = (...values: (string | number | null | undefined)[]): string => values.map(cell).join(" | ");
const clip = (text: string | null | undefined): string => Array.from(text ?? "").slice(0, MAX_DESCRIPTION).join("");
/** Google の転送 URL（元のドメインが分からない） */
const isRedirect = (url: string | null | undefined): boolean => /^https?:\/\/(www\.)?google\.[a-z.]+\/(goto|url)\?/.test(url ?? "");

const section = (name: string, lines: string[]): string => `## ${cell(name)}（${lines.length} 件）\n${lines.join("\n")}`;
const failedSection = (name: string, error: string): string => `## ${cell(name)}: 失敗\n${cell(error)}`;

function parseJson(response: unknown): unknown {
  if (typeof response !== "string") return response;
  try {
    return JSON.parse(response);
  } catch {
    return null;
  }
}

/** 空（null・""・[]）はそのまま残し、中身があるときだけ省略の印にする（「空の記事」と取り違えさせない） */
const omitted = (value: unknown, readWith: string): unknown =>
  value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0)
    ? value
    : `（監視アプリが省略。空ではない。中身は ${readWith} で読む）`;

/** Strapi の一覧の 1 件。項目名と、残す値は変えない（定義が項目名で読む） */
function slimStrapiRow(source: Record<string, unknown>, long: { field: string; readWith: string } | null): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(source)
      .filter(([key]) => !STRAPI_DROPPED.has(key))
      .map(([key, value]) => {
        if (key === long?.field) return [key, omitted(value, long.readWith)];
        // 画像は、付いているか・どれかだけが分かればよい
        if (key === "cover" && typeof value === "object" && value !== null && "documentId" in value) return [key, { documentId: value.documentId }];
        return [key, value];
      }),
  );
}

/** 縮めた応答。対象のツールでない・想定の形でないときは null（元の応答をそのまま渡す） */
export function slimToolOutput(toolName: string, response: unknown): string | null {
  if (toolName === RESEARCH) {
    const parsed = researchSchema.safeParse(parseJson(response));
    if (!parsed.success) return null;
    return [
      "列: 語 | 月間検索数 | KD | 意図（- は値なし。月別の推移は監視アプリが省いた）",
      ...parsed.data.results.map((result) =>
        result.ok
          ? section(result.seed, result.rows.map((r) => row(r.keyword, r.searchVolume, r.keywordDifficulty, r.intent)))
          : failedSection(result.seed, result.error),
      ),
    ].join("\n\n");
  }
  if (toolName === SERP) {
    const parsed = serpSchema.safeParse(parseJson(response));
    if (!parsed.success) return null;
    return [
      "列: 順位 | 種類 | ドメイン | 題名 | 要旨 | URL（- は値なし。転送 URL でドメインの分からないものは - にした。要旨は監視アプリが短くした）",
      ...parsed.data.results.map((result) =>
        result.ok
          ? section(
              result.keyword,
              result.items.map((item) => {
                const known = !isRedirect(item.url);
                return row(item.rank, item.type, known ? item.domain : null, item.title, clip(item.description), known ? item.url : null);
              }),
            )
          : failedSection(result.keyword, result.error),
      ),
    ].join("\n\n");
  }
  const long = STRAPI_LISTS.get(toolName);
  if (long !== undefined) {
    const parsed = strapiListSchema.safeParse(parseJson(response));
    if (!parsed.success) return null;
    return JSON.stringify({ ...parsed.data, results: parsed.data.results.map((item) => slimStrapiRow(item, long)) });
  }
  return null;
}

/** Agent SDK の PostToolUse に渡すフック。形が変わって縮められなかったときは onUnexpected で知らせる */
export function createToolOutputSlimmer(onUnexpected?: (toolName: string) => void): HookCallback {
  return async (input): Promise<HookJSONOutput> => {
    const { tool_name: toolName, tool_response: response } = input as PostToolUseHookInput;
    if (!TARGET_TOOLS.has(toolName)) return {};
    const slim = slimToolOutput(toolName, response);
    if (slim === null) {
      onUnexpected?.(toolName);
      return {};
    }
    return { hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: slim } };
  };
}
