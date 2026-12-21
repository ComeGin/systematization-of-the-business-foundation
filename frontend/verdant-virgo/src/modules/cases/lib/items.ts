// 実績を罫線の一覧（editorial の IndexList）の項目にする（2026-12-19 の Task 12。レイアウトの設計書 4.4・4.5 節「ロゴを大きく。IndexList の形」）。
// トップの章 09「ComeGin が支援した現場」と、実績の一覧（/cases/）が同じ形を使う。
// 見出しは社名（詳細へのリンク）。ロゴは見出しの前の飾り（alt は空。社名は見出しにある）。ロゴの無い件（エグニティー）は社名の文字だけで見せる。
// 本文は導入事例の見出し（原文。承認済みの SP-K01・SP-E01・SP-S01）。期間は本文の上の注記（CAS-16。一覧のページだけ）。
import type { IndexItem } from "@/modules/editorial";
import { caseLogo } from "@/modules/media";
import { NEW_TAB_NOTICE } from "@/modules/site-content/a11y";
import {
  casePeriodLine,
  caseSupportLine,
  type CaseStudy,
} from "@/modules/site-content/cases";

export interface CaseItemOptions {
  /** 本文に支援形態（担当範囲）の行も足す（一覧のページ。ガイドライン §8.5） */
  support?: boolean;
  /** 期間（CAS-16）を本文の上の注記に出す（一覧のページ。トップの章は注記の数を増やさないため出さない） */
  period?: boolean;
  /** 本文の下に添える移り先の言葉（「導入事例の全文を読む」） */
  more?: string;
  /** 各社の外部リンク（会社のサイト・販売ページ・Instagram）を、本文の下の小さなリンクで出す（一覧のページ。2026-12-20）。トップの章は出さない */
  external?: boolean;
}

/** 実績の詳細ページの URL（末尾スラッシュ付き） */
export const caseHref = (c: Pick<CaseStudy, "id">) => `/cases/${c.id}/`;

export function caseIndexItems(
  cases: readonly CaseStudy[],
  options: CaseItemOptions = {},
): IndexItem[] {
  return cases.map((c) => {
    const logo = c.logo ? caseLogo(c.logo) : null;
    return {
      title: c.company,
      href: caseHref(c),
      body: options.support ? [c.title, caseSupportLine(c)] : [c.title],
      meta: options.period ? (casePeriodLine(c) ?? undefined) : undefined,
      more: options.more,
      // 外部リンクは URL と名前を 1 つに持つ site から作る（名前の無いリンクを作れない。2026-12-20 の U5。U1 のレビューの Minor 2）
      external:
        options.external && c.site
          ? {
              href: c.site.url,
              label: c.site.label,
              notice: NEW_TAB_NOTICE,
            }
          : undefined,
      image: logo
        ? {
            src: logo.src.src,
            width: logo.src.width,
            height: logo.src.height,
          }
        : undefined,
    };
  });
}
