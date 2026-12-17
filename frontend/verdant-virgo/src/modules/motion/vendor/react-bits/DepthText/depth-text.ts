// 出典: React Bits「DepthText」（https://reactbits.dev/r/DepthText-TS-TW.json）。2026-12-18 にレジストリの JSON から写した（Task 9B）。
// 著作権表示と許諾文（MIT + Commons Clause。Copyright (c) 2026 David Haz）は vendor/react-bits/LICENSE.md（上流の LICENSE.md の写し。2026-12-17）。
// a11y・性能・色のための変更には「// a11y:」「// perf:」「// token:」の印を付ける（計画書 P-10）。
//
// 原本は文字列（text）を受け取って、同じ文字の層を CSS 3D で奥へ重ねる React の部品（DepthText.tsx）。このサイトでは、押し出す文字が
// サーバーで出したヒーローの h1（行の区切り・<br> の出し分けを含む）と 404 の数字で、最初の HTML で読めること（LCP・検索）を守るため、
// React で描き直さず、サーバーの HTML（[data-depth-face]）の写しを層にする DOM の関数として写した（sections/react-bits/DepthText.astro が呼ぶ）。
// 動き（基準の傾き・ポインターへの追従・なめらかさ・入りの伸び〈--depth-text-grow〉・層の奥行き）は原本の式のまま。
//
// 原本との違い:
// - a11y: 層は aria-hidden。層の文字は textContent に入れず、CSS の attr()（::before の content）で描く（読み上げ・検索・コピーで文字を 2 回出さない）。
// - a11y: 自分で回り続けない（原本の autoOrbit・float は使わない。5 秒を超えて自動で動かない）。動くのは入りの伸び（1.2 秒）と、ポインターへの追従だけ。
// - a11y: 動きを減らす設定では、入りの伸びもポインターへの追従もしない（原本と同じ）。押し出しの層は静止のまま出す。
//   基準の傾きも当てない（平らのまま）。基準の傾きは DepthText.astro の CSS が @media (prefers-reduced-motion: no-preference) の中で
//   最初の描画から当て、JS は同じ値から動かし始める（最初の描画から跳ばない）。設定の変化（matchMedia の change）を追い、付け直す。
//   2026-12-18（Task 9B の修正ラウンド 1）。
// - perf: ポインターを聞くのは、要素が画面に入っている間だけ（原本は常に window の pointermove で rAF を起こす）。落ち着いたら rAF を止める（原本と同じ）。
// - token: 層の色は原本の color-mix（紫と黒）ではなく、パレットの階調（DepthText.astro の CSS。手前ほど明るい navy）。文字の地との差を 4.5:1 以上に保つ。

const INTRO_MS = 1200;
const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

/** 原本の getTransform（lift・roll・sink は使わないので外した） */
const getTransform = (rotateX: number, rotateY: number): string =>
  `rotateX(${rotateX.toFixed(3)}deg) rotateY(${rotateY.toFixed(3)}deg)`;

export interface DepthTextOptions {
  /** 層の数（原本 34。文字が大きく行が多い見出しなので減らす。perf） */
  layers?: number;
  /** 層の間隔（px。原本 2.4） */
  depth?: number;
  /** 傾きの大きさ（度。原本 7.5） */
  tilt?: number;
  /** ポインターへの追従のなめらかさ（原本 0.14） */
  smoothing?: number;
  /** 入りの伸び（原本 true） */
  intro?: boolean;
}

/** 層の写しを作る。文字（Text）は data-depth-t の属性に移し、CSS の ::before で描く。id は外す（同じ id を 2 つにしない） */
function cloneLayer(face: Element): HTMLElement {
  const layer = document.createElement('span');
  layer.setAttribute('data-depth-layer', '');
  layer.setAttribute('aria-hidden', 'true');
  for (const child of Array.from(face.childNodes)) layer.append(child.cloneNode(true));
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const text of texts) {
    const glyphs = document.createElement('span');
    glyphs.setAttribute('data-depth-t', text.data);
    text.replaceWith(glyphs);
  }
  layer.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  return layer;
}

/** 傾きの既定（度）。DepthText.astro の CSS の基準の傾き（rotateX(-2.4deg) rotateY(3.15deg) = -7.5*0.32・7.5*0.42）と合わせる */
export const DEFAULT_TILT = 7.5;

/**
 * root（[data-depth-text]）の [data-depth-stage] に、[data-depth-face] の写しの層を重ね、傾きを付ける。戻り値で外す。
 * 層の順は奥（index の大きい方）から手前。手前の面（サーバーの HTML）は最後に描かれる（DOM の後ろ）。
 * 動きを減らす設定の変化を追い、変わったら外して付け直す（a11y）。
 */
export function mountDepthText(root: HTMLElement, options: DepthTextOptions = {}): () => void {
  const query = window.matchMedia('(prefers-reduced-motion: reduce)');
  let dispose = mountOnce(root, options, query.matches);
  const onChange = () => {
    dispose();
    dispose = mountOnce(root, options, query.matches);
  };
  query.addEventListener('change', onChange);
  return () => {
    query.removeEventListener('change', onChange);
    dispose();
  };
}

