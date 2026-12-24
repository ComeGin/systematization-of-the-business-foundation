// 監視アプリの setup が、自動配信（campaign-send）の値を書くことの単体テスト（docs/superpowers/specs/2026-12-24-campaign-auto-send-design.md の 6.2 の 0 番・7.3）。
//   - frontend/next-js/setup/prod/index.mjs: cycleSettings の送信の API 認証情報（止まる id next-js-prod:mautic-publish）と、
//     送信の前提の 3 つから作る CONTROL_CAMPAIGN_SEND_READY、email-optin のセグメントの ID。apply は古い yes を残さない
//   - frontend/next-js/setup/index.mjs（開発）: dev.conf の送信の認証情報と、状態のセグメントの ID を写す
// AWS・git・HTTP は偽物。環境変数ファイルは一時ディレクトリだけに置く。
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readEnvFile, writeEnvFile } from "../../lib/core.mjs";
import { fakeCtx, itemsByKey, recordingConfirm } from "../helpers/fake-ctx.mjs";
import { makeTempDir, removeTempDir } from "../helpers/temp-home.mjs";
import { CYCLE_JOB_IDS, apply, check, cycleSettings, enabledCycleJobs } from "../../../frontend/next-js/setup/prod/index.mjs";
import { GROUPS, apply as devApply } from "../../../frontend/next-js/setup/index.mjs";

const PUBLISH_ID = "publish-id-000000";
const PUBLISH_SECRET = "publish-secret-000000";
const PUBLISH = { CONTROL_MAUTIC_PUBLISH_CLIENT_ID: PUBLISH_ID, CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET: PUBLISH_SECRET };
const READER = { CONTROL_MAUTIC_CLIENT_ID: "reader-id-000000", CONTROL_MAUTIC_CLIENT_SECRET: "reader-secret-000000" };
const CONF = { ...READER, ...PUBLISH, MAUTIC_PROD_TRACKABLE_URLS_DONE: "yes" };
const STATE = { MAUTIC_PROD_SES_FEEDBACK_DONE: "yes", SES_PROD_MAIL_TYPE_MARKETING: "yes", MAUTIC_SEGMENT_ID_EMAIL_OPTIN: "7" };
const settings = ({ conf = CONF, stateValues = STATE } = {}) => cycleSettings(fakeCtx({ conf, stateValues }), null);
const without = (object, ...keys) => Object.fromEntries(Object.entries(object).filter(([k]) => !keys.includes(k)));
const textOf = (r) => [...r.stops["mautic-publish"], ...r.warns["mautic-publish"]].join("\n");

let dir;
beforeEach(() => {
  dir = makeTempDir("comegin-campaign-send-");
});
afterEach(() => removeTempDir(dir));

/** 承認済みの main のチェックアウトの体裁と、git だけが動く偽の run（aws などは失敗する） */
function checkoutScene({ envText } = {}) {
  const checkout = join(dir, "checkout");
  const worktree = join(dir, "worktree");
  mkdirSync(join(checkout, "frontend/next-js"), { recursive: true });
  mkdirSync(worktree, { recursive: true });
  writeFileSync(join(checkout, "frontend/next-js/package.json"), "{}\n");
  const envPath = join(checkout, "frontend/next-js/.env");
  if (envText !== undefined) writeFileSync(envPath, envText, { mode: 0o600 });
  const run = async (cmd, args) => {
    if (cmd === "git") return args.includes("rev-parse") ? "abcdef1234567890\n" : "1000\n";
    throw new Error(`${cmd} が使えない（偽）`);
  };
  const ctxOf = ({ conf = {}, stateValues = {}, overrides = {} } = {}) =>
    fakeCtx({ conf: { CONTROL_MAIN_CHECKOUT: checkout, ...conf }, stateValues, overrides: { phase: "operate", WORKTREE: worktree, run, ...overrides } });
  return { checkout, worktree, envPath, ctxOf };
}

