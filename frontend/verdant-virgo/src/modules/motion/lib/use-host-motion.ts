// 置き場所（host）の一時停止の状態を読む（2026-12-18 の Task 9B）。MotionPauseFor が host に付け外しする
// data-motion-ready="true"（止める手段のボタンが水和した）と data-motion-paused="true"|"false" を MutationObserver で追う。
// host の外にある MotionPauseFor のボタン 1 つで、host の中の複数の island（StarBorder・LogoLoop の帯）をまとめて止めるために使う
// （BlobsIsland の externalPause と同じ読み方）。指で押している間（data-touch-press）も返す。
import { useEffect, useState, type RefObject } from "react";

export interface HostMotion {
  /** 止める手段のボタンが水和した（data-motion-ready="true"） */
  ready: boolean;
  /** 一時停止のボタンで止めている（data-motion-paused="true"） */
  paused: boolean;
  /** 指（タッチ・ペン）で押している間（lib/touch-press.ts の data-touch-press） */
  pressed: boolean;
}

const ATTRIBUTES = ["data-motion-ready", "data-motion-paused", "data-touch-press"];

/** ref の要素から selector で host を探し、その属性を追う。host が無ければ ready も paused も false */
export function useHostMotion(ref: RefObject<Element | null>, selector: string): HostMotion {
  const [motion, setMotion] = useState<HostMotion>({ ready: false, paused: false, pressed: false });
  useEffect(() => {
    const host = ref.current?.closest(selector);
    if (!host) return undefined;
    const read = () =>
      setMotion({
        ready: host.getAttribute("data-motion-ready") === "true",
        paused: host.getAttribute("data-motion-paused") === "true",
        pressed: host.hasAttribute("data-touch-press"),
      });
    read();
    const observer = new MutationObserver(read);
    observer.observe(host, { attributes: true, attributeFilter: ATTRIBUTES });
    return () => observer.disconnect();
  }, [ref, selector]);
  return motion;
}
