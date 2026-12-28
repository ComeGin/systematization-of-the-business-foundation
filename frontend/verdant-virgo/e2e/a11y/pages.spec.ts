// 全ルートを axe で検査する（計画書の V1・検証 2）。
// 初回訪問の状態（Cookie バナーの表示中）のまま測る。クリック・送信はしない。
// 結果は期待の前に .a11y/pages/ へ書き、globalTeardown（merge.ts）が summary.json にまとめる。
import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { audit, brief, open } from "./axe";
import { AXE_TAGS, NOT_FOUND_ROUTE, TOOLS_ROUTE, articleRoute, distRoutes, fileArticleRoute, footerLinksTools, hasFileBox, sitemapPaths, tallOpeningArticleRoutes } from "./routes";
import { CASES_PAGE, COMMENT_HEADING, caseCompanyLine, caseSiteLinkName, publishedCases } from "../../src/modules/site-content/cases";
import { ATELIER } from "../../src/modules/site-content/atelier";
import { DEVELOPMENT_FULL_PRICE, MAINTENANCE_PRICE, PRICING, PRICING_PAGE, PRICING_ROWS } from "../../src/modules/site-content/pricing";
import { SERVICE_DETAILS, SERVICE_ORDER, SERVICES_INDEX } from "../../src/modules/site-content/services";
import { TOP } from "../../src/modules/site-content/top";
import { about } from "../../src/modules/site-content/about";
import { contact } from "../../src/modules/site-content/contact";
import { blogIndex } from "../../src/modules/site-content/blog";
import { BLOG_CATEGORIES } from "../../src/modules/blog/lib/categories";
import { notFound } from "../../src/modules/site-content/system";
import { accessibilityPage } from "../../src/modules/site-content/accessibility";
import AxeBuilder from "@axe-core/playwright";
import { contrast } from "../support/contrast";
import { TONES, isTone } from "../../src/modules/story/lib/tones";
import { orbitState, scrollToOrbit } from "../support/loop-orbit";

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

    // 2026-12-28: /tools/ は配布ファイル（zip・PDF）のある公開記事があるときだけ作る。リンクだけが残る（404 へ送る）・ページだけができる（たどれない）を防ぐ
    test("/tools/ のページ・配布ファイルのある記事・全ページのフッターのリンク・sitemap は、そろって有るか、そろって無い", () => {
      const exists = routes.includes(TOOLS_ROUTE);
      expect(routes.some(hasFileBox), "配布ファイルのある記事").toBe(exists);
      expect(sitemapPaths().includes(TOOLS_ROUTE), "sitemap").toBe(exists);
      expect(
        routes.filter((route) => footerLinksTools(route) !== exists),
        `フッターの /tools/ へのリンクが、ページの有無（${exists ? "有る" : "無い"}）と合わないページ`,
      ).toEqual([]);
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

/**
 * main の見えている本文（p・li・dd）のうち、16px 未満のもの（注記の中は 14px 未満のもの）。
 * formMin を渡すと、フォームの中はその大きさ未満のものを拾う（フォームの部品は shadcn の 14px の組み。2026-12-20 の Task 13 の修正 1）
 */
const smallText = (page: LayoutPage, { formMin }: { formMin?: number } = {}) =>
  page.evaluate((formMin) =>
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
        form: !!el.closest("form"),
      }))
      .filter((t) => t.size < (formMin !== null && t.form ? formMin : t.note ? 14 : 16)),
  formMin ?? null);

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

/** 罫線の一覧（[data-index-list]）の要素名と、li ごとの番号・aria-hidden（番号は OL だけ。UL は null） */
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
      // 2026-12-20（最終レビュー。台帳 285・373）: 2 桁の番号は順序のある一覧（OL）だけ。順序の無い一覧（UL）は番号を描かない
      if (list.tag === "UL") {
        expect(item.no, "順序の無い一覧に番号の飾りがある").toBeNull();
        return;
      }
      expect(item.no).toBe(String(i + 1).padStart(2, "0"));
      expect(item.hidden).toBe("true");
    });
  }
}

/**
 * 平らなカード（上の罫線と地の色の差だけ。marketing-ui/lib/flat-card.ts）の枠・影・角丸・地の色と、中の白い箱（価格・金額の枠）の枠線・地の色。
 * 2026-12-20（ユーザーの修正 U3）: サービスのカード（[data-service-card]・価格の箱は [data-tilt-lift]）に加えて、料金のカード（[data-pricing-card]・金額の箱は
 * [data-pricing-box]）も同じ測り方で見る。関連記事のカード（[data-blog-card="service"]）は白い箱を持たない（箱は null）
 * 2026-12-20（ユーザーの修正 U5。U3 のレビュー I-1）: カードの面が置かれた章の地と同じ色になり、輪郭が消えていた（morning の章）。
 * 計算済みの色で、カードの地（bg）と、その下の地（ground。祖先をたどって最初の透明でない背景）・章の段階（tone。最も近い [data-tone]）も測る
 */
const measureFlatCards = (page: LayoutPage, scope: string, card: string, box: string | null) =>
  page.locator(`${scope} ${card}`).evaluateAll(
    (els, box) =>
      els.map((el) => {
        const s = getComputedStyle(el);
        const boxEl = box ? el.querySelector(box) : null;
        const price = boxEl ? getComputedStyle(boxEl) : null;
        return {
          top: s.borderTopStyle !== "none" && parseFloat(s.borderTopWidth) > 0,
          others: [s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth].map(parseFloat).some((w) => w > 0),
          ring: s.boxShadow,
          radius: s.borderTopLeftRadius,
          bg: s.backgroundColor,
          hasBox: !!boxEl,
          priceBorder: price ? parseFloat(price.borderTopWidth) + parseFloat(price.borderLeftWidth) : 0,
          priceBg: price?.backgroundColor ?? "",
          ground: (() => {
            for (let p = el.parentElement; p; p = p.parentElement) {
              const bg = getComputedStyle(p).backgroundColor;
              if (bg !== "transparent" && !/^rgba\(.*,\s*0\)$/.test(bg)) return bg;
            }
            return getComputedStyle(document.documentElement).backgroundColor;
          })(),
          tone: el.closest("[data-tone]")?.getAttribute("data-tone") ?? null,
        };
      }),
    box,
  );

/** サービスのカード（[data-service-card]）の枠・影・角丸・地の色と、価格の枠（[data-tilt-lift]）の枠線・地の色 */
const measureServiceCards = (page: LayoutPage, scope: string) => measureFlatCards(page, scope, "[data-service-card]", "[data-tilt-lift]");

function expectFlatCard(c: Awaited<ReturnType<typeof measureFlatCards>>[number], { box = true }: { box?: boolean } = {}) {
  expect(c.top, "上の罫線").toBe(true);
  expect(c.others, "上以外の枠").toBe(false);
  // ring-0 は「広がり 0 の影」として残るので、ぼかし・広がりが 0 でない影が無いことを見る
  const visibleShadows = c.ring === "none" ? [] : c.ring.split(/,(?![^(]*\))/).filter((one) => /\s(?!0px)[\d.]+px/.test(one.replace(/rgba?\([^)]*\)/g, "")));
  expect(visibleShadows, "ring・影").toEqual([]);
  expect(c.radius).toBe("0px");
  // カードの面は、置かれた章の地と同じ色でない（neutral の 1 段以上の差。明るい章で 1.07）。面の色は章の段階ごとの正本（story の lib/tones.ts の card）と同じ。
  // しきい値 1.05 は「同じ色でない」の確かめで、3:1 ではない。カードの外枠は 1.4.11 の対象外とした（操作部品ではなく、中身の見出し・金額・リンクで内容が分かる。
  // 04-accessibility-spec.md §3.1 の「平らなカードの面と 1.4.11」。2026-12-20 13:56 にユーザーが承認）
  expect(c.bg, "カードの面は置かれた地と違う色").not.toBe(c.ground);
  expect(contrast(c.bg, c.ground), `カードの面 ${c.bg} と地 ${c.ground} の差`).toBeGreaterThanOrEqual(1.05);
  if (c.tone && isTone(c.tone)) expect(c.bg, `${c.tone} の章のカードの面`).toBe(hexToRgb(TONES[c.tone].card));
  if (box) {
    expect(c.hasBox, "白い箱がある").toBe(true);
    expect(c.priceBorder, "価格の枠の線").toBe(0);
    expect(c.priceBg, "価格の枠はカードの地と違う色").not.toBe(c.bg);
  }
}

/** "#RRGGBB" → getComputedStyle の形（"rgb(r, g, b)"） */
function hexToRgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

