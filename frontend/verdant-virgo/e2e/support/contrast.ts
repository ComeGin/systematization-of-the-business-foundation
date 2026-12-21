// 色のコントラスト比（WCAG 2.x の相対輝度。2026-12-19 の Task 10B の修正 1 で、motion-vivid.spec.ts と top-photos.spec.ts の写しを 1 つにした）。
// getComputedStyle の色の文字列（"rgb(r, g, b)"・"rgba(r, g, b, a)"）を受ける。透明度は見ない（地の色と重ねた後の色を渡す）。

/** "rgb(r, g, b)" の相対輝度 */
export function luminance(rgb: string): number {
  const [r, g, b] = /\d+(\.\d+)?/g
    [Symbol.match](rgb)!
    .slice(0, 3)
    .map(Number)
    .map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** 2 つの色のコントラスト比（1〜21） */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}
