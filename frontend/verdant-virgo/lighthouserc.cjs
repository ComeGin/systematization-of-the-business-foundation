// Lighthouse CI 設定。
// package.json が "type": "module" のため、require() で読み込む LHCI には
// .js ではなく .cjs で渡す必要がある。
// https://github.com/GoogleChrome/lighthouse-ci/blob/main/docs/configuration.md

// dev サーバー (astro dev) が 4321 を使うため、preview は 4322 に固定する。
// 同一ポートだと Astro が衝突を避けて別ポートへ退避し、LHCI が dev サーバーを
// 誤計測してしまう。
const PORT = 4322;

const fs = require("node:fs");
const path = require("node:path");

const dist = path.join(__dirname, "dist");

// dist/blog/<slug>/index.html のある記事（一覧の page・category は除く）の slug を名前順で返す。
// pnpm lh は build の後に LHCI を起動するので、この設定を読む時点で dist はできている。
function articleSlugs() {
  const blogDir = path.join(dist, "blog");
  if (!fs.existsSync(blogDir)) return [];
  return fs
    .readdirSync(blogDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !["page", "category"].includes(d.name))
    .map((d) => d.name)
    .filter((name) => fs.existsSync(path.join(blogDir, name, "index.html")))
    .sort();
}

// 代表の記事を名前順で 1 本。記事が無ければ空にして、トップと一覧だけを測る（ビルド自体が記事 0 件で失敗する設計）。
function firstArticlePath() {
  return articleSlugs()
    .slice(0, 1)
    .map((slug) => `/blog/${slug}/`);
}

// 配布物の一覧 /tools/ と、配布ファイルのある記事（ダウンロードの枠 id="article-file" を持つ）を名前順で 1 本（2026-12-28）。
// どちらも配布ファイルのある公開記事が無ければ出来ないので、dist にあるときだけ測る。先頭の記事と同じなら重ねない。
function distributablePaths() {
  const tools = fs.existsSync(path.join(dist, "tools", "index.html")) ? ["/tools/"] : [];
  const slug = articleSlugs().find((s) => fs.readFileSync(path.join(dist, "blog", s, "index.html"), "utf8").includes('id="article-file"'));
  const article = slug && !firstArticlePath().includes(`/blog/${slug}/`) ? [`/blog/${slug}/`] : [];
  return [...tools, ...article];
}

module.exports = {
  ci: {
    collect: {
      // dist/ を配信するだけ。ビルドは npm script 側 (pnpm lh) で先に済ませる。
      // Astro 7.3 の preview は AI エージェントの環境を検出すると自動でバックグラウンドに回り、
      // ロック（.astro/preview.json）で 1 プロジェクト 1 つに制限する。LHCI が止められる前景で起動し、
      // a11y の検査（4323）と同時に動けるよう、検出を飛ばしてロックも読み書きしない。
      startServerCommand: `ASTRO_PREVIEW_BACKGROUND=1 pnpm exec astro preview --port ${PORT} --ignore-lock`,
      startServerReadyPattern: `localhost:${PORT}`,
      // トップ＋ブログ一覧＋代表記事 1 本（DD-05 の 2.6 の案 B）。
      // 記事の slug は Strapi の中身で変わるため固定せず、ビルド済みの dist/blog から 1 本選ぶ。
      // 無料相談（フォームのあるページ）も測る（2026-10-18。JIS X 8341-3 の改修の計画の検証 8）。
      // 配布物の一覧と、ダウンロードの枠のある記事 1 本は、dist にあるときだけ足す（distributablePaths）。
      url: [
        `http://localhost:${PORT}/`,
        `http://localhost:${PORT}/blog/`,
        `http://localhost:${PORT}/contact/`,
        ...[...firstArticlePath(), ...distributablePaths()].map((p) => `http://localhost:${PORT}${p}`),
      ],

      // 単発計測は数値がブレるため 5 回走らせて中央値を採用する。
      // 3 回では、機械の負荷（CPU のベンチマーク値が平常の 1/5 まで落ちる）で中央値ごと崩れた（2026-10-09）。
      // 判定の計測は、ほかの build・Lighthouse・ブラウザを止めた状態で回す。
      numberOfRuns: 5,

      settings: {
        // ゲスト OS に X サーバーがないため headless 必須。
        // 付けないと Chrome が "Missing X server or $DISPLAY" で即死する。
        chromeFlags: "--headless=new",
      },
    },

    assert: {
      assertions: {
        // performance は warn（2026-10-19。ADR-29）。動きと performance 0.9 がぶつかったら動きを優先する
        // ユーザーの決定（U-3・U-5）による。計測は続け、0.9 未満は警告として残す（ビルドは落とさない）。
        // 実ユーザーの体験は PostHog の CWV（LCP の p75）で見る（ADR-29 の見直しの条件）。
        "categories:performance": ["warn", { minScore: 0.9 }],
        // 本番ビルドの実測ベースラインは 0.98〜1.00（3 回計測）。十分な余裕があるため error に昇格済み。
        "categories:accessibility": ["error", { minScore: 0.9 }],
        "categories:best-practices": ["error", { minScore: 0.9 }],
        // SEO 対策が本設定の目的なので満点を死守ラインとする。
        "categories:seo": ["error", { minScore: 1 }],
      },
    },

    upload: {
      // 既定の temporary-public-storage はレポートを外部へ公開するため使わない。
      target: "filesystem",
      outputDir: "./.lighthouse",
    },
  },
};
