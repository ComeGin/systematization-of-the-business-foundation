// React Bits の部品の包み（motion の *Island。2026-12-17 の Task 9）。設計書 §10 の候補のうち、試して採用した部品を作業用のページで確かめる。
// 作業用のページ（src/pages/dev-fixtures/[name].astro の motion）は開発のときだけあるので、a11y の自動検査（本番のビルドの preview）ではなく、
// dev サーバーで動く e2e（pnpm e2e）に置いた（Task 7 の story.spec.ts と同じ判断）。axe は a11y の検査と同じタグ（e2e/a11y/routes.ts）。
//
// 確かめること（計画の Task 9 の Step 2）:
//   - prefers-reduced-motion: reduce で動かない（同じ状態で 2 枚撮ったスクリーンショットが一致する）
//   - 自動で 5 秒を超えて動くもの（LogoLoop）には MotionPause のボタンがあり、押すと止まる
//   - 2026-12-18（Task 9B）: 404 の見出しの候補だった FuzzyText は DepthText（CSS 3D の押し出し）に替えて消した。DepthText は自分では動き続けない
//   - focus-visible で、hover と同じ反応がある（hover に反応する SpotlightCard・Magnet。ClickSpark は押したときの反応をキーボードでも）
//   - axe の違反が 0
//   - 2026-12-18（Task 9C）: 20 組の技法を網羅するための部品（LiquidEther・SpriteSheet・TrimPath）。末尾の describe にまとめた
//   - 2026-12-18（Task 9C の修正ラウンド 1）: MotionPath・Wipe・MatchCut（入ると 1 回だけ動く）、LiquidEther の装飾（CTA バナー。白い文字の
//     コントラスト）・外したときの文脈の解放・WebGL1 だけの端末・ソフトウェア描画のふり、SpriteSheet の絵の連なりの遅い読み込み
// 部品の根には data-rb="<名前>" を付けてある（テストの手がかり。見た目・読み上げには関わらない）。
import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";
import { AXE_TAGS } from "../a11y/routes";
import { settleAnimations } from "../support/dom";
import sharp from "sharp";
import {
  liveContexts,
  pretendGpu,
  pretendNoWebgl2,
  pretendSoftware,
  trackContexts,
} from "../support/motion";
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
    "depth-text",
    "liquid-ether",
    "sprite-sheet",
    "trim-path",
    "motion-path",
    "wipe",
    "match-cut",
  ])
    await show(page, name);
}

/** LogoLoop の列の位置（transform の x） */
const trackX = (page: Page) =>
  part(page, "logo-loop")
    .locator("[role=region] > div")
    .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m41);

/** 作業用のページの道具の帯の最後の項目（_MotionFixture.astro の tools の最後） */
const LAST_TOOL = "GA4";
/** 帯の最後の項目（流れる帯では写しが aria-hidden で重なるので、最初の 1 つ） */
const lastTool = (page: Page) =>
  part(page, "logo-loop").getByText(LAST_TOOL, { exact: true }).first();

/** 要素の textContent に、文がいくつ現れるか（NBSP は空白に読み替える） */
const occurrences = (whole: string, text: string) =>
  whole.replace(/\u00a0/g, " ").split(text).length - 1;

/** 一時停止のボタンの名前（見える文字 ＋ sr-only の対象名。間に空白が入ることがある） */
const pauseName = (label: string, target: string) =>
  new RegExp(`^${label}\\s*${target.replace(/[()（）]/g, (c) => "\\" + c)}$`);
