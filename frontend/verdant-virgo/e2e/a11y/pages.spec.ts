// 全ルートを axe で検査する（計画書の V1・検証 2）。
// 初回訪問の状態（Cookie バナーの表示中）のまま測る。クリック・送信はしない。
// 結果は期待の前に .a11y/pages/ へ書き、globalTeardown（merge.ts）が summary.json にまとめる。
import { expect, test } from "../support/fixtures";
import { audit, brief, open } from "./axe";
import { NOT_FOUND_ROUTE, distRoutes, sitemapPaths } from "./routes";
import { publishedCases } from "../../src/modules/site-content/cases";

const routes = distRoutes();

// 第三者の iframe の中は検査から除く（部分適合の記述の対象。計画書の P-7・2026-10-18 の G-2。states.spec.ts の予約枠と同じ扱い）。
// 除くのは Cal.com の予約枠（BookingFrame の根の data-booking-state）に差し込まれた iframe だけで、外側の枠とページは検査する。
// 2026-11-19: モバイルの /contact/thanks/ で、読み込みの早さによっては iframe の中（時間枠の並び）まで数え、
// QC-a11y-serious が直しようのない 35 になって proposal-writer の検査 15 が UI の提案を止め続けた
const THIRD_PARTY_FRAMES = ["[data-booking-state] iframe"];

// トップの章（2026-12-18 の Task 10。設計書 §7・文言の一覧 GTM-01／RSN-01）。入口（アトリエ）は data-tone を持たない。
// 「ComeGin が支援した現場」（cases）は、掲載の許可をいただいた実績（publishedCases）があるときだけ出す
const TOP_CHAPTERS: readonly { id: string; tone: string | null }[] = [
  { id: "hero", tone: null },
  { id: "problems", tone: "night" },
  { id: "philosophy", tone: "deep" },
  { id: "promises", tone: "dawn" },
  { id: "reasons", tone: "morning" },
  { id: "loop", tone: "morning" },
  { id: "tools", tone: "morning" },
  { id: "services", tone: "day" },
  ...(publishedCases().length > 0 ? [{ id: "cases", tone: "day" }] : []),
  { id: "consult", tone: "day" },
];

/** 画面に見えている [data-autoplay] の数（display: contents の根は子の箱で測る。display: none の子は数えない） */
const autoplayInView = (page: Parameters<typeof open>[0]) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("[data-autoplay]")].filter((root) => {
      const boxes = getComputedStyle(root).display === "contents" ? [...root.children] : [root];
      return boxes.some((box) => {
        const r = box.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
      });
    }).length,
  );

test.describe("トップの章", () => {
  test.describe("正常系", () => {
    test("章の並び（[data-chapter] の id の順）と明るさ（data-tone）が設計書 §7 のとおり。入口の後は night → deep → dawn → morning → day の順に明るくなる", async ({
      page,
    }) => {
      await open(page, "/");
      const chapters = await page
        .locator("[data-chapter]")
        .evaluateAll((els) => els.map((el) => ({ id: el.id, tone: el.getAttribute("data-tone") })));
      expect(chapters).toEqual(TOP_CHAPTERS);
      // 章の番号は 1 から順に、章の数は出している章の数
      const numbers = await page.locator("[data-chapter]").evaluateAll((els) => els.map((el) => el.getAttribute("data-chapter")));
      expect(numbers).toEqual(TOP_CHAPTERS.map((_, i) => String(i + 1)));
      const total = String(TOP_CHAPTERS.length).padStart(2, "0");
      await expect(page.locator("#consult")).toContainText(`CHAPTER ${total} / ${total}`);
      // 明るさは戻らない（night < deep < dawn < morning < day）
      const order = ["night", "deep", "dawn", "morning", "day"];
      const ranks = chapters.filter((c) => c.tone).map((c) => order.indexOf(c.tone!));
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    });

    test("入口のほかの章は h2 を 1 つだけ持ち、aria-labelledby がその h2 を指す", async ({ page }) => {
      await open(page, "/");
      const heads = await page.locator("section[data-chapter]").evaluateAll((els) =>
        els.map((el) => ({
          id: el.id,
          h2: el.querySelectorAll("h2").length,
          labelled: document.getElementById(el.getAttribute("aria-labelledby") ?? "")?.tagName ?? null,
        })),
      );
      expect(heads).toEqual(TOP_CHAPTERS.filter((c) => c.id !== "hero").map((c) => ({ id: c.id, h2: 1, labelled: "H2" })));
    });

    test("上から下までスクロールする間、5 秒を超えて自動で動くもの（[data-autoplay]）は 1 画面に 2 つまで", async ({ page }) => {
      await open(page, "/");
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      const step = await page.evaluate(() => Math.round(innerHeight / 2));
      let most = 0;
      for (let y = 0; y <= height; y += step) {
        await page.evaluate((top) => window.scrollTo(0, top), y);
        await page.waitForTimeout(50);
        most = Math.max(most, await autoplayInView(page));
      }
      expect(most).toBeGreaterThan(0);
      expect(most).toBeLessThanOrEqual(2);
    });
  });
});

test.describe("全ルートの axe 検査", () => {
  test.describe("正常系", () => {
    test("sitemap の URL はすべて dist のルートにある", () => {
      const missing = sitemapPaths().filter((p) => !routes.includes(p));
      expect(missing).toEqual([]);
    });

    test("sitemap に /accessibility/ と /sitemap/ が載る（計画書の検証 1）", () => {
      expect(sitemapPaths()).toEqual(
        expect.arrayContaining(["/accessibility/", "/sitemap/"]),
      );
    });

    test("/accessibility/ の試験結果の表は、JIS の 38 基準と追加の 18 基準の行を持つ", async ({
      page,
    }) => {
      await open(page, "/accessibility/");
      // Mobile では表を隠して h3 のまとまりに組み替えるので、HTML にある表の行を数える
      const rows = await page
        .locator("table")
        .evaluateAll((tables) =>
          tables.map((t) => t.querySelectorAll("tbody tr").length),
        );
      expect(rows).toEqual([38, 18]);
      // 各行のセルの数が列の見出しの数とそろう（結果・注記が空でも空のセルを出す。ずれると注記が「結果」の列に入る）
      const misaligned = await page.locator("table").evaluateAll((tables) =>
        tables.flatMap((t) => {
          const columns = t.querySelectorAll("thead th").length;
          return [...t.querySelectorAll("tbody tr")]
            .filter((tr) => tr.querySelectorAll("th, td").length !== columns)
            .map(
              (tr) =>
                `${tr.querySelector("th, td")?.textContent?.trim()}: ${tr.querySelectorAll("th, td").length}/${columns}`,
            );
        }),
      );
      expect(misaligned).toEqual([]);
    });

    for (const route of routes) {
      test(`${route} に WCAG 2.2 AA までの違反が無い`, async ({
        page,
      }, testInfo) => {
        const { response, result } = await audit(
          page,
          testInfo,
          route,
          "default",
          () => open(page, route),
          THIRD_PARTY_FRAMES,
        );
        expect(response?.status()).toBe(200);
        expect(brief(result.violation_items)).toEqual([]);
      });
    }
  });

  test.describe("異常系", () => {
    test("サーバ: 存在しないパスで 404 ページが返り、違反が無い", async ({
      page,
    }, testInfo) => {
      const { response, result } = await audit(
        page,
        testInfo,
        NOT_FOUND_ROUTE,
        "default",
        () => open(page, NOT_FOUND_ROUTE),
      );
      expect(response?.status()).toBe(404);
      expect(brief(result.violation_items)).toEqual([]);
    });
  });
});
