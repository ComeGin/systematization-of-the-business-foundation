// SpriteSheet の状態機械と時間（2026-12-18 の Task 9C。自作）。
// 絵の連なり（assets/tea-turn.webp。24 枚を横に並べた 1 枚の絵）を CSS の steps() で 1 枚ずつ送る（コマ撮り・frame-by-frame）。
// 絵は Blender で焼いた（tools/render-frames.py。キーフレームを 12 個置き、ベジェで補った 24 コマの値は frames.json）。
//
// - 1 秒に 12 枚（24 コマの 2 コマ打ち。limited animation）。止まっている間は 1 枚の絵を持ち続ける（hold keyframe）。
// - 0〜6 枚目: 振り向き（turn。0 度 → 75 度）。7〜23 枚目: 跳ね（hop。潰れ〈squash〉→ 伸び〈stretch〉→ 1 回転 → 着地の揺れの減衰）。
//   23 枚目は 0 枚目と同じ形（360 度）なので、跳ね終えて 0 枚目に戻しても跳ばない。
// - 状態: idle（0 枚目を持つ）・peek（振り向いて 6 枚目を持つ）・back（6 → 0 枚目）・hop（7 → 23 枚目）。
//   出来事: arrive（初めて画面に入った）・point（指を載せた・中へフォーカスが入った）・leave（離れた）・end（今の動きが終わった）。
// - 自分では回り続けない（idle から動くのは arrive と point だけ。arrive は 1 回だけ届く）。どの動きも 5 秒以内に終わる（2.2.2）。
//   明るさの点滅は無い（形が動くだけ）。
import baked from "./frames.json";

/** 絵の枚数（assets/tea-turn.webp の横の並び） */
export const FRAME_COUNT = 24;
/** 1 秒に送る枚数（24 コマの 2 コマ打ち） */
export const FPS = 12;

export interface Segment {
  from: number;
  to: number;
}

/** 動きごとの絵の範囲 */
export const SEGMENTS = {
  turn: { from: 0, to: 6 },
  hop: { from: 7, to: 23 },
} as const satisfies Record<string, Segment>;

export type SpriteState = "idle" | "peek" | "back" | "hop";
export type SpriteEvent = "arrive" | "point" | "leave" | "end";

/** 状態の移り変わりの表。表に無い組み合わせでは状態を変えない */
const TABLE: Record<SpriteState, Partial<Record<SpriteEvent, SpriteState>>> = {
  idle: { arrive: "hop", point: "peek" },
  // 振り向いた絵（6 枚目）で止まる（end では変えない）
  peek: { leave: "back" },
  back: { point: "peek", end: "idle" },
  // 跳ねは途中で切らない
  hop: { end: "idle" },
};

export function transition(state: SpriteState, event: SpriteEvent): SpriteState {
  return TABLE[state]?.[event] ?? state;
}

/** 動きの長さ（ms）。範囲の枚数 ÷ 1 秒の枚数 */
export const segmentMs = (segment: Segment): number =>
  Math.round(((segment.to - segment.from) / FPS) * 1000);

/** 絵の番号 → background-position-x（%）。0 枚目が 0%、最後の絵が 100% */
export function framePercent(frame: number): number {
  const clamped = Math.min(FRAME_COUNT - 1, Math.max(0, frame));
  return (clamped / (FRAME_COUNT - 1)) * 100;
}

export interface BakedFrame {
  frame: number;
  /** 台からの持ち上がり（m） */
  lift: number;
  /** Z 軸のまわりの回転（度） */
  rotateZ: number;
  /** 横の倍率 */
  scaleXY: number;
  /** 縦の倍率 */
  scaleZ: number;
}

/** Blender で焼いたキーフレームの値（コマごと） */
export function bakedFrames(): BakedFrame[] {
  return (baked.frames as number[][]).map(([frame, lift, rotateZ, scaleXY, scaleZ]) => ({
    frame,
    lift,
    rotateZ,
    scaleXY,
    scaleZ,
  }));
}
