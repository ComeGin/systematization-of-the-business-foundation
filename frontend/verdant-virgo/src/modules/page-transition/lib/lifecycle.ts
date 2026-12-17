// ClientRouter のもとでのページの一生（設計書 §6.7）。
// ClientRouter は <body> を入れ替えるだけで、文書（window・document）はそのまま残る。
// そのため、ページの要素に結びつく処理（要素へのイベント・IntersectionObserver・setInterval・GSAP など）は
// astro:page-load で作り、astro:before-swap で片付けないと、入れ替えの後に古い要素を握ったまま残る（漏れ・二重の登録）。
//
// 使い方（モジュールの <script> の最上位で 1 回だけ呼ぶ。モジュールの <script> は文書ごとに 1 回しか実行されない）:
//   onPage(() => {
//     const el = document.querySelector(...);
//     const ac = new AbortController();
//     el.addEventListener("click", ..., { signal: ac.signal });
//     return () => ac.abort();
//   });
//
// 起動の時機（2026-12-17 のレビューの指摘 1）:
// - 最初の読み込みの astro:page-load は、ClientRouter が window の load で送る（画像・three の読み込みを待つので遅い）。
//   それを待つと、ボタン（同意バナー・Mobile のメニュー）が load まで反応しない。そこで、登録した時点で
//   まだ最初の文書のまま（移動が始まっていない）なら setup をすぐ呼ぶ。最初の page-load がまだなら、それでは二重に呼ばない。
// - 最初の page-load の後に登録したとき（計測の起動のように、手が空くのを待ってから登録するもの）も、すぐ setup を呼ぶ。
//   以前はここで呼ばず、最初のページで setup が走らないままになっていた（1 回目の移動で後始末が呼ばれない）。
// - 移動が始まった後（astro:before-preparation の後）に登録したときは、行き先の page-load を待つ。

/** setup の返す後始末（無くてもよい） */
export type PageCleanup = () => void;

/** 文書（target）ごとの状態。最初の page-load が済んだか、移動が始まったか */
type PageState = { initialPending: boolean; navigating: boolean };

const states = new WeakMap<EventTarget, PageState>();

/**
 * target のページの状態を見始める（同じ target には 1 回だけ）。document はこのモジュールを読んだ時点で見始める。
 * initialPending は、最初の page-load がまだ来ていないか（document は readyState で決める。単体テストでは既定の true）。
 * 単体テストでは、イベントを送る前にこれを呼ぶと「モジュールを読んだ時点」を作れる。
 */
export function trackPage(
  target: EventTarget,
  initialPending = true,
): PageState {
  let state = states.get(target);
  if (state) return state;
  const created: PageState = { initialPending, navigating: false };
  states.set(target, created);
  target.addEventListener("astro:page-load", () => {
    created.initialPending = false;
    created.navigating = false;
  });
  target.addEventListener("astro:before-preparation", () => {
    created.navigating = true;
  });
  state = created;
  return state;
}

if (typeof document !== "undefined")
  trackPage(document, document.readyState !== "complete");

/**
 * 登録した時点で移動の途中でなければすぐ setup を呼び（上の「起動の時機」）、以後は astro:page-load ごとに setup を呼び、astro:before-swap でその後始末を呼ぶ。戻り値で聞くのをやめる（残っていた後始末も呼ぶ）。
 * setup・後始末が例外を投げても、console.error に出して次のページでまた呼ぶ（1 つの部品の失敗でほかのページを止めない）。
 * target は既定で document（単体テストでは EventTarget を渡す）。
 */
export function onPage(
  setup: () => void | PageCleanup,
  target: EventTarget = document,
): () => void {
  let cleanup: PageCleanup | undefined;
  const state = trackPage(target);
  // すぐ setup を呼んだので、来るはずの最初の page-load は飛ばす（1 回だけ）
  let skipInitial = false;

  const teardown = () => {
    const done = cleanup;
    cleanup = undefined;
    if (!done) return;
    try {
      done();
    } catch (error) {
      console.error("[page-transition] ページの後始末で失敗しました", error);
    }
  };
  const setupNow = () => {
    // before-swap を挟まずに page-load が続いたとき（戻る・進むの中断など）も、二重に作らない
    teardown();
    try {
      const result = setup();
      if (typeof result === "function") cleanup = result;
    } catch (error) {
      console.error("[page-transition] ページの準備で失敗しました", error);
    }
  };
  const load = () => {
    if (skipInitial) {
      skipInitial = false;
      return;
    }
    setupNow();
  };

  const swap = () => {
    // 入れ替えの後の page-load は新しいページのもの（最初の page-load の前に移動が始まったときも、飛ばさない）
    skipInitial = false;
    teardown();
  };

  target.addEventListener("astro:page-load", load);
  target.addEventListener("astro:before-swap", swap);
  if (!state.navigating) {
    skipInitial = state.initialPending;
    setupNow();
  }
  return () => {
    target.removeEventListener("astro:page-load", load);
    target.removeEventListener("astro:before-swap", swap);
    teardown();
  };
}
