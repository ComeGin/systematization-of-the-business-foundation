// 出典: React Bits「CometDial」（https://reactbits.dev/r/CometDial-TS-TW.json）。2026-12-20 にレジストリの JSON から写した（Task 13B）。
// 著作権表示と許諾文（MIT + Commons Clause。Copyright (c) 2026 David Haz）は vendor/react-bits/LICENSE.md（上流の LICENSE.md の写し。2026-12-17）。
// a11y・性能・色のための変更には「// a11y:」「// perf:」「// token:」の印を付ける（計画書 P-10）。
//
// 取り込み方: shadcn CLI（`pnpm dlx shadcn@latest add @react-bits/CometDial-TS-TW --dry-run`）は、依存の motion を `motion@^12.23.12` で
// pnpm add しようとする（package.json の ^12.43.0 を書き換える）。README の決まり（BlurText と同じ）に従い、同じレジストリの JSON から写した。
//
// 原本（CometDial.tsx。約 390 行）は、指で回すダイヤル（role="slider"）の React の部品。このサイトのトップの章 06（スキームの輪。editorial の LoopOrbit）は、
// 光の頭と尾の「描き方」だけを使う（つまみ・キーボード・ばね・目盛りの数字は使わない）。そこで原本の描画の式
// （円の上の点 pointAt・弧の path の arcPath・尾を K 本の弧に分けて先ほど太く濃くする paint の中の式）を、フレームワークに依らない関数として写した。
// 式の中身は原本のまま（名前と引数の形だけ変えた）。描く SVG の組み（下の輪・灯った弧・尾の K 本・頭）は motion/techniques/comet-ring/CometRing.astro。
//
// 原本との違い:
// - a11y: 原本の尾の長さは回す速さ（v）で伸び、止まると時間をかけて縮む（rAF が回り続ける）。ここでは速さを使わず、尾の長さを決まった値（reach）にした。
//         進み具合はスクロールの位置だけで決まり、スクロールを止めれば光も止まる（時間では動かない。一時停止のボタンは要らない）。
// - token: 原本は尾の 1 本ずつを opacity（w × s）で薄める。ここでは透明度で色を薄めず、尾の先ほどパレットの淡い段（navy.500 → 100）にする（段の番号を返す）。

/** 原本の R（viewBox 200 の中の輪の半径） */
export const R = 80;
/** 原本の K（尾を分ける本数） */
export const K = 12;

/** 原本の pointAt。角度（度。0 = 右、時計回り）の輪の上の点 */
export const pointAt = (deg: number): [number, number] => {
  const a = (deg * Math.PI) / 180;
  return [100 + Math.cos(a) * R, 100 + Math.sin(a) * R];
};

/** 原本の arcPath。a0 から a1 へ時計回りの弧（360 度より短いもの） */
export const arcPath = (a0: number, a1: number) => {
  const [x0, y0] = pointAt(a0);
  const [x1, y1] = pointAt(a1);
  return `M ${x0.toFixed(3)} ${y0.toFixed(3)} A ${R} ${R} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(3)} ${y1.toFixed(3)}`;
};

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));

/** 尾の 1 本（d が空なら描かない。weight は頭に近いほど 1 に近い〈原本の w〉） */
export interface CometSegment {
  d: string;
  width: number;
  weight: number;
}

/**
 * 原本の paint の尾の式（for (let j = 0; j < K; j++) …）。頭の角度 ang の後ろ（時計回りに進むので、小さい角度の側）に K 本の弧を並べる。
 * 弧は start〜end の外へ出ない（原本の clamp）。
 * a11y: 原本の s（速さ 0〜1）は 1 に固定（尾の長さは reach の決まった値。時間で縮まない）。
 */
export function cometSegments(
  ang: number,
  start: number,
  end: number,
  reach: number,
  thickness: number,
  cometWidth: number,
): CometSegment[] {
  const s = 1;
  const seg = (reach * s) / K;
  const out: CometSegment[] = [];
  for (let j = 0; j < K; j++) {
    let a0 = ang - (j + 1) * seg;
    let a1 = ang - j * seg;
    a0 = clamp(a0, start, end);
    a1 = clamp(a1, start, end);
    const w = 1 - j / K;
    if (seg < 0.01 || a1 - a0 < 0.01) {
      out.push({ d: "", width: 0, weight: w });
      continue;
    }
    out.push({
      d: arcPath(a0, a1),
      width: thickness + cometWidth * w * s,
      weight: w,
    });
  }
  return out;
}
