import { afterEach, describe, expect, it, vi } from "vitest";
import type { CycleItemPreview, CycleItemState } from "../../src/contract.js";
import {
  checkRevisionNotice,
  inProgressReason,
  introducedSlugOf,
  LEGACY_BUNDLE,
  noticeProposalIdOf,
  parseDistributableHeader,
  parseDistributableIdentifier,
  publishedVersions,
  rejectedBundles,
  resolveDistributableTarget,
  type PublishedVersion,
} from "../../src/cycle/distributable.js";
import { itemShapeOf } from "../../src/cycle/proposals.js";
import { parseProposal, type Proposal } from "../../src/definitions/proposal.js";
import { memoryStores, proposalText, seedBundleItem } from "../helpers/runner.js";

describe("parseDistributableIdentifier", () => {
  describe("正常系", () => {
    it("テーマの slug と版を読む", () => {
      expect(parseDistributableIdentifier("distributable:care-plan@v12")).toEqual({ theme: "care-plan", version: 12 });
      expect(parseDistributableIdentifier("distributable:a@v1")).toEqual({ theme: "a", version: 1 });
    });
  });

  describe("異常系", () => {
    it("空入力: 空文字は null", () => {
      expect(parseDistributableIdentifier("")).toBeNull();
    });

    it.each([
      "distributable:care-plan",
      "distributable:Care@v1",
      "distributable:a--b@v1",
      "distributable:-a@v1",
      "distributable:a@v0",
      "distributable:a@v01",
      "distributable:a@v1 ",
      "distributable:a@v99999999999999999999",
      "segment:email-optin#a@v1",
    ])("入力: %s は null", (identifier) => {
      expect(parseDistributableIdentifier(identifier)).toBeNull();
    });
  });
});

describe("parseDistributableHeader", () => {
  describe("正常系", () => {
    it("先頭の 3 行から読み手・版・Plugin の変更を読む", () => {
      expect(parseDistributableHeader("読者: midsize_owner\n版: 改訂\nPlugin の変更: なし\n本文")).toEqual({
        reader: "midsize_owner",
        edition: "revision",
        pluginChanged: false,
      });
      expect(parseDistributableHeader("読者: welfare_partner\n版: 新規\nPlugin の変更: あり")).toEqual({
        reader: "welfare_partner",
        edition: "new",
        pluginChanged: true,
      });
    });

    it("CRLF の改行でも読める", () => {
      expect(parseDistributableHeader("読者: midsize_owner\r\n版: 改訂\r\nPlugin の変更: あり\r\n本文")).toEqual({
        reader: "midsize_owner",
        edition: "revision",
        pluginChanged: true,
      });
    });
  });

  describe("異常系", () => {
    it("空入力: 空文字は null", () => {
      expect(parseDistributableHeader("")).toBeNull();
    });

    it.each([
      ["順が違う", "版: 新規\n読者: midsize_owner\nPlugin の変更: あり"],
      ["読者が 2 つの値でない", "読者: small_owner\n版: 新規\nPlugin の変更: あり"],
      ["新規なのに Plugin の変更がなし", "読者: midsize_owner\n版: 新規\nPlugin の変更: なし"],
      ["行の後ろに続きがある", "読者: midsize_owner（ICP）\n版: 新規\nPlugin の変更: あり"],
      ["版が新規・改訂でない", "読者: midsize_owner\n版: 初版\nPlugin の変更: あり"],
      ["Plugin の変更があり・なしでない", "読者: midsize_owner\n版: 改訂\nPlugin の変更: 不明"],
      ["3 行目が無い", "読者: midsize_owner\n版: 改訂"],
    ])("入力: %s は null", (_label, description) => {
      expect(parseDistributableHeader(description)).toBeNull();
    });
  });
});

