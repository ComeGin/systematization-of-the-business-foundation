import { describe, expect, it } from "vitest";
import {
  NAV_MS,
  planNavigation,
  walkDurationMs,
} from "@/modules/page-transition/lib/plan";

// ページ移動の演出の判定表（設計書 §6.1・§6.6）。上から先に当たったものを採る。

const live = { reducedMotion: false, stage: "live" } as const;

describe("planNavigation", () => {
  describe("正常系", () => {
    it("reduced-motion は instant で 200ms 以下", () => {
      const plan = planNavigation("/", "/pricing/", {
        ...live,
        reducedMotion: true,
      });
      expect(plan.mode).toBe("instant");
      expect(plan.durationMs).toBeLessThanOrEqual(200);
      expect(plan.durationMs).toBe(NAV_MS.instant);
    });

    it("規約・ポリシーへ入る・出るときは quiet", () => {
      expect(planNavigation("/", "/legal/privacy/", live).mode).toBe("quiet");
      expect(planNavigation("/legal/privacy/", "/", live).mode).toBe("quiet");
      expect(planNavigation("/", "/legal/privacy/", live).durationMs).toBe(
        NAV_MS.quiet,
      );
    });

    it("3D が静止画の段階なら still", () => {
      const plan = planNavigation("/", "/pricing/", { ...live, stage: "still" });
      expect(plan.mode).toBe("still");
      expect(plan.durationMs).toBe(NAV_MS.still);
    });

    it("3D を読み込んでいない（none）なら quiet 以外は still と同じ", () => {
      const none = { ...live, stage: "none" } as const;
      expect(planNavigation("/", "/pricing/", none).mode).toBe("still");
      expect(planNavigation("/", "/legal/privacy/", none).mode).toBe("quiet");
    });

    it("同じ場所どうし（ブログ記事・実績）は swap", () => {
      expect(planNavigation("/blog/a/", "/blog/b/", live).mode).toBe("swap");
      expect(planNavigation("/cases/keizu/", "/cases/egnity/", live).mode).toBe(
        "swap",
      );
      expect(planNavigation("/blog/a/", "/blog/b/", live).durationMs).toBe(
        NAV_MS.swap,
      );
    });

    it("ブログの一覧どうし（タブ・ページ送り）は list。reduced-motion・静止画の段階でも list（2026-12-20 の U2）", () => {
      expect(planNavigation("/blog/", "/blog/category/issues/", live).mode).toBe("list");
      expect(planNavigation("/blog/category/issues/", "/blog/category/issues/page/2/", live).mode).toBe("list");
      expect(planNavigation("/blog/page/2/", "/blog/", { reducedMotion: true, stage: "still" }).mode).toBe("list");
      expect(planNavigation("/blog/", "/blog/category/issues/", live).durationMs).toBe(NAV_MS.list);
    });

    it("ブログの一覧と記事の間は list ではない（記事どうしと同じ swap）", () => {
      expect(planNavigation("/blog/", "/blog/some-article/", live).mode).toBe("swap");
      expect(planNavigation("/blog/some-article/", "/blog/category/issues/", live).mode).toBe("swap");
    });

    it("違う場所へは walk。時間は距離から決まる", () => {
      const plan = planNavigation("/", "/pricing/", live, 3);
      expect(plan.mode).toBe("walk");
      expect(plan.durationMs).toBe(walkDurationMs(3));
      expect(plan.from).toEqual({ kind: "place", place: "top" });
      expect(plan.to).toEqual({ kind: "place", place: "pricing" });
    });
  });

  describe("異常系", () => {
    it("空入力: 空のパスどうしは同じ場所（top）なので swap", () => {
      expect(planNavigation("", "", live).mode).toBe("swap");
    });

    it("入力: 距離が分からない（省略）walk は最長の時間", () => {
      const plan = planNavigation("/", "/pricing/", live);
      expect(plan.mode).toBe("walk");
      expect(plan.durationMs).toBe(NAV_MS.walkMax);
    });
  });
});

describe("walkDurationMs", () => {
  describe("正常系", () => {
    it("0m は 600、1000m（12m を超える）は 1200", () => {
      expect(walkDurationMs(0)).toBe(600);
      expect(walkDurationMs(1000)).toBe(1200);
    });

    it("null（距離が分からない）は 1200", () => {
      expect(walkDurationMs(null)).toBe(1200);
    });

    it("0〜12m の間で単調に増え、式 walkMin + (walkMax - walkMin) * min(d, 12) / 12 に合う", () => {
      let prev = -Infinity;
      for (let d = 0; d <= 12; d += 0.5) {
        const ms = walkDurationMs(d);
        expect(ms).toBeGreaterThanOrEqual(prev);
        expect(ms).toBeCloseTo(
          NAV_MS.walkMin + ((NAV_MS.walkMax - NAV_MS.walkMin) * d) / 12,
          6,
        );
        prev = ms;
      }
      expect(walkDurationMs(6)).toBe(900);
    });
  });

  describe("異常系", () => {
    it("空入力: null は最長の 1200", () => {
      expect(walkDurationMs(null)).toBe(NAV_MS.walkMax);
    });

    it("入力: 負の距離は 600", () => {
      expect(walkDurationMs(-5)).toBe(600);
    });

    it("入力: NaN は 1200", () => {
      expect(walkDurationMs(Number.NaN)).toBe(1200);
    });
  });
});
