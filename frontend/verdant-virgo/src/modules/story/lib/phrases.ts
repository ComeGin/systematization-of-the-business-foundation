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

// 2026-12-19（Task 12 の修正 1。I2）: 狭い画面の 1 行に入らないほど長い文節（実績の「支援内容：GAS×Google サービスに」など）は、
// span に white-space: nowrap を当てると h2 の外へはみ出して切れる（1.4.10）。長い文節だけ .chapter-phrase--long にし、
// nowrap を外して、文節の中の空白と（それでも入らなければ）文字の間で折れるようにする（story.css。overflow-wrap: anywhere）。
// 短い文節（「ComeGin の」など）は今までどおり 1 かたまりのまま。
/** 長い文節とみなす幅（em。1 文字＝1em の和文で 8 字）。320px の画面の h2（30px の字で幅 288px＝9.6em）に余裕を持って入る長さ */
export const LONG_PHRASE_EM = 8;

/** 文節のおおよその幅（em）。和文などの全角は 1、ASCII の文字は 0.6、空白は 0.3 */
export function phraseWidthEm(piece: string): number {
  let em = 0;
  for (const ch of piece) {
    if (/\s/u.test(ch)) em += 0.3;
    else if (ch.charCodeAt(0) < 0x80) em += 0.6;
    else em += 1;
  }
  return em;
}

/** 狭い画面で 1 行に入らないおそれのある長い文節か */
export const isLongPhrase = (piece: string) => phraseWidthEm(piece) > LONG_PHRASE_EM;
