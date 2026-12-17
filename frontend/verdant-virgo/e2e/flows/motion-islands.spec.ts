// React Bits の部品の包み（motion の *Island。2026-12-17 の Task 9）。設計書 §10 の候補のうち、試して採用した部品を作業用のページで確かめる。
// 作業用のページ（src/pages/dev-fixtures/[name].astro の motion）は開発のときだけあるので、a11y の自動検査（本番のビルドの preview）ではなく、
// dev サーバーで動く e2e（pnpm e2e）に置いた（Task 7 の story.spec.ts と同じ判断）。axe は a11y の検査と同じタグ（e2e/a11y/routes.ts）。
//
// 確かめること（計画の Task 9 の Step 2）:
//   - prefers-reduced-motion: reduce で動かない（同じ状態で 2 枚撮ったスクリーンショットが一致する）
//   - 自動で 5 秒を超えて動くもの（LogoLoop・FuzzyText）には MotionPause のボタンがあり、押すと止まる
//   - focus-visible で、hover と同じ反応がある（hover に反応する SpotlightCard・Magnet。ClickSpark は押したときの反応をキーボードでも）
//   - axe の違反が 0
// 部品の根には data-rb="<名前>" を付けてある（テストの手がかり。見た目・読み上げには関わらない）。
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";
import { AXE_TAGS } from "../a11y/routes";
import { settleAnimations } from "../support/dom";
import {
  MOTION_PAUSE,
  MOTION_PAUSE_TARGETS,
} from "../../src/modules/site-content/a11y";

const FIXTURE = "/dev-fixtures/motion/";

/** 部品の名前（data-rb の値）か、CSS のセレクタ（[ か空白を含むもの）から、部品の根のセレクタを作る */
const selectorOf = (name: string) =>
  /[[\s]/.test(name) ? name : `[data-rb="${name}"]`;
/** 暗い章の中の、画面の外にある BlurText の見出し（h2） */
const BLUR_H2 = 'h2[data-rb="blur-text"]';

/** 部品の根 */
const part = (page: Page, name: string) =>
  page.locator(selectorOf(name)).first();

/** 次の 2 フレームを待つ */
async function nextFrames(page: Page) {
  await page.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
}

/**
 * 部品を画面に入れ、水和を待つ（client:visible なので画面に入ってから水和する）。
 * 入れ子の island（Magnet の中の ClickSpark）も、外側から順に水和する。
 */
async function show(page: Page, name: string): Promise<Locator> {
  const root = part(page, name);
  await root.scrollIntoViewIfNeeded();
  await expect(root).toBeAttached();
  await page.waitForFunction(
    (selector) => {
      const el = document.querySelector(selector);
      if (!el) return false;
      // 根の祖先の island がすべて水和した（ssr 属性が外れた）
      for (let n: Element | null = el; n; n = n.parentElement) {
        if (n.tagName === "ASTRO-ISLAND" && n.hasAttribute("ssr")) return false;
      }
      return el.hasAttribute("data-rb-ready");
    },
    selectorOf(name),
    { timeout: 30_000 },
  );
  await nextFrames(page);
  return root;
}

/** 部品の見えている部分だけを撮る（スクロールしない。locator.screenshot は位置を変えうるので使わない） */
async function shot(page: Page, root: Locator) {
  const box = await root.boundingBox();
  if (!box) throw new Error("部品の箱が取れない");
  const viewport = page.viewportSize()!;
  const x = Math.max(0, box.x);
  const y = Math.max(0, box.y);
  const clip = {
    x,
    y,
    width: Math.min(viewport.width, box.x + box.width) - x,
    height: Math.min(viewport.height, box.y + box.height) - y,
  };
  return page.screenshot({ clip, animations: "allow", caret: "hide" });
}

/** ms をおいて 2 枚撮り、一致するか */
async function stillFor(page: Page, root: Locator, ms = 800) {
  const first = await shot(page, root);
  await page.waitForTimeout(ms);
  const second = await shot(page, root);
  return first.equals(second);
}

/** el の直前に置いた tabindex="-1" の目印へフォーカスし、Tab で el へ進む（キーボードの操作として :focus-visible にする） */
async function tabInto(page: Page, before: string) {
  await page.locator(before).evaluate((el) => (el as HTMLElement).focus());
  await page.keyboard.press("Tab");
}

/** axe（a11y の検査と同じタグ）。違反を「ルール（影響）: 要素」の形で返す */
async function axeViolations(page: Page) {
  await settleAnimations(page);
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  return results.violations.map(
    (v) =>
      `${v.id}（${v.impact}）: ${v.nodes.map((n) => n.target.join(" ")).join(" , ")}`,
  );
}

/** すべての部品を順に画面へ入れて水和させる（axe の前に） */
async function showAll(page: Page) {
  for (const name of [
    "blur-text",
    "scroll-stack",
    "spotlight-card",
    "magnet",
    "click-spark",
    "logo-loop",
    "fuzzy-text",
  ])
    await show(page, name);
}

/** LogoLoop の列の位置（transform の x） */
const trackX = (page: Page) =>
  part(page, "logo-loop")
    .locator("[role=region] > div")
    .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m41);

