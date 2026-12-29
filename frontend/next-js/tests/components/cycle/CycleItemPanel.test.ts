import type { CycleView } from "control-plane";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Cloudscape の部品は node の環境で CSS を読めないので、見出し・子・押しボタンをそのまま描く部品に差し替える
const passthrough = vi.hoisted(() => async () => {
  const react = await import("react");
  return {
    default: function Passthrough(props: { header?: unknown; actions?: unknown; children?: unknown }) {
      return react.createElement("div", null, props.header as never, props.actions as never, props.children as never);
    },
  };
});
vi.mock("@cloudscape-design/components/alert", passthrough);
vi.mock("@cloudscape-design/components/box", passthrough);
vi.mock("@cloudscape-design/components/button", passthrough);
vi.mock("@cloudscape-design/components/checkbox", passthrough);
vi.mock("@cloudscape-design/components/container", passthrough);
vi.mock("@cloudscape-design/components/copy-to-clipboard", passthrough);
vi.mock("@cloudscape-design/components/expandable-section", passthrough);
vi.mock("@cloudscape-design/components/form-field", passthrough);
vi.mock("@cloudscape-design/components/header", async () => {
  const react = await import("react");
  return {
    default: ({ description, actions, children }: { description?: unknown; actions?: unknown; children?: unknown }) =>
      react.createElement("div", null, react.createElement("p", null, description as never), actions as never, children as never),
  };
});
// 項目の見出しと値を描く（中身のプレビューの行を確かめる）
vi.mock("@cloudscape-design/components/key-value-pairs", async () => {
  const react = await import("react");
  return {
    default: ({ items }: { items: { label: string; value: unknown }[] }) =>
      react.createElement(
        "dl",
        null,
        items.map((item) => react.createElement("div", { key: item.label }, react.createElement("dt", null, item.label), react.createElement("dd", null, item.value as never))),
      ),
  };
});
vi.mock("@cloudscape-design/components/link", passthrough);
// 開いていないモーダル（OK の確認・差し戻し）は描かない
vi.mock("@cloudscape-design/components/modal", () => ({ default: () => null }));
vi.mock("@cloudscape-design/components/space-between", passthrough);
vi.mock("@cloudscape-design/components/status-indicator", passthrough);
vi.mock("@cloudscape-design/components/textarea", passthrough);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

const { CycleItemPanel } = await import("@/components/cycle/CycleItemPanel");

type Item = CycleView["items"][number];
type Preview = Extract<Item["preview"], { kind: "distributable" }>;

/** OK 待ちの配布物の項目 */
function html(preview: Partial<Preview> = {}): string {
  const item = {
    itemId: "01K6PZ3T8Q4M2N7R9S5V1W3X6Y",
    kind: "distributable",
    state: "awaiting_review",
    stateReason: null,
    sourceRef: "PRP-2026-0020",
    title: "配布物",
    summary: "概要",
    evidence: [],
    strapiAdminUrl: null,
    checklist: [{ id: "zip-opened", label: "zip を開いた" }],
    steps: [],
    approvals: [],
    updatedAt: "2026-12-28T10:00:00+09:00",
    preview: {
      kind: "distributable",
      documentId: "doc1",
      slug: "care-plan",
      titleText: "題",
      description: "説明",
      coverUrl: "https://cms.example.com/uploads/cover.png",
      bodyMarkdown: "本文",
      theme: "care-plan",
      version: 3,
      reader: "welfare_partner",
      pluginChanged: true,
      assets: [{ name: "care-plan.zip", url: "https://comegin.example/files/abc/care-plan.zip" }],
      lostKinds: [],
      foreignFiles: [],
      plugin: null,
      ...preview,
    },
  } as unknown as Item;
  return renderToStaticMarkup(createElement(CycleItemPanel, { item }));
}

const OK_BUTTON = "<div>OK</div>";

describe("CycleItemPanel の配布物", () => {
  describe("正常系", () => {
    it("入力: 止める理由が無ければ OK のボタンを出す", () => {
      const out = html();
      expect(out).toContain(OK_BUTTON);
      expect(out).not.toContain("この版のものでない配布ファイル");
    });

    it("空入力: foreignFiles の欄が無い（欄を足す前に作った）項目でも OK のボタンを出す", () => {
      expect(html({ foreignFiles: undefined })).toContain(OK_BUTTON);
    });
  });

  describe("異常系", () => {
    it("入力: この版のものでない配布ファイルがあれば、ファイルと直し方を出し、OK のボタンを出さない", () => {
      const out = html({ foreignFiles: ["care-plan.zip（id 25）", "video.mp4（id 27）"] });
      expect(out).not.toContain(OK_BUTTON);
      expect(out).toContain("この版のものでない配布ファイルが下書きにある");
      expect(out).toContain("care-plan.zip（id 25）・video.mp4（id 27）");
      expect(out).toMatch(/下書きから.*外/);
    });

    it("入力: 公開版から無くなる種類の文に、余分な空白を入れない", () => {
      const out = html({ lostKinds: ["zip", "video"] });
      expect(out).not.toContain(OK_BUTTON);
      expect(out).toContain("公開中の記事にあるzip・動画が下書きに無い。");
      expect(out).toContain("いま公開している記事にあるzip・動画が、下書きに無い。");
    });
  });
});

