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

/** リンクをページに置いて押す（別のページなら文書を読み直さずに Router で、同じページの # ならページの中で移る） */
async function clickLink(page: Page, href: string) {
  await page.evaluate((href) => {
    const a = document.createElement("a");
    a.href = href;
    a.textContent = "作業用のリンク";
    a.dataset.e2eLink = "";
    document.querySelector("main")!.prepend(a);
  }, href);
  await page.locator("a[data-e2e-link]").first().click();
}

/**
 * id の的の見出しが、固定のヘッダーの下から画面の下端までに入っているか（"ok" か、ずれの説明）。
 * 的が章（section）なら、その章の見出し（一語ずつ浮かぶ見た目の層があればそれ。無ければ h2）を、見出しそのもの（h3）ならそれを見る
 */
async function targetHeadingInView(page: Page, id: string) {
  return page.evaluate((id) => {
    const target = document.getElementById(id);
    if (!target) return "的が無い";
    const heading = target.matches("h2, h3")
      ? target
      : (target.querySelector<HTMLElement>("[data-chapter-visual]") ??
        target.querySelector<HTMLElement>("h2, h3"));
    if (!heading) return "見出しが無い";
    const bottom = document
      .querySelector("[data-site-header]")!
      .getBoundingClientRect().bottom;
    const rect = heading.getBoundingClientRect();
    return rect.top >= bottom - 2 && rect.bottom <= window.innerHeight
      ? "ok"
      : `top=${Math.round(rect.top)} bottom=${Math.round(rect.bottom)} header=${Math.round(bottom)} vh=${window.innerHeight}`;
  }, id);
}

/** トップの章の id（# の的）。#top-faq は相談の章の中の h3（faq-export の URL のアンカー）。
 * 2026-12-19（Task 12）: 実績 3 件の掲載の許可が出て、導入事例の章（#cases）はいつも出る。的に足した */
const TOP_TARGETS = ["promises", "cases", "consult", "top-faq"] as const;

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

    // 2026-12-19（Task 10C の修正 1。レビューの Minor 1）: editorial の Swipe の script（スマホの帯に role・aria-label・tabindex を付ける。2026-12-20 の 16b で region から group に）は、
    // 前は最初の文書で 1 回だけ動き、Router でページを移って戻ると付かなかった（2.1.1 のキーボードで送れる領域）。onPage で包んだので、戻っても付く
    test("スマホの幅: トップから別のページへ移って戻っても、横スライドの帯に role（group）・aria-label・tabindex が付く", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/");
      const tracks = () =>
        page.locator("[data-swipe-track]").evaluateAll((els) =>
          els.map((el) => ({
            role: el.getAttribute("role"),
            label: el.getAttribute("aria-label"),
            tabindex: el.getAttribute("tabindex"),
            expected: el.getAttribute("data-swipe-label"),
          })),
        );
      const ok = (list: Awaited<ReturnType<typeof tracks>>) =>
        list.length > 0 && list.every((t) => t.role === "group" && t.label === t.expected && !!t.label && t.tabindex === "0");
      await expect.poll(async () => ok(await tracks())).toBe(true);
      const mark = await markDocument(page);
      await clickLink(page, "/pricing/");
      await expect(page).toHaveURL(/\/pricing\/$/, { timeout: 60_000 });
      await expectRouted(page, mark);
      await page.goBack();
      await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
      await expectRouted(page, mark);
      await expect.poll(async () => ok(await tracks()), { message: JSON.stringify(await tracks()) }).toBe(true);
      // Desktop の幅に替えると外す（一覧は帯にならない）
      await page.setViewportSize({ width: 1366, height: 768 });
      await expect.poll(async () => (await tracks()).every((t) => t.role === null && t.tabindex === null)).toBe(true);
    });

    // 2026-12-18（Task 10 の修正ラウンド 1）: トップが章立て（StoryChapter。pin の枠は最初の描画の後に、画面の近くの章から足す）になった。
    // 章の id への移動が、ページの中でもページをまたいでも、的の見出しを画面に出すことを確かめる
    for (const id of TOP_TARGETS) {
      test(`トップの中の #${id} へのリンクで、的の見出しが固定のヘッダーの下に出る`, async ({
        page,
      }) => {
        await page.goto("/");
        await clickLink(page, `#${id}`);
        await expect(page).toHaveURL(new RegExp(`/#${id}$`));
        await expect
          .poll(() => targetHeadingInView(page, id), { timeout: 10_000 })
          .toBe("ok");
        // 近くの章の pin の枠が後から足されても、的の見出しは画面から外れない
        await page.waitForTimeout(1_000);
        expect(await targetHeadingInView(page, id)).toBe("ok");
      });

      test(`料金から /#${id} へ文書を読み直さずに移ると、的の見出しが固定のヘッダーの下に出る`, async ({
        page,
      }) => {
        await page.goto("/pricing/");
        const mark = await markDocument(page);
        await clickLink(page, `/#${id}`);
        await expect(page).toHaveURL(new RegExp(`/#${id}$`), {
          timeout: 60_000,
        });
        await expect(page.locator("html")).not.toHaveAttribute(
          "data-nav-out",
          /.*/,
          { timeout: 30_000 },
        );
        expect(
          await page.evaluate(() => (window as Marked).__sameDocument),
        ).toBe(mark);
        await expect
          .poll(() => targetHeadingInView(page, id), { timeout: 10_000 })
          .toBe("ok");
        await page.waitForTimeout(1_000);
        expect(await targetHeadingInView(page, id)).toBe("ok");
      });
    }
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

    // 2026-12-19（Task 12）: 前は「導入事例の章が無い（0 件）ときの /#cases」を確かめていた。3 件の掲載の許可が出て章はいつも出るので、
    // 直接 /#cases を開いたとき（読み込み直し・外からのリンク）に、章の見出しが固定のヘッダーの下に出て、エラーも出ないことを確かめる
    test("入力: /#cases を直接開く（Router を通らない）と、導入事例の章の見出しが固定のヘッダーの下に出て、エラーが出ない", async ({
      page,
    }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto("/#cases");
      await expect(page.locator("#cases")).toHaveCount(1);
      await expect
        .poll(() => targetHeadingInView(page, "cases"), { timeout: 10_000 })
        .toBe("ok");
      await page.waitForTimeout(1_000);
      expect(await targetHeadingInView(page, "cases")).toBe("ok");
      expect(errors).toEqual([]);
    });
  });
});