function expectFlatServiceCards(cards: Awaited<ReturnType<typeof measureServiceCards>>) {
  expect(cards).toHaveLength(4);
  for (const c of cards) expectFlatCard(c);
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
      // 2026-12-19 の数は 15（章の数の行 8・税別 2・出典・約束の見出し・回収計画・無料 DL の注記・相談の注記）。章を足すときはここも見直す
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

    // 2026-12-20（ユーザーの修正 U1）: 06 の「暴走させないための、設計上の約束」の Card は外した（前は Task 13B の設計書が決めた白い箱として数えていた）。
    // 白い箱は、サービスのカード 4 枚と無料 DL の 1 つ（とフォームの類）だけ。06 の中に Card・約束の見出しは無い
    test("白い箱（明るい data-tone-surface）は、サービスのカード 4 枚と無料 DL の 1 つ（とフォームの類）だけ。06 に約束の Card は無い", async ({ page }) => {
      await open(page, "/");
      const boxes = await page.locator('main [data-tone-surface="day"], main [data-tone-surface="morning"]').evaluateAll((els) =>
        els.map((el) =>
          el.closest("[data-service-card]")
            ? "service"
            : el.closest("#source-dl") || el.querySelector("#source-dl")
              ? "source-dl"
              : el.closest("form")
                ? "form"
                : (el.textContent ?? "").trim().slice(0, 20),
        ),
      );
      expect(boxes.filter((b) => b === "service")).toHaveLength(4);
      expect(boxes.filter((b) => b === "source-dl")).toHaveLength(1);
      expect(boxes.filter((b) => !["service", "source-dl", "form"].includes(b))).toEqual([]);
      await expect(page.locator("#loop [data-slot=\"card\"]")).toHaveCount(0);
      await expect(page.locator("#top-loop-guardrails")).toHaveCount(0);
      await expect(page.locator("#loop")).not.toContainText("暴走させないための");
    });

    test("約束の章に特大の数字の 2 つの見出し（TOP-38・39）が出て、285万円は pricing.ts の定数から作った値と同じ", async ({ page }) => {
      await open(page, "/");
      const promises = page.locator("#promises");
      await expect(promises.locator("[data-key-figure]")).toHaveCount(2);
      await expect(promises.locator("[data-key-figure]").nth(0)).toContainText("IT 人材 1人の年収（平均）");
      await expect(promises.locator("[data-key-figure]").nth(1)).toContainText("ComeGin に 1年任せた場合の試算（税別）");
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

    // 2026-12-20（Task 13B）: 06 の輪（TrimPath の周りに IndexList）を「輪の上を光が回る」（LoopOrbit）に作り替えた。検査は末尾の「CHAPTER 06」の節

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
      test(`幅 ${width}px: 困りごと・約束・体験の一覧は横スライドで、group・aria-label・tabindex="0" を持ち、全件が DOM にあり、ページは横にはみ出さない`, async ({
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
          expect(swipe.role).toBe("group");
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

    // 2026-12-21（16b の修正 5。見直しの Minor 5）: 修正 2・3 の振る舞いを e2e で守る（それまでは台帳の外の診断だけで確かめていた）
    test("横スライドの生きた領域は位置の表示だけ（polite・atomic）で、並びは off。最後で「次へ」に Enter を押すと aria-disabled になり、フォーカスが残り、位置は変わらない", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "スマホの並べ方は Mobile の project で確かめる");
      await open(page, "/");
      const swipe = page.locator("#problems [data-swipe]");
      await swipe.scrollIntoViewIfNeeded();
      const region = swipe.locator('[aria-roledescription="carousel"]');
      const pos = swipe.locator("[data-carousel-pos]");
      await expect(pos).toHaveText(/^1\s*\/\s*3$/);
      // 読ませるのは位置「n / 全件」だけ。並び（スライドの列）は読ませない（二重に読ませない）
      await expect(pos).toHaveAttribute("aria-live", "polite");
      await expect(pos).toHaveAttribute("aria-atomic", "true");
      const live = await region.evaluate((el) =>
        [...el.querySelectorAll("[aria-live]")].map((n) => ({ pos: n.hasAttribute("data-carousel-pos"), live: n.getAttribute("aria-live") })),
      );
      expect(live.filter((n) => n.live !== "off" && !n.pos)).toEqual([]);
      expect(live.some((n) => !n.pos && n.live === "off")).toBe(true);
      // 「次へ」で最後まで送る。最後に着いても「次へ」にフォーカスが残り（disabled にしない）、もう一度押しても位置は変わらない
      const next = swipe.getByRole("button", { name: "次へ", exact: true });
      await next.focus();
      await page.keyboard.press("Enter");
      await expect(pos).toHaveText(/^2\s*\/\s*3$/);
      await page.keyboard.press("Enter");
      await expect(pos).toHaveText(/^3\s*\/\s*3$/);
      await expect(next).toHaveAttribute("aria-disabled", "true");
      await expect(next).toBeFocused();
      // disabled 属性は付けない（付けるとフォーカスが落ちる）。Playwright の toBeEnabled は aria-disabled も「使えない」とみなすので、属性で見る
      await expect(next).not.toHaveAttribute("disabled", /.*/);
      await page.keyboard.press("Enter");
      await expect(pos).toHaveText(/^3\s*\/\s*3$/);
      await expect(next).toBeFocused();
      // 最初の側は、もう端ではない。「前へ」は aria-disabled を持たない
      await expect(swipe.getByRole("button", { name: "前へ", exact: true })).not.toHaveAttribute("aria-disabled", /.*/);
    });

    test("Desktop では横スライドにしない（Carousel を描かず、静的な帯は role・tabindex を持たない。体験の約束は罫線の一覧 1 つ）", async ({ page }, testInfo) => {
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
        await expect(swipe.locator('[aria-roledescription="carousel"]')).toHaveAttribute("role", "group");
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

    // 2026-12-20（ユーザーの修正 U1 の 5）: 章 03 のモーダルを開くと本文が見えなかった。原因は、Dialog が Portal で body の直下に出るため、
    // 章の面の外なのに <html data-header-tone="deep"> の --tone-text（白）を受け継ぎ、白い popover の地に白い文字になっていたこと（story.css で Dialog の中の変数を戻した）。
    test("章 03 のモーダル（ヘッダーの段階が deep のとき）: 本文が見えていて、本文・見出しの文字と地のコントラスト比が 4.5 以上（5 つのパネルすべて）", async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "スマホの並べ方は Mobile の project で確かめる");
      await page.setViewportSize({ width: 390, height: 844 });
      await open(page, "/");
      const gallery = page.locator("#philosophy [data-gallery]");
      await gallery.scrollIntoViewIfNeeded();
      await expect(gallery).toHaveAttribute("data-gallery-enhanced", "");
      const buttons = gallery.locator('button[aria-haspopup="dialog"]');
      const count = await buttons.count();
      expect(count).toBe(5);
      for (let i = 0; i < count; i += 1) {
        const panel = buttons.nth(i);
        const title = (await panel.textContent())!.trim();
        await panel.scrollIntoViewIfNeeded();
        await panel.click();
        const dialog = page.getByRole("dialog", { name: title });
        await expect(dialog).toBeVisible();
        // 開いているときの <html> の段階（章 03 は deep。白い文字の段階）。ここが deep でなければ、この検査は原因の場面を再現していない
        expect(await page.evaluate(() => document.documentElement.dataset.headerTone), `${title}: html の段階`).toBe("deep");
        const measured = await dialog.evaluate((el) => {
          const bg = getComputedStyle(el).backgroundColor;
          const texts = [...el.querySelectorAll<HTMLElement>("h2, p")]
            .filter((t) => t.textContent!.trim() && t.getClientRects().length > 0)
            .map((t) => ({ tag: t.tagName, text: t.textContent!.trim().slice(0, 20), color: getComputedStyle(t).color }));
          return { bg, texts };
        });
        expect(measured.texts.length, `${title}: 見出しと本文`).toBeGreaterThanOrEqual(2);
        expect(measured.texts.some((t) => t.tag === "P"), `${title}: 本文`).toBe(true);
        for (const t of measured.texts) {
          expect(contrast(t.color, measured.bg), `${title}: ${t.tag}「${t.text}」 ${t.color} / ${measured.bg}`).toBeGreaterThanOrEqual(4.5);
        }
        // 本文が画面の中にあり、高さを持つ（モーダルの外へ追い出されていない）
        const box = await dialog.locator("p").first().boundingBox();
        expect(box && box.width > 100 && box.height > 10, `${title}: 本文の枠`).toBe(true);
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
      }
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

    // 2026-12-20（ユーザーの修正 U3）: 料金のカードをサービスのカード（トップの 08）と同じ平らな面に。サービス詳細の関連記事も同じ見た目（画像の枠〈準備中〉は残す）
    test("/pricing/: 料金のカード 5 枚は、サービスのカードと同じ平らな面（上の罫線・角を丸めない・影なし）で、金額は白い箱（<dl>）に入る。Desktop は上 3 枚・下 2 枚", async ({ page }) => {
      await open(page, "/pricing/");
      const cards = await measureFlatCards(page, "#pricing-cards", "[data-pricing-card]", "[data-pricing-box]");
      expect(cards).toHaveLength(PRICING_ROWS.length);
      for (const c of cards) expectFlatCard(c);
      // 同じ段階（day）の章に置いたサービスのカード（トップの 08）と同じ地の色（面の class は 1 つの定数 marketing-ui/lib/flat-card.ts）。
      // 2026-12-20（U5）: 比べる相手を /services/（morning の章）からトップの 08（day の章）に替えた。面の色は章の段階で決まる（morning では一段暗い）
      await open(page, "/");
      const service = await measureServiceCards(page, "#services");
      expect(service[0]!.tone).toBe("day");
      await open(page, "/pricing/");
      for (const c of cards) {
        expect(c.tone).toBe("day");
        expect(c.bg, "同じ段階の章のサービスのカードと同じ地の色").toBe(service[0]!.bg);
      }
      // 金額の箱は <dl>（金額と期間）。金額の見出しは読み上げ用
      const boxes = await page.locator("#pricing-cards [data-pricing-box]").evaluateAll((els) =>
        els.map((el) => ({ dl: el.querySelectorAll(":scope > dl").length, dt: [...el.querySelectorAll("dl > div > dt")].map((dt) => (dt.textContent ?? "").trim()) })),
      );
      for (const box of boxes) {
        expect(box.dl).toBe(1);
        expect(box.dt).toEqual(["金額", "期間"]);
      }
      // 並び: 上の 3 枚は同じ行、下の 2 枚は次の行（6 列の格子で 2 列ずつ・3 列ずつ）
      const rects = await page.locator("#pricing-cards [data-pricing-card]").evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return { top: Math.round(r.top + window.scrollY), width: Math.round(r.width) };
        }),
      );
      expect(new Set(rects.slice(0, 3).map((r) => r.top)).size, "上の 3 枚は同じ行").toBe(1);
      expect(new Set(rects.slice(3).map((r) => r.top)).size, "下の 2 枚は同じ行").toBe(1);
      expect(rects[3]!.top, "下の行は上の行より下").toBeGreaterThan(rects[0]!.top);
      expect(rects[3]!.width, "下の 2 枚は上の 3 枚より幅が広い").toBeGreaterThan(rects[0]!.width);
    });

    test("/services/<slug>/: プランのカードは料金のカードと同じ平らな面。関連する記事の 3 枚はサービスのカードと同じ見た目で、画像の枠（準備中）が 3 つ残る。ブログの一覧のカードは変わらない", async ({ page }) => {
      for (const slug of SERVICE_ORDER) {
        await open(page, `/services/${slug}/`);
        const plans = await measureFlatCards(page, "#detail-plans", "[data-pricing-card]", "[data-pricing-box]");
        expect(plans, `${slug} プラン`).toHaveLength(SERVICE_DETAILS[slug].plans.cards.length);
        for (const c of plans) expectFlatCard(c);
        const related = await measureFlatCards(page, "#detail-related", '[data-blog-card="service"]', null);
        expect(related, `${slug} 関連する記事`).toHaveLength(SERVICE_DETAILS[slug].related.cardCategories.length);
        for (const c of related) expectFlatCard(c, { box: false });
        const placeholders = await page.locator("#detail-related [data-blog-card='service']").evaluateAll((els) =>
          els.map((el) => ({
            text: (el.querySelector(".aspect-video")?.textContent ?? "").trim(),
            ratio: (() => {
              const r = el.querySelector(".aspect-video")!.getBoundingClientRect();
              return Math.round((r.width / r.height) * 100) / 100;
            })(),
            heading: el.querySelectorAll("h3 > a[href]").length,
          })),
        );
        expect(placeholders.map((p) => p.text), `${slug} 画像の枠`).toEqual(Array(3).fill("画像（準備中）"));
        for (const p of placeholders) {
          expect(p.ratio).toBeCloseTo(16 / 9, 1);
          expect(p.heading, "見出しは記事へのリンク").toBe(1);
        }
        // 要確認のバッジは外した（見出しの下に Badge が無い）
        await expect(page.locator("#detail-fit")).not.toContainText("要確認");
      }
      // ブログの一覧のカード（variant の既定）は、角を丸め、画像が上の端まで（変えない）
      await open(page, "/blog/");
      const blog = await page.locator("main article[data-slot='card']").first().evaluate((el) => ({
        radius: getComputedStyle(el).borderTopLeftRadius,
        service: el.hasAttribute("data-blog-card"),
      }));
      expect(blog.service).toBe(false);
      expect(blog.radius).not.toBe("0px");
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
      // 2026-12-20（ユーザーの修正 U3）: 章に島が 1 つ増えた（料金のカードの横スライド。SwipeCarousel）。特大の数字（KeyFigure）の中には島が無いこと、
      // 章の島は横スライドの 1 つだけで CounterValue ではないことを見る
      await expect(page.locator("#pricing-cards [data-key-figure] astro-island")).toHaveCount(0);
      const islands = await page.locator("#pricing-cards astro-island").evaluateAll((els) => els.map((el) => el.getAttribute("component-url") ?? ""));
      expect(islands).toHaveLength(1);
      expect(islands[0]).toMatch(/SwipeCarousel/);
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
      { chapter: "detail-related", count: SERVICE_DETAILS[slug].related.cardCategories.length, cards: true },
    ],
  })),
  {
    route: "/pricing/",
    swipes: [
      // 2026-12-20（ユーザーの修正 U3）: 料金のカード 5 枚も /services/ と同じ横スライド
      { chapter: "pricing-cards", count: PRICING_ROWS.length, cards: true },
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
      test(`${route}: 一覧と表は横スライドで、group・aria-label・tabindex="0" を持ち、全件が DOM にあり（表は 1 行 1 枚のカード）、ページは横にはみ出さない`, async ({ page }) => {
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
          expect(swipe.role, swipe.chapter).toBe("group");
          expect(swipe.label.length, swipe.chapter).toBeGreaterThan(0);
          expect(swipe.tabindex, swipe.chapter).toBe("0");
        }
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow).toBeLessThanOrEqual(0);
      });
    }

    // 2026-12-20（ユーザーの修正 U3）: 料金のカード 5 枚は /services/ のカードと同じ横スライド。1 枚はサービスのカードと同じ平らな面で、Carousel の中に Reveal の根は無い
    test("/pricing/: 料金のカード 5 枚は横スライド（矢印キーで送れる）。1 枚は平らな面のカードで、下の 64px の空きを残す（CLS 0）", async ({ page }) => {
      await open(page, "/pricing/");
      const swipe = page.locator("#pricing-cards [data-swipe]").first();
      await swipe.scrollIntoViewIfNeeded();
      await expect(swipe).toHaveAttribute("data-swipe-enhanced", "");
      const total = PRICING_ROWS.length;
      const region = swipe.locator('[aria-roledescription="carousel"]');
      const pos = swipe.locator("[data-carousel-pos]");
      await expect(pos).toHaveText(new RegExp(`^1\\s*/\\s*${total}$`));
      await region.focus();
      await page.keyboard.press("ArrowRight");
      await expect(pos).toHaveText(new RegExp(`^2\\s*/\\s*${total}$`));
      await page.keyboard.press("ArrowLeft");
      await expect(pos).toHaveText(new RegExp(`^1\\s*/\\s*${total}$`));
      // 帯の中の 1 枚は平らな面。Reveal の根（li）は隠れた静的な帯に残り、Carousel の中には無い
      const cards = await measureFlatCards(page, "#pricing-cards", '[aria-roledescription="slide"] [data-pricing-card]', "[data-pricing-box]");
      expect(cards).toHaveLength(total);
      for (const c of cards) expectFlatCard(c);
      await expect(swipe.locator('[aria-roledescription="slide"] [data-reveal]')).toHaveCount(0);
      // 金額・期間は Carousel の中でも読める（HTML を 2 回出さないので、静的な帯の側は隠れる）
      for (const row of PRICING_ROWS) await expect(swipe.locator('[aria-roledescription="slide"]', { hasText: row.price }).first()).toHaveCount(1);
    });

    test("/services/<slug>/: 関連する記事の 3 枚は横スライドの中でもサービスのカードと同じ平らな面で、画像の枠（準備中）がある", async ({ page }) => {
      await open(page, `/services/${SERVICE_ORDER[0]}/`);
      const swipe = page.locator("#detail-related [data-swipe]");
      await swipe.scrollIntoViewIfNeeded();
      await expect(swipe).toHaveAttribute("data-swipe-enhanced", "");
      const cards = await measureFlatCards(page, "#detail-related", '[aria-roledescription="slide"] [data-blog-card="service"]', null);
      expect(cards).toHaveLength(3);
      for (const c of cards) expectFlatCard(c, { box: false });
      await expect(swipe.locator('[aria-roledescription="slide"] [data-blog-card="service"] .aspect-video', { hasText: "画像（準備中）" })).toHaveCount(3);
    });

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
    test("/cases/: h1 と導入文（CAS-03・04）、掲載の許可のある 3 件が詳細へのリンク。ロゴのある件だけ <img>（飾り）、エグニティーは社名の文字だけ。各社の外部リンク（会社のサイト・Amazon の販売ページ・Instagram）は行き先が名前で分かり、見出しのリンクと入れ子にならない", async ({ page }) => {
      await open(page, "/cases/");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(CASES_PAGE.h1);
      await expect(page.locator("main")).toContainText(CASES_PAGE.lead);
      const items = page.locator("main [data-index-list] > li");
      await expect(items).toHaveCount(publishedCases().length);
      for (const [i, c] of publishedCases().entries()) {
        const item = items.nth(i);
        // 見出しのリンク（詳細へ）。外部リンクの名前にも社名が入るので、見出しの中のリンクを取る
        await expect(item.locator("h2 > a")).toHaveText(c.company);
        await expect(item.locator("h2 > a")).toHaveAttribute("href", `/cases/${c.id}/`);
        await expect(item).toContainText(c.title);
        // 外部リンク（2026-12-20）: 新しいタブ・rel noopener・名前で行き先が分かる。見出しの中ではなく本文の下の兄弟で、入れ子のリンクが無い
        const external = item.locator("[data-index-external] a");
        await expect(external).toHaveCount(1);
        await expect(external).toHaveAttribute("href", c.site!.url);
        await expect(external).toHaveAttribute("target", "_blank");
        await expect(external).toHaveAttribute("rel", /noopener/);
        // 名前は詳細と同じ（行き先。社名は行の見出しにある）
        await expect(external).toHaveAccessibleName(new RegExp(`^${caseSiteLinkName(c)}.*新しいタブ`));
        await expect(external).toContainText(caseSiteLinkName(c)!);
        expect(await item.locator("a a").count(), "リンクの入れ子").toBe(0);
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

      test(`${route}: ロゴ（${study.logo ? "あり" : "なし"}）と社名の文字。外部リンクは${study.site ? `新しいタブ（rel noopener・読み上げの告知）で、名前は「${caseSiteLinkName(study)}」` : "無い"}`, async ({ page }) => {
        await open(page, route);
        const intro = page.locator("[data-case-intro]");
        await expect(intro.locator("img")).toHaveCount(study.logo ? 1 : 0);
        await expect(intro.locator("[data-case-company]")).toContainText(study.company);
        const site = intro.locator("a[data-case-site]");
        if (!study.site) {
          await expect(site).toHaveCount(0);
          return;
        }
        await expect(site).toHaveAttribute("href", study.site.url);
        await expect(site).toHaveAttribute("target", "_blank");
        await expect(site).toHaveAttribute("rel", /noopener/);
        await expect(site).toHaveAccessibleName(/新しいタブ/);
        // リンクの名前で行き先が分かる（公式サイトは社名だけ。販売ページ・Instagram は社名の後ろに「（行き先）」）
        // 社名と業種の文はリンクにしない普通の文。外部リンクはその後ろの別の要素で、名前は行き先（一覧と同じ）
        await expect(intro.locator("[data-case-company]")).toHaveText(caseCompanyLine(study));
        expect(await intro.locator("[data-case-company] a").count(), "社名の文の中にリンクが無い").toBe(0);
        await expect(site).toHaveAccessibleName(new RegExp(`^${caseSiteLinkName(study)}.*新しいタブ`));
        await expect(site).toContainText(caseSiteLinkName(study)!);
        expect(await site.evaluate((el) => !el.closest("[data-case-company]"))).toBe(true);
        expect(await intro.locator("[data-case-company]").evaluate((el) => el.nextElementSibling?.querySelector("a[data-case-site]") !== null)).toBe(true);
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

    test("/cases/（スマホ）: 一覧は横スライドで、group・aria-label・tabindex=\"0\" を持ち、3 件とも DOM にある。詳細もページは横にはみ出さない", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "スマホの並べ方は Mobile の project で確かめる");
      await open(page, "/cases/");
      const swipe = page.locator("main [data-swipe]");
      await swipe.scrollIntoViewIfNeeded();
      await expect(swipe).toHaveAttribute("data-swipe-enhanced", "");
      const region = swipe.locator('[aria-roledescription="carousel"]');
      await expect(region).toHaveAttribute("role", "group");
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

// レイアウト（会社概要・無料相談・ブログ）。2026-12-20 の Task 13（設計書 docs/superpowers/specs/2026-12-18-editorial-layout-design.md の 4.5〜4.8 節、
// 文言の一覧 §5〜7 の ABT・CNT・BLG）。会社概要は冒頭の後を 5 つの章にし、無料相談・完了・ブログ一覧・記事は章に分けない。
// トップの「レイアウト」と同じ決まり（文字の大きさ・行長・章の境目・罫線の一覧の番号）に加え、年表・資格・会社情報の表・構造化データ、
// 低い帯の最初の画面（h1 と最初の入力欄・記事の要点の枠）、ブログ一覧の組み（大きな 1 本目と罫線の一覧）を確かめる
const ABOUT_CHAPTERS = [
  { id: "about-values", tone: "morning" },
  { id: "about-career", tone: "day" },
  { id: "about-self", tone: "day" },
  { id: "about-company", tone: "day" },
  { id: "about-members", tone: "day" },
];
/** 記事の 1 本（routes.ts の articleRoute。カテゴリ・ページ送りの一覧と、開発の Strapi に残った e2e- の記事は除く） */
const ARTICLE_ROUTE = articleRoute();
/** 冒頭が高くなりやすい記事（題名が最も長い・バッジ付きで最も長い・要点が最も長い。最大 3 本）。最初の画面の検査は最悪の場合で測る（routes.ts。2026-12-21） */
const TALL_ARTICLE_ROUTES = tallOpeningArticleRoutes();
const T13_ROUTES = ["/about/", "/contact/", "/contact/thanks/", "/blog/", ...(ARTICLE_ROUTE ? [ARTICLE_ROUTE] : [])];

test.describe("レイアウト（会社概要・無料相談・ブログ）", () => {
  test.describe("正常系", () => {
    test("/about/: 章の並びと明るさ（ABT-02〜06）。章は h2 を 1 つだけ持ち、aria-labelledby がその h2 を指す。章の名前は承認済みの言葉", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "HTML の検査は 1 つの project で確かめる");
      await page.setViewportSize({ width: 1366, height: 768 });
      await open(page, "/about/");
      const found = await page.locator("main section[data-chapter]").evaluateAll((els) =>
        els.map((el) => {
          const h2s = el.querySelectorAll("h2");
          return {
            id: el.id,
            tone: el.getAttribute("data-tone"),
            h2: h2s.length,
            labelled: el.getAttribute("aria-labelledby") === h2s[0]?.id,
            label: el.querySelector(".ed-head__label")?.textContent?.trim() ?? "",
          };
        }),
      );
      expect(found.map(({ id, tone }) => ({ id, tone }))).toEqual(ABOUT_CHAPTERS);
      expect(found.map((c) => c.label)).toEqual(Object.values(about.chapters));
      for (const chapter of found) {
        expect(chapter.h2, chapter.id).toBe(1);
        expect(chapter.labelled, chapter.id).toBe(true);
      }
    });

    for (const route of T13_ROUTES) {
      test(`${route}: 本文は 16px 以上（注記とフォームの中は 14px 以上で、印は小さな注記だけ）。導入文は 1 行 45 字以下。ページは横にはみ出さない`, async ({ page }, testInfo) => {
        if (testInfo.project.name === "desktop") await page.setViewportSize({ width: 1366, height: 768 });
        await open(page, route);
        expect((await noteMarks(page)).tooLarge, "16px 以上の文に注記の印").toEqual([]);
        // フォームの中（補足・文字数など）は 14px 以上。フォームの部品の組み（shadcn の 14px）は変えない。設計書 4.8 節の「残すカード」
        expect(await smallText(page, { formMin: 14 })).toEqual([]);
        expect((await leadChars(page)).filter((l) => l.chars > 45)).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      });
    }

    test("/about/: ToneBlend の帯に文字が入らない。罫線の一覧（運営方針・資格）の番号は aria-hidden", async ({ page }, testInfo) => {
      // スマホでは運営方針の行が横スライドの 1 枚へ移る（静的な li は空になる）ので、Desktop で確かめる（サービス・料金と同じ）
      test.skip(testInfo.project.name !== "desktop", "Desktop の組み");
      await page.setViewportSize({ width: 1366, height: 768 });
      await open(page, "/about/");
      expectBlends(await measureBlends(page));
      expectIndexLists(await measureIndexLists(page));
    });

    test("/about/: 経歴は年を左の列に置く年表（ABT-07。ol の 5 行で、年が内容の前）。得意なことの 1 文（ABT-09）。資格は 4 つ（ABT-08）で AWS の 3 つは Credly へ、基本情報技術者試験は Google ドライブへのリンク", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "Desktop の組み");
      await page.setViewportSize({ width: 1366, height: 768 });
      await open(page, "/about/");
      const career = page.locator("#about-career");
      await expect(career.getByText(about.career.strength)).toBeVisible();
      const rows = await career.locator("ol[data-timeline] > li").evaluateAll((lis) =>
        lis.map((li) => {
          const period = li.querySelector<HTMLElement>(".ed-timeline__period")!;
          const body = li.querySelector<HTMLElement>(".ed-timeline__body")!;
          const a = period.getBoundingClientRect();
          const b = body.getBoundingClientRect();
          return { period: period.textContent!.trim(), body: body.textContent!.trim(), leftColumn: a.right <= b.left, sameRow: Math.abs(a.top - b.top) < 2 };
        }),
      );
      expect(rows.map(({ period, body }) => ({ period, body }))).toEqual(about.career.timeline.map(({ period, body }) => ({ period, body })));
      for (const row of rows) {
        expect(row.leftColumn, row.period).toBe(true);
        expect(row.sameRow, row.period).toBe(true);
      }
      // 2026-12-21: 年表と資格の一覧に小見出し（h3「略歴」「資格」）。資格の名前はその下の h4。年表のスワイプの領域の名前も「略歴」
      await expect(career.getByRole("heading", { level: 3, name: about.career.timelineHeading, exact: true })).toBeVisible();
      await expect(career.getByRole("heading", { level: 3, name: about.career.credentialsHeading, exact: true })).toBeVisible();
      await expect(career.locator("[data-index-list] li h4")).toHaveCount(about.career.credentials.length);
      await expect(career.locator("[data-index-list] li h3")).toHaveCount(0);
      const names = await career.locator("[data-index-list] li :is(h3, h4)").allTextContents();
      expect(names.map((n) => n.trim())).toEqual(about.career.credentials.map((c) => c.name));
      const links = await career.locator('[data-index-list] a[href^="https://www.credly.com/badges/"]').evaluateAll((els) => els.map((el) => el.getAttribute("href")));
      // AWS の 3 つは Credly（基本情報技術者試験の Google ドライブは下で別に確かめる）
      expect(links).toEqual(about.career.credentials.flatMap((c) => ("href" in c && c.href?.startsWith("https://www.credly.com/badges/") ? [c.href] : [])));
      expect(links).toHaveLength(3);
      // 基本情報技術者試験（2026-12-20）: Google ドライブの共有リンク。外部リンクの扱いは AWS の 3 件と同じ（リンクの名前は資格の名前）
      const fe = about.career.credentials.find((c) => c.name === "基本情報技術者試験");
      expect(fe?.href).toBe("https://drive.google.com/file/d/1gKTmZ-IMG4LwN3sOcRvc21dlPj8hoe4V/view?usp=sharing");
      await expect(career.locator("[data-index-list]").getByRole("link", { name: "基本情報技術者試験" })).toHaveAttribute("href", fe!.href!);
      await expect(career.locator("[data-index-list] a[href]")).toHaveCount(about.career.credentials.length);
    });

    test("/about/: 会社情報は shadcn/ui の Table（<table>。行の見出しは th[scope=row]）。行は about.ts の会社情報と同じ数", async ({ page }) => {
      await open(page, "/about/");
      const table = page.locator('#about-company table[data-slot="table"]');
      await expect(table).toHaveCount(1);
      await expect(table.locator('th[scope="row"]')).toHaveCount(about.company.rows.length);
      await expect(table).toBeVisible();
    });

    test("/about/: 構造化データの代表の Person に、画面に出している大学（alumniOf）と資格（hasCredential）がある（ABT-10）", async ({ page }) => {
      await open(page, "/about/");
      const graphs = await page.locator('script[type="application/ld+json"]').evaluateAll((els) => els.map((el) => JSON.parse(el.textContent ?? "{}")));
      const person = graphs.flatMap((g) => g["@graph"] ?? [g]).find((n) => n["@type"] === "Person");
      expect(person).toBeTruthy();
      expect(person.jobTitle).toBe("代表");
      expect(person.alumniOf?.name).toBe(about.career.alumniOf);
      expect(person.hasCredential.map((c: { name: string }) => c.name)).toEqual(about.career.credentials.map((c) => c.name));
      await expect(page.locator("#about-career").getByText(about.career.alumniOf, { exact: false })).toBeVisible();
    });

    test("/contact/: フォームは導入の直後（現場訪問の説明より前）。案内の 3 枚は shadcn/ui の Card。現場訪問は見出し・導入文・写真だけで、4 枚のカードと横スライドは無い（2026-12-20）", async ({ page }) => {
      await open(page, "/contact/");
      const order = await page.evaluate(() => {
        const form = document.querySelector("main form");
        const visit = document.querySelector("#contact-visit");
        return !!form && !!visit && !!(form.compareDocumentPosition(visit) & Node.DOCUMENT_POSITION_FOLLOWING);
      });
      expect(order).toBe(true);
      for (const id of ["contact-flow", "contact-chat", "contact-self"]) {
        await expect(page.locator(`section[aria-labelledby="${id}"]`)).toHaveAttribute("data-slot", "card");
      }
      // 現場訪問: 見出し（h2）と導入文と写真が残り、4 枚のカード（経営者の方へのヒアリング・現場の観察・業務時間の棚卸し・振り返り）と、それを包む Swipe は無い
      const visit = page.locator("[data-contact-visit]");
      await expect(visit.getByRole("heading", { level: 2, name: contact.inventory.heading })).toBeVisible();
      await expect(visit.locator("[data-lead]")).toHaveText(contact.inventory.lead);
      await expect(visit.locator("img")).not.toHaveCount(0);
      await expect(visit.locator("[data-swipe]")).toHaveCount(0);
      await expect(visit.locator('[data-slot="card"]')).toHaveCount(0);
      await expect(visit.locator("h3")).toHaveCount(0);
      for (const title of ["経営者の方へのヒアリング", "現場の観察", "業務時間の棚卸し", "振り返り"]) {
        await expect(visit.getByText(title, { exact: true })).toHaveCount(0);
      }
      await expect(visit).toContainText(contact.inventory.total);
    });

    test("/blog/: h1 は BLG-01。先頭の 1 本は大きな Card、残りは罫線の一覧（見出しは h2）。カテゴリ・2 ページ目の一覧も同じ h1", async ({ page }, testInfo) => {
      if (testInfo.project.name === "desktop") await page.setViewportSize({ width: 1366, height: 768 });
      await open(page, "/blog/");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(blogIndex.hero.h1);
      await expect(page.locator('main [data-article-feature][data-slot="card"]')).toHaveCount(1);
      await expect(page.locator("main [data-article-feature] h2")).toHaveCount(1);
      const rows = page.locator("main [data-article-rows] > li");
      expect(await rows.count()).toBeGreaterThan(0);
      expect(await page.locator("main [data-article-rows] > li h2").count()).toBe(await rows.count());
      for (const route of routes.filter((r) => /^\/blog\/(category\/[^/]+\/|page\/\d+\/)$/.test(r)).slice(0, 2)) {
        await open(page, route);
        await expect(page.getByRole("heading", { level: 1 }), route).toHaveText(blogIndex.hero.h1);
      }
    });

    // 2026-12-21: 記事は「h1 と本文の最初の段落」から「h1 と要点の枠」に改めた。本番の 30 字を超える題名では、390×844 で段落まで入らない
    // （6 本中 4 本。要点の枠〈12-10〉が h1 と本文の間にある）。要点が冒頭の答えを担う。記事は冒頭が高くなりやすい記事（最大 3 本）で測る（最悪の場合）
    for (const route of ["/contact/", ...TALL_ARTICLE_ROUTES]) {
      const isContact = route === "/contact/";
      const label = isContact ? "最初の入力欄" : "要点の枠";
      test(`${route}: 冒頭は低い帯（band）。最初の画面に h1 と${label}が入る（1366×768・390×844）`, async ({ page }, testInfo) => {
        if (testInfo.project.name === "desktop") await page.setViewportSize({ width: 1366, height: 768 });
        await open(page, route);
        await expect(page.locator("main [data-place]")).toHaveAttribute("data-place-size", "band");
        // 要点の枠が無い記事（要約が空）は、本文の最初の段落で測る
        const target = isContact
          ? "main form :is(input, select, textarea):not([type=hidden])"
          : (await page.locator("main [data-article-summary]").count()) > 0
            ? "main [data-article-summary]"
            : "main .typeset > p";
        const box = await page.evaluate((selector) => {
          const h1 = document.querySelector("h1")!.getBoundingClientRect();
          const first = document.querySelector(selector)!.getBoundingClientRect();
          return { h1Top: h1.top, h1Bottom: h1.bottom, firstTop: first.top, firstBottom: first.bottom, vh: innerHeight };
        }, target);
        expect(box.h1Top).toBeGreaterThanOrEqual(0);
        expect(box.h1Bottom).toBeLessThanOrEqual(box.vh);
        expect(box.firstBottom, `${route}: ${label}の下端`).toBeLessThanOrEqual(box.vh);
        if (!isContact) {
          // 初めての訪問（新しい context は同意の Cookie を持たない）では同意バナーが出ている。h1 と要点の枠がバナーに隠れない（2026-12-22。
          // spec: docs/superpowers/specs/2026-12-21-consent-banner-first-screen-design.md。帯を畳み、Mobile はバナーを詰め、Desktop の記事はカードを右下に）
          await expect(page.locator("#cookie-banner")).toBeVisible();
          const cover = await page.evaluate((selector) => {
            const rect = (el: Element) => {
              const r = el.getBoundingClientRect();
              return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height };
            };
            return {
              banner: rect(document.getElementById("cookie-banner")!),
              h1: rect(document.querySelector("h1")!),
              first: rect(document.querySelector(selector)!),
              vw: document.documentElement.clientWidth,
            };
          }, target);
          type Box = { top: number; bottom: number; left: number; right: number };
          const apart = (a: Box, b: Box) => a.bottom <= b.top || a.top >= b.bottom || a.right <= b.left || a.left >= b.right;
          expect(apart(cover.h1, cover.banner), `${route}: h1 がバナーに隠れない`).toBe(true);
          expect(apart(cover.first, cover.banner), `${route}: ${label}がバナーに隠れない`).toBe(true);
          if (testInfo.project.name === "mobile") {
            // 文言・本文の文字の大きさと行の高さを変えずに詰めた高さ（2026-12-22 の実測 258px）。本番の最悪の記事（32 字・バッジあり）でも要点の文は最後の行まで見える
            expect(cover.banner.height, `${route}: Mobile のバナーの高さ`).toBeLessThanOrEqual(260);
          } else {
            expect(Math.abs(cover.banner.right - (cover.vw - 24)), `${route}: Desktop の記事のカードは右下`).toBeLessThanOrEqual(1);
          }
          // パンくずの現在地は 1 行で「…」に省く（Breadcrumb の truncate）。省くのは見た目だけで、文（読み上げ）は h1 と同じ全文
          const current = page.getByRole("navigation", { name: "パンくずリスト" }).locator('[aria-current="page"]');
          await expect(current).toHaveText((await page.getByRole("heading", { level: 1 }).textContent())!.trim());
          // 1 行の高さは文字の 2 倍未満（line-height が normal でも測れるよう、文字の大きさを基準にする）
          const crumb = await current.evaluate((el) => ({ height: el.getBoundingClientRect().height, font: parseFloat(getComputedStyle(el).fontSize) }));
          expect(crumb.height, `${route}: パンくずの現在地は 1 行`).toBeLessThan(crumb.font * 2);
        }
      });
    }

    test("/about/: Desktop の同意バナー（カード）は左下のまま（右下に置くのは帯を畳むページ〈記事と /tools/〉だけ）", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "カードの位置は Desktop の project で確かめる");
      await page.setViewportSize({ width: 1366, height: 768 });
      await open(page, "/about/");
      const banner = page.locator("#cookie-banner");
      await expect(banner).toBeVisible();
      const left = await banner.evaluate((el) => el.getBoundingClientRect().left);
      expect(Math.abs(left - 24)).toBeLessThanOrEqual(1);
    });

    // 2026-12-22: 同意バナー（未同意のときだけ最初から出る）が記事の最初の画面を覆うので、バナーを出している間だけ記事の冒頭の帯を畳む
    // （spec: docs/superpowers/specs/2026-12-21-consent-banner-first-screen-design.md の B）。印は <html data-consent-pending>（描画前に付ける）。
    // 選んだ後もそのページでは畳んだまま（戻すと本文が跳ねる）。次のページからは出る。「Cookie 設定」の出し直しでは畳まない
    const FOLD_ROUTE = TALL_ARTICLE_ROUTES[0];
    /** リンクを押してページを移り（ClientRouter）、行き先の page-load を待つ。行き先の <html> に付いた印を、入れ替えの直後に控える */
    const navigateByLink = async (page: Page, href: string) => {
      await page.evaluate((to) => {
        const w = window as unknown as { __foldAtSwap?: boolean | null; __loaded?: Promise<unknown> };
        w.__foldAtSwap = null;
        document.addEventListener(
          "astro:after-swap",
          () => (w.__foldAtSwap = document.documentElement.hasAttribute("data-consent-pending")),
          { once: true },
        );
        w.__loaded = new Promise((resolve) => document.addEventListener("astro:page-load", resolve, { once: true }));
        const a = document.createElement("a");
        a.href = to;
        a.textContent = "e2e の移動";
        a.id = "e2e-nav-link";
        document.querySelector("main")!.prepend(a);
      }, href);
      await page.locator("#e2e-nav-link").click();
      await page.evaluate(() => (window as unknown as { __loaded: Promise<unknown> }).__loaded);
      return page.evaluate(() => (window as unknown as { __foldAtSwap: boolean | null }).__foldAtSwap);
    };

    // 本番で最も冒頭が高い記事（2026-12-22 の実測。/blog/scattered-inquiries/。題名 32 字・バッジあり・要約 70 字）の文。開発の dist の記事は題名が短いので、
    // 文を差し替えて最悪の場合を作る（weekly-a11y は本番の記事でビルドする。開発の記事だけで確かめて本番で落ちた 12-21 の繰り返しを避ける）
    const WORST_TITLE = "問い合わせがメール・電話・Excel に散らばると、何が起きるのか";
    const WORST_SUMMARY =
      "問い合わせがメール・電話・Excel に散らばると、返事の漏れや属人化が起きます。その仕組みと、道具を入れる前に決めたい 3 つのことを整理します。";
    // バッジはカテゴリの名前のうち最も長いもの（2026-12-27 に読者の 3 分類へ改めた。ADR-38。以前は「課題を知る」）
    const WORST_BADGE = BLOG_CATEGORIES.map((c) => c.label as string).reduce((a, b) => (b.length > a.length ? b : a));
    test(`${FOLD_ROUTE ?? "（記事なし）"}: 題名・要約が最も長くバッジのある記事でも、初めての訪問の最初の画面で要点の枠がバナーに隠れない（390×844）`, async ({ page }, testInfo) => {
      test.skip(!FOLD_ROUTE, "記事が無い");
      test.skip(testInfo.project.name !== "mobile", "Mobile（390×844）で確かめる。Desktop は右下のカードで重ならない");
      await open(page, FOLD_ROUTE!);
      const cover = await page.evaluate(
        ({ title, summary, badgeText }) => {
          document.querySelector("h1")!.textContent = title;
          const crumb = document.querySelector('nav[aria-label="パンくずリスト"] [aria-current="page"]');
          if (crumb) crumb.textContent = title;
          const box = document.querySelector("main [data-article-summary]");
          if (box) box.querySelector("p")!.textContent = summary;
          const header = document.querySelector("article header")!;
          if (header.firstElementChild?.tagName === "H1") {
            const badge = document.createElement("span");
            badge.className = "inline-flex min-h-6 py-[3px] px-2 text-xs";
            badge.textContent = badgeText;
            header.prepend(badge);
          }
          const rect = (el: Element) => el.getBoundingClientRect();
          return { banner: rect(document.getElementById("cookie-banner")!).top, summary: box ? rect(box).bottom : null, h1: rect(document.querySelector("h1")!).bottom };
        },
        { title: WORST_TITLE, summary: WORST_SUMMARY, badgeText: WORST_BADGE },
      );
      test.skip(cover.summary === null, "要点の枠が無い記事");
      expect(cover.h1, "h1 がバナーに隠れない").toBeLessThanOrEqual(cover.banner);
      expect(cover.summary!, "要点の枠がバナーに隠れない").toBeLessThanOrEqual(cover.banner);
    });

    test(`${FOLD_ROUTE ?? "（記事なし）"}: Desktop の記事で右下のカードを出している間も、目次のリンクのフォーカスはカードに隠れない（2.4.11。1280×640）`, async ({ page }, testInfo) => {
      test.skip(!FOLD_ROUTE, "記事が無い");
      test.skip(testInfo.project.name !== "desktop", "目次の横の列は Desktop だけ");
      await page.setViewportSize({ width: 1280, height: 640 });
      await open(page, FOLD_ROUTE!);
      const links = page.locator("main nav[data-toc-track].sticky a");
      test.skip((await links.count()) === 0, "目次が無い記事");
      // 目次の項目を、本番の長い記事と同じくらいまで増やす（開発の検証用の記事は見出しが少ない）
      await page.evaluate(() => {
        const list = document.querySelector("main nav[data-toc-track].sticky ol")!;
        const first = list.querySelector("li")!;
        while (list.children.length < 10) list.appendChild(first.cloneNode(true));
      });
      const count = await links.count();
      for (let i = 0; i < count; i++) {
        await links.nth(i).focus();
        const hidden = await links.nth(i).evaluate((el) => {
          const a = el.getBoundingClientRect();
          const b = document.getElementById("cookie-banner")!.getBoundingClientRect();
          return !(a.bottom <= b.top || a.top >= b.bottom || a.right <= b.left || a.left >= b.right);
        });
        expect(hidden, `目次の ${i + 1} 番目のリンク`).toBe(false);
      }
    });

    test(`${FOLD_ROUTE ?? "（記事なし）"}: 初めての訪問ではバナーの間は記事の帯を畳み、選んだ後もそのページでは畳んだまま、次のページで出る`, async ({ page }) => {
      test.skip(!FOLD_ROUTE, "記事が無い");
      await open(page, FOLD_ROUTE!);
      const band = page.locator("main [data-place]");
      await expect(page.locator("#cookie-banner")).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-consent-pending", "");
      await expect(band).toBeHidden();
      await page.getByRole("button", { name: "同意しない" }).click();
      await expect(page.locator("#cookie-banner")).toBeHidden();
      await expect(band, "選んだ後もそのページでは畳んだまま").toBeHidden();
      await open(page, FOLD_ROUTE!);
      await expect(page.locator("html")).not.toHaveAttribute("data-consent-pending");
      await expect(band, "同意済みの次のページでは帯が出る").toBeVisible();
    });

    // 2026-12-28: /tools/ も記事と同じく、同意バナーの間は帯を畳む（AtelierPlace の foldWhileConsent と page-transition の foldsWhileConsent）
    const HAS_TOOLS = routes.includes(TOOLS_ROUTE);
    test("/tools/: 初めての訪問ではバナーの間は帯を畳み、最初の画面で h1 がバナーに隠れない（1366×768・390×844）。同意済みの次のページでは帯が出る", async ({ page }, testInfo) => {
      test.skip(!HAS_TOOLS, "/tools/ が無い（配布ファイルのある公開記事が無い）");
      if (testInfo.project.name === "desktop") await page.setViewportSize({ width: 1366, height: 768 });
      await open(page, TOOLS_ROUTE);
      const band = page.locator("main [data-place]");
      const banner = page.locator("#cookie-banner");
      await expect(banner).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-consent-pending", "");
      await expect(band).toBeHidden();
      const cover = await page.evaluate(() => {
        const h1 = document.querySelector("h1")!.getBoundingClientRect();
        const b = document.getElementById("cookie-banner")!.getBoundingClientRect();
        return {
          inView: h1.top >= 0 && h1.bottom <= innerHeight,
          apart: h1.bottom <= b.top || h1.top >= b.bottom || h1.right <= b.left || h1.left >= b.right,
          bannerRightGap: document.documentElement.clientWidth - b.right,
        };
      });
      expect(cover.inView, "h1 が最初の画面に入る").toBe(true);
      expect(cover.apart, "h1 がバナーに隠れない").toBe(true);
      if (testInfo.project.name === "desktop") expect(Math.abs(cover.bannerRightGap - 24), "Desktop のカードは右下").toBeLessThanOrEqual(1);
      await page.getByRole("button", { name: "同意しない" }).click();
      await expect(banner).toBeHidden();
      await expect(band, "選んだ後もそのページでは畳んだまま").toBeHidden();
      await open(page, TOOLS_ROUTE);
      await expect(page.locator("html")).not.toHaveAttribute("data-consent-pending");
      await expect(band, "同意済みの次のページでは帯が出る").toBeVisible();
    });

    test("/tools/: 未同意のまま /about/ と記事から移っても、行き先の帯は入れ替えの直後から畳まれている。同意済みなら帯が出る", async ({ page }) => {
      test.skip(!HAS_TOOLS, "/tools/ が無い（配布ファイルのある公開記事が無い）");
      const article = fileArticleRoute();
      for (const from of ["/about/", ...(article ? [article] : [])]) {
        await open(page, from);
        expect(await navigateByLink(page, TOOLS_ROUTE), `${from} から: 入れ替えの直後の <html> に印がある`).toBe(true);
        await expect(page.locator("#cookie-banner")).toBeVisible();
        await expect(page.locator("main [data-place]")).toBeHidden();
      }
      await page.getByRole("button", { name: "同意しない" }).click();
      await open(page, "/about/");
      expect(await navigateByLink(page, TOOLS_ROUTE), "同意済みなので行き先に印を持ち越さない").toBe(false);
      await expect(page.locator("main [data-place]")).toBeVisible();
    });

    test(`${FOLD_ROUTE ?? "（記事なし）"}: 未同意のまま記事から記事へ移っても、行き先の帯は入れ替えの直後から畳まれている`, async ({ page }) => {
      test.skip(!FOLD_ROUTE, "記事が無い");
      await open(page, FOLD_ROUTE!);
      const next = TALL_ARTICLE_ROUTES[1] ?? FOLD_ROUTE!;
      const foldAtSwap = await navigateByLink(page, next);
      expect(foldAtSwap, "入れ替えの直後の <html> に印がある（最初の描画から畳む）").toBe(true);
      await expect(page.locator("#cookie-banner")).toBeVisible();
      await expect(page.locator("main [data-place]")).toBeHidden();
    });

    test(`${FOLD_ROUTE ?? "（記事なし）"}: 「Cookie 設定」で出し直したときは畳まない（選ばずに記事へ移っても畳まない）`, async ({ page }) => {
      test.skip(!FOLD_ROUTE, "記事が無い");
      await open(page, FOLD_ROUTE!);
      await page.getByRole("button", { name: "同意しない" }).click();
      await open(page, FOLD_ROUTE!);
      const band = page.locator("main [data-place]");
      await page.getByRole("button", { name: "Cookie 設定" }).click();
      await expect(page.locator("#cookie-banner")).toBeVisible();
      await expect(band).toBeVisible();
      const foldAtSwap = await navigateByLink(page, TALL_ARTICLE_ROUTES[1] ?? FOLD_ROUTE!);
      expect(foldAtSwap).toBe(false);
      await expect(page.locator("main [data-place]")).toBeVisible();
    });

    test(`${FOLD_ROUTE ?? "（記事なし）"}: 同じページで選んだ後に「Cookie 設定」で出し直し、選ばずに記事へ移っても、帯は畳まない`, async ({ page }) => {
      test.skip(!FOLD_ROUTE, "記事が無い");
      await open(page, FOLD_ROUTE!);
      await page.getByRole("button", { name: "同意しない" }).click();
      await page.getByRole("button", { name: "Cookie 設定" }).click();
      await expect(page.locator("#cookie-banner")).toBeVisible();
      const foldAtSwap = await navigateByLink(page, TALL_ARTICLE_ROUTES[1] ?? FOLD_ROUTE!);
      expect(foldAtSwap, "同意済みなので行き先に印を持ち越さない").toBe(false);
      await expect(page.locator("main [data-place]")).toBeVisible();
    });

    test(`${FOLD_ROUTE ?? "（記事なし）"}: 選んだ後に ClientRouter で次の記事へ移ると、帯が出る`, async ({ page }) => {
      test.skip(!FOLD_ROUTE, "記事が無い");
      await open(page, FOLD_ROUTE!);
      await page.getByRole("button", { name: "同意しない" }).click();
      const foldAtSwap = await navigateByLink(page, TALL_ARTICLE_ROUTES[1] ?? FOLD_ROUTE!);
      expect(foldAtSwap).toBe(false);
      await expect(page.locator("main [data-place]")).toBeVisible();
    });

    test(`${FOLD_ROUTE ?? "（記事なし）"}: Cookie を書けないブラウザでは、選んだ後も移った先の帯は入れ替えの直後から畳まれている（一瞬出ない）`, async ({ page }) => {
      test.skip(!FOLD_ROUTE, "記事が無い");
      // document.cookie を読み書きできないブラウザ（Cookie を拒否する設定）を作る。同意を選んでも保存されず、どのページでも未同意のまま
      await page.addInitScript(() => {
        Object.defineProperty(Document.prototype, "cookie", { configurable: true, get: () => "", set: () => {} });
      });
      await open(page, FOLD_ROUTE!);
      await page.getByRole("button", { name: "同意しない" }).click();
      await expect(page.locator("#cookie-banner")).toBeHidden();
      const foldAtSwap = await navigateByLink(page, TALL_ARTICLE_ROUTES[1] ?? FOLD_ROUTE!);
      expect(foldAtSwap, "行き先でも未同意なので、入れ替えの直後から印がある").toBe(true);
      await expect(page.locator("main [data-place]")).toBeHidden();
    });

    test(`${FOLD_ROUTE ?? "（記事なし）"}: 3D が動いているページから未同意で記事へ移るときは歩かず（quiet）、舞台は隠れ、エラーが出ない`, async ({ page }) => {
      test.skip(!FOLD_ROUTE, "記事が無い");
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await open(page, "/about/");
      const live = await page
        .waitForFunction(() => document.documentElement.dataset.stage === "live", undefined, { timeout: 20_000 })
        .then(() => true)
        .catch(() => false);
      test.skip(!live, "この環境では 3D が live にならない（WebGL が無い）");
      await page.evaluate(() => {
        const w = window as unknown as { __navMode?: string | null };
        w.__navMode = null;
        document.addEventListener("astro:before-preparation", () => queueMicrotask(() => (w.__navMode = document.documentElement.getAttribute("data-nav"))), { once: true });
      });
      await navigateByLink(page, FOLD_ROUTE!);
      const mode = await page.evaluate(() => (window as unknown as { __navMode: string | null }).__navMode);
      expect(mode, "未同意で記事へは歩かない（帯が畳まれて見えない場所へ歩かせない）").toBe("quiet");
      await expect(page.locator("main [data-place]")).toBeHidden();
      await expect(page.locator("#atelier-stage")).toHaveAttribute("data-stage-at", "hidden");
      expect(errors).toEqual([]);
    });

    test(`${FOLD_ROUTE ?? "（記事なし）"}: 畳んだ記事から /about/ へ移ると、3D の舞台は行き先の枠へ移り、エラーが出ない`, async ({ page }) => {
      test.skip(!FOLD_ROUTE, "記事が無い");
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await open(page, FOLD_ROUTE!);
      await expect(page.locator("main [data-place]")).toBeHidden();
      // 畳んだ帯の枠に舞台を入れない（大きさ 0 の枠で描かない。規約のページと同じく、場所の無いページとして扱う）
      expect(await page.locator("main [data-place] [data-stage-frame] > #atelier-stage").count()).toBe(0);
      await navigateByLink(page, "/about/");
      await expect(page.locator("main [data-place]")).toBeVisible();
      await expect(page.locator("main [data-place] [data-stage-frame] #atelier-stage")).toHaveCount(1);
      expect(errors).toEqual([]);
    });
  });
});

