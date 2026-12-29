import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PROPOSALS_DIR } from "../../src/constants/paths.js";
import {
  introducedSlugOf,
  parseDistributableHeader,
  parseDistributableIdentifier,
} from "../../src/cycle/distributable.js";
import { parseProposal, type Proposal, setDiffRef, SUPPORT_ARTICLES_MAX } from "../../src/definitions/proposal.js";
import { repositoryRoot } from "../helpers/store.js";

const FRONT = `proposal_id: PRP-2026-0001
created_at: 2026-10-04T07:00:00+09:00
created_by: agent/proposal-writer
agent_run_id: 01JBQZ8F3K7XN2M5V9TWRC4HED
evidence:
  - audit_id: AUD-2026-1004-lighthouse-0001
    source: lighthouse
    ref: docs/audits/lighthouse/AUD-2026-1004-lighthouse-0001.md
    summary: "要旨"
target:
  entity: E-05
  identifier: "url_path=/"
change:
  kind: technical_seo
  description: "何をどう変えるか"
  diff_ref: null
expectation:
  metric: LH-performance
  baseline: 0.99
  target: 1.0
  judge_after: 2026-11-03
  judge_by: R3
risk:
  level: low
  description: "悪影響"
  blast_radius: "範囲"
approval:
  state: draft
  approver: null
  decided_at: null
  record_ref: null
applied_at: null
verification:
  state: pending
  verified_at: null
  result: null
  audit_ref: null
rollback:
  procedure: "git revert"
  reversible: true
  deadline: 2026-12-03`;

const doc = (front: string, body = "\n# 説明\n\n本文に diff_ref: という語があっても触らない\n") => `---\n${front}\n---\n${body}`;

describe("parseProposal", () => {
  describe("正常系", () => {
    it("正しい frontmatter を読み、日付は文字列のまま・also_affects の既定は空配列", () => {
      const parsed = parseProposal(doc(FRONT));
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      expect(parsed.value.created_at).toBe("2026-10-04T07:00:00+09:00");
      expect(parsed.value.expectation.judge_after).toBe("2026-11-03");
      expect(parsed.value.target.also_affects).toEqual([]);
      expect(parsed.value.change.diff_ref).toBeNull();
    });

    it.each(["content_rewrite", "cta_swap", "internal_link", "technical_seo", "experiment_start", "config_change", "accessibility", "email_campaign", "distributable"])(
      "change.kind: %s を受け付ける",
      (kind) => {
        const parsed = parseProposal(doc(FRONT.replace("kind: technical_seo", `kind: ${kind}`)));
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.value.change.kind).toBe(kind);
      },
    );

    it("CRLF の改行でも読める", () => {
      expect(parseProposal(doc(FRONT).replaceAll("\n", "\r\n"))).toMatchObject({ ok: true });
    });

    it("空入力: 本文が空でも frontmatter が正しければ ok", () => {
      expect(parseProposal(doc(FRONT, ""))).toMatchObject({ ok: true });
    });
  });

  describe("異常系", () => {
    it("空入力: 空文字なら frontmatter が無いとして ok=false", () => {
      expect(parseProposal("")).toEqual({ ok: false, reason: "frontmatter が無い" });
    });

    it("空入力: frontmatter の中身が空なら frontmatter が無いとして ok=false", () => {
      expect(parseProposal("---\n\n---\n本文")).toEqual({ ok: false, reason: "frontmatter が無い" });
    });

    it("入力: frontmatter が無ければ理由付きで ok=false", () => {
      expect(parseProposal("# 本文だけ")).toEqual({ ok: false, reason: "frontmatter が無い" });
    });

    it("入力: YAML として読めなければ ok=false（例外にしない）", () => {
      expect(parseProposal(doc("proposal_id: [unclosed"))).toEqual({ ok: false, reason: "frontmatter が YAML として読めない" });
    });

    it("入力: frontmatter がスカラーなら、例外にせず ok=false", () => {
      const parsed = parseProposal(doc("just a string"));
      expect(parsed.ok).toBe(false);
    });

    it.each([
      ["proposal_id の形", FRONT.replace("PRP-2026-0001", "PRP-26-1"), /^proposal_id: PRP-<西暦>-<連番 4 桁>/],
      ["agent_run_id が ULID でない（小文字）", FRONT.replace("01JBQZ8F3K7XN2M5V9TWRC4HED", "01jbqz8f3k7xn2m5v9twrc4hed"), /agent_run_id: ULID にしてください/],
      ["agent_run_id に Crockford で使わない文字（I・L・O・U）", FRONT.replace("01JBQZ8F3K7XN2M5V9TWRC4HED", "01JBQZ8F3K7XN2M5V9TWRC4HEI"), /agent_run_id/],
      ["evidence が空", FRONT.replace(/evidence:\n(?: {2,}.*\n)+/, "evidence: []\n"), /evidence: evidence は 1 件以上必要です/],
      ["change.kind が列挙外", FRONT.replace("kind: technical_seo", "kind: delete_everything"), /change\.kind/],
      ["approval.state が列挙外", FRONT.replace("state: draft", "state: merged"), /approval\.state/],
      ["rollback.reversible が真偽値でない", FRONT.replace("reversible: true", "reversible: maybe"), /rollback\.reversible/],
      ["change.description が空文字", FRONT.replace('description: "何をどう変えるか"', 'description: ""'), /change\.description/],
    ])("入力: %s は ok=false で、項目のパスを理由に含める", (_label, front, reason) => {
      const parsed = parseProposal(doc(front));
      expect(parsed.ok).toBe(false);
      if (parsed.ok) return;
      expect(parsed.reason).toMatch(reason);
    });

    it("入力: 複数の不備は ; で区切ってまとめて返す", () => {
      const parsed = parseProposal(doc(FRONT.replace("PRP-2026-0001", "x").replace("level: low", "level: extreme")));
      expect(parsed.ok).toBe(false);
      if (parsed.ok) return;
      expect(parsed.reason.split("; ").map((issue) => issue.split(":")[0])).toEqual(["proposal_id", "risk.level"]);
    });
  });
});