describe("next-js-prod の自動配信の設定", () => {
  describe("正常系", () => {
    it("入力: 3 つの前提がそろうと CONTROL_CAMPAIGN_SEND_READY=yes で、送信の認証情報とセグメントの ID を書き、止まらず警告も無い", () => {
      const r = settings();
      expect(r.values).toMatchObject({ ...PUBLISH, CONTROL_CAMPAIGN_SEND_READY: "yes", CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID: "7", CONTROL_MAUTIC_URL: "https://mkt.comegin.com" });
      expect(r.stops["mautic-publish"]).toEqual([]);
      expect(r.warns["mautic-publish"]).toEqual([]);
    });

    it("空入力: 送信の認証情報が 2 つとも無ければ、止まらず「campaign-send は送らない」と警告し、4 つの値を空で書く（前の値を残さない）", () => {
      const r = settings({ conf: without(CONF, ...Object.keys(PUBLISH)), stateValues: {} });
      expect(r.stops["mautic-publish"]).toEqual([]);
      expect(textOf(r)).toContain("送信の資格情報が無いので campaign-send は送らない");
      expect(r.values).toMatchObject({
        CONTROL_MAUTIC_PUBLISH_CLIENT_ID: "",
        CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET: "",
        CONTROL_CAMPAIGN_SEND_READY: "",
        CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID: "",
      });
    });

    it("入力: campaign-send は周のジョブで、enabled: true なら周の設定の欠落で止める対象になる", () => {
      expect(CYCLE_JOB_IDS).toContain("campaign-send");
      mkdirSync(join(dir, "ops/schedules"), { recursive: true });
      writeFileSync(join(dir, "ops/schedules/campaign-send.yaml"), "id: campaign-send\nenabled: true\n");
      expect(enabledCycleJobs(dir)).toEqual(["campaign-send"]);
    });

    it("入力: apply は、前提がそろわなければ、後の手順で止まるときも環境変数ファイルの古い yes を空にする", async () => {
      const scene = checkoutScene({ envText: "CONTROL_CAMPAIGN_SEND_READY=yes\n" });
      const { overrides } = recordingConfirm("no");
      const ctx = scene.ctxOf({ overrides: { ...overrides, writeEnvFile } });
      await expect(apply(ctx)).rejects.toMatchObject({ kind: "confirm", id: "agent-worktree-later" });
      expect(readEnvFile(scene.envPath).CONTROL_CAMPAIGN_SEND_READY).toBe("");
    });

    it("入力: apply は、前提がそろっていれば、後の手順で止まるときに yes を書き足さない（書くのは本番の値を書く手順）", async () => {
      const scene = checkoutScene({ envText: "CONTROL_CAMPAIGN_SEND_READY=\n" });
      const { overrides } = recordingConfirm("no");
      const ctx = scene.ctxOf({ conf: CONF, stateValues: STATE, overrides: { ...overrides, writeEnvFile } });
      await expect(apply(ctx)).rejects.toMatchObject({ kind: "confirm" });
      expect(readEnvFile(scene.envPath).CONTROL_CAMPAIGN_SEND_READY).toBe("");
    });
  });

  describe("異常系", () => {
    it.each([
      ["MAUTIC_PROD_SES_FEEDBACK_DONE", { stateValues: without(STATE, "MAUTIC_PROD_SES_FEEDBACK_DONE") }],
      ["SES_PROD_MAIL_TYPE_MARKETING", { stateValues: without(STATE, "SES_PROD_MAIL_TYPE_MARKETING") }],
      ["MAUTIC_PROD_TRACKABLE_URLS_DONE", { conf: without(CONF, "MAUTIC_PROD_TRACKABLE_URLS_DONE") }],
    ])("入力: %s だけが欠けると CONTROL_CAMPAIGN_SEND_READY は空で、警告には欠けた名前だけを出す", (name, input) => {
      const r = settings(input);
      expect(r.values.CONTROL_CAMPAIGN_SEND_READY).toBe("");
      expect(r.stops["mautic-publish"]).toEqual([]);
      const warns = textOf(r);
      expect(warns).toContain(name);
      for (const other of ["MAUTIC_PROD_SES_FEEDBACK_DONE", "SES_PROD_MAIL_TYPE_MARKETING", "MAUTIC_PROD_TRACKABLE_URLS_DONE"].filter((n) => n !== name)) {
        expect(warns).not.toContain(other);
      }
    });

    it.each([["CONTROL_MAUTIC_PUBLISH_CLIENT_ID"], ["CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET"]])("入力: %s が欠けて片方だけなら止まり、2 つとも空にする", (key) => {
      const r = settings({ conf: without(CONF, key) });
      expect(r.stops["mautic-publish"].join("\n")).toContain(key);
      expect(r.values.CONTROL_MAUTIC_PUBLISH_CLIENT_ID).toBe("");
      expect(r.values.CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET).toBe("");
      expect(textOf(r)).not.toContain(PUBLISH_SECRET);
    });

    it("入力: 参照用の認証情報が無く CONTROL_MAUTIC_URL が空になるのに送信の認証情報があると止まる（監視アプリが起動しなくなる）", () => {
      const r = settings({ conf: without(CONF, ...Object.keys(READER)) });
      expect(r.values.CONTROL_MAUTIC_URL).toBe("");
      expect(r.stops["mautic-publish"].join("\n")).toContain("CONTROL_MAUTIC_URL");
      expect(r.values.CONTROL_MAUTIC_PUBLISH_CLIENT_ID).toBe("");
      expect(r.values.CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET).toBe("");
    });

    it.each(["MAUTIC_CLIENT_ID", "MAUTIC_RO_CLIENT_ID", "MAUTIC_SETUP_CLIENT_ID", "N8N_MAUTIC_CLIENT_ID", "CONTROL_MAUTIC_CLIENT_ID"])(
      "入力: 送信の認証情報の ID が %s と同じなら止まる（値は出さない）",
      (key) => {
        const r = settings({ conf: { ...CONF, [key]: PUBLISH_ID } });
        const stops = r.stops["mautic-publish"].join("\n");
        expect(stops).toContain(key);
        expect(stops).not.toContain(PUBLISH_ID);
        expect(r.values.CONTROL_MAUTIC_PUBLISH_CLIENT_ID).toBe("");
      },
    );

    it("入力: check は、前提がそろわないのに環境変数ファイルが yes のままなら prod-values を action にする", async () => {
      const scene = checkoutScene({ envText: "CONTROL_CAMPAIGN_SEND_READY=yes\n" });
      const r = await check(scene.ctxOf());
      const item = itemsByKey(r)["next-js-prod.prod-values"];
      expect(item).toMatchObject({ level: "action", stopId: "next-js-prod:prod-values" });
      expect(item.evidence).toContain("CONTROL_CAMPAIGN_SEND_READY");
    });

    it("入力: check は送信の認証情報の項目を P14 で返し、片方だけなら止まる id next-js-prod:mautic-publish を付ける", async () => {
      const scene = checkoutScene();
      const r = await check(scene.ctxOf({ conf: { CONTROL_MAUTIC_PUBLISH_CLIENT_ID: PUBLISH_ID } }));
      expect(itemsByKey(r)["next-js-prod.mautic-publish"]).toMatchObject({ step: "P14", level: "action", stopId: "next-js-prod:mautic-publish" });
      expect(JSON.stringify(r)).not.toContain(PUBLISH_ID);
    });
  });
});