describe("introducedSlugOf", () => {
  describe("正常系", () => {
    it("2 行目の紹介する記事の slug を返す", () => {
      expect(introducedSlugOf("読者: welfare_partner\n紹介する記事: /blog/care-plan/\n本文")).toBe("care-plan");
      expect(introducedSlugOf("読者: welfare_partner\r\n紹介する記事: /blog/care-plan/")).toBe("care-plan");
    });
  });

  describe("異常系", () => {
    it("空入力: 空文字は null", () => {
      expect(introducedSlugOf("")).toBeNull();
    });

    it.each([
      ["外部の URL", "読者: midsize_owner\n紹介する記事: https://evil.example/blog/x/"],
      ["2 行目でない", "読者: midsize_owner\n本文\n紹介する記事: /blog/x/"],
      ["末尾のスラッシュが無い", "読者: midsize_owner\n紹介する記事: /blog/x"],
      ["ブログの外", "読者: midsize_owner\n紹介する記事: /tools/x/"],
      ["slug にパスの区切りがある", "読者: midsize_owner\n紹介する記事: /blog/x/y/"],
      ["行の後ろに続きがある", "読者: midsize_owner\n紹介する記事: /blog/x/ を紹介"],
    ])("入力: %s は null", (_label, description) => {
      expect(introducedSlugOf(description)).toBeNull();
    });
  });
});

describe("種類 distributable", () => {
  describe("正常系", () => {
    it("change.kind の distributable は ③ の distributable の項目になる", () => {
      expect(itemShapeOf("distributable")).toEqual({ kind: "distributable", stage: "draft" });
    });

    it("旧い形の束ねは PRP-2026-0007 の 1 件", () => {
      expect(LEGACY_BUNDLE).toEqual({ proposalId: "PRP-2026-0007", theme: "welfare-annual-compliance", version: 1, reader: "welfare_partner" });
    });
  });
});

const THEME = "welfare-annual-compliance";

/** 確かめ済みの項目などを作る。作った項目を返す */
function seed(
  cycles: ReturnType<typeof memoryStores>["cycles"],
  kind: "campaign" | "distributable",
  proposalId: string,
  preview: CycleItemPreview,
  state: CycleItemState = "confirmed",
) {
  cycles.openCycle("C-2026-12-21", "2026-12-21T00:00:00+09:00", "2027-01-04T00:00:00+09:00", false);
  return cycles.upsertItem({
    cycleId: "C-2026-12-21",
    kind,
    stage: "draft",
    sourceRef: proposalId,
    proposalId,
    title: "t",
    summary: "s",
    evidence: [],
    preview,
    state,
  });
}

const distributablePreview = (theme: string, version: number, documentId: string): CycleItemPreview => ({
  kind: "distributable",
  documentId,
  slug: theme,
  titleText: "題",
  description: "説明",
  coverUrl: null,
  bodyMarkdown: "本文",
  theme,
  version,
  reader: "midsize_owner",
  pluginChanged: false,
  assets: [],
  lostKinds: [],
  plugin: null,
});

const campaignPreview = (linkUrl: string): CycleItemPreview => ({
  kind: "campaign",
  articleDocumentId: "doc-legacy",
  linkUrl,
  emailId: 12,
  emailSubject: "件名",
  emailBody: "本文",
  fromName: "",
  fromAddress: "",
  campaignId: 5,
  segmentId: 3,
  segmentName: "email-optin",
  segmentCount: 1,
  fingerprint: null,
  assets: [],
});

const LEGACY_URL = "https://comegin.example/blog/fukushi-compliance/?utm_source=mautic&utm_medium=email&utm_campaign=PRP-2026-0007";

