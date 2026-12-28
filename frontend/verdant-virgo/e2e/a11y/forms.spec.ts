// フォームの検査（計画書の検証 6。WCAG 1.3.5・3.3.1・3.3.2・4.1.3）。
// 送信は support/fixtures.ts が /form/submit をパスで差し替える（開発の Mautic に送らない）。
import { expect, test } from "../support/fixtures";
import type { Page } from "@playwright/test";
import {
  CONSULT_TEXT,
  OPTIN_TEXT,
  announceChannels,
  consultForm,
  controlsWithoutVisibleLabel,
  emailField,
  fillConsult,
  invalidWithoutDescribedError,
  optinForm,
  uniqueEmail,
} from "../support/forms";
import { liveRegionTexts } from "../support/dom";
import { capturePosthog, looksHuman } from "../support/posthog";
import { open } from "./axe";
import {
  BASE_URL,
  TOOLS_ROUTE,
  articleRoute,
  assertOptinForm,
  fileArticleRoute,
} from "./routes";
import { VALIDATION } from "../../src/modules/forms/lib/messages";
import { blogIndex } from "../../src/modules/site-content/blog";
import { contactThanks } from "../../src/modules/site-content/contact";
import { isSourceZipUrl } from "../../src/modules/source-dl/lib/release";

// 入力目的のある欄（1.3.5）。tel の欄を足したら tel も足す
const AUTOCOMPLETE: Record<string, string> = {
  company: "organization",
  lastname: "family-name",
  firstname: "given-name",
  email: "email",
};

/**
 * 同意済みの訪問者としてページを開き、PostHog に送ったイベントの名前を返す関数を返す（送信先は偽物）。
 * 同意して、同意の Cookie がある状態で開き直し、PostHog の起動（最初のページビュー）を待つ
 */
async function openWithPosthog(page: Page, route: string) {
  await looksHuman(page);
  const events = await capturePosthog(page);
  const names = () => events.map((e) => e.event);
  await open(page, route);
  await page.getByRole("button", { name: "同意する" }).click();
  await open(page, route);
  await expect.poll(names, { timeout: 20_000 }).toContain("$pageview");
  return names;
}

