// Magnet の island（React Bits の Magnet。2026-12-17 の Task 9）。sections/react-bits/Magnet.astro からだけ使う。
// 主 CTA が指に少し寄る（上限 maxOffset）。キーボードのフォーカス（:focus-visible）では少し持ち上がる（hover と同じ手応え。原本に足した）。
// タッチでは寄らない（原本）。動きを減らす設定では寄らない・持ち上がらない（a11y の useReducedMotion）。
import type { ReactNode } from "react";
import { useReducedMotion } from "@/modules/a11y/client";
import Magnet from "../vendor/react-bits/Magnet/Magnet";
import { readyAttribute, useHydrated } from "../lib/use-hydrated";

export interface MagnetIslandProps {
  maxOffset?: number;
  className?: string;
  children?: ReactNode;
}

export default function MagnetIsland({ maxOffset = 10, className, children }: MagnetIslandProps) {
  const reduced = useReducedMotion();
  const hydrated = useHydrated();
  return (
    <Magnet
      data-rb="magnet"
      {...readyAttribute(hydrated)}
      padding={48}
      magnetStrength={4}
      maxOffset={maxOffset}
      reducedMotion={reduced}
      focusLift={4}
      wrapperClassName={className}
    >
      {children}
    </Magnet>
  );
}
