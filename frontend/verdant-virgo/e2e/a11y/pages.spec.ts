// 全ルートを axe で検査する（計画書の V1・検証 2）。
// 初回訪問の状態（Cookie バナーの表示中）のまま測る。クリック・送信はしない。
// 結果は期待の前に .a11y/pages/ へ書き、globalTeardown（merge.ts）が summary.json にまとめる。
import { expect, test } from "../support/fixtures";
import { audit, brief, open } from "./axe";
import { NOT_FOUND_ROUTE, distRoutes, sitemapPaths } from "./routes";
import { CASES_PAGE, COMMENT_HEADING, publishedCases } from "../../src/modules/site-content/cases";
import { ATELIER } from "../../src/modules/site-content/atelier";
import { DEVELOPMENT_FULL_PRICE, MAINTENANCE_PRICE, PRICING, PRICING_PAGE, PRICING_ROWS } from "../../src/modules/site-content/pricing";
import { SERVICE_DETAILS, SERVICE_ORDER, SERVICES_INDEX } from "../../src/modules/site-content/services";
import { TOP } from "../../src/modules/site-content/top";

const routes = distRoutes();

// 第三者の iframe の中は検査から除く（部分適合の記述の対象。計画書の P-7・2026-10-18 の G-2。states.spec.ts の予約枠と同じ扱い）。
// 除くのは Cal.com の予約枠（BookingFrame の根の data-booking-state）に差し込まれた iframe だけで、外側の枠とページは検査する。
// 2026-11-19: モバイルの /contact/thanks/ で、読み込みの早さによっては iframe の中（時間枠の並び）まで数え、
// QC-a11y-serious が直しようのない 35 になって proposal-writer の検査 15 が UI の提案を止め続けた
const THIRD_PARTY_FRAMES = ["[data-booking-state] iframe"];

// トップの章（2026-12-18 の Task 10。設計書 §7・文言の一覧 GTM-01／RSN-01）。入口（アトリエ）は data-tone を持たない。
// 「ComeGin が支援した現場」（cases）は、掲載の許可をいただいた実績（publishedCases）があるときだけ出す
const TOP_CHAPTERS: readonly { id: string; tone: string | null }[] = [
  { id: "hero", tone: null },
  { id: "problems", tone: "night" },
  { id: "philosophy", tone: "deep" },
  { id: "promises", tone: "dawn" },
  { id: "reasons", tone: "morning" },
  { id: "loop", tone: "morning" },
  { id: "tools", tone: "morning" },
  { id: "services", tone: "day" },
  ...(publishedCases().length > 0 ? [{ id: "cases", tone: "day" }] : []),
  { id: "consult", tone: "day" },
];

/** 画面に見えている [data-autoplay] の数（display: contents の根は子の箱で測る。display: none の子は数えない） */
const autoplayInView = (page: Parameters<typeof open>[0]) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("[data-autoplay]")].filter((root) => {
      const boxes = getComputedStyle(root).display === "contents" ? [...root.children] : [root];
      return boxes.some((box) => {
        const r = box.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
      });
    }).length,
  );

test.describe("トップの章", () => {
  test.describe("正常系", () => {
    test("章の並び（[data-chapter] の id の順）と明るさ（data-tone）が設計書 §7 のとおり。入口の後は night → deep → dawn → morning → day の順に明るくなる", async ({
      page,
    }) => {
      await open(page, "/");
      const chapters = await page
        .locator("[data-chapter]")
        .evaluateAll((els) => els.map((el) => ({ id: el.id, tone: el.getAttribute("data-tone") })));
      expect(chapters).toEqual(TOP_CHAPTERS);
      // 章の番号は 1 から順に、章の数は出している章の数
      const numbers = await page.locator("[data-chapter]").evaluateAll((els) => els.map((el) => el.getAttribute("data-chapter")));
      expect(numbers).toEqual(TOP_CHAPTERS.map((_, i) => String(i + 1)));
      const total = String(TOP_CHAPTERS.length).padStart(2, "0");
      await expect(page.locator("#consult")).toContainText(`CHAPTER ${total} / ${total}`);
      // 明るさは戻らない（night < deep < dawn < morning < day）
      const order = ["night", "deep", "dawn", "morning", "day"];
      const ranks = chapters.filter((c) => c.tone).map((c) => order.indexOf(c.tone!));
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    });

    test("入口のほかの章は h2 を 1 つだけ持ち、aria-labelledby がその h2 を指す", async ({ page }) => {
      await open(page, "/");
      const heads = await page.locator("section[data-chapter]").evaluateAll((els) =>
        els.map((el) => ({
          id: el.id,
          h2: el.querySelectorAll("h2").length,
          labelled: document.getElementById(el.getAttribute("aria-labelledby") ?? "")?.tagName ?? null,
        })),
      );
      expect(heads).toEqual(TOP_CHAPTERS.filter((c) => c.id !== "hero").map((c) => ({ id: c.id, h2: 1, labelled: "H2" })));
    });

    test("上から下までスクロールする間、5 秒を超えて自動で動くもの（[data-autoplay]）は 1 画面に 2 つまで", async ({ page }) => {
      await open(page, "/");
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      const step = await page.evaluate(() => Math.round(innerHeight / 2));
      let most = 0;
      for (let y = 0; y <= height; y += step) {
        await page.evaluate((top) => window.scrollTo(0, top), y);
        await page.waitForTimeout(50);
        most = Math.max(most, await autoplayInView(page));
      }
      expect(most).toBeGreaterThan(0);
      expect(most).toBeLessThanOrEqual(2);
    });
  });
});

test.describe("全ルートの axe 検査", () => {
  test.describe("正常系", () => {
    test("sitemap の URL はすべて dist のルートにある", () => {
      const missing = sitemapPaths().filter((p) => !routes.includes(p));
      expect(missing).toEqual([]);
    });

    test("sitemap に /accessibility/ と /sitemap/ が載る（計画書の検証 1）", () => {
      expect(sitemapPaths()).toEqual(
        expect.arrayContaining(["/accessibility/", "/sitemap/"]),
      );
    });

    test("/accessibility/ の試験結果の表は、JIS の 38 基準と追加の 18 基準の行を持つ", async ({
      page,
    }) => {
      await open(page, "/accessibility/");
      // Mobile では表を隠して h3 のまとまりに組み替えるので、HTML にある表の行を数える
      const rows = await page
        .locator("table")
        .evaluateAll((tables) =>
          tables.map((t) => t.querySelectorAll("tbody tr").length),
        );
      expect(rows).toEqual([38, 18]);
      // 各行のセルの数が列の見出しの数とそろう（結果・注記が空でも空のセルを出す。ずれると注記が「結果」の列に入る）
      const misaligned = await page.locator("table").evaluateAll((tables) =>
        tables.flatMap((t) => {
          const columns = t.querySelectorAll("thead th").length;
          return [...t.querySelectorAll("tbody tr")]
            .filter((tr) => tr.querySelectorAll("th, td").length !== columns)
            .map(
              (tr) =>
                `${tr.querySelector("th, td")?.textContent?.trim()}: ${tr.querySelectorAll("th, td").length}/${columns}`,
            );
        }),
      );
      expect(misaligned).toEqual([]);
    });

    for (const route of routes) {
      test(`${route} に WCAG 2.2 AA までの違反が無い`, async ({
        page,
      }, testInfo) => {
        const { response, result } = await audit(
          page,
          testInfo,
          route,
          "default",
          () => open(page, route),
          THIRD_PARTY_FRAMES,
        );
        expect(response?.status()).toBe(200);
        expect(brief(result.violation_items)).toEqual([]);
      });
    }
  });

  test.describe("異常系", () => {
    test("サーバ: 存在しないパスで 404 ページが返り、違反が無い", async ({
      page,
    }, testInfo) => {
      const { response, result } = await audit(
        page,
        testInfo,
        NOT_FOUND_ROUTE,
        "default",
        () => open(page, NOT_FOUND_ROUTE),
      );
      expect(response?.status()).toBe(404);
      expect(brief(result.violation_items)).toEqual([]);
    });
  });
});

// 誌面の組みの検査で使う測り方（2026-12-19 の Task 11 で、トップの検査から関数に出した。サービス・料金の検査も同じものを使う）
type LayoutPage = Parameters<typeof open>[0];

/** 注記の印（[data-note]）の数・16px 以上の文に付いた印・注記の文の割合 */
const noteMarks = (page: LayoutPage) =>
  page.evaluate(() => {
    const visible = (el: Element) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
    const marks = [...document.querySelectorAll<HTMLElement>("main [data-note]")].filter(visible);
    const chars = (els: Element[]) => els.reduce((n, el) => n + (el.textContent ?? "").replace(/\s/g, "").length, 0);
    const body = [...document.querySelectorAll<HTMLElement>("main p, main li, main dd")].filter(
      (el) => visible(el) && !el.closest("[data-note]") && getComputedStyle(el).clipPath !== "inset(50%)",
    );
    return {
      count: marks.length,
      tooLarge: marks
        .filter((el) => parseFloat(getComputedStyle(el).fontSize) >= 16)
        .map((el) => (el.textContent ?? "").trim().slice(0, 30)),
      ratio: chars(marks) / Math.max(1, chars(marks) + chars(body)),
    };
  });