test.describe("無料相談のフォーム", () => {
  test.describe("正常系", () => {
    test("送信先は /form/submit?formId=…&ajax=1 で、差し替えた応答だけが使われ、完了画面へ移る", async ({
      page,
      net,
    }) => {
      await open(page, "/contact/");
      const form = await consultForm(page);
      const email = await fillConsult(form);
      await form.getByRole("button", { name: CONSULT_TEXT.submit }).click();
      await page.waitForURL(/\/contact\/thanks\/?$/, { waitUntil: "commit" });
      const sent = net.to("/form/submit");
      expect(sent).toHaveLength(1);
      expect(sent[0].method).toBe("POST");
      expect(sent[0].search).toMatch(/^\?formId=\d+&ajax=1$/);
      expect(
        new URLSearchParams(sent[0].body ?? "").get("mauticform[email]"),
      ).toBe(email);
    });

    // 2026-12-20（Task 13）: 完了画面へは ClientRouter のページ移動（文書を読み直さない）。送信中の読み上げ（SendStatusAnnouncer）は 1 回だけで、
    // 移った後に古い読み上げの文が残らない。完了画面の予約枠（BookingEmbed）は 1 つだけで、2 回目に入っても増えない
    test("送ると ClientRouter で完了画面へ移り、「送信中…」の読み上げは 1 回だけ。移った後に読み上げの文は残らず、予約枠は 1 つ（2 回目に入っても 1 つ）", async ({
      page,
    }) => {
      await open(page, "/contact/");
      const form = await consultForm(page);
      await fillConsult(form);
      // 読み上げの領域（role="status" の [data-motion="send-status"]）に入った文を、文書の中で記録する（ページ移動の後も残る）。
      // ClientRouter は移動のときに body ごと差し替えるので、差し替わらない html（documentElement）を見る（2026-12-20 の修正 1）。
      // 同じ文でも、空になってから入り直したときと、別の要素（差し替えた後の body の中）に入ったときは、もう 1 回の読み上げとして数える
      await page.evaluate(() => {
        const w = window as unknown as { __announced: string[]; __sameDocument: boolean };
        w.__announced = [];
        w.__sameDocument = true;
        let lastEl: Element | null = null;
        let lastText = "";
        new MutationObserver(() => {
          const el = [...document.querySelectorAll('[data-motion="send-status"]')].find((e) => (e.textContent ?? "").trim()) ?? null;
          const text = (el?.textContent ?? "").trim();
          if (el && (el !== lastEl || text !== lastText)) w.__announced.push(text);
          lastEl = el;
          lastText = text;
        }).observe(document.documentElement, { subtree: true, childList: true, characterData: true });
      });
      /** ClientRouter の移動が済む（歩いて移る間の data-nav-out、入れ替えの間の data-astro-transition が html から外れる）まで待つ */
      const settled = (pathname: string) =>
        page.waitForFunction((pathname) => {
          const html = document.documentElement;
          return location.pathname === pathname && !html.hasAttribute("data-nav-out") && !html.hasAttribute("data-astro-transition");
        }, pathname);
      const announced = () =>
        page.evaluate(() => {
          const w = window as unknown as { __announced?: string[]; __sameDocument?: boolean };
          return {
            sameDocument: w.__sameDocument === true,
            announced: w.__announced ?? [],
            left: [...document.querySelectorAll('[data-motion="send-status"]')].map((el) => (el.textContent ?? "").trim()).filter(Boolean),
          };
        });
      await form.getByRole("button", { name: CONSULT_TEXT.submit }).click();
      await page.waitForURL((u) => u.pathname === "/contact/thanks/");
      await settled("/contact/thanks/");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      // 移った後の body の中で読み上げが入り直すなら、少し遅れて起きる。待ってから数える
      await page.waitForTimeout(1_000);
      const after = await announced();
      expect(after.sameDocument, "ClientRouter のページ移動（文書を読み直さない）").toBe(true);
      expect(after.announced.filter((t) => t === CONSULT_TEXT.submitting)).toHaveLength(1);
      expect(after.left).toEqual([]);
      await expect(page.locator("[data-booking-state]")).toHaveCount(1);
      expect(await page.locator("#booking iframe").count()).toBeLessThanOrEqual(1);
      // 2 回目: トップへ移り、「戻る」（popstate）で完了画面へ戻る（どちらも ClientRouter の移動）。利用者が 2 回目に入る自然な経路。
      // トップの URL だけを待つ（URL の末尾の「/」だけを見ると /contact/thanks/ にも当たり、移動の途中で戻ってしまう。2026-12-20 の修正 1）
      await page.getByRole("link", { name: contactThanks.next.backButton.label }).click();
      await page.waitForURL((u) => u.pathname === "/");
      await settled("/");
      await page.goBack();
      await page.waitForURL((u) => u.pathname === "/contact/thanks/");
      await settled("/contact/thanks/");
      await expect(page.locator("[data-booking-state]")).toHaveCount(1);
      await page.waitForTimeout(1_000);
      expect(await page.locator("#booking iframe").count()).toBeLessThanOrEqual(1);
      const again = await announced();
      expect(again.sameDocument, "2 回目も ClientRouter の移動").toBe(true);
      expect(again.announced.filter((t) => t === CONSULT_TEXT.submitting), "2 回目に入っても読み上げは増えない").toHaveLength(1);
      expect(again.left).toEqual([]);
    });

    test("すべての欄に見えるラベルがある（姓・名を含む）", async ({ page }) => {
      await open(page, "/contact/");
      const form = await consultForm(page);
      expect(await controlsWithoutVisibleLabel(form)).toEqual([]);
    });

    test("入力目的のある欄に autocomplete がある（organization・family-name・given-name・email）", async ({
      page,
    }) => {
      await open(page, "/contact/");
      const form = await consultForm(page);
      for (const [name, token] of Object.entries(AUTOCOMPLETE)) {
        await expect
          .soft(form.locator(`[name="${name}"]`), name)
          .toHaveAttribute("autocomplete", token);
      }
    });

    test("文字数は、残り 20 字を超えて余っている間は読み上げず、残り 20 字以下になると読み上げる", async ({
      page,
    }) => {
      await open(page, "/contact/");
      const form = await consultForm(page);
      const message = form.getByLabel(CONSULT_TEXT.messageLabel);
      await message.fill("あ".repeat(10));
      expect(
        (await liveRegionTexts(page)).filter((t) => /2,000|残り|超/.test(t)),
        "10 字のとき",
      ).toEqual([]);
      await message.fill("あ".repeat(1985));
      await expect
        .poll(
          async () =>
            (await liveRegionTexts(page)).some((t) => /15|1,985/.test(t)),
          { message: "1,985 字のとき" },
        )
        .toBe(true);
    });
  });

  test.describe("異常系", () => {
    test("空入力: 何も入れずに送ると送信せず、最初のエラー（会社名）にフォーカスが移り、エラーが欄と結ばれる", async ({
      page,
      net,
    }) => {
      await open(page, "/contact/");
      const form = await consultForm(page);
      await form.getByRole("button", { name: CONSULT_TEXT.submit }).click();
      await expect(form.getByLabel(CONSULT_TEXT.companyLabel)).toBeFocused();
      expect(net.to("/form/submit")).toHaveLength(0);
      for (const text of [
        VALIDATION.companyRequired,
        VALIDATION.lastnameRequired,
        VALIDATION.emailRequired,
        VALIDATION.messageRequired,
        VALIDATION.privacyRequired,
      ]) {
        await expect
          .soft(form.getByText(text, { exact: true }).first())
          .toBeVisible();
      }
      expect(await invalidWithoutDescribedError(form)).toEqual([]);
    });

    test("入力: メールの形式が誤っていると、メールの欄にエラーが結ばれる", async ({
      page,
    }) => {
      await open(page, "/contact/");
      const form = await consultForm(page);
      await fillConsult(form, "not-an-email");
      await form.getByRole("button", { name: CONSULT_TEXT.submit }).click();
      const email = emailField(form);
      await expect(email).toBeFocused();
      await expect(email).toHaveAttribute("aria-invalid", "true");
      await expect(email).toHaveAccessibleDescription(
        new RegExp(
          VALIDATION.emailInvalid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        ),
      );
    });

    // 押した瞬間にメールの欄からフォーカスが外れると、エラーの文が入ってボタンが下へずれ、click が起きない（ContactForm の onMouseDown）
    test("入力: 形式の誤ったメールの欄にフォーカスがあるまま送信ボタンを押しても、1 回目で要約が出て、メールの欄にフォーカスが移る", async ({
      page,
      net,
    }) => {
      await open(page, "/contact/");
      // バナーが下を覆っていると、ボタンを出すスクロールでメールの欄が画面の外に出て、ずれが起きない
      await page.getByRole("button", { name: "同意しない" }).click();
      await expect(page.locator("#cookie-banner")).toBeHidden();
      const form = await consultForm(page);
      await fillConsult(form);
      const email = emailField(form);
      const submit = form.getByRole("button", { name: CONSULT_TEXT.submit });
      await email.fill("not-an-email");
      await submit.scrollIntoViewIfNeeded();
      await expect(email).toBeFocused();
      await expect(email, "ずれが起きる条件（欄とボタンが同じ画面にある）").toBeInViewport();
      // 人が押すのと同じく、押してから離すまでに間を空ける
      await submit.click({ delay: 100 });
      await expect(form.getByText(CONSULT_TEXT.errorSummary)).toBeVisible();
      await expect(email).toBeFocused();
      await expect(email).toHaveAttribute("aria-invalid", "true");
      expect(net.to("/form/submit")).toHaveLength(0);
    });

    test("空入力: 何も触れずに送信ボタンをマウスで押しても、form_started が form_validation_failed より先に、1 回だけ送られる", async ({
      page,
    }) => {
      const names = await openWithPosthog(page, "/contact/");
      const form = await consultForm(page);
      await form.getByRole("button", { name: CONSULT_TEXT.submit }).click();
      await expect(form.getByLabel(CONSULT_TEXT.companyLabel)).toBeFocused();
      await expect.poll(names).toContain("form_validation_failed");
      await expect.poll(names).toContain("form_started");
      expect(names().filter((name) => name.startsWith("form_"))).toEqual([
        "form_started",
        "form_validation_failed",
      ]);
    });

    test("サーバ: 500 のとき送信失敗を 1 回だけ読み上げ、入力が残り、ボタンが押せる状態に戻る", async ({
      page,
      net,
    }) => {
      net.mautic = "server-error";
      await open(page, "/contact/");
      const form = await consultForm(page);
      await fillConsult(form);
      await form.getByRole("button", { name: CONSULT_TEXT.submit }).click();
      await expect(page.getByText(CONSULT_TEXT.failedTitle)).toBeVisible();
      expect(await announceChannels(page, CONSULT_TEXT.failedTitle)).toBe(1);
      await expect(form.getByLabel(CONSULT_TEXT.companyLabel)).toHaveValue(
        "株式会社テスト",
      );
      await expect(
        form.getByRole("button", { name: CONSULT_TEXT.submit }),
      ).toBeEnabled();
    });

    test("サーバ: Mautic が受け付けない（success: 0）とき送信失敗になる", async ({
      page,
      net,
    }) => {
      net.mautic = "rejected";
      await open(page, "/contact/");
      const form = await consultForm(page);
      await fillConsult(form);
      await form.getByRole("button", { name: CONSULT_TEXT.submit }).click();
      await expect(page.getByText(CONSULT_TEXT.failedTitle)).toBeVisible();
      expect(await announceChannels(page, CONSULT_TEXT.failedTitle)).toBe(1);
    });

    test("サーバ: 10 秒応答が無いとき「応答がありませんでした」を 1 回だけ読み上げる", async ({
      page,
      net,
    }) => {
      net.mautic = "hang";
      await open(page, "/contact/");
      const form = await consultForm(page);
      await fillConsult(form);
      await form.getByRole("button", { name: CONSULT_TEXT.submit }).click();
      await expect(
        form.getByRole("button", { name: CONSULT_TEXT.submitting }),
      ).toBeDisabled();
      await expect(page.getByText(CONSULT_TEXT.timeoutTitle)).toBeVisible({
        timeout: 15_000,
      });
      expect(await announceChannels(page, CONSULT_TEXT.timeoutTitle)).toBe(1);
    });

    test("入力: 同じメールで二重に送ると、送らずに二重送信の案内を 1 回だけ読み上げる", async ({
      page,
      net,
    }) => {
      // 送信 → 完了画面（Cal.com を読む）→ もう一度送信、と 2 往復するので 30 秒を超えることがある
      test.setTimeout(60_000);
      await open(page, "/contact/");
      const email = await fillConsult(await consultForm(page));
      await page.getByRole("button", { name: CONSULT_TEXT.submit }).click();
      await page.waitForURL(/\/contact\/thanks\/?$/, { waitUntil: "commit" });
      await open(page, "/contact/");
      const form = await consultForm(page);
      await fillConsult(form, email);
      await form.getByRole("button", { name: CONSULT_TEXT.submit }).click();
      await expect(page.getByText(CONSULT_TEXT.duplicateBody)).toBeVisible();
      expect(await announceChannels(page, CONSULT_TEXT.duplicateBody)).toBe(1);
      expect(net.to("/form/submit")).toHaveLength(1);
    });
  });
});

