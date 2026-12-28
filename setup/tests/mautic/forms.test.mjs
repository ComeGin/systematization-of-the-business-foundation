// Mautic のフォーム（consult）と、送信の後に送る自動返信を setup が用意し、やめた登録の枠（optin。ADR-40）を非公開にすることの単体テスト。
// Mautic の API（ctx.http）は偽物。実際のネットワーク・状態ファイルには触れない。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONSULT_AUTO_REPLY, CONTACT_FIELDS, ensureAutoReply, ensureForms, FORMS, retireOptinForm } from "../../../backend/mautic-system/dev/setup/index.mjs";
import { fakeCtx } from "../helpers/fake-ctx.mjs";

vi.mock("../../../cloud/setup/aws.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  requireMainStack: async () => ({ Outputs: [{ OutputKey: "SesFeedbackFunctionName", OutputValue: "comegin-prod-ses-feedback" }] }),
  serviceCounts: async (_ctx, _main, svc, param) => ({ svc, param, desiredParam: 1, desired: 1, running: 1, exists: true }),
}));

const prod = await import("../../../backend/mautic-system/dev/setup/prod/index.mjs");

const byId = (items) => Object.fromEntries(items.map((i) => [i.id, i]));

/** フォームとメールだけに答える偽の Mautic。作成・更新は中身を持ち続ける（2 回目の実行を試せる） */
function mauticScene({ forms = [], emails = [] } = {}) {
  const stored = {};
  const requests = [];
  const data = { forms: structuredClone(forms), emails: structuredClone(emails) };
  const ctx = fakeCtx({
    overrides: {
      checkOnly: false,
      state: { get: (k) => stored[k], has: (k) => stored[k] !== undefined, set: (k, v) => (stored[k] = v) },
      http: async (_label, url, { method = "GET", json } = {}) => {
        const { pathname: path, searchParams } = new URL(url);
        requests.push({ method, path, json });
        if (method === "GET" && path === "/api/forms") return { forms: byId(data.forms) };
        if (method === "GET" && path === "/api/emails") return { emails: byId(data.emails.filter((e) => e.name.includes(searchParams.get("search")))) };
        if (method === "POST" && path === "/api/forms/new") {
          const form = { ...json, id: 1, actions: [] };
          data.forms.push(form);
          return { form };
        }
        if (method === "POST" && path === "/api/emails/new") {
          const email = { ...json, id: 1 };
          data.emails.push(email);
          return { email };
        }
        const email = data.emails.find((e) => path === `/api/emails/${e.id}/edit`);
        if (email && method === "PATCH") {
          Object.assign(email, json);
          return { email };
        }
        const form = data.forms.find((f) => path === `/api/forms/${f.id}` || path === `/api/forms/${f.id}/edit`);
        if (form && method === "GET") return { form };
        if (form && method === "PATCH") {
          // 本物と同じく、PATCH の fields と actions は足すだけで、要求に無いものを消さない
          const { actions = [], fields = [], ...rest } = json;
          Object.assign(form, rest);
          form.actions.push(...actions);
          form.fields.push(...fields);
          return { form };
        }
        throw new Error(`想定していない要求: ${method} ${path}`);
      },
    },
  });
  const writes = () => requests.filter((r) => r.method !== "GET");
  return { ctx, stored, writes, data };
}

const formDef = (name) => FORMS.find((f) => f.name === name);
// API が返す項目は、定義のほかに id などを持つ
const savedFields = (name) => formDef(name).fields.map((f, i) => ({ ...f, id: i + 1 }));
const CONSULT = { id: 1, name: "consult", alias: "consult", inKioskMode: true, actions: [], fields: savedFields("consult") };
// 2026-12-28 の版の setup が作った、登録の枠のフォームと確認のメール
const OPTIN = { id: 5, name: "optin", alias: "optin", isPublished: true, inKioskMode: true, actions: [], fields: [] };
const OPTIN_CONFIRM = { id: 9, name: "optin_confirm", isPublished: true };
const COMPANY_PROFILE = ["employee_range", "has_it_department"];

