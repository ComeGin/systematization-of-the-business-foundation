// 章の見出し（h2）を文節に分ける（2026-12-18 19:25 のユーザーの指示。レイアウトの設計書 4.6 節の「見出しの見切れ」の 2。Task 10C の Step 4c）。
// **ビルドのとき（サーバーの側）だけで使う**（BudouX の辞書をブラウザへ送らない）。StoryChapter.astro が h2 の中を
// 文節の span（.chapter-phrase）と <wbr> に組む。h2 は word-break: keep-all なので、折り返すのは <wbr> と空白の所だけ（文節の途中で折れない）。
// 一語ずつ浮かべる見た目の層（client/chapter.ts）は、この span を写して使う（ブラウザで分け直さない）。
//
// - 分け方は BudouX（Google。日本語の文節の機械学習モデル。npm の budoux）。和欧混じりの「IT 人材が」は 1 つの文節のまま。
// - 文節の前後の空白は、それだけで 1 つの要素にする（span の外に置く。空白の所でも折り返せる）。文節の中の空白はそのまま。
// - つなぐと（join("")）必ず元の文に戻る。
import { loadDefaultJapaneseParser } from "budoux";

const parser = loadDefaultJapaneseParser();
const EDGE = /^(\s*)(.*?)(\s*)$/su;

/** 文を文節に分ける。空の文は []、空白だけの文はその空白 1 つ */
export function splitPhrases(text: string): string[] {
  if (!text) return [];
  if (/^\s+$/u.test(text)) return [text];
  const pieces: string[] = [];
  for (const phrase of parser.parse(text)) {
    const [, lead, core, tail] = EDGE.exec(phrase) ?? ["", "", phrase, ""];
    if (lead) pieces.push(lead);
    if (core) pieces.push(core);
    if (tail) pieces.push(tail);
  }
  return pieces;
}

/** 空白だけの要素か（span にせず、文字のまま置く） */
export const isSpace = (piece: string) => /^\s+$/u.test(piece);
