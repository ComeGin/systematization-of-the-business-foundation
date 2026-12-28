// 基準 D の例外: ガードの判定そのものが realpath・シンボリックリンクの解決（ファイル操作）のため、
// os.tmpdir() の下の一時ディレクトリに実際のディレクトリとリンクを作って確かめる。Agent SDK は型だけを使う（呼ばない）。
import { mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import type { HookInput } from "@anthropic-ai/claude-agent-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type GuardPaths,
  checkPathAccess,
  checkWriteAccess,
  createPreToolUseGuard,
  inspectAgentSpecific,
  inspectToolCall,
} from "../../src/runner/hooks.js";
import { tempDir, writeAt } from "../helpers/runner.js";

let root: string;
let cleanup: () => void;
let paths: GuardPaths;
let wt: string;

beforeEach(() => {
  const temp = tempDir("cp-hooks-");
  root = realpathSync(temp.dir);
  cleanup = temp.cleanup;
  wt = join(root, "wt");
  for (const dir of ["wt", "data", "main", "home/.aws", "home/.config/comegin", "agenthome"]) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  paths = {
    worktree: wt,
    dataDir: join(root, "data"),
    mainCheckout: join(root, "main"),
    realHome: join(root, "home"),
    agentHome: join(root, "agenthome"),
    agentName: null,
    campaignSegmentId: 3,
  };
});

afterEach(() => cleanup());

describe("checkPathAccess（読み書き共通）", () => {
  describe("正常系", () => {
    it("作業ツリーの中は、存在しないファイルでも許す", () => {
      writeAt(wt, "docs/audits/gsc/a.md", "x");
      expect(checkPathAccess(join(wt, "docs/audits/gsc/a.md"), paths)).toBeNull();
      expect(checkPathAccess(join(wt, "docs/audits/gsc/new/b.md"), paths)).toBeNull();
      expect(checkPathAccess("docs/audits/gsc/a.md", paths)).toBeNull();
    });

    it.each([".env.example", ".env.sample", ".env.template", ".envrc-notes.md", ".github/workflows/ci.yml"])(
      "%s は秘匿ファイルとして扱わない",
      (relative) => {
        expect(checkPathAccess(join(wt, relative), paths)).toBeNull();
      },
    );

    it("作業ツリー自体がシンボリックリンクでも、その中は許す", () => {
      const link = join(root, "wt-link");
      symlinkSync(wt, link);
      expect(checkPathAccess(join(link, "docs/a.md"), { ...paths, worktree: link })).toBeNull();
      expect(checkPathAccess(join(wt, "docs/a.md"), { ...paths, worktree: link })).toBeNull();
    });

    it("空入力: 空のパスは作業ツリー自体を指すとして許す", () => {
      expect(checkPathAccess("", paths)).toBeNull();
    });

    it("空入力: CONTROL_AGENT_HOME が無い（null）ときも他の拒否は効く", () => {
      const withoutAgentHome = { ...paths, agentHome: null };
      expect(checkPathAccess(join(root, "agenthome/.claude.json"), withoutAgentHome)).toBe("file access is limited to the working tree");
      expect(checkPathAccess(join(root, "data/e15.sqlite"), withoutAgentHome)).toBe("this location is not accessible");
    });
  });

  describe("異常系", () => {
    it("入力: 作業ツリーの外は拒否する（.. で抜けるものも）", () => {
      expect(checkPathAccess("/etc/passwd", paths)).toBe("file access is limited to the working tree");
      expect(checkPathAccess("../outside.txt", paths)).toBe("file access is limited to the working tree");
      expect(checkPathAccess(join(wt, "docs/../../outside.txt"), paths)).toBe("file access is limited to the working tree");
    });

    it.each([
      [".env", "environment files are not accessible"],
      [".env.local", "environment files are not accessible"],
      [".env.production", "environment files are not accessible"],
      ["frontend/next-js/.env", "environment files are not accessible"],
      ["cloud/samconfig.toml", "samconfig.toml is not accessible"],
      ["secrets/key.pem", "secrets/ is not accessible"],
      ["a/secrets/b/c.txt", "secrets/ is not accessible"],
      [".git/config", ".git is not accessible"],
      ["sub/.git/HEAD", ".git is not accessible"],
    ])("入力: 作業ツリーの中でも %s は拒否する", (relative, reason) => {
      expect(checkPathAccess(join(wt, relative), paths)).toBe(reason);
    });

    it("入力: CONTROL_DATA_DIR・main・~/.aws・~/.config/comegin・CONTROL_AGENT_HOME を拒否する", () => {
      const denied = "this location is not accessible";
      expect(checkPathAccess(join(root, "data/e15.sqlite"), paths)).toBe(denied);
      expect(checkPathAccess(join(root, "main/.claude/agents/x.md"), paths)).toBe(denied);
      expect(checkPathAccess(join(root, "home/.aws/credentials"), paths)).toBe(denied);
      expect(checkPathAccess(join(root, "home/.config/comegin/setup/dev.state.json"), paths)).toBe(denied);
      expect(checkPathAccess(join(root, "agenthome/.claude.json"), paths)).toBe(denied);
    });

    it("入力: 拒否する場所が作業ツリーの中にあっても拒否する", () => {
      const nested = { ...paths, dataDir: join(wt, "var/control-data") };
      expect(checkPathAccess(join(wt, "var/control-data/e15.sqlite"), nested)).toBe("this location is not accessible");
    });

    it("入力: 作業ツリーの中のシンボリックリンクは実体で判定する", () => {
      symlinkSync(join(root, "main"), join(wt, "main-link"));
      writeAt(wt, ".env", "SECRET=1");
      symlinkSync(join(wt, ".env"), join(wt, "innocent.txt"));
      symlinkSync("/etc", join(wt, "etc-link"));
      expect(checkPathAccess(join(wt, "main-link/README.md"), paths)).toBe("this location is not accessible");
      expect(checkPathAccess(join(wt, "innocent.txt"), paths)).toBe("environment files are not accessible");
      expect(checkPathAccess(join(wt, "etc-link/new-file"), paths)).toBe("file access is limited to the working tree");
    });

    it("入力: 行き先の無いシンボリックリンクは、まだ無いファイルとはみなさずに拒否する", () => {
      const reason = "this path goes through a symbolic link that cannot be resolved";
      writeAt(wt, "docs/file.md", "x");
      symlinkSync(join(root, "outside-missing.md"), join(wt, "docs/dangling.md"));
      symlinkSync(join(wt, "docs/loop-b"), join(wt, "docs/loop-a"));
      symlinkSync(join(wt, "docs/loop-a"), join(wt, "docs/loop-b"));
      expect(checkPathAccess(join(wt, "docs/dangling.md"), paths)).toBe(reason);
      expect(checkPathAccess("docs/dangling.md/new/a.md", paths)).toBe(reason);
      expect(checkPathAccess(join(wt, "docs/loop-a"), paths)).toBe(reason);
      // リンクでない「まだ無いファイル」は今までどおり許す
      expect(checkPathAccess(join(wt, "docs/new/a.md"), paths)).toBeNull();
      expect(checkPathAccess(join(wt, "docs/file.md/a.md"), paths)).toBeNull();
    });

    it("入力: 作業ツリーと名前の前方が同じだけの兄弟ディレクトリは外として扱う", () => {
      mkdirSync(join(root, "wt-other"));
      expect(checkPathAccess(join(root, "wt-other/a.md"), paths)).toBe("file access is limited to the working tree");
    });
  });
});

