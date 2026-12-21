// 章の頭の pin と、見出しが一語ずつ浮かぶ動き（設計書 §8。2026-12-17 の Task 7）。StoryChapter.astro の <script> が onPage の中で呼ぶ。
//
// 出典: React Bits「ScrollReveal」（https://reactbits.dev/text-animations/scroll-reveal。registry の ScrollReveal-TS-TW。2026-12-17 に取得）。
// React の部品は取り込まず、GSAP の組み方（gsap.matchMedia の中で、state.p を scrub の ScrollTrigger で 0→1 に動かし、
// onUpdate で語ごとの t を出して不透明度と位置を塗る。後始末は matchMedia の revert）を素の TypeScript に写した。
// こちらで変えた所には // a11y:・// perf: の印を付ける。
//
// - 章の頭（[data-pin]）を止めるのは CSS の sticky（story.css の .chapter-pin。2026-12-20 の Task 16a）。止める長さは lib/pin.ts の pinDistance
//   （画面の高さの 1 倍。スマートフォンは 0.5 倍）で、最初の描画の前に StoryChapter.astro のスクリプトが --story-pin-reserve に入れる。止める位置はヘッダー（SiteHeader）の下端。
//   前は ScrollTrigger の pin で止めていたが、留め始めと留め終わりに頭を position: fixed と元の位置の間で付け替えるので、そのたびに
//   layout-shift に数えられた（スクロールを通した CLS がトップで 3.5・/services/ で 2.1。1 章あたり約 1.2）。ここで作るのは見出しの浮かび（scrub）だけ。
//   作るのは最初の描画の後、画面の近くの章から（initChapters の perf の注）。
// - 見出しの h2 はそのまま（読み上げはこの 1 回）。一語ずつの span は、h2 の後ろに置く見た目の層（aria-hidden="true"）にだけ作り、
//   h2 は見た目だけ隠す（chapter-head--split。story.css）。
// - reduced-motion（a11y の prefersReducedMotion と同じ判定）では pin も分割もしない。見出しは最初から不透明（gsap.matchMedia の条件）。
//   途中で設定が変わったら matchMedia が元に戻す。JavaScript が無いときは h2 がそのまま見え、章は縦に並ぶ。
// - ページを移るとき（onPage の後始末）に、作った ScrollTrigger と見た目の層を外す（漏れの検査: atelier の stats().scrollTriggers）。
// - 章を作った後に refresh し、移るはずの位置（戻る・進むの残った位置・# の的。page-transition の scroll-intent）へ移り直す（2026-12-17 の修正ラウンド 1。
//   当時は pin の枠〈pin-spacer〉を足して中身が動いたため。sticky にした後も、フォントなどで位置が変わったときのために残す）。
// - 中身の高さが変わったら（フォントの読み込み・遅れて出る画像・<details> の開閉）、main を ResizeObserver で見張って refresh する。
//   ScrollTrigger が自分で計算し直すのは load・resize・visibilitychange だけなので、放っておくと下の章の pin の始まりが古いまま残る。
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { setScrollTriggerCounter } from "@/modules/atelier/client";
// perf: a11y の公開口（client.ts）は React の部品も出すので、判定の関数だけを lib から直接読む（章の束に React を入れない）
import { prefersReducedMotion } from "@/modules/a11y/lib/reduced-motion";
import {
  applyScrollIntent,
  takeScrollIntent,
} from "@/modules/page-transition/client";
import { aheadRootMargin, chaptersToStart } from "../lib/lazy";
import { pinDistance } from "../lib/pin";

gsap.registerPlugin(ScrollTrigger);
// perf: GSAP の ticker は、動きが無くなっても autoSleep のフレーム数（既定 120。約 2 秒）ごとにしか眠るかを確かめない。
// スクロールを止めた後も 2 秒ほど rAF が回り続けるので、6 フレーム（約 0.1 秒）ごとに確かめる（このページで GSAP を読むのはこのモジュールだけ）
gsap.config({ autoSleep: 6 });
// 漏れの検査（e2e の 50 往復）が ScrollTrigger の数を読めるようにする。GSAP はこのモジュールを読むページ（章のあるページ）でだけ読む
setScrollTriggerCounter(() => ScrollTrigger.getAll().length);

