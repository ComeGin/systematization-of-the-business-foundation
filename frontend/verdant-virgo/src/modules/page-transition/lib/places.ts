// パスを 3D の場所（カメラの行き先）か「静か」に分ける。DOM・three に触れない純粋な関数。
// 対応表は設計書 docs/superpowers/specs/2026-12-16-story-scroll-redesign-design.md の §6.2・§6.5。
import { pageKeyForPath } from "@/modules/atelier/lib/pages";
import type { PageKey } from "@/modules/atelier/lib/types";

/** 3D の場所。atelier の PageKey（cases・notFound を含む） */
export type Place = PageKey;

/** place は 3D の場所を持つページ。quiet は規約・ポリシー（3D は歩かず静かに溶ける） */
export type PathKind = { kind: "place"; place: Place } | { kind: "quiet" };

const place = (p: Place): PathKind => ({ kind: "place", place: p });

/** 末尾のスラッシュを除く（"/" だけは "/" のまま） */
function normalize(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

/** pathname が base 自身か base 配下か。"/legalese" は "/legal" の配下ではない */
function isUnder(p: string, base: string): boolean {
  return p === base || p.startsWith(`${base}/`);
}

/**
 * パスの分類。上から先に当たったものを採る。
 * - 空文字は入口（top）。
 * - /legal/ 配下は静か。
 * - /blog/ 配下（記事・カテゴリ・ページ送り）と /tools/（配布ファイルのある記事の一覧）はブログの場所、/cases/ 配下は実績の場所。
 * - /sitemap/ は入口（top）の場所。
 * - ほかは atelier の pageKeyForPath に任せ、null（知らないパス）は notFound。
 */
export function classifyPath(pathname: string): PathKind {
  if (!pathname) return place("top");
  const p = normalize(pathname);
  if (isUnder(p, "/legal")) return { kind: "quiet" };
  if (isUnder(p, "/blog") || isUnder(p, "/tools")) return place("blog");
  if (isUnder(p, "/cases")) return place("cases");
  if (p === "/sitemap") return place("top");
  return place(pageKeyForPath(p) ?? "notFound");
}

/**
 * 同意バナーを出している間、冒頭の帯（3D の場所）を畳むページか（帯に foldWhileConsent を付けたページ。記事 /blog/<slug>/〈2026-12-22〉と、
 * 配布物の一覧 /tools/〈2026-12-28。帯があると 1366×768 で h1 が左下のバナーに隠れる〉）。
 * 未同意のまま移るとき、Router はここへ歩かない（歩き着いた場所が畳まれて見えない。quiet で移る）。一覧（page・category）は畳まない。
 */
export function foldsWhileConsent(pathname: string): boolean {
  const p = normalize(pathname);
  if (p === "/tools") return true;
  const m = /^\/blog\/([^/]+)$/.exec(p);
  return m !== null && m[1] !== "page" && m[1] !== "category";
}

/**
 * 一覧だけを入れ替える移動の組（2026-12-20 の U2）。同じ組どうしの移動は、ヒーローとタブを残して一覧だけを入れ替える（Router の部分の入れ替え。lib/partial.ts）。
 * - ブログの一覧（/blog/・/blog/page/<n>/・/blog/category/<slug>/・/blog/category/<slug>/page/<n>/）は "blog-listing"。
 * - 記事（/blog/<slug>/）・ほかのページは null（ページ全体を入れ替える）。
 */
export function listingGroup(pathname: string): string | null {
  const p = normalize(pathname);
  if (/^\/blog(?:\/page\/\d+)?$/.test(p)) return "blog-listing";
  if (/^\/blog\/category\/[^/]+(?:\/page\/\d+)?$/.test(p)) return "blog-listing";
  return null;
}
