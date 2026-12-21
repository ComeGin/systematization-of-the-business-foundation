// BlurText の island（React Bits の BlurText。2026-12-17 の Task 9）。sections/react-bits/BlurText.astro からだけ使う（client:idle）。
// 見出しが一語ずつぼかしから浮かぶ。語の分け方はサーバーの側で story の splitWords（日本語の語の境目）が決め、words で受ける。
//
// 揺れ（ちらつき）を出さないための決まり:
// - 最初の HTML は静止した見出し（startAtRest）。JS が無い・水和の前でも読める。
// - 水和したとき、見出しが画面の外にあるか、移動の幕（html[data-nav-out]）の下にあるときだけ構える（armed。透明な形にする）。
//   画面に入ったら 1 回だけ浮かぶ（playing → done）。画面の中にある見出しは構えない（見えている文字を一度消すことになる）。
// - 動きを減らす設定では構えない（static）。prefersReducedMotion() を effect の中で読む（useReducedMotion は水和の最初の描画で true を返すため）。
// 読み上げは元の文の 1 回だけ（見出しの aria-label。一語ずつの span は aria-hidden）。HTML の文字も 1 回（sr-only の写しは置かない）。
// 根の data-rb-state（static・armed・playing・done）は e2e の手がかり。見た目・読み上げには関わらない。
import { useEffect, useId, useState } from "react";
import { prefersReducedMotion } from "@/modules/a11y/client";
import BlurText from "../vendor/react-bits/BlurText/BlurText";
import { DURATION } from "../lib/tokens";
import { readyAttribute, useHydrated } from "../lib/use-hydrated";

export interface BlurTextIslandProps {
  text: string;
  /** サーバーの側で splitWords した語（つなぐと text に戻る） */
  words: readonly string[];
  /** 見出しだけ（p は外した。lib/types.ts の BlurTextProps の as を参照） */
  as?: "h1" | "h2" | "h3";
  id?: string;
  className?: string;
}

type State = "static" | "armed" | "playing" | "done";

const VEIL_ATTRIBUTE = "data-nav-out";

export default function BlurTextIsland({ text, words, as = "h2", id, className }: BlurTextIslandProps) {
  const hydrated = useHydrated();
  const key = useId();
  const [state, setState] = useState<State>("static");

  useEffect(() => {
    if (prefersReducedMotion()) return;
    const el = document.querySelector(`[data-rb-key="${CSS.escape(key)}"]`);
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const inView = rect.bottom > 0 && rect.top < window.innerHeight;
    const veiled = document.documentElement.hasAttribute(VEIL_ATTRIBUTE);
    if (!inView || veiled) setState("armed");
  }, [key]);

  return (
    <BlurText
      as={as}
      text={text}
      words={[...words]}
      startAtRest
      armed={state !== "static"}
      onPlay={() => setState("playing")}
      onAnimationComplete={() => setState("done")}
      animateBy="words"
      direction="bottom"
      blur={8}
      distance={16}
      delay={60}
      stepDuration={DURATION.medium / 1000}
      threshold={0.3}
      className={className}
      attributes={{
        id,
        "data-rb": "blur-text",
        "data-rb-text": text,
        "data-rb-key": key,
        "data-rb-state": state,
        ...readyAttribute(hydrated),
      }}
    />
  );
}
