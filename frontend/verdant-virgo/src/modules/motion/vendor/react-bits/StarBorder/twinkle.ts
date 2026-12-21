// StarBorder の明るさの揺れ（またたき）の式。2026-12-18（Task 9B の修正ラウンド 1 の I-2）に StarBorder.tsx から切り出した。
// a11y: 1 秒に 3 回を超えて点滅させない（JIS X 8341-3 の 2.3.1）。明るさの山の数が 1 秒に 3 回以下であることを
//       tests/modules/motion/star-border-twinkle.test.ts が数えて確かめる。周波数を変えたら、そのテストが通ることを確かめる。

/** 縁の粒（dust）のまたたきの角速度（rad/s）。原本は 20（約 3.2 Hz。1 秒に 3 回を超える）。12 は約 1.9 Hz */
export const DUST_SHIMMER_RATE = 12;

/** 星の頭のきらめき（2 つの正弦の積）の角速度（rad/s）。原本のまま。積の成分は 3.4 と 8.8 rad/s（最大でも約 1.4 Hz） */
export const HEAD_TWINKLE_RATES = [6.1, 2.7] as const;

/** 粒の明るさの係数（0.45 ± 0.55）。time は秒、seed は粒ごとの位相 */
export function dustShimmer(time: number, seed: number): number {
  return 0.45 + 0.55 * Math.sin(time * DUST_SHIMMER_RATE + seed);
}

/** 星の頭のきらめきの係数（0.82 ± 0.18）。index は星の番号（位相をずらす） */
export function headTwinkle(time: number, index: number): number {
  const [fast, slow] = HEAD_TWINKLE_RATES;
  return 0.82 + 0.18 * Math.sin(time * fast + index * 2.3) * Math.sin(time * slow + index);
}

/** 角速度（rad/s）を周波数（Hz。1 秒あたりの明るさの山の数）にする */
export const toHz = (rate: number): number => rate / (2 * Math.PI);
