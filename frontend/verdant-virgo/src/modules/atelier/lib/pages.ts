// ページごとの冒頭の静止画のカメラ（spec §7）と、パスからページへの対応。
// A（トップ・サービス一覧・詳細・実績・404）は背景に全面で敷くので Mobile 用の縦長の構図を別に撮る。B は 4:3 の 1 枚を Mobile でも使う。
import type { PageKey, PortraitLens, StillView } from "./types";

const view = (
  key: PageKey,
  {
    mobile = false,
    showsAvatar = false,
    portrait,
  }: { mobile?: boolean; showsAvatar?: boolean; portrait?: PortraitLens } = {},
): StillView => ({
  camera: `cam_${key.replace(":", "_")}`,
  showsAvatar,
  mobile,
  ...(portrait ? { portrait } : {}),
});

export const STILL_VIEWS: Readonly<Record<PageKey, StillView>> = {
  top: view("top", { mobile: true, showsAvatar: true }),
  services: view("services", { mobile: true }),
  "service:environment-setup": view("service:environment-setup", {
    mobile: true,
  }),
  "service:development": view("service:development", { mobile: true }),
  "service:consulting": view("service:consulting", { mobile: true }),
  "service:partnership": view("service:partnership", { mobile: true }),
  about: view("about", { showsAvatar: true }),
  pricing: view("pricing"),
  blog: view("blog"),
  contact: view("contact"),
  contactThanks: view("contactThanks"),
  accessibility: view("accessibility"),
  // 実績・404 も冒頭が全面の 3D の場所になるので、A と同じく縦長の構図を撮る（2026-12-17）
  // 2026-12-19（Task 12 の修正 1。I1）: 縦長でも額 3 枚（枠ごと）が入るようにする。
  // cam_cases（glb。lens 24mm）から見て、額の左端は視線の 23° 左、右端は 29° 右（build_atelier.py の額の並び）。
  // 視線を右へ 3° 回して並びを真ん中（左右とも約 26°）にし、横の画角を 62° にする（額の外側は 3:4 の絵の左右 9% より内。
  // 背の高いスマホで冒頭の枠が 3:4 より縦長〈390×564 で 0.69〉になり、ポスターの cover で左右が 4% ずつ切れても額が欠けない）
  cases: view("cases", { mobile: true, portrait: { hfov: 62, yaw: 3 } }),
  // 404。入口へ戻る途中の通路で止まる（迷った感じ。設計書 §6.2）
  notFound: view("notFound", { mobile: true }),
};

/** カメラ（cam_<key>）の縦長のときの直し。決めていなければ null（縦の画角を保ち、視線も変えない） */
export function portraitLensOf(camera: string): PortraitLens | null {
  for (const view of Object.values(STILL_VIEWS))
    if (view.camera === camera) return view.portrait ?? null;
  return null;
}

/** 縦長の静止画の横縦比（tools/capture-stills.mjs の -mobile の 390×520）。縦長の直しはこの比で画角を決める */
export const PORTRAIT_STILL_ASPECT = 390 / 520;

const SERVICE_SLUGS = [
  "environment-setup",
  "development",
  "consulting",
  "partnership",
] as const;

const FIXED: Readonly<Record<string, PageKey>> = {
  "/": "top",
  "/services": "services",
  "/about": "about",
  "/pricing": "pricing",
  "/blog": "blog",
  "/contact": "contact",
  "/contact/thanks": "contactThanks",
  "/accessibility": "accessibility",
  "/cases": "cases",
};

/** パスを PageKey に直す。アトリエの絵の無いページは null。notFound はパスから決まらないので返さない */
export function pageKeyForPath(path: string): PageKey | null {
  if (!path) return null;
  const p = path.replace(/\/+$/, "") || "/";
  const service = /^\/services\/([^/]+)$/.exec(p);
  if (service) {
    const slug = service[1] as (typeof SERVICE_SLUGS)[number];
    return SERVICE_SLUGS.includes(slug) ? `service:${slug}` : null;
  }
  return FIXED[p] ?? null;
}
