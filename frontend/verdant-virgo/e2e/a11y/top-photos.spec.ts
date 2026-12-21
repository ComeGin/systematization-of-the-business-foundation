// トップの写真（2026-12-19 の Task 10B。写真の設計書 docs/superpowers/specs/2026-12-18-site-photos-design.md の 7 節・10.1 節）。
// 7 つの章の頭（ChapterHead の photo の口）に BleedPhoto（[data-bleed-photo]）。写真は片側の画面の端まで出て、文の側の端をぼかして地に溶かす。
// 位置を測る検査は、動きを減らす設定で行う（章の頭の pin と、写真の枠が広がる動き〈scroll-driven animation〉を止めて、置いた位置そのものを測る）。
// 2026-12-19（修正 1。レビューの Minor 12）: pages.spec.ts から分けた。色の比は ../support/contrast、alt は ../support/photos（photos.ts の構文木から読む）。
import type { Page } from "@playwright/test";
import { contrast } from "../support/contrast";
import { expect, test } from "../support/fixtures";
import { photoAlt } from "../support/photos";
import { open } from "./axe";

const TOP_PHOTOS: readonly {
  chapter: string;
  photo: string;
  side: "left" | "right";
}[] = [
  { chapter: "problems", photo: "topProblems", side: "right" },
  { chapter: "philosophy", photo: "topPhilosophy", side: "left" },
  { chapter: "promises", photo: "topPromises", side: "right" },
  { chapter: "reasons", photo: "topReasons", side: "left" },
  { chapter: "loop", photo: "topScheme", side: "right" },
  { chapter: "services", photo: "topServices", side: "left" },
  { chapter: "consult", photo: "topConsult", side: "right" },
];

type Box = { left: number; right: number; top: number; bottom: number };

/**
 * 計算済みの mask-image（Chromium は "linear-gradient(to right, rgba(0, 0, 0, 0), rgb(0, 0, 0) 40%), linear-gradient(…)" の形）から、
 * 1 つ目のグラデーションの向きと、透明から不透明に変わり終わる位置（幅に対する割合）を読む。CSS 変数ではなく、実際に当たっているマスクを見る（レビューの Minor 5）
 */
function readMask(mask: string): {
  gradients: number;
  direction: string | undefined;
  fade: number | undefined;
} {
  const gradients = [
    ...mask.matchAll(/linear-gradient\(((?:[^()]|\([^()]*\))*)\)/g),
  ].map((m) => m[1]!);
  const first = gradients[0] ?? "";
  const direction = /^to (left|right|top|bottom)\b/.exec(first)?.[1];
  const percent = /(\d+(?:\.\d+)?)%/.exec(first)?.[1];
  return {
    gradients: gradients.length,
    direction,
    fade: percent === undefined ? undefined : Number(percent) / 100,
  };
}

/** 章ごとに、写真の枠・計算済みの mask-image・章の頭の文字の要素（章の名前・h2・つなぎの文・導入文）の矩形と色を測る */
const measurePhotos = (page: Page) =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        "section[data-chapter] [data-bleed-photo]",
      ),
    ].map((frame) => {
      const chapter = frame.closest<HTMLElement>("section[data-chapter]")!;
      const head = chapter.querySelector<HTMLElement>(".ed-head")!;
      const r = frame.getBoundingClientRect();
      const style = getComputedStyle(frame);
      const texts = [
        ...head.querySelectorAll<HTMLElement>(
          ".ed-head__label, .ed-head__count, h2, .chapter-bridge, [data-lead]",
        ),
      ]
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => {
          const t = el.getBoundingClientRect();
          return {
            text: (el.textContent ?? "").trim().slice(0, 12),
            left: t.left,
            right: t.right,
            top: t.top,
            bottom: t.bottom,
            color: getComputedStyle(el).color,
          };
        });
      return {
        chapter: chapter.id,
        side: frame.getAttribute("data-side"),
        frame: {
          left: r.left,
          right: r.right,
          top: r.top,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        },
        mask: style.maskImage || style.getPropertyValue("-webkit-mask-image"),
        clipPath: style.clipPath,
        surface: getComputedStyle(chapter.querySelector(".chapter-head")!)
          .backgroundColor,
        texts,
      };
    }),
  );

