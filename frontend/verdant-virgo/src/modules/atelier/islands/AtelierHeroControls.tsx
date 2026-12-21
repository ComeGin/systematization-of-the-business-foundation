// トップのヒーローの操作（歩く・置き物の Tips・アバターの名札・MotionPause）。AtelierHero からだけ使う。
// 2026-12-17（Task 4）: 3D のシーンは全ページで 1 つの層（stage/stage-controller.ts の getStage()）が持つ。ここはシーンを作らず・捨てず、
//   層が live になったら借りて、トップでの操作だけを足す（以前の AtelierIsland.tsx。読み込み・端末の速さの判定・描画の繰り返しは層へ移した）。
//   ほかへ移って外れるとき、カメラを入口（cam_top）に戻さない（層がこの位置から行き先へ歩く）。
// ポスター（.astro が最初の HTML に出す <picture>）を先に見せ、層が描けたら canvas に替わる（spec §6.1・§9 の 1）。
// 歩く（spec §6.2）: 道のレール（glb の rail_NN）の上を、加減速しながら進む（lib/walk.ts）。進む合図は
//   マウス … canvas の空いた所（文字・ボタン・置き物の上でない所）にカーソルがある間。カーソルの左右で視線がわずかに振れる
//   スマートフォン … 空いた所を 300ms 以上、ほぼ動かさずに押している間（縦のスワイプはページのスクロール。touch-action: pan-y）
//   キーボード … 「前へ進む」（次の止まる所まで）・「入口に戻る」のボタンと、ヒーローの中にフォーカスがある間の ↑・↓
//   ホイールは使わない（ページのスクロールを乗っ取らない）。進んだ位置は sessionStorage の atelier:pos に残す。
// a11y: 5 秒を超えて自動で動く（星・アバターの待機）ので MotionPause（storageKey motion:atelier）を付ける（2.2.2）。
//       止めている間も歩く操作はでき、歩いている間だけ描く（spec §6.5）。画面外・タブ非表示の間は層が描かない。canvas は飾りなので aria-hidden。
import { useCallback, useEffect, useRef, useState } from "react";
import { MotionPause, useReducedMotion } from "@/modules/a11y/client";
import { canUseWebGL, runWhenVisible } from "@/modules/motion/client";
import { softwareRendering } from "../lib/gpu";
import type { Quality } from "../lib/quality";
import type { AtelierScene } from "../lib/scene";
import { pickMotion } from "../lib/motions";
import type { MotionName, Phase } from "../lib/types";
import { createWalker, type Walker } from "../lib/walk";
import { pageKeyForPath } from "../lib/pages";
import { STILL_VIEWS } from "../lib/pages";
import { navigate } from "astro:transitions/client";
import { afterFlight } from "../lib/transition";
import { DURATION } from "@/modules/motion/lib/tokens";
import { getStage, type StageStatus } from "../stage/stage-controller";
import { readPos, readQuality, writePos } from "../stage/browser-env";
import AtelierTouch, { type AtelierTouchCopy } from "./AtelierTouch";

export interface AtelierWalkCopy {
  forward: string;
  back: string;
  /** 操作の案内 */
  hint: string;
}

interface Props {
  page: "top";
  pauseLabel: string;
  resumeLabel: string;
  /** 一時停止のボタンの対象名（MOTION_PAUSE_TARGETS.atelier） */
  pauseTarget: string;
  walk: AtelierWalkCopy;
  /** 代表のアバターの名札（site-content/atelier.ts の avatarName）。アバターそのものは層が立たせる（spec §6.4） */
  avatarName?: string;
  /** 押せる置き物・額と Tips（spec §6.3・§8） */
  touch?: AtelierTouchCopy;
  /** 展示の壁の額の数（e2e が data-atelier-frames で読む。額の文字は層が描く） */
  frameCount?: number;
}

const PAUSE_KEY = "motion:atelier";
/**
 * 一度でもカメラが動いたか（歩く・Tips から移る前の移動）。動いたら、そのセッションの間は文字の板を隠す（2026-10-30 ユーザーの指示）。
 * AtelierHero の inline script が最初の描画の前に読み、根に data-atelier-moved を付ける（読み込み直しで板が一瞬出ない）
 */
