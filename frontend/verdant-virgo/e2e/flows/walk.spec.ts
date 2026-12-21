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
  recordNavModes,
  stats,
  unpause,
  waitLive,
  watchThree,
  type DebugWindow,
  type StageStats,
} from "./support/walk";
import type { Page } from "@playwright/test";
import { pretendSoftware } from "../support/motion";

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
        // 2026-12-20（最終レビューの直し 16）: 値は 1 回の evaluate でまとめて読む（以前は 4 回に分けて読み、その間に
        // 章が作られる・rAF が動くと、同じ時点の値にならなかった）。rafMid（歩いている途中の rAF の数）は support/walk.ts の rafMidWalk と同じ値
        const s: Sample = await page.evaluate(() => {
          const w = window as DebugWindow;
          return {
            ...w.__atelierDebug!.stats(),
            rafIdle: w.__raf!.pending(),
            rafMid: w.__raf!.midWalk.at(-1) ?? -1,
            // 作った章の頭（story の client/chapter.ts の LIVE_ATTR）。章 1 つに ScrollTrigger 1 つ
            liveChapters: document.querySelectorAll("[data-pin-live]").length,
          };
        });
        seen.push(s);
        expect(s.canvases).toBe(1);
      }
      // 5 回目（dev サーバーの最初の変換・資源の初回の読み込みが済んだ後）を基準に、資源（geometries・textures）は増えないこと
      const base = seen[4];
      for (const s of seen.slice(5)) {
        expect(s.geometries).toBeLessThanOrEqual(base.geometries);
        expect(s.textures).toBeLessThanOrEqual(base.textures);
      }
      // rAF の数は 1 回ごとに揺れる（読む瞬間に動いている島・部品の rAF を拾う）ので、1 回ずつではなく傾きで見る
      // （2026-12-20 の最終レビューの直し 16）。基準は 6〜15 回目の最大。最後の 10 回の中央値が基準以下で、最大でも基準 + 1 まで。
      // 漏れていれば移るたびに数が積み上がり、最後の 10 回は基準を大きく超える
      const median = (values: number[]) => {
        const sorted = [...values].sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
      };
      for (const key of ["rafIdle", "rafMid"] as const) {
        const baseline = Math.max(...seen.slice(5, 15).map((s) => s[key]));
        const last = seen.slice(-10).map((s) => s[key]);
        expect(median(last), `${key} の最後の 10 回の中央値（基準 ${baseline}。${last.join(",")}）`).toBeLessThanOrEqual(baseline);
        expect(Math.max(...last), `${key} の最後の 10 回の最大（基準 ${baseline}）`).toBeLessThanOrEqual(baseline + 1);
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

    test("章のあるページ（作業用のページ）とアクセシビリティ方針を 20 回行き来しても、GSAP の ScrollTrigger は章の数（3）より増えず、章の無いページでは 0", async ({
      page,
    }) => {
      // 章（story の StoryChapter）は移るたびに ScrollTrigger（pin と浮かび）を作り直し、移る前に外す（client/chapter.ts。2026-12-17 の Task 7）。
      // 3D の層は fixtures の既定（一時停止）で静止画の段階のまま（ScrollTrigger の数だけを見る）
      // 2026-12-19（Task 11）: 料金にも章が入ったので、章の無いページの側を会社概要（/about/）にした。
      // 2026-12-20（Task 16a）: 会社概要にも章が入った（Task 8・13）ので、章の無いアクセシビリティ方針（/accessibility/）にした
      const plain = "/accessibility/";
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
      const counts: { onFixture: number; onPlain: number }[] = [];
      for (let i = 0; i < 20; i++) {
        await routeTo(plain);
        const onPlain = (await stats(page)).scrollTriggers;
        await routeTo(fixture);
        await buildAll();
        const onFixture = (await stats(page)).scrollTriggers;
        counts.push({ onFixture, onPlain });
      }
      for (const c of counts) {
        expect(c.onPlain).toBe(0);
        expect(c.onFixture).toBe(3);
      }
      // 作った見た目の層・作った章の印も残らない（章ごとに 1 つ）。2026-12-20（Task 16a）: 頭は CSS の sticky で留め、GSAP の pin の枠（.pin-spacer）は作らない
      await expect(page.locator("[data-chapter-visual]")).toHaveCount(3);
      await expect(page.locator("[data-pin-live]")).toHaveCount(3);
      await expect(page.locator(".pin-spacer")).toHaveCount(0);
      test.info().annotations.push({
        type: "scrollTriggers",
        description: JSON.stringify(counts),
      });
    });
  });

  test.describe("異常系", () => {
    test("入力: reduced-motion では歩かず、入れ替えの時間を記録し、three を読まない", async ({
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
      // 2026-12-20（Task 16a）: 200ms 以内の検査は本番のビルドで測る形に移した（e2e/a11y/router.spec.ts の異常系）。
      // dev（この 4324）では同じ手順で 89〜112ms に 5 回に 1 回 205ms が混ざった（機械の負荷 5〜6。Task 11 では 9 回に 1 回 318ms）。
      // Vite の変換と負荷で揺れる値で、利用者に届く値ではない。ここでは毎回の値を残すだけにする（大きく外れたら見えるように）
      const swapMs = await page.evaluate(
        () => (window as Window & { __swapMs?: number }).__swapMs,
      );
      test.info().annotations.push({
        type: "swap-ms",
        description: String(swapMs?.toFixed(1)),
      });
      console.log(`[walk] reduced-motion の入れ替え: ${swapMs?.toFixed(1)}ms`);
      expect(swapMs).toBeGreaterThan(0);
      await expect(page.locator("canvas[data-atelier-canvas]")).toHaveCount(0);
      await expect(page.locator("html")).toHaveAttribute("data-stage", "still");
      expect(
        await page.evaluate(() => sessionStorage.getItem("motion:atelier")),
      ).not.toBe("paused");
      expect(three.count).toBe(0);
    });

    test("入力: GPU の無い端末（SwiftShader）で判定がまだなら、three を読まずに静止画にし、トップ以外でも操作が止まらない", async ({
      page,
    }) => {
      // 一時停止も判定（atelier:quality）も置かない。lib/gpu.ts の判定だけで静止画に落ちる経路
      // 2026-12-20（最終レビューの直し 22。台帳 61）: 機械がもともと SwiftShader であることに頼らず、renderer の名前を SwiftShader にする
      await pretendSoftware(page);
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

    // 2026-12-20（Task 14）: 規約・ポリシーは静かなページ（motionZone="quiet"）。出入りで 3D のカメラは歩かず、場所は替わらない
    test("入力: 規約（プライバシーポリシー）へ移っても、そこから戻っても歩かない（演出は quiet だけで、__atelierDebug.place() が替わらない）。規約の中に動く要素が無い", async ({
      page,
    }) => {
      await presetLive(page);
      await recordNavModes(page);
      await page.goto("/pricing/");
      await waitLive(page);
      expect(await place(page)).toBe("pricing");

      await page
        .getByRole("contentinfo")
        .locator('a[href="/legal/privacy/"]')
        .first()
        .click();
      await expect(page).toHaveURL(/\/legal\/privacy\/$/, { timeout: 60_000 });
      await expect(page.locator("html")).not.toHaveAttribute(
        "data-nav-out",
        /.*/,
        { timeout: 30_000 },
      );
      await expect(page.locator("main h1")).toBeVisible();
      expect(await place(page), "規約へ入っても場所は替わらない").toBe(
        "pricing",
      );
      expect(await page.locator("[data-autoplay]").count()).toBe(0);
      expect(await page.locator("[data-pin]").count()).toBe(0);

      await page.goBack();
      await expect(page).toHaveURL(/\/pricing\/$/, { timeout: 60_000 });
      await expect(page.locator("html")).not.toHaveAttribute(
        "data-nav-out",
        /.*/,
        { timeout: 30_000 },
      );
      expect(await place(page), "規約から出ても場所は替わらない").toBe(
        "pricing",
      );
      expect(await navModes(page)).toEqual(["quiet", "quiet"]);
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