describe("checkWriteAccess（書き込み系だけの追加の拒否）", () => {
  describe("正常系", () => {
    it.each([
      "docs/audits/gsc/AUD-2026-1004-gsc-0001.md",
      "docs/proposals/PRP-2026-0001.md",
      "frontend/verdant-virgo/src/components/Hero.astro",
      "ops-notes/memo.md",
      "cloudy/memo.md",
      "scripts/build.sh",
      "docs/dev-notes/run.sh",
      "frontend/verdant-virgo/src/config.json",
    ])("%s は書ける", (relative) => {
      expect(checkWriteAccess(join(wt, relative), paths)).toBeNull();
    });

    it(".github と名前の前方だけ同じディレクトリ（.github-notes）は拒否しない", () => {
      expect(checkWriteAccess(join(wt, ".github-notes/memo.md"), paths)).toBeNull();
    });

    it("作業ツリーの外は判定しない（checkPathAccess に任せる）", () => {
      expect(checkWriteAccess("/etc/package.json", paths)).toBeNull();
    });

    it("空入力: 空のパス（作業ツリー自体）には追加の拒否をしない", () => {
      expect(checkWriteAccess("", paths)).toBeNull();
    });
  });

  describe("異常系", () => {
    it.each([
      ["package.json", "package and build configuration cannot be written"],
      ["frontend/verdant-virgo/package.json", "package and build configuration cannot be written"],
      ["pnpm-lock.yaml", "package and build configuration cannot be written"],
      ["backend/x/pnpm-workspace.yaml", "package and build configuration cannot be written"],
      [".npmrc", "package and build configuration cannot be written"],
      [".pnpmfile.cjs", "package and build configuration cannot be written"],
      ["onprem/strapi/Dockerfile", "package and build configuration cannot be written"],
      ["onprem/strapi/Dockerfile.dev", "Dockerfile cannot be written"],
      ["frontend/verdant-virgo/node_modules/astro/index.js", "dependencies cannot be written"],
      ["frontend/verdant-virgo/lighthouserc.cjs", "executable config (*rc.js) cannot be written"],
      [".eslintrc.js", "executable config (*rc.js) cannot be written"],
      ["frontend/verdant-virgo/astro.config.mjs", "executable config (*.config.*) cannot be written"],
      ["backend/x/vitest.config.ts", "executable config (*.config.*) cannot be written"],
      ["middleware/n8n/compose.yml", "compose file cannot be written"],
      ["middleware/umami-master/docker-compose.override.yaml", "compose file cannot be written"],
      ["backend/mautic-system/dev/serve.sh", "scripts cannot be written"],
      [".claude/agents/seo-auditor.md", "this directory is managed by humans and cannot be written by agents"],
      [".claude", "this directory is managed by humans and cannot be written by agents"],
      ["ops/schedules/x.yaml", "this directory is managed by humans and cannot be written by agents"],
      ["cloud/template.yaml", "this directory is managed by humans and cannot be written by agents"],
    ])("入力: %s は書けない", (relative, reason) => {
      expect(checkWriteAccess(join(wt, relative), paths)).toBe(reason);
    });

    it("入力: 相対パスは作業ツリーから解決する", () => {
      expect(checkWriteAccess("package.json", paths)).toBe("package and build configuration cannot be written");
    });

    it("入力: シンボリックリンク経由でも実体のパスで判定する", () => {
      writeAt(wt, "frontend/package.json", "{}");
      symlinkSync(join(wt, "frontend/package.json"), join(wt, "notes.md"));
      expect(checkWriteAccess(join(wt, "notes.md"), paths)).toBe("package and build configuration cannot be written");
    });

    it.each([
      [".github/workflows/ci.yml", "this directory is managed by humans and cannot be written by agents"],
      [".github/dependabot.yml", "this directory is managed by humans and cannot be written by agents"],
      [".husky/pre-commit", "this directory is managed by humans and cannot be written by agents"],
      [".envrc", "package and build configuration cannot be written"],
      ["frontend/verdant-virgo/.envrc", "package and build configuration cannot be written"],
    ])("入力: 後で実行されるファイル %s は書けない", (path, reason) => {
      expect(checkWriteAccess(join(wt, path), paths)).toBe(reason);
    });
  });
});

