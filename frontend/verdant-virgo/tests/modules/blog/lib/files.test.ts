import { beforeEach, describe, expect, it, vi } from "vitest";

// 公開サイトから配るファイル（zip・PDF・動画の mp4。2026-12-25 に mp4 を足した。ADR-37）の単体テスト。
// Strapi からの取得（strapiDownload）は外部なのでモックし、上限と説明の文だけを確かめる。
const mocks = vi.hoisted(() => ({ strapiDownload: vi.fn() }));
vi.mock("@/modules/blog/lib/strapi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/blog/lib/strapi")>()),
  strapiDownload: mocks.strapiDownload,
}));

const files = await import("@/modules/blog/lib/files");
const {
  ARTICLE_FILE_ANCHOR_ID,
  MAX_DISTRIBUTION_BYTES,
  MAX_VIDEO_BYTES,
  collectDistributionFiles,
  downloadDistributionFile,
  fileDetail,
  formatDuration,
  formatFileSize,
  isDistributionMime,
  isoDuration,
  maxBytesOf,
  strapiSizeToBytes,
  toDistributionFile,
} = files;
const { StrapiBuildError } = await import("@/modules/blog/lib/strapi");
import type {
  Article,
  DistributionFile,
  StrapiMedia,
} from "@/modules/blog/lib/types";

const abs = (url: string) =>
  url.startsWith("http") ? url : `http://127.0.0.1:1337${url}`;

const media = (extra: Partial<StrapiMedia> = {}): StrapiMedia =>
  ({
    url: "/uploads/plan_abc123.zip",
    name: "plan.zip",
    mime: "application/zip",
    size: 2300,
    alternativeText: null,
    width: null,
    height: null,
    ...extra,
  }) as StrapiMedia;

const file = (extra: Partial<DistributionFile> = {}): DistributionFile => ({
  href: "/files/0123456789abcdef/plan.zip",
  hash: "0123456789abcdef",
  name: "plan.zip",
  mime: "application/zip",
  sizeKb: 2300,
  sourceUrl: "http://127.0.0.1:1337/uploads/plan_abc123.zip",
  ...extra,
});

const article = (blocks: Article["blocks"]): Article => ({
  documentId: "doc",
  title: "t",
  description: "",
  slug: "s",
  publishedAt: "2026-12-25T00:00:00.000Z",
  lastPublishedAt: "2026-12-25T00:00:00.000Z",
  updatedAt: "2026-12-25T00:00:00.000Z",
  cover: null,
  category: null,
  author: null,
  blocks,
});

beforeEach(() => {
  mocks.strapiDownload.mockReset();
});

describe("isDistributionMime・maxBytesOf・strapiSizeToBytes", () => {
  describe("正常系", () => {
    it("入力: zip・PDF は配布ファイルの形式で、mp4 は shared.media の配布ファイルにはならない", () => {
      expect(isDistributionMime("application/zip")).toBe(true);
      expect(isDistributionMime("application/pdf")).toBe(true);
      expect(isDistributionMime("video/mp4")).toBe(false);
    });

    it("入力: 上限は zip・PDF が 20 MB、mp4 が 50 MB", () => {
      expect(maxBytesOf("application/zip")).toBe(20 * 1024 * 1024);
      expect(maxBytesOf("application/pdf")).toBe(MAX_DISTRIBUTION_BYTES);
      expect(maxBytesOf("video/mp4")).toBe(50 * 1024 * 1024);
      expect(MAX_VIDEO_BYTES).toBe(50 * 1024 * 1024);
    });

    it("入力: Strapi の size（KB＝バイト÷1000）は 1000 を掛けてバイトにする（1024 ではない）", () => {
      expect(strapiSizeToBytes(2300)).toBe(2_300_000);
      expect(strapiSizeToBytes(0.42)).toBe(420);
    });
  });

  describe("異常系", () => {
    it("空入力: mime が null・undefined・空なら配布ファイルの形式ではない", () => {
      expect(isDistributionMime(null)).toBe(false);
      expect(isDistributionMime(undefined)).toBe(false);
      expect(isDistributionMime("")).toBe(false);
    });

    it("入力: webm などほかの動画は配布ファイルの形式ではない", () => {
      expect(isDistributionMime("video/webm")).toBe(false);
    });
  });
});