test.describe("レイアウト（会社概要・無料相談・ブログ・スマホ）", () => {
  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "スマホの並べ方は Mobile の project で確かめる");
  });

  const T13_SWIPES: readonly { route: string; scopes: readonly { scope: string; count: number }[] }[] = [
    {
      route: "/about/",
      scopes: [
        { scope: "#about-values", count: about.values.cards.length },
        { scope: "#about-career", count: about.career.timeline.length },
      ],
    },
    { route: "/blog/", scopes: [{ scope: "main", count: -1 }] },
  ];

  test.describe("正常系", () => {
    for (const { route, scopes } of T13_SWIPES) {
      test(`${route}: 文の多い一覧（運営方針・年表・記事）は横スライドで、group・aria-label・tabindex="0" を持ち、全件が DOM にある。ページは横にはみ出さない`, async ({ page }) => {
        await open(page, route);
        for (const { scope, count } of scopes) {
          const swipe = page.locator(`${scope} [data-swipe]`).first();
          await swipe.scrollIntoViewIfNeeded();
          await expect(swipe, scope).toHaveAttribute("data-swipe-enhanced", "");
          const region = swipe.locator('[aria-roledescription="carousel"]');
          await expect(region, scope).toHaveAttribute("role", "group");
          expect((await region.getAttribute("aria-label"))?.length ?? 0, scope).toBeGreaterThan(0);
          await expect(region, scope).toHaveAttribute("tabindex", "0");
          const items = await swipe.locator("[data-swipe-track] :is(ol, ul) > li").count();
          if (count >= 0) expect(items, scope).toBe(count);
          else expect(items, scope).toBeGreaterThanOrEqual(3);
          await expect(swipe.locator('[aria-roledescription="slide"]'), scope).toHaveCount(items);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      });
    }

    test("/about/: 資格はギャラリー（2 列のパネル）、会社情報の表は表のまま見える", async ({ page }) => {
      await open(page, "/about/");
      const credentials = page.locator("#about-career [data-index-list]");
      await expect(credentials).toHaveClass(/ed-index--gallery/);
      await expect(credentials.locator("li")).toHaveCount(about.career.credentials.length);
      await expect(page.locator('#about-company table[data-slot="table"]')).toBeVisible();
    });
  });
});

