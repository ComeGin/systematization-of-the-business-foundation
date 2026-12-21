// motion モジュールの型（契約）。計画書の「インタラクションデザイン」と動きの規則 1〜8。
// 文言の既定値は持たない（03-handoff.md H-16）。文言は site-content から渡す。
import type { PhotoKey } from "@/modules/media";
import type { BreakableHeading } from "@/modules/marketing-ui";

/** MotionNav に渡すナビの項目。current は layout の currentState() の値をそのまま渡す */
export interface MotionNavLink {
  label: string;
  href: string;
  /** そのページなら 'page'、配下のページなら 'true'（aria-current の値） */
  current?: "page" | "true";
}

export interface MotionNavProps {
  links: MotionNavLink[];
  /** nav のランドマークの名前（既存の「メイン」） */
  label: string;
  /**
   * false なら水和しない（SSR と同じ印の静的な <nav> だけを出し、React も形の動きも読まない）。
   * quiet のページ（規約・ポリシー。以前の C〈none〉）のヘッダーで使う（R20）。既定は true（Desktop だけ水和）
   */
  interactive?: boolean;
}

/** MorphGallery の 1 枚（横に拭き取って切り替える。2026-12-20）。写真は media の PHOTOS から選び、label は見えるラベル（ラジオの名前） */
export interface MorphGalleryItem {
  photo: PhotoKey;
  label: string;
}

export interface MorphGalleryProps {
  items: MorphGalleryItem[];
  /** ラジオのグループの名前にする見出しの id（新しい文言を足さない） */
  labelledby: string;
  class?: string;
}

export interface MotionBlobsProps {
  /** MotionPause の名前（動いている間）。文言は site-content から */
  pauseLabel: string;
  /** MotionPause の名前（止まっている間） */
  resumeLabel: string;
  /** 一時停止のボタンの対象名（site-content の MOTION_PAUSE_TARGETS.cta） */
  pauseTarget: string;
  /**
   * true のとき、自前の一時停止のボタンを出さず、最寄りの [data-motion-paused]（CTA バナーの aside。CtaGlow の MotionPauseFor が付け外しする）に従って止まる。
   * A の CTA は CtaGlow のボタン 1 つで光の縁と粒の両方を止めるため。B の CTA は渡さない（今までどおり粒のボタン）
   */
  externalPause?: boolean;
  class?: string;
}

/**
 * MotionPauseFor。target の id の要素に data-motion-paused="true"|"false" を付け外しする一時停止ボタン。
 * 5 秒を超えて自動で動く部品を包む要素に id を付け、その id を target に渡す。
 */
export interface MotionPauseForProps {
  /** 止める対象の要素の id（# は付けない） */
  target: string;
  /** sessionStorage のキー（部品ごとに別。例: motion:globe） */
  storageKey: string;
  /** 動いている間の名前。文言は site-content の MOTION_PAUSE */
  pauseLabel: string;
  /** 止まっている間の名前 */
  resumeLabel: string;
  /** 置く面。dark は反転面（navy.700）の上 */
  tone?: "light" | "dark";
  /** 対象名（MotionPause の target。sr-only で名前に足す。site-content の MOTION_PAUSE_TARGETS）。target（要素の id）とは別 */
  targetName?: string;
  class?: string;
}

/**
 * ヒーローの h1。文字を CSS 3D で奥へ押し出す（React Bits の DepthText。2026-12-18 の Task 9B）。
 * heading を渡すと区間（segments）ごとに <span> にし、改行の出し分けも HeadingLines と同じ。渡さないと slot の見出しをそのまま押し出す。
 */
export interface HeroHeadingProps {
  level: "h1";
  /** 改行位置の指定がある見出し（BreakableHeading） */
  heading?: BreakableHeading;
  id?: string;
  class?: string;
}

