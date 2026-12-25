import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigError, loadControlPlaneConfig, resolveDataDir } from "../src/config.js";

const HOME = "/home/tester";
const BASE = { CONTROL_MAIN_CHECKOUT: "/srv/main", CONTROL_WORKTREE: "/srv/worktree" };

let stderr: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  // os.homedir() は HOME を見る
  vi.stubEnv("HOME", HOME);
  stderr = vi.spyOn(console, "error").mockImplementation(() => {});
});

/** 失敗させて、例外の文言と stderr に出た文言を返す。 */
function failWith(env: NodeJS.ProcessEnv): { message: string; logged: string } {
  try {
    loadControlPlaneConfig(env);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return { message: (error as Error).message, logged: stderr.mock.calls.map((call) => String(call[0])).join("\n") };
  }
  throw new Error("ConfigError にならなかった");
}

describe("resolveDataDir", () => {
  describe("正常系", () => {
    it("空入力: 未設定・空白だけなら ~/.local/share/comegin-control", () => {
      expect(resolveDataDir({})).toBe(`${HOME}/.local/share/comegin-control`);
      expect(resolveDataDir({ CONTROL_DATA_DIR: "  " })).toBe(`${HOME}/.local/share/comegin-control`);
      expect(resolveDataDir({ CONTROL_DATA_DIR: "" })).toBe(`${HOME}/.local/share/comegin-control`);
    });

    it("~ と ~/ を展開し、それ以外はそのまま", () => {
      expect(resolveDataDir({ CONTROL_DATA_DIR: "~" })).toBe(HOME);
      expect(resolveDataDir({ CONTROL_DATA_DIR: "~/data" })).toBe(`${HOME}/data`);
      expect(resolveDataDir({ CONTROL_DATA_DIR: "/var/lib/cp" })).toBe("/var/lib/cp");
      expect(resolveDataDir({ CONTROL_DATA_DIR: "~other/x" })).toBe("~other/x");
    });

    it("前後の空白を落としてから解決する", () => {
      expect(resolveDataDir({ CONTROL_DATA_DIR: "  /var/lib/cp  " })).toBe("/var/lib/cp");
    });
  });
});