describe("ensureForms", () => {
  describe("正常系", () => {
    it("入力: consult があれば作らず、ID を状態に置く", async () => {
      const scene = mauticScene({ forms: [CONSULT] });
      await ensureForms(scene.ctx, "token");
      expect(scene.writes()).toEqual([]);
      expect(scene.stored).toEqual({ MAUTIC_FORM_ID_CONSULT: "1" });
    });

    // キオスクモードでないと、Mautic は送信のたびに匿名のコンタクトを作り、既存の人をそちらへ統合して消す。停止の記録（DNC）は引き継がれず、
    // 住所を入れるだけで停止が解ける（SubmissionModel::createLeadFromSubmit・ContactMerger。2026-12-28 に開発環境で確かめた）
    it("入力: consult をキオスクモードで作る（住所の入力だけでは停止を解かない）", async () => {
      const scene = mauticScene();
      await ensureForms(scene.ctx, "token");
      expect(scene.writes().map((r) => r.json)).toEqual([expect.objectContaining({ name: "consult", isPublished: true, inKioskMode: true })]);
    });

    // 公開サイトの ContactForm が送る任意の 2 項目。フォームに項目が無いと、Mautic は受け取った値を黙って捨てる
    it.each([
      ["employee_range", ["1-5", "6-20", "21-50", "51-100", "101+"]],
      ["has_it_department", ["yes", "no", "unknown"]],
    ])("入力: consult の %s はコンタクトの同じ名前の項目に入り、選択肢は公開サイトが送る値と同じ", (alias, values) => {
      expect(formDef("consult").fields.find((f) => f.alias === alias)).toMatchObject({ mappedObject: "contact", mappedField: alias });
      const field = CONTACT_FIELDS.find((f) => f.alias === alias);
      expect(field.type).toBe("select");
      expect(field.properties.list.map((o) => o.value)).toEqual(values);
    });
  });

  describe("異常系", () => {
    // 以前の版の setup が作った consult（本番にもある）は、キオスクモードでない
    it.each([
      ["false", { inKioskMode: false }],
      ["項目が無い", { inKioskMode: undefined }],
    ])("サーバ: 既にある consult がキオスクモードでなければ（%s）、それだけを直し、作り直さない", async (_name, state) => {
      const scene = mauticScene({ forms: [{ ...CONSULT, ...state }] });
      await ensureForms(scene.ctx, "token");
      expect(scene.writes()).toEqual([{ method: "PATCH", path: "/api/forms/1/edit", json: { inKioskMode: true } }]);
    });

    // 本番の consult は、この 2 項目が無いときに作った。PUT や作り直しは、送信の結果を失うのでしない
    it("サーバ: 既にある consult に無い項目だけを PATCH で足し、2 回目は何も書き換えない", async () => {
      const old = { ...CONSULT, fields: savedFields("consult").filter((f) => !COMPANY_PROFILE.includes(f.alias)) };
      const scene = mauticScene({ forms: [old] });
      await ensureForms(scene.ctx, "token");
      const added = formDef("consult").fields.filter((f) => COMPANY_PROFILE.includes(f.alias));
      expect(added).toHaveLength(2);
      expect(scene.writes()).toEqual([{ method: "PATCH", path: "/api/forms/1/edit", json: { fields: added } }]);
      await ensureForms(scene.ctx, "token");
      expect(scene.writes()).toHaveLength(1);
    });

    it("サーバ: 項目が足りず、キオスクモードでもなければ、1 回の PATCH で両方を直す", async () => {
      const old = { ...CONSULT, inKioskMode: false, fields: savedFields("consult").filter((f) => !COMPANY_PROFILE.includes(f.alias)) };
      const scene = mauticScene({ forms: [old] });
      await ensureForms(scene.ctx, "token");
      expect(scene.writes()).toHaveLength(1);
      expect(scene.writes()[0].json).toMatchObject({ inKioskMode: true, fields: [{ alias: "employee_range" }, { alias: "has_it_department" }] });
    });

    it("サーバ: 以前の版の項目（umami_session_id）が残っていても消さない", async () => {
      const scene = mauticScene({ forms: [{ ...CONSULT, fields: [...CONSULT.fields, { id: 99, alias: "umami_session_id", type: "hidden" }] }] });
      await ensureForms(scene.ctx, "token");
      expect(scene.writes()).toEqual([]);
    });

    it("空入力: フォームが 1 つも無ければ consult だけを作る（やめた optin は作らない）", async () => {
      const scene = mauticScene();
      await ensureForms(scene.ctx, "token");
      expect(scene.writes().map((r) => r.json.name)).toEqual(["consult"]);
    });
  });
});

