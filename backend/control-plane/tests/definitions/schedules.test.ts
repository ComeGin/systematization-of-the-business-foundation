import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SCHEDULES_DIR } from "../../src/constants/paths.js";
import { SUPPORT_APPROVAL_STATES } from "../../src/cycle/support.js";
import { loadAgentDefinition } from "../../src/definitions/agent-def.js";
import { loadSchedules } from "../../src/definitions/schedules.js";
import { makeTempDir, putFile, repositoryRoot } from "../helpers/store.js";

let temp: ReturnType<typeof makeTempDir>;
let stderr: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  temp = makeTempDir();
  stderr = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  temp.cleanup();
});

function putSchedule(file: string, yaml: string): void {
  putFile(temp.dir, join(SCHEDULES_DIR, file), yaml);
}

const builtin = (id: string, extra = "") => `id: ${id}\ncron: "0 8 * * *"\nkind: builtin\nbuiltin: heartbeat\n${extra}`;
const agent = (id: string, extra = "") =>
  `id: ${id}\ncron: "0 6 * * *"\nkind: agent\nagent: seo-auditor\nprompt: "観測する"\n${extra}`;

describe("loadSchedules", () => {
  describe("正常系", () => {
    it("空入力: 定義のディレクトリが無ければ空", async () => {
      expect(await loadSchedules(temp.dir)).toEqual({ jobs: [], errors: [] });
    });

    it("空入力: 定義のディレクトリが空なら空", async () => {
      mkdirSync(join(temp.dir, SCHEDULES_DIR), { recursive: true });
      expect(await loadSchedules(temp.dir)).toEqual({ jobs: [], errors: [] });
    });

    it("既定値を補い（enabled は false、timeout_sec は 900）、ファイル名順に返す", async () => {
      putSchedule("b-job.yaml", builtin("b-job"));
      putSchedule("a-job.yaml", agent("a-job", "max_turns: 20\nafter: [b-job]\n"));
      const { jobs, errors } = await loadSchedules(temp.dir);
      expect(errors).toEqual([]);
      expect(jobs).toEqual([
        {
          id: "a-job",
          description: "",
          enabled: false,
          cron: "0 6 * * *",
          kind: "agent",
          agent: "seo-auditor",
          builtin: null,
          after: ["b-job"],
          timeoutSec: 900,
          maxTurns: 20,
          prompt: "観測する",
          cycleDays: null,
          proposalKinds: null,
          supportArticles: false,
          themePlans: false,
          dailyManual: false,
          overview: null,
          stage: null,
          io: null,
        },
        {
          id: "b-job",
          description: "",
          enabled: false,
          cron: "0 8 * * *",
          kind: "builtin",
          agent: null,
          builtin: "heartbeat",
          after: [],
          timeoutSec: 900,
          maxTurns: null,
          prompt: null,
          cycleDays: null,
          proposalKinds: null,
          supportArticles: false,
          themePlans: false,
          dailyManual: false,
          overview: null,
          stage: null,
          io: null,
        },
      ]);
    });

    it.each(["heartbeat", "i13-file", "miswrite-check", "silence-check", "lighthouse", "a11y", "published-article-check", "runlog-flush", "n8n-export"])(
      "builtin: %s を受け付ける",
      async (name) => {
        putSchedule("job.yaml", `id: job\ncron: "0 8 * * *"\nkind: builtin\nbuiltin: ${name}\n`);
        const { jobs, errors } = await loadSchedules(temp.dir);
        expect(errors).toEqual([]);
        expect(jobs[0]).toMatchObject({ kind: "builtin", builtin: name });
      },
    );

    it("n8n-export の定義は enabled・timeout_sec・after を指定どおりに読む", async () => {
      putSchedule("n8n-export.yaml", 'id: n8n-export\ncron: "30 3 * * *"\nkind: builtin\nbuiltin: n8n-export\nenabled: true\ntimeout_sec: 600\n');
      const { jobs } = await loadSchedules(temp.dir);
      expect(jobs).toEqual([
        expect.objectContaining({ id: "n8n-export", enabled: true, builtin: "n8n-export", timeoutSec: 600, after: [], agent: null, prompt: null }),
      ]);
    });

    it(".yaml 以外のファイルは読まない", async () => {
      putSchedule("x.yml", builtin("x"));
      putSchedule("README.md", "# memo");
      expect((await loadSchedules(temp.dir)).jobs).toEqual([]);
    });

    it("kind=builtin では agent と prompt を書いてあっても捨てる", async () => {
      putSchedule("b.yaml", builtin("b", "agent: lead-ops\nprompt: 何か\n"));
      const [job] = (await loadSchedules(temp.dir)).jobs;
      expect(job).toMatchObject({ kind: "builtin", agent: null, prompt: null });
    });

    it("overview・stage・io を読み、does_not_write は doesNotWrite にする", async () => {
      putSchedule(
        "a.yaml",
        agent("a", "overview: |\n  概要。\nstage: observe\nio:\n  reads: [A]\n  writes: [B]\n  does_not_write: [C]\n"),
      );
      const { jobs, errors } = await loadSchedules(temp.dir);
      expect(errors).toEqual([]);
      expect(jobs[0]).toMatchObject({ overview: "概要。", stage: "observe", io: { reads: ["A"], writes: ["B"], doesNotWrite: ["C"] } });
    });

    it("空入力: overview・stage・io が無ければ null", async () => {
      putSchedule("b.yaml", builtin("b"));
      const [job] = (await loadSchedules(temp.dir)).jobs;
      expect(job).toMatchObject({ overview: null, stage: null, io: null });
    });

    it("空入力: overview が空白だけなら null", async () => {
      putSchedule("b.yaml", builtin("b", "overview: '  '\n"));
      const [job] = (await loadSchedules(temp.dir)).jobs;
      expect(job?.overview).toBeNull();
    });

    it("io に reads だけがあれば writes と doesNotWrite は []", async () => {
      putSchedule("b.yaml", builtin("b", "io:\n  reads: [A]\n"));
      const [job] = (await loadSchedules(temp.dir)).jobs;
      expect(job?.io).toEqual({ reads: ["A"], writes: [], doesNotWrite: [] });
    });

    it.each(["measure", "observe", "propose", "file", "create", "check", "maintain", "monitor"])("stage: %s を受け付ける", async (stage) => {
      putSchedule("b.yaml", builtin("b", `stage: ${stage}\n`));
      const { jobs, errors } = await loadSchedules(temp.dir);
      expect(errors).toEqual([]);
      expect(jobs[0]?.stage).toBe(stage);
    });

    it("support_articles を supportArticles として読む。false は書いていないのと同じで、builtin でも読める", async () => {
      putSchedule("a.yaml", agent("a", "support_articles: true\n"));
      putSchedule("b.yaml", agent("b", "support_articles: false\nproposal_kinds: [distributable]\n"));
      putSchedule("c.yaml", builtin("c", "support_articles: false\n"));
      const { jobs, errors } = await loadSchedules(temp.dir);
      expect(errors).toEqual([]);
      expect(jobs.map((job) => job.supportArticles)).toEqual([true, false, false]);
    });

    it("kind=agent では builtin を書いてあっても捨てる", async () => {
      putSchedule("a.yaml", agent("a", "builtin: heartbeat\n"));
      const [job] = (await loadSchedules(temp.dir)).jobs;
      expect(job).toMatchObject({ kind: "agent", builtin: null });
    });
  });

  describe("異常系", () => {
    it("入力: cycle_days の 4 以上は errors に入れる（周の長さは最長で 4 日）", async () => {
      putSchedule("a.yaml", agent("a", "cycle_days: [4]\n"));
      putSchedule("b.yaml", agent("b", "cycle_days: [0, 3]\n"));
      const { jobs, errors } = await loadSchedules(temp.dir);
      expect(jobs.map((job) => job.id)).toEqual(["b"]);
      expect(errors).toHaveLength(1);
    });

    it.each([
      ["8 値以外の stage", "stage: watch\n", { stage: null }],
      ["文字列でない io.reads の要素", "io:\n  reads: [1]\n", { io: null }],
      ["文字列の io", "io: 読むもの\n", { io: null }],
      ["数値の overview", "overview: 3\n", { overview: null }],
    ])("入力: 表示のための欄の誤り（%s）は、その欄だけ null にして定義は読み込み、WARN に欄の名前だけを出す", async (_label, extra, expected) => {
      putSchedule("a.yaml", builtin("a", extra));
      const { jobs, errors } = await loadSchedules(temp.dir);
      expect(errors).toEqual([]);
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject(expected);
      const logged = stderr.mock.calls.map((call) => String(call[0])).join("\n");
      expect(logged).toMatch(/a\.yaml: 表示のための欄 (stage|io|overview) を読めないので出さない/);
      expect(logged).not.toContain("watch");
      expect(logged).not.toContain("読むもの");
    });

    it("空入力: 空の YAML ファイルは errors に入れ、jobs に入れない", async () => {
      putSchedule("empty.yaml", "");
      const { jobs, errors } = await loadSchedules(temp.dir);
      expect(jobs).toEqual([]);
      expect(errors).toHaveLength(1);
      expect(errors[0]?.file).toBe("empty.yaml");
    });

    it.each([
      ["kind=agent で agent が無い", "id: a\ncron: '0 6 * * *'\nkind: agent\nprompt: x\n", /agent: kind=agent では必須です/],
      ["kind=agent で prompt が空白だけ", "id: a\ncron: '0 6 * * *'\nkind: agent\nagent: x\nprompt: '  '\n", /prompt: kind=agent では必須です/],
      ["kind=builtin で builtin が無い", "id: a\ncron: '0 6 * * *'\nkind: builtin\n", /builtin: kind=builtin では必須です/],
      ["知らない builtin", "id: a\ncron: '0 6 * * *'\nkind: builtin\nbuiltin: rm-rf\n", /^builtin:/],
      ["廃止した Umami 向けの builtin 名", "id: a\ncron: '0 6 * * *'\nkind: builtin\nbuiltin: umami-export\n", /^builtin:/],
      ["6 フィールドの cron（秒付き）", "id: a\ncron: '0 0 6 * * *'\nkind: builtin\nbuiltin: heartbeat\n", /cron: 5 フィールド/],
      ["範囲外の cron", "id: a\ncron: '61 * * * *'\nkind: builtin\nbuiltin: heartbeat\n", /cron: 5 フィールド/],
      ["空文字の cron", "id: a\ncron: ''\nkind: builtin\nbuiltin: heartbeat\n", /cron: 5 フィールド/],
      ["kebab-case でない id", "id: A_job\ncron: '0 6 * * *'\nkind: builtin\nbuiltin: heartbeat\n", /id: kebab-case/],
      ["負の timeout_sec", "id: a\ncron: '0 6 * * *'\nkind: builtin\nbuiltin: heartbeat\ntimeout_sec: -1\n", /timeout_sec/],
      ["builtin の support_articles", builtin("a", "support_articles: true\n"), /support_articles: kind=agent のときだけ書けます/],
      ["proposal_kinds と同時の support_articles", agent("a", "support_articles: true\nproposal_kinds: [distributable]\n"), /support_articles: proposal_kinds と同時には書けません/],
      ["真偽でない support_articles", agent("a", "support_articles: 'yes'\n"), /^support_articles:/],
      ["文字列の enabled", "id: a\ncron: '0 6 * * *'\nkind: builtin\nbuiltin: heartbeat\nenabled: 'yes'\n", /enabled/],
    ])("入力: %s は errors に入れ、jobs に入れない", async (_label, yaml, reason) => {
      putSchedule("a.yaml", yaml);
      const { jobs, errors } = await loadSchedules(temp.dir);
      expect(jobs).toEqual([]);
      expect(errors).toHaveLength(1);
      expect(errors[0]?.file).toBe("a.yaml");
      expect(errors[0]?.reason).toMatch(reason);
    });

    it("入力: id がファイル名と違えば errors に入れる", async () => {
      putSchedule("one.yaml", builtin("two"));
      expect((await loadSchedules(temp.dir)).errors).toEqual([{ file: "one.yaml", reason: "id がファイル名と一致しません" }]);
    });

    it("入力: YAML として読めないファイルがあっても、他の定義は読み込む", async () => {
      putSchedule("broken.yaml", "id: [unclosed\n");
      putSchedule("ok.yaml", builtin("ok"));
      const { jobs, errors } = await loadSchedules(temp.dir);
      expect(jobs.map((job) => job.id)).toEqual(["ok"]);
      expect(errors.map((error) => error.file)).toEqual(["broken.yaml"]);
    });

    it("入力: 読めなかった定義と、定義に無い after を stderr に WARN で出す（ジョブ自体は読み込む）", async () => {
      putSchedule("a.yaml", builtin("a", "after: [ghost]\n"));
      putSchedule("bad.yaml", "id: bad\n");
      const { jobs } = await loadSchedules(temp.dir);
      expect(jobs.map((job) => job.id)).toEqual(["a"]);
      const lines = stderr.mock.calls.map((call) => String(call[0]));
      expect(lines.some((line) => /WARN schedules a: after の ghost が定義に無い/.test(line))).toBe(true);
      expect(lines.some((line) => /WARN schedules bad\.yaml を読み込めない/.test(line))).toBe(true);
    });
  });
});

