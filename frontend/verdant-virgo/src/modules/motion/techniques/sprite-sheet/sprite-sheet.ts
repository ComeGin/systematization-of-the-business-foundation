// SpriteSheet.astro の動き（2026-12-18 の Task 9C。自作）。状態は machine.ts の transition だけで決め、根の data-rb-state に書く。
// 絵を送るのは CSS（steps() の animation）。動きが終わったこと（animationend）を end として状態機械へ返す。
// perf: 絵の連なり（data-sprite-src）は、動きを減らす設定でなく、画面に近づいた（200px 手前）ときだけ読む。読み終えるまでは
// 0 枚目の小さな絵のまま、どの出来事でも状態を変えない（跳ねる arrive は読み終えてから送る）。2026-12-18 の修正ラウンド 1。
import { transition, type SpriteEvent, type SpriteState } from "./machine";

const REDUCED = "(prefers-reduced-motion: reduce)";

export function mountSpriteSheet(root: HTMLElement): () => void {
  const frames = root.querySelector<HTMLElement>("[data-sprite-frames]");
  let state: SpriteState = "idle";
  let hops = 0;
  let loaded = false;
  let loading = false;
  let near = false;
  let arrived = false;
  let disposed = false;
  const media = window.matchMedia(REDUCED);
  const write = () => {
    root.setAttribute("data-rb-state", state);
    root.setAttribute("data-rb-hops", String(hops));
  };
  /** 指が載っているか、根の中にフォーカスがあるか */
  const engaged = () => root.matches(":hover") || root.contains(document.activeElement);

  const send = (event: SpriteEvent) => {
    // a11y: 動きを減らす設定では、どの出来事でも状態を変えない（0 枚目のまま）
    if (media.matches || !frames || !loaded) return;
    const next = transition(state, event);
    if (next === state) return;
    state = next;
    if (next === "hop") hops += 1;
    write();
  };

  const onEnd = (event: AnimationEvent) => {
    if (event.target !== frames) return;
    send("end");
    // 跳ね・戻りの間に指が載った・フォーカスが入ったときは、終わってから振り向く
    if (state === "idle" && engaged()) send("point");
  };
  const onPoint = () => send("point");
  const onLeave = () => {
    if (!engaged()) send("leave");
  };
  const onFocusOut = (event: FocusEvent) => {
    if (!root.contains(event.relatedTarget as Node | null) && !root.matches(":hover")) send("leave");
  };
  /** 絵の連なりを読む（1 回だけ）。読み終えたら絵を替え、先に画面に入っていたら跳ねる */
  const load = () => {
    const src = root.dataset.spriteSrc;
    if (loaded || loading || !near || media.matches || !src) return;
    loading = true;
    const image = new Image();
    image.decoding = "async";
    image.onload = () => {
      if (disposed) return;
      loaded = true;
      root.setAttribute("data-sprite-loaded", "");
      if (arrived) send("arrive");
      else if (engaged()) send("point");
    };
    image.onerror = () => {
      // 読めなければ 0 枚目のまま（動かさない）
      loading = false;
    };
    image.src = src;
  };

  // 動きを減らす設定へ途中で替わったら idle に戻す（CSS は最初の描画から止めている）。戻したら、近くにいれば読む
  const onMedia = () => {
    if (media.matches) {
      state = "idle";
      write();
    } else load();
  };

  // 画面の 200px 手前に近づいたら、絵の連なりを読む
  const approach = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        approach.disconnect();
        near = true;
        load();
      }
    },
    { rootMargin: "200px" },
  );
  if (frames) approach.observe(frames);

  // 初めて画面に入った（6 割が見えた）ときだけ跳ねる（arrive は 1 回）
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        arrived = true;
        send("arrive");
      }
    },
    { threshold: 0.6 },
  );
  if (frames) observer.observe(frames);

  frames?.addEventListener("animationend", onEnd);
  root.addEventListener("pointerenter", onPoint);
  root.addEventListener("pointerleave", onLeave);
  root.addEventListener("focusin", onPoint);
  root.addEventListener("focusout", onFocusOut);
  media.addEventListener("change", onMedia);
  write();
  root.setAttribute("data-rb-ready", "");

  return () => {
    disposed = true;
    approach.disconnect();
    observer.disconnect();
    frames?.removeEventListener("animationend", onEnd);
    root.removeEventListener("pointerenter", onPoint);
    root.removeEventListener("pointerleave", onLeave);
    root.removeEventListener("focusin", onPoint);
    root.removeEventListener("focusout", onFocusOut);
    media.removeEventListener("change", onMedia);
  };
}
