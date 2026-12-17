// ToolMarquee の流れ（React Bits の LogoLoop を 3 本。2026-12-18 の Task 9B）。sections/marquee3d/ToolMarquee.astro からだけ使う
// （client:visible の rootMargin 200px。画面に入る少し前に水和する。面の高さは固定なので、水和してもレイアウトがずれない）。
// 置き場所は、奥へ傾いた CSS 3D の面（[data-marquee-plane]）の中。面ごと aria-hidden かつ inert で、読み上げ・フォーカスに出ない
// （読み上げ用の一覧は ToolMarquee の <ul> が 1 つだけ持つ）。
// - 本ごとに向きを交互にする（左・右・左）。並びの始まりも本ごとにずらす（3 本が同じ順に並ばない）。
// - 止める: 置き場所（#tool-marquee）の一時停止のボタン（data-motion-paused）・止める手段のボタンが水和する前（data-motion-ready が無い。2.2.2）・
//   ポインターを載せている間（マウス）・指で押している間（data-touch-press）。止まると LogoLoop の rAF も止まる（paused。原本の動き）。
// - 動きを減らす設定では何も描かない（ToolMarquee の CSS で面も display: none）。
// - 各本の根の data-rb="logo-loop"・data-direction・data-rb-ready は e2e の手がかり。見た目・読み上げには関わらない。
import { useEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "@/modules/a11y/client";
import { Badge } from "@/components/ui/badge";
import LogoLoop, { type LogoItem } from "../vendor/react-bits/LogoLoop/LogoLoop";
import { useHostMotion } from "../lib/use-host-motion";
import { readyAttribute, useHydrated } from "../lib/use-hydrated";

export interface MarqueeLanesIslandProps {
  items: readonly string[];
}

const DIRECTIONS = ["left", "right", "left"] as const;
/** 流れの速さ（px／秒）。1 本の 1 周（約 1,500px）が ambient（8 秒）の 3 倍前後になる速さ */
const SPEED = 60;

export default function MarqueeLanesIsland({ items }: MarqueeLanesIslandProps) {
  const anchor = useRef<HTMLDivElement>(null);
  const hydrated = useHydrated();
  const reduced = useReducedMotion();
  const host = useHostMotion(anchor, "#tool-marquee");
  const [hovered, setHovered] = useState(false);

  // ポインター（マウス）を置き場所の上に載せている間は止める（面は inert でポインターを受けないので、根で聞く）
  useEffect(() => {
    const root = anchor.current?.closest<HTMLElement>("#tool-marquee");
    if (!root) return undefined;
    const enter = (event: PointerEvent) => event.pointerType === "mouse" && setHovered(true);
    const leave = (event: PointerEvent) => event.pointerType === "mouse" && setHovered(false);
    root.addEventListener("pointerenter", enter);
    root.addEventListener("pointerleave", leave);
    return () => {
      root.removeEventListener("pointerenter", enter);
      root.removeEventListener("pointerleave", leave);
    };
  }, []);

  // 帯を描いたことを根に知らせる（data-marquee-ready）。付くまで ToolMarquee は読み上げ用の一覧を目に見える形で出す
  // （水和の前・この island の JS が失敗したときも、ツールの名前が見える。修正ラウンド 1 の I-1）
  const drawn = hydrated && !reduced;
  useEffect(() => {
    const root = anchor.current?.closest<HTMLElement>("#tool-marquee");
    if (!root || !drawn) return undefined;
    root.setAttribute("data-marquee-ready", "");
    return () => root.removeAttribute("data-marquee-ready");
  }, [drawn]);

  const lanes = useMemo<LogoItem[][]>(
    () =>
      DIRECTIONS.map((_, lane) => {
        const shift = Math.floor((items.length * lane) / DIRECTIONS.length);
        return [...items.slice(shift), ...items.slice(0, shift)].map((name) => ({
          node: (
            <Badge variant="outline" className="tool-marquee__chip" data-marquee-chip="">
              {name}
            </Badge>
          ),
          title: name,
        }));
      }),
    [items],
  );

  const paused = !host.ready || host.paused || hovered || host.pressed;
  // 根は箱を持つ（display: contents にしない）。client:visible は island の子の要素が画面に入るのを IntersectionObserver で待つので、
  // 箱の無い子では水和しない（2026-12-18 の Task 9B の検査で見つけた）。高さは 3 本分を最初から取る（ToolMarquee の CSS）
  return (
    <div ref={anchor} className="tool-marquee__lanes">
      {drawn &&
        lanes.map((logos, lane) => (
          <div
            key={lane}
            className="tool-marquee__lane"
            data-marquee-lane=""
            data-marquee-track=""
            data-rb="logo-loop"
            data-direction={DIRECTIONS[lane]}
            {...readyAttribute(hydrated)}
          >
            <LogoLoop
              logos={logos}
              direction={DIRECTIONS[lane]}
              speed={SPEED}
              gap={16}
              logoHeight={16}
              pauseOnHover={false}
              fadeOut={false}
              muted={0}
              intro={false}
              draggable={false}
              paused={paused}
            />
          </div>
        ))}
    </div>
  );
}
