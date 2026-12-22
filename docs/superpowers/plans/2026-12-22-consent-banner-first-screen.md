# 同意バナーと記事の最初の画面 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 初めて記事に来た人が、390×844 と 1366×768 の最初の画面で、h1 と要点の枠をバナーに隠されずに全部読めるようにする（バナーの文・ボタン・出す時機は変えない）。

**Architecture:** 描画前のインラインのスクリプト（未同意ならバナーを出す判定）が、同じときに `<html data-consent-pending>` を付ける。CSS がその間、記事の帯（`data-fold-while-consent`）を畳む。印はページ移動（ClientRouter）の `astro:before-swap` で、バナーがまだ出ているときだけ行き先へ持ち越す。3D の舞台（`stage/bind.ts`）は、畳んだ帯を「場所が無い」として扱う。Mobile はバナーのすき間を詰め、Desktop は記事のときだけカードを右下に置く。

**Tech Stack:** Astro 5（ClientRouter）、Tailwind v4（`src/styles/global.css`）、Playwright（`e2e/a11y`。preview 4323）

**Spec:** `docs/superpowers/specs/2026-12-21-consent-banner-first-screen-design.md`

## Global Constraints

- バナーは今と同じく最初から出す。**文言・ボタン 2 つ（どちらも Outline）・同意の判定と記録は変えない。**
- 本文の文字の大きさ（`text-sm`）と行の高さ（`leading-[1.75]`）は変えない。
- 開いた瞬間・選んだ瞬間に画面が跳ねない（CLS 0）。帯は選んだ後もそのページでは畳んだまま。
- 畳むのは記事（`src/pages/blog/[slug].astro`）の帯だけ。「Cookie 設定」で出し直したときは畳まない。
- Desktop で右下に置くのは記事のときだけ（`md:` 以上）。記事以外は左下のまま。
- 規則: `pnpm build`・`pnpm a11y` などの実行は、ユーザーの指示があるときだけ。git の commit はしない（コミットはユーザー）。コメント・文書は日本語。

## Review Focus

1. 未同意のまま記事 → 記事へ移る（ClientRouter）。行き先でも帯は最初の描画から畳まれ、一瞬も出ない → Task 1 の「移った先でも畳む」
2. 同意した後に「Cookie 設定」で出し直し、選ばずに記事へ移る。帯は畳まない（出し直しは畳まない決まり） → Task 1 の「出し直しでは畳まない」
3. 畳んだ記事から別のページ（`/about/`）へ移る。3D の舞台が大きさ 0 の枠に入ったまま壊れない（行き先の枠へ移り、エラーが出ない） → Task 1 の「畳んだ記事から移る」
4. Desktop の記事以外（`/about/`）のカードは左下のまま → Task 2 の「記事以外は左下」
5. JS が無い環境では印が付かず、帯は出たまま（バナー自体も出ない。今の挙動のまま）→ テストは足さない。`<noscript>` の経路を変えないことをレビューで確かめる

---

### Task 1: バナーを出している間、記事の帯を畳む

**Files:**
- Modify: `frontend/verdant-virgo/src/modules/consent/components/ConsentBanner.astro`（インラインのスクリプトと、末尾の `astro:before-swap`）
- Modify: `frontend/verdant-virgo/src/modules/atelier/components/AtelierPlace.astro`（Props と `<section>`）
- Modify: `frontend/verdant-virgo/src/pages/blog/[slug].astro:91`
- Modify: `frontend/verdant-virgo/src/styles/global.css`（バナーの規則の近く。366 行付近）
- Modify: `frontend/verdant-virgo/src/modules/atelier/stage/bind.ts`（`placeOnPage`）
- Test: `frontend/verdant-virgo/e2e/a11y/pages.spec.ts`（「レイアウト（会社概要・無料相談・ブログ）」の describe。最初の画面の検査の後ろ）

**Interfaces:**
- Produces:
  - `<html>` の属性 `data-consent-pending`（値なし）
  - `AtelierPlace` の prop `foldWhileConsent?: boolean`。true のとき `<section>` に `data-fold-while-consent` を付ける（`size="band"` のときだけ。違えば `slim` と同じく throw）
  - CSS: `html[data-consent-pending] [data-fold-while-consent] { display: none; }`

- [ ] **Step 1: 失敗する検査を書く**（`TALL_ARTICLE_ROUTES[0]` で。記事が無ければ `test.skip`）

