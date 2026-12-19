import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PHOTOS, type PhotoAsset } from "@/modules/media/lib/photos";

// 写真の一覧（photos.ts）と場面の表（prompts/scenes.json）がそろっていること（2026-12-18 の Task 10B。
// 設計書 docs/superpowers/specs/2026-12-18-site-photos-design.md の 6 節・7 節）

const scenes = JSON.parse(
  readFileSync(
    new URL("../../../src/modules/media/prompts/scenes.json", import.meta.url),
    "utf8",
  ),
) as Record<string, { tone: string; side: string; page: string }>;
const photos: Record<string, PhotoAsset> = PHOTOS;
const generated = Object.entries(photos).filter(([, photo]) => photo.scene);

describe("PHOTOS と scenes.json", () => {
  describe("正常系", () => {
    it("scenes.json のトップ（page が /）の 7 キーが、すべて PHOTOS にある", () => {
      const top = Object.entries(scenes)
        .filter(([, scene]) => scene.page === "/")
        .map(([key]) => key);
      expect(top.sort()).toEqual([
        "topConsult",
        "topPhilosophy",
        "topProblems",
        "topPromises",
        "topReasons",
        "topScheme",
        "topServices",
      ]);
      for (const key of top) expect(photos[key], key).toBeDefined();
    });

    it("生成した写真の scene は scenes.json のキーと同じ（指示のファイル prompts/<scene>.md の名前）", () => {
      expect(generated.length).toBeGreaterThan(0);
      for (const [key, photo] of generated)
        expect(scenes[photo.scene!], key).toBeDefined();
    });

    it("生成した写真（scene を持つもの）の alt が空でない", () => {
      for (const [key, photo] of generated)
        expect(photo.alt.trim(), key).not.toBe("");
    });

    it("生成した写真の alt に、施設・事業所・会社の固有の名前らしい語（「〇〇園」「株式会社」など）を含まない", () => {
      const proper = /[^\s、。]+園|株式会社|有限会社|合同会社|事業所「|施設「/;
      for (const [key, photo] of generated)
        expect(photo.alt, key).not.toMatch(proper);
    });
  });
  // 2026-12-19（修正 1。レビューの Minor 9）: このファイルは関数ではなくデータ（PHOTOS と scenes.json）の形を確かめる。
  // 前の「空入力」「入力」の 2 件は中身が正常系の性質の確認だったので、alt の検査を正常系へ移し、scene の無い写真がある、という形だけの検査は消した。
});
