import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Article,
  DistributionFile,
  StrapiMedia,
} from "@/modules/blog/lib/types";

// 記事本文の下ごしらえのうち、2026-12-25 に足した動画（shared.video）と配布ファイルの集め方の単体テスト。
// 画像の取り込み（astro:assets の getImage）は Astro のビルドの外部なのでモックし、渡した値と返した値の使い方だけを確かめる。
const mocks = vi.hoisted(() => ({ getImage: vi.fn() }));
vi.mock("astro:assets", () => ({ getImage: mocks.getImage }));

const { collectDownloads, collectVideos, prepareArticleBody } =
  await import("@/modules/blog/lib/body");

const mp4 = (n = 1): DistributionFile => ({
  href: `/files/${String(n).padStart(16, "0")}/v${n}.mp4`,
  hash: String(n).padStart(16, "0"),
  name: `v${n}.mp4`,
  mime: "video/mp4",
  sizeKb: 40_000,
  sourceUrl: `http://127.0.0.1:1337/uploads/v${n}.mp4`,
});
const zip: DistributionFile = {
  href: "/files/aaaaaaaaaaaaaaaa/plan.zip",
  hash: "aaaaaaaaaaaaaaaa",
  name: "plan.zip",
  mime: "application/zip",
  sizeKb: 2300,
  sourceUrl: "http://127.0.0.1:1337/uploads/plan.zip",
};
const poster = (extra: Partial<StrapiMedia> = {}): StrapiMedia =>
  ({
    url: "/uploads/poster.jpg",
    mime: "image/jpeg",
    width: 1920,
    height: 1080,
    alternativeText: null,
    ...extra,
  }) as StrapiMedia;

type VideoBlock = Extract<
  Article["blocks"][number],
  { __component: "shared.video" }
>;
const videoBlock = (extra: Partial<VideoBlock> = {}): VideoBlock => ({
  __component: "shared.video",
  id: 1,
  file: null,
  poster: null,
  title: "年度の点検の流れ",
  description: null,
  transcript: null,
  duration_seconds: 75,
  video: mp4(),
  ...extra,
});

const article = (blocks: Article["blocks"]): Article => ({
  documentId: "doc",
  title: "t",
  description: "",
  slug: "welfare-plan",
  publishedAt: "2026-12-25T00:00:00.000Z",
  lastPublishedAt: "2026-12-25T00:00:00.000Z",
  updatedAt: "2026-12-25T00:00:00.000Z",
  cover: null,
  category: null,
  author: null,
  blocks,
});

beforeEach(() => {
  vi.stubEnv("STRAPI_URL", "http://127.0.0.1:1337");
  mocks.getImage.mockReset();
  mocks.getImage.mockImplementation(
    async (options: { width?: number; height?: number }) => ({
      src: "/_astro/poster.hash.webp",
      srcSet: { attribute: "" },
      attributes: options.width
        ? { width: options.width, height: options.height }
        : {},
    }),
  );
});

