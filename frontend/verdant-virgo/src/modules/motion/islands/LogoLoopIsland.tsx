// LogoLoop の island（React Bits の LogoLoop。2026-12-17 の Task 9）。sections/react-bits/LogoLoop.astro からだけ使う。
// 道具の名前（文字）が横に流れる帯。ロゴの画像は使わない（第三者のロゴを動く面に載せない。ブランドの規則）。
// - 原本の a11y: 動きを減らす設定では流れない・写し（2 つ目以降の列）は aria-hidden・hover と中へのフォーカスで止まる。
// - 自動で流れ続けるので、一時停止のボタン（a11y の MotionPause）を帯の下に置く（2.2.2）。押すとその場で止まる。止めた結果はページを移っても残る。
// - 端を透明にぼかす（fadeOut）・項目を薄くする（muted）・入りの演出（intro。最初の HTML で項目が透明になる）は使わない
//   （文字の色を透明度で薄めない。JS が無いときも帯の文字が見える）。ドラッグで動かす操作も切る（文字の帯なので選べるままにする）。
// - 動きを減らす設定では一時停止のボタンを出さない（最初から止まっている）。項目が 0 件なら何も出さない。
import { useMemo, useState } from "react";
import { MotionPause, useReducedMotion } from "@/modules/a11y/client";
import LogoLoop, { type LogoItem } from "../vendor/react-bits/LogoLoop/LogoLoop";
import { readyAttribute, useHydrated } from "../lib/use-hydrated";
import type { LogoLoopItem, MotionPauseCopy } from "../lib/types";

export interface LogoLoopIslandProps extends MotionPauseCopy {
  items: readonly LogoLoopItem[];
  ariaLabel: string;
  speed?: number;
  storageKey?: string;
  className?: string;
}

export default function LogoLoopIsland({
  items,
  ariaLabel,
  speed = 40,
  storageKey = "motion:logo-loop",
  pauseLabel,
  resumeLabel,
  pauseTarget,
  pauseTone = "light",
  className,
}: LogoLoopIslandProps) {
  const reduced = useReducedMotion();
  const hydrated = useHydrated();
  const [paused, setPaused] = useState(false);
  const logos = useMemo<LogoItem[]>(
    () =>
      items.map((item) => ({
        node: <span className="type-label whitespace-nowrap">{item.label}</span>,
        title: item.label,
      })),
    [items],
  );
  if (items.length === 0) return null;

  return (
    <div className={["flex flex-col items-start gap-3", className].filter(Boolean).join(" ")}>
      <div data-rb="logo-loop" {...readyAttribute(hydrated)} className="w-full">
        <LogoLoop
          logos={logos}
          ariaLabel={ariaLabel}
          speed={speed}
          gap={40}
          logoHeight={20}
          fadeOut={false}
          muted={0}
          intro={false}
          draggable={false}
          paused={paused || !hydrated}
        />
      </div>
      {hydrated && !reduced && (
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
