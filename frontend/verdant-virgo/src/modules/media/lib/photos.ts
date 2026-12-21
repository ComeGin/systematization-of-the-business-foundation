// サイトで使う写真の一覧（2026-10-14 にユーザーが用意した画像アセットから選んだもの）。
// 置き場は assets/（長辺 1536px の WebP に縮小済み。生成写真の設計書 7 節の 2000px より小さいのは、生成の出力が 1536px のため）。原本の PNG は frontend/verdant-virgo/assets-original/ にあり、追跡しない。
// 配信するサイズ（srcset）は Photo 部品が Astro の <Image> でビルド時に作る。public/ には置かない（原本のまま配信されるため）。
// alt は写っているものを書く（説明の文は本文が持つ）。人物の写真に、実在の事業所や利用者だと読める説明を付けない。

import type { ImageMetadata } from "astro";
import memberKamegin from "../assets/member-kamegin.webp";
// 2026-12-19（Task 10B）: トップの章の頭の写真 7 枚（生成。指示は prompts/<scene>.md。一覧と承認は docs/superpowers/specs/2026-12-18-site-photos-list.md）
import topConsult from "../assets/topConsult.webp";
import topPhilosophy from "../assets/topPhilosophy.webp";
import topProblems from "../assets/topProblems.webp";
import topPromises from "../assets/topPromises.webp";
import topReasons from "../assets/topReasons.webp";
import topScheme from "../assets/topScheme.webp";
import topServices from "../assets/topServices.webp";
// 2026-12-19（Task 11）: サービス一覧・サービス詳細・料金の章の頭の写真と、業務提携のギャラリー（生成。承認 2026-12-19 19:58・受託開発は 20:02）
import galleryCare from "../assets/galleryCare.webp";
import galleryEducation from "../assets/galleryEducation.webp";
import galleryWelfare from "../assets/galleryWelfare.webp";
import pricingDesk from "../assets/pricingDesk.webp";
import servicesIndex from "../assets/servicesIndex.webp";
import svcConsulting from "../assets/svcConsulting.webp";
import svcDevelopment from "../assets/svcDevelopment.webp";
import svcEnvSetup from "../assets/svcEnvSetup.webp";
import svcPartnership from "../assets/svcPartnership.webp";
// 2026-12-20（Task 13）: 会社概要・無料相談・ブログ一覧の章の頭の写真（生成。承認 2026-12-20 02:13）
import aboutHero from "../assets/aboutHero.webp";
import blogIndex from "../assets/blogIndex.webp";
import contactOnline from "../assets/contactOnline.webp";

export interface PhotoAsset {
  readonly src: ImageMetadata;
  readonly alt: string;
  /** object-position（切り抜いたときに残す位置）。既定は中央 */
  readonly focus?: string;
  /** 生成した写真だけ: 指示のファイル prompts/<scene>.md の名前（prompts/scenes.json のキーと同じ） */
  readonly scene?: string;
}

