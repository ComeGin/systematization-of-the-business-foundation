// ページを移るとき、3D の層を残したまま歩く（WebGL なし。設計書 §6.5 の still。2026-12-17 の Task 4）。
// 起動の引数は worker ごとに決まるため、walk.spec.ts から分けてファイルの最上位で test.use する（a11y の motion-no-webgl.spec.ts と同じ）。
// 2026-12-17（修正ラウンド 1）: fixtures の既定の一時停止（motion:atelier=paused）を打ち消し、canUseWebGL() が false の経路そのものを通す
// （一時停止のままだと blocked() が "paused" を返して静止画になり、WebGL なしの経路を一度も通らなかった）。
import { expect, test } from "./support/fixtures";
import {
  go,
  navModes,
  recordNavModes,
  unpause,
  watchThree,
} from "./support/walk";

test.use({ launchOptions: { args: ["--disable-webgl", "--disable-3d-apis"] } });

test.describe("3D の層を残したまま歩く（WebGL なし）", () => {
  test.describe.configure({ timeout: 180_000 });

  test.describe("異常系", () => {
    test("入力: WebGL が無ければ three を取りに行かず、各ページの冒頭は静止画で、移動も静止画の段階のまま", async ({
      page,
    }) => {
      await unpause(page);
      await recordNavModes(page);
      const three = watchThree(page);
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute(
        "data-stage",
        "still",
        {
          timeout: 30_000,
        },
      );
      // 一時停止ではなく WebGL なしで静止画になっている
      expect(
        await page.evaluate(() => sessionStorage.getItem("motion:atelier")),
      ).not.toBe("paused");
      expect(
        await page.evaluate(
          () => !!document.createElement("canvas").getContext("webgl"),
        ),
      ).toBe(false);
      await expect(
        page.locator('[data-motion="atelier"] picture img'),
      ).toBeVisible();
      await go(page, "/pricing/");
      expect(await navModes(page)).toEqual(["still"]);
      await expect(
        page.locator('[data-place="pricing"] [data-atelier-still] img').first(),
      ).toBeVisible();
      await expect(page.locator("canvas[data-atelier-canvas]")).toHaveCount(0);
      await page.waitForLoadState("networkidle");
      expect(three.count).toBe(0);
    });
  });
});