// ---------------------------------------------------------------------------------------------------------------------------
// ScrollTrigger を動かすのは、章の ScrollTrigger がある間だけ（2026-12-18 の Task 10 の修正ラウンド 1）。
//
// GSAP 3.15.0 の ScrollTrigger は enable()（registerPlugin の中でも呼ばれる）から disable() まで、
// - 自分をもう一度頼むだけの空の rAF（_rafBugFix。dist/ScrollTrigger.js の 758 行）を 60Hz で回し続け、
// - 250ms ごとの見回り（_sync。1066 行。scroll の event を取りこぼしたときに位置を合わせ直す。そのたびに rAF を 1 つ頼む）を回す。
// 一度トップを開くと、ClientRouter で章の無いページへ移った後もそのまま回り続けていた（修正ラウンド 1 の Important 1）。
// そこで、読み込んだ時点で止め（disable）、章を組み立てる直前に動かし（enable）、ページを離れるときにまた止める。
//
// 見回り（_sync）は、動かすたびに止め直す（stopSyncInterval）。章の位置は scroll の event（各フレーム）で追え、WebKit（Playwright 1.64 の
// webkit-2368。Linux。iPhone 15 の画面）で、1 フレームに画面 2 枚ぶんずつの速いスクロール（下へ・上へ・pin の途中への着地）と
// 1 フレームの中の連打の後、止まって 2 フレームの時点と 0.6 秒後で、pin と scrub が scroll の位置と食い違わないことを確かめた
// （e2e/flows/story-webkit.spec.ts。2026-12-18）。止めないと、章のあるページで止まっていても 1 秒に 4 回 rAF が走り、
// 「止まっているときは rAF が回らない」の検査（e2e/a11y/motion*.spec.ts）が章のあるページで成り立たない。iOS の実機では確かめていない。
// ---------------------------------------------------------------------------------------------------------------------------
let running = true;

/** 見回り（_sync）を止める。GSAP 3.15.0 の config は新しい interval の ID を捨てる作り（2761 行。_syncInterval に ms の値を入れる）なので、
 *  作られた interval の ID をここで受け取って消す（発火しない interval を enable のたびに残さない）。
 *  ms の値は、disable の clearInterval(_syncInterval) がほかの timer の ID と重ならないよう、ID が届かない上限にする */
function stopSyncInterval() {
  const original = window.setInterval;
  let made: number | undefined;
  window.setInterval = ((
    handler: TimerHandler,
    timeout?: number,
    ...rest: unknown[]
  ) => {
    made = original(handler, timeout, ...rest);
    return made;
  }) as typeof window.setInterval;
  try {
    ScrollTrigger.config({ syncInterval: 2_147_483_647 });
  } finally {
    window.setInterval = original;
  }
  if (made !== undefined) window.clearInterval(made);
}

/** 章を組み立てる直前に呼ぶ（止めていたら動かし、見回りを止め直す） */
function runScrollTrigger() {
  if (running) return;
  running = true;
  ScrollTrigger.enable();
  stopSyncInterval();
}

/** 章の ScrollTrigger が無くなったら呼ぶ（空の rAF と見回りを止める） */
function stopScrollTrigger() {
  if (!running) return;
  running = false;
  ScrollTrigger.disable();
}

// 読み込んだ時点（registerPlugin の enable）の分を止める。章を組み立てるときに動かす
stopScrollTrigger();

/** 章の印（StoryChapter.astro） */
export const CHAPTER_SELECTOR = "[data-chapter]";
/** 分割した見た目の層を持つ章の頭に付ける class（h2 を見た目だけ隠す） */
export const SPLIT_CLASS = "chapter-head--split";
/**
 * 章の頭の下に、止める長さの場所を取っておく印（html に付く。StoryChapter.astro の最初の描画の前の小さなスクリプトが付ける）。
 * この印があるときだけ、頭が CSS の sticky で留まる（story.css）。2026-12-20（Task 16a）から、章を作っても場所は外さない
 */
export const RESERVE_ATTR = "data-story-pin-reserve";
/** 取っておく長さ（px。lib/pin.ts の pinDistance と同じ値） */
export const RESERVE_VAR = "--story-pin-reserve";
/** 章を作った頭の印（見出しの浮かびを作った章。e2e が数える） */
export const LIVE_ATTR = "data-pin-live";

