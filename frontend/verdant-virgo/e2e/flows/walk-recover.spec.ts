// 移動が終わらなかったとき（astro:page-load が来ない）に、今のページが見えて押せる状態に戻る（2026-12-17 の Task 4 の修正ラウンド 1）。
// 移り始めると、Router（page-transition）は中身を溶かし（data-nav-out。body は押せない）、3D の層を画面に固定してカメラを歩かせる。
// これらは page-load で戻すが、page-load が来ない経路が 3 つある。どれも Router の recover() で戻す:
//   (a) 取得の後に preventDefault される（HTML でない同じオリジンの資源。記事本文の data-astro-reload の無い PDF のリンクなど）。
//       Astro は location.href に落ち、ダウンロードならページは離れない
//   (b) 移動の途中に、同じページの # への「戻る」で中断される（Astro は前の移動を abort するだけ）
//   (c) 落ちた先から bfcache で戻る（凍ったときの印のまま戻る）。Playwright の Chromium と dev サーバー（no-store）では
//       bfcache に載らないので、移動の途中の文書に pageshow（persisted: true）を送って確かめる
import type { Page, Route } from "@playwright/test";
import { expect, test } from "./support/fixtures";
import {
  expectSettled,
  headerLink,
  place,
  presetLive,
  waitLive,
} from "./support/walk";

const PDF_PATH = "/files/e2e-recover.pdf";

/** 3D が動くトップを開き、溶かす印が付くのを待てるようにしておく */
async function openLiveTop(page: Page) {
  await presetLive(page);
  await page.goto("/");
  await waitLive(page);
  expect(await place(page)).toBe("top");
}

/** 今のページの冒頭の枠に canvas が戻り、カメラがトップの場所にいる */
async function expectStageAtTop(page: Page) {
  await expect(
    page.locator('[data-place="top"] [data-stage-frame] #atelier-stage'),
  ).toHaveAttribute("data-stage-at", "frame");
  expect(await place(page)).toBe("top");
}

/** 行き先のページの取得を ms だけ遅らせる（移動の途中を作る）。中断で取り消されたら何もしない */
async function delay(page: Page, path: string, ms: number) {
  await page.route(`**${path}`, async (route: Route) => {
    if (route.request().resourceType() !== "fetch") return route.continue();
    await new Promise((resolve) => setTimeout(resolve, ms));
    await route.continue().catch(() => {});
  });
}

test.describe("移動が終わらなかったときの取り戻し", () => {
  test.describe.configure({ timeout: 300_000 });

  test.describe("異常系", () => {
    test("入力: data-astro-reload の無い PDF のリンク（HTML でない資源）では、ダウンロードの後もページが見えて押せる", async ({
      page,
    }) => {
      await page.route(`**${PDF_PATH}`, (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/pdf",
          headers: { "content-disposition": 'attachment; filename="e2e.pdf"' },
          body: "%PDF-1.4\n%%EOF\n",
        }),
      );
      await openLiveTop(page);
      // 記事本文の資料のリンクと同じ形（data-astro-reload が無い）
      await page.evaluate((href) => {
        const a = document.createElement("a");
        a.href = href;
        a.id = "e2e-pdf";
        a.textContent = "資料（PDF）";
        document.getElementById("main")!.prepend(a);
      }, PDF_PATH);
      const download = page.waitForEvent("download");
      await page.locator("#e2e-pdf").click();
      await download;
      await expectSettled(page);
      await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
      await expectStageAtTop(page);
      // 押せる（次の移動ができる）
      await expect(headerLink(page, "/pricing/")).toBeEnabled();
    });

    test("入力: 歩いている途中に同じページの # へ「戻る」と、移動は取りやめになり、元のページが見えて押せる", async ({
      page,
    }) => {
      await openLiveTop(page);
      // 同じページの # へ移る（Astro が履歴に積む）
      await page.evaluate(() => {
        const a = document.createElement("a");
        a.href = "#e2e-hash";
        a.id = "e2e-hash-link";
        a.textContent = "この節へ";
        document.getElementById("main")!.prepend(a);
      });
      await page.locator("#e2e-hash-link").click();
      await expect(page).toHaveURL(/#e2e-hash$/);
      // 料金への移動を遅らせ、歩いている途中で「戻る」
      await delay(page, "/pricing/", 15_000);
      await headerLink(page, "/pricing/").click();
      await expect(page.locator("html")).toHaveAttribute("data-nav", "walk");
      await expect(page.locator("html")).toHaveAttribute("data-nav-out", "");
      await page.evaluate(() => history.back());
      await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
      // 料金の取得（15 秒）を待たずに戻る
      await expectSettled(page);
      await expectStageAtTop(page);
      // 取りやめた移動が後から入れ替えない
      await page.waitForTimeout(16_000);
      await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
      expect(await place(page)).toBe("top");
    });

    test("入力: 移動の途中で凍った文書が bfcache から戻る（pageshow の persisted）と、ページが見えて押せる", async ({
      page,
    }) => {
      await openLiveTop(page);
      await delay(page, "/pricing/", 60_000);
      await headerLink(page, "/pricing/").click();
      await expect(page.locator("html")).toHaveAttribute("data-nav-out", "");
      await page.evaluate(() =>
        window.dispatchEvent(
          new PageTransitionEvent("pageshow", { persisted: true }),
        ),
      );
      await expectSettled(page);
      await expectStageAtTop(page);
    });
  });
});