describe("publishedVersions", () => {
  afterEach(() => vi.useRealTimers());

  describe("正常系", () => {
    it("入力: 確かめ済みの distributable の項目を、テーマ・版・記事の ID にする", () => {
      const { cycles } = memoryStores();
      const item = seed(cycles, "distributable", "PRP-2026-0010", distributablePreview("care-plan", 2, "doc-2"));
      expect(publishedVersions(cycles)).toEqual([
        {
          theme: "care-plan",
          version: 2,
          proposalId: "PRP-2026-0010",
          reader: "midsize_owner",
          documentId: "doc-2",
          slug: "care-plan",
          pluginChanged: false,
          confirmedAt: item.updatedAt,
        },
      ]);
    });

    it("入力: PRP-2026-0007 の確かめ済みの campaign は配布物の版 1 にし、slug はリンク先から取る", () => {
      const { cycles } = memoryStores();
      seed(cycles, "campaign", LEGACY_BUNDLE.proposalId, campaignPreview(LEGACY_URL));
      expect(publishedVersions(cycles)).toMatchObject([
        {
          theme: THEME,
          version: 1,
          proposalId: "PRP-2026-0007",
          reader: "welfare_partner",
          documentId: "doc-legacy",
          slug: "fukushi-compliance",
          pluginChanged: true,
        },
      ]);
    });

    it("入力: 反映を記録して updatedAt が進んでも、confirmedAt は reflectedAt のまま", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-22T09:00:00+09:00"));
      const { cycles } = memoryStores();
      const item = seed(cycles, "distributable", "PRP-2026-0010", distributablePreview("care-plan", 1, "doc-1"));
      vi.setSystemTime(new Date("2026-12-23T09:00:00+09:00"));
      cycles.setReflected(item.itemId, "2026-12-22T10:00:00.000+09:00");
      vi.setSystemTime(new Date("2026-12-24T09:00:00+09:00"));
      expect(publishedVersions(cycles)[0]!.confirmedAt).toBe("2026-12-22T10:00:00.000+09:00");
    });

    it("空入力: 項目が無ければ空", () => {
      expect(publishedVersions(memoryStores().cycles)).toEqual([]);
    });
  });

  describe("異常系", () => {
    it("入力: 確かめ済みでない項目は数えない", () => {
      const { cycles } = memoryStores();
      seed(cycles, "distributable", "PRP-2026-0010", distributablePreview("care-plan", 1, "doc-1"), "awaiting_review");
      seed(cycles, "campaign", LEGACY_BUNDLE.proposalId, campaignPreview(LEGACY_URL), "rejected");
      expect(publishedVersions(cycles)).toEqual([]);
    });

    it.each(["https://comegin.example/about/", "https://comegin.example/blog/fukushi-compliance", ""])(
      "入力: 旧い形のリンク先（%s）から slug を取れない項目は数えない",
      (linkUrl) => {
        const { cycles } = memoryStores();
        seed(cycles, "campaign", LEGACY_BUNDLE.proposalId, campaignPreview(linkUrl));
        expect(publishedVersions(cycles)).toEqual([]);
      },
    );

    it("入力: PRP-2026-0007 でない campaign と、中身の無い distributable の項目は数えない", () => {
      const { cycles } = memoryStores();
      seed(cycles, "campaign", "PRP-2026-0008", campaignPreview(LEGACY_URL));
      seed(cycles, "distributable", "PRP-2026-0010", { kind: "pending" });
      expect(publishedVersions(cycles)).toEqual([]);
    });
  });
});

/** E-13。識別子と change.description の先頭の 3 行を差し替える */
function distributableProposal(identifier: string, edition: "新規" | "改訂" | null, id = "PRP-2026-0020"): Proposal {
  const parsed = parseProposal(proposalText({ id, state: "approved", identifier }));
  if (!parsed.ok) throw new Error(parsed.reason);
  const description = edition === null ? "先頭の行が無い" : `読者: welfare_partner\n版: ${edition}\nPlugin の変更: あり\n本文`;
  return { ...parsed.value, change: { ...parsed.value.change, kind: "distributable", description } };
}

const version = (n: number, proposalId: string, documentId: string, pluginChanged = true): PublishedVersion => ({
  theme: THEME,
  version: n,
  proposalId,
  reader: "welfare_partner",
  documentId,
  slug: THEME,
  pluginChanged,
  confirmedAt: "2026-12-22T10:00:00.000+09:00",
});

