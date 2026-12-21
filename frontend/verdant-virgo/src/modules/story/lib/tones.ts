// 明るさの段階（夜 → 朝。設計書 §7・§14。2026-12-17 の Task 6）。
// 物語が進むほど、文字の地が明るくなる。章の面に data-tone を付け、段階ごとの色をここで決める（正本。styles/tones.css は写し）。
//
// 色はブランドのランプ（ブランドガイドライン §5.2。tokens.css）だけから選ぶ。面・文字・罫を透明度で薄めない。
// 各段階で、本文・補助の文字・リンクは地に対して 4.5:1 以上、フォーカスリングは 3:1 以上（tests/modules/story/tones.test.ts が全段階を計算する）。
//
//   段階     地（navy／neutral）   文字（地との比）      補助の文字        リンク            枠                フォーカス
//   night    navy.900              white      16.9      navy.100   12.9   blue.200  10.9    navy.700          white     16.9
//   deep     navy.800              white      15.3      navy.100   11.7   blue.200   9.9    navy.600          white     15.3
//   dawn     navy.700              white      11.8      navy.100    9.0   blue.200   7.6    navy.500          white     11.8
//   morning  neutral.50            navy.800   14.3      neutral.600 5.8   blue.700   6.4    neutral.300       blue.500   3.8
//   day      neutral.0             navy.800   15.3      neutral.600 6.2   blue.700   6.9    neutral.200       blue.500   4.1
//   （数字は地との比。枠は文字ではないので比を決めない。ヘッダーの罫とメニューのボタンの hover の地に使う）
//
// - 暗い 3 段（night・deep・dawn）のリンクは blue.200。blue.300（#62BBFB）も 4.5:1 を満たすが、地が最も明るい dawn でも blue.200 は 7.6:1 あり、
//   3 段で同じ色にそろえられる blue.200 にした。
// - フォーカスリングは、暗い地では白（blue.500 は navy.700 の上で 2.91:1 に届かない。theme.css の focus-ring-on-dark と同じ判断）、明るい地ではブランドの blue.500。
// - カードの面（card。2026-12-20 のユーザーの修正 U5）: 章の地に置く平らなカード（marketing-ui の lib/flat-card.ts。サービス・料金・関連記事のカード）の地。
//   カードは段階を昼に戻す（data-tone-surface="day"）ので、中の文字は昼の色。面は「章の地より一段暗い neutral」にして、地との差で 1 枚を見せる。
//   day（白）の上は neutral.50、morning（neutral.50）の上は neutral.100（同じ neutral.50 だと地と同じ色になり、カードの輪郭が消えていた）。
//   暗い 3 段の上は neutral.50（地との差は十分）。明るい章での面と地の比は 1.07 で、カードの外枠は 1.4.11 の対象外とした（04-accessibility-spec.md §3.1。2026-12-20 にユーザーが承認）。
//   tones.test.ts が計算して確かめるのは、面が地と違う色（比 1.05 以上）・面が白（中の白い箱の neutral.0）でない・昼の文字・補助の文字・リンクが面の上で 4.5:1 以上・フォーカスが 3:1 以上、の 4 つ。
//   変数は章の面（[data-tone]）にだけ出す（カード自身の data-tone-surface="day" では上書きしない。styles/tones.css）。
// - blue.500・brand.sky は文字・小さいラベルに使わない（ガイドライン）。リンクは明るい地で blue.700（blue.600 も neutral.50 の上で 4.7:1 あるが、2 段で同じ色にそろえ、余裕を取った。ブランドの text-link #0579CE は neutral.50 の上で 4.2:1 に届かない）。

export type Tone = "night" | "deep" | "dawn" | "morning" | "day";

/** 夜 → 朝の順（面の相対輝度が増える順） */
export const TONE_ORDER: readonly Tone[] = [
  "night",
  "deep",
  "dawn",
  "morning",
  "day",
];

