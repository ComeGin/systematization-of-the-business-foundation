// ページを移るとき、3D の層を残したまま歩く（設計書 §5・§6。2026-12-17 の Task 4）。
// 全ページで 1 枚の canvas（AtelierStage。transition:persist）を持ち、ClientRouter で移ると、カメラが今の場所から行き先の場所まで歩く。
// 道具（場所・資源の数・演出の種類・rAF の数え方）は support/walk.ts。
import { expect, test } from "./support/fixtures";
import {
  countRaf,
  expectSettled,
  go,
  headerLink,
  navModes,
  place,
  presetLive,
  rafMidWalk,
  rafPending,
  recordNavModes,
  stats,
  unpause,
  waitLive,
  watchThree,
  type DebugWindow,
  type StageStats,
} from "./support/walk";
import type { Page } from "@playwright/test";

type Armed = { walking: boolean; navOut: boolean; path: string };

/**
 * path への移動が始まって 200ms（ページの時計）の時点で、次の操作をする（最初の 1 回だけ）。
 * - "link:<href>": ヘッダーのそのリンクにフォーカスして押す（click を送る。キーボードの Enter と同じ経路）
 * - "back": 戻る（history.back()。ブラウザの戻ると同じ popstate）
 * 押した時点の様子（歩いている途中か・中身を溶かしているか・URL）を window.__armedAt に控える
 */
async function armDuringWalk(page: Page, path: string, action: string) {
  await page.addInitScript(
    ([path, action]) => {
      const w = window as DebugWindow & {
        __armedAt?: Armed;
        __armed?: boolean;
      };
      document.addEventListener("astro:before-preparation", (event) => {
        const to = (event as Event & { to: URL }).to;
        if (w.__armed || to.pathname !== path) return;
        w.__armed = true;
        window.setTimeout(() => {
          w.__armedAt = {
            walking: !!w.__atelierDebug?.walking(),
            navOut: document.documentElement.hasAttribute("data-nav-out"),
            path: location.pathname,
          };
          if (action === "back") {
            history.back();
            return;
          }
          const href = action.slice("link:".length);
          const link = document.querySelector<HTMLAnchorElement>(
            `header a[href="${href}"]`,
          )!;
          link.focus();
          link.click();
        }, 200);
      });
    },
    [path, action] as const,
  );
}

const armedAt = (page: Page) =>
  page.evaluate(
    () => (window as Window & { __armedAt?: Armed }).__armedAt ?? null,
  );

/**
 * 押した時点で、前の移動はまだ入れ替えの前だった（中身を溶かしていて、URL は移る前のまま）。
 * カメラがまだ歩いていたか（walking）は注記に残すだけにする。GPU の無い検証の機械（SwiftShader）では 1 フレームの描画が
 * 歩く時間（0.6〜1.2 秒）を超えることがあり、最初のフレームで歩き終える（その後は取得を待っている）ため
 */
async function expectArmedInFlight(page: Page, from: string) {
  const armed = await armedAt(page);
  test.info().annotations.push({
    type: "armed",
    description: JSON.stringify(armed),
  });
  expect(armed).toMatchObject({ navOut: true, path: from });
}

/**
 * 最後に選んだ行き先に着いた: URL・そのページの冒頭の場所と h1 が出て、溶かす印が外れ、3D の層がそのページの枠に戻り、カメラもその場所にいる
 */
async function expectLanded(page: Page, path: string, to: string) {
  const url =
    path === "/"
      ? /^https?:\/\/[^/]+\/$/
      : new RegExp(`^https?://[^/]+${path}$`);
  await expect(page).toHaveURL(url, { timeout: 60_000 });
  await expectSettled(page, 30_000);
  await expect(page.locator(`main [data-place="${to}"]`)).toHaveCount(1);
  await expect(page.locator("main h1")).toBeVisible();
  await expect(
    page.locator(`[data-place="${to}"] #atelier-stage`),
  ).toHaveAttribute("data-stage-at", "frame");
  await expect.poll(() => place(page)).toBe(to);
}

