// A（vivid）のページの動きの検査（計画書 2026-10-19-aceternity-motion の Task 3〜6 が足し、2026-12-18 の Task 9B で React Bits の部品〈TiltedCard・BorderGlow・LogoLoop・DepthText〉と自作の地球儀に合わせて書き直した）。
// 2026-12-16: <html data-motion-zone> の値は story になった（A・B をまとめた。motion の lib/zone.ts）。この spec は区分の値を見ず、A のルートの部品を見る。
// 2026-10-29: Task 3 のヒーローの背景（HeroBackdrop）とロゴの動き（MotionSymbol）は、ヒーロー第 2 版（アトリエ）でどのページでも使わなくなり、部品ごと消した（検査も消した）。
// 部品の約束（共通）:
//   - 指（タッチ）は押している間だけ応える（Tilt3d・Pin3d・マーキーの停止。motion/lib/touch-press.ts の data-touch-press）
//   - 止まったかどうかは rAF の数に加え、位置・transform の変化で確かめる（rAF だけでは、もともと 0 の動きが止まったことの証明にならない）。
//     2026-12-18 から、マーキー（LogoLoop）・カードの傾き（TiltedCard）・見出しの押し出し（DepthText）は rAF で動き、止まると rAF も止まる。
import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import {
  cls,
  instrument,
  pretendGpu,
  rafDuring,
  rafSources,
} from "../support/motion";
import {
  MOTION_PAUSE,
  MOTION_PAUSE_TARGETS,
} from "../../src/modules/site-content/a11y";
import { notFound } from "../../src/modules/site-content/system";
import { TOP } from "../../src/modules/site-content/top";
import { open } from "./axe";
import { contrast } from "../support/contrast";
import { AXE_TAGS, NOT_FOUND_ROUTE } from "./routes";
import { instrumentOrbitShift, orbitGeometry, orbitShift, orbitState, scrollToOrbit, settleTip, tipState } from "../support/loop-orbit";

/**
 * 見える文字（MOTION_PAUSE）＋ sr-only の対象名の accessible name。sr-only の要素は absolute（ブロック扱い）なので、
 * ブラウザが間に空白を入れて「動きを止める （ヒーロー）」になる。空白の有無に左右されないよう、間を \s* にした正規表現で照合する
 */
const pauseName = (label: string, target: string) =>
  new RegExp(`${label}\\s*${target}`);

/** matrix3d(...) の 16 個の値。matrix(...)（2D）のときは 3D の形に直す。none は null */
function matrix3d(transform: string): number[] | null {
  if (transform === "none") return null;
  const values = /\(([^)]+)\)/.exec(transform)?.[1].split(",").map(Number);
  if (!values) return null;
  if (transform.startsWith("matrix3d")) return values;
  const [a, b, c, d, e, f] = values;
  return [a, b, 0, 0, c, d, 0, 0, 0, 0, 1, 0, e, f, 0, 1];
}

const SERVICE_ROUTES = ["/", "/services/"];
// 2026-12-20（最終レビューの直し 22。台帳 269）: 光の縁（GlowGrid。React Bits の BorderGlow）は使うページが無くなったので、部品と検査を消した

/**
 * Mobile のトップのサービス（08）の 3D カードのうち、いま見えている 1 枚（2026-12-19 の Task 10B の修正 1。レビューの Minor 11）。
 * スマホでは editorial の Swipe の Carousel が載ると、静的な帯（[data-swipe-track]）は display: none になり、カードの中身（[data-tilt3d] の根）は
 * Carousel の 1 枚へ移る。帯の中の [data-tilt3d] を先につかむと、移った後に「見えない」まま待ち続ける（通しで 1/4 ほど落ちた）。
 * Carousel が載るのを待ってから、見えている [data-tilt3d] を選ぶ
 */
async function visibleMobileTiltCard(page: Page) {
  const swipe = page.locator("#services [data-swipe]");
  await swipe.scrollIntoViewIfNeeded();
  await expect(swipe).toHaveAttribute("data-swipe-enhanced", "");
  const card = swipe.locator("[data-tilt3d]").filter({ visible: true }).first();
  await card.scrollIntoViewIfNeeded();
  return card;
}

/** ページ上の n 番目の Tilt3d の面の transform（computed） */
const tiltTransform = (page: Page, n: number) =>
  page
    .locator("[data-tilt3d-body]")
    .nth(n)
    .evaluate((el) => getComputedStyle(el).transform);

/** 要素の中の相対位置（0〜1）にマウスを動かす */
async function moveInto(
  page: Page,
  locator: ReturnType<Page["locator"]>,
  rx: number,
  ry: number,
) {
  await locator.scrollIntoViewIfNeeded();
  const box = (await locator.boundingBox())!;
  await page.mouse.move(box.x + box.width * rx, box.y + box.height * ry, {
    steps: 4,
  });
}

/**
 * 指（タッチ）で要素の中の相対位置（0〜1）を押す。tap() はすぐ離れて押している間の状態を見られないので、
 * 合成の PointerEvent（pointerType: touch）を送る。戻り値の関数で離す
 */
async function touchPress(
  locator: ReturnType<Page["locator"]>,
  rx: number,
  ry: number,
): Promise<() => Promise<void>> {
  await locator.scrollIntoViewIfNeeded();
  const box = (await locator.boundingBox())!;
  const init = {
    pointerType: "touch",
    isPrimary: true,
    clientX: box.x + box.width * rx,
    clientY: box.y + box.height * ry,
    bubbles: true,
  };
  await locator.dispatchEvent("pointerdown", init);
  return () => locator.dispatchEvent("pointerup", init);
}

/** Tab を押して、フォーカスが selector の要素の中に入るまで進む */
async function tabInto(page: Page, selector: string, max = 200) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const inside = await page.evaluate(
      (sel) => !!document.activeElement?.closest(sel),
      selector,
    );
    if (inside) return;
  }
  throw new Error(`Tab ${max} 回で ${selector} の中に届かなかった`);
}

/** フォーカスしている要素のリングの様子と、ring が切れないか（祖先に overflow・clip が無いか） */
const focusRing = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const style = getComputedStyle(el);
    const clippers: string[] = [];
    for (let n = el.parentElement; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (
        cs.overflowX !== "visible" ||
        cs.overflowY !== "visible" ||
        cs.clipPath !== "none" ||
        /paint|strict|content/.test(cs.contain)
      )
        clippers.push(n.tagName.toLowerCase() + "." + n.className.slice(0, 30));
    }
    const rect = el.getBoundingClientRect();
    const top = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
    return {
      focusVisible: el.matches(":focus-visible"),
      style: style.outlineStyle,
      width: Number.parseFloat(style.outlineWidth),
      offset: Number.parseFloat(style.outlineOffset),
      clippers,
      hitSelf: !!top && (top === el || el.contains(top)),
    };
  });

const desktopOnly = (name: string) =>
  test.skip(
    name !== "desktop",
    "Desktop の project で確かめる（hover・マウスの操作を含む。Mobile は「入力: Mobile」の検査が覆う）",
  );

test.describe("A（vivid）の動き", () => {
  test.beforeEach(async ({ page }) => instrument(page));
  // 2026-10-29: ヒーローのアトリエ（3D）の描画が、ページ全体の rAF の数に混ざらないよう、最初から止めて開く（アトリエは atelier.spec.ts で検査する）
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        sessionStorage.setItem("motion:atelier", "paused");
      } catch {}
    });
  });

  // Task 4: 3D Card Effect（傾き。Tilt3d）。光の縁（GlowGrid）は 2026-12-20 に消した（最終レビューの直し 22）。
  // 部品の約束:
  //   - Tilt3d の面（[data-tilt3d-body]）は、hover で rotate ＋ translateZ、キーボードのフォーカスでは回転なしの translateZ だけ。
  //     coarse pointer・reduced-motion では transform が none のまま。静止しているときも none
  //   - 動かしていないときは rAF が回らない
  describe_feature_3d();
  describe_marquee_pin_stats();
  describe_globe();
  describe_hero_depth();
});

