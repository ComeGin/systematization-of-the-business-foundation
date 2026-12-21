// 移った先で「どこへスクロールするはずだったか」を覚える（2026-12-17 の Task 7 の修正ラウンド 1）。
//
// ClientRouter は入れ替えの直後（astro:page-load より前）に、戻る・進むなら履歴に残した位置（history.state.scrollY）へ、
// # 付きのリンクならその的へ移る。ところが章（story の StoryChapter）は page-load で pin の枠（pin-spacer。画面の高さほど）を足すので、
// 足した後の文書では位置がずれる（# の的は上の章の数 × 画面の高さだけ下へ、戻る・進むは枠の無い短い文書で切り詰めた位置のまま）。
// そこで、移動の始まり（astro:before-preparation）に「移るはずの位置」を控えておき、枠を足した側（story/client/chapter.ts）が
// ScrollTrigger.refresh() の後に takeScrollIntent() で受け取って移り直す。
// 2026-12-20（Task 16a）: 章の頭は CSS の sticky で留め、場所は最初の描画の前から取るので枠は足さなくなった。フォントなどで位置が変わる場合のために、移り直しは残す。
//
// - 控えるのは移動の始まり。戻る・進むでは、popstate の後なので history.state はもう行き先のもの。
//   入れ替えの後では、Astro が切り詰めた位置で scrollend が history.state を書き換えてしまうので遅い。
// - 最初の文書（直接開いた・再読み込み）は、Router のモジュールを読んだ時点で決める（再読み込み・履歴での来訪は残った位置、ほかは #）。
// - 受け取る側が無いページ（章の無いページ）では、次の移動で上書きされるだけ。
// Router.astro が trackScrollIntent() を 1 回呼ぶ（全ページに Router があるので、最初の文書から見張れる）。
//
// 2026-12-18（Task 10。Task 7 の持ち越し ①）: 控えた位置に、どの移動のものか（その移動の AbortSignal）を添える。
// 移動が重なると（歩いている途中にもう一度リンクを押す）、前の移動の astro:page-load が次の移動の始まりの後に届き、
// 前のページの initChapters が次の移動の位置を受け取って消してしまう。受け取る側は、画面の中身の世代（navGenerations.shown）と
// 控えた位置の移動の番号が同じで、新しい移動の途中でない（superseded() が偽）ときだけ受け取る。

import { navGenerations, type NavGenerations } from "./generation";

export type ScrollIntent =
  | { kind: "restore"; y: number }
  | { kind: "hash"; id: string }
  | { kind: "none" };

export interface ScrollFacts {
  /** 戻る・進む（または再読み込み・履歴での来訪）か */
  traverse: boolean;
  /** 行き先の URL の #（"#id" か ""） */
  hash: string;
  /** 行き先の履歴に残っていた縦の位置（history.state.scrollY） */
  savedY: unknown;
}

/** 移るはずの位置を決める（純粋な関数）。戻る・進むは残った位置、それ以外は # の的、どちらも無ければ何もしない */
export function decideScrollIntent({
  traverse,
  hash,
  savedY,
}: ScrollFacts): ScrollIntent {
  if (
    traverse &&
    typeof savedY === "number" &&
    Number.isFinite(savedY) &&
    savedY >= 0
  )
    return { kind: "restore", y: savedY };
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw) return { kind: "none" };
  let id = raw;
  try {
    id = decodeURIComponent(raw);
  } catch {
    // 符号のほどけない # は、そのままの文字を的の名前にする
  }
  return { kind: "hash", id };
}

/** 控えた位置と、その移動の AbortSignal（最初の文書は null。世代 0） */
interface Pending {
  intent: ScrollIntent;
  signal: AbortSignal | null;
}

export interface ScrollIntentStore {
  /** 移るはずの位置を控える（signal はその移動のもの。最初の文書は null） */
  set(intent: ScrollIntent, signal: AbortSignal | null): void;
  /**
   * 今の画面の中身の移動の位置を受け取る（受け取った後は「何もしない」に戻す）。
   * 控えた位置が別の移動のもの・新しい移動の途中なら { kind: "none" } を返し、控えは残す（後の移動の page-load が受け取る）
   */
  take(): ScrollIntent;
}

const NONE: ScrollIntent = { kind: "none" };

/** 世代を見て受け渡す控え（純粋に近い形。テストでは createNavGenerations() を渡す） */
export function createScrollIntentStore(gens: NavGenerations): ScrollIntentStore {
  let pending: Pending = { intent: NONE, signal: null };
  return {
    set(intent, signal) {
      pending = { intent, signal };
    },
    take() {
      if (gens.superseded()) return NONE;
      const seq = pending.signal === null ? 0 : gens.seqOf(pending.signal);
      if (seq === undefined || seq !== gens.shown) {
        // 画面より古い移動の控えは、もう受け取る側が来ないので捨てる（新しい移動のものは残す）
        if (seq === undefined || seq < gens.shown) pending = { intent: NONE, signal: null };
        return NONE;
      }
      const { intent } = pending;
      pending = { intent: NONE, signal: null };
      return intent;
    },
  };
}

const store = createScrollIntentStore(navGenerations);
let tracking = false;

const savedScrollY = () =>
  (history.state as { scrollY?: unknown } | null)?.scrollY;

/** 見張りを始める（Router が 1 回呼ぶ。2 回目以降は何もしない） */
export function trackScrollIntent(): void {
  if (tracking || typeof document === "undefined") return;
  tracking = true;
  const entry = performance.getEntriesByType?.("navigation")[0] as
    PerformanceNavigationTiming | undefined;
  const traverse = entry?.type === "back_forward" || entry?.type === "reload";
  store.set(
    decideScrollIntent({
      traverse,
      hash: location.hash,
      savedY: traverse ? savedScrollY() : undefined,
    }),
    null,
  );
  document.addEventListener("astro:before-preparation", (event) => {
    const traverse = event.navigationType === "traverse";
    // この見張りは Router の begin より先に呼ばれる（Router が trackScrollIntent() を先に呼ぶ）。番号は受け取るときに引く
    store.set(
      decideScrollIntent({
        traverse,
        hash: event.to.hash,
        savedY: traverse ? savedScrollY() : undefined,
      }),
      event.signal,
    );
  });
}

/**
 * 今のページで移るはずの位置を受け取る（受け取った後は「何もしない」に戻す。1 ページで 1 回だけ移り直す）。
 * 画面の中身の移動のものでなければ { kind: "none" }（前の移動の遅れた page-load が、次の移動の位置を消さない）
 */
export function takeScrollIntent(): ScrollIntent {
  return store.take();
}

/** 移るはずの位置へ移る。移った縦の位置を返す（移らなかったら null） */
export function applyScrollIntent(intent: ScrollIntent): number | null {
  if (intent.kind === "restore") {
    window.scrollTo({ left: 0, top: intent.y, behavior: "instant" });
    return window.scrollY;
  }
  if (intent.kind === "hash") {
    const target = document.getElementById(intent.id);
    if (!target) return null;
    // scroll-padding-top（固定のヘッダーの分。global.css）が効く
    target.scrollIntoView({ block: "start", behavior: "instant" });
    return window.scrollY;
  }
  return null;
}
