// page-transition モジュールのブラウザ用の公開口（.astro を含まない）。部品の <script> はここから onPage を import する。
export { onPage, type PageCleanup, type PageCleanupInfo } from "./lib/lifecycle";
export {
  navGenerations,
  createNavGenerations,
  type NavGenerations,
} from "./lib/generation";
export { classifyPath, foldsWhileConsent, listingGroup, type Place, type PathKind } from "./lib/places";
export {
  planNavigation,
  walkDurationMs,
  NAV_MS,
  type NavMode,
  type NavEnv,
  type NavPlan,
} from "./lib/plan";
export {
  applyScrollIntent,
  decideScrollIntent,
  takeScrollIntent,
  trackScrollIntent,
  type ScrollFacts,
  type ScrollIntent,
} from "./lib/scroll-intent";
export {
  clearKeepMarks,
  focusAndAnnounce,
  partialScrollTop,
  partialShortfall,
  preparePartialSwap,
  restorePartialScroll,
  restoreTraverseShortfall,
  type AnchorFacts,
  type PartialSwap,
  type ShortfallFacts,
} from "./lib/partial";
