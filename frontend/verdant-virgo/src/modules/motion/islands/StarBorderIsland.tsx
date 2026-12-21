// StarBorder の island（React Bits の StarBorder。2026-12-18 の Task 9B）。sections/cta/CtaGlow.astro からだけ使う（client:idle）。
// CTA バナー（aside）の縁を、星（光の点と尾）が巡る。canvas 1 枚の 2D（WebGL を使わない）。置き場所の .cta-glow__live は aria-hidden。
// - 止める手段（CtaGlow の MotionPauseFor）が水和して aside に data-motion-ready="true" が付くまでは動かさない（2.2.2）。
// - 一時停止のボタンで aside に data-motion-paused="true" が付いたら止まる（rAF も止まる。StarBorder の paused。vendor の印 a11y）。
//   同じボタンで MotionBlobs（externalPause）も止まる。ボタンは 1 つのまま。
// - 動きを減らす設定では描かない（CSS で .cta-glow__live を display: none にし、ここでも paused にする）。
// - 1 周は --motion-duration-ambient（8 秒）。星は 2 つ。粒（sparkle）のまたたきは 1 秒に約 1.9 回（2.3.1。vendor の印 a11y）。
// 根の data-rb-state（waiting・running・paused）は e2e の手がかり。見た目・読み上げには関わらない。
import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@/modules/a11y/client";
import StarBorder from "../vendor/react-bits/StarBorder/StarBorder";
import { cssColor, DURATION } from "../lib/tokens";
import { useHostMotion } from "../lib/use-host-motion";
import { readyAttribute, useHydrated } from "../lib/use-hydrated";

interface Colors {
  star: string;
  trail: string;
}

export default function StarBorderIsland() {
  const anchor = useRef<HTMLSpanElement>(null);
  const hydrated = useHydrated();
  const reduced = useReducedMotion();
  const host = useHostMotion(anchor, "aside");
  const [colors, setColors] = useState<Colors | null>(null);

  // token: canvas は CSS の変数を読めないので、パレットの変数の値を読んで渡す
  useEffect(() => {
    setColors({
      star: cssColor("--color-brand-sky", "#1298E8"),
      trail: cssColor("--color-brand-blue-300", "#62BBFB"),
    });
  }, []);

  const state = !host.ready || reduced ? "waiting" : host.paused ? "paused" : "running";
  return (
    <>
      <span ref={anchor} hidden />
      {colors && (
        <StarBorder
          as="div"
          data-rb="star-border"
          data-rb-state={state}
          {...readyAttribute(hydrated)}
          style={{ position: "absolute", inset: 0, padding: 0 }}
          theme="dark"
          backgroundColor="transparent"
          borderColor="transparent"
          color={colors.star}
          trailColor={colors.trail}
          duration={DURATION.ambient / 1000}
          thickness={2}
          radius={12}
          trailLength={0.35}
          stars={2}
          glow={0.6}
          sparkle
          hover="none"
          clickPulse={false}
          paused={state !== "running"}
        />
      )}
    </>
  );
}