describe("toDistributionFile", () => {
  describe("正常系", () => {
    it("入力: zip は /files/<16 桁の hash>/<名前> にし、Strapi の絶対 URL は sourceUrl にだけ持つ", () => {
      const result = toDistributionFile(
        media(),
        "application/zip",
        "記事「s」の media",
        abs,
      );
      expect(result.href).toMatch(/^\/files\/[0-9a-f]{16}\/plan\.zip$/);
      expect(result).toMatchObject({
        name: "plan.zip",
        mime: "application/zip",
        sizeKb: 2300,
      });
      expect(result.sourceUrl).toBe(
        "http://127.0.0.1:1337/uploads/plan_abc123.zip",
      );
      expect(result.href).not.toContain("127.0.0.1");
    });

    it("入力: mp4 は拡張子 .mp4 を付け、50 MB ちょうど（Strapi の size で 52428.8 KB 未満）なら通る", () => {
      const result = toDistributionFile(
        media({
          url: "/uploads/video_x.mp4",
          name: "解説 動画",
          mime: "video/mp4",
          size: 52_428,
        }),
        "video/mp4",
        "記事「s」の video",
        abs,
      );
      // 日本語だけの名前は記号に置き換わって空になるので download にし、.mp4 を足す
      expect(result.name).toBe("download.mp4");
      expect(result.mime).toBe("video/mp4");
    });

    it("入力: hash は URL のパスから決まる（同じパスは同じ hash、違うパスは違う hash）", () => {
      const a = toDistributionFile(media(), "application/zip", "w", abs);
      const b = toDistributionFile(
        media({ url: "http://127.0.0.1:1337/uploads/plan_abc123.zip" }),
        "application/zip",
        "w",
        abs,
      );
      const c = toDistributionFile(
        media({ url: "/uploads/plan_other.zip" }),
        "application/zip",
        "w",
        abs,
      );
      expect(a.hash).toBe(b.hash);
      expect(a.hash).not.toBe(c.hash);
    });

    it("入力: 名前の記号・日本語は - にし、先頭の - . と連続する . を除き、拡張子が合わなければ足す", () => {
      const result = toDistributionFile(
        media({ name: "../年度..計画 v2.ZIP" }),
        "application/zip",
        "w",
        abs,
      );
      expect(result.name).toMatch(/^[A-Za-z0-9._-]+$/);
      expect(result.name.startsWith(".")).toBe(false);
      expect(result.name).not.toContain("..");
      // 拡張子は大文字小文字を問わず合っていれば足さない（../年度..計画 → 記号に置き換えて先頭を落とすと v2.ZIP）
      expect(result.name).toBe("v2.ZIP");
      const pdf = toDistributionFile(media({ name: "report", mime: "application/pdf" }), "application/pdf", "w", abs);
      expect(pdf.name).toBe("report.pdf");
    });

    it("空入力: 名前が空なら URL の最後の部分を使い、size が無ければ sizeKb は null（上限の検査もしない）", () => {
      const result = toDistributionFile(
        media({ name: " ", size: undefined as unknown as number }),
        "application/zip",
        "w",
        abs,
      );
      expect(result.name).toBe("plan_abc123.zip");
      expect(result.sizeKb).toBeNull();
    });
  });

  describe("異常系", () => {
    it("入力: zip が 20 MB を超えると StrapiBuildError（ファイルを小さくする案内）", () => {
      const over = (20 * 1024 * 1024) / 1000 + 1; // KB
      expect(() =>
        toDistributionFile(
          media({ size: over }),
          "application/zip",
          "記事「s」の media",
          abs,
        ),
      ).toThrow(StrapiBuildError);
      expect(() =>
        toDistributionFile(
          media({ size: over }),
          "application/zip",
          "記事「s」の media",
          abs,
        ),
      ).toThrow(
        /記事「s」の media のファイルが上限（20 MB）を超えています.*ファイルを小さくして/,
      );
    });

    it("入力: mp4 が 50 MB を超えると StrapiBuildError（書き出し直す案内）。20 MB を超えるだけの mp4 は通る", () => {
      const over = (50 * 1024 * 1024) / 1000 + 1;
      const video = media({
        url: "/uploads/v.mp4",
        name: "v.mp4",
        mime: "video/mp4",
        size: over,
      });
      expect(() =>
        toDistributionFile(video, "video/mp4", "記事「s」の video", abs),
      ).toThrow(/上限（50 MB）.*動画を書き出し直して/);
      expect(() =>
        toDistributionFile({ ...video, size: 30_000 }, "video/mp4", "w", abs),
      ).not.toThrow();
    });

    it("入力: 20 MB の zip は KB を 1000 倍で比べる（1024 倍で比べると通ってしまう 20,500 KB を止める）", () => {
      // 20,500 KB = 20,500,000 バイト < 20 MiB（20,971,520）なので通る。1024 倍（20,992,000）なら誤って止まる
      expect(() =>
        toDistributionFile(
          media({ size: 20_500 }),
          "application/zip",
          "w",
          abs,
        ),
      ).not.toThrow();
      // 21,000 KB = 21,000,000 バイト > 20 MiB なので止まる
      expect(() =>
        toDistributionFile(
          media({ size: 21_000 }),
          "application/zip",
          "w",
          abs,
        ),
      ).toThrow(StrapiBuildError);
    });
  });
});

