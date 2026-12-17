// A（vivid）のページの動きの検査（計画書 2026-10-19-aceternity-motion の Task 3〜6 が足し、2026-12-18 の Task 9B で React Bits の部品〈TiltedCard・BorderGlow・LogoLoop・DepthText〉と自作の地球儀に合わせて書き直した）。
// 2026-12-16: <html data-motion-zone> の値は story になった（A・B をまとめた。motion の lib/zone.ts）。この spec は区分の値を見ず、A のルートの部品を見る。
// 2026-10-29: Task 3 のヒーローの背景（HeroBackdrop）とロゴの動き（MotionSymbol）は、ヒーロー第 2 版（アトリエ）でどのページでも使わなくなり、部品ごと消した（検査も消した）。
// 部品の約束（共通）:
//   - 指（タッチ）は押している間だけ応える（Tilt3d・GlowGrid・Pin3d・マーキーの停止。motion/lib/touch-press.ts の data-touch-press）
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
} from "../support/motion";
import {
  MOTION_PAUSE,
  MOTION_PAUSE_TARGETS,
} from "../../src/modules/site-content/a11y";
import { notFound } from "../../src/modules/site-content/system";
import { TOP } from "../../src/modules/site-content/top";
import { open } from "./axe";
import { AXE_TAGS, NOT_FOUND_ROUTE } from "./routes";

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

  // Task 4: Feature Sections（光の縁。GlowGrid）と 3D Card Effect（傾き。Tilt3d）。
  // 部品の約束:
  //   - GlowGrid の子の [data-glow-card] は、hover（細かいポインター・reduced-motion でない・script が来ている）のとき ::before の opacity が 1、
  //     --glow-x／--glow-y にポインターの位置（%）が入る。キーボード（focus-visible）では縁の全体が静かに光る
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
      test("トップに GlowGrid（BorderGlow）が 4 つ（5 方法 3＋2・選ばれる理由 6・体験 3）で、子はすべて [data-glow-card]。サービス詳細に 1 つ", async ({
        page,
      }) => {
        await open(page, "/");
        const counts = await page
          .locator("[data-glow-grid]")
          .evaluateAll((grids) =>
            grids.map((g) => ({
              children: g.children.length,
              cards: g.querySelectorAll(":scope > [data-glow-card]").length,
              rb: g.getAttribute("data-rb"),
            })),
          );
        expect(counts).toEqual([
          { children: 3, cards: 3, rb: "border-glow" },
          { children: 2, cards: 2, rb: "border-glow" },
          { children: 6, cards: 6, rb: "border-glow" },
          { children: 3, cards: 3, rb: "border-glow" },
        ]);
        await open(page, "/services/development/");
        const detail = await page
          .locator("[data-glow-grid]")
          .evaluateAll((grids) =>
            grids.map((g) => [
              g.children.length,
              g.querySelectorAll(":scope > [data-glow-card]").length,
            ]),
          );
        expect(detail).toHaveLength(1);
        expect(detail[0][0]).toBe(detail[0][1]);
      });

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
          // 2×2 のとき（Desktop）、同じ行の高さと下の位置がそろう
          if (rows[0].top === rows[1].top) {
            expect(rows[0].height).toBe(rows[1].height);
            expect(rows[0].linkTop).toBe(rows[1].linkTop);
          }
        });
      }

      test("BorderGlow: 縁に近づくほど光の縁が出る（中央では出ない）。角度はポインターの向き（左端なら 270 度前後）で、縁は円錐の mask で抜かれる。離すと消える", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, "/");
        const card = page.locator("[data-glow-card]").first();
        await card.scrollIntoViewIfNeeded();
        await expect(page.locator("[data-glow-grid]").first()).toHaveAttribute("data-glow-ready", "");
        const ring = () =>
          card.evaluate((el) => Number(getComputedStyle(el, "::before").opacity));
        const outer = () =>
          card.evaluate((el) => Number(getComputedStyle(el, "::after").opacity));
        expect(await ring(), "hover の前").toBe(0);
        // 中央: 縁から遠いので光らない
        await moveInto(page, card, 0.5, 0.5);
        await page.waitForTimeout(400);
        expect(await ring(), "中央").toBe(0);
        // 左の縁: 強く光る
        await moveInto(page, card, 0.03, 0.5);
        await expect.poll(ring).toBeGreaterThan(0.6);
        await expect.poll(outer).toBeGreaterThan(0.3);
        const vars = await card.evaluate((el) => ({
          angle: (el as HTMLElement).style.getPropertyValue("--bg-angle"),
          edge: (el as HTMLElement).style.getPropertyValue("--bg-edge"),
        }));
        expect(Number.parseFloat(vars.angle)).toBeGreaterThan(260);
        expect(Number.parseFloat(vars.angle)).toBeLessThan(280);
        expect(vars.angle.endsWith("deg")).toBe(true);
        expect(Number.parseFloat(vars.edge)).toBeGreaterThan(0.85);
        // 縁は円錐の mask（BorderGlow の cone）で抜かれ、色はパレットの変数から作った面（radial-gradient の重ね）
        const style = await card.evaluate((el) => {
          const s = getComputedStyle(el, "::before");
          return { mask: s.maskImage || s.webkitMaskImage, bg: s.backgroundImage };
        });
        expect(style.mask).toContain("conic-gradient");
        expect(style.bg).toContain("radial-gradient");
        // 離すと消える
        await page.mouse.move(2, 2);
        await expect.poll(ring).toBe(0);
        await expect.poll(outer).toBe(0);
      });

      test("hover しても、カードの中身の文字・リンクの当たり判定は変わらない（::before／::after は pointer-events なし）", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, "/");
        const card = page.locator("[data-glow-card]").first();
        await moveInto(page, card, 0.05, 0.5);
        const pe = await card.evaluate((el) => [
          getComputedStyle(el, "::before").pointerEvents,
          getComputedStyle(el, "::after").pointerEvents,
        ]);
        expect(pe).toEqual(["none", "none"]);
      });

      test("キーボード: 光の縁の全体が静かに（動かさず。円錐で抜かず）光る（カードの中の操作できる要素に focus-visible が当たったとき）", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, "/");
        // 5 方法のカードには操作できる要素が無い（Tab でフォーカスが来ない）。規則を確かめるため、ボタンを差し込む
        await page.keyboard.press("Tab");
        await page.evaluate(() => {
          const card = document.querySelector("[data-glow-card]")!;
          const button = document.createElement("button");
          button.id = "e2e-glow-probe";
          button.textContent = "probe";
          card.append(button);
        });
        await page.locator("#e2e-glow-probe").focus();
        const card = page.locator("[data-glow-card]").first();
        await expect
          .poll(() =>
            card.evaluate((el) => getComputedStyle(el, "::before").opacity),
          )
          .toBe("1");
        const mask = await card.evaluate((el) => {
          const s = getComputedStyle(el, "::before");
          return s.maskImage || s.webkitMaskImage;
        });
        expect(mask, "全体の縁（円錐で抜かない）").not.toContain("conic-gradient");
        // 動かない（縁の角度を回す animation を持たない）
        expect(await card.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.effect?.getComputedTiming().iterations === Infinity).length)).toBe(0);
      });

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

        const glow = page.locator("[data-glow-card]").first();
        await moveInto(page, glow, 0.03, 0.5);
        await page.waitForTimeout(400);
        expect(
          await glow.evaluate((el) => getComputedStyle(el, "::before").opacity),
          "光の縁",
        ).toBe("0");
        expect(
          await glow.evaluate((el) =>
            (el as HTMLElement).style.getPropertyValue("--bg-angle"),
          ),
          "script は角度を書かない",
        ).toBe("");

        // キーボードのフォーカスでも浮かない
        await page.mouse.move(2, 2);
        await tabInto(page, "[data-tilt3d]");
        await page.waitForTimeout(300);
        expect(await tiltTransform(page, 0)).toBe("none");
      });

      test("入力: Mobile（hover も細かいポインターも無い）では、指で押している間だけ傾いて浮き、縁が光る。離すと戻り、rAF は回り続けない（2026-10-20 から。§8.4）", async ({
        page,
      }, testInfo) => {
        test.skip(testInfo.project.name !== "mobile", "Mobile の project だけ");
        await open(page, "/");
        const card = page.locator("[data-tilt3d]").first();
        await card.scrollIntoViewIfNeeded();
        await expect(card).toHaveAttribute("data-rb-ready", "");
        expect(await tiltTransform(page, 0), "押す前").toBe("none");
        // 右上を押す → 押した側が沈む
        const releaseCard = await touchPress(card, 0.9, 0.1);
        await expect(card).toHaveAttribute("data-active", "");
        await expect.poll(() => tiltTransform(page, 0)).not.toBe("none");
        expect(await card.evaluate((el) => getComputedStyle(el).perspective)).toBe("1000px");
        await releaseCard();
        await expect.poll(() => tiltTransform(page, 0), { timeout: 5_000 }).toBe("none");
        await expect(card).not.toHaveAttribute("data-active");

        const glow = page.locator("[data-glow-card]").first();
        const releaseGlow = await touchPress(glow, 0.03, 0.5);
        await expect.poll(() => glow.evaluate((el) => Number(getComputedStyle(el, "::before").opacity))).toBeGreaterThan(0.6);
        await releaseGlow();
        await expect.poll(() => glow.evaluate((el) => getComputedStyle(el, "::before").opacity)).toBe("0");
        // 押していない間は何も回らない（落ち着くまで待ってから数える）
        await expect.poll(() => rafDuring(page, 500), { timeout: 5_000 }).toBe(0);
        // カードの文字とリンクはそのまま読める
        await expect(card.locator("a[href]").first()).toBeVisible();
      });

      test("入力: Mobile で押したまま指を動かしてスクロールが始まる（pointercancel）と、待たずに元へ戻る", async ({
        page,
      }, testInfo) => {
        test.skip(testInfo.project.name !== "mobile", "Mobile の project だけ");
        await open(page, "/");
        const card = page.locator("[data-tilt3d]").first();
        await card.scrollIntoViewIfNeeded();
        await expect(card).toHaveAttribute("data-rb-ready", "");
        await touchPress(card, 0.9, 0.1);
        await expect(card).toHaveAttribute("data-active", "");
        await card.dispatchEvent("pointercancel", { pointerType: "touch", isPrimary: true, bubbles: true });
        await expect.poll(() => tiltTransform(page, 0), { timeout: 2_000 }).toBe("none");
        await expect(card).not.toHaveAttribute("data-active");
      });

      test("入力: JS が無くても、カードの文字・リンクがすべて見え、光も傾きも出ない（hover の光と傾きは script が来てから）", async ({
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
            .locator("[data-tilt3d] , [data-glow-grid]")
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
          await expect(page.locator("[data-glow-ready]")).toHaveCount(0);
          await expect(page.locator("[data-tilt3d][data-rb-ready]")).toHaveCount(0);
          // 部品があること（無いまま通らない）。サービス詳細にはカードの傾きが無く、光の縁だけ
          const tilts = route === "/services/development/" ? 0 : 4;
          await expect(page.locator("[data-tilt3d]")).toHaveCount(tilts);
          const glows = await page.locator("[data-glow-card]").count();
          expect(
            route === "/services/" ? glows === 0 : glows > 0,
            `${route} の光の縁のカード ${glows}`,
          ).toBe(true);
          if (tilts > 0) {
            const card = page.locator("[data-tilt3d]").first();
            await moveInto(page, card, 0.9, 0.1);
            await page.waitForTimeout(400);
            expect(await tiltTransform(page, 0), `${route} 傾き`).toBe("none");
          }
          const glow = page.locator("[data-glow-card]").first();
          if (await glow.count()) {
            await moveInto(page, glow, 0.03, 0.5);
            await page.waitForTimeout(400);
            expect(
              await glow.evaluate(
                (el) => getComputedStyle(el, "::before").opacity,
              ),
              `${route} 光`,
            ).toBe("0");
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

      test("トップの ToolMarquee: 読み込みと、流れを画面に入れて水和し、一覧の箱から帯の面へ入れ替わるまでの間に、レイアウトがずれない（入力の直後でないずれの合計が 0.01 未満）", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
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

      test("Pin3d: 導入事例の 3 枚と無料 DL に付き、静止時は見えない。hover でピン（brand.sky）が立ち、カードが奥へ倒れる。離すと戻る", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, "/");
        await expect(page.locator("[data-pin3d]")).toHaveCount(4);
        // 中のカードは TiltedCard（React Bits）。ポインターで傾くのは中の面で、ピンと倒れは自作の層
        await expect(page.locator('[data-pin3d] [data-rb="tilted-card"]')).toHaveCount(4);
        await expect(page.locator("[data-pin3d] [data-pin3d-pin]")).toHaveCount(4);
        const pin = page.locator("[data-pin3d-pin]");
        // ピンは装飾（aria-hidden）で、操作を受けない
        for (let i = 0; i < 4; i++) {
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

        for (const n of [0, 3]) {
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

      test("Pin3d: キーボード。無料 DL のボタンに Tab で届くとピンが立つ。カードに操作できる要素が入った導入事例でも同じ（5 秒以内に戻らない）", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, "/");
        // 導入事例のカード（ダミー）には操作できる要素が無いので、規則を確かめるためにボタンを差し込む（Task 4 と同じ方法）
        await page.locator("[data-pin3d]").first().evaluate((el) => {
          const b = document.createElement("button");
          b.textContent = "差し込み";
          el.querySelector("article")!.append(b);
        });
        await tabInto(page, "[data-pin3d]");
        expect(
          await page.evaluate(() => !!document.activeElement?.matches(":focus-visible")),
        ).toBe(true);
        const first = page.locator("[data-pin3d]").first();
        await expect.poll(() => pinOpacity(first.locator("[data-pin3d-pin]"))).toBe(1);
        // 倒れる
        await expect
          .poll(async () => {
            const m = matrix3d(
              await first.locator("[data-pin3d-body]").evaluate((el) => getComputedStyle(el).transform),
            );
            return m ? m[6] : 0;
          })
          .toBeGreaterThan(0.05);
        // 実際の 1-9（無料 DL）の CTA にも Tab で届き、ピンが立つ
        await tabInto(page, "#source-dl");
        const dl = page.locator("[data-pin3d]:has(#source-dl)");
        await expect.poll(() => pinOpacity(dl.locator("[data-pin3d-pin]"))).toBe(1);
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

      test("StatRow: 導入事例の数値カード 3 枚。値は「—」のまま（数え上げない）で、値の下に罫がある", async ({
        page,
      }) => {
        await open(page, "/");
        await expect(page.locator("[data-stat-row]")).toHaveCount(1);
        const cards = page.locator("[data-stat-row] > *");
        await expect(cards).toHaveCount(3);
        const values = page.locator("[data-stat-row] [data-stat-value]");
        await expect(values).toHaveCount(3);
        for (let i = 0; i < 3; i++) {
          await expect(values.nth(i)).toHaveText("—");
          // 罫（::after）の高さ。静止の状態でも場所を取っている（引かれるときに高さが動かない）
          expect(
            await values.nth(i).evaluate((el) => getComputedStyle(el, "::after").height),
          ).toBe("2px");
        }
      });

      test("StatRow: 画面に入ると順に現れる（scroll-driven animation。transform だけで opacity は触らない）。罫が引かれて 1 になる", async ({
        page,
      }, testInfo) => {
        desktopOnly(testInfo.project.name);
        await open(page, "/");
        const supported = await page.evaluate(() =>
          CSS.supports("animation-timeline: view()"),
        );
        test.skip(!supported, "scroll-driven animation に対応していないブラウザは静止");
        const cards = page.locator("[data-stat-row] > *");
        const timeline = await cards.evaluateAll((els) =>
          els.map((el) => {
            const s = getComputedStyle(el);
            return {
              timeline: s.animationTimeline,
              start: s.animationRangeStart,
              opacity: s.opacity,
            };
          }),
        );
        for (const t of timeline) {
          expect(t.timeline).toContain("view");
          expect(t.opacity, "opacity は触らない").toBe("1");
        }
        // 順に現れる: 範囲の始まりが後ろのカードほど遅い
        // "entry"（＝ entry 0%）のように数が無いときは 0
        const starts = timeline.map(
          (t) => Number.parseFloat(t.start.replace(/[^\d.]/g, "")) || 0,
        );
        expect(starts[0]).toBeLessThan(starts[1]);
        expect(starts[1]).toBeLessThan(starts[2]);
        // まだ入っていない（画面の下）: 下げられ、罫は引かれていない
        await page.evaluate(() => window.scrollTo(0, 0));
        expect(await translateY(cards.first()), "入る前").toBeGreaterThan(5);
        expect(await afterScaleX(page.locator("[data-stat-value]").first()), "入る前の罫").toBeLessThan(0.5);
        // 画面の中ほどまで運ぶと、位置が戻り、罫が引かれる
        await cards.nth(1).evaluate((el) => el.scrollIntoView({ block: "center" }));
        await expect.poll(() => translateY(cards.first())).toBeCloseTo(0, 0);
        await expect
          .poll(() => afterScaleX(page.locator("[data-stat-value]").first()))
          .toBeCloseTo(1, 1);
        await expect(page.locator("[data-stat-value]").first()).toHaveText("—");
      });

      test("axe の違反が 0（静止・流れている間・ポインターを載せた Pin・フォーカスした Pin・StatRow が入った後）", async ({
        page,
      }, testInfo) => {
        await open(page, "/");
        const run = async (label: string) => {
          const result = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
          expect(result.violations.map((v) => v.id), label).toEqual([]);
        };
        await run("静止");
        if (testInfo.project.name === "desktop") {
          await marqueeReady(page);
          await run("流れている間");
          await moveInto(page, page.locator("[data-pin3d]").nth(3), 0.5, 0.6);
          await page.waitForTimeout(500);
          await run("Pin hover");
          await page.mouse.move(2, 2);
          await tabInto(page, "#source-dl");
          await page.waitForTimeout(500);
          await run("Pin focus");
        }
        await page.locator("[data-stat-row]").evaluate((el) => el.scrollIntoView({ block: "center" }));
        await page.waitForTimeout(500);
        await run("StatRow");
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
        expect(await rafDuring(page, 1_000), "rAF").toBe(0);
        // 傾けない: 折り返しの並び（複数の行。flex-wrap）
        expect(
          await page.locator(MARQUEE_LIST).evaluate((el) => getComputedStyle(el).flexWrap),
        ).toBe("wrap");

        // Pin3d: 倒れない。ピンは静止のまま出る（hover・フォーカス）
        const card = page.locator("[data-pin3d]").nth(3);
        await moveInto(page, card, 0.5, 0.6);
        await page.waitForTimeout(400);
        await expect.poll(() => pinOpacity(card.locator("[data-pin3d-pin]"))).toBe(1);
        expect(
          await card.locator("[data-pin3d-body]").evaluate((el) => getComputedStyle(el).transform),
        ).toBe("none");
        // StatRow: animation が無く、位置はそのまま、罫は引かれている
        const stat = page.locator("[data-stat-row] > *").first();
        expect(await stat.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
        expect(await translateY(stat)).toBe(0);
        expect(await afterScaleX(page.locator("[data-stat-value]").first())).toBe(1);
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
        // 数値カードは読める
        await expect(page.locator("[data-stat-value]").first()).toHaveText("—");
      });

      test("入力: JS が無くても、ツールは折り返しの並びで 1 回ずつ全部見え、流れる面は描かれない。Pin は hover で立つ（CSS だけ）。数値カードも読める", async ({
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
        // 数値カードの値と罫
        await expect(page.locator("[data-stat-value]")).toHaveCount(3);
        await expect(page.locator("[data-stat-value]").first()).toBeVisible();
        // hover で Pin が立つ（JS に頼らない）
        const card = page.locator("[data-pin3d]").nth(3);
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
        await page.waitForTimeout(600);
        expect(await rafDuring(page, 1_500), "画面の外にある間の rAF").toBe(0);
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

/** "rgb(r, g, b)" の相対輝度 */
function luminance(rgb: string) {
  const [r, g, b] = /\d+(\.\d+)?/g[Symbol.match](rgb)!.slice(0, 3).map(Number).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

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
        expect(await rafDuring(page, 1_000)).toBe(0);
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
        expect(await rafDuring(page, 1_000)).toBe(0);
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
