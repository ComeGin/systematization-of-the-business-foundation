// 出典: React Bits「Stepper」（https://reactbits.dev/r/Stepper-TS-TW.json）。2026-12-20 にレジストリの JSON から写した（Task 13B）。
// 著作権表示と許諾文（MIT + Commons Clause。Copyright (c) 2026 David Haz）は vendor/react-bits/LICENSE.md（上流の LICENSE.md の写し。2026-12-17）。
// a11y・性能・色のための変更には「// a11y:」「// perf:」「// token:」の印を付ける（計画書 P-10）。
//
// 取り込み方: shadcn CLI は原本の依存（@hugeicons/react・@hugeicons/core-free-icons。このサイトでは使わない）を pnpm add しようとするので、
// README の決まりに従い、同じレジストリの JSON から写した。
//
// 原本（Stepper.tsx。約 560 行）は、段の印・本文の面の入れ替え・戻る／次へのボタンを持つ React の部品。このサイトのトップの章 06（editorial の LoopOrbit）は、
// 今の段の下へ「滑る印」（glider。段の箱の位置と大きさへ transform・width・height で移る面）の動きだけを使う。
// そこで原本の useIsomorphicLayoutEffect の中の place（印を今の段へ置く）を、フレームワークに依らない関数として写した。中身は原本のまま
// （段の箱の offsetLeft・offsetTop・offsetWidth・offsetHeight を読んで、印の transform と大きさに書く）。
//
// 原本との違い:
// - token: 原本の緩急 SPRING（linear() のばね）と 560ms は使わず、テーマのトークン（--motion-duration-large・--motion-ease-emphasized）にした。
// - a11y: 動きを減らす設定（原本と同じ判定）では移す動きを付けない（原本のまま）。完了（completed）で印を消す分岐は使わない（段は輪なので終わらない）。

/** 原本の place。印（glider）を段（segment）の箱へ置く。animate が偽なら動かさずに置く */
export function placeGlider(
  glider: HTMLElement,
  segment: HTMLElement,
  animate: boolean,
) {
  // token: 原本の `transform 560ms ${spring}, width 560ms ${spring}, height 560ms ${spring}, opacity 200ms ease`
  const move = "var(--motion-duration-large) var(--motion-ease-emphasized)";
  glider.style.transition = animate
    ? `transform ${move}, width ${move}, height ${move}, opacity var(--motion-duration-small) var(--motion-ease-standard)`
    : "opacity var(--motion-duration-small) var(--motion-ease-standard)";
  glider.style.transform = `translate3d(${segment.offsetLeft}px, ${segment.offsetTop}px, 0)`;
  glider.style.width = `${segment.offsetWidth}px`;
  glider.style.height = `${segment.offsetHeight}px`;
  glider.style.opacity = "1";
}
