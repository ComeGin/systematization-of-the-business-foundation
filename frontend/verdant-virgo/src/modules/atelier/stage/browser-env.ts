// 3D の層（stage-controller.ts）に渡す、本物のブラウザの API と three の読み込み。
// モジュールを読んだだけでは DOM に触れない（単体テストが stage-controller.ts を読むため）。
// 読み込む素材（glb・空・アバター・額の文字）は AtelierStage.astro が #atelier-stage-config に JSON で出す。
import { canUseWebGL, loadThree } from "@/modules/motion/lib/three";
import { softwareRendering } from "../lib/gpu";
import type { AvatarFigureOptions } from "@/modules/avatar/lib/figure";
import type { FrameArt } from "../lib/frame-art";
import type { Quality } from "../lib/quality";
import type { Phase } from "../lib/types";
import type { StageEnv, StageStatus } from "./stage-controller";

export const STAGE_HOST_ID = "atelier-stage";
export const STAGE_CONFIG_ID = "atelier-stage-config";
const QUALITY_KEY = "atelier:quality";
const POS_KEY = "atelier:pos";
const PAUSE_KEY = "motion:atelier";
const MOBILE_QUERY = "(max-width: 767px)";
const PHASES: readonly Phase[] = ["morning", "day", "dusk", "night"];

/** AtelierStage.astro が出す読み込みの設定 */
export interface StageConfig {
  glbUrl: string;
  mobileGlbUrl: string;
  skyUrls: Partial<Record<Phase, string>>;
  avatar: AvatarFigureOptions;
  frames: readonly (FrameArt | null)[];
}

const store = () => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

function readConfig(): StageConfig {
  const el = document.getElementById(STAGE_CONFIG_ID);
  if (!el?.textContent)
    throw new Error(
      "#atelier-stage-config がありません（BaseLayout に AtelierStage を置く）",
    );
  return JSON.parse(el.textContent) as StageConfig;
}

/** head の inline script が付けた時間帯（無ければ昼） */
function currentPhase(): Phase {
  const value = document.documentElement.dataset.atelierPhase as
    Phase | undefined;
  return value && PHASES.includes(value) ? value : "day";
}

export function readQuality(): Quality | null {
  try {
    const raw = store()?.getItem(QUALITY_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<Quality>;
    return typeof value.live === "boolean" && typeof value.dpr === "number"
      ? { live: value.live, dpr: value.dpr }
      : null;
  } catch {
    return null;
  }
}

export function readPos(): number {
  const value = Number(store()?.getItem(POS_KEY));
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

export function writePos(t: number) {
  try {
    store()?.setItem(POS_KEY, t.toFixed(4));
  } catch {
    // 残せなくても歩ける（戻ってきたときに入口から描くだけ）
  }
}

export function isPaused(): boolean {
  return store()?.getItem(PAUSE_KEY) === "paused";
}

/** 保存データ（Save-Data）の設定 */
function saveData(): boolean {
  const connection = (
    navigator as Navigator & { connection?: { saveData?: boolean } }
  ).connection;
  return connection?.saveData === true;
}

/** GSAP の ScrollTrigger の数（漏れの検査）。章（story の client/chapter.ts。GSAP を読むページだけ）が ScrollTrigger.getAll().length を登録する。登録が無いページ（GSAP を読んでいない）は 0 */
let countScrollTriggers: () => number = () => 0;
export function setScrollTriggerCounter(fn: () => number) {
  countScrollTriggers = fn;
}

/** 3D の層を置く要素（BaseLayout の AtelierStage。transition:persist で全ページで同じ要素） */
export function stageHost(): HTMLElement | null {
  return document.getElementById(STAGE_HOST_ID);
}

export function browserEnv(): StageEnv {
  return {
    canUseWebGL,
    softwareRendering,
    reducedMotion: () =>
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    blocked: () => (saveData() ? "save-data" : isPaused() ? "paused" : null),
    createCanvas() {
      const canvas = document.createElement("canvas");
      canvas.setAttribute("aria-hidden", "true");
      canvas.className = "atelier__canvas";
      canvas.dataset.atelierCanvas = "";
      stageHost()?.appendChild(canvas);
      return canvas;
    },
    dropCanvas: (canvas) => canvas.remove(),
    async loadScene(canvas, camera) {
      const config = readConfig();
      const [three, { createAtelierScene }, { renderFrameArt }] =
        await Promise.all([
          loadThree(),
          import("../lib/scene"),
          import("../lib/frame-art"),
        ]);
      const font = getComputedStyle(document.body).fontFamily;
      // 額の絵はロゴ（画像）を読んでから描く（2026-12-19 の Task 12）。並べて読む
      const frameTextures = await Promise.all(
        config.frames.map((art) => (art ? renderFrameArt(art, font) : null)),
      );
      return createAtelierScene(three, canvas, {
        glbUrl: window.matchMedia(MOBILE_QUERY).matches
          ? config.mobileGlbUrl
          : config.glbUrl,
        skyUrls: config.skyUrls,
        phase: currentPhase(),
        camera,
        avatar: config.avatar,
        // 額の文字は site-content が正本。描く書体はサイトの和文（書き出しの道具も同じ関数）
        frameTextures,
      });
    },
    raf: (cb) => requestAnimationFrame(cb),
    caf: (id) => cancelAnimationFrame(id),
    now: () => performance.now(),
    visible: () => document.visibilityState === "visible",
    onStatus(status: StageStatus) {
      const root = document.documentElement;
      if (status === "idle") root.removeAttribute("data-stage");
      else root.setAttribute("data-stage", status);
    },
    topWalkT: readPos,
    quality: readQuality,
    saveQuality(q) {
      try {
        store()?.setItem(QUALITY_KEY, JSON.stringify(q));
      } catch {
        // 残せなくても、このページでは判定どおりに動く
      }
    },
    mobile: () => window.matchMedia(MOBILE_QUERY).matches,
    deviceDpr: () => window.devicePixelRatio || 1,
    countCanvases: () =>
      document.querySelectorAll("canvas[data-atelier-canvas]").length,
    scrollTriggers: () => countScrollTriggers(),
  };
}
