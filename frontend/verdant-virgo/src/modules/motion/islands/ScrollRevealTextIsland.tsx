// ScrollRevealText の island（React Bits の ScrollReveal。2026-12-18 の Task 10C。設計書 4.7 節）。sections/react-bits/ScrollRevealText.astro からだけ使う。
// - 要の一文のぼかしが、スクロールに合わせて取れる（原本の scrub）。動きを減らす設定では動かない（原本の matchMedia）。
// - 語はサーバーの splitWords で分けて渡す（和文は空白で区切らない。水和のずれを防ぐ）。元の文は sr-only で 1 回だけ読ませ、
//   分けた語は aria-hidden（原本に足した変更。p・blockquote では aria-label が効かないため）。
// - 最初の HTML（水和の前・JS が無いとき）は普通の文として見える。
import ScrollReveal from "../vendor/react-bits/ScrollReveal/ScrollReveal";

export interface ScrollRevealTextIslandProps {
  text: string;
  segments: readonly string[];
  as?: "p" | "blockquote";
  className?: string;
}

export default function ScrollRevealTextIsland({ text, segments, as = "p", className }: ScrollRevealTextIslandProps) {
  return (
    <ScrollReveal as={as} segments={segments} containerClassName={className} enableBlur blurStrength={4} baseOpacity={0.2} baseRotation={0} effect="fade" mode="scrub">
      {text}
    </ScrollReveal>
  );
}