/** main の見えている本文（p・li・dd）のうち、16px 未満のもの（注記の中は 14px 未満のもの） */
const smallText = (page: LayoutPage) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("main p, main li, main dd")]
      .filter((el) => {
        // 見えている文だけ（隠れている一覧・読み上げ用の sr-only は見た目の文字ではない）
        if (!el.textContent?.trim()) return false;
        if (el.getClientRects().length === 0) return false;
        const style = getComputedStyle(el);
        if (style.visibility === "hidden" || style.clipPath === "inset(50%)") return false;
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1;
      })
      .map((el) => ({
        text: el.textContent!.trim().slice(0, 30),
        size: parseFloat(getComputedStyle(el).fontSize),
        note: !!el.closest("[data-note]"),
      }))
      .filter((t) => t.size < (t.note ? 14 : 16)),
  );

/** 導入文（[data-lead]）の 1 行の字数（要素の幅 ÷ 文字の大きさ） */
const leadChars = (page: LayoutPage) =>
  page.locator("main [data-lead]").evaluateAll((els) =>
    els.map((el) => {
      const style = getComputedStyle(el);
      return {
        text: el.textContent!.trim().slice(0, 20),
        chars: el.getBoundingClientRect().width / parseFloat(style.fontSize),
      };
    }),
  );

/** 章ごとの下の端の ToneBlend（つなぐ先・高さ・位置）と、その範囲に入る文字の要素 */
const measureBlends = (page: LayoutPage) =>
  page.evaluate(() => {
    const chapters = [...document.querySelectorAll<HTMLElement>("section[data-chapter][data-tone]")];
    return chapters.map((chapter, i) => {
      const next = chapters[i + 1]?.getAttribute("data-tone") ?? null;
      const tone = chapter.getAttribute("data-tone");
      const blend = chapter.querySelector<HTMLElement>(":scope > [data-tone-blend]");
      if (!blend) return { id: chapter.id, blend: null, expected: next && next !== tone ? next : null, tone, inside: [] as string[] };
      const box = blend.getBoundingClientRect();
      const chapterBox = chapter.getBoundingClientRect();
      // 文字を持つ要素（直下に空白でない文字がある要素）で、矩形が帯と重なるもの
      const inside = [...chapter.querySelectorAll<HTMLElement>("*")]
        .filter((el) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim()))
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.bottom > box.top + 0.5 && r.top < box.bottom - 0.5;
        })
        .map((el) => el.textContent!.trim().slice(0, 20));
      return {
        id: chapter.id,
        blend: {
          from: blend.getAttribute("data-from"),
          to: blend.getAttribute("data-to"),
          height: Math.round(box.height),
          expectedHeight: Math.round(parseFloat(getComputedStyle(chapter).getPropertyValue("--blend-h")) * (innerHeight / 100)),
          atBottom: Math.abs(box.bottom - chapterBox.bottom) < 1,
        },
        expected: next && next !== tone ? next : null,
        tone,
        inside,
      };
    });
  });

function expectBlends(result: Awaited<ReturnType<typeof measureBlends>>) {
  expect(result.length).toBeGreaterThan(0);
  for (const chapter of result) {
    expect(chapter.inside, chapter.id).toEqual([]);
    if (chapter.expected === null) {
      expect(chapter.blend, chapter.id).toBeNull();
      continue;
    }
    expect(chapter.blend, chapter.id).not.toBeNull();
    expect(chapter.blend!.from, chapter.id).toBe(chapter.tone);
    expect(chapter.blend!.to, chapter.id).toBe(chapter.expected);
    expect(chapter.blend!.atBottom, chapter.id).toBe(true);
    expect(Math.abs(chapter.blend!.height - chapter.blend!.expectedHeight), chapter.id).toBeLessThanOrEqual(1);
  }
}

/** 罫線の一覧（[data-index-list]）の要素名と、li ごとの番号・aria-hidden */
const measureIndexLists = (page: LayoutPage) =>
  page.locator("main [data-index-list]").evaluateAll((els) =>
    els.map((el) => ({
      tag: el.tagName,
      items: [...el.children].map((li) => ({
        tag: li.tagName,
        no: li.querySelector("[data-index-no]")?.textContent?.trim() ?? null,
        hidden: li.querySelector("[data-index-no]")?.getAttribute("aria-hidden") ?? null,
      })),
    })),
  );

function expectIndexLists(lists: Awaited<ReturnType<typeof measureIndexLists>>) {
  expect(lists.length).toBeGreaterThan(0);
  for (const list of lists) {
    expect(["OL", "UL"]).toContain(list.tag);
    list.items.forEach((item, i) => {
      expect(item.tag).toBe("LI");
      expect(item.no).toBe(String(i + 1).padStart(2, "0"));
      expect(item.hidden).toBe("true");
    });
  }
}

/** サービスのカード（[data-service-card]）の枠・影・角丸・地の色と、価格の枠（[data-tilt-lift]）の枠線・地の色 */
const measureServiceCards = (page: LayoutPage, scope: string) =>
  page.locator(`${scope} [data-service-card]`).evaluateAll((els) =>
    els.map((el) => {
      const s = getComputedStyle(el);
      const price = getComputedStyle(el.querySelector("[data-tilt-lift]")!);
      return {
        top: s.borderTopStyle !== "none" && parseFloat(s.borderTopWidth) > 0,
        others: [s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth].map(parseFloat).some((w) => w > 0),
        ring: s.boxShadow,
        radius: s.borderTopLeftRadius,
        bg: s.backgroundColor,
        priceBorder: parseFloat(price.borderTopWidth) + parseFloat(price.borderLeftWidth),
        priceBg: price.backgroundColor,
      };
    }),
  );

function expectFlatServiceCards(cards: Awaited<ReturnType<typeof measureServiceCards>>) {
  expect(cards).toHaveLength(4);
  for (const c of cards) {
    expect(c.top, "上の罫線").toBe(true);
    expect(c.others, "上以外の枠").toBe(false);
    // ring-0 は「広がり 0 の影」として残るので、ぼかし・広がりが 0 でない影が無いことを見る
    const visibleShadows = c.ring === "none" ? [] : c.ring.split(/,(?![^(]*\))/).filter((one) => /\s(?!0px)[\d.]+px/.test(one.replace(/rgba?\([^)]*\)/g, "")));
    expect(visibleShadows, "ring・影").toEqual([]);
    expect(c.radius).toBe("0px");
    expect(c.priceBorder, "価格の枠の線").toBe(0);
    expect(c.priceBg, "価格の枠はカードの地と違う色").not.toBe(c.bg);
  }
}