/** OK 待ちの article の項目。sourceRef に # があれば支える記事 */
function articleHtml(sourceRef: string, explainer?: { published: boolean; linked: boolean }, state = "awaiting_review"): string {
  const item = {
    itemId: "01K6PZ3T8Q4M2N7R9S5V1W3X6Y",
    kind: "article",
    state,
    stateReason: null,
    sourceRef,
    proposalId: "PRP-2026-0009",
    title: "記事",
    summary: "概要",
    evidence: [],
    strapiAdminUrl: null,
    checklist: [{ id: "checked-article", label: "確かめた" }],
    steps: [],
    approvals: [],
    updatedAt: "2027-01-12T10:00:00+09:00",
    preview:
      state === "preparing"
        ? { kind: "pending" }
        : {
            kind: "article",
            documentId: "doc1",
            slug: "care-wage",
            titleText: "題",
            description: "説明",
            coverUrl: "https://cms.example.com/uploads/cover.png",
            bodyMarkdown: "本文",
            ...(explainer ? { explainer: { path: "/blog/care-plan/", ...explainer } } : {}),
          },
  } as unknown as Item;
  return renderToStaticMarkup(createElement(CycleItemPanel, { item }));
}

const SUPPORT = "PRP-2026-0009#care-wage";

describe("CycleItemPanel の支える記事", () => {
  describe("正常系", () => {
    it("解説記事が公開済みでリンクがあれば OK のボタンを出し、状態の行と「PRP-… の支える記事」を出す", () => {
      const out = articleHtml(SUPPORT, { published: true, linked: true });
      expect(out).toContain(OK_BUTTON);
      expect(out).toContain("<dt>解説記事</dt><dd>/blog/care-plan/（公開済み・リンクあり）</dd>");
      expect(out).toContain("記事 ・ PRP-2026-0009 の支える記事");
    });

    it("支える記事でない article は、解説記事の行も理由も出さず、OK のボタンを出す", () => {
      const out = articleHtml("PRP-2026-0009");
      expect(out).toContain(OK_BUTTON);
      expect(out).not.toContain("解説記事");
      expect(out).not.toContain("支える記事");
    });

    it("作成中の支える記事は、cycle-support-article が作った項目と案内する", () => {
      const out = articleHtml(SUPPORT, undefined, "preparing");
      expect(out).toContain("cycle-support-article が起動したときに作った項目");
      expect(out).not.toContain("cycle-apply-content");
    });
  });

  describe("異常系", () => {
    it("入力: 解説記事が未公開なら、理由を出して OK のボタンを出さない", () => {
      const out = articleHtml(SUPPORT, { published: false, linked: true });
      expect(out).not.toContain(OK_BUTTON);
      expect(out).toContain("<dd>/blog/care-plan/（未公開・リンクあり）</dd>");
      expect(out).toContain("解説記事（/blog/care-plan/）がまだ公開されていない。先に解説記事を公開し、⑤ の cycle-collect を動かして中身が更新されてから OK を押す。");
    });

    it("入力: リンクが無ければ、理由を出して OK のボタンを出さない", () => {
      const out = articleHtml(SUPPORT, { published: true, linked: false });
      expect(out).not.toContain(OK_BUTTON);
      expect(out).toContain("<dd>/blog/care-plan/（公開済み・リンクなし）</dd>");
      expect(out).toContain("本文に解説記事（/blog/care-plan/）へのリンクが無い。Strapi の下書きにリンクを足し、⑤ の cycle-collect を動かして中身が更新されてから OK を押す。");
    });

    it("空入力: 解説記事の状態が欠けていれば OK のボタンを出さない", () => {
      const out = articleHtml(SUPPORT);
      expect(out).not.toContain(OK_BUTTON);
      expect(out).toContain("解説記事がまだ公開されていない。");
    });
  });
});

/** テーマの記事の企画の項目（承認は Strapi で行う） */
function planHtml(state: string, plans: { role: "explainer" | "support"; state: string }[]): string {
  const item = {
    itemId: "01K6PZ3T8Q4M2N7R9S5V1W3X6Y",
    kind: "plan",
    state,
    stateReason: null,
    sourceRef: "PRP-2026-0011",
    proposalId: "PRP-2026-0011",
    title: "記事の企画",
    summary: "概要",
    evidence: [],
    strapiAdminUrl: null,
    checklist: [],
    steps: [],
    approvals: [],
    updatedAt: "2027-01-12T10:00:00+09:00",
    preview: {
      kind: "plan",
      plans: plans.map((plan) => ({
        ...plan,
        slug: "care-plan",
        query: "加算 要件",
        documentId: `p-${plan.role}`,
        titleDraft: "企画の題",
        outline: "## 見出し",
        monthlyVolume: null,
        adminUrl: `https://cms.example.com/admin/${plan.role}`,
      })),
    },
  } as unknown as Item;
  return renderToStaticMarkup(createElement(CycleItemPanel, { item }));
}

describe("CycleItemPanel の記事の企画", () => {
  describe("正常系", () => {
    it("Strapi で承認することと、状態・語句・構成案を出し、OK・差し戻し・手順は出さない", () => {
      const out = planHtml("awaiting_review", [
        { role: "explainer", state: "waiting" },
        { role: "support", state: "sent_back" },
      ]);
      expect(out).toContain("plan_state を approved");
      expect(out).toContain("<dt>状態</dt><dd>承認待ち</dd>");
      expect(out).toContain("差し戻し（書かない）");
      expect(out).toContain("加算 要件（月間検索数 不明）");
      expect(out).toContain("見出し");
      expect(out).not.toContain(OK_BUTTON);
      expect(out).not.toContain("<div>差し戻す</div>");
      expect(out).not.toContain("手順（上から順に行う");
    });
  });

  describe("異常系", () => {
    it("入力: 解説記事の企画ができなかったテーマだけは、画面で閉じられる", () => {
      expect(planHtml("failed_check", [{ role: "support", state: "waiting" }])).toContain("<div>差し戻す</div>");
      expect(planHtml("failed_check", [{ role: "explainer", state: "waiting" }])).not.toContain("<div>差し戻す</div>");
    });
  });
});
