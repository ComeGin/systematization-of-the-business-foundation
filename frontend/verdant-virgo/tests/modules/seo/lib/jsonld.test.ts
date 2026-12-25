import { describe, expect, it } from "vitest";
import {
  blogPostingJsonLd,
  videoObject,
  type VideoObjectInput,
} from "@/modules/seo/lib/jsonld";

// 記事の JSON-LD のうち、2026-12-25 に足した動画（BlogPosting の video に VideoObject。ADR-37）の単体テスト。
// 値は画面の figcaption と同じもの（画面に無いことは書かない）。

const SITE = "https://comegin.com/";
const video = (extra: Partial<VideoObjectInput> = {}): VideoObjectInput => ({
  name: "年度の点検の流れ",
  description: "1 分でわかる",
  thumbnailUrl: "https://comegin.com/_astro/poster.hash.webp",
  uploadDate: "2026-12-25T00:00:00.000Z",
  duration: "PT1M15S",
  contentUrl: "https://comegin.com/files/0123456789abcdef/v.mp4",
  ...extra,
});
const posting = (videos?: VideoObjectInput[]) =>
  blogPostingJsonLd(SITE, {
    url: "https://comegin.com/blog/welfare-plan/",
    headline: "記事",
    description: "説明",
    datePublished: "2026-12-25T00:00:00.000Z",
    dateModified: "2026-12-25T01:00:00.000Z",
    ...(videos ? { videos } : {}),
  })["@graph"][0] as Record<string, unknown>;

describe("videoObject", () => {
  describe("正常系", () => {
    it("入力: 全項目があれば VideoObject に名前・説明・サムネイル（配列）・公開日・長さ・mp4 の URL・言語を書く", () => {
      expect(videoObject(video())).toEqual({
        "@type": "VideoObject",
        name: "年度の点検の流れ",
        description: "1 分でわかる",
        thumbnailUrl: ["https://comegin.com/_astro/poster.hash.webp"],
        uploadDate: "2026-12-25T00:00:00.000Z",
        duration: "PT1M15S",
        contentUrl: "https://comegin.com/files/0123456789abcdef/v.mp4",
        inLanguage: "ja",
      });
    });
  });

  describe("異常系", () => {
    it("空入力: 説明・長さが null・空なら、その項目を書かない（画面に無い値を書かない）", () => {
      const node = videoObject(video({ description: null, duration: "" }));
      expect(node).not.toHaveProperty("description");
      expect(node).not.toHaveProperty("duration");
      expect(node).toMatchObject({
        name: "年度の点検の流れ",
        thumbnailUrl: [expect.any(String)],
      });
    });
  });
});

describe("blogPostingJsonLd（video）", () => {
  describe("正常系", () => {
    it("入力: 動画が 1 本なら video は 1 つのノード", () => {
      expect(posting([video()]).video).toMatchObject({
        "@type": "VideoObject",
        name: "年度の点検の流れ",
      });
    });

    it("入力: 動画が複数なら video は出てくる順の配列", () => {
      const node = posting([video(), video({ name: "二本目" })]);
      expect(Array.isArray(node.video)).toBe(true);
      expect((node.video as { name: string }[]).map((v) => v.name)).toEqual([
        "年度の点検の流れ",
        "二本目",
      ]);
    });
  });

  describe("異常系", () => {
    it("空入力: videos が無い・空の配列なら video を書かない", () => {
      expect(posting()).not.toHaveProperty("video");
      expect(posting([])).not.toHaveProperty("video");
    });
  });
});
