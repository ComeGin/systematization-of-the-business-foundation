// 本番の mautic-prod が、自動配信の送信の前提（クリックの追跡・SES のメールの種類・ses-feedback・送信の API 認証情報）を
// 確かめて止まること・状態に置くことの単体テスト（docs/superpowers/specs/2026-12-24-campaign-auto-send-design.md の 6.2 の 0 番・7.3・7.8〜7.10）。
// Mautic の API（fetch）と AWS（ctx.run の aws）は偽物。実際のネットワーク・AWS・状態ファイルには触れない。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeCtx } from "../helpers/fake-ctx.mjs";

const stack = vi.hoisted(() => ({ outputs: [], error: null }));
vi.mock("../../../cloud/setup/aws.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  requireMainStack: async () => {
    if (stack.error) throw stack.error;
    return { Outputs: stack.outputs };
  },
  serviceCounts: async (_ctx, _main, svc, param) => ({ svc, param, desiredParam: 1, desired: 1, running: 1, exists: true }),
}));

const prod = await import("../../../backend/mautic-system/dev/setup/prod/index.mjs");

// 初期設定は済み（初期設定用の API 認証情報は P15 で消した後）
const SETUP_DONE = {
  MAUTIC_FORM_ID_CONSULT: "1",
  MAUTIC_SEGMENT_ID_MQL: "3",
  MAUTIC_SEGMENT_ID_EMAIL_OPTIN: "7",
  MAUTIC_EMAIL_ID_CONSULT_AUTO_REPLY: "1",
  MAUTIC_FORM_ACTION_ID_CONSULT_NOTICE: "2",
  MAUTIC_OPTIN_FORM_RETIRED: "yes",
};
const PUBLISH = { CONTROL_MAUTIC_PUBLISH_CLIENT_ID: "publish-id-000000", CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET: "publish-secret-000000" };
const CONF = { MAUTIC_PROD_SETTINGS_DONE: "yes", MAUTIC_PROD_NIGHT_EMAIL_DONE: "yes", MAUTIC_PROD_TRACKABLE_URLS_DONE: "yes", MAUTIC_PROD_UNSUBSCRIBE_MESSAGE_DONE: "yes", MAUTIC_PROD_RESUBSCRIBE_MESSAGE_DONE: "yes", ...PUBLISH };
const OUTPUTS = [{ OutputKey: "SesFeedbackFunctionName", OutputValue: "comegin-prod-ses-feedback" }];
const CURRENT = { VersionIdsToStages: { v1: ["AWSCURRENT"] } };

/** aws CLI の偽物。responses は "サービス 操作"（Secret は "secret <名前>"）ごとの応答。Error を置くと投げる */
function fakeAws(overrides = {}) {
  const calls = [];
  const responses = {
    "sesv2 get-account": { Details: { MailType: "MARKETING" } },
    "secret comegin/prod/ses-feedback/MAUTIC_CLIENT_ID": CURRENT,
    "secret comegin/prod/ses-feedback/MAUTIC_CLIENT_SECRET": CURRENT,
    ...overrides,
  };
  const run = async (cmd, args) => {
    calls.push(args.slice(0, 2).join(" "));
    const key = args[0] === "secretsmanager" ? `secret ${args[args.indexOf("--secret-id") + 1]}` : `${args[0]} ${args[1]}`;
    const r = responses[key];
    if (r instanceof Error) throw r;
    if (cmd !== "aws" || r === undefined) throw new Error(`想定していない呼び出し: ${cmd} ${args.join(" ")}`);
    return JSON.stringify(r);
  };
  return { run, calls };
}

/** 書ける状態を持つ apply 用の ctx と、manual の記録 */
function applyScene({ conf = CONF, stateValues = {}, aws = {} } = {}) {
  const values = { ...SETUP_DONE, ...stateValues };
  const manuals = [];
  const fake = fakeAws(aws);
  const ctx = fakeCtx({
    conf,
    overrides: {
      checkOnly: false,
      run: fake.run,
      state: { get: (k) => values[k], has: (k) => values[k] !== undefined && values[k] !== "", set: (k, v) => (values[k] = v) },
      value: (k) => conf[k] || values[k],
      manual: (id, title, steps) => {
        manuals.push({ id, title, steps });
        throw Object.assign(new Error(title), { id, kind: "manual" });
      },
    },
  });
  return { ctx, values, manuals, calls: fake.calls };
}

const stopsAt = async (scene, id) => {
  await expect(prod.apply(scene.ctx)).rejects.toMatchObject({ kind: "manual", id });
  return scene.manuals.at(-1);
};
const without = (...keys) => Object.fromEntries(Object.entries(CONF).filter(([k]) => !keys.includes(k)));
// apply が置く、送信の前提の済みの状態
const RECORDED = { SES_PROD_MAIL_TYPE_MARKETING: "yes", MAUTIC_PROD_SES_FEEDBACK_DONE: "yes" };
const checkCtx = ({ conf = CONF, aws = {}, stateValues = { ...SETUP_DONE, ...RECORDED } } = {}) => fakeCtx({ conf, stateValues, overrides: { run: fakeAws(aws).run } });

