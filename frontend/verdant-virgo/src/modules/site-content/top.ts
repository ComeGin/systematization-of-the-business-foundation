// 画面 1 トップ（/）の文言。01-content-spec.md §4.1 の 1-1〜1-11（1-4d は 2026-10-13 に追加）。
// 1-2 ヘッダー・1-12 フッター・1-13 Cookie 同意バナーは layout と consent が持つ。
// 文言は仕様書から一字一句写す。和欧間の半角スペースは仕様書のまま（計画書 P-2）。
// 金額は pricing.ts から読む（このファイルに料金表の金額を書かない）。
// 「（準備中）」などの印は消さない。架空の社名・人名・数値を足さない。

import {
  CONSULTING_MIN_SESSIONS,
  CONSULTING_PRICE_PER_SESSION,
  DEVELOPMENT_FULL_PRICE,
  ENVIRONMENT_SETUP_PERIOD,
  ENVIRONMENT_SETUP_PRICE,
  MAINTENANCE_PRICE,
} from "./pricing";
import type { BreakableHeading } from "@/modules/marketing-ui";
import type { CtaId } from "./cta";
import type { PhotoKey } from "@/modules/media";
import type {
  CtaBannerCopy,
  CtaCopy,
  FaqSection,
  LinkCopy,
  SourceDlCopy,
  StepCopy,
} from "./services";

/** 料金表の「500,000円／月」から円の数（500000）を読む。読めなければ例外（黙って NaN を出さない） */
function yenOf(price: string): number {
  const match = /^([\d,]+)円/.exec(price);
  if (!match) throw new Error(`top.ts: 料金「${price}」から金額を読めません。`);
  return Number(match[1].replace(/,/g, ""));
}

/**
 * 約束の章の特大の数字 2 の金額（万円）。受託開発 3か月と保守 9か月の合計（料金表からの試算。2026-12-18 の Task 10C）。
 * 承認済みの文（promises.cards[0].body）の「285万円」と食い違ったら、ビルドを止める（料金を改めたら、文も承認を取り直す）
 */
const YEAR_TRIAL_MAN =
  (yenOf(DEVELOPMENT_FULL_PRICE) * 3 + yenOf(MAINTENANCE_PRICE) * 9) / 10_000;

/** Lucide のアイコン名（kebab-case）。部品側で lucide のコンポーネントに引き当てる */
export type LucideIconName = string;

export interface IconCardCopy {
  readonly icon: LucideIconName;
  readonly title: string;
  readonly body: string;
  /** 本文の直下の出典（Caption 12px、role/text-muted）。行ごとの配列 */
  readonly caption?: readonly string[];
}

const CONSULT_LABEL = "無料で相談する";

/**
 * 章の文言（2026-12-18 の Task 10。物語の作り直し。文言の一覧 docs/superpowers/specs/2026-12-16-story-scroll-copy.md の §1）。
 * label は「CHAPTER 0n / 0m — 」の後ろとヘッダーの進み具合に出す章の名前、heading は章の h2、bridge は h2 の下のつなぎの一文。
 */
export interface ChapterCopy {
  readonly label: string;
  readonly heading: string;
  readonly bridge?: string;
}

/** 実績の件数が入る文（掲載の許可をいただいた件数から作る。site-content/cases.ts の publishedCases）。件数は「3件」「3社」のように数字と単位を密着させる */
const casesCount = (count: number, unit: "件" | "社") => `${count}${unit}`;