/**  3D のカード（React Bits の TiltedCard）。slot に 1 枚のカードを置く。ポインターで傾いて浮き、キーボードのフォーカスでは傾けず浮く */
export interface Tilt3dProps {
  /** 傾きの最大（度）。既定 8 */
  maxDeg?: number;
  class?: string;
}

/**
 *  3D Marquee（トップ 1-6「使うツール」）。今の文字のバッジを、傾いた面に 3 本の流れで見せる。
 * 読み上げ用の一覧（<ul>）を 1 つだけ持ち、流れる複製は aria-hidden かつ inert。ロゴは足さない。
 */
export interface ToolMarqueeProps {
  /** バッジの文字（site-content の TOP.tools.badges をそのまま渡す） */
  items: readonly string[];
  /** MotionPause の名前（動いている間）。文言は site-content の MOTION_PAUSE */
  pauseLabel: string;
  /** MotionPause の名前（止まっている間） */
  resumeLabel: string;
  /** 一時停止のボタンの対象名（site-content の MOTION_PAUSE_TARGETS.marquee） */
  pauseTarget: string;
  class?: string;
}

/** ピンのカード。slot に 1 枚のカードを置く。hover とフォーカスでカードが奥へ倒れ、上にピンが立つ（CSS）。中のカードは TiltedCard でポインターに傾く */
export interface Pin3dProps {
  class?: string;
}

/**  Stats Sections。slot に StatCard 群を置く（grid の class は呼び出し側が渡す）。カードが画面に入ると順に現れ、値の下の罫が引かれる */
export interface StatRowProps {
  class?: string;
}

/** 送信の状態。失敗は 'idle' に戻す（形はチェックにしない。読み上げは既存の Alert に任せる） */
export type SendStatusState = "idle" | "sending" | "done";

/** ボタンの中に置く形だけの部品（aria-hidden）。Spinner と差し替える */
export interface SendStatusMarkProps {
  state: SendStatusState;
  className?: string;
}

/** ボタンの外に置く sr-only の role="status"。送信中だけ 1 回読ませる（done は読まない） */
export interface SendStatusAnnouncerProps {
  state: SendStatusState;
  /** 既存の「送信中…」（CONSULT_TEXT.submitting など） */
  sendingText: string;
}

/**
 *  3D Globe（サービス一覧の導入ヒーロー。「大阪の現場から」）。日本が正面の地球儀が、大阪を軸に左右へゆっくり振れ、大阪にだけ脈打つ輪が広がる。
 * 弧は出さない（販売先は大阪府内で、どこへ弧を伸ばしても事実に反する）。装飾なので canvas は aria-hidden。
 * Mobile・reduced-motion・WebGL なし・JS なしは静止画（日本が正面の図）のまま。
 */
export interface GlobeOsakaProps {
  /** MotionPause の名前（動いている間）。文言は site-content の MOTION_PAUSE */
  pauseLabel: string;
  /** MotionPause の名前（止まっている間） */
  resumeLabel: string;
  /** 一時停止のボタンの対象名（site-content の MOTION_PAUSE_TARGETS.globe） */
  pauseTarget: string;
  class?: string;
}

/**
 *  Reveal。画面に入るとき 16px 下から上がってくる（CSS の scroll-driven animation だけ。JS を読まない）。
 * opacity は触らない（画面の外にある間も文字が 100% の濃さ。axe のコントラスト検査に落ちない）。ヒーローの h1・本文には使わない。
 * 対応していないブラウザ・reduced-motion・印刷では静止。as 以外の属性（aria-labelledby など）はそのまま根の要素に渡す。
 */
export interface RevealProps {
  /** 根の要素。既定 div */
  as?: "div" | "li" | "article" | "section";
  /** 隣り合う要素の遅れの段（0〜3）。step × 80ms 相当だけ、現れ始めを遅らせる */
  step?: 0 | 1 | 2 | 3;
  class?: string;
}

