// 移動の世代（2026-12-17 の Task 5。設計書 §6.1、計画の Review Focus 3「歩いている途中に、もう一度リンクを押す・戻るを押す」）。
// 移動（astro:before-preparation）ごとに番号を 1 つ進め、画面に出ている中身がどの移動のものかを覚える。
//
// ClientRouter は新しい移動を始めると前の移動を abort する。取得（loader）の途中なら前の移動はそこで止まるが、
// 取得と歩きが済んだ後（View Transitions が前の画面を写している間）に次の移動が始まると、前の移動の入れ替え（before-swap・after-swap）と
// astro:page-load は、次の移動の始まりの後に届く。そのとき前の移動の続き（溶かす印を外す・フォーカスを移す・3D の層を枠へ戻す・
// 覆いの上げ下げ）を行うと、新しい移動の途中の画面を崩す（中身が見えたまま歩く・層が枠に戻って固定が外れる・古いページの h1 にフォーカス）。
// Router（components/Router.astro）と 3D の層のつなぎ（atelier の stage/bind.ts）は、superseded() が真の間はそれらを捨てる。
//
// Router が呼ぶ: begin（before-preparation）・enter（before-swap）・settle（取り戻し）。ほかは superseded() と latest を読むだけ。

export interface NavGenerations {
  /** 移動が始まった（before-preparation）。signal はその移動の AbortSignal。この移動の番号を返す */
  begin(signal: AbortSignal): number;
  /** 入れ替える（before-swap。signal はその移動のもの）。画面の中身はこの移動のものになる */
  enter(signal: AbortSignal): void;
  /** 移動が終わらずに今のページへ戻した（Router の取り戻し）。画面の中身を最後の移動の世代とみなす */
  settle(): void;
  /**
   * その移動の番号（begin を通った signal だけ。通っていなければ undefined）。
   * 2026-12-18（Task 10）: 移るはずの位置（scroll-intent）が、どの移動のものかを確かめるために足した
   */
  seqOf(signal: AbortSignal): number | undefined;
  /** 最後に始まった移動の番号（まだ無ければ 0） */
  readonly latest: number;
  /** 画面の中身の世代（最初の文書は 0） */
  readonly shown: number;
  /**
   * 画面の中身が、最後に始まった移動より古い（新しい移動の途中）か。
   * 途中の移動が 1 つだけのとき（今のページから移り始めた）も真。入れ替えた後・取り戻した後は偽。
   */
  superseded(): boolean;
}

export function createNavGenerations(): NavGenerations {
  let latest = 0;
  let shown = 0;
  const seqOf = new WeakMap<AbortSignal, number>();
  return {
    begin(signal) {
      latest += 1;
      seqOf.set(signal, latest);
      return latest;
    },
    enter(signal) {
      // begin を通っていない移動（起こらないはず）は、最後の移動のものとみなす。
      // 遅れて届いた古い移動の signal で shown を下げない（2026-12-20 の最終レビュー。台帳 69 ①。今の Astro では古い移動の before-swap は来ないが守る）
      shown = Math.max(shown, seqOf.get(signal) ?? latest);
    },
    settle() {
      shown = latest;
    },
    seqOf(signal) {
      return seqOf.get(signal);
    },
    get latest() {
      return latest;
    },
    get shown() {
      return shown;
    },
    superseded() {
      return shown !== latest;
    },
  };
}

/** 文書の中で 1 つだけの世代（ClientRouter は文書を読み直さないので、移動をまたいで同じもの） */
export const navGenerations = createNavGenerations();