// 2026-12-28: 配布ファイルのある記事の、お知らせの登録の枠（OptinForm）。検査の形は無料相談のフォームと同じ
// （受付時間外は service-hours.spec.ts、状態ごとの axe は states.spec.ts）。
// 配布ファイルのある記事がビルドに無ければ飛ばし、記事があるのに枠が無ければ落とす
const OPTIN_ROUTE = fileArticleRoute();

test.describe("お知らせの登録の枠（配布ファイルのある記事）", () => {
  test.beforeEach(() => {
    test.skip(!OPTIN_ROUTE, "配布ファイルのある記事が dist に無い");
    assertOptinForm(OPTIN_ROUTE!);
  });

  test.describe("正常系", () => {
    test("入力はメールアドレスだけ（見えるラベル・autocomplete あり）で、初めからチェックの入った入力が無い。ボタンの説明は同意の文", async ({
      page,
    }) => {
      await open(page, OPTIN_ROUTE!);
      const root = await optinForm(page);
      await expect(
        root.locator('input:not([type="hidden"]), select, textarea, [role="checkbox"], [role="radio"], [role="switch"]'),
      ).toHaveCount(1);
      await expect(emailField(root)).toHaveAttribute("autocomplete", "email");
      expect(await controlsWithoutVisibleLabel(root)).toEqual([]);
      // 受信の希望は、押した人の操作だけで決まる（選択済みの入力を置かない）
      await expect(
        root.locator(':checked, [checked], [aria-checked="true"], [data-state="checked"]'),
      ).toHaveCount(0);
      await expect(
        root.getByRole("button", { name: OPTIN_TEXT.button }),
      ).toHaveAccessibleDescription(
        new RegExp(`${OPTIN_TEXT.consent.before}.*${OPTIN_TEXT.consent.after}`),
      );
    });

    test("登録すると 1 回だけ送り、ページを移らずに、枠の見出しへフォーカスを移して完了の文を 1 回だけ読み上げる", async ({
      page,
      net,
    }) => {
      await open(page, OPTIN_ROUTE!);
      const root = await optinForm(page);
      const email = uniqueEmail();
      await emailField(root).fill(email);
      await root.getByRole("button", { name: OPTIN_TEXT.button }).click();
      await expect(root).toHaveAttribute("data-form-state", "done");
      await expect(
        root.getByText(OPTIN_TEXT.heading, { exact: true }),
      ).toBeFocused();
      expect(await announceChannels(page, OPTIN_TEXT.done)).toBe(1);
      await expect(root.locator("form")).toHaveCount(0);
      expect(new URL(page.url()).pathname).toBe(OPTIN_ROUTE);
      const sent = net.to("/form/submit");
      expect(sent).toHaveLength(1);
      expect(
        new URLSearchParams(sent[0].body ?? "").get("mauticform[email]"),
      ).toBe(email);
    });
  });

  test.describe("異常系", () => {
    test("入力: /tools/ のカードからページ内の移動（ClientRouter）で開いても、水和の食い違いの誤りが出ず、登録できる", async ({
      page,
    }) => {
      // ClientRouter は行き先の文書の <noscript> をすべて取り除く。島（React）の中に <noscript> を置くと、ここで HTML が食い違う
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await open(page, TOOLS_ROUTE);
      await page.locator(`main a[href="${OPTIN_ROUTE}"]`).first().click();
      await page.waitForURL((url) => url.pathname === OPTIN_ROUTE);
      const root = await optinForm(page);
      await emailField(root).fill(uniqueEmail());
      await root.getByRole("button", { name: OPTIN_TEXT.button }).click();
      await expect(root).toHaveAttribute("data-form-state", "done");
      expect(errors).toEqual([]);
    });

    test("入力: JS が動かないときは、ボタンを押せないまま、登録できない理由の文が見える。ダウンロードのリンクは使える", async ({
      browser,
    }) => {
      const context = await browser.newContext({
        baseURL: BASE_URL,
        javaScriptEnabled: false,
      });
      try {
        const page = await context.newPage();
        await page.goto(OPTIN_ROUTE!);
        const box = page.locator("#article-file");
        // Playwright の getByText は <noscript> の中を探さないので、要素で探す
        const reason = box.locator("noscript p");
        await expect(reason).toBeVisible();
        await expect(reason).toHaveText(OPTIN_TEXT.noscript);
        await expect(
          box.getByRole("button", { name: OPTIN_TEXT.button }),
        ).toBeDisabled();
        await expect(box.locator("a[download]").first()).toBeVisible();
      } finally {
        await context.close();
      }
    });

    for (const [label, value, message] of [
      ["空入力: 何も入れずに", "", VALIDATION.emailRequired],
      ["入力: 形式の誤ったメールで", "not-an-email", VALIDATION.emailInvalid],
    ] as const) {
      test(`${label}送ると送信せず、メールの欄にフォーカスが移り、エラーが欄の説明として読まれる`, async ({
        page,
        net,
      }) => {
        await open(page, OPTIN_ROUTE!);
        const root = await optinForm(page);
        const field = emailField(root);
        if (value) await field.fill(value);
        await root.getByRole("button", { name: OPTIN_TEXT.button }).click();
        await expect(field).toBeFocused();
        await expect(field).toHaveAttribute("aria-invalid", "true");
        await expect(field).toHaveAccessibleDescription(message);
        expect(await invalidWithoutDescribedError(root)).toEqual([]);
        expect(net.to("/form/submit")).toHaveLength(0);
      });
    }

    // ボタンを押してもフォーカスは入力欄に入らない（OptinForm の onMouseDown）ので、押したときに form_started を送らないと順が逆になる
    test("空入力: 何も触れずに送信ボタンをマウスで押しても、form_started が form_validation_failed より先に、1 回だけ送られる", async ({
      page,
    }) => {
      const names = await openWithPosthog(page, OPTIN_ROUTE!);
      const root = await optinForm(page);
      await root.getByRole("button", { name: OPTIN_TEXT.button }).click();
      await expect(emailField(root)).toBeFocused();
      await expect.poll(names).toContain("form_validation_failed");
      await expect.poll(names).toContain("form_started");
      expect(names().filter((name) => name.startsWith("form_"))).toEqual([
        "form_started",
        "form_validation_failed",
      ]);
    });

    for (const [label, mode, title] of [
      ["500 のとき", "server-error", OPTIN_TEXT.failedTitle],
      ["Mautic が受け付けない（success: 0）とき", "rejected", OPTIN_TEXT.failedTitle],
      ["10 秒応答が無いとき", "hang", OPTIN_TEXT.timeoutTitle],
    ] as const) {
      test(`サーバ: ${label}失敗の案内を 1 回だけ読み上げ、入力が残り、ボタンが押せる状態に戻る`, async ({
        page,
        net,
      }) => {
        net.mautic = mode;
        await open(page, OPTIN_ROUTE!);
        const root = await optinForm(page);
        const email = uniqueEmail();
        await emailField(root).fill(email);
        await root.getByRole("button", { name: OPTIN_TEXT.button }).click();
        await expect(root.getByRole("group", { name: title })).toBeFocused({
          timeout: 15_000,
        });
        expect(await announceChannels(page, title)).toBe(1);
        await expect(emailField(root)).toHaveValue(email);
        await expect(
          root.getByRole("button", { name: OPTIN_TEXT.button }),
        ).toBeEnabled();
      });
    }

    test("入力: 同じメールで二重に登録すると、送らずに二重送信の案内を 1 回だけ読み上げる", async ({
      page,
      net,
    }) => {
      const email = uniqueEmail();
      await open(page, OPTIN_ROUTE!);
      const first = await optinForm(page);
      await emailField(first).fill(email);
      await first.getByRole("button", { name: OPTIN_TEXT.button }).click();
      await expect(first).toHaveAttribute("data-form-state", "done");
      await open(page, OPTIN_ROUTE!);
      const second = await optinForm(page);
      await emailField(second).fill(email);
      await second.getByRole("button", { name: OPTIN_TEXT.button }).click();
      await expect(second.getByText(OPTIN_TEXT.duplicateBody)).toBeVisible();
      expect(await announceChannels(page, OPTIN_TEXT.duplicateBody)).toBe(1);
      expect(net.to("/form/submit")).toHaveLength(1);
    });
  });
});

