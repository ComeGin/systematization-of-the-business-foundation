// 入ると 1 回だけ動く部品の共通の動き（2026-12-18 の Task 9C の修正ラウンド 1。自作）。状態は machine.ts の next だけで決める。
// - 読み込んだときに画面の下にある根だけを armed にする（trim-path の armOnLoad。見えている絵を消し直さない）
// - 画面に十分入ったら play（根の高さの半分か、画面の高さの半分の小さい方が見えたら。高い根でも armed のまま残らない）。CSS の animation の終わり（animationend。名前が endAnimation のもの）で done
// - 区切りは根の高さと画面の高さで決まるので、armed の間は大きさの変化（根の ResizeObserver・window の resize）を見張り、
//   区切りが変わったら IntersectionObserver を作り直す（修正ラウンド 3。マウントの後に画面が縮んでも armed のまま残らない）
// - 根の中へフォーカスが入ったら、すぐ done（拭い出しなどを待たずに全部見せる）
// - 動きを減らす設定では static のまま（CSS も最初の描画から armed・play の形を当てない）
import { armOnLoad } from "../trim-path/progress";
import { MAX_PLAY_MS, next, type PlayEvent, type PlayState } from "./machine";

const REDUCED = "(prefers-reduced-motion: reduce)";

export interface PlayOnceOptions {
  /** 終わりを知らせる CSS の animation の名前（@keyframes の名前） */
  endAnimation: string;
  /** 根のどれだけが見えたら動くか（既定 0.5）。根が画面より高いときは、画面の高さのこの割合が見えたら動く */
  threshold?: number;
}

/**
 * 入ったとみなすか（2026-12-18 の修正ラウンド 2）。見えている高さが「根の高さ × threshold」か「画面の高さ × threshold」の小さい方以上。
 * 根が画面の高さの 2 倍より高いと、根の半分が同時に見えることは無いので、画面の側でも測る。
 */
export function entered(visibleHeight: number, rootHeight: number, viewportHeight: number, threshold = 0.5): boolean {
  if (visibleHeight <= 0 || rootHeight <= 0) return false;
  return visibleHeight >= Math.min(threshold * rootHeight, threshold * viewportHeight);
}

/** 上の判定の境目で IntersectionObserver が呼ばれるように、割合の区切りを決める（[0, threshold] に、高い根の境目を足す） */
export function enterThresholds(rootHeight: number, viewportHeight: number, threshold = 0.5): number[] {
  const tall = rootHeight > 0 ? Math.min(1, (threshold * viewportHeight) / rootHeight) : threshold;
  return [...new Set([0, threshold, tall])].sort((a, b) => a - b);
}

export function mountPlayOnce(root: HTMLElement, { endAnimation, threshold = 0.5 }: PlayOnceOptions): () => void {
  const media = window.matchMedia(REDUCED);
  let state: PlayState = "static";
  let fallback = 0;
  const write = () => root.setAttribute("data-rb-state", state);
  // 入りの見張り（armed の間だけ。下で作る）
  let unwatch = () => undefined as void;
  const send = (event: PlayEvent) => {
    const after = next(state, event);
    if (after === state) return;
    state = after;
    write();
    if (state !== "armed") unwatch();
    if (state === "play") {
      // animationend が届かないとき（タブが隠れた・要素が消えた）でも、上限の時間で終わった形にする
      fallback = window.setTimeout(() => send("end"), MAX_PLAY_MS);
    } else window.clearTimeout(fallback);
  };

  if (!media.matches && armOnLoad(root.getBoundingClientRect().top, window.innerHeight)) {
    state = "armed";
  }
  write();
  root.setAttribute("data-rb-ready", "");
  if (state === "static") return () => undefined;

  // threshold が [0, 0.5] だけだと、根が画面の 2 倍より高いとき見える割合が 0.5 を越えず、0 を越えた後に呼ばれない。
  // 画面の高さの半分が見えたときの割合（0.5 × 画面の高さ ÷ 根の高さ）も区切りに足す。
  // この割合は根と画面の高さで変わるので、変わったら observer を作り直す（作り直した observer は最初に今の交差を知らせる）
  let observer: IntersectionObserver | null = null;
  let current = "";
  const observe = () => {
    const thresholds = enterThresholds(root.getBoundingClientRect().height, window.innerHeight, threshold);
    const key = thresholds.join(",");
    if (observer && key === current) return;
    current = key;
    observer?.disconnect();
    observer = new IntersectionObserver(
      (entries) => {
        const hit = entries.some(
          (entry) =>
            entry.isIntersecting &&
            entered(entry.intersectionRect.height, entry.boundingClientRect.height, window.innerHeight, threshold),
        );
        if (hit) send("enter");
      },
      { threshold: thresholds },
    );
    observer.observe(root);
  };
  const resize = new ResizeObserver(() => observe());
  observe();
  resize.observe(root);
  window.addEventListener("resize", observe);
  let watching = true;
  unwatch = () => {
    if (!watching) return;
    watching = false;
    observer?.disconnect();
    observer = null;
    resize.disconnect();
    window.removeEventListener("resize", observe);
  };
  const onEnd = (event: AnimationEvent) => {
    if (event.animationName === endAnimation) send("end");
  };
  const onFocus = () => send("focus");
  const onMedia = () => {
    if (media.matches) send("reduce");
  };
  root.addEventListener("animationend", onEnd);
  root.addEventListener("focusin", onFocus);
  media.addEventListener("change", onMedia);

  return () => {
    unwatch();
    window.clearTimeout(fallback);
    root.removeEventListener("animationend", onEnd);
    root.removeEventListener("focusin", onFocus);
    media.removeEventListener("change", onMedia);
  };
}