describe("loadControlPlaneConfig: 中核", () => {
  describe("正常系", () => {
    it("必須だけ設定すれば、任意の連携はすべて無効（null）で、スケジューラは止めたまま", () => {
      expect(loadControlPlaneConfig(BASE)).toEqual({
        dataDir: `${HOME}/.local/share/comegin-control`,
        mainCheckout: "/srv/main",
        worktree: "/srv/worktree",
        schedulerEnabled: false,
        agentHome: null,
        cycleAnchor: null,
        anthropic: null,
        siteUrl: null,
        github: null,
        aws: null,
        voiceAttachments: null,
        miswrite: null,
        n8nExport: null,
        strapi: null,
        openai: null,
        gemini: null,
        videoRender: { docker: false, image: "comegin-video-render:0.10.59", maxBitrate: "4M" },
        deploy: null,
        mautic: null,
        mauticPublish: null,
        campaignSend: { ready: false, segmentId: null, hours: { from: 8, to: 23 } },
        worktreeSync: true,
        status: null,
        statusConfigError: null,
      });
    });

    it("引数を省くと process.env を読む", () => {
      vi.stubEnv("CONTROL_MAIN_CHECKOUT", "/from/env/main");
      vi.stubEnv("CONTROL_WORKTREE", "/from/env/wt");
      expect(loadControlPlaneConfig().mainCheckout).toBe("/from/env/main");
    });

    it("~/ のパスはホームに展開する", () => {
      const config = loadControlPlaneConfig({
        CONTROL_MAIN_CHECKOUT: "~/main",
        CONTROL_WORKTREE: "~/wt",
        CONTROL_DATA_DIR: "~/data",
        CONTROL_AGENT_HOME: "~/agent-home",
      });
      expect(config).toMatchObject({
        mainCheckout: `${HOME}/main`,
        worktree: `${HOME}/wt`,
        dataDir: `${HOME}/data`,
        agentHome: `${HOME}/agent-home`,
      });
    });

    it("CONTROL_SCHEDULER_ENABLED は true なら有効", () => {
      expect(loadControlPlaneConfig({ ...BASE, CONTROL_SCHEDULER_ENABLED: "true" }).schedulerEnabled).toBe(true);
      expect(loadControlPlaneConfig({ ...BASE, CONTROL_SCHEDULER_ENABLED: "false" }).schedulerEnabled).toBe(false);
    });

    it("空入力: CONTROL_SCHEDULER_ENABLED が空文字なら false", () => {
      expect(loadControlPlaneConfig({ ...BASE, CONTROL_SCHEDULER_ENABLED: "" }).schedulerEnabled).toBe(false);
    });

    it("ANTHROPIC_API_KEY と SITE_URL は設定されていれば使う", () => {
      const config = loadControlPlaneConfig({ ...BASE, ANTHROPIC_API_KEY: "sk-ant-x", SITE_URL: "https://comegin.com" });
      expect(config.anthropic).toEqual({ apiKey: "sk-ant-x" });
      expect(config.siteUrl).toBe("https://comegin.com");
    });

    it("空入力: 任意の変数が空文字・空白だけなら未設定と同じに扱う（env ファイルの `VAR=`）", () => {
      const config = loadControlPlaneConfig({
        ...BASE,
        CONTROL_DATA_DIR: "",
        CONTROL_AGENT_HOME: "  ",
        ANTHROPIC_API_KEY: "",
        SITE_URL: " ",
        CONTROL_N8N_EXPORT_URL: "",
        CONTROL_N8N_EXPORT_API_KEY: "",
      });
      expect(config).toMatchObject({
        dataDir: `${HOME}/.local/share/comegin-control`,
        agentHome: null,
        anthropic: null,
        siteUrl: null,
        n8nExport: null,
      });
    });
  });

  describe("異常系", () => {
    it.each([
      ["未設定", {}],
      ["空文字（env ファイルの `VAR=`）", { CONTROL_MAIN_CHECKOUT: "", CONTROL_WORKTREE: "" }],
      ["空白だけ", { CONTROL_MAIN_CHECKOUT: "   ", CONTROL_WORKTREE: "\t" }],
    ])("空入力: CONTROL_MAIN_CHECKOUT・CONTROL_WORKTREE が %s なら ConfigError", (_label, env) => {
      const { message } = failWith(env);
      expect(message).toMatch(/CONTROL_MAIN_CHECKOUT/);
      expect(message).toMatch(/CONTROL_WORKTREE/);
    });

    it("入力: CONTROL_MAIN_CHECKOUT・CONTROL_WORKTREE が相対パスなら ConfigError", () => {
      const { message } = failWith({ CONTROL_MAIN_CHECKOUT: "main", CONTROL_WORKTREE: "./wt" });
      expect(message).toMatch(/CONTROL_MAIN_CHECKOUT: 絶対パス/);
      expect(message).toMatch(/CONTROL_WORKTREE: 絶対パス/);
    });

    it.each([
      ["CONTROL_DATA_DIR", "data"],
      ["CONTROL_DATA_DIR", "./data"],
      ["CONTROL_AGENT_HOME", "agent-home"],
    ])("入力: %s が相対パス（%s）なら ConfigError（cwd 次第で作業ツリーの中を指しうるため）", (name, value) => {
      expect(failWith({ ...BASE, [name]: value }).message).toMatch(new RegExp(`${name}.*絶対パス`));
    });

    it.each(["yes", "1", "TRUE"])("入力: CONTROL_SCHEDULER_ENABLED が true / false 以外（%s）なら ConfigError", (value) => {
      expect(failWith({ ...BASE, CONTROL_SCHEDULER_ENABLED: value }).message).toMatch(/CONTROL_SCHEDULER_ENABLED/);
    });

    it("入力: SITE_URL が URL の形でなければ ConfigError", () => {
      expect(failWith({ ...BASE, SITE_URL: "comegin.com" }).message).toMatch(/SITE_URL: /);
    });
  });
});

