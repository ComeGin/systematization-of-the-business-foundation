// 3D の層を残したまま歩く（設計書 §5・§6。2026-12-17 の Task 4）の e2e が共通で使う道具。
// walk.spec.ts・walk-no-webgl.spec.ts・walk-recover.spec.ts が使う。
// 場所と資源の数は、開発のときだけ出る window.__atelierDebug（atelier の stage/bind.ts）で読む。
// 移動の演出の種類は <html data-nav>（page-transition の Router）を、移るたびに window.__navModes に控えて読む。
import type { Page } from "@playwright/test";
import { expect } from "./fixtures";

export interface StageStats {
  canvases: number;
  geometries: number;
  textures: number;
  rafLoops: number;
  scrollTriggers: number;
}
export type DebugWindow = Window & {
  __atelierDebug?: {
    place: () => string | null;
    walking: () => boolean;
    stats: () => StageStats;
  };
  __navModes?: string[];
  __stageCanvas?: Element | null;
  __raf?: { pending: () => number; midWalk: number[] };
};

/** 3D を読み込む（three・glb）のに、dev サーバーの最初の変換を含めて長めに待つ */
export const LIVE_TIMEOUT = 200_000;

/**
 * fixtures の atelierPaused（既定で motion:atelier=paused。未設定のときだけ付ける）を、最初の文書で 1 回だけ打ち消す。
 * "paused" 以外の値なら動く（MotionPause と同じ判定）。端末の速さの判定（atelier:quality）は置かない
 * （WebGL なし・reduced-motion・GPU の無い端末の判定を、それぞれ本物の経路で通すため）。
 * context の init script（fixtures）の後に page の init script が走るので、最初の文書では paused を見てから打ち消す。
 */
export async function unpause(page: Page) {
  await page.addInitScript(() => {
    try {
      if (
        sessionStorage.getItem("motion:atelier") === "paused" &&
        !sessionStorage.getItem("e2e:atelier-running")
      ) {
        sessionStorage.setItem("motion:atelier", "running");
        sessionStorage.setItem("e2e:atelier-running", "1");
      }
    } catch {}
  });
}

/**
 * 3D を動かす状態で開く。一時停止を打ち消し、端末の速さの判定を済ませた扱いにする
 * （GPU の無い検証の機械は、判定が無ければソフトウェア描画として静止画に決まる〈lib/gpu.ts〉。保存した判定が優先する）。
 */
export async function presetLive(page: Page) {
  await page.addInitScript(() => {
    try {
      sessionStorage.setItem(
        "atelier:quality",
        JSON.stringify({ live: true, dpr: 1 }),
      );
    } catch {}
  });
  await unpause(page);
}

/** 移るたびに演出の種類を控える（文書ごと。リロードで空に戻る） */
export async function recordNavModes(page: Page) {
  await page.addInitScript(() => {
    const w = window as DebugWindow;
    w.__navModes = [];
    document.addEventListener("astro:before-swap", () => {
      w.__navModes!.push(
        document.documentElement.getAttribute("data-nav") ?? "",
      );
    });
  });
}

/**
 * requestAnimationFrame を包み、待っている callback の数を数える（漏れの検査。島・部品の rAF も含めて数える）。
 * - pending(): 今、次のフレームを待っている callback の数（呼ばれた・取り消されたものは数えない）
 * - midWalk: 移動が始まって 300ms 後（歩いている途中）の pending を、移るたびに控える
 * - 2026-12-18（Task 10）: GSAP 3.15.0 の ScrollTrigger の空回り（_rafBugFix。自分をもう一度頼むだけの rAF）は、章のあるページ（[data-chapter]）でだけ数えない。
 *   章のあるページでは ScrollTrigger が動いている間 1 つ待ち続ける（漏れではない）。章の無いページでは数える（chapter.ts が離れるときに止める。
 *   止め忘れはここで見える）。見分け方は e2e/support/motion.ts と同じ（GSAP を上げて形が変わると数える側に倒れる）
 */
