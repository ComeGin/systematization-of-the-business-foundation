import { describe, expect, it } from "vitest";
import { privacyPolicy } from "@/modules/legal/privacy";
import { isLink, isStrong, type RichText } from "@/modules/legal/rich-text";

// プライバシーポリシーの「取得する情報」「利用目的」が、フォームが実際に Mautic へ送る項目と合っていること。
// 送る項目は、無料相談の forms の ContactForm。フォームはこれだけ（記事の登録の枠は ADR-40 で消した）。

/** 装飾（太字・リンク・等幅）を外して文字だけにする */
const text = (value: RichText): string =>
  typeof value === "string"
    ? value
    : value
        .map((node) =>
          typeof node === "string"
            ? node
            : isStrong(node)
              ? node.strong
              : isLink(node)
                ? node.text
                : node.code,
        )
        .join("");

const listOf = (sectionId: string) => {
  const section = privacyPolicy.sections.find((s) => s.id === sectionId);
  return section?.blocks.find((b) => b.kind === "list")?.items ?? [];
};
const collected = (prefix: string): string[] => {
  const item = listOf("information").find((i) => text(i.content).startsWith(prefix));
  return (item?.children ?? []).map((c) => text(c.content));
};
const purposes = () => listOf("purpose").map((i) => text(i.content));

describe("プライバシーポリシー", () => {
  describe("正常系", () => {
    it("入力: (1) 無料相談フォームは、送る項目と接続情報をすべて挙げる", () => {
      expect(collected("(1)")).toEqual([
        "会社名", // company
        "従業員数（任意の項目です）", // employee_range
        "社内の IT の担当部署の有無（任意の項目です）", // has_it_department
        "氏名（姓・名）", // lastname・firstname
        "メールアドレス", // email
        "ご相談内容", // message
        "ご相談の対象のサービス（サービスのご案内から進まれた場合に限ります）", // service_interest
        "お知らせメールの受信をご希望かどうか（任意の項目です）", // email_optin
        "本ポリシーへの同意の記録（同意した日時と、そのときの本ポリシーの版）", // privacy_consent_at・privacy_consent_version
        "お申し込みの前にご覧になっていた当ウェブサイトのページと、お選びになった案内", // page_url・cta_id
        "ComeGin が払い出す識別子（Cookie の利用に同意いただいた場合に限ります）", // distinct_id
        "お客さまのブラウザが送信する接続情報（IP アドレスを含みます）", // 送る項目ではないが、Mautic が送信の記録に残す
      ]);
    });

    it("入力: お知らせメールの利用目的から、ブログの記事を紹介することが読み取れる", () => {
      expect(purposes()).toContain("ご希望いただいた方への、ブログの記事やサービスなど、ComeGin からのお知らせメールの配信");
    });

    it("入力: ほかの節が指す番号の先に、その項目がある（項目を消したときの番号のずれを見逃さない）", () => {
      const numbers = listOf("information").map((i) => text(i.content).slice(0, 3));
      expect(numbers).toEqual(["(1)", "(2)", "(3)", "(4)", "(5)", "(6)"]);
      const rows = privacyPolicy.sections.flatMap((s) =>
        s.blocks.flatMap((b) => (b.kind === "table" ? b.table.rows.map((r) => r.map((c) => text(c as RichText))) : [])),
      );
      const headOf = (row: string) => rows.filter((r) => r[0].startsWith(row)).map((r) => r.join(" ").match(/2\(\d\)/g));
      expect(headOf("Google LLC（Google アナリティクス）")).toEqual([["2(3)"]]);
      expect(headOf("Google LLC（米国。Google アナリティクス）")).toEqual([["2(3)"]]);
      expect(headOf("PostHog")).toEqual([["2(4)"], ["2(4)"]]);
      expect(headOf("Chatwoot")).toEqual([["2(2)"]]);
      expect(headOf("Mautic")).toEqual([["2(1)", "2(5)"]]);
      expect(headOf("Cal.com")).toEqual([["2(6)"], ["2(6)"]]);
    });  });

  describe("異常系", () => {
    it("入力: もう無いフォーム（手順書・記事の登録の枠）の説明と目的を残さない", () => {
      const all = [...listOf("information").map((i) => text(i.content)), ...purposes()].join("");
      expect(all).not.toMatch(/手順書|登録の枠|新しい版/);
    });

    it("入力: 取得する情報と利用目的の項目は、一文 80 字を超えない（法務のページの決まり）", () => {
      const all = [...collected("(1)"), ...collected("(2)"), ...purposes()];
      expect(all.length).toBeGreaterThan(18);
      expect(all.filter((s) => s.length > 80)).toEqual([]);
    });
  });
});