describe("resolveDistributableTarget", () => {
  describe("正常系", () => {
    it("入力: 確かめ済みの版が無い @v1 は新規", () => {
      expect(resolveDistributableTarget(distributableProposal("distributable:care-plan@v1", "新規"), [version(1, "PRP-2026-0007", "doc-legacy")])).toEqual({
        kind: "new",
      });
    });

    it("入力: PRP-2026-0007 の campaign が確かめ済みなら welfare-annual-compliance@v2 は改訂", () => {
      const { cycles } = memoryStores();
      seed(cycles, "campaign", LEGACY_BUNDLE.proposalId, campaignPreview(LEGACY_URL));
      expect(resolveDistributableTarget(distributableProposal(`distributable:${THEME}@v2`, "改訂"), publishedVersions(cycles))).toEqual({
        kind: "revision",
        documentId: "doc-legacy",
        previousProposalId: "PRP-2026-0007",
        previousVersion: 1,
        pluginProposalId: "PRP-2026-0007",
      });
    });

    it("入力: 版が複数あれば、最大の版の記事と E-13 を前の版にする（並び順によらない）", () => {
      const versions = [version(2, "PRP-2026-0011", "doc-2"), version(1, "PRP-2026-0007", "doc-legacy")];
      expect(resolveDistributableTarget(distributableProposal(`distributable:${THEME}@v3`, "改訂"), versions)).toEqual({
        kind: "revision",
        documentId: "doc-2",
        previousProposalId: "PRP-2026-0011",
        previousVersion: 2,
        pluginProposalId: "PRP-2026-0011",
      });
    });

    it("入力: 途中の版が却下・差し戻しで抜けていても（確かめ済みは 1、起票は @v3）、確かめ済みの最大の版を元に改訂する", () => {
      expect(resolveDistributableTarget(distributableProposal(`distributable:${THEME}@v3`, "改訂"), [version(1, "PRP-2026-0007", "doc-legacy")])).toEqual({
        kind: "revision",
        documentId: "doc-legacy",
        previousProposalId: "PRP-2026-0007",
        previousVersion: 1,
        pluginProposalId: "PRP-2026-0007",
      });
    });

    it("入力: 前の版が Plugin の変更なしなら、Plugin の元は同じテーマで Plugin を変えた最大の版にする", () => {
      const versions = [
        version(3, "PRP-2026-0012", "doc-3", false),
        version(1, "PRP-2026-0007", "doc-legacy"),
        version(2, "PRP-2026-0011", "doc-2"),
        { ...version(9, "PRP-2026-0019", "doc-other"), theme: "care-plan" },
      ];
      expect(resolveDistributableTarget(distributableProposal(`distributable:${THEME}@v4`, "改訂"), versions)).toEqual({
        kind: "revision",
        documentId: "doc-3",
        previousProposalId: "PRP-2026-0012",
        previousVersion: 3,
        pluginProposalId: "PRP-2026-0011",
      });
    });
  });

  describe("異常系", () => {
    const skipOf = (proposal: Proposal, versions: PublishedVersion[]) => {
      const target = resolveDistributableTarget(proposal, versions);
      expect(target).toHaveProperty("skip");
      return (target as { skip: string }).skip;
    };

    it("入力: 確かめ済みの最大の版と同じ番号の改訂は見送る（識別子と確かめ済みの最大の版を理由に書く）", () => {
      const skip = skipOf(distributableProposal(`distributable:${THEME}@v2`, "改訂"), [version(2, "PRP-2026-0011", "doc-2")]);
      expect(skip).toContain(`distributable:${THEME}@v2`);
      expect(skip).toContain("確かめ済みの最大の版は 2");
    });

    it("入力: 確かめ済みのテーマの @v1 は見送る", () => {
      expect(skipOf(distributableProposal(`distributable:${THEME}@v1`, "新規"), [version(1, "PRP-2026-0007", "doc-legacy")])).toContain(
        "確かめ済みの最大の版は 1",
      );
    });

    it("入力: 確かめ済みの版より古い改訂（最大が 2 なのに @v2）は見送る", () => {
      const versions = [version(1, "PRP-2026-0007", "doc-legacy"), version(2, "PRP-2026-0011", "doc-2")];
      expect(skipOf(distributableProposal(`distributable:${THEME}@v2`, "改訂"), versions)).toContain("確かめ済みの最大の版は 2");
    });

    it("入力: 同じテーマに Plugin を変えた確かめ済みの版が無い改訂は見送る", () => {
      const skip = skipOf(distributableProposal(`distributable:${THEME}@v3`, "改訂"), [version(2, "PRP-2026-0011", "doc-2", false)]);
      expect(skip).toContain(`distributable:${THEME}@v3`);
      expect(skip).toContain("元にする Plugin");
    });

    it("空入力: 確かめ済みの版が無いテーマの改訂は見送る", () => {
      expect(skipOf(distributableProposal("distributable:care-plan@v2", "改訂"), [])).toContain("確かめ済みの版は無い");
    });

    it("入力: 版: 新規なのに @v2 は見送る", () => {
      skipOf(distributableProposal("distributable:care-plan@v2", "新規"), []);
    });

    it("入力: 版: 改訂なのに @v1 は見送る", () => {
      skipOf(distributableProposal(`distributable:${THEME}@v1`, "改訂"), []);
    });

    it("入力: 識別子が読めなければ見送る", () => {
      expect(skipOf(distributableProposal("url_path=/", "新規"), [])).toContain("url_path=/");
    });

    it("入力: change.description の先頭の行が読めなければ見送る", () => {
      expect(skipOf(distributableProposal("distributable:care-plan@v1", null), [])).toContain("distributable:care-plan@v1");
    });
  });
});

