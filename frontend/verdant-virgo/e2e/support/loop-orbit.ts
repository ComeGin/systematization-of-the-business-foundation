// トップの章 06「輪の上を光が回る」（editorial の LoopOrbit。2026-12-20 の Task 13B）の検査の道具。
// pages.spec・motion-vivid.spec・motion-calm.spec が使う。
import type { Page } from "@playwright/test";

/** 留まる区間の大きさ（track の文書の上での上端・留まる区間の長さ・舞台が留まる位置） */
export const orbitGeometry = (page: Page) =>
  page.evaluate(() => {
    const track = document.querySelector<HTMLElement>(
      "[data-loop-orbit-track]",
    )!;
    const stage = document.querySelector<HTMLElement>(
      "[data-loop-orbit-stage]",
    )!;
    const r = track.getBoundingClientRect();
    return {
      top: r.top + scrollY,
      run: track.offsetHeight - stage.offsetHeight,
      stickyTop: Number.parseFloat(getComputedStyle(stage).top) || 0,
      position: getComputedStyle(stage).position,
    };
  });

/**
 * 進み具合 p（0〜1）の位置へスクロールする。章の頭の pin（story の chapter.ts）は近づいたときに組まれ、track の位置が変わるので、
 * 少しずつ近づけてから、位置が落ち着くまで測り直す
 */
export async function scrollToOrbit(page: Page, p: number) {
  const first = await orbitGeometry(page);
  const from = await page.evaluate(() => scrollY);
  const goal = first.top - first.stickyTop + first.run * p;
  for (let i = 1; i <= 8; i++) {
    await page.evaluate(
      (y) => window.scrollTo(0, y),
      from + ((goal - from) * i) / 8,
    );
    await page.waitForTimeout(60);
  }
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(250);
    const g = await orbitGeometry(page);
    const y = Math.round(g.top - g.stickyTop + g.run * p);
    const now = await page.evaluate(() => scrollY);
    if (Math.abs(now - y) <= 1) break;
    await page.evaluate((v) => window.scrollTo(0, v), y);
  }
  // 描き直し（スクロールの後の rAF 1 つ）を待つ
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
}

/** 今の状態（根の data-*・名前の灯り・<ol> の今の段・光の頭の位置） */
export const orbitState = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector<HTMLElement>("[data-loop-orbit]")!;
    return {
      mode: root.dataset.mode ?? null,
      step: root.dataset.step ?? null,
      closed: root.hasAttribute("data-closed"),
      lit: [...root.querySelectorAll("[data-orbit-name]")].map((el) =>
        el.hasAttribute("data-lit"),
      ),
      currentName: [...root.querySelectorAll("[data-orbit-name]")].findIndex(
        (el) => el.hasAttribute("data-current"),
      ),
      currentStep: [...root.querySelectorAll("[data-orbit-step]")].findIndex(
        (el) => el.hasAttribute("data-current"),
      ),
      head:
        root.querySelector("[data-comet-head]")?.getAttribute("transform") ??
        null,
      stageTop: root
        .querySelector("[data-loop-orbit-stage]")!
        .getBoundingClientRect().top,
    };
  });

/**
 * レイアウトのずれのうち、要因（sources）が LoopOrbit（[data-loop-orbit]）の中の要素であるものの合計を数える仕掛け（ページの読み込みの前に入れる）。
 * ページ全体の CLS（motion.ts の cls）は、負荷が高いとほかの章（ヒーロー・章の頭の pin）のずれも拾うので、この章のずれだけを分けて見る
 */
export async function instrumentOrbitShift(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __orbitCls: number };
    w.__orbitCls = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean; sources?: { node: Node | null }[] })[]) {
        if (entry.hadRecentInput) continue;
        const inside = (entry.sources ?? []).some((source) => {
          const el = source.node instanceof Element ? source.node : source.node?.parentElement;
          return !!el?.closest("[data-loop-orbit]");
        });
        if (inside) w.__orbitCls += entry.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

/** LoopOrbit の中の要素が起こしたずれの合計 */
export const orbitShift = (page: Page) => page.evaluate(() => (window as unknown as { __orbitCls: number }).__orbitCls);

/**
 * スマホの吹き出し（2026-12-20 の U4。tip のとき）の状態。吹き出しの文と、吹き出しの段（data-tip-step）の <ol> の段の文、
 * 吹き出し・輪の箱・舞台・名前と吹き出しを結ぶ線の位置（画面の上での px）
 */
export const tipState = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector<HTMLElement>("[data-loop-orbit]")!;
    const tip = root.querySelector<HTMLElement>("[data-loop-orbit-tip]")!;
    const lead = root.querySelector<HTMLElement>("[data-loop-orbit-lead]")!;
    const box = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const index = Number(tip.dataset.tipStep ?? -1);
    const li = root.querySelectorAll("[data-orbit-step]")[index];
    const name = root.querySelectorAll("[data-orbit-name]")[index];
    return {
      mode: root.dataset.mode ?? null,
      ready: root.hasAttribute("data-loop-orbit-ready"),
      motion: document.documentElement.hasAttribute("data-loop-orbit-motion"),
      closed: root.hasAttribute("data-closed"),
      nameBackgrounds: Array.from(root.querySelectorAll("[data-orbit-name]"), (el) => getComputedStyle(el).backgroundColor),
      step: index,
      side: tip.dataset.side ?? null,
      visible: getComputedStyle(tip).visibility === "visible",
      ariaHidden: tip.getAttribute("aria-hidden"),
      title: tip.querySelector("[data-tip-title]")?.textContent ?? "",
      body: tip.querySelector("[data-tip-body]")?.textContent ?? "",
      stepTitle: li?.querySelector("h3, h4")?.textContent?.trim() ?? "",
      stepBody: li?.querySelector("p")?.textContent?.trim() ?? "",
      tip: box(tip),
      dial: box(root.querySelector("[data-loop-orbit-dial]")!),
      stage: box(root.querySelector("[data-loop-orbit-stage]")!),
      name: name ? box(name) : null,
      lead: box(lead),
      vw: document.documentElement.clientWidth,
      vh: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
    };
  });

/**
 * 吹き出しの動き（滑る translate・箱と文の拭き取り・線の伸び）が終わるのを待つ（2026-12-20 の U4 の修正 1。以前は 900ms の固定の待ち）。
 * スクロールの後の描き直し（rAF）を 2 フレーム待ってから、吹き出し・線・名前の札の CSS の動き（transition・animation）が 1 つも走っていない状態を待つ
 */
export const settleTip = async (page: Page) => {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.waitForFunction(() => {
    const root = document.querySelector("[data-loop-orbit]");
    if (!root) return true;
    // 名前の札（閉じた形の色の替わり。60ms ずつの遅れ＋ 200ms。U4 の修正 2）も待つ
    return Array.from(root.querySelectorAll("[data-loop-orbit-tip], [data-loop-orbit-lead], [data-orbit-name]")).every((el) =>
      el.getAnimations({ subtree: true }).every((animation) => animation.playState !== "running"),
    );
  });
};