function describe_feature_3d() {
  test.describe("Feature・3D Card", () => {
    test.describe("正常系", () => {
      for (const route of SERVICE_ROUTES) {
        test(`${route} のサービスカードは 4 枚とも Tilt3d（TiltedCard）で包まれ、高さと「詳しく見る」の位置が同じ行でそろう。ロゴは入っていない`, async ({
          page,
        }) => {
          await open(page, route);
          await expect(page.locator("[data-tilt3d]")).toHaveCount(4);
          await expect(page.locator('[data-tilt3d][data-rb="tilted-card"]')).toHaveCount(4);
          // ロゴ（img）を入れない
          await expect(page.locator("[data-tilt3d] img")).toHaveCount(0);
          const rows = await page.locator("[data-tilt3d]").evaluateAll((els) =>
            els.map((el) => {
              const rect = el.getBoundingClientRect();
              const link = el.querySelector("a[href]")!.getBoundingClientRect();
              const card = el.querySelector("article")!.getBoundingClientRect();
              return {
                top: Math.round(rect.top + scrollY),
                height: Math.round(rect.height),
                cardHeight: Math.round(card.height),
                linkTop: Math.round(link.top + scrollY),
              };
            }),
          );
          // カードは wrapper いっぱいに伸びる
          for (const row of rows) expect(row.cardHeight).toBe(row.height);
          // 2×2 のとき（Desktop）、同じ行の高さと下の位置がそろう。
          // 2026-12-18 19:25（Task 10C の Step 4c）: スマホのトップでは横スライドの帯（1 枚ずつ見る）になり、帯の中でも同じ行に並ぶので、幅 768px 以上だけで比べる
          if (rows[0].top === rows[1].top && page.viewportSize()!.width >= 768) {
            expect(rows[0].height).toBe(rows[1].height);
            expect(rows[0].linkTop).toBe(rows[1].linkTop);
          }
        });
      }

      test("TiltedCard: hover するとサービスカードがポインターの側へ傾いて浮く（scale）。右上に寄せると rotateY が +・rotateX が +。止まると rAF が回らない。離すと none に戻る", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, "/");
        const card = page.locator("[data-tilt3d]").first();
        await card.scrollIntoViewIfNeeded();
        await expect(card).toHaveAttribute("data-rb-ready", "");
        expect(await tiltTransform(page, 0), "hover の前").toBe("none");
        await moveInto(page, card, 0.95, 0.05);
        await expect
          .poll(async () => matrix3d(await tiltTransform(page, 0))?.[2] ?? 0)
          .toBeLessThan(-0.05);
        // ばねが落ち着くまで待つ
        await expect
          .poll(async () => {
            const a = await tiltTransform(page, 0);
            await page.waitForTimeout(150);
            return a === (await tiltTransform(page, 0));
          })
          .toBe(true);
        const m = matrix3d(await tiltTransform(page, 0))!;
        // matrix3d は列順。m[2]＝x 軸の像の z、m[6]＝y 軸の像の z。
        // rotateY(+)：右の端が奥へ沈む（x 軸の像の z が負）。rotateX(+)：上の端が奥へ沈む（y 軸の像の z が正）。どちらも「ポインターのある側が押される」
        expect(m[2], "rotateY が +").toBeLessThan(0);
        expect(m[6], "rotateX が +").toBeGreaterThan(0);
        // 浮く: 拡大（scale）。x 軸の像の長さが 1 より大きい
        expect(Math.hypot(m[0], m[1], m[2]), "浮き（scale）").toBeGreaterThan(1.01);
        // 8 度を超えない
        expect(Math.abs(Math.asin(m[2] / Math.hypot(m[0], m[1], m[2]))) * (180 / Math.PI)).toBeLessThanOrEqual(8.5);
        // 価格の枠が手前へ浮く（視差の層）
        const inner = await card.evaluate((el) => {
          const lift = el.querySelector("[data-tilt-lift]")!;
          return getComputedStyle(lift).transform;
        });
        expect(matrix3d(inner)![14]).toBeGreaterThan(0);
        // ポインターを止めている間は、rAF が回らない
        expect(await rafDuring(page, 1_000), "止めている間の rAF").toBe(0);
        // 反対側へ動かすと、符号が変わる
        await moveInto(page, card, 0.05, 0.95);
        await expect
          .poll(async () => matrix3d(await tiltTransform(page, 0))?.[2] ?? 0)
          .toBeGreaterThan(0.05);
        // 離すと戻る
        await page.mouse.move(2, 2);
        await expect.poll(() => tiltTransform(page, 0), { timeout: 5_000 }).toBe("none");
      });

      test("傾いている間も、カードの中のリンクはポインターで押せる位置にある（当たり判定が崩れない）", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, "/");
        const card = page.locator("[data-tilt3d]").first();
        await card.scrollIntoViewIfNeeded();
        await expect(card).toHaveAttribute("data-rb-ready", "");
        await moveInto(page, card, 0.9, 0.1);
        await expect.poll(() => tiltTransform(page, 0)).not.toBe("none");
        await page.waitForTimeout(800); // ばねが落ち着くまで
        const hits = await card.evaluate((el) =>
          [...el.querySelectorAll("a[href]")].map((a) => {
            const r = a.getBoundingClientRect();
            const top = document.elementFromPoint(
              r.left + r.width / 2,
              r.top + r.height / 2,
            );
            return !!top && (top === a || a.contains(top));
          }),
        );
        expect(hits.length).toBeGreaterThan(0);
        expect(hits.every(Boolean), "リンクの中心にリンクがある").toBe(true);
      });

      test("キーボード: Tab でカードの中のリンクに届くと、hover と同じく浮く（scale。方向が無いので傾かない）。フォーカスリングは 2px で、切れない。外れると戻る", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, "/");
        await page.locator("[data-tilt3d]").first().scrollIntoViewIfNeeded();
        await expect(page.locator("[data-tilt3d]").first()).toHaveAttribute("data-rb-ready", "");
        await page.evaluate(() => window.scrollTo(0, 0));
        await tabInto(page, "[data-tilt3d]");
        const ring = await focusRing(page);
        expect(ring.focusVisible).toBe(true);
        expect(ring.style).toBe("solid");
        expect(ring.width).toBe(2);
        expect(ring.offset).toBe(2);
        expect(ring.clippers, "リングを切る祖先").toEqual([]);
        expect(ring.hitSelf, "リンクの中心にリンクがある").toBe(true);

        // フォーカスのあるカードを番号で固定する（:has(:focus) のままだと、フォーカスを外した後に何も指さなくなる）
        const index = await page
          .locator("[data-tilt3d]")
          .evaluateAll((els) => els.findIndex((el) => el.contains(document.activeElement)));
        const wrapper = page.locator("[data-tilt3d]").nth(index);
        const bodyTransform = () =>
          wrapper.locator("[data-tilt3d-body]").evaluate((el) => getComputedStyle(el).transform);
        await expect
          .poll(async () => matrix3d(await bodyTransform())?.[0] ?? 1)
          .toBeGreaterThan(1.02);
        await page.waitForTimeout(800);
        const m = matrix3d(await bodyTransform())!;
        // 回転なし（x・y 軸が奥へ向かわない）。拡大だけ
        expect(m[2]).toBeCloseTo(0, 3);
        expect(m[6]).toBeCloseTo(0, 3);
        expect(m[0]).toBeCloseTo(m[5], 3);
        expect(m[0]).toBeGreaterThan(1.02);
        // リングの外形（リンクの四角を 4px 広げたもの）がカードの中に収まる
        const inside = await page.evaluate(() => {
          const a = document.activeElement!.getBoundingClientRect();
          const w = document
            .activeElement!.closest("[data-tilt3d]")!
            .getBoundingClientRect();
          return (
            a.left - 4 >= w.left - 1 &&
            a.right + 4 <= w.right + 1 &&
            a.bottom + 4 <= w.bottom + 1
          );
        });
        expect(inside, "リングがカードの外へはみ出す").toBe(true);
        // フォーカスが外れると戻る
        await page.evaluate(() => (document.activeElement as HTMLElement).blur());
        await expect.poll(bodyTransform, { timeout: 5_000 }).toBe("none");
      });

      test("hover・フォーカスのどちらの状態でも axe の違反が 0", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        // 2026-12-21（16b の修正 5）: 2 ページ × 2 状態で、ページ全体の axe を 4 回回す。トップは要素が 1,500 を超え、axe 1 回が
        // 負荷 15 で 8〜14 秒かかる（12-14 の main では検査全体で 10.6 秒）。既定の 30 秒では読み込みと axe の途中で打ち切られていた。
        // 違反は 0 のまま（台帳 16b-fix-report.md の「修正 5 回目」に時間の内訳）。時間だけを延ばす
        test.setTimeout(120_000);
        for (const route of SERVICE_ROUTES) {
          await open(page, route);
          const card = page.locator("[data-tilt3d]").first();
          await card.scrollIntoViewIfNeeded();
          await expect(card).toHaveAttribute("data-rb-ready", "");
          await moveInto(page, card, 0.8, 0.2);
          await page.waitForTimeout(800);
          const hovered = await new AxeBuilder({ page })
            .withTags(AXE_TAGS)
            .analyze();
          expect(
            hovered.violations.map((v) => v.id),
            `${route} hover`,
          ).toEqual([]);
          await page.mouse.move(2, 2);
          await tabInto(page, "[data-tilt3d]");
          await page.waitForTimeout(800);
          const focused = await new AxeBuilder({ page })
            .withTags(AXE_TAGS)
            .analyze();
          expect(
            focused.violations.map((v) => v.id),
            `${route} focus`,
          ).toEqual([]);
        }
      });
    });

    test.describe("異常系", () => {
      test("入力: 動きを減らす設定では、傾きも光も出ず、rAF も回らない（perspective・transform・::before がそのまま）", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await page.emulateMedia({ reducedMotion: "reduce" });
        await open(page, "/");
        const card = page.locator("[data-tilt3d]").first();
        await card.scrollIntoViewIfNeeded();
        await expect(card).toHaveAttribute("data-rb-ready", "");
        await moveInto(page, card, 0.9, 0.1);
        await page.mouse.move(100, 200, { steps: 6 });
        await moveInto(page, card, 0.2, 0.8);
        await page.waitForTimeout(400);
        expect(await tiltTransform(page, 0), "傾き").toBe("none");
        expect(
          await card.evaluate((el) => getComputedStyle(el).perspective),
        ).toBe("none");
        expect(await rafDuring(page, 1_000), "rAF").toBe(0);

        // キーボードのフォーカスでも浮かない
        await page.mouse.move(2, 2);
        await tabInto(page, "[data-tilt3d]");
        await page.waitForTimeout(300);
        expect(await tiltTransform(page, 0)).toBe("none");
      });

      test("入力: Mobile（hover も細かいポインターも無い）では、指で押している間だけ傾いて浮く。離すと戻り、rAF は回り続けない（2026-10-20 から。§8.4）", async ({
        page,
      }, testInfo) => {
        test.skip(testInfo.project.name !== "mobile", "Mobile の project だけ");
        await open(page, "/");
        const card = await visibleMobileTiltCard(page);
        await expect(card).toHaveAttribute("data-rb-ready", "");
        const bodyTransform = () => card.locator("[data-tilt3d-body]").evaluate((el) => getComputedStyle(el).transform);
        expect(await bodyTransform(), "押す前").toBe("none");
        // 右上を押す → 押した側が沈む
        const releaseCard = await touchPress(card, 0.9, 0.1);
        await expect(card).toHaveAttribute("data-active", "");
        await expect.poll(bodyTransform).not.toBe("none");
        expect(await card.evaluate((el) => getComputedStyle(el).perspective)).toBe("1000px");
        await releaseCard();
        await expect.poll(bodyTransform, { timeout: 5_000 }).toBe("none");
        await expect(card).not.toHaveAttribute("data-active");
        // カードの文字とリンクはそのまま読める
        await expect(card.locator("a[href]").first()).toBeVisible();

        // 押していない間は何も回らない（落ち着くまで待ってから数える）
        await expect.poll(() => rafDuring(page, 500), { timeout: 5_000 }).toBe(0);
      });

      test("入力: Mobile で押したまま指を動かしてスクロールが始まる（pointercancel）と、待たずに元へ戻る", async ({
        page,
      }, testInfo) => {
        test.skip(testInfo.project.name !== "mobile", "Mobile の project だけ");
        await open(page, "/");
        const card = await visibleMobileTiltCard(page);
        await expect(card).toHaveAttribute("data-rb-ready", "");
        await touchPress(card, 0.9, 0.1);
        await expect(card).toHaveAttribute("data-active", "");
        await card.dispatchEvent("pointercancel", { pointerType: "touch", isPrimary: true, bubbles: true });
        await expect
          .poll(() => card.locator("[data-tilt3d-body]").evaluate((el) => getComputedStyle(el).transform), { timeout: 2_000 })
          .toBe("none");
        await expect(card).not.toHaveAttribute("data-active");
      });

      test("入力: JS が無くても、カードの文字・リンクがすべて見え、傾きも出ない（hover の傾きは script が来てから）", async ({
        browser,
        baseURL,
      }) => {
        const context = await browser.newContext({
          javaScriptEnabled: false,
          baseURL,
          viewport: { width: 1440, height: 900 },
        });
        const page = await context.newPage();
        for (const route of ["/", "/services/", "/services/development/"]) {
          await page.goto(route, { waitUntil: "load" });
          // 見出し・本文・リンクがすべて見える
          const hidden = await page
            .locator("[data-tilt3d]")
            .evaluateAll((roots) =>
              roots.flatMap((root) =>
                [...root.querySelectorAll("h2, h3, p, a[href], dt, dd, li")]
                  .filter(
                    (el) =>
                      !el.checkVisibility({
                        opacityProperty: true,
                        visibilityProperty: true,
                      }),
                  )
                  .map((el) => el.textContent?.trim().slice(0, 20)),
              ),
            );
          expect(hidden, `${route} の見えない要素`).toEqual([]);
          await expect(page.locator("[data-tilt3d][data-rb-ready]")).toHaveCount(0);
          // 部品があること（無いまま通らない）。サービス詳細にはカードの傾きが無い
          const tilts = route === "/services/development/" ? 0 : 4;
          await expect(page.locator("[data-tilt3d]")).toHaveCount(tilts);
          if (tilts > 0) {
            const card = page.locator("[data-tilt3d]").first();
            await moveInto(page, card, 0.9, 0.1);
            await page.waitForTimeout(400);
            expect(await tiltTransform(page, 0), `${route} 傾き`).toBe("none");
          }
        }
        await context.close();
      });
    });
  });
}

// Task 5: 3D Marquee（使うツール。ToolMarquee）・3D Animated Pin（導入事例・無料 DL。Pin3d）・Stats（導入事例の数値カード。StatRow）。
// 2026-12-18（Task 9B）: 流れは React Bits の LogoLoop（rAF で動く）を、CSS 3D の傾いた面に 3 本載せたものに替えた。Pin3d の中のカードは TiltedCard。
// 部品の約束:
//   - ToolMarquee: 根に id="tool-marquee"・data-motion="marquee"。読み上げ用の <ul>（根の直下）が 1 つだけで、流れる面（LogoLoop 3 本）は aria-hidden かつ inert。
//     動くのは reduced-motion でなく、JS が使えるときだけ（それ以外は今の折り返しの並び）。面の高さは固定で、水和してもレイアウトがずれない。
//     傾いた面に 3 本の流れ（向きは交互）。一時停止（motion:marquee）と、ポインターを載せている間・指で押している間の停止。止まると rAF も止まる
//   - Pin3d: hover と focus-visible で、ピン（[data-pin3d-pin]）が opacity 1 になり、カードが奥へ倒れる（CSS だけ）。中のカードは TiltedCard でポインターに傾く。
//     倒れるのは動きを減らす設定でなく細かいポインターのとき（フォーカスは常に）。ピンの出現（静止）は reduced-motion でも出す
//   - StatRow: カードが画面に入ると順に現れ（transform だけ。opacity は触らない）、値の下の罫が引かれる（scroll-driven animation）。値は「—」のまま
// 2026-12-18（Task 10。トップの章立て）: 導入事例のダミー（数値カードの StatRow・ロゴ枠・お客さまの声）を外し、Pin3d は無料 DL の 1 つだけになった。
//   StatRow の検査は「トップに置かない」の 1 件にした。ToolMarquee のずれの検査は Mobile でも回す（一覧の箱から帯の面への入れ替わり。Task 9/9B の持ち越し）
const MARQUEE = "#tool-marquee";
const MARQUEE_KEY = "motion:marquee";
/** 読み上げ用の一覧（根の直下の <ul>。流れる面の中の LogoLoop の <ul> は数えない） */
const MARQUEE_LIST = `${MARQUEE} > ul`;

/** 流れの面。ready（水和して止める手段が出た）になるのを待つ */
async function marqueeReady(page: Page) {
  await page.locator(MARQUEE).scrollIntoViewIfNeeded();
  await expect(page.locator(MARQUEE)).toHaveAttribute(
    "data-motion-ready",
    "true",
    { timeout: 10_000 },
  );
  await expect(page.locator('[data-marquee-track][data-rb-ready]')).toHaveCount(3, { timeout: 10_000 });
}

/** 3 本の流れの、最初の項目の x（画面の座標）。流れているかを位置の変化で確かめる */
const laneOffsets = (page: Page) =>
  page.locator("[data-marquee-track]").evaluateAll((lanes) =>
    lanes.map((lane) => {
      const chip = lane.querySelector("[data-marquee-chip]");
      return chip ? Math.round(chip.getBoundingClientRect().left * 10) / 10 : Number.NaN;
    }),
  );

/** ms の間に、流れの位置が変わった本数 */
async function movingLanes(page: Page, ms = 600) {
  const before = await laneOffsets(page);
  await page.waitForTimeout(ms);
  const after = await laneOffsets(page);
  return before.filter((x, i) => Math.abs(x - after[i]) > 0.5).length;
}

const marqueeButton = (page: Page, name: string | RegExp) =>
  page.locator(MARQUEE).getByRole("button", { name });

/** 要素の ::after の scaleX（transform が none のときは 1） */
const afterScaleX = (locator: ReturnType<Page["locator"]>) =>
  locator.evaluate((el) => {
    const t = getComputedStyle(el, "::after").transform;
    if (t === "none") return 1;
    return Number(/\(([^)]+)\)/.exec(t)![1].split(",")[0]);
  });

/** カードの transform の translateY（none は 0） */
const translateY = (locator: ReturnType<Page["locator"]>) =>
  locator.evaluate((el) => {
    const t = getComputedStyle(el).transform;
    if (t === "none") return 0;
    const v = /\(([^)]+)\)/.exec(t)![1].split(",").map(Number);
    return t.startsWith("matrix3d") ? v[13] : v[5];
  });