function mountOnce(root: HTMLElement, options: DepthTextOptions, reduced: boolean): () => void {
  const stage = root.querySelector<HTMLElement>('[data-depth-stage]');
  const face = stage?.querySelector<HTMLElement>('[data-depth-face]');
  if (!stage || !face) return () => {};
  // 同じ要素に 2 回付けない（ページ移動の後の付け直しなど）
  stage.querySelectorAll('[data-depth-layer]').forEach((el) => el.remove());

  const layers = clamp(Math.round(options.layers ?? 14), 2, 64);
  const depth = clamp(options.depth ?? 1.4, 0, 12);
  const tilt = clamp(options.tilt ?? DEFAULT_TILT, 0, 12);
  const smoothing = clamp(options.smoothing ?? 0.14, 0.02, 0.35);
  const intro = options.intro ?? true;

  // 層: 奥から順に face の前へ入れる。--depth-i は奥行きの順（1 が手前）、--depth-n は層の数（色の階調を CSS が決める）
  for (let layerIndex = 0; layerIndex < layers; layerIndex++) {
    const index = layers - layerIndex;
    const layer = cloneLayer(face);
    layer.style.setProperty('--depth-i', String(index));
    layer.setAttribute('data-depth-band', String(Math.min(3, Math.floor(((index - 1) * 4) / layers))));
    layer.style.transform = `translateZ(calc(var(--depth-text-grow, 1) * ${(-index * depth).toFixed(2)}px))`;
    stage.insertBefore(layer, face);
  }

  const base = { x: -tilt * 0.32, y: tilt * 0.42 };
  const current = { ...base };
  const target = { ...base };
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  let progress = intro && !reduced ? 0 : 1;
  // perf: 入りの進みは時計で決める（原本は描いたフレームの分だけ進む）。入りの途中で画面の外へ出て戻ったとき、入りをやり直さず最後の形に着く
  const introStart = performance.now();
  let frame = 0;
  let visible = false;

  const applyGrow = () => {
    const grow = progress >= 1 ? 1 : 1 - Math.pow(1 - progress, 3);
    stage.style.setProperty('--depth-text-grow', grow === 1 ? '1' : grow.toFixed(4));
  };
  const apply = () => {
    stage.style.transform = getTransform(current.x, current.y);
  };
  applyGrow();
  // a11y: 動きを減らす設定では基準の傾きを当てない（CSS も当てない。平らのまま）
  if (reduced) stage.style.removeProperty('transform');
  else apply();
  root.setAttribute('data-depth-ready', '');
  // 水和の印（ほかの React Bits の部品の data-rb-ready と同じ。e2e が部品をそろえて待つ）
  root.setAttribute('data-rb-ready', '');
  // a11y: 動きを減らす設定では、静止の押し出しを出すだけ（入りも追従もしない）
  if (reduced) {
    return () => {
      stage.querySelectorAll('[data-depth-layer]').forEach((el) => el.remove());
      root.removeAttribute('data-depth-ready');
      root.removeAttribute('data-rb-ready');
    };
  }

  const tick = (now: number) => {
    if (progress < 1) progress = Math.min(1, (now - introStart) / INTRO_MS);
    current.x += (target.x - current.x) * smoothing;
    current.y += (target.y - current.y) * smoothing;
    const settled = Math.abs(target.x - current.x) < 0.001 && Math.abs(target.y - current.y) < 0.001;
    if (settled) {
      current.x = target.x;
      current.y = target.y;
    }
    applyGrow();
    apply();
    if (settled && progress >= 1) {
      frame = 0;
      return;
    }
    frame = requestAnimationFrame(tick);
  };
  const start = () => {
    if (frame || !visible) return;
    frame = requestAnimationFrame(tick);
  };
  const stop = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };

  const onMove = (event: PointerEvent) => {
    if (!visible || event.pointerType !== 'mouse') return;
    const rect = root.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = clamp((event.clientX - (rect.left + rect.width / 2)) / (rect.width * 0.8), -1, 1);
    const y = clamp((event.clientY - (rect.top + rect.height / 2)) / (rect.height * 0.8), -1, 1);
    target.x = base.x - y * tilt;
    target.y = base.y + x * tilt;
    start();
  };
  const onOut = (event: PointerEvent) => {
    if (event.relatedTarget) return;
    target.x = base.x;
    target.y = base.y;
    start();
  };
  if (fine) {
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerout', onOut, { passive: true });
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) start();
    else stop();
  });
  observer.observe(root);

  return () => {
    stop();
    observer.disconnect();
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerout', onOut);
    stage.querySelectorAll('[data-depth-layer]').forEach((el) => el.remove());
    stage.style.removeProperty('transform');
    stage.style.removeProperty('--depth-text-grow');
    root.removeAttribute('data-depth-ready');
    root.removeAttribute('data-rb-ready');
  };
}