describe("noticeProposalIdOf", () => {
  describe("正常系", () => {
    it("入力: 3 行目の配布物の提案を返す", () => {
      expect(noticeProposalIdOf("読者: welfare_partner\n紹介する記事: /blog/care-plan/\n配布物の提案: PRP-2026-0011\n本文")).toBe("PRP-2026-0011");
      expect(noticeProposalIdOf("読者: welfare_partner\r\n紹介する記事: /blog/care-plan/\r\n配布物の提案: PRP-2026-0011")).toBe("PRP-2026-0011");
    });
  });

  describe("異常系", () => {
    it.each([
      ["空入力: 空文字", ""],
      ["入力: 3 行目でない", "読者: welfare_partner\n紹介する記事: /blog/x/\n本文\n配布物の提案: PRP-2026-0011"],
      ["入力: 行の後ろに続きがある", "読者: welfare_partner\n紹介する記事: /blog/x/\n配布物の提案: PRP-2026-0011（v2）"],
      ["入力: ID の形でない", "読者: welfare_partner\n紹介する記事: /blog/x/\n配布物の提案: PRP-11"],
    ])("%s は null", (_label, description) => {
      expect(noticeProposalIdOf(description)).toBeNull();
    });
  });
});

/** email_campaign の E-13。line3 は change.description の 3 行目 */
function emailProposal(identifier: string, line3 = "本文"): Proposal {
  const parsed = parseProposal(proposalText({ state: "approved", identifier }));
  if (!parsed.ok) throw new Error(parsed.reason);
  const description = `読者: welfare_partner\n紹介する記事: /blog/${THEME}/\n${line3}`;
  return { ...parsed.value, change: { ...parsed.value.change, kind: "email_campaign", description } };
}

