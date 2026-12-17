// LiquidEther の island（React Bits の流体 ＋ MotionPause）。sections/react-bits/LiquidEther.astro からだけ使う。2026-12-18（Task 9C）。
// 静止画（LiquidEther.astro が最初の HTML に出す [data-liquid-still]）を先に見せ、WebGL2 で最初の 1 枚を描けたら canvas に替える（規則 5）。
//
// - perf: GPU の WebGL が使えて（canUseWebGL）、ソフトウェア描画でなく（atelier/lib/gpu.ts の softwareRendering）、reduced-motion でないときだけ
//   流体を作る。WebGL2・浮動小数の描き先が無い端末は、原本の onStatus('unsupported') で静止画に戻す。WebGL の文脈は 1 つ（本文の WebGL の 1 つ。
//   1 ページはアトリエの舞台 1 ＋ ヘッダーの GooeyNav 1 ＋ 本文 1 つまで。置き場所は MotionBlobs〈MetaBalls〉と入れ替える。README の WebGL の表）。
// - a11y: 5 秒を超えて自動で動くので MotionPause を付ける（2.2.2）。止めた結果は sessionStorage に覚える（前のページで止めたら作らない）。
//   画面外・タブ非表示の間は原本が rAF を止める（規則 6）。突風の脈は 1 秒に 3 回以下（timing.ts。2.3.1）。
// - a11y: hover（ポインターが流体の上を動く）でかき混ぜるのと同じことを、根の中の要素へのフォーカスでも起こす（流体の中心を一吹き）。
// - 根（LiquidEther.astro の [data-rb="liquid-ether"]）に、水和（data-rb-ready）・状態（data-rb-state: still|live|paused）・
//   かき混ぜた回数（data-rb-stirs。e2e の手がかり）を付ける。
// - 2026-12-18 の修正ラウンド 1:
//   - a11y: 一時停止のボタンは、WebGL2 と浮動小数の描き先が使えると確かめてから出す（canRunFluid。WebGL1 だけの端末で、
//     フォーカスできるボタンが出てから消えることが無いように）。確かめた文脈はその場で手放す。
//   - variant="decoration"（CTABanner の装飾の slot）: 包み（LiquidEther.astro）が根を aside 全体に広げる。流体の地は navy.700（不透明）、
//     色は暗い帯（navy.600 → blue.700 → blue.600）、後処理の明るさの上限（maxLuminance）を DECORATION_MAX_LUMINANCE にして、
//     上に重なる白い文字が 4.5:1 を保つ。hover・フォーカスの反応は、包みの外（aside）の中で起こす。
import { useCallback, useEffect, useRef, useState } from "react";
import { MotionPause, useReducedMotion } from "@/modules/a11y/client";
import { softwareRendering } from "@/modules/atelier/lib/gpu";
import { canUseWebGL } from "../lib/three";
import { cssColor } from "../lib/tokens";
import { useVisible } from "../lib/use-visible";
import LiquidEther from "../vendor/react-bits/LiquidEther/LiquidEther";
import { AUTO_SPEED } from "../vendor/react-bits/LiquidEther/timing";

/**
 * a11y: 白い文字（相対輝度 1）を 4.5:1 以上で重ねられる、背景の相対輝度の上限（(1 + 0.05) / 4.5 - 0.05 ≈ 0.183）に、
 * 余裕を見て 0.16（白との比は約 5.0:1。4.5 以上）。後処理の pass が画面に出す色の相対輝度をこの値で頭打ちにする
 */
export const DECORATION_MAX_LUMINANCE = 0.16;

/** WebGL2 と浮動小数の描き先（流体の速度の場）が使えるか。1 ページで 1 回だけ確かめ、確かめた文脈は手放す */
let fluidSupported: boolean | null = null;
function canRunFluid(): boolean {
  if (fluidSupported !== null) return fluidSupported;
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = document.createElement("canvas").getContext("webgl2");
    fluidSupported =
      !!gl &&
      !!(
        gl.getExtension("EXT_color_buffer_float") ||
        gl.getExtension("EXT_color_buffer_half_float")
      );
  } catch {
    fluidSupported = false;
  }
  try {
    // perf: 確かめるために作った文脈は、その場で手放す（1 ページの文脈の数を使わない）
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    // 手放せなくても結果は変えない
  }
  return fluidSupported;
}

interface Props {
  /** stage: 暗い箱（既定）。decoration: CTABanner の装飾の slot に広げる（文字が上に重なる） */
  variant?: "stage" | "decoration";
  pauseLabel: string;
  resumeLabel: string;
  /** 一時停止のボタンの対象名（site-content の MOTION_PAUSE_TARGETS） */
  pauseTarget: string;
}

const STORAGE_KEY = "motion:liquid-ether";
const ROOT = '[data-rb="liquid-ether"]';