describe("ensureAutoReply", () => {
  const run = async (scene) => {
    await ensureForms(scene.ctx, "token");
    await ensureAutoReply(scene.ctx, "token");
    return scene;
  };

  describe("正常系", () => {
    it("入力: consult の送信の後に自動返信を送り、停止の記録を消すアクションは付けない", async () => {
      const scene = await run(mauticScene({ forms: [CONSULT] }));
      expect(scene.stored.MAUTIC_EMAIL_ID_CONSULT_AUTO_REPLY).toBe("1");
      expect(scene.data.forms[0].actions).toEqual([{ name: "自動返信（受付確認）", type: "email.send.lead", order: 1, properties: { email: 1 } }]);
      expect(JSON.stringify(scene.writes())).not.toContain("remove_do_not_contact");
    });

    // template が空のメールだと、再開のリンクの画面が HTTP 500 になる（PublicController::resubscribeAction。2026-12-28 に開発環境で確かめた）
    it("入力: 自動返信は HTML にもテキストにも配信を再開するリンクがあり、template は mautic_code_mode", async () => {
      const [email] = (await run(mauticScene({ forms: [CONSULT] }))).data.emails;
      expect(email).toMatchObject({ name: "consult_auto_reply", emailType: "template", isPublished: true, template: "mautic_code_mode" });
      expect(email.customHtml).toContain('<a href="{resubscribe_url}">配信を再開する</a>');
      expect(email.plainText).toContain("配信を再開する\n{resubscribe_url}\n0時〜8時は開けません。");
    });

    it("入力: 自動返信に入力の値のトークン（{contactfield=…}・{formfield=…}）を差し込まない", () => {
      const tokens = JSON.stringify(CONSULT_AUTO_REPLY).match(/\{[a-z_]+(?:=[^}]*)?\}/g);
      expect(tokens).toEqual(["{resubscribe_url}"]);
    });

    it("入力: 2 回目の実行では、メールもアクションも書き換えない", async () => {
      const scene = await run(mauticScene());
      const before = scene.writes().length;
      await run(scene);
      expect(scene.writes()).toHaveLength(before);
    });
  });

  describe("異常系", () => {
    // 本番の自動返信は、再開のリンクも template も無い版で作った
    it("サーバ: 前の版の自動返信があれば、作り直さずに文面と template を直す", async () => {
      const old = { id: 1, name: "consult_auto_reply", isPublished: true, subject: CONSULT_AUTO_REPLY.subject, template: null, customHtml: "<p>前の版</p>", plainText: "前の版" };
      const scene = await run(mauticScene({ forms: [CONSULT], emails: [old] }));
      expect(scene.writes()[0]).toMatchObject({ method: "PATCH", path: "/api/emails/1/edit", json: { template: "mautic_code_mode" } });
      expect(scene.data.emails).toHaveLength(1);
      expect(scene.data.emails[0].customHtml).toContain("{resubscribe_url}");
    });
  });
});

describe("retireOptinForm", () => {
  describe("正常系", () => {
    it("入力: 作り済みの optin と確認のメールを非公開にし（消さない）、consult に触れない", async () => {
      const scene = mauticScene({ forms: [{ ...CONSULT, isPublished: true }, OPTIN], emails: [OPTIN_CONFIRM] });
      await retireOptinForm(scene.ctx, "token");
      expect(scene.writes()).toEqual([
        { method: "PATCH", path: "/api/forms/5/edit", json: { isPublished: false } },
        { method: "PATCH", path: "/api/emails/9/edit", json: { isPublished: false } },
      ]);
      expect(scene.stored).toEqual({ MAUTIC_OPTIN_FORM_RETIRED: "yes" });
    });

    it("入力: 2 回目の実行では何も書き換えない", async () => {
      const scene = mauticScene({ forms: [CONSULT, OPTIN], emails: [OPTIN_CONFIRM] });
      await retireOptinForm(scene.ctx, "token");
      await retireOptinForm(scene.ctx, "token");
      expect(scene.writes()).toHaveLength(2);
    });
  });

  describe("異常系", () => {
    it("空入力: optin を作ったことの無い環境では、何も書き換えずに済みにする", async () => {
      const scene = mauticScene({ forms: [CONSULT] });
      await retireOptinForm(scene.ctx, "token");
      expect(scene.writes()).toEqual([]);
      expect(scene.stored).toEqual({ MAUTIC_OPTIN_FORM_RETIRED: "yes" });
    });

    it("サーバ: 非公開にできなければ、済みにせずに失敗する", async () => {
      const scene = mauticScene({ forms: [OPTIN] });
      const http = scene.ctx.http;
      scene.ctx.http = (label, url, options) => (options?.method === "PATCH" ? Promise.reject(new Error("HTTP 403")) : http(label, url, options));
      await expect(retireOptinForm(scene.ctx, "token")).rejects.toThrow("HTTP 403");
      expect(scene.stored).toEqual({});
    });
  });
});

