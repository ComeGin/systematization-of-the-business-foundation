// 改善ループの周の暦。周の長さの正本。周の ID は C-<その周の起点の日付>。日本時間は夏時間が無いため、日数は 24 時間ごとの割り算で足りる。
//   切り替えの日（LOOP_SWITCH_DAY）より前: 起点（CONTROL_CYCLE_ANCHOR。JST の月曜の日付）から 14 日ごと。切り替えの日を越える周はそこで切る。
//   切り替えの日から: 月曜始まりの 3 日（月〜水）と、木曜始まりの 4 日（木〜日）。起点には依らない。
import type { CycleId } from "../contract.js";
import { jstDate } from "../time.js";

/** この日（月曜。JST）の 0 時から、月曜始まり 3 日・木曜始まり 4 日の周になる */
export const LOOP_SWITCH_DAY = "2027-01-11";

/** 切り替えの日より前の周の長さ */
const CYCLE_LENGTH_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;
const ANCHOR_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** YYYY-MM-DD の日の 0 時（JST）。暦に無い日付（2026-02-30 など）は null */
function jstMidnight(day: string): Date | null {
  if (!ANCHOR_PATTERN.test(day)) return null;
  const date = new Date(`${day}T00:00:00+09:00`);
  if (Number.isNaN(date.getTime()) || jstDate(date) !== day) return null;
  return date;
}

/** JST の曜日（0 が日曜）。9 時間足した UTC の曜日が、JST の曜日になる */
const jstWeekday = (date: Date): number => new Date(date.getTime() + 9 * 60 * 60 * 1000).getUTCDay();

/** YYYY-MM-DD が実在する日付で、JST で月曜か（CONTROL_CYCLE_ANCHOR の検査用） */
export function isMondayJst(day: string): boolean {
  const date = jstMidnight(day);
  return date !== null && jstWeekday(date) === 1;
}

export interface CycleOfDate {
  cycleId: CycleId;
  /** 周の何日目か（0 始まり。切り替えの前は 0〜13、後は 0〜3） */
  day: number;
  /** 周の始まり（始まりの日の 00:00 JST。ISO 8601） */
  startsAt: string;
  /** 周の終わり（次の周の始まりの 00:00 JST。ISO 8601。この時刻の瞬間は次の周） */
  endsAt: string;
}

function toIsoJstMidnight(date: Date): string {
  return `${jstDate(date)}T00:00:00+09:00`;
}

/** 周の日数（終わり - 始まり） */
export function cycleLengthDays(cycle: { startsAt: string; endsAt: string }): number {
  return Math.round((Date.parse(cycle.endsAt) - Date.parse(cycle.startsAt)) / DAY_MS);
}

const addDays = (date: Date, days: number): Date => new Date(date.getTime() + days * DAY_MS);

/**
 * ある日時（JST の日付で見る）が、どの周の何日目か。
 * 切り替えの日より前で起点より前の日付は、直前の周（起点から 14 日ずつ遡った周）として同じ式で求める。
 */
export function cycleOf(date: Date, anchor: string): CycleOfDate {
  const anchorStart = jstMidnight(anchor);
  if (!anchorStart) throw new Error("起点は実在する YYYY-MM-DD の日付にしてください");
  const dayStart = new Date(`${jstDate(date)}T00:00:00+09:00`);
  const switchStart = new Date(`${LOOP_SWITCH_DAY}T00:00:00+09:00`);
  let day: number;
  let start: Date;
  let end: Date;
  if (dayStart < switchStart) {
    const daysSinceAnchor = Math.round((dayStart.getTime() - anchorStart.getTime()) / DAY_MS);
    day = daysSinceAnchor - Math.floor(daysSinceAnchor / CYCLE_LENGTH_DAYS) * CYCLE_LENGTH_DAYS;
    start = addDays(dayStart, -day);
    end = addDays(start, CYCLE_LENGTH_DAYS);
    if (end > switchStart) end = switchStart;
  } else {
    // 月曜からの日数（月曜 0〜日曜 6）。0〜2 は月曜始まり、3〜6 は木曜始まり
    const sinceMonday = (jstWeekday(dayStart) + 6) % 7;
    const monday = sinceMonday < 3;
    day = monday ? sinceMonday : sinceMonday - 3;
    start = addDays(dayStart, -day);
    end = addDays(start, monday ? 3 : 4);
  }
  return {
    cycleId: `C-${jstDate(start)}`,
    day,
    startsAt: toIsoJstMidnight(start),
    endsAt: toIsoJstMidnight(end),
  };
}