describe("loadControlPlaneConfig: グループ（全部未設定か全部設定）", () => {
  const GITHUB = {
    GITHUB_TOKEN: "ghp_x",
    GITHUB_REPOSITORY: "kamegin4-aws/repo.name",
    I13_ISSUE_NUMBER: "13",
    I13_REVIEWER: "reviewer",
  };
  const MISWRITE = {
    MISWRITE_CHATWOOT_BASE_URL: "https://chat.example.com//",
    MISWRITE_CHATWOOT_ACCOUNT_ID: "2",
    MISWRITE_CHATWOOT_API_TOKEN: "tok",
    MISWRITE_AGENT_USER_ID: "7",
  };

  describe("正常系", () => {
    it("GitHub は全部そろえば有効で、数値を変換し、ベースブランチの既定は main", () => {
      expect(loadControlPlaneConfig({ ...BASE, ...GITHUB }).github).toEqual({
        token: "ghp_x",
        repository: "kamegin4-aws/repo.name",
        baseBranch: "main",
        issueNumber: 13,
        reviewer: "reviewer",
      });
    });

    it("GITHUB_BASE_BRANCH を設定すればそのブランチを使う（グループの必須には含めない）", () => {
      expect(loadControlPlaneConfig({ ...BASE, ...GITHUB, GITHUB_BASE_BRANCH: "develop" }).github?.baseBranch).toBe("develop");
      expect(loadControlPlaneConfig({ ...BASE, GITHUB_BASE_BRANCH: "develop" }).github).toBeNull();
    });

    it("AWS は REGION と BUCKET で有効になり、PROFILE と名前空間は任意", () => {
      expect(loadControlPlaneConfig({ ...BASE, AWS_REGION: "ap-northeast-1", RUNLOG_BUCKET: "b" }).aws).toEqual({
        region: "ap-northeast-1",
        profile: null,
        runlogBucket: "b",
        heartbeatNamespace: "ComeGin/Onprem",
      });
      expect(
        loadControlPlaneConfig({
          ...BASE,
          AWS_REGION: "ap-northeast-1",
          RUNLOG_BUCKET: "b",
          AWS_PROFILE: "comegin-onprem",
          HEARTBEAT_NAMESPACE: "ComeGin/Test",
        }).aws,
      ).toMatchObject({ profile: "comegin-onprem", heartbeatNamespace: "ComeGin/Test" });
    });

    it("突き合わせは全部そろえば有効で、ベース URL の末尾の / を落とす", () => {
      expect(loadControlPlaneConfig({ ...BASE, ...MISWRITE }).miswrite).toEqual({
        baseUrl: "https://chat.example.com",
        accountId: 2,
        apiToken: "tok",
        agentUserId: 7,
      });
    });

    it("空入力: 空文字は未設定と同じに扱う（全部空ならグループは無効でエラーにしない）", () => {
      const empty = Object.fromEntries(Object.keys(MISWRITE).map((key) => [key, ""]));
      expect(loadControlPlaneConfig({ ...BASE, ...empty }).miswrite).toBeNull();
      const emptyGithub = Object.fromEntries(Object.keys(GITHUB).map((key) => [key, " "]));
      expect(loadControlPlaneConfig({ ...BASE, ...emptyGithub }).github).toBeNull();
    });
  });

  describe("異常系", () => {
    it("入力: 一部だけの設定は、足りない変数の名前を挙げて ConfigError", () => {
      const { message } = failWith({ ...BASE, GITHUB_TOKEN: "ghp_x", I13_REVIEWER: "r" });
      expect(message).toMatch(/GITHUB_REPOSITORY: GitHub（I-13） の他の変数が設定されているため必須です/);
      expect(message).toMatch(/I13_ISSUE_NUMBER: /);
      expect(message).not.toMatch(/GITHUB_TOKEN: /);
    });

    it("空入力: グループの一部が空文字なら、その変数を未設定として必須に挙げる", () => {
      const { message } = failWith({ ...BASE, ...MISWRITE, MISWRITE_CHATWOOT_API_TOKEN: "" });
      expect(message).toMatch(/MISWRITE_CHATWOOT_API_TOKEN: 誤った書き込みの突き合わせ の他の変数が設定されているため必須です/);
    });

    it("入力: AWS_PROFILE だけの設定は設定漏れとして REGION と BUCKET を求める", () => {
      const { message } = failWith({ ...BASE, AWS_PROFILE: "comegin" });
      expect(message).toMatch(/AWS_REGION: AWS_PROFILE が設定されているため必須です/);
      expect(message).toMatch(/RUNLOG_BUCKET: AWS_PROFILE が設定されているため必須です/);
    });

    it.each([
      ["GITHUB_REPOSITORY", { ...GITHUB, GITHUB_REPOSITORY: "no-slash" }],
      ["I13_ISSUE_NUMBER", { ...GITHUB, I13_ISSUE_NUMBER: "0" }],
      ["MISWRITE_CHATWOOT_ACCOUNT_ID", { ...MISWRITE, MISWRITE_CHATWOOT_ACCOUNT_ID: "abc" }],
      ["MISWRITE_CHATWOOT_BASE_URL", { ...MISWRITE, MISWRITE_CHATWOOT_BASE_URL: "not a url" }],
    ])("入力: %s の形が不正なら ConfigError", (name, env) => {
      expect(failWith({ ...BASE, ...env }).message).toMatch(new RegExp(`${name}: `));
    });
  });
});