describe("inspectToolCall", () => {
  describe("正常系", () => {
    it("MCP のツールはパスを見ない（許可リストと上流の ACCESS_LEVEL で守る）", () => {
      expect(inspectToolCall("mcp__strapi-prod__get_article", { path: "/etc/passwd" }, paths)).toBeNull();
    });

    it("Read は package.json を読める", () => {
      expect(inspectToolCall("Read", { file_path: join(wt, "package.json") }, paths)).toBeNull();
    });

    it("Glob の絶対パスの pattern が作業ツリーの中なら許す", () => {
      expect(inspectToolCall("Glob", { pattern: `${wt}/docs/**/*.md` }, paths)).toBeNull();
    });

    it("Grep の正規表現の pattern は検査しない", () => {
      expect(inspectToolCall("Grep", { pattern: "\\.\\./" }, paths)).toBeNull();
    });

    it("空入力: 入力が無くても（undefined・null・{}）落ちずに許す", () => {
      expect(inspectToolCall("Read", undefined, paths)).toBeNull();
      expect(inspectToolCall("Glob", null, paths)).toBeNull();
      expect(inspectToolCall("Write", {}, paths)).toBeNull();
    });

    it("空入力: file_path・pattern が空文字なら検査の対象にしない", () => {
      expect(inspectToolCall("Write", { file_path: "" }, paths)).toBeNull();
      expect(inspectToolCall("Glob", { pattern: "" }, paths)).toBeNull();
    });
  });

  describe("異常系", () => {
    it.each(["Bash", "PowerShell", "BashOutput", "KillShell"])("入力: %s は常に拒否する", (tool) => {
      expect(inspectToolCall(tool, { command: "ls" }, paths)).toBe("shell tools are not available");
    });

    it("空入力: シェル系は入力が無くても拒否する", () => {
      expect(inspectToolCall("Bash", undefined, paths)).toBe("shell tools are not available");
    });

    it("入力: Write・Edit・MultiEdit は package.json を書けない", () => {
      const file = join(wt, "package.json");
      for (const tool of ["Write", "Edit", "MultiEdit"]) {
        expect(inspectToolCall(tool, { file_path: file }, paths)).toBe("package and build configuration cannot be written");
      }
    });

    it("入力: NotebookEdit は notebook_path を見る", () => {
      expect(inspectToolCall("NotebookEdit", { notebook_path: join(wt, "node_modules/x.ipynb") }, paths)).toBe(
        "dependencies cannot be written",
      );
    });

    it("入力: Write でも作業ツリーの外・秘匿ファイルは checkPathAccess の理由で拒否する", () => {
      expect(inspectToolCall("Write", { file_path: join(wt, ".env") }, paths)).toBe("environment files are not accessible");
      expect(inspectToolCall("Write", { file_path: "/tmp/x.md" }, paths)).toBe("file access is limited to the working tree");
    });

    it("入力: Glob・Grep の path も検査する", () => {
      expect(inspectToolCall("Glob", { pattern: "*", path: join(root, "home/.aws") }, paths)).toBe(
        "this location is not accessible",
      );
      expect(inspectToolCall("Grep", { pattern: "x", path: join(wt, "secrets") }, paths)).toBe("secrets/ is not accessible");
    });

    it("入力: Glob の pattern に .. があれば拒否する", () => {
      expect(inspectToolCall("Glob", { pattern: "../**/*.md" }, paths)).toBe("patterns must not contain '..'");
      expect(inspectToolCall("Glob", { pattern: "docs/../../main/**" }, paths)).toBe("patterns must not contain '..'");
    });

    it("入力: Glob の絶対パスの pattern は、ワイルドカードの手前の部分で判定する", () => {
      expect(inspectToolCall("Glob", { pattern: `${root}/main/**/*.md` }, paths)).toBe("this location is not accessible");
      expect(inspectToolCall("Glob", { pattern: "/etc/*.conf" }, paths)).toBe("file access is limited to the working tree");
    });

    it("入力: Grep の glob に .. があれば拒否する", () => {
      expect(inspectToolCall("Grep", { pattern: "x", glob: "../*.ts" }, paths)).toBe("patterns must not contain '..'");
    });
  });
});

