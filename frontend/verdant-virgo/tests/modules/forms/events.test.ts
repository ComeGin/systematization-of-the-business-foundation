import { afterEach, describe, expect, it, vi } from "vitest";
import {
  dispatchFormSuccess,
  FORM_SUCCESS_EVENT,
  type FormKey,
} from "@/modules/forms/lib/events";

// dispatchFormSuccess（送信の成功を document に知らせる汎用の合図。2026-10-29 に受け手だった画面の端のアバターは無くなった）。
// 計測（PostHog）は外部なのでモックする。document は EventTarget の偽物にする。
vi.mock("@/modules/analytics/client", () => ({ track: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("dispatchFormSuccess", () => {
  describe("正常系", () => {
    it("document に comegin:form-success を出し、detail.formKey に送ったフォームが入る", () => {
      const target = new EventTarget();
      vi.stubGlobal("document", target);
      const received: FormKey[] = [];
      target.addEventListener(FORM_SUCCESS_EVENT, (event) => {
        received.push((event as CustomEvent<{ formKey: FormKey }>).detail.formKey);
      });

      dispatchFormSuccess("consult");

      expect(received).toEqual(["consult"]);
    });

    it("合図の名前は comegin:form-success", () => {
      expect(FORM_SUCCESS_EVENT).toBe("comegin:form-success");
    });
  });

  describe("異常系", () => {
    // 空入力: は置かない（formKey は型で必須。空の値を渡す経路が無い）

    it("入力: document が無い環境（SSR・Node）では throw しない", () => {
      vi.stubGlobal("document", undefined);
      expect(() => dispatchFormSuccess("consult")).not.toThrow();
    });
  });
});

// createFormEvents の service（2026-12-25。業務提携の相談を PostHog で数えるため、form_* に ?service= の種類を入れる）
describe("createFormEvents（service）", () => {
  const trackMock = async () => vi.mocked((await import("@/modules/analytics/client")).track);

  describe("正常系", () => {
    it("入力: serviceOf が種類を返せば form_started・form_validation_failed・form_submitted・form_submit_failed に service を入れる", async () => {
      vi.stubGlobal("location", { pathname: "/contact/" });
      const track = await trackMock();
      track.mockClear();
      const { createFormEvents } = await import("@/modules/forms/lib/events");
      const events = createFormEvents("consult", 12, "consult_partnership_hero", () => "partnership");
      events.started();
      events.validationFailed(["email"]);
      events.submitted();
      events.failed("duplicate");
      const base = { form_key: "consult", mautic_form_id: 12, cta_id: "consult_partnership_hero", page_path: "/contact/", service: "partnership" };
      expect(track.mock.calls).toEqual([
        ["form_started", base],
        ["form_validation_failed", { ...base, fields: ["email"] }],
        ["form_submitted", base],
        ["form_submit_failed", { ...base, error_kind: "duplicate" }],
      ]);
    });

    it("入力: serviceOf は送るたびに呼ぶ（その時点の種類を入れる）", async () => {
      vi.stubGlobal("location", { pathname: "/contact/" });
      const track = await trackMock();
      track.mockClear();
      const { createFormEvents } = await import("@/modules/forms/lib/events");
      let current: "consulting" | "partnership" = "consulting";
      const events = createFormEvents("consult", 12, "consult_contact_form", () => current);
      events.started();
      current = "partnership";
      events.submitted();
      expect(track.mock.calls.map(([, props]) => (props as { service?: string }).service)).toEqual(["consulting", "partnership"]);
    });
  });

  describe("異常系", () => {
    it("空入力: serviceOf を渡さない・null を返すなら service を入れない（form_started は 1 回だけ）", async () => {
      vi.stubGlobal("location", { pathname: "/contact/" });
      const track = await trackMock();
      track.mockClear();
      const { createFormEvents } = await import("@/modules/forms/lib/events");
      const plain = createFormEvents("consult", null, "consult_contact_form");
      plain.started();
      plain.started();
      createFormEvents("consult", null, "consult_contact_form", () => null).submitted();
      expect(track).toHaveBeenCalledTimes(2);
      for (const [, props] of track.mock.calls) expect(props).not.toHaveProperty("service");
    });
  });
});

// 配布ファイルのある記事の登録の枠（フォーム optin。2026-12-28）。観測（analytics-reporter）が form_key と cta_id で数える
describe("createFormEvents（optin）", () => {
  describe("正常系", () => {
    it("入力: optin の form_submitted に form_key が optin で入り、メールアドレスが入らない", async () => {
      vi.stubGlobal("location", { pathname: "/blog/welfare-plugin/" });
      const track = vi.mocked((await import("@/modules/analytics/client")).track);
      track.mockClear();
      const { createFormEvents } = await import("@/modules/forms/lib/events");
      createFormEvents("optin", 5, "optin_article_file").submitted();
      expect(track.mock.calls).toEqual([
        [
          "form_submitted",
          { form_key: "optin", mautic_form_id: 5, cta_id: "optin_article_file", page_path: "/blog/welfare-plugin/" },
        ],
      ]);
      expect(JSON.stringify(track.mock.calls)).not.toContain("email");
    });
  });
});
