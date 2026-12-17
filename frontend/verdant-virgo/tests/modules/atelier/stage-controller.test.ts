import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRail } from "@/modules/atelier/client";
import type { CamPose } from "@/modules/atelier/lib/camera-path";
import {
  createStageController,
  type StageEnv,
} from "@/modules/atelier/stage/stage-controller";

// 3D の層（全ページで 1 つの canvas）の司令塔（設計書 §5・§6）。
// three のシーン（createAtelierScene）と rAF は偽物に替える。時間は vitest の偽のタイマー（Date も進む）。

type Vec3 = [number, number, number];
const rail = createRail(
  [
    [0, 1.6, 0],
    [0, 1.6, -4],
    [2, 1.6, -4],
  ],
  [],
);
const POSES: Record<string, Vec3> = {
  cam_pricing: [1.5, 1.6, -4.2],
  cam_blog: [0.4, 1.6, -2],
  cam_about: [0, 1.6, -0.8],
};
const poseAt = (p: Vec3): CamPose => ({
  position: p,
  target: [p[0], p[1], p[2] - 1],
});

function fakeScene() {
  let current: CamPose = poseAt(rail.at(0).position);
  const poseOf = (name: string, t = 0) =>
    name === "walk"
      ? { ...poseAt(rail.at(t).position), fov: 50, aspect: 16 / 9 }
      : { ...poseAt(POSES[name]), fov: 40, aspect: 16 / 9 };
  return {
    rail,
    poseOf: vi.fn(poseOf),
    pose: () => current,
    setPose: vi.fn((p: CamPose) => {
      current = p;
    }),
    setCamera: vi.fn((name: string) => {
      current = poseOf(name);
    }),
    setWalk: vi.fn(),
    setView: vi.fn(),
    render: vi.fn(),
    resize: vi.fn(),
    info: () => ({ geometries: 12, textures: 4 }),
    dispose: vi.fn(),
  };
}

function harness(
  opts: {
    webgl?: boolean;
    fail?: boolean;
    software?: boolean;
    quality?: { live: boolean; dpr: number } | null;
  } = {},
) {
  const queue = new Map<number, (now: number) => void>();
  let nextId = 0;
  let rafCalls = 0;
  const scenes: ReturnType<typeof fakeScene>[] = [];
  const env: StageEnv = {
    canUseWebGL: () => opts.webgl ?? true,
    softwareRendering: vi.fn(() => opts.software ?? false),
    reducedMotion: () => false,
    blocked: () => null,
    createCanvas: () => ({}) as HTMLCanvasElement,
    dropCanvas: vi.fn(),
    loadScene: vi.fn(async () => {
      if (opts.fail) throw new Error("glb を読めませんでした");
      const scene = fakeScene();
      scenes.push(scene);
      return scene as never;
    }),
    raf: (cb) => {
      rafCalls++;
      const id = ++nextId;
      queue.set(id, cb);
      return id;
    },
    caf: (id) => {
      queue.delete(id);
    },
    now: () => Date.now(),
    visible: () => true,
    onStatus: vi.fn(),
    topWalkT: () => 0,
    quality: () =>
      opts.quality === undefined ? { live: true, dpr: 1 } : opts.quality,
    saveQuality: vi.fn(),
    mobile: () => false,
    deviceDpr: () => 1,
    countCanvases: () => scenes.length,
    scrollTriggers: () => 0,
  };
  /** ms だけ進め、待っている rAF を 1 回ずつ呼ぶ */
  const frame = (ms = 16) => {
    vi.advanceTimersByTime(ms);
    const cbs = [...queue.values()];
    queue.clear();
    for (const cb of cbs) cb(Date.now());
  };
  return { env, frame, scenes, rafCalls: () => rafCalls };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
});