describe("inspectAgentSpecific（campaign-planner のメールの作成）", () => {
  const TOOL = "mcp__mautic-prod__mautic_create_record";
  const CODE_MODE_ONLY = "メールの template は mautic_code_mode にする（空だと、配信停止の後の再購読の画面がエラーになる）";
  const email = (overrides: Record<string, unknown> = {}) => ({
    resource: "emails",
    data: {
      name: "n",
      subject: "s",
      customHtml: "<p>本文</p><p>{unsubscribe_text}</p><p><a href=\"{resubscribe_url}\">配信を再開する</a></p>",
      emailType: "template",
      template: "mautic_code_mode",
      isPublished: false,
      ...overrides,
    },
  });

  describe("正常系", () => {
    it("本文に配信停止の文言 {unsubscribe_text} と、配信を再開するリンク {resubscribe_url} があるテンプレートのメールは許す", () => {
      expect(inspectAgentSpecific("campaign-planner", TOOL, email(), paths)).toBeNull();
    });

    it("data が JSON の文字列でも、トークンがあれば許す", () => {
      expect(inspectAgentSpecific("campaign-planner", TOOL, { resource: "emails", data: JSON.stringify(email().data) }, paths)).toBeNull();
    });

    it("ほかのエージェントにはこの検査をしない", () => {
      expect(inspectAgentSpecific("lead-ops", TOOL, email({ customHtml: "<p>本文</p>" }), paths)).toBeNull();
    });
  });

  describe("異常系", () => {
    it.each([
      ["リンクが無い", "<p>本文</p><p>{unsubscribe_text}</p>"],
      ["トークンが文字のままで、リンクになっていない", "<p>{unsubscribe_text}</p><p>{resubscribe_url}</p>"],
      ["リンク先が別の URL", '<p>{unsubscribe_text}</p><p><a href="https://comegin.com/">配信を再開する</a></p>'],
    ])("入力: 配信を再開するリンクが無いメールは拒否する（%s）", (_label, customHtml) => {
      expect(inspectAgentSpecific("campaign-planner", TOOL, email({ customHtml }), paths)).toBe(
        'メールの本文（customHtml）に、配信を再開するリンク（<a href="{resubscribe_url}">）を入れる',
      );
    });

    it("入力: 本文に {unsubscribe_text} が無いメールは拒否する（Mautic が List-Unsubscribe を付けず、夜間の案内も入らない）", () => {
      expect(inspectAgentSpecific("campaign-planner", TOOL, email({ customHtml: "<p>本文</p>" }), paths)).toBe(
        "Mautic emails must include the {unsubscribe_text} token in customHtml",
      );
    });

    it("入力: {unsubscribe_url} だけでは拒否する（夜間の案内を書いた設定の文言が入らない）", () => {
      expect(inspectAgentSpecific("campaign-planner", TOOL, email({ customHtml: "<a href=\"{unsubscribe_url}\">停止</a>" }), paths)).toBe(
        "Mautic emails must include the {unsubscribe_text} token in customHtml",
      );
    });

    it("空入力: customHtml が無い・空文字・文字列でないメールは拒否する", () => {
      for (const customHtml of [undefined, "", 123]) {
        expect(inspectAgentSpecific("campaign-planner", TOOL, email({ customHtml }), paths)).toBe(
          "Mautic emails must include the {unsubscribe_text} token in customHtml",
        );
      }
    });

    it("空入力: template が無い・空文字のメールは拒否する（配信停止の後の再購読の画面が 500 になる）", () => {
      for (const template of [undefined, null, ""]) {
        expect(inspectAgentSpecific("campaign-planner", TOOL, email({ template }), paths)).toBe(CODE_MODE_ONLY);
      }
    });

    it("入力: template が mautic_code_mode でないメールは拒否する", () => {
      for (const template of ["blank", "Mautic_Code_Mode", 1]) {
        expect(inspectAgentSpecific("campaign-planner", TOOL, email({ template }), paths)).toBe(CODE_MODE_ONLY);
      }
    });

    it("入力: emailType が template でないときは、トークンより先にその理由で拒否する", () => {
      expect(inspectAgentSpecific("campaign-planner", TOOL, email({ emailType: "list", customHtml: "<p>本文</p>" }), paths)).toBe(
        "Mautic emails must be created with emailType template",
      );
    });
  });
});

describe("inspectAgentSpecific（campaign-planner のキャンペーンの送信先）", () => {
  const TOOL = "mcp__mautic-prod__mautic_create_record";
  const campaign = (lists: unknown) => ({
    resource: "campaigns",
    data: { name: "n", isPublished: false, lists, events: [{ id: "new_1", type: "email.send", properties: { email: 12 } }] },
  });
  const ONLY_OPTIN = "キャンペーンの送信先は email-optin のセグメントだけ";

  describe("正常系", () => {
    it("入力: lists が email-optin のセグメント（設定の ID）1 つだけなら許す", () => {
      expect(inspectAgentSpecific("campaign-planner", TOOL, campaign([{ id: 3 }]), paths)).toBeNull();
    });

    it("入力: ID が文字列の数でも、同じ数なら許す（data が JSON の文字列でも）", () => {
      expect(inspectAgentSpecific("campaign-planner", TOOL, campaign([{ id: "3" }]), paths)).toBeNull();
      expect(inspectAgentSpecific("campaign-planner", TOOL, { resource: "campaigns", data: JSON.stringify(campaign([{ id: 3 }]).data) }, paths)).toBeNull();
    });

    it("入力: メールの作成には送信先の検査をしない（メールは lists を持たない）", () => {
      const email = {
        resource: "emails",
        data: { name: "n", subject: "s", customHtml: "<p>{unsubscribe_text}</p><p><a href=\"{resubscribe_url}\">配信を再開する</a></p>", emailType: "template", template: "mautic_code_mode", isPublished: false },
      };
      expect(inspectAgentSpecific("campaign-planner", TOOL, email, { ...paths, campaignSegmentId: null })).toBeNull();
    });
  });

  describe("異常系", () => {
    it("入力: 別のセグメントの ID は拒否する", () => {
      expect(inspectAgentSpecific("campaign-planner", TOOL, campaign([{ id: 4 }]), paths)).toBe(ONLY_OPTIN);
      expect(inspectAgentSpecific("campaign-planner", TOOL, campaign([{ id: "03x" }]), paths)).toBe(ONLY_OPTIN);
    });

    it("入力: セグメントが 2 つなら、email-optin を含んでいても拒否する", () => {
      expect(inspectAgentSpecific("campaign-planner", TOOL, campaign([{ id: 3 }, { id: 4 }]), paths)).toBe(ONLY_OPTIN);
      expect(inspectAgentSpecific("campaign-planner", TOOL, campaign([{ id: 3 }, { id: 3 }]), paths)).toBe(ONLY_OPTIN);
    });

    it("空入力: lists が無い・空の配列・配列でない・要素がオブジェクトでないときは拒否する", () => {
      for (const lists of [undefined, [], { id: 3 }, [3], [null], [{}]]) {
        expect(inspectAgentSpecific("campaign-planner", TOOL, campaign(lists), paths)).toBe(ONLY_OPTIN);
      }
    });

    it("空入力: 送信先のセグメントの ID が設定に無い（null）ときは、どの lists でも拒否する", () => {
      expect(inspectAgentSpecific("campaign-planner", TOOL, campaign([{ id: 3 }]), { ...paths, campaignSegmentId: null })).toBe(
        "送信先のセグメントの ID が設定に無い",
      );
    });
  });
});

