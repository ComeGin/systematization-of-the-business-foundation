import { describe, expect, it } from "vitest";
import type { PreparedBody } from "@/modules/blog/lib/body";
import { splitOpening } from "@/modules/blog/lib/opening";

// 記事本文を「最初の段落」「リード文の残り」「最初の h2 から後」に分ける（2026-12-20 の Task 13 の修正 1。見直しの I3）。
// ArticleBlocks は 1 つ目の後にアイキャッチ（after-lead）、2 つ目の後に記事中 CTA（inline-cta）を置く。
// h2 の無い記事は prepareArticleBody が全部を lead に入れ、rest を空にする。その形でもアイキャッチが最初の段落の直後に来ることを確かめる。

const html = (value: string) => ({ kind: "html" as const, html: value });

/** ArticleBlocks と同じ順で並べ、差し込みの位置を印にした列 */
const order = (body: PreparedBody) => {
  const { opening, lead, rest } = splitOpening(body);
  const text = (blocks: typeof opening) =>
    blocks.map((block) =>
      block.kind === "html" ? block.html.trim() : block.kind,
    );
  return [
    ...text(opening),
    "[after-lead]",
    ...text(lead),
    "[inline-cta]",
    ...text(rest),
  ];
};

describe("splitOpening", () => {
  describe("正常系", () => {
    it("h2 の無い記事: アイキャッチは最初の段落の直後、記事中 CTA は本文の後", () => {
      const body: PreparedBody = {
        lead: [
          html(
            "<p>一段落目</p>\n<p>二段落目</p>\n<ul>\n<li>項目</li>\n</ul>\n",
          ),
          { kind: "quote", title: null, body: "引用" },
          html("<p>最後の段落</p>\n"),
        ],
        rest: [],
        toc: [],
      };
      expect(order(body)).toEqual([
        "<p>一段落目</p>",
        "[after-lead]",
        "<p>二段落目</p>\n<ul>\n<li>項目</li>\n</ul>",
        "quote",
        "<p>最後の段落</p>",
        "[inline-cta]",
      ]);
    });

    it("リード文が長い記事: アイキャッチは最初の段落の直後、記事中 CTA は最初の h2 の直前", () => {
      const body: PreparedBody = {
        lead: [html("<p>一段落目</p>\n<p>二段落目</p>\n<p>三段落目</p>\n")],
        rest: [html('<h2 id="section-1">見出し</h2>\n<p>本文</p>\n')],
        toc: [{ id: "section-1", text: "見出し" }],
      };
      expect(order(body)).toEqual([
        "<p>一段落目</p>",
        "[after-lead]",
        "<p>二段落目</p>\n<p>三段落目</p>",
        "[inline-cta]",
        '<h2 id="section-1">見出し</h2>\n<p>本文</p>',
      ]);
    });

    it("リード文が 1 段落だけの記事: リード文の残りは空で、アイキャッチと記事中 CTA が続く", () => {
      const body: PreparedBody = {
        lead: [html("<p>一段落目</p>\n")],
        rest: [html('<h2 id="section-1">見出し</h2>\n')],
        toc: [{ id: "section-1", text: "見出し" }],
      };
      expect(order(body)).toEqual([
        "<p>一段落目</p>",
        "[after-lead]",
        "[inline-cta]",
        '<h2 id="section-1">見出し</h2>',
      ]);
    });

    it("段落の中のインライン要素や属性付きの <p> でも、最初の </p> で分ける", () => {
      const body: PreparedBody = {
        lead: [
          html(
            '<p class="x"><strong>強調</strong>と<a href="/a/">リンク</a></p>\n<p>次</p>\n',
          ),
        ],
        rest: [],
        toc: [],
      };
      expect(splitOpening(body).opening).toEqual([
        html(
          '<p class="x"><strong>強調</strong>と<a href="/a/">リンク</a></p>',
        ),
      ]);
    });

    it("最初のブロックが段落で始まらない（一覧・画像など）ときは、そのブロックまでを最初に置く", () => {
      const quote = { kind: "quote" as const, title: "出典", body: "引用" };
      const body: PreparedBody = {
        lead: [html("<ul>\n<li>項目</li>\n</ul>\n"), quote],
        rest: [],
        toc: [],
      };
      expect(splitOpening(body)).toEqual({
        opening: [html("<ul>\n<li>項目</li>\n</ul>\n")],
        lead: [quote],
        rest: [],
      });
    });

    it("最初が h2 の記事（リード文が空）: アイキャッチと記事中 CTA は最初の h2 の前", () => {
      const body: PreparedBody = {
        lead: [],
        rest: [html('<h2 id="section-1">見出し</h2>\n<p>本文</p>\n')],
        toc: [{ id: "section-1", text: "見出し" }],
      };
      expect(order(body)).toEqual([
        "[after-lead]",
        "[inline-cta]",
        '<h2 id="section-1">見出し</h2>\n<p>本文</p>',
      ]);
    });
  });

  describe("異常系", () => {
    it("空入力: 本文が無ければ 3 つとも空", () => {
      expect(splitOpening({ lead: [], rest: [], toc: [] })).toEqual({
        opening: [],
        lead: [],
        rest: [],
      });
    });

    it("入力: </p> が閉じていない HTML は分けず、そのブロックまでを最初に置く", () => {
      const body: PreparedBody = {
        lead: [html("<p>閉じていない"), html("<p>次</p>")],
        rest: [],
        toc: [],
      };
      expect(splitOpening(body)).toEqual({
        opening: [html("<p>閉じていない")],
        lead: [html("<p>次</p>")],
        rest: [],
      });
    });

    it("入力: <pre> は段落ではないので分けない", () => {
      const body: PreparedBody = {
        lead: [html("<pre><code>x</code></pre>\n<p>次</p>\n")],
        rest: [],
        toc: [],
      };
      expect(splitOpening(body).opening).toEqual([
        html("<pre><code>x</code></pre>\n<p>次</p>\n"),
      ]);
    });
  });
});
