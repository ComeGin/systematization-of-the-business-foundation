// 出典: React Bits「Shuffle」（同じフォルダの Shuffle.tsx。2026-12-18 にレジストリの JSON から写した原本）。
// 著作権表示と許諾文（MIT + Commons Clause。Copyright (c) 2026 David Haz）は vendor/react-bits/LICENSE.md。
// a11y・性能・色のための変更には「// a11y:」「// perf:」「// token:」の印を付ける（計画書 P-10）。
//
// 2026-12-19（Task 10C の修正 1。レビューの Important 1）: 章の頭の飾りの番号（2 桁）のために、章ごとに Shuffle の island を 1 つずつ置いていた（トップで 8 つ）。
// 島の数・水和・GSAP の読み込みがトップの TBT とページの入れ替えを重くしたので、使っている形（effect="slide"・shuffleDirection="right"・
// shuffleTimes 1・scrambleCharset なし・animationMode "evenodd"・triggerOnce・hover では動かさない）だけを、サーバーの HTML の文字に当てる
// DOM の関数として写した（sections/react-bits/ShuffleNumber.astro の script が呼ぶ。React も GSAP も読まない）。
//
// 原本から写した動き（値は原本の既定と、前の ShuffleNumberIsland が渡していた値）:
// - 1 文字ずつ、幅を測った overflow: hidden の箱（wrap）に入れ、中の帯（inner）に [元の文字・入れ替えの文字・元の文字の写し] を横に並べる（原本の build と fillStrip）。
//   帯を「-(入れ替えの数 + 1) × 文字の幅」から 0 へ滑らせる（shuffleDirection="right" は forward。原本の cell.from・cell.to）。
// - 入れ替えの文字は scrambleCharset が無いので元の文字と同じ（原本の pick）。見た目は、同じ数字が左から 2 つ分すべり込んで止まる。
// - 1 文字の時間 0.35 秒・緩急は power3.out（CSS の cubic-bezier(0.215, 0.61, 0.355, 1)）。
// - 始まりの遅れは原本の evenodd: 奇数番目の文字が先（i の半分 × 0.03 秒）、偶数番目は (0.35 ＋ (奇数の数 − 1) × 0.03) × 0.7 秒から 0.03 秒ずつ。
//   2 桁なら 2 文字目が 0 秒、1 文字目が 0.245 秒から動き、0.6 秒以内に止まる。
// - 終わったら帯を外し、元の文字だけに戻す（原本の settle）。
// - きっかけは画面に入ったとき 1 回だけ（原本の ScrollTrigger の start「top 90%-=100px」・once。ここでは IntersectionObserver の下の余白 -15%）。
//
// 原本との違い:
// - a11y: 動く前（JS が無い・画面に入る前）も文字はそのまま見えている（原本は ready まで invisible。前の island と同じ判断）。
// - a11y: 動きを減らす設定では何もしない（原本の respectReducedMotion）。明るさ・色は変えない（文字が横に滑るだけ。1 秒に 3 回を超えて明るさが変わらない）。
// - perf: GSAP の timeline の代わりに Web Animations API（element.animate）。全部の番号を 1 つの IntersectionObserver で見張る。
// - 飾りの番号なので、置く側（editorial の ChapterHead）が aria-hidden の中に置く。帯の写しは読み上げに出ない。

const DURATION_MS = 350;
const STAGGER_S = 0.03;
/** power3.out（GSAP）と同じ曲線 */
const EASING = "cubic-bezier(0.215, 0.61, 0.355, 1)";
/** 原本の shuffleTimes（入れ替えの数） */
const ROLLS = 1;

/** 原本の startOffsets（animationMode "evenodd"）。秒 */
export function evenOddOffsets(
  count: number,
  duration = DURATION_MS / 1000,
  stagger = STAGGER_S,
): number[] {
  const odd = Math.floor(count / 2);
  const evenStart = odd ? (duration + Math.max(0, odd - 1) * stagger) * 0.7 : 0;
  return Array.from({ length: count }, (_, i) =>
    i % 2 === 1 ? Math.floor(i / 2) * stagger : evenStart + (i / 2) * stagger,
  );
}

