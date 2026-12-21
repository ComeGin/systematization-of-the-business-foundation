// LiquidEther の自動の流れ（autoDemo）の速さ。2026-12-18（Task 9C）。
// 原本（LiquidEther.tsx の frame）の式の数を名前にして取り出した。明るさの脈（突風 gust）が 1 秒に 3 回を超えないことを
// 単体テスト（tests/modules/motion/liquid-ether-timing.test.ts）で確かめる（JIS X 8341-3 の 2.3.1）。
//
// 原本の式: phase += dt * autoSpeed * AUTO_PHASE_RATE、gust = 0.3 + 0.7 * (0.5 + 0.5 * sin(phase * GUST_RATE))^2
// gust の 1 周は phase で 2π / GUST_RATE。1 秒あたりの周の数は autoSpeed * AUTO_PHASE_RATE * GUST_RATE / 2π。

/** phase の進む速さ（autoSpeed 1 あたり、1 秒に進む量。原本の 1.6） */
export const AUTO_PHASE_RATE = 1.6;
/** 突風の角速度（phase あたり。原本の 2.6） */
export const GUST_RATE = 2.6;
/** さまよう点（wander）の角速度（phase あたり。原本の 0.83・1.71・1.07・0.61） */
export const WANDER_RATES = [0.83, 1.71, 1.07, 0.61] as const;
/** このサイトの速さ（原本の既定 0.5 のまま。突風は 1 秒に約 0.33 回） */
export const AUTO_SPEED = 0.5;
/** 許す最大の速さ。突風が 1 秒に 3 回を超えない値（3 * 2π / (1.6 * 2.6) ≈ 4.53）より十分小さく 2 にする */
export const MAX_AUTO_SPEED = 2;

/** 速さを、数でなければ既定に、範囲の外なら端に丸める */
export function clampAutoSpeed(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return AUTO_SPEED;
  return Math.min(MAX_AUTO_SPEED, Math.max(0, value));
}

/** t 秒後の phase（始まりは 0） */
export const phaseAt = (seconds: number, autoSpeed: number): number =>
  seconds * autoSpeed * AUTO_PHASE_RATE;

/** 突風の強さの係数（0.3〜1。原本の式のまま） */
export const gust = (phase: number): number =>
  0.3 + 0.7 * Math.pow(0.5 + 0.5 * Math.sin(phase * GUST_RATE), 2);

/** 突風の 1 秒あたりの回数 */
export const gustHz = (autoSpeed: number): number =>
  (autoSpeed * AUTO_PHASE_RATE * GUST_RATE) / (2 * Math.PI);

/** さまよう点の、いちばん速い成分の 1 秒あたりの回数 */
export const wanderHz = (autoSpeed: number): number =>
  (autoSpeed * AUTO_PHASE_RATE * Math.max(...WANDER_RATES)) / (2 * Math.PI);

/**
 * さまよう点の、中心からのずれ（x・y。どちらも -1〜1。原本の wander の式のまま）。
 * 角速度は WANDER_RATES を使う（LiquidEther.tsx の wander がこれを呼ぶ。2026-12-18 の修正ラウンド 1）。
 */
export function wanderOffset(phase: number): [number, number] {
  const [a, b, c, d] = WANDER_RATES;
  const x = 0.62 * Math.sin(phase * a + 1.3) + 0.38 * Math.sin(phase * b + 0.4);
  const y = 0.6 * Math.sin(phase * c + 2.1) + 0.4 * Math.cos(phase * d + 0.7);
  return [x, y];
}
