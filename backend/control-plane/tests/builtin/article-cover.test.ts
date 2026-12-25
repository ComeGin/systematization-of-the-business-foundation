// builtin article-cover の単体テスト。2026-12-25 の変更（作業場の campaign-assets/*/manifest.yaml に cover があり、
// cover.png が通常のファイルで 10 MB 以下の本物の PNG の記事だけ、生成も結び付けもしない）を中心に確かめる。
// Strapi（StrapiClient）と OpenAI（openai-image）は差し替え、実 API に繋がない。作業場・main のチェックアウトは一時ディレクトリ（基準 D の例外: 判定がファイル操作そのもの）。
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BuiltinInput } from "../../src/context.js";
import type { DraftArticle } from "../../src/integrations/strapi.js";
import { IntegrationError } from "../../src/integrations/http.js";
import { makeConfig, makeCtx, tempDir, writeAt } from "../helpers/runner.js";

const mocks = vi.hoisted(() => ({
  listDraftArticlesWithoutCover: vi.fn(),
  getArticle: vi.fn(),
  uploadFile: vi.fn(),
  setArticleCover: vi.fn(),
  generateCoverImage: vi.fn(),
}));
vi.mock("../../src/integrations/strapi.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/integrations/strapi.js")>()),
  StrapiClient: class {
    listDraftArticlesWithoutCover = mocks.listDraftArticlesWithoutCover;
    getArticle = mocks.getArticle;
    uploadFile = mocks.uploadFile;
    setArticleCover = mocks.setArticleCover;
  },
}));
vi.mock("../../src/integrations/openai-image.js", () => ({
  createOpenAiClient: vi.fn(() => ({})),
  generateCoverImage: mocks.generateCoverImage,
}));

const { articleCover } = await import("../../src/builtin/article-cover.js");
const { MAX_IMAGE_BYTES } = await import("../../src/builtin/campaign-asset-upload.js");

const RUN_ID = "01K6PZ3T8Q4M2N7R9S5V1W3X6Y";
const PRP = "PRP-2026-0007";
const ARTICLE = "o2rltuxq34ygc45osjusb40y";
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const STRAPI = { baseUrl: "https://cms.example.test", readToken: "read_TOKEN", writeToken: "write_TOKEN" };
const OPENAI = { apiKey: "sk-test", imageModel: "gpt-image-2", imageSize: "1536x1024", maxPerRun: 3 };

let work: { dir: string; cleanup: () => void };
const worktree = () => join(work.dir, "worktree");
const mainCheckout = () => join(work.dir, "main");
const proposalDir = (id = PRP) => join(worktree(), "campaign-assets", id);

const draft = (documentId: string, overrides: Partial<DraftArticle> = {}): DraftArticle => ({
  documentId,
  slug: documentId,
  title: `題名 ${documentId}`,
  description: "説明",
  updatedAt: "2026-12-25T00:00:00.000Z",
  hasPublishedCover: false,
  ...overrides,
});

function manifest(documentId: string, cover: unknown = { source: "cover.png", alt: "代替テキスト" }): string {
  const lines = [`proposal_id: ${PRP}`, `article_document_id: ${documentId}`];
  if (cover !== undefined) lines.push(`cover: ${JSON.stringify(cover)}`);
  return `${lines.join("\n")}\n`;
}

/** キャンペーンの一式（manifest.yaml と cover.png）を作業場に置く */
function campaignSet(options: { id?: string; documentId?: string; cover?: unknown; png?: Uint8Array | string | null } = {}) {
  const { id = PRP, documentId = ARTICLE, cover, png = PNG } = options;
  writeAt(proposalDir(id), "manifest.yaml", manifest(documentId, cover));
  if (png !== null) {
    mkdirSync(proposalDir(id), { recursive: true });
    writeFileSync(join(proposalDir(id), "cover.png"), png);
  }
}