// 支える記事（change.support_articles）を書ける形。配布物の新規（@v1）
const NEW_DISTRIBUTABLE = FRONT.replace('identifier: "url_path=/"', 'identifier: "distributable:care-plan@v1"').replace(
  "kind: technical_seo",
  "kind: distributable",
);

const SUPPORT: Record<string, string> = {
  slug: "care-wage-allowance-requirements",
  query: '"処遇改善加算 要件"',
  question: '"自分の事業所は、どの区分の要件を満たせばよいか"',
};

/** support_articles の 1 件分の YAML。値に null を渡した欄は書かない */
const support = (overrides: Record<string, string | null> = {}) =>
  Object.entries({ ...SUPPORT, ...overrides })
    .filter(([, value]) => value !== null)
    .map(([key, value], index) => `${index === 0 ? "    - " : "      "}${key}: ${value}`)
    .join("\n");

const withSupports = (items: string[], front = NEW_DISTRIBUTABLE) =>
  doc(front.replace("  diff_ref: null", `  support_articles:\n${items.join("\n")}\n  diff_ref: null`));

const withExplainer = (query = "処遇改善加算 チェックリスト", front = NEW_DISTRIBUTABLE) =>
  front.replace("  diff_ref: null", `  explainer: { query: "${query}", question: 何を確かめればよいか }\n  diff_ref: null`);