// 2026-10-20 に、ブログ（7-5・8-8）の無料 DL ブロックをメールのフォームから「ソースコードを無料 DL」の CTA にした（トップの 1-9 と同じ部品）。
// 押すと別のタブで zip を開き、元のタブは無料相談へ移る（source-dl の lib/redirect.ts）。外部の GitHub には届かせないよう window.open を差し替える。
const firstArticle = () => {
  // routes.ts の articleRoute（開発の Strapi に残った e2e- の記事は除く。最終レビューの直し 20）
  const route = articleRoute();
  if (!route) throw new Error("dist に記事のページがありません（Strapi の記事を取り込んでビルドしてください）");
  return route;
};

const OPENED_KEY = "e2e:window-open";

/**
 * window.open の呼び出しを sessionStorage に記録し、実際には開かない（zip は外部の GitHub にあるため）。
 * 記録は同じタブの遷移（/contact への移動）を越えて残るので、移った先で読める
 */
async function recordWindowOpen(page: Page) {
  await page.addInitScript((key) => {
    window.open = (...args: unknown[]) => {
      const calls = JSON.parse(sessionStorage.getItem(key) ?? "[]") as unknown[];
      calls.push(args);
      sessionStorage.setItem(key, JSON.stringify(calls));
      return null;
    };
  }, OPENED_KEY);
}

