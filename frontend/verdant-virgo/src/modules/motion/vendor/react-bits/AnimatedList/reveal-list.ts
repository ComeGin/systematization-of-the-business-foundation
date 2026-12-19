// 出典: React Bits「AnimatedList」（同じフォルダの AnimatedList.tsx。2026-12-18 にレジストリの JSON から写した原本）。
// 著作権表示と許諾文（MIT + Commons Clause。Copyright (c) 2026 David Haz）は vendor/react-bits/LICENSE.md。
// a11y・性能・色のための変更には「// a11y:」「// perf:」「// token:」の印を付ける（計画書 P-10）。
//
// 2026-12-19（Task 10C の修正 1。レビューの Important 1）: editorial の IndexList（罫線の一覧）は、行が順に現れるためだけに一覧の中身全体を
// AnimatedList の island で描いて水和していた（トップで 7 つ。本文が島の props にも JSON で入り、HTML に 2〜3 回出ていた）。
// 使っている形（semantics="list"・animation="slide"・animateOnce・stagger 0.08）の入りの動きだけを、サーバーの HTML の <li> に当てる
// DOM の関数として写した（sections/react-bits/AnimatedIndexList.astro の script が呼ぶ。React を読まない）。
//
// 原本から写した動き（AnimatedList.tsx の HIDDEN・SPRING・transition・reveal・gate）:
// - 隠れている行の姿は「下」（translate3d(0, 28px, 0) scale(0.98)・opacity 0）。
// - 一覧が画面に入ったら（IntersectionObserver。下の余白 -10%。原本の gate）、上の行から順に 0.08 秒ずつ遅らせて元の姿へ戻す。
// - 戻る動きは、transform 620ms のばねの曲線（CSS の linear()。対応しないブラウザは原本と同じ cubic-bezier(0.34, 1.4, 0.64, 1)）と、
//   opacity 300ms cubic-bezier(0.22, 1, 0.36, 1)。1 回だけ（animateOnce。もう一度画面に入っても隠さない）。
//
// 原本との違い・守ること（原本の 'list' に足してあった a11y の印と同じ判断）:
// - a11y: 最初の HTML（JS が無い・この関数が動く前）は行を隠さない。隠すのは、この関数が動いた時点でまだ画面の外にある一覧だけ。
// - a11y: 動いた時点でもう画面にある一覧と、動きを減らす設定では、隠さない・動かさない（読み込んだときの点滅を出さない）。
// - perf: 全部の一覧を 2 つの IntersectionObserver（最初の判断と gate）で見張る。読み込みの途中に layout を強いない（2026-12-19 の修正 2）。React の水和をしない（選ぶ動き〈listbox〉は 'list' では使っていなかった）。
// - 後始末: 見張りを外す。同じ要素のまま setup をやり直すときだけ行の style を元に戻す（ページを去るときは要素ごと捨てるので戻さない。2026-12-19 の修正 2）。

/** 原本の HIDDEN.slide.below */
const HIDDEN = "translate3d(0, 28px, 0) scale(0.98)";
/** 原本の SPRING（ばねの曲線） */
const SPRING =
  "linear(0, 0.0603, 0.2033, 0.3821, 0.5633, 0.7258, 0.8584, 0.9574, 1.0242, 1.0634, 1.0809, 1.0828, 1.0747, 1.0613, 1.046, 1.0313, 1.0186, 1.0085, 1.0012, 0.9965, 0.994, 0.9931, 0.9933, 0.9941, 0.9953, 0.9966, 0.9978, 0.9988, 1)";
/** 前の island が渡していた stagger（秒） */
const STAGGER_S = 0.08;

function transition(): string {
  const spring = CSS.supports?.("transition-timing-function", "linear(0, 1)")
    ? SPRING
    : "cubic-bezier(0.34, 1.4, 0.64, 1)";
  return `transform 620ms ${spring}, opacity 300ms cubic-bezier(0.22, 1, 0.36, 1)`;
}

const itemsOf = (list: HTMLElement) =>
  [...list.children].filter(
    (el): el is HTMLElement => el instanceof HTMLElement && el.tagName === "LI",
  );

/**
 * 罫線の一覧（[data-index-list]）の行を、画面に入ったときに上から順に現す（sections/react-bits/AnimatedIndexList.astro の script が onPage で呼ぶ）。
 * 戻り値は後始末（見張りを外す。leaving でなければ行の style を元に戻す。
 * 2026-12-19 の修正 2: ページを去るときは要素ごと捨てられるので、行の style を書き戻さない）。
 */
export function revealIndexLists(lists: readonly HTMLElement[]): (info?: { leaving?: boolean }) => void {
  // a11y: 動きを減らす設定では何もしない（最初から出ている）
  if (
    lists.length === 0 ||
    !window.matchMedia("(prefers-reduced-motion: no-preference)").matches
  )
    return () => {};
  // perf（2026-12-19。修正 2）: 前は、動いた時点で全部の一覧の getBoundingClientRect と body.offsetHeight を読んで決めていた（読み込みの途中に
  // トップ全体〈約 1,300 要素〉の style と layout を 2 回強いていた）。今は、1 つ目の IntersectionObserver（余白なし）の最初の知らせで決める。
  // 知らせは描画の後に届くので、強いて計算させない。
  const touched: HTMLElement[] = [];
  const timers = new Set<number>();
  // 原本の gate（下の余白 -10%）。隠した一覧が入ったら、上の行から順に元の姿へ戻す
  const gate = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        gate.unobserve(entry.target);
        itemsOf(entry.target as HTMLElement).forEach((item, order) => {
          const delay = (order * STAGGER_S).toFixed(3);
          item.style.transitionDelay = `${delay}s, ${delay}s`;
          item.style.transform = "";
          item.style.opacity = "";
          item.dataset.state = "in";
        });
      }
    },
    { rootMargin: "0px 0px -10% 0px" },
  );
  // 最初の知らせで、まだ画面の外にある一覧だけを隠す（a11y: もう画面にある一覧は隠さない。原本の still）
  const first = new IntersectionObserver((entries) => {
    const hidden: HTMLElement[] = [];
    for (const entry of entries) {
      const list = entry.target as HTMLElement;
      first.unobserve(list);
      if (entry.isIntersecting || entry.boundingClientRect.height === 0) continue;
      for (const item of itemsOf(list)) {
        item.style.transition = "none";
        item.style.transform = HIDDEN;
        item.style.opacity = "0";
        item.dataset.state = "below";
        touched.push(item);
        hidden.push(item);
      }
      gate.observe(list);
    }
    if (hidden.length === 0) return;
    // 隠した姿が一度描かれてから（2 つ先のフレーム）、戻るときの transition を付ける（原本の sync と同じ順。強いて計算させない）
    const ease = transition();
    const outer = requestAnimationFrame(() => {
      timers.delete(outer);
      const inner = requestAnimationFrame(() => {
        timers.delete(inner);
        for (const item of hidden) if (item.dataset.state === "below") item.style.transition = ease;
      });
      timers.add(inner);
    });
    timers.add(outer);
  });
  for (const list of lists) first.observe(list);
  return (info) => {
    first.disconnect();
    gate.disconnect();
    for (const id of timers) cancelAnimationFrame(id);
    timers.clear();
    if (info?.leaving) return;
    for (const item of touched) {
      item.style.transition = "";
      item.style.transitionDelay = "";
      item.style.transform = "";
      item.style.opacity = "";
      delete item.dataset.state;
    }
  };
}