```ts
test(`${route}: 初めての訪問ではバナーの間は記事の帯を畳み、選んだ後もそのページでは畳んだまま、次のページで出る`, async ({ page }) => {
  await open(page, route);
  const band = page.locator("main [data-place]");
  await expect(page.locator("#cookie-banner")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-consent-pending", "");
  await expect(band).toBeHidden();
  await page.getByRole("button", { name: "同意しない" }).click();
  await expect(band).toBeHidden();               // そのページでは戻さない
  await open(page, route);                        // 読み直し（判定は同意済み）
  await expect(page.locator("html")).not.toHaveAttribute("data-consent-pending", /.*/);
  await expect(band).toBeVisible();
});
test(`${route}: 未同意のまま記事から記事へ移っても、帯は畳まれたまま`, …);
  // 記事の本文から別の記事へのリンク（無ければ page.evaluate で a[href=TALL_ARTICLE_ROUTES[1] ?? "/blog/"] を足して）を押し、
  // astro:page-load を待つ。行き先が記事なら band は toBeHidden、html は data-consent-pending を持つ。
  // 行き先の最初の描画で帯が出ていないこと: before-swap の newDocument.documentElement に印があることを page.evaluate で控えて確かめる
test(`${route}: 「Cookie 設定」で出し直したときは畳まない`, …);
  // 同意しない → open(route) → フッターの「Cookie 設定」を押す → バナーが見える → band は toBeVisible のまま
  // → 選ばずに別の記事（または同じ記事）へリンクで移る → band は toBeVisible、html は data-consent-pending を持たない
test(`${route}: 畳んだ記事から /about/ へ移ると、3D の舞台は行き先の枠へ移り、エラーが出ない`, …);
  // page.on("pageerror") を集める → open(route)（未同意）→ /about/ へのリンクを押して page-load を待つ
  // → 舞台の要素（stage/browser-env.ts の stageHost() が返す要素）が "main [data-place] [data-stage-frame]" の中にある、pageerror は 0
```

- [ ] **Step 2: 失敗を確かめる**（ユーザーの指示を得てから）

Run: `pnpm build && pnpm exec playwright test e2e/a11y/pages.spec.ts -g "帯を畳" --project=desktop`
Expected: FAIL（`data-consent-pending` が無い）

- [ ] **Step 3: 印を付ける**
  - インラインのスクリプトで、`if (!decided) banner.hidden = false;` と同じ所で `document.documentElement.setAttribute('data-consent-pending', '')` を付ける（未同意のときだけ。外す処理は書かない）。
  - 末尾の `astro:before-swap` で、**今の `<html>` が `data-consent-pending` を持ち、かつ `#cookie-banner` が hidden でない**ときだけ、`event.newDocument.documentElement` に同じ属性を付ける。こうすると、出し直し（印なし）と、選んだ後（hidden）は持ち越さない。コメントで、`--consent-banner-height` の持ち越しと同じ理由（入れ替えは `<html>` の属性を行き先の文書のものに替える）を書く。

- [ ] **Step 4: 帯に印を付けて畳む**
  - `AtelierPlace`: `foldWhileConsent` の prop を足す。
  - `[slug].astro`: `<AtelierPlace place="blog" size="band" slim foldWhileConsent />` にする。帯の前のコメントに、spec の B を 1 行で書く。
  - `global.css`: 上の規則を、2.4.11 の規則の後ろに、理由のコメント付きで足す。

- [ ] **Step 5: 3D の舞台は、畳んだ帯を「場所が無い」として扱う**
  - `bind.ts` の `placeOnPage` で、`el.matches("html[data-consent-pending] [data-fold-while-consent]")` なら null を返す。属性の照合だけにして、layout を読まない（`layout.ts` の perf のコメントと同じ理由）。
  - これで、規約のページと同じ経路（覆ったまま・three を読まない）になる。選んだ後もそのページでは畳んだままなので、戻す処理は要らない。

- [ ] **Step 6: 通ることを確かめる**（ユーザーの指示を得てから）

Run: `pnpm build && pnpm exec playwright test e2e/a11y/pages.spec.ts -g "帯を畳|畳まない|畳んだ記事" `
Expected: PASS（desktop・mobile とも）

---

### Task 2: Mobile のバナーを詰め、Desktop の記事ではカードを右下に置く。最初の画面の検査と文書

**Files:**
- Modify: `frontend/verdant-virgo/src/modules/consent/components/ConsentBanner.astro`（`<section>` の class、リンクの段落）
- Modify: `frontend/verdant-virgo/src/styles/global.css`（Task 1 の規則の隣）
- Modify: `frontend/verdant-virgo/e2e/a11y/pages.spec.ts`（最初の画面の検査。1700 行付近）
- Modify: `docs/BasicDesign/DesignSpec/website/01-content-spec.md`（§8.1 の「リンク」「D/M」）
- Modify: `docs/BasicDesign/DesignSpec/website/04-accessibility-spec.md`（§3.10 の箇条）
- Modify: `docs/superpowers/plans/2026-12-16-story-scroll-redesign.md`（Task 13 の 2026-12-21 の改めの下）

