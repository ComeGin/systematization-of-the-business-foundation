// ページ移動の演出（歩く・入れ替える・静かに溶ける…）の判定。DOM・three に触れない純粋な関数。
// 判定表は設計書 §6.1・§6.5・§6.6。
import { classifyPath, listingGroup, type PathKind } from "./places";

/** list は一覧だけの入れ替え（2026-12-20 の U2。ブログの一覧どうし。中身を溶かさず、ヒーローとタブを残す） */
export type NavMode = "walk" | "swap" | "quiet" | "instant" | "still" | "list";

export interface NavEnv {
  /** prefers-reduced-motion が reduce */
  reducedMotion: boolean;
  /** live: 3D が動いている／still: 静止画の段階／none: 3D を読み込んでいない */
  stage: "live" | "still" | "none";
}

export interface NavPlan {
  mode: NavMode;
  from: PathKind;
  to: PathKind;
  durationMs: number;
}

/** 各演出の長さ（ms）。walk は距離で決まる（walkDurationMs） */
export const NAV_MS = {
  instant: 180,
  /** 一覧だけの入れ替えの、新しい一覧の浮かび上がり（router.css。reduced-motion では動かさない） */
  list: 200,
  swap: 240,
  quiet: 320,
  still: 480,
  walkMin: 600,
  walkMax: 1200,
} as const;

/** 距離がこの値（m）以上の歩きは最長の時間にする */
const WALK_FAR_M = 12;

/**
 * 歩く時間。0m で walkMin、12m 以上で walkMax、間は直線で増える。
 * 距離が分からない（null・NaN）ときは最長。負の距離は 0 として扱う。
 */
export function walkDurationMs(distanceM: number | null): number {
  if (distanceM === null || Number.isNaN(distanceM)) return NAV_MS.walkMax;
  const d = Math.min(Math.max(distanceM, 0), WALK_FAR_M);
  return NAV_MS.walkMin + ((NAV_MS.walkMax - NAV_MS.walkMin) * d) / WALK_FAR_M;
}

function samePlace(a: PathKind, b: PathKind): boolean {
  return a.kind === "place" && b.kind === "place" && a.place === b.place;
}

/**
 * 移動の演出を決める。上から先に当たったものを採る。
 * 0. 一覧だけを入れ替える組どうし（ブログの一覧どうし。listingGroup）→ list（reduced-motion でも list。動かさないのは router.css が決める）
 * 1. reduced-motion → instant
 * 2. どちらかが規約・ポリシー → quiet
 * 3. 3D が静止画の段階か未読み込み → still
 * 4. 同じ場所どうし（ブログ記事どうしなど）→ swap
 * 5. それ以外 → walk
 */
export function planNavigation(
  fromPath: string,
  toPath: string,
  env: NavEnv,
  distanceM: number | null = null,
): NavPlan {
  const from = classifyPath(fromPath);
  const to = classifyPath(toPath);
  const plan = (mode: NavMode, durationMs: number): NavPlan => ({
    mode,
    from,
    to,
    durationMs,
  });

  const group = listingGroup(fromPath);
  if (group !== null && group === listingGroup(toPath))
    return plan("list", NAV_MS.list);
  if (env.reducedMotion) return plan("instant", NAV_MS.instant);
  if (from.kind === "quiet" || to.kind === "quiet")
    return plan("quiet", NAV_MS.quiet);
  if (env.stage !== "live") return plan("still", NAV_MS.still);
  if (samePlace(from, to)) return plan("swap", NAV_MS.swap);
  return plan("walk", walkDurationMs(distanceM));
}