describe("inspectAgentSpecific（campaign-planner は記事・原稿を書かず Web を読まない。2026-12-28）", () => {
  const assetPath = () => join(wt, "campaign-assets/PRP-2026-0007/email.md");

  describe("正常系", () => {
    it("入力: Read・Glob・Grep と Strapi の読み取り（get_article・list_article）は通す", () => {
      expect(inspectAgentSpecific("campaign-planner", "Read", { file_path: join(wt, "campaign-assets/PRP-2026-0007/manifest.yaml") }, paths)).toBeNull();
      expect(inspectAgentSpecific("campaign-planner", "Glob", { pattern: "campaign-assets/**" }, paths)).toBeNull();
      expect(inspectAgentSpecific("campaign-planner", "Grep", { pattern: "x" }, paths)).toBeNull();
      expect(inspectAgentSpecific("campaign-planner", "mcp__strapi-prod__get_article", { documentId: "o2rl" }, paths)).toBeNull();
      expect(inspectAgentSpecific("campaign-planner", "mcp__strapi-prod__list_article", {}, paths)).toBeNull();
    });

    it("入力: 未公開のメールの作成と Mautic の読み取りは通す", () => {
      const email = {
        resource: "emails",
        data: {
          name: "PRP-2026-0007 メール",
          subject: "s",
          customHtml: "<p>{unsubscribe_text}</p><p><a href=\"{resubscribe_url}\">配信を再開する</a></p>",
          emailType: "template",
          template: "mautic_code_mode",
          isPublished: false,
        },
      };
      expect(inspectAgentSpecific("campaign-planner", "mcp__mautic-prod__mautic_create_record", email, paths)).toBeNull();
      expect(inspectAgentSpecific("campaign-planner", "mcp__mautic-prod__mautic_list_records", { resource: "emails" }, paths)).toBeNull();
    });
  });

  describe("異常系", () => {
    it.each([
      "mcp__strapi-prod__create_article",
      "mcp__strapi__create_article",
      "mcp__strapi-mcp__create_article",
      "mcp__strapi-prod__update_article",
      "mcp__strapi__update_article",
    ])("入力: %s は拒否する", (tool) => {
      expect(inspectAgentSpecific("campaign-planner", tool, { documentId: "d", data: { title: "t" } }, paths)).toBe(
        "this agent does not create or update Strapi articles",
      );
    });

    it.each(["Write", "Edit", "MultiEdit", "NotebookEdit"])("入力: %s は campaign-assets/ の下でも拒否する", (tool) => {
      expect(inspectAgentSpecific("campaign-planner", tool, { file_path: assetPath(), notebook_path: assetPath() }, paths)).toBe(
        "this agent does not write files",
      );
    });

    it.each(["WebSearch", "WebFetch"])("入力: %s は拒否する", (tool) => {
      expect(inspectAgentSpecific("campaign-planner", tool, { url: "https://example.com/", query: "x" }, paths)).toBe("this agent does not use the web");
    });

    it("入力: Mautic の作成の検査はこれまでどおり（公開・{unsubscribe_text} なし・別のセグメント・セグメントの作成は拒む）", () => {
      const TOOL = "mcp__mautic-prod__mautic_create_record";
      const data = {
        name: "n",
        subject: "s",
        customHtml: "<p>{unsubscribe_text}</p><p><a href=\"{resubscribe_url}\">配信を再開する</a></p>",
        emailType: "template",
        template: "mautic_code_mode",
        isPublished: false,
      };
      const check = (input: unknown) => inspectAgentSpecific("campaign-planner", TOOL, input, paths);
      expect(check({ resource: "emails", data: { ...data, isPublished: true } })).toBe("Mautic records must be created with isPublished false");
      expect(check({ resource: "emails", data: { ...data, customHtml: "<p>本文</p>" } })).toBe(
        "Mautic emails must include the {unsubscribe_text} token in customHtml",
      );
      expect(check({ resource: "campaigns", data: { name: "n", isPublished: false, lists: [{ id: 4 }] } })).toBe(
        "キャンペーンの送信先は email-optin のセグメントだけ",
      );
      expect(check({ resource: "segments", data: { name: "n", isPublished: false } })).not.toBeNull();
    });

    it.each(["mcp__mautic-prod__mautic_update_record", "mcp__mautic-prod__mautic_delete_record"])("入力: Mautic の %s は拒否する", (tool) => {
      expect(inspectAgentSpecific("campaign-planner", tool, { resource: "emails", id: 12, data: { isPublished: false } }, paths)).not.toBeNull();
    });

    it("入力: Strapi の公開・削除はこれまでの理由で拒否する", () => {
      expect(inspectAgentSpecific("campaign-planner", "mcp__strapi-prod__publish_article", {}, paths)).toBe("publishing or deleting Strapi content is not allowed");
      expect(inspectAgentSpecific("campaign-planner", "mcp__strapi-prod__delete_article", {}, paths)).toBe("publishing or deleting Strapi content is not allowed");
    });
  });
});

