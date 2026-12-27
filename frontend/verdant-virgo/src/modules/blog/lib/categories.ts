// ブログのカテゴリ（01-content-spec.md §4.7 の 7-4 のタブ。読者の 3 分類。2026-12-27。ADR-38）。
// 検索意図はカテゴリではなく企画（のキーワード）から取る（intents.ts）。
// Strapi のカテゴリとは slug で対応させる（開発の Strapi に同じ slug で作ってある。本番も同じ slug で作る）。

/** 読者（Strapi の keyword の audience） */
export type Audience = 'midsize_owner' | 'small_owner' | 'field_staff' | 'welfare_partner';

/** タブの並びもこの順 */
export const BLOG_CATEGORIES = [
  { slug: 'management', label: '経営と業務改善', audiences: ['midsize_owner', 'small_owner'] },
  { slug: 'welfare', label: '福祉・介護の事業所', audiences: ['welfare_partner'] },
  { slug: 'practice', label: '現場の仕組みとツール', audiences: ['field_staff'] },
] as const satisfies readonly { slug: string; label: string; audiences: readonly Audience[] }[];

export type BlogCategorySlug = (typeof BLOG_CATEGORIES)[number]['slug'];

/** タブの先頭（§4.7 の 7-4） */
export const ALL_CATEGORIES_LABEL = 'すべて';

export function findBlogCategory(slug: string | undefined) {
  return BLOG_CATEGORIES.find((category) => category.slug === slug);
}