const MOVED_KEY = "atelier:moved";

function markMoved(root: HTMLElement | null) {
  if (!root || root.hasAttribute("data-atelier-moved")) return;
  root.setAttribute("data-atelier-moved", "");
  try {
    window.sessionStorage.setItem(MOVED_KEY, "1");
  } catch {
    // 残せなくても、このページの間は隠す
  }
}
const PHASES: readonly Phase[] = ["morning", "day", "dusk", "night"];
/** 歩く速さ（レールの割合／秒。端から端まで約 15 秒）と加減速の時間（作り手の判断。spec §13） */
const WALK = { maxSpeed: 0.07, accelSec: 0.6, decelSec: 0.8 } as const;
/** 長押しと見なすまでの時間と、動いてよい距離（spec §6.2） */
const LONG_PRESS_MS = 300;
const LONG_PRESS_SLOP = 10;
/** 進んだ位置を残す間隔 */
const SAVE_EVERY_MS = 500;
/** 文字・ボタン・リンクなど、カーソルを乗せても歩かない所（Review Focus 1） */
/** 飛ぶ時間（DURATION.large）に足す余裕。描画が 1 フレームずつ遅れる端末でも、着いてから移れるように */
const FLIGHT_GRACE_MS = 400;
const UI_SELECTOR =
  "a, button, input, select, textarea, label, [data-atelier-ui], .atelier-hero__copy";

/** head の inline script が付けた時間帯（無ければ昼。JS なしと同じ） */
function currentPhase(): Phase {
  const value = document.documentElement.dataset.atelierPhase as
    Phase | undefined;
  return value && PHASES.includes(value) ? value : "day";
}

/** 進む合図。いちばん強いものが勝つ（キー ＞ ボタンの行き先 ＞ 長押し・カーソル） */
interface Intent {
  pointer: 0 | 1;
  touch: 0 | 1;
  key: -1 | 0 | 1;
  /** 「前へ進む」「入口に戻る」の行き先（t）。着いたら null */
  goal: number | null;
  /** カーソルの左右（-1〜1） */
  look: number;
  /** 通りたい道（0＝右・1＝左。2026-10-30）。カーソル・長押しの左右、← → で決める */
  lane: 0 | 1;
}

/** 道を替えるのにかかる時間（秒）。横へなめらかに移る */
const LANE_SWITCH_SEC = 0.9;