const pinOpacity = (locator: ReturnType<Page["locator"]>) =>
  locator.evaluate((el) => Number(getComputedStyle(el).opacity));

function describe_marquee_pin_stats() {
  test.describe("Marquee・Pin・Stats", () => {
    test.describe("正常系", () => {
      test("ツールの名前が読み上げでちょうど 1 回ずつ現れる（流れる面〈LogoLoop 3 本〉は aria-hidden かつ inert。根は 1 つ）", async ({
        page,
      }) => {
        await open(page, "/");
        await expect(page.locator('[data-motion="marquee"]')).toHaveCount(1);
        // 流れ（LogoLoop 3 本）は client:visible で水和してから描かれる。描かれた後でも、名前は読み上げ用の一覧の 1 回だけであることを確かめる
        await marqueeReady(page);
        const snapshot = await page.locator(MARQUEE).ariaSnapshot();
        for (const name of TOP.tools.badges) {
          const times = snapshot.split(name).length - 1;
          expect(times, `${name} が読み上げに ${times} 回`).toBe(1);
        }
        // 読み上げ用の一覧は根の直下の <ul> が 1 つ。項目数はツールの数と同じ
        await expect(page.locator(MARQUEE_LIST)).toHaveCount(1);
        await expect(page.locator(`${MARQUEE_LIST} > li`)).toHaveCount(
          TOP.tools.badges.length,
        );
        // 流れる面は aria-hidden かつ inert。中は React Bits の LogoLoop が 3 本。複製の文字はその中にしか無い
        const stage = page.locator("[data-marquee-stage]");
        await expect(stage).toHaveAttribute("aria-hidden", "true");
        await expect(stage).toHaveAttribute("inert", "");
        await expect(stage.locator('[data-marquee-track][data-rb="logo-loop"]')).toHaveCount(3);
        const leaks = await page.locator(MARQUEE).evaluate((root) =>
          [...root.querySelectorAll("[data-marquee-chip]")]
            .filter((el) => !el.closest('[aria-hidden="true"][inert]'))
            .map((el) => el.textContent),
        );
        expect(leaks, "aria-hidden・inert の外にある複製").toEqual([]);
        // ロゴを足さない（他社のロゴ・ComeGin のロゴとも、画像を入れない）
        await expect(page.locator(`${MARQUEE} img, ${MARQUEE} svg[role='img']`)).toHaveCount(0);
      });

      test("傾いた面に 3 本の流れ（LogoLoop）。向きは交互で、水和したら動く（rAF で動く）", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, "/");
        await marqueeReady(page);
        const stage = page.locator("[data-marquee-stage]");
        await expect(stage).toBeVisible();
        const directions = await page
          .locator("[data-marquee-track]")
          .evaluateAll((els) => els.map((el) => el.getAttribute("data-direction")));
        expect(directions).toEqual(["left", "right", "left"]);
        // 面が奥へ傾いている（3D の行列で、y 軸の像が奥へ向かう）
        const m = matrix3d(
          await page
            .locator("[data-marquee-plane]")
            .evaluate((el) => getComputedStyle(el).transform),
        );
        expect(m, "傾き").not.toBeNull();
        expect(Math.abs(m![6]), "y 軸の像の z").toBeGreaterThan(0.1);
        // 3 本とも流れ、向きは交互（左へ流れる本は x が減り、右へ流れる本は x が増える）
        await expect.poll(() => movingLanes(page), { timeout: 5_000 }).toBe(3);
        const before = await laneOffsets(page);
        await page.waitForTimeout(600);
        const after = await laneOffsets(page);
        expect(after[0], "1 本目は左へ").toBeLessThan(before[0]);
        expect(after[1], "2 本目は右へ").toBeGreaterThan(before[1]);
        expect(after[2], "3 本目は左へ").toBeLessThan(before[2]);
        // LogoLoop は rAF で動く（CSS の animation ではない）
        expect(await rafDuring(page, 1_000), "rAF").toBeGreaterThan(5);
      });

      test("一時停止のボタン: 名前に対象名が付き、押すと流れがすべて止まり（rAF も止まる）、ページを移っても止まったまま。再開で動く", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, "/");
        await marqueeReady(page);
        const pause = marqueeButton(
          page,
          pauseName(MOTION_PAUSE.pause, MOTION_PAUSE_TARGETS.marquee),
        );
        await expect(pause).toBeVisible({ timeout: 5_000 });
        await expect(page.locator(MARQUEE)).toHaveAttribute("data-motion-paused", "false");
        await expect.poll(() => movingLanes(page), { timeout: 5_000 }).toBe(3);

        // マウスでなくキーボードで押す（ポインターを流れの上に載せた停止と区別する）
        await pause.focus();
        await page.keyboard.press("Enter");
        await expect(page.locator(MARQUEE)).toHaveAttribute("data-motion-paused", "true");
        expect(
          await page.evaluate((k) => sessionStorage.getItem(k), MARQUEE_KEY),
        ).toBe("paused");
        // 減速して止まる。止まった後は位置が変わらず、rAF も回らない
        await expect.poll(() => movingLanes(page, 400), { timeout: 5_000 }).toBe(0);
        await expect.poll(() => rafDuring(page, 800), { timeout: 5_000 }).toBe(0);
        // 同じページに並ぶ別の一時停止（CTA）と名前が違う
        await expect(
          marqueeButton(page, pauseName(MOTION_PAUSE.resume, MOTION_PAUSE_TARGETS.marquee)),
        ).toBeVisible();

        await open(page, "/");
        await page.locator(MARQUEE).scrollIntoViewIfNeeded();
        await expect(page.locator(MARQUEE)).toHaveAttribute("data-motion-paused", "true");
        await expect(page.locator('[data-marquee-track][data-rb-ready]')).toHaveCount(3, { timeout: 10_000 });
        expect(await movingLanes(page), "移った先").toBe(0);

        await marqueeButton(page, MOTION_PAUSE.resume).focus();
        await page.keyboard.press("Enter");
        await expect(page.locator(MARQUEE)).toHaveAttribute("data-motion-paused", "false");
        await expect.poll(() => movingLanes(page), { timeout: 5_000 }).toBe(3);
      });

      test("ポインターを流れの上に載せている間は止まり（読める）、離すと流れる", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, "/");
        await marqueeReady(page);
        await expect.poll(() => movingLanes(page), { timeout: 5_000 }).toBe(3);
        await moveInto(page, page.locator("[data-marquee-stage]"), 0.5, 0.5);
        await expect.poll(() => movingLanes(page, 400), { timeout: 5_000 }).toBe(0);
        await page.mouse.move(2, 2);
        await expect.poll(() => movingLanes(page), { timeout: 5_000 }).toBe(3);
      });

      test("前のページで止めていたら、水和を待たず最初の描画から止まっている（流れが一瞬も出ない）", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await page.addInitScript((key) => {
          sessionStorage.setItem(key, "paused");
          document.addEventListener("DOMContentLoaded", () => {
            (window as unknown as { __marqueePaused: string | null }).__marqueePaused =
              document.getElementById("tool-marquee")?.getAttribute("data-motion-paused") ?? null;
          });
        }, MARQUEE_KEY);
        await page.goto("/", { waitUntil: "load" });
        expect(
          await page.evaluate(
            () => (window as unknown as { __marqueePaused: string | null }).__marqueePaused,
          ),
        ).toBe("true");
        await page.locator(MARQUEE).scrollIntoViewIfNeeded();
        await expect(page.locator('[data-marquee-track][data-rb-ready]')).toHaveCount(3, { timeout: 10_000 });
        expect(await movingLanes(page)).toBe(0);
      });

      test("トップの ToolMarquee: 読み込みと、流れを画面に入れて水和し、一覧の箱から帯の面へ入れ替わるまでの間に、レイアウトがずれない（入力の直後でないずれの合計が 0.01 未満。Desktop・Mobile とも）", async ({
        page,
      }) => {
        // 流れを画面に入れ始めてからのずれだけを数える（読み込みの初めのフォントの差し替えは、R-17 のとおり motion の判定に入れない）
        await page.addInitScript(() => {
          const w = window as unknown as { __marqueeShift: number; __watchMarquee: boolean };
          w.__marqueeShift = 0;
          w.__watchMarquee = false;
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
              if (entry.hadRecentInput || !w.__watchMarquee) continue;
              w.__marqueeShift += entry.value;
            }
          }).observe({ type: "layout-shift", buffered: true });
        });
        await page.goto("/", { waitUntil: "load" });
        await page.waitForTimeout(500);
        await page.evaluate(() => ((window as unknown as { __watchMarquee: boolean }).__watchMarquee = true));
        // ポインター・キーを使わずに運ぶ（hadRecentInput のずれを数えないため、入力で運ばない）
        await page.locator(MARQUEE).evaluate((el) => el.scrollIntoView({ block: "center" }));
        await expect(page.locator('[data-marquee-track][data-rb-ready]')).toHaveCount(3, { timeout: 10_000 });
        await page.waitForTimeout(1_000);
        const shifts = await page.evaluate(() => {
          const w = window as unknown as { __marqueeShift: number };
          return w.__marqueeShift;
        });
        expect(shifts, "流れの面の中・周りのずれ").toBeLessThan(0.01);
        expect((await cls(page)).motion, "motion のずれ").toBeLessThan(0.01);
      });

      test("Pin3d: 無料 DL（章 09 相談の中）に 1 つだけ付き、静止時は見えない。hover でピン（brand.sky）が立ち、カードが奥へ倒れる。離すと戻る", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, "/");
        await expect(page.locator("[data-pin3d]")).toHaveCount(1);
        await expect(page.locator("[data-pin3d]:has(#source-dl)")).toHaveCount(1);
        // 中のカードは TiltedCard（React Bits）。ポインターで傾くのは中の面で、ピンと倒れは自作の層
        await expect(page.locator('[data-pin3d] [data-rb="tilted-card"]')).toHaveCount(1);
        await expect(page.locator("[data-pin3d] [data-pin3d-pin]")).toHaveCount(1);
        const pin = page.locator("[data-pin3d-pin]");
        // ピンは装飾（aria-hidden）で、操作を受けない
        for (let i = 0; i < 1; i++) {
          await expect(pin.nth(i)).toHaveAttribute("aria-hidden", "true");
          expect(
            await pin.nth(i).evaluate((el) => getComputedStyle(el).pointerEvents),
          ).toBe("none");
          expect(await pinOpacity(pin.nth(i)), `${i} 静止時`).toBe(0);
        }
        // 点と線は brand.sky（#1298E8）だけ。ロゴ・画像は入っていない
        const sky = await pin.first().evaluate((el) => {
          const dot = getComputedStyle(el, "::after").backgroundColor;
          const line = getComputedStyle(el, "::before").backgroundImage;
          return { dot, line };
        });
        expect(sky.dot).toBe("rgb(18, 152, 232)");
        expect(sky.line).toContain("rgb(18, 152, 232)");
        await expect(page.locator("[data-pin3d] img")).toHaveCount(0);

        for (const n of [0]) {
          const card = page.locator("[data-pin3d]").nth(n);
          expect(
            await card.locator("[data-pin3d-body]").evaluate((el) => getComputedStyle(el).transform),
          ).toBe("none");
          await moveInto(page, card, 0.5, 0.6);
          await expect.poll(() => pinOpacity(pin.nth(n)), `${n} hover`).toBe(1);
          // 奥へ倒れる: y 軸の像の z が正（rotateX(+) で下の辺が手前へ、上の辺が奥へ）
          await expect
            .poll(async () => {
              const m = matrix3d(
                await card.locator("[data-pin3d-body]").evaluate((el) => getComputedStyle(el).transform),
              );
              return m ? m[6] : 0;
            }, `${n} 傾き`)
            .toBeGreaterThan(0.05);
          await page.mouse.move(2, 2);
          await expect.poll(() => pinOpacity(pin.nth(n)), `${n} 離す`).toBe(0);
        }
      });

      test("Pin3d: キーボード。無料 DL の中の操作できる要素に Tab で届くとピンが立ち、カードが倒れる（5 秒以内に戻らない）", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, "/");
        // 1-9（無料 DL）の CTA・リンクに Tab で届き、ピンが立つ
        await tabInto(page, "#source-dl");
        expect(
          await page.evaluate(() => !!document.activeElement?.matches(":focus-visible")),
        ).toBe(true);
        const dl = page.locator("[data-pin3d]:has(#source-dl)");
        await expect.poll(() => pinOpacity(dl.locator("[data-pin3d-pin]"))).toBe(1);
        // 倒れる
        await expect
          .poll(async () => {
            const m = matrix3d(
              await dl.locator("[data-pin3d-body]").evaluate((el) => getComputedStyle(el).transform),
            );
            return m ? m[6] : 0;
          })
          .toBeGreaterThan(0.05);
        // リングが欠けない: フォーカスしている要素の中心にその要素がある
        const ring = await focusRing(page);
        expect(ring.focusVisible).toBe(true);
        expect(ring.style).toBe("solid");
        expect(ring.clippers, "リングを切る祖先").toEqual([]);
        expect(ring.hitSelf, "フォーカスの中心にその要素がある").toBe(true);
        // フォーカスが外れると戻る
        await page.evaluate(() => (document.activeElement as HTMLElement).blur());
        await expect.poll(() => pinOpacity(dl.locator("[data-pin3d-pin]"))).toBe(0);
      });

      test("トップに数値カード（StatRow）・ロゴ枠・お客さまの声のダミーを置かない（「—」や「準備中」を出さない。TOP-27・29）", async ({
        page,
      }) => {
        await open(page, "/");
        await expect(page.locator("[data-stat-row]")).toHaveCount(0);
        await expect(page.locator("[data-stat-value]")).toHaveCount(0);
        // 1-8 のダミーの文（ロゴ枠・お客さまの声・数値の「公開準備中」・見出しの印「準備中」）。採掘のポイントの「（準備中）」は本当の状態なので数えない
        for (const dummy of ["ロゴ（準備中）", "お客さまの声（準備中）", "掲載準備中です。", "公開準備中", "現在は準備中です。"]) {
          await expect(page.locator("main"), dummy).not.toContainText(dummy);
        }
      });

      test("axe の違反が 0（静止・流れている間・ポインターを載せた Pin・フォーカスした Pin）", async ({
        page,
      }, testInfo) => {
        // 2026-12-20（ユーザーの修正 U5）: トップの全体を axe で 4 回測る。単独で流しても 28.9 秒かかり（1 回 6 秒前後。章・写真・06 の輪が増えた）、
        // 既定の 30 秒では、全体の検査（2 並列）の負荷で 4 回目の測定の途中に時間切れになっていた。測る中身は変えず、時間の上限だけを広げる
        test.setTimeout(90_000);
        await open(page, "/");
        const run = async (label: string) => {
          const result = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
          expect(result.violations.map((v) => v.id), label).toEqual([]);
        };
        await run("静止");
        if (testInfo.project.name === "desktop") {
          await marqueeReady(page);
          await run("流れている間");
          await moveInto(page, page.locator("[data-pin3d]").first(), 0.5, 0.6);
          await page.waitForTimeout(500);
          await run("Pin hover");
          await page.mouse.move(2, 2);
          await tabInto(page, "#source-dl");
          await page.waitForTimeout(500);
          await run("Pin focus");
        }
      });
    });

    test.describe("異常系", () => {
      test("サーバ: 帯の island（MarqueeLanesIsland のチャンク）を読めなくても、ツールの名前はすべて目に見える（一覧の箱のまま。面は見えない）", async ({
        page,
      }) => {
        // 2026-12-18（Task 9B の修正ラウンド 1 の I-1）: 帯は水和の後にしか描かれない。描かれる前は、一覧を見せたままにする
        // Astro は island のチャンクの読み込みに失敗すると、?astro-retry=<時刻> を付けて読み直す。読み直しも落とす（クエリを許す）
        await page.route(/\/_astro\/MarqueeLanesIsland\.[\w-]+\.js(\?.*)?$/, (route) => route.abort());
        await open(page, "/");
        await page.locator(MARQUEE).scrollIntoViewIfNeeded();
        await page.waitForTimeout(1_500);
        await expect(page.locator(MARQUEE)).not.toHaveAttribute("data-marquee-ready", "");
        await expect(page.locator("[data-marquee-track]")).toHaveCount(0);
        const items = page.locator(`${MARQUEE_LIST} > li`);
        await expect(items).toHaveCount(TOP.tools.badges.length);
        for (const name of TOP.tools.badges) {
          const item = items.filter({ hasText: name });
          await expect(item, name).toBeVisible();
          await item.scrollIntoViewIfNeeded();
          await expect(item, name).toBeInViewport({ ratio: 1 });
        }
        // 一覧は切られていない（sr-only の形ではない）。流れる面は見えない
        expect(await page.locator(MARQUEE_LIST).evaluate((el) => getComputedStyle(el).clipPath)).toBe("none");
        expect(await page.locator("[data-marquee-stage]").evaluate((el) => getComputedStyle(el).visibility)).toBe("hidden");
      });

      test("入力: 動きを減らす設定では、流れる面が描かれず（display: none）、animation も rAF も無い。今の折り返しの並びで全部読め、一時停止のボタンも出ない", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await page.emulateMedia({ reducedMotion: "reduce" });
        await open(page, "/");
        expect(
          await page.locator("[data-marquee-stage]").evaluate((el) => getComputedStyle(el).display),
        ).toBe("none");
        // LogoLoop は描かれない（水和しても流れの島は中身を出さない）
        await expect(page.locator("[data-marquee-track] [data-marquee-chip]")).toHaveCount(0);
        await expect(marqueeButton(page, /動きを止める/)).toHaveCount(0);
        const items = page.locator(`${MARQUEE_LIST} > li`);
        await expect(items).toHaveCount(TOP.tools.badges.length);
        for (let i = 0; i < TOP.tools.badges.length; i++) {
          await expect(items.nth(i)).toBeVisible();
          expect((await items.nth(i).boundingBox())!.width).toBeGreaterThan(20);
        }
        // 2026-12-20（最終レビューの直し 21）: rafDuring はページ全体の rAF を数える。読み込みの後の一度きりの rAF（章の遅い組み立て〈requestIdleCallback〉・
        // 水和の最初の commit）が 1 秒の窓に入ると 0 にならない（負荷の高い通しで 5〜8 回）。preview で呼び出し元を控えて見ると、
        // 落ち着いた後は 1 秒ごとに 4 回続けて 0 で、続く rAF は無かった。そこで 0 になるまで待つ（動き続けるものがあれば 0 にならず落ちる）。
        // 落ちたときは呼び出し元（support/motion.ts の rafSources）を添える
        try {
          await expect
            .poll(() => rafDuring(page, 1_000), { timeout: 5_000, message: "rAF" })
            .toBe(0);
        } catch (error) {
          test.info().annotations.push({
            type: "raf-sources",
            description: JSON.stringify(await rafSources(page, 1_000)),
          });
          throw error;
        }
        // 傾けない: 折り返しの並び（複数の行。flex-wrap）
        expect(
          await page.locator(MARQUEE_LIST).evaluate((el) => getComputedStyle(el).flexWrap),
        ).toBe("wrap");

        // Pin3d: 倒れない。ピンは静止のまま出る（hover・フォーカス）
        const card = page.locator("[data-pin3d]").first();
        await moveInto(page, card, 0.5, 0.6);
        await page.waitForTimeout(400);
        await expect.poll(() => pinOpacity(card.locator("[data-pin3d-pin]"))).toBe(1);
        expect(
          await card.locator("[data-pin3d-body]").evaluate((el) => getComputedStyle(el).transform),
        ).toBe("none");
      });

      test("入力: Mobile（hover も細かいポインターも無い）でも流れる面が動き、一時停止のボタンが出る。押している間は流れが止まり、Pin は押している間だけ立って倒れる（2026-10-20 から。§8.4）", async ({
        page,
      }, testInfo) => {
        test.skip(testInfo.project.name !== "mobile", "Mobile の project だけ");
        await open(page, "/");
        const stage = page.locator("[data-marquee-stage]");
        await stage.scrollIntoViewIfNeeded();
        expect(await stage.evaluate((el) => getComputedStyle(el).display)).toBe("block");
        await expect(marqueeButton(page, /動きを止める/)).toBeVisible({ timeout: 5_000 });
        await expect(page.locator('[data-marquee-track][data-rb-ready]')).toHaveCount(3, { timeout: 10_000 });
        await expect.poll(() => movingLanes(page), { timeout: 5_000 }).toBeGreaterThan(0);
        // 読み上げ用の一覧は 1 つだけ残る（視覚的にだけ隠す）
        await expect(page.locator(`${MARQUEE_LIST} > li`)).toHaveCount(TOP.tools.badges.length);

        const releaseMarquee = await touchPress(page.locator(MARQUEE), 0.5, 0.6);
        await expect.poll(() => movingLanes(page, 400), { message: "押している間", timeout: 5_000 }).toBe(0);
        await releaseMarquee();
        await expect.poll(() => movingLanes(page), { message: "離した後", timeout: 5_000 }).toBeGreaterThan(0);

        const card = page.locator("[data-pin3d]").first();
        const body = card.locator("[data-pin3d-body]");
        const releasePin = await touchPress(card, 0.5, 0.5);
        await expect.poll(() => pinOpacity(card.locator("[data-pin3d-pin]"))).toBe(1);
        await expect.poll(() => body.evaluate((el) => getComputedStyle(el).transform)).not.toBe("none");
        await releasePin();
        await expect.poll(() => pinOpacity(card.locator("[data-pin3d-pin]"))).toBe(0);
        await expect.poll(() => body.evaluate((el) => getComputedStyle(el).transform)).toBe("none");
      });

      test("入力: JS が無くても、ツールは折り返しの並びで 1 回ずつ全部見え、流れる面は描かれない。Pin は hover で立つ（CSS だけ）", async ({
        browser,
        baseURL,
      }, testInfo) => {
        // hover の確認があるので desktop の project だけ（Mobile は上の Mobile のテストが覆う）
        desktopOnly(testInfo.project.name);
        const context = await browser.newContext({
          javaScriptEnabled: false,
          baseURL,
          viewport: { width: 1440, height: 900 },
        });
        const page = await context.newPage();
        await page.goto("/", { waitUntil: "load" });
        expect(
          await page.locator("[data-marquee-stage]").evaluate((el) => getComputedStyle(el).display),
        ).toBe("none");
        await expect(page.locator(`${MARQUEE} button`)).toHaveCount(0);
        const items = page.locator(`${MARQUEE_LIST} > li`);
        await expect(items).toHaveCount(TOP.tools.badges.length);
        for (let i = 0; i < TOP.tools.badges.length; i++) {
          await expect(items.nth(i)).toBeVisible();
          await expect(items.nth(i)).toHaveText(TOP.tools.badges[i]);
        }
        // hover で Pin が立つ（JS に頼らない）
        const card = page.locator("[data-pin3d]").first();
        await moveInto(page, card, 0.5, 0.6);
        await expect.poll(() => pinOpacity(card.locator("[data-pin3d-pin]"))).toBe(1);
        await context.close();
      });
    });
  });
}

