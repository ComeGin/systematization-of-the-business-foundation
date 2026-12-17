// Chatwoot のウィジェットを、ページ移動（page-transition の Router。Astro の ClientRouter）の <body> の入れ替えをまたいで持ち越す（2026-12-17 の Task 4）。
// Chatwoot の SDK（sdk.js）は <body> の末尾に次の 3 つを足す（2026-12-17 に開発の Chatwoot v4 で確かめた。e2e/flows/chat.spec.ts の chat survives navigation）:
//   style#cw-widget-styles・div#cw-widget-holder（iframe#chatwoot_live_chat_widget を含む）・div#cw-bubble-holder（ランチャー）
// 入れ替えでこれらが <body> から外れると、iframe が読み込み直され、開いていた会話の画面が消える。
// そこで astro:before-swap で、今の要素に data-astro-transition-persist を付け、行き先の <body> に同じ印の空の要素を置く。
// Astro の swapBodyElement が、空の要素の所へ今の要素を移す（moveBefore が使えるブラウザでは iframe を読み込み直さない）。
// SDK 自身も astro:before-swap で、行き先の <body> に同じ id の要素が無ければ、今の要素を行き先の文書へ appendChild する
// （別の文書へ移るので iframe が読み込み直される。2026-12-17 に開発の Chatwoot の sdk.js で確かめた）。空の要素に同じ id を付けておくと、SDK は移さない。
// ChatLoader のリスナーは SDK を読み込む前に付けるので、SDK のリスナーより先に動く。
// SDK の更新で id が変わると黙って持ち越さなくなる（e2e の chat survives navigation が気づく）。

/** SDK が <body> に足す要素の id */
export const WIDGET_IDS = ["cw-widget-styles", "cw-widget-holder", "cw-bubble-holder"] as const;
const PERSIST_ATTR = "data-astro-transition-persist";

/** 今の文書のウィジェットを、行き先の文書（newDocument）へ持ち越す印を付ける。読み込む前（要素が無い）なら何もしない */
export function carryWidget(current: Document, next: Document): void {
  for (const id of WIDGET_IDS) {
    const el = current.getElementById(id);
    if (!el || el.parentElement !== current.body) continue;
    const key = `chatwoot-${id}`;
    el.setAttribute(PERSIST_ATTR, key);
    if (next.body.querySelector(`[${PERSIST_ATTR}="${key}"]`)) continue;
    const placeholder = next.createElement(el.tagName.toLowerCase());
    placeholder.setAttribute(PERSIST_ATTR, key);
    // SDK の持ち越し（別の文書への appendChild）を止める印。Astro がこの要素を今の要素に置き換える
    placeholder.id = id;
    next.body.appendChild(placeholder);
  }
}
