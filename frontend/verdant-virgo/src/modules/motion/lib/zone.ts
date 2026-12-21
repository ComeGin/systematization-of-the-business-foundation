// 動きの区分（設計書 2026-12-16 の §6.5。2026-10-19 の動きの設計書〈docs/superpowers/specs/〉の vivid・calm・none を改めた）。
// ページごとに BaseLayout の motionZone で決め、<html data-motion-zone> に出す。
//   story … 既定。物語（3D の模型の中を歩く）の中のページ。以前の vivid（A）と calm（B）をまとめた
//           （A と B の動きの違いは、ページに置く部品そのものの違いで、区分の値で分けている所は無かった）
//   quiet … 規約・ポリシー。3D は歩かず、動き・形のつながりを出さない。ヘッダーのナビも水和しない。
//           ページ移動の Router（ClientRouter）は置く（2026-12-16 に「C は JS を読まない」を改めた）
export type MotionZone = "story" | "quiet";
