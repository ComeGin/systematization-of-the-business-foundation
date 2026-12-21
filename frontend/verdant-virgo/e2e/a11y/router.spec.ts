// ページ移動（Astro の ClientRouter。page-transition モジュールの Router）の検査。設計書 §6.5・§6.7、計画書の Task 3。
//   - 入れ替えで <html> の属性（時間帯・3D の状態・ヘッダーの地）が消えない（Review Focus 2）
//   - ページではないリンク（ページ内・ダウンロード・外部・別タブ・mailto・tel）は Router が扱わない（Review Focus 4）
//   - 移ったあとのフォーカスは行き先の main h1（無ければ #main）。head（title・description・canonical・JSON-LD・robots）も入れ替わる
//   - 1 回の移動で pushState は 1 回だけ（GA4 の「ブラウザの履歴の変更」・PostHog の history_change がページビューを数える元）
//   - 何度移っても、スキップリンクで #main へ移れる
// 移動の前後で文書は同じなので、数はページの window に置く（addInitScript は最初の読み込みで 1 回だけ入る）。
import { gunzipSync } from "node:zlib";
import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { audit, brief, open } from "./axe";
import { NOT_FOUND_ROUTE } from "./routes";
import { orbitState, scrollToOrbit, settleTip, tipState } from "../support/loop-orbit";
import { TOP } from "../../src/modules/site-content/top";

type RouterLog = {
  /** astro:before-preparation の回数（Router が移動を引き受けた回数） */
  prep: number;
  /** astro:page-load の回数（最初の読み込みを含む） */
  loads: number;
  /** 移り始めの演出（Router が付けた data-nav）と、中身を溶かしているか（data-nav-out）。"list|false" の形（2026-12-20 の U2） */
  modes: string[];
  /** pushState の行き先の pathname */
  push: string[];
  /** replaceState の前後の pathname */
  replace: { before: string; after: string }[];
};

/** Router のイベントと history の呼び出しを数える。ページを開く前に入れる */
async function watchRouter(page: Page) {
  await page.addInitScript(() => {
    const log: RouterLog = { prep: 0, loads: 0, modes: [], push: [], replace: [] };
    (window as unknown as { __router: RouterLog }).__router = log;
    document.addEventListener("astro:before-preparation", () => {
      log.prep += 1;
      // Router の印は同じ before-preparation の後の聞き手が付けるので、少し後に読む
      queueMicrotask(() => {
        const root = document.documentElement;
        log.modes.push(`${root.getAttribute("data-nav")}|${root.hasAttribute("data-nav-out")}`);
      });
    });
    document.addEventListener("astro:page-load", () => {
      log.loads += 1;
    });
    const toPath = (url?: string | URL | null) =>
      new URL(url ?? location.href, location.href).pathname;
    const push = history.pushState.bind(history);
    history.pushState = (data, unused, url) => {
      log.push.push(toPath(url));
      push(data, unused, url);
    };
    const replace = history.replaceState.bind(history);
    history.replaceState = (data, unused, url) => {
      log.replace.push({ before: location.pathname, after: toPath(url) });
      replace(data, unused, url);
    };
  });
}

const readLog = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __router: RouterLog }).__router,
  ) as Promise<RouterLog>;

/**
 * main の先頭にリンクを足して押し、Router の移動が終わる（astro:page-load）まで待つ。
 * 端末によってヘッダー・フッターのリンクの見え方（メニューの中・同意バナーの下）が違うので、押す場所をそろえる。
 */
async function go(page: Page, href: string) {
  const before = (await readLog(page)).loads;
  await page.evaluate((to) => {
    const link = document.createElement("a");
    link.href = to;
    link.textContent = `移動の検査: ${to}`;
    link.dataset.routerTest = "";
    document.querySelector("main")?.prepend(link);
  }, href);
  await page.locator("a[data-router-test]").first().click();
  await page.waitForFunction(
    (n) =>
      (window as unknown as { __router?: RouterLog }).__router !== undefined &&
      (window as unknown as { __router: RouterLog }).__router.loads > n,
    before,
    { timeout: 15_000 },
  );
  await expect(page).toHaveURL(new RegExp(`${href.replace(/[?]/g, "\\?")}$`));
}

/** PostHog に送ったイベント（名前と page_path だけ） */
type Captured = { event: string; cta_id?: string; page_path?: string };

