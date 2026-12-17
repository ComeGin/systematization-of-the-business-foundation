import { describe, expect, it } from "vitest";
import {
  MATCH_CUT,
  MAX_PLAY_MS,
  MOTION_PATH_MS,
  WIPE_MS,
  next,
  type PlayEvent,
  type PlayState,
} from "@/modules/motion/techniques/play-once/machine";
import { entered, enterThresholds } from "@/modules/motion/techniques/play-once/play-once";

// 入ると 1 回だけ動いて止まる部品（MotionPath・Wipe・MatchCut）の決まり。2026-12-18（Task 9C の修正ラウンド 1）。
// どれも 5 秒以内に終わり（2.2.2。一時停止のボタンは要らない）、終わった形（最初の HTML と同じ）で止まる。
// 状態: static（最初の HTML・JS なし・動きを減らす設定・読み込んだときに見えていた）/ armed（画面の下で、入る前の形）/ play / done。

const STATES: PlayState[] = ["static", "armed", "play", "done"];
const EVENTS: PlayEvent[] = ["enter", "focus", "end", "reduce"];

describe("入ると 1 回だけ動く部品の状態（play-once/machine.ts）", () => {
  describe("正常系", () => {
    it("armed は画面に入る（enter）と play になり、終わる（end）と done で止まる", () => {
      expect(next("armed", "enter")).toBe("play");
      expect(next("play", "end")).toBe("done");
    });

    it("入る前・動いている途中でも、中へフォーカスが入る（focus）とすぐ終わった形（done）にする", () => {
      expect(next("armed", "focus")).toBe("done");
      expect(next("play", "focus")).toBe("done");
    });

    it("動きを減らす設定へ替わる（reduce）と、どこからでも終わった形にする", () => {
      expect(next("armed", "reduce")).toBe("done");
      expect(next("play", "reduce")).toBe("done");
    });

    it("どの部品も 5 秒以内に終わる（2.2.2）", () => {
      expect(MOTION_PATH_MS).toBeLessThan(MAX_PLAY_MS);
      expect(WIPE_MS).toBeLessThan(MAX_PLAY_MS);
      expect(MATCH_CUT.holdMs + MATCH_CUT.dissolveMs).toBeLessThan(MAX_PLAY_MS);
      expect(MAX_PLAY_MS).toBe(5_000);
    });

    it("match cut の溶かしは 1 回だけ（どんな出来事の並びでも play に入るのは 1 回まで。終わった後に溶かし直さない）", () => {
      // 長さ 6 までの出来事の並びをすべて試し、armed から play へ入る回数を数える（2 回目があれば明滅になる）
      const walk = (state: PlayState, depth: number, plays: number): number => {
        if (depth === 0) return plays;
        let most = plays;
        for (const event of EVENTS) {
          const after = next(state, event);
          most = Math.max(most, walk(after, depth - 1, plays + (after === "play" && state !== "play" ? 1 : 0)));
        }
        return most;
      };
      expect(walk("armed", 6, 0)).toBe(1);
      expect(walk("static", 6, 0)).toBe(0);
      // 前の場面を保つ時間のあとに、0 より長い溶かしが 1 回（保つ＋溶かすで 5 秒以内は上の it）
      expect(MATCH_CUT.holdMs).toBeGreaterThan(0);
      expect(MATCH_CUT.dissolveMs).toBeGreaterThan(0);
    });

    it("入ったとみなす: 根の高さの半分か、画面の高さの半分の小さい方が見えたら（修正ラウンド 2）", () => {
      expect(entered(200, 400, 800)).toBe(true); // 低い根: 根の半分
      expect(entered(199, 400, 800)).toBe(false);
      expect(entered(400, 2_400, 800)).toBe(true); // 画面の 3 倍の根: 画面の半分（根の半分 1,200 は同時に見えない）
      expect(entered(399, 2_400, 800)).toBe(false);
    });

    it("区切りは [0, 0.5] に、高い根の境目（画面の半分 ÷ 根の高さ）を足す", () => {
      expect(enterThresholds(400, 800)).toEqual([0, 0.5, 1]);
      expect(enterThresholds(2_400, 800)).toEqual([0, 400 / 2_400, 0.5]);
      expect(enterThresholds(1_600, 800)).toEqual([0, 0.25, 0.5]);
    });
  });

  describe("異常系", () => {
    it("入力: 終わった形（static・done）は、どの出来事でも動かない（もう一度は動かない）", () => {
      for (const event of EVENTS) {
        expect(next("static", event)).toBe("static");
        expect(next("done", event)).toBe("done");
      }
    });

    it("入力: 表に無い組み合わせは今の状態のまま（armed の end、play の enter）", () => {
      expect(next("armed", "end")).toBe("armed");
      expect(next("play", "enter")).toBe("play");
      for (const state of STATES)
        for (const event of EVENTS)
          expect(STATES).toContain(next(state, event));
    });

    it("空入力: 高さ 0（見えていない・根が畳まれている）は入ったとみなさない。区切りは [0, 0.5] のまま", () => {
      expect(entered(0, 400, 800)).toBe(false);
      expect(entered(100, 0, 800)).toBe(false);
      expect(enterThresholds(0, 800)).toEqual([0, 0.5]);
    });

    it("空入力: 空の状態・出来事（属性が無いなど）は、そのまま返す（動かし始めない）", () => {
      expect(next("" as PlayState, "enter")).toBe("");
      expect(next("armed", "" as PlayEvent)).toBe("armed");
    });
  });
});
