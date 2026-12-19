// 3D の層の置き場所（設計書 §5。2026-12-17 の Task 4）。canvas を入れた要素（#atelier-stage。transition:persist）を、
// - 止まっている間（rest）: 今のページの冒頭の枠（[data-stage-frame]）の中へ移し、枠いっぱいに敷く。ページと一緒にスクロールし（スクロールに JS を使わない）、
//   構図は枠に合わせる（ポスター・静止画の object-fit: cover と同じ。scene.ts）。枠が無いページ（規約・ポリシー）では body に戻して隠す。
// - 歩く間（lift）: body へ戻して画面に固定し（position: fixed・ページの中身の後ろ）、ページの中身が溶けた後の画面いっぱいに見せる。
//   構図は歩き出す前の枠の位置のまま外へ広げる（scene の setView）。枠が画面の外なら、画面の中央に合わせる。
// 設計書 §5 は「背面に固定した 1 枚の canvas」（★）。止まっている間も固定にすると、枠の外に 3D が透けないよう、スクロールのたびに
// 切り抜き（clip-path）を JS で合わせ直すことになり、ずれる。そこで止まっている間は枠の中に置き、歩く間だけ固定にした（README）。
import { getStage } from "./stage-controller";
import { stageHost } from "./browser-env";

type Mode = "frame" | "lifted" | "hidden";

let frame: HTMLElement | null = null;
let observer: ResizeObserver | null = null;

const setMode = (host: HTMLElement, mode: Mode) => {
  host.dataset.stageAt = mode;
};

const watchFrame = (el: HTMLElement | null) => {
  observer?.disconnect();
  observer = null;
  if (!el || typeof ResizeObserver === "undefined") return;
  observer = new ResizeObserver(() => {
    if (frame === el && stageHost()?.dataset.stageAt === "frame")
      getStage().resize(el.clientWidth, el.clientHeight, null);
  });
  observer.observe(el);
};

/** 止まっている間の置き場所。frame が null なら body に戻して隠す */
export function restStage(next: HTMLElement | null) {
  const host = stageHost();
  if (!host) return;
  frame = next;
  watchFrame(next);
  if (!next) {
    if (host.parentElement !== document.body) document.body.appendChild(host);
    setMode(host, "hidden");
    return;
  }
  if (host.parentElement !== next) {
    // ポスター・静止画の上、操作の部品（島）の下
    const poster = next.querySelector(
      ":scope > .atelier__poster, :scope > [data-atelier-still]",
    );
    next.insertBefore(host, poster ? poster.nextSibling : next.firstChild);
  }
  setMode(host, "frame");
  // perf（2026-12-19。Task 10C の修正 2）: ここで clientWidth を読むと、入れ替えの直後（after-swap の中）に行き先のページ全体の
  // style と layout を強いる（料金で約 450 要素・35〜65ms。CPU を 3 倍に絞ると 100ms を超える。walk:312 の窓の中）。
  // 大きさは watchFrame の ResizeObserver の最初の知らせで渡す（描く前の layout の後に届くので、最初の描画には間に合う）。
  // ResizeObserver が無い環境だけ、ここで読む
  if (typeof ResizeObserver === "undefined")
    getStage().resize(next.clientWidth, next.clientHeight, null);
}

/** 歩く間の置き場所（画面に固定）。歩き出す前の枠の構図を保つ */
export function liftStage() {
  const host = stageHost();
  if (!host) return;
  const rect = frame?.getBoundingClientRect();
  const w = window.innerWidth;
  const h = window.innerHeight;
  const onScreen =
    rect &&
    rect.bottom > 0 &&
    rect.top < h &&
    rect.width > 0 &&
    rect.height > 0;
  if (host.parentElement !== document.body) document.body.appendChild(host);
  setMode(host, "lifted");
  getStage().resize(
    w,
    h,
    onScreen
      ? { x: rect.left, y: rect.top, w: rect.width, h: rect.height }
      : null,
  );
}