// Task 6: 3D Globe（サービス一覧の導入ヒーロー。GlobeOsaka）。
// 部品の約束:
//   - 根に id="globe-osaka"・data-motion="globe"。最初の HTML には静止画（日本が正面の図。.globe-osaka__still）が出ている
//   - md 以上・WebGL あり・reduced-motion でない・JS ありのとき、手が空いてから three で描いた canvas に替わる（根に data-globe-live="true"）。canvas は aria-hidden
//   - 一時停止（motion:globe）で rAF が止まる。画面外・タブ非表示でも止まる。止めたまま開いたページでは three を読まない（canvas が作られない）
//   - reduced-motion・JS なし・WebGL なしは静止画のまま（canvas なし・一時停止のボタンなし・rAF 0）。弧は出さない（点は大阪だけ）
//   - 2026-10-20 から Mobile でも canvas に替わる（05-motion-spec.md §8.4）。Mobile の一時停止は地球儀の左下
const GLOBE = "#globe-osaka";
const GLOBE_KEY = "motion:globe";
const GLOBE_ROUTE = "/services/";

const globeButton = (page: Page, name: string | RegExp) =>
  page.locator(GLOBE).getByRole("button", { name });

/** three を描き始めて、静止画から canvas に替わるのを待つ（手が空いてから読むので、少し待つ） */
async function globeLive(page: Page) {
  await expect(page.locator(GLOBE)).toHaveAttribute("data-globe-live", "true", {
    timeout: 20_000,
  });
}

/** 静止画（陸地の mask・点）が出ているか */
const stillState = (page: Page) =>
  page.locator(GLOBE).evaluate((root) => {
    const still = root.querySelector<HTMLElement>(".globe-osaka__still")!;
    const land = root.querySelector<HTMLElement>(".globe-osaka__land")!;
    const pin = root.querySelector<HTMLElement>(".globe-osaka__pin")!;
    const landStyle = getComputedStyle(land);
    const rect = root.getBoundingClientRect();
    return {
      opacity: Number(getComputedStyle(still).opacity),
      display: getComputedStyle(still).display,
      ariaHidden: still.getAttribute("aria-hidden"),
      mask: landStyle.maskImage || landStyle.webkitMaskImage,
      pinVisible: pin.getBoundingClientRect().width > 3,
      width: rect.width,
      height: rect.height,
    };
  });

