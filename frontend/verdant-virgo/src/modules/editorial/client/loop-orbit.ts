// LoopOrbit（トップの章 06「輪の上を光が回る」。2026-12-20 の Task 13B。設計書 docs/superpowers/specs/2026-12-20-loop-orbit-design.md）の動き。
//
// - 幅の広い画面（80rem 以上・高さ 45rem 以上）で、動きを減らす設定でないときは、章の箱（track）の中で舞台（stage）が CSS の sticky で留まる。
//   留まっている間のスクロールの位置から進み具合（0〜1）を出し（scrub）、輪の上の光（motion の CometRing）・輪の上の名前・<ol> の段を灯す。
//   今の段の下へ滑る印は React Bits の Stepper の glider（vendor/react-bits/Stepper/stepper-glider.ts）。
// - スマホ・幅の狭い画面（80rem 未満・高さ 36rem 以上。2026-12-20 の U4。ユーザーの指示「ループの部品で画面を止めて、スクロールに応じてアニメーションと、
//   それぞれの項目をツールチップで表示して」）も同じく舞台を sticky で留め、同じ進み具合で光を進める（tip）。輪を画面の中央に置き、
//   光の頭が着いた段の名前と説明を、輪の上の名前の近く（輪の上か下の帯）に吹き出し（shadcn の Tooltip の見た目）で出す。名前と吹き出しは細い線で結ぶ。
//   吹き出しは見た目の写し（aria-hidden）。読み上げは <ol>（見た目では隠す。styles/loop.css）。最後に輪が閉じたら、吹き出しは「観測」へ戻り、5 つの名前がすべて濃い札になる。
//   2026-12-20 の U4 の修正 1: 吹き出しには最初の HTML から「観測」の文が入っていて、CSS だけで「観測」の上に見える（このモジュールが動く前・読めないときも文が見える）。
//   このモジュールは動き始めたら [data-loop-orbit-ready] を付ける。付かないまま読み込みが終わると、LoopOrbit.astro の見張りが印を外して最初の HTML の形に戻す。
//   吹き出しの帯の高さ（--tip-room）は CSS の既定で、5 段の吹き出しを測って足りないときだけ広げる（輪と重ねない。幅 280px 前後・文字の間隔を広げたとき）。
// - 留める長さは最初の HTML の CSS（styles/loop.css）が決める（sticky と、高さを先に取った track）。JS で枠を足さないので、レイアウトはずれない（CLS 0）。
//   吹き出しと線は舞台の中で絶対配置し、transform（translate・scale）だけで動かす（ほかの要素を押さない）。
//   GSAP の ScrollTrigger は使わない（story の章の頭の pin とは別。スクロールを聞くのは track が画面にある間だけ。rAF は 1 回の描き直しに 1 つ）。
// - 時間では動かない（スクロールを止めれば光も止まる）。一時停止のボタンは要らない。
// - 幅が広くて高さの低い画面（80rem 以上・45rem 未満）と、幅が狭くて高さの低い画面（80rem 未満・36rem 未満。横向きのスマホ）は、最初の HTML のまま。
//   2026-12-20 の U4: 以前のスマホの形（flow。留めずに、段が画面の 6 割の線を越えるたびに光を進める）はやめた。
// - 動きを減らす設定・JS が無いときは、最初の HTML のまま（描き終えた輪・5 つの名前がすべて灯る・一覧は同じ濃さ）。
import { onPage } from "@/modules/page-transition/client";
// perf: motion の公開口（client.ts）は React の部品も出すので、輪の描き直しの関数だけを直接読む
import { bindCometRing } from "@/modules/motion/techniques/comet-ring/comet-ring";
import { placeGlider } from "@/modules/motion/vendor/react-bits/Stepper/stepper-glider";

/** 最初の描画の前に <html> に付ける印（動きを減らす設定でないとき。LoopOrbit.astro の小さなスクリプト）。CSS の sticky（幅の広い画面とスマホ）はこの印があるときだけ */
export const MOTION_ATTR = "data-loop-orbit-motion";
/**
 * 章を留める条件（styles/loop.css の @media と同じ）。高さは 45rem 以上（2026-12-20 の最終レビューの直し 11。40rem〈1280×640〉では
 * 一覧〈約 616px〉が舞台〈画面の高さ − ヘッダー 56px = 584px〉より高く、上下に 16px ずつはみ出した）
 */
