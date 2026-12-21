// 実績（導入事例。他社の仕事）のデータ。ヒーローのアトリエの展示の壁（atelier/lib/frames.ts の wallFrames）、トップの章 09「ComeGin が支援した現場」、
// 実績の一覧（/cases/）と詳細（/cases/<id>/）が読む（二重に管理しない）。
// 2026-12-19（物語の作り直し Task 12。設計書 docs/superpowers/specs/2026-12-16-story-scroll-redesign-design.md §9.1）:
// - 文の正本は原文 docs/superpowers/specs/2026-12-16-story-scroll-cases-source.md。言葉は一字も変えず、
//   文言の一覧（2026-12-16-story-scroll-copy.md）§12 の SP-K・SP-E・SP-S で承認した和欧間の半角スペースだけを足した。
//   欧文だけを囲む「（GAS）」は「 (GAS) 」にした（同 §12 の SP-K01・SP-K07。ガイドライン §6.4-5）。
//   単体テスト（tests/modules/site-content/cases.test.ts）が、スペースを取り除いて原文と一字ずつ比べる。
// - 社名「SHO-RISE」は 2026-12-18 のユーザーの指示（原文の「SHO-RISE MOTOR PROJECT」は使わない。本文の中の社名も「SHO-RISE 様」）。
// - 原文の見出しの「■」と「【】」は外す（同 §「確認したいこと」の 4）。「お客様」は原文のまま（サイトの「お客さま」に直さない）。
// - 期間はユーザーの回答（2026-12-18。CAS-16）。担当範囲は原文の「支援形態」の行で読む（ガイドライン §8.5）。
// - 3 件とも 2026-12-16 に掲載の許可が取れている（原文の注記）。'granted' の件だけが画面に出る（publishedCases）。
// 3 件とも会社ごとの個別の支援の実績で、「ComeGin の基盤を使っている会社」ではない。見せる側の文言でそう読まれないようにする（spec §9.1）。

/** 外部リンクが会社の公式サイトのときの名前 */
export const OFFICIAL_SITE_LABEL = "公式サイト";

/**
 * 外部リンク（行き先の URL・名前・種別を 1 つにまとめる。2026-12-20 のユーザーの修正 U5。U1 のレビューの Minor 1・2）。
 * 以前は url と urlLabel を別々の null 許容で持ち、「url はあるが名前が無い」件を型が防げなかった（一覧では名前の空のリンクになる）。
 * 公式サイトかどうかも、表示の名前（urlLabel === "公式サイト"）で決めていて、名前を言い換えると構造化データの about.url が黙って消えた。
 * 種別（kind）を名前と別に持ち、構造化データは kind だけを見る
 */
export interface CaseSite {
  /** 行き先の URL（会社のサイト・販売ページ・Instagram） */
  url: string;
  /** リンクの名前（行き先。括弧は付けない）。詳細と一覧が同じ名前を使う */
  label: string;
  /** official … 会社の公式サイト（構造化データの about.url に使う）。other … 会社の URL ではないページ（販売ページ・SNS） */
  kind: "official" | "other";
}

export interface CaseStudy {
  id: "keizu" | "egnity" | "sho-rise";
  /** 原文の社名（「様」を除く） */
  company: string;
  /** 業種 */
  industry: string;
  /** 所在地。原文にあるのはエグニティーの「三重県」だけ */
  location: string | null;
  /** 支援形態（担当範囲。「支援形態：」の後ろの文） */
  support: string;
  /** 導入事例の見出し（詳細の h1） */
  title: string;
  /** ■ 導入前の課題（「■ 」を外した見出しと本文） */
  challengeHeading: string;
  challenge: string;
  /** ■ ComeGin の支援内容（「■ 」を外した見出しと本文） */
  approachHeading: string;
  approach: string;
  /** ■ 導入後の成果・お客様の声 の本文 */
  outcome: string;
  /** 【お客様からのコメント】 */
  comment: string;
  /** ロゴ（media の case-logos のキー）。届いていない件は null（社名の文字で見せる） */
  logo: "keizu" | "sho-rise" | null;
  /**
   * 外部リンク（無ければ null）。2026-12-20 から、会社のサイトではないページ（販売ページ・Instagram）も入る。
   * 名前は会社の公式サイトなら OFFICIAL_SITE_LABEL、そうでなければ「Amazon の販売ページ」「Instagram」
   */
  site: CaseSite | null;
  /** 支援の期間（ガイドライン §8.5。CAS-16）。null の間は画面に出さない */
  period: string | null;
  permission: "granted" | "pending";
}