/** 語が浮かび切るまでの、1 語あたりの割合（ScrollReveal の SCRUB_SPAN） */
const SCRUB_SPAN = 0.5;
/** 語ごとのずれ（ScrollReveal の stagger の既定 0.05） */
const STAGGER = 0.05;
// a11y: 浮かぶ前の不透明度。ScrollReveal の既定は 0.1 だが、浮かぶ前も大きな文字の 3:1 を全段階で保つ値にした
// （白の文字は navy.900〜700 の地で、navy.800 の文字は neutral.0・50 の地で 3:1 以上。e2e/flows/story.spec.ts の axe）
const BASE_OPACITY = 0.55;
/** 浮かぶ前に下へずらす量（px。ScrollReveal の baseOffset） */
const BASE_OFFSET = 12;
// a11y: ScrollReveal の blur（既定 4px）は使わない。ぼかした文字は読めない時間を作るため

const clamp01 = (value: number) => Math.min(Math.max(value, 0), 1);

/** 1 語を塗る（ScrollReveal の paintPiece の fade と baseOffset の部分だけ） */
const paintPiece = (piece: HTMLElement, t: number) => {
  const lift = BASE_OFFSET * (1 - t);
  piece.style.opacity =
    t >= 1 ? "" : (BASE_OPACITY + (1 - BASE_OPACITY) * t).toFixed(3);
  piece.style.transform = lift ? `translateY(${lift.toFixed(2)}px)` : "";
};

/** 見た目の層を作る（h2 の後ろ。aria-hidden）。語の span を返す */
function buildVisual(head: HTMLElement, heading: HTMLElement) {
  const visual = document.createElement("div");
  visual.className = "chapter-heading chapter-heading--visual";
  visual.setAttribute("aria-hidden", "true");
  visual.dataset.chapterVisual = "";
  const pieces: HTMLElement[] = [];
  // a11y: ScrollReveal は text.split(/(\s+)/) で空白ごとに分けるが、和文は空白で区切らない。
  // 2026-12-18 19:25（Task 10C の Step 4c）: 分け方はビルドのときに決めた h2 の文節の span（.chapter-phrase。StoryChapter.astro が BudouX で分ける）を
  //       そのまま写す（ブラウザで分け直さない）。1 つの文節が 1 つの浮かぶ単位。文節の間の <wbr> と空白も写す（折り返す所が h2 と同じになる）
  for (const node of [...heading.childNodes]) {
    if (
      node instanceof HTMLElement &&
      node.classList.contains("chapter-phrase")
    ) {
      const piece = document.createElement("span");
      piece.className = "chapter-word chapter-phrase";
      piece.dataset.piece = "";
      piece.textContent = node.textContent;
      pieces.push(piece);
      visual.append(piece);
    } else if (node instanceof HTMLElement && node.localName === "wbr") {
      visual.append(document.createElement("wbr"));
    } else if (node.nodeType === Node.TEXT_NODE) {
      // 空白（と、span の外に置いた文字）はそのまま。改行だけの空白は 1 つの空白にしない（Astro の組みの改行）
      const text = node.textContent ?? "";
      if (text.trim() || /^ +$/u.test(text)) visual.append(text);
    }
  }
  heading.after(visual);
  head.classList.add(SPLIT_CLASS);
  return { visual, pieces };
}

/** 1 章ぶんの見た目の層と、語を塗る関数（書き込みだけ。位置は読まない） */
function prepareHead(head: HTMLElement) {
  const heading = head.querySelector<HTMLElement>("h2");
  if (!heading) return null;
  const { visual, pieces } = buildVisual(head, heading);
  const last = pieces.map(() => -1);
  const state = { p: 0 };
  const total = SCRUB_SPAN + Math.max(0, pieces.length - 1) * STAGGER;
  const render = () => {
    const at = state.p * total;
    pieces.forEach((piece, index) => {
      const t = clamp01((at - index * STAGGER) / SCRUB_SPAN);
      if (t === last[index]) return;
      last[index] = t;
      paintPiece(piece, t);
    });
  };
  pieces.forEach((piece) => {
    // perf: 語が多いときは will-change を付けない（ScrollReveal と同じ 80 語の境目）
    piece.style.willChange = pieces.length > 80 ? "" : "opacity, transform";
  });
  render();
  return {
    head,
    state,
    render,
    undo: () => {
      visual.remove();
      head.classList.remove(SPLIT_CLASS);
    },
  };
}