describe("loadControlPlaneConfig: n8n の書き出し（CONTROL_N8N_EXPORT_*）", () => {
  const N8N = { CONTROL_N8N_EXPORT_URL: "https://n8n.example.test/", CONTROL_N8N_EXPORT_API_KEY: "n8n_api_key_value" };

  describe("正常系", () => {
    it("URL と API キーがそろえば有効で、URL の末尾の / を落とす", () => {
      expect(loadControlPlaneConfig({ ...BASE, ...N8N }).n8nExport).toEqual({
        baseUrl: "https://n8n.example.test",
        apiKey: "n8n_api_key_value",
      });
    });

    it("パスつきの URL も末尾の / だけを落とす（複数でも）", () => {
      const config = loadControlPlaneConfig({ ...BASE, ...N8N, CONTROL_N8N_EXPORT_URL: "http://127.0.0.1:5679/n8n//" });
      expect(config.n8nExport?.baseUrl).toBe("http://127.0.0.1:5679/n8n");
    });

    it.each([
      ["URL だけ", { CONTROL_N8N_EXPORT_URL: N8N.CONTROL_N8N_EXPORT_URL }],
      ["API キーだけ", { CONTROL_N8N_EXPORT_API_KEY: N8N.CONTROL_N8N_EXPORT_API_KEY }],
    ])("%s の設定は例外にせず null にする（n8n-export は skipped。グループの検査をしない）", (_label, env) => {
      expect(loadControlPlaneConfig({ ...BASE, ...env }).n8nExport).toBeNull();
    });

    it("空入力: 両方が未設定・空文字・空白だけなら null", () => {
      expect(loadControlPlaneConfig(BASE).n8nExport).toBeNull();
      expect(loadControlPlaneConfig({ ...BASE, CONTROL_N8N_EXPORT_URL: "", CONTROL_N8N_EXPORT_API_KEY: "" }).n8nExport).toBeNull();
      expect(loadControlPlaneConfig({ ...BASE, CONTROL_N8N_EXPORT_URL: " ", CONTROL_N8N_EXPORT_API_KEY: " " }).n8nExport).toBeNull();
    });

    it("空入力: API キーが空文字なら、URL があっても null", () => {
      expect(loadControlPlaneConfig({ ...BASE, ...N8N, CONTROL_N8N_EXPORT_API_KEY: "" }).n8nExport).toBeNull();
    });

    it("n8n の設定は GitHub のグループと独立している（GitHub が無くても n8nExport は有効）", () => {
      const config = loadControlPlaneConfig({ ...BASE, ...N8N });
      expect(config.github).toBeNull();
      expect(config.n8nExport).not.toBeNull();
    });
  });

  describe("異常系", () => {
    it.each(["n8n.example.test", "not a url", "/api/v1"])("入力: CONTROL_N8N_EXPORT_URL が URL の形でない（%s）なら ConfigError", (url) => {
      expect(failWith({ ...BASE, ...N8N, CONTROL_N8N_EXPORT_URL: url }).message).toMatch(/CONTROL_N8N_EXPORT_URL: /);
    });

    it("入力: API キーが無くても、URL の形が不正なら ConfigError（片方だけの扱いより形の検査が先）", () => {
      expect(failWith({ ...BASE, CONTROL_N8N_EXPORT_URL: "not a url" }).message).toMatch(/CONTROL_N8N_EXPORT_URL: /);
    });

    it("入力: 不正な URL と API キーの値は、例外にもログにも出さない", () => {
      const { message, logged } = failWith({
        ...BASE,
        CONTROL_N8N_EXPORT_URL: "secret-n8n-host-without-scheme",
        CONTROL_N8N_EXPORT_API_KEY: "n8n_SUPERSECRET_KEY_123",
      });
      for (const value of ["secret-n8n-host-without-scheme", "n8n_SUPERSECRET_KEY_123"]) {
        expect(message).not.toContain(value);
        expect(logged).not.toContain(value);
      }
    });
  });
});

