import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contrastRatio, relativeLuminance } from "@/modules/a11y/lib/contrast";
import {
  BRAND_PALETTE,
  isTone,
  TONE_ORDER,
  TONES,
  type Tone,
} from "@/modules/story/lib/tones";

// 明るさの段階（夜 → 朝。設計書 §7・§14。2026-12-17 の Task 6）。
// 色はブランドのランプ（ブランドガイドライン §5.2）だけから選ぶ。本文 4.5:1、フォーカスリング 3:1。
// 正本は tones.ts。tones.css の値は tokens.css の var() を hex にたどって TONES と突き合わせる。
const STYLES = new URL("../../../src/styles/", import.meta.url);
const STORY_STYLES = new URL("../../../src/modules/story/styles/", import.meta.url);
const read = (base: URL, name: string) =>
  fs.readFileSync(fileURLToPath(new URL(name, base)), "utf8");

/** コメントを除いた CSS の宣言（--name: value;）を順に読む */
function declarations(css: string): [string, string][] {
  const body = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [
    m[1],
    m[2].trim(),
  ]);
}

const tokenVars = new Map(declarations(read(STYLES, "tokens.css")));

/** var(--x) をたどって hex（大文字）にする。定義が無い・hex にならないときは例外 */
function resolve(value: string): string {
  const ref = /^var\((--[\w-]+)\)$/.exec(value);
  if (ref) {
    const next = tokenVars.get(ref[1]);
    if (next === undefined) throw new Error(`未定義のトークン: ${ref[1]}`);
    return resolve(next);
  }
  if (!/^#[0-9a-f]{6}$/i.test(value))
    throw new Error(`hex になりません: ${value}`);
  return value.toUpperCase();
}

/** tones.css の [data-tone="x"] の規則から、段階ごとの変数を読む */
function toneVars(css: string): Record<string, Record<string, string>> {
  const body = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Record<string, Record<string, string>> = {};
  for (const m of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const names = [...m[1].matchAll(/\[data-tone="(\w+)"\]/g)].map((x) => x[1]);
    for (const name of names) {
      out[name] = { ...out[name] };
      for (const [key, value] of declarations(m[2])) out[name][key] = value;
    }
  }
  return out;
}

describe("TONES（夜 → 朝の 5 段階）", () => {
  describe("正常系", () => {
    it("段階は夜 → 朝の順で 5 つ", () => {
      expect([...TONE_ORDER]).toEqual(["night", "deep", "dawn", "morning", "day"]);
      expect(Object.keys(TONES).sort()).toEqual([...TONE_ORDER].sort());
    });

    for (const tone of TONE_ORDER) {
      it(`${tone}: 本文・補助の文字・リンクは 4.5:1、フォーカスリングは 3:1 以上、すべてブランドのパレットの色`, () => {
        const c = TONES[tone];
        expect(contrastRatio(c.text, c.surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(c.muted, c.surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(c.link, c.surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(c.focus, c.surface)).toBeGreaterThanOrEqual(3);
        for (const v of Object.values(c))
          expect(BRAND_PALETTE.has(v.toUpperCase())).toBe(true);
      });
    }

    it("面の明るさ（相対輝度）は夜 → 朝の順に増える", () => {
      const luminances = TONE_ORDER.map((t) => relativeLuminance(TONES[t].surface));
      for (let i = 1; i < luminances.length; i += 1)
        expect(luminances[i]).toBeGreaterThan(luminances[i - 1]);
    });

    it("tones.css の各段階の 6 つの変数が TONES と一致する", () => {
      const css = toneVars(read(STORY_STYLES, "tones.css"));
      expect(Object.keys(css).sort()).toEqual([...TONE_ORDER].sort());
      for (const tone of TONE_ORDER) {
        const c = TONES[tone];
        const expected = {
          "--tone-surface": c.surface,
          "--tone-text": c.text,
          "--tone-muted": c.muted,
          "--tone-link": c.link,
          "--tone-border": c.border,
          "--tone-focus": c.focus,
        };
        const actual = Object.fromEntries(
          Object.entries(css[tone]).map(([k, v]) => [k, resolve(v)]),
        );
        expect(actual).toEqual(
          Object.fromEntries(
            Object.entries(expected).map(([k, v]) => [k, v.toUpperCase()]),
          ),
        );
      }
    });

    it("BRAND_PALETTE は tokens.css の色（ランプ・neutral・sky・gradient・semantic）の全 hex と過不足なく同じ", () => {
      const fromTokens = new Set(
        [...tokenVars]
          .filter(([k]) => k.startsWith("--color-"))
          .map(([, v]) => v)
          .filter((v) => /^#[0-9a-f]{6}$/i.test(v))
          .map((v) => v.toUpperCase()),
      );
      expect([...BRAND_PALETTE].sort()).toEqual([...fromTokens].sort());
    });

    it("isTone は段階の名前だけを真にする", () => {
      for (const tone of TONE_ORDER) expect(isTone(tone)).toBe(true);
    });
  });

  describe("異常系", () => {
    it("空入力: 空文字は BRAND_PALETTE に含まれない", () => {
      expect(BRAND_PALETTE.has("")).toBe(false);
    });

    it("入力: 6 桁でない HEX が混ざると BRAND_PALETTE の判定は false", () => {
      expect(BRAND_PALETTE.has("#FFF")).toBe(false);
      expect(BRAND_PALETTE.has("#FFFFFFF")).toBe(false);
      expect(BRAND_PALETTE.has("FFFFFF")).toBe(false);
      expect(BRAND_PALETTE.has("#00215")).toBe(false);
      expect(BRAND_PALETTE.has("white")).toBe(false);
    });

    it("入力: パレットにない 6 桁の色は false（小文字は大文字にそろえてから聞く）", () => {
      expect(BRAND_PALETTE.has("#123456")).toBe(false);
      expect(BRAND_PALETTE.has("#00215b")).toBe(false);
      expect(BRAND_PALETTE.has("#00215b".toUpperCase())).toBe(true);
    });

    it("空入力: isTone は空文字・null・undefined を偽にする", () => {
      expect(isTone("")).toBe(false);
      expect(isTone(null)).toBe(false);
      expect(isTone(undefined)).toBe(false);
    });

    it("入力: isTone は未知の名前・大文字・オブジェクトの組み込みの名前を偽にする", () => {
      for (const v of ["noon", "Night", "NIGHT", " night", "toString", "__proto__", 3]) {
        expect(isTone(v)).toBe(false);
      }
    });
  });
});

// 型の確認（コンパイルだけ）
const _tone: Tone = "night";
void _tone;
