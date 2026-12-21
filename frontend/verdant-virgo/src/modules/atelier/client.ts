// atelier モジュールのブラウザ用の公開口（.astro を含まない）。island・素の <script>・単体テストはここから import する。
// three を使う描画（lib/scene.ts）はここから出さない（島が出すと決めたときだけ動的 import する）。
export { PROPS, assertPropsOneToOne } from "./lib/props";
export { FRAME_SLOTS, wallFrames } from "./lib/frames";
export { STILL_VIEWS, pageKeyForPath } from "./lib/pages";
export { createRail, LANE_SWITCH_MAX_GAP, LEFT_LANE_DX, type Rail } from "./lib/route";
export { createWalker, type Walker } from "./lib/walk";
export {
  PHASE_BOUNDS,
  PHASE_LIGHTS,
  PHASE_STORAGE_KEY,
  phaseAt,
  visitPhase,
  type PhaseLight,
} from "./lib/sky";
export { MOTIONS, pickMotion } from "./lib/motions";
export { afterFlight } from "./lib/transition";
export { decideQuality, type Quality } from "./lib/quality";
export { readGlbJson, type GlbJson } from "./lib/glb";
export {
  layoutMarkers,
  type MarkerPoint,
  type MarkerLayoutOptions,
} from "./lib/markers";
export type {
  PageKey,
  PropId,
  PropDef,
  FrameId,
  FrameDef,
  StillView,
  Phase,
  MotionName,
} from "./lib/types";
// ページごとの 3D の層のつなぎ（Router の取り戻しが settleStageOnPage を呼ぶ。2026-12-20 の最終レビューで公開口に出した）
export { bindStagePages, settleStageOnPage } from "./stage/bind";
export {
  getStage,
  type StageController,
  type StageStatus,
  type StageStats,
} from "./stage/stage-controller";
export { liftStage } from "./stage/layout";
export {
  isPaused as isAtelierPaused,
  // 漏れの検査の ScrollTrigger の数え方（GSAP を読む部品〈story の章〉が登録する。2026-12-17 の Task 7）
  setScrollTriggerCounter,
} from "./stage/browser-env";
export { planCameraPath, pathLength, type CamPose } from "./lib/camera-path";