describe("next-js（開発）の自動配信の設定", () => {
  /** 開発の apply を、環境変数を書いた後の Google のクライアントの手順（manual）まで動かす */
  async function runDev({ conf = {}, stateValues = {}, envText = "" } = {}) {
    const W = join(dir, "W");
    const main = join(dir, "main");
    const app = join(W, "frontend/next-js");
    mkdirSync(join(W, "backend/control-plane/dist"), { recursive: true });
    writeFileSync(join(W, "backend/control-plane/dist/index.js"), "\n");
    mkdirSync(app, { recursive: true });
    mkdirSync(join(main, "ops"), { recursive: true });
    writeFileSync(join(main, "ops/mcp-registry.yaml"), "{}\n");
    const envPath = join(app, ".env");
    writeFileSync(envPath, envText, { mode: 0o600 });
    const { asked, overrides } = recordingConfirm("yes");
    const ctx = fakeCtx({
      conf: { CONTROL_MAIN_CHECKOUT: main, ADMIN_EMAIL: "admin@comegin.com", ...conf },
      stateValues,
      overrides: {
        ...overrides,
        target: "dev",
        W,
        REPO: W,
        writeEnvFile,
        run: async (cmd, args) => (cmd === "pnpm" && args[0] === "--version" ? "11.0.0\n" : ""),
        manual: (id) => {
          throw Object.assign(new Error(id), { id, kind: "manual" });
        },
      },
    });
    const result = await devApply(ctx).catch((e) => e);
    return { env: readEnvFile(envPath), asked, result };
  }

  describe("正常系", () => {
    it("入力: dev.conf の送信の認証情報を写し、セグメントの ID は開発の状態から写す（古い ID は書き換える）", async () => {
      const { env, result } = await runDev({
        conf: PUBLISH,
        stateValues: { MAUTIC_SEGMENT_ID_EMAIL_OPTIN: "12" },
        envText: "CONTROL_MAUTIC_URL=http://127.0.0.1:8000\nCONTROL_MAUTIC_CLIENT_ID=r\nCONTROL_MAUTIC_CLIENT_SECRET=s\nCONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID=3\n",
      });
      expect(result.id).toBe("google-client");
      expect(env).toMatchObject({ ...PUBLISH, CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID: "12" });
      expect(GROUPS["Mautic の送信"]).toEqual(Object.keys(PUBLISH));
    });
  });

  describe("異常系", () => {
    it("入力: CONTROL_MAUTIC_URL が無ければ送信の認証情報を書かず、yes を求める（監視アプリが起動しなくなる）", async () => {
      const { env, asked, result } = await runDev({ conf: PUBLISH });
      expect(result.id).toBe("google-client");
      expect(env.CONTROL_MAUTIC_PUBLISH_CLIENT_ID ?? "").toBe("");
      expect(env.CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET ?? "").toBe("");
      const q = asked.find((a) => a.id === "mautic-publish-url");
      expect(`${q.title}\n${q.steps.join("\n")}`).toContain("CONTROL_MAUTIC_URL");
      expect(`${q.title}\n${q.steps.join("\n")}`).not.toContain(PUBLISH_SECRET);
    });

    it("入力: 送信の認証情報が片方だけなら例外（値は出さない）", async () => {
      const { result } = await runDev({ conf: { CONTROL_MAUTIC_PUBLISH_CLIENT_ID: PUBLISH_ID } });
      expect(result.message).toContain("Mautic の送信 の設定が中途半端");
      expect(result.message).not.toContain(PUBLISH_ID);
    });
  });
});
