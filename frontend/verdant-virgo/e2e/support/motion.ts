// モーションの e2e が共有する計測（rAF の数・レイアウトのずれ）。motion.spec.ts と motion-vivid.spec.ts が使う。
// requestAnimationFrame は init script で包んで、実際に呼ばれたコールバックの数を数える。
import type { Page } from "@playwright/test";

/**
 * rAF のコールバックの数と、レイアウトのずれ（CLS）を数える仕掛けを、ページの読み込みの前に入れる。
 * ずれは合計（__cls。参考）と、要因（sources）がすべて motion のラッパーの中の要素であるずれの合計（__motionCls。判定）を分けて数える
 * （リードの決定 R-17。フォントの差し替えでヘッダーの箱が縮み、canvas が付いて動くように、ほかの要素と一緒に動いたずれは
 *  motion が起こしたものではないので判定から外す。欧文の差し替えによる残りのずれは申し送り）
 */
export async function instrument(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __raf: number;
      __cls: number;
      __motionCls: number;
    };
    w.__raf = 0;
    w.__cls = 0;
    w.__motionCls = 0;
    const original = window.requestAnimationFrame.bind(window);
    // GSAP の ScrollTrigger（章の pin と scrub。story/client/chapter.ts）は、動かしている間「自分をもう一度頼むだけ」の空の rAF を回し続ける
    // （_rafBugFix。Firefox の再描画のための仕掛けで、描くものも動かすものも無い）。動きの rAF ではないので、**章のあるページ（[data-chapter]）でだけ**数えない。
    // 章の無いページでは数える（chapter.ts はページを離れるときに ScrollTrigger.disable() で止める。止め忘れはここで見える）。
    // 形は GSAP 3.15.0 の開発（function _rafBugFix() { return _enabled && requestAnimationFrame(_rafBugFix); }。dist/ScrollTrigger.js の 758 行）と
    // 本番の圧縮（function e(){return Ya&&requestAnimationFrame(e)}）に合わせた。GSAP を上げて形が変わると数える側に倒れる（検査が落ちる）ので、そのときはここを見直す
    // （2026-12-18 の Task 10。修正ラウンド 1 で章のあるページだけに絞った）
    const idleLoop =
      /^function\s*[\w$]*\s*\(\)\s*\{\s*return\s+[\w$]+\s*&&\s*requestAnimationFrame\(\s*[\w$]+\s*\);?\s*\}$/;
    const ignored = (callback: FrameRequestCallback) =>
      idleLoop.test(String(callback)) &&
      !!document.querySelector("[data-chapter]");
    // 2026-12-20（最終レビューの直し 21）: rafSources が __rafTrace を置いた間だけ、頼んだ所（呼び出し元の 2 行）を控える（rAF の出どころを決めるため）
    window.requestAnimationFrame = (callback) => {
      const trace = (window as unknown as { __rafTrace?: string[] }).__rafTrace;
      if (trace && !ignored(callback))
        trace.push(
          (new Error().stack ?? "")
            .split("\n")
            .slice(2, 4)
            .map((line) => line.trim())
            .join(" ← "),
        );
      return original((time) => {
        if (!ignored(callback)) w.__raf++;
        callback(time);
      });
    };
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
        sources?: { node: Node | null }[];
      })[]) {
        if (entry.hadRecentInput) continue;
        w.__cls += entry.value;
        const sources = entry.sources ?? [];
        const fromMotion =
          sources.length > 0 &&
          sources.every((source) => {
            const node = source.node;
            const el = node instanceof Element ? node : node?.parentElement;
            return !!el?.closest(
              "[data-motion], astro-island:has([data-motion])",
            );
          });
        if (fromMotion) w.__motionCls += entry.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

/** ms の間に呼ばれた rAF のコールバックの数 */
export async function rafDuring(page: Page, ms: number): Promise<number> {
  await page.evaluate(
    () => ((window as unknown as { __raf: number }).__raf = 0),
  );
  await page.waitForTimeout(ms);
  return page.evaluate(() => (window as unknown as { __raf: number }).__raf);
}

/**
 * ms の間に頼まれた rAF を、呼び出し元ごとに数える（instrument を入れたページで。多い順）。rafDuring が 0 にならないときの出どころの調べに使う
 */
export async function rafSources(
  page: Page,
  ms: number,
): Promise<[string, number][]> {
  await page.evaluate(
    () => ((window as unknown as { __rafTrace?: string[] }).__rafTrace = []),
  );
  await page.waitForTimeout(ms);
  const trace = await page.evaluate(() => {
    const w = window as unknown as { __rafTrace?: string[] };
    const out = w.__rafTrace ?? [];
    delete w.__rafTrace;
    return out;
  });
  const counts = new Map<string, number>();
  for (const line of trace) counts.set(line, (counts.get(line) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

/**
 * テスト自身のスクロールに応えた章の ScrollTrigger（GSAP の scrub）の rAF が収まるまで待ち、その間に見えた ScrollTrigger 以外の rAF を返す
 * （2026-12-20。ユーザーの修正 U5。修正 1 回目で、待つ間もほかの rAF を見逃さない形にした）。
 * テストが大きくスクロールすると、ScrollTrigger はその入力に応えて数フレームだけ rAF を頼む（入力が起こした有限の動き）。
 * 機械の負荷が高いと、そのフレームが「止める前の 200ms」の後にずれ込み、画面の外の部品の rAF の検査（rafDuring）に混ざって落ちていた
 * （motion.spec の MotionBlobs。調べると出どころは ScrollTrigger だけで、MotionBlobs・StarBorder は 0）。
 * - 待つのは ScrollTrigger の rAF だけ。300ms の窓に ScrollTrigger の rAF が無くなったら終わる（上限 5 秒。超えたら例外）。
 * - 窓の中に ScrollTrigger 以外の rAF（止めたはずの部品）が 1 つでもあれば、待たずにすぐ返す。呼ぶ側はそれが空であることを確かめる。
 *   だから止める部品の猶予は、呼ぶ前の待ち（200ms）のまま延びない。
 * 待った後の rafDuring は、これまでどおりページ全体の rAF を数える（検査は緩めない）
 */
export async function settleScrollTrigger(
  page: Page,
): Promise<[string, number][]> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const sources = await rafSources(page, 300);
    const others = sources.filter(([line]) => !/ScrollTrigger/.test(line));
    if (others.length > 0) return others;
    if (sources.length === 0) return [];
    if (Date.now() > deadline)
      throw new Error(`ScrollTrigger の rAF が 5 秒で止まらない: ${JSON.stringify(sources)}`);
  }
}

export const cls = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __cls: number; __motionCls: number };
    return { total: w.__cls, motion: w.__motionCls };
  });

