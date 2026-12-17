// ヘッダーの下端にある章の面の段階を <html data-header-tone> に出す（設計書 §7。2026-12-17 の Task 6）。
// 章の面（[data-tone]）が無いページでは何も付けず（付いていれば外す）、ヘッダーは今までの見た目のまま。
//
// スクロールのたびには計算しない。IntersectionObserver の root を、ヘッダーの下端の高さの 1px の帯にして（header-tone.ts の probeRootMargin）、
// 章の面がその帯に入る・出るときだけ、全部の面の位置を 1 回読み直して toneUnder で決める。
// ページ移動（ClientRouter）では onPage から呼ぶ。後始末は observer の切り離しだけで、<html> の値は外さない
// （Router が入れ替えをまたいで持ち越し、行き先のページの setup が決め直す）。
//
// 2026-12-17 の Task 7:
// - ヘッダーは固定（sticky の top: 0。SiteHeader）。帯の位置はヘッダーの高さ（固定されたときの下端）で決め、スクロールの位置に左右されない
//   （トップは告知帯の下にヘッダーがあり、今の下端で決めると、スクロールして固定された後の帯とずれる）。
// - 最初の設定（このページで初めて値を決めるとき。直接の来訪・リロードでスクロールの位置が戻ったとき）は色を動かさない。
//   <html data-header-tone-instant> を付けている間、SiteHeader は transition を止める（2 フレーム後に外す）。
//   サーバーが出した値（BaseLayout の initialTone）と同じなら何も替わらないので印も付けない。
import { probeRootMargin, toneUnder, type ToneSection } from "./header-tone";
import { isTone } from "./tones";

export const HEADER_TONE_ATTRIBUTE = "data-header-tone";
/** 最初の設定の間だけ付ける印（ヘッダーの色を動かさない） */
export const HEADER_TONE_INSTANT_ATTRIBUTE = "data-header-tone-instant";
/** ヘッダーの印（layout の SiteHeader が付ける） */
export const SITE_HEADER_SELECTOR = "[data-site-header]";
/** 章の面の印 */
export const TONE_SECTION_SELECTOR = "[data-tone]";

/**
 * ヘッダーの下の章の面の段階を見張り始める。戻り値で見張りをやめる（<html> の値は残す）。
 * 引数 doc は単体テスト用（既定は document）。
 */
export function watchHeaderTone(doc: Document = document): () => void {
  const root = doc.documentElement;
  const win = doc.defaultView;
  const header = doc.querySelector<HTMLElement>(SITE_HEADER_SELECTOR);
  const sections = Array.from(
    doc.querySelectorAll<HTMLElement>(TONE_SECTION_SELECTOR),
  ).flatMap((element) => {
    const tone = element.getAttribute("data-tone");
    return isTone(tone) ? [{ element, tone }] : [];
  });

  if (!win || !header || sections.length === 0) {
    root.removeAttribute(HEADER_TONE_ATTRIBUTE);
    return () => {};
  }

  let observer: IntersectionObserver | undefined;
  let probeY = 0;
  let frame = 0;
  let first = true;
  let instantFrame = 0;

  const clearInstant = () => {
    if (instantFrame) win.cancelAnimationFrame(instantFrame);
    instantFrame = 0;
    root.removeAttribute(HEADER_TONE_INSTANT_ATTRIBUTE);
  };

  const apply = () => {
    const rects: ToneSection[] = sections.map(({ element, tone }) => {
      const rect = element.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, tone };
    });
    const tone = toneUnder(probeY, rects);
    const changed = root.getAttribute(HEADER_TONE_ATTRIBUTE) !== tone;
    if (changed && first) {
      // 最初の設定は動かさない。新しい色が描かれた後（2 フレーム後）に印を外す
      root.setAttribute(HEADER_TONE_INSTANT_ATTRIBUTE, "");
      instantFrame = win.requestAnimationFrame(() => {
        instantFrame = win.requestAnimationFrame(() => {
          instantFrame = 0;
          root.removeAttribute(HEADER_TONE_INSTANT_ATTRIBUTE);
        });
      });
    }
    first = false;
    if (!changed) return;
    if (tone === null) root.removeAttribute(HEADER_TONE_ATTRIBUTE);
    else root.setAttribute(HEADER_TONE_ATTRIBUTE, tone);
  };

  /** 帯の位置（ヘッダーの下端）と observer を作り直す。最初と、画面の大きさが変わったとき */
  const build = () => {
    observer?.disconnect();
    const height = win.innerHeight;
    // 固定（sticky の top: 0）されたときのヘッダーの下端（スクロールの位置に左右されない）
    const bottom = header.offsetHeight;
    probeY = Math.min(Math.max(Math.floor(bottom), 0), Math.max(height - 1, 0));
    apply();
    if (typeof win.IntersectionObserver === "undefined") return;
    // 観測を始めた直後に全部の面の知らせが 1 回来る。そのとき apply が走る（帯が面の上でなければ null になる）
    observer = new win.IntersectionObserver(apply, {
      rootMargin: probeRootMargin(probeY, height),
    });
    for (const { element } of sections) observer.observe(element);
  };

  const onResize = () => {
    if (frame) return;
    frame = win.requestAnimationFrame(() => {
      frame = 0;
      build();
    });
  };

  build();
  win.addEventListener("resize", onResize);
  return () => {
    win.removeEventListener("resize", onResize);
    if (frame) win.cancelAnimationFrame(frame);
    clearInstant();
    observer?.disconnect();
  };
}