// 2026-12-20（Task 13B。設計書 docs/superpowers/specs/2026-12-20-loop-orbit-design.md）: トップの章 06「輪の上を光が回る」（editorial の LoopOrbit）。
// 動き（留まる・光が進む）は motion-vivid.spec、動きを減らす設定は motion-calm.spec。ここは最初の HTML・読み上げ・axe・薄い段のコントラスト・はみ出し
test.describe("CHAPTER 06（輪の上を光が回る）", () => {
  const STEPS = TOP.loop.steps;

  /** 地の色（透明でない一番近い祖先の背景） */
  const effectiveColors = (page: Parameters<typeof open>[0], selector: string) =>
    page.locator(selector).evaluateAll((els) =>
      els.map((el) => {
        let bg = "rgba(0, 0, 0, 0)";
        for (let n: Element | null = el; n; n = n.parentElement) {
          const c = getComputedStyle(n).backgroundColor;
          if (c !== "rgba(0, 0, 0, 0)" && c !== "transparent") {
            bg = c;
            break;
          }
        }
        return { text: (el.textContent ?? "").trim().slice(0, 12), color: getComputedStyle(el).color, bg };
      }),
    );

  test.describe("正常系", () => {
    test("最初の HTML（JS なし）に、輪の上の 5 つの名前と <ol> の 5 つの説明がすべてある。名前はすべて灯り、輪は描き終えた形で、章は留めない", async ({ browser, baseURL }) => {
      const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
      const page = await context.newPage();
      await page.goto("/", { waitUntil: "load" });
      const root = page.locator("#loop [data-loop-orbit]");
      await expect(root).toHaveCount(1);
      await expect(root).toHaveAttribute("data-mode", "static");
      const names = root.locator("[data-orbit-name]");
      await expect(names).toHaveText(STEPS.map((s) => s.title));
      for (let i = 0; i < STEPS.length; i++) await expect(names.nth(i)).toHaveAttribute("data-lit", "");
      const items = root.locator("ol > li");
      await expect(items).toHaveCount(STEPS.length);
      for (let i = 0; i < STEPS.length; i++) {
        await expect(items.nth(i).locator("h3")).toHaveText(STEPS[i].title);
        await expect(items.nth(i).locator("p")).toHaveText(STEPS[i].body);
        await expect(items.nth(i)).not.toHaveAttribute("data-current", /.*/);
      }
      // 2026-12-20（U4 の修正 1）: 吹き出しには最初の HTML から 1 番目の段（観測）の文が入っている（スマホで動きのモジュールが動く前に見せる）。
      // JS が無いときは留めないので見えない。読み上げには出ない（aria-hidden）
      const tip = root.locator("[data-loop-orbit-tip]");
      await expect(tip).toHaveAttribute("aria-hidden", "true");
      await expect(tip).toHaveAttribute("data-tip-step", "0");
      await expect(tip.locator("[data-tip-title]")).toHaveText(STEPS[0].title);
      await expect(tip.locator("[data-tip-body]")).toHaveText(STEPS[0].body);
      await expect(tip).toBeHidden();
      // 輪は描き終えた形（灯った 1 周・閉じた印）
      await expect(root.locator("[data-comet-ring]")).toHaveAttribute("data-comet-closed", "");
      expect((await root.locator("[data-comet-lit]").getAttribute("d"))?.match(/A 80 80/g)).toHaveLength(2);
      // 章は留めない（舞台は sticky でなく、track は舞台と同じ高さ）
      const box = await root.evaluate((el) => {
        const track = el.querySelector<HTMLElement>("[data-loop-orbit-track]")!;
        const stage = el.querySelector<HTMLElement>("[data-loop-orbit-stage]")!;
        return { position: getComputedStyle(stage).position, track: track.offsetHeight, stage: stage.offsetHeight };
      });
      expect(box.position).toBe("static");
      expect(box.track).toBe(box.stage);
      await context.close();
    });

    test("輪の上の名前・真ん中の数字・輪の図は aria-hidden。読み上げは <ol> の 1 回だけ（段の見出しは 1 つずつ）", async ({ page }) => {
      await open(page, "/");
      const root = page.locator("#loop [data-loop-orbit]");
      await expect(root.locator(".loop-orbit__dial")).toHaveAttribute("aria-hidden", "true");
      await expect(root.locator("[data-comet-ring] svg")).toHaveAttribute("aria-hidden", "true");
      await expect(root.getByRole("list", { name: TOP.loop.chapter.heading })).toHaveCount(1);
      await expect(root.getByRole("listitem")).toHaveCount(STEPS.length);
      for (const step of STEPS) {
        await expect(page.locator("#loop").getByRole("heading", { name: step.title, exact: true })).toHaveCount(1);
        await expect(root.locator("ol").getByText(step.body, { exact: true })).toHaveCount(1);
      }
      // 名前は読み上げの木に出ない（aria-hidden の中）
      const snapshot = await root.locator(".loop-orbit__list").ariaSnapshot();
      for (const step of STEPS) expect(snapshot).toContain(step.title);
      expect(await root.locator(".loop-orbit__dial").ariaSnapshot()).toBe("");
      // 2026-12-20（U4）: スマホの吹き出し（Mobile では今の段の文の写しが入る）も aria-hidden。章の読み上げの木に、各段の説明は 1 回だけ
      await expect(root.locator("[data-loop-orbit-tip]")).toHaveAttribute("aria-hidden", "true");
      await expect(root.locator("[data-loop-orbit-lead]")).toHaveAttribute("aria-hidden", "true");
      const chapter = await page.locator("#loop").ariaSnapshot();
      for (const step of STEPS) expect(chapter.split(step.body).length - 1, `${step.title} の説明は読み上げに 1 回だけ`).toBe(1);
      // 2026-12-20: 約束の枠（Card）は外した。章は輪と一覧だけ
      await expect(page.locator('#loop [data-slot="card"]')).toHaveCount(0);
    });

    test("axe の違反が 0（静止の形と、光が進んだ途中の形）。薄い段・灯っていない名前の文字も地に 4.5:1 以上", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "留まる形（幅 80rem 以上）は Desktop の幅で確かめる");
      await open(page, "/");
      const first = await new AxeBuilder({ page }).include("#loop").withTags(AXE_TAGS).analyze();
      expect(brief(first.violations)).toEqual([]);
      await scrollToOrbit(page, 0.5);
      expect((await orbitState(page)).mode).toBe("scrub");
      const middle = await new AxeBuilder({ page }).include("#loop").withTags(AXE_TAGS).analyze();
      expect(brief(middle.violations)).toEqual([]);
      const dim = [
        ...(await effectiveColors(page, "#loop [data-orbit-step]:not([data-current]) :is(h3, p, .loop-orbit__no)")),
        ...(await effectiveColors(page, "#loop [data-orbit-name]:not([data-lit])")),
        ...(await effectiveColors(page, "#loop [data-orbit-step][data-current] :is(h3, p, .loop-orbit__no)")),
        ...(await effectiveColors(page, "#loop [data-orbit-name][data-current]")),
      ];
      expect(dim.length).toBeGreaterThan(10);
      for (const d of dim) expect(contrast(d.color, d.bg), `${d.text}: ${d.color} / ${d.bg}`).toBeGreaterThanOrEqual(4.5);
    });

    // 2026-12-20（U4）: スマホでは章を留めて吹き出しを出す（tip）。留めた途中の形（吹き出しと線が出ている）で確かめる
    test("390px で、輪・輪の上の名前・吹き出し・線・一覧が横にはみ出さない（ページの幅も増えない）", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "Mobile（390px）で確かめる");
      await open(page, "/");
      await scrollToOrbit(page, 0.3);
      await page.waitForTimeout(900);
      expect((await orbitState(page)).mode).toBe("tip");
      const m = await page.locator("#loop [data-loop-orbit]").evaluate((root) => {
        const vw = document.documentElement.clientWidth;
        const parts = [root, ...root.querySelectorAll(".loop-orbit__dial, [data-orbit-name], [data-loop-orbit-tip], [data-loop-orbit-lead], ol, li, h3, p")].map((el) => {
          const r = el.getBoundingClientRect();
          return { name: el.className || el.tagName, left: r.left, right: r.right };
        });
        return { vw, parts, scroll: document.documentElement.scrollWidth };
      });
      for (const part of m.parts) {
        expect(part.left, `${part.name} の左端`).toBeGreaterThanOrEqual(-0.5);
        expect(part.right, `${part.name} の右端`).toBeLessThanOrEqual(m.vw + 0.5);
      }
      expect(m.scroll).toBeLessThanOrEqual(m.vw);
    });

    test("Mobile: 章を留めて吹き出しを出した形（始め・途中・閉じた後）でも、axe の違反が 0", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "Mobile（390px）で確かめる");
      await open(page, "/");
      for (const p of [0.02, 0.5, 1]) {
        await scrollToOrbit(page, p);
        await page.waitForTimeout(900);
        expect((await orbitState(page)).mode).toBe("tip");
        const result = await new AxeBuilder({ page }).include("#loop").withTags(AXE_TAGS).analyze();
        expect(brief(result.violations), `進み ${p}`).toEqual([]);
      }
    });
  });

  test.describe("異常系", () => {
    test("入力: 動きを減らす設定の Desktop でも、2 列（左に輪・右に一覧）で 5 つの名前と 5 段がすべて見え、axe の違反が 0", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "Desktop の幅で確かめる");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page, "/");
      const root = page.locator("#loop [data-loop-orbit]");
      await root.scrollIntoViewIfNeeded();
      const box = await root.evaluate((el) => {
        const dial = el.querySelector(".loop-orbit__dial")!.getBoundingClientRect();
        const list = el.querySelector("ol")!.getBoundingClientRect();
        return { dialRight: dial.right, listLeft: list.left };
      });
      expect(box.listLeft, "一覧は輪の右").toBeGreaterThan(box.dialRight);
      for (let i = 0; i < STEPS.length; i++) await expect(root.locator("[data-orbit-name]").nth(i)).toBeVisible();
      for (let i = 0; i < STEPS.length; i++) await expect(root.locator("ol > li").nth(i)).toBeVisible();
      const result = await new AxeBuilder({ page }).include("#loop").withTags(AXE_TAGS).analyze();
      expect(brief(result.violations)).toEqual([]);
    });
  });
});