/**
 * selector の要素の中で、無限の CSS animation が何本あり、そのうち running が何本か。
 * 部品ごとに「動いている」「止まった」を数える（rAF だけでは、もともと rAF を使わない CSS の動きが止まった証明にならない）。
 * 根が無いときは total・running とも -1。
 */
export const animationCounts = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const root = document.querySelector(sel);
    if (!root) return { total: -1, running: -1, paused: -1 };
    const own = document
      .getAnimations()
      .filter(
        (a) =>
          a.effect?.getComputedTiming().iterations === Infinity &&
          root.contains((a.effect as KeyframeEffect).target),
      );
    return {
      total: own.length,
      running: own.filter((a) => a.playState === "running").length,
      paused: own.filter((a) => a.playState === "paused").length,
    };
  }, selector);

/**
 * GPU のある端末のふりをする（2026-12-18 の Task 9B）。検証用の機械は GPU が無く（SwiftShader）、WebGL の部品は
 * three を読む前に静止画に決まる（atelier の lib/gpu.ts）。動く側を検査するときだけ、renderer の問い合わせに GPU の名前を返し、
 * failIfMajorPerformanceCaveat を外す（描画そのものは変えない。atelier.spec.ts と同じ作り）
 */
export async function pretendGpu(page: Page) {
  await page.addInitScript(() => {
    const UNMASKED_RENDERER = 0x9246;
    for (const proto of [
      WebGLRenderingContext.prototype,
      WebGL2RenderingContext.prototype,
    ]) {
      const getParameter = proto.getParameter;
      proto.getParameter = function (this: WebGLRenderingContext, p: number) {
        return p === UNMASKED_RENDERER
          ? "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)"
          : getParameter.call(this, p);
      } as typeof proto.getParameter;
    }
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      kind: string,
      attrs?: Record<string, unknown>,
    ) {
      const rest = attrs
        ? { ...attrs, failIfMajorPerformanceCaveat: false }
        : attrs;
      return (
        getContext as (k: string, a?: unknown) => RenderingContext | null
      ).call(this, kind, rest);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
}

/**
 * ソフトウェア描画の端末のふりをする（2026-12-18 の Task 9C の修正ラウンド 1）。検証の機械が GPU を持っていても、
 * renderer の問い合わせに SwiftShader の名前を返す（atelier の lib/gpu.ts がソフトウェア描画と判定する）。
 * 機械がもともと SwiftShader であることに頼らないための道具。failIfMajorPerformanceCaveat はそのまま渡す
 */
export async function pretendSoftware(page: Page) {
  await page.addInitScript(() => {
    const UNMASKED_RENDERER = 0x9246;
    for (const proto of [
      WebGLRenderingContext.prototype,
      WebGL2RenderingContext.prototype,
    ]) {
      const getParameter = proto.getParameter;
      proto.getParameter = function (this: WebGLRenderingContext, p: number) {
        return p === UNMASKED_RENDERER
          ? "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)"
          : getParameter.call(this, p);
      } as typeof proto.getParameter;
    }
  });
}

/**
 * WebGL1 だけの端末のふりをする（webgl2 の文脈を求めると null を返す。2026-12-18 の修正ラウンド 1）。
 * pretendGpu の後に呼ぶ（その getContext をさらに包む）
 */
export async function pretendNoWebgl2(page: Page) {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      kind: string,
      attrs?: unknown,
    ) {
      if (kind === "webgl2") return null;
      return (
        getContext as (k: string, a?: unknown) => RenderingContext | null
      ).call(this, kind, attrs);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
}

/**
 * 作られた WebGL の文脈を控える（2026-12-18 の修正ラウンド 1）。window.__glContexts に入れ、
 * liveContexts で「まだ失われていない文脈」の数を、window.__glMaxLive にその最大を残す（ClientRouter の行き来の間も同じ文書）
 */
export async function trackContexts(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __glContexts: Set<WebGLRenderingContext>;
      __glMaxLive: number;
    };
    w.__glContexts = new Set();
    w.__glMaxLive = 0;
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      kind: string,
      attrs?: unknown,
    ) {
      const context = (
        getContext as (k: string, a?: unknown) => RenderingContext | null
      ).call(this, kind, attrs);
      if (context && (kind === "webgl" || kind === "webgl2")) {
        w.__glContexts.add(context as WebGLRenderingContext);
        const live = [...w.__glContexts].filter(
          (gl) => !gl.isContextLost(),
        ).length;
        w.__glMaxLive = Math.max(w.__glMaxLive, live);
      }
      return context;
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
}

/** まだ失われていない WebGL の文脈の数と、これまでの最大（trackContexts を入れたページで） */
export const liveContexts = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as {
      __glContexts: Set<WebGLRenderingContext>;
      __glMaxLive: number;
    };
    const alive = [...w.__glContexts].filter((gl) => !gl.isContextLost());
    return {
      live: alive.length,
      max: w.__glMaxLive,
      created: w.__glContexts.size,
      // 生きている文脈の持ち主（canvas が文書にあるか・いちばん近い部品の印）。失敗したときの手がかり
      owners: alive.map((gl) => {
        const canvas = gl.canvas as HTMLCanvasElement;
        const owner = canvas.isConnected
          ? (canvas.closest("[data-rb], [id]")?.getAttribute("data-rb") ??
            canvas.closest("[id]")?.id ??
            "?")
          : "detached";
        return `${owner}:${gl instanceof WebGL2RenderingContext ? "webgl2" : "webgl"}`;
      }),
    };
  });