export const PHOTOS = {
  // トップの章の頭（BleedPhoto。2026-12-19 の Task 10B。承認 2026-12-19 08:33）。focus は空けた面を文の側に残す位置（写真の側へ寄せて切る）
  /** トップ 02 困りごと（night・写真は右） */
  topProblems: {
    src: topProblems,
    alt: "夜の事務所の机に積まれた書類の束と、明かりの残るノートパソコン。書類に手を置く人の手元",
    focus: "70% 50%",
    scene: "topProblems",
  },
  /** トップ 03 理念（deep・写真は左） */
  topPhilosophy: {
    src: topPhilosophy,
    alt: "夜の窓辺の作業台で、卓上の明かりが開いた手帳とペンを照らしている。椅子の背には上着が掛かっている",
    focus: "30% 50%",
    scene: "topPhilosophy",
  },
  /** トップ 04 約束（dawn・写真は右） */
  topPromises: {
    src: topPromises,
    alt: "夜明けの光が入る作業場で、職員の話を聞いている人の後ろ姿",
    focus: "70% 50%",
    scene: "topPromises",
  },
  /** トップ 05 解決できる理由（morning・写真は左） */
  topReasons: {
    src: topReasons,
    alt: "朝の光の入る事務所で、ホワイトボードに四角と矢印で流れ図を書いている手",
    focus: "30% 50%",
    scene: "topReasons",
  },
  /** トップ 06 スキーム（morning・写真は右） */
  topScheme: {
    src: topScheme,
    alt: "介護の現場の明るい部屋で、職員がタブレットに記録を付けている。奥には車いすと窓",
    focus: "70% 50%",
    scene: "topScheme",
  },
  /** トップ 08 サービス（day・写真は左） */
  topServices: {
    src: topServices,
    alt: "店の奥の木の机で、電卓と帳面の横、スマートフォンで在庫を確かめる手元",
    focus: "30% 50%",
    scene: "topServices",
  },
  /** トップ 10 相談（day・写真は右） */
  topConsult: {
    src: topConsult,
    alt: "昼の光の入る打ち合わせの机に湯のみが 2 つ。2 人の手元と、ノートに書き込む手",
    focus: "70% 50%",
    scene: "topConsult",
  },
  // サービス一覧・サービス詳細・料金の章の頭（BleedPhoto。2026-12-19 の Task 11。承認 2026-12-19 19:58）
  /** サービス一覧 01 サービス（morning・写真は右） */
  servicesIndex: {
    src: servicesIndex,
    alt: "朝の光の差す木の机を真上から見た様子。閉じたノートパソコン、流れ図の紙、色の違う付箋、開いた手帳とペンが並ぶ",
    focus: "70% 50%",
    scene: "servicesIndex",
  },
  /** 環境構築の詳細 02 プラン（morning・写真は右） */
  svcEnvSetup: {
    src: svcEnvSetup,
    alt: "朝の光の入る窓辺の机で、ノートパソコンに向かって作業する人の手元。横に湯のみと紙の束",
    focus: "70% 50%",
    scene: "svcEnvSetup",
  },
  /** 受託開発の詳細 02 プラン（morning・写真は左。承認 2026-12-19 20:02） */
  svcDevelopment: {
    src: svcDevelopment,
    alt: "朝の光の入る事務室の机で、大人の職員 2 人が 1 台のノートパソコンの画面を一緒に見ている後ろ姿。1 人が画面を指さしている",
    focus: "30% 50%",
    scene: "svcDevelopment",
  },
  /** コンサルの詳細 02 プラン（morning・写真は右） */
  svcConsulting: {
    src: svcConsulting,
    alt: "朝の光の入る打ち合わせの部屋で、ホワイトボードに貼った付箋を 2 人で並べ替えている後ろ姿",
    focus: "70% 50%",
    scene: "svcConsulting",
  },
  /** 業務提携の詳細 02 プラン（morning・写真は左） */
  svcPartnership: {
    src: svcPartnership,
    alt: "明るい部屋の机で、記録のバインダーに書き込む手と、それに添える手。奥にタブレット",
    focus: "30% 50%",
    scene: "svcPartnership",
  },
  /** 料金 01 料金（day・写真は左） */
  pricingDesk: {
    src: pricingDesk,
    alt: "昼の光の入る事務所の木の机で、電卓と湯のみの横、見積もりの紙にペンで書き込む手元",
    focus: "30% 50%",
    scene: "pricingDesk",
  },
  // 業務提携の詳細 01 提携する事業（MorphGallery。4:3・md 以上 3:2 の枠）。ラベルは site-content/services.ts
  /** 福祉（障がい福祉・就労支援） */
  galleryWelfare: {
    src: galleryWelfare,
    alt: "作業場の長い作業台で、何人かが小さな部品を袋に詰め、箱に収めている手元",
    scene: "galleryWelfare",
  },
  /** 介護 */
  galleryCare: {
    src: galleryCare,
    alt: "明るい談話室の机で、折り紙を折る高齢の方の手と、手伝う職員の手。机に色鉛筆と絵合わせのカード、湯のみ",
    scene: "galleryCare",
  },
  /** 教育（児童・放課後の支援） */
  galleryEducation: {
    src: galleryEducation,
    alt: "低い机で、子どもの小さな手が木の積み木を積み、大人の手がそばで見守っている。形合わせのパズル、ビーズ、絵本",
    scene: "galleryEducation",
  },
  // 会社概要・無料相談・ブログ一覧の章の頭（BleedPhoto。2026-12-20 の Task 13。承認 2026-12-20 02:13）
  /** 会社概要 最初の章（morning・写真は右。今の運営方針の横の 4:3 の写真〈workRemoteWheelchair〉を置き換えた） */
  aboutHero: {
    src: aboutHero,
    alt: "朝の光の入る事務所の窓辺。窓の外に街並みが広がり、机には閉じたノートパソコンと開いた手帳。湯のみを手に街を眺める人の後ろ姿",
    focus: "70% 50%",
    scene: "aboutHero",
  },
  /** 無料相談 現場に伺う章（morning・写真は右） */
  contactOnline: {
    src: contactOnline,
    alt: "朝の光の入る事務所の机で、ノートパソコンを前にノートに書き留める人の手元。横に湯気の立つ湯のみと紙の資料",
    focus: "70% 50%",
    scene: "contactOnline",
  },
  /** ブログ一覧 記事の一覧の章（morning・写真は左） */
  blogIndex: {
    src: blogIndex,
    alt: "本棚の前の木の机で、開いたノートに書き込む人の手元。机には付箋と湯のみ、奥に朝の光の当たる壁と窓",
    focus: "30% 50%",
    scene: "blogIndex",
  },
  /** 会社概要 5-7 メンバー・ブログ記事 8-7 著者（元: コーポレートポーズ.png） */
  memberKamegin: {
    src: memberKamegin,
    alt: "亀谷 銀大の写真",
    focus: "50% 20%",
  },
} as const satisfies Record<string, PhotoAsset>;

export type PhotoKey = keyof typeof PHOTOS;