describe("prepareArticleBody（shared.video）", () => {
  describe("正常系", () => {
    it("入力: 動画のブロックは kind: video になり、h2 の前ならリード文に、後なら rest に入る", async () => {
      const body = await prepareArticleBody(
        article([
          videoBlock({ id: 1 }),
          { __component: "shared.rich-text", id: 2, body: "## 見出し\n\n本文" },
          videoBlock({ id: 3, title: "二本目", video: mp4(2) }),
        ]),
      );
      expect(body.lead.map((b) => b.kind)).toEqual(["video"]);
      expect(body.rest.map((b) => b.kind)).toEqual(["html", "video"]);
      const videos = collectVideos(body);
      expect(videos.map((v) => [v.key, v.title, v.file.href])).toEqual([
        ["article-video-1", "年度の点検の流れ", mp4(1).href],
        ["article-video-2", "二本目", mp4(2).href],
      ]);
    });

    it("入力: ポスターは寸法があれば原寸・WebP で取り込み、Strapi の絶対 URL を getImage に渡す（ページには _astro のパスだけ）", async () => {
      const body = await prepareArticleBody(
        article([videoBlock({ poster: poster() })]),
      );
      expect(mocks.getImage).toHaveBeenCalledWith({
        src: "http://127.0.0.1:1337/uploads/poster.jpg",
        width: 1920,
        height: 1080,
        format: "webp",
      });
      expect(collectVideos(body)[0].poster).toEqual({
        src: "/_astro/poster.hash.webp",
        width: 1920,
        height: 1080,
      });
    });

    it("入力: ポスターに寸法が無ければ inferSize で取り込み、応答の寸法も無ければ 1920x1080 とみなす", async () => {
      const body = await prepareArticleBody(
        article([
          videoBlock({
            poster: poster({
              width: null,
              height: null,
            } as Partial<StrapiMedia>),
          }),
        ]),
      );
      expect(mocks.getImage).toHaveBeenCalledWith({
        src: "http://127.0.0.1:1337/uploads/poster.jpg",
        inferSize: true,
        format: "webp",
      });
      expect(collectVideos(body)[0].poster).toEqual({
        src: "/_astro/poster.hash.webp",
        width: 1920,
        height: 1080,
      });
    });

    it("入力: 書き起こしは Markdown を HTML にし、見出しは太字の段落にする（目次に入れない）", async () => {
      const body = await prepareArticleBody(
        article([
          videoBlock({
            transcript:
              "# 場面 1\n\n**点検**の手順を説明します。\n\n- 手順 1\n- 手順 2",
          }),
        ]),
      );
      const html = collectVideos(body)[0].transcriptHtml!;
      expect(html).toContain("<p><strong>場面 1</strong></p>");
      expect(html).toContain("<strong>点検</strong>");
      expect(html).toContain("<li>手順 1</li>");
      expect(html).not.toMatch(/<h[1-6]/);
      expect(body.toc).toEqual([]);
    });

    it("入力: 書き起こしの許可したリンク（https）は新しいタブの告知つきで出す", async () => {
      const body = await prepareArticleBody(
        article([
          videoBlock({ transcript: "[厚労省](https://www.mhlw.go.jp/)" }),
        ]),
      );
      const html = collectVideos(body)[0].transcriptHtml!;
      expect(html).toContain(
        '<a href="https://www.mhlw.go.jp/" target="_blank" rel="noopener">厚労省',
      );
    });

    it("入力: 説明と長さはそのまま持つ", async () => {
      const body = await prepareArticleBody(
        article([
          videoBlock({ description: "1 分でわかる", duration_seconds: 90 }),
        ]),
      );
      expect(collectVideos(body)[0]).toMatchObject({
        description: "1 分でわかる",
        durationSeconds: 90,
      });
    });
  });

  describe("異常系", () => {
    it("空入力: 書き起こし・ポスターが無ければ null（getImage を呼ばない）", async () => {
      const body = await prepareArticleBody(article([videoBlock()]));
      expect(collectVideos(body)[0]).toMatchObject({
        transcriptHtml: null,
        poster: null,
      });
      expect(mocks.getImage).not.toHaveBeenCalled();
    });

    it("入力: 整形されていない（video が無い）・題名が空の動画は本文に出さず、連番も進めない", async () => {
      const body = await prepareArticleBody(
        article([
          videoBlock({ video: undefined }),
          videoBlock({ title: "" }),
          videoBlock({ title: "残る", video: mp4(3) }),
        ]),
      );
      expect(collectVideos(body).map((v) => [v.key, v.title])).toEqual([
        ["article-video-1", "残る"],
      ]);
    });

    it("入力: 書き起こしの生の HTML は文字にし、HTML のコメントは出さない", async () => {
      const body = await prepareArticleBody(
        article([
          videoBlock({
            transcript:
              "<script>alert(1)</script>\n\n<!-- 書き手のメモ -->\n\n本文",
          }),
        ]),
      );
      const html = collectVideos(body)[0].transcriptHtml!;
      expect(html).not.toContain("<script>");
      expect(html).toContain("&lt;script&gt;");
      expect(html).not.toContain("書き手のメモ");
      expect(html).toContain("本文");
    });

    it("入力: 書き起こしの javascript: のリンクは文字だけにし、画像は取り込まず代替テキストだけを出す", async () => {
      const body = await prepareArticleBody(
        article([
          videoBlock({
            transcript:
              "[押す](javascript:alert(1)) と ![点検表の写真](https://example.com/a.png)",
          }),
        ]),
      );
      const html = collectVideos(body)[0].transcriptHtml!;
      expect(html).not.toContain("javascript:");
      expect(html).not.toContain("<a ");
      expect(html).not.toContain("<img");
      expect(html).toContain("押す");
      expect(html).toContain("点検表の写真");
      expect(mocks.getImage).not.toHaveBeenCalled();
    });

    it("サーバ: ポスターの取り込みに失敗したら例外をそのまま返す（ビルドを止める）", async () => {
      mocks.getImage.mockRejectedValue(new Error("画像を取得できない"));
      await expect(
        prepareArticleBody(article([videoBlock({ poster: poster() })])),
      ).rejects.toThrow("画像を取得できない");
    });
  });
});

describe("collectVideos・collectDownloads", () => {
  describe("正常系", () => {
    it("入力: 配布ファイル（shared.media の download）を出てくる順に集め、動画は入れない", async () => {
      const body = await prepareArticleBody(
        article([
          { __component: "shared.media", id: 1, file: null, download: zip },
          videoBlock({ id: 2 }),
          { __component: "shared.rich-text", id: 3, body: "## 見出し" },
          {
            __component: "shared.media",
            id: 4,
            file: null,
            download: {
              ...zip,
              href: "/files/b/b.pdf",
              mime: "application/pdf",
            },
          },
        ]),
      );
      expect(collectDownloads(body).map((f) => f.href)).toEqual([
        zip.href,
        "/files/b/b.pdf",
      ]);
      expect(collectVideos(body)).toHaveLength(1);
    });
  });

  describe("異常系", () => {
    it("空入力: 本文が空なら、どちらも空", () => {
      const empty = { lead: [], rest: [], toc: [] };
      expect(collectVideos(empty)).toEqual([]);
      expect(collectDownloads(empty)).toEqual([]);
    });
  });
});