describe("createStageController", () => {
  describe("正常系", () => {
    it("ensure を 2 回呼んでもシーンは 1 つ（同時に呼んでも、読み込みの後に呼んでも）", async () => {
      const h = harness();
      const stage = createStageController(h.env);
      await Promise.all([stage.ensure("pricing"), stage.ensure("pricing")]);
      await stage.ensure("pricing");
      expect(h.env.loadScene).toHaveBeenCalledTimes(1);
      expect(stage.status).toBe("live");
      expect(stage.place).toBe("pricing");
      expect(h.env.onStatus).toHaveBeenLastCalledWith("live");
    });

    it("walkTo は durationMs の後に解決し、place は行き先になる", async () => {
      const h = harness();
      const stage = createStageController(h.env);
      await stage.ensure("about");
      let done = false;
      const walk = stage.walkTo("pricing", 600).then(() => {
        done = true;
      });
      let elapsed = 0;
      while (elapsed < 560) {
        h.frame(16);
        elapsed += 16;
        await Promise.resolve();
      }
      expect(done).toBe(false);
      while (!done && elapsed < 1000) {
        h.frame(16);
        elapsed += 16;
        await Promise.resolve();
      }
      await walk;
      expect(elapsed).toBeGreaterThanOrEqual(600);
      expect(elapsed).toBeLessThan(700);
      expect(stage.place).toBe("pricing");
      expect(h.scenes[0].setCamera).toHaveBeenLastCalledWith("cam_pricing");
    });

    it("歩いている途中に walkTo(B) を呼ぶと、先の歩きは打ち切られて解決し、最後の place は B", async () => {
      const h = harness();
      const stage = createStageController(h.env);
      await stage.ensure("about");
      const first = stage.walkTo("pricing", 1000);
      h.frame(16);
      h.frame(200);
      const second = stage.walkTo("blog", 600);
      await first;
      for (let i = 0; i < 60; i++) h.frame(16);
      await second;
      expect(stage.place).toBe("blog");
      expect(h.scenes[0].setCamera).toHaveBeenLastCalledWith("cam_blog");
    });

    it("setVeiled(true) の間は rAF の回数が増えない", async () => {
      const h = harness();
      const stage = createStageController(h.env);
      await stage.ensure("about");
      const off = stage.onFrame(() => true);
      stage.wake();
      h.frame();
      h.frame();
      stage.setVeiled(true);
      h.frame();
      const before = h.rafCalls();
      for (let i = 0; i < 10; i++) h.frame();
      stage.wake();
      h.frame();
      expect(h.rafCalls()).toBe(before);
      expect(stage.stats().rafLoops).toBe(0);
      stage.setVeiled(false);
      h.frame();
      expect(h.rafCalls()).toBeGreaterThan(before);
      off();
    });

    it("walkTo resolves when frames stall（rAF が一度も呼ばれなくても 1100ms 以内に解決し、カメラは行き先に瞬時に置かれる）", async () => {
      const h = harness();
      const stage = createStageController(h.env);
      await stage.ensure("about");
      let done = false;
      const walk = stage.walkTo("pricing", 600).then(() => {
        done = true;
      });
      // rAF の呼び出しは捨てる（描画が止まった端末）
      await vi.advanceTimersByTimeAsync(1100);
      await walk;
      expect(done).toBe(true);
      expect(stage.place).toBe("pricing");
      expect(h.scenes[0].setCamera).toHaveBeenLastCalledWith("cam_pricing");
    });

    it("stats は canvas の数・ループの数・three の資源の数を返す", async () => {
      const h = harness();
      const stage = createStageController(h.env);
      await stage.ensure("pricing");
      expect(stage.stats()).toEqual({
        canvases: 1,
        geometries: 12,
        textures: 4,
        rafLoops: 0,
        scrollTriggers: 0,
      });
    });

    it("速さの判定がまだなら、合図（トップの操作）が無いページでも測る間だけ描き続け、判定を残して止まる", async () => {
      const h = harness({ quality: null });
      const stage = createStageController(h.env);
      // トップ以外に直接来た（onFrame の合図が無い）
      await stage.ensure("pricing");
      for (let i = 0; i < 260 && h.env.saveQuality.mock.calls.length === 0; i++)
        h.frame(16);
      expect(h.env.saveQuality).toHaveBeenCalledTimes(1);
      // 判定の後は描き続けない
      const before = h.rafCalls();
      for (let i = 0; i < 10; i++) h.frame(16);
      expect(h.rafCalls()).toBe(before);
    });

    it("保存した判定（atelier:quality）があれば、ソフトウェア描画でも判定のとおり 3D を出す（判定は 1 度だけ）", async () => {
      const h = harness({ software: true, quality: { live: true, dpr: 1 } });
      const stage = createStageController(h.env);
      await stage.ensure("pricing");
      expect(stage.status).toBe("live");
      expect(h.env.softwareRendering).not.toHaveBeenCalled();
    });

    it("distanceTo は今の場所から行き先までの歩く道の長さ（m）", async () => {
      const h = harness();
      const stage = createStageController(h.env);
      await stage.ensure("about");
      const d = stage.distanceTo("pricing");
      expect(d).not.toBeNull();
      expect(d!).toBeGreaterThan(4);
      expect(stage.distanceTo("about")).toBeCloseTo(0);
    });
  });

  describe("異常系", () => {
    it('サーバ: glb の読み込みが失敗したら status は "failed" で、walkTo は即座に解決する', async () => {
      const h = harness({ fail: true });
      const stage = createStageController(h.env);
      await stage.ensure("pricing");
      expect(stage.status).toBe("failed");
      expect(stage.scene()).toBeNull();
      expect(h.env.dropCanvas).toHaveBeenCalledTimes(1);
      let done = false;
      void stage.walkTo("blog", 600).then(() => {
        done = true;
      });
      await Promise.resolve();
      await Promise.resolve();
      expect(done).toBe(true);
      expect(stage.place).toBe("blog");
    });

    it('入力: WebGL が無ければ status は "still"（シーンを読まない）', async () => {
      const h = harness({ webgl: false });
      const stage = createStageController(h.env);
      await stage.ensure("pricing");
      expect(stage.status).toBe("still");
      expect(h.env.loadScene).not.toHaveBeenCalled();
      expect(h.env.onStatus).toHaveBeenLastCalledWith("still");
    });

    it("入力: 読み込みの直後の 1 フレームが長く止まっても（シェーダーの準備）、測る時間に数えず、遅い端末は静止画に戻す", async () => {
      const h = harness({ quality: null });
      const stage = createStageController(h.env);
      await stage.ensure("pricing");
      // 最初のフレームは 5 秒（読み込み・シェーダーの準備で止まった）、その後は 60ms ごと（遅い端末）
      h.frame(5000);
      for (let i = 0; i < 200 && h.env.saveQuality.mock.calls.length === 0; i++)
        h.frame(60);
      expect(h.env.saveQuality).toHaveBeenCalledTimes(1);
      expect(h.env.saveQuality).toHaveBeenCalledWith(
        expect.objectContaining({ live: false }),
      );
      expect(stage.status).toBe("still");
    });

    it('入力: ソフトウェア描画（GPU が無い）で判定がまだなら status は "still"（three を読まない）', async () => {
      const h = harness({ software: true, quality: null });
      const stage = createStageController(h.env);
      await stage.ensure("pricing");
      expect(stage.status).toBe("still");
      expect(h.env.loadScene).not.toHaveBeenCalled();
      expect(h.env.onStatus).toHaveBeenLastCalledWith("still");
      // 次のページでも読み直さない
      await stage.ensure("about");
      expect(h.env.loadScene).not.toHaveBeenCalled();
    });

    it("空入力: place の無いまま distanceTo は null（ensure の前・3D の無い間）", () => {
      const h = harness();
      const stage = createStageController(h.env);
      expect(stage.place).toBeNull();
      expect(stage.distanceTo("pricing")).toBeNull();
      expect(stage.status).toBe("idle");
      expect(stage.scene()).toBeNull();
    });

    it("空入力: ensure の前の walkTo・jump は、場所を覚えるだけで即座に終わる", async () => {
      const h = harness();
      const stage = createStageController(h.env);
      stage.jump("blog");
      expect(stage.place).toBe("blog");
      await stage.walkTo("pricing", 600);
      expect(stage.place).toBe("pricing");
      expect(h.env.loadScene).not.toHaveBeenCalled();
    });
  });
});