beforeEach(() => {
  stack.outputs = OUTPUTS;
  stack.error = null;
  // /s/login は 200（インストール済み）、/api は 401（API が有効）
  vi.stubGlobal("fetch", async (url) => new Response("{}", { status: String(url).includes("/api/") ? 401 : 200 }));
});

describe("apply の送信の前提", () => {
  describe("正常系", () => {
    it("入力: すべてそろっていれば止まらず、メールの種類と ses-feedback の済みを状態に置く。Secret の値は読まない", async () => {
      const scene = applyScene();
      await prod.apply(scene.ctx);
      expect(scene.manuals).toEqual([]);
      expect(scene.values.SES_PROD_MAIL_TYPE_MARKETING).toBe("yes");
      expect(scene.values.MAUTIC_PROD_SES_FEEDBACK_DONE).toBe("yes");
      expect(scene.calls).not.toContain("secretsmanager get-secret-value");
    });

    it("入力: 前に yes が置いてあっても、すべてそろっていれば両方 yes のまま終わる", async () => {
      const scene = applyScene({ stateValues: RECORDED });
      await prod.apply(scene.ctx);
      expect(scene.values).toMatchObject(RECORDED);
    });
  });

  describe("異常系", () => {
    const CLEARED = { SES_PROD_MAIL_TYPE_MARKETING: "", MAUTIC_PROD_SES_FEEDBACK_DONE: "" };

    it("空入力: night-email で止まると、前の yes が残らないように 2 つの状態を空にする", async () => {
      const scene = applyScene({ conf: without("MAUTIC_PROD_NIGHT_EMAIL_DONE"), stateValues: RECORDED });
      await stopsAt(scene, "night-email");
      expect(scene.values).toMatchObject(CLEARED);
    });

    it("サーバ: ses-mail-type で止まると、まだ確かめていない MAUTIC_PROD_SES_FEEDBACK_DONE も空にする", async () => {
      const scene = applyScene({ stateValues: RECORDED, aws: { "sesv2 get-account": { Details: { MailType: "TRANSACTIONAL" } } } });
      await stopsAt(scene, "ses-mail-type");
      expect(scene.values).toMatchObject(CLEARED);
    });

    it("サーバ: AWS を読めずに本番スタックの確認で止まっても、2 つの状態は空のまま", async () => {
      const scene = applyScene({ stateValues: RECORDED });
      stack.error = Object.assign(new Error("AccessDenied"), { name: "AwsUnavailable" });
      await expect(prod.apply(scene.ctx)).rejects.toThrow("AccessDenied");
      expect(scene.values).toMatchObject(CLEARED);
    });

    it("空入力: クリックの追跡の申告が無ければ trackable-urls で止まり、No に戻す手順と夜間の 503 を案内する（SES は読まない）", async () => {
      const scene = applyScene({ conf: without("MAUTIC_PROD_TRACKABLE_URLS_DONE") });
      const stop = await stopsAt(scene, "trackable-urls");
      const text = stop.steps.join("\n");
      expect(text).toContain("「Disable trackable urls」を No にする");
      expect(text).toContain("503");
      expect(text).toContain("MAUTIC_PROD_TRACKABLE_URLS_DONE=yes");
      expect(scene.calls).toEqual([]);
    });

    it("空入力: 配信停止の文言の申告も無ければ night-email で先に止まり、手順にクリックの追跡の切り替えは含めない", async () => {
      const scene = applyScene({ conf: without("MAUTIC_PROD_NIGHT_EMAIL_DONE", "MAUTIC_PROD_TRACKABLE_URLS_DONE") });
      const stop = await stopsAt(scene, "night-email");
      expect(stop.steps.join("\n")).not.toContain("Disable trackable urls");
      expect(stop.title).not.toContain("クリック");
    });

    it.each([
      ["TRANSACTIONAL", { Details: { MailType: "TRANSACTIONAL" } }],
      ["アカウントの詳細が無い", {}],
    ])("サーバ: SES のメールの種類が %s なら ses-mail-type で止まり、状態に yes を置かない", async (_name, account) => {
      const scene = applyScene({ aws: { "sesv2 get-account": account } });
      const stop = await stopsAt(scene, "ses-mail-type");
      expect(stop.steps.join("\n")).toContain("4.9.2");
      expect(scene.values.SES_PROD_MAIL_TYPE_MARKETING).toBeUndefined();
      expect(scene.values.MAUTIC_PROD_SES_FEEDBACK_DONE).toBeUndefined();
    });

    it("サーバ: 前に yes だった状態は、前提が崩れていれば消す", async () => {
      const mail = applyScene({ stateValues: { SES_PROD_MAIL_TYPE_MARKETING: "yes" }, aws: { "sesv2 get-account": { Details: { MailType: "TRANSACTIONAL" } } } });
      await stopsAt(mail, "ses-mail-type");
      expect(mail.values.SES_PROD_MAIL_TYPE_MARKETING).toBe("");

      stack.outputs = [];
      const feedback = applyScene({ stateValues: { MAUTIC_PROD_SES_FEEDBACK_DONE: "yes" } });
      await stopsAt(feedback, "ses-feedback");
      expect(feedback.values.MAUTIC_PROD_SES_FEEDBACK_DONE).toBe("");
    });

    it.each([
      ["Secret に値が無い", { "secret comegin/prod/ses-feedback/MAUTIC_CLIENT_SECRET": { VersionIdsToStages: {} } }, OUTPUTS, "comegin/prod/ses-feedback/MAUTIC_CLIENT_SECRET"],
      ["Secret が無い", { "secret comegin/prod/ses-feedback/MAUTIC_CLIENT_ID": new Error("ResourceNotFoundException") }, OUTPUTS, "comegin/prod/ses-feedback/MAUTIC_CLIENT_ID"],
      ["スタックの出力が無い", {}, [], "SesFeedbackFunctionName"],
    ])("サーバ: ses-feedback の%sと ses-feedback で止まり、足りないものの名前と 4.9.9 を案内する", async (_name, aws, outputs, missing) => {
      stack.outputs = outputs;
      const scene = applyScene({ aws });
      const stop = await stopsAt(scene, "ses-feedback");
      expect(stop.title).toContain(missing);
      expect(stop.steps.join("\n")).toContain("4.9.9");
      expect(scene.values.SES_PROD_MAIL_TYPE_MARKETING).toBe("yes");
      expect(scene.values.MAUTIC_PROD_SES_FEEDBACK_DONE).toBeUndefined();
    });

    it("サーバ: AWS を読めなければ AwsUnavailable で止まり、前の yes は空のままにする", async () => {
      const scene = applyScene({ stateValues: { SES_PROD_MAIL_TYPE_MARKETING: "yes" }, aws: { "sesv2 get-account": new Error("AccessDenied") } });
      await expect(prod.apply(scene.ctx)).rejects.toMatchObject({ name: "AwsUnavailable" });
      expect(scene.values.SES_PROD_MAIL_TYPE_MARKETING).toBe("");
      expect(scene.manuals).toEqual([]);
    });

    it.each([
      ["ID", "CONTROL_MAUTIC_PUBLISH_CLIENT_ID"],
      ["シークレット", "CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET"],
    ])("空入力: 送信の認証情報の%sが無ければ publish-client で止まる（SES と ses-feedback の済みは状態に置いてある）", async (_name, key) => {
      const scene = applyScene({ conf: without(key) });
      const stop = await stopsAt(scene, "publish-client");
      expect(stop.title).toContain(key);
      expect(stop.steps.join("\n")).toContain("control-plane-publish");
      expect(scene.values.SES_PROD_MAIL_TYPE_MARKETING).toBe("yes");
      expect(scene.values.MAUTIC_PROD_SES_FEEDBACK_DONE).toBe("yes");
    });

    it.each(["MAUTIC_CLIENT_ID", "MAUTIC_RO_CLIENT_ID", "MAUTIC_SETUP_CLIENT_ID", "N8N_MAUTIC_CLIENT_ID", "CONTROL_MAUTIC_CLIENT_ID"])(
      "入力: 送信の認証情報の ID が %s と同じなら publish-client で止まり、値は出さない",
      async (key) => {
        const scene = applyScene({ conf: { ...CONF, [key]: PUBLISH.CONTROL_MAUTIC_PUBLISH_CLIENT_ID } });
        const stop = await stopsAt(scene, "publish-client");
        expect(stop.title).toContain(key);
        expect(`${stop.title}\n${stop.steps.join("\n")}`).not.toContain(PUBLISH.CONTROL_MAUTIC_PUBLISH_CLIENT_ID);
      },
    );
  });
});

