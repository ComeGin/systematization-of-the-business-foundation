// メディアクエリに合うか（2026-12-18。Task 10C）。サーバーと水和の最初の描画は false（最初の HTML と水和の結果をそろえる）。
// スマホだけの部品（SwipeCarousel など）は、水和の後に合うと分かってから描く。
import { useEffect, useState } from "react";

/** スマホ（幅 767px 以下。Tailwind の md〈48rem〉の手前） */
export const MOBILE_QUERY = "(width < 48rem)";

export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const list = window.matchMedia(query);
    const sync = () => setMatches(list.matches);
    sync();
    list.addEventListener("change", sync);
    return () => list.removeEventListener("change", sync);
  }, [query]);
  return matches;
}
