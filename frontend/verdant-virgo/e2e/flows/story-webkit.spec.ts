// 章の pin と scrub が、速いスクロールの後も scroll の位置と食い違わないこと（WebKit・iPhone 15 の画面）。
// 2026-12-18 の Task 10 の修正ラウンド 1（レビューの Important 3）。
//
// story/client/chapter.ts は、ScrollTrigger の 250ms ごとの見回り（_sync。scroll の event を取りこぼしたときに位置を合わせ直す）を止めている。
// 止めても、章の位置は scroll の event だけで追えることを、iPhone と同じエンジン（WebKit）で確かめる:
//   - 1 フレームに画面 2 枚ぶん以上ずつ動かす速いスクロール（下へ・上へ）と、1 フレームの中での連打（scroll の event が 1 つにまとまる）の後、
//     止まってから 2 フレームの時点で、作った章のすべてで「pin しているか」と「見出しの最初の語の不透明度（scrub の進み）」が、
//     scroll の位置から計算した値と合う
//   - その 0.6 秒後（見回りがあれば 2 回は走る時間）も値が変わらない（遅れて直る、ということが無い）
// 確かめられないこと: iOS の実機の慣性スクロール（指を離した後の慣性）とアドレスバーの伸び縮み。Playwright の WebKit（Linux の WPE/GTK）には
// 指のフリックの操作が無く（mobile の WebKit では mouse.wheel も使えない）、scroll の位置をフレームごとに動かして代わりにしている。
//
// Playwright 1.64 が求める WebKit（webkit-2370）が無い機械では、入っている中で一番新しい WebKit を使う（~/.cache/ms-playwright/webkit-*/pw_run.sh）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { devices, webkit, type Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";

/** 求める版の WebKit が無ければ、入っている中で一番新しいものの起動の脚本（有れば undefined。Playwright の既定を使う） */
function webkitExecutable(): string | undefined {
  try {
    if (fs.existsSync(webkit.executablePath())) return undefined;
  } catch {
    // 求める版の場所が分からないときも、入っているものを探す
  }
  const base =
    process.env.PLAYWRIGHT_BROWSERS_PATH ||
    path.join(os.homedir(), ".cache", "ms-playwright");
  if (!fs.existsSync(base)) return undefined;
  const found = fs
    .readdirSync(base)
    .filter((name) => /^webkit-\d+$/.test(name))
    .sort((a, b) => Number(b.slice(7)) - Number(a.slice(7)))
    .map((name) => path.join(base, name, "pw_run.sh"))
    .find((file) => fs.existsSync(file));
  return found;
}

const { defaultBrowserType: _browser, ...iphone } = devices["iPhone 15"];
test.use({
  ...iphone,
  browserName: "webkit",
  launchOptions: { executablePath: webkitExecutable() },
});

/** chapter.ts と同じ値（語が浮かび切るまでの割合・語ごとのずれ・浮かぶ前の不透明度） */
const SCRUB_SPAN = 0.5;
const STAGGER = 0.05;
const BASE_OPACITY = 0.55;

interface ChapterState {
  id: string;
  /** scroll の位置から計算した pin の進み（0〜1） */
  expected: number;
  /** pin の途中か（端の 2% は除く） */
  inside: boolean;
  /** 章の頭の上端と、固定のヘッダーの下端の差（px） */
  headOffset: number;
  /** 見出しの最初の語の不透明度（scrub の進み） */
  opacity: number;
  /** 語の数 */
  words: number;
}

/** 作った章（[data-pin-live]）ごとに、scroll の位置から計算した進みと、画面の状態を読む。
 *  2026-12-20（Task 16a）: 頭を留めるのは CSS の sticky の枠（[data-pin-track]）。止める長さはその中の空の要素（[data-pin-reserve]）の高さ */
async function readChapters(page: Page): Promise<ChapterState[]> {
  return page.evaluate(() => {
    const header = document.querySelector<HTMLElement>("[data-site-header]")!;
    const headerH = header.offsetHeight;
    const headerBottom = header.getBoundingClientRect().bottom;
    const out: ChapterState[] = [];
    for (const head of document.querySelectorAll<HTMLElement>(
      "[data-chapter] [data-pin]",
    )) {
      const spacer = head.closest<HTMLElement>("[data-pin-track]");
      if (!spacer || !head.hasAttribute("data-pin-live")) continue;
      const words = head.querySelectorAll<HTMLElement>(".chapter-word");
      if (words.length === 0) continue;
      const distance = spacer
        .querySelector<HTMLElement>("[data-pin-reserve]")!
        .getBoundingClientRect().height;
      const start =
        spacer.getBoundingClientRect().top + window.scrollY - headerH;
      const raw = distance > 0 ? (window.scrollY - start) / distance : 0;
      const expected = Math.min(Math.max(raw, 0), 1);
      const opacity = getComputedStyle(words[0]).opacity;
      out.push({
        id: head.closest<HTMLElement>("[data-chapter]")!.id,
        expected,
        inside: raw > 0.02 && raw < 0.98,
        headOffset: head.getBoundingClientRect().top - headerBottom,
        opacity: Number.parseFloat(opacity),
        words: words.length,
      });
    }
    return out;
  });
}

/** 期待する最初の語の不透明度（chapter.ts の render と paintPiece） */
function expectedOpacity(p: number, words: number) {
  const total = SCRUB_SPAN + Math.max(0, words - 1) * STAGGER;
  const t = Math.min(Math.max((p * total) / SCRUB_SPAN, 0), 1);
  return t >= 1 ? 1 : BASE_OPACITY + (1 - BASE_OPACITY) * t;
}