describe("check の送信の前提", () => {
  describe("正常系", () => {
    it("入力: すべてそろっていれば ok で、状態は書かずに 4 つを根拠に出す", async () => {
      const r = await prod.check(checkCtx());
      expect(r.ok).toBe(true);
      const notes = r.notes.join("\n");
      expect(notes).toContain("Disable trackable urls");
      expect(notes).toContain("SES のメールの種類は MARKETING");
      expect(notes).toContain("ses-feedback はデプロイ済み");
      expect(notes).toContain("CONTROL_MAUTIC_PUBLISH_CLIENT_");
    });
  });

  describe("異常系", () => {
    it.each([
      ["クリックの追跡の申告が無い", { conf: without("MAUTIC_PROD_TRACKABLE_URLS_DONE") }, "MAUTIC_PROD_TRACKABLE_URLS_DONE=yes"],
      ["メールの種類が TRANSACTIONAL", { aws: { "sesv2 get-account": { Details: { MailType: "TRANSACTIONAL" } } } }, "SES のメールの種類が TRANSACTIONAL"],
      ["ses-feedback の Secret に値が無い", { aws: { "secret comegin/prod/ses-feedback/MAUTIC_CLIENT_ID": {} } }, "comegin/prod/ses-feedback/MAUTIC_CLIENT_ID"],
      ["送信の認証情報が無い", { conf: without("CONTROL_MAUTIC_PUBLISH_CLIENT_ID") }, "CONTROL_MAUTIC_PUBLISH_CLIENT_ID"],
      ["送信の認証情報がほかの用途と同じ", { conf: { ...CONF, MAUTIC_CLIENT_ID: PUBLISH.CONTROL_MAUTIC_PUBLISH_CLIENT_ID } }, "MAUTIC_CLIENT_ID"],
    ])("入力: %sと ok:false で、値は出さない", async (_name, options, expected) => {
      const r = await prod.check(checkCtx(options));
      expect(r.ok).toBe(false);
      expect(r.notes.join("\n")).toContain(expected);
      expect(r.notes.join("\n")).not.toContain(PUBLISH.CONTROL_MAUTIC_PUBLISH_CLIENT_ID);
    });

    it("入力: 実物はそろっていても状態に yes が無ければ、状態に未記録（apply で置く）で ok:false", async () => {
      const r = await prod.check(checkCtx({ stateValues: SETUP_DONE }));
      expect(r.ok).toBe(false);
      const notes = r.notes.join("\n");
      expect(notes).toContain("SES のメールの種類は MARKETING だが、状態に未記録（SES_PROD_MAIL_TYPE_MARKETING。apply で置く）");
      expect(notes).toContain("ses-feedback はそろっているが、状態に未記録（MAUTIC_PROD_SES_FEEDBACK_DONE。apply で置く）");
    });

    it("入力: 実物が崩れているのに状態が yes のままなら、古い yes が残っていると出して ok:false", async () => {
      stack.outputs = [];
      const r = await prod.check(checkCtx({ aws: { "sesv2 get-account": { Details: { MailType: "TRANSACTIONAL" } } } }));
      expect(r.ok).toBe(false);
      const notes = r.notes.join("\n");
      expect(notes).toContain("状態の SES_PROD_MAIL_TYPE_MARKETING=yes は古い（apply で消す）");
      expect(notes).toContain("状態の MAUTIC_PROD_SES_FEEDBACK_DONE=yes は古い（apply で消す）");
    });

    it.each([
      ["スタックが無い", new Error("スタック comegin-prod が無い"), false],
      ["AWS を読めない", Object.assign(new Error("AccessDenied"), { name: "AwsUnavailable" }), true],
    ])("サーバ: 本番スタックが読めない（%s）ときは、ses-feedback の出力が読めないことも理由に出す", async (_name, error, unavailable) => {
      stack.error = error;
      // AWS を読めないだけのときは、ほかに欠けがあるときに理由が notes に残る（欠けが無ければ AwsUnavailable）
      const r = await prod.check(checkCtx({ conf: without("MAUTIC_PROD_TRACKABLE_URLS_DONE") }));
      expect(r.ok).toBe(false);
      expect(r.notes.join("\n")).toContain("ses-feedback のスタックの出力が読めない");
      if (unavailable) await expect(prod.check(checkCtx())).rejects.toThrow("ses-feedback のスタックの出力が読めない");
    });

    it.each([
      ["SES", { "sesv2 get-account": new Error("AccessDenied") }],
      ["Secret", { "secret comegin/prod/ses-feedback/MAUTIC_CLIENT_ID": new Error("AccessDenied") }],
    ])("サーバ: %s を読めず、ほかがそろっていれば AwsUnavailable（確かめられない）", async (_name, aws) => {
      await expect(prod.check(checkCtx({ aws }))).rejects.toMatchObject({ name: "AwsUnavailable" });
    });

    it("サーバ: SES を読めず、ほかにも欠けがあれば ok:false のまま根拠に足す", async () => {
      const r = await prod.check(checkCtx({ conf: without("MAUTIC_PROD_TRACKABLE_URLS_DONE"), aws: { "sesv2 get-account": new Error("AccessDenied") } }));
      expect(r.ok).toBe(false);
      expect(r.notes.join("\n")).toContain("SES のメールの種類を確かめられない");
    });
  });
});
