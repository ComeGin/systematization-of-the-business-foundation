// 一覧だけの入れ替え（部分の入れ替え。2026-12-20 の U2。ブログのカテゴリのタブ・ページ送り）。
//
// 一覧どうしの移動（lib/places.ts の listingGroup が同じ組。plan.ts の mode は list）では、ヒーローとタブを残し、一覧（記事の行・件数・ページ送り）だけを替える。
// Astro の入れ替え（head の差し替え・<body> の入れ替え・スクリプトの実行）はそのまま使い、残す要素に transition:persist と同じ印
// （data-astro-transition-persist）を、今の文書と行き先の文書の両方に付ける。Astro の swapBodyElement が、残す要素を行き先の同じ場所へ
// 移す（moveBefore が使えるブラウザでは要素の状態ごと）。title・description・canonical・JSON-LD は Astro が行き先の head に替える。
// event.swap を自前で書き直す（一覧の領域だけを差し込む）方式は採らなかった。一覧の中の島（Swipe の Carousel）の水和・スクリプトの実行・
// onPage の作り直しを、Astro の普段の入れ替えと同じ道でそのまま通すため。
//
// 印（ページの HTML に書く。JS が無いときは何もしない。普通のリンクのまま各ページを開く）:
//   data-nav-partial="<組>"  … 入れ替える一覧の領域。今の文書と行き先の文書で組が同じときだけ部分の入れ替えにする（違えば普段の入れ替え）
//   data-nav-keep="<鍵>"     … 残す要素（ヒーロー・タブの組）。行き先に同じ鍵があるものだけを残す。入れ子にしない
//   data-nav-sync            … 残す要素の中で、属性だけ行き先のものにする要素（タブの aria-current と見た目）。同じ順で数が同じときだけ
//   data-nav-anchor          … 画面の上での位置を保つ要素（タブ）。押す前に画面に見えていたらその位置のまま、見えていなければ画面の上端（ヘッダーの下）へ
//   data-nav-focus           … 入れ替えの後にフォーカスを移す要素（一覧の領域。tabindex="-1"）
//   data-nav-status          … 残す知らせの領域（role="status"）。行き先の data-nav-message の文を入れ替えの後に入れる

const PERSIST_ATTR = "data-astro-transition-persist";
/** 残す要素に付ける persist の値の頭（Astro の transition:persist の名前と混ざらないように） */
export const KEEP_PREFIX = "nav-keep:";

export interface PartialSwap {
  /** 一覧の組 */
  group: string;
  /** 押す前の、位置を保つ要素（data-nav-anchor）の画面の上端からの位置（px）。無ければ null */
  anchorTop: number | null;
  /** 入れ替えの後に知らせる文（行き先の data-nav-status の data-nav-message） */
  message: string;
}

const groupOf = (doc: Document) =>
  doc.querySelector<HTMLElement>("[data-nav-partial]")?.dataset.navPartial ??
  null;

/** el の属性を、行き先の要素（from）と同じにする（無い属性は外す） */
function copyAttributes(el: Element, from: Element): void {
  for (const { name } of Array.from(el.attributes)) {
    if (!from.hasAttribute(name)) el.removeAttribute(name);
  }
  for (const { name, value } of Array.from(from.attributes)) {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  }
}

/**
 * 部分の入れ替えの用意（astro:before-swap で、Astro が swap を呼ぶ前に呼ぶ）。
 * 今の文書と行き先の文書の一覧の組が同じで、残す要素が 1 つ以上あれば、残す印を付けて PartialSwap を返す。
 * そうでなければ何もせず null（普段の入れ替えになる）。
 */
