import { describe, expect, it } from "vitest";
import { createRail } from "@/modules/atelier/client";
import {
  pathLength,
  planCameraPath,
  type CamPose,
} from "@/modules/atelier/lib/camera-path";

// ページ移動でカメラが歩く道（設計書 §6.1 の 2）。道はアトリエのレール（route.ts）の一本道に合わせ、
// レールから離れた場所（glb のカメラ）は、いったん通路の中央（その t でのレールの点）へ寄ってから向かう。
// レールは小さな折れ線（z 方向へ 4m、そこから x 方向へ 2m）。

type Vec3 = [number, number, number];
const rail = createRail(
  [
    [0, 1.6, 0],
    [0, 1.6, -4],
    [2, 1.6, -4],
  ],
  [],
);

const pose = (position: Vec3, target?: Vec3): CamPose => ({
  position,
  target: target ?? [position[0], position[1], position[2] - 1],
});

const close = (a: readonly number[], b: readonly number[]) =>
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 5));

/** 点からレール（折れ線）までの距離 */
const offRail = (p: Vec3) => rail.nearest(p).distance;

describe("planCameraPath", () => {
  describe("正常系", () => {
    it("経路の最初は from、最後は to", () => {
      const from = pose([0, 1.6, -0.5]);
      const to = pose([1.5, 1.6, -4.1], [2, 1.6, -4.1]);
      const path = planCameraPath(from, to, rail);
      expect(path[0]).toEqual(from);
      expect(path[path.length - 1]).toEqual(to);
    });

    it("両方がレールから 0.8m 以内なら、途中の点はすべてレールの上", () => {
      const from = pose([0.3, 1.6, -0.5]);
      const to = pose([1.5, 1.6, -3.6]);
      const path = planCameraPath(from, to, rail);
      expect(path.length).toBeGreaterThan(2);
      for (const p of path.slice(1, -1))
        expect(offRail(p.position)).toBeLessThan(1e-6);
    });

    it("どちらかがレールから離れているなら、通路の中央（その t でのレールの点）を 1 度通る", () => {
      // from はレールから 2m 離れている（棚の正面のカメラのような所）
      const from = pose([-2, 1.6, -1]);
      const to = pose([0, 1.6, -3]);
      const path = planCameraPath(from, to, rail);
      const center = rail.at(rail.nearest(from.position).t).position;
      const passes = path
        .slice(1, -1)
        .filter(
          (p) => Math.hypot(...p.position.map((v, i) => v - center[i])) < 1e-6,
        );
      expect(passes).toHaveLength(1);
      for (const p of path.slice(1, -1))
        expect(offRail(p.position)).toBeLessThan(1e-6);
    });

    it("pathLength は点と点の間の距離の合計", () => {
      const path = [pose([0, 0, 0]), pose([3, 0, 0]), pose([3, 4, 0])];
      expect(pathLength(path)).toBeCloseTo(7);
    });

    it("途中の点は、進む向きを見る（後ろを向いて歩かない）", () => {
      const from = pose([0, 1.6, -0.5]);
      const to = pose([0, 1.6, -3.5]);
      const path = planCameraPath(from, to, rail);
      for (const p of path.slice(1, -1))
        expect(p.target[2]).toBeLessThan(p.position[2]);
      close(path[path.length - 1].position, [0, 1.6, -3.5]);
    });
  });

  describe("異常系", () => {
    it("空入力: from と to が同じなら [from] だけ", () => {
      const from = pose([0, 1.6, -1]);
      const path = planCameraPath(from, pose([0, 1.6, -1]), rail);
      expect(path).toEqual([from]);
    });

    it("入力: 座標に NaN があれば [to] だけ（瞬時に移る）", () => {
      const to = pose([0, 1.6, -2]);
      expect(planCameraPath(pose([Number.NaN, 1.6, 0]), to, rail)).toEqual([
        to,
      ]);
      expect(
        planCameraPath(pose([0, 1.6, 0]), pose([0, Number.NaN, 0]), rail),
      ).toEqual([pose([0, Number.NaN, 0])]);
    });

    it("空入力: pathLength は空の経路・1 点の経路で 0", () => {
      expect(pathLength([])).toBe(0);
      expect(pathLength([pose([1, 2, 3])])).toBe(0);
    });
  });
});