describe("loadControlPlaneConfig: 設定の状況（CONTROL_SETUP_STATUS_ENABLED）", () => {
  const STATUS = {
    CONTROL_SETUP_STATUS_ENABLED: "true",
    CONTROL_STATUS_AWS_CREDENTIALS_FILE: "/home/tester/.config/comegin/control-plane/aws-credentials",
    CONTROL_STATUS_GITHUB_TOKEN_FILE: "/home/tester/.config/comegin/control-plane/github-token",
    CONTROL_STATUS_ALERT_TOPIC_ARN: "arn:aws:sns:ap-northeast-1:123456789012:comegin-prod-alerts",
    CONTROL_STATUS_WORKTREE: "/srv/repo",
    AWS_REGION: "ap-northeast-1",
    // AWS_REGION を設定すると、既存の AWS グループ（写しとハートビート）の規則で RUNLOG_BUCKET も必須になる
    RUNLOG_BUCKET: "comegin-prod-runlog-archive-123456789012",
    SITE_URL: "https://comegin.com",
  };

  describe("正常系", () => {
    it("空入力: すべて未設定なら無効（status は null）", () => {
      expect(loadControlPlaneConfig(BASE).status).toBeNull();
    });

    it("空入力: CONTROL_SETUP_STATUS_ENABLED が空文字・false なら、他の変数が空でも無効", () => {
      expect(loadControlPlaneConfig({ ...BASE, CONTROL_SETUP_STATUS_ENABLED: "" }).status).toBeNull();
      expect(loadControlPlaneConfig({ ...BASE, CONTROL_SETUP_STATUS_ENABLED: "false" }).status).toBeNull();
    });

    it("入力: 有効で必須がそろえば、既定（プロファイル default・リンクの根・リポジトリ）を補って有効になる", () => {
      expect(loadControlPlaneConfig({ ...BASE, ...STATUS }).status).toEqual({
        awsCredentialsFile: STATUS.CONTROL_STATUS_AWS_CREDENTIALS_FILE,
        awsProfile: "default",
        githubTokenFile: STATUS.CONTROL_STATUS_GITHUB_TOKEN_FILE,
        alertTopicArn: STATUS.CONTROL_STATUS_ALERT_TOPIC_ARN,
        linkBase: "http://127.0.0.1:3200",
        worktree: "/srv/repo",
        region: "ap-northeast-1",
        repository: "ComeGin/systematization-of-the-business-foundation",
        siteUrl: "https://comegin.com",
      });
    });

    it("入力: プロファイル・リンクの根・GITHUB_REPOSITORY を設定すればそれを使い、リンクの根の末尾の / は落とす", () => {
      const status = loadControlPlaneConfig({
        ...BASE,
        ...STATUS,
        CONTROL_STATUS_AWS_PROFILE: "comegin-prod-control-plane",
        CONTROL_STATUS_LINK_BASE: "https://comegin-next-js-dev.ngrok.app//",
        GITHUB_REPOSITORY: "owner/repo.name",
        // GITHUB_REPOSITORY だけでは I-13 のグループは有効にならない（残りが無いので例外になる）ため、4 つそろえる
        GITHUB_TOKEN: "ghp_x",
        I13_ISSUE_NUMBER: "13",
        I13_REVIEWER: "reviewer",
      }).status;
      expect(status).toMatchObject({
        awsProfile: "comegin-prod-control-plane",
        linkBase: "https://comegin-next-js-dev.ngrok.app",
        repository: "owner/repo.name",
      });
    });

    it("入力: ~/ のパスはホームに展開する", () => {
      const status = loadControlPlaneConfig({
        ...BASE,
        ...STATUS,
        CONTROL_STATUS_AWS_CREDENTIALS_FILE: "~/aws-credentials",
        CONTROL_STATUS_GITHUB_TOKEN_FILE: "~/github-token",
      }).status;
      expect(status).toMatchObject({ awsCredentialsFile: `${HOME}/aws-credentials`, githubTokenFile: `${HOME}/github-token` });
    });

    it("空入力: 任意の変数（プロファイル・リンクの根）が空文字なら既定を使う", () => {
      const status = loadControlPlaneConfig({ ...BASE, ...STATUS, CONTROL_STATUS_AWS_PROFILE: "", CONTROL_STATUS_LINK_BASE: " " }).status;
      expect(status).toMatchObject({ awsProfile: "default", linkBase: "http://127.0.0.1:3200" });
    });

    it("入力: 無効のときは、ほかの CONTROL_STATUS_* が設定されていても status は null（既存の SITE_URL はそのまま使える）", () => {
      const config = loadControlPlaneConfig({ ...BASE, ...STATUS, CONTROL_SETUP_STATUS_ENABLED: "false" });
      expect(config.status).toBeNull();
      expect(config.siteUrl).toBe("https://comegin.com");
    });
  });

  describe("異常系", () => {
    /** 設定の状況の誤りは ConfigError にしない（他の機能を止めない。spec 7）。status は null、理由は statusConfigError に入る */
    function statusErrorOf(env: NodeJS.ProcessEnv): string {
      const config = loadControlPlaneConfig(env);
      expect(config.status).toBeNull();
      expect(config.statusConfigError).not.toBeNull();
      return config.statusConfigError!;
    }

    it.each([
      "CONTROL_STATUS_AWS_CREDENTIALS_FILE",
      "CONTROL_STATUS_GITHUB_TOKEN_FILE",
      "CONTROL_STATUS_ALERT_TOPIC_ARN",
      "SITE_URL",
    ] as const)("空入力: 有効なのに %s が未設定なら、例外にせず、その変数名を statusConfigError に挙げる", (name) => {
      const env: NodeJS.ProcessEnv = { ...BASE, ...STATUS };
      delete env[name];
      expect(statusErrorOf(env)).toMatch(new RegExp(`${name}: CONTROL_SETUP_STATUS_ENABLED=true のため必須です`));
    });

    it("空入力: 有効なのに AWS_REGION が未設定（RUNLOG_BUCKET も無い）なら、例外にせず statusConfigError に挙げる", () => {
      const env: NodeJS.ProcessEnv = { ...BASE, ...STATUS };
      delete env.AWS_REGION;
      delete env.RUNLOG_BUCKET;
      expect(statusErrorOf(env)).toMatch(/AWS_REGION: CONTROL_SETUP_STATUS_ENABLED=true のため必須です/);
    });

    it("空入力: 有効なのに必須が空文字なら、未設定と同じに扱う", () => {
      const reason = statusErrorOf({ ...BASE, ...STATUS, CONTROL_STATUS_ALERT_TOPIC_ARN: "", SITE_URL: " " });
      expect(reason).toMatch(/CONTROL_STATUS_ALERT_TOPIC_ARN: /);
      expect(reason).toMatch(/SITE_URL: /);
    });

    it("空入力: 有効なのに必須が何も無ければ、5 つすべてを挙げ、他の機能の設定は読める", () => {
      const config = loadControlPlaneConfig({ ...BASE, CONTROL_SETUP_STATUS_ENABLED: "true" });
      expect(config.status).toBeNull();
      expect(config.mainCheckout).toBe("/srv/main");
      for (const name of ["CONTROL_STATUS_AWS_CREDENTIALS_FILE", "CONTROL_STATUS_GITHUB_TOKEN_FILE", "CONTROL_STATUS_ALERT_TOPIC_ARN", "AWS_REGION", "SITE_URL"]) {
        expect(config.statusConfigError).toMatch(new RegExp(`${name}: `));
      }
    });

    it.each(["CONTROL_STATUS_AWS_CREDENTIALS_FILE", "CONTROL_STATUS_GITHUB_TOKEN_FILE"])(
      "入力: 有効で %s が相対パスなら statusConfigError（無効のときは見ない）",
      (name) => {
        expect(statusErrorOf({ ...BASE, ...STATUS, [name]: "keys/file" })).toMatch(new RegExp(`${name}: 絶対パス`));
        const disabled = loadControlPlaneConfig({ ...BASE, [name]: "./file" });
        expect(disabled).toMatchObject({ status: null, statusConfigError: null });
      },
    );

    it.each(["sns:ap-northeast-1:123456789012:t", "arn:aws:s3:::bucket", "arn:aws:sqs:ap-northeast-1:123456789012:q", "topic"])(
      "入力: CONTROL_STATUS_ALERT_TOPIC_ARN が arn:aws:sns: で始まらない（%s）なら statusConfigError",
      (arn) => {
        expect(statusErrorOf({ ...BASE, ...STATUS, CONTROL_STATUS_ALERT_TOPIC_ARN: arn })).toMatch(/CONTROL_STATUS_ALERT_TOPIC_ARN: .*arn:aws:sns:/);
      },
    );

    it("入力: CONTROL_STATUS_LINK_BASE が URL の形でなければ statusConfigError", () => {
      expect(statusErrorOf({ ...BASE, ...STATUS, CONTROL_STATUS_LINK_BASE: "127.0.0.1:3200" })).toMatch(/CONTROL_STATUS_LINK_BASE: /);
    });

    it("入力: CONTROL_SETUP_STATUS_ENABLED が true / false 以外なら statusConfigError", () => {
      expect(statusErrorOf({ ...BASE, CONTROL_SETUP_STATUS_ENABLED: "yes" })).toMatch(/CONTROL_SETUP_STATUS_ENABLED: true か false/);
    });

    it("入力: 誤りは WARN のログにも変数名と理由だけを出す", () => {
      loadControlPlaneConfig({ ...BASE, CONTROL_SETUP_STATUS_ENABLED: "true" });
      const logged = stderr.mock.calls.map((call) => String(call[0])).join("\n");
      expect(logged).toMatch(/WARN config 設定の状況の環境変数が不正なため、この機能だけを止めている: .*CONTROL_STATUS_ALERT_TOPIC_ARN/);
    });

    it("入力: 不正な値（トピックの ARN・パス）は、理由にもログにも出さない", () => {
      const reason = statusErrorOf({
        ...BASE,
        ...STATUS,
        CONTROL_STATUS_ALERT_TOPIC_ARN: "secret-not-an-arn-123456789012",
        CONTROL_STATUS_GITHUB_TOKEN_FILE: "relative/secret-token-path",
      });
      const logged = stderr.mock.calls.map((call) => String(call[0])).join("\n");
      for (const value of ["secret-not-an-arn-123456789012", "relative/secret-token-path"]) {
        expect(reason).not.toContain(value);
        expect(logged).not.toContain(value);
      }
    });

    it("入力: 他のグループの誤りは、これまでどおり ConfigError（設定の状況の誤りと混ざっても）", () => {
      const { message } = failWith({ ...BASE, CONTROL_SETUP_STATUS_ENABLED: "true", GITHUB_TOKEN: "x" });
      expect(message).toMatch(/GITHUB_REPOSITORY: /);
      expect(message).not.toMatch(/CONTROL_STATUS_/);
    });
  });
});