export const PIN_QUERY =
  "(width >= 80rem) and (height >= 45rem) and (prefers-reduced-motion: no-preference)";
/**
 * スマホ・幅の狭い画面で章を留め、吹き出しで段を見せる条件（styles/loop.css の @media と同じ。2026-12-20 の U4）。
 * 高さ 36rem 以上: 舞台（画面の高さ − ヘッダー）に、上下の吹き出しの帯（各 8.5rem ＋ 14px）と輪（390×600 で 244px）が収まる。横向きのスマホは最初の HTML のまま
 */
export const TIP_QUERY =
  "(width < 80rem) and (height >= 36rem) and (prefers-reduced-motion: no-preference)";
/** 輪の箱と吹き出しの間（px。矢印〈shadcn の Tooltip の 10px の菱形〉が入る） */
export const TIP_GAP = 14;
/** 吹き出しの帯を広げたときの、輪の最小の大きさ（px）。これより小さくなるなら留めない（5 つの名前の札が重なり合う。U4 の修正 2） */
export const TIP_MIN_DIAL = 160;
/** 帯が足りず輪が小さくなりすぎるとき、LoopOrbit の箱に付ける印（styles/loop.css の tip の留め方が外れ、最初の HTML の形になる） */
export const CRAMPED_ATTR = "data-tip-cramped";
/** LoopOrbit.astro の見張りが印（MOTION_ATTR）を外したときに <html> に付ける印 */
export const GAVE_UP_ATTR = "data-loop-orbit-gave-up";
/** 見張りが外した後、章が画面に入っているので留め直しを待っている間、LoopOrbit の箱に付ける印 */
export const HELD_ATTR = "data-loop-orbit-held";
/** 矢印を吹き出しの角から離す長さ（px。rounded-md の丸み 8px ＋ 矢印の半分） */
export const TIP_ARROW_INSET = 16;
/** 矢印（shadcn の Tooltip の size-2.5 の菱形）の半分の高さ（px）。矢印の真ん中を吹き出しの縁に置く */
const TIP_ARROW_HALF = 5;
/** 進み具合がこれを超えたら輪を閉じる（「検証」の後に「観測」へ戻る）。光の頭はこの位置で 1 周する */
export const CLOSE_AT = 0.95;

const clamp01 = (value: number) =>
  Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : 0;

/**
 * 進み具合（0〜1）を、0〜count−1 の段に写す。1 は最後の段（輪が閉じた形）。範囲の外は 0〜1 に丸める。段が無い（count が 0 以下）ときは −1
 */
export function stepAt(progress: number, count: number): number {
  if (!Number.isFinite(count) || count <= 0) return -1;
  const n = Math.floor(count);
  return Math.min(Math.floor(clamp01(progress) * n), n - 1);
}

/** index 番目の段の、輪の上の角度（ラジアン）。0 番が真上（−π/2）で、時計回り。段が無いときは真上 */
export function nodeAngle(index: number, count: number): number {
  if (!Number.isFinite(count) || count <= 0) return -Math.PI / 2;
  return -Math.PI / 2 + (index * Math.PI * 2) / count;
}

/**
 * 留まっている間の進み具合（0〜1）。top は track の上端（画面の上から）、height は track の高さ、stage は舞台の高さ、stickyTop は舞台が留まる位置（ヘッダーの下端）。
 * 留まる区間（height − stage）が無いときは 0
 */
export function orbitProgress(geometry: {
  top: number;
  height: number;
  stage: number;
  stickyTop: number;
}): number {
  const run = geometry.height - geometry.stage;
  if (!Number.isFinite(run) || run <= 0) return 0;
  return clamp01((geometry.stickyTop - geometry.top) / run);
}

/** 光の頭の進み（輪を 1 周する位置が CLOSE_AT） */
export const ringProgress = (progress: number) => clamp01(progress / CLOSE_AT);

/**
 * scrub の進み具合（0〜1）で灯す段。光の頭が index 番目の名前（輪の上の角度 index / count）に着いたときに、その段が灯る
 * （2026-12-20 の最終レビューの直し 12。以前は stepAt(progress) で、頭は CLOSE_AT で 1 周するのに段は 1 で一巡していたので、頭が名前に着いてから段が灯るまでずれた）
 */
export const orbitStep = (progress: number, count: number) =>
  stepAt(ringProgress(progress), count);

