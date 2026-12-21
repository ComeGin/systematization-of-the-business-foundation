// 3D の層の司令塔（設計書 §5・§6。2026-12-17 の Task 4）。全ページで 1 つの canvas と three のシーンを持ち、
// ページ移動のときにカメラを今の場所から行き先の場所へ歩かせる。
// - DOM（canvas を置く所・大きさ）は stage/layout.ts、ページごとのつなぎ（冒頭の場所・見えているか）は stage/bind.ts が受け持つ。
//   ここは「3D を出すか・どこにカメラを置くか・いつ描くか」だけを決める（ブラウザの API は StageEnv から受け取る。単体テストは偽物を渡す）。
// - 状態（status）: idle（まだ）→ loading → live（3D が動く）／still（出さない: reduced-motion・WebGL なし・遅い端末・保存データ・一時停止）／failed（読めなかった）。
// - 描く繰り返し（rAF）は 1 本だけ。歩いている間と、onFrame の合図（トップのヒーローの歩く操作・星・アバター）が続きを望む間だけ回す。
//   覆われている間（setVeiled(true)。冒頭の場所が画面の外）とタブが裏の間は回さない。
// - 歩く時間の上限は durationMs + 500ms（setTimeout で必ず解決する。描画が止まった端末でも移動を待たせない）。
import { decideQuality, type Quality } from "../lib/quality";
import { STILL_VIEWS } from "../lib/pages";
import type { PageKey } from "../lib/types";
import type { AtelierCamera, AtelierScene, SceneView } from "../lib/scene";
import { pathLength, planCameraPath, type CamPose } from "../lib/camera-path";
import { easing } from "@/modules/motion/lib/tokens";
import { browserEnv } from "./browser-env";

/** 3D の場所（page-transition の Place と同じ。atelier の PageKey） */
export type Place = PageKey;
export type StageStatus = "idle" | "loading" | "live" | "still" | "failed";
export interface StageStats {
  canvases: number;
  geometries: number;
  textures: number;
  rafLoops: number;
  scrollTriggers: number;
}

export interface StageController {
  readonly status: StageStatus;
  readonly place: Place | null;
  /** その場所の 3D を用意する（初めてなら読み込む）。live なら、違う場所にいるときは瞬時に移る */
  ensure(place: Place): Promise<void>;
  /** 歩いて行く。live でなければ場所を覚えるだけで即座に解決する */
  walkTo(place: Place, durationMs: number): Promise<void>;
  /** 歩かずに置く */
  jump(place: Place): void;
  /** 今の場所から行き先までの歩く道の長さ（m）。場所が無い・3D が無いときは null */
  distanceTo(place: Place): number | null;
  /** 覆われている（冒頭の場所が画面の外・静かなページ）。true の間は描かない */
  setVeiled(veiled: boolean): void;
  scene(): AtelierScene | null;
  stats(): StageStats;
  /** 以下は Produces の外（README）。毎フレームの合図。true を返す間は続けて描く */
  onFrame(fn: (dtMs: number) => boolean): () => void;
  /** 止まっている繰り返しを起こす（合図を出す側が「動き出した」ときに呼ぶ） */
  wake(): void;
  /** 止まっている間に 1 枚だけ描き直す */
  renderOnce(): void;
  /** canvas の大きさ（CSS px）と枠の位置。layout が呼ぶ */
  resize(width: number, height: number, view: SceneView | null): void;
  /** 状態の変化を聞く。戻り値でやめる */
  subscribe(fn: (status: StageStatus) => void): () => void;
  /** 歩いている途中か */
  readonly walking: boolean;
  /** 今の canvas（3D が無ければ null） */
  readonly canvas: HTMLCanvasElement | null;
}

