// proposal-writer に渡す LOOP: の行。周の項目は代用品（listItemsByKind だけ）、E-13 はテンプレートの文字列を parseProposal で読んで作る。
import { describe, expect, it } from "vitest";
import type { CycleItem, CycleItemKind, CycleItemState } from "../../src/contract.js";
import { type LoopState, loopLine, loopStateOf } from "../../src/cycle/loop-line.js";
import { parseProposal, type Proposal } from "../../src/definitions/proposal.js";
import { proposalText } from "../helpers/runner.js";

const ANCHOR = "2026-12-28";
const NOW = new Date("2026-12-29T12:00:00+09:00");

interface ThemeOptions {
  state?: string;
  createdAt?: string;
  reader?: "welfare_partner" | "midsize_owner";
  identifier?: string;
  kind?: string;
  edition?: "新規" | "改訂";
  description?: string;
  /** 解説記事の語句と問い（change.explainer）。false なら、企画の経路より前の形にする */
  explainer?: boolean;
}

/** 新規のテーマ（distributable の @v1）の E-13。差し替えれば、テーマでないものも作れる */
function theme(number: number, options: ThemeOptions = {}): Proposal {
  const id = `PRP-2026-${String(number).padStart(4, "0")}`;
  const description =
    options.description ?? `読者: ${options.reader ?? "welfare_partner"}\n版: ${options.edition ?? "新規"}\nPlugin の変更: あり`;
  const identifier = options.identifier ?? `distributable:theme-${number}@v1`;
  const withExplainer = (options.explainer ?? true) && (options.kind ?? "distributable") === "distributable" && /^distributable:[a-z0-9-]+@v1$/.test(identifier);
  const text = proposalText({
    id,
    state: options.state ?? "approved",
    identifier,
    createdAt: options.createdAt ?? "2026-12-29T09:00:00+09:00",
  })
    .replace("kind: technical_seo", `kind: ${options.kind ?? "distributable"}`)
    .replace('description: "変更の説明"', `description: ${JSON.stringify(description)}`)
    .replace("  diff_ref: null", withExplainer ? `  explainer: { query: 語句 ${number}, question: 問い ${number} }\n  diff_ref: null` : "  diff_ref: null");
  const parsed = parseProposal(text);
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.value;
}

interface Item {
  kind: CycleItemKind;
  state: CycleItemState;
  proposalId: string;
  preview?: CycleItem["preview"];
}

/** 周の項目の代用品（種類と状態で絞る） */
function cyclesOf(items: Item[] = []) {
  return {
    listItemsByKind: (kind: CycleItemKind, states?: CycleItemState[]) =>
      items
        .filter((item) => item.kind === kind && (states === undefined || states.includes(item.state)))
        .map(
          (item) =>
            ({
              ...item,
              sourceRef: item.proposalId,
              preview: item.preview ?? { kind: "pending" },
              reflectedAt: null,
              updatedAt: "2026-12-29T00:00:00+09:00",
            }) as unknown as CycleItem,
        ),
  };
}

/** 確かめ済みの配布物の項目 */
const published = (number: number): Item => ({
  kind: "distributable",
  state: "confirmed",
  proposalId: `PRP-2026-${String(number).padStart(4, "0")}`,
  preview: {
    kind: "distributable",
    theme: `theme-${number}`,
    version: 1,
    reader: "welfare_partner",
    documentId: "doc",
    slug: `theme-${number}`,
    pluginChanged: true,
  } as CycleItem["preview"],
});

interface StateInput {
  now?: Date;
  worktree?: Proposal[];
  main?: Proposal[];
  items?: Item[];
}

const stateOf = ({ now = NOW, worktree = [], main = [], items = [] }: StateInput): LoopState =>
  loopStateOf({ now, anchor: ANCHOR, worktree, main, cycles: cyclesOf(items) });