/**
 * 吹き出しに出す段。光の頭がいる名前の段（輪が閉じたら、頭は真上の「観測」〈0〉へ戻る）。段が無いときは −1
 */
export const tipStep = (step: number, closed: boolean) =>
  step < 0 ? -1 : closed ? 0 : step;

/**
 * 吹き出しの帯の高さ（px）。CSS の既定（cssRoom）で、いちばん高い吹き出し（tallest）＋ 矢印の間（gap）が入るなら既定のまま、入らなければ広げる。
 * 値が数でないときは既定のまま
 */
export function tipRoom(tallest: number, gap: number, cssRoom: number): number {
  const room = Number.isFinite(cssRoom) ? Math.max(cssRoom, 0) : 0;
  if (!Number.isFinite(tallest) || !Number.isFinite(gap)) return room;
  return Math.max(room, Math.ceil(tallest + gap));
}

/** 帯を広げた後の輪の大きさ（dial）で、留めてよいか（TIP_MIN_DIAL 以上）。数でないときは留めない */
export const tipFits = (dial: number, min = TIP_MIN_DIAL) =>
  Number.isFinite(dial) && dial >= min;

/** 吹き出しの置き場所を決める大きさ（どれも舞台〈stage〉の左上からの px） */
export interface TipGeometry {
  /** 舞台の幅と高さ */
  stageWidth: number;
  stageHeight: number;
  /** 輪の箱の上端・下端・真ん中の高さ */
  dialTop: number;
  dialBottom: number;
  dialCenter: number;
  /** 段の名前（輪の上の札）の真ん中の横位置・上端・下端 */
  nodeX: number;
  nodeTop: number;
  nodeBottom: number;
  /** 吹き出しの幅と高さ */
  tipWidth: number;
  tipHeight: number;
  /** 輪の箱と吹き出しの間（矢印が入る） */
  gap: number;
  /** 矢印を吹き出しの角から離す長さ（角の丸みに掛からない） */
  arrowInset: number;
}

export interface TipPlacement {
  /** 吹き出しが輪の上（top）か下（bottom）か */
  side: "top" | "bottom";
  /** 吹き出しの左上 */
  x: number;
  y: number;
  /** 矢印の横位置（吹き出しの左端から） */
  arrowX: number;
  /** 名前と吹き出しを結ぶ線（縦）の上端と長さ */
  leadTop: number;
  leadLength: number;
}

/** min〜max に丸める（max が min より小さいときは min） */
const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), Math.max(min, max));

/**
 * 吹き出しの置き場所。名前が輪の上半分なら輪の上の帯に、下半分なら下の帯に置く（輪と重ならない。名前は輪の上にあるので、
 * 名前から真上〈真下〉へ伸ばした線も輪を横切らない）。横は名前の真ん中にそろえ、舞台の幅に収める（はみ出さない）。矢印は名前の真上〈真下〉に置く
 */
export function tipPlacement(g: TipGeometry): TipPlacement {
  const side =
    (g.nodeTop + g.nodeBottom) / 2 <= g.dialCenter ? "top" : "bottom";
  const x = clamp(g.nodeX - g.tipWidth / 2, 0, g.stageWidth - g.tipWidth);
  const y =
    side === "top"
      ? clamp(g.dialTop - g.gap - g.tipHeight, 0, g.stageHeight - g.tipHeight)
      : clamp(g.dialBottom + g.gap, 0, g.stageHeight - g.tipHeight);
  const arrowX = clamp(g.nodeX - x, g.arrowInset, g.tipWidth - g.arrowInset);
  const leadTop = side === "top" ? y + g.tipHeight : g.nodeBottom;
  const leadEnd = side === "top" ? g.nodeTop : y;
  return {
    side,
    x,
    y,
    arrowX,
    leadTop,
    leadLength: Math.max(leadEnd - leadTop, 0),
  };
}

const REDUCED = "(prefers-reduced-motion: reduce)";
const two = (n: number) => String(n + 1).padStart(2, "0");

