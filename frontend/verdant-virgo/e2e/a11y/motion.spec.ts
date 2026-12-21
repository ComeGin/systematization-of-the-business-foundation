// モーションの検査（計画書の検証 9。動きの規則 1〜8、WCAG 2.2.2・2.3.1・2.1.1・2.4.7・2.5.8・4.1.3・1.4.3）。
// 部品の約束（motion から 2026-10-18 に受けた内容）:
//   - 各ラッパーの根に data-motion="nav|gallery|blobs|send-status"（symbol〈MotionSymbol〉は 2026-10-29 に部品ごと消した）。canvas は aria-hidden で、静止の代わりは常に DOM にある
//   - nav・blobs は md 以上かつ hover のある端末だけで読む（Mobile では読まない）
//   - reduced-motion では blobs は WebGL を作らず、blobs の一時停止ボタンも出さない。nav と gallery は操作しない限り rAF 0
//   - blobs は画面外・タブ非表示・一時停止で rAF を止める。一時停止は sessionStorage の motion:cta-blobs に 'paused'
//   - MorphGallery はネイティブのラジオ 3 つ（矢印キーで選ぶ）で、aria-live を持たない
// requestAnimationFrame は init script で包んで、実際に呼ばれたコールバックの数を数える。
import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { CONSULT_TEXT, consultForm, fillConsult } from "../support/forms";
import { focusStep, liveRegionTexts, markTabbables } from "../support/dom";
import { open } from "./axe";
import { MOTION_PAUSE } from "../../src/modules/site-content/a11y";
import {
  cls,
  instrument,
  rafDuring,
  settleScrollTrigger,
} from "../support/motion";

const PAUSE_KEY = "motion:cta-blobs";

/**
 * CTA バナーの一時停止のボタン。トップにはヒーローのアトリエの一時停止のボタンもあり（2026-10-29。以前は HeroBackdrop）、
 * 名前（MOTION_PAUSE）が同じなので、blobs を持つバナー（aside）の中に絞る。アトリエの側は atelier.spec.ts が見る。
 * ボタンの持ち主は、A（トップ）では CtaGlow（Task 7。判断 R1。MotionBlobs は externalPause で自前のボタンを出さない）、B では MotionBlobs の island。
 * どちらでも 1 つのバナーに 1 つだけ
 */
const blobsButton = (page: Page, name: string) =>
  page
    .locator('aside:has([data-motion="blobs"])')
    .getByRole("button", { name });
const GALLERY_ROUTE = "/services/partnership/";

/**
 * CTA バナーの中の MotionBlobs（トップの 1-11）を画面に入れ、水和を待つ（client:visible なので画面に入ってから水和する）。
 * 水和の前後の commit で React が rAF を使うかもしれないので、終わってから少し置く（motion の注意。2026-10-18）
 */
async function showBlobs(page: Page) {
  const blobs = page.locator('[data-motion="blobs"]').first();
  await blobs.scrollIntoViewIfNeeded();
  await expect(blobs).toBeAttached();
  await page
    .waitForFunction(
      () => {
        const island = document
          .querySelector('[data-motion="blobs"]')
          ?.closest("astro-island");
        return !island || !island.hasAttribute("ssr");
      },
      undefined,
      { timeout: 10_000 },
    )
    .catch(() => {});
  await page.waitForTimeout(500);
  return blobs;
}

const desktopOnly = (name: string) =>
  test.skip(
    name !== "desktop",
    "nav・blobs は md 以上かつ hover のある端末だけ",
  );

