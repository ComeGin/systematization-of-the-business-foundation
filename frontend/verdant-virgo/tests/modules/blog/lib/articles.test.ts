import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAllArticles } from "@/modules/blog/lib/articles";
import { StrapiBuildError } from "@/modules/blog/lib/strapi";
import type { Article } from "@/modules/blog/lib/types";

// 公開記事の取得と整形のうち、2026-12-25 に足した動画（shared.video）の整形と、shared.media に置いた動画の拒否の単体テスト。
// Strapi の Content API は外部なので fetch を差し替える（vitest では import.meta.env.DEV が真なので、getAllArticles は毎回取り直す）。

type Row = Record<string, unknown>;

const mp4 = (extra: Row = {}): Row => ({
  url: "/uploads/plan_video_abc.mp4",
  name: "plan-video.mp4",
  mime: "video/mp4",
  size: 40_000,
  ...extra,
});
const image = (extra: Row = {}): Row => ({
  url: "/uploads/poster_abc.jpg",
  name: "poster.jpg",
  mime: "image/jpeg",
  size: 200,
  width: 1920,
  height: 1080,
  alternativeText: null,
  ...extra,
});
const videoRow = (extra: Row = {}): Row => ({
  __component: "shared.video",
  id: 9,
  file: mp4(),
  poster: image(),
  title: "  年度の点検の流れ  ",
  description: "  1 分でわかる  ",
  transcript: "  書き起こし  ",
  duration_seconds: 75,
  ...extra,
});
const articleRow = (blocks: Row[]): Row => ({
  documentId: "doc-1",
  slug: "welfare-plan",
  title: "記事",
  description: "",
  publishedAt: "2026-12-25T00:00:00.000Z",
  updatedAt: "2026-12-25T01:00:00.000Z",
  cover: null,
  category: null,
  author: null,
  blocks,
});

let fetchMock: ReturnType<typeof vi.fn>;
const respondWith = (blocks: Row[]) => {
  fetchMock.mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          data: [articleRow(blocks)],
          meta: { pagination: { page: 1, pageCount: 1 } },
        }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      ),
  );
};

beforeEach(() => {
  vi.stubEnv("STRAPI_URL", "http://127.0.0.1:1337");
  vi.stubEnv("STRAPI_API_TOKEN", "test-token");
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const videoOf = (article: Article) => {
  const block = article.blocks[0];
  if (block.__component !== "shared.video") throw new Error("video ではない");
  return block;
};

describe("getAllArticles（shared.video の整形）", () => {
  describe("正常系", () => {
    it("入力: 問い合わせに shared.video の file と poster の populate を含める", async () => {
      respondWith([videoRow()]);
      await getAllArticles();
      const url = decodeURIComponent(String(fetchMock.mock.calls[0][0]));
      expect(url).toContain(
        "populate[blocks][on][shared.video][populate][file]=true",
      );
      expect(url).toContain(
        "populate[blocks][on][shared.video][populate][poster]=true",
      );
    });

    it("入力: mp4 は dist/files/ の配布ファイル（video）にし、Strapi の file は null にする。文字は前後の空白を落とす", async () => {
      respondWith([videoRow()]);
      const [article] = await getAllArticles();
      const block = videoOf(article);
      expect(block.file).toBeNull();
      expect(block.video).toMatchObject({
        mime: "video/mp4",
        name: "plan-video.mp4",
        sizeKb: 40_000,
      });
      expect(block.video!.href).toMatch(
        /^\/files\/[0-9a-f]{16}\/plan-video\.mp4$/,
      );
      expect(block.video!.sourceUrl).toBe(
        "http://127.0.0.1:1337/uploads/plan_video_abc.mp4",
      );
      expect(block).toMatchObject({
        title: "年度の点検の流れ",
        description: "1 分でわかる",
        transcript: "書き起こし",
        duration_seconds: 75,
      });
      expect(block.poster).toMatchObject({ mime: "image/jpeg" });
    });

    it("空入力: 説明・書き起こし・長さ・ポスターが空や無しなら null", async () => {
      respondWith([
        videoRow({
          description: " ",
          transcript: "",
          duration_seconds: "75",
          poster: null,
        }),
      ]);
      const block = videoOf((await getAllArticles())[0]);
      expect(block).toMatchObject({
        description: null,
        transcript: null,
        duration_seconds: null,
        poster: null,
      });
    });
  });

  describe("異常系", () => {
    it("空入力: 動画（file）が無ければ StrapiBuildError（mp4 を選ぶか消す案内）", async () => {
      respondWith([videoRow({ file: null })]);
      await expect(getAllArticles()).rejects.toThrow(StrapiBuildError);
      await expect(getAllArticles()).rejects.toThrow(
        /記事「welfare-plan」の video に動画がありません/,
      );
    });

    it("入力: mp4 以外の動画（webm）は StrapiBuildError（mp4 に書き出し直す案内）", async () => {
      respondWith([
        videoRow({ file: mp4({ mime: "video/webm", name: "a.webm" }) }),
      ]);
      await expect(getAllArticles()).rejects.toThrow(
        /動画の形式（video\/webm）は公開サイトで配れません.*mp4/,
      );
    });

    it("空入力: 題名が空白だけなら StrapiBuildError", async () => {
      respondWith([videoRow({ title: "   " })]);
      await expect(getAllArticles()).rejects.toThrow(/題名（title）が空です/);
    });

    it("入力: ポスターが画像でなければ StrapiBuildError（mp4 の上限 50 MB も案内に出す）", async () => {
      respondWith([videoRow({ poster: mp4() })]);
      await expect(getAllArticles()).rejects.toThrow(
        /video のポスター のメディアが画像ではありません.*mp4（50 MB まで）/,
      );
    });

    it("入力: 50 MB を超える mp4 は StrapiBuildError", async () => {
      respondWith([videoRow({ file: mp4({ size: 60_000 }) })]);
      await expect(getAllArticles()).rejects.toThrow(
        /上限（50 MB）を超えています/,
      );
    });

    it("入力: shared.media に置いた動画は「video ブロックに置いて」と止める", async () => {
      respondWith([{ __component: "shared.media", id: 1, file: mp4() }]);
      await expect(getAllArticles()).rejects.toThrow(
        /動画は media ではなく video ブロック（shared.video）に置いてください/,
      );
    });

    it("入力: cover に動画を置いても StrapiBuildError（画像だけ）", async () => {
      fetchMock.mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              data: [{ ...articleRow([]), cover: mp4() }],
              meta: { pagination: { page: 1, pageCount: 1 } },
            }),
            { status: 200 },
          ),
      );
      await expect(getAllArticles()).rejects.toThrow(
        /cover のメディアが画像ではありません/,
      );
    });

    it("サーバ: Strapi が 400（shared.video の無い古い Strapi の populate の誤り）を返すと StrapiBuildError", async () => {
      fetchMock.mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              error: {
                name: "ValidationError",
                message: "Invalid key shared.video",
              },
            }),
            { status: 400 },
          ),
      );
      await expect(getAllArticles()).rejects.toThrow(
        /Strapi が 400 を返しました.*ValidationError: Invalid key shared.video/,
      );
    });
  });
});
