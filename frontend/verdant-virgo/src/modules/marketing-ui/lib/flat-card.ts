/**
 * 平らなカードの見た目（サービスのカード・料金のカード・サービス詳細の関連記事のカードが共有する。2026-12-20。ユーザーの修正 U3）。
 * トップの CHAPTER 08（ServiceCard）の組みを正本にし、同じ見た目の部品が二重に持たないよう、ここに 1 つだけ置く。
 * - 4 辺の枠（shadcn/ui の Card の ring-1。原本なので変えない）をこちらで ring-0 にし、上の罫線（border-t）だけにする。角は丸めない。
 *   影と太い枠はやめ、地の色の差だけで 1 枚を見せる（地は置かれた章の地より一段暗い surface-card）。
 *   2026-12-20（ユーザーの修正 U5。U3 のレビュー I-1）: 前は surface-subtle（neutral.50）に固定していたため、morning の章（地が neutral.50）では
 *   カードの地が章の地と同じ色になり、輪郭が消えていた。面の色は章の段階が決める --tone-card（story の tones.css。正本は lib/tones.ts の card）を読む。
 *   day・暗い章・章の無いページでは neutral.50（前と同じ）、morning の章では neutral.100。
 * - 上と下のあいだに余白は入れない（justify-between。Figma は SPACE_BETWEEN）。横に並べたとき、下の操作は下端でそろう。
 * - 価格などを入れる箱は白（surface）。カードの地との差だけで見せる（枠線は付けない）。
 */
export const FLAT_CARD_CLASS = 'text-base justify-between gap-4 overflow-visible rounded-none p-6 ring-0 border-t border-border bg-surface-card';

/** カードの中の白い箱（価格・金額の枠）。枠線なし、カードの地との差だけ */
export const FLAT_CARD_BOX_CLASS = 'flex flex-col gap-3 rounded-sm bg-surface p-4';
