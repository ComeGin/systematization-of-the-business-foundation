// サービス一覧の地球儀（GlobeOsaka）の描き方。2026-12-18（Task 9B）に、包みのコード（React Three Fiber の Canvas と部品）を使わず、
// 素の three で書き直した。地球儀そのものの描き方（hex の陸地・点・広がる輪・大気）は three-globe（MIT。https://github.com/vasturiano/three-globe）。
// islands/GlobeIsland.tsx が、画面に入り・一時停止でなく・手が空いてから、動的 import で読む（このファイルが Globe.*.js のチャンクになる。
// three-globe もこのチャンクに入り、three は lib/three.ts の loadThree と同じチャンクを指す）。
//
// - a11y: 自転（一周）はしない。正面（大阪）を軸に左右へゆっくり振れる（振れ幅・周期は呼び出し側。往復 24 秒）。
//         輪は大阪の 1 か所だけが一定の周期で広がって消える（周期は 1 秒以上。2.3.1）。ポインター・キーボードは受けない（装飾。canvas は aria-hidden）。
// - perf: active が false の間（画面外・一時停止・タブ非表示）は、自前の rAF も three-globe の rAF も止め、最後の 1 枚を残す。
//         描画の解像度は 1.5 まで。弧（arcs）・heatmaps は使わない（heatmaps は vite-plugin.ts の差し替えで使えない）。
// - token: 色はすべて呼び出し側がパレットのトークンから解決して渡す（#rrggbb）。
import {
  ACESFilmicToneMapping,
  AmbientLight,
  DirectionalLight,
  Group,
  PerspectiveCamera,
  PointLight,
  Scene,
  WebGLRenderer,
} from "three";
import ThreeGlobe from "three-globe";
// perf: 陸地は three-globe の例（Natural Earth の 110m。パブリックドメイン）から、大阪を正面にしたときに見える範囲の国だけに絞ったもの
//       （scripts/make-globe-assets.mjs が作る）
import countries from "./globe.json";

/** 点（大阪）。色は #rrggbb */
export type GlobeMarker = { lat: number; lng: number; color: string };

export type GlobeConfig = {
  pointSize?: number;
  globeColor: string;
  showAtmosphere?: boolean;
  atmosphereColor: string;
  atmosphereAltitude?: number;
  emissive: string;
  emissiveIntensity?: number;
  shininess?: number;
  /** 陸地の hex の色（#rrggbb） */
  polygonColor: string;
  /** 陸地の不透明度（0〜1） */
  polygonOpacity: number;
  ambientLight: string;
  directionalLeftLight: string;
  directionalTopLight: string;
  pointLight: string;
  /** 脈打つ輪の広がる大きさ（度） */
  maxRings?: number;
  /** 輪が 1 つ出てから次が出るまで（ms）。光の明るさの周期は 1 秒以上（2.3.1） */
  pulsePeriodMs: number;
  /** 正面に向ける場所 */
  initialPosition: { lat: number; lng: number };
  /** 正面を軸に左右へ振れる幅（度） */
  swayDeg: number;
  /** 振れの 1 周（往復）の時間（ms） */
  swayPeriodMs: number;
};

export interface GlobeHandle {
  /** 見えていて一時停止でない間だけ true。false の間は rAF を回さない */
  setActive(active: boolean): void;
  /** canvas と GPU の資源を捨てる */
  dispose(): void;
}

