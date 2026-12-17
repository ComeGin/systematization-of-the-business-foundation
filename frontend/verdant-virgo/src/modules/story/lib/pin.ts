// 章の頭を止めておく長さ（設計書 §8。2026-12-17 の Task 7）。DOM に触れない純粋な関数。
// 1 章あたり画面の高さの 1 倍まで。スマートフォン（幅 768px 未満。Tailwind の md の境目）では 0.5 倍まで（読む速度を縛りすぎない）。

/** スマートフォンとみなす幅の上限（この値未満） */
export const PIN_MOBILE_BELOW = 768;

/** 止めておくスクロールの長さ（px）。負の値・数でない値は 0 */
export function pinDistance(viewportW: number, viewportH: number): number {
  if (!Number.isFinite(viewportW) || !Number.isFinite(viewportH)) return 0;
  if (viewportW < 0 || viewportH <= 0) return 0;
  return Math.round(viewportW < PIN_MOBILE_BELOW ? viewportH * 0.5 : viewportH);
}
