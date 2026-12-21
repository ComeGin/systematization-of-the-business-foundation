// 章（story の StoryChapter）とヘッダーの進み具合・固定のヘッダー（設計書 §5・§8。2026-12-17 の Task 7）。
// 作業用のページ（src/pages/dev-fixtures/[name].astro）は開発のときだけあるので、a11y の自動検査（本番のビルドの preview）ではなく、
// dev サーバーで動く e2e（pnpm e2e）に置いた（計画の Task 7 の作業用ページの置き場所の判断）。axe は a11y の検査と同じタグ（e2e/a11y/routes.ts）。
//   story      … 冒頭の場所（3D）→ 章 3 つ（night・dawn・day）
//   story-dark … 冒頭がいきなり暗い面（night）。BaseLayout の initialTone
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";
import { AXE_TAGS } from "../a11y/routes";
import { settleAnimations } from "../support/dom";

const STORY = "/dev-fixtures/story/";
const STORY_DARK = "/dev-fixtures/story-dark/";
const FIRST_HEADING = "ComeGin の約束は、現場の言葉から始まる。";

/** axe（a11y の検査と同じタグ）。違反を「ルール（影響）: 要素」の形で返す */
async function axeViolations(page: Page) {
  await settleAnimations(page);
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  return results.violations.map(
    (v) =>
      `${v.id}（${v.impact}）: ${v.nodes.map((n) => n.target.join(" ")).join(" , ")}`,
  );
}

/** 章の頭が画面の上（ヘッダーの下）に来て、さらに少し進んだ位置までスクロールする（pin の途中） */
async function scrollIntoPin(page: Page, id: string, extra = 200) {
  await page.evaluate(
    ([id, extra]) => {
      const section = document.getElementById(id as string)!;
      const top = section.getBoundingClientRect().top + window.scrollY;
      window.scrollTo(0, top + (extra as number));
    },
    [id, extra] as const,
  );
  // ScrollTrigger は次のフレームで位置を反映する
  await page.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
}

/** 文書を読み直さずに（Router で）移る。行き先へのリンクをページに置いて押す */
async function routeTo(page: Page, href: string) {
  await page.evaluate((href) => {
    const a = document.createElement("a");
    a.href = href;
    a.textContent = "作業用のリンク";
    a.dataset.e2eLink = "";
    document.body.append(a);
  }, href);
  await page.locator("a[data-e2e-link]").last().click();
  await expect(page).toHaveURL(new RegExp(`${href}$`), { timeout: 60_000 });
  await expect(page.locator("html")).not.toHaveAttribute("data-nav-out", /.*/, {
    timeout: 30_000,
  });
}

