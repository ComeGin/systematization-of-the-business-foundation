// SpotlightCard の island（React Bits の SpotlightCard。2026-12-17 の Task 9）。sections/react-bits/SpotlightCard.astro からだけ使う。
// 指（hover）の位置と、キーボードのフォーカス（:focus-visible）が入った要素の位置に光が差す（hover と focus-visible で同じ反応。原本の動き）。
// - 光は段階のリンクの色（--tone-link）。カードの根に data-tone-surface（既定 day）を付け、地・文字・縁を段階の色にする。
// - 動きを減らす設定では、光は中心に出し入れするだけ（追わない・溶けない）。自分からは動かない（ambient は切ったまま）。
import type { ReactNode } from "react";
import { useReducedMotion } from "@/modules/a11y/client";
import SpotlightCard from "../vendor/react-bits/SpotlightCard/SpotlightCard";
import { readyAttribute, useHydrated } from "../lib/use-hydrated";
import type { SurfaceTone } from "../lib/types";

export interface SpotlightCardIslandProps {
  tone?: SurfaceTone;
  ariaLabel?: string;
  className?: string;
  children?: ReactNode;
}

const DARK: readonly SurfaceTone[] = ["night", "deep", "dawn"];

export default function SpotlightCardIsland({
  tone = "day",
  ariaLabel,
  className,
  children,
}: SpotlightCardIslandProps) {
  const reduced = useReducedMotion();
  const hydrated = useHydrated();
  return (
    <SpotlightCard
      data-rb="spotlight-card"
      data-tone-surface={tone}
      {...readyAttribute(hydrated)}
      role={ariaLabel ? "group" : undefined}
      aria-label={ariaLabel}
      theme={DARK.includes(tone) ? "dark" : "light"}
      ambient={false}
      reducedMotion={reduced}
      className={className}
    >
      {children}
    </SpotlightCard>
  );
}