// レイアウト（トップ）。2026-12-18 の Task 10C（設計書 docs/superpowers/specs/2026-12-18-editorial-layout-design.md の 4〜6 節・8 節）。
// 誌面のような組み方の決まり（文字の大きさ・行長・章の境目・箱の数・特大の数字・罫線の一覧・フッターのロゴ・アトリエの案内）を、
// 組み上がったトップの DOM で確かめる。Desktop は 1366×768（設計書の撮影の大きさ）、Mobile は project の 390×844
test.describe("レイアウト（トップ）", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    if (testInfo.project.name === "desktop") await page.setViewportSize({ width: 1366, height: 768 });
  });

  test.describe("正常系", () => {
    test("main の本文の文字（p・li・dd）は 16px 以上。注記（[data-note] の中）だけは 14px 以上", async ({ page }) => {
      await open(page, "/");
      // 2026-12-19（Task 10C の修正 1。レビューの Minor 7）: 注記の印で 16px の検査をすり抜けられないように、印の付け方も確かめる。
      // 印は本当の注記（14px 以上 16px 未満の小さな文字）にだけ付ける。16px 以上の文に付いた印・印の数の増えすぎ・注記の文の割合の増えすぎは落とす
      const notes = await noteMarks(page);
      expect(notes.tooLarge, "16px 以上の文に注記の印が付いている（印は小さな注記だけに付ける）").toEqual([]);
      // 2026-12-19 の数は 15（章の数の行 8・税込 2・出典・約束の見出し・回収計画・無料 DL の注記・相談の注記）。章を足すときはここも見直す
      expect(notes.count, "注記の印が多すぎる").toBeLessThanOrEqual(18);
      expect(notes.ratio, "注記の文が本文に比べて多すぎる").toBeLessThan(0.15);
      expect(await smallText(page)).toEqual([]);
    });

    test("導入文（[data-lead]）は 1 行 45 字以下（要素の幅 ÷ 文字の大きさ）", async ({ page }) => {
      await open(page, "/");
      const leads = await leadChars(page);
      expect(leads.length).toBeGreaterThan(0);
      expect(leads.filter((l) => l.chars > 45)).toEqual([]);
    });

    test("各章の下の端の ToneBlend（高さ --blend-h）は次の章の段階へつなぎ、その範囲に文字の要素が入らない", async ({ page }) => {
      await open(page, "/");
      expectBlends(await measureBlends(page));
    });

    test("白い箱（明るい data-tone-surface）は、サービスのカード 4 枚と無料 DL の 1 つ（とフォームの類）だけ", async ({ page }) => {
      await open(page, "/");
      const boxes = await page.locator('main [data-tone-surface="day"], main [data-tone-surface="morning"]').evaluateAll((els) =>
        els.map((el) => (el.closest("[data-service-card]") ? "service" : el.closest("#source-dl") || el.querySelector("#source-dl") ? "source-dl" : el.closest("form") ? "form" : (el.textContent ?? "").trim().slice(0, 20))),
      );
      expect(boxes.filter((b) => b === "service")).toHaveLength(4);
      expect(boxes.filter((b) => b === "source-dl")).toHaveLength(1);
      expect(boxes.filter((b) => !["service", "source-dl", "form"].includes(b))).toEqual([]);
    });

    test("約束の章に特大の数字の 2 つの見出し（TOP-38・39）が出て、285万円は pricing.ts の定数から作った値と同じ", async ({ page }) => {
      await open(page, "/");
      const promises = page.locator("#promises");
      await expect(promises.locator("[data-key-figure]")).toHaveCount(2);
      await expect(promises.locator("[data-key-figure]").nth(0)).toContainText("IT 人材 1人の年収（平均）");
      await expect(promises.locator("[data-key-figure]").nth(1)).toContainText("ComeGin に 1年任せた場合の試算（税込）");
      const yen = (price: string) => Number(price.replace(/円.*$/u, "").replace(/,/g, ""));
      const year = (yen(DEVELOPMENT_FULL_PRICE) * 3 + yen(MAINTENANCE_PRICE) * 9) / 10_000;
      // 数字は React Bits の Counter（2026-12-18 の Step 4b）。読み上げは最終の値を 1 回（回る数字は aria-hidden）なので、読み上げの木で確かめる
      await expect(promises.locator("[data-key-figure]").nth(1).locator("[data-key-figure-value]")).toMatchAriaSnapshot(`- definition: ${year}万円`);
      await expect(promises.locator("[data-key-figure]").nth(0).locator("[data-key-figure-value]")).toMatchAriaSnapshot("- definition: 516.6万円");
    });

    test("罫線の一覧（IndexList）は ol か ul の li で、2 桁の番号は aria-hidden", async ({ page }) => {
      await open(page, "/");
      expectIndexLists(await measureIndexLists(page));
    });

    // 2026-12-19（Task 10C の修正 1。レビューの Important 1〜3）
    test("トップの島（astro-island）は 24 個以下。章番号・罫線の一覧・04 の星・サービスのカードは島を持たないか 1 つにまとめた", async ({ page }) => {
      await open(page, "/");
      const urls = await page.locator("astro-island").evaluateAll((els) => els.map((el) => el.getAttribute("component-url") ?? ""));
      expect(urls.length, urls.join("\n")).toBeLessThanOrEqual(24);
      for (const gone of ["ShuffleNumberIsland", "AnimatedIndexListIsland", "StarOnceIsland"]) expect(urls.filter((u) => u.includes(gone)), gone).toEqual([]);
      expect(urls.filter((u) => u.includes("TiltedCardListIsland"))).toHaveLength(1);
      // 島の props に本文を入れない（横スライドの島は数と名前だけ）
      const props = await page.locator('astro-island[component-url*="SwipeCarouselIsland"]').evaluateAll((els) => els.map((el) => el.getAttribute("props") ?? ""));
      expect(props.length).toBeGreaterThan(0);
      for (const json of props) expect(json.length, json.slice(0, 200)).toBeLessThan(200);
    });

    test("08 のサービスのカードは 4 辺の枠と影を持たず、上の罫線と地の色の差だけ。価格の枠も枠線を持たず地の色の差", async ({ page }) => {
      await open(page, "/");
      expectFlatServiceCards(await measureServiceCards(page, "#services"));
    });

    test("07 の章の頭は 1 行に詰める（番号・章の名前・h2 が同じ行に並ぶ）", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "Desktop の幅で確かめる");
      await open(page, "/");
      const head = page.locator("#tools .ed-head");
      await expect(head).toHaveAttribute("data-compact", "");
      const rows = await head.evaluate((el) => {
        const no = el.querySelector(".ed-head__no")!.getBoundingClientRect();
        const h2 = el.querySelector("h2")!.getBoundingClientRect();
        return { noTop: no.top, noBottom: no.bottom, h2Top: h2.top, h2Bottom: h2.bottom, h2Left: h2.left, noRight: no.right };
      });
      expect(rows.h2Left, "h2 は番号の右").toBeGreaterThan(rows.noRight);
      expect(rows.h2Top < rows.noBottom && rows.h2Bottom > rows.noTop, "番号と h2 が同じ行").toBe(true);
      // ほかの章は列に分けたまま
      await expect(page.locator("#loop .ed-head")).not.toHaveAttribute("data-compact", /.*/);
    });

    test("06 の 5 つのステップは、輪（TrimPath）の周りに時計回り（1 は真上・2〜3 は右・4〜5 は左）。読む順は 1〜5 のまま", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "Desktop の幅で確かめる");
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "/");
      const placed = await page.locator("#loop .ed-loop").evaluate((root) => {
        const ring = root.querySelector(".trim-path")!.getBoundingClientRect();
        const items = [...root.querySelectorAll<HTMLElement>(".ed-index__item")].map((li) => {
          const r = li.getBoundingClientRect();
          return { no: li.querySelector("[data-index-no]")!.textContent!.trim(), x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top, bottom: r.bottom };
        });
        return { ring: { left: ring.left, right: ring.right, top: ring.top, cx: ring.left + ring.width / 2 }, items };
      });
      const [s1, s2, s3, s4, s5] = placed.items;
      expect(placed.items.map((i) => i.no)).toEqual(["01", "02", "03", "04", "05"]);
      expect(Math.abs(s1.x - placed.ring.cx), "1 は輪の真上").toBeLessThan(24);
      expect(s1.bottom, "1 は輪より上").toBeLessThanOrEqual(placed.ring.top + 1);
      for (const s of [s2, s3]) expect(s.x, `${s.no} は輪の右`).toBeGreaterThan(placed.ring.right);
      for (const s of [s4, s5]) expect(s.x, `${s.no} は輪の左`).toBeLessThan(placed.ring.left);
      expect(s2.y, "2 は 3 より上").toBeLessThan(s3.y);
      expect(s5.y, "5 は 4 より上").toBeLessThan(s4.y);
    });

    test("06 は動きを減らす設定では、輪の下に縦の一覧（1〜5 が上から順）", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "Desktop の幅で確かめる");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "/");
      const ys = await page.locator("#loop .ed-loop").evaluate((root) => {
        const ring = root.querySelector(".trim-path")!.getBoundingClientRect();
        return { ring: ring.bottom, items: [...root.querySelectorAll(".ed-index__item")].map((li) => li.getBoundingClientRect().top) };
      });
      expect(ys.items[0]).toBeGreaterThanOrEqual(ys.ring - 1);
      expect([...ys.items].sort((a, b) => a - b)).toEqual(ys.items);
    });

    test("最後の CTA の帯（10）は画面の幅いっぱい。中の文字はほかの章の文の左端にそろう", async ({ page }) => {
      await open(page, "/");
      const box = await page.locator("#cta-banner").evaluate((el) => {
        const r = el.getBoundingClientRect();
        const heading = el.querySelector("h3")!.getBoundingClientRect();
        const container = document.querySelector("#consult .ed-container")!.getBoundingClientRect();
        return { left: r.left, right: r.right, vw: document.documentElement.clientWidth, heading: heading.left, container: container.left, radius: getComputedStyle(el).borderTopLeftRadius };
      });
      expect(box.left).toBeLessThanOrEqual(0.5);
      expect(box.right).toBeGreaterThanOrEqual(box.vw - 0.5);
      expect(Math.abs(box.heading - box.container)).toBeLessThan(2);
      expect(box.radius).toBe("0px");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });

    test("スクロールバーが常に出る環境（Windows など）でも、最後の CTA の帯は横にはみ出さず、スクロールバーの手前までの幅いっぱい（修正 2）", async ({ playwright }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "ブラウザを自分で起こすので 1 つの project で確かめる");
      // Playwright の Chromium は既定でスクロールバーを隠す（--hide-scrollbars。幅 0 なので 100vw と clientWidth が同じになり、はみ出しが見えない）。
      // その引数を外したブラウザを、このテストの中だけで起こす
      const browser = await playwright.chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
      try {
        for (const width of [1366, 1024, 390]) {
          const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL, viewport: { width, height: 800 } });
          const page = await context.newPage();
          await page.goto("/", { waitUntil: "load" });
          const m = await page.evaluate(() => {
            const root = document.documentElement;
            const band = document.querySelector("#cta-banner")!.getBoundingClientRect();
            const heading = document.querySelector("#cta-banner h3")!.getBoundingClientRect();
            const container = document.querySelector("#consult .chapter-body .ed-container")!.getBoundingClientRect();
            return { inner: window.innerWidth, client: root.clientWidth, scroll: root.scrollWidth, left: band.left, right: band.right, heading: heading.left, container: container.left };
          });
          // スクロールバーが本当に出ている（このテストの前提）
          expect(m.client, `${width}: スクロールバーの幅`).toBeLessThan(m.inner);
          expect(m.scroll, `${width}: 横のはみ出し`).toBeLessThanOrEqual(m.client);
          expect(m.left, `${width}: 帯の左端`).toBeCloseTo(0, 0);
          expect(m.right, `${width}: 帯の右端`).toBeCloseTo(m.client, 0);
          expect(Math.abs(m.heading - m.container), `${width}: 文字の左端`).toBeLessThan(2);
          await context.close();
        }
      } finally {
        await browser.close();
      }
    });

    test("04 の CTA の帯の星（StarOnce）は島を持たず、画面に入ると 1 周だけ巡って止まる。飾りは aria-hidden", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "Desktop の幅で確かめる");
      await open(page, "/");
      const star = page.locator('#promises [data-rb="star-once"]');
      await expect(star).toHaveAttribute("aria-hidden", "true");
      expect(await star.evaluate((el) => !!el.closest("astro-island"))).toBe(false);
      await expect(star).toHaveAttribute("data-rb-state", "waiting");
      await star.scrollIntoViewIfNeeded();
      await expect(star).toHaveAttribute("data-rb-state", "running", { timeout: 5_000 });
      await expect(star).toHaveAttribute("data-rb-state", "done", { timeout: 6_000 });
    });

    test("フッターの左上に、alt が「ComeGin」のロゴの img がある", async ({ page }) => {
      await open(page, "/");
      const footer = page.locator("footer#site-footer");
      const logo = footer.getByRole("img", { name: "ComeGin" });
      await expect(logo).toHaveCount(1);
      await logo.scrollIntoViewIfNeeded();
      await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
      // 左上: フッターの中で、ロゴより上・左に始まる文字が無い
      const placed = await footer.evaluate((root) => {
        const img = root.querySelector<HTMLImageElement>('img[alt="ComeGin"]')!.getBoundingClientRect();
        const texts = [...root.querySelectorAll<HTMLElement>("h2, p, a, button")].filter((el) => el.textContent?.trim()).map((el) => el.getBoundingClientRect());
        return { aboveLeft: texts.filter((r) => r.top < img.top - 1 && r.left < img.right).length, minLeft: Math.min(...texts.map((r) => r.left)) - img.left };
      });
      expect(placed.aboveLeft).toBe(0);
      expect(placed.minLeft).toBeGreaterThanOrEqual(-1);
    });

    test("「アトリエの案内」に img が無く、8 つのリンクの文言が ATELIER の値と同じ", async ({ page }) => {
      await open(page, "/");
      const list = page.locator("[data-atelier-list]");
      await expect(list.locator("img")).toHaveCount(0);
      const texts = await list.locator("a").evaluateAll((as) => as.map((a) => a.textContent!.trim()));
      expect(texts).toEqual(Object.values(ATELIER.props).map((p) => p.heading));
    });

    test("動きを減らす設定では、まだ作っていない章の頭の下に場所を取らない（予約の印も余白も無い）", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page, "/");
      const state = await page.evaluate(() => ({
        attr: document.documentElement.hasAttribute("data-story-pin-reserve"),
        reserved: [...document.querySelectorAll<HTMLElement>("[data-pin-reserve]")].map((el) => el.getBoundingClientRect().height),
      }));
      expect(state.attr).toBe(false);
      expect(state.reserved.length).toBeGreaterThan(0);
      expect(state.reserved.filter((h) => h > 0)).toEqual([]);
    });
  });
});

