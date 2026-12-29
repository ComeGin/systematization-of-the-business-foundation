// campaign-planner が作るメールの中身の検査（PreToolUse フックが作成の前に見る。2026-12-29）。
// メールのエージェントは Web を読むので、読んだページの文に誘導されて、別のサイトのリンク・画像や宛先の情報がメールに入るのを防ぐ。
// 危ない書き方を並べると別の書き方で抜けられるため、使ってよいものだけを決めて、ほかはすべて拒む。
import { decode, everyHrefOf } from "../cycle/email-links.js";

/** 配信停止の文言のトークン（Mautic の設定の「Text for the {unsubscribe_text} token」に置き換わる） */
export const UNSUBSCRIBE_TEXT_TOKEN = "{unsubscribe_text}";
/** 配信を再開するリンクのトークン（停止した人が、受け取ったメールから再開できるようにする。ADR-40） */
export const RESUBSCRIBE_URL_TOKEN = "{resubscribe_url}";
/** 差し込みの印。ほかは宛先の情報や別のページの URL に置き換わるので使わせない */
const ALLOWED_TOKENS = /\{unsubscribe_text\}|\{resubscribe_url\}|\{contactfield=firstname\}/g;
const FIRSTNAME_TOKEN = /\{contactfield=firstname\}/g;

const ALLOWED_TAGS: ReadonlySet<string> = new Set(
  "html head meta title body div span p br hr h1 h2 h3 h4 ul ol li strong em b i u small a table thead tbody tr th td blockquote center".split(" "),
);
const ALLOWED_ATTRIBUTES: ReadonlySet<string> = new Set(
  "href style lang charset name content title align valign width height border cellpadding cellspacing colspan rowspan bgcolor role".split(" "),
);
/**
 * タグ。属性の値は引用符で囲んだものだけを読む（囲まない値や < > を含む値は、画面と検査で切れ目が食い違いうる）。
 * \s は使わない（全角の空白なども空白とみなすが、HTML はみなさないので、属性の切れ目がずれる）
 */