describe("loopStateOf", () => {
  describe("正常系", () => {
    it("今の周に起票した新規のテーマ・未公開の数・次の読者を返す", () => {
      expect(stateOf({ worktree: [theme(9)], main: [theme(9)] })).toEqual({
        cycleId: "C-2026-12-28",
        day: 1,
        theme: "PRP-2026-0009",
        dropped: [],
        openThemes: 1,
        nextReader: "welfare_partner",
      });
    });

    it("切り替えの後の周では、前の周に起票したテーマは theme にならず、未公開には数える", () => {
      const state = stateOf({ now: new Date("2027-01-11T04:30:00+09:00"), main: [theme(9)] });
      expect(state).toEqual({ cycleId: "C-2027-01-11", day: 0, theme: null, dropped: [], openThemes: 1, nextReader: "welfare_partner" });
    });

    it("作業場にだけある起票も theme と未公開に数え、次の読者には数えない", () => {
      const state = stateOf({ worktree: [theme(10, { state: "draft" }), theme(11, { state: "draft" })] });
      expect(state).toMatchObject({ theme: "PRP-2026-0010", openThemes: 2, nextReader: "welfare_partner" });
    });

    it("theme は、今の周の中で番号が最も小さいもの", () => {
      const main = [theme(12, { state: "draft" }), theme(10), theme(8, { createdAt: "2026-12-27T23:59:59+09:00" })];
      expect(stateOf({ main })).toMatchObject({ theme: "PRP-2026-0010", dropped: [] });
    });

    it("画面で差し戻したテーマは theme にせず dropped に出し、未公開・次の読者にも数えない", () => {
      const items: Item[] = [{ kind: "distributable", state: "rejected", proposalId: "PRP-2026-0009" }];
      expect(stateOf({ worktree: [theme(9)], main: [theme(9)], items })).toEqual({
        cycleId: "C-2026-12-28",
        day: 1,
        theme: null,
        dropped: ["PRP-2026-0009"],
        openThemes: 0,
        nextReader: "welfare_partner",
      });
    });

    it("解説記事の企画が差し戻されたテーマも dropped に出し、未公開に数えない（同じ周に代わりを起票できる）", () => {
      const items: Item[] = [{ kind: "plan", state: "rejected", proposalId: "PRP-2026-0009" }];
      expect(stateOf({ main: [theme(9)], items })).toMatchObject({ theme: null, dropped: ["PRP-2026-0009"], openThemes: 0 });
    });

    it("change.explainer の無い E-13（企画の経路より前の形）は、テーマにも未公開にも次の読者にも数えない", () => {
      const main = [theme(8, { explainer: false }), theme(9, { explainer: false })];
      expect(stateOf({ main })).toMatchObject({ theme: null, dropped: [], openThemes: 0, nextReader: "welfare_partner" });
    });

    it("main で却下・PR を閉じて却下したテーマも dropped に出す（作業場の写しが draft のままでも）", () => {
      const items: Item[] = [{ kind: "proposal", state: "rejected", proposalId: "PRP-2026-0010" }];
      const worktree = [theme(9, { state: "draft" }), theme(10, { state: "draft" })];
      const state = stateOf({ worktree, main: [theme(9, { state: "rejected" })], items });
      expect(state).toMatchObject({ theme: null, dropped: ["PRP-2026-0009", "PRP-2026-0010"], openThemes: 0 });
    });

    it("捨てたテーマの代わりを同じ周に起票したら、その代わりが theme になる", () => {
      const main = [theme(9, { state: "rejected" }), theme(10, { state: "draft" })];
      expect(stateOf({ main })).toMatchObject({ theme: "PRP-2026-0010", dropped: ["PRP-2026-0009"], openThemes: 1 });
    });

    it("確かめ済み（公開済み）のテーマは捨てたことにせず、今の周の theme のまま", () => {
      expect(stateOf({ main: [theme(9)], items: [published(9)] })).toMatchObject({ theme: "PRP-2026-0009", dropped: [], openThemes: 0 });
    });

    it("前の周に捨てたテーマは dropped に出さない", () => {
      const main = [theme(9, { state: "rejected" })];
      expect(stateOf({ now: new Date("2027-01-11T04:30:00+09:00"), main })).toMatchObject({ theme: null, dropped: [] });
    });

    it("周の始まりの瞬間は今の周に入り、終わりの瞬間は次の周になる", () => {
      const main = [theme(9, { createdAt: "2027-01-14T00:00:00+09:00" }), theme(10, { createdAt: "2027-01-11T00:00:00+09:00" })];
      const state = stateOf({ now: new Date("2027-01-12T04:30:00+09:00"), main });
      expect(state.theme).toBe("PRP-2026-0010");
    });

    it("同じ ID は main の状態を使う", () => {
      const state = stateOf({ worktree: [theme(9, { state: "draft" })], main: [theme(9, { state: "rejected" })] });
      expect(state.openThemes).toBe(0);
    });

    it("未公開に数えるのは draft・review・approved だけ", () => {
      const states = ["draft", "review", "approved", "rejected", "applied", "rolled_back"];
      const main = states.map((state, index) => theme(index + 1, { state }));
      expect(stateOf({ main }).openThemes).toBe(3);
    });

    it.each([
      ["2027-01-10T14:59:59Z", "C-2026-12-28"],
      ["2027-01-10T15:00:00Z", "C-2027-01-11"],
      ["2027-01-11", "C-2027-01-11"],
      ["2027-01-13T14:59:59Z", "C-2027-01-11"],
      ["2027-01-13T15:00:00Z", "C-2027-01-14"],
      ["2027-01-14", "C-2027-01-14"],
    ])("created_at が %s のテーマは、周 %s のテーマ", (createdAt, cycleId) => {
      const main = [theme(9, { createdAt })];
      const found = ["2027-01-05", "2027-01-12", "2027-01-15"]
        .map((day) => stateOf({ now: new Date(`${day}T04:30:00+09:00`), main }))
        .filter((state) => state.theme !== null)
        .map((state) => state.cycleId);
      expect(found).toEqual([cycleId]);
    });

    it("確かめ済み・差し戻し・改修案が却下のテーマは未公開に数えない", () => {
      const items: Item[] = [
        published(1),
        { kind: "distributable", state: "rejected", proposalId: "PRP-2026-0002" },
        { kind: "proposal", state: "rejected", proposalId: "PRP-2026-0003" },
        { kind: "proposal", state: "awaiting_review", proposalId: "PRP-2026-0004" },
      ];
      const main = [theme(1), theme(2), theme(3), theme(4)];
      expect(stateOf({ main, items }).openThemes).toBe(1);
    });

    it("改訂・email_campaign はテーマに数えない", () => {
      const main = [
        theme(9, { identifier: "distributable:theme-9@v2", edition: "改訂" }),
        theme(10, { kind: "email_campaign", identifier: "segment:email-optin#a", description: "読者: welfare_partner\n紹介する記事: /blog/a/" }),
      ];
      expect(stateOf({ main })).toMatchObject({ theme: null, openThemes: 0 });
    });

    it("直近の 2 件がどちらも福祉なら、次の読者は ICP", () => {
      const main = [theme(9), theme(10, { state: "applied" })];
      expect(stateOf({ main }).nextReader).toBe("midsize_owner");
    });

    it("直近の 2 件は起票の新しい順（同じなら番号の大きい順）に選ぶ", () => {
      const at = (day: string) => ({ createdAt: `${day}T09:00:00+09:00` });
      const byDate = [
        theme(1, at("2026-12-29")),
        theme(2, at("2026-12-28")),
        theme(3, { ...at("2026-12-20"), reader: "midsize_owner" }),
      ];
      expect(stateOf({ main: byDate }).nextReader).toBe("midsize_owner");
      const byNumber = [theme(1, { reader: "midsize_owner" }), theme(2), theme(3)];
      expect(stateOf({ main: byNumber }).nextReader).toBe("midsize_owner");
    });

    it("次の読者は承認済み・反映済みだけを数え、差し戻したものは除く", () => {
      const main = [theme(1, { reader: "midsize_owner" }), theme(2), theme(3, { state: "draft" }), theme(4)];
      const items: Item[] = [{ kind: "distributable", state: "rejected", proposalId: "PRP-2026-0004" }];
      // 数えるのは 0002（福祉）と 0001（ICP）
      expect(stateOf({ main, items }).nextReader).toBe("welfare_partner");
    });
  });

  describe("異常系", () => {
    it("空入力: E-13 が無ければ theme は null・未公開は 0・次の読者は福祉", () => {
      expect(stateOf({})).toMatchObject({ theme: null, openThemes: 0, nextReader: "welfare_partner" });
    });

    it("入力: change.description の先頭の行を読めない配布物はテーマに数えない", () => {
      const main = [theme(9, { description: "配布物を作る" })];
      expect(stateOf({ main })).toMatchObject({ theme: null, openThemes: 0 });
    });

    it("入力: 差し戻しの項目のテーマの形が違って版を読めなくても、その E-13 は未公開に数えない", () => {
      // 項目の中身（preview）が配布物なら、版は E-13 の識別子でなく preview から引くので、ここが崩れると読めない（unreadable）
      const preview = { kind: "distributable", theme: "Theme 99", version: 1 } as CycleItem["preview"];
      const items: Item[] = [{ kind: "distributable", state: "rejected", proposalId: "PRP-2026-0099", preview }];
      expect(stateOf({ main: [theme(99)] }).openThemes).toBe(1);
      expect(stateOf({ main: [theme(99)], items }).openThemes).toBe(0);
    });

    it("入力: created_at が日付として読めないテーマは今の周のテーマにせず、未公開には数える", () => {
      expect(stateOf({ main: [theme(9, { createdAt: "きょう" })] })).toMatchObject({ theme: null, openThemes: 1 });
    });
  });
});

describe("loopLine", () => {
  const state: LoopState = { cycleId: "C-2026-12-28", day: 1, theme: "PRP-2026-0009", dropped: [], openThemes: 1, nextReader: "welfare_partner" };

  describe("正常系", () => {
    it("1 行に並べる", () => {
      expect(loopLine(state)).toBe("LOOP: id=C-2026-12-28 day=1 theme=PRP-2026-0009 dropped=none open_themes=1 next_reader=welfare_partner");
    });

    it("捨てたテーマは dropped に「,」でつなぐ", () => {
      expect(loopLine({ ...state, theme: null, dropped: ["PRP-2026-0009", "PRP-2026-0010"], openThemes: 0 })).toBe(
        "LOOP: id=C-2026-12-28 day=1 theme=none dropped=PRP-2026-0009,PRP-2026-0010 open_themes=0 next_reader=welfare_partner",
      );
    });
  });

  describe("異常系", () => {
    it("空入力: テーマが無ければ theme=none", () => {
      expect(loopLine({ ...state, day: 0, theme: null, openThemes: 0 })).toBe(
        "LOOP: id=C-2026-12-28 day=0 theme=none dropped=none open_themes=0 next_reader=welfare_partner",
      );
    });
  });
});