export const CASES: readonly CaseStudy[] = [
  {
    id: "keizu",
    company: "合同会社ケイズ",
    industry: "就労継続支援B型事業所の運営",
    location: null,
    support: "業務提携（Google サービス連携・業務システム構築）",
    title:
      "Google Apps Script (GAS) 連携により、Yahoo!オークションの商品ページ作成から出品までをシステム化",
    challengeHeading:
      "導入前の課題：出品作業の煩雑さと既存システムとのスムーズな連携",
    challenge:
      "就労継続支援B型事業所を運営されている合同会社ケイズ様では、事業の一環として行う Yahoo!オークションへの出品業務において、商品ページの作成から実際の出品手続きまでに多くの手間がかかっていました。また、業務効率化のための新システムを導入するにあたり、同社が保有する自社開発システムへ無理なく統合し、継続的に連携できる業務提携パートナーを必要とされていました。",
    approachHeading:
      "ComeGin の支援内容：GAS×Google サービスによる出品自動化と既存システム統合",
    approach:
      "ComeGin では業務提携パートナーとして、Google Apps Script (GAS) と各種 Google サービス（スプレッドシート等）を連携させ、商品情報の管理から Yahoo!オークションの商品ページ作成、出品業務までを一気通貫で自動化・システム化いたしました。さらに、構築した仕組みを同社の自社開発システムへ組み込むフェーズにおいても、お互いの開発体制や現場の状況に合わせて密に連携・協力を行いました。",
    outcome:
      "煩雑だった商品ページ作成と出品業務のシステム化を達成するとともに、自社開発システムへの組み込みもトラブルなく完了し、現場の運用を止めることなくスムーズなシステム移行を実現しました。",
    comment:
      "Yahoo!オークションの商品ページ作成から出品までをシステム化できました。自社開発のシステムに組み込む際も気兼ねなくご相談・ご協力いただくことができ、非常にスムーズな移行ができました。",
    logo: "keizu",
    site: { url: "https://keizub.com/", label: OFFICIAL_SITE_LABEL, kind: "official" },
    period: "2025年12月〜2026年9月",
    permission: "granted",
  },
  {
    id: "egnity",
    company: "株式会社エグニティー",
    industry: "物販事業",
    location: "三重県",
    support: "IT コンサルティング・業務自動化支援",
    title:
      "PC 上のブラウザ操作自動化により、物販事業における日々のリサーチ・出品業務の負担を大幅に軽減",
    challengeHeading: "導入前の課題：日々のルーチンワークによる業務負担の増大",
    challenge:
      "三重県を拠点に物販事業を展開されている株式会社エグニティー様では、事業運営に欠かせない「商品リサーチ」「仕入れ」「出品」といった日々の業務において、PC 上での手作業によるブラウザ操作が大きな負担となっていました。定型業務に多くの時間と労力が割かれることで、より付加価値の高いコア業務へリソースを集中させることが課題となっていました。",
    approachHeading:
      "ComeGin の支援内容：環境構築からの伴走とブラウザ操作の自動化",
    approach:
      "ComeGin では IT コンサルティングとして業務フローの整理を行い、PC 上での反復的なブラウザ操作を自動化する仕組みをご提案・構築いたしました。ツールの導入にあたっては、専門知識が必要な初期の「環境構築」の段階からお客様と足並みを揃えて一緒に作業を進め、現場で無理なく運用できるよう丁寧にサポートいたしました。",
    outcome:
      "日々のリサーチ・仕入れ・出品といった一連のブラウザ操作が自動化されたことで、日常的な業務負担を大きく軽減することができました。",
    comment:
      "環境構築の段階から一緒に行っていただいたおかげで、システム導入に対する不安もなく、安心して業務改善に取り組むことができました。日々のリサーチや仕入れ、出品にかかる作業負担が軽減され、大変助かっています。",
    logo: null,
    site: {
      url: "https://www.amazon.co.jp/s?k=E%26K726&ref=bl_dp_s_web_0",
      label: "Amazon の販売ページ",
      kind: "other",
    },
    period: "2025年9月〜2026年9月",
    permission: "granted",
  },
  {
    id: "sho-rise",
    company: "SHO-RISE",
    industry: "ドリフトシミュレーター体験施設の運営",
    location: null,
    support: "受託開発（3D モデリング・シミュレーター MOD 制作）",
    title:
      "地図データと Blender を活用し、実在の道路を「Assetto Corsa」の MOD として精密に再現",
    challengeHeading:
      "導入前の課題：体験価値と顧客満足度をさらに高めるオリジナルコースの実現",
    challenge:
      "本格ドリフトシミュレーター体験施設を運営されている SHO-RISE 様では、来店されるお客様によりリアルで没入感の高い走行体験を提供するため、既存のコースデータだけでなく「実際の道路環境」をシミュレーター上で再現したいというご要望をお持ちでした。",
    approachHeading:
      "ComeGin の支援内容：地図サービスからの 3D 再現と MOD 実装",
    approach:
      "ComeGin では受託開発として、地図サービスの情報をもとに 3DCG 制作ソフト「Blender」を用いて実際の道路環境を精密にモデリングいたしました。さらに、作成した 3D データをレーシングシミュレーター「Assetto Corsa（アセットコルサ）」上でスムーズに動作する MOD（拡張データ）として最適化し、施設システムへの導入までを一貫して担当いたしました。",
    outcome:
      "実際の道路環境を忠実に再現したオリジナル MOD を導入したことで、リアルな走行体験が可能となり、体験されたお客様からの反応も非常に良く、施設全体の顧客満足度向上に大きくつながりました。",
    comment:
      "実際の道路を Assetto Corsa の MOD として導入していただきました。リアルな走行感にお客様からの反応も非常に良く、顧客満足度の向上につながっています。",
    logo: "sho-rise",
    site: { url: "https://www.instagram.com/sho_rise_drift/", label: "Instagram", kind: "other" },
    period: "2026年8月〜2026年11月",
    permission: "granted",
  },
];