const TAG = /<\/?([a-z][a-z0-9]*)((?:[ \r\n]+[a-z-]+[ \r\n]*=[ \r\n]*(?:"[^"<>]*"|'[^'<>]*'))*)[ \r\n]*\/?>/gi;
const ATTRIBUTE = /([a-z-]+)[ \r\n]*=[ \r\n]*(?:"([^"]*)"|'([^']*)')/gi;
/** 文の途中に置くタグ。前後の文字がつながって見えるので、文字を読むときは空白にしない */
const INLINE_TAG = /<\/?(?:a|span|b|strong|em|i|u|small)(?![a-z0-9])[^>]*>/gi;
/** %XX の形。Mautic は日本語を含む本文を保存するときに戻すので、%3Cimg … が本物のタグになる（InputHelper::html） */
const PERCENT_ENCODED = /%[0-9a-f]{2}/i;
/** スタイルに使える文字。引用符・かっこ・/ が無ければ、外のファイルを読む書き方（url()・image-set() など）はできない */
const STYLE_VALUE = /^[\w\s#%.,:;!-]*$/;
/** 改行のほかの制御文字（ブラウザは URL の中のタブを読み飛ばすので、URL を隠せる） */
const CONTROL_CHARACTER = /[^\P{Cc}\r\n]/u;
const ALLOWED_REFERENCES: ReadonlySet<string> = new Set(["amp;", "lt;", "gt;", "quot;", "nbsp;", "#39"]);
/** 文字参照（数値の参照は、最後の ; が無くてもブラウザが読む） */
const REFERENCE = /&(#[0-9a-z]*|[a-z][a-z0-9]*;)/gi;
/** コメントと宣言。HTML5 の宣言だけを許す */
const DECLARATION = /<[!?](?!doctype html>)/i;
/** URL の書き始め。ASCII の範囲だけを URL とみなす */
const URL_TEXT = /(?:https?:|\/\/)[!#-&*-;=?-~]*/gi;
/** スキームの無い URL とメールアドレス（メールの画面が自動でリンクにする） */
const BARE_ADDRESS = /www\.|[@＠]|[^\s.]\.[a-z]{2,}/i;
const ARTICLE_PATHNAME = /^\/blog\/[a-z0-9-]+\/$/i;
const ARTICLE_SEARCH = /^(?:\?utm_source=mautic&utm_medium=email&utm_campaign=PRP-\d{4}-\d{4})?$/;

const URL_REASON = `メールに書ける URL は、公開サイトの記事（/blog/<slug>/）と ${RESUBSCRIBE_URL_TOKEN} だけ`;
const notAllowed = (what: string): string => `メールに使えない書き方がある: ${what}`;

/** 公開サイトの記事（/blog/<slug>/。決まった UTM だけを付けてよい）の URL か。相対の指定は、メールの中では行き先が決まらないので数えない */
function isArticleUrl(value: string, origin: string): boolean {
  try {
    const url = new URL(value);
    return url.origin === origin && ARTICLE_PATHNAME.test(url.pathname) && ARTICLE_SEARCH.test(url.search) && url.hash === "";
  } catch {
    return false;
  }
}

/** 本文の HTML に、決めたもののほかの書き方があれば理由 */
function checkMarkup(html: string): string | null {
  if (PERCENT_ENCODED.test(html)) return notAllowed("%XX の形の文字");
  // CSS は \ のあとの文字コードで、どの文字でも書ける（url( や https: を隠せる）
  if (html.includes("\\")) return notAllowed("\\");
  if (CONTROL_CHARACTER.test(html)) return notAllowed("タブなどの制御文字");
  for (const [reference, name] of html.matchAll(REFERENCE)) {
    if (!ALLOWED_REFERENCES.has(name!)) return notAllowed(`文字参照 ${reference}`);
  }
  if (DECLARATION.test(html)) return notAllowed("コメントか宣言（<!DOCTYPE html> のほか）");
  for (const [, tag, attributes] of html.matchAll(TAG)) {
    if (!ALLOWED_TAGS.has(tag!.toLowerCase())) return notAllowed(`<${tag}>`);
    for (const [, name, double, single] of attributes!.matchAll(ATTRIBUTE)) {
      if (!ALLOWED_ATTRIBUTES.has(name!.toLowerCase())) return notAllowed(`属性 ${name}`);
      if (name!.toLowerCase() === "style" && !STYLE_VALUE.test(double ?? single ?? "")) return notAllowed("style の中の引用符・かっこ・/");
    }
  }
  return /<[a-z/]/i.test(html.replace(TAG, " ")) ? notAllowed("閉じていないタグか、引用符で囲んでいない属性") : null;
}

function checkContent(html: string, subject: string, origin: string): string | null {
  const markup = checkMarkup(html);
  if (markup) return markup;
  if (PERCENT_ENCODED.test(subject)) return notAllowed("%XX の形の文字");
  if (/[{}]/.test(`${html} ${subject}`.replace(ALLOWED_TOKENS, " "))) return notAllowed("決めたもののほかの { }");

  if (!everyHrefOf(html).every((href) => href === RESUBSCRIBE_URL_TOKEN || isArticleUrl(href, origin))) return URL_REASON;
  const visible = decode(html.replace(INLINE_TAG, "").replace(/<\/?[a-z!][^>]*>/gi, " "));
  for (const text of [decode(html), visible, subject]) {
    if (!(text.match(URL_TEXT) ?? []).every((url) => isArticleUrl(url, origin))) return URL_REASON;
  }
  return [visible, subject].some((text) => BARE_ADDRESS.test(text.replace(URL_TEXT, " "))) ? URL_REASON : null;
}

/**
 * メールの本文と件名の、書き方・差し込みの印・URL を見る。断る理由か null。
 * 名の差し込みは、名の無い宛先では空になり、前後の文字がつながる。空にした形でも同じ検査をする（印で分けて隠した URL を見落とさない）。
 * どの記事へのリンクかまでは見ない（監視アプリが中身を作るときに linksOnlyTo で確かめる）
 */
export function checkEmailContent(html: string, subject: string, siteUrl: string): string | null {
  const { origin } = new URL(siteUrl);
  const withoutName = (text: string): string => text.replace(FIRSTNAME_TOKEN, "");
  return checkContent(html, subject, origin) ?? checkContent(withoutName(html), withoutName(subject), origin);
}
