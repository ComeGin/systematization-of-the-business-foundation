// ヘッダーの進み具合（設計書 §8。2026-12-17 の Task 7）。DOM に触れない純粋な計算。DOM の見張りは client/progress.ts。

/** 章の区間（画面の上からの位置。top 以上 bottom 未満） */
export interface ChapterSpan {
  top: number;
  bottom: number;
}

export interface ProgressState {
  /** 最初の章の上端から最後の章の下端までの、probeY の位置（0〜1） */
  ratio: number;
  /** probeY を含む章の番号（0 始まり）。章の外（冒頭の場所・フッター）なら -1 */
  index: number;
}

/** probeY（ヘッダーの下端）が、章の並びのどこにあるか。章が 0 なら { ratio: 0, index: -1 } */
export function progressAt(
  probeY: number,
  chapters: readonly ChapterSpan[],
): ProgressState {
  if (chapters.length === 0) return { ratio: 0, index: -1 };
  const start = chapters[0].top;
  const end = chapters[chapters.length - 1].bottom;
  const span = end - start;
  const raw = span > 0 ? (probeY - start) / span : probeY >= end ? 1 : 0;
  const ratio = Math.min(Math.max(raw, 0), 1);
  let index = -1;
  chapters.forEach((chapter, i) => {
    if (chapter.top <= probeY && probeY < chapter.bottom) index = i;
  });
  return { ratio, index };
}
