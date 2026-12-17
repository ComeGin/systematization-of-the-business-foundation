// island が水和したか（最初の effect が走ったか）。React Bits の包み（islands/*Island.tsx。2026-12-17 の Task 9）が使う。
// 包みは根に data-rb-ready を、水和した後にだけ付ける（e2e が水和を待つ手がかり。見た目・読み上げには関わらない）。
import { useEffect, useState } from "react";

export function useHydrated(): boolean {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  return hydrated;
}

/** 水和した後だけ data-rb-ready を付ける属性 */
export const readyAttribute = (hydrated: boolean) =>
  hydrated ? { "data-rb-ready": "" } : {};