// スマホでの並べ方（2026-12-18 18:31 のユーザーの指示。設計書 4.6・4.7・4.8 節・8 節の「スマホ」の行。Task 10C の Step 4b）。
// 幅 767px 以下では、文の多い項目が 3 つ以上並ぶ一覧（IndexList・カード）を横スライドにする。下に scroll-snap の静的な帯（JS が無くても送れる）、
// その上に React Bits の Carousel（＋GradualBlur）を載せる。Mobile の project（390×844）と、幅 320px（1.4.10 リフロー）で確かめる。Desktop では今の組みのまま
const SWIPES_02_04: readonly { chapter: string; count: number }[] = [
  { chapter: "#problems", count: 3 },
  { chapter: "#promises", count: 6 },
  { chapter: "#promises", count: 3 },
];

test.describe("レイアウト（トップ・スマホ）", () => {
  test.describe("正常系", () => {
    for (const width of [390, 320]) {
      test(`幅 ${width}px: 困りごと・約束・体験の一覧は横スライドで、region・aria-label・tabindex="0" を持ち、全件が DOM にあり、ページは横にはみ出さない`, async ({
        page,
      }, testInfo) => {
        test.skip(testInfo.project.name !== "mobile", "スマホの並べ方は Mobile の project で確かめる");
        await page.setViewportSize({ width, height: 844 });
        await open(page, "/");
        // Carousel は画面の少し手前で水和する。全部の帯を通って載せる
        for (const swipe of await page.locator("#problems [data-swipe], #promises [data-swipe]").all()) {
          if (!(await swipe.isVisible())) continue;
          await swipe.scrollIntoViewIfNeeded();
          await expect(swipe).toHaveAttribute("data-swipe-enhanced", "");
        }
        const found = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>("#problems [data-swipe], #promises [data-swipe]")]
            .filter((swipe) => swipe.getClientRects().length > 0)
            .map((swipe) => {
              const region = swipe.querySelector<HTMLElement>('[aria-roledescription="carousel"]');
              return {
                chapter: `#${swipe.closest("section[data-chapter]")?.id ?? ""}`,
                count: swipe.querySelectorAll("[data-swipe-track] :is(ol, ul) > li").length,
                slides: swipe.querySelectorAll('[aria-roledescription="slide"]').length,
                cards: swipe.querySelectorAll('[aria-roledescription="slide"] [data-slot="card"]').length,
                role: region?.getAttribute("role") ?? null,
                label: region?.getAttribute("aria-label") ?? "",
                tabindex: region?.getAttribute("tabindex") ?? null,
              };
            }),
        );
        expect(found.map(({ chapter, count }) => ({ chapter, count }))).toEqual(SWIPES_02_04);
        for (const swipe of found) {
          // 静的な帯に全件（SEO・JS が無いとき）、Carousel にも全件。1 枚は shadcn/ui の Card
          expect(swipe.slides).toBe(swipe.count);
          expect(swipe.cards).toBe(swipe.count);
          expect(swipe.role).toBe("region");
          expect(swipe.label.length).toBeGreaterThan(0);
          expect(swipe.tabindex).toBe("0");
        }
        // 体験の約束は ScrollStack を出さない（2026-12-18 19:25 の Step 4c で、1 つの罫線の一覧に替えた。HTML に 2 回出さない）
        await expect(page.locator('#promises [data-rb="scroll-stack"]')).toHaveCount(0);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow).toBeLessThanOrEqual(0);
      });
    }

    test("横スライドは矢印キーで送れ、位置の表示（n / 全件）が替わり、前後のボタンは 44×44px 以上", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "スマホの並べ方は Mobile の project で確かめる");
      await open(page, "/");
      const swipe = page.locator("#problems [data-swipe]");
      await swipe.scrollIntoViewIfNeeded();
      const region = swipe.locator('[aria-roledescription="carousel"]');
      const pos = swipe.locator("[data-carousel-pos]");
      await expect(pos).toHaveText(/^1\s*\/\s*3$/);
      await region.focus();
      await page.keyboard.press("ArrowRight");
      await expect(pos).toHaveText(/^2\s*\/\s*3$/);
      for (const name of ["前へ", "次へ"]) {
        const box = await swipe.getByRole("button", { name, exact: true }).boundingBox();
        expect(box!.width).toBeGreaterThanOrEqual(44);
        expect(box!.height).toBeGreaterThanOrEqual(44);
      }
      await page.keyboard.press("ArrowLeft");
      await expect(pos).toHaveText(/^1\s*\/\s*3$/);
    });

    test("Desktop では横スライドにしない（Carousel を描かず、静的な帯は region・tabindex を持たない。体験の約束は罫線の一覧 1 つ）", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "Desktop の組みは Desktop の project で確かめる");
      await page.setViewportSize({ width: 1366, height: 768 });
      await open(page, "/");
      const tracks = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("main [data-swipe-track]")]
          .filter((track) => track.getClientRects().length > 0)
          .map((track) => ({
            role: track.getAttribute("role"),
            tabindex: track.getAttribute("tabindex"),
            scrolls: track.scrollWidth > track.clientWidth + 1,
          })),
      );
      expect(tracks.length).toBeGreaterThan(0);
      expect(tracks.filter((t) => t.role !== null || t.tabindex !== null || t.scrolls)).toEqual([]);
      await expect(page.locator('main [aria-roledescription="carousel"]')).toHaveCount(0);
      // 2026-12-18 19:25（Step 4c）: 同じ中身を HTML に 2 回出さない。体験の約束は ScrollStack ではなく、1 つの罫線の一覧（Desktop は一覧のまま）
      await expect(page.locator('#promises [data-rb="scroll-stack"]')).toHaveCount(0);
      await expect(page.locator('section[aria-labelledby="top-experience"] [data-index-list] > li').first()).toBeVisible();
    });
  });

  test.describe("JS が無いとき", () => {
    test.use({ javaScriptEnabled: false });

    test("静的な帯は指で送れる（横にスクロールでき、全件が DOM にある）。ページは横にはみ出さない", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "スマホの並べ方は Mobile の project で確かめる");
      await page.goto("/");
      const tracks = await page.locator("#problems [data-swipe-track], #promises [data-swipe-track]").evaluateAll((els) =>
        els
          .filter((el) => el.getClientRects().length > 0)
          .map((el) => ({ count: el.querySelectorAll(":is(ol, ul) > li").length, scrolls: el.scrollWidth > el.clientWidth + 1 })),
      );
      expect(tracks).toEqual(SWIPES_02_04.map(({ count }) => ({ count, scrolls: true })));
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  });
});

