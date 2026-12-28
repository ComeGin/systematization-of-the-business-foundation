// a11y の自動検査（pnpm a11y）で使う、ルートの一覧と出力先の定義。
// ルートは dist/**/*.html から作る（lighthouserc.cjs の firstArticlePath と同じ発想）。
// 公開済みの全記事・カテゴリ・ページ送り・noindex の画面も、ビルドされていれば自動で入る（計画書の P-1）。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
export const DIST_DIR = path.join(ROOT, "dist");

// preview のポート（計画書の P-8。4321 は dev、4322 は Lighthouse CI）
export const PORT = 4323;
export const BASE_URL = `http://localhost:${PORT}`;

// 結果の置き場所。.a11y/ 直下の *.json だけを builtin の a11y ジョブが作業ツリーへ写す
export const A11Y_DIR = path.join(ROOT, ".a11y");
export const PAGES_DIR = path.join(A11Y_DIR, "pages");
export const RUN_FILE = path.join(PAGES_DIR, "_run.json");
export const SUMMARY_FILE = path.join(A11Y_DIR, "summary.json");

// JIS X 8341-3:2016（= WCAG 2.0 の A/AA）に加え、WCAG 2.1/2.2 の AA で増えた基準も見る（計画書の U-4）
export const AXE_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22aa",
];

// 存在しないパス。preview が 404.html を 404 で返すことを異常系で確かめる
export const NOT_FOUND_ROUTE = "/__a11y-not-found__/";

// Playwright の projects の名前（playwright.config.ts と合わせる）
export const PROJECTS = ["desktop", "mobile"] as const;

/** dist の HTML からルート（末尾 /）を名前順で返す。404.html は除く（NOT_FOUND_ROUTE で検査する） */
export function distRoutes(): string[] {
  if (!fs.existsSync(DIST_DIR)) {
    throw new Error(
      "dist がありません。先に SITE_URL=https://comegin.com pnpm build を実行してください。",
    );
  }
  const routes: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      // シンボリックリンクはたどらない。_astro・.prerender は資産とビルドの中間物
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (entry.name === "_astro" || entry.name.startsWith(".")) continue;
        walk(full);
      } else if (entry.isFile() && entry.name === "index.html") {
        const rel = path
          .relative(DIST_DIR, path.dirname(full))
          .split(path.sep)
          .join("/");
        routes.push(rel ? `/${rel}/` : "/");
      }
    }
  };
  walk(DIST_DIR);
  if (routes.length === 0) {
    throw new Error(
      "dist に index.html が 1 件もありません。先に SITE_URL=https://comegin.com pnpm build を実行してください。",
    );
  }
  return routes.sort();
}

/** 記事のビルド済みの HTML の、最初の目次（nav[data-toc-track]）の中のリンクの数 */
export function tocLinkCount(route: string): number {
  const html = fs.readFileSync(
    path.join(DIST_DIR, route, "index.html"),
    "utf8",
  );
  const nav = /<nav\b[^>]*data-toc-track[^>]*>([\s\S]*?)<\/nav>/.exec(html);
  return nav ? (nav[1].match(/<a\b/g) ?? []).length : 0;
}

/**
 * ブログ記事の 1 本（dist にある /blog/<slug>/ を名前順に見て、最初に条件に合うもの。無ければ undefined）。
 * 開発の Strapi に残った E2E の記事（slug が e2e- で始まる。目次の項目が 1 つ）は除く。minToc を渡すと、目次のリンクがその数以上ある記事だけ。
 * 2026-12-20（最終レビューの直し 20）: pages.spec・forms.spec・motion-calm.spec がそれぞれ別の式で記事を選び、e2e- の記事に当たるものがあったので、ここにまとめた
 */
export function articleRoute(
  options: { minToc?: number } = {},
): string | undefined {
  return distRoutes().find(
    (route) =>
      /^\/blog\/(?!category\/|page\/|e2e-)[^/]+\/$/.test(route) &&
      (options.minToc === undefined || tocLinkCount(route) >= options.minToc),
  );
}

/** 配布ファイル（zip・PDF）のある記事の一覧。該当の記事が 0 件のビルドでは作られない */
export const TOOLS_ROUTE = "/tools/";

const readRoute = (route: string) =>
  fs.readFileSync(path.join(DIST_DIR, route, "index.html"), "utf8");

/** 配布ファイルの枠（ArticleDownloads の #article-file）のあるページか */
export const hasFileBox = (route: string): boolean =>
  /\sid="article-file"/.test(readRoute(route));

/** 配布ファイルの枠のある記事の 1 本（名前順。e2e- の記事は除く。無ければ undefined） */
export function fileArticleRoute(): string | undefined {
  return distRoutes().find(
    (route) =>
      /^\/blog\/(?!category\/|page\/|e2e-)[^/]+\/$/.test(route) &&
      hasFileBox(route),
  );
}

/**
 * 配布ファイルのある記事に、お知らせの登録の枠（OptinForm の島）があることを確かめる。無ければ理由を付けて落とす。
 * 枠の検査を飛ばしてよいのは、配布ファイルのある記事が無いときだけ（フォーム ID の渡し忘れを見逃さない）。
 * spec の読み込みでなく beforeEach で呼ぶ（読み込みで落とすと、ほかの検査まで動かなくなる）
 */
export function assertOptinForm(route: string): void {
  if (
    !/<astro-island\b[^>]*component-url="[^"]*OptinForm/.test(readRoute(route))
  )
    throw new Error(
      `配布ファイルのある記事 ${route} に、お知らせの登録の枠が無い（MAUTIC_FORM_ID_OPTIN を渡さずにビルドした、または枠を出す所〈blog/[slug].astro・OptinFormBlock.astro〉が壊れた）`,
    );
}