export function preparePartialSwap(
  current: Document,
  next: Document,
): PartialSwap | null {
  const group = groupOf(current);
  if (group === null || groupOf(next) !== group) return null;
  const pairs: { key: string; el: HTMLElement; counterpart: HTMLElement }[] =
    [];
  for (const el of Array.from(
    current.querySelectorAll<HTMLElement>("[data-nav-keep]"),
  )) {
    const key = el.dataset.navKeep ?? "";
    if (!key) continue;
    const counterpart = Array.from(
      next.querySelectorAll<HTMLElement>("[data-nav-keep]"),
    ).find((candidate) => candidate.dataset.navKeep === key);
    if (counterpart) pairs.push({ key, el, counterpart });
  }
  if (pairs.length === 0) return null;

  // 位置を保つ要素の今の位置（印を付けて中身を隠す前に測る）
  const anchor = current.querySelector<HTMLElement>("[data-nav-anchor]");
  const anchorTop = anchor ? anchor.getBoundingClientRect().top : null;

  for (const { key, el, counterpart } of pairs) {
    const olds = el.querySelectorAll("[data-nav-sync]");
    const news = counterpart.querySelectorAll("[data-nav-sync]");
    if (olds.length === news.length)
      olds.forEach((old, i) => copyAttributes(old, news[i]));
    // 知らせの領域は文を空のまま残し、行き先の文は入れ替えの後に入れる（announcePartial）
    if (el.hasAttribute("data-nav-status")) {
      const message = counterpart.dataset.navMessage;
      if (message === undefined) el.removeAttribute("data-nav-message");
      else el.dataset.navMessage = message;
    }
    el.setAttribute(PERSIST_ATTR, `${KEEP_PREFIX}${key}`);
    counterpart.setAttribute(PERSIST_ATTR, `${KEEP_PREFIX}${key}`);
  }
  const message =
    next.querySelector<HTMLElement>("[data-nav-status]")?.dataset.navMessage ??
    "";
  return { group, anchorTop, message };
}

/** 入れ替えの後に、残した要素の印を外す（次の普段の移動で、残す対象と取り違えない） */
export function clearKeepMarks(doc: Document): void {
  for (const el of Array.from(
    doc.querySelectorAll(`[${PERSIST_ATTR}^="${KEEP_PREFIX}"]`),
  ))
    el.removeAttribute(PERSIST_ATTR);
}

export interface AnchorFacts {
  /** 押す前の、位置を保つ要素の画面の上端からの位置（null は測れなかった） */
  anchorTop: number | null;
  /** 入れ替えの後の、位置を保つ要素の文書の上端からの位置 */
  anchorDocTop: number;
  /** 画面の高さ */
  viewportHeight: number;
  /** 上に固定したヘッダーの分（html の scroll-padding-top） */
  headerOffset: number;
}

/**
 * 入れ替えの後の縦のスクロールの位置（純粋な関数）。
 * - 押す前に位置を保つ要素（タブ）が画面に見えていた（ヘッダーの下から画面の下端まで）: 同じ位置に残す（タブも上のヒーローも動かない）
 * - 見えていなかった（一覧の下のページ送りを押した）: 一覧の先頭（タブ）をヘッダーの下に置く
 * 0 より上には行かない。
 */
export function partialScrollTop({
  anchorTop,
  anchorDocTop,
  viewportHeight,
  headerOffset,
}: AnchorFacts): number {
  const visible =
    anchorTop !== null &&
    anchorTop >= headerOffset &&
    anchorTop < viewportHeight;
  const top = visible ? anchorDocTop - anchorTop : anchorDocTop - headerOffset;
  return Math.max(0, Math.round(top));
}

export interface ShortfallFacts {
  /** partialScrollTop の値（保ちたいスクロールの位置） */
  top: number;
  /** 入れ替えの後の文書の高さ（scrollHeight） */
  documentHeight: number;
  /** 画面の高さ */
  viewportHeight: number;
}

/**
 * 行き先の一覧が短く、保ちたい位置（top）まで文書をスクロールできないときに、一覧の領域に足す高さ（px。足りていれば 0。純粋な関数）。
 * スクロールの値は「文書の高さ − 画面の高さ」で頭打ちになり、足りないとタブが下へずれる（2026-12-20 の U5。U2 のレビューの Minor 6）。
 */
export function partialShortfall({
  top,
  documentHeight,
  viewportHeight,
}: ShortfallFacts): number {
  // 文書の頭（0）はいつでも届く。それより下は「文書の高さ ≥ 位置 ＋ 画面の高さ」になるまで足す
  if (top <= 0) return 0;
  return Math.max(0, Math.ceil(top + viewportHeight - documentHeight));
}

