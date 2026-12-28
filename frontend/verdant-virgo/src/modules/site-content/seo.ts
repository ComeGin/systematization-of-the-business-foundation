import type { CaseStudy } from "./cases";

// 画面ごとの SEO メタ情報。01-content-spec.md §7 の表を一字一句写す（表の `\|` は半角の「|」）。
// og:title / og:description は title・description と同じ（§7.1）。
// description が「（設定しない）」の画面は description を持たない。

export interface PageSeo {
  readonly title: string;
  readonly description?: string;
  readonly noindex: boolean;
  /** og:type（§7.1。ブログ記事だけ article） */
  readonly ogType: "website" | "article";
}

const page = (
  title: string,
  description: string | undefined,
  noindex = false,
): PageSeo => ({
  title,
  description,
  noindex,
  ogType: "website",
});

export const SEO = {
  top: page(
    // 2026-11-03: 和名（カメギン）を Google に認識させるため、トップだけ末尾に読みを添える（§7・§7.2）
    // 2026-12-18（Task 10。GTM-04）: description に「大阪を拠点に、」を足した（地域の検索に合わせる。以下は変えない）
    "社内に IT 人材がいなくても業務を変える | ComeGin（カメギン）",
    "ComeGin（カメギン）は、大阪を拠点に、社内に IT 担当がいない企業の業務を、IT 人材を 1人雇うより低い予算で変えます。現場に伺って業務を棚卸しし、要件定義から運用保守まで一人で責任を負います。自社で開発したシステムのソースコードは無料で公開しています。",
  ),
  services: page(
    "サービス一覧｜環境構築・受託開発・コンサル | ComeGin",
    "ComeGin のサービス一覧です。事業経営基盤の環境構築、バイブコーディングから要件定義〜運用保守までの受託開発、1回 4時間のコンサル、福祉・介護・教育の事業者さまとの業務提携の 4 つをご用意しています。料金と期間の目安も掲載しています。",
  ),
  serviceDevelopment: page(
    "受託開発｜バイブコーディングから運用保守まで | ComeGin",
    "ComeGin の受託開発は、7日間のバイブコーディングのみのプランと、要件定義から運用保守までを定期常駐で 60〜90日かけて進めるプランの 2 つです。対象となるお客さま、進め方、料金（税別）、よくある質問をまとめています。",
  ),
  serviceEnvironmentSetup: page(
    "環境構築｜事業経営基盤を 1日で立ち上げ | ComeGin",
    "ComeGin の環境構築は、事業経営基盤一式をお客さまのクラウドまたは端末に 1日で構築するサービスです。23,000円（税別）。ソースコードは無料で配布しているため、ご自身で構築することもできます。クラウドの利用料はお客さまのご負担です。",
  ),
  serviceConsulting: page(
    "コンサル｜DX を小さく作って確かめながら進める | ComeGin",
    "ComeGin のコンサルは、DX の推進を、バイブコーディングで小さく作って確かめながら進める伴走支援です。ComeGin は調査と知見をご提供し、業務の棚卸しから試作、検証、定着までの実務はお客さまが進めます。31,250円／回・4時間／回で、4回からお申し込みいただけます。表示価格はすべて税別です。",
  ),
  servicePartnership: page(
    "業務提携｜福祉・介護・教育の事業者さまと | ComeGin",
    "ComeGin の業務提携は、福祉・介護・教育事業を行う中小企業、社会福祉法人、非営利団体の皆さまとご一緒します。開発の費用はレベニューシェアで回収する計画を個別に決めます。契約期間は 1年で自動更新です。",
  ),
  pricing: page(
    "料金｜環境構築・受託開発・コンサルの価格 | ComeGin",
    "ComeGin の料金ページです。環境構築 23,000円、受託開発 50,000円から、コンサル 31,250円／回など、全サービスの金額と期間を一覧で掲載しています。表示価格はすべて税別です。業務提携は要相談です。",
  ),
  about: page(
    "会社概要｜働く者に等しく賃金が渡る社会へ | ComeGin",
    "ComeGin（カメギン）は代表 1名の個人事業です。社内に IT 人材がいなくても、1人分の予算で業務を変えることを仕事にしています。目指すのは、障がいの有無にかかわらず、働く者に等しく賃金が渡る社会です。大切にしていること、経歴、会社情報を掲載しています。",
  ),
  contact: page(
    "無料相談・お問い合わせ｜事業経営基盤の構築 | ComeGin",
    "事業経営基盤の構築、受託開発、コンサル、業務提携についての無料相談フォームです。会社名・氏名・メールアドレス・相談内容をご入力ください。内容を確認のうえ、担当者からメールでご連絡します。チャットでのご質問も受け付けています。",
  ),
  contactThanks: page("ご相談を受け付けました | ComeGin", undefined, true),
  blog: page(
    "ブログ｜現場の困りごとと、その直し方 | ComeGin",
    "ComeGin のブログです。情報セキュリティなど IT の困りごとを相談する先が「特にない」中小企業は、50.8% です（IPA、2025年）。現場の困りごとと、その直し方を、読み手ごとに分けてお届けします。",
  ),
  // 配布ファイルのある記事の一覧（2026-12-28。公開記事に配布ファイルが 1 つも無ければページを作らない）
  tools: page(
    "無料で使える道具｜業務の点検・計画づくり | ComeGin",
    "業務の点検や計画づくりに使える、無料の道具（Agent 用の Plugin）の一覧です。中小企業の経営者さま、福祉・介護・教育の事業者さま向けに、使い方の記事と一緒に配布しています。メールアドレスの入力は要りません。",
  ),
  notFound: page("ページが見つかりません | ComeGin", undefined, true),
  privacy: page(
    "プライバシーポリシー | ComeGin",
    "ComeGin のプライバシーポリシーです。お問い合わせフォームやお知らせメールの登録で取得する個人情報の利用目的、アクセス解析や行動分析ツールによる外部送信、国外の事業者への提供、開示等のご請求の窓口について定めています。",
  ),
  tokushoho: page(
    "特定商取引法に基づく表記 | ComeGin",
    "ComeGin の特定商取引法に基づく表記です。事業者の名称、所在地、連絡先、販売価格、商品代金以外に必要な料金、お支払い方法と時期、役務の提供時期、キャンセルについての条件を掲載しています。表示価格はすべて税別です。",
  ),
  // 2026-10-18 に新設（G-1 で承認）。対応度はユーザーの判断で「一部準拠」（A-6）。description の語は 11-2 の対応度とそろえる（§7 の注）
  accessibility: page(
    "ウェブアクセシビリティ方針 | ComeGin",
    "ComeGin のウェブアクセシビリティ方針です。このサイトは、JIS X 8341-3:2016 の適合レベル AA に一部準拠しています。対象のページ、試験の日付と方法、達成基準ごとの試験の結果と、外部のサービスについての注記を掲載しています。",
  ),
  // 2026-12-19（物語の作り直し Task 12。文言の一覧 §8 の CAS-01・02）: 実績の一覧（/cases/）。詳細 3 本は caseSeo
  cases: page(
    "導入事例｜出品の自動化から道路の 3D 再現まで | ComeGin",
    "ComeGin の導入事例です。就労継続支援B型事業所の出品のシステム化、物販事業のブラウザ操作の自動化、ドリフトシミュレーター施設の道路の 3D 再現の 3件を、課題・支援内容・成果・お客さまのコメントの順に掲載しています。",
  ),
  sitemap: page(
    "サイトマップ | ComeGin",
    "ComeGin のサイトマップです。サービス一覧と各サービスの詳細、料金、会社概要、ブログのカテゴリ、無料相談、規約とポリシーまで、このサイトのページへのリンクを 1 ページにまとめて掲載しています。目的のページが見つからないときにお使いください。",
  ),
} as const satisfies Record<string, PageSeo>;

