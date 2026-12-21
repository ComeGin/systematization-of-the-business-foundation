// ヘッダーの下端の位置にある章の面の段階を決める（設計書 §7。2026-12-17 の Task 6）。
// 純粋な計算だけ。DOM の見張りは header-tone-watch.ts。
import type { Tone } from "./tones";

/** 章の面の区間（画面の上からの位置。top 以上 bottom 未満） */
export interface ToneSection {
  top: number;
  bottom: number;
  tone: Tone;
}

/**
 * probeY（画面の上からの位置）を含む区間の段階。区間は top 以上 bottom 未満なので、境目ちょうどは下の区間になる。
 * 重なる区間は後に書かれた方。どの区間にも入らなければ（区間が 0 のときも）null。
 */
export function toneUnder(
  probeY: number,
  sections: readonly ToneSection[],
): Tone | null {
  let found: Tone | null = null;
  for (const section of sections) {
    if (section.top <= probeY && probeY < section.bottom) found = section.tone;
  }
  return found;
}

/**
 * IntersectionObserver の root を、画面の probeY の高さの 1px の帯だけにする rootMargin。
 * 章の面がこの帯に入る・出るときだけ知らせが来る（スクロールのたびに計算しない）。probeY は画面の中に収め、小数は切り捨てる。
 */
export function probeRootMargin(probeY: number, viewportHeight: number): string {
  const height = Math.max(0, Math.floor(viewportHeight));
  if (height === 0) return "0px 0px 0px 0px";
  const y = Math.min(Math.max(Math.floor(probeY), 0), height - 1);
  return `${-y}px 0px ${-(height - y - 1)}px 0px`;
}
