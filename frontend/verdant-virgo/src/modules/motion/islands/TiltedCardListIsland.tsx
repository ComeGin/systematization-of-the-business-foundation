// TiltedCard の一覧の island（React Bits の TiltedCard。2026-12-19 の Task 10C の修正 1。レビューの Important 1）。sections/card3d/Tilt3dList.astro からだけ使う。
// トップのサービスの 4 枚は、1 枚ずつ Tilt3d（TiltedCard の island）で包んでいた（島が 4 つ）。一覧（<ul> と <li>）ごと 1 つの island にまとめた。
// 1 枚ずつの振る舞いは TiltedCardIsland（kind="tilt3d"）と同じ（傾き・浮き・キーボード・指・動きを減らす設定。根の印 [data-tilt3d]）。
// 中身はサーバーで出したカード（名前つきの slot。card0・card1 …）。JS が無い・水和の前でも、同じ形のカードがそのまま読める（React の SSR で同じ印の HTML を出す）。
// li に data-swipe-item を付けると、editorial の Swipe（スマホの Carousel）が li の中身（TiltedCard の根）を移して見せる。
// Carousel は、この island の水和が済むまで移さない（SwipeCarouselIsland の hostReady。水和の前に移すと React の水和が合わなくなる）。
import type { ReactNode } from "react";
import TiltedCardIsland from "./TiltedCardIsland";

export interface TiltedCardListIslandProps {
  count: number;
  maxDeg?: number;
  className?: string;
  itemClassName?: string;
  swipeItem?: boolean;
  /** 名前つきの slot（card0・card1 …）。Astro が props として渡す */
  [slot: `card${number}`]: ReactNode;
}

export default function TiltedCardListIsland({ count, maxDeg = 8, className, itemClassName, swipeItem = false, ...slots }: TiltedCardListIslandProps) {
  return (
    <ul className={className} role="list">
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className={itemClassName} data-swipe-item={swipeItem ? "" : undefined}>
          <TiltedCardIsland kind="tilt3d" maxDeg={maxDeg}>
            {(slots as Record<string, ReactNode>)[`card${i}`]}
          </TiltedCardIsland>
        </li>
      ))}
    </ul>
  );
}