/** そのページのフッター（#site-footer）に /tools/ へのリンクがあるか（HTML から読む） */
export function footerLinksTools(route: string): boolean {
  const footer = /<footer\b[^>]*id="site-footer"[\s\S]*?<\/footer>/.exec(
    readRoute(route),
  );
  if (!footer) throw new Error(`${route} にフッター（#site-footer）が無い`);
  return /href="\/tools\/"/.test(footer[0]);
}

/** 記事の冒頭の高さの見積もりの材料（dist の HTML から読む） */
export interface ArticleOpening {
  route: string;
  /** h1 の文字数（空白を除く） */
  titleLength: number;
  /** h1 の上にカテゴリーのバッジがある（約 36px 下がる） */
  hasBadge: boolean;
  /** 要点の枠（[data-article-summary]）の文字数。枠が無ければ 0 */
  summaryLength: number;
}

const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, "");

/** 記事の 1 本の、冒頭（h1・バッジ・要点の枠）の材料 */
export function articleOpening(route: string): ArticleOpening {
  const html = fs.readFileSync(
    path.join(DIST_DIR, route, "index.html"),
    "utf8",
  );
  // 記事ヘッダー（<header> の直下）の h1 より前に要素があれば、それがカテゴリーのバッジ
  const header =
    /<article\b[\s\S]*?<header\b[^>]*>([\s\S]*?)<h1\b[^>]*>([\s\S]*?)<\/h1>/.exec(
      html,
    );
  const summary =
    /<section\b[^>]*data-article-summary[^>]*>([\s\S]*?)<\/section>/.exec(html);
  return {
    route,
    titleLength: header ? text(header[2]).length : 0,
    hasBadge: header ? /<[a-z]/i.test(header[1]) : false,
    summaryLength: summary ? text(summary[1]).length : 0,
  };
}

/**
 * 冒頭が高くなりやすい記事（最初の画面の検査に使う最悪の場合。重なりを除いて最大 3 本。記事が無ければ空）。
 * 高さは題名の折り返し・カテゴリーのバッジ（約 36px）・要点の行数で決まり、字数から 1 つの値には見積もれないので、性質の違う最悪を並べて全部測る:
 *   ① 題名が最も長い ② バッジがある記事の中で題名が最も長い ③ 要点が最も長い（同じなら題名の長さ → 名前順）
 * 対象は articleRoute と同じ（e2e- の記事は除く）。
 * 2026-12-21: 名前順の先頭の 1 本で測っていたため、開発の dist（題名が 20 字に満たない検証用の記事）では通り、
 * 本番の題名（30 字を超える）の main のチェックアウトで初めて落ちた。開発と本番で同じ条件の記事を選ぶようにした。
 * 本番で実測して最も高かったのは「バッジあり・32 字」の記事で、「34 字・バッジなし」より 64px 高かった（題名の長さだけでは選べない）
 */
export function tallOpeningArticleRoutes(): string[] {
  const candidates = distRoutes()
    .filter((route) =>
      /^\/blog\/(?!category\/|page\/|e2e-)[^/]+\/$/.test(route),
    )
    .map(articleOpening);
  const top = (
    list: ArticleOpening[],
    by: (a: ArticleOpening, b: ArticleOpening) => number,
  ) =>
    [...list].sort((a, b) => by(a, b) || a.route.localeCompare(b.route))[0]
      ?.route;
  const longestTitle = (a: ArticleOpening, b: ArticleOpening) =>
    b.titleLength - a.titleLength || b.summaryLength - a.summaryLength;
  const picked = [
    top(candidates, longestTitle),
    top(
      candidates.filter((c) => c.hasBadge),
      longestTitle,
    ),
    top(
      candidates,
      (a, b) =>
        b.summaryLength - a.summaryLength || b.titleLength - a.titleLength,
    ),
  ];
  return [...new Set(picked.filter((r): r is string => r !== undefined))];
}

/**
 * テンプレートごとに 1 本だけ選んだルート（名前順の先頭）。キーボードの一周など、1 ページの検査が重いものに使う。
 * 記事・カテゴリ・ページ送り・サービスの詳細は同じテンプレートなので 1 本にし、それ以外はすべて残す。
 */
export function templateRoutes(): string[] {
  const groups: [string, RegExp][] = [
    ["blog-category-page", /^\/blog\/category\/[^/]+\/page\/[^/]+\/$/],
    ["blog-category", /^\/blog\/category\/[^/]+\/$/],
    ["blog-page", /^\/blog\/page\/[^/]+\/$/],
    ["blog-article", /^\/blog\/(?!category\/|page\/)[^/]+\/$/],
    ["service", /^\/services\/[^/]+\/$/],
  ];
  const seen = new Set<string>();
  return distRoutes().filter((route) => {
    const group = groups.find(([, re]) => re.test(route))?.[0];
    if (!group) return true;
    if (seen.has(group)) return false;
    seen.add(group);
    return true;
  });
}

/** dist/sitemap-*.xml の <loc> のパス名を返す（sitemap-index.xml は除く） */
export function sitemapPaths(): string[] {
  const files = fs
    .readdirSync(DIST_DIR)
    .filter((name) => /^sitemap-\d+\.xml$/.test(name));
  return files.flatMap((name) => {
    const xml = fs.readFileSync(path.join(DIST_DIR, name), "utf8");
    return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
      (m) => new URL(m[1]).pathname,
    );
  });
}

/** ルートを結果のファイル名にする（/ → top、/blog/page/2/ → blog__page__2） */
export function slugOf(route: string): string {
  const trimmed = route.replace(/^\/+|\/+$/g, "");
  return trimmed ? trimmed.replace(/\//g, "__") : "top";
}