const loopPause = (page: Page, name: string) =>
  part(page, "logo-loop")
    .locator("xpath=..")
    .getByRole("button", { name: pauseName(name, MOTION_PAUSE_TARGETS.marquee) });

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

    test("BlurText: 見出しの文字（textContent）は元の文を 1 回だけ含む（読み上げ用の写しを HTML に重ねない。検索エンジンに 2 回見せない）", async ({
      page,
    }) => {
      await page.goto(FIXTURE);
      for (const selector of ['h1[data-rb="blur-text"]', BLUR_H2]) {
        const heading = page.locator(selector);
        await expect(heading).toHaveAttribute("data-rb-ready", "");
        const text = (await heading.getAttribute("data-rb-text"))!;
        const whole = await heading.evaluate((el) => el.textContent ?? "");
        expect(occurrences(whole, text), selector).toBe(1);
        // 読み上げの名前も元の文の 1 回だけ
        await expect(heading).toHaveAccessibleName(text);
      }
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

    test("LogoLoop: 一時停止で止めると、折り返す一覧に替わり、Mobile の幅（375px）でも最後の項目まで見える", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 375, height: 800 });
      await page.goto(FIXTURE);
      const loop = await show(page, "logo-loop");
      await expect(loop.getByRole("region")).toHaveCount(1);
      await loopPause(page, MOTION_PAUSE.pause).click();
      await expect(loopPause(page, MOTION_PAUSE.resume)).toBeVisible();
      // 流れる帯（region）は消え、全部の項目が折り返して並ぶ
      await expect(loop.getByRole("region")).toHaveCount(0);
      await expect(loop.getByRole("list", { name: /.+/ })).toHaveCount(1);
      await loop.scrollIntoViewIfNeeded();
      await expect(lastTool(page)).toBeInViewport();
      // 再開すると帯に戻る
      await loopPause(page, MOTION_PAUSE.resume).click();
      await expect(loop.getByRole("region")).toHaveCount(1);
    });

    test("DepthText: 見出しの名前と文字は元の文 1 回だけで、押し出しの層は aria-hidden（文字は attr で描く）。入りの後は自分で動き続けない", async ({
      page,
    }) => {
      await page.goto(FIXTURE);
      const depth = await show(page, "depth-text");
      await expect(depth).toHaveAttribute("data-depth-ready", "");
      await expect(
        page.getByRole("heading", { level: 2, name: "404", exact: true }),
      ).toHaveCount(1);
      expect(occurrences((await depth.textContent()) ?? "", "404")).toBe(1);
      const layers = depth.locator("[data-depth-layer]");
      expect(await layers.count()).toBeGreaterThanOrEqual(8);
      expect(
        await layers.evaluateAll((els) => els.every((el) => el.getAttribute("aria-hidden") === "true" && el.textContent === "")),
      ).toBe(true);
      // 入り（約 1.2 秒）の後は止まる（一時停止のボタンは要らない）
      await page.waitForTimeout(1_500);
      expect(await stillFor(page, depth)).toBe(true);
      await expect(depth.getByRole("button")).toHaveCount(0);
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

      // DepthText: 押し出しは静止のまま出る（入りの伸びも、ポインターの傾きも無い）
      const depth = await show(page, "depth-text");
      await expect(depth).toHaveAttribute("data-depth-ready", "");
      await expect(depth.getByText("404").first()).toBeVisible();
      expect(await stillFor(page, depth)).toBe(true);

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
          "depth-text",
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

    test("入力: 動きを減らす設定・JavaScript なしでは、LogoLoop は折り返す一覧で、Mobile の幅（375px）でも最後の項目が見える", async ({
      page,
      browser,
      baseURL,
    }) => {
      await page.setViewportSize({ width: 375, height: 800 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(FIXTURE);
      const loop = await show(page, "logo-loop");
      await expect(loop.getByRole("region")).toHaveCount(0);
      await expect(lastTool(page)).toBeInViewport();

      const context = await browser.newContext({
        javaScriptEnabled: false,
        baseURL,
        viewport: { width: 375, height: 800 },
      });
      const noJs = await context.newPage();
      try {
        await noJs.goto(FIXTURE);
        const root = part(noJs, "logo-loop");
        await root.scrollIntoViewIfNeeded();
        await expect(root.getByRole("region")).toHaveCount(0);
        await expect(lastTool(noJs)).toBeInViewport();
      } finally {
        await context.close();
      }
    });

    test("入力: 低い画面（320×256。400% の拡大に当たる）では、ScrollStack のカードが重ならず、どのカードも最後の行まで画面に出せる（1.4.10）", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 320, height: 256 });
      await page.goto(FIXTURE);
      const stack = await show(page, "scroll-stack");
      const slots = stack.locator("[data-stack-slot]");
      const count = await slots.count();
      expect(count).toBeGreaterThan(1);
      for (let i = 0; i < count; i++) {
        const last = slots.nth(i).locator("p").last();
        await last.scrollIntoViewIfNeeded();
        await nextFrames(page);
        await page.waitForTimeout(200);
        const result = await last.evaluate((el, index) => {
          const rect = el.getBoundingClientRect();
          const inView = rect.top >= 0 && rect.bottom <= window.innerHeight;
          const slotsAll = Array.from(
            el.closest("[role=list]")!.querySelectorAll("[data-stack-slot]"),
          );
          const covered = slotsAll.slice(index + 1).some((slot) => {
            const r = (slot.firstElementChild as HTMLElement).getBoundingClientRect();
            return r.top < rect.bottom && r.bottom > rect.top && r.left < rect.right && r.right > rect.left;
          });
          return { inView, covered };
        }, i);
        expect(result, `カード ${i + 1}`).toEqual({ inView: true, covered: false });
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

// 20 組の技法を網羅するための部品（2026-12-18 の Task 9C。対応表は src/modules/motion/vendor/react-bits/README.md）。
//   - LiquidEther（React Bits。WebGL2 の流体〈GPGPU〉）: 5 秒を超えて動くので MotionPause。GPU の無い端末・動きを減らす設定では静止画
//   - SpriteSheet（自作。Blender で焼いた絵の連なり ＋ 小さな状態機械）: 入ると 1 回跳ね、hover・フォーカスで振り向いてその絵で止まる
//   - TrimPath（自作。輪の線を stroke-dashoffset で描く）: スクロールに合わせて描かれる（自分では動かない）
/** 流体の描く面（静止画と canvas を重ねる箱） */
const fluidStage = (root: Locator) => root.locator("[data-liquid-stage]");
/** 流体をかき混ぜた回数（hover とフォーカスで増える。テストの手がかり） */
const stirs = async (root: Locator) =>
  Number((await root.getAttribute("data-rb-stirs")) ?? "0");
/** 絵の連なりの今の位置（background-position-x） */
const spriteFrame = (root: Locator) =>
  root
    .locator("[data-sprite-frames]")
    .evaluate((el) => getComputedStyle(el).backgroundPositionX);
/** 輪の線の stroke-dashoffset（pathLength=1。0 で描き終え、1 で何も描かない） */
const trimOffset = (root: Locator) =>
  root
    .locator("[data-trim-stroke]")
    .evaluate((el) => parseFloat(getComputedStyle(el).strokeDashoffset));
/** 輪の中心が画面の高さの fraction の位置に来るまでスクロールする */
async function scrollRingTo(page: Page, root: Locator, fraction: number) {
  await root.evaluate((el, f) => {
    const rect = el.getBoundingClientRect();
    window.scrollTo(0, window.scrollY + rect.top + rect.height / 2 - window.innerHeight * f);
  }, fraction);
  await nextFrames(page);
  await nextFrames(page);
}

test.describe("20 組の技法の部品（Task 9C）", () => {
  test.setTimeout(120_000);

  test.describe("正常系", () => {
    test("LiquidEther: GPU のある端末では流体が動き、MotionPause のボタンで止まる（5 秒を超えて動く。canvas は aria-hidden）", async ({
      page,
    }) => {
      await pretendGpu(page);
      await page.goto(FIXTURE);
      const fluid = await show(page, "liquid-ether");
      await expect(fluid).toHaveAttribute("data-rb-state", "live", { timeout: 30_000 });
      const canvas = fluid.locator("canvas");
      await expect(canvas).toHaveCount(1);
      await expect(canvas).toHaveAttribute("aria-hidden", "true");
      expect(await stillFor(page, fluidStage(fluid), 600)).toBe(false);
      const pause = fluid.getByRole("button", {
        name: pauseName(MOTION_PAUSE.pause, MOTION_PAUSE_TARGETS.cta),
      });
      await expect(pause).toBeVisible();
      await pause.click();
      await expect(fluid).toHaveAttribute("data-rb-state", "paused");
      await expect(
        fluid.getByRole("button", { name: pauseName(MOTION_PAUSE.resume, MOTION_PAUSE_TARGETS.cta) }),
      ).toBeVisible();
      await page.waitForTimeout(300);
      expect(await stillFor(page, fluidStage(fluid))).toBe(true);
    });

    test("LiquidEther: hover でも、中のリンクへキーボードで移っても（focus-visible）、流体がかき混ぜられる", async ({
      page,
    }) => {
      await pretendGpu(page);
      await page.goto(FIXTURE);
      const fluid = await show(page, "liquid-ether");
      await expect(fluid).toHaveAttribute("data-rb-state", "live", { timeout: 30_000 });
      const before = await stirs(fluid);
      const box = (await fluidStage(fluid).boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 10);
      await expect.poll(() => stirs(fluid)).toBeGreaterThan(before);
      await page.mouse.move(0, 0);
      const afterHover = await stirs(fluid);
      await tabInto(page, "#fx-liquid-before");
      await expect(fluid.getByRole("link")).toBeFocused();
      await expect.poll(() => stirs(fluid)).toBeGreaterThan(afterHover);
    });

    test("SpriteSheet: 入ると 1 回だけ跳ね、5 秒以内に止まる。hover でも中のリンクへのフォーカスでも振り向き、その絵で止まる（hold）", async ({
      page,
    }) => {
      await page.goto(FIXTURE);
      const sprite = await show(page, "sprite-sheet");
      await expect(sprite).toHaveAttribute("data-rb-hops", "1");
      await expect(sprite).toHaveAttribute("data-rb-state", "idle", { timeout: 5_000 });
      expect(await stillFor(page, sprite)).toBe(true);
      await expect(sprite.getByRole("button")).toHaveCount(0);
      // 絵の層は飾り（aria-hidden）。中身の文字は slot の 1 回だけ
      await expect(sprite.locator("[data-sprite-frames]")).toHaveAttribute("aria-hidden", "true");
      const idleFrame = await spriteFrame(sprite);

      const box = (await sprite.locator("[data-sprite-frames]").boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await expect(sprite).toHaveAttribute("data-rb-state", "peek");
      await page.waitForTimeout(900);
      const hoverFrame = await spriteFrame(sprite);
      expect(hoverFrame).not.toBe(idleFrame);
      expect(await stillFor(page, sprite.locator("[data-sprite-frames]"), 500)).toBe(true);
      await page.mouse.move(0, 0);
      await expect(sprite).toHaveAttribute("data-rb-state", "idle", { timeout: 3_000 });

      await tabInto(page, "#fx-sprite-before");
      await expect(sprite.getByRole("link")).toBeFocused();
      await expect(sprite).toHaveAttribute("data-rb-state", "peek");
      await page.waitForTimeout(900);
      expect(await spriteFrame(sprite)).toBe(hoverFrame);
      // 入りの跳ねは 1 回だけ（行き来しても増えない）
      await expect(sprite).toHaveAttribute("data-rb-hops", "1");
    });

    test("TrimPath: 下から入ると、スクロールに合わせて輪が描かれ、通り過ぎると閉じる。自分では動かない（ボタンも無い）", async ({
      page,
    }) => {
      await page.goto(FIXTURE);
      const ring = part(page, "trim-path");
      await expect(ring).toHaveAttribute("data-rb-ready", "");
      await expect(ring).toHaveAttribute("data-rb-state", "scrub");
      await expect(ring.locator("svg")).toHaveAttribute("aria-hidden", "true");
      await scrollRingTo(page, ring, 0.95);
      const early = await trimOffset(ring);
      await scrollRingTo(page, ring, 0.6);
      const middle = await trimOffset(ring);
      await scrollRingTo(page, ring, 0.2);
      const late = await trimOffset(ring);
      expect(early).toBeGreaterThan(0.5);
      expect(middle).toBeLessThan(early);
      expect(late).toBeLessThan(0.01);
      expect(await stillFor(page, ring)).toBe(true);
      await expect(ring.getByRole("button")).toHaveCount(0);
    });
  });

  test.describe("異常系", () => {
    test("入力: ソフトウェア描画（GPU の無い端末）では、LiquidEther は WebGL を作らず静止画のまま（ボタンも出さない）", async ({
      page,
    }) => {
      // 検証の機械が GPU を持っていても、renderer を SwiftShader と答えさせる（機械に頼らない）
      await pretendSoftware(page);
      await page.goto(FIXTURE);
      const fluid = await show(page, "liquid-ether");
      await page.waitForTimeout(1_500);
      await expect(fluid).toHaveAttribute("data-rb-state", "still");
      await expect(fluid.locator("canvas")).toHaveCount(0);
      await expect(fluid.getByRole("button")).toHaveCount(0);
      await expect(fluid.locator("[data-liquid-still]")).toBeVisible();
      expect(await stillFor(page, fluidStage(fluid))).toBe(true);
    });

    test("入力: reduced-motion では、LiquidEther・SpriteSheet・TrimPath は動かない（2 枚が一致する）。axe の違反も 0", async ({
      page,
    }) => {
      await pretendGpu(page);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(FIXTURE);

      const fluid = await show(page, "liquid-ether");
      await page.waitForTimeout(1_000);
      await expect(fluid).toHaveAttribute("data-rb-state", "still");
      await expect(fluid.locator("canvas")).toHaveCount(0);
      await expect(fluid.getByRole("button")).toHaveCount(0);
      expect(await stillFor(page, fluidStage(fluid))).toBe(true);

      const sprite = await show(page, "sprite-sheet");
      await expect(sprite).toHaveAttribute("data-rb-hops", "0");
      const box = (await sprite.locator("[data-sprite-frames]").boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(300);
      await expect(sprite).toHaveAttribute("data-rb-state", "idle");
      expect(await stillFor(page, sprite)).toBe(true);
      await page.mouse.move(0, 0);

      const ring = await show(page, "trim-path");
      await expect(ring).toHaveAttribute("data-rb-state", "static");
      await scrollRingTo(page, ring, 0.9);
      expect(await trimOffset(ring)).toBe(0);
      expect(await stillFor(page, ring)).toBe(true);

      expect(await axeViolations(page)).toEqual([]);
    });

    test("入力: JavaScript を無効にすると、静止画・最初の絵・描き終えた輪が最初の HTML で見える", async ({
      browser,
      baseURL,
    }) => {
      const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
      const page = await context.newPage();
      try {
        await page.goto(FIXTURE);
        const fluid = part(page, "liquid-ether");
        await fluid.scrollIntoViewIfNeeded();
        await expect(fluid.locator("[data-liquid-still]")).toBeVisible();
        await expect(fluid.locator("canvas")).toHaveCount(0);

        const sprite = part(page, "sprite-sheet");
        await sprite.scrollIntoViewIfNeeded();
        await expect(sprite.locator("[data-sprite-frames]")).toBeVisible();
        expect(parseFloat(await spriteFrame(sprite))).toBe(0);
        await expect(sprite.getByRole("link")).toBeVisible();

        const ring = part(page, "trim-path");
        await ring.scrollIntoViewIfNeeded();
        expect(await trimOffset(ring)).toBe(0);
        await expect(ring.locator("[data-trim-node]").first()).toBeVisible();
      } finally {
        await context.close();
      }
    });
  });
});

// 2026-12-18（Task 9C の修正ラウンド 1）。網羅の表を実際に満たす小さな部品と、LiquidEther・SpriteSheet の直し。
//   - MotionPath（offset-path ＋ offset-rotate: auto。紙飛行機が道に沿って向きを変える。12・5）
//   - Wipe（clip-path: inset() で章の頭を拭い出す。4）
//   - MatchCut（前の場面〈茶碗の縁〉と次の場面〈ループの輪〉の形と位置をそろえて切り替える。8）
//   - LiquidEther の装飾（CTA バナーの slot="decoration"。上の白い文字が流体のいちばん明るい所でも 4.5:1）
//   - LiquidEther を外したときに文脈を手放す（ClientRouter で 20 往復しても文脈が増えず、工房の舞台が生きている）
const FIXTURE_CTA = "/dev-fixtures/motion-cta/";
const FIXTURE_TALL = "/dev-fixtures/motion-tall/";

/** 2 つの箱が交わるか（辺が接するだけは交わらない） */
const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const STORY = "/dev-fixtures/story/";

/** 状態が play を経て done になるまで待ち、play を見てから done までの時間（ms）を返す */
async function playsOnce(page: Page, root: Locator) {
  await expect(root).toHaveAttribute("data-rb-state", "play", { timeout: 10_000 });
  const started = Date.now();
  await expect(root).toHaveAttribute("data-rb-state", "done", { timeout: 6_000 });
  return Date.now() - started;
}

/** Wipe の拭う層（[data-wipe-mask]）の clip-path */
const wipeClip = (root: Locator) =>
  root.locator("[data-wipe-mask]").evaluate((el) => getComputedStyle(el).clipPath);

/** 根の中で動いている（running の）animation の数 */
const runningIn = (root: Locator) =>
  root.evaluate(
    (el) =>
      document
        .getAnimations()
        .filter(
          (a) =>
            a.playState === "running" &&
            el.contains((a.effect as KeyframeEffect | null)?.target ?? null),
        ).length,
  );

/** 入ると 1 回動く部品に共通の「止まった後」の検査: 自分では動かず、ボタンも無く、hover・フォーカスで動き直さない */
async function staysDone(page: Page, root: Locator) {
  expect(await stillFor(page, root, 600)).toBe(true);
  await expect(root.getByRole("button")).toHaveCount(0);
  const box = (await root.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(200);
  await expect(root).toHaveAttribute("data-rb-state", "done");
  expect(await runningIn(root)).toBe(0);
  await page.mouse.move(0, 0);
}

/** 紙飛行機の向き（鼻と尾の点を結ぶ向き。度）と、道の接線の向き（同じ進み具合の点。度） */
const headingAt = (root: Locator, fraction: number) =>
  root.evaluate((el, f) => {
    const plane = el.querySelector<HTMLElement>("[data-path-plane]")!;
    const animation = plane.getAnimations()[0];
    animation.pause();
    const total = Number(animation.effect!.getComputedTiming().duration);
    animation.currentTime = total * f;
    const distance = parseFloat(getComputedStyle(plane).offsetDistance) / 100;
    const center = (sel: string) => {
      const r = plane.querySelector(sel)!.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    const nose = center("[data-path-nose]");
    const tail = center("[data-path-tail]");
    const line = el.querySelector<SVGPathElement>("[data-path-line]")!;
    const length = line.getTotalLength();
    const a = line.getPointAtLength(Math.max(0, distance * length - 1));
    const b = line.getPointAtLength(Math.min(length, distance * length + 1));
    const deg = (y: number, x: number) => (Math.atan2(y, x) * 180) / Math.PI;
    return {
      heading: deg(nose.y - tail.y, nose.x - tail.x),
      tangent: deg(b.y - a.y, b.x - a.x),
    };
  }, fraction);

/** 2 つの角度（度）の差（0〜180） */
const angleGap = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

/** PNG のスクリーンショットの、画素ごとの相対輝度（WCAG）の最大と最小 */
async function luminanceRange(png: Buffer) {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  let max = 0;
  let min = 1;
  for (let i = 0; i < data.length; i += info.channels) {
    const l = 0.2126 * lin(data[i]) + 0.7152 * lin(data[i + 1]) + 0.0722 * lin(data[i + 2]);
    if (l > max) max = l;
    if (l < min) min = l;
  }
  return { max, min };
}

/** 白い文字（相対輝度 1）との比 */
const contrastWithWhite = (luminance: number) => 1.05 / (luminance + 0.05);

/** CTA バナーの、角の丸みを除いた内側（文字とボタン・一時停止のボタンを隠してから）を撮る */
async function bannerShot(page: Page) {
  const banner = page.locator("#fx-cta-banner");
  const box = (await banner.boundingBox())!;
  const inset = 16;
  return page.screenshot({
    clip: { x: box.x + inset, y: box.y + inset, width: box.width - inset * 2, height: box.height - inset * 2 },
    animations: "allow",
  });
}

/** CTA バナーの中の文字・ボタンの列と、一時停止のボタンを見えなくする（装飾の面だけを測る） */
const hideBannerText = (page: Page) =>
  page.locator("#fx-cta-banner").evaluate((aside) => {
    for (const child of Array.from(aside.children)) {
      if (!child.matches('[data-rb="liquid-ether"]')) (child as HTMLElement).style.visibility = "hidden";
    }
    aside.querySelectorAll<HTMLElement>('[data-rb="liquid-ether"] button').forEach((b) => (b.style.visibility = "hidden"));
  });

/** ClientRouter で path へ移る（リンクを押したときと同じ経路）。移った後の astro:page-load を待つ */
async function routerGo(page: Page, path: string) {
  await page.evaluate(
    (to) =>
      new Promise<void>((resolve) => {
        document.addEventListener("astro:page-load", () => resolve(), { once: true });
        const link = document.createElement("a");
        link.href = to;
        document.body.append(link);
        link.click();
      }),
    path,
  );
  await expect(page).toHaveURL(new RegExp(`${path}$`), { timeout: 60_000 });
}

/** 工房の舞台（#atelier-stage の canvas）の WebGL の文脈が、まだ失われていないか */
const atelierAlive = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("#atelier-stage canvas");
    const gl = (canvas?.getContext("webgl2") ?? canvas?.getContext("webgl")) as WebGLRenderingContext | null | undefined;
    return !!gl && !gl.isContextLost();
  });

test.describe("20 組の技法の部品（Task 9C の修正ラウンド 1）", () => {
  test.setTimeout(180_000);

  test.describe("正常系", () => {
    test("MotionPath: 下から入ると紙飛行機が道に沿って 1 回飛び、進む向きへ機首を向け（auto-orient）、5 秒以内に終点で止まる", async ({
      page,
    }) => {
      await page.goto(FIXTURE);
      const path = part(page, "motion-path");
      await expect(path).toHaveAttribute("data-rb-ready", "");
      await expect(path).toHaveAttribute("data-rb-state", "armed");
      await expect(path.locator("svg.motion-path__route")).toHaveAttribute("aria-hidden", "true");
      await expect(path.locator("[data-path-plane]")).toHaveAttribute("aria-hidden", "true");
      await path.scrollIntoViewIfNeeded();
      await expect(path).toHaveAttribute("data-rb-state", "play", { timeout: 10_000 });
      // 途中の 2 か所で、機首の向きが道の接線と同じで、その向きが変わっている
      const early = await headingAt(path, 0.2);
      const late = await headingAt(path, 0.7);
      expect(angleGap(early.heading, early.tangent)).toBeLessThan(12);
      expect(angleGap(late.heading, late.tangent)).toBeLessThan(12);
      expect(angleGap(early.heading, late.heading)).toBeGreaterThan(20);
      await path.evaluate((el) => el.querySelector<HTMLElement>("[data-path-plane]")!.getAnimations()[0].play());
      await expect(path).toHaveAttribute("data-rb-state", "done", { timeout: 5_000 });
      expect(
        await path.locator("[data-path-plane]").evaluate((el) => getComputedStyle(el).offsetDistance),
      ).toBe("100%");
      await staysDone(page, path);
    });

    test("Wipe: 下から入ると章の頭が clip-path: inset() で左から拭い出され、5 秒以内に全部見えて止まる", async ({ page }) => {
      await page.goto(FIXTURE);
      const wipe = part(page, "wipe");
      await expect(wipe).toHaveAttribute("data-rb-ready", "");
      await expect(wipe).toHaveAttribute("data-rb-state", "armed");
      expect(await wipeClip(wipe)).toBe("inset(0px 100% 0px 0px)");
      await wipe.scrollIntoViewIfNeeded();
      expect(await playsOnce(page, wipe)).toBeLessThan(5_000);
      expect(await wipeClip(wipe)).toBe("none");
      await expect(wipe.getByRole("heading")).toBeVisible();
      await staysDone(page, wipe);
    });

    test("Wipe: 入る前に中のリンクへキーボードで移ると、すぐに全部見せる（拭い出しを待たない）", async ({ page }) => {
      await page.goto(FIXTURE);
      const wipe = part(page, "wipe");
      await expect(wipe).toHaveAttribute("data-rb-state", "armed");
      await tabInto(page, "#fx-wipe-before");
      await expect(wipe.getByRole("link")).toBeFocused();
      await expect(wipe).toHaveAttribute("data-rb-state", "done", { timeout: 300 });
      expect(await wipeClip(wipe)).toBe("none");
    });

    test("MatchCut: 前の場面（茶碗の縁）と次の場面（ループの輪）の形と位置がそろい、入ると 1 回だけ切り替わって止まる", async ({
      page,
    }) => {
      await page.goto(FIXTURE);
      const cut = part(page, "match-cut");
      await expect(cut).toHaveAttribute("data-rb-ready", "");
      await expect(cut).toHaveAttribute("data-rb-state", "armed");
      await expect(cut.locator("svg")).toHaveAttribute("aria-hidden", "true");
      const shapes = cut.locator("[data-cut-shape]");
      await expect(shapes).toHaveCount(2);
      const [a, b] = [(await shapes.nth(0).boundingBox())!, (await shapes.nth(1).boundingBox())!];
      for (const key of ["x", "y", "width", "height"] as const) expect(Math.abs(a[key] - b[key])).toBeLessThanOrEqual(1);
      const opacity = (scene: string) =>
        cut.locator(`[data-cut-scene="${scene}"]`).evaluate((el) => Number(getComputedStyle(el).opacity));
      expect(await opacity("before")).toBe(1);
      expect(await opacity("after")).toBe(0);
      await cut.scrollIntoViewIfNeeded();
      expect(await playsOnce(page, cut)).toBeLessThan(5_000);
      expect(await opacity("before")).toBe(0);
      expect(await opacity("after")).toBe(1);
      await staysDone(page, cut);
    });

    test("LiquidEther（CTA バナーの装飾）: 流体のいちばん明るい所でも白い文字と 4.5:1 以上。根は aside 全体に広がり、axe の違反も 0", async ({
      page,
    }) => {
      await pretendGpu(page);
      await page.goto(FIXTURE_CTA);
      const fluid = part(page, "liquid-ether");
      await expect(fluid).toHaveAttribute("data-rb-state", "live", { timeout: 30_000 });
      await expect(fluid.locator("canvas")).toHaveAttribute("aria-hidden", "true");
      const [banner, root] = [(await page.locator("#fx-cta-banner").boundingBox())!, (await fluid.boundingBox())!];
      for (const key of ["x", "y", "width", "height"] as const) expect(Math.abs(banner[key] - root[key])).toBeLessThanOrEqual(1);
      // 一時停止のボタンは CTA の後（DOM の順）
      await expect(fluid.getByRole("button", { name: pauseName(MOTION_PAUSE.pause, MOTION_PAUSE_TARGETS.cta) })).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);

      await hideBannerText(page);
      const box = (await page.locator("#fx-cta-banner").boundingBox())!;
      let brightest = 0;
      let darkest = 1;
      for (let i = 0; i < 6; i++) {
        // かき混ぜて、いちばん明るくなりやすい形も測る
        await page.mouse.move(box.x + 40 + i * 60, box.y + box.height / 2);
        await page.mouse.move(box.x + 120 + i * 60, box.y + box.height / 2 + 20, { steps: 4 });
        await page.waitForTimeout(400);
        const range = await luminanceRange(await bannerShot(page));
        brightest = Math.max(brightest, range.max);
        darkest = Math.min(darkest, range.min);
      }
      test.info().annotations.push({
        type: "luminance",
        description: JSON.stringify({ brightest, darkest, worst: contrastWithWhite(brightest), best: contrastWithWhite(darkest) }),
      });
      expect(contrastWithWhite(brightest)).toBeGreaterThanOrEqual(4.5);
      expect(contrastWithWhite(darkest)).toBeGreaterThanOrEqual(4.5);
    });

    test("LiquidEther: 外す（ClientRouter で離れる）たびに文脈を手放し、20 往復しても文脈が増えず、工房の舞台が生きている", async ({
      page,
    }) => {
      test.setTimeout(900_000);
      await page.addInitScript(() => {
        try {
          sessionStorage.setItem("atelier:quality", JSON.stringify({ live: true, dpr: 1 }));
          if (sessionStorage.getItem("motion:atelier") === "paused" && !sessionStorage.getItem("e2e:atelier-running")) {
            sessionStorage.setItem("motion:atelier", "running");
            sessionStorage.setItem("e2e:atelier-running", "1");
          }
        } catch {}
      });
      await pretendGpu(page);
      await trackContexts(page);
      await page.goto(STORY);
      await expect(page.locator("html")).toHaveAttribute("data-stage", "live", { timeout: 200_000 });
      expect(await atelierAlive(page)).toBe(true);
      const rounds = Number(process.env.E2E_ROUNDS ?? 20);
      for (let round = 0; round < rounds; round++) {
        await routerGo(page, FIXTURE_CTA);
        await expect(part(page, "liquid-ether")).toHaveAttribute("data-rb-state", "live", { timeout: 30_000 });
        await routerGo(page, STORY);
      }
      const counts = await liveContexts(page);
      test.info().annotations.push({ type: "contexts", description: JSON.stringify(counts) });
      expect(counts.created, JSON.stringify(counts.owners)).toBeGreaterThanOrEqual(rounds + 1);
      // 上限（2026-12-18 のコントローラーの裁定）: 工房の舞台 1 ＋ ヘッダーの GooeyNav 1 ＋ 本文の WebGL 1 つまで（README の WebGL の表）
      expect(counts.max, JSON.stringify(counts.owners)).toBeLessThanOrEqual(3);
      // 最後は story に戻っている: 舞台と GooeyNav だけ
      expect(counts.live, JSON.stringify(counts.owners)).toBeLessThanOrEqual(2);
      expect(await atelierAlive(page)).toBe(true);
      await expect(page.locator("html")).toHaveAttribute("data-stage", "live");
    });

    test("LiquidEther（CTA バナーの装飾）: Mobile の幅でも、一時停止のボタンは全幅の CTA と重ならず、押せる（修正ラウンド 2）", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 375, height: 760 });
      await pretendGpu(page);
      await page.goto(FIXTURE_CTA);
      const fluid = part(page, "liquid-ether");
      await expect(fluid).toHaveAttribute("data-rb-state", "live", { timeout: 30_000 });
      const pause = fluid.getByRole("button", { name: pauseName(MOTION_PAUSE.pause, MOTION_PAUSE_TARGETS.cta) });
      await pause.scrollIntoViewIfNeeded();
      const cta = page.locator("#fx-cta-banner").getByRole("link", { name: "相談の日時を選ぶ" });
      const [button, link, banner] = [(await pause.boundingBox())!, (await cta.boundingBox())!, (await page.locator("#fx-cta-banner").boundingBox())!];
      expect(link.width, "CTA は Mobile で全幅").toBeGreaterThan(banner.width * 0.7);
      expect(overlaps(button, link), JSON.stringify({ button, link })).toBe(false);
      expect(button.y + button.height).toBeLessThanOrEqual(banner.y + banner.height);
      // 押せる: ボタンの中心のいちばん上の要素がボタン自身（CTA の列に覆われていない）
      const onTop = await pause.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !!hit && (hit === el || el.contains(hit));
      });
      expect(onTop).toBe(true);
      await pause.click();
      await expect(fluid.getByRole("button", { name: pauseName(MOTION_PAUSE.resume, MOTION_PAUSE_TARGETS.cta) })).toBeVisible();
    });

    test("Wipe: 画面の 3 倍より高い章の頭でも、スクロールすると拭い終わる（根の半分が同時に入らなくても入ったとみなす。修正ラウンド 2）", async ({
      page,
    }) => {
      await page.goto(FIXTURE_TALL);
      const wipe = page.locator("#fx-wipe-tall").locator('[data-rb="wipe"]');
      await expect(wipe).toHaveAttribute("data-rb-ready", "");
      await expect(wipe).toHaveAttribute("data-rb-state", "armed");
      const [height, viewport] = await wipe.evaluate((el) => [el.getBoundingClientRect().height, window.innerHeight]);
      expect(height).toBeGreaterThan(viewport * 3);
      // 根の上端を画面の上に合わせる（見えるのは画面の高さだけ。根の高さの 1/3 未満）
      await wipe.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY));
      expect(await playsOnce(page, wipe)).toBeLessThan(5_000);
      expect(await wipeClip(wipe)).toBe("none");
      await expect(wipe.getByRole("heading")).toBeVisible();
    });

    test("Wipe: マウントの後に画面が縮んで根が画面の 3 倍より高くなっても、少しずつスクロールすると拭い終わる（区切りを計算し直す。修正ラウンド 3）", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(FIXTURE_TALL);
      const wipe = page.locator("#fx-wipe-grow").locator('[data-rb="wipe"]');
      await expect(wipe).toHaveAttribute("data-rb-ready", "");
      await expect(wipe).toHaveAttribute("data-rb-state", "armed");
      const tall = () => wipe.evaluate((el) => [el.getBoundingClientRect().height, window.innerHeight]);
      const [before, viewport] = await tall();
      expect(before, "マウントのときは画面の 2 倍より低い").toBeLessThan(viewport * 2);
      // 画面を縮める（横向きにした・ウィンドウを縮めた）。根は画面の 3 倍を超える
      await page.setViewportSize({ width: 1280, height: 300 });
      await expect.poll(async () => { const [h, v] = await tall(); return h > v * 3; }).toBe(true);
      await expect(wipe).toHaveAttribute("data-rb-state", "armed");
      // 一気に飛ぶと、最初の交差の知らせに見えている高さが全部載るので、40px ずつ下へ送る（見え始めは判定に届かない）
      await page.evaluate(async (selector) => {
        const el = document.querySelector<HTMLElement>(selector)!;
        const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        while (el.getBoundingClientRect().top > 0) {
          window.scrollBy(0, 40);
          await frame();
        }
      }, '#fx-wipe-grow [data-rb="wipe"]');
      await expect(wipe).toHaveAttribute("data-rb-state", "done", { timeout: 10_000 });
      expect(await wipeClip(wipe)).toBe("none");
    });

    test("SpriteSheet: 絵の連なり（tea-turn）は、近づくまで読まない（最初は 0 枚目だけの小さな絵）", async ({ page }) => {
      const strips: string[] = [];
      page.on("request", (request) => {
        if (/tea-turn/.test(request.url())) strips.push(request.url());
      });
      await page.goto(FIXTURE);
      const sprite = part(page, "sprite-sheet");
      await expect(sprite).toHaveAttribute("data-rb-ready", "");
      await page.waitForTimeout(1_000);
      expect(strips).toEqual([]);
      await expect(sprite).not.toHaveAttribute("data-sprite-loaded", /.*/);
      expect(await sprite.locator("[data-sprite-frames]").evaluate((el) => getComputedStyle(el).backgroundImage)).toMatch(/tea-0/);
      await sprite.scrollIntoViewIfNeeded();
      await expect(sprite).toHaveAttribute("data-sprite-loaded", "", { timeout: 10_000 });
      expect(strips.length).toBeGreaterThanOrEqual(1);
      await expect(sprite).toHaveAttribute("data-rb-hops", "1");
    });
  });

  test.describe("異常系", () => {
    test("入力: WebGL1 だけの端末では、LiquidEther の一時停止のボタンを一度も出さない（出てから消えるボタンを作らない）", async ({
      page,
    }) => {
      await pretendGpu(page);
      await pretendNoWebgl2(page);
      await page.addInitScript(() => {
        const w = window as unknown as { __liquidButtons: number };
        w.__liquidButtons = 0;
        const count = () => {
          w.__liquidButtons = Math.max(
            w.__liquidButtons,
            document.querySelectorAll('[data-rb="liquid-ether"] button').length,
          );
        };
        document.addEventListener("DOMContentLoaded", () => {
          new MutationObserver(count).observe(document.body, { childList: true, subtree: true });
        });
      });
      await page.goto(FIXTURE);
      const fluid = await show(page, "liquid-ether");
      await page.waitForTimeout(1_500);
      await expect(fluid).toHaveAttribute("data-rb-state", "still");
      await expect(fluid.locator("canvas")).toHaveCount(0);
      expect(await page.evaluate(() => (window as unknown as { __liquidButtons: number }).__liquidButtons)).toBe(0);
      await expect(fluid.locator("[data-liquid-still]")).toBeVisible();
    });

    test("入力: reduced-motion では、MotionPath・Wipe・MatchCut は終わった形（終点・全部見える・次の場面）のまま、装飾の静止画も白い文字と 4.5:1", async ({
      page,
    }) => {
      const strips: string[] = [];
      page.on("request", (request) => {
        if (/tea-turn/.test(request.url())) strips.push(request.url());
      });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(FIXTURE);
      for (const name of ["motion-path", "wipe", "match-cut"]) {
        const root = await show(page, name);
        await expect(root).toHaveAttribute("data-rb-state", "static");
        expect(await stillFor(page, root, 500)).toBe(true);
      }
      expect(await part(page, "motion-path").locator("[data-path-plane]").evaluate((el) => getComputedStyle(el).offsetDistance)).toBe("100%");
      expect(await wipeClip(part(page, "wipe"))).toBe("none");
      expect(await part(page, "match-cut").locator('[data-cut-scene="after"]').evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
      // 動きを減らす設定では、絵の連なりを読まない
      const sprite = await show(page, "sprite-sheet");
      await page.waitForTimeout(500);
      expect(strips).toEqual([]);
      await expect(sprite).not.toHaveAttribute("data-sprite-loaded", /.*/);
      expect(await axeViolations(page)).toEqual([]);

      await page.goto(FIXTURE_CTA);
      const fluid = await show(page, "liquid-ether");
      await expect(fluid).toHaveAttribute("data-rb-state", "still");
      await hideBannerText(page);
      const range = await luminanceRange(await bannerShot(page));
      expect(contrastWithWhite(range.max)).toBeGreaterThanOrEqual(4.5);
      expect(await axeViolations(page)).toEqual([]);
    });

    test("入力: 印刷では、入る前（armed）の部品も終わった形で、中身がすべて見える（修正ラウンド 2）", async ({ page }) => {
      await page.goto(FIXTURE);
      const [wipe, path, cut] = [part(page, "wipe"), part(page, "motion-path"), part(page, "match-cut")];
      for (const root of [wipe, path, cut]) await expect(root).toHaveAttribute("data-rb-state", "armed");
      await page.emulateMedia({ media: "print" });
      expect(await wipeClip(wipe)).toBe("none");
      expect(await path.locator("[data-path-plane]").evaluate((el) => getComputedStyle(el).offsetDistance)).toBe("100%");
      expect(await cut.locator('[data-cut-scene="after"]').evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
      await page.emulateMedia({ media: "screen" });
      expect(await wipeClip(wipe)).toBe("inset(0px 100% 0px 0px)");
    });

    test("入力: JavaScript を無効にすると、MotionPath・Wipe・MatchCut は終わった形で、中身がすべて見える", async ({ browser, baseURL }) => {
      const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
      const page = await context.newPage();
      try {
        await page.goto(FIXTURE);
        const path = part(page, "motion-path");
        await path.scrollIntoViewIfNeeded();
        await expect(path).toHaveAttribute("data-rb-state", "static");
        expect(await path.locator("[data-path-plane]").evaluate((el) => getComputedStyle(el).offsetDistance)).toBe("100%");
        await expect(path.locator("[data-path-plane]")).toBeVisible();

        const wipe = part(page, "wipe");
        await wipe.scrollIntoViewIfNeeded();
        expect(await wipeClip(wipe)).toBe("none");
        await expect(wipe.getByRole("heading")).toBeVisible();
        await expect(wipe.getByRole("link")).toBeVisible();

        const cut = part(page, "match-cut");
        await cut.scrollIntoViewIfNeeded();
        expect(await cut.locator('[data-cut-scene="after"]').evaluate((el) => getComputedStyle(el).opacity)).toBe("1");

        await page.goto(FIXTURE_CTA);
        const fluid = part(page, "liquid-ether");
        await expect(fluid.locator("[data-liquid-still]")).toBeVisible();
        await expect(page.getByRole("link", { name: "相談の日時を選ぶ" })).toBeVisible();
      } finally {
        await context.close();
      }
    });
  });
});
