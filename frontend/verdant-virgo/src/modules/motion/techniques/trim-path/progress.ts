// TrimPath（仕組みのループの図）の進み具合（2026-12-18 の Task 9C。自作）。
// 輪の線（pathLength=1）を stroke-dashoffset で描く（trim path・light-on）。進み具合はスクロールの位置だけで決まる（scrub）。
// 時間では動かないので、自分では動き続けない（一時停止のボタンは要らない）。

/** 輪の上端が画面の高さのこの位置に来たとき、描き始める（0） */
export const START = 0.85;
/** 輪の中心が画面の高さのこの位置に来たとき、描き終える（1） */
export const END = 0.45;

export interface ScrubInput {
  /** 輪の箱の上端（getBoundingClientRect().top） */
  top: number;
  /** 輪の箱の高さ */
  height: number;
  /** 画面の高さ（innerHeight） */
  viewport: number;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** 進み具合（0〜1）。測れないとき（画面の高さが 0・数でない）は描き終えた形（1） */
export function scrubProgress({ top, height, viewport }: ScrubInput): number {
  if (!(viewport > 0) || !Number.isFinite(top) || !Number.isFinite(height)) return 1;
  const startTop = viewport * START;
  const endTop = viewport * END - height / 2;
  const span = startTop - endTop;
  if (span <= 0) return top <= endTop ? 1 : 0;
  return clamp01((startTop - top) / span);
}

/** 節（仕組みの段）の位置。輪を等分する（0 が始まりの点） */
export function nodePositions(count: number): number[] {
  if (!(count > 0)) return [];
  return Array.from({ length: Math.floor(count) }, (_, i) => i / Math.floor(count));
}

/** 進み具合を越えた節の数（始まりの点は最初から灯る） */
export function litCount(progress: number, count: number): number {
  return nodePositions(count).filter((position) => position <= progress + 1e-9).length;
}

/**
 * 読み込んだときに、描く前の形にしてよいか。画面の下（見えていない所）にある輪だけ。
 * 画面に見えている輪を描く前の形に戻すと、描かれた絵が一度消えて見える（最初の HTML は描き終えた形）
 */
export function armOnLoad(top: number, viewport: number): boolean {
  return viewport > 0 && top >= viewport;
}
