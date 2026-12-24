import { describe, expect, it } from "vitest";
import { parseFeedback } from "../src/events.js";
import { bounce, complaint, sesEvent } from "./helpers/events.js";

describe("parseFeedback", () => {
  describe("正常系", () => {
    it("入力: 恒久的なバウンスは理由 2、宛先とメールの ID を返す", () => {
      const body = sesEvent("Bounce", bounce(["a@example.com", "b@example.com"]), [{ name: "X-EMAIL-ID", value: "12" }]);
      expect(parseFeedback(body)).toEqual({ kind: "dnc", reason: 2, recipients: ["a@example.com", "b@example.com"], emailId: 12 });
    });

    it("入力: 苦情は理由 1", () => {
      const body = sesEvent("Complaint", complaint(["c@example.com"]));
      expect(parseFeedback(body)).toEqual({ kind: "dnc", reason: 1, recipients: ["c@example.com"], emailId: null });
    });

    it("入力: ヘッダー名の大文字小文字は問わない", () => {
      const body = sesEvent("Complaint", complaint(["c@example.com"]), [
        { name: "Subject", value: "件名" },
        { name: "x-email-id", value: "7" },
      ]);
      expect(parseFeedback(body)).toMatchObject({ emailId: 7 });
    });

    it("入力: ヘッダーの無いイベントは emailId が null", () => {
      const body = JSON.stringify({ source: "aws.ses", detail: { eventType: "Complaint", ...complaint(["c@example.com"]) } });
      expect(parseFeedback(body)).toMatchObject({ kind: "dnc", emailId: null });
    });

    it("入力: 苦情の種類が not-spam 以外なら DNC", () => {
      const body = sesEvent("Complaint", {
        complaint: { complainedRecipients: [{ emailAddress: "c@example.com" }], complaintFeedbackType: "abuse" },
      });
      expect(parseFeedback(body)).toMatchObject({ kind: "dnc", reason: 1 });
    });

    it("入力: 宛先が「名前 <アドレス>」の形なら <> の中だけを使う", () => {
      const addresses = ["山田 太郎 <a@example.com>", '"b <x>" <b@example.com>', "<c@example.com>", "d@example.com"];
      for (const body of [sesEvent("Bounce", bounce(addresses)), sesEvent("Complaint", complaint(addresses))]) {
        expect(parseFeedback(body)).toMatchObject({
          recipients: ["a@example.com", "b@example.com", "c@example.com", "d@example.com"],
        });
      }
    });
  });

  describe("異常系", () => {
    it("入力: 苦情の種類が not-spam なら何もしない", () => {
      const body = sesEvent("Complaint", {
        complaint: { complainedRecipients: [{ emailAddress: "c@example.com" }], complaintFeedbackType: "not-spam" },
      });
      expect(parseFeedback(body)).toEqual({ kind: "ignore", why: "not_spam" });
    });

    it("入力: <> の中が空の宛先は使わない", () => {
      expect(parseFeedback(sesEvent("Complaint", complaint(["名前 <>"])))).toEqual({ kind: "ignore", why: "invalid" });
    });

    it("入力: 一時的なバウンスは何もしない", () => {
      expect(parseFeedback(sesEvent("Bounce", bounce(["a@example.com"], "Transient")))).toEqual({ kind: "ignore", why: "transient" });
    });

    it("入力: 判定できないバウンス（Undetermined）も何もしない", () => {
      expect(parseFeedback(sesEvent("Bounce", bounce(["a@example.com"], "Undetermined")))).toEqual({ kind: "ignore", why: "transient" });
    });

    it("入力: aws.ses でないイベントは何もしない", () => {
      const body = sesEvent("Bounce", bounce(["a@example.com"]), [], "aws.s3");
      expect(parseFeedback(body)).toEqual({ kind: "ignore", why: "not_ses" });
    });

    it("空入力: JSON でない本文は何もしない", () => {
      for (const body of ["", "こんにちは", "{", "null", "1"]) {
        expect(parseFeedback(body)).toEqual({ kind: "ignore", why: "invalid" });
      }
    });

    it("入力: バウンス・苦情でない SES のイベントは何もしない", () => {
      expect(parseFeedback(sesEvent("Delivery", {}))).toEqual({ kind: "ignore", why: "invalid" });
    });

    it("入力: 宛先が無ければ何もしない", () => {
      expect(parseFeedback(sesEvent("Bounce", bounce([])))).toEqual({ kind: "ignore", why: "invalid" });
      expect(parseFeedback(sesEvent("Complaint", {}))).toEqual({ kind: "ignore", why: "invalid" });
    });

    it("入力: X-EMAIL-ID が数でなければ null", () => {
      for (const value of ["abc", "", "1.5", "-3", "0", "12a"]) {
        const body = sesEvent("Complaint", complaint(["c@example.com"]), [{ name: "X-EMAIL-ID", value }]);
        expect(parseFeedback(body)).toMatchObject({ kind: "dnc", emailId: null });
      }
    });
  });
});
