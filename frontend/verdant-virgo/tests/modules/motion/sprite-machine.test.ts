import { describe, expect, it } from "vitest";
import {
  FPS,
  FRAME_COUNT,
  SEGMENTS,
  bakedFrames,
  framePercent,
  segmentMs,
  transition,
  type SpriteEvent,
  type SpriteState,
} from "@/modules/motion/techniques/sprite-sheet/machine";

// SpriteSheet（Blender で焼いた絵の連なり ＋ 小さな状態機械）の決まり。2026-12-18（Task 9C）。
// 自分では回り続けない（5 秒を超えて動かない。2.2.2）。跳ね（hop）は 5 秒以内に終わる。絵は 1 秒に 12 枚（24 コマの 2 コマ打ち）。

const STATES: SpriteState[] = ["idle", "peek", "back", "hop"];
const EVENTS: SpriteEvent[] = ["arrive", "point", "leave", "end"];

describe("SpriteSheet の状態機械（machine.ts）", () => {
  describe("正常系", () => {
    it("入る（arrive）と 1 回跳ね、終わる（end）と idle に戻る", () => {
      expect(transition("idle", "arrive")).toBe("hop");
      expect(transition("hop", "end")).toBe("idle");
    });

    it("指を載せる・フォーカス（point）で振り向き（peek）、離れる（leave）と戻り（back）、戻り終えると idle", () => {
      expect(transition("idle", "point")).toBe("peek");
      expect(transition("peek", "end")).toBe("peek"); // 振り向いた絵で止まる（hold）
      expect(transition("peek", "leave")).toBe("back");
      expect(transition("back", "point")).toBe("peek");
      expect(transition("back", "end")).toBe("idle");
    });

    it("idle は、外からの出来事（arrive・point）が無ければ動かない（自分では回り続けない）", () => {
      expect(transition("idle", "end")).toBe("idle");
      expect(transition("idle", "leave")).toBe("idle");
    });

    it("跳ねも振り向きも 5 秒以内に終わり、絵は 1 秒に 12 枚まで（2 コマ打ち）", () => {
      expect(FPS).toBeLessThanOrEqual(12);
      expect(segmentMs(SEGMENTS.hop)).toBeLessThan(5_000);
      expect(segmentMs(SEGMENTS.turn)).toBeLessThan(5_000);
    });

    it("焼いたキーフレームは絵の枚数と同じで、跳ねの頭は潰れ（squash）、空中で伸び（stretch）、最後は最初の形に戻る", () => {
      const frames = bakedFrames();
      expect(frames).toHaveLength(FRAME_COUNT);
      const hopStart = frames[SEGMENTS.hop.from + 2];
      expect(hopStart.scaleZ).toBeLessThan(1);
      expect(hopStart.scaleXY).toBeGreaterThan(1);
      const air = frames.slice(SEGMENTS.hop.from, SEGMENTS.hop.to + 1);
      expect(Math.max(...air.map((f) => f.scaleZ))).toBeGreaterThan(1);
      const last = frames[SEGMENTS.hop.to];
      expect(last.scaleXY).toBeCloseTo(1, 3);
      expect(last.scaleZ).toBeCloseTo(1, 3);
      expect(last.rotateZ % 360).toBeCloseTo(0, 3);
    });

    it("絵の位置は 0%〜100%（最初の絵が 0%、最後の絵が 100%）", () => {
      expect(framePercent(0)).toBe(0);
      expect(framePercent(FRAME_COUNT - 1)).toBe(100);
      expect(framePercent(SEGMENTS.turn.to)).toBeCloseTo((6 / 23) * 100, 6);
    });
  });

  describe("異常系", () => {
    it("入力: 跳ねている間の point・arrive は無視する（跳ねを途中で切らない）", () => {
      expect(transition("hop", "point")).toBe("hop");
      expect(transition("hop", "arrive")).toBe("hop");
    });

    it("入力: idle 以外での arrive は無視する（入りの跳ねは 1 回だけ）", () => {
      for (const state of STATES.filter((s) => s !== "idle")) {
        expect(transition(state, "arrive")).toBe(state === "hop" ? "hop" : state);
      }
    });

    it("入力: 範囲の外の絵の番号は端に丸める", () => {
      expect(framePercent(-3)).toBe(0);
      expect(framePercent(999)).toBe(100);
    });

    it("空入力: 知らない出来事では状態を変えない", () => {
      for (const state of STATES) {
        expect(transition(state, "" as SpriteEvent)).toBe(state);
      }
      expect(EVENTS).toHaveLength(4);
    });
  });
});