describe("loadControlPlaneConfig: メールの送信（campaign-send）", () => {
  const READ = {
    CONTROL_MAUTIC_URL: "https://mkt.example.test/",
    CONTROL_MAUTIC_CLIENT_ID: "read-id",
    CONTROL_MAUTIC_CLIENT_SECRET: "read-secret",
  };
  const PUBLISH = {
    CONTROL_MAUTIC_PUBLISH_CLIENT_ID: "publish-id-SECRET",
    CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET: "publish-secret-SECRET",
  };

  describe("正常系", () => {
    it("入力: 送信の 2 つと URL があれば mauticPublish になる（URL は読み取りと共用し、末尾の / を落とす）", () => {
      expect(loadControlPlaneConfig({ ...BASE, ...READ, ...PUBLISH }).mauticPublish).toEqual({
        baseUrl: "https://mkt.example.test",
        clientId: "publish-id-SECRET",
        clientSecret: "publish-secret-SECRET",
      });
    });

    it("空入力: 何も設定しなければ送らない設定（hours は 8-23）で、空文字も未設定と同じ", () => {
      const expected = { ready: false, segmentId: null, hours: { from: 8, to: 23 } };
      expect(loadControlPlaneConfig(BASE).campaignSend).toEqual(expected);
      const blank = loadControlPlaneConfig({
        ...BASE,
        CONTROL_MAUTIC_PUBLISH_CLIENT_ID: "",
        CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET: " ",
        CONTROL_CAMPAIGN_SEND_READY: "",
        CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID: "",
        CONTROL_CAMPAIGN_SEND_HOURS: "",
      });
      expect(blank.mauticPublish).toBeNull();
      expect(blank.campaignSend).toEqual(expected);
    });

    it("入力: ready は yes のときだけ true", () => {
      const ready = (value: string) => loadControlPlaneConfig({ ...BASE, CONTROL_CAMPAIGN_SEND_READY: value }).campaignSend.ready;
      expect(ready("yes")).toBe(true);
      for (const value of ["true", "YES", "no", "1"]) expect(ready(value)).toBe(false);
    });

    it("入力: セグメントの ID と時間帯を読む", () => {
      const config = loadControlPlaneConfig({
        ...BASE,
        CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID: "7",
        CONTROL_CAMPAIGN_SEND_HOURS: "0-24",
      });
      expect(config.campaignSend).toEqual({ ready: false, segmentId: 7, hours: { from: 0, to: 24 } });
    });
  });

  describe("異常系", () => {
    it.each([
      ["CONTROL_MAUTIC_PUBLISH_CLIENT_ID", "CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET"],
      ["CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET", "CONTROL_MAUTIC_PUBLISH_CLIENT_ID"],
    ] as const)("入力: %s だけなら ConfigError（値は出さない）", (given, missing) => {
      const { message, logged } = failWith({ ...BASE, ...READ, [given]: PUBLISH[given] });
      expect(message).toContain(`${missing}: `);
      expect(message).not.toContain(PUBLISH[given]);
      expect(logged).not.toContain(PUBLISH[given]);
    });

    it("入力: CONTROL_MAUTIC_URL が無いのに送信の 2 つがあれば ConfigError", () => {
      const { message, logged } = failWith({ ...BASE, ...PUBLISH });
      expect(message).toMatch(/CONTROL_MAUTIC_URL: /);
      for (const value of Object.values(PUBLISH)) {
        expect(message).not.toContain(value);
        expect(logged).not.toContain(value);
      }
    });

    it.each(["24-9", "9-9", "0-25", "9", "9-", "a-b", "9 - 23", "-1-5"])("入力: CONTROL_CAMPAIGN_SEND_HOURS=%s なら ConfigError", (hours) => {
      expect(failWith({ ...BASE, CONTROL_CAMPAIGN_SEND_HOURS: hours }).message).toMatch(/CONTROL_CAMPAIGN_SEND_HOURS: /);
    });

    it.each(["0", "-1", "1.5", "abc"])("入力: CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID=%s なら ConfigError", (id) => {
      expect(failWith({ ...BASE, CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID: id }).message).toMatch(
        /CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID: /,
      );
    });
  });
});

