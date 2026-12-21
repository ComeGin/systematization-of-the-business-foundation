// 実績の展示の壁の額（設計書 docs/superpowers/specs/2026-12-16-story-scroll-redesign-design.md §9.1。2026-12-19 の Task 12）。
// 額は実績だけの 3 枠（自社の額〈体験・JIS・Lighthouse・エージェント〉は外した）。枠の数は先に決めて、構図を崩さない。
// 枠 i は cases の i 番目の会社。掲載許可が granted の件だけ額になり、許可の無い件の枠は無地の額（null）。
// 移り先はその会社の実績の詳細（/cases/<id>/）。Tips の画像は展示の壁の静止画（cases）。
import type { CaseStudy } from "@/modules/site-content/cases";
import type { FrameDef } from "./types";
import type { FrameArt } from "./frame-art";

export const FRAME_SLOTS = 3;

/** 壁の額を左から順に。長さは常に FRAME_SLOTS。許可の無い件と空きは null */
export function wallFrames(
  cases: readonly CaseStudy[],
): readonly (FrameDef | null)[] {
  return Array.from({ length: FRAME_SLOTS }, (_, i) => {
    const c = cases[i];
    if (!c || c.permission !== "granted") return null;
    return {
      id: `case:${c.id}`,
      kind: "case",
      href: `/cases/${c.id}/`,
      still: "cases",
    } satisfies FrameDef;
  });
}

/**
 * 額の絵の中身（社名・導入事例の見出し・ロゴ）。空きは null（無地の額）。
 * logoUrl は media の case-logos のロゴの URL を返す関数（ページは Astro の画像の src、書き出しの道具は Vite の ?url）。
 */
export function wallFrameArts(
  cases: readonly CaseStudy[],
  logoUrl: (key: NonNullable<CaseStudy["logo"]>) => string | null = () => null,
): (FrameArt | null)[] {
  return wallFrames(cases).map((f) => {
    if (!f) return null;
    const c = cases.find((x) => `case:${x.id}` === f.id);
    return c ? { title: c.company, body: c.title, logo: c.logo ? logoUrl(c.logo) : null } : null;
  });
}