export type PageSeoKey = keyof typeof SEO;

/**
 * ブログ記事の SEO（§7 の「ブログ記事」の行）。title は `{記事タイトル} | ComeGin`、
 * description は Strapi の要約欄（article.description）。
 */
export function articleSeo(articleTitle: string, summary: string): PageSeo {
  return {
    title: `${articleTitle} | ComeGin`,
    description: summary,
    noindex: false,
    ogType: "article",
  };
}

/**
 * ブログ一覧のページ送り（/blog の 2 ページ目以降）の SEO（リードの決定。§7 に行が無いため）。
 * 1 ページ目は §7 のブログ一覧の値そのまま。2 ページ目以降は title のページ名だけ「ブログ（Nページ目）」にし、
 * 区切り（｜）と末尾（ | ComeGin）、description は 1 ページ目と同じ。noindex にはしない（canonical はページ自身）。
 */
export function blogIndexSeo(page: number): PageSeo {
  if (page <= 1) return SEO.blog;
  return {
    ...SEO.blog,
    title: SEO.blog.title.replace(/^ブログ/, `ブログ（${page}ページ目）`),
  };
}

/**
 * ブログのカテゴリ別の一覧の SEO（リードの決定。§7 に行が無いため）。
 * title はブログ一覧の書式のまま、ページ名の後ろに「（<カテゴリ名>）」、2 ページ目以降は「（<カテゴリ名>・Nページ目）」を付ける。
 * description はブログ一覧と同じ。noindex にはしない。
 */
export function blogCategorySeo(label: string, page: number): PageSeo {
  const suffix = page <= 1 ? label : `${label}・${page}ページ目`;
  return {
    ...SEO.blog,
    title: SEO.blog.title.replace(/^ブログ/, `ブログ（${suffix}）`),
  };
}

/** 実績の詳細（/cases/<id>/）の title・description（文言の一覧 §8 の CAS-05〜10。2026-12-19 の Task 12） */
const CASE_SEO: Readonly<Record<CaseStudy["id"], { title: string; description: string }>> = {
  keizu: {
    title: "導入事例：就労継続支援B型事業所の出品をシステム化 | ComeGin",
    description:
      "合同会社ケイズ様（就労継続支援B型事業所の運営）の導入事例です。GAS と Google のサービスで、Yahoo!オークションの商品ページ作成から出品までをシステム化しました。",
  },
  egnity: {
    title: "導入事例：物販事業のリサーチと出品のブラウザ操作を自動化 | ComeGin",
    description:
      "株式会社エグニティー様（三重県・物販事業）の導入事例です。商品リサーチ・仕入れ・出品のブラウザ操作を自動化し、環境構築の段階から一緒に進めました。",
  },
  "sho-rise": {
    title: "導入事例：実在の道路を Assetto Corsa の MOD に再現 | ComeGin",
    description:
      "SHO-RISE 様（ドリフトシミュレーター体験施設の運営）の導入事例です。地図の情報から Blender で実在の道路を作り、Assetto Corsa の MOD にして施設に導入しました。",
  },
};

/** 実績の詳細の SEO。og:type は §7.1 のとおり website（article はブログ記事だけ） */
export function caseSeo(c: Pick<CaseStudy, "id">): PageSeo {
  const found = CASE_SEO[c.id];
  if (!found) throw new Error(`site-content/seo: 実績「${c.id}」の title・description がありません。`);
  return { ...found, noindex: false, ogType: "website" };
}