const overlaps = (a: Box, b: Box) =>
  a.left < b.right - 0.5 &&
  b.left < a.right - 0.5 &&
  a.top < b.bottom - 0.5 &&
  b.top < a.bottom - 0.5;

/** Desktop の写真の、ぼかしの範囲（文の側）と不透明な部分。幅はマスクの値から出す */
function splitFade(
  p: Awaited<ReturnType<typeof measurePhotos>>[number],
  fade: number,
) {
  const { left, right, top, bottom, width } = p.frame;
  const edge = p.side === "right" ? left + width * fade : right - width * fade;
  return p.side === "right"
    ? {
        fade: { left, right: edge, top, bottom },
        opaque: { left: edge, right, top, bottom },
      }
    : {
        fade: { left: edge, right, top, bottom },
        opaque: { left, right: edge, top, bottom },
      };
}

test.describe("トップの写真", () => {
  test.describe("正常系", () => {
    test("7 つの章の頭に [data-bleed-photo] の img があり、alt は PHOTOS と同じ・loading は lazy・width と height の属性を持つ", async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== "desktop",
        "HTML の検査は 1 つの project で確かめる",
      );
      await page.setViewportSize({ width: 1366, height: 768 });
      await open(page, "/");
      for (const { chapter, photo, side } of TOP_PHOTOS) {
        const frame = page.locator(`#${chapter} .ed-head [data-bleed-photo]`);
        await expect(frame, chapter).toHaveCount(1);
        await expect(frame, chapter).toHaveAttribute("data-side", side);
        const img = frame.locator("img");
        await expect(img, chapter).toHaveCount(1);
        await expect(img, chapter).toHaveAttribute("alt", photoAlt(photo));
        await expect(img, chapter).toHaveAttribute("loading", "lazy");
        await expect(img, chapter).toHaveAttribute("width", /^\d+$/);
        await expect(img, chapter).toHaveAttribute("height", /^\d+$/);
        // AVIF と WebP の srcset（設計書 7 節）
        await expect(
          frame.locator('source[type="image/avif"]'),
          chapter,
        ).toHaveCount(1);
      }
      // 05 の Split の右の無地の面は外した（写真は章の頭へ）。トップに無地の面は残らない
      await expect(page.locator("main [data-photo-slot]")).toHaveCount(0);
    });

    test("Desktop: 写真は片側の画面の端まで出る（right は右端が画面の右端、left は左端が 0。±1px）。当たっているマスクは文の側が透明で幅の 35〜45%。文字は写真の不透明な部分に重ならない", async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "Desktop の組み");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 1366, height: 768 });
      await open(page, "/");
      const vw = await page.evaluate(
        () => document.documentElement.clientWidth,
      );
      const photos = await measurePhotos(page);
      expect(photos.map((p) => p.chapter)).toEqual(
        TOP_PHOTOS.map((p) => p.chapter),
      );
      for (const p of photos) {
        if (p.side === "right")
          expect(Math.abs(p.frame.right - vw), p.chapter).toBeLessThanOrEqual(
            1,
          );
        else expect(Math.abs(p.frame.left), p.chapter).toBeLessThanOrEqual(1);
        // 実際の mask-image: 横のぼかし＋上下のぼかしの 2 つ。横は写真の側へ向かって不透明になる（right の写真は "to right"＝左〈文の側〉が透明）
        const mask = readMask(p.mask);
        expect(mask.gradients, `${p.chapter} ${p.mask}`).toBe(2);
        expect(mask.direction, `${p.chapter} ${p.mask}`).toBe(p.side);
        expect(mask.fade, `${p.chapter} ${p.mask}`).toBeGreaterThanOrEqual(
          0.35,
        );
        expect(mask.fade, `${p.chapter} ${p.mask}`).toBeLessThanOrEqual(0.45);
        const { opaque } = splitFade(p, mask.fade!);
        const hits = p.texts
          .filter((t) => overlaps(t, opaque))
          .map((t) => t.text);
        expect(hits, p.chapter).toEqual([]);
      }
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });

    test("Desktop: 章の頭の文字はぼかしの範囲にも重ならない（0 件を確かめる）。文字の色と、ぼかしが溶けていく章の地の色のコントラスト比は 4.5:1 以上", async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "Desktop の組み");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 1366, height: 768 });
      await open(page, "/");
      // 2026-12-19（修正 1。レビューの Minor 1）: 今の組み（文 7/12・写真 5/12）では、文字はぼかしに重ならない。重なりが 0 件であることを明示して確かめる
      // （組みが変わって重なりが出たら、ここで落ちる。そのときは重なる所の写真の色まで測る検査に替える）。
      // 文字のすぐ隣でぼかしは章の地の色へ透けていくので、文字の色と地の色の比を、章の頭の文字すべてで確かめる（空振りしないよう、文字の数も確かめる）
      const photos = await measurePhotos(page);
      expect(photos).toHaveLength(TOP_PHOTOS.length);
      for (const p of photos) {
        const { fade } = splitFade(p, readMask(p.mask).fade!);
        expect(
          p.texts.filter((t) => overlaps(t, fade)).map((t) => t.text),
          `${p.chapter}: ぼかしに重なる文字`,
        ).toEqual([]);
        expect(
          p.texts.length,
          `${p.chapter}: 章の頭の文字`,
        ).toBeGreaterThanOrEqual(2);
        for (const t of p.texts)
          expect(
            contrast(t.color, p.surface),
            `${p.chapter} ${t.text}`,
          ).toBeGreaterThanOrEqual(4.5);
      }
    });

    test("Mobile: 写真は幅いっぱい（左端 0・右端は画面の右端 ±1px）・高さは画面の 40% 以下・文字と重ならない", async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "Mobile の組み");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page, "/");
      const viewport = page.viewportSize()!;
      const vw = await page.evaluate(
        () => document.documentElement.clientWidth,
      );
      const photos = await measurePhotos(page);
      expect(photos).toHaveLength(TOP_PHOTOS.length);
      for (const p of photos) {
        expect(Math.abs(p.frame.left), p.chapter).toBeLessThanOrEqual(1);
        expect(Math.abs(p.frame.right - vw), p.chapter).toBeLessThanOrEqual(1);
        expect(p.frame.height, p.chapter).toBeLessThanOrEqual(
          viewport.height * 0.4 + 0.5,
        );
        expect(
          p.texts.filter((t) => overlaps(t, p.frame)).map((t) => t.text),
          p.chapter,
        ).toEqual([]);
      }
    });

    test("Mobile（動きのある設定）: 枠は切られない（clip-path が none）。画面に入り始めでも、真ん中まで送った後でも、帯は幅いっぱいのまま", async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "Mobile の組み");
      await open(page, "/");
      const vw = await page.evaluate(
        () => document.documentElement.clientWidth,
      );
      for (const { chapter } of TOP_PHOTOS) {
        const frame = page.locator(`#${chapter} [data-bleed-photo]`);
        // 入り始め（枠の上端が画面の下から 1/5 の所）と、真ん中まで送った後
        for (const at of [0.8, 0.5]) {
          await frame.evaluate((el, ratio) => {
            const r = el.getBoundingClientRect();
            window.scrollBy(0, r.top - window.innerHeight * ratio);
          }, at);
          await page.evaluate(
            () =>
              new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(resolve)),
              ),
          );
          const state = await frame.evaluate((el) => {
            const r = el.getBoundingClientRect();
            return {
              clipPath: getComputedStyle(el).clipPath,
              animation: getComputedStyle(el).animationName,
              left: r.left,
              right: r.right,
            };
          });
          expect(state.clipPath, `${chapter} ${at}`).toBe("none");
          expect(state.animation, `${chapter} ${at}`).toBe("none");
          expect(Math.abs(state.left), `${chapter} ${at}`).toBeLessThanOrEqual(
            1,
          );
          expect(
            Math.abs(state.right - vw),
            `${chapter} ${at}`,
          ).toBeLessThanOrEqual(1);
        }
      }
    });

    test("動きを減らす設定では、スクロールの前後で写真の transform が変わらない", async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== "desktop",
        "動きの検査は 1 つの project で確かめる",
      );
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 1366, height: 768 });
      await open(page, "/");
      const transforms = () =>
        page
          .locator("[data-bleed-photo] img")
          .evaluateAll((imgs) =>
            imgs.map(
              (img) =>
                `${getComputedStyle(img).transform}|${getComputedStyle(img.closest("[data-bleed-photo]")!).clipPath}`,
            ),
          );
      await page
        .locator("#problems [data-bleed-photo]")
        .scrollIntoViewIfNeeded();
      const before = await transforms();
      await page.mouse.wheel(0, 600);
      await page.waitForTimeout(300);
      expect(await transforms()).toEqual(before);
    });

    test("動きのある設定では、写真はスクロールに合わせて横へ 3% 以内で動き、枠が広がる（CSS の scroll-driven animation。JS は使わない）", async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== "desktop",
        "動きの検査は 1 つの project で確かめる",
      );
      await page.setViewportSize({ width: 1366, height: 768 });
      await open(page, "/");
      const anim = await page
        .locator("#problems [data-bleed-photo]")
        .evaluate((frame) => {
          const img = frame.querySelector("img")!;
          return {
            timeline: getComputedStyle(img).animationTimeline,
            name: getComputedStyle(img).animationName,
            frame: getComputedStyle(frame).animationName,
          };
        });
      expect(anim.name).not.toBe("none");
      expect(anim.frame).not.toBe("none");
      expect(anim.timeline).toContain("view");
      // keyframes の横のずれは 3% 以内（CSSOM から読む）
      const shifts = await page.evaluate((name) => {
        const out: number[] = [];
        for (const sheet of [...document.styleSheets]) {
          let rules: CSSRuleList;
          try {
            rules = sheet.cssRules;
          } catch {
            continue;
          }
          const walk = (list: CSSRuleList) => {
            for (const rule of [...list]) {
              if (rule instanceof CSSKeyframesRule && rule.name === name) {
                for (const frame of [...rule.cssRules] as CSSKeyframeRule[]) {
                  // 縮めた CSS では translateX(-3%) が translate(-3%) になる（横の 1 つ目の値だけを読む）
                  const m = /translateX?\((-?[\d.]+)%/.exec(
                    frame.style.transform,
                  );
                  if (m) out.push(Math.abs(parseFloat(m[1]!)));
                }
              } else if ("cssRules" in rule)
                walk((rule as CSSGroupingRule).cssRules);
            }
          };
          walk(rules);
        }
        return out;
      }, anim.name);
      expect(shifts.length).toBeGreaterThan(0);
      expect(Math.max(...shifts)).toBeLessThanOrEqual(3);
    });

    test("CLS: 写真の読み込みの前後で、章の h2 の位置が変わらない", async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== "desktop",
        "1 つの project で確かめる",
      );
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 1366, height: 768 });
      // 写真の応答を止めておき、h2 の位置を測ってから流す。止めた数を数え、経路が画像の名前と合わずに空振りしていないことを確かめる（レビューの Minor 2）
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      const held = new Set<string>();
      await page.route(
        /\/_astro\/top[A-Z]\w*\.[\w-]+\.(avif|webp)$/,
        async (route) => {
          held.add(
            new URL(route.request().url()).pathname
              .split("/")
              .pop()!
              .split(".")[0]!,
          );
          await gate;
          await route.continue();
        },
      );
      await open(page, "/");
      const heads = () =>
        page
          .locator("section[data-chapter] h2")
          .evaluateAll((hs) =>
            hs.map((h) => Math.round(h.getBoundingClientRect().top + scrollY)),
          );
      const before = await heads();
      // lazy なので、写真を 1 枚ずつ画面に入れて読み込ませる（止めた経路に 7 枚とも当たる）
      for (const { chapter } of TOP_PHOTOS)
        await page
          .locator(`#${chapter} [data-bleed-photo]`)
          .scrollIntoViewIfNeeded();
      await expect
        .poll(() => held.size, {
          message: "止めた写真の数（経路に当たった写真）",
        })
        .toBe(TOP_PHOTOS.length);
      // 止めている間に、まだ h2 は動いていない
      expect(await heads()).toEqual(before);
      release();
      for (const { chapter } of TOP_PHOTOS) {
        const img = page.locator(`#${chapter} [data-bleed-photo] img`);
        await img.scrollIntoViewIfNeeded();
        await expect
          .poll(() =>
            img.evaluate(
              (el: HTMLImageElement) => el.complete && el.naturalWidth > 0,
            ),
          )
          .toBe(true);
      }
      expect(await heads()).toEqual(before);
    });

    test("スクロールバーが常に出る環境でも、写真は横にはみ出さず、画面の端（スクロールバーの手前）までちょうど届く", async ({
      playwright,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== "desktop",
        "ブラウザを自分で起こすので 1 つの project で確かめる",
      );
      // Playwright の Chromium は既定でスクロールバーを隠す（--hide-scrollbars）。その引数を外したブラウザを、このテストの中だけで起こす（最後の CTA の帯の検査と同じ形）
      const browser = await playwright.chromium.launch({
        ignoreDefaultArgs: ["--hide-scrollbars"],
      });
      try {
        for (const width of [1366, 1024]) {
          const context = await browser.newContext({
            baseURL: testInfo.project.use.baseURL,
            viewport: { width, height: 800 },
            reducedMotion: "reduce",
          });
          const page = await context.newPage();
          await page.goto("/", { waitUntil: "load" });
          const m = await page.evaluate(() => {
            const root = document.documentElement;
            return {
              inner: window.innerWidth,
              client: root.clientWidth,
              scroll: root.scrollWidth,
              photos: [
                ...document.querySelectorAll<HTMLElement>("[data-bleed-photo]"),
              ].map((el) => {
                const r = el.getBoundingClientRect();
                return {
                  side: el.getAttribute("data-side"),
                  left: r.left,
                  right: r.right,
                };
              }),
            };
          });
          expect(m.client, `${width}: スクロールバーの幅`).toBeLessThan(
            m.inner,
          );
          expect(m.scroll, `${width}: 横のはみ出し`).toBeLessThanOrEqual(
            m.client,
          );
          expect(m.photos).toHaveLength(TOP_PHOTOS.length);
          for (const p of m.photos) {
            if (p.side === "right")
              expect(p.right, `${width}: 右の写真の右端`).toBeCloseTo(
                m.client,
                0,
              );
            else expect(p.left, `${width}: 左の写真の左端`).toBeCloseTo(0, 0);
          }
          await context.close();
        }
      } finally {
        await browser.close();
      }
    });
  });
});

