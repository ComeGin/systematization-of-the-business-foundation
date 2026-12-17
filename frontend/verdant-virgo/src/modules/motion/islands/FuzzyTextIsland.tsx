// FuzzyText の island（React Bits の FuzzyText。2026-12-17 の Task 9）。sections/react-bits/FuzzyText.astro からだけ使う。
// 見出しの文字が横に揺れる（404 など）。
// - 最初の HTML（JS が無い・水和の前）と、動きを減らす設定では、揺れない文字の見出し。
// - 水和して動かせるときだけ、揺れの canvas（aria-hidden）を重ねる。canvas が描けたら、見えていた文字を読み上げ専用（sr-only）にする
//   （描けるまで文字を消さない。読み上げは見出しの文字の 1 回だけ）。
// - 自動で揺れ続けるので、一時停止のボタン（a11y の MotionPause）を見出しの後ろに置く（2.2.2）。止めると揺れを 0 にして描き直しを止める。
//   止めた結果はページを移っても残る（sessionStorage）。
// - hover で揺れを強める動きは切る（見出しはフォーカスできず、キーボードで同じ反応を起こせない）。描き直しは 1 秒に 30 回まで。
import { useState } from "react";
import { MotionPause, useReducedMotion } from "@/modules/a11y/client";
import FuzzyText from "../vendor/react-bits/FuzzyText/FuzzyText";
import { readyAttribute, useHydrated } from "../lib/use-hydrated";
import type { MotionPauseCopy } from "../lib/types";

export interface FuzzyTextIslandProps extends MotionPauseCopy {
  text: string;
  as?: "h1" | "h2";
  fontSize?: string;
  storageKey?: string;
  className?: string;
}

export default function FuzzyTextIsland({
  text,
  as: Tag = "h2",
  fontSize = "clamp(3rem, 12vw, 8rem)",
  storageKey = "motion:fuzzy-text",
  pauseLabel,
  resumeLabel,
  pauseTarget,
  pauseTone = "light",
  className,
}: FuzzyTextIslandProps) {
  const reduced = useReducedMotion();
  const hydrated = useHydrated();
  const [paused, setPaused] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const animate = hydrated && !reduced;

  return (
    <div className="flex flex-wrap items-center gap-4">
      <Tag
        data-rb="fuzzy-text"
        data-rb-text={text}
        {...readyAttribute(hydrated)}
        className={["m-0 leading-none", className].filter(Boolean).join(" ")}
        style={{ fontSize }}
      >
        <span className={animate && drawn ? "sr-only" : undefined}>{text}</span>
        {animate && (
          <FuzzyText
            fontSize={fontSize}
            fontWeight={700}
            paused={paused}
            onReady={() => setDrawn(true)}
            className={drawn ? "block max-w-full" : "hidden"}
          >
            {text}
          </FuzzyText>
        )}
      </Tag>
      {animate && (
        <MotionPause
          pauseLabel={pauseLabel}
          resumeLabel={resumeLabel}
          target={pauseTarget}
          tone={pauseTone}
          storageKey={storageKey}
          onToggle={setPaused}
        />
      )}
    </div>
  );
}
