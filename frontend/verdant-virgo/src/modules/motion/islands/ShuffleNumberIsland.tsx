// ShuffleNumber の island（React Bits の Shuffle。2026-12-18 の Task 10C。設計書 4.7 節）。sections/react-bits/ShuffleNumber.astro からだけ使う。
// - 章番号が章に入ったとき 1 回だけ入れ替わって止まる（triggerOnce。hover では動かさない）。0.35 秒＋字ごとの遅れ 0.03 秒で 0.6 秒以内。
// - 文字が横に滑るだけで明るさは変えない（色の変化・文字の乱れ〈scrambleCharset〉は使わない。1 秒に 3 回を超えて明るさが変わらない）。
// - 動く前も文字は見えている（原本の invisible を外した。vendor の印 // a11y:）。動きを減らす設定では動かない（原本）。
// - 飾りの番号なので、置く側（ChapterHead）が aria-hidden の中に置く。
import Shuffle from "../vendor/react-bits/Shuffle/Shuffle";

export interface ShuffleNumberIslandProps {
  text: string;
  className?: string;
}

export default function ShuffleNumberIsland({ text, className }: ShuffleNumberIslandProps) {
  return (
    <Shuffle
      text={text}
      tag="span"
      className={className}
      textAlign="inherit"
      shuffleDirection="right"
      duration={0.35}
      stagger={0.03}
      maxDelay={0}
      shuffleTimes={1}
      triggerOnce
      triggerOnHover={false}
      respectReducedMotion
      effect="slide"
    />
  );
}