describe("inspectAgentSpecific（distributable-builder）", () => {
  const BUILDER = "distributable-builder";
  const CREATE = "mcp__strapi-prod__create_article";
  const UPDATE = "mcp__strapi-prod__update_article";
  const PRP = "PRP-2026-0010";
  const scope = (resume: boolean, revisionDocumentId: string | null) => ({ ...paths, distributable: { proposalId: PRP, resume, revisionDocumentId } });
  const asNew = () => scope(false, null);
  const revision = () => scope(false, "doc-v1");
  const resume = (revisionDocumentId: string | null = null) => scope(true, revisionDocumentId);
  const assetPath = () => join(wt, "campaign-assets/PRP-2026-0010/manifest.yaml");
  const body = (extra: Record<string, unknown> = {}) => ({
    documentId: "doc-v1",
    data: {
      title: "題",
      description: "説明",
      blocks: [
        { __component: "shared.rich-text", body: "本文" },
        { __component: "shared.quote", title: "引用", body: "本文" },
      ],
      ...extra,
    },
  });
  const check = (tool: string, input: unknown, guard: GuardPaths) => inspectAgentSpecific(BUILDER, tool, input, guard);

  describe("正常系", () => {
    it("入力: 新規では下書きの create_article と campaign-assets/<PRP>/ への書き込みを許す", () => {
      expect(check(CREATE, { data: { title: "t", slug: "care-plan", blocks: [] } }, asNew())).toBeNull();
      expect(check(CREATE, { data: JSON.stringify({ title: "t" }) }, asNew())).toBeNull();
      expect(check("Write", { file_path: assetPath(), content: "x" }, asNew())).toBeNull();
      expect(check("Edit", { file_path: "campaign-assets/PRP-2026-0010/plugin/plugin.json" }, asNew())).toBeNull();
    });

    it("入力: 改訂では対象の documentId の本文の更新と、campaign-assets/<PRP>/ への書き込みを許す", () => {
      expect(check(UPDATE, body(), revision())).toBeNull();
      expect(check(UPDATE, { documentId: "doc-v1", data: JSON.stringify(body().data) }, revision())).toBeNull();
      expect(check("Write", { file_path: assetPath(), content: "x" }, revision())).toBeNull();
    });

    it("入力: 読み取り・Web の調査は通す", () => {
      for (const tool of ["Read", "Glob", "Grep", "WebSearch", "WebFetch", "mcp__strapi-prod__get_article", "mcp__strapi-prod__list_category"]) {
        expect(check(tool, {}, asNew()), tool).toBeNull();
      }
    });

    it("入力: 前の版の campaign-assets/ は読める", () => {
      const previous = join(wt, "campaign-assets/PRP-2026-0007/manifest.yaml");
      expect(check("Read", { file_path: previous }, revision())).toBeNull();
      expect(check("Glob", { pattern: "campaign-assets/PRP-2026-0007/**" }, revision())).toBeNull();
      expect(check("Grep", { pattern: "x", path: join(wt, "campaign-assets/PRP-2026-0007") }, revision())).toBeNull();
    });

    it("入力: 続きからでも読み取りは通す", () => {
      expect(check("Read", { file_path: assetPath() }, resume())).toBeNull();
      expect(check("mcp__strapi-prod__get_article", { documentId: "doc-v1" }, resume("doc-v1"))).toBeNull();
    });
  });

  describe("異常系", () => {
    it.each([
      "mcp__mautic-prod__mautic_create_record",
      "mcp__mautic-prod__mautic_list_records",
      "mcp__mautic-prod-ro__mautic_get_record",
      "mcp__mautic__mautic_update_record",
      "mcp__mautic__mautic_delete_record",
    ])("入力: Mautic の %s は拒否する", (tool) => {
      const input = { resource: "emails", data: { emailType: "template", customHtml: "{unsubscribe_text}", isPublished: false } };
      expect(check(tool, input, asNew())).toBe("this agent does not use Mautic");
    });

    it.each(["publish_article", "unpublish_article", "delete_article", "discard_article_draft"])("入力: Strapi の %s は拒否する", (operation) => {
      for (const server of ["strapi", "strapi-prod", "strapi-mcp"]) {
        expect(check(`mcp__${server}__${operation}`, { documentId: "doc-v1" }, revision())).toBe("publishing or deleting Strapi content is not allowed");
      }
    });

    it("入力: 改訂で create_article は拒否する", () => {
      expect(check(CREATE, { data: { title: "t" } }, revision())).toBe("a revision run updates the existing article: creating articles is not allowed");
      expect(check("mcp__strapi__create_article", { data: { title: "t" } }, revision())).not.toBeNull();
    });

    it("入力: 新規で update_article は拒否する", () => {
      expect(check(UPDATE, body(), asNew())).toBe("only the article of the revision target can be updated");
    });

    it("入力: 改訂でも別の documentId の更新は拒否する", () => {
      expect(check(UPDATE, { ...body(), documentId: "doc-other" }, revision())).toBe("only the article of the revision target can be updated");
      expect(check("mcp__strapi__update_article", { ...body(), documentId: "doc-other" }, revision())).not.toBeNull();
    });

    it("空入力: documentId が無い・文字列でない更新は拒否する", () => {
      for (const documentId of [undefined, null, "", 1, ["doc-v1"], { id: "doc-v1" }]) {
        expect(check(UPDATE, { ...body(), documentId }, revision()), String(documentId)).not.toBeNull();
      }
      expect(check(UPDATE, undefined, revision())).not.toBeNull();
    });

    it("空入力: data の形が読めない作成・更新は拒否する", () => {
      for (const data of [undefined, null, "", "{", "[1]", [], 1]) {
        expect(check(UPDATE, { documentId: "doc-v1", data }, revision()), String(data)).toBe("data must be a JSON object");
        expect(check(CREATE, { data }, asNew()), String(data)).toBe("data must be a JSON object");
      }
    });

    it("入力: 公開を含む作成・更新は拒否する", () => {
      expect(check(CREATE, { data: { title: "t", publishedAt: "2026-12-28T00:00:00Z" } }, asNew())).not.toBeNull();
      expect(check(CREATE, { status: "published", data: { title: "t" } }, asNew())).not.toBeNull();
      expect(check(UPDATE, body({ publishedAt: "2026-12-28T00:00:00Z" }), revision())).not.toBeNull();
      expect(check(UPDATE, { ...body(), status: "Published" }, revision())).not.toBeNull();
    });

    it.each(["slug", "cover", "first_published_at"])("入力: 更新の data.%s は null でも拒否する", (key) => {
      const reason = `updating the article ${key} is not allowed`;
      expect(check(UPDATE, body({ [key]: "x" }), revision())).toBe(reason);
      expect(check(UPDATE, body({ [key]: null }), revision())).toBe(reason);
      expect(check(UPDATE, { documentId: "doc-v1", data: JSON.stringify({ [key]: 3 }) }, revision())).toBe(reason);
    });

    it("入力: 更新の blocks に shared.rich-text・shared.quote 以外があれば拒否する", () => {
      const reason = "article blocks are limited to: shared.rich-text, shared.quote";
      for (const block of [
        { __component: "shared.media", file: 1 },
        { __component: "shared.video" },
        { __component: "shared.slider" },
        { body: "部品の指定が無い" },
        null,
        "shared.rich-text",
        ["shared.rich-text"],
      ]) {
        expect(check(UPDATE, body({ blocks: [{ __component: "shared.rich-text", body: "x" }, block] }), revision()), JSON.stringify(block)).toBe(reason);
      }
      for (const blocks of [null, "shared.rich-text", { __component: "shared.rich-text" }]) {
        expect(check(UPDATE, body({ blocks }), revision()), JSON.stringify(blocks)).toBe(reason);
      }
    });

    it("空入力: 更新に title・description・blocks のどれかが無い・空なら、足りない項目を理由に書いて拒否する", () => {
      const reason = (missing: string) =>
        `a revision must send title, description and blocks together (missing or empty: ${missing}): copy unchanged values from the published article, not from the draft`;
      for (const key of ["title", "description", "blocks"] as const) {
        const { [key]: _removed, ...rest } = body().data as Record<string, unknown>;
        expect(check(UPDATE, { documentId: "doc-v1", data: rest }, revision()), key).toBe(reason(key));
      }
      for (const key of ["title", "description"]) {
        for (const value of ["", " \n", null, 1, ["題"]]) {
          expect(check(UPDATE, body({ [key]: value }), revision()), `${key}: ${JSON.stringify(value)}`).toBe(reason(key));
        }
      }
      expect(check(UPDATE, body({ blocks: [] }), revision())).toBe(reason("blocks"));
      expect(check(UPDATE, { documentId: "doc-v1", data: { title: "題だけ" } }, revision())).toBe(reason("description, blocks"));
      expect(check(UPDATE, { documentId: "doc-v1", data: "{}" }, revision())).toBe(reason("title, description, blocks"));
    });

    it("入力: 続きからでは作成・更新・書き込みをすべて拒否する", () => {
      const article = "this run resumes an existing distributable (manifest.yaml exists): creating or updating articles is not allowed";
      expect(check(CREATE, { data: { title: "t" } }, resume())).toBe(article);
      // 引数が無くても、下書きの検査より先に止める
      expect(check(CREATE, undefined, resume())).toBe(article);
      expect(check(UPDATE, body(), resume("doc-v1"))).toBe(article);
      for (const tool of ["Write", "Edit", "MultiEdit", "NotebookEdit"]) {
        expect(check(tool, { file_path: assetPath(), notebook_path: assetPath() }, resume())).toBe(
          "this run resumes an existing distributable (manifest.yaml exists): file writes are not allowed",
        );
      }
      expect(check("Write", {}, resume())).not.toBeNull();
    });

    it("空入力: 対象の E-13 が無い実行（distributable が無い）では作成・更新・書き込みを拒否する", () => {
      const reason = "no distributable proposal was selected for this run: writing is not allowed";
      expect(check(CREATE, { data: { title: "t" } }, paths)).toBe(reason);
      expect(check(UPDATE, body(), paths)).toBe(reason);
      expect(check("Write", { file_path: assetPath(), content: "x" }, paths)).toBe(reason);
    });

    it("入力: campaign-assets/<PRP>/ の外への書き込みは拒否する（別の E-13・前方一致・直下・..・絶対パス・シンボリックリンクも）", () => {
      const reason = "file writes are limited to campaign-assets/PRP-2026-0010/";
      mkdirSync(join(wt, "campaign-assets", PRP), { recursive: true });
      mkdirSync(join(wt, "campaign-assets", "PRP-2026-0007"), { recursive: true });
      mkdirSync(join(wt, "docs"), { recursive: true });
      symlinkSync(join(wt, "docs"), join(wt, "campaign-assets", "docs-link"));
      symlinkSync(join(wt, "docs"), join(wt, "campaign-assets", PRP, "docs-link"));
      symlinkSync(join(wt, "campaign-assets", "PRP-2026-0007"), join(wt, "campaign-assets", PRP, "previous-link"));
      for (const path of [
        join(wt, "docs/a.md"),
        "docs/a.md",
        join(wt, "campaign-assets/../docs/a.md"),
        "campaign-assets/../../outside.md",
        join(root, "outside.md"),
        join(wt, "campaign-assets-other/a.md"),
        join(wt, "campaign-assets/docs-link/a.md"),
        join(wt, "campaign-assets/a.md"),
        "campaign-assets/manifest.yaml",
        join(wt, "campaign-assets/PRP-2026-0007/manifest.yaml"),
        join(wt, "campaign-assets/PRP-2026-0009/manifest.yaml"),
        "campaign-assets/PRP-2026-0010-x/a.md",
        join(wt, "campaign-assets/PRP-2026-00100/a.md"),
        "campaign-assets/PRP-2026-0010/../PRP-2026-0007/manifest.yaml",
        join(wt, "campaign-assets/PRP-2026-0010/docs-link/a.md"),
        join(wt, "campaign-assets/PRP-2026-0010/previous-link/manifest.yaml"),
      ]) {
        expect(check("Write", { file_path: path, content: "x" }, asNew()), path).toBe(reason);
        expect(check("NotebookEdit", { notebook_path: path }, revision()), path).toBe(reason);
      }
    });

    it("入力: 自分の campaign-assets/<PRP> が別の E-13 へのシンボリックリンクなら、書き込みを拒否する", () => {
      mkdirSync(join(wt, "campaign-assets", "PRP-2026-0007"), { recursive: true });
      symlinkSync(join(wt, "campaign-assets", "PRP-2026-0007"), join(wt, "campaign-assets", PRP));
      expect(check("Write", { file_path: assetPath(), content: "x" }, asNew())).toBe("file writes are limited to campaign-assets/PRP-2026-0010/");
    });

    it("入力: 行き先の無いシンボリックリンクを通る書き込みは、行き先が後から作られうるので拒否する", () => {
      const reason = "this path goes through a symbolic link that cannot be resolved";
      mkdirSync(join(wt, "campaign-assets", PRP), { recursive: true });
      symlinkSync(join(root, "outside-missing.md"), join(wt, "campaign-assets", PRP, "file-link.md"));
      symlinkSync(join(root, "outside-missing"), join(wt, "campaign-assets", PRP, "dir-link"));
      for (const path of ["file-link.md", "dir-link/a.md", "dir-link/new/a.md"]) {
        expect(check("Write", { file_path: join(wt, "campaign-assets", PRP, path), content: "x" }, asNew()), path).toBe(reason);
        expect(check("Edit", { file_path: `campaign-assets/${PRP}/${path}` }, revision()), path).toBe(reason);
      }
    });

    it("入力: 自分の campaign-assets/<PRP> が行き先の無いシンボリックリンクなら、書き込みを拒否する", () => {
      mkdirSync(join(wt, "campaign-assets"), { recursive: true });
      symlinkSync(join(wt, "campaign-assets", "PRP-2026-0099"), join(wt, "campaign-assets", PRP));
      expect(check("Write", { file_path: assetPath(), content: "x" }, asNew())).toBe("this path goes through a symbolic link that cannot be resolved");
    });

    it("空入力: 提案の番号が空・PRP-YYYY-NNNN の形でない実行では、作成・更新・書き込みを拒否する", () => {
      const reason = "the proposal id of this run is invalid: writing is not allowed";
      for (const proposalId of ["", ".", "..", "PRP-2026-0010/..", "../docs", "PRP-2026-10", "PRP-2026-0010-x", "prp-2026-0010", "PRP-2026-0010\n"]) {
        const broken = (revisionDocumentId: string | null) => ({ ...paths, distributable: { proposalId, resume: false, revisionDocumentId } });
        expect(check("Write", { file_path: assetPath(), content: "x" }, broken(null)), JSON.stringify(proposalId)).toBe(reason);
        expect(check(CREATE, { data: { title: "t" } }, broken(null)), JSON.stringify(proposalId)).toBe(reason);
        expect(check(UPDATE, body(), broken("doc-v1")), JSON.stringify(proposalId)).toBe(reason);
      }
    });

    it("入力: ほかのエージェントには distributable の指定が効かない", () => {
      expect(inspectAgentSpecific("content-writer", CREATE, { data: { title: "t" } }, resume())).toBeNull();
      expect(inspectAgentSpecific("lead-ops", "Write", { file_path: join(wt, "docs/a.md") }, resume())).toBeNull();
    });
  });
});

