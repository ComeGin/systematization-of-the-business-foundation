// ページ移動でカメラが歩く道（設計書 §6.1 の 2）。three・DOM に触れない純粋な関数。
// 道はアトリエのレール（route.ts。glb の rail_NN の一本道）に合わせる。
// - 両端がレールの近く（maxOffRailM 以内）なら、途中はレールの上だけを通る（置き物を通り抜けない）。
// - どちらかがレールから離れている（棚・机の正面の glb のカメラ）なら、いったん通路の中央（その t でのレールの点）へ寄ってから向かう。
// 途中の点は、進む向き（水平）を少し上向きに見る（トップの一人称の歩きと同じ目線。scene.ts の LOOK_PITCH）。
import type { Rail } from "./route";

type Vec3 = [number, number, number];

/** カメラの位置と、見ている点 */
export interface CamPose {
  position: Vec3;
  target: Vec3;
}

/** レールの上の点の間隔（m）。歩く速さの見た目がなめらかになる程度 */
const SAMPLE_M = 0.5;
/** 途中の点の目線の高さ（1m 先で何 m 上を見るか。scene.ts の LOOK_PITCH と同じ） */
const PITCH = 0.1;
const EPS = 1e-6;

const finite = (p: CamPose) =>
  [...p.position, ...p.target].every((v) => Number.isFinite(v));
const dist = (a: Vec3, b: Vec3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const same = (a: CamPose, b: CamPose) =>
  dist(a.position, b.position) < EPS && dist(a.target, b.target) < EPS;

/**
 * from から to へ歩く道（カメラの姿勢の列）。最初は from、最後は to。
 * - from と to が同じなら [from] だけ（歩かない）。
 * - 座標に NaN・Infinity があれば [to] だけ（瞬時に移る）。
 */
export function planCameraPath(
  from: CamPose,
  to: CamPose,
  rail: Rail,
  maxOffRailM = 0.8,
): CamPose[] {
  if (!finite(from) || !finite(to)) return [to];
  if (same(from, to)) return [from];

  const a = rail.nearest(from.position);
  const b = rail.nearest(to.position);
  const fromOff = a.distance > maxOffRailM;
  const toOff = b.distance > maxOffRailM;
  const steps = Math.max(
    1,
    Math.ceil((Math.abs(b.t - a.t) * rail.length) / SAMPLE_M),
  );
  const points: Vec3[] = [];
  for (let i = 0; i <= steps; i++) {
    // レールの近くにいる端は、そのまま端の点から（へ）歩く。離れている端は、通路の中央の点を通る
    if (i === 0 && !fromOff) continue;
    if (i === steps && !toOff) continue;
    const p = rail.at(a.t + ((b.t - a.t) * i) / steps).position;
    const last = points[points.length - 1];
    if (!last || dist(last, p) > EPS) points.push(p);
  }

  const middle = points.map((p, i): CamPose => {
    const next = points[i + 1] ?? to.position;
    let dx = next[0] - p[0];
    let dz = next[2] - p[2];
    let l = Math.hypot(dx, dz);
    if (l < EPS) {
      // 真上・真下へだけ動く区間（レールの高さの差）は、レールの向きで見る
      const f = rail.at(
        a.t + ((b.t - a.t) * (i + 1)) / (points.length + 1),
      ).forward;
      const sign = b.t >= a.t ? 1 : -1;
      dx = f[0] * sign;
      dz = f[2] * sign;
      l = Math.hypot(dx, dz) || 1;
    }
    return {
      position: p,
      target: [p[0] + dx / l, p[1] + PITCH, p[2] + dz / l],
    };
  });
  return [from, ...middle, to];
}

/** 道の長さ（m）。点と点の間の距離の合計。点が 1 つ以下なら 0 */
export function pathLength(path: readonly CamPose[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++)
    total += dist(path[i - 1].position, path[i].position);
  return total;
}
