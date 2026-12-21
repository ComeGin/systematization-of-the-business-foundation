// 記事本文を、差し込みの位置で 3 つに分ける（2026-12-20 の Task 13 の修正 1。見直しの I3）。
// - opening: 本文の最初の段落。この直後にアイキャッチとスマホの目次（ArticleBlocks の slot "after-lead"）を置く
// - lead: opening の後から最初の h2 の前まで
// - rest: 最初の h2 から後。この直前に記事中 CTA（slot "inline-cta"）を置く
// リード文が長い記事や h2 が無い記事（lead に全部が入る）でも、アイキャッチが本文の最後へ回らないようにするため。
// 最初のブロックが段落で始まらないとき（一覧・引用・画像など）は、そのブロックまでを opening にする。
// astro:assets を読まない（単体テストで直接読むため）。型だけを body.ts から取る。
import type { PreparedBlock, PreparedBody } from "./body";

export interface ArticleSegments {
  opening: PreparedBlock[];
  lead: PreparedBlock[];
  rest: PreparedBlock[];
}

/** HTML の先頭の段落（<p>…</p>）の終わりの位置。段落で始まらなければ null。<p> は入れ子にならない */
function firstParagraphEnd(html: string): number | null {
  const start = html.length - html.trimStart().length;
  if (!/^<p[\s>]/.test(html.slice(start))) return null;
  const close = html.indexOf("</p>", start);
  return close < 0 ? null : close + "</p>".length;
}

export function splitOpening(body: PreparedBody): ArticleSegments {
  const [first, ...others] = body.lead;
  if (!first) return { opening: [], lead: [], rest: body.rest };
  if (first.kind === "html") {
    const end = firstParagraphEnd(first.html);
    if (end !== null) {
      const remaining = first.html.slice(end);
      return {
        opening: [{ kind: "html", html: first.html.slice(0, end) }],
        lead: remaining.trim()
          ? [{ kind: "html", html: remaining }, ...others]
          : others,
        rest: body.rest,
      };
    }
  }
  return { opening: [first], lead: others, rest: body.rest };
}