/** 1 つの LoopOrbit（[data-loop-orbit]）を動かす。戻り値で外す */
export function mountLoopOrbit(root: HTMLElement): () => void {
  const ringRoot = root.querySelector("[data-comet-ring]");
  const track = root.querySelector<HTMLElement>("[data-loop-orbit-track]");
  const stage = root.querySelector<HTMLElement>("[data-loop-orbit-stage]");
  const dial = root.querySelector<HTMLElement>("[data-loop-orbit-dial]");
  const list = root.querySelector<HTMLElement>("[data-loop-orbit-list]");
  const glider = root.querySelector<HTMLElement>("[data-loop-orbit-glider]");
  const now = root.querySelector<HTMLElement>("[data-loop-orbit-now]");
  const tip = root.querySelector<HTMLElement>("[data-loop-orbit-tip]");
  const tipText = root.querySelector<HTMLElement>("[data-tip-text]");
  const tipTitle = root.querySelector<HTMLElement>("[data-tip-title]");
  const tipBody = root.querySelector<HTMLElement>("[data-tip-body]");
  const lead = root.querySelector<HTMLElement>("[data-loop-orbit-lead]");
  const names = Array.from(
    root.querySelectorAll<HTMLElement>("[data-orbit-name]"),
  );
  const steps = Array.from(
    root.querySelectorAll<HTMLElement>("[data-orbit-step]"),
  );
  if (!ringRoot || !track || !stage || !list || steps.length === 0)
    return () => undefined;
  const ring = bindCometRing(ringRoot);
  const html = document.documentElement;
  const reduce = window.matchMedia(REDUCED);
  const pin = window.matchMedia(PIN_QUERY);
  const tipMedia = window.matchMedia(TIP_QUERY);
  // 吹き出しの文は <ol> の段の見出しと本文の写し（新しい文を作らない）
  const copy = steps.map((li) => ({
    title: li.querySelector(".loop-orbit__title")?.textContent?.trim() ?? "",
    body: li.querySelector(".loop-orbit__body")?.textContent?.trim() ?? "",
  }));

  let mode: "static" | "scrub" | "tip" | null = null;
  let current = -1;
  let closed = false;
  // 吹き出しに出ている段（最初の HTML は 1 番目の段〈観測〉）
  let shown = 0;
  let side: TipPlacement["side"] | null = null;
  let disposed = false;
  let raf = 0;
  let listening = false;

  /**
   * 吹き出しを今の段（shown）の名前の近くに置く。
   * - 最初に置くとき・舞台の大きさが変わったとき（instant）: 滑らせずに置く（最初の HTML の置き場所と同じなので、見た目は動かない）
   * - 同じ帯の中: 名前から名前へ滑る
   * - 帯が替わる（輪の上 ↔ 下）とき: 輪の上を横切らないよう、その場に置き直し、箱を矢印の側から拭き取るように出し、線を吹き出しの側から伸ばす
   */
  const placeTip = (instant = false) => {
    if (mode !== "tip" || !tip || !dial || shown < 0 || !names[shown]) return;
    const base = stage.getBoundingClientRect();
    const d = dial.getBoundingClientRect();
    const n = names[shown].getBoundingClientRect();
    const at = tipPlacement({
      stageWidth: stage.clientWidth,
      stageHeight: stage.clientHeight,
      dialTop: d.top - base.top,
      dialBottom: d.bottom - base.top,
      dialCenter: (d.top + d.bottom) / 2 - base.top,
      nodeX: (n.left + n.right) / 2 - base.left,
      nodeTop: n.top - base.top,
      nodeBottom: n.bottom - base.top,
      tipWidth: tip.offsetWidth,
      tipHeight: tip.offsetHeight,
      gap: TIP_GAP,
      arrowInset: TIP_ARROW_INSET,
    });
    const first = side === null || instant;
    const jump = !first && side !== at.side;
    side = at.side;
    tip.toggleAttribute("data-instant", first || jump);
    lead?.toggleAttribute("data-instant", first || jump);
    if (jump) {
      // 箱ごと拭き取るので、文の拭き取りは重ねない
      tipText?.removeAttribute("data-enter");
      tip.removeAttribute("data-reveal");
      void tip.offsetWidth;
      tip.dataset.reveal = at.side;
    }
    tip.dataset.side = at.side;
    tip.style.setProperty("--tip-x", `${at.x.toFixed(1)}px`);
    tip.style.setProperty("--tip-y", `${at.y.toFixed(1)}px`);
    tip.style.setProperty("--tip-arrow-x", `${at.arrowX.toFixed(1)}px`);
    // 矢印は吹き出しの上の縁（輪の下の帯）か下の縁（輪の上の帯）。top・bottom を替えるとずれ（layout shift）に数えられるので translate だけで置く
    tip.style.setProperty(
      "--tip-arrow-y",
      `${(at.side === "top" ? tip.offsetHeight - TIP_ARROW_HALF : -TIP_ARROW_HALF).toFixed(1)}px`,
    );
    if (lead) {
      lead.style.setProperty(
        "--lead-x",
        `${((n.left + n.right) / 2 - base.left).toFixed(1)}px`,
      );
      lead.style.setProperty("--lead-y", `${at.leadTop.toFixed(1)}px`);
      if (jump) {
        // 線は長さ 0 から伸ばす（置き場所はその場で替え、長さだけを滑らせる）
        lead.style.setProperty("--lead-length", "0");
        void lead.offsetWidth;
        lead.removeAttribute("data-instant");
      }
      lead.style.setProperty("--lead-length", at.leadLength.toFixed(1));
    }
  };

  /**
   * 吹き出しの帯の高さを、5 段の吹き出しを測って決める（いちばん高い吹き出し ＋ 矢印の間）。CSS の既定（styles/loop.css の --tip-room）で足りるときは何もしない
   * （レイアウトを替えない）。足りないとき（幅 280px 前後・文字の間隔を広げたとき）だけ広げて、輪を小さくする（輪と吹き出しを重ねない）。
   * 測る間だけ吹き出しの文を差し替え、同じ処理の中で戻す（描かれる前に戻るので、見た目は替わらない）
   */
  const fitRoom = (): boolean => {
    if (!tip || !tipTitle || !tipBody) return true;
    const keep = [tipTitle.textContent, tipBody.textContent];
    let tallest = 0;
    for (const c of copy) {
      tipTitle.textContent = c.title;
      tipBody.textContent = c.body;
      tallest = Math.max(tallest, tip.offsetHeight);
    }
    [tipTitle.textContent, tipBody.textContent] = keep;
    root.style.removeProperty("--tip-room");
    const room = Number.parseFloat(getComputedStyle(stage).paddingTop) || 0;
    const need = tipRoom(tallest, TIP_GAP, room);
    if (need > room) root.style.setProperty("--tip-room", `${need}px`);
    // 輪が小さくなりすぎる（文字の間隔を広げた・とても狭い画面）なら留めない（呼ぶ側が static にする。1.4.12 で中身を欠かさない）
    return tipFits(dial?.offsetWidth ?? 0);
  };

  /** tip で留めてよいか。印（CRAMPED_ATTR）を外して tip の CSS の形で測り、入らなければ印を付ける（同じ処理の中なので、途中の形は描かれない） */
  const tipAllowed = () => {
    root.removeAttribute(CRAMPED_ATTR);
    if (fitRoom()) return true;
    root.style.removeProperty("--tip-room");
    root.setAttribute(CRAMPED_ATTR, "");
    return false;
  };

  /** 吹き出しの文を段 index のものに替え、文を左から右へ拭き取るように出す（サイトの Wipe と同じ系統。styles/loop.css の loop-orbit-tip-in） */
  const showTip = (index: number) => {
    if (!tip || index === shown) return;
    shown = index;
    tip.dataset.tipStep = String(index);
    if (tipTitle) tipTitle.textContent = copy[index]?.title ?? "";
    if (tipBody) tipBody.textContent = copy[index]?.body ?? "";
    if (tipText) {
      tipText.removeAttribute("data-enter");
      // 動きを始め直す（同じ animation を付け直すだけでは走らないので、1 回だけ形を読ませる）
      void tipText.offsetWidth;
      tipText.setAttribute("data-enter", "");
    }
  };

  /**
   * 今の段を替える。印の意味は 2 つある（混同しない）:
   * - <ol> の段の data-current・root の data-step（scrub の今の段。検査の印）は、進み具合の段（step）。輪が閉じても最後の段（検証）のまま
   * - 輪の上の名前の data-current・真ん中の数字・吹き出しは、tip では光の頭がいる段（tipStep）。輪が閉じたら頭は真上へ戻るので「観測」
   * どちらも aria-current は出さない（読み上げは <ol> の順番だけで、今の段は伝えない）
   */
  const setCurrent = (step: number, isClosed: boolean) => {
    const moved = step !== current;
    if (moved) {
      const animate = current >= 0;
      current = step;
      root.dataset.step = String(step);
      steps.forEach((li, i) => li.toggleAttribute("data-current", i === step));
      // 印（glider）は scrub のときだけ（tip では一覧を見た目で隠す）
      if (glider && steps[step] && mode === "scrub")
        placeGlider(glider, steps[step], animate && !reduce.matches);
    }
    if (moved || isClosed !== closed) {
      closed = isClosed;
      root.toggleAttribute("data-closed", isClosed);
      // tip では、光の頭がいる名前を今の名前にする（輪が閉じたら頭は真上の「観測」へ戻る）。scrub は一覧の今の段と同じ
      const head = mode === "tip" ? tipStep(step, isClosed) : step;
      if (now) now.textContent = two(head);
      // 灯るのは光が着いた名前まで。閉じたら 1 番目（観測）にも戻って灯る
      names.forEach((name, i) => {
        name.toggleAttribute("data-lit", i <= step || (isClosed && i === 0));
        name.toggleAttribute("data-current", i === head);
      });
      if (mode === "tip") {
        showTip(head);
        placeTip();
      }
    }
  };

  const update = () => {
    raf = 0;
    if (mode !== "scrub" && mode !== "tip") return;
    const rect = track.getBoundingClientRect();
    const progress = orbitProgress({
      top: rect.top,
      height: rect.height,
      stage: stage.offsetHeight,
      stickyTop: Number.parseFloat(getComputedStyle(stage).top) || 0,
    });
    ring.paint(ringProgress(progress), progress >= CLOSE_AT);
    setCurrent(orbitStep(progress, steps.length), progress >= CLOSE_AT);
  };
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(update);
  };
  const listen = (on: boolean) => {
    if (on === listening) return;
    listening = on;
    if (on) {
      window.addEventListener("scroll", schedule, { passive: true });
      window.addEventListener("resize", schedule, { passive: true });
    } else {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    }
  };
  // perf: track が画面にある間だけスクロールを聞く。出入りの瞬間にも 1 回描き直す（速く通り過ぎたときに途中の形で残さない）
  const io = new IntersectionObserver((entries) => {
    listen(entries.some((entry) => entry.isIntersecting));
    schedule();
  });
  // 大きさが変わったら（文字の読み込み・幅の変化）、印を動かさずに置き直す。
  // 吹き出しは、舞台の大きさが変わったら帯を測り直して滑らせずに置き直し、吹き出しだけ（文の替わり）なら同じ帯の中で滑らせて置き直す
  const resize = new ResizeObserver((entries) => {
    if (mode === "scrub" && glider && steps[current])
      placeGlider(glider, steps[current], false);
    if (mode === "tip") {
      const staged = entries.some((entry) => entry.target === stage);
      if (staged && !fitRoom()) {
        // 舞台が変わって輪が入らなくなった（画面の大きさ・文字の大きさ）: 留めない形へ
        mode = null;
        evaluate();
        return;
      }
      placeTip(staged);
    }
  });

  /** 吹き出しを最初の HTML の形（「観測」の文。置き場所は CSS の既定）に戻す */
  const clearTip = () => {
    shown = 0;
    side = null;
    if (tip) {
      tip.dataset.tipStep = "0";
      delete tip.dataset.side;
      tip.removeAttribute("data-reveal");
      tip.removeAttribute("data-instant");
      tip.removeAttribute("style");
    }
    if (tipTitle) tipTitle.textContent = copy[0]?.title ?? "";
    if (tipBody) tipBody.textContent = copy[0]?.body ?? "";
    tipText?.removeAttribute("data-enter");
    lead?.removeAttribute("style");
    lead?.removeAttribute("data-instant");
    if (!root.hasAttribute(CRAMPED_ATTR))
      root.style.removeProperty("--tip-room");
  };

  /** 最初の HTML の形（描き終えた輪・名前はすべて灯る・一覧は同じ濃さ） */
  const toStatic = () => {
    listen(false);
    io.disconnect();
    resize.disconnect();
    cancelAnimationFrame(raf);
    raf = 0;
    current = -1;
    closed = false;
    root.dataset.mode = "static";
    delete root.dataset.step;
    root.removeAttribute("data-closed");
    steps.forEach((li) => li.removeAttribute("data-current"));
    names.forEach((name) => {
      name.setAttribute("data-lit", "");
      name.removeAttribute("data-current");
    });
    if (now) now.textContent = "";
    if (glider) glider.removeAttribute("style");
    clearTip();
    ring.finish();
  };
  const toMoving = (next: "scrub" | "tip") => {
    // scrub と tip の間で替わったとき（画面の幅の変化）は、前の形の印と吹き出しを消してから描き直す
    io.disconnect();
    resize.disconnect();
    current = -1;
    closed = false;
    if (glider) glider.removeAttribute("style");
    clearTip();
    root.dataset.mode = next;
    io.observe(track);
    if (next === "scrub") resize.observe(list);
    else {
      // 舞台（画面の大きさ）と吹き出し（文の替わり・文字の読み込みで高さが変わる）
      resize.observe(stage);
      if (tip) resize.observe(tip);
      // 文字（Web フォント）が後から読み込まれると吹き出しの高さが変わるので、帯を測り直す
      document.fonts?.ready.then(() => {
        if (disposed || mode !== "tip") return;
        if (!fitRoom()) {
          mode = null;
          evaluate();
          return;
        }
        placeTip(true);
      });
    }
    update();
  };
  /** 章が画面より下にあるか（留め直しても、見えている所はずれない） */
  const below = () => root.getBoundingClientRect().top >= window.innerHeight;
  // 見張りが印を外した後、章が画面に入っている間は留め直さない。章が画面の下へ出たら（上へ戻ったら）、もう一度確かめる
  // （画面の上へ出たときは何もしない。evaluate がもう一度 observe して、すぐ同じ知らせが来るのを繰り返さない）
  const repin = new IntersectionObserver((entries) => {
    if (
      entries.some(
        (entry) =>
          !entry.isIntersecting &&
          entry.boundingClientRect.top >=
            (entry.rootBounds?.height ?? window.innerHeight),
      )
    )
      evaluate();
  });
  const evaluate = () => {
    // a11y: 動きを減らす設定に替わったら、最初の描画の前の印も外す（CSS の sticky が止まる）。
    // U4 の修正 2: 見張り（LoopOrbit.astro）が印を外した後は、章が画面より下にあるときだけ付け直す（章が見えている所・上にあるときに付け直すと、
    // track が伸びて一覧が隠れ、見えている所がずれる）
    const gaveUp = html.hasAttribute(GAVE_UP_ATTR);
    const motion = !reduce.matches && (!gaveUp || below());
    if (motion && gaveUp) html.removeAttribute(GAVE_UP_ATTR);
    html.toggleAttribute(MOTION_ATTR, motion);
    repin.disconnect();
    // 留め直しを待っている印（検査が待つ。見た目には効かない）
    const held = gaveUp && !motion && !reduce.matches;
    root.toggleAttribute(HELD_ATTR, held);
    if (held) repin.observe(root);
    const want = !motion
      ? "static"
      : pin.matches
        ? "scrub"
        : tipMedia.matches
          ? tipAllowed()
            ? "tip"
            : "static"
          : "static";
    if (want !== "tip" && !tipMedia.matches) root.removeAttribute(CRAMPED_ATTR);
    if (want === mode) return;
    mode = want;
    if (want === "static") toStatic();
    else toMoving(want);
  };
  // 帯が足りずに留めなかった（CRAMPED_ATTR）後、画面の大きさが変わったら測り直す
  const onResize = () => {
    if (!root.hasAttribute(CRAMPED_ATTR)) return;
    mode = null;
    evaluate();
  };
  reduce.addEventListener("change", evaluate);
  pin.addEventListener("change", evaluate);
  tipMedia.addEventListener("change", evaluate);
  window.addEventListener("resize", onResize, { passive: true });
  evaluate();
  root.setAttribute("data-loop-orbit-ready", "");

  return () => {
    disposed = true;
    reduce.removeEventListener("change", evaluate);
    pin.removeEventListener("change", evaluate);
    tipMedia.removeEventListener("change", evaluate);
    window.removeEventListener("resize", onResize);
    repin.disconnect();
    listen(false);
    io.disconnect();
    resize.disconnect();
    cancelAnimationFrame(raf);
  };
}

/** ページの中の LoopOrbit をすべて動かす（LoopOrbit.astro の <script>） */
export function initLoopOrbits() {
  onPage(() => {
    const disposers = Array.from(
      document.querySelectorAll<HTMLElement>("[data-loop-orbit]"),
      (root) => mountLoopOrbit(root),
    );
    return () => disposers.forEach((dispose) => dispose());
  });
}