describe("createPreToolUseGuard", () => {
  const call = (tool_name: string, tool_input: unknown): HookInput =>
    ({
      hook_event_name: "PreToolUse",
      session_id: "s",
      transcript_path: "/dev/null",
      cwd: wt,
      tool_name,
      tool_input,
      tool_use_id: "t",
    }) as unknown as HookInput;
  const options = () => ({ signal: new AbortController().signal });

  describe("正常系", () => {
    it("許すときは空のオブジェクトを返し、onDeny を呼ばない", async () => {
      const onDeny = vi.fn();
      const guard = createPreToolUseGuard(paths, onDeny);
      const result = await guard(call("Read", { file_path: join(wt, "a.md") }), "t", options());
      expect(result).toEqual({});
      expect(onDeny).not.toHaveBeenCalled();
    });

    it("空入力: tool_input が無い呼び出しは許す", async () => {
      const guard = createPreToolUseGuard(paths);
      expect(await guard(call("Read", undefined), "t", options())).toEqual({});
    });
  });

  describe("異常系", () => {
    it("入力: 拒否するときは PreToolUse の deny を返し、onDeny に理由を渡す", async () => {
      const onDeny = vi.fn();
      const guard = createPreToolUseGuard(paths, onDeny);
      const result = await guard(call("Write", { file_path: join(wt, "package.json") }), "t", options());
      expect(result).toEqual({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: "Denied by control-plane guard: package and build configuration cannot be written",
        },
      });
      expect(onDeny).toHaveBeenCalledWith("Write", "package and build configuration cannot be written");
    });

    it("入力: distributable-builder の続きから（agentName と distributable.resume）では、campaign-assets/ の中の Write もフックで deny にする", async () => {
      const onDeny = vi.fn();
      const guard = createPreToolUseGuard(
        { ...paths, agentName: "distributable-builder", distributable: { proposalId: "PRP-2026-0010", resume: true, revisionDocumentId: null } },
        onDeny,
      );
      const result = await guard(call("Write", { file_path: join(wt, "campaign-assets/PRP-2026-0010/plugin/plugin.json"), content: "x" }), "t", options());
      expect(result).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
      expect(onDeny).toHaveBeenCalledWith("Write", "this run resumes an existing distributable (manifest.yaml exists): file writes are not allowed");
      // 読み取りは通る
      expect(await guard(call("Read", { file_path: join(wt, "campaign-assets/PRP-2026-0010/manifest.yaml") }), "t", options())).toEqual({});
    });

    it("入力: onDeny が無くても拒否は返す（落ちない）", async () => {
      const guard = createPreToolUseGuard(paths);
      const result = await guard(call("Bash", { command: "cat .env" }), "t", options());
      expect(result).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
    });

    it("入力: 拒否の理由にパスの中身（秘匿ファイルの値）を含めない", async () => {
      writeAt(wt, ".env", "SECRET=very-secret-value");
      const onDeny = vi.fn();
      const result = await createPreToolUseGuard(paths, onDeny)(call("Read", { file_path: join(wt, ".env") }), "t", options());
      expect(JSON.stringify(result)).not.toContain("very-secret-value");
      expect(JSON.stringify(onDeny.mock.calls)).not.toContain("very-secret-value");
    });
  });
});
