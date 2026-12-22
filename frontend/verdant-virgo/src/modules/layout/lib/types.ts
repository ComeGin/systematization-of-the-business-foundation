/** パンくずの 1 段。現在のページは href を持たない（リンクにしない。01-content-spec.md §1.5） */
export interface BreadcrumbItem {
  label: string;
  href?: string;
  /**
   * 現在のページ（最後の段）だけに使う。true なら、文を 1 行で「…」に省く（CSS の見た目だけ。読み上げと構造化データは全文）。
   * 現在のページの文が同じページの h1 と同じで、h1 に全文があるときだけ付ける（ブログの記事。2026-12-21。
   * 04-accessibility-spec.md の 1.4.4 の例外）。それ以外は付けない（既定どおり折り返して全文を見せる）。
   */
  truncate?: boolean;
}

/** ヘッダー（と Mobile の Sheet）の「無料相談」の強さ。ブログ一覧・記事だけ outline（§1.3 の F2） */
export type HeaderCta = 'primary' | 'outline';

/** パンくずの帯の地。直後が PageIntro（role/surface-subtle）なら subtle、白い面なら surface */
export type BreadcrumbTone = 'subtle' | 'surface';

/** ホーム（パンくずの先頭。Breadcrumb が自動で足す） */
export const HOME_CRUMB: Required<Pick<BreadcrumbItem, 'label' | 'href'>> = { label: 'ホーム', href: '/' };
