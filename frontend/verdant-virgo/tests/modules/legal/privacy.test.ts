import { describe, expect, it } from "vitest";
import { privacyPolicy } from "@/modules/legal/privacy";
import { isLink, isStrong, type RichText } from "@/modules/legal/rich-text";

// プライバシーポリシーの「取得する情報」「利用目的」が、フォームが実際に Mautic へ送る項目と合っていること。
// 送る項目は、無料相談が forms の ContactForm、登録の枠が lib/mautic.ts の optinFields。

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

    it("入力: (2) 登録の枠は、送る項目と接続情報をすべて挙げる", () => {
      expect(collected("(2)")).toEqual([
        "メールアドレス", // email
        "お知らせメールの受信を希望された記録", // email_optin
        "本ポリシーへの同意の記録（同意した日時と、そのときの本ポリシーの版）", // privacy_consent_at・privacy_consent_version
        "登録されたページ", // page_url・cta_id（枠は記事に 1 つなので、案内の場所は言わない）
        "ComeGin が払い出す識別子（Cookie の利用に同意いただいた場合に限ります）", // distinct_id
        "お客さまのブラウザが送信する接続情報（IP アドレスを含みます）", // 送る項目ではないが、Mautic が送信の記録に残す
      ]);
    });

    it("入力: 利用目的から、配布ファイルの改定のお知らせが読み取れる", () => {
      expect(purposes()).toContain("ご登録いただいた方への、登録の確認と、配布ファイルの新しい版のお知らせのメールの配信");
    });
  });

  describe("異常系", () => {
    it("入力: もう無い手順書のフォームの目的を残さない", () => {
      expect(purposes().join("")).not.toContain("手順書");
    });

    it("入力: 取得する情報と利用目的の項目は、一文 80 字を超えない（法務のページの決まり）", () => {
      const all = [...collected("(1)"), ...collected("(2)"), ...purposes()];
      expect(all.length).toBeGreaterThan(20);
      expect(all.filter((s) => s.length > 80)).toEqual([]);
    });
  });
});
