// ScrollStack の island（React Bits の ScrollStack。2026-12-17 の Task 9）。sections/react-bits/ScrollStack.astro からだけ使う。
// カードは画面の上の方（stackPosition）で sticky で止まって重なる。重なった下のカードは少し縮む（transform）。
// - スクロールは利用者の環境のまま（原本のホイールの乗っ取り〈smoothScroll〉と吸着〈snap〉は切る）。
// - 動きを減らす設定では縮まない（a11y の useReducedMotion。サーバーと水和の最初の描画も縮まない形）。
// - 色は段階の変数。カードに data-tone-surface（既定 day）を付け、暗い章の中でも白いカードにする。
import { useReducedMotion } from "@/modules/a11y/client";
import ScrollStack, {
  ScrollStackItem,
} from "../vendor/react-bits/ScrollStack/ScrollStack";
import { readyAttribute, useHydrated } from "../lib/use-hydrated";
import type { ScrollStackCard, SurfaceTone } from "../lib/types";

export interface ScrollStackIslandProps {
  items: readonly ScrollStackCard[];
  headingLevel?: 2 | 3 | 4;
  tone?: SurfaceTone;
  ariaLabel?: string;
  className?: string;
}

export default function ScrollStackIsland({
  items,
  headingLevel = 3,
  tone = "day",
  ariaLabel,
  className,
}: ScrollStackIslandProps) {
  const reduced = useReducedMotion();
  const hydrated = useHydrated();
  if (items.length === 0) return null;
  const Heading = `h${headingLevel}` as const;
  return (
    <div
      data-rb="scroll-stack"
      {...readyAttribute(hydrated)}
      role={ariaLabel ? "group" : undefined}
      aria-label={ariaLabel}
      className={className}
    >
      <ScrollStack
        useWindowScroll
        smoothScroll={false}
        snap={false}
        stackPosition="20%"
        itemDistance={64}
        itemStackDistance={24}
        itemScale={0.04}
        baseScale={0.9}
        holdDistance={120}
        reducedMotion={reduced}
      >
        {items.map((item) => (
          <ScrollStackItem key={item.title} tone={tone}>
            <Heading className="type-h3">{item.title}</Heading>
            <p className="type-body mt-4">{item.body}</p>
          </ScrollStackItem>
        ))}
      </ScrollStack>
    </div>
  );
}