/**
 * 数え上げ。最終値を見える文字として HTML に入れ（読み上げはこれだけ）、画面に入ったとき 1 回だけ、aria-hidden の重ねた数字が 0 から最終値まで上がる。
 * 数え上げの時間は --motion-duration-large の 2 倍。JS が無い・遅い・reduced-motion のときは最終値のまま。
 */
export interface CountUpProps {
  /** 最終値の文字（"72.2%"。数字の部分だけが動き、小数の桁と単位を保つ） */
  value: string;
  class?: string;
}

/**
 *  CTA バナーの光の縁と粒（装飾）。CTABanner の slot="decoration" に、MotionBlobs と並べて置く。
 * 一時停止のボタンは CtaGlow が 1 つだけ持ち（storageKey は MotionBlobs と共有の motion:cta-blobs）、光の縁・粒・MotionBlobs の粒をまとめて止める。
 * 動くのは md 以上で、reduced-motion でなく、JS が使えるときだけ（止める手段のボタンが水和して出るまで動き始めない）。
 */
export interface CtaGlowProps {
  /** MotionPause の名前（動いている間）。文言は site-content の MOTION_PAUSE */
  pauseLabel: string;
  /** MotionPause の名前（止まっている間） */
  resumeLabel: string;
  /** 一時停止のボタンの対象名（site-content の MOTION_PAUSE_TARGETS.cta） */
  pauseTarget: string;
  /** 止める対象（CTA バナーの aside）の id。CTABanner の id と同じにする。既定 cta-banner */
  bannerId?: string;
  class?: string;
}

/**
 * ブログ記事の目次の「いまここ」。画面の上の方にある見出しに対応する目次の項目へ aria-current="location" を付け外しする。
 * LegalToc に trackCurrent を渡した目次（[data-toc-track]）が相手。ids は目次の項目の id（見出しの id）。
 */
export interface TocTrackerProps {
  ids: readonly string[];
}

// ── React Bits の部品の包み（2026-12-17 の Task 9。vendor/react-bits/README.md の表）─────────────────────────────
// 色は章の段階（story の data-tone）の変数 --tone-* を読む。暗い章の中に白い面を置くときは tone に "day"（か "morning"）を渡す
// （部品の根か面に data-tone-surface が付き、その中の地・文字・リンク・フォーカスリングが昼の色になる。ヘッダーの段階は替わらない）。

/** 明るさの段階（story の Tone と同じ値。motion から story の型に依存しないよう写した） */
export type SurfaceTone = "night" | "deep" | "dawn" | "morning" | "day";

/** 一時停止のボタン（MotionPause）を持つ部品に共通の文言。文言は site-content の MOTION_PAUSE・MOTION_PAUSE_TARGETS から渡す（既定値を持たない。H-16） */
export interface MotionPauseCopy {
  pauseLabel: string;
  resumeLabel: string;
  /** 対象名（sr-only で名前に足す） */
  pauseTarget: string;
  /** 一時停止のボタンを置く面。暗い段階（night・deep・dawn）の上は dark */
  pauseTone?: "light" | "dark";
}

/** ScrollStack の 1 枚 */
export interface ScrollStackCard {
  title: string;
  body: string;
}

/**
 * スクロールに合わせて、カードが画面の上の方で止まって重なっていく（React Bits の ScrollStack。約束・進め方の並び）。
 * 重なると下のカードが少し縮む。動きを減らす設定では縮まない（重なる配置だけ）。重ねる配置（sticky）は CSS だけで効くので、JS が無いときも重なる。
 * 止まる位置から画面の下までにカードが収まらない低い画面（max-height: 32rem・400% の拡大など）では、重ねずに縦に並べる（1.4.10）。項目が 0 件なら何も出さない。
 */
export interface ScrollStackProps {
  items: readonly ScrollStackCard[];
  /** カードの見出しの段（既定 3） */
  headingLevel?: 2 | 3 | 4;
  /** カードの段階（既定 day。暗い章の中でも白いカード） */
  tone?: SurfaceTone;
  /** 並び全体の名前（group の名前。無ければ付けない） */
  ariaLabel?: string;
  class?: string;
}