/** 止まってから 2 フレーム後と、その 0.6 秒後に、作った章のすべてが scroll の位置と合う */
async function expectInSync(page: Page, label: string) {
  await page.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  // 2026-12-20（最終レビューの直し 21）: 2 時点の検査は expect.soft にして、両方の値を残す（最初の時点で止まると、0.6 秒後に直るのか
  // 直らないのかが分からなかった）。検査の中身と許す幅は変えない（soft でも、1 つでも外れればテストは落ちる）
  const check = (states: ChapterState[], when: string) => {
    expect(
      states.length,
      `${label}（${when}）: 作った章がある`,
    ).toBeGreaterThan(0);
    for (const s of states) {
      expect.soft(
        Math.abs(s.opacity - expectedOpacity(s.expected, s.words)),
        `${label}（${when}）: #${s.id} の語の不透明度（進み ${s.expected.toFixed(3)}）`,
      ).toBeLessThanOrEqual(0.03);
      if (s.inside)
        expect.soft(
          Math.abs(s.headOffset),
          `${label}（${when}）: #${s.id} の頭がヘッダーの下で止まっている`,
        ).toBeLessThanOrEqual(2);
    }
  };
  const soon = await readChapters(page);
  check(soon, "止まって 2 フレーム");
  await page.waitForTimeout(600);
  const later = await readChapters(page);
  check(later, "その 0.6 秒後");
  expect.soft(
    later.map((s) => s.opacity),
    `${label}: 遅れて値が変わらない`,
  ).toEqual(soon.map((s) => s.opacity));
}

/** 1 フレームに step px ずつ、to まで動かす（速いフリックの代わり） */
async function flick(page: Page, to: number, step: number) {
  await page.evaluate(
    ([to, step]) =>
      new Promise<void>((resolve) => {
        const tick = () => {
          const y = window.scrollY;
          const next = y < to ? Math.min(y + step, to) : Math.max(y - step, to);
          window.scrollTo(0, next);
          if (Math.abs(next - to) < 1 || Math.abs(window.scrollY - y) < 1)
            resolve();
          else requestAnimationFrame(tick);
        };
        tick();
      }),
    [to, step] as const,
  );
}

/** 章 id の pin の途中（進み ratio）の scroll の位置。章がまだ作られていなければ null */
async function pinPosition(page: Page, id: string, ratio: number) {
  return page.evaluate(
    ([id, ratio]) => {
      const head = document.querySelector<HTMLElement>(`#${id} [data-pin]`);
      const spacer = head?.closest<HTMLElement>("[data-pin-track]");
      if (!spacer || !head?.hasAttribute("data-pin-live")) return null;
      const headerH =
        document.querySelector<HTMLElement>("[data-site-header]")!.offsetHeight;
      const distance = spacer
        .querySelector<HTMLElement>("[data-pin-reserve]")!
        .getBoundingClientRect().height;
      const start =
        spacer.getBoundingClientRect().top + window.scrollY - headerH;
      return Math.round(start + distance * (ratio as number));
    },
    [id, ratio] as const,
  );
}

test.describe("章の pin と scrub（WebKit・iPhone 15 の画面）", () => {
  test.describe.configure({ timeout: 180_000 });

  test.describe("正常系", () => {
    test("速いスクロール（下へ・上へ・1 フレームの中の連打）の後も、pin と語の浮かびが scroll の位置と食い違わず、遅れて直ることもない", async ({
      page,
    }) => {
      await page.goto("/");
      const height = await page.evaluate(() => window.innerHeight);
      const fast = height * 2;
      // 下へ速く（途中の章は近づいたときに作られる）。最下部まで
      const bottom = await page.evaluate(
        () => document.documentElement.scrollHeight - window.innerHeight,
      );
      await flick(page, bottom, fast);
      await expectInSync(page, "最下部まで速く下へ");
      // 上へ速く、真ん中あたりまで
      await flick(page, Math.round(bottom / 2), fast);
      await expectInSync(page, "真ん中まで速く上へ");

      // 章の pin の途中へ、遠くから速く着地する（下の章と上の章）
      for (const id of ["promises", "services", "philosophy"]) {
        const target = await pinPosition(page, id, 0.5);
        expect(target, `#${id} が作られている`).not.toBeNull();
        const from = target! > bottom / 2 ? 0 : bottom;
        await flick(page, from, fast);
        const again = (await pinPosition(page, id, 0.5))!;
        await flick(page, again, fast);
        await expectInSync(page, `#${id} の pin の途中へ速く着地`);
        const state = (await readChapters(page)).find((s) => s.id === id)!;
        expect(state.inside, `#${id} の pin の途中にいる`).toBe(true);
      }

      // 1 フレームの中で何度も動かす（scroll の event は 1 つにまとまる）
      const target = (await pinPosition(page, "loop", 0.3))!;
      await page.evaluate((to) => {
        for (let i = 0; i < 20; i++) window.scrollTo(0, (i % 2) * 400 + 200);
        window.scrollTo(0, to);
      }, target);
      await expectInSync(page, "1 フレームの中の連打の後");
      expect(
        (await readChapters(page)).find((s) => s.id === "loop")?.inside,
      ).toBe(true);
    });
  });
});
