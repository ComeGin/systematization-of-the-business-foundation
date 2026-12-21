// CometRing.astro の描き直し（2026-12-20 の Task 13B）。光の頭と尾の式は React Bits の CometDial（vendor/react-bits/CometDial/comet-dial.ts）。
// 進み具合（0〜1）は置く側（editorial の LoopOrbit の script）がスクロールの位置から決めて渡す。ここは時間を持たない（rAF を自分で回さない）。
//
// 2026-12-20（最終レビューの直し 14）: 尾は原本の「K 本の弧を太さと濃さを変えて並べる」描き方（cometSegments）をやめ、
// 先へ向かって細くなる 1 枚の面（cometTail）を濃さの違う 3 枚だけ重ねる形にした。原本は 1 本ずつを opacity で薄めて継ぎ目を溶かすが、
// ここは透明度を使わず段の色で塗るので、太さの違う丸い線端が 12 個の玉に見えた（「数珠つなぎ」）。面の縁は 1 本の曲線なので継ぎ目が出ない。
import { R, arcPath, pointAt } from "../../vendor/react-bits/CometDial/comet-dial";

/** 輪の始まり（度。真上）と終わり（時計回りに 1 周） */
export const RING_START = -90;
export const RING_END = 270;
/** 尾の長さ（度。1 段の間〈72 度〉より短い） */
const REACH = 64;
/** 灯った弧の太さ（viewBox 200 の単位）と、尾の先へ足す太さ */
const THICKNESS = 3.5;
const COMET_WIDTH = 9;

/**
 * 尾の 3 枚（下から順に重ねる）。reach は頭から後ろへの長さ（REACH に掛ける割合）、width は頭の所の太さ、weight は濃さ（tailShade で段に写す）。
 * 長くて淡い面の上に、短くて濃い面を重ねるので、頭に近いほど濃く太い
 */
const TAIL_LAYERS = [
  { reach: 1, width: THICKNESS + COMET_WIDTH, weight: 0.2 },
  { reach: 0.6, width: THICKNESS + COMET_WIDTH * 0.55, weight: 0.6 },
  { reach: 0.3, width: THICKNESS + COMET_WIDTH * 0.25, weight: 0.9 },
] as const;
/** 尾の面の縁を何点で結ぶか（1 度あたり約 1 点。多いほど滑らか） */
const TAIL_SAMPLES = 32;
/** 尾の面の数（CometRing.astro の <path data-comet-tail> の数） */
export const TAIL_LAYER_COUNT = TAIL_LAYERS.length;

const polar = (deg: number, radius: number) => {
  const a = (deg * Math.PI) / 180;
  return `${(100 + Math.cos(a) * radius).toFixed(3)} ${(100 + Math.sin(a) * radius).toFixed(3)}`;
};

/**
 * 尾の面（頭の角度 ang から後ろへ reach 度。start より前へは伸びない）。太さは頭で width、後ろへ向かって 0 へ細る（先は尖る）。
 * 輪の外側の縁を後ろから頭へ、内側の縁を頭から後ろへたどって閉じる。長さが無いときは空文字
 */
export function cometTail(
  ang: number,
  start: number,
  end: number,
  reach: number,
  width: number,
): string {
  const head = Math.min(Math.max(ang, start), end);
  const from = Math.max(head - reach, start);
  if (!(reach > 0) || head - from < 0.5) return "";
  const outer: string[] = [];
  const inner: string[] = [];
  for (let i = 0; i <= TAIL_SAMPLES; i++) {
    const a = from + ((head - from) * i) / TAIL_SAMPLES;
    // 頭からの距離に比例して細る（reach の所で 0）
    const half = (width / 2) * Math.max(1 - (head - a) / reach, 0);
    outer.push(polar(a, R + half));
    inner.push(polar(a, R - half));
  }
  return `M ${outer.join(" L ")} L ${inner.reverse().join(" L ")} Z`;
}

/** 1 周の輪（真上から時計回りに半円を 2 つ。arcPath は 360 度を 1 本の弧で描けない） */
export const FULL_RING = `${arcPath(RING_START, 90)} ${arcPath(90, RING_END).replace(/^M [^A]+/, "")}`;

/** 進み具合（0〜1）の頭の角度（度） */
export const headAngle = (progress: number) =>
  RING_START + 360 * Math.min(Math.max(progress, 0), 1);

/** 尾の 1 本の淡さ（頭に近いほど濃い段）。token: 透明度ではなくパレットの段で薄める */
export const tailShade = (weight: number) =>
  weight > 0.75 ? "400" : weight > 0.5 ? "300" : weight > 0.25 ? "200" : "100";

export interface CometRingPainter {
  /** 進み具合（0〜1）で描く。closed なら輪を閉じた形（灯った 1 周・頭は真上・尾なし） */
  paint(progress: number, closed: boolean): void;
  /** 最初の HTML の形（描き終えた輪・頭は真上・尾なし）に戻す */
  finish(): void;
}

/** root（CometRing の [data-comet-ring]）の中の SVG を描き直す関数を返す */
export function bindCometRing(root: Element): CometRingPainter {
  const lit = root.querySelector<SVGPathElement>("[data-comet-lit]");
  const head = root.querySelector<SVGGElement>("[data-comet-head]");
  const tail = Array.from(
    root.querySelectorAll<SVGPathElement>("[data-comet-tail]"),
  ).slice(0, TAIL_LAYER_COUNT);
  let last = "";
  const placeHead = (deg: number) => {
    const [x, y] = pointAt(deg);
    head?.setAttribute(
      "transform",
      `translate(${x.toFixed(3)} ${y.toFixed(3)})`,
    );
  };
  const clearTail = () => tail.forEach((el) => el.setAttribute("d", ""));
  const finish = () => {
    last = "";
    lit?.setAttribute("d", FULL_RING);
    placeHead(RING_START);
    clearTail();
    root.setAttribute("data-comet-closed", "");
  };
  const paint = (progress: number, closed: boolean) => {
    const ang = headAngle(progress);
    // perf: 同じ形なら書かない（スクロールの 1 フレームに何度も呼ばれても DOM に触れない）
    const key = `${ang.toFixed(2)}|${closed}`;
    if (key === last) return;
    last = key;
    if (closed) {
      lit?.setAttribute("d", FULL_RING);
      placeHead(RING_START);
      clearTail();
      root.setAttribute("data-comet-closed", "");
      return;
    }
    root.removeAttribute("data-comet-closed");
    const span = ang - RING_START;
    lit?.setAttribute(
      "d",
      span >= 359.9 ? FULL_RING : span > 0.18 ? arcPath(RING_START, ang) : "",
    );
    placeHead(ang);
    TAIL_LAYERS.forEach((layer, j) => {
      const el = tail[j];
      if (!el) return;
      el.setAttribute(
        "d",
        cometTail(ang, RING_START, RING_END, REACH * layer.reach, layer.width),
      );
      el.setAttribute("data-shade", tailShade(layer.weight));
    });
  };
  return { paint, finish };
}