// 2026-12-18 19:25 のユーザーの指示（レイアウトの設計書 4.6 節の「19:25 のユーザー指示で改める」。Task 10C の Step 4c）。
// 1. 03 理念はギャラリー（見出しのパネル → モーダル）、05 解決できる理由・08 サービスは横スライド（スマホで縦に並べない）。
// 2. 見出しの見切れ: 章の頭と h2 が上のヘッダーの下に潜らない（章を止める位置・# で飛ぶ位置）。h2 は文節（BudouX）で分け、文節の途中で折らない。
const STORY_CHAPTER_IDS = TOP_CHAPTERS.map(({ id }) => id).filter((id) => id !== "hero");

/** 章の頭（CHAPTER の行）と h2（見た目の層があればその層）の上端と、ヘッダーの下端（px） */
const headRects = (page: Parameters<typeof open>[0], id: string) =>
  page.evaluate((id) => {
    const section = document.getElementById(id)!;
    const header = document.querySelector<HTMLElement>("[data-site-header]")!.getBoundingClientRect();
    const count = section.querySelector<HTMLElement>(".ed-head__count")!.getBoundingClientRect();
    const visual = section.querySelector<HTMLElement>("[data-chapter-visual]");
    const heading = (visual ?? section.querySelector<HTMLElement>("h2"))!.getBoundingClientRect();
    return {
      header: Math.round(header.bottom),
      count: Math.round(count.top),
      countBottom: Math.round(count.bottom),
      heading: Math.round(heading.top),
      headingBottom: Math.round(heading.bottom),
      viewport: window.innerHeight,
    };
  }, id);

/** 章の頭（CHAPTER の行）と h2 が、上はヘッダーの下端より下、下は画面の下端より上にあるか（2026-12-19 の修正 1。レビューの Minor 7。上の端だけでなく下の端も見る） */
const headHidden = (r: Awaited<ReturnType<typeof headRects>>) =>
  r.count < r.header || r.heading < r.header || r.countBottom > r.viewport || r.headingBottom > r.viewport || r.countBottom <= r.header || r.headingBottom <= r.header;

/** 2 フレームと ScrollTrigger の計算し直しを待つ */
const settle = async (page: Parameters<typeof open>[0]) => {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.waitForTimeout(400);
};

test.describe("見出しの見切れ（トップ）", () => {
  test.describe("正常系", () => {
    for (const width of [320, 360, 390, 430, 1366]) {
      const project = width === 1366 ? "desktop" : "mobile";
      test(`幅 ${width}px: 章の先頭へ跳んでも、# のリンクで飛んでも、章の頭と h2 はヘッダーに重ならない`, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== project, `幅 ${width}px は ${project} の project で確かめる`);
        await page.setViewportSize({ width, height: width === 1366 ? 768 : 664 });
        await open(page, "/");
        const overlaps: { id: string; how: string; rects: Awaited<ReturnType<typeof headRects>> }[] = [];
        // 章の先頭（section の上端）へ一気に跳ぶ（まだ作っていない章は、跳んだ後に作られる。作るときに位置がずれないこと）
        for (const id of STORY_CHAPTER_IDS) {
          await page.evaluate((id) => {
            const top = document.getElementById(id)!.getBoundingClientRect().top + scrollY;
            window.scrollTo({ top, behavior: "instant" });
          }, id);
          await settle(page);
          const rects = await headRects(page, id);
          if (headHidden(rects)) overlaps.push({ id, how: "先頭へ跳ぶ", rects });
        }
        // # のリンク（scrollIntoView。html の scroll-padding-top が効く）
        for (const id of [...STORY_CHAPTER_IDS].reverse()) {
          await page.evaluate((id) => document.getElementById(id)!.scrollIntoView({ block: "start", behavior: "instant" }), id);
          await settle(page);
          const rects = await headRects(page, id);
          if (headHidden(rects)) overlaps.push({ id, how: "# のリンク", rects });
        }
        expect(overlaps).toEqual([]);
      });

      test(`幅 ${width}px: h2 は文節の span（.chapter-phrase）に分かれ、span の中で折り返さず、h2 は横にはみ出さない`, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== project, `幅 ${width}px は ${project} の project で確かめる`);
        await page.setViewportSize({ width, height: width === 1366 ? 768 : 664 });
        await open(page, "/");
        // 2026-12-19（修正 1。レビューの Minor 7）: h2 の文は、承認済みの文言（site-content/top.ts の章の heading）と完全に一致すること（空白の有無で逃がさない）
        const expected = Object.fromEntries(
          STORY_CHAPTER_IDS.map((id) => {
            const copy = id === "cases" ? TOP.cases.chapter(publishedCases().length) : (TOP as unknown as Record<string, { chapter: { heading: string } }>)[id].chapter;
            return [id, copy.heading];
          }),
        );
        const found = await page.evaluate(({ ids, expected }) =>
          ids.map((id) => {
            const h2 = document.querySelector<HTMLElement>(`#${id} h2`)!;
            const phrases = [...h2.querySelectorAll<HTMLElement>(".chapter-phrase")];
            // 読み上げ用の h2 は見た目だけ隠すので、折り返しは見た目の層（無ければ h2）で測る
            const shown = document.querySelector<HTMLElement>(`#${id} [data-chapter-visual]`) ?? h2;
            const pieces = [...shown.querySelectorAll<HTMLElement>(".chapter-phrase")];
            const box = shown.getBoundingClientRect();
            return {
              id,
              phrases: phrases.length,
              text: h2.textContent === expected[id] && phrases.map((p) => p.textContent).join("").replace(/\s/g, "") === expected[id].replace(/\s/g, ""),
              actual: h2.textContent,
              broken: pieces.filter((p) => p.getClientRects().length > 1).map((p) => p.textContent),
              overflow: pieces.some((p) => p.getBoundingClientRect().right > box.right + 1) || shown.scrollWidth > shown.clientWidth + 1,
            };
          }),
        { ids: STORY_CHAPTER_IDS, expected });
        for (const h of found) {
          expect(h.phrases, h.id).toBeGreaterThan(1);
          expect(h.text, `${h.id}: 「${h.actual}」が承認済みの見出しと違う`).toBe(true);
          expect(h.broken, h.id).toEqual([]);
          expect(h.overflow, h.id).toBe(false);
        }
      });
    }
  });
});

