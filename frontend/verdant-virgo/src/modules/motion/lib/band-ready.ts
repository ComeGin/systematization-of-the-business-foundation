// editorial の Swipe の静的な帯（[data-swipe-track]）の中の island が、水和を終えたかを待つ（2026-12-19。Task 10B の修正 1。コーディネーターの指示）。
// SwipeCarouselIsland が、帯の li の中身を Carousel へ移してよいかを決めるのに使う。
//
// なぜ astro:hydrate では足りないか: Astro は React の hydrateRoot を呼んだ直後に ssr の属性を外して astro:hydrate を送るが、React 19 は
// 水和を後のフレームで行う。その間に DOM を移すと水和が合わず、React は元の li に描き直し、Carousel に移した方は水和していない古い写しになる
// （スマホのトップのサービスのカードが、8 回の読み込みのうち 5 回で傾かなかった）。
// そこで、帯の中の React Bits の包みの根（[data-rb]）が、すべて data-rb-ready（useHydrated が水和の後の effect で付ける）になるのを待つ。
//
// - 帯に island が無い（罫線の一覧・カードの一覧）: すぐ ready。
// - 帯に island があるが [data-rb] の根が無い（印の無い island）: ssr の属性が全部外れたら ready（前と同じ扱い。今のサイトには無い）。
// - 注意: [data-rb] の根を持つのに data-rb-ready を付けない島を帯に入れると、上限（5 秒）まで待ってから静的な帯のままになる
//   （Carousel は載らない）。例: BentoGalleryIsland の根（:175）は data-rb-ready を付けない。帯に入れる島は useHydrated の readyAttribute を根に付ける。
// - 待つ長さには上限がある。帯が画面に入ってから timeoutMs を過ぎても揃わなければ static（静的な帯のまま。空の Carousel を出さない）。
//   上限を「帯が画面に入ってから」数えるのは、中の island（client:visible）が画面に入るまで水和を始めないため（Carousel は 400px 手前で水和する）。
// - ページを去る（astro:before-swap）・戻り値の後始末を呼ぶ: 見張り・タイマーを止め、onDone は呼ばない（page-transition の lifecycle と同じ。
//   要素はすぐ捨てられるので、何も元に戻さない）。

export type BandReadyResult = "ready" | "static";

/** いまの帯が移してよい状態か */
export function bandIsReady(track: Element): boolean {
  if (track.querySelector("astro-island") === null) return true;
  const roots = [...track.querySelectorAll("[data-rb]")];
  if (roots.length === 0)
    return track.querySelector("astro-island[ssr]") === null;
  return roots.every((root) => root.hasAttribute("data-rb-ready"));
}

/**
 * 帯が ready になるのを待ち、onDone を 1 回だけ呼ぶ（"ready" か、上限を過ぎたら "static"）。戻り値は後始末（待つのをやめる。onDone は呼ばない）。
 * @param track 静的な帯（[data-swipe-track]）
 */
export function waitForBandReady(
  track: Element,
  {
    timeoutMs,
    onDone,
  }: { timeoutMs: number; onDone: (result: BandReadyResult) => void },
): () => void {
  if (bandIsReady(track)) {
    onDone("ready");
    return () => {};
  }
  let finished = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const mutations = new MutationObserver(() => {
    if (bandIsReady(track)) finish("ready");
  });
  // 上限の時計は、帯が画面に入ってから動かす
  const visibility = new IntersectionObserver((entries) => {
    if (timer === undefined && entries.some((entry) => entry.isIntersecting))
      timer = setTimeout(() => finish("static"), timeoutMs);
  });
  const stop = () => {
    finished = true;
    mutations.disconnect();
    visibility.disconnect();
    if (timer !== undefined) clearTimeout(timer);
    document.removeEventListener("astro:before-swap", stop);
  };
  function finish(result: BandReadyResult) {
    if (finished) return;
    stop();
    onDone(result);
  }
  mutations.observe(track, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["data-rb-ready", "ssr"],
  });
  // 静的な帯は Carousel が載るまで見えている（display: none になるのは載った後）ので、ここで見張れる
  visibility.observe(track);
  document.addEventListener("astro:before-swap", stop);
  return stop;
}
