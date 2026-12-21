// 章の境目（ToneBlend）の色の決め方（2026-12-18 の Task 10C。設計書 docs/superpowers/specs/2026-12-18-editorial-layout-design.md の 4.3 節・9.1 節）。
//
// 章の間に別の要素は置かない。各章の下の端（高さ --blend-h）を、その章の地の色から次の章の地の色へのグラデーションにする。
// 色はページの章の並び（index.astro の CHAPTER_ORDER など。出す章だけ）から、ビルドのときに決める。DOM に触れない純粋な関数。
// - 最後の章は null（次の章が無い）。
// - 次の章と同じ明るさなら null（グラデーションにしない。地の色が同じなので境目が無い）。
import type { Tone } from "@/modules/story/lib/tones";

export type { Tone };

/** その章の下の端のグラデーション（from はその章、to は次の章の段階）。つながない章は null */
export function blendFor(
  order: readonly { id: string; tone: Tone }[],
  id: string,
): { from: Tone; to: Tone } | null {
  if (order.length === 0) return null;
  const index = order.findIndex((chapter) => chapter.id === id);
  if (index < 0)
    throw new Error(`blendFor: 章「${id}」は章の並びにありません。`);
  const next = order[index + 1];
  const from = order[index].tone;
  if (!next || next.tone === from) return null;
  return { from, to: next.tone };
}