describe("checkRevisionNotice", () => {
  const VERSIONS = [
    version(1, "PRP-2026-0007", "doc-legacy"),
    version(2, "PRP-2026-0011", "doc-2"),
    version(3, "PRP-2026-0012", "doc-3", false),
    { ...version(2, "PRP-2026-0019", "doc-other"), theme: "care-plan" },
  ];
  const NOTICE = `segment:email-optin#${THEME}@v2`;

  describe("正常系", () => {
    it("入力: 3 行目の PRP が、同じテーマ・同じ版・Plugin を変えた確かめ済みの版なら null", () => {
      expect(checkRevisionNotice(emailProposal(NOTICE, "配布物の提案: PRP-2026-0011"), VERSIONS)).toBeNull();
    });

    it.each(["segment:email-optin#care-plan", "segment:email-optin"])("入力: 版の無い識別子（%s）はふつうのメールなので確かめない", (identifier) => {
      expect(checkRevisionNotice(emailProposal(identifier), [])).toBeNull();
    });
  });

  describe("異常系", () => {
    it("入力: 3 行目が無ければ理由を返す", () => {
      expect(checkRevisionNotice(emailProposal(NOTICE), VERSIONS)).toContain("3 行目に配布物の提案の行");
    });

    it("空入力: まだ確かめ済みでない版なら理由を返す", () => {
      expect(checkRevisionNotice(emailProposal(NOTICE, "配布物の提案: PRP-2026-0011"), [])).toContain(`${THEME}@v2 は確かめ済みでない`);
    });

    it.each([
      ["別の版", "PRP-2026-0007"],
      ["別のテーマ", "PRP-2026-0019"],
    ])("入力: 3 行目が%sの PRP なら理由を返す", (_label, proposalId) => {
      expect(checkRevisionNotice(emailProposal(NOTICE, `配布物の提案: ${proposalId}`), VERSIONS)).toContain("PRP-2026-0011");
    });

    it("入力: Plugin を変えていない版（お知らせの対象でない）なら理由を返す", () => {
      expect(checkRevisionNotice(emailProposal(`segment:email-optin#${THEME}@v3`, "配布物の提案: PRP-2026-0012"), VERSIONS)).toContain("Plugin を変えていない");
    });

    it("入力: 1 行目の読者がその版の読者と違えば理由を返す", () => {
      const versions = [{ ...version(2, "PRP-2026-0011", "doc-2"), reader: "midsize_owner" as const }];
      expect(checkRevisionNotice(emailProposal(NOTICE, "配布物の提案: PRP-2026-0011"), versions)).toContain("1 行目の読者");
    });

    it("入力: 2 行目の記事がその版の紹介記事と違えば理由を返す", () => {
      const versions = [{ ...version(2, "PRP-2026-0011", "doc-2"), slug: "fukushi-compliance" }];
      expect(checkRevisionNotice(emailProposal(NOTICE, "配布物の提案: PRP-2026-0011"), versions)).toContain("/blog/fukushi-compliance/");
    });

    it.each(["@v02", "@2", "@v2 ", "@"])("入力: 版の形が違う識別子（末尾 %j）は、ふつうのメールとみなさず理由を返す", (suffix) => {
      expect(checkRevisionNotice(emailProposal(`segment:email-optin#${THEME}${suffix}`, "配布物の提案: PRP-2026-0011"), VERSIONS)).toContain("の形でない");
    });
  });
});

