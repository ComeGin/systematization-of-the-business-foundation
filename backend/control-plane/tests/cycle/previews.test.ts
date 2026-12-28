import { createHash } from "node:crypto";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { campaignFingerprint, snapshotFrom } from "../../src/cycle/fingerprint.js";
import { type PreviewSources, articlePreview, campaignPreview, createdOf, distributablePreview } from "../../src/cycle/previews.js";
import type { Proposal } from "../../src/definitions/proposal.js";
import { IntegrationError } from "../../src/integrations/http.js";
import type { MauticReader } from "../../src/integrations/mautic.js";
import type { StrapiArticle, StrapiClient } from "../../src/integrations/strapi.js";
import { tempDir, writeAt } from "../helpers/runner.js";

type Raw = Record<string, unknown>;
type Resource = "emails" | "campaigns" | "segments";

const PROPOSAL = "PRP-2026-0003";
const article: StrapiArticle = {
  documentId: "doc1",
  slug: "kiroku-denshika",
  title: "記録の電子化",
  description: "説明",
  publishedAt: null,
  updatedAt: "2026-12-24T10:00:00.000Z",
  cover: { id: 1, url: "/uploads/cover.png" },
  blocks: [],
};

function raws(lists: unknown[]): Record<Resource, Raw> {
  return {
    emails: {
      id: 12,
      name: "お知らせ",
      subject: "運営指導に備える記録の電子化",
      fromName: "ComeGin",
      fromAddress: "info@example.com",
      replyToAddress: null,
      customHtml: "<p>本文の HTML</p>",
      plainText: "本文のテキスト",
      emailType: "template",
      isPublished: false,
      sentCount: 0,
    },
    campaigns: {
      id: 5,
      isPublished: false,
      lists,
      events: [{ id: 7, type: "email.send", order: 1, properties: { email: 12 }, channel: "email", channelId: 12, triggerMode: "immediate", triggerInterval: 0, triggerIntervalUnit: "d" }],
    },
    segments: {
      id: 3,
      alias: "email-optin",
      filters: [{ glue: "and", field: "email_optin", operator: "=", properties: { filter: 1 } }],
    },
  };
}

let worktree: string;
let cleanup: () => void;

beforeEach(() => {
  ({ dir: worktree, cleanup } = tempDir("cp-previews-"));
});
afterEach(() => cleanup());

function sources(data: Record<Resource, Raw>, segmentRaw?: () => Promise<Raw | null>) {
  const getRaw = vi.fn(async (resource: Resource, _id: number) => {
    if (resource === "segments" && segmentRaw) return segmentRaw();
    return data[resource];
  });
  const getSegment = vi.fn(async (id: number) => ({ isPublished: true, name: id === 3 ? "お知らせ希望" : `セグメント ${id}`, count: 8 }));
  const src: PreviewSources = {
    strapi: { getArticle: vi.fn(async () => article) } as unknown as StrapiClient,
    strapiBaseUrl: "https://cms.example.com",
    mautic: { getRaw, getSegment } as unknown as MauticReader,
    siteUrl: "https://comegin.example",
    worktree,
    dataDir: join(worktree, "data"),
    cycles: { listItemsByKind: () => [] },
    kv: { get: () => null },
    coverPending: new Map(),
    uploadedAssets: new Map(),
    signal: new AbortController().signal,
  };
  return { src, getRaw, getSegment };
}

const created = () =>
  new Map([
    ["article", ["doc1"]],
    ["email", ["12"]],
    ["campaign", ["5"]],
  ]);

describe("createdOf", () => {
  it("入力: targetIds の印と、要約の中の CREATED: を合わせて読む", () => {
    expect(createdOf({ targetIds: ["created:article=doc-1"], summary: "作った CREATED: email=12。" })).toEqual(new Map([["article", ["doc-1"]], ["email", ["12"]]]));
  });

  it("入力: 要約の長さの上限で値の途中が切れた CREATED: は読まない（別の ID とみなさない）", () => {
    const summary = "作った CREATED: article=doc-1 CREATED: files=a.zip,b.p…";
    expect(createdOf({ targetIds: ["created:article=doc-1", "created:file=a.zip", "created:file=b.pdf"], summary })).toEqual(
      new Map([["article", ["doc-1"]], ["file", ["a.zip", "b.pdf"]]]),
    );
  });
});