/**
 * perf: 最初の描画の後まで待つ（二重の rAF の後、手の空いたとき。requestIdleCallback の無い Safari は二重の rAF の後すぐ）。
 * 2026-12-18（Task 10C。Task 10 の修正ラウンド 1 の Minor 1）: 待っている間に読む人が動かし始めたら（最初の scroll・wheel・touchstart・
 * pointerdown・keydown）、待たずにすぐ組み立てる。requestIdleCallback は最長 1.5 秒待つので、読み込み直後に速くスクロールすると、
 * 取っておいた場所（まだ止まらない頭の下の地の色だけの帯）が見えていた。
 * 戻り値で取りやめる
 */
function afterFirstPaint(run: () => void): () => void {
  let frame = 0;
  let idle = 0;
  let done = false;
  const EARLY = [
    "scroll",
    "wheel",
    "touchstart",
    "pointerdown",
    "keydown",
  ] as const;
  const stopEarly = () => {
    for (const type of EARLY) window.removeEventListener(type, early, true);
  };
  const cancel = () => {
    done = true;
    stopEarly();
    if (frame) window.cancelAnimationFrame(frame);
    if (idle) window.cancelIdleCallback?.(idle);
    frame = 0;
    idle = 0;
  };
  const go = () => {
    if (done) return;
    cancel();
    run();
  };
  function early() {
    go();
  }
  for (const type of EARLY)
    window.addEventListener(type, early, { capture: true, passive: true });
  frame = window.requestAnimationFrame(() => {
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      if (done) return;
      if (typeof window.requestIdleCallback === "function") {
        idle = window.requestIdleCallback(
          () => {
            idle = 0;
            go();
          },
          { timeout: 1_500 },
        );
      } else go();
    });
  });
  return cancel;
}

/**
 * root の中の章（[data-chapter]）の見出しを一語ずつ浮かべる（頭を留めるのは CSS の sticky）。戻り値で外す（ScrollTrigger・見た目の層）。
 * 章が無い・reduced-motion のときは何もしない（ScrollTrigger も止めたまま）。
 *
 * perf（2026-12-18 の Task 10 の修正ラウンド 1。トップの LCP が 7 秒台になっていた）:
 * - 移るはずの位置が無く（# ・戻る・進む・再読み込みでない）、ページの先頭にいるときは、最初の描画の後に組み立てる。
 *   それまでは静的な状態（JS の無いときと同じ。見出しはそのまま見え、章は縦に並ぶ）。
 *   移るはずの位置があるとき・すでに下にいるときは、すぐ組み立てる（描いた後に上へ枠を足すと、画面が跳ねて見えるため）。
 * - 最初は lib/lazy.ts の chaptersToStart の章（画面より上と、画面の下から 1 画面先まで）だけを作り、下の章は近づいたときに作る。
 * - 1 回に作る章の書き込み（見た目の層・語の初めの塗り）を先にまとめてから ScrollTrigger を作る（作るたびに GSAP が位置を読むので、
 *   読み書きを章ごとに交互にしない）。上端の位置は 1 回で読む。
 */
export function initChapters(root: ParentNode = document): () => void {
  const heads = Array.from(
    root.querySelectorAll<HTMLElement>(`${CHAPTER_SELECTOR} [data-pin]`),
  );
  if (heads.length === 0 || prefersReducedMotion()) {
    // 動きを減らす設定では pin を作らないので、StoryChapter の最初の描画の前に取っておいた場所も外す
    document.documentElement.removeAttribute(RESERVE_ATTR);
    stopScrollTrigger();
    // 2026-12-19（Task 11）: 読み込みの registerPlugin（enable）が頼んだ 0.5 秒の delayedCall（GSAP 3.15.0 の dist/ScrollTrigger.js の 2705 行。
    // 起動中の印を外すだけ）のために、GSAP の ticker が読み込みの後 0.5 秒ほど rAF を回していた（動かすものは無い。料金〈B〉のスマホの
    // 「reduced-motion で rAF の増分が 0」とトップの同じ検査が落ちていた）。章を作らないときは ticker を眠らせる。
    // 新しい tween を作れば GSAP が自分で起こす（gsap.js の Animation の constructor の _ticker.wake()）ので、ほかの部品の動きは止めない
    if (prefersReducedMotion()) gsap.ticker.sleep();
    return () => {};
  }
  const intent = takeScrollIntent();
  let disposed = false;
  let teardown: (() => void) | null = null;
  const begin = () => {
    if (!disposed) teardown = startChapters(heads, intent);
  };
  const urgent = intent.kind !== "none" || window.scrollY > 0;
  let cancel: () => void = () => {};
  if (urgent) begin();
  else cancel = afterFirstPaint(begin);

  return () => {
    disposed = true;
    cancel();
    teardown?.();
    teardown = null;
    stopScrollTrigger();
  };
}