/**
 * 指（hover）とキーボードのフォーカスの位置に、段階のリンクの色の光が差すカード（React Bits の SpotlightCard。料金・実績）。
 * 中身は slot（リンク・ボタンを含めてよい。フォーカスが中に入ると、その要素に光が寄る）。動きを減らす設定では中心に出し入れするだけ。
 */
export interface SpotlightCardProps {
  /** カードの段階（既定 day） */
  tone?: SurfaceTone;
  ariaLabel?: string;
  class?: string;
}

/**
 * 主 CTA を指に少し引き寄せる（React Bits の Magnet）。キーボードのフォーカス（:focus-visible）では少し持ち上がる（hover と同じ手応え）。
 * タッチ・動きを減らす設定では動かない。中身は slot（ボタン・リンク 1 つ）。
 */
export interface MagnetProps {
  /** 寄る量の上限（px。既定 10） */
  maxOffset?: number;
  class?: string;
}

/**
 * 押したところから短い火花が散る（React Bits の ClickSpark。CTA の手応え）。キーボードで押したときは押したものの中心から。
 * 火花は飾り（aria-hidden の canvas）。動きを減らす設定では出さない。中身は slot。
 */
export interface ClickSparkProps {
  class?: string;
}

/**
 * 見出しが一語ずつ、ぼかしから浮かぶ（React Bits の BlurText）。語の分け方は story の splitWords（日本語の語の境目）。
 * 最初の HTML は静止した見出し（JS が無い・水和の前でも読める）。水和したとき画面の外にあれば構え、画面に入ったら 1 回だけ浮かぶ。
 * 読み込んだときから画面にある見出し（最初の画面の h1 など）・動きを減らす設定では動かさない。読み上げは元の文の 1 回だけ。
 */
export interface BlurTextProps {
  text: string;
  /**
   * 要素（既定 h2）。見出しだけ（2026-12-18 の Task 9B で p を外した）。
   * a11y: 見出しは元の文を aria-label で 1 回だけ読ませるが、p（generic）には aria-label が効かず、一語ずつの span が別々に読まれるため
   */
  as?: "h1" | "h2" | "h3";
  id?: string;
  class?: string;
}

/**
 * 文字を CSS 3D で奥へ押し出す（React Bits の DepthText。2026-12-18 の Task 9B。ヒーローの h1〈HeroHeading〉と 404 の数字）。
 * 文字は slot（サーバーの HTML）に 1 回だけ。押し出しの層は aria-hidden の写しで、文字は CSS の attr() で描く。自分では回り続けない。
 */
export interface DepthTextProps {
  /** 要素（既定 p）。見出しにするときは h1・h2 */
  as?: "h1" | "h2" | "p" | "span";
  /** 地の明るさ。dark は navy.900 の地に白の文字（層は navy.500〜800）、light は白の地に muted の文字（層は navy.50〜100） */
  tone?: "dark" | "light";
  id?: string;
  class?: string;
}

/** LogoLoop の 1 項目（道具の名前。ロゴの画像は使わない〈第三者のロゴを動く面に載せない〉） */
export interface LogoLoopItem {
  label: string;
}

/**
 * 道具の名前が横に流れる帯（React Bits の LogoLoop）。hover・フォーカスで止まり、一時停止のボタン（MotionPause）でも止まる。
 * 動きを減らす設定・JS が無いとき・一時停止で止めたときは、流れる帯ではなく折り返す一覧（全部の項目が見える）。項目が 0 件なら何も出さない。
 */
export interface LogoLoopProps extends MotionPauseCopy {
  items: readonly LogoLoopItem[];
  /** 帯（region）の名前 */
  ariaLabel: string;
  /** 1 秒に進む px（既定 40） */
  speed?: number;
  class?: string;
}

// 20 組の技法を網羅する部品（2026-12-18 の Task 9C。対応表は vendor/react-bits/README.md）