describe("loadControlPlaneConfig: キャンペーンの動画（BGM と書き出し。2026-12-25）", () => {
  const KEY = "AIzaSyTESTKEY-SECRET-0123456789";

  describe("正常系", () => {
    it("空入力: 何も設定しなければ gemini は null、videoRender は既定（docker を使わない・comegin-video-render:0.10.59・4M）", () => {
      const config = loadControlPlaneConfig(BASE);
      expect(config.gemini).toBeNull();
      expect(config.videoRender).toEqual({ docker: false, image: "comegin-video-render:0.10.59", maxBitrate: "4M" });
    });

    it("空入力: 空文字・空白だけは未設定と同じ（env ファイルの `VAR=`）", () => {
      const config = loadControlPlaneConfig({
        ...BASE,
        GEMINI_API_KEY: "",
        CONTROL_MUSIC_MODEL: " ",
        CONTROL_VIDEO_RENDER_DOCKER: "",
        CONTROL_VIDEO_RENDER_IMAGE: "",
        CONTROL_VIDEO_MAX_BITRATE: " ",
      });
      expect(config.gemini).toBeNull();
      expect(config.videoRender).toEqual({ docker: false, image: "comegin-video-render:0.10.59", maxBitrate: "4M" });
    });

    it("入力: キーがあれば gemini になり、音楽のモデルの既定は lyria-4", () => {
      expect(loadControlPlaneConfig({ ...BASE, GEMINI_API_KEY: KEY }).gemini).toEqual({ apiKey: KEY, musicModel: "lyria-4" });
      expect(loadControlPlaneConfig({ ...BASE, GEMINI_API_KEY: KEY, CONTROL_MUSIC_MODEL: "lyria-4.1-preview" }).gemini).toEqual({
        apiKey: KEY,
        musicModel: "lyria-4.1-preview",
      });
    });

    it("入力: CONTROL_VIDEO_RENDER_DOCKER=true のときだけ docker を使い、イメージとビットレートを読む（ダイジェスト付きも可）", () => {
      const image = `registry.example/comegin-video-render:0.10.59@sha256:${"a".repeat(64)}`;
      const config = loadControlPlaneConfig({
        ...BASE,
        CONTROL_VIDEO_RENDER_DOCKER: "true",
        CONTROL_VIDEO_RENDER_IMAGE: image,
        CONTROL_VIDEO_MAX_BITRATE: "2500k",
      });
      expect(config.videoRender).toEqual({ docker: true, image, maxBitrate: "2500k" });
      expect(loadControlPlaneConfig({ ...BASE, CONTROL_VIDEO_RENDER_DOCKER: "false" }).videoRender.docker).toBe(false);
    });

    it("入力: キーが AIza で始まらなければ WARN を出すだけで止めない（値は出さない）", () => {
      const odd = "not-a-google-key-SECRET";
      const config = loadControlPlaneConfig({ ...BASE, GEMINI_API_KEY: odd });
      expect(config.gemini).toEqual({ apiKey: odd, musicModel: "lyria-4" });
      const logged = stderr.mock.calls.map((call) => String(call[0])).join("\n");
      expect(logged).toMatch(/WARN config GEMINI_API_KEY が AIza で始まっていない/);
      expect(logged).not.toContain(odd);
    });

    it("入力: AIza で始まるキーなら警告を出さない", () => {
      loadControlPlaneConfig({ ...BASE, GEMINI_API_KEY: KEY });
      expect(stderr.mock.calls.map((call) => String(call[0])).join("\n")).not.toMatch(/GEMINI_API_KEY/);
    });
  });

  describe("異常系", () => {
    it.each(["Lyria-4", "lyria 4", "-lyria", "lyria/4", "a".repeat(65)])("入力: CONTROL_MUSIC_MODEL=%s なら ConfigError", (model) => {
      const { message, logged } = failWith({ ...BASE, GEMINI_API_KEY: KEY, CONTROL_MUSIC_MODEL: model });
      expect(message).toMatch(/CONTROL_MUSIC_MODEL: /);
      expect(message).not.toContain(KEY);
      expect(logged).not.toContain(KEY);
    });

    it.each(["yes", "1", "TRUE", "on"])("入力: CONTROL_VIDEO_RENDER_DOCKER=%s（true / false 以外）なら ConfigError", (value) => {
      expect(failWith({ ...BASE, CONTROL_VIDEO_RENDER_DOCKER: value }).message).toMatch(/CONTROL_VIDEO_RENDER_DOCKER: /);
    });

    it.each(["Comegin:1", "image name", "img;rm -rf /", "img:tag@sha256:short", "$(id)"])(
      "入力: CONTROL_VIDEO_RENDER_IMAGE=%s（イメージ名の形でない・シェルの特殊文字）なら ConfigError",
      (image) => {
        expect(failWith({ ...BASE, CONTROL_VIDEO_RENDER_IMAGE: image }).message).toMatch(/CONTROL_VIDEO_RENDER_IMAGE: /);
      },
    );

    it.each(["4", "4m", "0M", "4G", "123456M", "4 M"])("入力: CONTROL_VIDEO_MAX_BITRATE=%s なら ConfigError", (rate) => {
      expect(failWith({ ...BASE, CONTROL_VIDEO_MAX_BITRATE: rate }).message).toMatch(/CONTROL_VIDEO_MAX_BITRATE: /);
    });
  });
});

