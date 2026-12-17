// ClickSpark の island（React Bits の ClickSpark。2026-12-17 の Task 9）。sections/react-bits/ClickSpark.astro からだけ使う。
// 押したところから短い火花（0.4 秒）。キーボードで押したとき（click の detail が 0）は押したものの中心から（原本の動き）。1 回きりで点滅しない。
// 火花の色は、置き場所の段階のリンクの色（--tone-link。暗い章では blue.200、明るい章では blue.700）を水和のときに読む。
// 動きを減らす設定では火花を出さない（disabled）。火花の canvas は aria-hidden（原本）。
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useReducedMotion } from "@/modules/a11y/client";
import ClickSpark from "../vendor/react-bits/ClickSpark/ClickSpark";
import { DURATION, cssColor } from "../lib/tokens";
import { readyAttribute, useHydrated } from "../lib/use-hydrated";

export interface ClickSparkIslandProps {
  className?: string;
  children?: ReactNode;
}

export default function ClickSparkIsland({ className, children }: ClickSparkIslandProps) {
  const reduced = useReducedMotion();
  const hydrated = useHydrated();
  const rootRef = useRef<HTMLDivElement>(null);
  const [color, setColor] = useState<string | null>(null);

  useEffect(() => {
    setColor(cssColor("--tone-link", cssColor("--color-brand-blue-500"), rootRef.current));
  }, []);

  return (
    <div
      ref={rootRef}
      data-rb="click-spark"
      {...readyAttribute(hydrated)}
      className={["inline-block", className].filter(Boolean).join(" ")}
    >
      <ClickSpark
        disabled={reduced || !color}
        sparkColor={color ?? undefined}
        sparkCount={8}
        sparkSize={10}
        sparkRadius={24}
        duration={DURATION.medium + 80}
      >
        {children}
      </ClickSpark>
    </div>
  );
}
