// テストのページの時計を決める（2026-11-25。2026-12-17 の Task 4A で、a11y は実行の時刻によらず昼に固定するように改めた）。
//
// 公開サイトは 0〜8 時（JST。src/modules/service-hours）にフォームの送信ボタンを押せなくし、チャットのウィジェットを読み込まない。
// アトリエ（トップの 3D）も時刻で夕方・夜の姿に変わる。月曜 01:15 の weekly-a11y や夕方・夜に実行したテストが、
// 実行した時刻で違う画面を測らないよう、共通の fixture がすべてのページの時計をここで決める:
//   - e2e/a11y（pnpm a11y・pnpm a11y:ci）: 実行の時刻によらず、いつも「実行した日（JST）の 12:00」から進める（pinDaytime）。
//   - e2e/flows（pnpm e2e）: 受付時間外（0〜8 時）に実行したときだけ 12:00 へずらす（keepServiceHoursOpen。昼の動きは変えない）。
//
// setSystemTime は時計を進め続ける（setFixedTime のように止めない）。タイマー（フォームの 10 秒のタイムアウトなど）もそのまま動く。
// 受付時間外そのものを確かめる spec（e2e/a11y/service-hours.spec.ts）と、時刻を決める spec（atelier.spec.ts の setFixedTime、
// booking.spec.ts の install）は、その spec の中で時計を設定し直す（後から呼んだものが勝つ）。
//
// ■ 夜の実行を昼に再現する（テスト専用の環境変数。本番のコードには入れない）
//   E2E_FAKE_NOW=2026-12-21T01:15:00+09:00 pnpm a11y
// のように ISO 8601 の日時を渡すと、fixture と jstToday が「今」をその日時として扱う（受付時間外かどうか・今日の日付）。
// ブラウザの時計を決めるのは fixture なので、夜に実行したのと同じ時計の設定でページが開く。
import type { Clock } from "@playwright/test";
import { isOutsideServiceHours } from "../../src/modules/service-hours";

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** テストが「今」として扱う日時。E2E_FAKE_NOW があればその日時（読めない値なら止める）、無ければ実際の時刻 */
export function runNow(): Date {
  const fake = process.env.E2E_FAKE_NOW;
  if (!fake) return new Date();
  const date = new Date(fake);
  if (Number.isNaN(date.getTime()))
    throw new Error(
      `E2E_FAKE_NOW を日時として読めない（${fake}）。2026-12-21T01:15:00+09:00 の形で渡す`,
    );
  return date;
}

/** その日（JST）の 12:00 */
export function jstNoon(now: Date = runNow()): Date {
  const jstDay = new Date(now.getTime() + JST_OFFSET_MS)
    .toISOString()
    .slice(0, 10);
  return new Date(`${jstDay}T12:00:00+09:00`);
}

/** 受付時間外なら、同じ日（JST）の 12:00 の時刻を返す。受付時間内なら null */
export function daytimeIfClosed(now: Date = runNow()): Date | null {
  return isOutsideServiceHours(now) ? jstNoon(now) : null;
}

/** 時計を受付時間内にする（受付時間外に実行したときだけ。ページを開く前に、BrowserContext か Page を渡して呼ぶ）。e2e/flows 用 */
export async function keepServiceHoursOpen(target: {
  clock: Clock;
}): Promise<void> {
  const daytime = daytimeIfClosed();
  if (daytime) await target.clock.setSystemTime(daytime);
}

/** 実行の時刻によらず、時計を実行した日（JST）の 12:00 から進める（ページを開く前に呼ぶ）。e2e/a11y 用 */
export async function pinDaytime(target: { clock: Clock }): Promise<void> {
  await target.clock.setSystemTime(jstNoon());
}

/** 受付時間外を確かめる spec 用。JST の指定の時刻（"02:00" か "07:59:30"）の、今日（JST）の日時 */
export function jstToday(time: string, now: Date = runNow()): Date {
  const jstDay = new Date(now.getTime() + JST_OFFSET_MS)
    .toISOString()
    .slice(0, 10);
  const hms = time.split(":").length === 2 ? `${time}:00` : time;
  return new Date(`${jstDay}T${hms}+09:00`);
}