function describe_globe() {
  test.describe("Globe（ソフトウェア描画の端末）", () => {
    test("入力: GPU の無い端末（ソフトウェア描画。この機械の SwiftShader）では、three を読まず静止画のまま（canvas・一時停止のボタンなし）。atelier の lib/gpu.ts で決める", async ({
      page,
    }, testInfo) => {
      desktopOnly(testInfo.project.name);
      let rendererScripts = 0;
      page.on("response", async (response) => {
        if (!/\.js(\?|$)/.test(response.url()) || !response.ok()) return;
        const body = await response.text().catch(() => "");
        if (body.includes("isWebGLRenderer")) rendererScripts++;
      });
      await open(page, GLOBE_ROUTE);
      await page.locator(GLOBE).scrollIntoViewIfNeeded();
      await page.waitForTimeout(4_000);
      await expect(page.locator(`${GLOBE} canvas`)).toHaveCount(0);
      expect((await stillState(page)).opacity).toBe(1);
      await expect(globeButton(page, /動きを止める|動きを再開する/)).toHaveCount(0);
      expect(rendererScripts, "three を読んでいない").toBe(0);
    });
  });

  test.describe("Globe", () => {
    // 2026-12-18（Task 9B）: 地球儀は GPU の無い端末では静止画に決まる（lib/gpu.ts）。検証用の機械は GPU が無いので、動く側の検査は GPU のある端末のふりをする
    test.beforeEach(async ({ page }) => pretendGpu(page));
    test.describe("正常系", () => {
      test("根は 1 つ。最初は静止画で、手が空いたら canvas に替わる（canvas は aria-hidden。静止画は消える）", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, GLOBE_ROUTE);
        await page.locator(GLOBE).scrollIntoViewIfNeeded(); // 2026-10-28: 地球儀はページ末尾（相談の案内の左）。画面に入れてから水和する
        await expect(page.locator('[data-motion="globe"]')).toHaveCount(1);
        // 最初の描画の時点では静止画だけ（three を読むのは手が空いてから）
        const before = await stillState(page);
        expect(before.mask, "陸地の mask（静止画の SVG）").toContain("url(");
        expect(before.pinVisible, "大阪の点").toBe(true);
        expect(before.ariaHidden).toBe("true");
        await globeLive(page);
        const canvas = page.locator(`${GLOBE} canvas`);
        await expect(canvas).toHaveCount(1);
        await expect(canvas).toHaveAttribute("aria-hidden", "true");
        // canvas の祖先にも aria-hidden の装飾の箱がある。フォーカスを受ける要素は canvas の中に無い
        expect(
          await canvas.evaluate((el) => !!el.closest('[aria-hidden="true"]')),
        ).toBe(true);
        expect(
          await page
            .locator(GLOBE)
            .evaluate(
              (root) =>
                root.querySelectorAll(
                  '[aria-hidden="true"] a, [aria-hidden="true"] button, [aria-hidden="true"] [tabindex]',
                ).length,
            ),
        ).toBe(0);
        await expect
          .poll(async () => (await stillState(page)).opacity)
          .toBeLessThan(0.05);
        // 地球の円は根の中に収まり、根の大きさは静止画と同じ（レイアウトを動かさない）
        const after = await stillState(page);
        expect(after.width).toBe(before.width);
        expect(after.height).toBe(before.height);
      });

      test("動いている間は rAF が回り（描画している）、地球儀の canvas は 1 枚だけ", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, GLOBE_ROUTE);
        await page.locator(GLOBE).scrollIntoViewIfNeeded(); // 2026-10-28: 地球儀はページ末尾（相談の案内の左）。画面に入れてから水和する
        await globeLive(page);
        expect(await rafDuring(page, 1_000), "描画している間の rAF").toBeGreaterThan(5);
        await expect(page.locator(`${GLOBE} canvas`)).toHaveCount(1);
      });

      test("一時停止のボタン: 名前に対象名が付き（隣の相談の案内のボタンと違う）、押すと rAF が止まり、属性・sessionStorage に残る。再開で動く", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        // 2026-12-18（Task 9B）: 隣の相談の案内（CtaGlow）の縁の星（StarBorder。rAF で描く）を先に止めておく。ページ全体の rAF を数えるので、地球儀の rAF だけを見るため
        await page.addInitScript(() => sessionStorage.setItem("motion:cta-blobs", "paused"));
        await open(page, GLOBE_ROUTE);
        await page.locator(GLOBE).scrollIntoViewIfNeeded(); // 2026-10-28: 地球儀はページ末尾（相談の案内の左）。画面に入れてから水和する
        // 2026-10-28: 地球儀はヒーローから、ページ末尾の相談の案内（CTA）の左へ移った（ユーザーの決定）。画面に入れてから水和する
        await page.locator(GLOBE).scrollIntoViewIfNeeded();
        const pause = globeButton(
          page,
          pauseName(MOTION_PAUSE.pause, MOTION_PAUSE_TARGETS.globe),
        );
        await expect(pause).toBeVisible({ timeout: 10_000 });
        await expect(page.locator(GLOBE)).toHaveAttribute("data-motion-paused", "false");
        await globeLive(page);
        expect(await rafDuring(page, 1_000)).toBeGreaterThan(5);

        await pause.click();
        await expect(page.locator(GLOBE)).toHaveAttribute("data-motion-paused", "true");
        expect(
          await page.evaluate((k) => sessionStorage.getItem(k), GLOBE_KEY),
        ).toBe("paused");
        // 止まった後は three-globe の自前の rAF（輪・tween）も含めて 0
        await page.waitForTimeout(300);
        expect(await rafDuring(page, 1_500), "押した後の rAF").toBe(0);
        // 止めても、最後の 1 枚の canvas は残る（静止画に戻らない）
        await expect(page.locator(GLOBE)).toHaveAttribute("data-globe-live", "true");

        const resume = globeButton(
          page,
          pauseName(MOTION_PAUSE.resume, MOTION_PAUSE_TARGETS.globe),
        );
        await expect(resume).toBeVisible();
        // 同じページの別の一時停止（隣の相談の案内）とは名前が違う（相談の案内は、この検査では先に止めてあるので「再開」の名前）
        await expect(
          page.getByRole("button", { name: pauseName(MOTION_PAUSE.resume, MOTION_PAUSE_TARGETS.cta) }),
        ).toBeVisible();
        await resume.click();
        await expect(page.locator(GLOBE)).toHaveAttribute("data-motion-paused", "false");
        expect(
          await page.evaluate((k) => sessionStorage.getItem(k), GLOBE_KEY),
        ).toBeNull();
        expect(await rafDuring(page, 1_000), "再開した後の rAF").toBeGreaterThan(5);
      });

      test("止めたままページを移って戻ると、止まったまま開き、three を読まない（canvas を作らない）。再開で読み込んで動く", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        // 2026-12-18（Task 9B）: 隣の相談の案内（CtaGlow）の縁の星（StarBorder。rAF で描く）を先に止めておく。ページ全体の rAF を数えるので、地球儀の rAF だけを見るため
        await page.addInitScript(() => sessionStorage.setItem("motion:cta-blobs", "paused"));
        await open(page, GLOBE_ROUTE);
        await page.locator(GLOBE).scrollIntoViewIfNeeded(); // 2026-10-28: 地球儀はページ末尾（相談の案内の左）。画面に入れてから水和する
        await expect(globeButton(page, MOTION_PAUSE.pause)).toBeVisible({ timeout: 10_000 });
        await globeButton(page, MOTION_PAUSE.pause).click();
        await open(page, "/services/development/");
        await open(page, GLOBE_ROUTE);
        await page.locator(GLOBE).scrollIntoViewIfNeeded(); // 2026-10-28: 地球儀はページ末尾（相談の案内の左）。画面に入れてから水和する
        await expect(page.locator(GLOBE)).toHaveAttribute("data-motion-paused", "true");
        await expect(globeButton(page, MOTION_PAUSE.resume)).toBeVisible({ timeout: 10_000 });
        // 手が空くのを十分に待っても、canvas は作られず静止画のまま
        await page.waitForTimeout(4_000);
        await expect(page.locator(`${GLOBE} canvas`)).toHaveCount(0);
        expect((await stillState(page)).opacity).toBe(1);
        expect(await rafDuring(page, 1_000), "止めたまま開いた rAF").toBe(0);

        await globeButton(page, MOTION_PAUSE.resume).click();
        await globeLive(page);
        expect(await rafDuring(page, 1_000), "再開した後の rAF").toBeGreaterThan(5);
      });

      test("動いている途中で reduced-motion が有効になると、rAF が止まり、一時停止のボタンも消える（canvas は残る）", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, GLOBE_ROUTE);
        await page.locator(GLOBE).scrollIntoViewIfNeeded(); // 2026-10-28: 地球儀はページ末尾（相談の案内の左）。画面に入れてから水和する
        await globeLive(page);
        expect(await rafDuring(page, 1_000)).toBeGreaterThan(5);
        await page.emulateMedia({ reducedMotion: "reduce" });
        await expect(globeButton(page, /動きを止める|動きを再開する/)).toHaveCount(0);
        await page.waitForTimeout(500);
        expect(await rafDuring(page, 1_500), "reduced-motion に切り替えた後の rAF").toBe(0);
      });

      test("画面の外へスクロールすると rAF が止まり、戻ると動く", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, GLOBE_ROUTE);
        // 2026-10-28: 地球儀はヒーローから、ページ末尾の相談の案内（CTA）の左へ移った（ユーザーの決定）。画面に入れてから水和する
        await page.locator(GLOBE).scrollIntoViewIfNeeded();
        await globeLive(page);
        expect(await rafDuring(page, 1_000)).toBeGreaterThan(5);
        // 画面の外: ページの中ほど（「どれを選べばよいか」の節）。上端はヘッダーなどほかの部品の rAF があるので使わない
        await page.locator("#services-chooser").scrollIntoViewIfNeeded();
        await expect(page.locator(GLOBE)).not.toBeInViewport();
        // 2026-12-20（最終レビューの直し 21）: rafDuring はページ全体の rAF を数える。/services/ には章があり、#services-chooser へ
        // スクロールした直後は章の scrub・遅い組み立て（一度きりの rAF）が混ざる。:1607 などと同じく、0 になるまで待つ（地球儀が回り続ければ 0 にならず落ちる）
        await expect
          .poll(() => rafDuring(page, 1_000), {
            timeout: 8_000,
            message: "画面の外にある間の rAF",
          })
          .toBe(0);
        await page.locator(GLOBE).scrollIntoViewIfNeeded();
        await page.waitForTimeout(300);
        expect(await rafDuring(page, 1_000), "戻した後の rAF").toBeGreaterThan(5);
      });

      test("three-globe の WebGPU の一式を外す差し替えが効いている（dist の Globe のチャンクにスタブの印があり、1MB 未満）", async () => {
        // vite-plugin.ts が効かなくなる（three-globe の版・import の形の変更）と、Globe のチャンクが約 1.5MB に戻る。ビルド済みの dist を直接見る
        const dir = path.resolve("dist/_astro");
        const chunk = fs.readdirSync(dir).filter((f) => /^Globe\..+\.js$/.test(f));
        expect(chunk, "Globe のチャンク").toHaveLength(1);
        const file = path.join(dir, chunk[0]);
        expect(fs.readFileSync(file, "utf8")).toContain(
          "three-globe の heatmaps（WebGPU）は、このサイトのビルドでは使えない",
        );
        expect(fs.statSync(file).size, "Globe のチャンクの大きさ").toBeLessThan(1_000_000);
      });

      test("three の実装は 1 つのチャンクだけ（isWebGLRenderer を含む JS の応答が 1 つ。地球儀〈lib/globe/Globe.ts〉は three の入口〈loadThree〉と同じチャンクを指す）", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        const withRenderer: string[] = [];
        page.on("response", async (response) => {
          const url = response.url();
          if (!/\.js(\?|$)/.test(url) || !response.ok()) return;
          const body = await response.text().catch(() => "");
          if (body.includes("isWebGLRenderer")) withRenderer.push(url);
        });
        await open(page, GLOBE_ROUTE);
        await page.locator(GLOBE).scrollIntoViewIfNeeded(); // 2026-10-28: 地球儀はページ末尾（相談の案内の左）。画面に入れてから水和する
        await globeLive(page);
        expect(withRenderer, "three の実装を含む JS").toHaveLength(1);
      });

      test("動いている間も、axe の違反が 0。動きが要因のレイアウトのずれ（CLS）が 0.01 未満", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, GLOBE_ROUTE);
        await page.locator(GLOBE).scrollIntoViewIfNeeded(); // 2026-10-28: 地球儀はページ末尾（相談の案内の左）。画面に入れてから水和する
        await globeLive(page);
        const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
        expect(
          results.violations.map(
            (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(",")}`,
          ),
        ).toEqual([]);
        expect((await cls(page)).motion).toBeLessThan(0.01);
      });

      test("一時停止のボタンに Tab で届き、Enter で止められる（フォーカスリングが見える）", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, GLOBE_ROUTE);
        await page.locator(GLOBE).scrollIntoViewIfNeeded(); // 2026-10-28: 地球儀はページ末尾（相談の案内の左）。画面に入れてから水和する
        const pause = globeButton(page, MOTION_PAUSE.pause);
        await expect(pause).toBeVisible({ timeout: 10_000 });
        await tabInto(page, `${GLOBE} button`);
        await expect(pause).toBeFocused();
        const ring = await focusRing(page);
        expect(ring.focusVisible).toBe(true);
        expect(ring.hitSelf, "ボタンが他の要素に覆われていない").toBe(true);
        await page.keyboard.press("Enter");
        await expect(page.locator(GLOBE)).toHaveAttribute("data-motion-paused", "true");
      });
    });

    test.describe("異常系", () => {
      test("入力: reduced-motion では canvas が無く、静止画が出ていて、一時停止のボタンも出ない。rAF は 0 で three も読まない", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await page.emulateMedia({ reducedMotion: "reduce" });
        let rendererScripts = 0;
        page.on("response", async (response) => {
          if (!/\.js(\?|$)/.test(response.url()) || !response.ok()) return;
          const body = await response.text().catch(() => "");
          if (body.includes("WebGLRenderer")) rendererScripts++;
        });
        await open(page, GLOBE_ROUTE);
        await page.locator(GLOBE).scrollIntoViewIfNeeded(); // 2026-10-28: 地球儀はページ末尾（相談の案内の左）。画面に入れてから水和する
        await page.waitForTimeout(4_000);
        await expect(page.locator(`${GLOBE} canvas`)).toHaveCount(0);
        await expect(page.locator(GLOBE)).not.toHaveAttribute("data-globe-live", "true");
        const still = await stillState(page);
        expect(still.opacity).toBe(1);
        expect(still.mask).toContain("url(");
        expect(still.pinVisible).toBe(true);
        await expect(globeButton(page, /動きを止める|動きを再開する/)).toHaveCount(0);
        expect(await rafDuring(page, 2_000), "rAF").toBe(0);
        expect(rendererScripts, "three を読んでいない").toBe(0);
      });

      test("サーバ: 地球儀の部品（Globe のチャンク）を読めないと、静止画のまま（canvas・一時停止のボタンなし）で、コンソールに [globe] の失敗を出す", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        const errors: string[] = [];
        page.on("console", (message) => {
          if (message.type() === "error") errors.push(message.text());
        });
        // GlobeIsland のチャンクは通し、動的 import の Globe（lib/globe/Globe.ts。three-globe を包む自作の描き方）のチャンクだけ落とす
        await page.route(/\/_astro\/Globe\.[\w-]+\.js$/, (route) =>
          route.abort(),
        );
        await open(page, GLOBE_ROUTE);
        await page.locator(GLOBE).scrollIntoViewIfNeeded(); // 2026-10-28: 地球儀はページ末尾（相談の案内の左）。画面に入れてから水和する
        await expect
          .poll(
            () =>
              errors.filter((e) =>
                e.startsWith("[globe] 3D の読み込みに失敗しました"),
              ).length,
            {
              timeout: 15_000,
            },
          )
          .toBe(1);
        await expect(page.locator(`${GLOBE} canvas`)).toHaveCount(0);
        await expect(
          globeButton(page, /動きを止める|動きを再開する/),
        ).toHaveCount(0);
        const still = await stillState(page);
        expect(still.opacity).toBe(1);
        expect(still.pinVisible).toBe(true);
      });

      test("入力: Mobile（md 未満）でも canvas に替わって動き、一時停止のボタンがヒーローのボタンと重ならない（2026-10-20 から。§8.4）", async ({
        page,
      }, testInfo) => {
        test.skip(testInfo.project.name !== "mobile", "Mobile の project だけ");
        test.setTimeout(60_000);
        await open(page, GLOBE_ROUTE);
        await page.locator(GLOBE).scrollIntoViewIfNeeded();
        await expect(page.locator(GLOBE)).toHaveAttribute("data-globe-live", "true", { timeout: 30_000 });
        await expect(page.locator(`${GLOBE} canvas`)).toHaveCount(1);
        const globePause = globeButton(page, /動きを止める/);
        await expect(globePause).toBeVisible();
        expect(await rafDuring(page, 1_000), "rAF").toBeGreaterThan(0);
        // 地球儀と、隣の相談の案内（CTA）の一時停止のボタンが重ならない（2026-10-28 に地球儀がヒーローから CTA の左へ移った）
        const a = (await globePause.boundingBox())!;
        const b = (await page.getByRole("button", { name: pauseName(MOTION_PAUSE.pause, MOTION_PAUSE_TARGETS.cta) }).boundingBox())!;
        const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
        expect(overlap, "ボタンの重なり").toBe(false);
        // 根は画面の幅に収まる（横にあふれない）
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
      });

      test("入力: JavaScript が使えなくても、静止画が出て、一時停止のボタンは無い", async ({
        browser,
        baseURL,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        const context = await browser.newContext({
          javaScriptEnabled: false,
          baseURL,
          viewport: { width: 1440, height: 900 },
        });
        const page = await context.newPage();
        await page.goto(GLOBE_ROUTE, { waitUntil: "load" });
        const still = await stillState(page);
        expect(still.opacity).toBe(1);
        expect(still.mask).toContain("url(");
        expect(still.pinVisible).toBe(true);
        await expect(page.locator(`${GLOBE} canvas`)).toHaveCount(0);
        await expect(page.locator(`${GLOBE} button`)).toHaveCount(0);
        await context.close();
      });
    });
  });
}

// 2026-12-18（Task 9B）: ヒーローの h1（HeroHeading）と 404 の数字は React Bits の DepthText（CSS 3D で押し出した文字）。
// 部品の約束:
//   - 根に data-depth-text（h1 などの見出しの要素そのもの）。文字はサーバーで出した 1 回だけ（[data-depth-face]）。押し出しの層（[data-depth-layer]）は
//     script が足す aria-hidden の写しで、文字は CSS の attr() で描く（textContent・読み上げ・検索エンジンに 2 回出さない）
//   - 最初の描画から文字が見える（opacity 1・blur なし。LCP を遅らせない）。層は手前の面より暗い navy の階調で、面の文字との差は 4.5:1 以上
//   - 自分では回り続けない（autoOrbit なし。5 秒を超える動きが無いので一時停止のボタンは要らない）。細かいポインターのときだけ、ポインターの向きへ傾く。
//     止まると rAF も止まる。reduced-motion では傾かず、押し出しは静止のまま
const HERO_H1 = "h1[data-depth-text]";

const stageTransform = (page: Page, root = HERO_H1) =>
  page.locator(`${root} [data-depth-stage]`).evaluate((el) => getComputedStyle(el).transform);

function describe_hero_depth() {
  test.describe("Hero（DepthText）", () => {
    test.describe("正常系", () => {
      test("トップの h1: 名前と文字は元の文の 1 回だけ。押し出しの層は aria-hidden で文字を持たない（attr で描く）", async ({ page }) => {
        await open(page, "/");
        const h1 = page.locator(HERO_H1);
        await expect(h1).toHaveCount(1);
        await expect(page.locator("h1")).toHaveCount(1);
        await expect(h1).toHaveAttribute("data-rb", "depth-text");
        await expect(h1).toHaveAttribute("data-depth-ready", "", { timeout: 10_000 });
        const flat = (s: string) => s.replace(/\s+/g, "");
        expect(flat((await h1.textContent()) ?? "")).toBe(flat(TOP.hero.h1.text));
        // 名前（アクセシビリティツリー）にも元の文が 1 回だけ。
        // ariaSnapshot は「名前: 中の文字」の形で、改行（<br>）の空白の差があると中の文字も並べて出す（Playwright の書式）。
        // そこで、名前の部分が元の文 1 回であることと、見出しの中に文字以外の子（押し出しの層の写しなど）が無いことを分けて確かめる
        const snapshot = await page.getByRole("heading", { level: 1 }).ariaSnapshot();
        const named = /^- heading "([^"]*)" \[level=1\]/.exec(snapshot);
        expect(named, snapshot).not.toBeNull();
        expect(flat(named![1])).toBe(flat(TOP.hero.h1.text));
        expect(snapshot.trim().split("\n"), "見出しの中の子（層は読まれない）").toHaveLength(1);
        const layers = await h1.locator("[data-depth-layer]").evaluateAll((els) =>
          els.map((el) => ({ hidden: el.getAttribute("aria-hidden"), text: el.textContent })),
        );
        expect(layers.length).toBeGreaterThanOrEqual(8);
        for (const layer of layers) {
          expect(layer.hidden).toBe("true");
          expect(layer.text).toBe("");
        }
      });

      test("最初の描画から文字が見える（opacity 1・blur なし。水和や script を待たない）", async ({ page }) => {
        await page.addInitScript(() => {
          document.addEventListener("DOMContentLoaded", () => {
            const face = document.querySelector("h1[data-depth-text] [data-depth-face]");
            const style = face ? getComputedStyle(face) : null;
            (window as unknown as { __face: unknown }).__face = style
              ? { opacity: style.opacity, filter: style.filter, visibility: style.visibility }
              : null;
          });
        });
        await page.goto("/", { waitUntil: "load" });
        expect(await page.evaluate(() => (window as unknown as { __face: unknown }).__face)).toEqual({
          opacity: "1",
          filter: "none",
          visibility: "visible",
        });
      });

      test("押し出しの層の色は、手前の面の文字と 4.5:1 以上の差がある（重なった文字が読める。計算で確かめる）。層は奥ほど深い", async ({ page }) => {
        for (const [route, root] of [["/", HERO_H1], [NOT_FOUND_ROUTE, "[data-depth-text]"]] as const) {
          await open(page, route);
          const el = page.locator(root).first();
          await expect(el).toHaveAttribute("data-depth-ready", "", { timeout: 10_000 });
          const colors = await el.evaluate((node) => ({
            face: getComputedStyle(node.querySelector("[data-depth-face]")!).color,
            layers: [...node.querySelectorAll("[data-depth-layer]")].map((layer) => ({
              color: getComputedStyle(layer).color,
              z: new DOMMatrix(getComputedStyle(layer).transform).m43,
            })),
          }));
          for (const layer of colors.layers) {
            expect(contrast(colors.face, layer.color), `${route} ${layer.color}`).toBeGreaterThanOrEqual(4.5);
          }
          // 奥ほど深い（translateZ が小さくなる）
          const zs = colors.layers.map((layer) => layer.z);
          expect(Math.min(...zs)).toBeLessThan(-5);
          expect(zs.every((z) => z < 0)).toBe(true);
        }
      });

      test("ポインターの向きへ傾き（rotateX・rotateY）、止まると rAF が回らない。自分では回り続けない", async ({ page }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, "/");
        const h1 = page.locator(HERO_H1);
        await expect(h1).toHaveAttribute("data-depth-ready", "", { timeout: 10_000 });
        // 入りの伸び（1.2 秒）が終わるまで待つ。終わった後、ポインターを動かさなければ何も回らない
        await expect.poll(() => rafDuring(page, 500), { timeout: 5_000 }).toBe(0);
        const rest = await stageTransform(page);
        await moveInto(page, h1, 0.95, 0.9);
        await expect.poll(() => stageTransform(page)).not.toBe(rest);
        const right = matrix3d(await stageTransform(page))!;
        await moveInto(page, h1, 0.05, 0.1);
        await expect
          .poll(async () => matrix3d(await stageTransform(page))![2])
          .not.toBeCloseTo(right[2], 2);
        // 止めると落ち着き、rAF が止まる（自分で回り続けない）
        await expect.poll(() => rafDuring(page, 500), { timeout: 5_000 }).toBe(0);
        // 一時停止のボタンは無い（5 秒を超えて自動で動くものが無い）
        await expect(h1.locator("button")).toHaveCount(0);
      });

      test("axe の違反が 0（層を足した後・傾けた後）", async ({ page }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, "/");
        const h1 = page.locator(HERO_H1);
        await expect(h1).toHaveAttribute("data-depth-ready", "", { timeout: 10_000 });
        await moveInto(page, h1, 0.8, 0.8);
        await page.waitForTimeout(600);
        const result = await new AxeBuilder({ page }).withTags(AXE_TAGS).include(HERO_H1).analyze();
        expect(result.violations.map((v) => v.id)).toEqual([]);
      });

      test("404: 「404」の数字が DepthText。h1 の文言・見出しの段はそのまま", async ({ page }) => {
        await open(page, NOT_FOUND_ROUTE);
        const display = page.locator("p[data-depth-text]");
        await expect(display).toHaveCount(1);
        await expect(display).toHaveText("404");
        await expect(display).toHaveAttribute("data-depth-ready", "", { timeout: 10_000 });
        expect(await display.locator("[data-depth-layer]").count()).toBeGreaterThanOrEqual(8);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(notFound.h1);
      });
    });

    test.describe("異常系", () => {
      test("入力: reduced-motion では傾かず（ポインターを動かしても transform が変わらない）、rAF が回らない。押し出しは静止のまま出る", async ({ page }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await page.emulateMedia({ reducedMotion: "reduce" });
        await open(page, "/");
        const h1 = page.locator(HERO_H1);
        await expect(h1).toHaveAttribute("data-depth-ready", "", { timeout: 10_000 });
        const rest = await stageTransform(page);
        await moveInto(page, h1, 0.95, 0.9);
        await moveInto(page, h1, 0.05, 0.1);
        // 2026-12-18（Task 10）: トップに章（GSAP の ScrollTrigger）が載り、読み込みの直後に GSAP の ticker が 0.4 秒ほど回って眠る。回り続けないことを確かめる
        await expect.poll(() => rafDuring(page, 1_000), { timeout: 5_000 }).toBe(0);
        expect(await stageTransform(page)).toBe(rest);
        expect(await h1.locator("[data-depth-layer]").count()).toBeGreaterThanOrEqual(8);
      });

      test("入力: reduced-motion では基準の傾きも当てない（最初の描画から平ら）。設定を途中で変えても追う（no-preference で傾き、reduce で平らに戻る）", async ({ page }, testInfo) => {
        // 2026-12-18（Task 9B の修正ラウンド 1）: 以前は reduce でも JS が基準の傾きを当てて、平らな最初の描画から 1 回跳んでいた
        desktopOnly(testInfo.project.name);
        await page.emulateMedia({ reducedMotion: "reduce" });
        await open(page, "/");
        const h1 = page.locator(HERO_H1);
        await expect(h1).toHaveAttribute("data-depth-ready", "", { timeout: 10_000 });
        expect(await stageTransform(page), "reduce: 平ら").toBe("none");
        await page.emulateMedia({ reducedMotion: "no-preference" });
        await expect.poll(() => stageTransform(page), { message: "no-preference: 基準の傾き" }).not.toBe("none");
        await page.emulateMedia({ reducedMotion: "reduce" });
        await expect.poll(() => stageTransform(page), { message: "reduce に戻すと平ら" }).toBe("none");
        expect(await h1.locator("[data-depth-layer]").count()).toBeGreaterThanOrEqual(8);
        // 2026-12-18（Task 10）: トップに章（GSAP の ScrollTrigger）が載り、読み込みの直後に GSAP の ticker が 0.4 秒ほど回って眠る。回り続けないことを確かめる
        await expect.poll(() => rafDuring(page, 1_000), { timeout: 5_000 }).toBe(0);
      });

      test("入力: JS が無くても h1 の文字が見え、押し出しの層は無い（文字は 1 回だけ）", async ({ browser, baseURL }) => {
        const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
        const page = await context.newPage();
        await page.goto("/", { waitUntil: "load" });
        const h1 = page.locator(HERO_H1);
        await expect(h1).toBeVisible();
        await expect(h1.locator("[data-depth-layer]")).toHaveCount(0);
        expect(((await h1.textContent()) ?? "").replace(/\s+/g, "")).toBe(TOP.hero.h1.text.replace(/\s+/g, ""));
        await context.close();
      });
    });
  });
}

// 2026-10-28（第 1 版のヒーローの計画の Task 11）: 告知バナー（1-1）の磨き込み。文言・配置・閉じるボタンなしは変えない
test.describe("告知バナー", () => {
  const ARROW = '[data-announcement] a[data-cta-id="dl_top_banner"] [data-icon="inline-end"]';
  const translateX = (page: Page) =>
    page.locator(ARROW).first().evaluate((el) => {
      const m = getComputedStyle(el).transform;
      return m === "none" ? 0 : new DOMMatrixReadOnly(m).m41;
    });

  test.describe("正常系", () => {
    test("「受け取る」に hover・キーボードのフォーカスで矢印が右へ 4px 動き、文言はいまのまま", async ({ page }, testInfo) => {
      desktopOnly(testInfo.project.name);
      await open(page, "/");
      await expect(page.locator("[data-announcement]")).toContainText(TOP.announcement.desktopBody);
      expect(await translateX(page)).toBe(0);
      await page.locator('[data-announcement] a[data-cta-id="dl_top_banner"]').hover();
      await page.waitForTimeout(400);
      expect(await translateX(page)).toBe(4);
      await page.mouse.move(0, 400);
      await page.waitForTimeout(400);
      expect(await translateX(page)).toBe(0);
      await page.locator('[data-announcement] a[data-cta-id="dl_top_banner"]').focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await page.waitForTimeout(400);
      expect(await translateX(page)).toBe(4);
    });
  });

  test.describe("異常系", () => {
    test("入力: reduced-motion では矢印が動かず、バッジの光も流れない", async ({ page }, testInfo) => {
      desktopOnly(testInfo.project.name);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page, "/");
      await page.locator('[data-announcement] a[data-cta-id="dl_top_banner"]').hover();
      await page.waitForTimeout(400);
      expect(await translateX(page)).toBe(0);
      const running = await page.evaluate(
        () => document.getAnimations().filter((a) => (a.effect as KeyframeEffect | null)?.target instanceof Element && ((a.effect as KeyframeEffect).target as Element).closest("[data-announcement]")).length,
      );
      expect(running).toBe(0);
    });
  });
});

// 2026-12-20（Task 13B。設計書 docs/superpowers/specs/2026-12-20-loop-orbit-design.md）: トップの章 06「輪の上を光が回る」（editorial の LoopOrbit）。
// 幅の広い画面では章を CSS の sticky で留め、スクロールの位置で光が輪を進む（時間では動かない）。最初の HTML・読み上げ・axe は pages.spec の「CHAPTER 06」
test.describe("CHAPTER 06（輪の上を光が回る）の動き", () => {
  test.use({ viewport: { width: 1366, height: 768 } });
  test.beforeEach(async ({ page }) => instrument(page));
  test.beforeEach(async ({ page }) => instrumentOrbitShift(page));
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        sessionStorage.setItem("motion:atelier", "paused");
      } catch {}
    });
  });

  test.describe("正常系", () => {
    test("1366×768 で章に入ると舞台がヘッダーの下に留まり、進み 0.5 で 3 番目の名前と 3 番目の段が灯る。最後は輪が閉じる。この章の中はずれない", async ({ page }, testInfo) => {
      desktopOnly(testInfo.project.name);
      await open(page, "/");
      await scrollToOrbit(page, 0.02);
      let s = await orbitState(page);
      expect(s.mode).toBe("scrub");
      expect(s.step).toBe("0");
      expect(s.closed).toBe(false);
      const g = await orbitGeometry(page);
      expect(g.position).toBe("sticky");
      expect(g.run).toBeGreaterThan(1000);

      await scrollToOrbit(page, 0.5);
      s = await orbitState(page);
      expect(s.step).toBe("2");
      expect(s.currentStep).toBe(2);
      expect(s.currentName).toBe(2);
      expect(s.lit).toEqual([true, true, true, false, false]);
      expect(Math.abs(s.stageTop - g.stickyTop), "舞台はヘッダーの下に留まる").toBeLessThanOrEqual(1);
      await expect(page.locator("#loop [data-orbit-step]").nth(2)).toHaveAttribute("data-current", "");
      expect(s.closed).toBe(false);

      await scrollToOrbit(page, 1);
      s = await orbitState(page);
      expect(s.step).toBe("4");
      expect(s.closed).toBe(true);
      expect(s.lit).toEqual([true, true, true, true, true]);
      await expect(page.locator("#loop [data-comet-ring]")).toHaveAttribute("data-comet-closed", "");

      // ずれは、この章の中の要素が起こしたものだけを数える（ページ全体の CLS は、負荷が高いとヒーローなどほかの章のずれも拾う。通しの 1 回目で 0.68 を拾った）
      expect(await orbitShift(page), "章を留めても、この章の中はずれない").toBe(0);
    });

    test("スクロールを止めると光も止まる（時間では動かない。rAF も回らない）。戻せば段も戻る", async ({ page }, testInfo) => {
      desktopOnly(testInfo.project.name);
      await open(page, "/");
      await scrollToOrbit(page, 0.4);
      const head = (await orbitState(page)).head;
      expect(head).not.toBe("translate(100 20)");
      expect(await rafDuring(page, 1_200)).toBe(0);
      expect((await orbitState(page)).head).toBe(head);
      await scrollToOrbit(page, 0.1);
      expect((await orbitState(page)).step).toBe("0");
    });
  });

  test.describe("異常系", () => {
    test("入力: 高さの低い画面（1366×600）では留めず、最初の形（輪は描き終え、名前はすべて灯る）のまま", async ({ page }, testInfo) => {
      desktopOnly(testInfo.project.name);
      await page.setViewportSize({ width: 1366, height: 600 });
      await open(page, "/");
      await page.locator("#loop [data-loop-orbit]").scrollIntoViewIfNeeded();
      const s = await orbitState(page);
      expect(s.mode).toBe("static");
      expect(s.lit).toEqual([true, true, true, true, true]);
      expect((await orbitGeometry(page)).position).toBe("static");
    });
  });
});

// 2026-12-20（U4。ユーザーの指示「CHAPTER 06 にて、ループのコンポーネントで画面を止めて、スクロールに応じてアニメーションと、それぞれの項目をツールチップで表示して」）:
// スマホ（80rem 未満・高さ 36rem 以上）でも章を CSS の sticky で留め、スクロールの位置で光が輪を進む（tip）。光の頭が着いた段の名前と説明を、
// 名前に近い方の帯（輪の上か下）の吹き出し（shadcn の Tooltip の見た目。aria-hidden）に出す。以前の flow（留めずに段ごとに光を進める）の検査は置き換えた
test.describe("CHAPTER 06（輪の上を光が回る）のスマホ（留めて吹き出し）", () => {
  test.beforeEach(async ({ page }) => instrument(page));
  test.beforeEach(async ({ page }) => instrumentOrbitShift(page));
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        sessionStorage.setItem("motion:atelier", "paused");
      } catch {}
    });
  });
  const mobileOnly = (name: string) => test.skip(name !== "mobile", "Mobile の project（390 幅・タッチ）で確かめる");
  const STEPS = TOP.loop.steps;

  /** 吹き出しが画面と舞台の中にあり、輪の箱と重ならず、線が吹き出しと今の名前を結んでいること */
  const expectTipPlaced = (t: Awaited<ReturnType<typeof tipState>>) => {
    expect(t.visible, "吹き出しが見える").toBe(true);
    expect(t.ariaHidden).toBe("true");
    expect(t.tip.left, "吹き出しの左端").toBeGreaterThanOrEqual(-0.5);
    expect(t.tip.right, "吹き出しの右端").toBeLessThanOrEqual(t.vw + 0.5);
    expect(t.tip.top, "吹き出しは舞台の上端より下").toBeGreaterThanOrEqual(t.stage.top - 0.5);
    expect(t.tip.bottom, "吹き出しは舞台の下端より上").toBeLessThanOrEqual(t.stage.bottom + 0.5);
    expect(t.tip.bottom, "吹き出しは画面の中").toBeLessThanOrEqual(t.vh + 0.5);
    if (t.side === "top") expect(t.tip.bottom, "輪の上の帯の吹き出しは輪の箱に重ならない").toBeLessThanOrEqual(t.dial.top + 0.5);
    else expect(t.tip.top, "輪の下の帯の吹き出しは輪の箱に重ならない").toBeGreaterThanOrEqual(t.dial.bottom - 0.5);
    // 線は名前の真上（真下）で、吹き出しの端から名前の端まで
    expect(t.name).not.toBeNull();
    const nameX = (t.name!.left + t.name!.right) / 2;
    expect(Math.abs((t.lead.left + t.lead.right) / 2 - nameX), "線は名前の真ん中").toBeLessThanOrEqual(1.5);
    if (t.side === "top") {
      expect(Math.abs(t.lead.top - t.tip.bottom), "線の上端は吹き出しの下端").toBeLessThanOrEqual(1.5);
      expect(Math.abs(t.lead.bottom - t.name!.top), "線の下端は名前の上端").toBeLessThanOrEqual(1.5);
    } else {
      expect(Math.abs(t.lead.top - t.name!.bottom), "線の上端は名前の下端").toBeLessThanOrEqual(1.5);
      expect(Math.abs(t.lead.bottom - t.tip.top), "線の下端は吹き出しの上端").toBeLessThanOrEqual(1.5);
    }
    expect(t.scrollWidth, "ページは横にはみ出さない").toBeLessThanOrEqual(t.vw);
  };

  test.describe("正常系", () => {
    test("390×844 で章に入ると舞台がヘッダーの下に留まり、光が 1 段ずつ進む。吹き出しの文は今の段と同じ（始めは「観測」で輪の上、途中の「承認」は輪の下）。最後は輪が閉じて吹き出しは「観測」へ戻る。この章の中はずれない", async ({ page }, testInfo) => {
      mobileOnly(testInfo.project.name);
      await open(page, "/");
      await scrollToOrbit(page, 0.02);
      await settleTip(page);
      let s = await orbitState(page);
      expect(s.mode).toBe("tip");
      expect(s.step).toBe("0");
      const g = await orbitGeometry(page);
      expect(g.position).toBe("sticky");
      expect(g.run).toBeGreaterThan(1000);
      let t = await tipState(page);
      expect(t.step).toBe(0);
      expect(t.side).toBe("top");
      expect(new Set(t.nameBackgrounds).size, "始めの形は札の色が分かれる（今の名前だけ濃い）").toBeGreaterThan(1);
      expect(t.title).toBe(STEPS[0].title);
      expect(t.body).toBe(STEPS[0].body);
      expect([t.title, t.body]).toEqual([t.stepTitle, t.stepBody]);
      expectTipPlaced(t);

      await scrollToOrbit(page, 0.5);
      await settleTip(page);
      s = await orbitState(page);
      expect(s.step).toBe("2");
      expect(s.currentName).toBe(2);
      expect(s.lit).toEqual([true, true, true, false, false]);
      expect(Math.abs(s.stageTop - g.stickyTop), "舞台はヘッダーの下に留まる").toBeLessThanOrEqual(1);
      expect(s.head, "光の頭は真上から進んでいる").not.toBe("translate(100 20)");
      t = await tipState(page);
      expect(t.step).toBe(2);
      expect(t.side).toBe("bottom");
      expect([t.title, t.body]).toEqual([STEPS[2].title, STEPS[2].body]);
      expectTipPlaced(t);

      await scrollToOrbit(page, 1);
      await settleTip(page);
      s = await orbitState(page);
      expect(s.closed).toBe(true);
      expect(s.lit).toEqual([true, true, true, true, true]);
      await expect(page.locator("#loop [data-comet-ring]")).toHaveAttribute("data-comet-closed", "");
      t = await tipState(page);
      expect(t.step, "輪が閉じたら吹き出しは「観測」へ戻る").toBe(0);
      // 閉じた形は始めの形と見分ける（U4 の修正 1）: 5 つの名前がすべて同じ濃い札になる
      expect(t.closed).toBe(true);
      expect(new Set(t.nameBackgrounds).size, "閉じた形は 5 つの札が同じ色").toBe(1);
      expect(t.nameBackgrounds[0], "閉じた形の札は濃い（白い札ではない）").not.toBe("rgb(255, 255, 255)");
      expect([t.title, t.body]).toEqual([STEPS[0].title, STEPS[0].body]);
      expectTipPlaced(t);

      expect(await orbitShift(page), "章を留めても、この章の中はずれない").toBe(0);
    });

    test("390×844 で、<ol> は見た目では隠れるが読み上げの木に 5 段が残る。吹き出しは読み上げに出ず、文は navy.900 の地に 4.5:1 以上", async ({ page }, testInfo) => {
      mobileOnly(testInfo.project.name);
      await open(page, "/");
      await scrollToOrbit(page, 0.3);
      await settleTip(page);
      const root = page.locator("#loop [data-loop-orbit]");
      const list = root.locator("ol");
      const box = await list.boundingBox();
      expect(box?.width ?? 0, "一覧は見た目では隠す").toBeLessThanOrEqual(1);
      const snapshot = await page.locator("#loop").ariaSnapshot();
      for (const step of STEPS) {
        expect(snapshot.split(step.body).length - 1, `${step.title} の説明は読み上げに 1 回だけ`).toBe(1);
      }
      await expect(root.getByRole("list", { name: TOP.loop.chapter.heading }).getByRole("listitem")).toHaveCount(STEPS.length);
      // 中にフォーカスを受ける要素は無い（隠したまま focus を受けない）
      expect(await list.evaluate((el) => el.querySelectorAll("a, button, input, select, textarea, [tabindex]").length)).toBe(0);
      const colors = await root.locator("[data-tip-title], [data-tip-body]").evaluateAll((els) =>
        els.map((el) => ({ color: getComputedStyle(el).color, bg: getComputedStyle(el.closest("[data-loop-orbit-tip]")!).backgroundColor })),
      );
      expect(colors).toHaveLength(2);
      for (const c of colors) expect(contrast(c.color, c.bg), `${c.color} / ${c.bg}`).toBeGreaterThanOrEqual(4.5);
    });

    test("スクロールを止めると光も吹き出しも止まる（時間では動かない。rAF も回らない）。戻せば段と吹き出しも戻る", async ({ page }, testInfo) => {
      mobileOnly(testInfo.project.name);
      await open(page, "/");
      await scrollToOrbit(page, 0.7);
      await settleTip(page);
      const head = (await orbitState(page)).head;
      expect((await tipState(page)).step).toBe(3);
      expect(await rafDuring(page, 1_200)).toBe(0);
      expect((await orbitState(page)).head).toBe(head);
      await scrollToOrbit(page, 0.1);
      await settleTip(page);
      expect((await orbitState(page)).step).toBe("0");
      expect((await tipState(page)).title).toBe(STEPS[0].title);
    });
  });

  test.describe("異常系", () => {
    test("入力: 高さの足りない画面（390×600）でも、どの段でも吹き出しは輪の箱と重ならず、画面と舞台の中に収まる", async ({ page }, testInfo) => {
      mobileOnly(testInfo.project.name);
      await page.setViewportSize({ width: 390, height: 600 });
      await open(page, "/");
      for (const [p, step] of [[0.02, 0], [0.3, 1], [0.5, 2], [0.7, 3], [0.85, 4], [1, 0]] as const) {
        await scrollToOrbit(page, p);
        await settleTip(page);
        expect((await orbitState(page)).mode).toBe("tip");
        const t = await tipState(page);
        expect(t.step, `進み ${p}`).toBe(step);
        expect([t.title, t.body]).toEqual([STEPS[step].title, STEPS[step].body]);
        expectTipPlaced(t);
      }
    });

    test("入力: 幅の狭い画面（280×653。Galaxy Fold の外側の画面など）でも、どの段でも吹き出しは輪の箱と重ならず、画面と舞台の中に収まる", async ({ page }, testInfo) => {
      mobileOnly(testInfo.project.name);
      await page.setViewportSize({ width: 280, height: 653 });
      await open(page, "/");
      for (const [p, step] of [[0.02, 0], [0.3, 1], [0.5, 2], [0.7, 3], [0.85, 4], [1, 0]] as const) {
        await scrollToOrbit(page, p);
        await settleTip(page);
        const t = await tipState(page);
        expect(t.mode).toBe("tip");
        expect(t.step, `進み ${p}`).toBe(step);
        expect([t.title, t.body]).toEqual([STEPS[step].title, STEPS[step].body]);
        expectTipPlaced(t);
      }
      expect(await orbitShift(page), "帯を測って広げても、この章の中はずれない").toBe(0);
    });

    test("入力: 動きのモジュールが読めない（script の要求を止める。最初の描画の前の小さなスクリプトは動く）とき、留めている間も吹き出しに「観測」の文が見え、読み込みの後は見張りが最初の HTML の形（一覧が見える）に戻す", async ({ page }, testInfo) => {
      mobileOnly(testInfo.project.name);
      // U4 の修正 2: 時間の余裕に頼らない。見張りは読み込み（load）の後に数え始めるので、画像を 1 つ止めて load を遅らせ、その間に「読み込み中」の形を確かめる。
      // 放した後は、見張りが外した印（data-loop-orbit-gave-up）を待つ
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route("**/*", (route) => (route.request().resourceType() === "script" ? route.abort() : route.continue()));
      await page.route("**/__u4-hold-load.gif", async (route) => {
        await held;
        await route.fulfill({ status: 200, contentType: "image/gif", body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64") });
      });
      await page.addInitScript(() =>
        document.addEventListener("DOMContentLoaded", () => {
          const img = document.createElement("img");
          img.src = "/__u4-hold-load.gif";
          img.alt = "";
          img.width = 1;
          img.height = 1;
          img.style.cssText = "position:fixed;left:0;top:0";
          document.body.append(img);
        }),
      );
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await scrollToOrbit(page, 0.4);
      expect(await page.evaluate(() => document.readyState), "load はまだ（見張りは数え始めていない）").not.toBe("complete");
      let t = await tipState(page);
      expect(t.motion, "最初の描画の前の印は付いている").toBe(true);
      expect(t.ready, "動きのモジュールは動いていない").toBe(false);
      expect((await orbitGeometry(page)).position).toBe("sticky");
      expect(t.visible, "留めている間も吹き出しが見える").toBe(true);
      expect([t.title, t.body]).toEqual([STEPS[0].title, STEPS[0].body]);
      expect(t.tip.bottom, "吹き出しは輪の上の帯").toBeLessThanOrEqual(t.dial.top + 0.5);
      expect(t.tip.top).toBeGreaterThanOrEqual(t.stage.top - 0.5);
      expect(Math.abs((t.tip.left + t.tip.right) / 2 - (t.dial.left + t.dial.right) / 2), "吹き出しは「観測」の真上").toBeLessThanOrEqual(1.5);
      release();
      await page.waitForFunction(() => document.documentElement.hasAttribute("data-loop-orbit-gave-up"));
      expect(await page.evaluate(() => document.documentElement.hasAttribute("data-loop-orbit-motion"))).toBe(false);
      t = await tipState(page);
      expect((await orbitGeometry(page)).position).toBe("static");
      expect(t.visible).toBe(false);
      await expect(page.locator("#loop [data-loop-orbit] ol > li").first()).toBeVisible();
      expect((await page.locator("#loop [data-loop-orbit] ol").boundingBox())?.width ?? 0).toBeGreaterThan(200);
    });

    test("入力: 見張りが印を外した後に動きのモジュールが遅れて動いても、章が画面に入っている間は留め直さない（track の高さが替わらず、ずれない）。章が画面の下へ出たら留め直す", async ({ page }, testInfo) => {
      mobileOnly(testInfo.project.name);
      // LoopOrbit の script だけを止め、見張りが外した後に、問い合わせを足した URL でもう一度読ませる（遅れて動いた形の再現）
      let src = "";
      await page.route(
        (url) => url.href.includes("LoopOrbit.astro") && !url.href.includes("late=1"),
        (route) => {
          src = route.request().url();
          return route.abort();
        },
      );
      await open(page, "/");
      await page.waitForFunction(() => document.documentElement.hasAttribute("data-loop-orbit-gave-up"));
      expect(src, "LoopOrbit の script を止めた").not.toBe("");
      await page.locator("#loop [data-loop-orbit]").evaluate((el) => scrollTo({ top: el.getBoundingClientRect().top + scrollY - 100, behavior: "instant" }));
      const height = await page.evaluate(() => document.querySelector<HTMLElement>("[data-loop-orbit-track]")!.offsetHeight);
      const before = await page.evaluate(() => (window as unknown as { __orbitCls: number }).__orbitCls);
      await page.addScriptTag({ url: src.includes("?") ? src.replace("?", "?late=1&") : `${src}?late=1`, type: "module" });
      const root = page.locator("#loop [data-loop-orbit]");
      await expect(root).toHaveAttribute("data-loop-orbit-ready", "");
      // モジュールが判断したこと（留め直しを待つ印）を待つ（時間の余裕に頼らない）
      await expect(root).toHaveAttribute("data-loop-orbit-held", "");
      expect((await orbitState(page)).mode, "章が見えている間は留め直さない").toBe("static");
      expect(await page.evaluate(() => document.documentElement.hasAttribute("data-loop-orbit-motion"))).toBe(false);
      expect((await orbitGeometry(page)).position).toBe("static");
      expect(await page.evaluate(() => document.querySelector<HTMLElement>("[data-loop-orbit-track]")!.offsetHeight)).toBe(height);
      expect(await orbitShift(page), "この章の中はずれない").toBe(before);
      await expect(page.locator("#loop [data-loop-orbit] ol > li").first()).toBeVisible();
      // 章が画面の下へ出る（ページの先頭へ戻る）と留め直す
      await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
      await expect.poll(async () => (await orbitState(page)).mode).toBe("tip");
      await expect(root).not.toHaveAttribute("data-loop-orbit-held", "");
      expect(await page.evaluate(() => document.documentElement.hasAttribute("data-loop-orbit-gave-up"))).toBe(false);
      await scrollToOrbit(page, 0.5);
      await settleTip(page);
      expectTipPlaced(await tipState(page));
    });

    test("入力: 文字の間隔を広げ（1.4.12）、輪が最小の大きさ（160px）より小さくなる画面では留めず、最初の HTML の形（一覧が見える）にする。中身は欠けない", async ({ page }, testInfo) => {
      mobileOnly(testInfo.project.name);
      await page.setViewportSize({ width: 280, height: 576 });
      await page.addInitScript(() =>
        document.addEventListener("DOMContentLoaded", () => {
          const style = document.createElement("style");
          style.textContent = "*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important} p{margin-bottom:2em!important}";
          document.head.append(style);
        }),
      );
      await open(page, "/");
      await page.locator("#loop [data-loop-orbit]").scrollIntoViewIfNeeded();
      await expect.poll(async () => (await orbitState(page)).mode).toBe("static");
      await expect(page.locator("#loop [data-loop-orbit]")).toHaveAttribute("data-tip-cramped", "");
      expect((await orbitGeometry(page)).position).toBe("static");
      expect((await tipState(page)).visible).toBe(false);
      const items = page.locator("#loop [data-loop-orbit] ol > li");
      for (let i = 0; i < STEPS.length; i++) await expect(items.nth(i)).toBeVisible();
    });

    test("入力: 留めた途中で画面の向きを変える（390×844 → 844×390 → 390×844）。横では最初の形、縦に戻すと吹き出しは 1 つで、今の段の名前の近くに戻る", async ({ page }, testInfo) => {
      mobileOnly(testInfo.project.name);
      await open(page, "/");
      await scrollToOrbit(page, 0.5);
      await settleTip(page);
      expect((await tipState(page)).step).toBe(2);
      await page.setViewportSize({ width: 844, height: 390 });
      await expect.poll(async () => (await orbitState(page)).mode).toBe("static");
      let t = await tipState(page);
      expect(t.visible).toBe(false);
      expect((await orbitGeometry(page)).position).toBe("static");
      await expect(page.locator("#loop [data-loop-orbit] ol > li").first()).toBeVisible();
      expect(t.scrollWidth).toBeLessThanOrEqual(t.vw);
      await page.setViewportSize({ width: 390, height: 844 });
      await expect.poll(async () => (await orbitState(page)).mode).toBe("tip");
      await scrollToOrbit(page, 0.5);
      await settleTip(page);
      t = await tipState(page);
      await expect(page.locator("#loop [data-loop-orbit-tip]")).toHaveCount(1);
      expect(t.step).toBe(2);
      expect([t.title, t.body]).toEqual([STEPS[2].title, STEPS[2].body]);
      expectTipPlaced(t);
    });

    test("入力: 横向きのスマホ（844×390。高さ 36rem 未満）では留めず、最初の形（輪は描き終え、名前はすべて灯り、一覧が見える。吹き出しは出ない）のまま", async ({ page }, testInfo) => {
      mobileOnly(testInfo.project.name);
      await page.setViewportSize({ width: 844, height: 390 });
      await open(page, "/");
      await page.locator("#loop [data-loop-orbit]").scrollIntoViewIfNeeded();
      const s = await orbitState(page);
      expect(s.mode).toBe("static");
      expect(s.lit).toEqual([true, true, true, true, true]);
      expect((await orbitGeometry(page)).position).toBe("static");
      expect((await tipState(page)).visible).toBe(false);
      await expect(page.locator("#loop [data-loop-orbit] ol > li").first()).toBeVisible();
    });
  });
});
