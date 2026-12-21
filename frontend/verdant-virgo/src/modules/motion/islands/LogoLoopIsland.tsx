// LogoLoop の island（React Bits の LogoLoop。2026-12-17 の Task 9）。sections/react-bits/LogoLoop.astro からだけ使う。
// 道具の名前（文字）が横に流れる帯。ロゴの画像は使わない（第三者のロゴを動く面に載せない。ブランドの規則）。
// - 原本の a11y: 動きを減らす設定では流れない・写し（2 つ目以降の列）は aria-hidden・hover と中へのフォーカスで止まる。
// - 自動で流れ続けるので、一時停止のボタン（a11y の MotionPause）を帯の下に置く（2.2.2）。押すとその場で止まる。止めた結果はページを移っても残る。
// - 端を透明にぼかす（fadeOut）・項目を薄くする（muted）・入りの演出（intro。最初の HTML で項目が透明になる）は使わない
//   （文字の色を透明度で薄めない。JS が無いときも帯の文字が見える）。ドラッグで動かす操作も切る（文字の帯なので選べるままにする）。
// - 動きを減らす設定では一時停止のボタンを出さない（最初から止まっている）。項目が 0 件なら何も出さない。
// - 止まっているとき（動きを減らす設定・水和の前・JavaScript なし・一時停止で止めたとき）は、流れる帯ではなく、折り返す静的な一覧
//   （<ul>）で全部の項目を見せる。帯は overflow を隠すので、止まったままでは Mobile の幅で一部の項目しか見えないため（修正ラウンド 1 の I-2）。
//   流れる帯を出すのは、水和したあと・動きを減らす設定でない・一時停止で止めていないときだけ
//   （CSS の (prefers-reduced-motion: no-preference) and (scripting: enabled) に当たる条件。最初の HTML は必ず一覧）。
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
  const flowing = hydrated && !reduced && !paused;

  return (
    <div className={["flex flex-col items-start gap-3", className].filter(Boolean).join(" ")}>
      <div data-rb="logo-loop" {...readyAttribute(hydrated)} className="w-full">
        {flowing ? (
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
          />
        ) : (
          // 止まっているときの一覧。帯と同じ文字の大きさ・間隔で、幅に収まらなければ折り返す
          // a11y: role="list" を明示する（Safari は list-style を消した <ul> を一覧として読まないため。2026-12-18 の Task 9 のレビューの持ち越し）
          <ul role="list" aria-label={ariaLabel} className="flex flex-wrap items-center gap-x-10 gap-y-3 py-2">
            {items.map((item) => (
              <li key={item.label}>
                <span className="type-label whitespace-nowrap">{item.label}</span>
              </li>
            ))}
          </ul>
        )}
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