// サービス一覧・サービス詳細・料金の写真（2026-12-19 の Task 11。写真の設計書の 7 節・10.1 節。コーディネーターの判断 2）。
// 写真はそれぞれの章の頭（サービス一覧は 01、サービス詳細は「プラン」の章、料金は 01）。サービス詳細の 4 本は左右を交互に置く。
// 測り方はトップと同じ（measurePhotos・readMask・splitFade）。業務提携の 01 はギャラリー（MorphGallery）で、写真は 3 分野の 3 枚
const PAGE_PHOTOS: readonly {
  route: string;
  chapter: string;
  photo: string;
  side: "left" | "right";
}[] = [
  { route: "/services/", chapter: "services-cards", photo: "servicesIndex", side: "right" },
  { route: "/services/environment-setup/", chapter: "detail-plans", photo: "svcEnvSetup", side: "right" },
  { route: "/services/development/", chapter: "detail-plans", photo: "svcDevelopment", side: "left" },
  { route: "/services/consulting/", chapter: "detail-plans", photo: "svcConsulting", side: "right" },
  { route: "/services/partnership/", chapter: "detail-plans", photo: "svcPartnership", side: "left" },
  { route: "/pricing/", chapter: "pricing-cards", photo: "pricingDesk", side: "left" },
];
const GALLERY_PHOTOS = ["galleryWelfare", "galleryCare", "galleryEducation"];