function input(configOverrides: Parameters<typeof makeConfig>[0] = {}) {
  const ctx = makeCtx(makeConfig({ worktree: worktree(), mainCheckout: mainCheckout(), strapi: STRAPI, openai: OPENAI, ...configOverrides }));
  const built: BuiltinInput = { ctx, runId: RUN_ID, signal: new AbortController().signal, timeoutSec: 600, job: null };
  return { built, kv: ctx.kv };
}

const logged = () => vi.mocked(console.error).mock.calls.map((call) => String(call[0])).join("\n");
/** 生成した（OpenAI を呼んだ）記事の題名 */
const generatedTitles = () => mocks.generateCoverImage.mock.calls.map((call) => String(call[1]));

beforeEach(() => {
  work = tempDir("cp-article-cover-");
  writeAt(mainCheckout(), "ops/prompts/article-cover.md", "記事「{{title}}」（{{description}}）のアイキャッチ");
  mkdirSync(worktree(), { recursive: true });
  for (const fn of Object.values(mocks)) fn.mockReset();
  let nextId = 100;
  mocks.generateCoverImage.mockResolvedValue(PNG);
  mocks.uploadFile.mockImplementation(async () => ({ id: nextId++, url: "/uploads/x.png" }));
  mocks.setArticleCover.mockResolvedValue(undefined);
  mocks.getArticle.mockResolvedValue(null);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => work.cleanup());

describe("articleCover のキャンペーンの cover の見送り（2026-12-25）", () => {
  describe("正常系", () => {
    it("入力: manifest に cover があり cover.png が本物の PNG の記事は、生成も結び付けもせず、件数を summary に出す", async () => {
      campaignSet();
      mocks.listDraftArticlesWithoutCover.mockResolvedValue([draft(ARTICLE), draft("other")]);
      const result = await articleCover(input().built);
      expect(generatedTitles()).toHaveLength(1);
      expect(generatedTitles()[0]).toContain("題名 other");
      expect(mocks.setArticleCover).toHaveBeenCalledTimes(1);
      expect(mocks.setArticleCover.mock.calls[0]![0]).toBe("other");
      expect(result.outcome).toBe("success");
      expect(result.summary).toContain("キャンペーンの一式（manifest.yaml）に cover があり cover.png が用意済みの記事 1 件は作らなかった（campaign-asset-upload が結ぶ）");
    });

    it("入力: 対象がキャンペーンの記事だけなら、何もせず success（理由を summary に出す）", async () => {
      campaignSet();
      mocks.listDraftArticlesWithoutCover.mockResolvedValue([draft(ARTICLE)]);
      const result = await articleCover(input().built);
      expect(mocks.generateCoverImage).not.toHaveBeenCalled();
      expect(mocks.uploadFile).not.toHaveBeenCalled();
      expect(mocks.setArticleCover).not.toHaveBeenCalled();
      expect(result).toMatchObject({ outcome: "success", targetIds: [] });
      expect(result.model ?? null).toBeNull();
      expect(result.summary).toBe(
        "アイキャッチの対象の下書きは無かった（キャンペーンの一式（manifest.yaml）に cover があり cover.png が用意済みの記事 1 件は作らなかった（campaign-asset-upload が結ぶ））",
      );
    });

    it("入力: 公開版の cover の引き継ぎ（hasPublishedCover）の記事も、キャンペーンの cover があれば結ばない", async () => {
      campaignSet();
      mocks.listDraftArticlesWithoutCover.mockResolvedValue([draft(ARTICLE, { hasPublishedCover: true })]);
      await articleCover(input().built);
      expect(mocks.getArticle).not.toHaveBeenCalled();
      expect(mocks.setArticleCover).not.toHaveBeenCalled();
    });

    it("入力: cover.png がちょうど 10 MB（上限）なら見送る", async () => {
      const big = new Uint8Array(MAX_IMAGE_BYTES);
      big.set(PNG, 0);
      campaignSet({ png: big });
      mocks.listDraftArticlesWithoutCover.mockResolvedValue([draft(ARTICLE)]);
      await articleCover(input().built);
      expect(mocks.generateCoverImage).not.toHaveBeenCalled();
    });

    it("空入力: 作業場に campaign-assets/ が無ければ、これまでどおり全部の下書きを作る", async () => {
      mocks.listDraftArticlesWithoutCover.mockResolvedValue([draft(ARTICLE), draft("other")]);
      const result = await articleCover(input().built);
      expect(generatedTitles()).toHaveLength(2);
      expect(result.summary).not.toContain("キャンペーンの一式");
    });

    it("空入力: manifest に cover が無い（null も）一式の記事は、これまでどおり作る", async () => {
      campaignSet({ cover: undefined, png: null });
      campaignSet({ id: "PRP-2026-0008", documentId: "nullcover", cover: null, png: null });
      mocks.listDraftArticlesWithoutCover.mockResolvedValue([draft(ARTICLE), draft("nullcover")]);
      await articleCover(input().built);
      expect(generatedTitles()).toHaveLength(2);
    });

    it("入力: 別の記事の manifest は、ほかの記事の生成を止めない（article_document_id で突き合わせる）", async () => {
      campaignSet({ documentId: "someoneelse" });
      mocks.listDraftArticlesWithoutCover.mockResolvedValue([draft(ARTICLE)]);
      await articleCover(input().built);
      expect(generatedTitles()).toHaveLength(1);
    });
  });

  describe("異常系", () => {
    it("入力: cover.png が無ければ従来どおり作り、理由（ファイルが無い）をログに出す", async () => {
      campaignSet({ png: null });
      mocks.listDraftArticlesWithoutCover.mockResolvedValue([draft(ARTICLE)]);
      const result = await articleCover(input().built);
      expect(generatedTitles()).toHaveLength(1);
      expect(result.summary).not.toContain("キャンペーンの一式");
      expect(logged()).toContain(`${PRP}: manifest に cover があるが cover.png を使えない（ファイルが無い）ため、記事 ${ARTICLE} のアイキャッチは従来どおり作る`);
    });

    it("入力: cover.png が PNG でない（JPEG の先頭・空のファイル）なら従来どおり作る", async () => {
      for (const [id, png] of [
        ["PRP-2026-0007", Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0, 0])],
        ["PRP-2026-0008", new Uint8Array(0)],
      ] as const) {
        work.cleanup();
        work = tempDir("cp-article-cover-");
        writeAt(mainCheckout(), "ops/prompts/article-cover.md", "記事「{{title}}」のアイキャッチ");
        mocks.generateCoverImage.mockClear();
        campaignSet({ id, png });
        mocks.listDraftArticlesWithoutCover.mockResolvedValue([draft(ARTICLE)]);
        await articleCover(input().built);
        expect(generatedTitles(), id).toHaveLength(1);
        expect(logged()).toContain("（PNG でない）");
      }
    });

    it("入力: cover.png が 10 MB を超えるなら従来どおり作る（上限を超えている）", async () => {
      const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
      big.set(PNG, 0);
      campaignSet({ png: big });
      mocks.listDraftArticlesWithoutCover.mockResolvedValue([draft(ARTICLE)]);
      await articleCover(input().built);
      expect(generatedTitles()).toHaveLength(1);
      expect(logged()).toContain("上限（10 MB）を超えている");
    });

    it("入力: cover.png がシンボリックリンク（中身が本物の PNG でも）なら、たどらずに従来どおり作る", async () => {
      campaignSet({ png: null });
      writeFileSync(join(work.dir, "real.png"), PNG);
      symlinkSync(join(work.dir, "real.png"), join(proposalDir(), "cover.png"));
      mocks.listDraftArticlesWithoutCover.mockResolvedValue([draft(ARTICLE)]);
      await articleCover(input().built);
      expect(generatedTitles()).toHaveLength(1);
      expect(logged()).toContain("（シンボリックリンク）");
    });

    it("入力: cover.png がディレクトリなら従来どおり作る", async () => {
      campaignSet({ png: null });
      mkdirSync(join(proposalDir(), "cover.png"));
      mocks.listDraftArticlesWithoutCover.mockResolvedValue([draft(ARTICLE)]);
      await articleCover(input().built);
      expect(generatedTitles()).toHaveLength(1);
      expect(logged()).toContain("（通常のファイルでない）");
    });

    it("入力: manifest の cover.source が cover.png でなければ、ファイルがあっても従来どおり作る", async () => {
      campaignSet({ cover: { source: "other.png" } });
      writeFileSync(join(proposalDir(), "other.png"), PNG);
      mocks.listDraftArticlesWithoutCover.mockResolvedValue([draft(ARTICLE)]);
      await articleCover(input().built);
      expect(generatedTitles()).toHaveLength(1);
      expect(logged()).toContain("manifest の cover.source が cover.png でないため");
    });

    it("入力: cover が文字列（オブジェクトでない）なら従来どおり作る", async () => {
      campaignSet({ cover: "cover.png" });
      mocks.listDraftArticlesWithoutCover.mockResolvedValue([draft(ARTICLE)]);
      await articleCover(input().built);
      expect(generatedTitles()).toHaveLength(1);
    });

    it("入力: 置き場の名前が PRP-<年>-<4 桁> でない・manifest.yaml がシンボリックリンク・YAML でない・配列・article_document_id の形が違う一式は数えない", async () => {
      // 名前の違う置き場
      writeAt(join(worktree(), "campaign-assets", "draft-1"), "manifest.yaml", manifest(ARTICLE));
      writeFileSync(join(worktree(), "campaign-assets", "draft-1", "cover.png"), PNG);
      // manifest.yaml がシンボリックリンク
      writeAt(work.dir, "linked.yaml", manifest("linked"));
      mkdirSync(proposalDir("PRP-2026-0001"), { recursive: true });
      symlinkSync(join(work.dir, "linked.yaml"), join(proposalDir("PRP-2026-0001"), "manifest.yaml"));
      writeFileSync(join(proposalDir("PRP-2026-0001"), "cover.png"), PNG);
      // YAML でない・配列・形の違う ID
      writeAt(proposalDir("PRP-2026-0002"), "manifest.yaml", "cover: [\n");
      writeAt(proposalDir("PRP-2026-0003"), "manifest.yaml", "- a\n- b\n");
      campaignSet({ id: "PRP-2026-0004", documentId: "bad-id!" });
      mocks.listDraftArticlesWithoutCover.mockResolvedValue([draft(ARTICLE), draft("linked")]);
      const result = await articleCover(input().built);
      expect(generatedTitles()).toHaveLength(2);
      expect(result.summary).not.toContain("キャンペーンの一式");
    });

    it("入力: manifest.yaml が 64 KB を超えるなら数えない", async () => {
      campaignSet();
      writeFileSync(join(proposalDir(), "manifest.yaml"), `${manifest(ARTICLE)}# ${"x".repeat(64 * 1024)}\n`);
      mocks.listDraftArticlesWithoutCover.mockResolvedValue([draft(ARTICLE)]);
      await articleCover(input().built);
      expect(generatedTitles()).toHaveLength(1);
    });

    it("サーバ: Strapi の下書きの一覧を読めなければ、作業場を見ずに failure", async () => {
      campaignSet();
      mocks.listDraftArticlesWithoutCover.mockRejectedValue(new IntegrationError("unreachable", "Strapi: 一覧（HTTP 503）"));
      const result = await articleCover(input().built);
      expect(result).toMatchObject({ outcome: "failure", failureClass: "unreachable" });
      expect(mocks.generateCoverImage).not.toHaveBeenCalled();
    });
  });
});