/**
 * PostHog への送信を捕まえて数える（外へは出さない）。posthog-js は gzip か、
 * base64 の data= か、素の JSON で送るので、どれでも読めるようにする。fixture の「解析のホストは止める」より先に効く（page の route）。
 */
async function capturePosthog(page: Page): Promise<Captured[]> {
  const events: Captured[] = [];
  await page.route(
    (url) => /(^|\.)posthog\.com$/.test(url.hostname),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const body = request.postDataBuffer();
      if (body && /^\/(i\/v0\/)?(e|batch)\/?$/.test(url.pathname)) {
        let text: string;
        // gzip は先頭の 2 バイト（1f 8b）で見分ける（posthog-js 1.438 は compression の印を URL に付けずに gzip で送る）
        if (body[0] === 0x1f && body[1] === 0x8b)
          text = gunzipSync(body).toString("utf8");
        else {
          text = body.toString("utf8");
          if (text.startsWith("data="))
            text = Buffer.from(
              decodeURIComponent(text.slice(5)),
              "base64",
            ).toString("utf8");
        }
        try {
          const parsed = JSON.parse(text) as
            | { event: string; properties?: Record<string, string> }
            | { event: string; properties?: Record<string, string> }[]
            | {
                batch: { event: string; properties?: Record<string, string> }[];
              };
          const list = Array.isArray(parsed)
            ? parsed
            : "batch" in parsed
              ? parsed.batch
              : [parsed];
          for (const item of list)
            events.push({
              event: item.event,
              cta_id: item.properties?.cta_id,
              page_path: item.properties?.page_path,
            });
        } catch {
          // 読めない送信（flags など）は数えない
        }
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: "{}",
      });
    },
  );
  return events;
}

/** 検査で比べる head の中身 */
const readHead = (page: Page) =>
  page.evaluate(() => ({
    title: document.title,
    description:
      document
        .querySelector('meta[name="description"]')
        ?.getAttribute("content") ?? null,
    canonical:
      document.querySelector('link[rel="canonical"]')?.getAttribute("href") ??
      null,
    robots:
      document.querySelector('meta[name="robots"]')?.getAttribute("content") ??
      null,
    jsonLd: [...document.querySelectorAll('script[type="application/ld+json"]')]
      .map((el) => el.textContent ?? "")
      .sort(),
  }));

