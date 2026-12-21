// motion モジュールのブラウザ用の公開口（.astro を含まない）。island（React）の中から使う部品はここから import する。
export { default as SendStatusMark } from "./components/SendStatusMark";
export { default as SendStatusAnnouncer } from "./components/SendStatusAnnouncer";
export {
  DURATION,
  EASE,
  SPIN_PERIOD,
  cubicBezier,
  easing,
  cssColor,
  type DurationName,
  type EaseName,
} from "./lib/tokens";
export {
  runWhenVisible,
  type RunWhenVisibleOptions,
} from "./lib/run-when-visible";
export { OSAKA, canUseWebGL, loadThree } from "./lib/three";
export { formatCount } from "./lib/count";
// React Bits の部品の island（2026-12-17 の Task 9）はここから export しない。島の chunk（BlurText の motion など）は tree-shaking で落ちず、
// この入口を読むほかの島（トップの AtelierHeroControls・問い合わせの ContactForm）に副作用の import として漏れるため（修正ラウンド 1 の I-1）。
// ページは motion/index.ts の .astro の包みを使う。
export type {
  SendStatusState,
  SendStatusMarkProps,
  SendStatusAnnouncerProps,
} from "./lib/types";
export type { MotionZone } from "./lib/zone";