/** LiquidEther（React Bits。WebGL2 の流体）。5 秒を超えて動くので一時停止のボタンの文言を受ける。中身（文字・リンク）は slot（箱の下に置く） */
export interface LiquidEtherProps {
  /** MotionPause の名前（動いている間）。文言は site-content から */
  pauseLabel: string;
  /** MotionPause の名前（止まっている間） */
  resumeLabel: string;
  /** 一時停止のボタンの対象名（site-content の MOTION_PAUSE_TARGETS。CTA バナーの装飾なら cta） */
  pauseTarget: string;
  /**
   * stage: 暗い箱（既定。中身は slot で箱の下）。decoration: CTABanner の slot="decoration" に置き、aside 全体に広げる
   * （文字が上に重なるので、暗い帯と明るさの上限で白い文字の 4.5:1 を保つ。slot は使わない）
   */
  variant?: 'stage' | 'decoration';
  class?: string;
}

/** SpriteSheet（自作。Blender で焼いたお茶の道具の絵の連なり ＋ 状態機械）。中身（見出し・本文・リンク）は slot */
export interface SpriteSheetProps {
  class?: string;
}

/** TrimPath（自作。仕組みのループの図。輪がスクロールで閉じる）。図は飾り（aria-hidden）で、段の名前は置く章の文字が持つ */
export interface TrimPathProps {
  /** 輪の上の節の数（仕組みの段の数。既定 4。0 なら輪だけ） */
  nodes?: number;
  class?: string;
}

/** CometRing（2026-12-20 の Task 13B。React Bits の CometDial の描き方で、1 周の輪の上を尾を引く光が進む SVG。図は飾り。進み具合は置く側の script が渡す） */
export interface CometRingProps {
  /** 輪の上の段の数（太い目盛りの数。真上が 1 番目、時計回り。既定 5） */
  nodes?: number;
  class?: string;
}

/** MotionPath（自作。紙飛行機が道に沿って 1 回飛び、進む向きへ機首を向ける〈offset-rotate: auto〉）。図は飾り。意味は slot の文字 */
export interface MotionPathProps {
  class?: string;
}

/** Wipe（自作。中身〈slot〉を clip-path: inset() で左から 1 回拭い出す）。中身の文字は slot に 1 回だけ */
export interface WipeProps {
  class?: string;
}

/** MatchCut（自作。茶碗の縁と仕組みのループの輪を同じ円にそろえて切り替える）。図は飾り。意味は slot の文字 */
export interface MatchCutProps {
  /** 輪の上の節の数（TrimPath と同じ。既定 4） */
  nodes?: number;
  class?: string;
}

// ---- 2026-12-18（Task 10C。設計書 4.7 節）: editorial の部品が使う React Bits の包み ----

/**
 * スマホ（幅 767px 以下）の横スライド（React Bits の Carousel ＋ GradualBlur）。下に置いた scroll-snap の静的な一覧
 * （editorial の Swipe）の上に載せる。JS が無いとき・Desktop では何も描かない。自動送りはしない。
 * 1 枚は、静的な一覧の li（[data-swipe-item]）の中身をそのまま移して見せる（2026-12-19 の修正 1。本文を props で受けない）。
 */
export interface SwipeCarouselProps {
  /** 枚数（静的な一覧の li の数と同じ） */
  count: number;
  /** 領域の名前（見出しと同じ言葉） */
  label: string;
  /** 移した中身を shadcn/ui の Card で包む（罫線の一覧など、中身が箱を持たないとき） */
  card?: boolean;
  class?: string;
}