/** 章を組み立てる（initChapters から。最初の描画の後か、すぐ）。戻り値で外す */
function startChapters(
  heads: HTMLElement[],
  intent: ReturnType<typeof takeScrollIntent>,
): () => void {
  runScrollTrigger();
  const header = document.querySelector<HTMLElement>("[data-site-header]");
  const headerHeight = () => header?.offsetHeight ?? 0;
  const sections = heads.map(
    (head) => head.closest<HTMLElement>(CHAPTER_SELECTOR) ?? head,
  );
  const mm = gsap.matchMedia();
  let disposed = false;
  let appliedY: number | null = null;
  let intentDone = false;

  /**
   * 読む人が見ている中身の位置を読む関数（上に枠が足されると押し下げられ、下に足されても動かないもの）。
   * 固定のヘッダーのすぐ下から画面の下端へ、4 分の 1 画面ずつ点を下ろし、最初に見つかった main の中の要素
   * （pin の頭と、頭を含む章の箱と、取っておいた場所〈[data-pin-reserve]〉を除いた一番手前のもの。固定のヘッダー・同意のバナー・フッターは main の外なので選ばない）。
   * 画面の下端の点を選ぶと、その点より上の章に足した枠（作った章の頭の下）で押し下げられた分まで戻してしまい、読んでいた所が画面の外へ出る。
   * 点が main より下（フッター）なら、main の下端（main の中の枠がすべて上にある）。どれも無ければ null
   */
  const probe = (): (() => number) | null => {
    // # の的が画面の中にあれば、的を動かさない（ページの中の # で章へ跳んだ直後に、その章の枠を作るとき。
    // Astro の Router はページの中の # を pushState で移すので hashchange が来ない。的の上端を基準にする）
    const raw = location.hash.slice(1);
    if (raw) {
      let id = raw;
      try {
        id = decodeURIComponent(raw);
      } catch {
        // 符号のほどけない # は、そのままの文字を的の名前にする
      }
      const target = document.getElementById(id);
      const top = target?.getBoundingClientRect().top;
      if (target && top !== undefined && top >= 0 && top < window.innerHeight)
        return () => target.getBoundingClientRect().top;
    }
    const main = document.querySelector("main");
    if (!main) return null;
    const height = window.innerHeight;
    const top = Math.min(Math.max(headerHeight(), 0) + 2, height - 2);
    const mainBottom = main.getBoundingClientRect().bottom;
    for (let step = 0; step <= 4; step++) {
      const y = Math.min(top + ((height - top) * step) / 4, height - 2);
      if (mainBottom <= y) return () => main.getBoundingClientRect().bottom;
      const hit = document.elementsFromPoint(window.innerWidth / 2, y).find(
        (el) =>
          el !== main &&
          main.contains(el) &&
          !el.closest("[data-pin]") &&
          !el.querySelector("[data-pin]") &&
          // 2026-12-18 19:25（Task 10C の Step 4c。見出しの見切れの 1）: 取っておいた場所（[data-pin-reserve]）は基準にしない。
          // この空の要素は枠（[data-pin-track]）の中で、sticky で留まる頭の後ろに止める長さの分だけ伸びている（2026-12-20 の Task 16a。
          // story.css）。これに合わせると止める長さの分だけ余計に下へ送り、章の先頭へ跳んだ直後に頭がヘッダーの下に潜る（05・06。e2e の「見出しの見切れ」）
          !el.closest("[data-pin-reserve]"),
      );
      if (hit) return () => hit.getBoundingClientRect().top;
    }
    return null;
  };
  /** 中身が動いた分だけスクロールを合わせる */
  const keep = (read: () => number, before: number) => {
    const shift = read() - before;
    if (Math.abs(shift) > 0.5)
      window.scrollBy({ top: shift, behavior: "instant" });
  };

  // 画面の大きさが替わったら、まだ作っていない章の取っておく長さも合わせる（計算し直しの前）。下の no-preference でも使う
  const syncReserve = () => {
    const root = document.documentElement;
    const value = `${pinDistance(window.innerWidth, window.innerHeight)}px`;
    if (root.style.getPropertyValue(RESERVE_VAR) !== value)
      root.style.setProperty(RESERVE_VAR, value);
  };

  mm.add("(prefers-reduced-motion: no-preference)", (context) => {
    // 2026-12-20（最終レビュー。台帳 404）: 読んでいる途中で動きを減らす設定から戻ったとき、reduce 側が外した印を付け直す
    // （付け直さないと、そのページの間は頭が留まらない）。最初の組み立てでは StoryChapter の最初の描画の前のスクリプトが付けたままなので変わらない
    if (!document.documentElement.hasAttribute(RESERVE_ATTR)) {
      syncReserve();
      document.documentElement.setAttribute(RESERVE_ATTR, "");
    }
    const undo: (() => void)[] = [];
    const created = new Set<number>();

    /** 番号の章を作る（まだのものだけ。文書の順）。作ったら true */
    const build = (indexes: Iterable<number>) => {
      const todo = [...new Set(indexes)]
        .filter((index) => !created.has(index))
        .sort((a, b) => a - b);
      if (todo.length === 0) return false;
      for (const index of todo) created.add(index);
      context.add(() => {
        // 書き込みを先にまとめる（見た目の層・語の初めの塗り）。頭を留めるのは CSS の sticky で、場所は取ったままなので、中身は動かない
        const parts = todo.map((index) => {
          heads[index].setAttribute(LIVE_ATTR, "");
          return { index, part: prepareHead(heads[index]) };
        });
        for (const { index, part } of parts) {
          const head = heads[index];
          undo.push(() => head.removeAttribute(LIVE_ATTR));
          if (part) undo.push(part.undo);
        }
        // 次に ScrollTrigger を作る（GSAP が位置を読む）
        const distance = () =>
          pinDistance(window.innerWidth, window.innerHeight);
        for (const { index, part } of parts) {
          if (!part) continue;
          // ScrollReveal の scrub の組み方。頭が sticky で留まっている間（枠の上端がヘッダーの下端に来てから、止める長さの分）に浮かべる。
          // 位置を測るのは枠（.chapter-pin）。留まっている頭の位置は、留まっている間はスクロールで変わらないので、計算し直しの時点によって狂う
          const track =
            part.head.closest<HTMLElement>("[data-pin-track]") ?? part.head;
          gsap.to(part.state, {
            p: 1,
            ease: "none",
            onUpdate: part.render,
            scrollTrigger: {
              trigger: track,
              start: () => `top top+=${headerHeight()}`,
              // 止める長さが 0（高さの無い画面）のときは、頭が上端に来た時点で浮かび切る
              end: () => `+=${Math.max(distance(), 1)}`,
              scrub: true,
              invalidateOnRefresh: true,
              // 後から上の章を作っても（# で下へ跳んだ後に戻る）、計算し直すときは文書の上の章から（上の枠が下の章の位置を決める）
              refreshPriority: -index,
              // 計算し直し（refresh）の中で進みを合わせるときは onUpdate が呼ばれない（GSAP 3.15.0 の ScrollTrigger.js 2326 行。
              // 計算し直しの間は events を抑える）。読む人が通り過ぎた後に作った章・# や戻るで跳んだ先の章が、
              // 進み 1 なのに浮かぶ前の色のまま残らないよう、計算し直しの後にも塗る
              onRefresh: part.render,
            },
          });
        }
      });
      return true;
    };

    // 最初に作る章: 画面より上と、画面の下から 1 画面先まで（上端は 1 回で読む）。
    // 移るはずの位置（# の的・戻る・進むの残った位置）があるときは、今の位置ではなくその位置で数える（最初の文書では、ブラウザが
    // # の的へ移る前にここへ来ることがある。的の章とその上の章を先に作っておかないと、後から足す枠で的が画面から押し出される）
    const y = window.scrollY;
    const target =
      intent.kind === "hash" ? document.getElementById(intent.id) : null;
    const tops = sections.map(
      (section) => section.getBoundingClientRect().top + y,
    );
    const focusY =
      intent.kind === "restore"
        ? Math.max(intent.y, y)
        : target
          ? target.getBoundingClientRect().top + y
          : y;
    // 移るはずの位置が無いのに下にいる（最初の描画の後を待つ間に読む人が動かした）ときは、上に足す枠の分だけ合わせる
    const anchor = intent.kind === "none" && y > 0 ? probe() : null;
    const before = anchor?.() ?? 0;
    build(chaptersToStart(tops, focusY, window.innerHeight));
    // 枠を足した文書で位置を計算し直し、ClientRouter が先に移した位置（枠の無い文書での位置）から、移るはずの位置へ移り直す
    ScrollTrigger.refresh();
    if (!intentDone) {
      intentDone = true;
      appliedY = applyScrollIntent(intent);
    }
    if (anchor) keep(anchor, before);

    // 残りの章は、画面の下から 1 画面先に入ったときに作る。場所は取ってあるので（RESERVE_ATTR）中身は動かないが、念のため、
    // 読む人が見ている中身（probe）が動いたら、その分だけスクロールを合わせる
    const pending = new Set<number>();
    // IntersectionObserver の知らせは、1 回の呼び出しにその時の章がまとめて入るので、その場で作る
    // （rAF に回さない。3D の層が重い端末では 1 フレームが長く、待っている rAF が止まっている間の数に入る）
    const flush = () => {
      if (disposed || pending.size === 0) return;
      const anchor = probe();
      const before = anchor?.() ?? 0;
      // 近づいた章より上で、まだ作っていない章もいっしょに作る（最初に作る章と同じ「画面より上はすべて」の決まり）。
      // 一気に下へ跳ぶ（# のリンク・最下部へ・速いフリック）と、間の章は画面の近くを通らず、IntersectionObserver が知らせない
      const last = Math.max(...pending);
      const built = build(
        sections.map((_, index) => index).filter((index) => index <= last),
      );
      pending.clear();
      if (built && anchor) keep(anchor, before);
      // 2026-12-20（Task 16a）: 作った章の進みを、次のフレームの計算し直しで今の位置に合わせる（onRefresh で語を塗る）。
      // pin で留めていた間は、GSAP が pin の ScrollTrigger を作るたびに次のフレームで全体を計算し直していた（_queueRefreshAll）。
      // それが無いと、一気に下へ跳んで止まったとき、通り過ぎた後に作った章の語が浮かぶ前の色のまま残る（e2e/flows/story-webkit.spec.ts）
      if (built) refreshSoon();
    };
    const io =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const index = sections.indexOf(entry.target as HTMLElement);
                if (index < 0 || created.has(index)) continue;
                pending.add(index);
                io?.unobserve(entry.target);
              }
              flush();
            },
            { rootMargin: aheadRootMargin() },
          );
    sections.forEach((section, index) => {
      if (!created.has(index)) io?.observe(section);
    });
    // IntersectionObserver の無い環境では、残りもここで作る
    if (!io && build(sections.map((_, index) => index)))
      ScrollTrigger.refresh();

    // matchMedia の revert が、この中で作った tween と ScrollTrigger を外したあとに呼ぶ
    return () => {
      io?.disconnect();
      pending.clear();
      for (const fn of undo) fn();
    };
  });

  // 動きを減らす設定に替わったら、取っておいた場所も外す（章は縦に並ぶだけになる）
  mm.add("(prefers-reduced-motion: reduce)", () => {
    document.documentElement.removeAttribute(RESERVE_ATTR);
  });
  ScrollTrigger.addEventListener("refreshInit", syncReserve);

  // 中身の高さが変わったら、次のフレームでまとめて計算し直す。最初の通知（見張り始め）は飛ばす
  let frame = 0;
  let first = true;
  const refreshSoon = () => {
    if (frame) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      if (!disposed) ScrollTrigger.refresh();
    });
  };
  const observer =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => {
          if (first) {
            first = false;
            return;
          }
          refreshSoon();
        });
  observer?.observe(document.querySelector("main") ?? document.body);

  // フォント（Noto Sans JP の分割）が後から揃うと行の高さが変わる。揃ったら計算し直し、
  // 移り直した後で読む人がまだ動かしていなければ、もう一度移るはずの位置へ合わせる
  document.fonts?.ready.then(() => {
    if (disposed) return;
    ScrollTrigger.refresh();
    if (appliedY !== null && window.scrollY === appliedY)
      applyScrollIntent(intent);
  });

  return () => {
    disposed = true;
    ScrollTrigger.removeEventListener("refreshInit", syncReserve);
    observer?.disconnect();
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    mm.revert();
  };
}
