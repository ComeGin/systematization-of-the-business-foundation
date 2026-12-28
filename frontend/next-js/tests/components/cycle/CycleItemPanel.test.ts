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
vi.mock("@cloudscape-design/components/header", passthrough);
vi.mock("@cloudscape-design/components/key-value-pairs", passthrough);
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