/** IndexList の 1 行（行が順に現れる。React Bits の AnimatedList） */
export interface AnimatedIndexItem {
  no: string;
  /** 見出し。無い項目は見出しの段を持たない行（本文だけ。2026-12-19 の Task 11 の修正 1。条件の 1 文を見出しにしない） */
  title?: string;
  body: readonly string[];
  /** 本文の下の箇条（<ul><li>。受託開発のプランのまとまりなど。2026-12-19 の Task 11 の修正 1） */
  bullets?: readonly string[];
  href?: string;
  /** 見出しの前に置く飾りの画像（実績のロゴ。alt は空。社名は見出しにある。2026-12-18 の Step 5） */
  image?: { src: string; width: number; height: number };
  /** 本文の下に添える移り先の言葉（アトリエの一覧の「見る」。リンクは見出しが持ち、押せる範囲は項目の全体。2026-12-19 の修正 1） */
  more?: string;
  /** 本文の上に添える小さな注記（サービス詳細の進め方の期間「〜30日」など。[data-note]。2026-12-19 の Task 11） */
  meta?: string;
  /**
   * 本文の下の外部リンク（新しいタブ。実績の一覧 /cases/ の各社の「会社のサイト・販売ページ・Instagram」。2026-12-20）。
   * 見出しのリンク（項目の全体に広がる）の上に重ね、見出しのリンクと入れ子にしない。label は行き先が分かる名前、notice は新しいタブの告知（読み上げ用）
   */
  external?: { href: string; label: string; notice: string };
}

/** 番号つきの罫線の一覧。行が順に現れる（React Bits の AnimatedList。選ぶ動きは使わない）。<ol>／<ul> と <li> のまま */
export interface AnimatedIndexListProps {
  items: readonly AnimatedIndexItem[];
  ordered?: boolean;
  columns?: 1 | 2;
  /** 見出しの段。h2 は章の無いページの一覧（実績の一覧 /cases/。2026-12-19 の Task 12） */
  level?: "h2" | "h3" | "h4";
  /** 本文の箱に data-gallery-body を付ける（editorial の Gallery の中に置くとき。モーダルがその箱を移して見せる。2026-12-18 の Step 5） */
  galleryBody?: boolean;
  /** li に data-swipe-item を付ける（editorial の Swipe の中。スマホの Carousel が li の中身を移して見せる。2026-12-19 の修正 1） */
  swipeItem?: boolean;
  class?: string;
}

/** 数字が回って値に止まる（React Bits の Counter。1 回だけ）。最終の値は最初から HTML にあり、読み上げは最終の値を 1 回 */
export interface CounterValueProps {
  /** 最終の値（"516.6"・"285"） */
  value: string;
  /** 単位（"万円"。数字に密着し、読み上げも続けて 1 回） */
  unit?: string;
  unitClass?: string;
  class?: string;
}

/** 章番号が入れ替わって止まる（React Bits の Shuffle。章に入ったとき 1 回だけ、0.6 秒以内） */
export interface ShuffleNumberProps {
  text: string;
  class?: string;
}

/** 要の一文のぼかしがスクロールで取れる（React Bits の ScrollReveal）。元の文は 1 回だけ読ませる */
export interface ScrollRevealTextProps {
  text: string;
  as?: "p" | "blockquote";
  class?: string;
}

/** スマホの 2 列の並び（React Bits の MagicBento）。縁の光と押したときの波。focus-visible でも光る */
/**
 * Gallery の 1 枚のパネル（2026-12-18 19:25 に改めた。Task 10C の Step 4c）。見出しだけを出す。
 * href があるものはパネルそのものをリンクにする（モーダルを使わない。アトリエの案内）。無いものは押すとモーダルで本文を出す。
 * 本文は HTML に 1 回だけ（editorial の Gallery の静的な中身の [data-gallery-body]。モーダルはその要素を移して見せる）
 */
export interface BentoGalleryItem {
  title: string;
  href?: string;
}
export interface BentoGalleryProps {
  items: readonly BentoGalleryItem[];
  /** 一覧の名前（見出しと同じ言葉） */
  label: string;
  /** パネルの見出しの段 */
  level?: "h3" | "h4";
  /** モーダルの閉じるボタンの名前（site-content/a11y.ts の DIALOG_CLOSE） */
  closeLabel: string;
  class?: string;
}
