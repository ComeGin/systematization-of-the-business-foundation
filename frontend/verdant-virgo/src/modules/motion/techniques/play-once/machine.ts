// 入ると 1 回だけ動いて止まる部品（MotionPath・Wipe・MatchCut）の状態と時間。2026-12-18（Task 9C の修正ラウンド 1。自作）。
// 状態は根の data-rb-state に書き、CSS が armed（入る前の形）と play（動き）だけに形を当てる。static と done は終わった形（最初の HTML と同じ）。
// - static: 最初の HTML・JS なし・動きを減らす設定・読み込んだときに画面に見えていた（見えている絵を消し直さない）
// - armed:  読み込んだときに画面の下にあった。入る前の形（JS が付ける。JS が無ければ付かない）
// - play:   画面に入った。CSS の animation が 1 回だけ動く
// - done:   動き終えた・中へフォーカスが入った・動きを減らす設定へ替わった
// どの部品も 5 秒以内に終わる（2.2.2。一時停止のボタンは要らない）。単体テストは tests/modules/motion/play-once.test.ts。

export type PlayState = "static" | "armed" | "play" | "done";
export type PlayEvent = "enter" | "focus" | "end" | "reduce";

const TABLE: Partial<Record<PlayState, Partial<Record<PlayEvent, PlayState>>>> = {
  armed: { enter: "play", focus: "done", reduce: "done" },
  play: { end: "done", focus: "done", reduce: "done" },
};

/** 次の状態（表に無い組み合わせは今のまま。static・done は終わり） */
export function next(state: PlayState, event: PlayEvent): PlayState {
  return TABLE[state]?.[event] ?? state;
}

/** 自動で動いてよい長さの上限（2.2.2。これを超えるなら一時停止のボタンが要る） */
export const MAX_PLAY_MS = 5_000;
/** MotionPath: 紙飛行機が道の端から端まで飛ぶ時間 */
export const MOTION_PATH_MS = 1_600;
/** Wipe: 章の頭を拭い出す時間 */
export const WIPE_MS = 700;
/** MatchCut: 前の場面を保つ時間（animation-delay）と、次の場面へ溶かす時間（溶かしは 1 回だけ。点滅しない） */
export const MATCH_CUT = { holdMs: 700, dissolveMs: 180 } as const;