test.describe("サービス・料金の写真", () => {
  test.describe("正常系", () => {
    test("章の頭に [data-bleed-photo] の img が 1 つ。alt は PHOTOS と同じ・loading は lazy・width と height の属性・AVIF の source を持つ。業務提携のギャラリーの 3 枚も alt は PHOTOS と同じ", async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "HTML の検査は 1 つの project で確かめる");
      await page.setViewportSize({ width: 1366, height: 768 });
      for (const { route, chapter, photo, side } of PAGE_PHOTOS) {
        await open(page, route);
        await expect(page.locator("main [data-bleed-photo]"), route).toHaveCount(1);
        const frame = page.locator(`#${chapter} .ed-head [data-bleed-photo]`);
        await expect(frame, route).toHaveCount(1);
        await expect(frame, route).toHaveAttribute("data-side", side);
        const img = frame.locator("img");
        await expect(img, route).toHaveAttribute("alt", photoAlt(photo));
        await expect(img, route).toHaveAttribute("loading", "lazy");
        await expect(img, route).toHaveAttribute("width", /^\d+$/);
        await expect(img, route).toHaveAttribute("height", /^\d+$/);
        await expect(frame.locator('source[type="image/avif"]'), route).toHaveCount(1);
        if (route === "/services/partnership/") {
          const alts = await page.locator("#detail-gallery img").evaluateAll((imgs) => imgs.map((el) => el.getAttribute("alt")));
          expect(alts).toEqual(GALLERY_PHOTOS.map(photoAlt));
        }
      }
    });

    test("Desktop: 写真は片側の画面の端まで出て、マスクは文の側が透明で幅の 35〜45%。章の頭の文字は写真の不透明な部分にもぼかしにも重ならず、文字と章の地の色の比は 4.5:1 以上", async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "Desktop の組み");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 1366, height: 768 });
      for (const { route, chapter } of PAGE_PHOTOS) {
        await open(page, route);
        const vw = await page.evaluate(() => document.documentElement.clientWidth);
        const photos = await measurePhotos(page);
        expect(photos.map((p) => p.chapter), route).toEqual([chapter]);
        const p = photos[0]!;
        if (p.side === "right") expect(Math.abs(p.frame.right - vw), route).toBeLessThanOrEqual(1);
        else expect(Math.abs(p.frame.left), route).toBeLessThanOrEqual(1);
        const mask = readMask(p.mask);
        expect(mask.gradients, `${route} ${p.mask}`).toBe(2);
        expect(mask.direction, `${route} ${p.mask}`).toBe(p.side);
        expect(mask.fade, `${route} ${p.mask}`).toBeGreaterThanOrEqual(0.35);
        expect(mask.fade, `${route} ${p.mask}`).toBeLessThanOrEqual(0.45);
        const { fade, opaque } = splitFade(p, mask.fade!);
        expect(p.texts.filter((t) => overlaps(t, opaque) || overlaps(t, fade)).map((t) => t.text), route).toEqual([]);
        expect(p.texts.length, `${route}: 章の頭の文字`).toBeGreaterThanOrEqual(2);
        for (const t of p.texts) expect(contrast(t.color, p.surface), `${route} ${t.text}`).toBeGreaterThanOrEqual(4.5);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, route).toBeLessThanOrEqual(0);
      }
    });

    test("Mobile: 写真は幅いっぱい（左端 0・右端は画面の右端 ±1px）・高さは画面の 40% 以下・文字と重ならない", async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "Mobile の組み");
      await page.emulateMedia({ reducedMotion: "reduce" });
      const viewport = page.viewportSize()!;
      for (const { route } of PAGE_PHOTOS) {
        await open(page, route);
        const vw = await page.evaluate(() => document.documentElement.clientWidth);
        const photos = await measurePhotos(page);
        expect(photos, route).toHaveLength(1);
        const p = photos[0]!;
        expect(Math.abs(p.frame.left), route).toBeLessThanOrEqual(1);
        expect(Math.abs(p.frame.right - vw), route).toBeLessThanOrEqual(1);
        expect(p.frame.height, route).toBeLessThanOrEqual(viewport.height * 0.4 + 0.5);
        expect(p.texts.filter((t) => overlaps(t, p.frame)).map((t) => t.text), route).toEqual([]);
      }
    });
  });
});

