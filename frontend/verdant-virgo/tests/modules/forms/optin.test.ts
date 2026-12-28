import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import OptinForm from "@/modules/forms/components/OptinForm";
import { optinFields } from "@/modules/forms/lib/mautic";
import { CONSULT_TEXT, OPTIN_TEXT } from "@/modules/forms/lib/messages";
import { CTAS } from "@/modules/site-content/cta";

// 配布ファイルのある記事の登録の枠（フォーム optin。2026-12-28）が Mautic に送る項目と、枠の文言。
// 枠にチェックボックスは無く、押すことが同意と受信の希望になる（email_optin は必ず 1）。

const INPUT = {
  email: "it-optin@example.com",
  policyVersion: "2026-10-01",
  now: "2026-12-28T10:00:00+09:00",
  pageUrl: "/blog/welfare-plugin/",
  distinctId: "ph-distinct-1",
};

describe("optinFields", () => {
  describe("正常系", () => {
    it("入力: email_optin は 1 で、同意の日時・版・ページが入る", () => {
      expect(optinFields(INPUT)).toEqual({
        email: "it-optin@example.com",
        email_optin: "1",
        privacy_consent_at: "2026-12-28T10:00:00+09:00",
        privacy_consent_version: "2026-10-01",
        page_url: "/blog/welfare-plugin/",
        cta_id: "optin_article_file",
        distinct_id: "ph-distinct-1",
      });
    });
  });

  describe("異常系", () => {
    it("空入力: distinctId が null なら項目を入れない", () => {
      expect(optinFields({ ...INPUT, distinctId: null })).not.toHaveProperty(
        "distinct_id",
      );
    });
  });
});

describe("OPTIN_TEXT", () => {
  describe("正常系", () => {
    it("入力: 見出しとボタンは決まりの文", () => {
      expect(OPTIN_TEXT.heading).toBe("新しい版が出たら、メールでお知らせします");
      expect(OPTIN_TEXT.button).toBe("メールで受け取る");
    });

    it("入力: 説明は、改定のお知らせ以外も送ることと、いつでも停止できることを伝える", () => {
      expect(OPTIN_TEXT.description).toContain("ComeGin からのお知らせ");
      expect(OPTIN_TEXT.description).toContain("いつでも停止できます");
    });

    it("入力: 完了の文は、停止した人の再開が確認のメールのリンクであることを伝える", () => {
      expect(OPTIN_TEXT.done).toContain("配信を停止された方");
      expect(OPTIN_TEXT.done).toContain("確認のメールのリンク");
    });

    it("入力: 同意の文はボタンの名前で始まり、プライバシーポリシーへのリンクを挟む", () => {
      const { before, linkText, href, after } = OPTIN_TEXT.consent;
      expect(`${before}${linkText}${after}`).toBe(
        "「メールで受け取る」を押すと、プライバシーポリシーに同意し、お知らせメールの受信を希望したことになります。",
      );
      expect(href).toBe("/legal/privacy/");
    });

    it("入力: 失敗の文は無料相談と同じで、押し直すボタンの名前だけがこの枠のもの", () => {
      expect(OPTIN_TEXT.failedBody).toBe(
        CONSULT_TEXT.failedBody.replace("無料相談を申し込む", "メールで受け取る"),
      );
      expect(OPTIN_TEXT.failedBody).toContain("「メールで受け取る」を押してください");
      expect(OPTIN_TEXT.failedBody).not.toContain("無料相談");
    });
  });
});

describe("CTAS（optin）", () => {
  describe("正常系", () => {
    it("入力: optin_article_file は optin・secondary・cta_viewed を送らない・ブログ記事", () => {
      expect(CTAS.optin_article_file).toEqual({
        ctaType: "optin",
        ctaRole: "secondary",
        trackView: false,
        screen: "ブログ記事",
      });
    });
  });
});

describe("OptinForm（サーバーで描いた HTML）", () => {
  describe("異常系", () => {
    // 理由の文は島の外（OptinFormBlock.astro）に置く。画面で読めることは e2e/a11y/forms.spec.ts が確かめる
    it("サーバ: 水和の前はボタンを押せず、島の中に <noscript> を置かない（ClientRouter が取り除き、水和が食い違うため）", () => {
      const html = renderToStaticMarkup(
        createElement(OptinForm, { formId: 5, policyVersion: "2026-10-01" }),
      );
      expect(html).not.toContain("<noscript");
      expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled=""/);
    });
  });
});