// レイアウト（404・方針・サイトマップ・規約 2 本）。2026-12-20 の Task 14（設計書 docs/superpowers/specs/2026-12-18-editorial-layout-design.md の 4.2・4.5〜4.8 節）。
// 静かなページ（章に分けない）。文字の大きさ（h1 は Display、h2 は 36px／30px、導入文・本文・注記）と 12 列の格子だけを揃え、
// 表は shadcn/ui の Table、スマホでは表を 1 行 1 枚のカードの横スライドにし、目次は <details> のまま Accordion のトークンにそろえる。
const T14_ROUTES = ["/accessibility/", "/sitemap/", "/legal/privacy/", "/legal/tokushoho/", NOT_FOUND_ROUTE];

test.describe("レイアウト（404・方針・サイトマップ・規約）", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    if (testInfo.project.name === "desktop") await page.setViewportSize({ width: 1366, height: 768 });
  });

  test.describe("正常系", () => {
    for (const route of T14_ROUTES) {
      test(`${route}: 本文は 16px 以上（注記は 14px 以上で、印は小さな注記だけ）。導入文は 1 行 45 字以下。章を持たない（ToneBlend の帯が無い）。罫線の一覧の番号は aria-hidden。ページは横にはみ出さず、見出しは右へはみ出さない`, async ({ page }) => {
        await open(page, route);
        expect((await noteMarks(page)).tooLarge, "16px 以上の文に注記の印").toEqual([]);
        expect(await smallText(page)).toEqual([]);
        expect((await leadChars(page)).filter((l) => l.chars > 45)).toEqual([]);
        expect(await page.locator("main section[data-chapter]").count()).toBe(0);
        expect(await page.locator("main [data-tone-blend]").count()).toBe(0);
        if (await page.locator("main [data-index-list]").count()) expectIndexLists(await measureIndexLists(page));
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
        expect(await measureHeadingOverflow(page), route).toEqual([]);
      });
    }

    test("/__not-found__: 冒頭は 3D の場所 notFound の帯。「404」の飾りは aria-hidden で、h1 の文が別にあり、404-03 のつなぎの文がある。本文は左揃え", async ({ page }) => {
      const response = await open(page, NOT_FOUND_ROUTE);
      expect(response?.status()).toBe(404);
      await expect(page.locator("main [data-place]")).toHaveAttribute("data-place", "notFound");
      await expect(page.locator("main [data-place]")).toHaveAttribute("data-place-size", "band");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(notFound.h1);
      await expect(page.locator("main")).toContainText(notFound.bridge);
      // 「404」の数字は 1 回だけ読まれる（見出しの文でなく、押し出しの層は aria-hidden）
      const decor = await page.evaluate((display) => {
        const els = [...document.querySelectorAll<HTMLElement>("main *")].filter((el) => el.children.length === 0 && el.textContent?.trim() === display);
        return els.map((el) => ({ hidden: !!el.closest('[aria-hidden="true"]'), tag: el.tagName }));
      }, notFound.display);
      expect(decor.filter((d) => !d.hidden).length, "読み上げに出る「404」は 1 つ").toBe(1);
      const aligns = await page.evaluate(() => [...document.querySelectorAll("main h1, main h1 ~ p")].map((el) => getComputedStyle(el).textAlign));
      expect(aligns.every((a) => a === "start" || a === "left")).toBe(true);
    });

    test("/accessibility/: 試験の結果の表は shadcn/ui の Table（caption が名前・行の見出しは th[scope=row]）。Desktop は 12 列いっぱいの幅", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "Desktop の組み");
      await open(page, "/accessibility/");
      const tables = page.locator('main table[data-slot="table"]');
      await expect(tables).toHaveCount(2);
      for (let i = 0; i < 2; i++) {
        const table = tables.nth(i);
        await expect(table.locator("caption")).toHaveCount(1);
        expect(await table.locator("tbody th[scope=row]").count()).toBe([38, 18][i]);
        expect(await table.locator("thead th[scope=col]").count(), "様式の 6 列（番号・達成基準・等級・適用・結果・備考）").toBe(6);
        expect(await table.locator("thead th[scope=col]").allTextContents()).toEqual([...accessibilityPage.results.columns]);
        expect(await table.locator("tbody tr").first().locator("td").count(), "行の見出し（番号）の残りは td 5").toBe(5);
      }
      const widths = await page.evaluate(() => ({
        table: document.querySelector("main table")!.getBoundingClientRect().width,
        text: document.querySelector("main section p")!.getBoundingClientRect().width,
      }));
      expect(widths.table, "表は本文の列（最大 720px）より広い").toBeGreaterThan(widths.text + 200);
    });

    test("/legal/tokushoho/・/legal/privacy/: 規約の表は shadcn/ui の Table（<table data-slot=table>。2 列の表は行の見出しが th[scope=row]）。目次（Mobile）は details のまま Accordion のトークン", async ({ page }) => {
      await open(page, "/legal/tokushoho/");
      expect(await page.locator('main table[data-slot="table"] tbody th[scope=row]').count()).toBeGreaterThan(5);
      await open(page, "/legal/privacy/");
      expect(await page.locator('main table[data-slot="table"]').count()).toBeGreaterThanOrEqual(5);
      expect(await page.locator("main table:not([data-slot])").count(), "生の table").toBe(0);
      const toc = page.locator('details[data-slot="accordion-item"]');
      await expect(toc).toHaveCount(1);
      await expect(toc.locator('summary[data-slot="accordion-trigger"]')).toHaveCount(1);
    });

    test("/sitemap/: 一覧に導入事例（/cases/）がある。リンクは 4 つのまとまり（h2）に分かれ、フッターの規約・ポリシーも載る", async ({ page }) => {
      await open(page, "/sitemap/");
      await expect(page.locator('main a[href="/cases/"]')).toHaveCount(1);
      expect(await page.locator("main h2").count()).toBe(4);
      await expect(page.locator('main a[href="/legal/privacy/"]')).toHaveCount(1);
    });
  });

  test.describe("異常系", () => {
    test("入力: 規約 2 本に動く要素（[data-autoplay]・[data-pin]）が無く、章（data-chapter）も無い", async ({ page }) => {
      for (const route of ["/legal/privacy/", "/legal/tokushoho/"]) {
        await open(page, route);
        expect(await page.locator("[data-autoplay]").count(), route).toBe(0);
        expect(await page.locator("[data-pin]").count(), route).toBe(0);
        expect(await page.locator("section[data-chapter]").count(), route).toBe(0);
      }
    });
  });
});