/** ブラウザの API と three の読み込み。getStage は本物を、単体テストは偽物を渡す */
export interface StageEnv {
  canUseWebGL(): boolean;
  /** ソフトウェア描画（GPU が無い）か（lib/gpu.ts）。保存した判定（quality）が無いときだけ聞く */
  softwareRendering(): boolean;
  reducedMotion(): boolean;
  /** 3D を出さない理由（保存データ・一時停止）。無ければ null。"paused" は止めるのをやめたら ensure でやり直す */
  blocked(): "save-data" | "paused" | null;
  createCanvas(): HTMLCanvasElement;
  dropCanvas(canvas: HTMLCanvasElement): void;
  loadScene(
    canvas: HTMLCanvasElement,
    camera: AtelierCamera,
  ): Promise<AtelierScene>;
  raf(cb: (now: number) => void): number;
  caf(id: number): void;
  now(): number;
  /** タブが表に出ているか */
  visible(): boolean;
  onStatus(status: StageStatus): void;
  /** トップの一人称の位置（sessionStorage の atelier:pos） */
  topWalkT(): number;
  quality(): Quality | null;
  saveQuality(q: Quality): void;
  mobile(): boolean;
  deviceDpr(): number;
  countCanvases(): number;
  scrollTriggers(): number;
}

/** 歩く時間の上限に足す余裕（ms。brief の「durationMs + 500」） */
const WALK_GRACE_MS = 500;
/** 端末の速さを測る時間（ms） */
const MEASURE_MS = 3000;
/**
 * 測り始めに捨てるフレームの数。読み込みの直後のフレームは、シェーダーの準備・glb の展開で長く止まる（GPU の無い機械で数秒）。
 * 時間にも数えない（数えると、その 1 フレームで測る時間が尽き、判定の材料が空になって「速い」と決まってしまう）
 */
const WARMUP_FRAMES = 2;

