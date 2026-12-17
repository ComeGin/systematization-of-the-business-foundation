// page-transition モジュールのブラウザ用の公開口（.astro を含まない）。部品の <script> はここから onPage を import する。
export { onPage, type PageCleanup } from "./lib/lifecycle";
export { classifyPath, type Place, type PathKind } from "./lib/places";
export {
  planNavigation,
  walkDurationMs,
  NAV_MS,
  type NavMode,
  type NavEnv,
  type NavPlan,
} from "./lib/plan";
