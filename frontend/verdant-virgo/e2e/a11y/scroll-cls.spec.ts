// スクロールを通した CLS（2026-12-20 の Task 16a）。Lighthouse の CLS は読み込みの間だけなので、読んで下までスクロールしたときのずれを見る。
//
// - 2026-12-20 に見つけたもの（ビルド済みの dist・Desktop 1440×900・ホイールで 120px ずつ）: 章の頭を GSAP の ScrollTrigger の pin で
//   止めていたため、留め始めと留め終わりに頭が position: fixed と元の位置の間で付け替わり、そのたびに layout-shift（1 章で約 1.2）に数えられた。
//   スクロールを通した CLS（セッションの窓の最大）は / 3.54・/services/ 2.05・/about/ 3.73・/pricing/ 1.67。CSS の sticky に替えて 0 になった
//   （story の README の「章とスクロールの位置」）。
// - Mobile（390×844）のトップでは、03 の一覧（editorial の Gallery）が画面に入ってから水和でパネルに替わって縮み、0.24〜0.28 あった。
//   水和を 1,600px 手前にして 0.002 になった（motion の BentoGallery.astro）。
// - 数えるのは hadRecentInput の無い layout-shift（スクロールは入力に数えない）。CLS は Chrome の定義どおり、1 秒の間隔・5 秒の上限の
//   セッションの窓ごとの合計の最大。
// - スクロールは 1 フレームに 40px ずつ（window.scrollBy）。速い指のスクロールで水和が追いつかない場合までは見ない。
// - 動きを減らす設定では章を留めないので、既定（no-preference）で見る。
import { expect, test } from "../support/fixtures";
import { open } from "./axe";
import { SERVICE_ORDER } from "../../src/modules/site-content/services";

// 2026-12-20（最終レビューの直し 18）: サービスの詳細（/services/<slug>/。章のあるページ）を足した。最初のサービスで代表させる
const ROUTES = [
  "/",
  "/services/",
  `/services/${SERVICE_ORDER[0]}/`,
  "/about/",
  "/pricing/",
] as const;

/**
 * スクロールを通した CLS の上限。2026-12-20（最終レビューの直し 18）: Core Web Vitals の「良い」の上限（0.1）から 0.01 に締めた。
 * sticky にした後の実測は 4 ページとも 0（Mobile は 0.002 以下）で、0.1 では 1 章ぶんの付け替え（約 0.1〜1.2）の戻りを見逃しうるため
 */
const CLS_LIMIT = 0.01;

type Shift = { t: number; value: number; sources: string[] };

test.describe("スクロールを通した CLS", () => {
  for (const route of ROUTES) {
    test(`${route} を下までスクロールしても CLS が ${CLS_LIMIT} 未満`, async ({
      page,
    }) => {
      // 1 ページで画面 30 枚ほどスクロールする
      test.setTimeout(120_000);
      await page.addInitScript(() => {
        const w = window as unknown as { __scrollShifts: Shift[] };
        w.__scrollShifts = [];
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as (PerformanceEntry & {
            value: number;
            hadRecentInput: boolean;
            sources?: { node?: Node | null }[];
          })[]) {
            if (entry.hadRecentInput) continue;
            w.__scrollShifts.push({
              t: entry.startTime,
              value: entry.value,
              sources: (entry.sources ?? []).map((source) => {
                const node = source.node;
                if (!(node instanceof Element)) return "#text";
                const chapter = node.closest("[data-chapter]");
                return `${node.localName}.${[...node.classList].slice(0, 3).join(".")}${chapter ? ` [${chapter.id}]` : ""}`;
              }),
            });
          }
        }).observe({ type: "layout-shift", buffered: true });
      });
      await open(page, route);
      await page.evaluate(async () => {
        for (let i = 0; i < 3_000; i++) {
          window.scrollBy(0, 40);
          await new Promise((resolve) => requestAnimationFrame(resolve));
          if (
            window.scrollY + window.innerHeight >=
            document.documentElement.scrollHeight - 2
          )
            break;
        }
      });
      // 最後の水和・計算し直しを待つ
      await page.waitForTimeout(800);
      const shifts = await page.evaluate(
        () => (window as unknown as { __scrollShifts: Shift[] }).__scrollShifts,
      );
      let cls = 0;
      let windowSum = 0;
      let start = -Infinity;
      let last = -Infinity;
      for (const shift of shifts) {
        if (shift.t - last > 1_000 || shift.t - start > 5_000) {
          windowSum = 0;
          start = shift.t;
        }
        windowSum += shift.value;
        last = shift.t;
        cls = Math.max(cls, windowSum);
      }
      const big = shifts
        .filter((shift) => shift.value > 0.01)
        .map(
          (shift) => `${shift.value.toFixed(3)} ${shift.sources.join(", ")}`,
        );
      test.info().annotations.push({
        type: "scroll-cls",
        description: `${route}: ${cls.toFixed(4)}（${shifts.length} 件）`,
      });
      expect(cls, `ずれの大きなもの:\n${big.join("\n")}`).toBeLessThan(
        CLS_LIMIT,
      );
    });
  }
});