/** "rgb(r, g, b)" の相対輝度（WCAG 2.x） */
function luminance(rgb: string) {
  const [r, g, b] = (rgb.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
/** 2 色のコントラスト比 */
function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** id の要素の上端が、固定のヘッダーの下端のすぐ下（scroll-padding-top の分まで）にある */
async function sectionNearTop(page: Page, id: string) {
  return page.evaluate((id) => {
    const header = document.querySelector("[data-site-header]")!;
    const bottom = header.getBoundingClientRect().bottom;
    const top = document.getElementById(id)!.getBoundingClientRect().top;
    return top >= bottom - 1 && top <= bottom + 16;
  }, id);
}

/** 章の頭（留める枠〈.chapter-pin〉の位置）が留まり始めるスクロールの位置（文書の上から）。
 *  2026-12-20（Task 16a）: 留めるのは GSAP の pin の枠（pin-spacer）ではなく CSS の sticky の枠（[data-pin-track]）になった */
async function pinStart(page: Page, id: string) {
  return page.evaluate((id) => {
    const head = document.querySelector<HTMLElement>(`#${id} [data-pin]`)!;
    const frame = head.closest<HTMLElement>("[data-pin-track]") ?? head;
    const header = document.querySelector<HTMLElement>("[data-site-header]")!;
    return (
      frame.getBoundingClientRect().top + window.scrollY - header.offsetHeight
    );
  }, id);
}

const nextFrames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );

test.describe("章（StoryChapter）とヘッダーの進み具合", () => {
  test.describe.configure({ timeout: 120_000 });

  test.describe("正常系", () => {
    test("見出しのアクセシブルネームは h2 の文と同じで、一語ずつの span は aria-hidden の層にだけある", async ({
      page,
    }) => {
      await page.goto(STORY);
      const section = page.locator("#fixture-one");
      const heading = section.getByRole("heading", { level: 2 });
      await expect(heading).toHaveAccessibleName(FIRST_HEADING);
      // 章の section は h2 の文を名前に持つ（aria-labelledby）
      await expect(
        page.getByRole("region", { name: FIRST_HEADING }),
      ).toHaveAttribute("id", "fixture-one");
      // JS が見た目の層を作るのを待つ
      await expect(section.locator(".chapter-word").first()).toBeAttached();
      const words = await section
        .locator(".chapter-word")
        .evaluateAll((spans) =>
          spans.map((s) => ({
            text: s.textContent,
            hidden: !!s.closest('[aria-hidden="true"]'),
            inHeading: !!s.closest("h2"),
          })),
        );
      expect(words.length).toBeGreaterThan(1);
      expect(words.every((w) => w.hidden && !w.inHeading)).toBe(true);
      // 語をつなぐと見出しの文に戻る。2026-12-18 19:25（Task 10C の Step 4c）: 浮かぶ単位は語から文節（ビルドのときの BudouX）に替えた（「ComeGin の」は 1 つの文節）
      expect(
        words
          .map((w) => w.text)
          .join("")
          .replace(/\s/g, ""),
      ).toBe(FIRST_HEADING.replace(/\s/g, ""));
      expect(words.map((w) => w.text)).toContain("ComeGin の");
      // 見出しは 1 回だけ読む（h2 は見た目だけ隠れ、読み上げの木には 1 つだけ）
      await expect(
        page.getByRole("heading", { name: FIRST_HEADING }),
      ).toHaveCount(1);
    });

    test("スクロールすると章の頭がヘッダーの下で止まり、止まっている間に語が浮かび切る", async ({
      page,
    }) => {
      await page.goto(STORY);
      await expect(
        page.locator("#fixture-one .chapter-word").first(),
      ).toBeAttached();
      const head = page.locator("#fixture-one [data-pin]");
      await scrollIntoPin(page, "fixture-one", 300);
      // 2026-12-20（Task 16a）: 頭を留めるのは GSAP の pin（position: fixed）ではなく CSS の sticky
      await expect
        .poll(() => head.evaluate((el) => getComputedStyle(el).position))
        .toBe("sticky");
      const headerBottom = await page
        .locator("[data-site-header]")
        .evaluate((el) => el.getBoundingClientRect().bottom);
      const headTop = await head.evaluate(
        (el) => el.getBoundingClientRect().top,
      );
      expect(Math.abs(headTop - headerBottom)).toBeLessThanOrEqual(2);
      // pin の終わり（画面の高さ 900px の 1 倍）の近くでは、語はすべて不透明
      await scrollIntoPin(page, "fixture-one", 890);
      await expect
        .poll(() =>
          page
            .locator("#fixture-one .chapter-word")
            .evaluateAll((spans) =>
              spans.every((s) => getComputedStyle(s).opacity === "1"),
            ),
        )
        .toBe(true);
    });

    test("ヘッダーは固定で、進み具合の線と今の章の名前は読み上げの対象にならない（aria-hidden）", async ({
      page,
    }) => {
      await page.goto(STORY);
      const progress = page.locator("[data-story-progress]");
      await expect(progress).toHaveAttribute("aria-hidden", "true");
      await expect(progress).not.toHaveAttribute("hidden", /.*/);
      await scrollIntoPin(page, "fixture-two", 100);
      // ヘッダーは画面の上端に残る
      await expect
        .poll(() =>
          page
            .locator("[data-site-header]")
            .evaluate((el) => el.getBoundingClientRect().top),
        )
        .toBe(0);
      await expect(page.locator("[data-story-progress-label]")).toHaveText(
        "道具",
      );
      const ratio = await page
        .locator("[data-story-progress-bar]")
        .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
      expect(ratio).toBeGreaterThan(0.2);
      expect(ratio).toBeLessThan(0.9);
      // 章の名前は読み上げの木に出ない（章の h2 と二重にしない）
      // （ariaSnapshot は読み上げの木。aria-hidden の中は出ない）
      expect(await page.getByRole("banner").ariaSnapshot()).not.toContain(
        "道具",
      );
      // ヘッダーの地は、下にある章（dawn）の段階
      await expect(page.locator("html")).toHaveAttribute(
        "data-header-tone",
        "dawn",
      );
    });

    test("ページ内の # で移った先は、固定のヘッダーに隠れない（scroll-padding-top。WCAG 2.4.11）", async ({
      page,
    }) => {
      await page.goto(STORY);
      await page.getByRole("link", { name: "最後の章へ移る" }).click();
      await expect(page).toHaveURL(/#fixture-three$/);
      const headerBottom = await page
        .locator("[data-site-header]")
        .evaluate((el) => el.getBoundingClientRect().bottom);
      await expect
        .poll(() =>
          page
            .locator("#fixture-three")
            .evaluate((el) => el.getBoundingClientRect().top),
        )
        .toBeGreaterThanOrEqual(headerBottom - 1);
    });

    test("axe の違反が 0（読み込んだ直後と、暗い段階〈night〉の章の頭が止まっている途中）", async ({
      page,
    }) => {
      await page.goto(STORY);
      await expect(
        page.locator("#fixture-one .chapter-word").first(),
      ).toBeAttached();
      expect(await axeViolations(page)).toEqual([]);
      await scrollIntoPin(page, "fixture-one", 100);
      await expect(page.locator("html")).toHaveAttribute(
        "data-header-tone",
        "night",
      );
      expect(await axeViolations(page)).toEqual([]);
    });

    test("冒頭が暗い面のページは、最初の HTML からヘッダーの地が暗い（明るいヘッダーが一瞬出ない）", async ({
      page,
      request,
    }) => {
      const html = await (await request.get(STORY_DARK)).text();
      expect(html).toMatch(/<html[^>]*data-header-tone="night"/);
      // 最初の描画の時点（DOMContentLoaded）で、ヘッダーはもう night の地（navy.900）
      await page.addInitScript(() => {
        document.addEventListener("DOMContentLoaded", () => {
          const header = document.querySelector("[data-site-header]")!;
          (window as Window & { __headerBg?: string }).__headerBg =
            getComputedStyle(header).backgroundColor;
        });
      });
      await page.goto(STORY_DARK);
      expect(
        await page.evaluate(
          () => (window as Window & { __headerBg?: string }).__headerBg,
        ),
      ).toBe("rgb(0, 28, 64)");
      await expect(page.locator("html")).toHaveAttribute(
        "data-header-tone",
        "night",
      );
      expect(await axeViolations(page)).toEqual([]);
    });

    test("章の無いページから冒頭が暗い面のページへ移ると、行き先の段階（night）がそのまま使われ、途中で明るい地に戻らない", async ({
      page,
    }) => {
      // 2026-12-20（Task 16a）: 章の無いページは /accessibility/（/pricing/ は 2026-12-19 の Task 11 から章がある）
      await page.goto("/accessibility/");
      await expect(page.locator("html")).not.toHaveAttribute(
        "data-header-tone",
        /.*/,
      );
      await page.evaluate(() => {
        const w = window as Window & { __tones?: (string | null)[] };
        w.__tones = [];
        document.addEventListener("astro:after-swap", () => {
          w.__tones!.push(
            document.documentElement.getAttribute("data-header-tone"),
          );
          new MutationObserver(() =>
            w.__tones!.push(
              document.documentElement.getAttribute("data-header-tone"),
            ),
          ).observe(document.documentElement, {
            attributes: true,
            attributeFilter: ["data-header-tone"],
          });
        });
      });
      await routeTo(page, STORY_DARK);
      await page.waitForTimeout(500);
      const tones = await page.evaluate(
        () => (window as Window & { __tones?: (string | null)[] }).__tones,
      );
      expect(tones?.length).toBeGreaterThan(0);
      expect(tones?.every((t) => t === "night")).toBe(true);
      // 章の無いページへ戻ると外れる
      await routeTo(page, "/accessibility/");
      await expect(page.locator("html")).not.toHaveAttribute(
        "data-header-tone",
        /.*/,
      );
      await expect(page.locator("[data-story-progress]")).toHaveAttribute(
        "hidden",
        /.*/,
      );
    });

    test("料金からリンクで /dev-fixtures/story/#fixture-three へ移ると、pin の枠を足した後も的の章がヘッダーの下に来る", async ({
      page,
    }) => {
      await page.goto("/pricing/");
      await routeTo(page, `${STORY}#fixture-three`);
      await expect(
        page.locator("#fixture-one .chapter-word").first(),
      ).toBeAttached();
      await expect.poll(() => sectionNearTop(page, "fixture-three")).toBe(true);
    });

    test("# 付きで直接開いても、的の章がヘッダーの下に来る", async ({
      page,
    }) => {
      await page.goto(`${STORY}#fixture-three`);
      await expect(
        page.locator("#fixture-one .chapter-word").first(),
      ).toBeAttached();
      await expect.poll(() => sectionNearTop(page, "fixture-three")).toBe(true);
    });

    test("最下部から別のページへ移って戻ると、元の位置（最下部）に戻る", async ({
      page,
    }) => {
      await page.goto(STORY);
      await expect(
        page.locator("#fixture-one .chapter-word").first(),
      ).toBeAttached();
      await page.evaluate(() =>
        window.scrollTo({
          top: document.documentElement.scrollHeight,
          behavior: "instant",
        }),
      );
      // Astro が履歴に位置を残す（scrollend）のを待つ
      await page.waitForTimeout(500);
      const saved = await page.evaluate(() => window.scrollY);
      expect(saved).toBeGreaterThan(2000);
      await routeTo(page, "/pricing/");
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`${STORY}$`), {
        timeout: 60_000,
      });
      await expect(page.locator("html")).not.toHaveAttribute(
        "data-nav-out",
        /.*/,
        {
          timeout: 30_000,
        },
      );
      await expect(
        page.locator("#fixture-one .chapter-word").first(),
      ).toBeAttached();
      await expect
        .poll(() =>
          page.evaluate((saved) => Math.abs(window.scrollY - saved), saved),
        )
        .toBeLessThanOrEqual(2);
    });

    test("上の章の <details> を開いて高さが変わると、下の章の pin の始まりも計算し直す", async ({
      page,
    }) => {
      await page.goto(STORY);
      // 章は近づいたときに作る（2026-12-18 の Task 10 の修正ラウンド 1。story/lib/lazy.ts）。下の章を画面に入れて作らせる
      await page.locator("#fixture-two").scrollIntoViewIfNeeded();
      await expect(
        page.locator("#fixture-two .chapter-word").first(),
      ).toBeAttached();
      await page.locator("[data-fixture-details] summary").click();
      await expect(page.locator("[data-fixture-details]")).toHaveAttribute(
        "open",
        "",
      );
      await nextFrames(page);
      const start = await pinStart(page, "fixture-two");
      const head = page.locator("#fixture-two [data-pin]");
      const headerBottom = await page
        .locator("[data-site-header]")
        .evaluate((el) => el.getBoundingClientRect().bottom);
      // 始まりの 50px 手前ではまだ止まらない（古い始まりのままだと、開いた高さの分だけ早く止まる）
      await page.evaluate(
        (y) => window.scrollTo({ top: y, behavior: "instant" }),
        start - 50,
      );
      // 2026-12-20（Task 16a）: 頭は CSS の sticky（position は常に sticky）。止まっているかは上端の位置で見る
      await expect
        .poll(async () =>
          Math.abs(
            (await head.evaluate((el) => el.getBoundingClientRect().top)) -
              (headerBottom + 50),
          ),
        )
        .toBeLessThanOrEqual(3);
      // 始まりを過ぎると、ヘッダーの下で止まる
      await page.evaluate(
        (y) => window.scrollTo({ top: y, behavior: "instant" }),
        start + 100,
      );
      await expect
        .poll(async () =>
          Math.abs(
            (await head.evaluate((el) => el.getBoundingClientRect().top)) -
              headerBottom,
          ),
        )
        .toBeLessThanOrEqual(2);
    });

    test('暗い章の中の白いカード（data-tone-surface="day"）は、見出し・リンク・フォーカスリングが白地で読め、ヘッダーの段階は変えない', async ({
      page,
    }) => {
      await page.goto(STORY);
      await expect(
        page.locator("#fixture-one .chapter-word").first(),
      ).toBeAttached();
      const card = page.locator("[data-fixture-card]");
      await card.scrollIntoViewIfNeeded();
      const colors = await card.evaluate((el) => {
        const style = (node: Element) => getComputedStyle(node);
        const link = el.querySelector("a")!;
        const outside = document.querySelector<HTMLElement>(
          '#fixture-one a[href="#fixture-three"]',
        )!;
        return {
          surface: style(el).backgroundColor,
          heading: style(el.querySelector("h3")!).color,
          text: style(el.querySelector("p")!).color,
          link: style(link).color,
          ring: style(link).outlineColor,
          chapterSurface: style(document.getElementById("fixture-one")!)
            .backgroundColor,
          outsideRing: style(outside).outlineColor,
        };
      });
      expect(colors.surface).toBe("rgb(255, 255, 255)");
      expect(contrast(colors.heading, colors.surface)).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrast(colors.text, colors.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colors.link, colors.surface)).toBeGreaterThanOrEqual(4.5);
      // フォーカスリング（2.4.7・1.4.11）は地と 3:1 以上
      expect(contrast(colors.ring, colors.surface)).toBeGreaterThanOrEqual(3);
      // カードの外（章の地の文）のリンクは、章の段階のリング（白）のまま
      expect(
        contrast(colors.outsideRing, colors.chapterSurface),
      ).toBeGreaterThanOrEqual(3);
      // Tab でカードのリンクに移ったときも同じ（:focus-visible で outline が出る）
      await card.locator("a").focus();
      await expect(card.locator("a")).toBeFocused();
      // カードがヘッダーの下端の帯にあっても、ヘッダーの段階は章（night）のまま（カードは章の面として拾わない）
      await page.evaluate(() => {
        const header =
          document.querySelector<HTMLElement>("[data-site-header]")!;
        const el = document.querySelector<HTMLElement>("[data-fixture-card]")!;
        const y =
          el.getBoundingClientRect().top +
          window.scrollY -
          header.offsetHeight +
          10;
        window.scrollTo({ top: y, behavior: "instant" });
      });
      await nextFrames(page);
      await expect(page.locator("html")).toHaveAttribute(
        "data-header-tone",
        "night",
      );
      expect(await axeViolations(page)).toEqual([]);
    });
  });

  test.describe("異常系", () => {
    test("入力: reduced-motion では pin も分割もしない（[data-pin] は fixed・sticky にならず、見出しは最初から不透明）", async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(STORY);
      await scrollIntoPin(page, "fixture-one", 300);
      const head = page.locator("#fixture-one [data-pin]");
      expect(
        await head.evaluate((el) => getComputedStyle(el).position),
      ).not.toMatch(/fixed|sticky/);
      await expect(page.locator(".chapter-word")).toHaveCount(0);
      const heading = page.locator("#fixture-one h2");
      await expect(heading).toBeVisible();
      expect(await heading.evaluate((el) => getComputedStyle(el).opacity)).toBe(
        "1",
      );
      expect(await axeViolations(page)).toEqual([]);
    });

    test("入力: JavaScript を無効にすると、章は縦に並び、見出しも本文も見える", async ({
      browser,
      baseURL,
    }) => {
      const context = await browser.newContext({
        javaScriptEnabled: false,
        baseURL,
      });
      const page = await context.newPage();
      try {
        await page.goto(STORY);
        const rects = await page
          .locator("[data-chapter]")
          .evaluateAll((sections) =>
            sections.map((s) => {
              const r = s.getBoundingClientRect();
              return { top: r.top, bottom: r.bottom };
            }),
          );
        expect(rects).toHaveLength(3);
        for (let i = 1; i < rects.length; i++)
          expect(rects[i].top).toBeGreaterThanOrEqual(rects[i - 1].bottom - 1);
        for (const id of ["fixture-one", "fixture-two", "fixture-three"]) {
          await expect(page.locator(`#${id} h2`)).toBeVisible();
          await expect(
            page.locator(`#${id} p.type-body`).first(),
          ).toBeVisible();
        }
        await expect(page.locator(".chapter-word")).toHaveCount(0);
        // 進み具合は出さない
        await expect(page.locator("[data-story-progress]")).toBeHidden();
      } finally {
        await context.close();
      }
    });

    test("空入力: 章の無いページでは、進み具合は hidden のまま、ヘッダーの段階も付かない", async ({
      page,
    }) => {
      // 2026-12-20（Task 16a）: /pricing/ は 2026-12-19（Task 11）から章がある
      await page.goto("/accessibility/");
      await expect(page.locator("[data-story-progress]")).toBeHidden();
      await expect(page.locator("html")).not.toHaveAttribute(
        "data-header-tone",
        /.*/,
      );
    });
  });
});