const openedCalls = (page: Page) =>
  page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? "[]") as unknown[], OPENED_KEY);

test.describe("無料 DL の CTA（ブログ）", () => {
  test.describe("正常系", () => {
    for (const [label, route, ctaId] of [
      ["ブログ一覧（7-5）", () => "/blog/", "dl_blog_section"],
      ["記事末（8-8）", firstArticle, "dl_article_end"],
    ] as const) {
      test(`${label}: メールの欄を持たず、zip を指すボタンと押したときの注記が結ばれている`, async ({ page }) => {
        await open(page, route());
        const block = page.locator("#source-dl");
        await expect(block.locator("form, input")).toHaveCount(0);
        await expect(block.getByRole("heading", { level: 2 })).toHaveText(blogIndex.sourceDownload.copy.title);
        const cta = block.getByRole("link", { name: blogIndex.sourceDownload.buttonLabel });
        // zip はビルドのときに最新のリリースから決まる（2026-11-21）。決まった値ではなく形を確かめる
        expect(isSourceZipUrl((await cta.getAttribute("href")) ?? "")).toBe(true);
        await expect(cta).toHaveAttribute("data-cta-id", ctaId);
        await expect(cta).toHaveAttribute("data-cta-type", "source_dl");
        await expect(cta).toHaveAccessibleDescription(blogIndex.sourceDownload.note);
      });

      test(`${label}: 押すと別のタブで zip を開き、元のタブは無料相談（cta=${ctaId}）へ移る`, async ({ page }) => {
        await recordWindowOpen(page);
        const path = route();
        await open(page, path);
        const cta = page.locator("#source-dl").getByRole("link", { name: blogIndex.sourceDownload.buttonLabel });
        const zipUrl = (await cta.getAttribute("href")) ?? "";
        expect(isSourceZipUrl(zipUrl)).toBe(true);
        await cta.click();
        await page.waitForURL((url) => url.pathname.startsWith("/contact"), { waitUntil: "commit" });
        const url = new URL(page.url());
        expect(url.searchParams.get("cta")).toBe(ctaId);
        expect(url.searchParams.get("from")).toBe(path);
        expect(await openedCalls(page)).toEqual([[zipUrl, "_blank", "noopener"]]);
      });
    }
  });

  test.describe("異常系", () => {
    test("入力: JS が動かないときも、ボタンの href は zip のまま（ダウンロードだけは起きる）", async ({ browser }) => {
      const context = await browser.newContext({ baseURL: BASE_URL, javaScriptEnabled: false });
      try {
        const page = await context.newPage();
        await page.goto("/blog/");
        const href = await page.locator("#source-dl").getByRole("link", { name: blogIndex.sourceDownload.buttonLabel }).getAttribute("href");
        expect(isSourceZipUrl(href ?? "")).toBe(true);
      } finally {
        await context.close();
      }
    });
  });
});