test.describe("3D の層を残したまま歩く", () => {
  test.describe.configure({ timeout: 300_000 });

  test.describe("正常系", () => {
    test("トップから料金へリンクで移ると、同じ canvas のまま料金の場所まで歩く", async ({
      page,
    }) => {
      await presetLive(page);
      await recordNavModes(page);
      await page.goto("/");
      await waitLive(page);
      expect(await place(page)).toBe("top");
      await page.evaluate(() => {
        const w = window as DebugWindow;
        w.__stageCanvas = document.querySelector("canvas[data-atelier-canvas]");
        // 入れ替えの直前（before-swap）でも同じ canvas か
        document.addEventListener("astro:before-swap", () => {
          (w as DebugWindow & { __sameAtSwap?: boolean }).__sameAtSwap =
            document.querySelector("canvas[data-atelier-canvas]") ===
            w.__stageCanvas;
        });
      });
      await go(page, "/pricing/");
      expect(await navModes(page)).toEqual(["walk"]);
      expect(
        await page.evaluate(
          () =>
            (window as DebugWindow & { __sameAtSwap?: boolean }).__sameAtSwap,
        ),
      ).toBe(true);
      expect(
        await page.evaluate(
          () =>
            document.querySelector("canvas[data-atelier-canvas]") ===
            (window as DebugWindow).__stageCanvas,
        ),
      ).toBe(true);
      expect(await place(page)).toBe("pricing");
      // canvas は料金の冒頭の枠の中に置かれる
      await expect(
        page.locator('[data-place="pricing"] canvas[data-atelier-canvas]'),
      ).toHaveCount(1);
    });

    test("戻るでトップへ、進むで料金へ歩き、リロードでは歩かずに料金に置かれる", async ({
      page,
    }) => {
      await presetLive(page);
      await recordNavModes(page);
      await page.goto("/");
      await waitLive(page);
      await go(page, "/pricing/");
      await page.goBack();
      await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
      await expect(page.locator("html")).not.toHaveAttribute(
        "data-nav-out",
        /.*/,
      );
      await expect.poll(() => place(page)).toBe("top");
      await page.goForward();
      await expect(page).toHaveURL(/\/pricing\/$/);
      await expect(page.locator("html")).not.toHaveAttribute(
        "data-nav-out",
        /.*/,
      );
      await expect.poll(() => place(page)).toBe("pricing");
      expect(await navModes(page)).toEqual(["walk", "walk", "walk"]);

      await page.reload();
      await waitLive(page);
      expect(await place(page)).toBe("pricing");
      expect(await navModes(page)).toEqual([]);
    });

    test("50 round trips do not leak（トップ⇄料金⇄ブログを 50 回移っても canvas は 1 枚、待っている rAF は増えず、資源も増えない）", async ({
      page,
    }) => {
      // dev サーバーは移るたびにページを組み立てる（1 回 5〜12 秒）。50 回で 10 分を超える
      test.setTimeout(1_800_000);
      await presetLive(page);
      // rAF はページ全体で数える（層の繰り返しだけでなく、島・部品の rAF の漏れも見る。support/walk.ts の countRaf）
      await countRaf(page);
      await page.goto("/");
      await waitLive(page);
      const route = ["/pricing/", "/blog/", "/"];
      type Sample = StageStats & {
        rafIdle: number;
        rafMid: number;
        liveChapters: number;
      };
      const seen: Sample[] = [];
      for (let i = 0; i < 50; i++) {
        await go(page, route[i % route.length]);
        const rafMid = await rafMidWalk(page);
        // 入れ替えの後の重ね合わせ・浮かび上がり（約 400ms）が終わってから、止まっている間の数を読む。
        // 2026-12-18（Task 10 の修正ラウンド 1）: 章は最初の描画の後の手の空いたとき（requestIdleCallback）に作るので、
        // その一度きりの rAF（GSAP の ticker・計算し直し）を数えないよう、手の空いたときを 1 回待ってから 600ms 置く
        await page.evaluate(
          () =>
            new Promise<void>((resolve) => {
              if (typeof window.requestIdleCallback === "function")
                window.requestIdleCallback(() => resolve(), { timeout: 2_000 });
              else resolve();
            }),
        );
        await page.waitForTimeout(600);
        const s = {
          ...(await stats(page)),
          rafIdle: await rafPending(page),
          rafMid,
          // 作った章の頭（story の client/chapter.ts の LIVE_ATTR）。章 1 つに ScrollTrigger 1 つ
          liveChapters: await page.evaluate(
            () => document.querySelectorAll("[data-pin-live]").length,
          ),
        };
        seen.push(s);
        expect(s.canvases).toBe(1);
      }
      // 5 回目（dev サーバーの最初の変換・資源の初回の読み込みが済んだ後）を基準に、増えないこと
      const base = seen[4];
      for (const s of seen.slice(5)) {
        expect(s.geometries).toBeLessThanOrEqual(base.geometries);
        expect(s.textures).toBeLessThanOrEqual(base.textures);
        expect(s.rafIdle).toBeLessThanOrEqual(Math.max(base.rafIdle, 2));
        expect(s.rafMid).toBeLessThanOrEqual(Math.max(base.rafMid, 3));
      }
      // scrollTriggers は、章（story の client/chapter.ts）が読まれたページで ScrollTrigger.getAll().length（2026-12-17 の Task 7）。
      // 2026-12-19（Task 11）: 料金にも章が入った。章は最初の描画の後の手の空いたときに近い章から作る（lib/lazy.ts）ので、読む時点で
      // 作った章の数は揺れる（トップで 0 と 1。前の版の「3〜5 回目を基準に増えない」はその揺れで落ちた）。そこで、どの回も
      // 「今のページで作った章の数（[data-pin-live]）を超えない」＝前のページの ScrollTrigger が残っていないことを見る
      seen.forEach((s, i) => {
        expect(
          s.scrollTriggers,
          `${i} 回目（${route[i % route.length]}）`,
        ).toBeLessThanOrEqual(s.liveChapters);
      });
      // 報告用（task-4-report.md）
      test.info().annotations.push({
        type: "stats",
        description: JSON.stringify({ fifth: base, last: seen.at(-1) }),
      });
    });

    test("章のあるページ（作業用のページ）と会社概要を 20 回行き来しても、GSAP の ScrollTrigger は章の数（3）より増えず、章の無いページでは 0", async ({
      page,
    }) => {
      // 章（story の StoryChapter）は移るたびに ScrollTrigger（pin と浮かび）を作り直し、移る前に外す（client/chapter.ts。2026-12-17 の Task 7）。
      // 3D の層は fixtures の既定（一時停止）で静止画の段階のまま（ScrollTrigger の数だけを見る）
      // 2026-12-19（Task 11）: 料金にも章が入ったので、章の無いページの側を会社概要（/about/）にした
      test.setTimeout(900_000);
      const fixture = "/dev-fixtures/story/";
      /** 文書を読み直さずに移る（作業用のページはヘッダーのナビに無いので、リンクを置いて押す） */
      const routeTo = async (href: string) => {
        await page.evaluate((href) => {
          const a = document.createElement("a");
          a.href = href;
          a.textContent = "作業用のリンク";
          a.dataset.e2eLink = "";
          document.body.append(a);
        }, href);
        await page.locator("a[data-e2e-link]").last().click();
        await expect(page).toHaveURL(new RegExp(`${href}$`), {
          timeout: 60_000,
        });
        await expect(page.locator("html")).not.toHaveAttribute(
          "data-nav-out",
          /.*/,
          {
            timeout: 30_000,
          },
        );
        await expect(page.locator("main h1")).toBeVisible();
      };
      /** 章は近づいたときに作る（2026-12-18 の Task 10 の修正ラウンド 1。story/lib/lazy.ts）。最下部まで運んで 3 章とも作らせる */
      const buildAll = async () => {
        await expect(
          page.locator("#fixture-one .chapter-word").first(),
        ).toBeAttached();
        await page.evaluate(() =>
          window.scrollTo({
            top: document.documentElement.scrollHeight,
            behavior: "instant",
          }),
        );
        await expect(
          page.locator("#fixture-three .chapter-word").first(),
        ).toBeAttached();
      };
      await page.goto(fixture);
      await buildAll();
      const first = (await stats(page)).scrollTriggers;
      expect(first).toBe(3);
      const counts: { onFixture: number; onAbout: number }[] = [];
      for (let i = 0; i < 20; i++) {
        await routeTo("/about/");
        const onAbout = (await stats(page)).scrollTriggers;
        await routeTo(fixture);
        await buildAll();
        const onFixture = (await stats(page)).scrollTriggers;
        counts.push({ onFixture, onAbout });
      }
      for (const c of counts) {
        expect(c.onAbout).toBe(0);
        expect(c.onFixture).toBe(3);
      }
      // 作った見た目の層・pin の枠も残らない（章ごとに 1 つ）
      await expect(page.locator("[data-chapter-visual]")).toHaveCount(3);
      await expect(page.locator(".pin-spacer")).toHaveCount(3);
      test.info().annotations.push({
        type: "scrollTriggers",
        description: JSON.stringify(counts),
      });
    });
  });

  test.describe("異常系", () => {
    test("入力: reduced-motion では歩かず、200ms 以内に入れ替え、three を読まない", async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      // 一時停止（fixtures の既定）で静止画になるのではなく、reduced-motion そのものの経路を通す
      await unpause(page);
      await recordNavModes(page);
      const three = watchThree(page);
      // dev サーバーの最初の変換を済ませておく（入れ替えの時間だけを見る）
      await page.goto("/pricing/");
      await page.goto("/");
      await page.evaluate(() => {
        const w = window as Window & { __swapMs?: number };
        let start = 0;
        document.addEventListener(
          "astro:after-preparation",
          () => (start = performance.now()),
        );
        document.addEventListener(
          "astro:after-swap",
          () => (w.__swapMs = performance.now() - start),
        );
      });
      await go(page, "/pricing/");
      expect(await navModes(page)).toEqual(["instant"]);
      expect(
        await page.evaluate(
          () => (window as Window & { __swapMs?: number }).__swapMs,
        ),
      ).toBeLessThan(200);
      await expect(page.locator("canvas[data-atelier-canvas]")).toHaveCount(0);
      await expect(page.locator("html")).toHaveAttribute("data-stage", "still");
      expect(
        await page.evaluate(() => sessionStorage.getItem("motion:atelier")),
      ).not.toBe("paused");
      expect(three.count).toBe(0);
    });

    test("入力: GPU の無い端末（この機械の Chromium は SwiftShader）で判定がまだなら、three を読まずに静止画にし、トップ以外でも操作が止まらない", async ({
      page,
    }) => {
      // 一時停止も判定（atelier:quality）も置かない。lib/gpu.ts の判定だけで静止画に落ちる経路
      await unpause(page);
      const three = watchThree(page);
      await page.goto("/about/");
      await expect(page.locator("html")).toHaveAttribute(
        "data-stage",
        "still",
        {
          timeout: 30_000,
        },
      );
      await page.waitForLoadState("networkidle");
      expect(three.count).toBe(0);
      await expect(page.locator("canvas[data-atelier-canvas]")).toHaveCount(0);
      await expect(
        page.locator('[data-place="about"] [data-atelier-still] img').first(),
      ).toBeVisible();
      expect(
        await page.evaluate(() => sessionStorage.getItem("motion:atelier")),
      ).not.toBe("paused");
      // メインスレッドが止まっていない（以前は three と glb の読み込みで約 18 秒止まった）
      const t0 = Date.now();
      await page.evaluate(() => 1);
      expect(Date.now() - t0).toBeLessThan(2_000);
    });

    // ---- 重なる移動（Review Focus 3。2026-12-17 の Task 5）: 歩行が重ならず、最後に選んだ行き先に着いて、その中身が出る ----

    test("入力: overlapping navigation lands on the last target（歩いている途中〈移り始めて 200ms〉に別のリンクを押すと、最後のページの h1 が出て、場所もそのページになる）", async ({
      page,
    }) => {
      await presetLive(page);
      // 移り始めて 200ms（ページの時計で数える。Playwright の往復の遅れで、歩き終えた後に押すことにならないよう）に、会社概要のリンクを押す。
      // 溶かした中身は pointer-events: none なので、キーボードで押したときと同じく、リンクにフォーカスして click を送る
      await armDuringWalk(page, "/pricing/", "link:/about/");
      await page.goto("/");
      await waitLive(page);
      await headerLink(page, "/pricing/").click();

      await expectLanded(page, "/about/", "about");
      await expectArmedInFlight(page, "/");
      // 取りやめた料金の移動が、後から入れ替えない
      await page.waitForTimeout(3_000);
      await expect(page).toHaveURL(/\/about\/$/);
      expect(await place(page)).toBe("about");
    });

    test("入力: 歩いている途中（移り始めて 200ms）に戻ると、一つ前の履歴のページ（トップ）に戻り、場所も合う", async ({
      page,
    }) => {
      await presetLive(page);
      // 戻るは、ブラウザの戻ると同じ popstate（history.back()）。200ms はページの時計で数える
      await armDuringWalk(page, "/pricing/", "back");
      await page.goto("/");
      await waitLive(page);
      await go(page, "/about/");
      await expect.poll(() => place(page)).toBe("about");
      await headerLink(page, "/pricing/").click();

      // 入れ替えの前に戻ったので、URL は会社概要のまま。戻ると、その一つ前（トップ）へ移る
      await expectLanded(page, "/", "top");
      await expectArmedInFlight(page, "/about/");
      await page.waitForTimeout(3_000);
      await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
      expect(await place(page)).toBe("top");
    });

    test("入力: 前の移動の入れ替えの直前に次の移動が始まっても、前の移動の続き（溶かす印を外す・フォーカス・3D の層を枠へ戻す）は新しい移動の途中を崩さず、最後の行き先に着く", async ({
      page,
    }) => {
      await presetLive(page);
      // 前の移動（料金）の before-swap で、次の移動（会社概要）を始める。歩き終えた直後に押したときの競り合い
      // （取得と歩きが済み、View Transitions が前の画面を写す間に押すと、前の移動の入れ替えと page-load が、次の移動の始まりの後に届く）。
      // 前の移動の page-load の後（Router・atelier の処理の後）の画面を控える。init script なので Router より先に聞く
      await page.addInitScript(() => {
        type Seen = {
          navOut: boolean;
          nav: string | null;
          stageAt: string | undefined;
          focusOnOldH1: boolean;
          path: string;
        };
        const w = window as Window & { __stale?: Seen; __staleArmed?: boolean };
        document.addEventListener("astro:before-swap", (event) => {
          const to = (event as Event & { to: URL }).to;
          if (w.__staleArmed || to.pathname !== "/pricing/") return;
          w.__staleArmed = true;
          document
            .querySelector<HTMLAnchorElement>('header a[href="/about/"]')!
            .click();
          document.addEventListener(
            "astro:page-load",
            () => {
              window.setTimeout(() => {
                const root = document.documentElement;
                const h1 = document.querySelector("main h1");
                w.__stale = {
                  navOut: root.hasAttribute("data-nav-out"),
                  nav: root.getAttribute("data-nav"),
                  stageAt:
                    document.getElementById("atelier-stage")?.dataset.stageAt,
                  focusOnOldH1: !!h1 && document.activeElement === h1,
                  path: location.pathname,
                };
              }, 0);
            },
            { once: true },
          );
        });
      });
      await page.goto("/");
      await waitLive(page);
      await headerLink(page, "/pricing/").click();

      await expectLanded(page, "/about/", "about");
      // 前の移動（料金）の page-load は、次の移動（会社概要）の途中に届いた。そのとき新しい移動の画面を崩していない
      const stale = await page.evaluate(
        () =>
          (
            window as Window & {
              __stale?: {
                navOut: boolean;
                nav: string | null;
                stageAt: string | undefined;
                focusOnOldH1: boolean;
                path: string;
              };
            }
          ).__stale,
      );
      expect(stale).toEqual({
        navOut: true,
        nav: "walk",
        stageAt: "lifted",
        focusOnOldH1: false,
        path: "/pricing/",
      });
      // 着いたページの h1 にフォーカスがある
      expect(
        await page.evaluate(
          () => document.activeElement === document.querySelector("main h1"),
        ),
      ).toBe(true);
    });

    test("入力: 規約に直接来たら three を読まず、規約から料金へ移ると、そこで読んで歩かずに料金に置く", async ({
      page,
    }) => {
      await presetLive(page);
      await recordNavModes(page);
      const three = watchThree(page);
      await page.goto("/legal/privacy/");
      await page.waitForLoadState("networkidle");
      // 手が空いてからの読み込み（requestIdleCallback の上限 4 秒）も待つ
      await page.waitForTimeout(5_000);
      expect(three.count).toBe(0);
      await expect(page.locator("canvas[data-atelier-canvas]")).toHaveCount(0);

      await go(page, "/pricing/");
      await waitLive(page);
      expect(three.count).toBeGreaterThan(0);
      expect(await navModes(page)).toEqual(["quiet"]);
      expect(await place(page)).toBe("pricing");
    });
  });
});
