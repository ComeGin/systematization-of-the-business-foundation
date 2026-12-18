// StarOnce の island（React Bits の StarBorder を 1 周だけ。2026-12-18 19:25 の Task 10C の Step 4c。設計書 4.7 節）。
// sections/cta/StarOnce.astro からだけ使う。CTA の帯（editorial。約束の章の終わり）のボタンの縁を、画面に入ったときに星が 1 周だけ巡って止まる。
// - 台帳の判断（2026-12-18 19:25）: 1 周は 5 秒より短い（3.2 秒）ので、一時停止のボタンは置かない（2.2.2 の対象外。帯にボタンを足すと CTA が散らかる）。
//   1 周したら止め（rAF も止まる。StarBorder の paused）、層ごと薄くして消す。もう一度画面に入っても回さない（1 回だけ）。
// - 動きを減らす設定・JS が無いときは何も描かない（ボタンは今のまま）。canvas 1 枚の 2D（WebGL を使わない）。飾りなので aria-hidden・pointer-events: none。
// - 粒（sparkle）は使わない（またたきを足さない）。色はパレットの変数（canvas は CSS の変数を読めないので値を読んで渡す。// token:）。
import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@/modules/a11y/client";
import StarBorder from "../vendor/react-bits/StarBorder/StarBorder";
import { cssColor } from "../lib/tokens";
import { readyAttribute, useHydrated } from "../lib/use-hydrated";

/** 1 周の長さ（秒）。5 秒より短く（2.2.2） */
const LAP = 3.2;

type Phase = "waiting" | "running" | "done";

export default function StarOnceIsland({ radius = 8 }: { radius?: number }) {
  const anchor = useRef<HTMLDivElement>(null);
  const hydrated = useHydrated();
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState<Phase>("waiting");
  const [colors, setColors] = useState<{ star: string; trail: string } | null>(null);

  useEffect(() => {
    setColors({
      star: cssColor("--color-brand-sky", "#1298E8"),
      trail: cssColor("--color-brand-blue-300", "#62BBFB"),
    });
  }, []);

  // 画面に入ったら 1 周（半分以上見えたとき。1 回だけ）
  useEffect(() => {
    const el = anchor.current;
    if (!el || reduced || phase !== "waiting") return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        io.disconnect();
        setPhase("running");
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [reduced, phase]);

  useEffect(() => {
    if (phase !== "running") return undefined;
    const timer = window.setTimeout(() => setPhase("done"), LAP * 1000);
    return () => window.clearTimeout(timer);
  }, [phase]);

  return (
    <div
      ref={anchor}
      aria-hidden="true"
      data-rb="star-once"
      data-rb-state={reduced ? "waiting" : phase}
      {...readyAttribute(hydrated)}
      className="pointer-events-none absolute inset-0"
      style={{ borderRadius: "inherit", opacity: phase === "running" ? 1 : 0, transition: "opacity var(--motion-duration-large) var(--motion-ease-standard)" }}
    >
      {colors && !reduced && phase !== "waiting" && (
        <StarBorder
          as="div"
          style={{ position: "absolute", inset: 0, padding: 0 }}
          theme="dark"
          backgroundColor="transparent"
          borderColor="transparent"
          color={colors.star}
          trailColor={colors.trail}
          duration={LAP}
          thickness={2}
          radius={radius}
          trailLength={0.35}
          stars={1}
          glow={0.6}
          sparkle={false}
          hover="none"
          clickPulse={false}
          paused={phase !== "running"}
        />
      )}
    </div>
  );
}
