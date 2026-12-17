// ページを移るとき、3D の層を残したまま歩く（設計書 §5・§6。2026-12-17 の Task 4）。
// 全ページで 1 枚の canvas（AtelierStage。transition:persist）を持ち、ClientRouter で移ると、カメラが今の場所から行き先の場所まで歩く。
// 道具（場所・資源の数・演出の種類・rAF の数え方）は support/walk.ts。
import { expect, test } from "./support/fixtures";
import {
  countRaf,
  go,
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
      type Sample = StageStats & { rafIdle: number; rafMid: number };
      const seen: Sample[] = [];
      for (let i = 0; i < 50; i++) {
        await go(page, route[i % route.length]);
        const rafMid = await rafMidWalk(page);
        // 入れ替えの後の重ね合わせ・浮かび上がり（約 400ms）が終わってから、止まっている間の数を読む
        await page.waitForTimeout(600);
        const s = { ...(await stats(page)), rafIdle: await rafPending(page), rafMid };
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
        // scrollTriggers は Task 7（章が GSAP の ScrollTrigger を使い始める）で数え方を登録する仮の値（いまは常に 0。browser-env.ts の setScrollTriggerCounter・README）
        expect(s.scrollTriggers).toBeLessThanOrEqual(base.scrollTriggers);
      }
      // 報告用（task-4-report.md）
      test.info().annotations.push({
        type: "stats",
        description: JSON.stringify({ fifth: base, last: seen.at(-1) }),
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
      await expect(page.locator("html")).toHaveAttribute("data-stage", "still", {
        timeout: 30_000,
      });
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