export async function countRaf(page: Page) {
  await page.addInitScript(() => {
    const w = window as DebugWindow;
    const pending = new Set<number>();
    const raf = window.requestAnimationFrame.bind(window);
    const caf = window.cancelAnimationFrame.bind(window);
    const idleLoop =
      /^function\s*[\w$]*\s*\(\)\s*\{\s*return\s+[\w$]+\s*&&\s*requestAnimationFrame\(\s*[\w$]+\s*\);?\s*\}$/;
    window.requestAnimationFrame = (cb: FrameRequestCallback) => {
      if (idleLoop.test(String(cb)) && document.querySelector("[data-chapter]"))
        return raf(cb);
      const id = raf((now) => {
        pending.delete(id);
        cb(now);
      });
      pending.add(id);
      return id;
    };
    window.cancelAnimationFrame = (id: number) => {
      pending.delete(id);
      caf(id);
    };
    w.__raf = { pending: () => pending.size, midWalk: [] };
    document.addEventListener("astro:before-preparation", () => {
      window.setTimeout(() => w.__raf!.midWalk.push(pending.size), 300);
    });
  });
}

/** three のチャンク（WebGLRenderer の中身を含む JS）を取りに行った回数を数える */
export function watchThree(page: Page) {
  const three = { count: 0 };
  page.on("response", async (response) => {
    if (!/\.js(\?|$)/.test(response.url()) || !response.ok()) return;
    const body = await response.text().catch(() => "");
    if (body.includes("isWebGLRenderer")) three.count++;
  });
  return three;
}

export const place = (page: Page) =>
  page.evaluate(() => (window as DebugWindow).__atelierDebug?.place() ?? null);
export const stats = (page: Page) =>
  page.evaluate(() => (window as DebugWindow).__atelierDebug!.stats());
export const navModes = (page: Page) =>
  page.evaluate(() => (window as DebugWindow).__navModes ?? []);
export const rafPending = (page: Page) =>
  page.evaluate(() => (window as DebugWindow).__raf!.pending());
export const rafMidWalk = (page: Page) =>
  page.evaluate(() => (window as DebugWindow).__raf!.midWalk.at(-1) ?? -1);

export async function waitLive(page: Page) {
  await expect(page.locator("html")).toHaveAttribute("data-stage", "live", {
    timeout: LIVE_TIMEOUT,
  });
}

/** ヘッダーのリンクを押す（"/" はロゴ） */
export function headerLink(page: Page, href: string) {
  return page.getByRole("banner").locator(`a[href="${href}"]`).first();
}

/** ヘッダーのリンクで移り、入れ替えが終わる（溶かす印が外れる）まで待つ */
export async function go(page: Page, href: string) {
  await headerLink(page, href).click();
  // URL が変わるのは行き先の読み込み（と歩き）の後。dev サーバーの最初の変換は数十秒かかることがある
  await expect(page).toHaveURL(new RegExp(`^https?://[^/]+${href}$`), {
    timeout: 60_000,
  });
  await expect(page.locator("html")).not.toHaveAttribute("data-nav-out", /.*/, {
    timeout: 30_000,
  });
  await expect(page.locator("main h1")).toBeVisible();
}

/** 今のページが見えて押せる（溶かす印・演出の印が無く、body が押せる）。移動が終わらなかった後の取り戻しの検査 */
export async function expectSettled(page: Page, timeout = 5_000) {
  const html = page.locator("html");
  await expect(html).not.toHaveAttribute("data-nav-out", /.*/, { timeout });
  await expect(html).not.toHaveAttribute("data-nav", /.*/, { timeout });
  expect(
    await page.evaluate(() => getComputedStyle(document.body).pointerEvents),
  ).not.toBe("none");
  // 溶かした中身は opacity 0（Playwright は opacity 0 も「見える」とみなすので、値を読む）
  await expect
    .poll(
      () =>
        page.evaluate(
          () => getComputedStyle(document.getElementById("main")!).opacity,
        ),
      { timeout },
    )
    .toBe("1");
}