describe("rejectedBundles", () => {
  describe("正常系", () => {
    it("入力: 差し戻した distributable と、旧い一式の差し戻した campaign の E-13 だけを返す", () => {
      const { cycles } = memoryStores();
      seedBundleItem(cycles, "distributable", "PRP-2026-0020", "rejected");
      seedBundleItem(cycles, "distributable", "PRP-2026-0021", "awaiting_review");
      seedBundleItem(cycles, "campaign", LEGACY_BUNDLE.proposalId, "rejected");
      expect(rejectedBundles(cycles)).toEqual(new Set(["PRP-2026-0020", LEGACY_BUNDLE.proposalId]));
    });

    it("入力: 同じ E-13 の項目が複数あれば、最も新しい項目の状態で決める", () => {
      const { cycles } = memoryStores();
      seedBundleItem(cycles, "distributable", "PRP-2026-0020", "rejected", "old-a");
      seedBundleItem(cycles, "distributable", "PRP-2026-0020", "awaiting_review", "new-a");
      seedBundleItem(cycles, "distributable", "PRP-2026-0021", "approved", "old-b");
      seedBundleItem(cycles, "distributable", "PRP-2026-0021", "rejected", "new-b");
      expect(rejectedBundles(cycles)).toEqual(new Set(["PRP-2026-0021"]));
    });

    it("空入力: 項目が無ければ空", () => {
      expect(rejectedBundles(memoryStores().cycles)).toEqual(new Set());
    });
  });

  describe("異常系", () => {
    it("入力: 種類の合わない項目（ふつうのメールの campaign・旧い一式の distributable）の差し戻しは数えない", () => {
      const { cycles } = memoryStores();
      seedBundleItem(cycles, "campaign", "PRP-2026-0020", "rejected");
      seedBundleItem(cycles, "distributable", LEGACY_BUNDLE.proposalId, "rejected");
      expect(rejectedBundles(cycles)).toEqual(new Set());
    });
  });
});

describe("inProgressReason", () => {
  const NONE = new Map<string, string>();

  describe("正常系", () => {
    it.each<CycleItemState>(["confirmed", "rejected"])("入力: 同じテーマの項目が %s なら null", (state) => {
      const { cycles } = memoryStores();
      seed(cycles, "distributable", "PRP-2026-0010", distributablePreview("care-plan", 2, "doc-1"), state);
      expect(inProgressReason(cycles, "care-plan", "PRP-2026-0020", NONE)).toBeNull();
    });

    it("入力: 作業中の項目が、別のテーマのもの・自分のものなら null", () => {
      const { cycles } = memoryStores();
      seed(cycles, "distributable", "PRP-2026-0010", distributablePreview("other", 2, "doc-1"), "approved");
      seed(cycles, "distributable", "PRP-2026-0020", distributablePreview("care-plan", 3, "doc-1"), "approved");
      expect(inProgressReason(cycles, "care-plan", "PRP-2026-0020", NONE)).toBeNull();
    });

    it("空入力: 項目が無ければ null", () => {
      expect(inProgressReason(memoryStores().cycles, "care-plan", "PRP-2026-0020", NONE)).toBeNull();
    });
  });

  describe("異常系", () => {
    it.each<CycleItemState>(["awaiting_review", "approved", "executed", "failed_check"])("入力: 同じテーマの項目が %s なら理由を返す", (state) => {
      const { cycles } = memoryStores();
      seed(cycles, "distributable", "PRP-2026-0010", distributablePreview("care-plan", 2, "doc-1"), state);
      expect(inProgressReason(cycles, "care-plan", "PRP-2026-0020", NONE)).toContain("care-plan@v2（PRP-2026-0010）");
    });

    it("入力: 中身がまだ無い準備中の項目は、E-13 の識別子でテーマを見分ける", () => {
      const { cycles } = memoryStores();
      seed(cycles, "distributable", "PRP-2026-0010", { kind: "pending" }, "preparing");
      const identifiers = new Map([["PRP-2026-0010", "distributable:care-plan@v2"]]);
      expect(inProgressReason(cycles, "care-plan", "PRP-2026-0020", identifiers)).toContain("care-plan@v2（PRP-2026-0010）");
      expect(inProgressReason(cycles, "other", "PRP-2026-0020", identifiers)).toBeNull();
    });

    it("入力: テーマを読めない作業中の項目があれば、同じテーマでないと確かめられないので理由を返す", () => {
      const { cycles } = memoryStores();
      seed(cycles, "distributable", "PRP-2026-0010", { kind: "pending" }, "preparing");
      expect(inProgressReason(cycles, "care-plan", "PRP-2026-0020", NONE)).toContain("PRP-2026-0010 のテーマを読めない");
    });
  });
});