describe("実在の定期実行の定義（ops/schedules）", () => {
  const root = repositoryRoot();

  describe("正常系", () => {
    it.skipIf(!root)("すべて検証を通り、kind=agent のエージェント定義が実在する", async () => {
      const files = readdirSync(join(root!, SCHEDULES_DIR)).filter((file) => file.endsWith(".yaml"));
      const { jobs, errors } = await loadSchedules(root!);
      expect(errors).toEqual([]);
      expect(jobs).toHaveLength(files.length);
      const ids = new Set(jobs.map((job) => job.id));
      for (const job of jobs) {
        for (const dependency of job.after) expect({ job: job.id, dependency, known: ids.has(dependency) }).toMatchObject({ known: true });
        if (job.agent) await expect(loadAgentDefinition(root!, job.agent)).resolves.toMatchObject({ name: job.agent });
      }
    });

    it.skipIf(!root)("入力: cycle-distributable は distributable の E-13 だけを distributable-builder に渡し、毎晩 01:30 に起動する", async () => {
      const { jobs } = await loadSchedules(root!);
      expect(jobs.find((job) => job.id === "cycle-distributable")).toMatchObject({
        kind: "agent",
        agent: "distributable-builder",
        proposalKinds: ["distributable"],
        enabled: true,
        dailyManual: false,
        cron: "30 1 * * *",
        timeoutSec: 1800,
        stage: "create",
      });
      // メールの E-13 は今までどおり campaign-planner だけが受け取る
      expect(jobs.find((job) => job.id === "cycle-campaign")).toMatchObject({ agent: "campaign-planner", proposalKinds: ["email_campaign"] });
    });

    it.skipIf(!root)("動画の書き出しは 03:30、配布ファイルのアップロードは 06:00 に自動で起動する", async () => {
      const { jobs } = await loadSchedules(root!);
      expect(jobs.find((job) => job.id === "campaign-video-render")).toMatchObject({ enabled: true, dailyManual: false, cron: "30 3 * * *", timeoutSec: 1800 });
      expect(jobs.find((job) => job.id === "campaign-asset-upload")).toMatchObject({ enabled: true, dailyManual: false, cron: "0 6 * * *", timeoutSec: 600 });
    });

    it.skipIf(!root)("毎日の運用（人が日中に起動する）は、観測 2 本・誤った書き込みの突き合わせ・メールの作成と送信の 5 本だけ", async () => {
      const { jobs } = await loadSchedules(root!);
      expect(jobs.filter((job) => job.dailyManual).map((job) => job.id).sort()).toEqual(
        ["daily-observe-conversations", "daily-observe-analytics", "daily-miswrite-check", "cycle-campaign", "campaign-send"].sort(),
      );
    });

    it.skipIf(!root)("作る夜のジョブは順番どおりで、前の上限の終わりが次の起動より前になり、すべて 8 時より前に終わる", async () => {
      const { jobs } = await loadSchedules(root!);
      const window = (id: string) => {
        const job = jobs.find((entry) => entry.id === id)!;
        const [minute, hour] = job.cron.split(" ");
        const startsAt = Number(hour) * 3600 + Number(minute) * 60;
        return { id, startsAt, endsAt: startsAt + job.timeoutSec };
      };
      const night = ["cycle-distributable", "cycle-support-article", "article-cover", "campaign-video-render", "campaign-asset-upload", "cycle-collect"].map(window);
      expect(night.filter((job, index) => index > 0 && night[index - 1]!.endsAt >= job.startsAt).map((job) => job.id)).toEqual([]);
      expect(night.filter((job) => job.endsAt >= 8 * 3600).map((job) => job.id)).toEqual([]);
    });

    it.skipIf(!root)("loop-market-research は月曜と木曜の 02:30 に knowledge-scout を起動する", async () => {
      const { jobs } = await loadSchedules(root!);
      expect(jobs.find((job) => job.id === "loop-market-research")).toMatchObject({
        kind: "agent",
        agent: "knowledge-scout",
        enabled: true,
        cron: "30 2 * * 1,4",
        timeoutSec: 1200,
        maxTurns: 60,
        stage: "observe",
        after: [],
      });
    });

    it.skipIf(!root)("cycle-support-article は毎晩 02:15 に content-writer を起動し、article-cover（03:00）より前に終わる", async () => {
      const { jobs } = await loadSchedules(root!);
      const job = jobs.find((entry) => entry.id === "cycle-support-article");
      expect(job).toMatchObject({
        kind: "agent",
        agent: "content-writer",
        enabled: true,
        cron: "15 2 * * *",
        timeoutSec: 1800,
        maxTurns: 80,
        stage: "create",
        supportArticles: true,
        proposalKinds: null,
        cycleDays: null,
        after: [],
        dailyManual: false,
      });
      // 古い監視アプリは support_articles を知らず、SUPPORT: の行の無いまま毎晩起動する。企画の経路に進ませない指示を先頭に置く
      expect(job?.prompt?.split("\n")[0]).toMatch(/`SUPPORT: slug=` で始まる行が無ければ.*止まる/);
      // 支える記事を扱う定義はこの 1 本だけ
      expect(jobs.filter((entry) => entry.supportArticles).map((entry) => entry.id)).toEqual(["cycle-support-article"]);
    });

    it.skipIf(!root)("cycle-content-plan は毎晩 01:00 に content-planner を起動し、cycle-distributable（01:30）より前に終わる", async () => {
      const { jobs } = await loadSchedules(root!);
      const job = jobs.find((entry) => entry.id === "cycle-content-plan");
      expect(job).toMatchObject({
        kind: "agent",
        agent: "content-planner",
        enabled: true,
        cron: "0 1 * * *",
        timeoutSec: 1500,
        stage: "create",
        themePlans: true,
        supportArticles: false,
        proposalKinds: null,
        after: [],
      });
      expect(jobs.find((entry) => entry.id === "cycle-distributable")?.cron).toBe("30 1 * * *");
      // 古い監視アプリは theme_plans を知らず、行の無いまま起動する。採用済みの語の経路に進ませない指示を先頭に置く
      expect(job?.prompt?.split("\n")[0]).toMatch(/`THEME_PLANS:` で始まる行が無ければ.*止まる/);
      expect(jobs.filter((entry) => entry.themePlans).map((entry) => entry.id)).toEqual(["cycle-content-plan"]);
    });

    it.skipIf(!root)("支える記事を選ぶ承認の状態は、起動される側（プロンプトと content-writer の定義）も受け付ける", async () => {
      // 選ぶ側だけが状態を増やすと、エージェントが書かずに止まり、項目だけが残って選び直されない
      const { jobs } = await loadSchedules(root!);
      const prompt = jobs.find((entry) => entry.id === "cycle-support-article")?.prompt ?? "";
      const agent = readFileSync(join(root!, ".claude/agents/content-writer.md"), "utf8");
      const mode = agent.split("\n").find((line) => line.includes("`change.support_articles` に `SUPPORT:` の `slug` と同じものが無い")) ?? "";
      expect(prompt).toContain(`approval.state が ${SUPPORT_APPROVAL_STATES.join(" か ")}`);
      for (const state of SUPPORT_APPROVAL_STATES) expect(mode).toContain(`\`${state}\``);
    });

    it.skipIf(!root)("記事の書き直しとコードの改善は毎晩の自動で、集約（07:00）の前に終わる", async () => {
      const { jobs } = await loadSchedules(root!);
      for (const [id, cron] of [["cycle-apply-code", "0 5 * * *"], ["cycle-apply-content", "30 6 * * *"]] as const) {
        const job = jobs.find((entry) => entry.id === id);
        expect({ id, enabled: job?.enabled, cron: job?.cron, after: job?.after }).toEqual({ id, enabled: true, cron, after: [] });
        const [minute, hour] = cron.split(" ").map(Number);
        expect(hour! * 60 + minute! + job!.timeoutSec / 60).toBeLessThanOrEqual(7 * 60);
      }
    });

    it.skipIf(!root)("市場調査と置き換えたキーワードの経路の 4 本は無効で、手で起動できる定義は残っている", async () => {
      const { jobs } = await loadSchedules(root!);
      for (const id of ["weekly-keyword-research", "monthly-market-research", "weekly-content-plan", "weekly-content-draft"]) {
        const job = jobs.find((entry) => entry.id === id);
        expect({ id, enabled: job?.enabled, kind: job?.kind, hasPrompt: Boolean(job?.prompt) }).toEqual({ id, enabled: false, kind: "agent", hasPrompt: true });
      }
    });
  });
});
