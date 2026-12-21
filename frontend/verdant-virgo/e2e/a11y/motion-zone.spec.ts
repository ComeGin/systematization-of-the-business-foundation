// 動きの区分（motionZone）の検査。BaseLayout が <html data-motion-zone> に区分を出すこと。
//   story ＝ 既定（以前の A〈vivid〉と B〈calm〉。2026-12-16 にまとめた。motion の lib/zone.ts）/ quiet ＝ 規約・ポリシー（以前の C〈none〉）
// quiet のページも、ページ移動の Router（ClientRouter）の JS は読む（設計書 §6.5）。ヘッダーのナビ（React）は水和しない。
import { expect, test } from "../support/fixtures";
import { open } from "./axe";
import { NOT_FOUND_ROUTE } from "./routes";

const ZONES: [string, "story" | "quiet"][] = [
  ["/", "story"],
  ["/services/", "story"],
  ["/services/environment-setup/", "story"],
  ["/services/development/", "story"],
  ["/services/consulting/", "story"],
  ["/services/partnership/", "story"],
  ["/pricing/", "story"],
  ["/blog/", "story"],
  [NOT_FOUND_ROUTE, "story"],
  ["/legal/privacy/", "quiet"],
  ["/legal/tokushoho/", "quiet"],
];

test.describe("motionZone", () => {
  test.describe("正常系", () => {
    for (const [route, zone] of ZONES) {
      test(`${route} は ${zone}`, async ({ page }) => {
        await open(page, route);
        await expect(page.locator("html")).toHaveAttribute("data-motion-zone", zone);
      });
    }

    // R20: quiet のページのヘッダーは静的な <nav> だけ（MotionNav〈GooeyNav〉を水和しない）。
    // Desktop（md 以上かつ hover あり）は、ほかのページなら GooeyNav が水和する条件なので、ここで確かめる
    for (const route of ["/legal/privacy/", "/legal/tokushoho/"]) {
      // 2026-12-20（U5 の修正 1 回目）: 題名と skip の理由を今の作りに合わせた（本文の横スライドの島はあるが、Desktop では水和しない）
      test(`${route} のヘッダーは静的な nav だけ（ヘッダーに島が無い）で、Desktop では本文の島も水和せず React の chunk を読まない`, async ({
        page,
      }, testInfo) => {
        test.skip(
          testInfo.project.name !== "desktop",
          "Desktop だけ（GooeyNav が水和するのは md 以上かつ hover のとき。Mobile は本文の 3 列以上の表の横スライド〈SwipeCarousel〉が水和して React を読むのが設計どおりで、この検査の対象外）",
        );
        const bodies: Promise<{ url: string; body: string }>[] = [];
        page.on("response", (response) => {
          const url = response.url();
          if (!/\.js(\?|$)/.test(url)) return;
          bodies.push(
            response
              .text()
              .catch(() => "")
              .then((body) => ({ url, body })),
          );
        });
        await open(page, route);
        await page.waitForTimeout(1_000);
        // 2026-12-20（ユーザーの修正 U5）: /legal/privacy/ の 3 列以上の表は、スマホでだけ 1 行 1 枚のカードの横スライド（editorial の Swipe。
        // pages.spec の「/legal/privacy/: 3 列以上の表…」が Mobile で Carousel を確かめる）になり、HTML に SwipeCarousel の島が 2 つ入った。
        // 島は md:hidden の中で client:visible なので、Desktop では水和しない（React を読まない）。前の「ページに島が 0」は、その前の作りの前提。
        // ヘッダーに島が無いことと、ページの島がすべて水和していない横スライドだけであることを確かめる（下の chunk の検査も、そのまま React を読まないことを見る）
        await expect(page.locator("header astro-island")).toHaveCount(0);
        const islands = await page.locator("astro-island").evaluateAll((els) =>
          els.map((el) => ({
            component: (el.getAttribute("component-url") ?? "").replace(/^.*\/|\..*$/g, ""),
            hydrated: !el.hasAttribute("ssr"),
            inSwipe: !!el.closest("main [data-swipe]"),
            shown: el.closest("[data-swipe]")?.getClientRects().length !== 0,
          })),
        );
        for (const island of islands) {
          expect(island, "水和していない、Desktop では隠れた横スライドの島だけ").toEqual({ component: "SwipeCarouselIsland", hydrated: false, inSwipe: true, shown: false });
        }
        // ナビはほかのページと同じ名前・リンクで残る
        const nav = page.getByRole("navigation", { name: "メイン" });
        await expect(nav).toBeVisible();
        expect(await nav.getByRole("link").count()).toBeGreaterThan(0);
        const scripts = await Promise.all(bodies);
        // React の本体（react-dom・Astro の React の renderer）は、本番のビルドでもエラーの URL（react.dev/errors）を含む
        expect(
          scripts
            .filter(({ url, body }) => /GooeyNavIsland/.test(url) || body.includes("react.dev/errors"))
            .map(({ url }) => url),
          "React の chunk",
        ).toEqual([]);
      });
    }
  });
});