describe("collectDistributionFiles", () => {
  describe("正常系", () => {
    it("入力: shared.media の配布ファイルと shared.video の mp4 を集め、href の重複は 1 つにする", () => {
      const zip = file();
      const mp4 = file({
        href: "/files/aaaa/v.mp4",
        name: "v.mp4",
        mime: "video/mp4",
      });
      const result = collectDistributionFiles([
        article([
          { __component: "shared.media", id: 1, file: null, download: zip },
          {
            __component: "shared.video",
            id: 2,
            file: null,
            poster: null,
            title: "動画",
            description: null,
            transcript: null,
            duration_seconds: 75,
            video: mp4,
          },
        ]),
        article([
          { __component: "shared.media", id: 3, file: null, download: zip },
        ]),
      ]);
      expect(result.map((f) => f.href)).toEqual([zip.href, mp4.href]);
    });
  });

  describe("異常系", () => {
    it("空入力: 記事が無い・ブロックが無いなら空", () => {
      expect(collectDistributionFiles([])).toEqual([]);
      expect(collectDistributionFiles([article([])])).toEqual([]);
    });

    it("入力: 整形前（video が無い）の shared.video と、画像だけの shared.media は集めない", () => {
      const result = collectDistributionFiles([
        article([
          {
            __component: "shared.video",
            id: 1,
            file: media({ mime: "video/mp4" }),
            poster: null,
            title: "t",
            description: null,
            transcript: null,
            duration_seconds: null,
          },
          {
            __component: "shared.media",
            id: 2,
            file: media({ mime: "image/png" }),
          },
        ]),
      ]);
      expect(result).toEqual([]);
    });
  });
});

describe("downloadDistributionFile", () => {
  describe("正常系", () => {
    it("入力: mp4 は 50 MB の上限と「動画」の名前で取得する", async () => {
      mocks.strapiDownload.mockResolvedValue(new Uint8Array([1]));
      await downloadDistributionFile(
        file({ mime: "video/mp4", name: "v.mp4" }),
      );
      expect(mocks.strapiDownload).toHaveBeenCalledWith(
        expect.any(String),
        50 * 1024 * 1024,
        "動画「v.mp4」",
      );
    });

    it("入力: zip は 20 MB の上限と「配布ファイル」の名前で取得する", async () => {
      mocks.strapiDownload.mockResolvedValue(new Uint8Array([1]));
      await downloadDistributionFile(file());
      expect(mocks.strapiDownload).toHaveBeenCalledWith(
        "http://127.0.0.1:1337/uploads/plan_abc123.zip",
        20 * 1024 * 1024,
        "配布ファイル「plan.zip」",
      );
    });
  });

  describe("異常系", () => {
    it("サーバ: 取得の失敗（StrapiBuildError）はそのまま返す", async () => {
      mocks.strapiDownload.mockRejectedValue(
        new StrapiBuildError("動画「v.mp4」 を取得できませんでした（500）。"),
      );
      await expect(
        downloadDistributionFile(file({ mime: "video/mp4", name: "v.mp4" })),
      ).rejects.toThrow(/500/);
    });
  });
});

describe("formatFileSize・fileDetail", () => {
  describe("正常系", () => {
    it("入力: 1 MiB 以上は MB（小数 1 桁）、未満は KB（1024 の単位）", () => {
      expect(formatFileSize(2300)).toBe("2.2 MB"); // 2,300,000 バイト ÷ 1,048,576
      expect(formatFileSize(480)).toBe("469 KB");
    });

    it("入力: 小さすぎても 1 KB と出す", () => {
      expect(formatFileSize(0.01)).toBe("1 KB");
    });

    it("入力: fileDetail は形式（ZIP・PDF・MP4）と大きさを ・ でつなぐ", () => {
      expect(fileDetail(file())).toBe("ZIP・2.2 MB");
      expect(fileDetail(file({ mime: "application/pdf", sizeKb: 480 }))).toBe(
        "PDF・469 KB",
      );
      expect(fileDetail(file({ mime: "video/mp4", sizeKb: 40_000 }))).toBe(
        "MP4・38.1 MB",
      );
    });

    it("入力: 8-6 が移る先の id は article-file", () => {
      expect(ARTICLE_FILE_ANCHOR_ID).toBe("article-file");
    });
  });

  describe("異常系", () => {
    it("空入力: size が無ければ formatFileSize は null、fileDetail は形式だけ", () => {
      expect(formatFileSize(null)).toBeNull();
      expect(fileDetail(file({ sizeKb: null }))).toBe("ZIP");
    });
  });
});

describe("formatDuration・isoDuration", () => {
  describe("正常系", () => {
    it.each([
      [75, "1分15秒", "PT1M15S"],
      [45, "45秒", "PT45S"],
      [120, "2分", "PT2M"],
      [3661, "61分1秒", "PT1H1M1S"],
      [3600, "60分", "PT1H"],
      [74.6, "1分15秒", "PT1M15S"],
    ])("入力: %s 秒は %s・%s", (seconds, text, iso) => {
      expect(formatDuration(seconds)).toBe(text);
      expect(isoDuration(seconds)).toBe(iso);
    });
  });

  describe("異常系", () => {
    it.each([null, undefined, 0, -5, Number.NaN, Number.POSITIVE_INFINITY])(
      "空入力: %s なら null（長さを書かない）",
      (value) => {
        expect(formatDuration(value as number | null | undefined)).toBeNull();
        expect(isoDuration(value as number | null | undefined)).toBeNull();
      },
    );
  });
});
