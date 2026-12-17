import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// ページビューを自前で送らないこと（設計書 §6.7「計測」・計画の Global Constraints「計測」。2026-12-17 の Task 5）。
// ClientRouter のもとでは 1 回の移動で pushState が 1 回（e2e/a11y/router.spec.ts）。GA4 は拡張計測の「ブラウザの履歴の変更」、
// PostHog は defaults（'2026-05-30'）の capture_pageview: 'history_change' がそれを数える。自前で送ると二重に数える。
// ソースの文字列を読んで確かめる（posthog-js・gtag.js は開発・テストでは動かさないので、実際の送信は数えられない）。

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const POSTHOG_TS = "src/modules/analytics/lib/posthog.ts";
/** 調べる対象（src の中のスクリプトとページ・部品） */
const SOURCE_GLOB = "src/**/*.{ts,tsx,astro,js,mjs}";

/**
 * グロブに当たるファイル（ROOT からの相対パス）。0 本なら例外にする
 * （グロブの書き間違い・置き場所の移動で、調べる対象が空のまま素通りしないため）
 */
function sourceFiles(pattern: string): string[] {
  const files = fs.globSync(pattern, { cwd: ROOT }).sort();
  if (files.length === 0)
    throw new Error(`グロブ ${pattern} に当たるファイルが 0 本です`);
  return files;
}

const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

/** ページビューを手で送るコード（posthog の capture('$pageview')・gtag('event', 'page_view')）の箇所を返す */
function findManualPageviews(source: string): string[] {
  const q = "['\"`]";
  const patterns = [
    // posthog.capture('$pageview' …)・instance.capture(`$pageview` …)
    new RegExp(`\\.capture\\(\\s*${q}\\$pageview${q}`, "g"),
    // gtag('event', 'page_view' …)
    new RegExp(`gtag\\(\\s*${q}event${q}\\s*,\\s*${q}page_view${q}`, "g"),
  ];
  return patterns.flatMap((re) =>
    [...source.matchAll(re)].map((m) => m[0].replace(/\s+/g, " ")),
  );
}

/** posthog.init(...) の第 2 引数（設定のオブジェクト）の中身。見つからなければ null */
function posthogInitOptions(source: string): string | null {
  const start = /posthog\.init\(\s*[^,]+,\s*\{/.exec(source);
  if (!start) return null;
  // 開き括弧から、対応する閉じ括弧まで（入れ子の {} を数える）
  const open = start.index + start[0].length - 1;
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0)
      return source.slice(open, i + 1);
  }
  return null;
}

describe("ページビューの計測（自前で送らない）", () => {
  describe("正常系", () => {
    it("analytics/lib/posthog.ts の posthog.init は defaults: '2026-05-30' を持ち、capture_pageview を持たない（history_change に任せる）", () => {
      const options = posthogInitOptions(read(POSTHOG_TS));
      expect(options).not.toBeNull();
      expect(options).toMatch(/\bdefaults\s*:\s*['"]2026-05-30['"]/);
      expect(options).not.toMatch(/\bcapture_pageview\b/);
    });

    it("src の中に $pageview を capture するコードと gtag('event', 'page_view') を呼ぶコードが無い", () => {
      const files = sourceFiles(SOURCE_GLOB);
      // 解析のモジュールとページ移動の Router を含んでいる（対象のグロブが正しい）
      expect(files).toContain(POSTHOG_TS);
      expect(files).toContain(
        "src/modules/page-transition/components/Router.astro",
      );
      const found = files.flatMap((file) =>
        findManualPageviews(read(file)).map((hit) => `${file}: ${hit}`),
      );
      expect(found).toEqual([]);
    });

    it("検出: posthog.capture('$pageview') と gtag('event', 'page_view') を見つける", () => {
      const source = [
        "posthog.capture('$pageview');",
        'window.gtag("event", "page_view", { page_path: "/" });',
      ].join("\n");
      expect(findManualPageviews(source)).toHaveLength(2);
    });

    it("検出: 引用符の種類・空白・改行が違っても見つける", () => {
      const source = [
        "instance.capture(\n  `$pageview`,\n  { $current_url: url },\n);",
        "gtag( 'event' ,\n 'page_view' );",
      ].join("\n");
      expect(findManualPageviews(source)).toHaveLength(2);
    });

    it("検出: CTA などほかのイベント・config の呼び出し・ページビューの説明の文字列は数えない", () => {
      const source = [
        "posthog.capture('cta_clicked', { cta_id: id });",
        "gtag('config', measurementId, { allow_google_signals: false });",
        "gtag('event', 'generate_lead');",
        "// $pageview は PostHog の history_change が送る",
      ].join("\n");
      expect(findManualPageviews(source)).toEqual([]);
    });
  });

  describe("異常系", () => {
    it("空入力: 調べる対象のファイルが 0 本のグロブは例外にする（書き間違いで素通りしない）", () => {
      expect(() => sourceFiles("src/**/*.no-such-extension")).toThrow(/0 本/);
    });

    it("空入力: 空の文字列には何も見つけない", () => {
      expect(findManualPageviews("")).toEqual([]);
      expect(posthogInitOptions("")).toBeNull();
    });

    it("入力: posthog.init に capture_pageview があれば、その設定のオブジェクトに含まれる", () => {
      const options = posthogInitOptions(
        "posthog.init(token, {\n  defaults: '2026-05-30',\n  capture_pageview: false,\n});",
      );
      expect(options).toMatch(/\bcapture_pageview\b/);
    });

    it("入力: posthog.init が無いソースでは設定のオブジェクトを返さない", () => {
      expect(
        posthogInitOptions("posthog.capture('cta_clicked', {});"),
      ).toBeNull();
    });
  });
});