/** 一時停止のボタンの名前（見える文字 ＋ sr-only の対象名。間に空白が入ることがある） */
const pauseName = (label: string, target: string) =>
  new RegExp(`^${label}\\s*${target.replace(/[()（）]/g, (c) => "\\" + c)}$`);
const loopPause = (page: Page, name: string) =>
  part(page, "logo-loop")
    .locator("xpath=..")
    .getByRole("button", { name: pauseName(name, MOTION_PAUSE_TARGETS.marquee) });
const fuzzyPause = (page: Page, name: string) =>
  part(page, "fuzzy-text")
    .locator("xpath=..")
    .getByRole("button", { name: pauseName(name, MOTION_PAUSE_TARGETS.fuzzy) });

/** 列が止まっている（300ms の間に 0.05px も進まない）まで待つ。止まるときはゆっくり速さを落とす（原本の 0.25 秒の緩み） */
async function loopSettles(page: Page) {
  await expect
    .poll(
      async () => {
        const a = await trackX(page);
        await page.waitForTimeout(300);
        return Math.abs((await trackX(page)) - a);
      },
      { timeout: 8_000 },
    )
    .toBeLessThan(0.05);
}

test.describe("React Bits の部品（motion の *Island）", () => {
  test.describe.configure({ timeout: 120_000 });

  test.describe("正常系", () => {
    test("axe の違反が 0（すべての部品を水和させた後）", async ({ page }) => {
      await page.goto(FIXTURE);
      await showAll(page);
      expect(await axeViolations(page)).toEqual([]);
    });

    test("BlurText: 見出しの名前は元の文 1 回だけで、画面の外から入ると語が浮かび、終わると止まる", async ({
      page,
    }) => {
      await page.goto(FIXTURE);
      const heading = part(page, BLUR_H2);
      const text = await heading.getAttribute("data-rb-text");
      expect(text).toBeTruthy();
      await expect(
        page.getByRole("heading", { level: 2, name: text!, exact: true }),
      ).toHaveCount(1);
      // 画面の外で水和した（client:idle）→ 構える（armed）。画面に入る → 浮かぶ → 止まる（done）
      await expect(heading).toHaveAttribute("data-rb-state", "armed", {
        timeout: 30_000,
      });
      await show(page, BLUR_H2);
      await expect(heading).toHaveAttribute("data-rb-state", /playing|done/);
      await expect(heading).toHaveAttribute("data-rb-state", "done", {
        timeout: 10_000,
      });
      expect(await stillFor(page, heading)).toBe(true);
    });

    test("BlurText: 読み込んだときから画面にある見出し（h1）は動かさない（水和で一度消えて現れ直す揺れを出さない）", async ({
      page,
    }) => {
      await page.goto(FIXTURE);
      const h1 = page.locator('h1[data-rb="blur-text"]');
      await expect(h1).toHaveAttribute("data-rb-ready", "");
      await expect(h1).toHaveAttribute("data-rb-state", "static");
      expect(await h1.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
    });

    test("ScrollStack: スクロールすると、下に重なったカードが縮む（transform）", async ({
      page,
    }) => {
      await page.goto(FIXTURE);
      const stack = await show(page, "scroll-stack");
      await stack.evaluate((el) => {
        const top = el.getBoundingClientRect().top + window.scrollY;
        window.scrollTo(0, top + el.getBoundingClientRect().height * 0.6);
      });
      await nextFrames(page);
      const first = stack.locator("[data-stack-slot] > div").first();
      await expect
        .poll(() => first.evaluate((el) => getComputedStyle(el).transform))
        .toMatch(/matrix/);
    });

    test("SpotlightCard: hover でも、キーボードのフォーカス（focus-visible）でも、光が出る", async ({
      page,
    }) => {
      await page.goto(FIXTURE);
      const card = await show(page, "spotlight-card");
      const light = card.locator(":scope > span").first();
      const opacity = () =>
        light.evaluate((el) => Number(getComputedStyle(el).opacity));
      expect(await opacity()).toBe(0);
      const box = (await card.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await expect.poll(opacity).toBeGreaterThan(0);
      // 外す → 消える
      await page.mouse.move(0, 0);
      await expect.poll(opacity).toBe(0);
      // キーボードで中のリンクへ
      await tabInto(page, "#fx-spotlight-before");
      await expect(card.locator("a")).toBeFocused();
      await expect.poll(opacity).toBeGreaterThan(0);
    });

    test("Magnet: hover でも、キーボードのフォーカス（focus-visible）でも、ボタンが動く", async ({
      page,
    }) => {
      await page.goto(FIXTURE);
      const magnet = await show(page, "magnet");
      const inner = magnet.locator(":scope > div");
      const moved = () =>
        inner.evaluate((el) => {
          const m = new DOMMatrix(getComputedStyle(el).transform);
          return !m.isIdentity;
        });
      expect(await moved()).toBe(false);
      const box = (await magnet.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2 + 24, box.y + box.height / 2);
      await expect.poll(moved).toBe(true);
      await page.mouse.move(0, 0);
      await expect.poll(moved).toBe(false);
      await tabInto(page, "#fx-cta-before");
      await expect(magnet.getByRole("button")).toBeFocused();
      await expect.poll(moved).toBe(true);
    });

    test("ClickSpark: マウスで押しても、キーボードで押しても、火花が出る（飾りの canvas は aria-hidden）", async ({
      page,
    }) => {
      await page.goto(FIXTURE);
      const spark = await show(page, "click-spark");
      const canvases = spark.locator("canvas");
      await spark.getByRole("button").click();
      await expect.poll(() => canvases.count()).toBeGreaterThan(0);
      await expect(canvases.first()).toHaveAttribute("aria-hidden", "true");
      await expect.poll(() => canvases.count(), { timeout: 5_000 }).toBe(0);
      await tabInto(page, "#fx-cta-before");
      await page.keyboard.press("Enter");
      await expect.poll(() => canvases.count()).toBeGreaterThan(0);
    });

    test("LogoLoop: 自動で流れ、MotionPause のボタンで止まり、hover でも止まる", async ({
      page,
    }) => {
      await page.goto(FIXTURE);
      const loop = await show(page, "logo-loop");
      await expect(loop.getByRole("region")).toHaveAccessibleName(/.+/);
      // 流れている
      const x0 = await trackX(page);
      await page.waitForTimeout(600);
      expect(await trackX(page)).not.toBe(x0);
      // hover で止まる（速さが 0 に落ち着くまで待ってから測る）
      const box = (await loop.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await loopSettles(page);
      expect(await stillFor(page, loop, 600)).toBe(true);
      await page.mouse.move(0, 0);
      // 止めるボタン → 止まる → 名前が「再開」に変わる
      const pause = loopPause(page, MOTION_PAUSE.pause);
      await expect(pause).toBeVisible();
      await pause.click();
      await expect(loopPause(page, MOTION_PAUSE.resume)).toBeVisible();
      await page.waitForTimeout(800);
      expect(await stillFor(page, loop)).toBe(true);
    });

    test("FuzzyText: 見出しの名前は元の文 1 回だけで、揺れは MotionPause のボタンで止まる", async ({
      page,
    }) => {
      await page.goto(FIXTURE);
      const fuzzy = await show(page, "fuzzy-text");
      const text = await fuzzy.getAttribute("data-rb-text");
      await expect(
        page.getByRole("heading", { level: 2, name: text!, exact: true }),
      ).toHaveCount(1);
      const canvas = fuzzy.locator("canvas");
      await expect(canvas).toHaveAttribute("aria-hidden", "true");
      // 揺れている（2 枚が違う）
      expect(await stillFor(page, fuzzy, 300)).toBe(false);
      const pause = fuzzyPause(page, MOTION_PAUSE.pause);
      await pause.click();
      await expect(fuzzyPause(page, MOTION_PAUSE.resume)).toBeVisible();
      await page.waitForTimeout(300);
      expect(await stillFor(page, fuzzy)).toBe(true);
    });
  });

  test.describe("異常系", () => {
    test("入力: reduced-motion では、どの部品も動かない（同じ状態で撮った 2 枚が一致する）", async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(FIXTURE);

      // BlurText: 画面の外から入っても浮かばない
      const blur = await show(page, BLUR_H2);
      await expect(blur).toHaveAttribute("data-rb-state", "static");
      expect(await stillFor(page, blur)).toBe(true);

      // ScrollStack: 重なる位置まで進めても、カードは縮まない
      const stack = await show(page, "scroll-stack");
      await stack.evaluate((el) => {
        const top = el.getBoundingClientRect().top + window.scrollY;
        window.scrollTo(0, top + el.getBoundingClientRect().height * 0.6);
      });
      await nextFrames(page);
      const transforms = await stack
        .locator("[data-rb-card]")
        .evaluateAll((cards) =>
          cards.map((c) => getComputedStyle(c).transform),
        );
      expect(transforms.every((t) => t === "none")).toBe(true);
      expect(await stillFor(page, stack)).toBe(true);

      // SpotlightCard: hover している間に動かない
      const card = await show(page, "spotlight-card");
      const cardBox = (await card.boundingBox())!;
      await page.mouse.move(
        cardBox.x + cardBox.width / 2,
        cardBox.y + cardBox.height / 2,
      );
      await page.waitForTimeout(300);
      expect(await stillFor(page, card)).toBe(true);
      await page.mouse.move(0, 0);

      // Magnet: hover しても寄らない
      const magnet = await show(page, "magnet");
      const magnetBox = (await magnet.boundingBox())!;
      await page.mouse.move(
        magnetBox.x + magnetBox.width / 2 + 24,
        magnetBox.y + magnetBox.height / 2,
      );
      await page.waitForTimeout(300);
      expect(
        await magnet
          .locator(":scope > div")
          .evaluate(
            (el) => new DOMMatrix(getComputedStyle(el).transform).isIdentity,
          ),
      ).toBe(true);
      expect(await stillFor(page, magnet)).toBe(true);
      await page.mouse.move(0, 0);

      // ClickSpark: 押しても火花を出さない
      const spark = await show(page, "click-spark");
      await spark.getByRole("button").click();
      await page.waitForTimeout(100);
      await expect(spark.locator("canvas")).toHaveCount(0);

      // LogoLoop: 流れない。止めるボタンも出さない（最初から止まっている）
      const loop = await show(page, "logo-loop");
      expect(await stillFor(page, loop)).toBe(true);
      await expect(loopPause(page, MOTION_PAUSE.pause)).toHaveCount(0);

      // FuzzyText: 揺れの canvas を作らず、文字のまま。止めるボタンも出さない
      const fuzzy = await show(page, "fuzzy-text");
      await expect(fuzzy.locator("canvas")).toHaveCount(0);
      await expect(fuzzy.getByText(/.+/).first()).toBeVisible();
      expect(await stillFor(page, fuzzy)).toBe(true);
      await expect(fuzzyPause(page, MOTION_PAUSE.pause)).toHaveCount(0);

      expect(await axeViolations(page)).toEqual([]);
    });

    test("入力: JavaScript を無効にすると、どの部品も中身の文字が最初の HTML で見える", async ({
      browser,
      baseURL,
    }) => {
      const context = await browser.newContext({
        javaScriptEnabled: false,
        baseURL,
      });
      const page = await context.newPage();
      try {
        await page.goto(FIXTURE);
        for (const name of [
          "blur-text",
          "scroll-stack",
          "spotlight-card",
          "magnet",
          "logo-loop",
          "fuzzy-text",
        ]) {
          const root = part(page, name);
          await root.scrollIntoViewIfNeeded();
          await expect(root).toBeVisible();
          const visibleText = await root.evaluate((el) =>
            (el as HTMLElement).innerText.trim(),
          );
          expect(visibleText.length, name).toBeGreaterThan(0);
        }
        // 見出しは元の文のまま（一語ずつの span にしない・透明にしない）
        const blur = part(page, "blur-text");
        expect(await blur.evaluate((el) => getComputedStyle(el).opacity)).toBe(
          "1",
        );
        // 流れる列は最初の HTML で見えている（入りの演出で透明にしない）
        const firstItem = part(page, "logo-loop").locator("li").first();
        await expect(firstItem).toBeVisible();
        expect(
          await firstItem.evaluate((el) => getComputedStyle(el).opacity),
        ).toBe("1");
      } finally {
        await context.close();
      }
    });

    test("空入力: 項目が 0 件の ScrollStack・LogoLoop は何も描かない（空の一覧・空の領域を出さない）", async ({
      page,
    }) => {
      await page.goto(FIXTURE);
      // 作業用のページは、項目 0 件の ScrollStack・LogoLoop を data-fx-empty の箱に入れて置いている
      for (const name of ["scroll-stack", "logo-loop"]) {
        const host = page.locator(`[data-fx-empty="${name}"]`);
        await host.scrollIntoViewIfNeeded();
        await expect(host).toHaveCount(1);
        await page.waitForTimeout(300);
        await expect(host.locator("[data-rb], ul, [role=list], [role=region]")).toHaveCount(0);
      }
      // 項目のある方は 1 つずつ
      await expect(page.locator('[data-rb="scroll-stack"]')).toHaveCount(1);
      await expect(page.locator('[data-rb="logo-loop"]')).toHaveCount(1);
    });
  });
});
