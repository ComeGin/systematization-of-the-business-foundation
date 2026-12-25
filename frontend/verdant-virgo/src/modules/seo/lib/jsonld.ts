// 構造化データ（JSON-LD）の組み立て（2026-11-04 に新設）。値（会社名・代表の名前）は site-content から読み、ここは形だけを持つ。
//
// 目的（Google 検索の E-E-A-T の材料を、画面に見える内容と同じ値で機械にも渡す）:
// - 記事（/blog/<slug>/）に BlogPosting を置き、書いた人（代表）・公開日・更新日・発行元（ComeGin）を明示する
// - 書いた人は Person として 1 つの @id（/about/#representative）にまとめ、トップの Organization の founder、会社概要の AboutPage、
//   記事の author がすべて同じ人を指すようにする（別々の Person を作らない）
// - 画面に無いことは書かない（構造化データだけに書いた内容は、Google のガイドラインの「ページに表示されていない内容」になる）
//
// - 記事に動画（shared.video）があれば、BlogPosting の video に VideoObject を置く（2026-12-25。ADR-37）。値は画面の figcaption と同じ
// 出典: https://developers.google.com/search/docs/appearance/structured-data/article
//      https://developers.google.com/search/docs/appearance/structured-data/video
//      https://developers.google.com/search/docs/appearance/structured-data/organization
//      https://developers.google.com/search/docs/appearance/structured-data/sd-policies

import { about, author } from "@/modules/site-content/about";
import { caseHasOfficialSite, type CaseStudy } from "@/modules/site-content/cases";
import {
  ORGANIZATION,
  SITE_NAME,
  SITE_NAME_KANA,
} from "@/modules/site-content/organization";

/** 代表（記事の著者）の名前。記事の著者カード（about.ts の author）と同じ値を使う */
export const REPRESENTATIVE_NAME: string = author.name;
/** 代表の役職（会社概要の会社情報の「代表」と同じ） */
export const REPRESENTATIVE_JOB_TITLE = "代表";

/** サイトの中で共有する @id。URL の断片で区別する（Google は @id をノードの結び付けに使う） */
export function schemaIds(site: URL | string) {
  const home = new URL("/", site).href;
  const about = new URL("/about/", site).href;
  return {
    home,
    about,
    website: `${home}#website`,
    organization: `${home}#organization`,
    representative: `${about}#representative`,
  } as const;
}

/** 代表の Person ノード。会社概要（/about/）を本人の紹介ページとして url に持つ */
export function representativePerson(site: URL | string) {
  const ids = schemaIds(site);
  return {
    "@type": "Person",
    "@id": ids.representative,
    name: REPRESENTATIVE_NAME,
    jobTitle: REPRESENTATIVE_JOB_TITLE,
    url: ids.about,
    worksFor: { "@id": ids.organization },
  } as const;
}

/**
 * トップ（/）にだけ置く JSON-LD（@graph に WebSite・Organization・代表の Person）。01-content-spec.md §7.2（2026-11-03 に新設）。
 * - WebSite の name / alternateName は Google の「サイト名」の材料。**トップだけに置く**（Google の site-names の規定）
 * - Organization の alternateName は会社の別名（和名「カメギン」）。名前・ロゴ・連絡先で会社を特定させる
 * - founder は代表の Person（@id で記事の author・会社概要と同じ人に結ぶ）
 * site は astro.config.mjs の site（SITE_URL）。本番では https://comegin.com/ になる。
 */
export function homeJsonLd(site: URL | string) {
  const ids = schemaIds(site);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": ids.website,
        name: SITE_NAME,
        alternateName: [SITE_NAME_KANA],
        url: ids.home,
        inLanguage: "ja",
        publisher: { "@id": ids.organization },
      },
      {
        "@type": "Organization",
        "@id": ids.organization,
        name: SITE_NAME,
        alternateName: SITE_NAME_KANA,
        url: ids.home,
        // 512px のフルカラーの印（§7.1 のファビコン）。Google のロゴの条件（112px 以上・クロールできる画像）を満たす
        logo: new URL("/favicon-512.png", site).href,
        email: ORGANIZATION.email,
        telephone: ORGANIZATION.telephone,
        foundingDate: ORGANIZATION.foundingDate,
        founder: { "@id": ids.representative },
        address: { "@type": "PostalAddress", ...ORGANIZATION.address },
      },
      representativePerson(site),
    ],
  };
}

/** 記事の動画（VideoObject）。値は画面に出している題名・説明・長さと、dist/ に取り込んだファイルの絶対 URL */
export interface VideoObjectInput {
  name: string;
  /** 画面の figcaption の説明。無ければ省く */
  description?: string | null;
  /**
   * ポスターの絶対 URL（dist/_astro/）。Google の必須項目なので必須にする。ポスターの無い動画は VideoObject を出さない
   * （呼ぶ側で除く。動画そのものは画面に出す。2026-12-25 のレビューの 6）
   */
  thumbnailUrl: string;
  /** 公開日（記事の publishedAt。ISO 8601・タイムゾーン付き） */
  uploadDate: string;
  /** ISO 8601 の長さ（例: PT1M15S）。無ければ省く */
  duration?: string | null;
  /** mp4 の絶対 URL（dist/files/） */
  contentUrl: string;
}

