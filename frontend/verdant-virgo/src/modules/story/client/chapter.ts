// 章の頭の pin と、見出しが一語ずつ浮かぶ動き（設計書 §8。2026-12-17 の Task 7）。StoryChapter.astro の <script> が onPage の中で呼ぶ。
//
// 出典: React Bits「ScrollReveal」（https://reactbits.dev/text-animations/scroll-reveal。registry の ScrollReveal-TS-TW。2026-12-17 に取得）。
// React の部品は取り込まず、GSAP の組み方（gsap.matchMedia の中で、state.p を scrub の ScrollTrigger で 0→1 に動かし、
// onUpdate で語ごとの t を出して不透明度と位置を塗る。後始末は matchMedia の revert）を素の TypeScript に写した。
// こちらで変えた所には // a11y:・// perf: の印を付ける。
//
// - 章の頭（[data-pin]）は ScrollTrigger の pin で止める。止める長さは lib/pin.ts の pinDistance（画面の高さの 1 倍。スマートフォンは 0.5 倍）。
//   止める位置はヘッダー（固定。SiteHeader）の下端。
// - 見出しの h2 はそのまま（読み上げはこの 1 回）。一語ずつの span は、h2 の後ろに置く見た目の層（aria-hidden="true"）にだけ作り、
//   h2 は見た目だけ隠す（chapter-head--split。story.css）。
// - reduced-motion（a11y の prefersReducedMotion と同じ判定）では pin も分割もしない。見出しは最初から不透明（gsap.matchMedia の条件）。
//   途中で設定が変わったら matchMedia が元に戻す。JavaScript が無いときは h2 がそのまま見え、章は縦に並ぶ。
// - ページを移るとき（onPage の後始末）に、作った ScrollTrigger と見た目の層を外す（漏れの検査: atelier の stats().scrollTriggers）。
// - pin の枠（pin-spacer）は ClientRouter がスクロールの位置を決めた後に足すので、足した後に refresh し、移るはずの位置
//   （戻る・進むの残った位置・# の的。page-transition の scroll-intent）へ移り直す（2026-12-17 の修正ラウンド 1）。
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
import { pinDistance } from "../lib/pin";
import { splitWords } from "../lib/split";

gsap.registerPlugin(ScrollTrigger);
// 漏れの検査（e2e の 50 往復）が ScrollTrigger の数を読めるようにする。GSAP はこのモジュールを読むページ（章のあるページ）でだけ読む
setScrollTriggerCounter(() => ScrollTrigger.getAll().length);

/** 章の印（StoryChapter.astro） */
export const CHAPTER_SELECTOR = "[data-chapter]";
/** 分割した見た目の層を持つ章の頭に付ける class（h2 を見た目だけ隠す） */
export const SPLIT_CLASS = "chapter-head--split";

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
  // a11y: ScrollReveal は text.split(/(\s+)/) で空白ごとに分けるが、和文は空白で区切らないので splitWords（Intl.Segmenter の語）で分ける。
  //       空白は span にせず文字のまま置く（語の間の改行の位置を変えない）
  for (const word of splitWords(heading.textContent?.trim() ?? "")) {
    if (/^\s+$/u.test(word)) {
      visual.append(word);
      continue;
    }
    const piece = document.createElement("span");
    piece.className = "chapter-word";
    piece.dataset.piece = "";
    piece.textContent = word;
    pieces.push(piece);
    visual.append(piece);
  }
  heading.after(visual);
  head.classList.add(SPLIT_CLASS);
  return { visual, pieces };
}

/**
 * root の中の章（[data-chapter]）の頭を pin し、見出しを一語ずつ浮かべる。戻り値で外す（ScrollTrigger・見た目の層・pin の枠）。
 * 章が無い・reduced-motion のときは何もしない。
 */
export function initChapters(root: ParentNode = document): () => void {
  const heads = Array.from(
    root.querySelectorAll<HTMLElement>(`${CHAPTER_SELECTOR} [data-pin]`),
  );
  if (heads.length === 0 || prefersReducedMotion()) return () => {};
  const header = document.querySelector<HTMLElement>("[data-site-header]");
  const headerHeight = () => header?.offsetHeight ?? 0;
  const mm = gsap.matchMedia();

  mm.add("(prefers-reduced-motion: no-preference)", () => {
    const undo: (() => void)[] = [];
    for (const head of heads) {
      const heading = head.querySelector<HTMLElement>("h2");
      if (!heading) continue;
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
      const distance = () => pinDistance(window.innerWidth, window.innerHeight);
      // ScrollReveal の scrub の組み方。こちらは pin と同じ ScrollTrigger にまとめ、止まっている間に浮かべる
      gsap.to(state, {
        p: 1,
        ease: "none",
        onUpdate: render,
        scrollTrigger: {
          trigger: head,
          start: () => `top top+=${headerHeight()}`,
          end: () => `+=${distance()}`,
          // 止める長さが 0（高さの無い画面）のときは止めない
          pin: distance() > 0,
          pinSpacing: true,
          scrub: true,
          invalidateOnRefresh: true,
        },
      });
      undo.push(() => {
        visual.remove();
        head.classList.remove(SPLIT_CLASS);
      });
    }
    // matchMedia の revert が、この中で作った tween と ScrollTrigger（pin の枠を含む）を外したあとに呼ぶ
    return () => {
      for (const fn of undo) fn();
    };
  });

  // 枠を足した文書で位置を計算し直し、ClientRouter が先に移した位置（枠の無い文書での位置）から、移るはずの位置へ移り直す
  ScrollTrigger.refresh();
  const intent = takeScrollIntent();
  const appliedY = applyScrollIntent(intent);
  let disposed = false;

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
    if (appliedY !== null && window.scrollY === appliedY) applyScrollIntent(intent);
  });

  return () => {
    disposed = true;
    observer?.disconnect();
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    mm.revert();
  };
}