export const TOP = {
  // 1-1 告知バナー（AnnouncementBanner。ヘッダーの上。閉じるボタンなし）
  announcement: {
    /** Desktop だけ。Mobile では省く */
    badge: "無料公開中",
    /** Desktop の本文（仕様書の 2 文を 1 行に続けて組む。AnnouncementBanner の Text は 1 つ） */
    desktopBody:
      "ComeGin が使っている基盤のソースコードを、無料で公開しています。構築の手順書も同梱しています。",
    /** Mobile の本文（1 行に収める短縮版） */
    mobileBody: "ソースコードと手順書を無料公開中",
    /** Link。Lucide / arrow-right を右に */
    cta: {
      label: "受け取る",
      ctaId: "dl_top_banner",
      target: { type: "anchor", hash: "#source-dl" },
    } satisfies CtaCopy,
  },

  // 1-3 ヒーロー
  hero: {
    /**
     * h1 の上の 1 行。JP/Small（14px / 400 / 1.75）、色 role/text-brand（リンクではないので下線なし）。
     * サイト全体でここ 1 か所だけ。14px なら Desktop・Mobile とも 1 行に収まる
     * （収まらないときだけ「現場の言葉と、／技術の言葉を。」で割る。GL §2.4）
     */
    tagline: "現場の言葉と、技術の言葉を。",
    // 見出しの指定改行（H-19）。Desktop「…、／1人分の予算で業務を変える。」、Mobile「…、／1人分の予算で／業務を変える。」
    h1: {
      text: "社内に IT 人材がいなくても、1人分の予算で業務を変える。",
      segments: [
        { text: "社内に IT 人材がいなくても、", breakAfter: "both" },
        { text: "1人分の予算で", breakAfter: "mobile" },
        { text: "業務を変える。" },
      ],
    } satisfies BreakableHeading,
    /** h1 の直後の本文（3 文）。Figma（42:2949）のとおり 1 文 1 段落で組む */
    body: [
      "足りないのは予算ではなく、予算を使って業務に合わせられる人です。",
      "ComeGin は人を雇わず、外部委託もせず、その 1人分を引き受けます。",
      "福祉と IT の両方の現場で培った、再現性の高い作り方でお応えします。",
      // 2026-12-18（GTM-03）: 4 文目。ポジショニングの主語「大阪府の中小企業」とペルソナ（経営者）に合わせた
      "大阪を拠点に、中小企業の経営者の方と一緒に進めます。",
    ],
    /** 主。Primary / Large。Mobile は全幅で上 */
    primaryCta: {
      label: CONSULT_LABEL,
      ctaId: "consult_top_hero",
      target: { type: "contact" },
    } satisfies CtaCopy,
    /** 副。Ghost / Large、Lucide / download を左に */
    secondaryCta: {
      label: "ソースコードを無料 DL",
      ctaId: "dl_top_hero",
      target: { type: "anchor", hash: "#source-dl" },
    } satisfies CtaCopy,
    /** ボタンの下の小さい文字 */
    note: "相談は無料です。しつこい営業はいたしません。",
    /** 写真（右側。4:3）。Mobile は本文の下。写真と alt は media モジュールの PHOTOS（2026-10-14 に画像枠から差し替え） */
    photo: "workOfficeWheelchair" satisfies PhotoKey,
    /** 章の名前（TOP-02）。入口はアトリエの場所で、h2 を持たない（h1 がこの章の見出し） */
    chapterLabel: "入口",
    /**
     * 入口の最後の帯（GTM-05）。ComeGin が支援した会社のロゴ（alt は社名）と、導入事例の一覧へのリンク。動きは付けない。
     * 掲載の許可をいただいた実績がある間だけ出す（件数は publishedCases から）
     */
    proof: {
      text: (count: number) => `ComeGin が支援した ${casesCount(count, "社")}`,
      link: { label: "導入事例を見る", href: "/cases/" } satisfies LinkCopy,
    },
  },

  // 1-4a 業務理念と、それを実現する 5つの方法。Desktop は 3 列 ＋ 2 列（上段 1〜3、下段 4〜5）、Mobile 1 列
  // 2026-12-18（Task 10）: 章 03「ComeGin の理念」。h2 の上の 1 行「ComeGin の業務理念」は消した（TOP-05。章の名前が同じ役を持つ）
  philosophy: {
    chapter: {
      label: "ComeGin の理念",
      // h2 は業務理念のまま（TOP-06）。章の見出しは改行の指定を持たない（StoryChapter の h2 は 1 つの文）
      heading: "社内に IT 人材がいなくても、1人分の予算で実現する業務改善。",
      // GTM-02（TOP-07 に代わる）。困りごとの後に置くので、困りごとから理念へつなぐ
      bridge: "3つの困りごとに、ComeGin は冒頭の一文と同じ業務理念で応えます。",
    } satisfies ChapterCopy,
    /** 創業計画書 第1項の業務理念と一字一句同じ（句点まで） */
    // 見出しの指定改行（H-19）。Desktop「…、／1人分の予算で実現する業務改善。」、Mobile「…、／1人分の予算で実現する／業務改善。」
    heading: {
      text: "社内に IT 人材がいなくても、1人分の予算で実現する業務改善。",
      segments: [
        { text: "社内に IT 人材がいなくても、", breakAfter: "both" },
        { text: "1人分の予算で実現する", breakAfter: "mobile" },
        { text: "業務改善。" },
      ],
    } satisfies BreakableHeading,
    lead: "この業務理念を、次の 5つの方法で実現します。",
    cards: [
      {
        icon: "user-round-check",
        title: "人を雇いません",
        body: "外部委託もしません。要件定義から運用保守まで、すべての責任を ComeGin が一人で負います。",
      },
      {
        icon: "repeat",
        title: "再現性の高い作り方",
        body: "福祉と IT の両方の現場経験から、聞き取りから定着までを同じ手順で繰り返せる形にしています。",
      },
      {
        icon: "coins",
        title: "採掘への協力を、ポイントで還元",
        body: "公開しているソースコードの利用者が、希望した場合だけ、サーバの余った処理能力で暗号資産の採掘に協力できます。協力分は、ご発注の代金に使えるポイントで還元します（準備中）。いつでも止められます。",
      },
      {
        icon: "gift",
        title: "自社のシステムは、無料で公開",
        body: "ComeGin が自社で開発したシステムは、ソースコードを無料で公開します。お客さまのために開発したシステムは、公開しません。",
      },
      {
        // kit に無ければ天秤・上限を表す近いアイコンで代える（§4.1 の 1-4a）
        icon: "scale",
        title: "利益は 1人分まで",
        body: "代表 1人が暮らし、事業を続けられるだけの利益を上限にします。それを超える見込みが立ったら、新しいご契約の価格を下げ、無料で公開するシステムの開発に回します。",
      },
    ] satisfies readonly IconCardCopy[],
  },

  // 1-4b こんなことが起きていませんか。Desktop 3 列、Mobile 1 列
  // 3 枚はサービスと 1 対 1（カード 1 ＝ 受託開発、2 ＝ 環境構築、3 ＝ コンサル）
  // 2026-12-18（Task 10）: 章 02「困りごと」。見出しを章の h2 に改めた（TOP-09。旧「こんなことが起きていませんか」）
  // 2026-12-18 09:31（ユーザーの指示）: 困りごとを「IT 人材がいない・外に頼むと高い・相談相手がいない」に替えた
  //   （文言の一覧 §1.3 の PRB-01〜05。09:37 にユーザーが承認）。
  //   旧: h2「現場の時間を取っているのは、たとえば次の 3つです」（TOP-09）、カード「二度書き・電話の問い合わせ・相談相手」
  problems: {
    chapter: {
      label: "困りごと",
      heading: "社内に IT 人材がいない。外に頼むと高い。",
      bridge: "人も予算も足りないまま、業務の改善が後回しになっています。",
    } satisfies ChapterCopy,
    cards: [
      {
        icon: "user-round-x",
        title: "社内に、IT を任せられる人がいない",
        body: "業務に合わせて仕組みを直せる人が、社内にいません。採用しようにも、誰を選べばよいかを判断できる人がいません。",
      },
      {
        icon: "banknote",
        title: "外に頼むと、費用が高くつく",
        body: "開発会社に頼むと、人月の単価と体制の費用が価格に乗ります。小さな改善を頼みたいだけでも、見積もりが大きくなりがちです。",
      },
      {
        icon: "message-circle-question",
        title: "何から始めればよいか、相談できる相手がいない",
        body: "どこに時間がかかっているのか、何から直せばよいのかを、一緒に考える相手が社内にも社外にもいません。",
      },
    ] satisfies readonly IconCardCopy[],
  },

  // 1-4c 選ばれる理由（画面の見出しは「ComeGin がお約束すること」）。Desktop 3 列 ×2 段、Mobile 1 列
  // カード群の直下に TAX_NOTE（カード 1 が料金からの金額を出すため）
  // 2026-12-18（Task 10）: 章 04「約束」。1-4c と 1-4d を 1 つの章に入れ、今の見出しは h3 に下げた（TOP-14・TOP-15）
  promises: {
    chapter: {
      label: "約束",
      heading: "費用と進め方と辞め方を、ComeGin は先にお約束します",
      bridge: "3つの困りごとを直す前に、ComeGin が守ることをお伝えします。",
    } satisfies ChapterCopy,
    /** 章の中の見出し（h3。TOP-14） */
    heading: "ComeGin がお約束すること",
    lead: "費用、進め方、成果物の扱いについて、次の 6つをお約束します。",
    cards: [
      {
        icon: "wallet",
        title: "IT 人材 1人分より、低い予算で",
        // 516.6万円は統計からの算出値、285万円は料金表からの試算（料金表の 1 行ではないので数字のまま置く）
        body: "IT 人材を 1人雇うと、年収だけで平均 516.6万円かかります。たとえば受託開発 3か月と保守 9か月なら、ComeGin は 1年で 285万円（税込）です。",
        caption: [
          "出典: 厚生労働省「令和6年賃金構造基本統計調査」（ソフトウェア作成者・企業規模 10〜99人）",
          "年収は月の給与の 12か月分と年間賞与の合計で、法定福利費と採用費は含みません。",
          "285万円は、ComeGin の料金表からの試算です。",
          `受託開発 ${DEVELOPMENT_FULL_PRICE} × 3か月と、保守 ${MAINTENANCE_PRICE} × 9か月の合計です。`,
        ],
      },
      {
        icon: "map-pin",
        title: "現場に伺ってから作ります",
        body: "現場に伺って業務を観察し、現場とのずれが少ないシステムを作ります。",
      },
      {
        icon: "ruler",
        title: "効果を、数字でお見せします",
        body: "現場で実際に使って効果を確かめ、導入の後もヒアリングで使われ方を見守ります。業務時間などの数字と現場の声の両方で評価し、システムを改善します。",
      },
      {
        icon: "key-round",
        title: "契約が終わっても、使い続けられます",
        body: "開発したシステムの著作権は、代金のお支払いを確認した時点でお客さまに譲渡します。ほかの開発会社や社内に、そのまま引き継げます。",
      },
      {
        icon: "target",
        title: "受託開発は、常に 1社だけ",
        body: "同時にお受けする受託開発は 1社だけです。その 1社に、ComeGin の稼働を集中させます。",
      },
      {
        icon: "handshake",
        title: "使い方の設計まで、伴走します",
        body: "ComeGin が自社で使う事業経営基盤を、無償でお使いいただけます。マーケティングから事業管理まで、使い方の設計をご一緒します。",
      },
    ] satisfies readonly IconCardCopy[],
    /**
     * 特大の数字（KeyFigure。2026-12-18 の Task 10C。見出しは TOP-38・TOP-39〈16:13 にユーザーが承認〉）。
     * 比べる印は付けない。その下に cards[0] の文と出典の注記（caption）をそのまま置く。285万円は料金表の定数から作る
     */
    figures: [
      { label: "IT 人材 1人の年収（平均）", value: "516.6", unit: "万円" },
      {
        label: "ComeGin に 1年任せた場合の試算（税込）",
        value: String(YEAR_TRIAL_MAN),
        unit: "万円",
      },
    ],
    /** 章の最後の CTA（GTM-06。Ghost の小さいボタン。物語の途中で足す CTA はこの 1 つだけ） */
    cta: {
      label: "約束の中身を、無料相談で確かめる",
      ctaId: "consult_top_promises",
      target: { type: "contact" },
    } satisfies CtaCopy,
  },

  // 1-4d 体験の約束（2026-10-13 に新設。創業計画書 第3項「体験の約束」の 3 つの軸）。Desktop 3 列、Mobile 1 列
  // 1-4c（バリュープロポジション）とは別の表なので、カードを混ぜない。裏付けの数字は画面に出さない（§4.1 の 1-4d）
  experience: {
    /** h2 の上の 1 行。JP/Small、色 role/text-brand（1-4a の小見出しと同じ組み方） */
    eyebrow: "体験のお約束",
    // 創業計画書 第3項の一言を句点なしでそのまま。Desktop「…見え、／使い始めて迷わず、辞めるときに困らない」、
    // Mobile「…見え、／使い始めて迷わず、／辞めるときに困らない」
    heading: {
      text: "買う前に値段と効果が見え、使い始めて迷わず、辞めるときに困らない",
      segments: [
        { text: "買う前に値段と効果が見え、", breakAfter: "both" },
        { text: "使い始めて迷わず、", breakAfter: "mobile" },
        { text: "辞めるときに困らない" },
      ],
    } satisfies BreakableHeading,
    lead: "ご契約の前から、使っている間、辞めるときまで。お客さまがそれぞれの場面で経験することを、先にお約束します。",
    cards: [
      {
        icon: "door-open",
        title: "辞め方を、契約の前に決めておきます",
        body: "解約の条件と、解約のときにお渡しするものを、見積書と契約書に書きます。お渡しするのは、ソースコード、CSV などの標準形式のデータ、手順書、設定情報です。違約金はいただきません。料金を改定しても、締結済みのご契約には適用しません。",
      },
      {
        icon: "smartphone",
        title: "新しいアプリを、覚えなくて済みます",
        body: "LINE や Excel、紙の帳票など、現場がいま使っているものを入口にして、その裏に仕組みを作ります。新しい画面を足すときは、現場で使っている言葉を、そのまま画面の言葉にします。",
      },
      {
        icon: "accessibility",
        title: "障がいのある方も、同じ画面で働けます",
        body: "受託開発の要件定義〜運用保守のプランで納品する画面は、ウェブアクセシビリティの規格に沿って作ります。JIS X 8341-3:2016 の適合レベル AA を標準の仕様とし、追加の料金はいただきません。",
      },
    ] satisfies readonly IconCardCopy[],
  },

  // 章 05「解決できる理由」（2026-12-18 09:31 のユーザーの指示で新設。文言の一覧 §1.3 の RSN-02〜08。09:37 にユーザーが承認）。
  // 約束の章とスキームの章の間に置き、続く 2 章（スキーム・システム）への橋にする
  reasons: {
    chapter: {
      label: "解決できる理由",
      heading: "業種を問わず解決できるのは、スキームから作るからです",
      bridge: "続く 2つの章では、ComeGin が自分の事業のために作ったスキームとシステムをお見せします。",
    } satisfies ChapterCopy,
    lead: "ComeGin は、お客さまへのヒアリングをもとに要件定義（スキーム）を作り、その上に仕組み（システム）を構築します。業務の形から作るので、業種を問わずお応えできます。",
    cards: [
      {
        icon: "clipboard-list",
        title: "スキーム：お話を伺い、要件を決める",
        body: "現場の業務と、この先どうなってほしいかを伺い、要件定義として書き起こします。",
      },
      {
        icon: "workflow",
        title: "システム：要件の上に、仕組みを作る",
        body: "決めた要件に合わせて、仕組みを構築します。現場がすでに使っている道具を、入口にします。",
      },
      {
        icon: "building-2",
        title: "業種が違っても、同じ進め方で",
        body: "就労継続支援B型事業所、物販事業、ドリフトシミュレーター体験施設。3件の導入事例は、業種も支援の形も異なります。",
      },
    ] satisfies readonly IconCardCopy[],
  },

  // 1-5 仕組み。Desktop は 3 列 ＋ 2 列（段の中は arrow-right）、Mobile 縦 1 列（arrow-down）
  // 2026-12-18（Task 10）: 章 05「スキーム」。つなぎの文は h2 の上から h2 の下へ移した（TOP-18。文は変えない）
  loop: {
    chapter: {
      label: "スキーム",
      heading: "観測から検証までを、ひとつのループに",
      bridge: "ComeGin が自分の事業で回している仕組みを、そのままお渡しします。",
    } satisfies ChapterCopy,
    lead: "ComeGin の事業経営基盤は、次の 5つのステップを繰り返します。AI エージェントが観測と改善案の下書きを担います。採用するかどうかは人が決めます。ここは自動化しません。",
    steps: [
      {
        title: "観測",
        body: "検索順位、流入、問い合わせ、表示速度などのデータを、毎日決まった範囲で集めます。",
      },
      {
        title: "提案",
        body: "AI エージェントが、観測結果から改善案を下書きします。根拠のデータと、元に戻す手順を添えます。",
      },
      {
        title: "承認",
        body: "改善案を採用するかどうかは、人が決めます。この判断は自動化しません。",
      },
      {
        title: "反映",
        body: "承認された改善だけを、サイトの記事や問い合わせの導線に反映します。",
      },
      {
        title: "検証",
        body: "反映からおよそ 30日後に効果を測り、その結果を次の改善の根拠にします。",
      },
    ] satisfies readonly StepCopy[],
    /** 約束の枠（Card。面は白 ＋ border） */
    guardrails: {
      heading: "暴走させないための、設計上の約束",
      items: [
        "記事の公開や配信など、外部に出る操作は人が行います。",
        "1か月に反映する改善は 3件まで。どの変更が効いたのかを後から説明できるようにします。",
        "SEO の品質スコアが基準を下回ったら、改善の反映を止めます。",
        "すべての改善案に、元に戻す手順を先に書きます。",
      ],
    },
  },

  // 1-6 使うツール（Badge Outline ×10 を折り返して並べる。ロゴは使わない）
  // 2026-12-18（Task 10）: 章 06「システム」（TOP-20。旧見出し「使うツール」）
  tools: {
    chapter: {
      label: "システム",
      heading: "システムを支える、10 のツール",
      bridge: "ループを回すための仕組みも、隠さずにお見せします。",
    } satisfies ChapterCopy,
    lead: "用途ごとに実績のあるツールを組み合わせ、データの正本を用途ごとに 1つに決めてつなぎます。",
    badges: [
      "Astro（サイト）",
      "Strapi（CMS）",
      "Mautic（MA）",
      "Google アナリティクス（アクセス解析）",
      "PostHog（行動分析・AB テスト）",
      "Chatwoot（チャット）",
      "n8n（ワークフロー）",
      "OpenSEO（検索市場調査）",
      "Google Search Console",
      "Lighthouse CI（品質監査）",
    ],
  },

  // 1-7 サービス。カードの中身は services.ts の SERVICE_CARDS（2-4 と共有）。Desktop 2 列 ×2 段、Mobile 1 列
  // カード群の直下に TAX_NOTE
  // 2026-12-18（Task 10）: 章 07「サービス」（TOP-23。旧見出し「サービス」）
  services: {
    chapter: {
      label: "サービス",
      heading: "ComeGin との関わり方は、4つあります",
      bridge: "どこまでを ComeGin に任せるかは、お客さまが選べます。",
    } satisfies ChapterCopy,
    // 仕様書の 2 文を、Figma（42:3143）のとおり 1 段落に続けて組む
    lead: "自分で立ち上げたい方から、作り込みと運用まで任せたい方まで、4つの関わり方があります。人がいない、頼むと高い、相談できる相手がいない。この 3つに、それぞれ対応します。", // 2 文目は PRB-06（2026-12-18 09:31。09:37 に承認。旧「二度書き、問い合わせの記録、相談相手。」）
    /** 環境構築のカードの「ソースコードを無料 DL」の cta_id（サービス一覧は dl_services_card） */
    sourceDlCtaId: "dl_top_card" satisfies CtaId,
    /** セクション末尾のリンク（CTA ではない） */
    pricingLink: {
      label: "料金の一覧を見る",
      href: "/pricing/",
    } satisfies LinkCopy,
  },

  // 1-8 導入事例。2026-12-18（Task 10）: 章 08「ComeGin が支援した現場」。ダミーの枠（ロゴ枠・お客さまの声・数値の「—」）と「準備中」の印を外し、
  // 掲載の許可をいただいた実績（site-content/cases.ts の publishedCases）だけを出す。0 件のあいだは章ごと出さない（TOP-25〜31）
  cases: {
    chapter: (count: number): ChapterCopy => ({
      label: "ComeGin が支援した現場",
      heading: `掲載の許可をいただいた、${casesCount(count, "件")}の導入事例`,
      bridge: "サービスの中身は、実際にお受けした支援でご確認ください。",
    }),
    lead: (count: number) =>
      `${casesCount(count, "件")}とも、ComeGin が会社ごとに個別にお受けした支援です。業種も支援の形も、それぞれ異なります。`,
    /** 各カードから /cases/<id>/ へ（TOP-30） */
    readMoreLabel: "導入事例の全文を読む",
    /** 章の最後から /cases/ へ（TOP-31） */
    listLink: { label: "導入事例の一覧を見る", href: "/cases/" } satisfies LinkCopy,
  },

  // 2026-12-18（Task 10）: 章 09「相談」。1-9 無料 DL・1-10 よくある質問・1-11 CTA バナーを入れ、3 つの見出しは h3 に下げた（TOP-35）
  consult: {
    chapter: {
      label: "相談",
      heading: "次の一歩は、オンラインの無料相談です",
      bridge: "ComeGin に相談する道と、ご自身で始める道の 2つがあります。",
    } satisfies ChapterCopy,
    /** 章の最初の代表のカード（GTM-11）。写真は media の memberKamegin。年数は創業計画書 第2項から */
    representative: {
      photo: "memberKamegin" satisfies PhotoKey,
      name: "亀谷 銀大",
      lines: [
        "ご相談を受けるのは、代表の亀谷 銀大です。",
        "システムエンジニアとして 6年、介護の現場に入る技術者として 1年7か月、業務のシステムを作ってきました。AWS Certified Solutions Architect – Professional を取得しています。",
      ],
      // # の前にスラッシュ（/about/ が正。トレイリングスラッシュの URL。2026-11-04）
      link: { label: "代表の経歴を見る", href: "/about/#about-career" } satisfies LinkCopy,
    },
  },

  // 1-9 無料 DL ブロック（控えめ版。id="source-dl"）。トップ専用の文言（サービス一覧・料金・環境構築の中立版は 2026-10-18 にやめた）
  // 2026-10-18 にユーザー判断で、メールのフォームをやめて「ソースコードを無料 DL」の CTA（zip のダウンロード ＋ 無料相談のフォームへの遷移）にした。
  // 部品は source-dl の SourceDlBlock。手順書は zip に同梱している（setup/README.md）
  sourceDl: {
    // 本文は Figma（42:3791）のとおり 1 文ずつ行を分けて組む
    copy: {
      title: "自分の手で立ち上げたい方へ、ソースコードを無料で公開しています",
      body: [
        "公開しているのは、ComeGin が自分の事業で使っている基盤一式です。",
        "構築の手順書も、ソースコードに同梱しています。",
        `構築を任せたい場合は、環境構築サービス（${ENVIRONMENT_SETUP_PRICE}・${ENVIRONMENT_SETUP_PERIOD}、税込）もご利用いただけます。`,
      ],
    } satisfies SourceDlCopy,
    buttonLabel: "ソースコードを無料 DL",
    note: "押すとダウンロードが始まり、無料相談のフォームが開きます。構築でお困りのことは、そのままご相談ください。",
    repositoryLinkLabel: "ソースコードを見る（GitHub）",
    ctaId: "dl_top_section" satisfies CtaId,
  },

  // 1-10 よくある質問（最初の 1 件だけ開いた状態）
  faq: {
    heading: "よくある質問",
    items: [
      {
        question: "ソースコードは本当に無料ですか？",
        answer:
          "はい。ComeGin が自社で開発したシステムは、ソースコードを無料で公開しています。お客さまのために開発したシステムは公開しません。構築の手順書も、ソースコードに同梱しています。ご自身での構築が難しい場合は、環境構築サービスをご利用ください。",
      },
      {
        question: "AI が勝手にサイトを書き換えることはありませんか？",
        answer:
          "ありません。AI エージェントが行うのは、観測、改善案の作成、記事の下書きまでです。記事の公開や配信など外部に出る操作は、人が承認してから行います。",
      },
      {
        question: "料金は税込ですか？",
        answer: "はい。表示価格はすべて税込です。",
      },
      {
        question: "業務提携の対象を教えてください",
        answer:
          "福祉・介護・教育事業を行う中小企業、社会福祉法人、非営利団体の皆さまです。開発の費用はレベニューシェアで回収する計画を、ご相談のうえ個別に決めます。",
      },
      {
        question: "採掘への協力は必須ですか？",
        answer:
          "いいえ。無料で公開しているソースコードをお使いの方が、ご希望の場合だけ有効にできます。有効にしない限り、採掘は行いません。いつでも止められます。還元するポイントはご発注の代金にだけ使え、譲渡や換金はできません。開始は準備中です。",
      },
      {
        question: "無料相談では何をしますか？",
        // 2026-11-20 に改訂（無料相談 ＝ オンラインで 30分から1時間。現場訪問はご契約の前に別の日）。faq-export を通じて FAQ ボットの回答にもなる
        answer:
          "オンラインで 30分から1時間ほど、いまの業務がこの先どのようになってほしいかを伺います。ご相談の内容は、まだあいまいなままで構いません。業務提携や請負の案件のご相談も受け付けています。ご契約の前には、ComeGin が現場を訪問し、実際の業務の内容や課題を伺ったうえで、ご提案資料をご用意します。現場訪問の料金は、交通費だけをいただきます。",
      },
      // 2026-12-18（Task 10。GTM-07〜09）: 反論への返事を 3 つ足した。faq-export を通じて FAQ ボットの回答にもなる（id は top-7〜9）
      {
        question: "1人の会社に頼んで、大丈夫ですか？",
        answer:
          "納品したシステムは、著作権ごとお客さまに譲渡し、ソースコードと手順書もお渡しします。ComeGin との契約が終わっても、ほかの開発会社や社内で引き継げます。設計は、AWS Solutions Architect – Professional の水準で行います。",
      },
      {
        question: "いま使っているシステムやベンダーがあっても、頼めますか？",
        answer:
          "はい。いまのシステムを置き換えるのではなく、いまのシステムでは吸収できない個別の業務から始めます。",
      },
      {
        question: "まず小さく試せますか？",
        // 金額は pricing.ts の定数から（このファイルに金額を書かない）
        answer: `はい。ソースコードの無料 DL のほか、${ENVIRONMENT_SETUP_PRICE}の環境構築や、1回 ${CONSULTING_PRICE_PER_SESSION}のコンサル（${CONSULTING_MIN_SESSIONS}）から始められます。`,
      },
    ],
  } satisfies FaqSection,
  /** 1-10 で最初から開いておく項目の添字 */
  faqDefaultOpenIndex: 0,

  // 1-11 CTA バナー（主 CTA。Desktop は見出しと本文が左・ボタンが右、Mobile は縦積みでボタン全幅）
  banner: {
    title: "どこに時間がかかっているかを、一緒に数えます",
    // 2026-12-18（TOP-36）: 2026-11-20 の流れ（無料相談はオンライン、現場訪問はご契約の前）に合わせた。旧「現場に伺い、業務時間を数えるところから始めます。相談は無料です。」
    body: "オンラインの無料相談で、いまの業務を伺います。現場に伺うのは、ご契約の前です。",
    cta: {
      label: CONSULT_LABEL,
      ctaId: "consult_top_banner",
      target: { type: "contact" },
    },
  } satisfies CtaBannerCopy,
} as const;

// 約束の章の特大の数字（料金表からの試算）と、承認済みの文の金額が食い違っていないか（ビルドのときに確かめる）
if (!TOP.promises.cards[0].body.includes(`${YEAR_TRIAL_MAN}万円`)) {
  throw new Error(
    `top.ts: 料金表からの試算 ${YEAR_TRIAL_MAN}万円 が、約束のカード 1 の文と食い違っています。`,
  );
}