test.describe("スマホの並べ方（03・05・08）", () => {
  test.describe("正常系", () => {
    test("03 理念はギャラリー（2 列の見出しのパネル）、05・08 は横スライド。縦に積まない", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "スマホの並べ方は Mobile の project で確かめる");
      await page.setViewportSize({ width: 390, height: 844 });
      await open(page, "/");
      const gallery = page.locator("#philosophy [data-gallery]");
      await gallery.scrollIntoViewIfNeeded();
      await expect(gallery).toHaveAttribute("data-gallery-enhanced", "");
      const panels = gallery.locator('button[aria-haspopup="dialog"]');
      await expect(panels).toHaveCount(5);
      const tops = await panels.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
      // 2 列: 1 枚目と 2 枚目は同じ行
      expect(Math.abs(tops[0] - tops[1])).toBeLessThanOrEqual(2);
      for (const [chapter, count] of [["#reasons", 3], ["#services", 4]] as const) {
        const swipe = page.locator(`${chapter} [data-swipe]`);
        await swipe.scrollIntoViewIfNeeded();
        await expect(swipe).toHaveAttribute("data-swipe-enhanced", "");
        await expect(swipe.locator('[aria-roledescription="slide"]')).toHaveCount(count);
        await expect(swipe.locator('[aria-roledescription="carousel"]')).toHaveAttribute("role", "region");
        // 静的な帯にも全件（SEO・JS が無いとき）
        await expect(swipe.locator("[data-swipe-track] :is(ol, ul) > li")).toHaveCount(count);
      }
      // 08 サービスの料金とリンクは、モーダルに隠さずカードに見える
      const first = page.locator('#services [aria-roledescription="slide"]').first();
      await expect(first.locator("a").first()).toBeVisible();
      await expect(first.locator("dd").first()).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });

    test("ギャラリーのパネルを押すとモーダルが開き、名前はパネルの見出し。開くと中へ、Esc と閉じるボタンで閉じ、押したパネルへ戻る。本文は HTML に 1 回だけ", async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "スマホの並べ方は Mobile の project で確かめる");
      await page.setViewportSize({ width: 390, height: 844 });
      await open(page, "/");
      const gallery = page.locator("#philosophy [data-gallery]");
      await gallery.scrollIntoViewIfNeeded();
      await expect(gallery).toHaveAttribute("data-gallery-enhanced", "");
      const bodies = await gallery.locator("[data-gallery-body]").allTextContents();
      expect(bodies).toHaveLength(5);
      // 2026-12-19（修正 1。レビューの Minor 8）: 水和しても、サーバーが出した data-gallery-body の値（空）を書き換えない
      expect(await gallery.locator("[data-gallery-body]").evaluateAll((els) => els.map((el) => el.getAttribute("data-gallery-body")))).toEqual(bodies.map(() => ""));
      // 本文は HTML に 1 回だけ（モーダルは同じ本文を使う）
      const counts = await page.evaluate(
        (texts) => texts.map((t) => document.body.textContent!.split(t.trim()).length - 1),
        bodies,
      );
      expect(counts).toEqual(bodies.map(() => 1));

      const panel = gallery.locator('button[aria-haspopup="dialog"]').first();
      const title = (await panel.textContent())!.trim();
      await panel.click();
      const dialog = page.getByRole("dialog", { name: title });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(bodies[0].trim());
      expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
      // 開いている間も本文は 1 回だけ（モーダルへ移しただけ）
      expect(await page.evaluate((t) => document.body.textContent!.split(t).length - 1, bodies[0].trim())).toBe(1);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(panel).toBeFocused();

      const second = gallery.locator('button[aria-haspopup="dialog"]').nth(1);
      await second.click();
      const dialog2 = page.getByRole("dialog", { name: (await second.textContent())!.trim() });
      await expect(dialog2).toBeVisible();
      await dialog2.getByRole("button", { name: "閉じる" }).click();
      await expect(dialog2).toBeHidden();
      await expect(second).toBeFocused();
      // 閉じた後、本文は元の場所（ギャラリーの中）に戻る
      await expect(gallery.locator("[data-gallery-body]")).toHaveCount(5);
    });
  });

  test.describe("JS が無いとき", () => {
    test.use({ javaScriptEnabled: false });

    test("ギャラリーはモーダルにせず、見出しの下に本文がそのまま見える（パネルのボタンを出さない）", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "スマホの並べ方は Mobile の project で確かめる");
      await page.goto("/");
      const gallery = page.locator("#philosophy [data-gallery]");
      await expect(gallery.locator("[data-gallery-body]")).toHaveCount(5);
      for (const body of await gallery.locator("[data-gallery-body]").all()) await expect(body).toBeVisible();
      await expect(gallery.locator('button[aria-haspopup="dialog"]')).toHaveCount(0);
      for (const chapter of ["#reasons", "#services"]) {
        const track = page.locator(`${chapter} [data-swipe-track]`);
        expect(await track.evaluate((el) => el.scrollWidth > el.clientWidth + 1)).toBe(true);
      }
    });
  });
});

// レイアウト（サービス・料金）。2026-12-19 の Task 11（設計書 docs/superpowers/specs/2026-12-18-editorial-layout-design.md の 4.5〜4.7 節）。
// サービス一覧・サービス詳細 4 本・料金は、冒頭（全面の 3D の場所）の後を ChapterHead で始まる章にした。トップの「レイアウト」と同じ決まり
// （文字の大きさ・行長・章の境目・罫線の一覧）に加え、料金は pricing.ts の値が HTML の文字で出ること・表が表のまま（th を持つ）であることを確かめる
const DETAIL_CHAPTERS = (gallery: boolean) => [
  ...(gallery ? [{ id: "detail-gallery", tone: "morning" }] : []),
  { id: "detail-plans", tone: "morning" },
  { id: "detail-fit", tone: "morning" },
  { id: "detail-steps", tone: "day" },
  { id: "detail-faq", tone: "day" },
  { id: "detail-related", tone: "day" },
];
const STORY_PAGES: readonly { route: string; chapters: readonly { id: string; tone: string }[] }[] = [
  {
    route: "/services/",
    chapters: [
      { id: "services-cards", tone: "morning" },
      { id: "services-chooser", tone: "morning" },
      { id: "services-flow", tone: "day" },
    ],
  },
  ...SERVICE_ORDER.map((slug) => ({ route: `/services/${slug}/`, chapters: DETAIL_CHAPTERS(slug === "partnership") })),
  {
    route: "/pricing/",
    chapters: [
      { id: "pricing-cards", tone: "day" },
      { id: "pricing-estimate", tone: "day" },
      { id: "pricing-payment", tone: "day" },
      { id: "pricing-faq", tone: "day" },
    ],
  },
];

test.describe("レイアウト（サービス・料金）", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "Desktop の組みは Desktop の project で確かめる（スマホは「サービス・料金・スマホ」）");
    await page.setViewportSize({ width: 1366, height: 768 });
  });

  test.describe("正常系", () => {
    for (const { route, chapters } of STORY_PAGES) {
      test(`${route}: 章の並びと明るさ。章は h2 を 1 つだけ持ち、aria-labelledby がその h2 を指す`, async ({ page }) => {
        await open(page, route);
        const found = await page.locator("main section[data-chapter]").evaluateAll((els) =>
          els.map((el) => {
            const h2s = el.querySelectorAll("h2");
            return { id: el.id, tone: el.getAttribute("data-tone"), h2: h2s.length, labelled: el.getAttribute("aria-labelledby") === h2s[0]?.id };
          }),
        );
        expect(found.map(({ id, tone }) => ({ id, tone }))).toEqual(chapters);
        for (const chapter of found) {
          expect(chapter.h2, chapter.id).toBe(1);
          expect(chapter.labelled, chapter.id).toBe(true);
        }
      });

      test(`${route}: 本文は 16px 以上（注記は 14px 以上で、印は小さな注記だけ）。導入文は 1 行 45 字以下。ToneBlend の帯に文字が入らない。罫線の一覧の番号は aria-hidden`, async ({ page }) => {
        await open(page, route);
        expect((await noteMarks(page)).tooLarge, "16px 以上の文に注記の印").toEqual([]);
        expect(await smallText(page)).toEqual([]);
        expect((await leadChars(page)).filter((l) => l.chars > 45)).toEqual([]);
        expectBlends(await measureBlends(page));
        // 料金のページには罫線の一覧が無い（表とカードだけ）
        if (route === "/pricing/") expect(await measureIndexLists(page)).toEqual([]);
        else expectIndexLists(await measureIndexLists(page));
      });
    }

    test("/services/: サービスのカードは 4 辺の枠と影を持たず、上の罫線と地の色の差だけ（トップの 08 と同じ組み）。白い箱はこの 4 枚だけ", async ({ page }) => {
      await open(page, "/services/");
      expectFlatServiceCards(await measureServiceCards(page, "#services-cards"));
      const boxes = await page.locator('main [data-tone-surface="day"], main [data-tone-surface="morning"]').evaluateAll((els) =>
        els.map((el) => (el.closest("[data-service-card]") ? "service" : (el.textContent ?? "").trim().slice(0, 20))),
      );
      expect(boxes).toEqual(["service", "service", "service", "service"]);
    });

    test("料金（pricing.ts）の金額と期間は、HTML の文字として出る（JS を待たない。特大の数字の Counter に頼らない）", async ({ page }) => {
      const html = async (route: string) => (await (await page.request.get(route)).text()).replace(/<[^>]+>/g, "");
      const pricing = await html("/pricing/");
      for (const row of PRICING_ROWS) {
        expect(pricing, row.product).toContain(row.price);
        expect(pricing, row.product).toContain(row.period);
      }
      for (const slug of SERVICE_ORDER) {
        const detail = await html(`/services/${slug}/`);
        for (const card of SERVICE_DETAILS[slug].plans.cards) expect(detail, `${slug} ${card.key}`).toContain(PRICING[card.key].price);
      }
    });

    test("/pricing/: 特大の数字は 4 つ（数字の金額のプロダクト。業務提携の「要相談」は数字にしない）で、見出しは承認済みのプロダクト名", async ({ page }) => {
      await open(page, "/pricing/");
      const figures = page.locator("#pricing-cards [data-key-figure]");
      const named = PRICING_ROWS.filter((row) => /^\d/.test(row.price));
      await expect(figures).toHaveCount(named.length);
      for (const [i, row] of named.entries()) await expect(figures.nth(i)).toContainText(row.product);
    });

    test("/pricing/: 特大の数字は動かない形（2026-12-19 の Task 11 の修正 1）。金額（pricing.ts）がそのまま HTML の文字で出て、CounterValue の島は無い", async ({ page }) => {
      // 料金（B）は数え上げを使わない（誤読を避ける。1 画面に目を引く動きは 1 つ）。KeyFigure の still
      const res = await page.request.get("/pricing/");
      const raw = await res.text();
      expect(raw, "CounterValue の島").not.toMatch(/<astro-island[^>]*CounterValue/);
      await open(page, "/pricing/");
      const named = PRICING_ROWS.filter((row) => /^\d/.test(row.price));
      const values = await page.locator("#pricing-cards [data-key-figure-value]").evaluateAll((els) => els.map((el) => (el.textContent ?? "").replace(/\s+/g, "")));
      expect(values).toEqual(named.map((row) => row.price));
      await expect(page.locator("#pricing-cards astro-island")).toHaveCount(0);
    });

    test("サービス詳細の「向いている方」は順序の無い一覧（ul/li）。条件の 1 文は見出しにしない（h3 は見出しのあるまとまりだけ）。プランのまとまりの箇条は ul/li", async ({ page }) => {
      for (const slug of SERVICE_ORDER) {
        await open(page, `/services/${slug}/`);
        const groups = SERVICE_DETAILS[slug].fit.groups;
        const list = await page.locator("#detail-fit [data-index-list]").evaluateAll((els) =>
          els.map((el) => ({
            tag: el.tagName,
            items: [...el.children].map((li) => ({
              tag: li.tagName,
              headings: [...li.querySelectorAll("h1, h2, h3, h4, h5, h6")].map((h) => (h.textContent ?? "").trim()),
              bullets: [...li.querySelectorAll(".ed-index__body ul > li")].map((b) => (b.textContent ?? "").trim()),
              text: (li.querySelector(".ed-index__body")?.textContent ?? "").replace(/\s+/g, ""),
            })),
          })),
        );
        expect(list, slug).toHaveLength(1);
        expect(list[0].tag, slug).toBe("UL");
        const expected = groups.flatMap((group) =>
          group.title ? [{ headings: [group.title], bullets: [...group.items] }] : group.items.map((item) => ({ headings: [] as string[], bullets: [] as string[], item })),
        );
        expect(list[0].items, slug).toHaveLength(expected.length);
        list[0].items.forEach((item, i) => {
          expect(item.tag, `${slug} ${i}`).toBe("LI");
          expect(item.headings, `${slug} ${i}`).toEqual(expected[i].headings);
          expect(item.bullets, `${slug} ${i}`).toEqual(expected[i].bullets);
          const sentence = (expected[i] as { item?: string }).item;
          if (sentence) expect(item.text, `${slug} ${i}`).toBe(sentence.replace(/\s+/g, ""));
        });
      }
    });

    test("料金の表は表のまま（<table>）。列の見出しは th[scope=col]、行の見出しは th[scope=row]", async ({ page }) => {
      for (const [route, count] of [["/pricing/", 4], ["/services/", 1]] as const) {
        await open(page, route);
        const tables = await page.locator("main table").evaluateAll((els) =>
          els
            .filter((el) => el.getClientRects().length > 0)
            .map((el) => ({
              head: el.querySelectorAll("thead th").length,
              headCols: el.querySelectorAll('thead th[scope="col"]').length,
              rows: el.querySelectorAll("tbody tr").length,
              rowHeads: el.querySelectorAll('tbody tr > th[scope="row"]:first-child').length,
            })),
        );
        expect(tables, route).toHaveLength(count);
        for (const t of tables) {
          expect(t.headCols, route).toBe(t.head);
          expect(t.rows, route).toBeGreaterThan(0);
          expect(t.rowHeads, route).toBe(t.rows);
        }
      }
    });
  });
});

