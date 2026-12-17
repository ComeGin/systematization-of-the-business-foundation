// 出典: React Bits「BorderGlow」（https://reactbits.dev/r/BorderGlow-TS-TW.json）。2026-12-18 にレジストリの JSON から写した（Task 9B）。
// 著作権表示と許諾文（MIT + Commons Clause。Copyright (c) 2026 David Haz）は vendor/react-bits/LICENSE.md（上流の LICENSE.md の写し。2026-12-17）。
// a11y・性能・色のための変更には「// a11y:」「// perf:」「// token:」の印を付ける（計画書 P-10）。
//
// 原本は 1 枚のカードを包む React の部品（BorderGlow.tsx）。このサイトの GlowGrid は、ページが並べたカード（IconCard など。slot）に
// 光の縁を足すので、React で包み直せない（カードの article をそのまま残し、属性 data-glow-card だけで選ぶ）。
// そこで原本の計算（縁への近さ・ポインターの角度・メッシュのグラデーション・縁と外の光の濃さ）を、フレームワークに依らない関数として写した。
// 描き方（原本の 3 枚の層）は GlowGrid.astro の CSS（カードの ::before と ::after）が受け持つ。関数の中身は原本のまま（名前と引数の形だけ変えた）。
//
// 原本との違い:
// - perf: 原本は React の state で 1 回の pointermove ごとに描き直す。ここでは CSS の変数（--bg-angle・--bg-edge・--bg-border・--bg-glow）を書くだけ。
// - a11y: 原本の animated（入りで縁を一周させる）は使わない（自動で動かない。2.2.2 の対象にしない）。
// - token: 色は原本の紫・桃ではなく、パレットの brand.sky・blue・navy（GlowGrid.astro の CSS が var() で渡す）。

/** 原本の getCenterOfElement（大きさの半分） */
function center(width: number, height: number): [number, number] {
  return [width / 2, height / 2];
}

/**
 * 原本の getEdgeProximity。カードの中の点（左上からの x・y）が、縁にどれだけ近いか（0 = 中央、1 = 縁）。
 */
export function getEdgeProximity(width: number, height: number, x: number, y: number): number {
  const [cx, cy] = center(width, height);
  const dx = x - cx;
  const dy = y - cy;
  let kx = Infinity;
  let ky = Infinity;
  if (dx !== 0) kx = cx / Math.abs(dx);
  if (dy !== 0) ky = cy / Math.abs(dy);
  return Math.min(Math.max(1 / Math.min(kx, ky), 0), 1);
}

/** 原本の getCursorAngle。中心から見た点の向き（度。上が 0、時計回り） */
export function getCursorAngle(width: number, height: number, x: number, y: number): number {
  const [cx, cy] = center(width, height);
  const dx = x - cx;
  const dy = y - cy;
  if (dx === 0 && dy === 0) return 0;
  const radians = Math.atan2(dy, dx);
  let degrees = radians * (180 / Math.PI) + 90;
  if (degrees < 0) degrees += 360;
  return degrees;
}

/** 原本の既定（edgeSensitivity 30。縁の色は 20 足した所から出る） */
export const EDGE_SENSITIVITY = 30;

/**
 * 原本の borderOpacity と glowOpacity。縁（メッシュの色）と、外へにじむ光の濃さ（0〜1）。
 * 中央寄り（edge が edgeSensitivity より内側）では 0。
 */
export function glowLevels(edge: number, edgeSensitivity = EDGE_SENSITIVITY) {
  const colorSensitivity = edgeSensitivity + 20;
  return {
    border: Math.max(0, (edge * 100 - colorSensitivity) / (100 - colorSensitivity)),
    glow: Math.max(0, (edge * 100 - edgeSensitivity) / (100 - edgeSensitivity)),
  };
}

const GRADIENT_POSITIONS = ['80% 55%', '69% 34%', '8% 6%', '41% 38%', '86% 85%', '82% 18%', '51% 4%'];
const COLOR_MAP = [0, 1, 2, 0, 1, 2, 1];

/** 原本の buildMeshGradients。3 色から、縁を塗るメッシュのグラデーション（7 つの放射状＋地の 1 色）を作る */
export function buildMeshGradients(colors: readonly string[]): string[] {
  const gradients: string[] = [];
  for (let i = 0; i < 7; i++) {
    const c = colors[Math.min(COLOR_MAP[i], colors.length - 1)];
    gradients.push(`radial-gradient(at ${GRADIENT_POSITIONS[i]}, ${c} 0px, transparent 50%)`);
  }
  gradients.push(`linear-gradient(${colors[0]} 0 100%)`);
  return gradients;
}

/** 原本の縁の円錐の mask（coneSpread 25）。from の角度は CSS の変数で渡す */
export function coneMask(angle: string, coneSpread = 25): string {
  return `conic-gradient(from ${angle} at center, #000 ${coneSpread}%, transparent ${coneSpread + 15}%, transparent ${100 - coneSpread - 15}%, #000 ${100 - coneSpread}%)`;
}

/** 原本の外の光の円錐の mask */
export function glowConeMask(angle: string): string {
  return `conic-gradient(from ${angle} at center, #000 2.5%, transparent 10%, transparent 90%, #000 97.5%)`;
}
