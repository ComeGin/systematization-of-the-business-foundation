// 章の pin を「画面に入る前の章」から作るための決まり（2026-12-18 の Task 10 の修正ラウンド 1。DOM に触れない純粋な関数）。
//
// 章の頭の pin（ScrollTrigger）は、作るたびに GSAP が位置を測り直す（強制レイアウト）。トップの 9 章を読み込みの直後にまとめて作ると、
// 最初の描画（LCP）の前に長いタスクになっていた。そこで、最初は「今の画面の上にある章と、画面の下から画面の高さ AHEAD 倍まで」だけを作り、
// それより下の章は IntersectionObserver（AHEAD 倍の先読み）で近づいたときに作る。
// 上にある章を最初に全部作るのは、pin の枠（pin-spacer）が足されると下の中身が押し下げられるため。画面より上で後から枠が足されると、
// 読んでいる所が跳ねる（後から作るのは、画面より下の章だけにする）。
// 2026-12-20（Task 16a）: 頭を留めるのは CSS の sticky になり、枠は足さない（場所は最初の描画の前から取ってある）。章を作る費用（見た目の層と scrub の位置の測り）を分けるために、この決まりは残す。

/** 先に作っておく範囲（画面の下端から、画面の高さの何倍先まで） */
export const AHEAD = 1;

/**
 * 最初に作る章の番号（文書の順）。tops は各章の上端（文書の上からの位置）。
 * 画面の下端 + 画面の高さ × ahead より上に上端がある章をすべて返す（画面より上の章も含める）。数でない値の章は返さない
 */
export function chaptersToStart(
  tops: readonly number[],
  scrollY: number,
  viewportH: number,
  ahead: number = AHEAD,
): number[] {
  const y = Number.isFinite(scrollY) ? Math.max(scrollY, 0) : 0;
  const h = Number.isFinite(viewportH) ? Math.max(viewportH, 0) : 0;
  const reach = Number.isFinite(ahead) ? Math.max(ahead, 0) : 0;
  const limit = y + h * (1 + reach);
  const picked: number[] = [];
  tops.forEach((top, index) => {
    if (Number.isFinite(top) && top < limit) picked.push(index);
  });
  return picked;
}

/** 後から作る章を見張る IntersectionObserver の rootMargin（画面の下へ、画面の高さの ahead 倍だけ広げる） */
export function aheadRootMargin(ahead: number = AHEAD): string {
  const reach = Number.isFinite(ahead) ? Math.max(ahead, 0) : 0;
  return `0px 0px ${Math.round(reach * 100)}% 0px`;
}
