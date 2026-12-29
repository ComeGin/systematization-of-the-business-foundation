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

/** 公開サイトのベース URL（config.siteUrl） */
const SITE = "https://www.example.com";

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
    siteUrl: SITE,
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
  const OWN_LINKS_ONLY = "メールに書ける URL は、公開サイトの記事（/blog/<slug>/）と {resubscribe_url} だけ";
  const FOOTER = '<p>{unsubscribe_text}</p><p><a href="{resubscribe_url}">配信を再開する</a></p>';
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

    it("入力: 公開サイトの記事へのリンク（UTM つき。& は &amp; でもよい）は、HTML5 の文書の形でも許す", () => {
      const link = `${SITE}/blog/record-keeping/?utm_source=mautic&amp;utm_medium=email&amp;utm_campaign=PRP-2026-0012`;
      const head = '<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>題</title></head><body style="margin:0;font-family:Hiragino Sans, sans-serif;color:#333333">\n<table width="100%" cellpadding="0"><tr><td style="padding:16px 8px !important">表<br/></td></tr></table><p>{contactfield=firstname}&nbsp;様。1.5 時間・2026.12 の改定・50%～80%・Q&amp;A・<strong>要点</strong></p>';
      expect(inspectAgentSpecific("campaign-planner", TOOL, email({ customHtml: `${head}<a href="${link}">記事</a>${FOOTER}` }), paths)).toBeNull();
      expect(inspectAgentSpecific("campaign-planner", TOOL, email({ customHtml: `<a href='${link}'>${SITE}/blog/record-keeping/</a>${FOOTER}` }), { ...paths, siteUrl: `${SITE}/` })).toBeNull();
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

    it.each([
      ["別のサイトへのリンク", '<a href="https://evil.example/">x</a>'],
      ["ホスト名の前方だけ同じリンク", '<a href="https://www.example.com.evil.example/blog/a/">x</a>'],
      ["利用者名の形に見せたリンク", '<a href="https://www.example.com@evil.example/blog/a/">x</a>'],
      ["スキームの無い別のサイト", '<a href="//evil.example/blog/a/">x</a>'],
      ["mailto", '<a href="mailto:a@example.com">x</a>'],
      ["記事でない自社のページ", `<a href="${SITE}/contact/">x</a>`],
      ["記事の一覧", `<a href="${SITE}/blog/">x</a>`],
      ["決めた UTM でないクエリの付いた記事", `<a href="${SITE}/blog/a/?e=1">x</a>`],
      ["文字で書いた別のサイトの URL", "<p>https://evil.example/ を開いてください</p>"],
      ["www で始まる文字", "<p>www.evil.example を開いてください</p>"],
      ["スキームの無いドメイン", "<p>evil-example.com/a を開いてください</p>"],
      ["< の後ろに隠したドメイン", "<p>1 < evil-example.com > 0</p>"],
      ["メールアドレス", "<p>info@evil-example.com へ</p>"],
      ["タグで分けたドメイン", "<p>evil-example<span>.com</span></p>"],
      ["名の差し込みで分けたドメイン", "<p>evil-example.{contactfield=firstname}com</p>"],
      ["名の差し込みで分けたリンク", '<{contactfield=firstname}a h{contactfield=firstname}ref="http{contactfield=firstname}s:/{contactfield=firstname}/evil.{contactfield=firstname}example/e">x</a>'],
      ["xmlns の形の文字に隠したリンク", "<p> xmlns=\"<a href='https://evil.example/'>x</a>\"</p>"],
    ])("入力: %s のあるメールは拒否する", (_label, part) => {
      expect(inspectAgentSpecific("campaign-planner", TOOL, email({ customHtml: `${part}${FOOTER}` }), paths)).toBe(OWN_LINKS_ONLY);
    });

    it.each([
      ["数値の文字参照", '<a href="https:&#47;&#47;evil.example/">x</a>', "文字参照 &#47"],
      ["; の無い数値の文字参照", '<p style="background:url&#40https&#58&#47&#47evil.example/p.gif&#41">x</p>', "文字参照 &#40https"],
      ["名前の文字参照", "<p>https&colon;&sol;&sol;evil.example/</p>", "文字参照 &colon;"],
      ["CSS のエスケープ", '<p style="background:u\\72l(h\\74tps\\00003a//evil.example/p.gif)">x</p>', "\\"],
      ["引用符の無いリンク", "<a href=https://evil.example/>x</a>", "閉じていないタグか、引用符で囲んでいない属性"],
      ["%XX で書いたタグ", "<p>%3Cimg src=%22https%3A%2F%2Fevil.example%2Fp.gif%22%3E</p>", "%XX の形の文字"],
      ["%XX で書いた差し込み", "<p>%7Bcontactfield=email%7D</p>", "%XX の形の文字"],
      ["= の後の NBSP で切れ目をずらした属性", "<table title=\u00a0\"x background='ht\ntps:/\n/evil.example/p.gif'\"></table>", "閉じていないタグか、引用符で囲んでいない属性"],
      ["= の後の全角の空白で切れ目をずらした属性", "<table title=\u3000\"x background='p.gif'\"></table>", "閉じていないタグか、引用符で囲んでいない属性"],
      ["既定値の付いた名の差し込み", "<p>{contactfield=firstname|.}</p>", "決めたもののほかの { }"],
      ["閉じていないタグ", '<a href="https://evil.example/" ', "閉じていないタグか、引用符で囲んでいない属性"],
      ["DOCTYPE の形の属性に隠したリンク", '<a title="<!doctype" href="https://evil.example/">x</a>', "コメントか宣言（<!DOCTYPE html> のほか）"],
      ["XHTML の宣言", '<html xmlns="http://www.w3.org/1999/xhtml"></html>', "属性 xmlns"],
      ["タブで隠した URL", '<p style="background:image-set(\'ht\ttps:/\t/evil.example/p.gif\' 1x)">x</p>', "タブなどの制御文字"],
      ["改行で隠した URL", '<p style="background:image-set(\'ht\ntps:/\n/evil.example/p.gif\' 1x)">x</p>', "style の中の引用符・かっこ・/"],
      ["別のサイトの画像", '<img src="https://evil.example/p.gif">', "<img>"],
      ["スタイルの要素", '<style>@import "https://evil.example/a.css";</style>', "<style>"],
      ["外の画像を読むスタイル", '<p style="background:url(https://evil.example/p.gif)">x</p>', "style の中の引用符・かっこ・/"],
      ["外の画像を読む属性", '<table background="p.gif"></table>', "属性 background"],
      ["別のページへ移る meta", '<meta http-equiv="refresh" content="0">', "属性 http-equiv"],
      ["コメント", '<!--[if mso]><a href="https://evil.example/">x</a><![endif]-->', "コメントか宣言（<!DOCTYPE html> のほか）"],
      ["宛先のアドレスの差し込み", "<p>{contactfield=email}</p>", "決めたもののほかの { }"],
      ["記事の URL に付けた宛先のアドレス", `<a href="${SITE}/blog/a/?e={contactfield=email}">x</a>`, "決めたもののほかの { }"],
      ["ほかのページの URL の差し込み", '<a href="{pagelink=1}">x</a>', "決めたもののほかの { }"],
    ])("入力: %s のあるメールは拒否する（使える書き方だけを許す）", (_label, part, what) => {
      expect(inspectAgentSpecific("campaign-planner", TOOL, email({ customHtml: `${part}${FOOTER}` }), paths)).toBe(`メールに使えない書き方がある: ${what}`);
    });

    it.each(["https://evil.example/ のご案内", "www.evil.example のご案内", "evil-example.com のご案内", "evil-example.{contactfield=firstname}com のご案内"])("入力: 件名が「%s」のメールは拒否する", (subject) => {
      expect(inspectAgentSpecific("campaign-planner", TOOL, email({ subject }), paths)).toBe(OWN_LINKS_ONLY);
    });

    it("空入力: 公開サイトの URL が設定に無ければ、メールを作らせない", () => {
      expect(inspectAgentSpecific("campaign-planner", TOOL, email(), { ...paths, siteUrl: null })).toBe("公開サイトの URL（SITE_URL）が設定に無い");
    });

    it.each(["bccAddress", "replyToAddress", "fromAddress", "headers", "plainText", "assetAttachments", "dynamicContent"])(
      "入力: 決めた欄のほか（%s）を持つメールは拒否する",
      (key) => {
        expect(inspectAgentSpecific("campaign-planner", TOOL, email({ [key]: "x" }), paths)).toBe(`Mautic emails must not set ${key}`);
      },
    );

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

describe("inspectAgentSpecific（campaign-planner のキャンペーンの欄）", () => {
  it.each(["forms", "category", "publishUp", "allowRestart"])("入力: 決めた欄のほか（%s）を持つキャンペーンは拒否する", (key) => {
    const data = { name: "n", isPublished: false, lists: [{ id: 3 }], events: [], canvasSettings: {} };
    const check = (value: unknown) => inspectAgentSpecific("campaign-planner", "mcp__mautic-prod__mautic_create_record", { resource: "campaigns", data: value }, paths);
    expect(check(data)).toBeNull();
    expect(check({ ...data, [key]: [{ id: 1 }] })).toBe(`Mautic campaigns must not set ${key}`);
  });
});

describe("inspectAgentSpecific（campaign-planner は記事・原稿を書かない。Web は読める。2026-12-29）", () => {
  const assetPath = () => join(wt, "campaign-assets/PRP-2026-0007/email.md");
  const MAUTIC_READS = "this agent can only read emails, campaigns and segments in Mautic";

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
      for (const resource of ["emails", "campaigns", "segments"]) {
        expect(inspectAgentSpecific("campaign-planner", "mcp__mautic-prod__mautic_list_records", { resource }, paths)).toBeNull();
        expect(inspectAgentSpecific("campaign-planner", "mcp__mautic-prod__mautic_get_record", { resource, id: 1 }, paths)).toBeNull();
      }
    });

    it.each(["WebSearch", "WebFetch"])("入力: %s は通す（2026-12-29 のユーザーの決定）", (tool) => {
      expect(inspectAgentSpecific("campaign-planner", tool, { url: "https://example.com/", query: "x" }, paths)).toBeNull();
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

    it.each(["forms", "reports", "users", "webhooks", "notes", "contacts", "", undefined])("入力: Mautic の読み取りで resource が %s のものは拒否する", (resource) => {
      for (const tool of ["mautic_list_records", "mautic_get_record"]) {
        expect(inspectAgentSpecific("campaign-planner", `mcp__mautic-prod__${tool}`, { resource, id: 1 }, paths)).toBe(MAUTIC_READS);
      }
    });

    it.each(["mautic_list_contacts", "mautic_get_contact", "mautic_list_form_submissions", "mautic_run_report", "mautic_list_lookup"])(
      "入力: Mautic の %s は拒否する（Web を読む実行に、個人の情報を渡さない）",
      (tool) => {
        expect(inspectAgentSpecific("campaign-planner", `mcp__mautic-prod__${tool}`, {}, paths)).toBe(MAUTIC_READS);
      },
    );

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
  /** テーマの slug を渡された実行（engine は E-13 の target.identifier から渡す） */
  const themed = (revisionDocumentId: string | null = null) => ({
    ...paths,
    distributable: { proposalId: PRP, resume: false, revisionDocumentId, themeSlug: "care-plan" },
  });

  describe("正常系", () => {
    it("入力: 新規の create_article は、テーマの slug と同じ slug なら許す（data が JSON の文字列でも）", () => {
      expect(check(CREATE, { data: { title: "t", slug: "care-plan" } }, themed())).toBeNull();
      expect(check(CREATE, { data: JSON.stringify({ title: "t", slug: "care-plan" }) }, themed())).toBeNull();
    });

    it("入力: テーマの slug を渡されない呼び方では、slug を見ない", () => {
      expect(check(CREATE, { data: { title: "t", slug: "other" } }, asNew())).toBeNull();
      expect(check(CREATE, { data: { title: "t" } }, asNew())).toBeNull();
    });

    it("入力: 改訂の update_article は、テーマの slug を渡されても変わらない", () => {
      expect(check(UPDATE, body(), themed("doc-v1"))).toBeNull();
    });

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

    it.each([
      ["違う slug", { title: "t", slug: "care-plan-2" }],
      ["slug が無い", { title: "t" }],
      ["slug が空", { title: "t", slug: "" }],
      ["slug が配列", { title: "t", slug: ["care-plan"] }],
      ["data が JSON の文字列で、slug が違う", JSON.stringify({ title: "t", slug: "kaisetsu" })],
    ])("入力: 新規の create_article は、%sなら拒否する", (_label, data) => {
      expect(check(CREATE, { data }, themed())).toBe("the article slug must be care-plan");
    });

    it("入力: ほかのエージェントには distributable の指定が効かない", () => {
      expect(inspectAgentSpecific("content-writer", CREATE, { data: { title: "t" } }, resume())).toBeNull();
      expect(inspectAgentSpecific("lead-ops", "Write", { file_path: join(wt, "docs/a.md") }, resume())).toBeNull();
    });
  });
});

describe("inspectAgentSpecific（content-writer。支える記事。2026-12-29）", () => {
  const SLUG = "care-wage-allowance-requirements";
  const CREATE = "mcp__strapi-prod__create_article";
  const UPDATE = "mcp__strapi-prod__update_article";
  const UPDATE_PLAN = "mcp__strapi-prod__update_content-plan";
  const PLAN = "abcdefghij0123456789";
  const draft = { title: "題", slug: SLUG, blocks: [] };
  /** 企画に記事を結ぶ更新の形。Strapi の MCP は title_draft と plan_state を必須にしている（integration/tests/strapi/dev-strapi.test.ts で確かめる） */
  const LINK = { title_draft: "企画の題", plan_state: "approved", article: "a1" };
  const inSupport = (tool: string, input: unknown, planId: string | null = PLAN) =>
    inspectAgentSpecific("content-writer", tool, input, { ...paths, supportArticle: { slug: SLUG, planId } });
  const inOthers = (tool: string, input: unknown) => inspectAgentSpecific("content-writer", tool, input, paths);

  describe("正常系", () => {
    it("支える記事の実行では、渡した slug の下書きの作成を許す（data が JSON の文字列でも）", () => {
      expect(inSupport(CREATE, { data: draft })).toBeNull();
      expect(inSupport(CREATE, { data: JSON.stringify(draft) })).toBeNull();
      expect(inSupport(CREATE, { data: { ...draft, publishedAt: null } })).toBeNull();
    });

    it.each(["WebSearch", "WebFetch"])("支える記事の実行では %s を許す", (tool) => {
      expect(inSupport(tool, { query: "処遇改善加算", url: "https://www.mhlw.go.jp/" })).toBeNull();
    });

    it("支える記事の実行でも、Strapi の読み取りは通す", () => {
      for (const tool of ["get_article", "list_article", "get_content-plan", "list_content-plan", "get_keyword", "list_category"]) {
        expect(inSupport(`mcp__strapi-prod__${tool}`, { documentId: "o2rl" }, null)).toBeNull();
      }
    });

    it("支える記事の実行では、渡した企画に記事を結ぶ更新だけを許す（data が JSON の文字列でも）", () => {
      expect(inSupport(UPDATE_PLAN, { documentId: PLAN, data: { article: "a1" } })).toBeNull();
      expect(inSupport(UPDATE_PLAN, { documentId: PLAN, data: JSON.stringify({ article: { documentId: "a1" } }) })).toBeNull();
      expect(inSupport(UPDATE_PLAN, { documentId: PLAN, data: LINK })).toBeNull();
    });

    it("ほかの実行（企画の経路・記事の書き直し）では、記事の下書きの作成と更新・企画に記事を結ぶ更新・読み取りを通す", () => {
      expect(inOthers(CREATE, { data: { ...draft, slug: "other" } })).toBeNull();
      expect(inOthers(UPDATE, { documentId: "a1", data: { title: "題" } })).toBeNull();
      expect(inOthers(UPDATE, { documentId: "a1", data: JSON.stringify({ title: "題" }) })).toBeNull();
      expect(inOthers(UPDATE, { documentId: "a1", data: { title: "題", description: "要約", category: "c1", blocks: [] } })).toBeNull();
      expect(inOthers(UPDATE_PLAN, { documentId: "p1", data: { article: "a1" } })).toBeNull();
      expect(inOthers(UPDATE_PLAN, { documentId: "p1", data: LINK })).toBeNull();
      expect(inOthers("mcp__strapi-prod__get_article", { documentId: "a1" })).toBeNull();
      expect(inOthers("mcp__strapi-prod__list_category", {})).toBeNull();
    });

    it.each(["WebSearch", "WebFetch"])("ほかの実行（企画の経路・記事の書き直し）でも %s を許す", (tool) => {
      expect(inOthers(tool, { query: "処遇改善加算", url: "https://www.mhlw.go.jp/" })).toBeNull();
    });
  });

  describe("異常系", () => {
    it.each([
      ["違う slug", { ...draft, slug: `${SLUG}-2` }],
      ["slug が無い", { title: "題" }],
      ["slug が空", { ...draft, slug: "" }],
      ["slug が配列", { ...draft, slug: [SLUG] }],
    ])("入力: 支える記事の実行で%sの作成は拒否する", (_label, data) => {
      expect(inSupport(CREATE, { data })).toBe(`the article slug must be ${SLUG}`);
    });

    it("空入力: data の形が読めない作成は拒否する", () => {
      for (const input of [undefined, null, {}, { data: "{" }, { data: [] }]) expect(inSupport(CREATE, input)).toBe("data must be a JSON object");
    });

    it("入力: slug が合っていても、公開を含む作成は拒否する", () => {
      expect(inSupport(CREATE, { data: { ...draft, publishedAt: "2027-01-12T00:00:00Z" } })).toBe("Strapi articles must be created as drafts (publishedAt)");
      expect(inSupport(CREATE, { status: "published", data: draft })).toBe("Strapi articles must be created as drafts (status)");
    });

    it("入力: 支える記事の実行で update_article は拒否する（同じ slug でも）", () => {
      expect(inSupport(UPDATE, { documentId: "a1", data: draft })).toBe("a support article run only creates one draft: updating articles is not allowed");
    });

    it("空入力: 企画の無い支える記事の実行（planId が null）では、企画の更新をすべて拒否する", () => {
      for (const documentId of [PLAN, null, undefined, "none"]) {
        expect(inSupport(UPDATE_PLAN, { documentId, data: { article: "a1" } }, null)).toBe("this run has no content plan: updating content plans is not allowed");
      }
    });

    it.each(["bbcdefghij0123456789", "", undefined, [PLAN]])("入力: 渡した企画と違う documentId（%j）の更新は拒否する", (documentId) => {
      expect(inSupport(UPDATE_PLAN, { documentId, data: { article: "a1" } })).toBe(`only the content plan ${PLAN} can be updated in this run`);
    });

    it.each([
      ["plan_state が approved でない", { ...LINK, plan_state: "drafted" }],
      ["article の無い承認の", { title_draft: "企画の題", plan_state: "approved" }],
      ["結びつきを外す", { ...LINK, article: null }],
      ["article が空の", { ...LINK, article: "" }],
      ["article が connect の形の", { ...LINK, article: { connect: ["a1"] } }],
      ["outline も入った", { ...LINK, outline: "書き換え" }],
      ["title_draft が空の", { ...LINK, title_draft: " " }],
      ["outline だけの", { outline: "書き換え" }],
      ["空の", {}],
      ["読めない形の", "{"],
    ])("入力: 渡した企画でも、%s data の更新は拒否する", (_label, data) => {
      expect(inSupport(UPDATE_PLAN, { documentId: PLAN, data })).toBe("a content plan can only be linked to its article: send article (documentId) with the current title_draft and plan_state approved, and nothing else");
    });

    it.each(["create_content-plan", "update_keyword", "create_keyword", "create_category", "publish_article", "delete_article"])(
      "入力: 支える記事の実行で、ほかの Strapi の書き込み（%s）は拒否する",
      (tool) => {
        expect(inSupport(`mcp__strapi-prod__${tool}`, { documentId: PLAN, data: { article: "a1" } })).toBe(
          "a support article run can only create its draft and link it to its content plan",
        );
      },
    );

    it.each([
      ["plan_state が approved でない", { ...LINK, plan_state: "drafted" }],
      ["article の無い承認の", { title_draft: "企画の題", plan_state: "approved" }],
      ["結びつきを外す", { ...LINK, article: null }],
      ["article が空の", { ...LINK, article: "" }],
      ["article が connect の形の", { ...LINK, article: { connect: ["a1"] } }],
      ["outline も入った", { ...LINK, outline: "書き換え" }],
      ["title_draft が空の", { ...LINK, title_draft: " " }],
      ["outline だけの", { outline: "書き換え" }],
      ["空の", {}],
      ["読めない形の", "{"],
      ["data の無い", undefined],
    ])("入力: ほかの実行でも、%s企画の更新は拒否する", (_label, data) => {
      expect(inOthers(UPDATE_PLAN, { documentId: "p1", data })).toBe("a content plan can only be linked to its article: send article (documentId) with the current title_draft and plan_state approved, and nothing else");
    });

    it.each([CREATE, UPDATE])("入力: ほかの実行でも、公開を含む %s は拒否する", (tool) => {
      const data = { title: "題", blocks: [] };
      expect(inOthers(tool, { documentId: "a1", data: { ...data, publishedAt: "2027-01-12T00:00:00Z" } })).toBe("Strapi articles must be created as drafts (publishedAt)");
      expect(inOthers(tool, { documentId: "a1", status: "published", data })).toBe("Strapi articles must be created as drafts (status)");
      expect(inOthers(tool, { documentId: "a1", data: "{" })).toBe("data must be a JSON object");
    });

    it.each(["slug", "cover", "first_published_at"])("入力: 記事の更新で %s は変えられない（公開したときに URL・表紙・公開日が変わる）", (key) => {
      expect(inOthers(UPDATE, { documentId: "a1", data: { title: "題", [key]: "x" } })).toBe(`setting the article ${key} is not allowed`);
    });

    it.each(["cover", "first_published_at"])("入力: 記事の作成で %s は渡せない（どの実行でも）", (key) => {
      const data = { ...draft, [key]: "x" };
      expect(inOthers(CREATE, { data })).toBe(`setting the article ${key} is not allowed`);
      expect(inSupport(CREATE, { data })).toBe(`setting the article ${key} is not allowed`);
    });

    it.each(["create_content-plan", "update_keyword", "create_keyword", "create_category", "publish_article", "delete_article", "discard_article_draft"])(
      "入力: ほかの実行でも、記事と企画のほかの Strapi の書き込み（%s）は拒否する",
      (tool) => {
        expect(inOthers(`mcp__strapi-prod__${tool}`, { documentId: "a1", data: { article: "a1" } })).toBe(
          "this agent can only write article drafts and link them to their content plan",
        );
      },
    );

    it("入力: ほかのエージェントには supportArticle の指定が効かない", () => {
      const scoped = { ...paths, supportArticle: { slug: SLUG, planId: PLAN } };
      expect(inspectAgentSpecific("content-planner", "mcp__strapi-prod__update_content-plan", { documentId: PLAN, data: LINK }, scoped)).toBe(
        "this agent can only create content plans with plan_state drafted",
      );
      expect(inspectAgentSpecific("knowledge-scout", "WebSearch", {}, scoped)).toBeNull();
    });
  });
});

describe("inspectAgentSpecific（content-planner は起案だけ。Web は読める。2026-12-29）", () => {
  const CREATE = "mcp__strapi-prod__create_content-plan";
  const UPDATE = "mcp__strapi-prod__update_content-plan";
  const DRAFTED_ONLY = "this agent can only create content plans with plan_state drafted";
  const plan = { title_draft: "企画の題", outline: "## 見出し", plan_state: "drafted", assignee_role: "R2", keyword: "k1" };
  const check = (tool: string, input: unknown) => inspectAgentSpecific("content-planner", tool, input, paths);

  describe("正常系", () => {
    it("入力: Web・ファイルと Strapi の読み取りは通す", () => {
      expect(check("WebSearch", { query: "x" })).toBeNull();
      expect(check("WebFetch", { url: "https://www.mhlw.go.jp/" })).toBeNull();
      expect(check("Read", { file_path: join(wt, "docs/a.md") })).toBeNull();
      expect(check("mcp__strapi-prod__list_keyword", {})).toBeNull();
      expect(check("mcp__strapi-prod__get_content-plan", { documentId: "p1" })).toBeNull();
    });

    it("入力: plan_state が drafted の企画の作成は通す（data は JSON の文字列でもよい）", () => {
      expect(check(CREATE, { data: plan })).toBeNull();
      expect(check(CREATE, { data: JSON.stringify(plan) })).toBeNull();
    });
  });

  describe("異常系", () => {
    it.each([
      ["approved の", { ...plan, plan_state: "approved" }],
      ["sent_back の", { ...plan, plan_state: "sent_back" }],
      ["plan_state の無い", { title_draft: "題" }],
      ["article を結ぶ", { ...plan, article: "a1" }],
      ["空の", {}],
      ["JSON でない", "{"],
    ])("入力: %s企画の作成は拒否する（承認は人の欄）", (_label, data) => {
      expect(check(CREATE, { data })).toBe(DRAFTED_ONLY);
    });

    it("入力: 既存の企画の更新は、drafted でも拒否する（人が書き足した素材を消さない）", () => {
      expect(check(UPDATE, { documentId: "p1", data: plan })).toBe(DRAFTED_ONLY);
    });

    it.each(["create_article", "update_article", "update_keyword", "publish_article", "delete_content-plan"])("入力: Strapi の %s は拒否する", (tool) => {
      expect(check(`mcp__strapi-prod__${tool}`, { documentId: "d", data: plan })).toBe(DRAFTED_ONLY);
    });
  });
});

describe("inspectAgentSpecific（テーマの記事の企画。ADR-42。2026-12-29）", () => {
  const CREATE_KEYWORD = "mcp__strapi-prod__create_keyword";
  const UPDATE_PLAN = "mcp__strapi-prod__update_content-plan";
  const PLAN = "abcdefghij0123456789";
  const QUERY = "処遇改善加算 要件";
  const keyword = { phrase: QUERY, adoption_status: "adopted", intent_code: "latent", audience: "welfare_partner", monthly_volume: 320 };
  const link = { title_draft: "企画の題", plan_state: "approved", article: "a1" };
  const planner = (input: unknown, scoped = true) =>
    inspectAgentSpecific("content-planner", CREATE_KEYWORD, input, scoped ? { ...paths, themePlans: { queries: [QUERY] } } : paths);
  const builder = (tool: string, input: unknown, planId: string | null, resume = false) =>
    inspectAgentSpecific("distributable-builder", tool, input, {
      ...paths,
      distributable: { proposalId: "PRP-2026-0010", resume, revisionDocumentId: null, themeSlug: "care-plan", planId },
    });

  describe("正常系", () => {
    it("入力: content-planner は、渡した語句の Keyword を adopted で作れる（data は JSON の文字列でもよい）", () => {
      expect(planner({ data: keyword })).toBeNull();
      expect(planner({ data: JSON.stringify(keyword) })).toBeNull();
    });

    it("入力: distributable-builder は、渡した企画に記事を結べる（続きからでも）", () => {
      expect(builder(UPDATE_PLAN, { documentId: PLAN, data: link }, PLAN)).toBeNull();
      expect(builder(UPDATE_PLAN, { documentId: PLAN, data: link }, PLAN, true)).toBeNull();
      expect(builder("mcp__strapi-prod__get_content-plan", { documentId: PLAN }, PLAN)).toBeNull();
    });
  });

  describe("異常系", () => {
    it("入力: E-13 に無い語句の Keyword は拒否する", () => {
      expect(planner({ data: { ...keyword, phrase: "別の語" } })).toBe(`the keyword phrase must be one of: ${QUERY}`);
    });

    it.each(["candidate", "skipped", undefined])("入力: adoption_status が %j の Keyword は拒否する", (adoption_status) => {
      expect(planner({ data: { ...keyword, adoption_status } })).toBe("the keyword must be created with adoption_status adopted");
    });

    it("入力: 決めた欄のほかを渡した Keyword は拒否する", () => {
      expect(planner({ data: { ...keyword, content_plans: ["p1"] } })).toBe("the keyword must not set content_plans");
    });

    it("空入力: data を読めない作成は拒否する", () => {
      for (const input of [undefined, null, {}, { data: "{" }]) expect(planner(input)).toBe("data must be a JSON object");
    });

    it("入力: テーマの企画でない実行では、Keyword を作らせない", () => {
      expect(planner({ data: keyword }, false)).toBe("this agent can only create content plans with plan_state drafted");
    });

    it("入力: distributable-builder は、ほかの企画・企画の中身・ほかの Strapi の書き込みに触れない", () => {
      expect(builder(UPDATE_PLAN, { documentId: "other", data: link }, PLAN)).toBe(`only the content plan ${PLAN} can be updated in this run`);
      expect(builder(UPDATE_PLAN, { documentId: PLAN, data: { ...link, outline: "書き換え" } }, PLAN)).toContain("a content plan can only be linked to its article");
      expect(builder(UPDATE_PLAN, { documentId: PLAN, data: link }, null)).toBe("this run has no content plan: updating content plans is not allowed");
      for (const tool of ["create_content-plan", "create_keyword", "update_keyword"]) {
        expect(builder(`mcp__strapi-prod__${tool}`, { data: {} }, PLAN)).toBe("this agent can only write its article draft and link it to its content plan");
      }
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