test.describe("モーション", () => {
  test.beforeEach(async ({ page }) => instrument(page));
  // 2026-10-29: ヒーローのアトリエ（3D）の描画が、ページ全体の rAF の数に混ざらないよう、最初から止めて開く（アトリエは atelier.spec.ts で検査する）
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        sessionStorage.setItem("motion:atelier", "paused");
      } catch {}
    });
  });

  test.describe("正常系", () => {
    test("reduced-motion では 4 種とも静止し、rAF が呼ばれない（WebGL を作らず、一時停止のボタンも出さない）", async ({
      page,
    }, testInfo) => {
      desktopOnly(testInfo.project.name);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page, "/");
      // 数える間はマウスを動かさない（pointermove で起きる部品がある）
      await showBlobs(page);
      expect(await rafDuring(page, 1_500), "トップ").toBe(0);
      await expect(page.locator('[data-motion="blobs"] canvas')).toHaveCount(0);
      // ヒーローの一時停止のボタンも含め、ページに 1 つも無い
      await expect(
        page.getByRole("button", { name: MOTION_PAUSE.pause }),
      ).toHaveCount(0);
      // 2026-10-29: ヒーローはアトリエ（第 2 版）。静止の代わりはアトリエのポスター
      await expect(
        page.locator('[data-motion="atelier"] picture img'),
      ).toBeVisible();
      await open(page, GALLERY_ROUTE);
      expect(await rafDuring(page, 1_500), "MorphGallery").toBe(0);
    });

    test("MotionBlobs は Tab で届く一時停止のボタンで止まり、名前が「再開」に変わり、ページを移っても止まったまま", async ({
      page,
    }, testInfo) => {
      desktopOnly(testInfo.project.name);
      await open(page, "/");
      await showBlobs(page);
      const pause = blobsButton(page, MOTION_PAUSE.pause);
      await expect(pause).toBeVisible();
      // Tab の順に入っている
      await markTabbables(page);
      await expect(pause).toHaveAttribute("data-e2e-tab", /\d+/);
      expect(await rafDuring(page, 1_000), "動いている間").toBeGreaterThan(0);

      await pause.focus();
      await page.keyboard.press("Enter");
      const resume = blobsButton(page, MOTION_PAUSE.resume);
      await expect(resume).toBeFocused();
      expect(
        await page.evaluate((key) => sessionStorage.getItem(key), PAUSE_KEY),
      ).toBe("paused");
      expect(await rafDuring(page, 1_500), "止めた後").toBe(0);

      await open(page, "/about/");
      await open(page, "/");
      await showBlobs(page);
      await expect(blobsButton(page, MOTION_PAUSE.resume)).toBeVisible();
      expect(await rafDuring(page, 1_500), "ページを移った後").toBe(0);

      await blobsButton(page, MOTION_PAUSE.resume).focus();
      await page.keyboard.press("Space");
      await expect(blobsButton(page, MOTION_PAUSE.pause)).toBeFocused();
    });

    test("MotionBlobs は画面の外とタブの非表示で描画を止める", async ({
      page,
    }, testInfo) => {
      desktopOnly(testInfo.project.name);
      await open(page, "/");
      await showBlobs(page);
      expect(await rafDuring(page, 1_000), "画面の中").toBeGreaterThan(0);
      await page.evaluate(() => window.scrollTo(0, 0));
      // タブの非表示と同じく、止める前に予約済みだったフレームは数えない（待ちは 200ms が上限）
      await page.waitForTimeout(200);
      // 2026-12-20（U5）: 先頭へ戻すスクロールに応えて章の ScrollTrigger が頼むフレームが、負荷の高いときに遅れて混ざる。それが止むまで待ってから、ページ全体を数える
      // 待つ間に ScrollTrigger 以外の rAF（MotionBlobs・StarBorder）があれば、その場で落とす（止まるまでの猶予は上の 200ms のまま）
      expect(await settleScrollTrigger(page), "画面の外（ScrollTrigger を待つ間）").toEqual([]);
      expect(await rafDuring(page, 1_500), "画面の外").toBe(0);
      await showBlobs(page);
      expect(await rafDuring(page, 1_000), "画面に戻した後").toBeGreaterThan(0);
      // タブの非表示を作る（ヘッドレスでは別のタブを前に出しても visibilityState が変わらないため、値とイベントを差し替える）
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          get: () => "hidden",
        });
        Object.defineProperty(document, "hidden", {
          configurable: true,
          get: () => true,
        });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      // 止める前に予約済みだった 1 フレームは数えない
      await page.waitForTimeout(200);
      // 2026-12-20（U5）: ここも画面の外と同じく、直前のスクロール（showBlobs）に応えた章の ScrollTrigger のフレームが負荷で遅れて混ざっていた
      // （出どころを数えると ScrollTrigger だけ。本物のブラウザは隠れたタブで rAF を呼ばない。ここでは visibilityState を差し替えるだけなので呼ばれる）
      expect(await settleScrollTrigger(page), "タブの非表示（ScrollTrigger を待つ間）").toEqual([]);
      expect(await rafDuring(page, 1_500), "タブの非表示").toBe(0);
    });

    test("GooeyNav は Tab でフォーカスしたときも形が流れ、フォーカスリングが見える", async ({
      page,
    }, testInfo) => {
      desktopOnly(testInfo.project.name);
      // 現在地の無いトップでは形自体が無いので、現在地のあるページで隣の項目へ Tab する。流れるのは aria-hidden の ul の clip-path
      await open(page, "/services/");
      const nav = page.locator('[data-motion="nav"]');
      const links = nav.locator("nav ul:not([aria-hidden]) a");
      await expect(links.first()).toBeVisible();
      const shapes = () =>
        nav.evaluate((root) =>
          [
            ...root.querySelectorAll(
              '[aria-hidden="true"], [aria-hidden="true"] *',
            ),
          ]
            .map(
              (el) =>
                `${el.getAttribute("style") ?? ""}|${el.getAttribute("class") ?? ""}`,
            )
            .join("\n"),
        );
      await links.nth(0).focus();
      await page.waitForTimeout(400);
      const before = await shapes();
      await page.keyboard.press("Tab");
      await page.waitForTimeout(400);
      expect(await shapes(), "形の位置・状態").not.toBe(before);
      const step = await focusStep(page);
      expect(step?.tag).toBe("a");
      expect(step?.visible, `フォーカスリング: ${step?.outline}`).toBe(true);
    });

    test("MorphGallery は日本語の名前のラジオで、矢印キーで写真が替わり、的が 24px 以上でフォーカスが見え、自動で読み上げない", async ({
      page,
    }) => {
      await open(page, GALLERY_ROUTE);
      const gallery = page.locator('[data-motion="gallery"]');
      const radios = gallery.getByRole("radio");
      await expect(radios).toHaveCount(3);
      await expect(gallery.getByRole("radiogroup")).toHaveAccessibleName(/\S/);
      for (let i = 0; i < 3; i++) {
        await expect(radios.nth(i)).toHaveAccessibleName(/[ぁ-んァ-ヶ一-龠]/);
      }
      await radios.nth(0).focus();
      await page.keyboard.press("ArrowRight");
      await expect(radios.nth(1)).toBeChecked();
      await expect(
        gallery.locator('[data-slide="1"][data-active]'),
      ).toBeAttached();
      await expect(gallery.locator('[data-slide="1"] img')).toBeVisible();
      const ring = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        return [el, el.closest("label"), el.parentElement].some((c) => {
          if (!c) return false;
          const s = getComputedStyle(c);
          return (
            (s.outlineStyle !== "none" &&
              Number.parseFloat(s.outlineWidth) > 0) ||
            s.boxShadow !== "none"
          );
        });
      });
      expect(ring, "フォーカスリング").toBe(true);
      const sizes = await gallery.locator("label").evaluateAll((labels) =>
        labels.map((l) => {
          const r = l.getBoundingClientRect();
          return Math.min(r.width, r.height);
        }),
      );
      expect(Math.min(...sizes), "的の大きさ（px）").toBeGreaterThanOrEqual(24);
      await expect(
        gallery.locator('[aria-live], [role="status"], [role="alert"]'),
      ).toHaveCount(0);
    });

    test("MorphGallery は WebGL の canvas を持たず、選ぶと data-active が替わり、途中で clip-path が inset で左から右へ進み（歪み・ぼかし・拡大なし）、終わると外れる", async ({
      page,
    }) => {
      await open(page, GALLERY_ROUTE);
      const gallery = page.locator('[data-motion="gallery"]');
      await gallery.scrollIntoViewIfNeeded();
      await expect(gallery).toHaveAttribute("data-enhanced", "");
      await expect(gallery.locator("canvas")).toHaveCount(0);
      await expect(gallery.locator("[data-slide][data-active]")).toHaveCount(1);
      await expect(
        gallery.locator('[data-slide="0"][data-active]'),
      ).toBeAttached();
      // 選んだ直後から 50ms ごとに、入ってくる写真の clip-path・filter・transform を控える（rAF は使わない）
      const result = await page.evaluate(async () => {
        const root = document.querySelector<HTMLElement>(
          '[data-motion="gallery"]',
        )!;
        const incoming = root.querySelector<HTMLElement>('[data-slide="1"]')!;
        const outgoing = root.querySelector<HTMLElement>('[data-slide="0"]')!;
        root
          .querySelector<HTMLInputElement>('input[type="radio"][value="1"]')!
          .click();
        const out: {
          clip: string;
          filter: string;
          transform: string;
          incoming: boolean;
          outgoingActive: boolean;
          name: string;
          duration: string;
          timing: string;
          outgoingHidden: string | null;
          incomingHidden: string | null;
        }[] = [];
        for (let i = 0; i < 20; i++) {
          const s = getComputedStyle(incoming);
          out.push({
            clip: s.clipPath,
            filter: s.filter,
            transform: s.transform,
            incoming: incoming.hasAttribute("data-incoming"),
            outgoingActive: outgoing.hasAttribute("data-active"),
            name: s.animationName,
            duration: s.animationDuration,
            timing: s.animationTimingFunction,
            outgoingHidden: outgoing.getAttribute("aria-hidden"),
            incomingHidden: incoming.getAttribute("aria-hidden"),
          });
          await new Promise((r) => setTimeout(r, 50));
        }
        const root2 = getComputedStyle(document.documentElement);
        return {
          out,
          // トークンの値（theme.css）。Wipe と同じ --motion-duration-large・--motion-ease-emphasized
          large: root2.getPropertyValue("--motion-duration-large").trim(),
          ease: root2.getPropertyValue("--motion-ease-emphasized").trim(),
        };
      });
      const samples = result.out;
      // inset(0px R% 0px 0px) の R（右から隠している割合）。左から右へ現れるので、R は 100 → 0 へ減っていく
      const rights = samples
        .filter((s) => s.incoming)
        .map((s) => {
          const m =
            /^inset\(0(?:px)?\s+([\d.]+)%\s+0(?:px)?\s+0(?:px)?\)$/.exec(
              s.clip,
            );
          expect(m, `途中の clip-path: ${s.clip}`).not.toBeNull();
          return Number(m![1]);
        });
      expect(rights.length, "拭き取りの途中の標本").toBeGreaterThan(3);
      expect(
        rights.some((r) => r > 0 && r < 100),
        `途中の値 ${rights.join(",")}`,
      ).toBe(true);
      for (let i = 1; i < rights.length; i++) {
        expect(
          rights[i]!,
          `単調に減る ${rights.join(",")}`,
        ).toBeLessThanOrEqual(rights[i - 1]! + 0.01);
      }
      // 拭き取りの間、元の写真は下に残る。歪み・ぼかし・拡大は無い
      expect(samples.find((s) => s.incoming)?.outgoingActive).toBe(true);
      for (const s of samples) {
        expect(s.filter).toBe("none");
        expect(s.transform).toBe("none");
      }
      // 時間と緩急は Wipe と同じトークン（--motion-duration-large・--motion-ease-emphasized）。animation 名は拭き取り 1 つだけ
      const wiping = samples.filter((s) => s.incoming);
      // CSS の時間は "600ms" でも ".6s" でも来るので、ms にそろえて比べる
      const ms = (v: string) =>
        v.endsWith("ms") ? Number.parseFloat(v) : Number.parseFloat(v) * 1000;
      expect(ms(result.large), `--motion-duration-large: ${result.large}`).toBeGreaterThan(0);
      for (const s of wiping) {
        expect(s.name).toBe("motion-gallery-wipe");
        expect(Math.round(ms(s.duration)), "拭き取りの時間").toBe(
          Math.round(ms(result.large)),
        );
        // ".05" と "0.05" の書き方の違いを避け、cubic-bezier の 4 つの数で比べる
        const nums = (v: string) => (v.match(/-?\d*\.?\d+/g) ?? []).map(Number);
        expect(nums(s.timing), "拭き取りの緩急").toEqual(nums(result.ease));
      }
      // a11y: 拭いている間、支援技術に見えるのは行き先の写真だけ（出ていく写真は aria-hidden）
      for (const s of wiping) {
        expect(s.outgoingHidden).toBe("true");
        expect(s.incomingHidden).toBeNull();
      }
      // 終わると 1 枚だけが data-active になり、拭き取りの印も clip-path も aria-hidden も残らない
      await expect(
        gallery.locator('[data-slide="1"][data-active]'),
      ).toBeAttached();
      await expect(gallery.locator("[data-slide][aria-hidden]")).toHaveCount(0);
      await expect(gallery.locator("[data-slide][data-active]")).toHaveCount(1);
      await expect(gallery.locator("[data-incoming]")).toHaveCount(0);
      expect(
        await gallery
          .locator('[data-slide="1"]')
          .evaluate((el) => getComputedStyle(el).clipPath),
      ).toBe("none");
      await expect(gallery.locator("canvas")).toHaveCount(0);
    });

    test("MorphGallery は拭き取りの途中で別のラジオを選ぶと、途中の写真はその場の形で止まって跳ばず、その上に次を拭き、古いタイマーが新しい拭き取りを切らず、連打しても 1 枚だけが残る", async ({
      page,
    }) => {
      await open(page, GALLERY_ROUTE);
      const gallery = page.locator('[data-motion="gallery"]');
      await gallery.scrollIntoViewIfNeeded();
      await expect(gallery).toHaveAttribute("data-enhanced", "");
      // 1 つの evaluate の中で時間を測る（Playwright の往復の遅れで、タイマーの境目の検査がぶれないように）
      const r = await page.evaluate(async () => {
        const root = document.querySelector<HTMLElement>('[data-motion="gallery"]')!;
        const slide = (i: number) => root.querySelector<HTMLElement>(`[data-slide="${i}"]`)!;
        const pick = (i: number) =>
          root.querySelector<HTMLInputElement>(`input[type="radio"][value="${i}"]`)!.click();
        const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
        const snap = () =>
          [0, 1, 2].map((i) => ({
            active: slide(i).hasAttribute("data-active"),
            incoming: slide(i).hasAttribute("data-incoming"),
            hold: slide(i).hasAttribute("data-hold"),
            // 支援技術から見えるか: aria-hidden が無く、visibility も visible
            aria: slide(i).getAttribute("aria-hidden"),
            seen:
              slide(i).getAttribute("aria-hidden") === null &&
              getComputedStyle(slide(i)).visibility === "visible",
          }));
        pick(1);
        // animation が動き出して、100% を割るまで待つ（最初のフレームが来るまでは inset(0 100% 0 0) のまま）
        for (let i = 0; i < 40 && !/inset\(0px (?!100%)/.test(getComputedStyle(slide(1)).clipPath); i++) await wait(10);
        const before = getComputedStyle(slide(1)).clipPath;
        pick(2);
        // 止めた直後。途中だった 1 はその場の clip-path のまま（跳ばない）、2 が拭かれている
        const held = getComputedStyle(slide(1)).clipPath;
        const heldInline = slide(1).style.clipPath;
        const afterPick = snap();
        // 2 回目の拭き取りの途中（450ms）。最初のタイマー（約 680ms = 2 回目の 230ms 後）は止めてあるので、2 はまだ拭かれている
        await wait(450);
        const mid = snap();
        await wait(400);
        const settled = snap();
        // 連打: 0 → 1 → 2 → 0
        for (const i of [0, 1, 2, 0]) {
          pick(i);
          await wait(60);
        }
        await wait(900);
        const rapid = snap();
        const clips = [0, 1, 2].map((i) => getComputedStyle(slide(i)).clipPath);
        const leftovers = root.querySelectorAll("[data-hold], [data-incoming], [aria-hidden]").length;
        return { before, held, heldInline, afterPick, mid, settled, rapid, clips, leftovers };
      });
      // 途中の値は 100% でも 0% でもなく、止めた後も同じ（誤差は 1 フレーム分だけ）
      const pct = (clip: string) => Number(/([\d.]+)%/.exec(clip)?.[1] ?? Number.NaN);
      expect(pct(r.before), r.before).toBeGreaterThan(0);
      expect(pct(r.before), r.before).toBeLessThan(100);
      expect(r.heldInline, "止めた clip-path を style に固定").toMatch(/^inset\(/);
      expect(Math.abs(pct(r.held) - pct(r.before)), `${r.before} → ${r.held}`).toBeLessThan(30);
      // 止めた直後: 出ていく写真（0）・止めた写真（1）は aria-hidden、行き先（2）だけが支援技術に見える
      expect(r.afterPick).toEqual([
        { active: true, incoming: false, hold: false, aria: "true", seen: false },
        { active: false, incoming: false, hold: true, aria: "true", seen: false },
        { active: false, incoming: true, hold: false, aria: null, seen: true },
      ]);
      expect(r.mid[2], "古いタイマーが新しい拭き取りを切らない").toEqual({
        active: false,
        incoming: true,
        hold: false,
        aria: null,
        seen: true,
      });
      // 確定した後: 行き先の写真だけが見え、aria-hidden はどこにも残らない
      expect(r.settled).toEqual([
        { active: false, incoming: false, hold: false, aria: null, seen: false },
        { active: false, incoming: false, hold: false, aria: null, seen: false },
        { active: true, incoming: false, hold: false, aria: null, seen: true },
      ]);
      expect(r.rapid).toEqual([
        { active: true, incoming: false, hold: false, aria: null, seen: true },
        { active: false, incoming: false, hold: false, aria: null, seen: false },
        { active: false, incoming: false, hold: false, aria: null, seen: false },
      ]);
      expect(r.clips).toEqual(["none", "none", "none"]);
      expect(r.leftovers, "印・aria-hidden が残らない").toBe(0);
      await expect(gallery.locator("[data-slide][data-active]")).toHaveCount(1);
    });

    test("MorphGallery は、どんな順で連打しても、写真の枠の全面がどこかの写真で覆われている（土台へ戻っても地の色が見える瞬間が無い）", async ({
      page,
    }) => {
      await open(page, GALLERY_ROUTE);
      const gallery = page.locator('[data-motion="gallery"]');
      await gallery.scrollIntoViewIfNeeded();
      await expect(gallery).toHaveAttribute("data-enhanced", "");
      const result = await page.evaluate(async () => {
        const root = document.querySelector<HTMLElement>('[data-motion="gallery"]')!;
        const slides = Array.from(root.querySelectorAll<HTMLElement>("[data-slide]"));
        const pick = (i: number) =>
          root.querySelector<HTMLInputElement>(`input[type="radio"][value="${i}"]`)!.click();
        const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
        /** 見えている写真のうち、左から何割まで覆っているか（clip-path の右の隠し分を引く）の最大。1 なら全面 */
        const coverage = () => {
          let best = 0;
          for (const slide of slides) {
            const s = getComputedStyle(slide);
            if (s.visibility !== "visible" || Number(s.opacity) < 0.99) continue;
            const m = /inset\(0(?:px)?\s+([\d.]+)%/.exec(s.clipPath);
            best = Math.max(best, m ? 1 - Number(m[1]) / 100 : 1);
          }
          return best;
        };
        const orders = [
          [1, 0],
          [1, 2, 0],
          [2, 1, 0, 2, 0],
          [1, 0, 1, 0, 1, 0],
          [2, 0, 1, 2, 1, 0],
        ];
        const worst: { order: string; min: number }[] = [];
        for (const order of orders) {
          let min = 1;
          for (const i of order) {
            pick(i);
            // 選ぶたびに、次の選択まで 10ms ごとに 100ms 測る
            for (let t = 0; t < 10; t++) {
              min = Math.min(min, coverage());
              await wait(10);
            }
          }
          for (let t = 0; t < 70; t++) {
            min = Math.min(min, coverage());
            await wait(10);
          }
          worst.push({ order: order.join(">"), min });
        }
        return worst;
      });
      for (const { order, min } of result) {
        expect(min, `順 ${order} の覆い率の最小`).toBeGreaterThanOrEqual(0.999);
      }
    });

    test("MorphGallery は選んで拭き取っている間も、ずれ（CLS）が出ない", async ({
      page,
    }) => {
      await open(page, GALLERY_ROUTE);
      const gallery = page.locator('[data-motion="gallery"]');
      await gallery.scrollIntoViewIfNeeded();
      await expect(gallery).toHaveAttribute("data-enhanced", "");
      await page.waitForTimeout(1_500);
      const before = await cls(page);
      const frame = await gallery.locator("[data-stage]").boundingBox();
      for (const i of [1, 2, 0]) {
        await gallery.getByRole("radio").nth(i).check();
        await page.waitForTimeout(250);
      }
      await page.waitForTimeout(900);
      const after = await cls(page);
      expect(after.motion - before.motion, "motion が要因のずれ").toBe(0);
      expect(after.total - before.total, "合計のずれ").toBe(0);
      expect(await gallery.locator("[data-stage]").boundingBox(), "写真の枠の大きさ").toEqual(frame);
    });

    test("reduced-motion では MorphGallery は拭き取らず、選んだ直後に写真が替わる（data-incoming も clip-path も出ない）", async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page, GALLERY_ROUTE);
      const gallery = page.locator('[data-motion="gallery"]');
      await gallery.scrollIntoViewIfNeeded();
      await expect(gallery).toHaveAttribute("data-enhanced", "");
      const result = await page.evaluate(() => {
        const root = document.querySelector<HTMLElement>(
          '[data-motion="gallery"]',
        )!;
        root
          .querySelector<HTMLInputElement>('input[type="radio"][value="2"]')!
          .click();
        const slide = root.querySelector<HTMLElement>('[data-slide="2"]')!;
        return {
          active: slide.hasAttribute("data-active"),
          incoming: root.querySelectorAll("[data-incoming]").length,
          clip: getComputedStyle(slide).clipPath,
          animations: slide.getAnimations().filter((a) => a instanceof CSSAnimation).length,
        };
      });
      expect(result).toEqual({
        active: true,
        incoming: 0,
        clip: "none",
        animations: 0,
      });
      await expect(gallery.locator("canvas")).toHaveCount(0);
    });

    test("送信中の SendStatus は role=status で「送信中…」を 1 回だけ読み上げる", async ({
      page,
      net,
    }) => {
      net.mautic = "hang";
      await open(page, "/contact/");
      const form = await consultForm(page);
      await fillConsult(form);
      await form.getByRole("button", { name: CONSULT_TEXT.submit }).click();
      const status = page.locator('[data-motion="send-status"]');
      await expect(status).toHaveAttribute("role", "status");
      await expect(status).toHaveText(CONSULT_TEXT.submitting);
      expect(
        (await liveRegionTexts(page)).filter(
          (t) => t === CONSULT_TEXT.submitting,
        ),
      ).toHaveLength(1);
    });

    test("トップと MorphGallery のページで、動きのある部品が要因のレイアウトのずれ（CLS）が 0", async ({
      page,
    }, testInfo) => {
      for (const route of ["/", GALLERY_ROUTE]) {
        await open(page, route);
        // GooeyNav の canvas の寸法の変化は load の後 4 秒台に出たこともある（2026-10-19 の実測）
        await page.waitForTimeout(5_000);
        const value = await cls(page);
        // 合計は参考として記録する（Lighthouse の CLS のしきい値は lighthouserc.cjs のまま）
        testInfo.annotations.push({
          type: "CLS（合計）",
          description: `${route} ${value.total.toFixed(5)}`,
        });
        expect(value.motion, route).toBe(0);
      }
    });

    test("CTA バナーの文字は、MetaBalls を描いた状態でも地と 4.5:1 以上", async ({
      page,
    }, testInfo) => {
      desktopOnly(testInfo.project.name);
      await open(page, "/");
      const blobs = await showBlobs(page);
      await page.waitForTimeout(1_500);
      const banner = blobs.locator("xpath=ancestor::aside[1]");
      const texts = banner.locator("h2, p");
      const count = await texts.count();
      expect(count).toBeGreaterThan(0);
      for (let i = 0; i < count; i++) {
        const text = texts.nth(i);
        const color = await text.evaluate((el) => getComputedStyle(el).color);
        // 文字を透明にして、文字の後ろの地（キャンバスを含む）だけを写す
        await text.evaluate((el) =>
          el.style.setProperty("color", "transparent", "important"),
        );
        const png = await text.screenshot({ animations: "disabled" });
        await text.evaluate((el) => el.style.removeProperty("color"));
        const min = await page.evaluate(
          async ({ b64, fg }) => {
            const img = new Image();
            img.src = `data:image/png;base64,${b64}`;
            await img.decode();
            const canvas = document.createElement("canvas");
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext("2d")!;
            ctx.drawImage(img, 0, 0);
            const data = ctx.getImageData(0, 0, img.width, img.height).data;
            const probe = document.createElement("canvas").getContext("2d")!;
            probe.fillStyle = fg;
            probe.fillRect(0, 0, 1, 1);
            const [fr, fgc, fb] = probe.getImageData(0, 0, 1, 1).data;
            const lum = (r: number, g: number, b: number) => {
              const f = (v: number) =>
                (v /= 255) <= 0.04045
                  ? v / 12.92
                  : ((v + 0.055) / 1.055) ** 2.4;
              return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
            };
            const lf = lum(fr, fgc, fb);
            let worst = 21;
            for (let p = 0; p < data.length; p += 16) {
              const lb = lum(data[p], data[p + 1], data[p + 2]);
              const ratio =
                (Math.max(lf, lb) + 0.05) / (Math.min(lf, lb) + 0.05);
              worst = Math.min(worst, ratio);
            }
            return worst;
          },
          { b64: png.toString("base64"), fg: color },
        );
        expect(min, `${i + 1} 番目の文字`).toBeGreaterThanOrEqual(4.5);
      }
    });
  });

  test.describe("正常系", () => {
    test("MetaBalls の粒の箱は CTA バナーの文字の右端から 24px 以上離れ、文字の後ろに置かない", async ({
      page,
    }, testInfo) => {
      desktopOnly(testInfo.project.name);
      await open(page, "/");
      const blobs = await showBlobs(page);
      const box = await blobs
        .locator(":scope > div[aria-hidden]")
        .boundingBox();
      expect(box).not.toBeNull();
      const textRight = await blobs
        .locator("xpath=ancestor::aside[1]")
        .locator("h2, p")
        .evaluateAll((els) =>
          Math.max(
            ...els.map((el) => {
              // 文字の行の右端（ブロックの幅ではなく、文字そのものの範囲）
              const range = document.createRange();
              range.selectNodeContents(el);
              return Math.max(
                ...[...range.getClientRects()].map((r) => r.right),
              );
            }),
          ),
        );
      expect(box!.x - textRight).toBeGreaterThanOrEqual(24);
    });
  });

  test.describe("JS が無いとき", () => {
    test.use({ javaScriptEnabled: false });

    test("MorphGallery は JS が無くても、ラジオを選ぶと CSS（:has(:checked)）だけで選んだ写真に替わる", async ({
      page,
    }) => {
      await page.goto(GALLERY_ROUTE);
      const gallery = page.locator('[data-motion="gallery"]');
      const radios = gallery.getByRole("radio");
      const visible = () =>
        gallery.evaluate((root) =>
          Array.from(root.querySelectorAll<HTMLElement>("[data-slide]"), (el) => {
            const s = getComputedStyle(el);
            return s.visibility === "visible" && Number(s.opacity) > 0.99;
          }),
        );
      await expect(radios).toHaveCount(3);
      await expect(gallery).not.toHaveAttribute("data-enhanced", "");
      await expect.poll(visible).toEqual([true, false, false]);
      await radios.nth(1).check();
      await expect.poll(visible).toEqual([false, true, false]);
      await radios.nth(2).check();
      await expect.poll(visible).toEqual([false, false, true]);
      // 3 枚とも <img alt> が DOM にある
      await expect(gallery.locator("[data-slide] img")).toHaveCount(3);
    });
  });

  test.describe("異常系", () => {
    test("入力: Mobile では GooeyNav の島を読み込まない（2026-10-29 に ShapeBlur〈MotionSymbol〉は部品ごと消した）", async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "Mobile の project だけ");
      const loaded: string[] = [];
      page.on("request", (request) => {
        const path = new URL(request.url()).pathname;
        if (/GooeyNav/.test(path)) loaded.push(path);
      });
      await open(page, "/");
      await page.waitForTimeout(1_000);
      expect(loaded).toEqual([]);
    });
  });
});