test.describe("ページ移動（ClientRouter）", () => {
  test.beforeEach(async ({ page }) => {
    await watchRouter(page);
    // ヒーローのアトリエ（3D）は止めて開く（移動の検査に関係なく、機械の負荷を下げる）
    await page.addInitScript(() => {
      try {
        sessionStorage.setItem("motion:atelier", "paused");
      } catch {}
    });
  });

  test.describe("正常系", () => {
    test("root attributes survive swap: 時間帯・data-stage・data-header-tone が移動の前後で同じ", async ({
      page,
    }) => {
      await open(page, "/");
      const html = page.locator("html");
      const phase = await html.getAttribute("data-atelier-phase");
      expect(phase, "トップで時間帯が付いている").toBeTruthy();
      // data-stage（Task 4 の 3D の状態）と data-header-tone（Task 6。章の面の見張りが付ける）は、章の面がまだ無いので、ここで付けてから移る。
      // data-header-tone は入れ替えの直後（astro:after-swap）に持ち越されていることを見る。その後の page-load で、章の面の無いページの見張りが外す
      await page.evaluate(() => {
        document.documentElement.dataset.stage = "live";
        document.documentElement.dataset.headerTone = "night";
        document.addEventListener(
          "astro:after-swap",
          () => {
            (
              window as unknown as { __toneAfterSwap?: string | null }
            ).__toneAfterSwap =
              document.documentElement.getAttribute("data-header-tone");
          },
          { once: true },
        );
      });
      // 行き先は章の面（[data-tone]）の無いページ（2026-12-20 の最終レビューの直し 22。台帳 75。料金には Task 11 で章が入ったので、アクセシビリティ方針へ替えた）
      await go(page, "/accessibility/");
      await expect(html).toHaveAttribute("data-atelier-phase", phase!);
      await expect(html).toHaveAttribute("data-stage", "live");
      expect(
        await page.evaluate(
          () =>
            (window as unknown as { __toneAfterSwap?: string | null })
              .__toneAfterSwap,
        ),
        "入れ替えの直後に data-header-tone が持ち越されている",
      ).toBe("night");
      // 章の面（[data-tone]）が無いページでは、見張りが前のページの段階を外してヘッダーを今までの見た目に戻す
      await expect(html).not.toHaveAttribute("data-header-tone", /.*/);
      // 行き先の <html> の属性（lang・data-motion-zone）は行き先のものになる
      await expect(html).toHaveAttribute("lang", "ja");
      expect((await readLog(page)).prep).toBe(1);
    });

    test("non-page links bypass router: ページ内・/files/・外部・別タブ・mailto・tel は Router が扱わない", async ({
      page,
    }) => {
      await open(page, "/");
      // ソースの無料 DL の CTA（source_dl）は、すべて Router を通らない印を持つ（押すと zip を開いて無料相談へ移る。lib/redirect.ts）
      const dl = page.locator('a[data-cta-type="source_dl"]');
      expect(await dl.count()).toBeGreaterThan(0);
      expect(
        await dl.evaluateAll(
          (els) =>
            els.filter((el) => !el.hasAttribute("data-astro-reload")).length,
        ),
        "data-astro-reload の無い source_dl の CTA",
      ).toBe(0);

      // 押したあと実際には移らない（Router は document で先に判断するので、window の bubbling で止めても判断に影響しない）
      await page.evaluate(() => {
        window.addEventListener("click", (event) => {
          if ((event.target as Element | null)?.closest("a[data-bypass-test]"))
            event.preventDefault();
        });
        const main = document.querySelector("main")!;
        const add = (label: string, attrs: Record<string, string>) => {
          const link = document.createElement("a");
          link.textContent = label;
          link.dataset.bypassTest = label;
          for (const [key, value] of Object.entries(attrs))
            link.setAttribute(key, value);
          main.prepend(link);
        };
        // 記事のファイル（ArticleBlocks.astro）と同じ形
        add("files", {
          href: "/files/abc123/manual.pdf",
          download: "manual.pdf",
          "data-astro-reload": "",
        });
        add("external", { href: "https://example.com/" });
        add("blank", { href: "/pricing/", target: "_blank", rel: "noopener" });
        add("mailto", { href: "mailto:info@example.com" });
        add("tel", { href: "tel:0000000000" });
      });
      for (const label of ["files", "external", "blank", "mailto", "tel"]) {
        await page.locator(`a[data-bypass-test="${label}"]`).click();
      }
      // ページ内のリンク（#source-dl）は、同じページの中で移るだけ
      const inPage = page.locator('a[href="#source-dl"]').first();
      await inPage.evaluate((el) => (el as HTMLElement).click());
      await page.waitForTimeout(500);
      expect((await readLog(page)).prep).toBe(0);
      await expect(page).toHaveURL(/\/(#source-dl)?$/);
    });

    test("focus moves to h1: リンクで移ったあと、行き先の main h1 にフォーカスがある", async ({
      page,
    }) => {
      await open(page, "/");
      await go(page, "/pricing/");
      const focused = await page.evaluate(() => {
        const el = document.activeElement;
        return {
          isMainH1: !!el && el === document.querySelector("main h1"),
          tabindex: el?.getAttribute("tabindex") ?? null,
        };
      });
      expect(focused).toEqual({ isMainH1: true, tabindex: "-1" });
    });

    test("focus moves to h1: h1 の無いページでは #main にフォーカスがある", async ({
      page,
    }) => {
      // 公開中のページはどれも h1 を持つので、Router が取る /about/ の HTML から h1 を外して確かめる
      await page.route("**/about/", async (route) => {
        const response = await route.fetch();
        const body = (await response.text()).replace(
          /<h1\b[^>]*>[\s\S]*?<\/h1>/g,
          "",
        );
        await route.fulfill({ response, body });
      });
      await open(page, "/pricing/");
      await go(page, "/about/");
      expect(await page.locator("main h1").count()).toBe(0);
      await expect(page.locator("main#main")).toBeFocused();
    });

    test("head is swapped: title・description・canonical・JSON-LD が、行き先を直接開いたときと同じ", async ({
      page,
    }) => {
      await open(page, "/");
      await go(page, "/pricing/");
      const swapped = await readHead(page);
      await open(page, "/pricing/");
      const direct = await readHead(page);
      expect(swapped).toEqual(direct);
      expect(direct.robots).toBeNull();
    });

    for (const route of ["/contact/thanks/", NOT_FOUND_ROUTE]) {
      test(`head is swapped: ${route} へ移ると robots の noindex が付く`, async ({
        page,
      }) => {
        await open(page, "/pricing/");
        await go(page, route);
        const head = await readHead(page);
        expect(head.robots ?? "").toContain("noindex");
        expect(
          await page.locator('head meta[name="robots"]').count(),
          "robots の meta は 1 つだけ",
        ).toBe(1);
      });
    }

    test("one pushState per navigation: 3 回移ると pushState は 3 回。replaceState は pathname を変えない", async ({
      page,
    }) => {
      await open(page, "/");
      await go(page, "/pricing/");
      await go(page, "/about/");
      await go(page, "/blog/");
      const log = await readLog(page);
      expect(log.push).toEqual(["/pricing/", "/about/", "/blog/"]);
      expect(log.prep).toBe(3);
      expect(log.replace.filter((r) => r.before !== r.after)).toEqual([]);
    });

    test("skip link works after navigation: 3 回移ったあとも、スキップリンクで #main へ移れる", async ({
      page,
    }) => {
      await open(page, "/");
      await go(page, "/pricing/");
      await go(page, "/about/");
      await go(page, "/blog/");
      const skip = page.locator('a[href="#main"]').first();
      await skip.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("main#main")).toBeFocused();
      expect(
        await page.locator('a[href="#main"]').count(),
        "スキップリンクは 1 つ",
      ).toBe(1);
    });
  });

  // 一覧だけの入れ替え（2026-12-20 の U2。README の「一覧だけの入れ替え」）。ブログのタブで移ると、ヒーローとタブは残り、一覧だけが替わる。
  // 例外: フォーカスは main h1 ではなく一覧の領域。件数を role="status" で知らせる。pushState は 1 回（ページビューは手で送らない）
  test.describe("一覧だけの入れ替え（ブログ）", () => {
    test.describe("正常系", () => {
      test("list swap: タブで移ると、演出は list（溶かさない）、pushState は 1 回、フォーカスは一覧の領域（h1 ではない）、status に件数。入れ替えの後も axe の違反は 0", async ({
        page,
      }, testInfo) => {
        await open(page, "/blog/");
        const href = await page
          .locator('nav[aria-label="カテゴリ"] a:not([aria-current])')
          .first()
          .getAttribute("href");
        const { result } = await audit(page, testInfo, href!, "一覧だけの入れ替えの後", async () => {
          const before = (await readLog(page)).loads;
          await page.locator(`nav[aria-label="カテゴリ"] a[href="${href}"]`).click();
          await page.waitForFunction(
            (n) => (window as unknown as { __router: RouterLog }).__router.loads > n,
            before,
            { timeout: 15_000 },
          );
          await expect(page).toHaveURL(new RegExp(`${href}$`));
          await expect(page.locator("[data-nav-status]")).not.toHaveText("");
        });
        expect(result.violation_items, brief(result.violation_items).join("\n")).toEqual([]);
        const log = await readLog(page);
        expect(log.push).toEqual([href]);
        expect(log.modes).toEqual(["list|false"]);
        await expect(page.locator("[data-blog-list]")).toBeFocused();
        await expect(page.locator("main h1")).not.toBeFocused();
        await expect(page.locator('nav[aria-label="カテゴリ"] a[aria-current="page"]')).toHaveAttribute("href", href!);
        await expect(page.locator("[data-nav-status]")).toHaveText((await page.locator("[data-blog-count]").textContent())!.trim());
        // 行き先の head（直接開いたときと同じ）
        const swapped = await readHead(page);
        await open(page, href!);
        expect(swapped).toEqual(await readHead(page));
      });
    });
  });

  // 部品のスクリプト（README の表）が、移動の後も動く（onPage で付け直す・data-astro-rerun で実行し直す）
  test.describe("部品のスクリプト", () => {
    test.describe("正常系", () => {
      test("同じページへ 2 回目に移っても、静止画（AtelierStill の inline script）に時間帯の 1 枚が入る", async ({
        page,
      }) => {
        await open(page, "/");
        await go(page, "/blog/");
        await go(page, "/pricing/");
        await go(page, "/blog/");
        const phase = await page
          .locator("html")
          .getAttribute("data-atelier-phase");
        await expect(
          page.locator("[data-atelier-still] img").first(),
        ).toHaveAttribute("src", new RegExp(`-${phase}`));
      });

      test("同意済みの訪問者が移った先でも、CTA の表示（cta_viewed）が出る", async ({
        page,
        net,
      }) => {
        void net; // 同意の記録（/v1/consent）を外へ出さない
        // posthog-js は自動のブラウザ（HeadlessChrome・webdriver）をボットと判定してイベントを捨てるので、普通の Chrome に見せる
        // （e2e/flows/support/fixtures.ts の looksHuman と同じ。送信先は capturePosthog の偽物）
        await page.addInitScript(() => {
          const ua = navigator.userAgent.replace("HeadlessChrome", "Chrome");
          Object.defineProperty(Navigator.prototype, "userAgent", {
            get: () => ua,
          });
          Object.defineProperty(Navigator.prototype, "userAgentData", {
            get: () => undefined,
          });
          Object.defineProperty(Navigator.prototype, "webdriver", {
            get: () => false,
          });
        });
        const events = await capturePosthog(page);
        // 同意して、同意の Cookie がある状態で開き直す（計測の起動は手が空くのを待つので、最初のページの page-load より後になる）
        await open(page, "/pricing/");
        await page.getByRole("button", { name: "同意する" }).click();
        await open(page, "/pricing/");
        // 画面の大きさで最初に見える CTA が違う（Mobile はヘッダーの CTA がメニューの中）ので、main の CTA を 1 つ画面に入れる
        const showCta = () =>
          page
            .locator('main [data-cta-id]:not([data-cta-view="false"]):visible')
            .first()
            .scrollIntoViewIfNeeded();
        const viewedOn = (path: string) =>
          events.filter((e) => e.event === "cta_viewed" && e.page_path === path)
            .length;
        await showCta();
        await expect
          .poll(() => viewedOn("/pricing/"), { timeout: 20_000 })
          .toBeGreaterThan(0);
        await go(page, "/about/");
        // 移った先の CTA が、行き先の page_path で出る
        await showCta();
        await expect
          .poll(() => viewedOn("/about/"), { timeout: 20_000 })
          .toBeGreaterThan(0);
        await go(page, "/blog/");
        await showCta();
        await expect
          .poll(() => viewedOn("/blog/"), { timeout: 20_000 })
          .toBeGreaterThan(0);
      });

      test("移ったあとも、Mobile のメニューが開いて閉じる（二重に付けない）", async ({
        page,
      }, testInfo) => {
        test.skip(
          testInfo.project.name !== "mobile",
          "Mobile のメニューは mobile の project だけ",
        );
        await open(page, "/");
        await go(page, "/pricing/");
        await go(page, "/about/");
        const opener = page.getByRole("button", { name: "メニューを開く" });
        await opener.click();
        await expect(page.locator("dialog#mobile-menu")).toHaveAttribute(
          "open",
          "",
        );
        await expect(opener).toHaveAttribute("aria-expanded", "true");
        await page.keyboard.press("Escape");
        await expect(page.locator("dialog#mobile-menu")).not.toHaveAttribute(
          "open",
          "",
        );
        await expect(opener).toHaveAttribute("aria-expanded", "false");
      });
    });
  });

  test.describe("異常系", () => {
    // 2026-12-20（U4 の修正 2）: トップの章 06（LoopOrbit）のスマホの吹き出しは、移動で離れて戻っても 1 つだけで、今の段にある（onPage の後始末と作り直し）
    test("入力: スマホでトップの章 06 から別のページへ移り、戻るで戻っても、吹き出しは 1 つだけで今の段（承認）にある", async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "Mobile の project で確かめる（吹き出しは幅 80rem 未満）");
      await open(page, "/");
      await scrollToOrbit(page, 0.3);
      await settleTip(page);
      expect((await tipState(page)).step).toBe(1);
      await go(page, "/pricing/");
      await expect(page.locator("[data-loop-orbit]")).toHaveCount(0);
      const loads = (await readLog(page)).loads;
      await page.goBack();
      await page.waitForFunction((n) => (window as unknown as { __router: RouterLog }).__router.loads > n, loads);
      await expect(page).toHaveURL(/\/$/);
      await expect(page.locator("[data-loop-orbit]")).toHaveAttribute("data-loop-orbit-ready", "");
      await scrollToOrbit(page, 0.5);
      await settleTip(page);
      await expect(page.locator("[data-loop-orbit-tip]")).toHaveCount(1);
      await expect(page.locator("[data-loop-orbit-lead]")).toHaveCount(1);
      const s = await orbitState(page);
      expect(s.mode).toBe("tip");
      expect(s.step).toBe("2");
      const t = await tipState(page);
      expect(t.step).toBe(2);
      expect([t.title, t.body]).toEqual([TOP.loop.steps[2].title, TOP.loop.steps[2].body]);
      expect(t.visible).toBe(true);
      expect(t.side).toBe("bottom");
      expect(t.tip.top, "輪の下の帯").toBeGreaterThanOrEqual(t.dial.bottom - 0.5);
    });

    test("入力: 戻るボタンで前のページへ戻ると、移動の前の h1 と head に戻る", async ({
      page,
    }) => {
      await open(page, "/");
      const top = await readHead(page);
      await go(page, "/pricing/");
      const loads = (await readLog(page)).loads;
      await page.goBack();
      await page.waitForFunction(
        (n) =>
          (window as unknown as { __router: RouterLog }).__router.loads > n,
        loads,
      );
      await expect(page).toHaveURL(/\/$/);
      expect(await readHead(page)).toEqual(top);
      // 戻るは新しい履歴を積まない
      expect((await readLog(page)).push).toEqual(["/pricing/"]);
    });

    // 2026-12-20（Task 16a）: e2e/flows/walk.spec.ts の「reduced-motion では 200ms 以内に入れ替え」の時間の検査を、本番のビルド（dist の preview）へ移した。
    // dev（4324）では同じ手順で 89〜112ms に 5 回に 1 回 205ms が混ざり（機械の負荷 5〜6）、preview では 59〜125ms だった（task-16a-report.md の 3）。
    // dev の値は Vite の変換と負荷で揺れ、利用者に届く値ではないので、閾値 200ms のまま本番のビルドで測る（walk.spec は値を記録するだけ）
    test("入力: reduced-motion では歩かず（data-nav が instant）、入れ替え（after-preparation → after-swap）が 200ms 以内", async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      // 一時停止（beforeEach）で静止画になるのではなく、reduced-motion そのものの経路を通す（後から入れたものが先のものを上書きする）
      await page.addInitScript(() => {
        try {
          sessionStorage.setItem("motion:atelier", "running");
        } catch {}
        const w = window as unknown as {
          __swap: { mode: string; ms: number }[];
        };
        w.__swap = [];
        let start = 0;
        let mode = "";
        document.addEventListener("astro:after-preparation", () => {
          start = performance.now();
        });
        document.addEventListener("astro:before-swap", () => {
          mode = document.documentElement.getAttribute("data-nav") ?? "";
        });
        document.addEventListener("astro:after-swap", () => {
          w.__swap.push({ mode, ms: performance.now() - start });
        });
      });
      await open(page, "/");
      // 1 往復は暖機（行き先の CSS・スクリプトの最初の読み込み）。その後の 5 回（料金 → トップ → 料金 …）を測り、中央値を 200ms と比べる
      // （2026-12-20 の最終レビューの直し 17。1 回だけ測ると、機械の負荷で 1 回に 1 度の遅れを拾って落ちた。閾値は 200ms のまま）
      const WARMUP = ["/pricing/", "/"];
      const MEASURED = ["/pricing/", "/", "/pricing/", "/", "/pricing/"];
      for (const href of [...WARMUP, ...MEASURED]) await go(page, href);
      const swaps = await page.evaluate(
        () =>
          (window as unknown as { __swap: { mode: string; ms: number }[] })
            .__swap,
      );
      expect(swaps.map((s) => s.mode)).toEqual(
        [...WARMUP, ...MEASURED].map(() => "instant"),
      );
      const measured = swaps.slice(WARMUP.length).map((s) => s.ms);
      const sorted = [...measured].sort((a, b) => a - b);
      const ms = sorted[Math.floor(sorted.length / 2)];
      test
        .info()
        .annotations.push({ type: "swap-ms", description: ms.toFixed(1) });
      console.log(
        `[router] reduced-motion の入れ替え: 中央値 ${ms.toFixed(1)}ms（${measured.map((v) => v.toFixed(1)).join("・")}ms。暖機 ${swaps
          .slice(0, WARMUP.length)
          .map((v) => v.ms.toFixed(1))
          .join("・")}ms）`,
      );
      expect(ms, `5 回の中央値（${measured.map((v) => v.toFixed(1)).join("・")}ms）`).toBeLessThan(200);
    });
  });
});
