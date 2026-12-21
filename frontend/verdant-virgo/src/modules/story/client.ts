// story モジュールのブラウザ用の公開口（.astro を含まない）。
export {
  BRAND_PALETTE,
  isTone,
  TONE_ORDER,
  TONES,
  type Tone,
  type ToneColors,
} from "./lib/tones";
export { probeRootMargin, toneUnder, type ToneSection } from "./lib/header-tone";
export {
  HEADER_TONE_ATTRIBUTE,
  SITE_HEADER_SELECTOR,
  HEADER_TONE_INSTANT_ATTRIBUTE,
  TONE_SECTION_SELECTOR,
  watchHeaderTone,
} from "./lib/header-tone-watch";
export { splitWords } from "./lib/split";
export { pinDistance, PIN_MOBILE_BELOW } from "./lib/pin";
export { progressAt, type ChapterSpan, type ProgressState } from "./lib/progress";
export { trackProgress, STORY_PROGRESS_SELECTOR } from "./client/progress";