/** 原文の 3 つ目の段落の見出し（「■ 」を外したもの。CAS-14） */
export const OUTCOME_HEADING = "導入後の成果・お客様の声";
/** 原文のコメントの見出し（「【】」を外したもの。CAS-14） */
export const COMMENT_HEADING = "お客様からのコメント";

/** 会社と業種の行（原文の「合同会社ケイズ 様（業種：…）」の形。所在地があれば「 / 所在地：…」を足す） */
export function caseCompanyLine(c: CaseStudy): string {
  const where = c.location ? ` / 所在地：${c.location}` : "";
  return `${c.company} 様（業種：${c.industry}${where}）`;
}

/**
 * 外部リンクの名前（詳細・一覧とも同じ）。リンクの名前だけで行き先が分かる（「公式サイト」「Amazon の販売ページ」「Instagram」）。
 * 詳細では、社名と業種の文（caseCompanyLine。リンクにしない普通の文）の後ろに、別の要素として置く。一覧では各社の行（社名の見出しの下）に置く。外部リンクが無い件は null
 */
export function caseSiteLinkName(c: CaseStudy): string | null {
  return c.site?.label ?? null;
}

/** 外部リンクが会社の公式サイトか（構造化データの about.url に使えるか）。名前ではなく種別（kind）で決める */
export function caseHasOfficialSite(c: CaseStudy): boolean {
  return c.site?.kind === "official";
}

/** 支援形態の行（担当範囲。ガイドライン §8.5） */
export function caseSupportLine(c: CaseStudy): string {
  return `支援形態：${c.support}`;
}

/** 期間の行（CAS-16）。期間が無ければ null（出さない） */
export function casePeriodLine(c: CaseStudy): string | null {
  return c.period ? `期間：${c.period}` : null;
}

/** 実績の一覧（/cases/）と詳細（/cases/<id>/）の文言（文言の一覧 §8。CAS-03・04・12〜15） */
export const CASES_PAGE = {
  h1: "導入事例",
  lead: "ComeGin が会社ごとに個別にお受けした支援のうち、掲載の許可をいただいた 3件です。",
  /** 一覧の各項目から詳細へ（TOP-30 と同じ語） */
  readMoreLabel: "導入事例の全文を読む",
  /** 詳細の 3 つの章の名前（CAS-12〜14） */
  chapters: {
    challenge: "導入前の課題",
    approach: "ComeGin の支援内容",
    outcome: "導入後の成果",
  },
} as const;

/** 掲載許可が取れた件だけを、元の順のまま返す */
export function publishedCases(
  cases: readonly CaseStudy[] = CASES,
): readonly CaseStudy[] {
  return cases.filter((c) => c.permission === "granted");
}