const CAMERA_Z = 300;
const MAX_DPR = 1.5;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** '#rrggbb' と不透明度から rgba() を作る（three-globe の輪の色は t ごとの文字列で渡す） */
function rgba(hex: string, alpha: number) {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${alpha})`;
}

/**
 * container の中に地球儀の canvas を作る。組み立てて最初の 1 枚を描いたら onReady を呼ぶ。
 * WebGL の文脈が作れないときは例外を投げる（呼び出し側が静止画のままにする）。
 */
export function createGlobe(
  container: HTMLElement,
  config: GlobeConfig,
  markers: GlobeMarker[],
  options: { active: boolean; onReady?: () => void },
): GlobeHandle {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
  // 以前の R3F の既定（ACES のトーンマッピング）と同じ見た目にする
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_DPR));
  const canvas = renderer.domElement;
  // a11y: 装飾。意味は見出し・本文・静止画の文字で持たせる
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  container.append(canvas);

  const camera = new PerspectiveCamera(50, 1, 180, 1800);
  camera.position.set(0, 0, CAMERA_Z);
  camera.lookAt(0, 0, 0);

  const scene = new Scene();
  scene.add(new AmbientLight(config.ambientLight, 0.6));
  const left = new DirectionalLight(config.directionalLeftLight);
  left.position.set(-400, 100, 400);
  const top = new DirectionalLight(config.directionalTopLight);
  top.position.set(-200, 500, 200);
  const point = new PointLight(config.pointLight, 0.8);
  point.position.set(-200, 500, 200);
  scene.add(left, top, point);

  // 緯度の傾き（tilt）の内側に経度の回転（spin）を置き、大阪が画面の中心に来るようにする
  const tilt = new Group();
  tilt.rotation.x = rad(config.initialPosition.lat);
  const spin = new Group();
  spin.rotation.y = -rad(config.initialPosition.lng);
  tilt.add(spin);
  scene.add(tilt);

  // perf: 出現時の拡大と回転（animateIn）はしない。最初から正面を向けて置く
  const globe = new ThreeGlobe({ animateIn: false, waitForGlobeReady: false });
  if (!options.active) globe.pauseAnimation();
  spin.add(globe);

  const material = globe.globeMaterial() as unknown as {
    color: { set: (value: string) => void };
    emissive: { set: (value: string) => void };
    emissiveIntensity: number;
    shininess: number;
  };
  material.color.set(config.globeColor);
  material.emissive.set(config.emissive);
  material.emissiveIntensity = config.emissiveIntensity ?? 0.1;
  material.shininess = config.shininess ?? 0.9;

  const pulse = config.maxRings ?? 6;
  globe
    .hexPolygonsData((countries as { features: object[] }).features)
    .hexPolygonResolution(3)
    .hexPolygonMargin(0.5)
    .hexPolygonsTransitionDuration(0)
    .showAtmosphere(config.showAtmosphere ?? true)
    .atmosphereColor(config.atmosphereColor)
    .atmosphereAltitude(config.atmosphereAltitude ?? 0.15)
    .hexPolygonColor(() => rgba(config.polygonColor, config.polygonOpacity));
  globe
    .pointsData(markers)
    .pointColor((d) => (d as GlobeMarker).color)
    .pointsMerge(false)
    .pointsTransitionDuration(0)
    .pointAltitude(0.01)
    .pointRadius((config.pointSize ?? 1) * 0.9);
  // a11y: 大阪の 1 か所だけ、一定の周期で広がって消える輪（点滅ではない）
  globe
    .ringsData(markers)
    .ringColor((d: object) => (t: number) => rgba((d as GlobeMarker).color, Math.max(0, 0.85 * (1 - t))))
    .ringMaxRadius(pulse)
    .ringPropagationSpeed(pulse / (config.pulsePeriodMs / 1000))
    .ringRepeatPeriod(config.pulsePeriodMs)
    .ringResolution(64);

  let phase = 0;
  let last = 0;
  let frame = 0;
  let active = options.active;
  let disposed = false;

  const resize = () => {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const render = () => {
    const swing = rad(config.swayDeg) * Math.sin((2 * Math.PI * phase) / config.swayPeriodMs);
    spin.rotation.y = -rad(config.initialPosition.lng) + swing;
    renderer.render(scene, camera);
  };
  // 時間は描いた分だけ進める（一時停止・画面外から戻っても位置が飛ばない）
  const tick = (now: number) => {
    frame = 0;
    if (!active || disposed) return;
    phase += Math.min(last ? now - last : 16, 100);
    last = now;
    render();
    frame = requestAnimationFrame(tick);
  };

  const observer = new ResizeObserver(() => {
    resize();
    if (!active) render();
  });
  observer.observe(container);
  resize();
  render();
  requestAnimationFrame(() => {
    if (!disposed) options.onReady?.();
  });
  if (active) frame = requestAnimationFrame(tick);

  return {
    setActive(next) {
      if (disposed || next === active) return;
      active = next;
      if (active) {
        globe.resumeAnimation();
        last = 0;
        if (!frame) frame = requestAnimationFrame(tick);
      } else {
        globe.pauseAnimation();
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        render();
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
      globe.pauseAnimation();
      (globe as unknown as { _destructor?: () => void })._destructor?.();
      spin.remove(globe);
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