export default function AtelierHeroControls({
  pauseLabel,
  resumeLabel,
  pauseTarget,
  walk,
  avatarName,
  touch,
  frameCount,
}: Props) {
  const reduced = useReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<AtelierScene | null>(null);
  const [visible, setVisible] = useState(false);
  const [webgl, setWebgl] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [stateKnown, setStateKnown] = useState(false);
  const [quality, setQuality] = useState<Quality | null>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  /** 入口から離れたか（「入口に戻る」を出す） */
  const [away, setAway] = useState(false);
  /** アバターが立った（名札のボタンを出す） */
  const [avatarUp, setAvatarUp] = useState(false);
  const avatarButtonRef = useRef<HTMLButtonElement | null>(null);
    const lastMotionRef = useRef<MotionName | null>(null);
  /** Tips が開いている間は歩かない（Review Focus 1） */
  const tipsOpenRef = useRef(false);
  const onTipsOpenChange = useCallback((open: boolean) => {
    tipsOpenRef.current = open;
    if (open) intentRef.current.pointer = 0;
  }, []);
  const getScene = useCallback(() => sceneRef.current, []);
  const subscribeFrame = useCallback((fn: () => void) => {
    frameHooks.current.add(fn);
    return () => {
      frameHooks.current.delete(fn);
    };
  }, []);
  const walkerRef = useRef<Walker | null>(null);
  const intentRef = useRef<Intent>({
    pointer: 0,
    touch: 0,
    key: 0,
    goal: null,
    look: 0,
    lane: 0,
  });
  const lookRef = useRef(0);
  /** 今の道（0〜1。右の道 0 から左の道 1 へ、なめらかに移る） */
  const laneRef = useRef(0);
  const pausedRef = useRef(false);
  // 毎フレームの合図（押せるものの位置。Task 6）
  const frameHooks = useRef(new Set<(dtMs: number) => void>());
  // 一時停止のボタンは、前のページで止めていたとき、水和の後に「止める」→「再開する」へ文字が替わる（MotionPause が sessionStorage を読む）。
  // 右寄せのボタンの幅が変わってずれ（CLS）にならないよう、替わり終わる 2 フレーム後まで見えなくしておく（第 1 版の教訓）
  const [pauseSettled, setPauseSettled] = useState(false);
  const disposedRef = useRef(false);

  pausedRef.current = userPaused;

  useEffect(() => {
    setWebgl(canUseWebGL());
    try {
      if (window.sessionStorage.getItem(PAUSE_KEY) === "paused")
        setUserPaused(true);
    } catch {
      // sessionStorage が使えないときは動かす（ボタンで止められる）
    }
    setQuality(readQuality());
    setStateKnown(true);
  }, []);

  useEffect(() => {
    const el = rootRef.current;
    return el ? runWhenVisible(el, setVisible) : undefined;
  }, []);

  // 層（stage-controller の ensure）と同じ決め方: 保存した判定があればそれに従い、無ければ GPU の無い端末（ソフトウェア描画）は動かさない
  const live =
    !reduced &&
    webgl &&
    !failed &&
    (quality ? quality.live : !softwareRendering());
  const host = () =>
    rootRef.current?.closest<HTMLElement>('[data-motion="atelier"]') ?? null;

  // 3D の層の状態（idle・loading・live・still・failed）。層は全ページで 1 つ（getStage）。ここはシーンを作らない
  const [stageStatus, setStageStatus] = useState<StageStatus>("idle");
  useEffect(() => {
    const stage = getStage();
    setStageStatus(stage.status);
    return stage.subscribe(setStageStatus);
  }, []);

  // 層が live になったら借りる。歩く人（walker）はトップに入るたびに作り、保存した位置から始める
  useEffect(() => {
    if (stageStatus !== "live" || sceneRef.current) return;
    const stage = getStage();
    const scene = stage.scene();
    if (!scene) return;
    sceneRef.current = scene;
    const walker = createWalker({ ...WALK, start: readPos() });
    walkerRef.current = walker;
    if (!stage.walking) scene.setWalk(walker.t, 0);
    const root = host();
    if (root) {
      root.dataset.atelierT = walker.t.toFixed(3);
      root.dataset.atelierFrames = String(frameCount ?? 0);
    }
    setAway(walker.t > 0.005);
    stage.renderOnce();
    scene.avatarReady.then((up) => {
      if (!up || disposedRef.current) return;
      setAvatarUp(true);
      host()?.setAttribute("data-atelier-avatar", "ready");
    });
    // 層の 1 枚が描かれてからポスターと入れ替える
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!disposedRef.current) setReady(true);
      }),
    );
  }, [stageStatus]);

  // 層が静止画に戻った（遅い端末の判定・読み込みの失敗）。一時停止で still のまま始まったときは、再開でやり直せるよう failed にしない
  useEffect(() => {
    if (stageStatus === "failed" || (stageStatus === "still" && sceneRef.current))
      setFailed(true);
  }, [stageStatus]);

  // 外れるとき（ほかへ移った）: 位置を残すだけ。シーンは捨てず、カメラも入口に戻さない（層がこの位置から次の場所へ歩く）
  useEffect(
    () => () => {
      disposedRef.current = true;
      if (walkerRef.current) writePos(walkerRef.current.t);
      sceneRef.current = null;
    },
    [],
  );

  /** いまの進む合図（-1・0・1）。ボタンの行き先は、止まるまでの距離を見て手前で合図をやめる（行き過ぎない） */
  const currentIntent = (walker: Walker): -1 | 0 | 1 => {
    const intent = intentRef.current;
    if (intent.key !== 0) return intent.key;
    if (intent.goal !== null) {
      const decel = WALK.maxSpeed / WALK.decelSec;
      const stopping = (walker.speed * walker.speed) / (2 * decel);
      const gap = intent.goal - walker.t;
      // 行き先のごく近く（レールの 0.2%）まで来たら合わせて終える（減速の見積もりの誤差で手前に止まり続けない）
      if (Math.abs(gap) <= 0.002) {
        walker.jumpTo(intent.goal);
        intent.goal = null;
        return 0;
      }
      // 止まるまでの距離に入ったら合図をやめて惰性で寄せる（行き過ぎない）。止まり切ったら、残りをまた歩く
      if (Math.abs(gap) <= stopping && walker.speed !== 0) return 0;
      return gap > 0 ? 1 : -1;
    }
    return intent.pointer || intent.touch ? 1 : 0;
  };

    /** 名札のボタンを、アバターの頭の上（anchor_avatar）に置く。画面の外・カメラの後ろなら隠す */
  const placeAvatarButton = () => {
    const button = avatarButtonRef.current;
    const scene = sceneRef.current;
    if (!button || !scene) return;
    const a = scene.projectAnchors().get("avatar");
    if (!a || !a.visible) {
      button.style.visibility = "hidden";
      return;
    }
    button.style.visibility = "";
    button.style.transform = `translate(${a.x}px, ${a.y}px)`;
  };

  /** 押すと、直前と違う身ぶりをランダムに 1 つ（spec §6.4）。再生中なら、今の身ぶりの後に再生する */
  const playAvatar = () => {
    const scene = sceneRef.current;
    if (!scene?.avatar) return;
    const name = pickMotion(lastMotionRef.current, Math.random);
    lastMotionRef.current = name;
    host()?.setAttribute("data-atelier-avatar-motion", name);
    scene.avatar.play(name).catch((error: unknown) => console.error("[atelier] 身ぶりを再生できませんでした", error));
    startLoop();
  };
  const playAvatarRef = useRef(playAvatar);
  playAvatarRef.current = playAvatar;

  // 毎フレームの合図（層の描画の繰り返しの中で呼ばれる）。true を返す間は層が描き続ける。
  // 動いている間と、一時停止でも歩いている間だけ続ける。層が別の場所へ歩いている間は何もしない（層の歩くカメラを上書きしない）
  const tickRef = useRef<(dt: number) => boolean>(() => false);
  tickRef.current = (dt: number) => {
    const scene = sceneRef.current;
    const walker = walkerRef.current;
    const stage = getStage();
    if (!scene || !walker || disposedRef.current || stage.walking || stage.place !== "top") return false;
    // 行き先に合わせる（jumpTo）のは currentIntent の中なので、その前の位置と比べる
    const before = walker.t;
    const intent = currentIntent(walker);
    walker.step(dt / 1000, intent);
    // 視線はゆっくり寄せる（カーソルの急な動きで景色を振らない）
    lookRef.current += (intentRef.current.look - lookRef.current) * Math.min(1, dt / 400);
    // 道を替える（2 本が大きく離れている所〈アバターのそば〉では替えない。過ぎてから替える）
    const laneGoal = intentRef.current.lane;
    if (laneRef.current !== laneGoal && scene.rail.canSwitch(walker.t)) {
      const step = Math.min(1, dt / 1000 / LANE_SWITCH_SEC);
      laneRef.current =
        laneGoal > laneRef.current ? Math.min(laneGoal, laneRef.current + step) : Math.max(laneGoal, laneRef.current - step);
    }
    // Tips の「見る」で飛んでいる間は、歩く位置でカメラを上書きしない
    const root = host();
    const flying = !!root?.hasAttribute("data-atelier-flying");
    if (!flying) scene.setWalk(walker.t, lookRef.current, laneRef.current);
    if (root) {
      if (walker.t !== before) root.dataset.atelierT = walker.t.toFixed(3);
      root.dataset.atelierLane = laneRef.current.toFixed(2);
      if (walker.speed !== 0) {
        root.setAttribute("data-atelier-walking", walker.speed > 0 ? "forward" : "back");
        markMoved(root);
      } else root.removeAttribute("data-atelier-walking");
    }
    if (walker.t > 0.005 !== before > 0.005) setAway(walker.t > 0.005);
    const now = performance.now();
    if (now - savedAtRef.current > SAVE_EVERY_MS && walker.t !== before) {
      savedAtRef.current = now;
      writePos(walker.t);
    }
    for (const fn of frameHooks.current) fn(dt);
    placeAvatarButton();
    // 一時停止の間は、歩いていなければ止める（星・待機の動きを止める）
    const idle =
      pausedRef.current && intent === 0 && walker.speed === 0 && !scene.avatar?.playing && !flying &&
      (laneRef.current === intentRef.current.lane || !scene.rail.canSwitch(walker.t));
    if (idle && walker.t !== before) writePos(walker.t);
    return !idle;
  };
  const savedAtRef = useRef(0);
  /** 止まっている描画の繰り返しを起こす（層の wake。以前の startLoop と同じ名前で呼ぶ） */
  const startLoop = useCallback(() => getStage().wake(), []);

  // 借りている間だけ、層の毎フレームに合図を足す
  useEffect(() => {
    if (!ready || failed) return undefined;
    const off = getStage().onFrame((dt) => tickRef.current(dt));
    getStage().wake();
    return off;
  }, [ready, failed]);

  // 動かしてよい間は回す。止めたとき・画面外では tick が自分で止まる
  useEffect(() => {
    if (live && ready && visible && !userPaused) startLoop();
  }, [live, ready, visible, userPaused, startLoop]);

  // 大きさの変化: canvas の大きさは層（stage/layout.ts）が合わせる。ここは名札の位置だけ
  useEffect(() => {
    const box = boxRef.current;
    if (!box || !ready) return undefined;
    const observer = new ResizeObserver(() => placeAvatarButton());
    observer.observe(box);
    return () => observer.disconnect();
  }, [ready]);

  // 歩く操作（マウス・長押し・キーボード）。ヒーローの区画で受ける
  useEffect(() => {
    const root = host();
    const hero = root?.closest<HTMLElement>("[data-atelier-hero]");
    if (!root || !hero || !ready || failed) return undefined;
    const intent = intentRef.current;
    const onUi = (target: EventTarget | null) =>
      target instanceof Element && !!target.closest(UI_SELECTOR);
    const local = (event: PointerEvent) => {
      const r = boxRef.current!.getBoundingClientRect();
      const x = event.clientX - r.left;
      const y = event.clientY - r.top;
      return {
        x,
        y,
        w: r.width,
        // 3D の箱の中で、3D の根（canvas・ポスター）の上にあるときだけ「空いた所」。1279px 以下は文字を 3D の下に積むので、
        // 文字のまわりの余白はヒーローの区画の中でも 3D の外（最終レビュー I-1）
        inside:
          x >= 0 && y >= 0 && x < r.width && y < r.height &&
          event.target instanceof Element && root.contains(event.target),
      };
    };
    const go = () => startLoop();

    const onMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
            const p = local(event);
      const picked = onUi(event.target) || !p.inside ? null : (sceneRef.current?.pick(p.x, p.y) ?? null);
      // アバターの上では名札を出す（ボタンに乗せたときと同じ）
      if (picked === "avatar") avatarButtonRef.current?.setAttribute("data-hover", "");
      else avatarButtonRef.current?.removeAttribute("data-hover");
            if (onUi(event.target) || !p.inside || picked || tipsOpenRef.current) {
        intent.pointer = 0;
        intent.look = 0;
        return;
      }
      intent.pointer = 1;
      intent.goal = null;
      intent.look = Math.max(-1, Math.min(1, (p.x / p.w) * 2 - 1));
      // カーソルが画面の左半分なら左の道、右半分なら右の道を通る（2026-10-30）
      intent.lane = p.x < p.w / 2 ? 1 : 0;
      go();
    };
    const onLeave = () => {
      intent.pointer = 0;
      intent.look = 0;
    };

    let press: { id: number; x: number; y: number; timer: number } | null =
      null;
    const endPress = () => {
      if (press) window.clearTimeout(press.timer);
      press = null;
      intent.touch = 0;
    };
    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch" || onUi(event.target)) return;
      const p = local(event);
      if (!p.inside || sceneRef.current?.pick(p.x, p.y)) return;
      endPress();
      // 長押しした所が左半分なら左の道、右半分なら右の道（2026-10-30）
      const lane: 0 | 1 = p.x < p.w / 2 ? 1 : 0;
      const timer = window.setTimeout(() => {
        intent.touch = 1;
        intent.goal = null;
        intent.lane = lane;
        go();
      }, LONG_PRESS_MS);
      press = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        timer,
      };
    };
    const onTouchMove = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.id || intent.touch) return;
      if (
        Math.hypot(event.clientX - press.x, event.clientY - press.y) >
        LONG_PRESS_SLOP
      )
        endPress();
    };
    const onUp = (event: PointerEvent) => {
      if (press && event.pointerId === press.id) endPress();
    };
    // 押し始めが札（置き物の名前のボタン）か Tips の中だった押しの click では、3D を pick しない（16b の修正 4。AtelierTouch と同じ考え方）。
    // マウスでは、札に乗ると Tips が札に重なって開き、click が札ではなく共通の祖先に届く（その座標の奥のアバターを身ぶりさせない）
    let pressedOnItem = false;
    const onDownCapture = (event: PointerEvent) => {
      pressedOnItem =
        event.target instanceof Element &&
        !!event.target.closest("[data-atelier-prop], [data-atelier-frame], [data-atelier-tips]");
    };
    // canvas の上のアバターを押した（タップした）ときも、ボタンと同じく身ぶり
    const onClick = (event: MouseEvent) => {
      const fromItem = pressedOnItem && event.detail > 0;
      pressedOnItem = false;
      if (fromItem || onUi(event.target)) return;
      const r = boxRef.current!.getBoundingClientRect();
      if (sceneRef.current?.pick(event.clientX - r.left, event.clientY - r.top) === "avatar") playAvatarRef.current();
    };
    // 長押しでブラウザーのメニューを出さない（文字の層は除く。選んでコピーできるように）
    const onContext = (event: Event) => {if (!onUi(event.target)) event.preventDefault();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const arrows = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
      if (!arrows.includes(event.key)) return;
      if (
        event.target instanceof Element &&
        event.target.closest("input, textarea, select")
      )
        return;
      event.preventDefault();
      // ← → で通る道を替える（左の道・右の道。2026-10-30。2.1.1）
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        intent.lane = event.key === "ArrowLeft" ? 1 : 0;
        go();
        return;
      }
      intent.key = event.key === "ArrowUp" ? 1 : -1;
      intent.goal = null;
      go();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "ArrowUp" || event.key === "ArrowDown") intent.key = 0;
    };
    const onBlur = () => {
      intent.key = 0;
      intent.pointer = 0;
      endPress();
    };
    const onHide = () => {
      if (walkerRef.current) writePos(walkerRef.current.t);
    };

    hero.addEventListener("pointermove", onMove);
    hero.addEventListener("pointerleave", onLeave);
    hero.addEventListener("pointerdown", onDownCapture, true);
    hero.addEventListener("pointerdown", onDown);
    hero.addEventListener("pointermove", onTouchMove);
    hero.addEventListener("pointerup", onUp);
    hero.addEventListener("pointercancel", onUp);
        root.addEventListener("contextmenu", onContext);
    hero.addEventListener("click", onClick);
    hero.addEventListener("keydown", onKeyDown);
    hero.addEventListener("keyup", onKeyUp);
    hero.addEventListener("focusout", onBlur);
    window.addEventListener("blur", onBlur);
    window.addEventListener("pagehide", onHide);
    return () => {
      endPress();
      hero.removeEventListener("pointermove", onMove);
      hero.removeEventListener("pointerleave", onLeave);
      hero.removeEventListener("pointerdown", onDownCapture, true);
      hero.removeEventListener("pointerdown", onDown);
      hero.removeEventListener("pointermove", onTouchMove);
      hero.removeEventListener("pointerup", onUp);
      hero.removeEventListener("pointercancel", onUp);
            root.removeEventListener("contextmenu", onContext);
      hero.removeEventListener("click", onClick);
      hero.removeEventListener("keydown", onKeyDown);
      hero.removeEventListener("keyup", onKeyUp);
      hero.removeEventListener("focusout", onBlur);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("pagehide", onHide);
    };
  }, [ready, failed, startLoop]);

  // Tips の「見る」（spec §9 の 3）: カメラが移り先の静止画と同じ位置・角度へ動き（DURATION.large・emphasized）、着いたら移る。
  // 移るのは page-transition の Router（ClientRouter）の navigate（リンクを押したときと同じ移動。pushState は 1 回）。
  // 以前の行き先の静止画への形のつながり（atelier:vt・vt-atelier）は 2026-12-16 にやめた（ClientRouter への移行。Task 3）。
  // reduced-motion・一時停止・カメラの移動中は、カメラを動かさずにすぐ移る（既定のリンクの動き。Router が扱う。Review Focus 5）
  useEffect(() => {
    const root = host();
    if (!root || !ready || failed) return undefined;
    let flying = false;
    // 後始末の後（ほかへ移って island が外れた後）に飛行の待ちが解けても、Tips の行き先へ引き戻さない（2026-12-17 のレビューの指摘 3）
    let alive = true;
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest<HTMLAnchorElement>("a[data-atelier-tip-link]");
      if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const url = new URL(link.href, location.href);
      const to = pageKeyForPath(url.pathname);
      const scene = sceneRef.current;
      if (!to || to === "top" || !scene) return;
      if (reduced || pausedRef.current || flying) return; // 既定の移動に任せる
      event.preventDefault();
      flying = true;
      root.setAttribute("data-atelier-flying", to);
      markMoved(root);
      intentRef.current.pointer = 0;
      intentRef.current.goal = null;
      if (walkerRef.current) writePos(walkerRef.current.t);
      // 飛んでいる間に描画が止まっても（遅い端末の判定・失敗）、飛ぶ時間に余裕を足した上限で必ず移る（最終レビュー I-2）
      afterFlight(scene.flyTo(STILL_VIEWS[to].camera, DURATION.large), DURATION.large + FLIGHT_GRACE_MS)
        .then(() => {
          if (alive && root.isConnected) void navigate(url.href);
        });
      startLoop();
    };
    // bfcache から戻ったとき: カメラを歩く位置へ戻す（同じ t から描く。Review Focus 4）
    const onShow = (event: PageTransitionEvent) => {
      root.removeAttribute("data-atelier-flying");
      flying = false;
      if (event.persisted) {
        sceneRef.current?.setCamera("walk");
        if (walkerRef.current) sceneRef.current?.setWalk(walkerRef.current.t, 0);
        sceneRef.current?.render(0);
      }
    };
    root.addEventListener("click", onClick);
    window.addEventListener("pageshow", onShow);
    return () => {
      alive = false;
      root.removeEventListener("click", onClick);
      window.removeEventListener("pageshow", onShow);
    };
  }, [ready, failed, reduced, startLoop]);

  // 「前へ進む」の長押し（2026-10-30 ユーザーの指示）: LONG_PRESS_MS 以上押している間だけ進み、離すと止まる（次の止まる所へは行かない）。
  // 短く押す・Enter（click）は今までどおり次の止まる所まで。長押しの後に来る click は、行き先へ進ませない
  const holdRef = useRef<{ timer: number; held: boolean } | null>(null);
  const startHold = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    endHold();
    // 押している間はこのボタンが指・カーソルを持つ（歩き出すと左に「入口に戻る」が出てボタンがずれ、カーソルが外れたことになって止まった）
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const hold = {
      held: false,
      timer: window.setTimeout(() => {
        hold.held = true;
        intentRef.current.goal = null;
        intentRef.current.key = 1;
        startLoop();
      }, LONG_PRESS_MS),
    };
    holdRef.current = hold;
  };
  /** 指・ボタンを離した（または外れた）。押している間だけの合図を止める。長押しだったかは click のために残す */
  const endHold = () => {
    const hold = holdRef.current;
    if (!hold) return;
    window.clearTimeout(hold.timer);
    if (hold.held && intentRef.current.key === 1) intentRef.current.key = 0;
  };
  const onForwardClick = () => {
    const held = holdRef.current?.held;
    holdRef.current = null;
    if (!held) goTo("next");
  };

  const goTo = (target: "next" | "start") => {
    const walker = walkerRef.current;
    const scene = sceneRef.current;
    if (!walker || !scene) return;
    if (target === "start") {
      // 入口へはワープする（歩いて戻らない。2026-10-30 ユーザーの指示）。押したその場で位置と印を替え、1 枚描く
      intentRef.current.goal = null;
      walker.jumpTo(0);
      scene.setWalk(0, lookRef.current);
      const root = host();
      if (root) {
        root.dataset.atelierT = (0).toFixed(3);
        root.removeAttribute("data-atelier-walking");
      }
      setAway(false);
      writePos(0);
      scene.render(0);
      startLoop();
      return;
    }
    intentRef.current.goal = scene.rail.nextStop(walker.t);
    startLoop();
  };

  // 遅い端末・失敗: 層が canvas を外し、三次元の資源を返した（ポスターのまま）。ここは借りるのをやめるだけ
  useEffect(() => {
    if (!failed) return;
    sceneRef.current = null;
    setReady(false);
  }, [failed]);

  // ポスターとの入れ替え・止まっているかを、根（[data-motion="atelier"]）の属性で伝える（CSS・e2e が読む）
  useEffect(() => {
    const root = host();
    if (!root) return;
    // 動けない（reduced-motion・WebGL なし・遅い端末・失敗）ときは、動いた記録があっても文字の板を隠さない（ポスターの上に文字が要る）
    if (stateKnown && !live) root.removeAttribute("data-atelier-moved");
    if (ready && !failed) root.setAttribute("data-atelier-live", "true");
    else {
      root.removeAttribute("data-atelier-live");
      root.removeAttribute("data-atelier-walking");
    }
    if (live) root.setAttribute("data-motion-paused", String(userPaused));
    else root.removeAttribute("data-motion-paused");
  }, [ready, failed, live, userPaused, stateKnown]);

  const showControls = ready && !failed;

  return (
    <div ref={rootRef} className="pointer-events-none absolute inset-0">
      <div
        ref={boxRef}
        aria-hidden="true"
        className="atelier__box absolute inset-0"
      />
            {showControls && avatarUp && avatarName && (
        <button
          ref={(el) => {
            avatarButtonRef.current = el;
            if (el) placeAvatarButton();
          }}
          type="button"
          data-atelier-ui
          className="atelier__avatar"
          onClick={playAvatar}
        >
          <span className="atelier__avatar-dot" aria-hidden="true" />
          <span className="atelier__avatar-label type-small" data-atelier-avatar-label>
            {avatarName}
          </span>
        </button>
      )}
            {showControls && touch && (
        <AtelierTouch
          copy={touch}
          phase={currentPhase()}
          boxRef={boxRef}
          getScene={getScene}
          subscribeFrame={subscribeFrame}
          onOpenChange={onTipsOpenChange}
        />
      )}
      {showControls && (
        <div data-atelier-ui className="atelier__controls">
          <p className="atelier__hint type-small">{walk.hint}</p>
          <div className="atelier__buttons">
            {away && (
              <button
                type="button"
                className="atelier__button"
                onClick={() => goTo("start")}
              >
                {walk.back}
              </button>
            )}
            <button
              type="button"
              className="atelier__button"
              onClick={onForwardClick}
              onPointerDown={startHold}
              onPointerUp={endHold}
              onPointerCancel={() => {
                endHold();
                holdRef.current = null;
              }}
              onLostPointerCapture={endHold}
              onContextMenu={(event) => event.preventDefault()}
            >
              {walk.forward}
            </button>
          </div>
        </div>
      )}
      {live && stateKnown && (
        <div
          data-atelier-ui
          className="atelier__pause pointer-events-auto absolute right-4 bottom-4 z-[3] md:right-6 md:bottom-6"
          style={pauseSettled ? undefined : { visibility: "hidden" }}
          ref={(el) => {
            // rAF を使わない（「rAF が 0」を見るほかの部品の検査に、待機中の rAF を混ぜない）。約 2 フレームの間
            if (el && !pauseSettled)
              window.setTimeout(() => setPauseSettled(true), 34);
          }}
        >
          <MotionPause
            pauseLabel={pauseLabel}
            resumeLabel={resumeLabel}
            storageKey={PAUSE_KEY}
            tone="dark"
            target={pauseTarget}
            onToggle={(paused: boolean) => {
              setUserPaused(paused);
              // 止めたまま来たページで再開したら、層に 3D を用意し直させる（一時停止の間は three を読まない）
              if (!paused) void getStage().ensure("top");
            }}
          />
        </div>
      )}
    </div>
  );
}