describe("campaignPreview の指紋（正常系）", () => {
  it("入力: lists が 1 つなら fingerprint は 64 文字の 16 進で、Task 9 が同じ応答から作り直す指紋と同じ", async () => {
    const data = raws([{ id: 3, name: "お知らせ希望" }]);
    const { src, getRaw } = sources(data);
    const outcome = await campaignPreview(PROPOSAL, created(), null, src, null);
    expect("preview" in outcome).toBe(true);
    if (!("preview" in outcome)) return;
    expect(outcome.preview.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(outcome.preview.fingerprint).toBe(campaignFingerprint(snapshotFrom(data.emails, data.campaigns, data.segments)!));
    expect(outcome.preview).toMatchObject({
      segmentId: 3,
      segmentName: "お知らせ希望",
      segmentCount: 8,
      fromName: "ComeGin",
      fromAddress: "info@example.com",
      emailSubject: "運営指導に備える記録の電子化",
      emailBody: "本文のテキスト",
    });
    expect(getRaw).toHaveBeenCalledWith("segments", 3);
  });
});

describe("campaignPreview の指紋（異常系）", () => {
  it("入力: lists が 2 つなら fingerprint は null（画面の中身は今のとおり出す）", async () => {
    const { src, getRaw } = sources(raws([{ id: 3 }, { id: 4 }]));
    const outcome = await campaignPreview(PROPOSAL, created(), null, src, null);
    expect("preview" in outcome).toBe(true);
    if (!("preview" in outcome)) return;
    expect(outcome.preview).toMatchObject({ fingerprint: null, segmentId: null, segmentName: "お知らせ希望・セグメント 4", segmentCount: 16 });
    expect(getRaw).not.toHaveBeenCalledWith("segments", expect.anything());
  });

  it("入力: lists が無ければ fingerprint は null", async () => {
    const { src } = sources(raws([]));
    const outcome = await campaignPreview(PROPOSAL, created(), "email-optin", src, null);
    expect("preview" in outcome && outcome.preview).toMatchObject({ fingerprint: null, segmentId: null, segmentName: "email-optin" });
  });

  it("サーバ: セグメントを読めないなら fingerprint は null", async () => {
    const { src } = sources(raws([{ id: 3 }]), async () => {
      throw new IntegrationError("unreachable", "Mautic: 読み取り（HTTP 503）");
    });
    const outcome = await campaignPreview(PROPOSAL, created(), null, src, null);
    expect("preview" in outcome && outcome.preview).toMatchObject({ fingerprint: null, segmentId: 3 });
  });

  it("サーバ: セグメントが無い（404）なら fingerprint は null", async () => {
    const { src } = sources(raws([{ id: 3 }]), async () => null);
    const outcome = await campaignPreview(PROPOSAL, created(), null, src, null);
    expect("preview" in outcome && outcome.preview).toMatchObject({ fingerprint: null });
  });

  it("入力: A/B の子のメールがあれば fingerprint は null（中身は出す）", async () => {
    const data = raws([{ id: 3 }]);
    data.emails.variantChildren = [{ id: 20 }];
    const { src } = sources(data);
    const outcome = await campaignPreview(PROPOSAL, created(), null, src, null);
    expect("preview" in outcome && outcome.preview).toMatchObject({ fingerprint: null, emailSubject: "運営指導に備える記録の電子化" });
  });

  it("入力: 応答の形が合わない（メールに件名の欄が無い）なら fingerprint は null", async () => {
    const data = raws([{ id: 3 }]);
    delete data.emails.subject;
    const { src } = sources(data);
    const outcome = await campaignPreview(PROPOSAL, created(), null, src, null);
    expect("preview" in outcome && outcome.preview).toMatchObject({ fingerprint: null });
  });
});

// 承認の画面の記事の本文（bodyOf）の shared.video の扱い（2026-12-25 のレビューの 5）。
// 動画そのもの（file・poster の URL）は出さず、題名・長さ・説明・書き起こしの冒頭（400 文字）だけを出す
describe("articlePreview の動画のブロック", () => {
  const videoBlock = (overrides: Record<string, unknown> = {}) => ({
    __component: "shared.video",
    title: "1 分でわかる記録の電子化",
    description: "動画の説明",
    transcript: "# 書き起こし\n1 行目\n2 行目",
    duration_seconds: 88.4,
    file: { id: 31, url: "/uploads/video_abc.mp4", mime: "video/mp4", name: "video.mp4" },
    poster: { id: 32, url: "/uploads/poster_abc.jpg", mime: "image/jpeg", name: "poster.jpg" },
    ...overrides,
  });
  const withBlocks = (blocks: Record<string, unknown>[]) => {
    const { src } = sources(raws([{ id: 3 }]));
    src.strapi = { getArticle: vi.fn(async () => ({ ...article, blocks })) } as unknown as StrapiClient;
    return src;
  };
  const bodyOfBlocks = async (blocks: Record<string, unknown>[]) => {
    const outcome = await articlePreview("doc1", withBlocks(blocks));
    expect("preview" in outcome).toBe(true);
    return "preview" in outcome && outcome.preview ? outcome.preview.bodyMarkdown : "";
  };

  describe("正常系", () => {
    it("入力: 題名・長さ（四捨五入の秒）・説明・書き起こしの冒頭を出し、動画とポスターの URL は出さない", async () => {
      const body = await bodyOfBlocks([videoBlock()]);
      expect(body).toBe("[動画: 1 分でわかる記録の電子化（88秒）]\n\n動画の説明\n\n書き起こし（冒頭）:\n> # 書き起こし\n> 1 行目\n> 2 行目");
      expect(body).not.toContain("video_abc.mp4");
      expect(body).not.toContain("poster_abc.jpg");
    });

    it("入力: 書き起こしが 400 文字を超えるときは 399 文字＋「…」で切る", async () => {
      const body = await bodyOfBlocks([videoBlock({ transcript: "あ".repeat(500), description: null })]);
      expect(body).toBe(`[動画: 1 分でわかる記録の電子化（88秒）]\n\n書き起こし（冒頭）:\n> ${"あ".repeat(399)}…`);
    });

    it("入力: 書き起こしがちょうど 400 文字なら切らない", async () => {
      const body = await bodyOfBlocks([videoBlock({ transcript: "い".repeat(400), description: null })]);
      expect(body.endsWith(`> ${"い".repeat(400)}`)).toBe(true);
    });

    it("入力: ほかのブロック（本文）との間は空行でつなぐ", async () => {
      const body = await bodyOfBlocks([
        { __component: "shared.rich-text", body: "本文の段落" },
        videoBlock({ description: null, transcript: null }),
      ]);
      expect(body).toBe("本文の段落\n\n[動画: 1 分でわかる記録の電子化（88秒）]");
    });

    it("空入力: 題名が無い・空白だけなら「（題名なし）」、説明・書き起こしが無ければその行を出さない", async () => {
      expect(await bodyOfBlocks([videoBlock({ title: null, description: undefined, transcript: "" })])).toBe("[動画: （題名なし）（88秒）]");
      expect(await bodyOfBlocks([videoBlock({ title: "   ", description: "  ", transcript: "  " })])).toBe("[動画: （題名なし）（88秒）]");
    });
  });

  describe("異常系", () => {
    it("入力: 長さが数でない・有限でないときは秒を出さない", async () => {
      for (const duration_seconds of ["88", null, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(await bodyOfBlocks([videoBlock({ duration_seconds, description: null, transcript: null })])).toBe("[動画: 1 分でわかる記録の電子化]");
      }
    });

    it("入力: 書き起こしの中の個人情報（メールアドレス）は伏せる", async () => {
      const body = await bodyOfBlocks([videoBlock({ transcript: "問い合わせは taro@example.com まで" })]);
      expect(body).not.toContain("taro@example.com");
    });
  });
});

const LINK = "https://comegin.example/blog/care-plan/?utm_source=mautic&utm_medium=email&utm_campaign=PRP-2026-0003";

/** 公開済みの記事を紹介する新しい形の campaign の入力（記事は CREATED: に無い） */
function introducingSources(html: string, published = [{ documentId: "doc9", slug: "care-plan", publishedAt: "2026-12-20T00:00:00.000Z", updatedAt: "2026-12-20T00:00:00.000Z" }]) {
  const data = raws([{ id: 3 }]);
  data.emails.customHtml = html;
  const result = sources(data);
  const listPublishedArticles = vi.fn(async () => published);
  const getArticle = vi.fn(async () => article);
  result.src.strapi = { listPublishedArticles, getArticle } as unknown as StrapiClient;
  return { ...result, listPublishedArticles, getArticle };
}

const createdWithoutArticle = () =>
  new Map([
    ["email", ["12"]],
    ["campaign", ["5"]],
  ]);

const introduce = (src: PreviewSources) => campaignPreview(PROPOSAL, createdWithoutArticle(), null, src, "care-plan");

describe("campaignPreview の公開済みの記事を紹介する形（正常系）", () => {
  it("入力: 新しい形は introduces が true で assets は空（記事は slug で引いた公開版。表紙は持たない）", async () => {
    const { src, getArticle } = introducingSources(`<a href="${LINK}">読む</a>`);
    const outcome = await introduce(src);
    expect("preview" in outcome && outcome.preview).toMatchObject({
      kind: "campaign",
      introduces: true,
      articleDocumentId: "doc9",
      linkUrl: LINK,
      assets: [],
      coverUrl: null,
      coverPendingFileId: null,
    });
    expect("preview" in outcome && outcome.preview.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(getArticle).not.toHaveBeenCalled();
  });

  it("入力: メールの HTML の & が &amp; でもリンク先が同じとみなす", async () => {
    const { src } = introducingSources(`<a href="${LINK.replaceAll("&", "&amp;")}">読む</a>`);
    expect(await introduce(src)).toHaveProperty("preview");
  });

  it("入力: 旧い形（紹介する記事の slug が無い）は introduces を持たない", async () => {
    const { src } = sources(raws([{ id: 3 }]));
    const outcome = await campaignPreview(PROPOSAL, created(), null, src, null);
    expect("preview" in outcome && outcome.preview).not.toHaveProperty("introduces");
  });
});

describe("campaignPreview の公開済みの記事を紹介する形（異常系）", () => {
  it("入力: 紹介する記事の URL がメールの本文に無ければ中身を作らない", async () => {
    for (const html of ["<p>本文だけ</p>", `<a href="${LINK.replace("care-plan", "other")}">読む</a>`, `<a href="https://comegin.example/blog/care-plan/">読む</a>`]) {
      const { src } = introducingSources(html);
      expect(await introduce(src)).toEqual({ note: "メールのリンク先が紹介する記事の URL と違う" });
    }
  });

  const anchor = (href: string) => `<a href="${href}">読む</a>`;
  const OTHER = LINK.replace("care-plan", "other");

  it.each([
    ["文字としてだけ正しい URL があり、href は別の記事", `<a href="${OTHER}">${LINK}</a>`],
    ["コメントの中だけに正しいリンクがある", `<!-- <a href="${LINK}">読む</a> --><p>本文</p>`],
    ["a でない属性に正しい URL がある", `<a data-href="${LINK}" title='<a href="${LINK}">' href="https://comegin.example/">読む</a>`],
    ["別サイトのクエリに正しい URL がある", anchor(`https://other.example/?u=${LINK}`)],
    ["正しい URL の後ろに文字が続く", anchor(`${LINK}x`)],
    ["正しいリンクと並んで別の記事へのリンクがある", anchor(LINK) + anchor(OTHER)],
    ["大文字の A と HREF・引用符なしの別の記事へのリンク", anchor(LINK) + `<A CLASS=x HREF=https://comegin.example/blog/other/>別</A>`],
    ["単引用符・相対の別の記事へのリンク", anchor(LINK) + `<a class='x>y' href='/blog/other/'>別</a>`],
    ["http の別の記事へのリンク", anchor(LINK) + anchor("http://COMEGIN.example/blog/other/")],
    ["条件付きコメントの中の別の記事へのリンク", anchor(LINK) + `<!--[if mso]>${anchor(OTHER)}<![endif]-->`],
    ["記事の一覧へのリンク", anchor(LINK) + anchor("https://comegin.example/blog/")],
    [
      "コメントの中の引用符で後ろが 1 つのタグに見える（別の記事へのリンクがある）",
      `<!-- <x ' -->${anchor(LINK)}<a href="https://comegin.example/blog/other/">別</a><p>don't</p>`,
    ],
    ["閉じていない引用符の後ろの別の記事へのリンク", anchor(LINK) + `<a href="#top" '>x</a><a href="${OTHER}">別</a><p>don't</p>`],
    ["ホストの末尾にドットがある別の記事へのリンク", anchor(LINK) + anchor("https://comegin.example./blog/other/")],
    ["パスをパーセント符号化した別の記事へのリンク", anchor(LINK) + anchor("https://comegin.example/%62log/other/")],
    ["相対でパーセント符号化した別の記事へのリンク", anchor(LINK) + anchor("/%62%6Cog/other/")],
    ["// で始まるパスの別の記事へのリンク", anchor(LINK) + anchor("https://comegin.example//blog/other/")],
  ])("入力: %s メールは中身を作らない", async (_label, html) => {
    const { src } = introducingSources(html);
    expect(await introduce(src)).toEqual({ note: "メールのリンク先が紹介する記事の URL と違う" });
  });

  it.each([
    ["&amp; で書いた正しいリンク", anchor(LINK.replaceAll("&", "&amp;"))],
    ["属性の順・大文字・改行が違う正しいリンク", `<A title="a>b"\n  HREF = '${LINK.replaceAll("&", "&#38;")}'>読む</A>`],
    ["同じ記事を別の書き方（末尾のドット・パーセント符号化・//）で指すリンクが並ぶ", anchor(LINK) + anchor("https://comegin.example.//blog/care%2Dplan/")],
    ["href でない属性（data-href）に別の記事の URL がある", anchor(LINK) + `<span data-href="${OTHER}">x</span>`],
    ["配信停止のトークン・自社のほかのページ・同じ記事の別のリンクが並ぶ", anchor(LINK) + anchor("{unsubscribe_url}") + anchor("https://comegin.example/services/") + anchor("https://comegin.example/blog/care-plan/#faq") + anchor("#top")],
  ])("入力: %s メールは中身を作る", async (_label, html) => {
    const { src } = introducingSources(html);
    expect(await introduce(src)).toHaveProperty("preview");
  });

  it("サーバ: 紹介する記事が公開版に無ければ note", async () => {
    const { src } = introducingSources(`<a href="${LINK}">読む</a>`, []);
    const outcome = await introduce(src);
    expect("note" in outcome && outcome.note).toContain("care-plan");
  });

  it("サーバ: 公開済みの記事の一覧を読めなければ例外にする（中身を作らない）", async () => {
    const { src, listPublishedArticles } = introducingSources(`<a href="${LINK}">読む</a>`);
    listPublishedArticles.mockRejectedValue(new IntegrationError("unreachable", "Strapi: 届かない"));
    await expect(introduce(src)).rejects.toThrow("届かない");
  });

  it("空入力: メールとキャンペーンの ID が無ければ note", async () => {
    const { src } = introducingSources(`<a href="${LINK}">読む</a>`);
    expect(await campaignPreview(PROPOSAL, new Map(), null, src, "care-plan")).toHaveProperty("note");
  });
});

const DISTRIBUTABLE_PRP = "PRP-2026-0020";

/** 新規（@v1）の distributable の E-13 */
function distributableProposal(identifier = "distributable:care-plan@v1", description = "読者: welfare_partner\n版: 新規\nPlugin の変更: あり"): Proposal {
  return { proposal_id: DISTRIBUTABLE_PRP, target: { identifier }, change: { description } } as unknown as Proposal;
}
/** 改訂（@v2）の E-13 */
const revision = () => distributableProposal("distributable:care-plan@v2", "読者: welfare_partner\n版: 改訂\nPlugin の変更: あり");

const mediaBlock = (id: number, name: string, mime: string) => ({ __component: "shared.media", file: { id, url: `/uploads/${name}`, name, mime } });
const zipBlock = () => mediaBlock(21, "plugin.zip", "application/zip");
const pdfBlock = () => mediaBlock(22, "summary.pdf", "application/pdf");
const movieBlock = (id = 31) => ({ __component: "shared.video", title: "動画", file: { id, url: "/uploads/v.mp4", mime: "video/mp4", name: "video.mp4" } });

/** 確かめ済みの distributable の項目（publishedVersions が読む欄だけ） */
const confirmedVersion = (version: number, documentId: string, proposalId: string) => ({
  proposalId,
  sourceRef: proposalId,
  updatedAt: "2026-12-01T00:00:00+09:00",
  reflectedAt: null,
  preview: { kind: "distributable", theme: "care-plan", version, documentId, slug: "care-plan", reader: "welfare_partner", pluginChanged: true },
});

/** アップロードのジョブが残す印（kv の `file:`・`attached:`）。zip は zipBlock（id 21）。表紙は結び終えた印 */
const UPLOADED: Record<string, string> = { "file:care-plan.zip": "21", "attached:cover.png": "1" };
const uploadedKv = (marks: Record<string, string> = UPLOADED) => ({
  get: (key: string) => {
    const [job, kind, proposalId, ...name] = key.split(":");
    return job === "campaign-asset-upload" && proposalId === DISTRIBUTABLE_PRP ? (marks[`${kind}:${name.join(":")}`] ?? null) : null;
  },
});
/** 前の版の zip（このジョブが上げたものでない） */
const oldZipBlock = () => mediaBlock(11, "old.zip", "application/zip");

/** 下書きと公開版（null は公開版なし）の blocks と、確かめ済みの版を決めた PreviewSources */
function distributableSources(
  draft: Record<string, unknown>[],
  published: Record<string, unknown>[] | null,
  confirmed = [confirmedVersion(1, "doc1", "PRP-2026-0010")],
) {
  const { src } = sources(raws([{ id: 3 }]));
  const getArticle = vi.fn(async (_id: string, status: "draft" | "published") =>
    status === "draft" ? { ...article, blocks: draft } : published === null ? null : { ...article, blocks: published },
  );
  src.strapi = { getArticle } as unknown as StrapiClient;
  src.kv = uploadedKv();
  src.cycles = { listItemsByKind: (kind: string) => (kind === "distributable" ? confirmed : []) } as unknown as PreviewSources["cycles"];
  return { src, getArticle };
}

async function distributableOf(src: PreviewSources, proposal = distributableProposal()) {
  const outcome = await distributablePreview(proposal, "doc1", src);
  if (!("preview" in outcome)) throw new Error(outcome.note);
  return outcome.preview;
}

async function noteOf(src: PreviewSources, proposal = distributableProposal()) {
  const outcome = await distributablePreview(proposal, "doc1", src);
  return "note" in outcome ? outcome.note : "（中身が作られた）";
}

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const assetDir = (name: string) => `campaign-assets/${DISTRIBUTABLE_PRP}/${name}`;

const ZIP_ENTRY = ["files:", "  - name: care-plan", "    description: Plugin 一式", "    format: zip", "    source: plugin"];
const COVER_ENTRY = ["cover:", "  source: cover.png", "  alt: 表紙"];
const VIDEO_ENTRY = [
  "video:",
  "  source: video.mp4",
  "  poster: poster.jpg",
  "  transcript: transcript.md",
  "  title: 使い方",
  "  description: 使い方の動画",
  "  duration_seconds: 30",
];

function writeManifest(lines: string[] = ZIP_ENTRY) {
  writeAt(worktree, assetDir("manifest.yaml"), [`proposal_id: ${DISTRIBUTABLE_PRP}`, "article_document_id: doc1", ...lines, ""].join("\n"));
}

function writePlugin(files: Record<string, string>) {
  for (const [name, content] of Object.entries(files)) writeAt(worktree, assetDir(`plugin/${name}`), content);
}

const PLUGIN_FILES = {
  "plugin.json": JSON.stringify({ name: "care-plan", version: "1.1.0" }),
  "skills/check/SKILL.md": "---\nname: check\n---\n",
  "skills/draft/SKILL.md": "---\nname: draft\n---\n",
};

describe("distributablePreview（正常系）", () => {
  beforeEach(() => writeManifest());

  it("入力: 記事の中身に、テーマ・版・読み手・Plugin の変更と、結ばれた配布ファイルを足す", async () => {
    const { src } = distributableSources([zipBlock(), pdfBlock()], [zipBlock()]);
    const preview = await distributableOf(src, revision());
    expect(preview).toMatchObject({
      kind: "distributable",
      documentId: "doc1",
      slug: "kiroku-denshika",
      titleText: "記録の電子化",
      description: "説明",
      coverUrl: "https://cms.example.com/uploads/cover.png",
      theme: "care-plan",
      version: 2,
      reader: "welfare_partner",
      pluginChanged: true,
      draftUpdatedAt: "2026-12-24T10:00:00.000Z",
    });
    expect(preview.assets.map((asset) => asset.name)).toEqual(["plugin.zip", "summary.pdf"]);
    expect(preview.assets.every((asset) => asset.url?.startsWith("https://comegin.example/files/"))).toBe(true);
    expect(preview.plugin).toBeNull();
  });

  it("入力: 公開版に zip と動画があり、下書きに動画しか無ければ lostKinds は [\"zip\"]", async () => {
    const { src } = distributableSources([movieBlock()], [zipBlock(), movieBlock()]);
    expect((await distributableOf(src, revision())).lostKinds).toEqual(["zip"]);
  });

  it("入力: 公開版の PDF と動画が下書きに無ければ、種類の順（zip・pdf・video）で出す", async () => {
    const { src } = distributableSources([], [movieBlock(), pdfBlock(), zipBlock()]);
    expect((await distributableOf(src, revision())).lostKinds).toEqual(["zip", "pdf", "video"]);
  });

  it("入力: ファイルが差し替わっても種類が残っていれば lostKinds は空", async () => {
    const { src } = distributableSources([mediaBlock(99, "new.zip", "application/zip")], [zipBlock()]);
    expect((await distributableOf(src, revision())).lostKinds).toEqual([]);
  });

  it("入力: 新規（公開版なし）の lostKinds は空", async () => {
    const { src, getArticle } = distributableSources([], null, []);
    expect((await distributableOf(src)).lostKinds).toEqual([]);
    expect(getArticle).toHaveBeenCalledWith("doc1", "published", expect.anything());
  });

  it("入力: 自分の版が確かめ済みになっていても、前の版の記事と照合する", async () => {
    const { src } = distributableSources([], [], [confirmedVersion(1, "doc1", "PRP-2026-0010"), confirmedVersion(2, "doc1", DISTRIBUTABLE_PRP)]);
    expect((await distributableOf(src, revision())).version).toBe(2);
  });

  it("入力: 間の版が却下・差し戻しで抜けていても（@v4 で確かめ済みは 1・2）、確かめ済みの最大の版の記事と照合する", async () => {
    const { src } = distributableSources([zipBlock()], [zipBlock()], [confirmedVersion(2, "doc1", "PRP-2026-0011"), confirmedVersion(1, "doc9", "PRP-2026-0010")]);
    const proposal = revision();
    const v4 = { ...proposal, target: { ...proposal.target, identifier: "distributable:care-plan@v4" } };
    expect((await distributableOf(src, v4)).version).toBe(4);
  });

  it("入力: 原稿にあって記事に結ばれていないファイルは url が null", async () => {
    const { src } = distributableSources([], null);
    src.kv = uploadedKv({});
    expect((await distributableOf(src)).assets).toEqual([{ name: "care-plan.zip", url: null }]);
  });

  it("入力: 原稿に動画があるのに下書きに結ばれていなければ、url が null で並べる（前の版の動画が残っていても）", async () => {
    writeManifest([...ZIP_ENTRY, ...VIDEO_ENTRY]);
    const { src } = distributableSources([zipBlock(), movieBlock(31)], null);
    src.kv = uploadedKv({ ...UPLOADED, "file:video.mp4": "41" });
    expect((await distributableOf(src)).assets.filter((asset) => asset.url === null)).toEqual([{ name: "video.mp4", url: null }]);
  });

  it("入力: 原稿の動画が下書きに結ばれていれば、配布ファイルには並べない", async () => {
    writeManifest([...ZIP_ENTRY, ...VIDEO_ENTRY]);
    const { src } = distributableSources([zipBlock(), movieBlock(41)], null);
    src.kv = uploadedKv({ ...UPLOADED, "file:video.mp4": "41" });
    const preview = await distributableOf(src);
    expect(preview.assets.map((asset) => asset.name)).toEqual(["plugin.zip"]);
    expect(preview.bodyMarkdown).toContain("[動画: 動画]");
  });

  it("入力: 原稿の表紙を結び終えていれば、結ばれていないものに並べない", async () => {
    writeManifest([...ZIP_ENTRY, ...COVER_ENTRY]);
    const { src } = distributableSources([zipBlock()], null);
    expect((await distributableOf(src)).assets.map((asset) => asset.name)).toEqual(["plugin.zip"]);
  });

  it.each<[string, Record<string, string>]>([
    ["上げる前", { "file:care-plan.zip": "21" }],
    ["上げた後で結ぶ前（下書きの表紙が同じ id でも）", { "file:care-plan.zip": "21", "file:cover.png": "1" }],
  ])("入力: 原稿に表紙があるのに%sなら、url が null で並べる（OK できない）", async (_label, marks) => {
    writeManifest([...ZIP_ENTRY, ...COVER_ENTRY]);
    const { src } = distributableSources([zipBlock()], [zipBlock()]);
    src.kv = uploadedKv(marks);
    expect((await distributableOf(src, revision())).assets.filter((asset) => asset.url === null)).toEqual([{ name: "cover.png", url: null }]);
  });

  it("入力: 表紙を結んだ後に人が差し替えても止めない", async () => {
    writeManifest([...ZIP_ENTRY, ...COVER_ENTRY]);
    const { src } = distributableSources([zipBlock()], [zipBlock()]);
    // ジョブが結んだのは id 51。下書きの cover は人が差し替えた id 1
    src.kv = uploadedKv({ "file:care-plan.zip": "21", "file:cover.png": "51", "attached:cover.png": "1" });
    expect((await distributableOf(src, revision())).assets.every((asset) => asset.url !== null)).toBe(true);
  });

  it("入力: 公開した後の読み直し（下書きと公開版が同じ新しいファイル）は、前の版が残っているとみなさない", async () => {
    writeManifest([...ZIP_ENTRY, ...VIDEO_ENTRY]);
    const { src } = distributableSources([zipBlock(), movieBlock(41)], [zipBlock(), movieBlock(41)]);
    src.kv = uploadedKv({ ...UPLOADED, "file:video.mp4": "41" });
    expect(await distributableOf(src, revision())).toMatchObject({ lostKinds: [] });
  });

  it("入力: carry_over の種類は、公開版と同じファイルが下書きにあってよい", async () => {
    writeManifest([...ZIP_ENTRY, "carry_over: [video]"]);
    const { src } = distributableSources([zipBlock(), movieBlock()], [oldZipBlock(), movieBlock()]);
    expect(await distributableOf(src, revision())).toMatchObject({ lostKinds: [] });
  });

  it("入力: 新規は、公開版があっても前の版の検査をしない", async () => {
    const { src } = distributableSources([oldZipBlock(), zipBlock()], [oldZipBlock()], []);
    expect(await distributableOf(src)).toHaveProperty("assets");
  });

  it("入力: ファイルの無い shared.video は、配布の種類に数えない", async () => {
    const emptyMovie = { __component: "shared.video", title: "動画", file: null };
    const published = distributableSources([zipBlock()], [zipBlock(), emptyMovie]);
    expect((await distributableOf(published.src, revision())).lostKinds).toEqual([]);
    const draft = distributableSources([zipBlock(), emptyMovie], [zipBlock(), movieBlock()]);
    expect((await distributableOf(draft.src, revision())).lostKinds).toEqual(["video"]);
  });

  it("入力: この版が上げた zip・動画と、公開版にもある PDF だけの下書きなら foreignFiles は空", async () => {
    writeManifest([...ZIP_ENTRY, ...VIDEO_ENTRY, "carry_over: [pdf]"]);
    const { src } = distributableSources([pdfBlock(), zipBlock(), movieBlock(41)], [oldZipBlock(), pdfBlock(), movieBlock(31)]);
    src.kv = uploadedKv({ ...UPLOADED, "file:video.mp4": "41", "attached:carry:pdf": "1" });
    expect((await distributableOf(src, revision())).foreignFiles).toEqual([]);
  });

  it("入力: 新規（公開版なし）で、この版が上げたファイルだけなら foreignFiles は空", async () => {
    const { src } = distributableSources([zipBlock()], null, []);
    expect((await distributableOf(src)).foreignFiles).toEqual([]);
  });

  it("入力: 人が下書きの本文・並び・画像を直しても、配布ファイルが同じなら foreignFiles は空", async () => {
    const image = mediaBlock(77, "photo.png", "image/png");
    const { src } = distributableSources([zipBlock(), image, { __component: "shared.rich-text", body: "人が直した本文" }, pdfBlock()], [pdfBlock(), oldZipBlock()]);
    expect((await distributableOf(src, revision())).foreignFiles).toEqual([]);
  });

  it("入力: 直した zip を上げ直し、前に上げた分を下書きから外したら、前の分は結ばれていないものに並べない", async () => {
    const { src } = distributableSources([zipBlock()], [oldZipBlock()]);
    // 20 は、原稿を直す前にこの版が上げた zip（実行の記録に残っている）
    src.uploadedAssets = new Map([[DISTRIBUTABLE_PRP, new Set([20, 21])]]);
    expect(await distributableOf(src, revision())).toMatchObject({ assets: [{ name: "plugin.zip" }], foreignFiles: [] });
  });

  it("入力: 「Plugin の変更: なし」の改訂は、zip を carry_over で引き継ぐ原稿を受け付ける", async () => {
    writeManifest(["files: []", "carry_over: [zip]"]);
    const { src } = distributableSources([zipBlock()], [zipBlock()]);
    const preview = await distributableOf(src, distributableProposal("distributable:care-plan@v2", "読者: welfare_partner\n版: 改訂\nPlugin の変更: なし"));
    expect(preview).toMatchObject({ pluginChanged: false, lostKinds: [] });
    expect(preview.assets.every((asset) => asset.url !== null)).toBe(true);
  });

  it("入力: Plugin の原稿から名前・版・Skill・MCP のツール名を読む（MCP サーバが無ければ bundle は none）", async () => {
    writePlugin(PLUGIN_FILES);
    const { src } = distributableSources([], null);
    expect((await distributableOf(src)).plugin).toEqual({ name: "care-plan", version: "1.1.0", skills: ["check", "draft"], mcpTools: [], bundle: "none" });
  });

  it("入力: server/src があって dist が無ければ bundle は waiting で、registerTool の名前を拾う", async () => {
    writePlugin({ ...PLUGIN_FILES, "server/src/index.ts": 'server.registerTool("list_items", {}, run);\nserver.registerTool(\n  "add_item",\n  {}, run);\n' });
    const { src } = distributableSources([], null);
    expect((await distributableOf(src)).plugin).toMatchObject({ mcpTools: ["add_item", "list_items"], bundle: "waiting" });
  });

  it("入力: 束ねの記録と一致すれば bundle は ready、一致しなければ waiting", async () => {
    const source = 'server.registerTool("list_items", {}, run);\n';
    const dist = "export {};\n";
    writePlugin({ ...PLUGIN_FILES, "server/src/index.ts": source, "dist/server.mjs": dist });
    writeAt(worktree, `data/plugin-bundles/${DISTRIBUTABLE_PRP}.json`, JSON.stringify({ proposal_id: DISTRIBUTABLE_PRP, sha256: sha256(dist), sources: { "server/src/index.ts": sha256(source) } }));
    const { src } = distributableSources([], null);
    expect((await distributableOf(src)).plugin).toMatchObject({ bundle: "ready" });
    writeAt(worktree, assetDir("plugin/dist/server.mjs"), "export const changed = 1;\n");
    expect((await distributableOf(src)).plugin).toMatchObject({ bundle: "waiting" });
  });
});

describe("distributablePreview（異常系）", () => {
  it("入力: 識別子か先頭の 3 行が読めない E-13 は note", async () => {
    writeManifest();
    const { src } = distributableSources([], null);
    expect(await distributablePreview(distributableProposal("care-plan"), "doc1", src)).toHaveProperty("note");
    expect(await distributablePreview(distributableProposal("distributable:care-plan@v1", "本文だけ"), "doc1", src)).toHaveProperty("note");
  });

  it("入力: 原稿（manifest.yaml）が無ければ、前の版の zip が下書きに残っていても note", async () => {
    const { src } = distributableSources([zipBlock()], [zipBlock()]);
    expect(await noteOf(src, revision())).toContain("manifest.yaml が無い");
  });

  it.each([
    ["YAML として壊れている", "files: [", "YAML として読めない"],
    ["形が違う", "files: []\n", "形が違う"],
  ])("入力: 原稿が%sときは note", async (_label, content, reason) => {
    writeAt(worktree, assetDir("manifest.yaml"), content);
    const { src } = distributableSources([zipBlock()], null);
    expect(await noteOf(src)).toContain(reason);
  });

  it("入力: 改訂なのに公開版が無ければ note", async () => {
    writeManifest();
    const { src } = distributableSources([zipBlock()], null);
    expect(await noteOf(src, revision())).toContain("公開中の記事が無い");
  });

  it("入力: 改訂なのに前の版と別の記事の ID なら note", async () => {
    writeManifest();
    const { src } = distributableSources([zipBlock()], [zipBlock()], [confirmedVersion(1, "doc9", "PRP-2026-0010")]);
    expect(await noteOf(src, revision())).toContain("前の版の記事（doc9）と違う");
  });

  it("入力: 自分より新しい確かめ済みの版しか無ければ、前の版とみなさず note", async () => {
    writeManifest();
    const { src } = distributableSources([zipBlock()], [zipBlock()], [confirmedVersion(3, "doc1", "PRP-2026-0012")]);
    expect(await noteOf(src, revision())).toContain("確かめ済みの記録が無い");
  });

  it("入力: 改訂なのに前の版の確かめ済みの記録が無ければ note", async () => {
    writeManifest();
    const { src } = distributableSources([zipBlock()], [zipBlock()], []);
    expect(await noteOf(src, revision())).toContain("確かめ済みの記録が無い");
  });

  it("入力: plugin.json が JSON でなければ plugin は null（ほかの中身は出す）", async () => {
    writeManifest();
    writePlugin({ "plugin.json": "{" });
    const { src } = distributableSources([zipBlock()], null);
    const preview = await distributableOf(src);
    expect(preview.plugin).toBeNull();
    expect(preview.assets).toHaveLength(1);
  });

  it("入力: 「Plugin の変更: あり」なのに原稿の files に zip が無ければ note（前の版の zip のまま OK させない）", async () => {
    writeManifest(["files: []", ...COVER_ENTRY]);
    const { src } = distributableSources([zipBlock()], [zipBlock()]);
    expect(await noteOf(src, revision())).toContain("「Plugin の変更: あり」だが");
  });

  it("入力: 「Plugin の変更: なし」なのに原稿の files に zip があれば note", async () => {
    writeManifest();
    const { src } = distributableSources([zipBlock()], [zipBlock()]);
    const proposal = distributableProposal("distributable:care-plan@v2", "読者: welfare_partner\n版: 改訂\nPlugin の変更: なし");
    expect(await noteOf(src, proposal)).toContain("「Plugin の変更: なし」だが");
  });

  it("入力: 改訂で zip を作り直したのに、前の版の zip が下書きに残っていれば note", async () => {
    writeManifest();
    const { src } = distributableSources([oldZipBlock(), zipBlock()], [oldZipBlock()]);
    expect(await noteOf(src, revision())).toBe("前の版の zip が下書きに残っている（本文の更新で外す）");
  });

  it("入力: 改訂で動画を作り直したのに、前の版の動画が下書きに残っていれば note（ジョブが上げる前でも）", async () => {
    writeManifest([...ZIP_ENTRY, ...VIDEO_ENTRY]);
    const { src } = distributableSources([zipBlock(), movieBlock(), movieBlock(41)], [oldZipBlock(), movieBlock()]);
    src.kv = uploadedKv({ ...UPLOADED, "file:video.mp4": "41" });
    expect(await noteOf(src, revision())).toBe("前の版の動画が下書きに残っている（本文の更新で外す）");
    src.kv = uploadedKv({});
    expect(await noteOf(src, revision())).toBe("前の版の動画が下書きに残っている（本文の更新で外す）");
  });

  it("入力: 差し戻した前の版の zip・PDF・動画が下書きにあれば、名前と id を foreignFiles に出す（zip を carry_over で引き継ぐ版でも）", async () => {
    writeManifest(["files: []", ...COVER_ENTRY, "carry_over: [zip]"]);
    const { src } = distributableSources([zipBlock(), mediaBlock(25, "care-plan.zip", "application/zip"), mediaBlock(26, "care-plan.pdf", "application/pdf"), movieBlock(27)], [zipBlock()]);
    src.kv = uploadedKv({ "attached:carry:zip": "1", "attached:cover.png": "1" });
    const proposal = distributableProposal("distributable:care-plan@v2", "読者: welfare_partner\n版: 改訂\nPlugin の変更: なし");
    expect((await distributableOf(src, proposal)).foreignFiles).toEqual(["care-plan.zip（id 25）", "care-plan.pdf（id 26）", "video.mp4（id 27）"]);
  });

  it("入力: 原稿を直す前にこの版が上げた zip が下書きに残っていれば、foreignFiles に出す（新旧が並ぶ）", async () => {
    writeManifest();
    const { src } = distributableSources([mediaBlock(20, "care-plan.zip", "application/zip"), zipBlock()], null, []);
    src.uploadedAssets = new Map([[DISTRIBUTABLE_PRP, new Set([20, 21])]]);
    expect((await distributableOf(src)).foreignFiles).toEqual(["care-plan.zip（id 20）"]);
  });

  it("入力: 原稿から動画を外した後に、前に上げた動画が下書きに残っていれば、foreignFiles に出す", async () => {
    writeManifest(ZIP_ENTRY);
    const { src } = distributableSources([zipBlock(), movieBlock(41)], null, []);
    src.kv = uploadedKv({ ...UPLOADED, "file:video.mp4": "41" });
    expect((await distributableOf(src)).foreignFiles).toEqual(["video.mp4（id 41）"]);
  });

  it("サーバ: 公開版を読めない（404 でない誤り）ときは、失われたものは無いと扱わず例外にする", async () => {
    writeManifest();
    const { src } = distributableSources([], null);
    src.strapi = {
      getArticle: vi.fn(async (_id: string, status: string) => {
        if (status === "published") throw new IntegrationError("unreachable", "Strapi: 読み取り（HTTP 503）");
        return article;
      }),
    } as unknown as StrapiClient;
    await expect(distributablePreview(revision(), "doc1", src)).rejects.toThrow("HTTP 503");
  });

  it("サーバ: SITE_URL が無ければ note（配布ファイルの URL を「結ばれていない」と取り違えない）", async () => {
    writeManifest();
    const { src } = distributableSources([zipBlock()], null);
    src.siteUrl = null;
    expect(await distributablePreview(distributableProposal(), "doc1", src)).toHaveProperty("note");
  });
});
