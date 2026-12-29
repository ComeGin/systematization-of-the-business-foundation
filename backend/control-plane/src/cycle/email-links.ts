// 公開済みの記事を紹介するメールのリンク先の検査（campaign の中身を作るときに使う。2026-12-28）。
// HTML の解析器は持たないので、開始タグと属性だけを読む。迷う形は拒む側に倒す。

/** コメント（`<!-->` のようにすぐ閉じる形と、閉じ忘れを含む） */
const COMMENT = /<!--(?:>|->|[\s\S]*?(?:-->|--!>|$))/g;
/** 中身が画面に出ない要素 */
const UNRENDERED = /<(script|style|title|textarea|template)\b[\s\S]*?(?:<\/\1\s*>|$)/gi;
/**
 * href= の値。タグの切れ目を読まずに全部拾う（コメントや属性の中の引用符で後ろのリンクが 1 つのタグに見えても見落とさない）。
 * 値は先読みで取り、長い値が後ろの href= を読み飛ばさないようにする
 */
const ANY_HREF = /(?<![-\w])href\s*=\s*(?=("[^"]*"|'[^']*'|[^\s"'>][^\s>]*))/gi;
/** 開始タグ。引用符の中の > では閉じない */
const START_TAG = /<([A-Za-z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const ATTRIBUTE = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
const CHARACTER_REFERENCE = /&(?:amp|#(\d+)|#[xX]([0-9A-Fa-f]+));/g;
const BLOG_PATHNAME = /^\/blog(?:\/|$)/i;

/** `&amp;` と数値の文字参照だけを戻す */
export function decode(value: string): string {
  return value.replace(CHARACTER_REFERENCE, (reference, decimal: string | undefined, hex: string | undefined) => {
    if (decimal === undefined && hex === undefined) return "&";
    const code = decimal !== undefined ? Number(decimal) : Number.parseInt(hex!, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : reference;
  });
}

/** `a` の開始タグの href（タグに複数あれば、ブラウザと同じく最初のもの） */
function anchorHrefsOf(html: string): string[] {
  const hrefs: string[] = [];
  for (const [, tag, attributes] of html.matchAll(START_TAG)) {
    if (tag!.toLowerCase() !== "a") continue;
    for (const [, name, double, single, bare] of attributes!.matchAll(ATTRIBUTE)) {
      if (name!.toLowerCase() !== "href") continue;
      hrefs.push(decode(double ?? single ?? bare ?? "").trim());
      break;
    }
  }
  return hrefs;
}

/** 元の HTML のすべての href の値（コメントの中・`a` 以外の要素も含む） */
export const everyHrefOf = (html: string): string[] => [...html.matchAll(ANY_HREF)].map(([, value]) => decode(value!.replace(/^["']|["']$/g, "")).trim());

/** 比べるためのホストとパス（ホストの末尾のドット・ASCII のパーセント符号化・続く / を揃える） */
function placeOf(url: URL): { host: string; path: string } {
  const path = url.pathname.replace(/%([0-7][0-9A-Fa-f])/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
  return { host: url.hostname.replace(/\.+$/, ""), path: path.replace(/\/{2,}/g, "/") };
}

/** 自社サイトの /blog/ の下の、紹介する記事でないページへのリンクか */
function isStray(href: string, target: URL): boolean {
  let url: URL;
  try {
    // 相対の指定はサイトの直下から解く（記事の下から解くと、{unsubscribe_url} などの置き換えの印が /blog/ の下になる）
    url = new URL(href, `${target.origin}/`);
  } catch {
    return false;
  }
  const [to, own] = [placeOf(url), placeOf(target)];
  return to.host === own.host && BLOG_PATHNAME.test(to.path) && to.path !== own.path;
}

/**
 * メールの HTML が、紹介する記事の URL（linkUrl）へのリンクを持ち、自社サイトの /blog/ へのリンクがその記事だけか。
 * - リンクは `a` の href で、linkUrl と完全に一致するもの（本文の文字・コメントの中・別サイトのクエリの中の URL は数えない）
 * - 別の記事へのリンクは、コメントの中（Outlook で表示される条件付きコメント）と `a` 以外の要素の href も数える（元の HTML の href= を全部見る）
 */
export function linksOnlyTo(html: string, linkUrl: string): boolean {
  const visible = html.replace(COMMENT, " ").replace(UNRENDERED, " ");
  if (!anchorHrefsOf(visible).includes(linkUrl)) return false;
  const target = new URL(linkUrl);
  return !everyHrefOf(html).some((href) => isStray(href, target));
}