// スマホ（設計書 4.6 節）: 一覧と表は横スライド（表は 1 行 1 枚のカード）。料金一覧の表はスマホで出さない（料金カードが同じ役目）
const SWIPES_STORY: readonly { route: string; swipes: readonly { chapter: string; count: number; cards: boolean }[] }[] = [
  {
    route: "/services/",
    swipes: [
      { chapter: "services-cards", count: 4, cards: true },
      { chapter: "services-chooser", count: SERVICES_INDEX.chooser.rows.length, cards: true },
      { chapter: "services-flow", count: SERVICES_INDEX.flow.items.length, cards: false },
    ],
  },
  ...SERVICE_ORDER.map((slug) => ({
    route: `/services/${slug}/`,
    swipes: [
      ...(SERVICE_DETAILS[slug].steps.items.length >= 3 ? [{ chapter: "detail-steps", count: SERVICE_DETAILS[slug].steps.items.length, cards: false }] : []),
      { chapter: "detail-related", count: SERVICE_DETAILS[slug].related.cardIntents.length, cards: true },
    ],
  })),
  {
    route: "/pricing/",
    swipes: [
      { chapter: "pricing-estimate", count: PRICING_PAGE.estimate.rows.length, cards: true },
      { chapter: "pricing-payment", count: PRICING_PAGE.paymentAndContract.contract.rows.length, cards: true },
    ],
  },
];

test.describe("レイアウト（サービス・料金・スマホ）", () => {
  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "スマホの並べ方は Mobile の project で確かめる");
  });

  test.describe("正常系", () => {
    for (const { route, swipes } of SWIPES_STORY) {
      test(`${route}: 一覧と表は横スライドで、region・aria-label・tabindex="0" を持ち、全件が DOM にあり（表は 1 行 1 枚のカード）、ページは横にはみ出さない`, async ({ page }) => {
        await open(page, route);
        for (const swipe of await page.locator("main [data-swipe]").all()) {
          if (!(await swipe.isVisible())) continue;
          await swipe.scrollIntoViewIfNeeded();
          await expect(swipe).toHaveAttribute("data-swipe-enhanced", "");
        }
        const found = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>("main [data-swipe]")]
            .filter((swipe) => swipe.getClientRects().length > 0)
            .map((swipe) => {
              const region = swipe.querySelector<HTMLElement>('[aria-roledescription="carousel"]');
              return {
                chapter: swipe.closest("section[data-chapter]")?.id ?? "",
                count: swipe.querySelectorAll("[data-swipe-track] :is(ol, ul) > li").length,
                slides: swipe.querySelectorAll('[aria-roledescription="slide"]').length,
                cards: swipe.querySelectorAll('[aria-roledescription="slide"] [data-slot="card"]').length,
                role: region?.getAttribute("role") ?? null,
                label: region?.getAttribute("aria-label") ?? "",
                tabindex: region?.getAttribute("tabindex") ?? null,
              };
            }),
        );
        expect(found.map(({ chapter, count }) => ({ chapter, count }))).toEqual(swipes.map(({ chapter, count }) => ({ chapter, count })));
        for (const [i, swipe] of found.entries()) {
          expect(swipe.slides, swipe.chapter).toBe(swipe.count);
          if (swipes[i]!.cards) expect(swipe.cards, `${swipe.chapter}: 1 件 1 枚のカード`).toBe(swipe.count);
          expect(swipe.role, swipe.chapter).toBe("region");
          expect(swipe.label.length, swipe.chapter).toBeGreaterThan(0);
          expect(swipe.tabindex, swipe.chapter).toBe("0");
        }
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow).toBeLessThanOrEqual(0);
      });
    }

    test("/pricing/: 横スライドは矢印キーで送れ、位置の表示が替わる。料金一覧の表はスマホで出さず、お支払いの表は表のまま見える", async ({ page }) => {
      await open(page, "/pricing/");
      const swipe = page.locator("#pricing-estimate [data-swipe]");
      await swipe.scrollIntoViewIfNeeded();
      await expect(swipe).toHaveAttribute("data-swipe-enhanced", "");
      const total = PRICING_PAGE.estimate.rows.length;
      const region = swipe.locator('[aria-roledescription="carousel"]');
      const pos = swipe.locator("[data-carousel-pos]");
      await expect(pos).toHaveText(new RegExp(`^1\\s*/\\s*${total}$`));
      await region.focus();
      await page.keyboard.press("ArrowRight");
      await expect(pos).toHaveText(new RegExp(`^2\\s*/\\s*${total}$`));
      await page.keyboard.press("ArrowLeft");
      await expect(pos).toHaveText(new RegExp(`^1\\s*/\\s*${total}$`));
      await expect(page.locator('#pricing-cards [data-table-cards][data-mobile="none"]')).toBeHidden();
      const payment = page.locator("#pricing-payment table").first();
      await expect(payment).toBeVisible();
      await expect(payment.locator('th[scope="row"]')).toHaveCount(PRICING_PAGE.paymentAndContract.payment.rows.length);
    });
  });
});