// 会社概要・無料相談・ブログ一覧の写真（2026-12-20 の Task 13。写真の一覧 docs/superpowers/specs/2026-12-18-site-photos-list.md の Task 13 の節。承認 2026-12-20 02:13）。
// 会社概要は最初の章（about-values）の頭。無料相談・ブログ一覧は章に分けない（文言の一覧 CNT-02・BLG-02）ので、章番号の無い節の頭（editorial の PhotoHead）。
// 測り方はトップと同じ（readMask・splitFade・overlaps）。章の無い頭も測れるよう、枠の外側（章か PhotoHead）と文字の要素の選び方を広げた
const T13_PHOTOS: readonly {
  route: string;
  /** 写真のある頭の外側（章の id か、PhotoHead を包む節の data 属性） */
  scope: string;
  photo: string;
  side: "left" | "right";
}[] = [
  { route: "/about/", scope: "#about-values", photo: "aboutHero", side: "right" },
  { route: "/contact/", scope: "[data-contact-visit]", photo: "contactOnline", side: "right" },
  { route: "/blog/", scope: "[data-blog-head]", photo: "blogIndex", side: "left" },
];

/** 写真の枠・マスクと、同じ頭の文字（章なら ChapterHead の文字、PhotoHead なら文の列の h2・p・タブ）の矩形と色、文字の下の地の色 */
const measureHeadPhotos = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("main [data-bleed-photo]")].map((frame) => {
      const head = frame.closest<HTMLElement>(".ed-head, .ed-photohead")!;
      const isChapter = head.classList.contains("ed-head");
      const r = frame.getBoundingClientRect();
      const style = getComputedStyle(frame);
      const selector = isChapter ? ".ed-head__label, .ed-head__count, h2, .chapter-bridge, [data-lead]" : ".ed-photohead__text :is(h2, p, a)";
      const texts = [...head.querySelectorAll<HTMLElement>(selector)]
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => {
          const t = el.getBoundingClientRect();
          return { text: (el.textContent ?? "").trim().slice(0, 12), left: t.left, right: t.right, top: t.top, bottom: t.bottom, color: getComputedStyle(el).color };
        });
      // 文字の下の地の色（透明でない最も近い祖先）
      let surface = "rgb(255, 255, 255)";
      for (let el: HTMLElement | null = head; el; el = el.parentElement) {
        const bg = getComputedStyle(el).backgroundColor;
        if (bg && bg !== "transparent" && !/rgba\(.*,\s*0\)$/.test(bg)) {
          surface = bg;
          break;
        }
      }
      return {
        side: frame.getAttribute("data-side"),
        frame: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height },
        mask: style.maskImage || style.getPropertyValue("-webkit-mask-image"),
        clipPath: style.clipPath,
        surface,
        texts,
      };
    }),
  );

