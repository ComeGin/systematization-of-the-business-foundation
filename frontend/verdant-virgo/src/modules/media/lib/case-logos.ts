// 実績の会社のロゴ（2026-12-18 の Task 10。トップの入口の帯〈GTM-05〉と「ComeGin が支援した現場」の章）。
// 原本は assets-original/Achievements/（ユーザーが用意した SVG）。株式会社エグニティーのロゴはまだ届いていないので、社名の文字で出す（キーが無い）。
// alt は社名（site-content/cases.ts の company）を置く側が渡す。ロゴは動かさない・傾けない・光らせない（第三者のロゴ）。
import keizu from "../assets/cases/keizu.svg";
import shoRise from "../assets/cases/sho-rise.svg";

export type CaseLogoKey = "keizu" | "sho-rise";

export interface CaseLogoAsset {
  /** ビルドが返す画像の情報（src・width・height） */
  readonly src: { readonly src: string; readonly width: number; readonly height: number };
}

export const CASE_LOGOS: Readonly<Record<CaseLogoKey, CaseLogoAsset>> = {
  keizu: { src: keizu },
  "sho-rise": { src: shoRise },
};

/** その実績のロゴ（無ければ null。社名の文字で出す） */
export function caseLogo(id: string): CaseLogoAsset | null {
  return id in CASE_LOGOS ? CASE_LOGOS[id as CaseLogoKey] : null;
}