/**
 * 入れ替えの後（astro:after-swap）に、タブの位置を保つ・一覧の先頭へ置く。戻る・進むは Astro が戻した位置のまま（呼ばない）。
 * 行き先の一覧が短くて位置まで届かないときは、一覧の領域（data-nav-focus）の min-height に足りない分を足してから送る。
 * after-swap は新しい中身の最初の描画の前なので、足した高さは最初から付いていて、後から動く（CLS）ことはない。足した分は一覧の下の空きになる。
 * 足した高さでやっと届く位置にいるので、この後に文書が縮むとブラウザが頭打ちにしてタブがずれる。後から縮むものを入れ替えに持ち越さない
 * （Cookie のバナーの高さ。consent の ConsentBanner が before-swap で行き先の <html> に写す。U5 の修正 2 回目）。スクロールは、ここで 1 回送るだけで、後から引き戻さない
 */
export function restorePartialScroll(swap: PartialSwap): void {
  const anchor = document.querySelector<HTMLElement>("[data-nav-anchor]");
  if (!anchor) return;
  const headerOffset =
    Number.parseFloat(
      getComputedStyle(document.documentElement).scrollPaddingTop,
    ) || 0;
  const top = partialScrollTop({
    anchorTop: swap.anchorTop,
    anchorDocTop: anchor.getBoundingClientRect().top + window.scrollY,
    viewportHeight: window.innerHeight,
    headerOffset,
  });
  fillShortfall(top);
  window.scrollTo({ left: 0, top, behavior: "instant" });
}

/** 保ちたい位置（top）まで届くよう、一覧の領域（data-nav-focus）の min-height に足りない分を足す。足したら true */
function fillShortfall(top: number): boolean {
  const shortfall = partialShortfall({
    top,
    documentHeight: document.documentElement.scrollHeight,
    viewportHeight: window.innerHeight,
  });
  const region = document.querySelector<HTMLElement>("[data-nav-focus]");
  if (shortfall <= 0 || !region) return false;
  region.style.minHeight = `${region.offsetHeight + shortfall}px`;
  return true;
}

/**
 * 戻る・進む（一覧だけの入れ替え）の後（astro:after-swap）に、履歴に残した位置へ届かなかった分を補う（2026-12-20 の U5 の修正 1 回目。U5 のレビューの M-3）。
 * Astro は after-swap の前に履歴の位置（history.state の scrollX・scrollY）へ送るが、行き先の一覧が短いと文書の高さで頭打ちになり、タブが下へずれる。
 * 押した移動（restorePartialScroll）で足した高さは、入れ替えた領域ごと消えているので、ここで同じように足してから送り直す。足りていれば何もしない
 */
export function restoreTraverseShortfall(): void {
  const state = history.state as { scrollX?: unknown; scrollY?: unknown } | null;
  const top = state?.scrollY;
  if (typeof top !== "number") return;
  if (fillShortfall(top)) {
    const left = typeof state?.scrollX === "number" ? state.scrollX : 0;
    window.scrollTo({ left, top, behavior: "instant" });
  }
}

/** 知らせを入れるまでの待ち（ms）。ClientRouter の route announcer（60ms 後にページ名を入れる）の後に読ませる */
export const ANNOUNCE_DELAY_MS = 150;

/**
 * 入れ替えの後（astro:page-load）に、フォーカスを一覧の領域へ移し、件数を知らせる。
 * フォーカスはスクロールさせない（restorePartialScroll の位置のまま）。知らせは一度空にしてから入れる（同じ文でも読ませる）。
 * 戻り値は知らせを取り消す関数（次の移動が先に来たとき）。
 */
export function focusAndAnnounce(swap: PartialSwap): () => void {
  const target = document.querySelector<HTMLElement>("[data-nav-focus]");
  if (target) {
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  }
  const status = document.querySelector<HTMLElement>("[data-nav-status]");
  if (!status) return () => {};
  status.textContent = "";
  const timer = window.setTimeout(() => {
    status.textContent = swap.message;
  }, ANNOUNCE_DELAY_MS);
  return () => window.clearTimeout(timer);
}
