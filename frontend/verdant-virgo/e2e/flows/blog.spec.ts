// ブログ（I-09 Strapi → Astro）。global-setup.ts が開発の Strapi に作った記事（本物）が、一覧・カテゴリ・記事のページに出るか。
// dev サーバーは表示のたびに Strapi から取り直すので、作った記事は再起動なしで出る（blog/lib/articles.ts）。
// 2026-12-20（Task 13）: 一覧は先頭の 1 本を大きく（[data-article-feature]）、残りを罫線の一覧（[data-article-rows]）にした。h1 は BLG-01。
// 記事は冒頭の帯を低くし、最初の画面に h1 と要点の枠が入る組みにした（アイキャッチはリード文の後。2026-12-21 に「本文の最初の段落」から改めた）。
// 2026-12-27（ADR-38）: カテゴリは読者の 3 分類（記事のあるものだけをタブに出す）。CTA の検索意図は企画 → キーワードの intent_code から取る。
import { expect, test } from "./support/fixtures";
import { strapiContent } from "./support/devstack";
import { ALL_CATEGORIES_LABEL, BLOG_CATEGORIES } from "../../src/modules/blog/lib/categories";
import { blogArticle, blogIndex } from "../../src/modules/site-content/blog";
import { toolsPage } from "../../src/modules/site-content/tools";
// 純粋な関数だけを読む（page-transition の公開口 client.ts は astro:transitions/client を読むので、Node の試験からは lib を直に読む）
import { partialScrollTop, partialShortfall } from "../../src/modules/page-transition/lib/partial";

const category = (slug: string) =>
  BLOG_CATEGORIES.find((c) => c.slug === slug)!;