describe("parseProposal の change.support_articles", () => {
  describe("正常系", () => {
    it("配布物の新規に 1 件書ける", () => {
      const parsed = parseProposal(withSupports([support()]));
      expect(parsed.ok && parsed.value.change.support_articles).toEqual([
        {
          slug: "care-wage-allowance-requirements",
          query: "処遇改善加算 要件",
          question: "自分の事業所は、どの区分の要件を満たせばよいか",
        },
      ]);
      expect(SUPPORT_ARTICLES_MAX).toBe(1);
    });

    it("廃止した plan_id のある旧い E-13 も読める（欄は捨てる）", () => {
      const parsed = parseProposal(withSupports([support({ plan_id: "abcdefghij0123456789" })]));
      expect(parsed.ok && parsed.value.change.support_articles[0]).not.toHaveProperty("plan_id");
    });

    it("新規の配布物に、解説記事の語句と問い（explainer）を書ける。無い旧い E-13 は null で読める", () => {
      const parsed = parseProposal(doc(withExplainer()));
      expect(parsed.ok && parsed.value.change.explainer).toEqual({ query: "処遇改善加算 チェックリスト", question: "何を確かめればよいか" });
      const old = parseProposal(doc(NEW_DISTRIBUTABLE));
      expect(old.ok && old.value.change.explainer).toBeNull();
    });

    it("欄が無ければ空配列。ほかの欄の読み取りは変わらない", () => {
      const parsed = parseProposal(doc(FRONT));
      expect(parsed.ok && parsed.value.change).toEqual({
        kind: "technical_seo",
        description: "何をどう変えるか",
        diff_ref: null,
        explainer: null,
        support_articles: [],
      });
    });

    it("空の配列は、配布物の新規でない提案にも書ける", () => {
      const parsed = parseProposal(doc(FRONT.replace("  diff_ref: null", "  support_articles: []\n  diff_ref: null")));
      expect(parsed.ok && parsed.value.change.support_articles).toEqual([]);
    });
  });

  describe("異常系", () => {
    const rejected = (text: string, reason: RegExp) => {
      const parsed = parseProposal(text);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.reason).toMatch(reason);
    };

    it("入力: 上限（1 件）を超えると ok=false", () => {
      rejected(withSupports([support(), support({ slug: "another-slug" })]), /^change\.support_articles: 支える記事は 1 件まで/);
    });

    it.each([
      ["改訂（@v2）", NEW_DISTRIBUTABLE.replace("@v1", "@v2")],
      ["版が 1 で始まる改訂（@v11）", NEW_DISTRIBUTABLE.replace("@v1", "@v11")],
      ["識別子の形が違う", NEW_DISTRIBUTABLE.replace("distributable:care-plan@v1", "url_path=/blog/x@v1")],
      ["配布物でない（content_rewrite）", NEW_DISTRIBUTABLE.replace("kind: distributable", "kind: content_rewrite")],
    ])("入力: %s には書けない", (_label, front) => {
      rejected(withSupports([support()], front), /change\.support_articles: distributable の新規/);
    });

    it("入力: explainer は、改訂と配布物でない提案には書けない", () => {
      rejected(doc(withExplainer("語", NEW_DISTRIBUTABLE.replace("@v1", "@v2"))), /change\.explainer/);
      rejected(doc(withExplainer("語", FRONT)), /change\.explainer/);
    });

    it("入力: explainer の語句が空なら ok=false", () => {
      rejected(doc(withExplainer("")), /change\.explainer\.query/);
    });

    it("入力: 支える記事の語句が解説記事と同じなら ok=false（企画を語句で分けられない）", () => {
      rejected(withSupports([support()], withExplainer("処遇改善加算 要件")), /change\.support_articles\.0\.query/);
    });

    it("入力: slug がテーマの slug と同じなら ok=false", () => {
      rejected(withSupports([support({ slug: "care-plan" })]), /change\.support_articles\.0\.slug: テーマの slug と違う/);
    });

    it.each([
      ["slug に大文字がある", { slug: "Care-wage" }, /support_articles\.0\.slug/],
      ["slug の端がハイフン", { slug: "care-wage-" }, /support_articles\.0\.slug/],
      ["slug が無い", { slug: null }, /support_articles\.0\.slug/],
      ["query が無い", { query: null }, /support_articles\.0\.query/],
      ["query が空", { query: '""' }, /support_articles\.0\.query/],
      ["query に改行がある", { query: '"加算\\n要件"' }, /support_articles\.0\.query/],
      ["question が空", { question: '""' }, /support_articles\.0\.question/],
      ["question に改行（CR）がある", { question: '"どの区分か\\r"' }, /support_articles\.0\.question/],
      ["query が空白だけ", { query: '"   "' }, /support_articles\.0\.query/],
      ["question が全角の空白だけ", { question: '"\u3000"' }, /support_articles\.0\.question/],
      ["query に行を分ける文字（U+0085）がある", { query: '"加算\\x85要件"' }, /support_articles\.0\.query/],
      ["question に行を分ける文字（U+2028）がある", { question: '"どの\\u2028区分か"' }, /support_articles\.0\.question/],
      ["question に行を分ける文字（U+2029）がある", { question: '"どの\\u2029区分か"' }, /support_articles\.0\.question/],
    ])("入力: %s なら ok=false", (_label, overrides, reason) => {
      rejected(withSupports([support(overrides)]), reason);
    });

    it("入力: 欄だけ書いて値が無い（null）なら ok=false", () => {
      rejected(doc(NEW_DISTRIBUTABLE.replace("  diff_ref: null", "  support_articles:\n  diff_ref: null")), /change\.support_articles/);
    });
  });
});