test.describe("会社概要・無料相談・ブログ一覧の写真", () => {
  test.describe("正常系", () => {
    test("頭に [data-bleed-photo] の img が 1 つ。alt は PHOTOS と同じ・loading は lazy・width と height の属性・AVIF の source を持つ", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "HTML の検査は 1 つの project で確かめる");
      await page.setViewportSize({ width: 1366, height: 768 });
      for (const { route, scope, photo, side } of T13_PHOTOS) {
        await open(page, route);
        await expect(page.locator("main [data-bleed-photo]"), route).toHaveCount(1);
        const frame = page.locator(`${scope} [data-bleed-photo]`);
        await expect(frame, route).toHaveCount(1);
        await expect(frame, route).toHaveAttribute("data-side", side);
        const img = frame.locator("img");
        await expect(img, route).toHaveAttribute("alt", photoAlt(photo));
        await expect(img, route).toHaveAttribute("loading", "lazy");
        await expect(img, route).toHaveAttribute("width", /^\d+$/);
        await expect(img, route).toHaveAttribute("height", /^\d+$/);
        await expect(frame.locator('source[type="image/avif"]'), route).toHaveCount(1);
      }
    });

    test("Desktop: 写真は片側の画面の端まで出て、マスクは文の側が透明で幅の 35〜45%。頭の文字は写真の不透明な部分にもぼかしにも重ならず、文字と地の色の比は 4.5:1 以上", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "Desktop の組み");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 1366, height: 768 });
      for (const { route, scope } of T13_PHOTOS) {
        await open(page, route);
        await page.locator(`${scope} [data-bleed-photo]`).scrollIntoViewIfNeeded();
        const vw = await page.evaluate(() => document.documentElement.clientWidth);
        const photos = await measureHeadPhotos(page);
        expect(photos, route).toHaveLength(1);
        const p = photos[0]!;
        if (p.side === "right") expect(Math.abs(p.frame.right - vw), route).toBeLessThanOrEqual(1);
        else expect(Math.abs(p.frame.left), route).toBeLessThanOrEqual(1);
        const mask = readMask(p.mask);
        expect(mask.gradients, `${route} ${p.mask}`).toBe(2);
        expect(mask.direction, `${route} ${p.mask}`).toBe(p.side);
        expect(mask.fade, `${route} ${p.mask}`).toBeGreaterThanOrEqual(0.35);
        expect(mask.fade, `${route} ${p.mask}`).toBeLessThanOrEqual(0.45);
        const { fade, opaque } = splitFade({ ...p, chapter: route, side: p.side } as Parameters<typeof splitFade>[0], mask.fade!);
        expect(p.texts.filter((t) => overlaps(t, opaque) || overlaps(t, fade)).map((t) => t.text), route).toEqual([]);
        expect(p.texts.length, `${route}: 頭の文字`).toBeGreaterThanOrEqual(2);
        for (const t of p.texts) expect(contrast(t.color, p.surface), `${route} ${t.text}`).toBeGreaterThanOrEqual(4.5);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, route).toBeLessThanOrEqual(0);
      }
    });

    test("Mobile: 写真は幅いっぱい（左端 0・右端は画面の右端 ±1px）・高さは画面の 40% 以下・文字と重ならない", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "Mobile の組み");
      await page.emulateMedia({ reducedMotion: "reduce" });
      const viewport = page.viewportSize()!;
      for (const { route, scope } of T13_PHOTOS) {
        await open(page, route);
        await page.locator(`${scope} [data-bleed-photo]`).scrollIntoViewIfNeeded();
        const vw = await page.evaluate(() => document.documentElement.clientWidth);
        const photos = await measureHeadPhotos(page);
        expect(photos, route).toHaveLength(1);
        const p = photos[0]!;
        expect(Math.abs(p.frame.left), route).toBeLessThanOrEqual(1);
        expect(Math.abs(p.frame.right - vw), route).toBeLessThanOrEqual(1);
        expect(p.frame.height, route).toBeLessThanOrEqual(viewport.height * 0.4 + 0.5);
        expect(p.texts.filter((t) => overlaps(t, p.frame)).map((t) => t.text), route).toEqual([]);
      }
    });
  });
});