test.describe("ブログ", () => {
  test.describe("正常系", () => {
    test("一覧の先頭のページに、公開した adoption と issues が新しい順に出て（いちばん新しい 1 本は大きな先頭の枠）、カードから記事へ移れる", async ({
      page,
      seed,
    }) => {
      await page.goto("/blog/");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(blogIndex.hero.h1);
      const main = page.getByRole("main");
      // 後から公開した issues がいちばん新しい（global-setup が最後に公開する）ので、先頭の大きな枠に入る
      await expect(main.locator("[data-article-feature]")).toHaveCount(1);
      await expect(main.locator("[data-article-feature]").getByRole("link", { name: seed.issues.title })).toBeVisible();
      await expect(main.locator("[data-article-rows]").getByRole("link", { name: seed.adoption.title })).toBeVisible();
      const adoption = main.getByRole("link", { name: seed.adoption.title });
      const issues = main.getByRole("link", { name: seed.issues.title });
      await expect(adoption).toBeVisible();
      await expect(issues).toBeVisible();
      // 後から公開した issues が先（公開日〈first_published_at。無ければ publishedAt〉の新しい順）
      const titles = await main
        .getByRole("heading", { level: 2 })
        .allTextContents();
      expect(
        titles.findIndex((t) => t.includes(seed.issues.title)),
      ).toBeLessThan(titles.findIndex((t) => t.includes(seed.adoption.title)));

      await adoption.click();
      await expect(page).toHaveURL(
        new RegExp(`/blog/${seed.adoption.slug}/?$`),
      );
      await expect(
        page.getByRole("heading", { level: 1, name: seed.adoption.title }),
      ).toBeVisible();
      await expect(page.getByText(seed.adoption.paragraph)).toBeVisible();
      // 最初の画面（flows の 1440×900）に、h1 と要点の枠の下端が入る（2026-12-21 に本文の最初の段落から改めた。種の記事は要約を持つ）
      const box = await page.evaluate(() => ({
        h1: document.querySelector("h1")!.getBoundingClientRect().bottom,
        first: document.querySelector("main [data-article-summary]")!.getBoundingClientRect().bottom,
        vh: innerHeight,
      }));
      expect(box.h1).toBeLessThanOrEqual(box.vh);
      expect(box.first).toBeLessThanOrEqual(box.vh);
      await expect(page.locator('meta[name="description"]')).toHaveAttribute(
        "content",
        seed.adoption.description,
      );
    });

    // 2026-12-28: 配布ファイル（zip・PDF）のある記事の一覧 /tools/。フッターから開け、カードから記事へ移ってダウンロードできる
    test("無料の道具の一覧（/tools/）はフッターから開け、配布ファイルのある記事だけが並び、カードから記事のダウンロードの枠へ行ける。枠からは一覧へ戻れる", async ({
      page,
      seed,
    }) => {
      await page.goto("/blog/");
      await page
        .locator("#site-footer")
        .getByRole("link", { name: toolsPage.breadcrumbLabel })
        .click();
      await expect(page).toHaveURL(/\/tools\/$/);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(toolsPage.h1);
      const main = page.getByRole("main");
      await expect(main.getByRole("link", { name: seed.adoption.title })).toHaveCount(0);
      await main.getByRole("link", { name: seed.tool.title }).click();
      await expect(page).toHaveURL(new RegExp(`/blog/${seed.tool.slug}/$`));
      const box = page.getByRole("complementary", { name: blogArticle.downloads.heading });
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        box.getByRole("link", { name: new RegExp(`^${seed.tool.fileName}`) }).click(),
      ]);
      expect(download.suggestedFilename()).toBe(seed.tool.fileName);
      expect(await download.failure()).toBeNull();
      await box.getByRole("link", { name: blogArticle.downloads.toolsLink }).click();
      await expect(page).toHaveURL(/\/tools\/$/);
    });

    test("タブは「すべて」と、公開記事が 1 本以上あるカテゴリだけを、決めた並び（経営と業務改善 → 福祉・介護の事業所 → 現場の仕組みとツール）で出す", async ({
      page,
      seed,
    }) => {
      // 期待値は開発の Strapi の公開記事から作る（種の記事のほかの検証用の記事のカテゴリによって、出るタブが変わる）
      const res = await strapiContent<{ data?: { category?: { slug?: string } | null }[] }>(
        "articles?status=published&pagination[pageSize]=100&fields[0]=slug&populate[category][fields][0]=slug",
      );
      expect(res.status, "開発の Strapi の公開記事を読めた").toBe(200);
      const used = new Set((res.json?.data ?? []).map((a) => a.category?.slug));
      // 種の記事のカテゴリ（現場の仕組みとツール・経営と業務改善）は必ず出る
      expect(used.has(seed.adoption.categorySlug) && used.has(seed.issues.categorySlug)).toBe(true);
      const expected = [ALL_CATEGORIES_LABEL, ...BLOG_CATEGORIES.filter((c) => used.has(c.slug)).map((c) => c.label)];
      await page.goto("/blog/");
      const tabs = page.getByRole("navigation", { name: "カテゴリ" }).getByRole("link");
      await expect(tabs).toHaveText(expected);
      // 記事の無いカテゴリのページは作らない（404）
      for (const c of BLOG_CATEGORIES.filter((c) => !used.has(c.slug))) {
        const response = await page.goto(`/blog/category/${c.slug}/`);
        expect(response?.status(), `${c.slug} のページ`).toBe(404);
      }
    });

    // 2026-12-20（U2）: タブとページ送りは、ヒーローとタブを残して一覧（件数・記事の行・ページ送り）だけを入れ替える（page-transition の list。lib/partial.ts）。
    // 以前はページ全体を入れ替えた（ヒーローの描き直し・先頭へのスクロール）ので、URL と絞り込みだけを見ていた
    test("カテゴリのタブは、ヒーローとタブを同じ要素のまま残し、一覧だけをそのカテゴリの記事に替える。head は行き先のもの。フォーカスは一覧、件数を status で知らせる。戻るで元の一覧", async ({
      page,
      seed,
    }) => {
      const label = category(seed.adoption.categorySlug).label;
      const categoryPath = `/blog/category/${seed.adoption.categorySlug}/`;
      await page.goto("/blog/");
      const tabs = page.getByRole("navigation", { name: "カテゴリ" });
      const main = page.getByRole("main");
      const list = page.locator("[data-blog-list]");
      const status = page.locator("[data-nav-status]");
      await expect(main.getByRole("link", { name: seed.issues.title })).toBeVisible();
      await expect(status).toHaveText("");
      // タブを画面の中ほどに置く（押した後に、タブとその上のヒーローが動かないことを見る）
      await page.evaluate(() => {
        const nav = document.querySelector('nav[aria-label="カテゴリ"]')!;
        window.scrollTo({ top: nav.getBoundingClientRect().top + window.scrollY - 300, behavior: "instant" });
      });
      // 押す前の要素を握っておく（同じ要素のまま残るか・入れ替わるかを比べる）
      const before = await page.evaluate(() => {
        const w = window as unknown as Record<string, Element | null>;
        w.__hero = document.querySelector("main [data-place]");
        w.__h1 = document.querySelector("main h1");
        w.__tabs = document.querySelector('nav[aria-label="カテゴリ"]');
        w.__list = document.querySelector("[data-blog-list]");
        return { tabsTop: w.__tabs!.getBoundingClientRect().top, scrollY: window.scrollY };
      });

      await tabs.getByRole("link", { name: label }).click();
      await expect(page).toHaveURL(new RegExp(`${categoryPath}$`));
      await expect(tabs.getByRole("link", { name: label })).toHaveAttribute("aria-current", "page");
      await expect(tabs.getByRole("link", { name: "すべて" })).not.toHaveAttribute("aria-current", /.*/);
      // 一覧は行き先の記事
      await expect(main.getByRole("link", { name: seed.adoption.title })).toBeVisible();
      await expect(main.getByRole("link", { name: seed.issues.title })).toHaveCount(0);
      // ヒーロー（3D の場所・h1）とタブは同じ要素のまま、一覧の領域は新しい要素
      const kept = await page.evaluate(() => {
        const w = window as unknown as Record<string, Element | null>;
        return {
          hero: w.__hero === document.querySelector("main [data-place]") && w.__hero!.isConnected,
          h1: w.__h1 === document.querySelector("main h1"),
          tabs: w.__tabs === document.querySelector('nav[aria-label="カテゴリ"]'),
          listReplaced: w.__list !== document.querySelector("[data-blog-list]") && !w.__list!.isConnected,
          tabsTop: w.__tabs!.getBoundingClientRect().top,
          // 残す印（persist）は入れ替えの後に外れている
          marks: document.querySelectorAll('[data-astro-transition-persist^="nav-keep:"]').length,
        };
      });
      expect(kept).toMatchObject({ hero: true, h1: true, tabs: true, listReplaced: true, marks: 0 });
      // タブは画面の同じ位置のまま（先頭へスクロールしない）
      expect(Math.abs(kept.tabsTop - before.tabsTop)).toBeLessThanOrEqual(2);
      // head は行き先のページのもの（canonical・title は直接開いたときと同じ）
      const headOf = () =>
        page.evaluate(() => ({
          title: document.title,
          canonical: document.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? null,
          jsonLd: [...document.querySelectorAll('script[type="application/ld+json"]')].map((el) => el.textContent ?? "").sort(),
        }));
      const swappedHead = await headOf();
      expect(swappedHead.canonical ?? "").toMatch(new RegExp(`${categoryPath}$`));
      expect(swappedHead.title).toContain(label);
      // フォーカスは一覧の領域。件数の文（一覧の頭）を status で知らせる
      await expect(list).toBeFocused();
      const countText = (await page.locator("[data-blog-count]").textContent())?.trim() ?? "";
      expect(countText).toContain(label);
      await expect(status).toHaveText(countText);

      // 戻る: 元の一覧に戻る（ヒーローとタブは同じ要素のまま）
      await page.goBack();
      await expect(page).toHaveURL(/\/blog\/$/);
      await expect(main.getByRole("link", { name: seed.issues.title })).toBeVisible();
      await expect(tabs.getByRole("link", { name: "すべて" })).toHaveAttribute("aria-current", "page");
      await expect(list).toBeFocused();
      const allCount = (await page.locator("[data-blog-count]").textContent())?.trim() ?? "";
      await expect(status).toHaveText(allCount);
      const back = await page.evaluate(() => {
        const w = window as unknown as Record<string, Element | null>;
        return {
          hero: w.__hero === document.querySelector("main [data-place]"),
          tabs: w.__tabs === document.querySelector('nav[aria-label="カテゴリ"]'),
        };
      });
      expect(back).toEqual({ hero: true, tabs: true });

      // 直接開いた行き先のページと、入れ替えた head が同じ
      await page.goto(categoryPath);
      expect(await headOf()).toEqual(swappedHead);
      await expect(status).toHaveText("");
    });

    test("ブログの一覧どうしの移動は中身を溶かさない（演出は list）。1 回の移動で pushState は 1 回", async ({
      page,
      seed,
    }) => {
      await page.addInitScript(() => {
        const w = window as unknown as { __modes: string[]; __push: string[] };
        w.__modes = [];
        w.__push = [];
        document.addEventListener("astro:before-preparation", () => {
          queueMicrotask(() => w.__modes.push(`${document.documentElement.getAttribute("data-nav")}|${document.documentElement.hasAttribute("data-nav-out")}`));
        });
        const push = history.pushState.bind(history);
        history.pushState = (data, unused, url) => {
          w.__push.push(new URL(String(url ?? location.href), location.href).pathname);
          push(data, unused, url);
        };
      });
      await page.goto("/blog/");
      await page
        .getByRole("navigation", { name: "カテゴリ" })
        .getByRole("link", { name: category(seed.adoption.categorySlug).label })
        .click();
      await expect(page.locator("[data-blog-list]")).toBeFocused();
      expect(await page.evaluate(() => (window as unknown as { __modes: string[] }).__modes)).toEqual(["list|false"]);
      expect(await page.evaluate(() => (window as unknown as { __push: string[] }).__push)).toEqual([
        `/blog/category/${seed.adoption.categorySlug}/`,
      ]);
    });

    // 2026-12-20（U5。U2 のレビューの Minor 4）: ページ送りでの部分の入れ替えと、進むの試験が無かった。
    // 開発の Strapi には種の公開記事 3 本（adoption・issues・tool）のほかに検証用の記事（verify-*。10 本）があり、1 ページ 9 本なので /blog/ は 2 ページになる（足りなければ落とす）
    test("ページ送りは、ヒーローとタブを残して一覧だけを替え、タブ（一覧の先頭）をヘッダーの下に置く。戻る・進むでも一覧だけが替わる", async ({
      page,
    }) => {
      await page.goto("/blog/");
      const pager = page.getByRole("navigation", { name: "ページ送り" });
      // 2026-12-20（U5 の修正 1 回目。U5 のレビューの M-4）: 黙って飛ばさない。記事が足りずページ送りが無いときは、理由を書いて落とす
      expect(
        await pager.count(),
        "ページ送りが無い: 開発の Strapi の公開記事が 9 本以下。検証用の記事（verify-* の 10 本）が消えたなら、戻すか global-setup で 10 本以上を作る",
      ).toBe(1);
      const tabs = page.getByRole("navigation", { name: "カテゴリ" });
      const list = page.locator("[data-blog-list]");
      const status = page.locator("[data-nav-status]");
      const titles = async () => (await page.locator("[data-blog-list] h2").allTextContents()).map((t) => t.trim());
      const firstPage = await titles();
      await page.evaluate(() => {
        const w = window as unknown as Record<string, Element | null>;
        w.__hero = document.querySelector("main [data-place]");
        w.__tabs = document.querySelector('nav[aria-label="カテゴリ"]');
        w.__list = document.querySelector("[data-blog-list]");
      });
      // 一覧の下のページ送りを押す（このときタブは画面の外）
      const next = pager.getByRole("link", { name: "2", exact: true });
      await next.scrollIntoViewIfNeeded();
      expect(await tabs.evaluate((el) => el.getBoundingClientRect().bottom < 0), "押す前のタブは画面の外").toBe(true);
      await next.click();
      await expect(page).toHaveURL(/\/blog\/page\/2\/$/);
      await expect(list).toBeFocused();
      await expect(pager.getByRole("link", { name: "2", exact: true })).toHaveAttribute("aria-current", "page");
      const secondPage = await titles();
      expect(secondPage.length).toBeGreaterThan(0);
      expect(secondPage.filter((t) => firstPage.includes(t)), "2 ページ目は別の記事").toEqual([]);
      const kept = await page.evaluate(() => {
        const w = window as unknown as Record<string, Element | null>;
        const html = getComputedStyle(document.documentElement);
        return {
          hero: w.__hero === document.querySelector("main [data-place]") && w.__hero!.isConnected,
          tabs: w.__tabs === document.querySelector('nav[aria-label="カテゴリ"]'),
          listReplaced: w.__list !== document.querySelector("[data-blog-list]") && !w.__list!.isConnected,
          tabsTop: w.__tabs!.getBoundingClientRect().top,
          headerOffset: Number.parseFloat(html.scrollPaddingTop) || 0,
        };
      });
      expect(kept).toMatchObject({ hero: true, tabs: true, listReplaced: true });
      // 押す前にタブが見えていなかったので、一覧の先頭（タブ）をヘッダーの下に置く（partialScrollTop の 2 つ目の場合）
      expect(Math.abs(kept.tabsTop - kept.headerOffset)).toBeLessThanOrEqual(2);
      const count2 = (await page.locator("[data-blog-count]").textContent())?.trim() ?? "";
      await expect(status).toHaveText(count2);

      // 戻る → 進む: どちらも一覧だけが替わり、フォーカスは一覧、件数を知らせる。
      // URL は履歴の移動ですぐ替わり、一覧の入れ替えはその後（行き先を読んでから）なので、一覧の中身が替わるまで待つ
      await page.goBack();
      await expect(page).toHaveURL(/\/blog\/$/);
      await expect.poll(titles).toEqual(firstPage);
      await expect(list).toBeFocused();
      await page.goForward();
      await expect(page).toHaveURL(/\/blog\/page\/2\/$/);
      await expect.poll(titles).toEqual(secondPage);
      await expect(list).toBeFocused();
      await expect(status).toHaveText(count2);
      const forward = await page.evaluate(() => {
        const w = window as unknown as Record<string, Element | null>;
        return {
          hero: w.__hero === document.querySelector("main [data-place]"),
          tabs: w.__tabs === document.querySelector('nav[aria-label="カテゴリ"]'),
        };
      });
      expect(forward).toEqual({ hero: true, tabs: true });
    });

    // 2026-12-20（U5 の修正 1 回目。U5 のレビューの M-3）: 行き先の一覧が短いと、スクロールの値が文書の高さで頭打ちになりタブが下へずれた。
    // 押した移動（restorePartialScroll）と戻る・進む（restoreTraverseShortfall）の両方で、一覧の領域の min-height に足りない分を足す。
    // 画面を縦に高く（2700px）して、種の記事の少ないカテゴリを短い一覧にする（足したことを min-height で確かめ、条件が作れていなければ落とす）。
    // 1440×2700 の実測（2026-12-28。種の公開記事 3 本）: タブの文書の上端 2972px、/blog/ の文書 6090px、「現場の仕組みとツール」の一覧（種の adoption・tool を含む 4 本）の文書 5423px
    test("行き先の一覧が短くても、タブの位置を保つ（押した移動でも、戻る・進むでも）", async ({ page, seed }) => {
      await page.setViewportSize({ width: 1440, height: 2700 });
      await page.goto("/blog/");
      const tabs = page.getByRole("navigation", { name: "カテゴリ" });
      const list = page.locator("[data-blog-list]");
      const facts = () =>
        page.evaluate(() => ({
          tabsTop: document.querySelector('nav[aria-label="カテゴリ"]')!.getBoundingClientRect().top,
          minHeight: document.querySelector<HTMLElement>("[data-nav-focus]")!.style.minHeight,
        }));
      // タブをヘッダーの下に置く（このときの保ちたい位置が、短い一覧の文書では届かない）
      await page.evaluate(() => {
        const nav = document.querySelector('nav[aria-label="カテゴリ"]')!;
        const pad = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
        window.scrollTo({ top: nav.getBoundingClientRect().top + window.scrollY - pad - 8, behavior: "instant" });
      });
      const before = (await facts()).tabsTop;
      const shortLabel = category(seed.adoption.categorySlug).label;
      await tabs.getByRole("link", { name: shortLabel }).click();
      await expect(page).toHaveURL(new RegExp(`/blog/category/${seed.adoption.categorySlug}/$`));
      await expect(list).toBeFocused();
      const shortCount = await page.locator("[data-blog-list] h2").count();
      const pushed = await facts();
      expect(pushed.minHeight, "短い一覧で高さを補った（この試験の条件。補っていなければ条件が作れていない）").not.toBe("");
      // 位置は描画が落ち着いた後で比べる（3D の層は page-load で枠へ戻る。Cookie のバナーの高さは入れ替えに持ち越すので、最初の描画の後に文書は縮まない。U5 の修正 2 回目）
      await expect.poll(async () => Math.abs((await facts()).tabsTop - before), { message: "押した移動の後のタブの位置" }).toBeLessThanOrEqual(2);
      // 長い一覧へ移ってから戻る（入れ替えた領域ごと足した高さは消えている）
      await tabs.getByRole("link", { name: "すべて" }).click();
      await expect(page).toHaveURL(/\/blog\/$/);
      await expect(tabs.getByRole("link", { name: "すべて" })).toHaveAttribute("aria-current", "page");
      // タブの aria-current は入れ替えの前に写る（data-nav-sync）。一覧の中身が替わるまで待ってから測る（フォーカスは前の一覧のまま当たっているので目印にならない）
      await expect.poll(() => page.locator("[data-blog-list] h2").count()).toBeGreaterThan(shortCount);
      await expect.poll(async () => Math.abs((await facts()).tabsTop - before), { message: "長い一覧の後のタブの位置" }).toBeLessThanOrEqual(2);
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`/blog/category/${seed.adoption.categorySlug}/$`));
      await expect(tabs.getByRole("link", { name: shortLabel })).toHaveAttribute("aria-current", "page");
      await expect.poll(() => page.locator("[data-blog-list] h2").count()).toBe(shortCount);
      await expect(list).toBeFocused();
      const back = await facts();
      expect(back.minHeight, "戻るでも短い一覧の高さを補った").not.toBe("");
      await expect.poll(async () => Math.abs((await facts()).tabsTop - before), { message: "戻るの後のタブの位置" }).toBeLessThanOrEqual(2);
    });

    // 2026-12-20（U5 の修正 2 回目。修正 1 回目のレビューの N-1）: 修正 1 回目は入れ替えの後 2 秒のあいだ位置を保ち直し（holdPartialScroll）、
    // 入力のイベント（wheel・touchstart・keydown・pointerdown）を出さないスクロールまで引き戻していた。スクリーンリーダーの仮想カーソル・
    // VoiceOver や TalkBack のスワイプ・音声操作・ページ内検索が動かしたスクロールがこれに当たる。同じく入力のイベントを出さない window.scrollTo で動かし、
    // 前の保つ長さ（2 秒）を過ぎても、その位置のまま残ることを確かめる（短い一覧で、足した高さでやっと届く位置にいる、いちばん引き戻されやすい場合）
    test("一覧だけの入れ替えの後、入力でないスクロール（支援技術・ページ内検索と同じく入力のイベントを出さない）を引き戻さない", async ({ page, seed }) => {
      await page.setViewportSize({ width: 1440, height: 2700 });
      await page.goto("/blog/");
      await page.evaluate(() => {
        const nav = document.querySelector('nav[aria-label="カテゴリ"]')!;
        const pad = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
        window.scrollTo({ top: nav.getBoundingClientRect().top + window.scrollY - pad - 8, behavior: "instant" });
      });
      await page
        .getByRole("navigation", { name: "カテゴリ" })
        .getByRole("link", { name: category(seed.adoption.categorySlug).label })
        .click();
      await expect(page).toHaveURL(new RegExp(`/blog/category/${seed.adoption.categorySlug}/$`));
      // フォーカスが一覧へ移った（page-load の後）。修正 1 回目なら、ここから 2 秒のあいだ位置を保ち直していた
      await expect(page.locator("[data-blog-list]")).toBeFocused();
      expect(
        await page.evaluate(() => document.querySelector<HTMLElement>("[data-nav-focus]")!.style.minHeight),
        "短い一覧で高さを補った（この試験の条件。補っていなければ条件が作れていない）",
      ).not.toBe("");
      // 上へ 300px 動かし、2.5 秒のあいだ 100ms ごとに位置を見る（下へは、足した高さでもう頭打ちなので動かせない）
      const drift = await page.evaluate(async () => {
        const target = Math.max(0, window.scrollY - 300);
        window.scrollTo({ top: target, behavior: "instant" });
        const seen: number[] = [];
        for (let i = 0; i < 25; i++) {
          await new Promise((resolve) => window.setTimeout(resolve, 100));
          seen.push(Math.round(window.scrollY - target));
        }
        return { target, seen };
      });
      expect(drift.target, "動かす先が文書の頭より下（この試験の条件）").toBeGreaterThan(0);
      expect(drift.seen.filter((d) => Math.abs(d) > 1), "動かした位置からずれた（引き戻された）時点").toEqual([]);
    });

    // 入れ替えの後のスクロールの位置（純粋な関数。page を使わない）。置き場は U2 のレビューの Minor 4 の指示どおりこの spec
    test("partialScrollTop: タブが見えていればその位置のまま、見えていなければヘッダーの下。0 より上へ行かない", () => {
      const base = { anchorDocTop: 1200, viewportHeight: 900, headerOffset: 80 };
      // 見えていた（ヘッダーの下〜画面の下端）: 押す前と同じ画面の位置に戻す
      expect(partialScrollTop({ ...base, anchorTop: 300 })).toBe(900);
      expect(partialScrollTop({ ...base, anchorTop: 80 })).toBe(1120);
      expect(partialScrollTop({ ...base, anchorTop: 899 })).toBe(301);
      // 見えていなかった（ヘッダーに隠れていた・画面の下・測れなかった）: ヘッダーの下に置く
      for (const anchorTop of [79, -400, 900, 2000, null]) expect(partialScrollTop({ ...base, anchorTop }), String(anchorTop)).toBe(1120);
      // 文書の頭より上へは行かない
      expect(partialScrollTop({ ...base, anchorDocTop: 100, anchorTop: 600 })).toBe(0);
      expect(partialScrollTop({ ...base, anchorDocTop: 30.4, anchorTop: null })).toBe(0);
      // 小数は丸める
      expect(partialScrollTop({ ...base, anchorDocTop: 1200.6, anchorTop: 300 })).toBe(901);
    });

    // 2026-12-20（U5。U2 のレビューの Minor 6）: 行き先の一覧が短いと、スクロールの値が文書の高さで頭打ちになりタブが下へずれた。足りない分だけ一覧の領域を高くする
    test("partialShortfall: 保ちたい位置まで届かないときだけ、足りない高さ（切り上げ）を返す", () => {
      expect(partialShortfall({ top: 900, documentHeight: 3000, viewportHeight: 900 })).toBe(0);
      expect(partialShortfall({ top: 2100, documentHeight: 3000, viewportHeight: 900 })).toBe(0);
      expect(partialShortfall({ top: 2101, documentHeight: 3000, viewportHeight: 900 })).toBe(1);
      expect(partialShortfall({ top: 2500.2, documentHeight: 3000, viewportHeight: 900 })).toBe(401);
      // 文書の頭はいつでも届く（画面より短い文書でも足さない）。画面より短い文書で下へ送るときは、位置 ＋ 画面の高さまで足す
      expect(partialShortfall({ top: 0, documentHeight: 400, viewportHeight: 900 })).toBe(0);
      expect(partialShortfall({ top: 100, documentHeight: 400, viewportHeight: 900 })).toBe(600);
    });

    test("顕在（企画のキーワードの intent_code が explicit）の記事は、記事中と記事末に無料相談の CTA を出す", async ({
      page,
      seed,
    }) => {
      await page.goto(`/blog/${seed.adoption.slug}/`);
      await expect(page.getByTestId("consult_article_inline")).toHaveText(
        blogArticle.inlineCta.consult.button,
      );
      await expect(page.getByTestId("consult_article_end")).toHaveText(
        blogArticle.endCta.consultBanner.button,
      );
      await expect(page.getByTestId("dl_article_inline")).toHaveCount(0);
    });

    test("企画の結ばれていない記事は潜在に倒し、無料相談の CTA を出さず、無料 DL の CTA を出す", async ({
      page,
      seed,
    }) => {
      await page.goto(`/blog/${seed.issues.slug}/`);
      await expect(page.getByTestId("dl_article_inline")).toHaveText(
        blogArticle.inlineCta.sourceDownload.button,
      );
      await expect(page.getByTestId("consult_article_inline")).toHaveCount(0);
      await expect(page.getByTestId("consult_article_end")).toHaveCount(0);
    });
  });

  test.describe("異常系", () => {
    test("入力: 公開していない下書きは、一覧にもカテゴリにも出ず、URL を直接開いても 404 になる", async ({
      page,
      seed,
    }) => {
      await page.goto("/blog/");
      await expect(
        page.getByRole("main").getByRole("link", { name: seed.adoption.title }),
      ).toBeVisible();
      await expect(
        page.getByRole("main").getByRole("link", { name: seed.draft.title }),
      ).toHaveCount(0);

      await page.goto(`/blog/category/${seed.draft.categorySlug}/`);
      await expect(
        page.getByRole("main").getByRole("link", { name: seed.draft.title }),
      ).toHaveCount(0);

      const response = await page.goto(`/blog/${seed.draft.slug}/`);
      expect(response?.status()).toBe(404);
    });

    test("入力: 存在しない記事の slug は 404 になる", async ({
      page,
      seed,
    }) => {
      const response = await page.goto(`/blog/${seed.runId}-no-such-article/`);
      expect(response?.status()).toBe(404);
    });

    test.describe("JS なし", () => {
      test.use({ javaScriptEnabled: false });

      test("入力: JS が無いときも、カテゴリのタブは普通のリンクでそのカテゴリの一覧を開く", async ({ page, seed }) => {
        await page.goto("/blog/");
        await page
          .getByRole("navigation", { name: "カテゴリ" })
          .getByRole("link", { name: category(seed.adoption.categorySlug).label })
          .click();
        await expect(page).toHaveURL(new RegExp(`/blog/category/${seed.adoption.categorySlug}/$`));
        await expect(page.getByRole("main").getByRole("link", { name: seed.adoption.title })).toBeVisible();
        await expect(page.getByRole("main").getByRole("link", { name: seed.issues.title })).toHaveCount(0);
      });
    });
  });
});