export default function LiquidEtherIsland({
  variant = "stage",
  pauseLabel,
  resumeLabel,
  pauseTarget,
}: Props) {
  const reduced = useReducedMotion();
  const layerRef = useRef<HTMLDivElement>(null);
  const visible = useVisible(layerRef, { rootMargin: "200px" });
  const [webgl, setWebgl] = useState(false);
  const [stateKnown, setStateKnown] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [started, setStarted] = useState(false);
  const [colors, setColors] = useState<string[] | null>(null);
  const [background, setBackground] = useState("transparent");
  const [stirs, setStirs] = useState(0);
  const stirRef = useRef<((clientX: number, clientY: number) => void) | null>(
    null,
  );

  useEffect(() => {
    // perf: ソフトウェア描画（GPU の無い端末）では流体を作らない（32 回の圧力の反復を CPU で回すことになる）
    // a11y: WebGL2 と浮動小数の描き先まで確かめてから、一時停止のボタンを出す（出てから消えるボタンを作らない）
    setWebgl(canUseWebGL() && !softwareRendering() && canRunFluid());
    try {
      if (window.sessionStorage.getItem(STORAGE_KEY) === "paused")
        setUserPaused(true);
    } catch {
      // sessionStorage が使えないときは動かす（ボタンで止められる）
    }
    // token: 流体の色の帯は navy.600 → blue.500 → blue.300（暗い面〈navy.900〉の上で光る。文字は重ねない）
    // token: 装飾（文字が上に重なる）は暗い帯 navy.600 → blue.700 → blue.600 と、地の navy.700（CTA バナーの面と同じ）
    setColors(
      variant === "decoration"
        ? [
            cssColor("--color-brand-navy-600"),
            cssColor("--color-brand-blue-700"),
            cssColor("--color-brand-blue-600"),
          ]
        : [
            cssColor("--color-brand-navy-600"),
            cssColor("--color-brand-blue-500"),
            cssColor("--color-brand-blue-300"),
          ],
    );
    if (variant === "decoration")
      setBackground(cssColor("--color-brand-navy-700"));
    setStateKnown(true);
  }, [variant]);

  const live = !reduced && webgl && !failed;

  // 一度動き始めたら、止めても canvas は残す（止めた時点の絵）。前のページで止めたまま開いたときは作らない（静止画）
  useEffect(() => {
    if (live && stateKnown && visible && !userPaused) setStarted(true);
  }, [live, stateKnown, visible, userPaused]);

  const onStatus = useCallback((status: "ready" | "unsupported") => {
    if (status === "unsupported") setFailed(true);
    // 最初の 1 枚が画面に出てから静止画と入れ替える
    else requestAnimationFrame(() => setReady(true));
  }, []);

  const mounted = live && started && colors !== null;
  const showCanvas = mounted && ready;
  const state = !showCanvas ? "still" : userPaused ? "paused" : "live";

  // 根の属性（水和・状態・かき混ぜた回数）
  useEffect(() => {
    const root = layerRef.current?.closest<HTMLElement>(ROOT);
    if (!root) return;
    root.setAttribute("data-rb-ready", "");
    root.setAttribute("data-rb-state", state);
    root.setAttribute("data-rb-stirs", String(stirs));
  }, [state, stirs]);

  // hover と同じ反応をフォーカスでも（a11y）。流体の箱（[data-liquid-stage]）の中の一時停止のボタンへのフォーカスは除く
  const activeRef = useRef(false);
  activeRef.current = showCanvas && !userPaused;
  useEffect(() => {
    const root = layerRef.current?.closest<HTMLElement>(ROOT);
    const stage = root?.querySelector<HTMLElement>("[data-liquid-stage]");
    // 装飾は根がクリックを受けない（文字の下）ので、包みの外（CTA バナーの aside）で hover・フォーカスを受ける
    const host = variant === "decoration" ? root?.parentElement : root;
    if (!root || !stage || !host) return undefined;
    const onEnter = () => {
      // ポインターの動きは原本が window で受けてかき混ぜる。ここでは回数だけ数える
      if (activeRef.current) setStirs((n) => n + 1);
    };
    const onFocus = (event: FocusEvent) => {
      if (!activeRef.current || stage.contains(event.target as Node)) return;
      const rect = stage.getBoundingClientRect();
      stirRef.current?.(rect.left + rect.width / 2, rect.top + rect.height / 2);
      setStirs((n) => n + 1);
    };
    const hoverTarget = variant === "decoration" ? host : stage;
    hoverTarget.addEventListener("pointerenter", onEnter);
    host.addEventListener("focusin", onFocus);
    return () => {
      hoverTarget.removeEventListener("pointerenter", onEnter);
      host.removeEventListener("focusin", onFocus);
    };
  }, [variant]);

  return (
    <div ref={layerRef} className="pointer-events-none absolute inset-0">
      {mounted && (
        <div
          aria-hidden="true"
          className="absolute inset-0 transition-opacity duration-[var(--motion-duration-large)] ease-[var(--motion-ease-standard)]"
          style={{ opacity: showCanvas ? 1 : 0 }}
        >
          <LiquidEther
            colors={colors}
            paused={userPaused}
            onStatus={onStatus}
            stirRef={stirRef}
            autoSpeed={AUTO_SPEED}
            // perf: 速度の場は箱の半分の解像度、描く面は端末の画素比 1.5 まで
            resolution={0.5}
            maxDevicePixelRatio={1.5}
            mouseForce={18}
            cursorSize={90}
            // a11y: 押したときの一吹きは使わない（一時停止のボタンを押したときに流体が弾けないように）
            clickBurst={false}
            backgroundColor={background}
            // a11y: 装飾は上に白い文字が重なる。後処理で明るさに上限をかける（4.5:1 を保つ）
            maxLuminance={variant === "decoration" ? DECORATION_MAX_LUMINANCE : 1}
          />
        </div>
      )}
      {live && stateKnown && (
        <div className="pointer-events-auto absolute right-2 bottom-2 z-[2]">
          <MotionPause
            pauseLabel={pauseLabel}
            resumeLabel={resumeLabel}
            storageKey={STORAGE_KEY}
            tone="dark"
            target={pauseTarget}
            onToggle={setUserPaused}
          />
        </div>
      )}
    </div>
  );
}