describe("setDiffRef", () => {
  describe("正常系", () => {
    it("frontmatter の change.diff_ref の行だけを書き換え、本文と他の行には触れない", () => {
      const text = doc(FRONT);
      const updated = setDiffRef(text, "https://github.com/o/r/pull/12");
      expect(updated).not.toBeNull();
      expect(updated).toContain('  diff_ref: "https://github.com/o/r/pull/12"');
      expect(updated).toContain("本文に diff_ref: という語があっても触らない");
      expect(updated!.replace('  diff_ref: "https://github.com/o/r/pull/12"', "  diff_ref: null")).toBe(text);
      const parsed = parseProposal(updated!);
      expect(parsed.ok && parsed.value.change.diff_ref).toBe("https://github.com/o/r/pull/12");
    });

    it("値は JSON の文字列として書き、$ や引用符を含んでもそのまま入る", () => {
      const value = 'PR "#12" $& $1';
      const updated = setDiffRef(doc(FRONT), value)!;
      const parsed = parseProposal(updated);
      expect(parsed.ok && parsed.value.change.diff_ref).toBe(value);
    });

    it("空入力: 値が空文字なら、空文字の JSON 文字列として書く", () => {
      const updated = setDiffRef(doc(FRONT), "")!;
      expect(updated).toContain('  diff_ref: ""');
      const parsed = parseProposal(updated);
      expect(parsed.ok && parsed.value.change.diff_ref).toBe("");
    });
  });

  describe("異常系", () => {
    it("空入力: 本文も値も空文字なら null（書き換えない）", () => {
      expect(setDiffRef("", "")).toBeNull();
    });

    it("入力: frontmatter が無い、または diff_ref の行が無ければ null（書き換えない）", () => {
      expect(setDiffRef("# 本文だけ", "x")).toBeNull();
      expect(setDiffRef(doc(FRONT.replace("  diff_ref: null\n", "")), "x")).toBeNull();
    });

    it("入力: インデントの無い diff_ref（change の外）は書き換えない", () => {
      expect(setDiffRef(doc("proposal_id: PRP-2026-0001\ndiff_ref: null"), "x")).toBeNull();
    });
  });
});

describe("実在のテンプレート（docs/proposals/_template.md）", () => {
  const root = repositoryRoot();

  describe("正常系", () => {
    it.skipIf(!root)("検証を通る", () => {
      const text = readFileSync(join(root!, PROPOSALS_DIR, "_template.md"), "utf8");
      expect(parseProposal(text)).toMatchObject({ ok: true });
    });

    it.skipIf(!root)("配布物と、記事を紹介するメールの記入例を、起動の前の読み取りがそのまま受け付ける", () => {
      const text = readFileSync(join(root!, PROPOSALS_DIR, "_template.md"), "utf8");
      // 記入例の target と change を、テンプレートの frontmatter の同じ場所に差し込む
      const examples = [...text.matchAll(/```yaml\n([\s\S]*?)```/g)].map(([, body]) => {
        const parsed = parseProposal(text.replace(/^target:\n[\s\S]*?(?=^expectation:)/m, () => body!));
        if (!parsed.ok) throw new Error(parsed.reason);
        return parsed.value;
      });
      expect(examples.map((example) => example.change.kind)).toEqual(["distributable", "distributable", "email_campaign"]);
      const [distributable, fresh, email] = examples as [Proposal, Proposal, Proposal];

      // 解説記事と支える記事の欄は、新規の記入例だけにある
      expect(distributable.change.explainer).toBeNull();
      expect(fresh.change.explainer?.query).toBe("処遇改善加算 チェックリスト");
      expect(distributable.change.support_articles).toEqual([]);
      expect(parseDistributableHeader(fresh.change.description)).toEqual({ reader: "welfare_partner", edition: "new", pluginChanged: true });
      expect(fresh.change.support_articles.map((support) => support.slug)).toEqual(["care-wage-allowance-requirements"]);

      const theme = "vendor-estimate-check";
      expect(parseDistributableIdentifier(distributable.target.identifier)).toEqual({ theme, version: 2 });
      expect(parseDistributableHeader(distributable.change.description)).toEqual({ reader: "midsize_owner", edition: "revision", pluginChanged: true });

      const slug = introducedSlugOf(email.change.description);
      expect(slug).toBe(theme);
      // 識別子に紹介する記事の slug を付けるので、検査 4 が同じ記事の 2 通目を止める（ADR-40）
      expect(email.target.identifier).toBe(`segment:email-optin#${slug}`);
    });
  });
});