**Interfaces:**
- Consumes: Task 1 の `data-fold-while-consent`（記事かどうかの判定に使う）
- Produces: CSS `@media (min-width: 48rem) { html:has([data-fold-while-consent]) #cookie-banner { left: auto; right: 1.5rem; } }`

- [ ] **Step 1: 失敗する検査を書く**（今の最初の画面の検査を書き換える。記事のルートだけ）
  - `open` の直後はバナーが出ている（新しい context で Cookie なし）。`#cookie-banner` の箱を取り、**h1 と要点の枠の箱が、バナーの箱と重ならない**ことを確かめる。重ならない＝`a.bottom <= b.top || a.right <= b.left || a.left >= b.right`。メッセージは `${route}: ${label}がバナーに隠れない`。
  - Mobile（`testInfo.project.name === "mobile"`）では、バナーの高さが 230px 以下（`expect(banner.height).toBeLessThanOrEqual(230)`）。
  - Desktop では、記事のカードの右端が `innerWidth - 24`（±1）。
  - 今の「画面の中に入る」の検査は残す。帯を畳むので、`data-place-size` の検査は `toHaveAttribute` のまま通る（要素は DOM にある）。
  - 足す検査「`/about/`: Desktop の同意バナーは左下のまま」: desktop の project だけ。`#cookie-banner` の左端が 24（±1）。

- [ ] **Step 2: 失敗を確かめる**（ユーザーの指示を得てから）

Run: `pnpm exec playwright test e2e/a11y/pages.spec.ts -g "冒頭は低い帯|左下のまま"`
Expected: FAIL（Mobile の高さ約 300、Desktop は x 24〜444 で要点の枠に重なる）

- [ ] **Step 3: Mobile を詰める**
  - `<section>` の `gap-4` を `gap-2 md:gap-4` に変える（Desktop は今のまま）。
  - 「詳しくはプライバシーポリシー」の `<a>` を、`#cookie-banner-body` の段落の末尾に移す（前に半角の空白は入れない。全角の文の後に続ける）。独立の `<p class="text-sm leading-5">` は消す。文言・リンク先・class（`text-text-link underline hover:text-text-link-hover`）は同じにする。
  - 先頭のコメントに「2026-12-22: Mobile のすき間を 8px に。リンクを本文の末尾に（記事の最初の画面。spec の A）」と書く。

- [ ] **Step 4: Desktop の記事ではカードを右下に置く**
  - `global.css` に、上の Produces の規則を足す。理由のコメントには 2 つを書く。バナーを出している間は Chatwoot のランチャーが無い・隠れること（K3・K4）。右の目次の下が隠れるのは受け入れたこと。
  - 48rem は Tailwind の `md`（`ConsentBanner` の `md:left-6` と同じ境目）。

- [ ] **Step 5: 実測して通ることを確かめる**（ユーザーの指示を得てから）

Run: `pnpm build && pnpm exec playwright test e2e/a11y/pages.spec.ts -g "冒頭は低い帯|左下のまま|帯を畳|畳まない|畳んだ記事"`
Expected: PASS。230px を超えたら、`p-4` の上下の余白を詰める（文字の大きさは変えない）。

- [ ] **Step 6: a11y の残りを確かめる**（ユーザーの指示を得てから）

Run: `pnpm a11y:ci`
Expected: 不合格 0。axe の serious 0。とくに `states.spec`（同意の操作）と、2.4.11（`scroll-padding-bottom` は測った高さで効く）。

- [ ] **Step 7: 文書を直す**
  - `01-content-spec.md` §8.1: 「リンク」を本文の末尾に置くこと。「D/M」に、Mobile のすき間は 8px、Desktop の記事は右下（理由: K3・K4）。新しい箇条で、バナーを出している間は記事の帯を畳み、選んだ後もそのページは畳んだまま、出し直しでは畳まない。いずれも 2026-12-22 と書く。
  - `04-accessibility-spec.md` §3.10: 2.4.11 の `scroll-padding-bottom` は測った高さ（`--consent-banner-height`）で効くので、詰めた後も変えなくてよいこと。記事のカードの位置。
  - 計画書の Task 13: 初めての訪問（バナーが出ている）でも、h1 と要点の枠がバナーに隠れないこと（spec へのリンク）。