/** 1 つの番号を 1 回だけ滑らせる。戻り値で途中でも元の文字に戻す */
function play(el: HTMLElement): () => void {
  const text = el.textContent ?? "";
  const chars = [...text];
  if (chars.length === 0) return () => {};
  // 原本の build: 1 文字ずつ測る（測るために、まず文字を inline-block の span に分ける）
  const origs = chars.map((ch) => {
    const span = document.createElement("span");
    span.textContent = ch;
    span.style.display = "inline-block";
    return span;
  });
  el.replaceChildren(...origs);
  const widths = origs.map((span) => span.getBoundingClientRect().width);
  const offsets = evenOddOffsets(chars.length);
  const animations: Animation[] = [];
  origs.forEach((orig, i) => {
    const w = widths[i];
    if (!w) return;
    const wrap = document.createElement("span");
    Object.assign(wrap.style, {
      display: "inline-block",
      overflow: "hidden",
      width: `${w}px`,
      verticalAlign: "bottom",
    });
    const inner = document.createElement("span");
    Object.assign(inner.style, {
      display: "inline-block",
      whiteSpace: "nowrap",
      willChange: "transform",
    });
    Object.assign(orig.style, { width: `${w}px`, textAlign: "center" });
    // 原本の fillStrip（forward）: [元の文字, 入れ替え × ROLLS, 元の文字の写し]
    const strip = [orig];
    for (let k = 0; k < ROLLS + 1; k++)
      strip.push(orig.cloneNode(true) as HTMLSpanElement);
    orig.replaceWith(wrap);
    wrap.append(inner);
    inner.append(...strip);
    const span = (ROLLS + 1) * w;
    animations.push(
      inner.animate(
        [
          { transform: `translate3d(${-span}px, 0, 0)` },
          { transform: "translate3d(0, 0, 0)" },
        ],
        {
          duration: DURATION_MS,
          delay: offsets[i] * 1000,
          easing: EASING,
          fill: "backwards",
        },
      ),
    );
  });
  let settled = false;
  // 原本の settle: 帯を外し、元の文字だけに戻す（restore が false のときは止めるだけ。捨てる要素の文字は書き戻さない）
  const settle = (restore = true) => {
    if (settled) return;
    settled = true;
    for (const animation of animations) animation.cancel();
    if (restore) el.textContent = text;
  };
  Promise.all(animations.map((animation) => animation.finished)).then(
    settle,
    () => {},
  );
  return settle;
}

/** mountShuffleNumbers の後始末に渡す。leaving はページを去るとき（page-transition の onPage の PageCleanupInfo と同じ形） */
export type ShuffleCleanupInfo = { leaving?: boolean };

/**
 * 章の番号（[data-shuffle-number]）を画面に入ったときに 1 回だけ入れ替える（sections/react-bits/ShuffleNumber.astro の script が onPage で呼ぶ）。
 * 戻り値は後始末（見張りを外し、途中の番号を止める。leaving でなければ元の文字に戻す。
 * 2026-12-19 の修正 2: ページを去るときは要素ごと捨てられるので、文字を書き戻さない）。
 */
export function mountShuffleNumbers(roots: readonly HTMLElement[]): (info?: ShuffleCleanupInfo) => void {
  // a11y: 動きを減らす設定では何もしない（原本の respectReducedMotion）
  if (
    roots.length === 0 ||
    !window.matchMedia("(prefers-reduced-motion: no-preference)").matches
  )
    return () => {};
  const running = new Set<(restore?: boolean) => void>();
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        io.unobserve(entry.target);
        const settle = play(entry.target as HTMLElement);
        running.add(settle);
      }
    },
    { rootMargin: "0px 0px -15% 0px", threshold: 0.1 },
  );
  for (const root of roots) io.observe(root);
  return (info) => {
    io.disconnect();
    for (const settle of running) settle(!info?.leaving);
    running.clear();
  };
}