// 章（story の StoryChapter。GSAP の ScrollTrigger）の後片付け（2026-12-18 の Task 10 の修正ラウンド 1。レビューの Important 1）。
// ScrollTrigger は動かしている間、空の rAF（_rafBugFix）を 60Hz で回す。e2e/support/motion.ts は、これを章のあるページでだけ数えない。
// トップ（章のあるページ）から ClientRouter で章の無いページへ移ったら、chapter.ts が ScrollTrigger.disable() で止めるので、止まっている間の rAF は 0
test.describe("章の ScrollTrigger の後片付け", () => {
  test.beforeEach(async ({ page }) => instrument(page));
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        sessionStorage.setItem("motion:atelier", "paused");
      } catch {}
    });
  });

  test.describe("正常系", () => {
    test("トップで章を組み立てた後に、章の無いページ（/accessibility/）へ ClientRouter で移ると、止まっている間の rAF が 0", async ({
      page,
    }) => {
      await open(page, "/");
      // 章を画面に入れて、ScrollTrigger を動かす（最初の描画の後に、画面の近くの章から組み立てる）
      await page.locator("#problems").scrollIntoViewIfNeeded();
      await expect(
        page.locator("#problems .chapter-word").first(),
      ).toBeAttached();
      // 文書を読み直さずに（ClientRouter で）移る
      await page.evaluate(() => {
        const a = document.createElement("a");
        a.href = "/accessibility/";
        a.textContent = "作業用のリンク";
        a.dataset.e2eLink = "";
        document.body.append(a);
      });
      await page.locator("a[data-e2e-link]").last().click();
      await expect(page).toHaveURL(/\/accessibility\/$/);
      await expect(page.locator("html")).not.toHaveAttribute(
        "data-nav-out",
        /.*/,
      );
      // 同じ文書のまま移った（init script の数え方が続いている）
      expect(
        await page.evaluate(
          () => typeof (window as unknown as { __raf?: number }).__raf,
        ),
      ).toBe("number");
      await expect(page.locator("[data-chapter]")).toHaveCount(0);
      // 入れ替えの後の浮かび上がり（約 400ms）と、GSAP の ticker が眠るまでを待つ
      await page.waitForTimeout(1_000);
      expect(await rafDuring(page, 1_500)).toBe(0);
    });
  });
});