// 実績（導入事例）の一覧と詳細。2026-12-19 の Task 12（設計書 docs/superpowers/specs/2026-12-16-story-scroll-redesign-design.md §9.1、
// レイアウトの設計書 4.5・4.6 節、文言の一覧 §8 の CAS-01〜16）。一覧は冒頭（全面の 3D の場所）の後に、ロゴを大きく置いた罫線の一覧。
// 詳細は 3D の帯の後に記事（番号付きの 3 つの章・お客さまのコメントは <blockquote>）。トップの「レイアウト」と同じ決まりも確かめる
const CASE_ROUTES = publishedCases().map((c) => ({ study: c, route: `/cases/${c.id}/` }));

/**
 * 見出し（h1〜h3）の右端を測る（2026-12-19。Task 12 の修正 1 の I2）。ページの scrollWidth は、章（.story-chapter）が横を切り取るので、
 * 見出しが切り取られて隠れていても増えない。そこで見出しの箱と文字の矩形（Range）の右端を、親の箱の右端と画面の幅に比べる。
 * - 見た目だけ隠した h2（幅 1px。一語ずつの見た目の層があるとき）は測らない
 * - 横スライド（overflow-x が auto・scroll の祖先がある）の中の見出しは、画面の外にあってよいので、親の箱の右端だけに比べる
 */
async function measureHeadingOverflow(page: Parameters<typeof open>[0]) {
  return page.evaluate(() => {
    const over: { text: string; right: number; limit: number }[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("main :is(h1, h2, h3)")) {
      const box = el.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1) continue;
      const range = document.createRange();
      range.selectNodeContents(el);
      const right = Math.max(box.right, ...[...range.getClientRects()].map((q) => q.right));
      let inScroller = false;
      for (let a = el.parentElement; a; a = a.parentElement) {
        if (/^(auto|scroll)$/.test(getComputedStyle(a).overflowX)) {
          inScroller = true;
          break;
        }
      }
      const parentRight = el.parentElement?.getBoundingClientRect().right ?? window.innerWidth;
      const limit = inScroller ? parentRight : Math.min(parentRight, window.innerWidth);
      if (right > limit + 1) over.push({ text: (el.textContent ?? "").trim().slice(0, 40), right: Math.round(right), limit: Math.round(limit) });
    }
    return over;
  });
}
const CASE_CHAPTERS = [
  { id: "case-challenge", tone: "day" },
  { id: "case-approach", tone: "day" },
  { id: "case-outcome", tone: "day" },
];

/** head の JSON-LD（application/ld+json）を読む */
const jsonLds = (page: LayoutPage) =>
  page.locator('script[type="application/ld+json"]').evaluateAll((els) => els.map((el) => JSON.parse(el.textContent ?? "null") as Record<string, unknown>));

test.describe("実績（一覧・詳細）", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    if (testInfo.project.name === "desktop") await page.setViewportSize({ width: 1366, height: 768 });
  });

  test.describe("正常系", () => {
    test("/cases/: h1 と導入文（CAS-03・04）、掲載の許可のある 3 件が詳細へのリンク。ロゴのある件だけ <img>（飾り）、エグニティーは社名の文字だけ", async ({ page }) => {
      await open(page, "/cases/");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(CASES_PAGE.h1);
      await expect(page.locator("main")).toContainText(CASES_PAGE.lead);
      const items = page.locator("main [data-index-list] > li");
      await expect(items).toHaveCount(publishedCases().length);
      for (const [i, c] of publishedCases().entries()) {
        const item = items.nth(i);
        await expect(item.getByRole("link", { name: c.company })).toHaveAttribute("href", `/cases/${c.id}/`);
        await expect(item).toContainText(c.title);
        await expect(item.locator("img")).toHaveCount(c.logo ? 1 : 0);
        if (c.logo) await expect(item.locator("img")).toHaveAttribute("alt", "");
      }
    });

    for (const route of ["/cases/", ...CASE_ROUTES.map((r) => r.route)]) {
      test(`${route}: パンくず（nav）と BreadcrumbList、canonical は末尾スラッシュ付き`, async ({ page }) => {
        await open(page, route);
        await expect(page.getByRole("navigation", { name: /パンくず/ })).toBeVisible();
        const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
        expect(new URL(canonical!).pathname).toBe(route);
        const crumbs = (await jsonLds(page)).find((d) => d["@type"] === "BreadcrumbList") as { itemListElement: { name: string }[] } | undefined;
        expect(crumbs, "BreadcrumbList").toBeDefined();
        expect(crumbs!.itemListElement.map((x) => x.name)).toContain(CASES_PAGE.h1);
      });
    }

    for (const { study, route } of CASE_ROUTES) {
      test(`${route}: h1 は導入事例の見出し。3 つの章（day）は h2 を 1 つ持ち、コメントは h3 の下の <blockquote>。構造化データは Article（Review なし）`, async ({ page }) => {
        await open(page, route);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(study.title);
        const found = await page.locator("main section[data-chapter]").evaluateAll((els) =>
          els.map((el) => ({ id: el.id, tone: el.getAttribute("data-tone"), h2: el.querySelectorAll("h2").length })),
        );
        expect(found.map(({ id, tone }) => ({ id, tone }))).toEqual(CASE_CHAPTERS);
        for (const chapter of found) expect(chapter.h2, chapter.id).toBe(1);
        await expect(page.locator("[data-case-comment] h3")).toHaveText(COMMENT_HEADING);
        await expect(page.locator("[data-case-comment] blockquote")).toContainText(study.comment);
        const data = await jsonLds(page);
        expect(data.some((d) => d["@type"] === "Article")).toBe(true);
        expect(JSON.stringify(data)).not.toMatch(/"Review"|AggregateRating/);
      });

      test(`${route}: ロゴ（${study.logo ? "あり" : "なし"}）と社名の文字。会社のサイトは${study.url ? "新しいタブの外部リンク（rel noopener・読み上げの告知）" : "無い"}`, async ({ page }) => {
        await open(page, route);
        const intro = page.locator("[data-case-intro]");
        await expect(intro.locator("img")).toHaveCount(study.logo ? 1 : 0);
        await expect(intro.locator("[data-case-company]")).toContainText(study.company);
        const site = intro.locator("a[data-case-site]");
        if (!study.url) {
          await expect(site).toHaveCount(0);
          return;
        }
        await expect(site).toHaveAttribute("href", study.url);
        await expect(site).toHaveAttribute("target", "_blank");
        await expect(site).toHaveAttribute("rel", /noopener/);
        await expect(site).toHaveAccessibleName(/新しいタブ/);
      });
    }

    for (const route of ["/cases/", ...CASE_ROUTES.map((r) => r.route)]) {
      test(`${route}: 本文は 16px 以上（注記は 14px 以上で印は小さな注記だけ）。導入文は 1 行 45 字以下。章の ToneBlend の帯に文字が入らない。罫線の一覧の番号は aria-hidden`, async ({ page }) => {
        await open(page, route);
        expect((await noteMarks(page)).tooLarge, "16px 以上の文に注記の印").toEqual([]);
        expect(await smallText(page)).toEqual([]);
        expect((await leadChars(page)).filter((l) => l.chars > 45)).toEqual([]);
        if (route === "/cases/") {
          // 一覧は章を持たない（冒頭の後に罫線の一覧だけ）
          expect(await page.locator("main section[data-chapter]").count()).toBe(0);
          expectIndexLists(await measureIndexLists(page));
        } else {
          expectBlends(await measureBlends(page));
          expect(await measureIndexLists(page)).toEqual([]);
        }
      });
    }

    test("/cases/（スマホ）: 一覧は横スライドで、region・aria-label・tabindex=\"0\" を持ち、3 件とも DOM にある。詳細もページは横にはみ出さない", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "スマホの並べ方は Mobile の project で確かめる");
      await open(page, "/cases/");
      const swipe = page.locator("main [data-swipe]");
      await swipe.scrollIntoViewIfNeeded();
      await expect(swipe).toHaveAttribute("data-swipe-enhanced", "");
      const region = swipe.locator('[aria-roledescription="carousel"]');
      await expect(region).toHaveAttribute("role", "region");
      await expect(region).toHaveAttribute("aria-label", CASES_PAGE.h1);
      await expect(region).toHaveAttribute("tabindex", "0");
      await expect(swipe.locator("[data-swipe-track] :is(ol, ul) > li")).toHaveCount(publishedCases().length);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      for (const { route } of CASE_ROUTES) {
        await open(page, route);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), route).toBeLessThanOrEqual(0);
      }
    });

    test("スマホ: 見出し（h1〜h3）は右へはみ出さない（切り取りで隠れていても拾う。1.4.10。実績の一覧・詳細 3 本と、章の見出しの部品を共有する /services/・/pricing/）", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "スマホの幅は Mobile の project で確かめる");
      for (const route of ["/cases/", ...CASE_ROUTES.map((r) => r.route), "/services/", "/pricing/"]) {
        await open(page, route);
        expect(await measureHeadingOverflow(page), route).toEqual([]);
      }
    });
  });

  test.describe("異常系", () => {
    test("入力: 掲載の許可の無い件の詳細のページは作らない（いまは 3 件とも許可済みなので、存在しない id は 404）", async ({ page }) => {
      const response = await page.goto("/cases/__no-such-case__/");
      expect(response?.status()).toBe(404);
    });
  });
});