test.describe("レイアウト（404・方針・サイトマップ・規約・スマホ）", () => {
  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "スマホの並べ方は Mobile の project で確かめる");
  });

  test.describe("正常系", () => {
    test("/accessibility/: 試験の結果の表は 1 行 1 枚のカード（h3 は「番号 達成基準」）の横スライド 2 つ（38 枚と 18 枚）。group・aria-label・tabindex=0。表そのものは見えない。ページは横にはみ出さない", async ({ page }) => {
      await open(page, "/accessibility/");
      const swipes = page.locator("main [data-swipe]");
      await expect(swipes).toHaveCount(2);
      for (let i = 0; i < 2; i++) {
        const swipe = swipes.nth(i);
        await swipe.scrollIntoViewIfNeeded();
        await expect(swipe).toHaveAttribute("data-swipe-enhanced", "");
        const region = swipe.locator('[aria-roledescription="carousel"]');
        await expect(region).toHaveAttribute("role", "group");
        await expect(region).toHaveAttribute("tabindex", "0");
        expect((await region.getAttribute("aria-label"))?.length ?? 0).toBeGreaterThan(0);
        await expect(swipe.locator('[aria-roledescription="slide"]')).toHaveCount([38, 18][i]);
        await expect(swipe.locator('[aria-roledescription="slide"] [data-slot="card"]')).toHaveCount([38, 18][i]);
      }
      await expect(page.locator("main table").first()).toBeHidden();
      // 空の値（適用なしの行の結果）はカードに行を出さない
      const empty = await page.locator("main [data-swipe-track] dd").evaluateAll((els) => els.filter((el) => !el.textContent?.trim()).length);
      expect(empty).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

    test("/legal/privacy/: 3 列以上の表（外部送信先・外国の事業者）は 1 行 1 枚の Card の横スライド。2 列の表は表のまま。ページは横にはみ出さない", async ({ page }) => {
      await open(page, "/legal/privacy/");
      const swipes = page.locator("main [data-swipe]");
      expect(await swipes.count()).toBe(2);
      for (let i = 0; i < 2; i++) {
        const swipe = swipes.nth(i);
        await swipe.scrollIntoViewIfNeeded();
        await expect(swipe).toHaveAttribute("data-swipe-enhanced", "");
        const region = swipe.locator('[aria-roledescription="carousel"]');
        await expect(region).toHaveAttribute("role", "group");
        await expect(region).toHaveAttribute("tabindex", "0");
        const items = await swipe.locator("[data-swipe-track] ul > li").count();
        expect(items).toBeGreaterThanOrEqual(2);
        await expect(swipe.locator('[aria-roledescription="slide"] [data-slot="card"]')).toHaveCount(items);
      }
      await expect(page.locator('main table[data-slot="table"]').first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

    test("/sitemap/: リンクはギャラリー（2 列のパネル）。パネルの全体がリンクで、押せる大きさは 44px 以上", async ({ page }) => {
      await open(page, "/sitemap/");
      const lists = page.locator("main [data-index-list]");
      expect(await lists.count()).toBe(4);
      await expect(lists.first()).toHaveClass(/ed-index--gallery/);
      // リンクの文字は 1 行だが、押せる範囲は見出しのリンクが項目（パネル）の全体に広がる（::after の inset: 0）。パネルの大きさを測る
      const small = await page.locator("main [data-index-list] li").evaluateAll((els) =>
        els.map((li) => li.getBoundingClientRect()).filter((r) => r.width < 44 || r.height < 44).length,
      );
      expect(small).toBe(0);
      const stretched = await page.locator("main [data-index-list] li a").evaluateAll((els) =>
        els.filter((a) => {
          const after = getComputedStyle(a, "::after");
          return !(after.position === "absolute" && after.top === "0px" && after.left === "0px");
        }).length,
      );
      expect(stretched, "見出しのリンクがパネルの全体に広がっていない").toBe(0);
    });
  });
});
