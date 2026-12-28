// Mautic のフォーム（consult と、配布ファイルのある記事の登録の枠 optin）と、送信の後に送るメールを setup が用意することの単体テスト。
// Mautic の API（ctx.http）は偽物。実際のネットワーク・状態ファイルには触れない。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONSULT_AUTO_REPLY, CONTACT_FIELDS, ensureAutoReply, ensureForms, FORMS, OPTIN_CONFIRM } from "../../../backend/mautic-system/dev/setup/index.mjs";
import { fakeCtx } from "../helpers/fake-ctx.mjs";

vi.mock("../../../cloud/setup/aws.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  requireMainStack: async () => ({ Outputs: [{ OutputKey: "SesFeedbackFunctionName", OutputValue: "comegin-prod-ses-feedback" }] }),
  serviceCounts: async (_ctx, _main, svc, param) => ({ svc, param, desiredParam: 1, desired: 1, running: 1, exists: true }),
}));

const prod = await import("../../../backend/mautic-system/dev/setup/prod/index.mjs");

const FORM_IDS = { consult: 1, optin: 5 };
const EMAIL_IDS = { consult_auto_reply: 1, optin_confirm: 9 };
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
          const form = { ...json, id: FORM_IDS[json.name], actions: [] };
          data.forms.push(form);
          return { form };
        }
        if (method === "POST" && path === "/api/emails/new") {
          const email = { ...json, id: EMAIL_IDS[json.name] };
          data.emails.push(email);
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
const optinDef = () => formDef("optin");
const aliases = (def) => def.fields.map((f) => f.alias);
// API が返す項目は、定義のほかに id などを持つ
const savedFields = (name) => formDef(name).fields.map((f, i) => ({ ...f, id: i + 1 }));
const CONSULT = { id: 1, name: "consult", alias: "consult", inKioskMode: true, actions: [], fields: savedFields("consult") };
const OPTIN = { id: 5, name: "optin", alias: "optin", inKioskMode: true, actions: [], fields: savedFields("optin") };
const COMPANY_PROFILE = ["employee_range", "has_it_department"];

describe("ensureForms", () => {
  describe("正常系", () => {
    it("入力: consult があり optin が無ければ optin だけを作り、2 つの ID を状態に置く", async () => {
      const scene = mauticScene({ forms: [CONSULT] });
      await ensureForms(scene.ctx, "token");
      expect(scene.writes().map((r) => [r.path, r.json.name, r.json.isPublished])).toEqual([["/api/forms/new", "optin", true]]);
      expect(scene.stored).toEqual({ MAUTIC_FORM_ID_CONSULT: "1", MAUTIC_FORM_ID_OPTIN: "5" });
    });

    it("入力: 2 つともあれば作らない", async () => {
      const scene = mauticScene({ forms: [CONSULT, OPTIN] });
      await ensureForms(scene.ctx, "token");
      expect(scene.writes()).toEqual([]);
      expect(scene.stored).toEqual({ MAUTIC_FORM_ID_CONSULT: "1", MAUTIC_FORM_ID_OPTIN: "5" });
    });

    // キオスクモードでないと、Mautic は送信のたびに匿名のコンタクトを作り、既存の人をそちらへ統合して消す。停止の記録（DNC）は引き継がれず、
    // 住所を入れるだけで停止が解ける（SubmissionModel::createLeadFromSubmit・ContactMerger。2026-12-28 に開発環境で確かめた）
    it("入力: consult も optin もキオスクモードで作る（どちらのフォームでも、住所の入力だけでは停止を解かない）", async () => {
      const scene = mauticScene();
      await ensureForms(scene.ctx, "token");
      const [consult, optin] = scene.writes().map((r) => r.json);
      expect(consult.inKioskMode).toBe(true);
      expect(optin.inKioskMode).toBe(true);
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

    it("入力: optin の項目に company・lastname が無い（既存のコンタクトの会社名・氏名を触らない）", () => {
      expect(aliases(optinDef())).toEqual([
        "email",
        "page_url",
        "cta_id",
        "distinct_id",
        "privacy_consent_at",
        "privacy_consent_version",
        "email_optin",
        "submit",
      ]);
      expect(optinDef().fields[0]).toMatchObject({ type: "email", isRequired: true, mappedObject: "contact", mappedField: "email" });
    });
  });

  describe("異常系", () => {
    it("サーバ: optin のキオスクモードが画面で外されていたら、それだけを戻す", async () => {
      const scene = mauticScene({ forms: [CONSULT, { ...OPTIN, inKioskMode: false }] });
      await ensureForms(scene.ctx, "token");
      expect(scene.writes()).toEqual([{ method: "PATCH", path: "/api/forms/5/edit", json: { inKioskMode: true } }]);
    });

    // 以前の版の setup が作った consult（本番にもある）は、キオスクモードでない
    it.each([
      ["false", { inKioskMode: false }],
      ["項目が無い", { inKioskMode: undefined }],
    ])("サーバ: 既にある consult がキオスクモードでなければ（%s）、それだけを直し、作り直さない", async (_name, state) => {
      const scene = mauticScene({ forms: [{ ...CONSULT, ...state }, OPTIN] });
      await ensureForms(scene.ctx, "token");
      expect(scene.writes()).toEqual([{ method: "PATCH", path: "/api/forms/1/edit", json: { inKioskMode: true } }]);
    });

    // 本番の consult は、この 2 項目が無いときに作った。PUT や作り直しは、送信の結果を失うのでしない
    it("サーバ: 既にある consult に無い項目だけを PATCH で足し、2 回目は何も書き換えない", async () => {
      const old = { ...CONSULT, fields: savedFields("consult").filter((f) => !COMPANY_PROFILE.includes(f.alias)) };
      const scene = mauticScene({ forms: [old, OPTIN] });
      await ensureForms(scene.ctx, "token");
      const added = formDef("consult").fields.filter((f) => COMPANY_PROFILE.includes(f.alias));
      expect(added).toHaveLength(2);
      expect(scene.writes()).toEqual([{ method: "PATCH", path: "/api/forms/1/edit", json: { fields: added } }]);
      await ensureForms(scene.ctx, "token");
      expect(scene.writes()).toHaveLength(1);
    });

    it("サーバ: 項目が足りず、キオスクモードでもなければ、1 回の PATCH で両方を直す", async () => {
      const old = { ...CONSULT, inKioskMode: false, fields: savedFields("consult").filter((f) => !COMPANY_PROFILE.includes(f.alias)) };
      const scene = mauticScene({ forms: [old, OPTIN] });
      await ensureForms(scene.ctx, "token");
      expect(scene.writes()).toHaveLength(1);
      expect(scene.writes()[0].json).toMatchObject({ inKioskMode: true, fields: [{ alias: "employee_range" }, { alias: "has_it_department" }] });
    });

    it("サーバ: 以前の版の項目（umami_session_id）が残っていても消さない", async () => {
      const scene = mauticScene({ forms: [{ ...CONSULT, fields: [...CONSULT.fields, { id: 99, alias: "umami_session_id", type: "hidden" }] }, OPTIN] });
      await ensureForms(scene.ctx, "token");
      expect(scene.writes()).toEqual([]);
    });

    it("空入力: フォームが 1 つも無ければ 2 つとも作る", async () => {
      const scene = mauticScene();
      await ensureForms(scene.ctx, "token");
      expect(scene.writes().map((r) => r.json.name)).toEqual(["consult", "optin"]);
    });
  });
});

describe("ensureAutoReply", () => {
  const run = async (scene) => {
    await ensureForms(scene.ctx, "token");
    await ensureAutoReply(scene.ctx, "token");
    return scene;
  };
  const actionsOf = (scene, name) => scene.data.forms.find((f) => f.name === name).actions;
  const emailOf = (scene, name) => scene.data.emails.find((e) => e.name === name);

  describe("正常系", () => {
    it("入力: optin のアクションに email.send.lead があり、lead.remove_do_not_contact は無い", async () => {
      const scene = await run(mauticScene({ forms: [CONSULT, OPTIN] }));
      expect(actionsOf(scene, "optin")).toEqual([expect.objectContaining({ type: "email.send.lead", properties: { email: 9 } })]);
      expect(JSON.stringify(scene.writes())).not.toContain("remove_do_not_contact");
      expect(scene.stored.MAUTIC_EMAIL_ID_OPTIN_CONFIRM).toBe("9");
    });

    it("入力: 確認のメールの HTML とテキストの両方に {resubscribe_url} と {unsubscribe_url} がある", async () => {
      const email = emailOf(await run(mauticScene({ forms: [CONSULT, OPTIN] })), "optin_confirm");
      expect(email).toMatchObject({
        subject: "【ComeGin】お知らせメールの登録を受け付けました",
        fromName: "ComeGin",
        replyToAddress: CONSULT_AUTO_REPLY.replyToAddress,
        emailType: "template",
        isPublished: true,
      });
      expect(email.customHtml).toContain('<a href="{resubscribe_url}">配信を再開する</a>');
      expect(email.customHtml).toContain('<a href="{unsubscribe_url}">配信を停止する</a>');
      expect(email.plainText).toBe(
        [
          "お知らせメールにご登録いただき、ありがとうございます。\n新しい版が出たときと、ComeGin からのお知らせをお送りします。",
          "以前に配信を停止された方は、次のリンクを開くと配信を再開します。\n配信を再開する\n{resubscribe_url}\n0時〜8時は開けません。8時以降にお試しください。",
          "配信は、いつでも次のリンクから停止できます。お心当たりがない場合も、こちらから停止してください。\n配信を停止する\n{unsubscribe_url}",
          "ご不明な点は kamegin4@comegin.com までご連絡ください。",
          "ComeGin",
        ].join("\n\n"),
      );
    });

    // template が空のメールだと、再開のリンクの画面が HTTP 500 になる（PublicController::resubscribeAction。2026-12-28 に開発環境で確かめた）
    it("入力: 確認のメールは template を mautic_code_mode にし、consult の自動返信の要求には足さない", async () => {
      const scene = await run(mauticScene({ forms: [CONSULT, OPTIN] }));
      expect(emailOf(scene, "optin_confirm").template).toBe("mautic_code_mode");
      expect(emailOf(scene, "consult_auto_reply")).not.toHaveProperty("template");
    });

    it("入力: 確認のメールに入力の値のトークン（{contactfield=…}・{formfield=…}）を差し込まない", () => {
      const tokens = JSON.stringify(OPTIN_CONFIRM).match(/\{[a-z_]+(?:=[^}]*)?\}/g);
      expect([...new Set(tokens)]).toEqual(["{resubscribe_url}", "{unsubscribe_url}"]);
    });

    it("入力: consult の自動返信の動きは変わらない", async () => {
      const scene = await run(mauticScene({ forms: [CONSULT, OPTIN] }));
      const email = emailOf(scene, "consult_auto_reply");
      expect(scene.stored.MAUTIC_EMAIL_ID_CONSULT_AUTO_REPLY).toBe("1");
      expect(actionsOf(scene, "consult")).toEqual([{ name: "自動返信（受付確認）", type: "email.send.lead", order: 1, properties: { email: 1 } }]);
      expect(email.plainText).toBe(CONSULT_AUTO_REPLY.paragraphs.map((p) => p.join("\n")).join("\n\n"));
      expect(email.customHtml).toBe(
        `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>${CONSULT_AUTO_REPLY.subject}</title></head><body style="font-family: sans-serif; line-height: 1.75; color: #1a2b3c;">${CONSULT_AUTO_REPLY.paragraphs.map((p) => `<p>${p.join("<br>")}</p>`).join("")}</body></html>`,
      );
    });

    it("入力: 2 回目の実行では、メールもアクションも書き換えない", async () => {
      const scene = await run(mauticScene());
      const before = scene.writes().length;
      await run(scene);
      expect(scene.writes()).toHaveLength(before);
    });
  });
});

// 本番の mautic-prod が、登録の枠（optin）を足した後の案内を出すこと（2026-12-28）
describe("本番の mautic-prod の apply（optin）", () => {
  const BEFORE_OPTIN = {
    MAUTIC_FORM_ID_CONSULT: "1",
    MAUTIC_SEGMENT_ID_MQL: "3",
    MAUTIC_SEGMENT_ID_EMAIL_OPTIN: "7",
    MAUTIC_EMAIL_ID_CONSULT_AUTO_REPLY: "1",
    MAUTIC_FORM_ACTION_ID_CONSULT_NOTICE: "2",
  };
  const DONE = { ...BEFORE_OPTIN, MAUTIC_FORM_ID_OPTIN: "5", MAUTIC_EMAIL_ID_OPTIN_CONFIRM: "9" };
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
    it("入力: ID がそろい、再開の後の文を申告していれば止まらない", async () => {
      const scene = applyScene(DONE, { ...CONF, MAUTIC_PROD_RESUBSCRIBE_MESSAGE_DONE: "yes" });
      await expect(prod.apply(scene.ctx)).resolves.toBeUndefined();
    });
  });

  describe("異常系", () => {
    it("入力: consult はあるが optin の ID が無いと、認証情報の作り直しを案内して止まる", async () => {
      await expect(prod.apply(applyScene(BEFORE_OPTIN).ctx)).rejects.toMatchObject({
        id: "setup-client",
        message: expect.stringContaining("MAUTIC_FORM_ID_OPTIN・MAUTIC_EMAIL_ID_OPTIN_CONFIRM"),
      });
    });

    it("空入力: 再開の後の文の申告が無ければ、送信の前提を状態に置いた後に止まり、画面に入れる文を出す", async () => {
      const scene = applyScene(DONE);
      const stop = await prod.apply(scene.ctx).catch((e) => e);
      expect(stop.id).toBe("resubscribe-message");
      const text = stop.steps.join("\n");
      expect(text).toContain("|EMAIL| への配信を再開しました。お間違いの場合は、<a href='|URL|'>こちらから停止</a>できます。");
      expect(text).toContain("MAUTIC_PROD_RESUBSCRIBE_MESSAGE_DONE=yes");
      // 送信（campaign-send）の前提とは別なので、ここで止まっても送信の前提は済みのまま
      expect(scene.values).toMatchObject({ SES_PROD_MAIL_TYPE_MARKETING: "yes", MAUTIC_PROD_SES_FEEDBACK_DONE: "yes" });
    });
  });
});