// 本番の mautic-prod が、登録の枠をやめた後の案内を出すこと（2026-12-29。ADR-40）
describe("本番の mautic-prod の apply（登録の枠の廃止と、停止・再開の後の文）", () => {
  const BEFORE_RETIRE = {
    MAUTIC_FORM_ID_CONSULT: "1",
    MAUTIC_SEGMENT_ID_MQL: "3",
    MAUTIC_SEGMENT_ID_EMAIL_OPTIN: "7",
    MAUTIC_EMAIL_ID_CONSULT_AUTO_REPLY: "1",
    MAUTIC_FORM_ACTION_ID_CONSULT_NOTICE: "2",
  };
  const DONE = { ...BEFORE_RETIRE, MAUTIC_OPTIN_FORM_RETIRED: "yes" };
  const CONF = {
    MAUTIC_PROD_SETTINGS_DONE: "yes",
    MAUTIC_PROD_NIGHT_EMAIL_DONE: "yes",
    MAUTIC_PROD_TRACKABLE_URLS_DONE: "yes",
    CONTROL_MAUTIC_PUBLISH_CLIENT_ID: "publish-id-000000",
    CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET: "publish-secret-000000",
  };
  const applyScene = (stateValues, conf = CONF) => {
    const values = { ...stateValues };
    const ctx = fakeCtx({
      conf,
      overrides: {
        checkOnly: false,
        run: async (_cmd, args) => JSON.stringify(args[0] === "sesv2" ? { Details: { MailType: "MARKETING" } } : { VersionIdsToStages: { v1: ["AWSCURRENT"] } }),
        state: { get: (k) => values[k], has: (k) => values[k] !== undefined && values[k] !== "", set: (k, v) => (values[k] = v) },
        value: (k) => conf[k] || values[k],
        manual: (id, title, steps) => {
          throw Object.assign(new Error(title), { id, steps });
        },
      },
    });
    return { ctx, values };
  };

  beforeEach(() => {
    vi.stubGlobal("fetch", async (url) => new Response("{}", { status: String(url).includes("/api/") ? 401 : 200 }));
  });

  describe("正常系", () => {
    it("入力: 初期設定が済み、停止と再開の後の文を申告していれば止まらない", async () => {
      const scene = applyScene(DONE, { ...CONF, MAUTIC_PROD_UNSUBSCRIBE_MESSAGE_DONE: "yes", MAUTIC_PROD_RESUBSCRIBE_MESSAGE_DONE: "yes" });
      await expect(prod.apply(scene.ctx)).resolves.toBeUndefined();
    });
  });

  describe("異常系", () => {
    it("入力: ID はそろっているが登録の枠をやめた印が無いと、認証情報の作り直しを案内して止まる", async () => {
      await expect(prod.apply(applyScene(BEFORE_RETIRE).ctx)).rejects.toMatchObject({
        id: "setup-client",
        message: expect.stringContaining("MAUTIC_OPTIN_FORM_RETIRED"),
      });
    });

    it.each([
      ["停止", "unsubscribe-message", {}, "|EMAIL| への配信を停止しました。お間違いの場合や、もう一度受け取る場合は、<a href='|URL|'>こちらから再開</a>できます。", "MAUTIC_PROD_UNSUBSCRIBE_MESSAGE_DONE=yes"],
      ["再開", "resubscribe-message", { MAUTIC_PROD_UNSUBSCRIBE_MESSAGE_DONE: "yes" }, "|EMAIL| への配信を再開しました。お間違いの場合は、<a href='|URL|'>こちらから停止</a>できます。", "MAUTIC_PROD_RESUBSCRIBE_MESSAGE_DONE=yes"],
    ])("空入力: %sの後の文の申告が無ければ、送信の前提を状態に置いた後に止まり、画面に入れる文を出す", async (_name, id, conf, message, key) => {
      const scene = applyScene(DONE, { ...CONF, ...conf });
      const stop = await prod.apply(scene.ctx).catch((e) => e);
      expect(stop.id).toBe(id);
      const text = stop.steps.join("\n");
      expect(text).toContain(message);
      expect(text).toContain(key);
      // 送信（campaign-send）の前提とは別なので、ここで止まっても送信の前提は済みのまま
      expect(scene.values).toMatchObject({ SES_PROD_MAIL_TYPE_MARKETING: "yes", MAUTIC_PROD_SES_FEEDBACK_DONE: "yes" });
    });
  });
});