/** VideoObject のノード。値の無い項目は書かない（画面に無いことは書かない） */
export function videoObject(input: VideoObjectInput) {
  return {
    "@type": "VideoObject",
    name: input.name,
    ...(input.description ? { description: input.description } : {}),
    thumbnailUrl: [input.thumbnailUrl],
    uploadDate: input.uploadDate,
    ...(input.duration ? { duration: input.duration } : {}),
    contentUrl: input.contentUrl,
    inLanguage: "ja",
  };
}

export interface BlogPostingInput {
  /** 記事の canonical（末尾スラッシュ付きの絶対 URL） */
  url: string;
  headline: string;
  description: string;
  /** ISO 8601（Strapi の publishedAt・updatedAt。タイムゾーン付き） */
  datePublished: string;
  dateModified: string;
  /** アイキャッチの絶対 URL（ビルドで dist/_astro/ に取り込んだもの）。無ければ省く */
  image?: string;
  /** カテゴリ名（画面のバッジと同じ） */
  section?: string;
  /** 本文の動画（出てくる順）。1 本なら video は 1 つのノード、複数なら配列にする */
  videos?: VideoObjectInput[];
}

/** 記事のページに置く JSON-LD（@graph に BlogPosting と、その著者の Person） */
export function blogPostingJsonLd(site: URL | string, input: BlogPostingInput) {
  const ids = schemaIds(site);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BlogPosting",
        "@id": `${input.url}#article`,
        mainEntityOfPage: input.url,
        headline: input.headline,
        description: input.description,
        datePublished: input.datePublished,
        dateModified: input.dateModified,
        inLanguage: "ja",
        ...(input.image ? { image: [input.image] } : {}),
        ...(input.section ? { articleSection: input.section } : {}),
        ...(input.videos?.length
          ? { video: input.videos.length === 1 ? videoObject(input.videos[0]) : input.videos.map(videoObject) }
          : {}),
        // Google の Article の推奨: author は Person と name・url。url は本人の紹介ページ（会社概要）
        author: {
          "@id": ids.representative,
          "@type": "Person",
          name: REPRESENTATIVE_NAME,
          url: ids.about,
        },
        publisher: {
          "@id": ids.organization,
          "@type": "Organization",
          name: SITE_NAME,
        },
        isPartOf: { "@id": ids.website },
      },
      representativePerson(site),
    ],
  };
}

/**
 * 会社概要の代表の Person（文言の一覧 ABT-10。2026-12-20 の Task 13）。会社概要に出している値（年表の大学・資格の一覧）だけを足す。
 * ほかのページ（トップ・記事）は画面に略歴が無いので、足さない形（representativePerson）のまま。
 */
export function aboutRepresentativePerson(site: URL | string) {
  const { alumniOf, credentials } = about.career;
  return {
    ...representativePerson(site),
    alumniOf: { "@type": "CollegeOrUniversity", name: alumniOf },
    hasCredential: credentials.map((c) => ({
      "@type": "EducationalOccupationalCredential",
      name: c.name,
      ...("href" in c && c.href ? { url: c.href } : {}),
    })),
  };
}

/** 会社概要（/about/）に置く JSON-LD（AboutPage。主題は会社、代表を Person として結ぶ。Person は略歴と資格を持つ形。ABT-10） */
export function aboutPageJsonLd(site: URL | string) {
  const ids = schemaIds(site);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "AboutPage",
        "@id": `${ids.about}#webpage`,
        url: ids.about,
        inLanguage: "ja",
        isPartOf: { "@id": ids.website },
        mainEntity: { "@id": ids.organization },
        about: { "@id": ids.organization },
      },
      aboutRepresentativePerson(site),
    ],
  };
}

/**
 * 実績の詳細（/cases/<id>/）に置く JSON-LD（Article。2026-12-19 の Task 12）。
 * - 書いたのは ComeGin（author・publisher は Organization の @id）。主題（about）は支援した会社（画面に出ている社名と、あれば会社の公式サイト）。
 * - Review・AggregateRating は置かない。お客さまのコメントは自社のサイトに載せた自社についての声で、Google の方針では
 *   レビューのリッチリザルトの対象にならない（self-serving reviews）。置くと誤った構造化データになる。
 * - 日付は画面に出していないので書かない（画面に無いことは書かない）。
 * url は詳細ページの canonical（末尾スラッシュ付きの絶対 URL）。サイトの根はその origin。
 */
export function caseArticleJsonLd(c: CaseStudy, url: URL) {
  const ids = schemaIds(new URL("/", url));
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    "@id": `${url.href}#article`,
    mainEntityOfPage: url.href,
    headline: c.title,
    inLanguage: "ja",
    about: {
      "@type": "Organization",
      name: c.company,
      // 会社の公式サイトだけ url にする（販売ページ・Instagram は会社の URL ではない。公式サイトでない件は入れない）
      ...(c.site && caseHasOfficialSite(c) ? { url: c.site.url } : {}),
    },
    author: { "@id": ids.organization, "@type": "Organization", name: SITE_NAME },
    publisher: { "@id": ids.organization, "@type": "Organization", name: SITE_NAME },
    isPartOf: { "@id": ids.website },
  };
}

/**
 * <script type="application/ld+json"> に入れる文字列。`<` を < にして、値（記事の題名など）に `</script>` が
 * 含まれても script 要素が途中で閉じないようにする（JSON としては同じ値）。
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