export interface ToneColors {
  /** 章の面の色 */
  surface: string;
  /** 本文・見出しの文字 */
  text: string;
  /** 補助の文字 */
  muted: string;
  /** リンクの文字 */
  link: string;
  /** 枠・罫 */
  border: string;
  /** フォーカスリング */
  focus: string;
  /** この段階の地に置く平らなカードの面（地とは違う色。中の文字は昼の色） */
  card: string;
}

// HEX は tokens.css の値（ブランドのランプ）。名前は右のコメント
export const TONES: Readonly<Record<Tone, ToneColors>> = {
  night: {
    surface: "#001C40", // navy.900
    text: "#FFFFFF", // neutral.0
    muted: "#CCE3FF", // navy.100
    link: "#A0D6FD", // blue.200
    border: "#003577", // navy.700
    focus: "#FFFFFF", // neutral.0
    card: "#F5F7F9", // neutral.50
  },
  deep: {
    surface: "#00215B", // navy.800
    text: "#FFFFFF",
    muted: "#CCE3FF",
    link: "#A0D6FD",
    border: "#0049A3", // navy.600
    focus: "#FFFFFF",
    card: "#F5F7F9",
  },
  dawn: {
    surface: "#003577", // navy.700
    text: "#FFFFFF",
    muted: "#CCE3FF",
    link: "#A0D6FD",
    border: "#005FD6", // navy.500
    focus: "#FFFFFF",
    card: "#F5F7F9",
  },
  morning: {
    surface: "#F5F7F9", // neutral.50
    text: "#00215B", // navy.800
    muted: "#546274", // neutral.600
    link: "#045D9D", // blue.700
    border: "#C2CCD8", // neutral.300
    focus: "#0581DB", // blue.500
    card: "#ECF0F4", // neutral.100（地の neutral.50 より一段暗い）
  },
  day: {
    surface: "#FFFFFF", // neutral.0
    text: "#00215B", // navy.800
    muted: "#546274", // neutral.600
    link: "#045D9D", // blue.700
    border: "#DCE3EA", // neutral.200
    focus: "#0581DB", // blue.500
    card: "#F5F7F9", // neutral.50
  },
};

/**
 * ブランドガイドライン §5.2 の HEX（6 桁・大文字）。navy 50〜900・blue 50〜900・brand.sky・gradient（1〜3。4・5 は blue.500・sky と同じ値）・
 * neutral 0〜900・semantic（success・warning・danger・info）。tokens.css の色と過不足なく同じ（tests/modules/story/tones.test.ts が突き合わせる）。
 * 影の下地（#0A3B7A）とロゴの黒（#000000）は色の面には使わないので入れない。
 */
export const BRAND_PALETTE: ReadonlySet<string> = new Set([
  // navy
  "#E8F2FF",
  "#CCE3FF",
  "#A3CCFF",
  "#66AAFF",
  "#1C81FF",
  "#005FD6",
  "#0049A3",
  "#003577",
  "#00215B",
  "#001C40",
  // blue
  "#E9F5FE",
  "#CDE9FE",
  "#A0D6FD",
  "#62BBFB",
  "#219FFA",
  "#0581DB",
  "#0471C0",
  "#045D9D",
  "#03497D",
  "#02365C",
  // sky・gradient
  "#1298E8",
  "#0052AD",
  "#036AC3",
  "#0074D2",
  // neutral
  "#FFFFFF",
  "#FCFCFC",
  "#F5F7F9",
  "#ECF0F4",
  "#DCE3EA",
  "#C2CCD8",
  "#97A5B5",
  "#6F7F92",
  "#546274",
  "#3D4856",
  "#2A323C",
  "#1A1A1A",
  // semantic
  "#0F7A46",
  "#9A5B00",
  "#C0302A",
  "#0579CE",
]);

const TONE_SET: ReadonlySet<string> = new Set(TONE_ORDER);

/** 段階の名前か（data-tone の値を読むときに使う。組み込みの名前・大文字・空白付きは偽） */
export function isTone(value: unknown): value is Tone {
  return typeof value === "string" && TONE_SET.has(value);
}

export { toneUnder } from "./header-tone";
