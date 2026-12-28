// ページごとに 3D の層をつなぐ（設計書 §5・§6.3・§6.5。2026-12-17 の Task 4）。AtelierStage.astro の <script> が文書ごとに 1 回だけ呼ぶ。
// - 冒頭の場所（AtelierPlace・トップのヒーロー。[data-place]）があれば、その枠（[data-stage-frame]）へ canvas を移し、ensure する。
//   最初の文書（直接の来訪・リロード）では、読み込みが終わって手が空いてから ensure する（three・glb は重い。以前の島と同じ）。
//   ページを移った後は、すぐ ensure する（規約から移ったときは、ここで初めて three を読み、歩かずに行き先へ置く。設計書 §6.5）。
// - 枠が画面の外に出たら覆う（setVeiled(true)。描かない）、戻ったら外す（設計書 §5）。
// - 場所の無いページ（規約・ポリシー）は覆ったまま。3D がまだ無ければ読み込まない（検索から規約に直接来た人に three を読ませない）。
// - 重なる移動（2026-12-17 の Task 5）: 画面の中身が最後の移動より古い間（page-transition の navGenerations.superseded()。
//   前の移動の入れ替え・page-load が次の移動の途中に届いた、または今のページから移り始めた）は、層を枠へ戻さず、覆いも上げ下げしない
//   （次の移動が画面に固定して歩かせている層を、古いページの枠に戻さない）。
// page-transition はモジュールの公開口から読む（lib/ を直に読まない。2026-12-20 の最終レビュー。台帳 69 ⑤）
import { navGenerations, onPage } from "@/modules/page-transition/client";
import { whenIdle } from "./idle";
import { restStage } from "./layout";
import { getStage, type Place } from "./stage-controller";

let bound = false;
/** Router が移動を行ったか（最初の文書のときだけ手が空くのを待つ） */
let navigated = false;

const placeOnPage = () => {
  const el = document.querySelector<HTMLElement>("main [data-place]");
  const place = el?.dataset.place as Place | undefined;
  if (!el || !place) return null;
  // 同意バナーの間に畳んだ帯（記事と /tools/。2026-12-22）は「場所が無い」として扱う（規約のページと同じく覆ったまま。大きさ 0 の枠で描かない）。
  // 属性の照合だけで決め、layout を読まない（入れ替えの直後に読むと行き先のページ全体の layout を強いる。layout.ts の perf のコメント）
  if (el.matches("html[data-consent-pending] [data-fold-while-consent]")) return null;
  return {
    el,
    place,
    frame: el.querySelector<HTMLElement>("[data-stage-frame]") ?? el,
  };
};

/**
 * 移動が終わらなかったとき（page-load が来ない。Router の取り戻し）に、層を今のページに戻す。
 * 歩いていれば打ち切って今のページの場所に置き（jump）、枠に戻し、枠が画面に見えていれば覆いを外す。
 */
export function settleStageOnPage() {
  const stage = getStage();
  const found = placeOnPage();
  restStage(found?.frame ?? null);
  if (!found) {
    stage.setVeiled(true);
    return;
  }
  stage.jump(found.place);
  const rect = found.frame.getBoundingClientRect();
  const visible =
    rect.bottom > 0 &&
    rect.top < window.innerHeight &&
    rect.width > 0 &&
    rect.height > 0;
  stage.setVeiled(!visible);
  // このページの page-load で用意を飛ばしていた（次の移動の途中だった）ときのために、見えていれば用意する（live なら何もしない）
  if (visible) void stage.ensure(found.place);
}

export function bindStagePages() {
  if (bound) return;
  bound = true;
  const stage = getStage();

  // 入れ替えの直後に、canvas を行き先の枠へ移す（page-load を待つと、行き先の画面に一瞬 3D が出ない）
  document.addEventListener("astro:after-swap", () => {
    navigated = true;
    // 前の移動の入れ替えが次の移動の途中に届いた: 次の移動が固定した層をそのままにする（次の移動の入れ替えで行き先の枠へ移す）
    if (navGenerations.superseded()) return;
    restStage(placeOnPage()?.frame ?? null);
  });

  // タブが裏から戻ったら、止まっていた描画の繰り返しを起こす（裏の間は層が描かない）
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") stage.wake();
  });

  onPage(() => {
    const found = placeOnPage();
    // 前の移動の page-load が次の移動の途中に届いたときは、層を動かさない（観測は作る。次の移動が取りやめになって
    // このページに残ったら、Router の取り戻し〈settleStageOnPage〉が層を戻し、以後の観測が覆いを上げ下げする）
    const stale = navGenerations.superseded();
    if (!stale) restStage(found?.frame ?? null);
    if (!found) {
      if (!stale) stage.setVeiled(true);
      return;
    }
    let cancelIdle: (() => void) | null = null;
    const ensure = () => {
      if (navigated) void stage.ensure(found.place);
      else cancelIdle ??= whenIdle(() => void stage.ensure(found.place));
    };
    if (typeof IntersectionObserver === "undefined") {
      if (stale) return;
      stage.setVeiled(false);
      ensure();
      return () => cancelIdle?.();
    }
    const io = new IntersectionObserver((entries) => {
      // 移動の途中（画面の中身が最後の移動より古い）は、覆いを上げ下げしない・用意もしない（Router が外した覆い・付けた覆いを、前のページの枠の判定で戻さない）
      if (navGenerations.superseded()) return;
      const visible = entries.some((e) => e.isIntersecting);
      if (!stage.walking) stage.setVeiled(!visible);
      if (visible) ensure();
    });
    io.observe(found.frame);
    return () => {
      io.disconnect();
      cancelIdle?.();
    };
  });

  // 開発のときだけ、e2e（e2e/flows/walk.spec.ts）が場所・歩いている途中か・資源の数を読む口
  if (import.meta.env.DEV) {
    (window as Window & { __atelierDebug?: unknown }).__atelierDebug = {
      place: () => getStage().place,
      walking: () => getStage().walking,
      stats: () => getStage().stats(),
    };
  }
}
