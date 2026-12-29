import { describe, expect, it } from "vitest";
import { cycleLengthDays, cycleOf, LOOP_SWITCH_DAY } from "../../src/cycle/calendar.js";

const ANCHOR = "2026-11-16";

/** JST の日付の正午 */
const noon = (day: string): Date => new Date(`${day}T12:00:00+09:00`);

describe("cycleOf（正常系）", () => {
  it.each([
    ["2026-12-29", "C-2026-12-28", 1, "2027-01-11"],
    ["2027-01-10", "C-2026-12-28", 13, "2027-01-11"],
    ["2027-01-11", "C-2027-01-11", 0, "2027-01-14"],
    ["2027-01-13", "C-2027-01-11", 2, "2027-01-14"],
    ["2027-01-14", "C-2027-01-14", 0, "2027-01-18"],
    ["2027-01-31", "C-2027-01-28", 3, "2027-02-01"],
  ])("%s は %s の %i 日目で %s に終わる", (day, cycleId, dayOfCycle, endsOn) => {
    expect(cycleOf(noon(day), ANCHOR)).toEqual({
      cycleId,
      day: dayOfCycle,
      startsAt: `${cycleId.slice(2)}T00:00:00+09:00`,
      endsAt: `${endsOn}T00:00:00+09:00`,
    });
  });

  it("切り替えの日は 2027-01-11 で、その JST の 0 時から新しい形になる", () => {
    expect(LOOP_SWITCH_DAY).toBe("2027-01-11");
    expect(cycleOf(new Date("2027-01-10T23:59:59+09:00"), ANCHOR).cycleId).toBe("C-2026-12-28");
    expect(cycleOf(new Date("2027-01-10T15:00:00Z"), ANCHOR).cycleId).toBe("C-2027-01-11");
  });

  it("切り替えの日を越える 14 日の周は、切り替えの日で切る", () => {
    expect(cycleOf(noon("2027-01-10"), "2026-11-23")).toEqual({
      cycleId: "C-2027-01-04",
      day: 6,
      startsAt: "2027-01-04T00:00:00+09:00",
      endsAt: "2027-01-11T00:00:00+09:00",
    });
  });

  it("周の長さは切り替えの前が 14 日、切り詰めた周が 7 日、後が月曜始まり 3 日・木曜始まり 4 日", () => {
    expect(cycleLengthDays(cycleOf(noon("2026-12-29"), ANCHOR))).toBe(14);
    expect(cycleLengthDays(cycleOf(noon("2027-01-10"), "2026-11-23"))).toBe(7);
    expect(cycleLengthDays(cycleOf(noon("2027-01-11"), ANCHOR))).toBe(3);
    expect(cycleLengthDays(cycleOf(noon("2027-01-14"), ANCHOR))).toBe(4);
  });
});

describe("cycleOf（異常系）", () => {
  it.each(["2026-12-29", "2027-01-11"])("入力: 起点が実在しない日付なら %s でも例外にする", (day) => {
    expect(() => cycleOf(noon(day), "2026-02-30")).toThrow("起点は実在する YYYY-MM-DD の日付にしてください");
  });
});