interface Walk {
  path: CamPose[];
  /** 各点までの道のり（m） */
  at: number[];
  total: number;
  fov: [number, number];
  aspect: [number, number];
  to: Place;
  start: number;
  durationMs: number;
  timer: ReturnType<typeof setTimeout>;
  resolve: () => void;
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const lerp3 = (
  a: readonly number[],
  b: readonly number[],
  k: number,
): [number, number, number] => [
  lerp(a[0], b[0], k),
  lerp(a[1], b[1], k),
  lerp(a[2], b[2], k),
];

export function createStageController(env: StageEnv): StageController {
  let status: StageStatus = "idle";
  let stillReason: ReturnType<StageEnv["blocked"]> | "other" = null;
  let place: Place | null = null;
  let scene: AtelierScene | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let loading: Promise<void> | null = null;
  let veiled = false;
  let walk: Walk | null = null;
  let raf = 0;
  let looping = false;
  let last = 0;
  let size: { w: number; h: number; view: SceneView | null } | null = null;
  const hooks = new Set<(dtMs: number) => boolean>();
  const listeners = new Set<(s: StageStatus) => void>();
  const measure = { on: false, ms: 0, skipped: 0, samples: [] as number[] };
  const ease = easing("emphasized");

  const setStatus = (next: StageStatus) => {
    if (status === next) return;
    status = next;
    env.onStatus(next);
    for (const fn of listeners) fn(next);
  };

  const cameraOf = (p: Place): AtelierCamera =>
    p === "top" ? "walk" : STILL_VIEWS[p].camera;
  const poseFor = (s: AtelierScene, p: Place) =>
    s.poseOf(cameraOf(p), p === "top" ? env.topWalkT() : 0);

  const dpr = () =>
    (
      env.quality() ??
      decideQuality([], { mobile: env.mobile(), deviceDpr: env.deviceDpr() })
    ).dpr;

  /** カメラを場所に置く（glb のカメラ。トップは保存した位置の一人称） */
  const placeCamera = (s: AtelierScene, p: Place) => {
    s.setCamera(cameraOf(p));
    if (p === "top") s.setWalk(env.topWalkT(), 0);
  };

  const renderOnce = () => {
    if (!scene || veiled || looping) return;
    scene.render(0);
  };

  const stopLoop = () => {
    if (raf) env.caf(raf);
    raf = 0;
    looping = false;
  };

  /** 遅い端末・失敗: シーンと canvas を返し、静止画に戻る */
  const fallBack = (next: "still" | "failed") => {
    finishWalk(false);
    stopLoop();
    scene?.dispose();
    scene = null;
    if (canvas) env.dropCanvas(canvas);
    canvas = null;
    stillReason = "other";
    setStatus(next);
  };

  const finishWalk = (arrive: boolean) => {
    const w = walk;
    if (!w) return;
    walk = null;
    clearTimeout(w.timer);
    if (arrive && scene) {
      placeCamera(scene, w.to);
      place = w.to;
      renderOnce();
    }
    w.resolve();
  };

  const stepWalk = (now: number) => {
    const w = walk;
    if (!w || !scene) return;
    const k =
      w.durationMs > 0 ? Math.min(1, (now - w.start) / w.durationMs) : 1;
    if (k >= 1) {
      finishWalk(true);
      return;
    }
    const e = ease(k);
    const s = e * w.total;
    let i = 1;
    while (i < w.at.length - 1 && w.at[i] < s) i++;
    const seg = w.at[i] - w.at[i - 1];
    const f = seg > 0 ? (s - w.at[i - 1]) / seg : 1;
    const a = w.path[i - 1];
    const b = w.path[i];
    scene.setPose(
      {
        position: lerp3(a.position, b.position, f),
        target: lerp3(a.target, b.target, f),
      },
      lerp(w.fov[0], w.fov[1], e),
      lerp(w.aspect[0], w.aspect[1], e),
    );
  };

  const tick = (now: number) => {
    raf = 0;
    const s = scene;
    if (!s || veiled || !env.visible()) {
      looping = false;
      return;
    }
    const dt = Math.max(0, now - last);
    last = now;
    stepWalk(now);
    let want = walk !== null || measure.on;
    for (const fn of hooks) if (fn(dt)) want = true;
    s.render(dt);
    if (measure.on && measure.skipped < WARMUP_FRAMES) measure.skipped++;
    else if (measure.on) {
      measure.ms += dt;
      measure.samples.push(dt);
      if (measure.ms >= MEASURE_MS) {
        measure.on = false;
        const q = decideQuality(measure.samples, {
          mobile: env.mobile(),
          deviceDpr: env.deviceDpr(),
        });
        env.saveQuality(q);
        if (!q.live) {
          fallBack("still");
          return;
        }
        if (size) s.resize(size.w, size.h, q.dpr);
      }
    }
    if (want && scene === s) raf = env.raf(tick);
    else looping = false;
  };

  const wake = () => {
    if (looping || !scene || veiled || !env.visible()) return;
    looping = true;
    last = env.now();
    raf = env.raf(tick);
  };

  const ensure = (p: Place): Promise<void> => {
    if (status === "live") {
      if (place !== p && !walk) jump(p);
      return Promise.resolve();
    }
    if (status === "loading" && loading) {
      place = p;
      return loading;
    }
    if (status === "failed") {
      place = p;
      return Promise.resolve();
    }
    if (status === "still" && stillReason !== "paused") {
      place = p;
      return Promise.resolve();
    }
    place = p;
    const blocked = env.blocked();
    const saved = env.quality();
    if (
      env.reducedMotion() ||
      !env.canUseWebGL() ||
      saved?.live === false ||
      blocked ||
      // 判定がまだで GPU が無い端末は、three を読む前に静止画に決める（読み込みでメインスレッドが長く止まる）。
      // 判定が残っていればそれに従う（判定は live の端末で測った結果。e2e は判定済みの値を置いて 3D を出す）
      (saved === null && env.softwareRendering())
    ) {
      stillReason = blocked === "paused" ? "paused" : "other";
      setStatus("still");
      return Promise.resolve();
    }
    stillReason = null;
    setStatus("loading");
    const c = env.createCanvas();
    canvas = c;
    loading = env
      .loadScene(c, cameraOf(p))
      .then((s) => {
        loading = null;
        if (canvas !== c) {
          s.dispose();
          return;
        }
        scene = s;
        const target = place ?? p;
        place = target;
        placeCamera(s, target);
        if (size) {
          s.resize(size.w, size.h, dpr());
          s.setView(size.view);
        }
        measure.on = env.quality() === null;
        measure.ms = 0;
        measure.skipped = 0;
        measure.samples = [];
        setStatus("live");
        renderOnce();
        // 速さの判定がまだなら、合図（トップの操作）の無いページでも測る間だけ描き続ける（直接来たページで判定が進まないのを防ぐ）
        if (measure.on) wake();
      })
      .catch((error: unknown) => {
        loading = null;
        console.error("[atelier] 3D の読み込みに失敗しました", error);
        if (canvas === c) fallBack("failed");
      });
    return loading;
  };

  const jump = (p: Place) => {
    finishWalk(false);
    place = p;
    if (scene) {
      placeCamera(scene, p);
      renderOnce();
    }
  };

  const walkTo = (p: Place, durationMs: number): Promise<void> => {
    finishWalk(false);
    const s = scene;
    if (status !== "live" || !s) {
      place = p;
      return Promise.resolve();
    }
    const dest = poseFor(s, p);
    const from = s.pose();
    const path = planCameraPath(from, dest, s.rail);
    if (path.length < 2) {
      jump(p);
      return Promise.resolve();
    }
    const at = [0];
    for (let i = 1; i < path.length; i++)
      at.push(at[i - 1] + pathLength([path[i - 1], path[i]]));
    // 今の画角（歩き出す場所の fov）から行き先の画角へ寄せる
    const start = place ? poseFor(s, place) : dest;
    return new Promise<void>((resolve) => {
      walk = {
        path,
        at,
        total: at[at.length - 1],
        fov: [start.fov, dest.fov],
        aspect: [start.aspect, dest.aspect],
        to: p,
        start: env.now(),
        durationMs: Math.max(0, durationMs),
        // 描画が止まっても（遅い端末・タブが裏）、上限の時間で必ず着いたことにする
        timer: setTimeout(
          () => finishWalk(true),
          Math.max(0, durationMs) + WALK_GRACE_MS,
        ),
        resolve,
      };
      wake();
    });
  };

  const distanceTo = (p: Place): number | null => {
    if (!scene || status !== "live" || place === null) return null;
    return pathLength(
      planCameraPath(scene.pose(), poseFor(scene, p), scene.rail),
    );
  };

  return {
    get status() {
      return status;
    },
    get place() {
      return place;
    },
    get walking() {
      return walk !== null;
    },
    get canvas() {
      return canvas;
    },
    ensure,
    walkTo,
    jump,
    distanceTo,
    setVeiled(next) {
      if (veiled === next) return;
      veiled = next;
      if (veiled) stopLoop();
      else {
        renderOnce();
        if (walk || hooks.size) wake();
      }
    },
    scene: () => scene,
    stats() {
      const memory = scene?.info() ?? { geometries: 0, textures: 0 };
      return {
        canvases: env.countCanvases(),
        geometries: memory.geometries,
        textures: memory.textures,
        rafLoops: looping ? 1 : 0,
        scrollTriggers: env.scrollTriggers(),
      };
    },
    onFrame(fn) {
      hooks.add(fn);
      return () => {
        hooks.delete(fn);
      };
    },
    wake,
    renderOnce,
    resize(w, h, view) {
      size = { w, h, view };
      if (!scene) return;
      scene.resize(w, h, dpr());
      scene.setView(view);
      renderOnce();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

let instance: StageController | null = null;

/** 文書の中で 1 つだけの 3D の層（ページを移っても同じもの。ClientRouter は文書を読み直さない） */
export function getStage(): StageController {
  instance ??= createStageController(browserEnv());
  return instance;
}