describe("loadControlPlaneConfig: エラーの出し方", () => {
  describe("異常系", () => {
    it("入力: 変数名と理由だけを stderr に出し、値（秘密値を含む）は例外にもログにも出さない", () => {
      const secret = "ghp_SUPERSECRETVALUE_1234567890";
      const { message, logged } = failWith({
        ...BASE,
        GITHUB_TOKEN: secret,
        MISWRITE_CHATWOOT_BASE_URL: "secret-host-without-scheme",
        MISWRITE_CHATWOOT_API_TOKEN: "chatwoot-token-zzz",
      });
      expect(message).toMatch(/^環境変数が不正です:/);
      expect(logged).toMatch(/ERROR config 環境変数が不正です:/);
      for (const value of [secret, "secret-host-without-scheme", "chatwoot-token-zzz"]) {
        expect(message).not.toContain(value);
        expect(logged).not.toContain(value);
      }
    });

    it("空入力: 環境変数が 1 つも無くても process.exit を呼ばずに例外で返す（ライブラリなので）", () => {
      const exit = vi.spyOn(process, "exit").mockImplementation(() => {
        throw new Error("exit が呼ばれた");
      });
      expect(() => loadControlPlaneConfig({})).toThrow(ConfigError);
      expect(exit).not.toHaveBeenCalled();
    });
  });
});
