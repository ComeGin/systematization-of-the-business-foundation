// 章の見出しを一語ずつに分ける（設計書 §8。2026-12-17 の Task 7）。DOM に触れない純粋な関数。
// 見た目の層（aria-hidden）の一語ずつの span の元になる。読み上げは h2 の元の文が 1 回だけ（client/chapter.ts）。
//
// - Intl.Segmenter("ja", { granularity: "word" }) で分ける。和欧混じりでも英語の語（ComeGin）は 1 語のまま。
// - 句読点・閉じ括弧は前の語に、開き括弧は次の語に付ける。語は inline-block で並べるので、付けないと行頭に「、」が来る（禁則）。
// - 空白はそれだけで 1 つの要素にする（span にせず、文字のまま置く）。
// - つなぐと（join("")）必ず元の文に戻る。
// - Intl.Segmenter が無い環境（古い Firefox など）では 1 文字ずつに分ける。

/** 前の語に付ける文字（句読点・閉じ括弧・長音の続き） */
const CLOSING = /^[、。，．,.!?！？:：;；」』）)］\]】〉》”’・…ー〜]+$/u;
/** 次の語に付ける文字（開き括弧） */
const OPENING = /^[「『（(［[【〈《“‘]+$/u;
const SPACE = /^\s+$/u;

/** 文を語に分ける。空の文は [] */
export function splitWords(text: string): string[] {
  if (!text) return [];
  const Segmenter = (
    globalThis.Intl as typeof Intl & { Segmenter?: typeof Intl.Segmenter }
  )?.Segmenter;
  if (typeof Segmenter !== "function") return Array.from(text);

  const words: string[] = [];
  let pending = "";
  const segments = new Segmenter("ja", { granularity: "word" }).segment(text);
  for (const { segment } of segments) {
    if (SPACE.test(segment)) {
      if (pending) words.push(pending);
      pending = "";
      words.push(segment);
      continue;
    }
    if (OPENING.test(segment)) {
      pending += segment;
      continue;
    }
    const last = words.length - 1;
    if (
      !pending &&
      CLOSING.test(segment) &&
      last >= 0 &&
      !SPACE.test(words[last])
    ) {
      words[last] += segment;
      continue;
    }
    words.push(pending + segment);
    pending = "";
  }
  if (pending) words.push(pending);
  return words;
}
