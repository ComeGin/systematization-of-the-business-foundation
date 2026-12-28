import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Article, ArticleBlock, DistributionFile } from "@/modules/blog/lib/types";

// 配布ファイル（shared.media の zip・PDF）のある記事を選ぶ部分（/tools/ の一覧と、フッターの「無料の道具」）の単体テスト。
// Strapi の取得（strapiGet）は外部なのでモックする。
const mocks = vi.hoisted(() => ({ strapiGet: vi.fn() }));
vi.mock("@/modules/blog/lib/strapi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/blog/lib/strapi")>()),
  strapiGet: mocks.strapiGet,
}));

const { toolArticles, toolFiles } = await import("@/modules/blog/lib/tools");

const file = (
  name: string,
  mime: DistributionFile["mime"] = "application/zip",
): DistributionFile => ({
  href: `/files/0123456789abcdef/${name}`,
  hash: "0123456789abcdef",
  name,
  mime,
  sizeKb: 2,
  sourceUrl: `http://127.0.0.1:1337/uploads/${name}`,
});

const media = (download?: DistributionFile): ArticleBlock => ({
  __component: "shared.media",
  id: 1,
  file: null,
  download,
});

const image: ArticleBlock = {
  __component: "shared.media",
  id: 2,
  file: {
    url: "/uploads/a.png",
    mime: "image/png",
    alternativeText: null,
    width: 1,
    height: 1,
  },
};

const video: ArticleBlock = {
  __component: "shared.video",
  id: 3,
  file: null,
  poster: null,
  title: "動画",
  description: null,
  transcript: null,
  duration_seconds: 1,
  video: file("a.mp4", "video/mp4"),
};

const article = (slug: string, blocks: ArticleBlock[]): Article => ({
  documentId: slug,
  title: slug,
  description: "",
  slug,
  publishedAt: "2026-12-28T00:00:00.000Z",
  lastPublishedAt: "2026-12-28T00:00:00.000Z",
  updatedAt: "2026-12-28T00:00:00.000Z",
  cover: null,
  category: null,
  author: null,
  blocks,
});

/** Strapi の応答（公開記事の一覧。1 ページ） */
const response = (blocks: unknown[]) => ({
  data: [
    {
      documentId: "doc",
      title: "題名",
      slug: "with-zip",
      publishedAt: "2026-12-28T00:00:00.000Z",
      blocks,
    },
  ],
  meta: { pagination: { page: 1, pageCount: 1 } },
});

const zipBlock = {
  __component: "shared.media",
  id: 1,
  file: {
    url: "/uploads/plan.zip",
    name: "plan.zip",
    mime: "application/zip",
    size: 2,
  },
};

/** 取得のキャッシュはモジュールに持つので、テストごとに読み直す */
async function freshTools() {
  vi.resetModules();
  return import("@/modules/blog/lib/tools");
}

beforeEach(() => {
  mocks.strapiGet.mockReset();
  vi.stubEnv("STRAPI_URL", "http://127.0.0.1:1337");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("toolArticles", () => {
  describe("正常系", () => {
    it("入力: zip か PDF のある記事だけを順のまま返す", () => {
      const list = [
        article("zip", [media(file("a.zip"))]),
        article("text", [{ __component: "shared.rich-text", id: 9, body: "a" }]),
        article("pdf", [image, media(file("b.pdf", "application/pdf"))]),
      ];
      expect(toolArticles(list).map((a) => a.slug)).toEqual(["zip", "pdf"]);
    });
  });

  describe("異常系", () => {
    it("入力: 画像の shared.media・動画だけの記事は入れない", () => {
      expect(
        toolArticles([
          article("image", [image, media()]),
          article("video", [video]),
        ]),
      ).toEqual([]);
    });

    it("空入力: 空なら空", () => {
      expect(toolArticles([])).toEqual([]);
    });
  });
});

describe("toolFiles", () => {
  describe("正常系", () => {
    it("入力: zip・PDF を本文の順で返し、同じファイルは 1 つにする", () => {
      const zip = file("a.zip");
      const pdf = file("b.pdf", "application/pdf");
      expect(
        toolFiles(article("a", [media(zip), image, video, media(pdf), media(zip)])),
      ).toEqual([zip, pdf]);
    });
  });

  describe("異常系", () => {
    it("空入力: ブロックが無ければ空", () => {
      expect(toolFiles(article("a", []))).toEqual([]);
    });
  });
});

describe("getToolArticles・hasToolArticles", () => {
  describe("正常系", () => {
    it("入力: ビルドでは何度呼んでも Strapi の取得は 1 回（全ページのフッターが呼ぶ）", async () => {
      vi.stubEnv("DEV", false);
      mocks.strapiGet.mockResolvedValue(response([zipBlock]));
      const { getToolArticles, hasToolArticles } = await freshTools();
      expect((await getToolArticles()).map((a) => a.slug)).toEqual(["with-zip"]);
      expect(await hasToolArticles()).toBe(true);
      expect(await hasToolArticles()).toBe(true);
      expect(mocks.strapiGet).toHaveBeenCalledTimes(1);
    });

    it("入力: 配布ファイルのある記事が無ければ false", async () => {
      vi.stubEnv("DEV", false);
      mocks.strapiGet.mockResolvedValue(response([]));
      const { hasToolArticles } = await freshTools();
      expect(await hasToolArticles()).toBe(false);
    });
  });

  describe("異常系", () => {
    it("サーバ: ビルドでは Strapi を読めなければ失敗を伝える（黙って一覧を消さない）", async () => {
      vi.stubEnv("DEV", false);
      mocks.strapiGet.mockRejectedValue(new Error("届かない"));
      const { hasToolArticles } = await freshTools();
      await expect(hasToolArticles()).rejects.toThrow("届かない");
    });

    it("サーバ: dev サーバーでは Strapi を読めなくても、警告を出して false にする（ブログ以外のページは表示する）", async () => {
      vi.stubEnv("DEV", true);
      mocks.strapiGet.mockRejectedValue(new Error("届かない"));
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const { hasToolArticles } = await freshTools();
      expect(await hasToolArticles()).toBe(false);
      expect(warn).toHaveBeenCalledTimes(1);
    });
  });
});
