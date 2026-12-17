// 公開サイトの回遊（ヘッダーのナビ・無料相談のボタン・存在しない URL）。2026-12-17 の Task 5 で ClientRouter のもとの形に書き直した。
// 移動は page-transition の Router（Astro の ClientRouter）が引き受け、文書を読み直さずに中身を入れ替える（設計書 §6.1・§6.7）。
//   - 文書が同じまま（最初の文書の window に置いた印が残る）・行き先の h1 が出て、フォーカスがその h1 にある・題名が行き先のものに替わる
//   - 1 回の移動で履歴は 1 つだけ積む（戻るで元のページへ。GA4・PostHog のページビューは pushState を数える）
// 3D の層は fixtures の既定（一時停止）で静止画の段階のまま（歩く移動は walk.spec.ts）。
// 文言とリンクは src の site-content から読む（文言を変えてもテストが追従する）。
import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";
import { headerCta, headerNav } from "../../src/modules/site-content/nav";
import { notFound } from "../../src/modules/site-content/system";

type Marked = Window & { __sameDocument?: string };

/** 最初の文書に印を置く（Router の移動なら残り、読み直せば消える） */
async function markDocument(page: Page) {
  const mark = `doc-${Date.now()}`;
  await page.evaluate((m) => ((window as Marked).__sameDocument = m), mark);
  return mark;
}

/** Router で移り終えた: 印が残り（同じ文書）、溶かす印が外れ、行き先の h1 が出てフォーカスがある */
async function expectRouted(page: Page, mark: string) {
  await expect(page.locator("html")).not.toHaveAttribute("data-nav-out", /.*/, {
    timeout: 30_000,
  });
  expect(await page.evaluate(() => (window as Marked).__sameDocument)).toBe(
    mark,
  );
  const h1 = page.getByRole("main").getByRole("heading", { level: 1 });
  await expect(h1).toBeVisible();
  await expect(h1).toBeFocused();
}

test.describe("公開サイトの回遊", () => {
  test.describe("正常系", () => {
    for (const item of headerNav) {
      test(`ヘッダーの「${item.label}」で ${item.href} に、文書を読み直さずに移り、行き先の h1 が出てフォーカスがある`, async ({
        page,
      }) => {
        await page.goto("/");
        const topTitle = await page.title();
        const mark = await markDocument(page);
        await page
          .getByRole("banner")
          .getByRole("link", { name: item.label, exact: true })
          .click();
        await expect(page).toHaveURL(new RegExp(`${item.href}$`), {
          timeout: 60_000,
        });
        await expectRouted(page, mark);
        // head も行き先のものに入れ替わる（題名・canonical）
        expect(await page.title()).not.toBe(topTitle);
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
          "href",
          new RegExp(`${item.href}$`),
        );
      });
    }

    test("ヘッダーの「無料相談」は、今いるページを from に付けて無料相談のフォームへ、文書を読み直さずに移る", async ({
      page,
    }) => {
      await page.goto("/pricing/");
      const mark = await markDocument(page);
      await page
        .getByRole("banner")
        .getByTestId(headerCta.desktopCtaId)
        .click();
      await expect(page).toHaveURL(/\/contact\/\?/, { timeout: 60_000 });
      await expectRouted(page, mark);
      const url = new URL(page.url());
      expect(url.searchParams.get("cta")).toBe(headerCta.desktopCtaId);
      expect(url.searchParams.get("from")).toMatch(/^\/pricing\/?$/);
    });

    test("移った後に戻ると、元のページへ同じ文書のまま戻る（1 回の移動で履歴は 1 つだけ）", async ({
      page,
    }) => {
      await page.goto("/");
      const mark = await markDocument(page);
      const length = await page.evaluate(() => history.length);
      await page
        .getByRole("banner")
        .getByRole("link", { name: headerNav[1].label, exact: true })
        .click();
      await expect(page).toHaveURL(new RegExp(`${headerNav[1].href}$`), {
        timeout: 60_000,
      });
      await expectRouted(page, mark);
      expect(await page.evaluate(() => history.length)).toBe(length + 1);
      await page.goBack();
      await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
      await expectRouted(page, mark);
    });
  });

  test.describe("異常系", () => {
    test("入力: 存在しない URL は 404 を返し、404 のページからトップへ、文書を読み直さずに戻れる", async ({
      page,
    }) => {
      const response = await page.goto(`/${test.info().testId}-not-found/`);
      expect(response?.status()).toBe(404);
      await expect(
        page.getByRole("heading", { level: 1, name: notFound.h1 }),
      ).toBeVisible();
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
        "content",
        /noindex/,
      );

      const mark = await markDocument(page);
      const back = notFound.buttons.find((button) => button.href === "/")!;
      await page
        .getByRole("main")
        .getByRole("link", { name: back.label })
        .click();
      await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/, { timeout: 60_000 });
      await expectRouted(page, mark);
      // トップは noindex ではない（head の robots も入れ替わる）
      await expect(
        page.locator('meta[name="robots"][content*="noindex"]'),
      ).toHaveCount(0);
    });
  });
});
