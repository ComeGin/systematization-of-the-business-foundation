// TiltedCard の island（React Bits の TiltedCard。2026-12-18 の Task 9B）。sections/card3d/Tilt3d.astro と sections/pin3d/Pin3d.astro からだけ使う（client:visible）。
// 中身（children）はサーバーで出したカード（slot）。JS が無い・水和の前でも、同じ形のカードがそのまま読める（React の SSR で同じ印の HTML を出す）。
// - ポインター（細かいポインター）: ポインターの側へ傾き（最大 maxDeg 度）、少し大きくなって浮く（ばねで追う。止まると rAF も止まる）。
// - キーボード: 中のリンクに :focus-visible が来たら、hover と同じく浮く（傾きの向きはポインターが決めるので、傾けない）。
// - 指（タッチ）: 押している間だけ、押した側へ傾いて浮く。スクロールが始まった（pointercancel）ら待たずに戻る（原本の動き）。
// - 動きを減らす設定: 何もしない（原本の 0.3 倍の傾きもしない。vendor の印 a11y）。perspective も付けない（包みの CSS）。
// 根の印: kind="tilt3d" は [data-tilt3d][data-motion=tilt3d]・面に [data-tilt3d-body]（Tilt3d の e2e と CSS の手がかり）。
// kind="pin3d" は Pin3d の倒れる面の中に置く内側の面（[data-pin3d-tilt]）。倒れる量と重ならないよう、傾きを小さくし、拡大しない。
import type { ReactNode } from "react";
import TiltedCard from "../vendor/react-bits/TiltedCard/TiltedCard";
import { readyAttribute, useHydrated } from "../lib/use-hydrated";

export interface TiltedCardIslandProps {
  kind: "tilt3d" | "pin3d";
  /** 傾きの最大（度）。tilt3d の既定 8 */
  maxDeg?: number;
  className?: string;
  children?: ReactNode;
}

export default function TiltedCardIsland({
  kind,
  maxDeg,
  className,
  children,
}: TiltedCardIslandProps) {
  const hydrated = useHydrated();
  const tilt = kind === "tilt3d";
  const amplitude = maxDeg ?? (tilt ? 8 : 4);
  const rootAttributes: Record<string, string | undefined> = {
    "data-rb": "tilted-card",
    ...readyAttribute(hydrated),
    ...(tilt
      ? {
          "data-tilt3d": "",
          "data-motion": "tilt3d",
          "data-tilt-max": String(amplitude),
        }
      : { "data-pin3d-tilt": "" }),
  };
  return (
    <TiltedCard
      rootAttributes={rootAttributes}
      bodyAttributes={
        tilt ? { "data-tilt3d-body": "" } : { "data-pin3d-tilt-body": "" }
      }
      className={className}
      containerWidth="100%"
      containerHeight="auto"
      imageWidth="100%"
      imageHeight="100%"
      rotateAmplitude={amplitude}
      // 浮き: tilt3d は少し大きく。pin3d は Pin3d の倒れ（scale 0.985）があるので大きくしない
      scaleOnHover={tilt ? 1.04 : 1}
      smoothness={0.6}
      // token: 光沢は白の面の上では見えず、文字の上に光を重ねない（コントラストを変えない）ので切る
      glare={0}
      shadow={tilt ? 0.5 : 0}
      parallax={1}
      radius="var(--radius-md, 0.375rem)"
      showTooltip={false}
      flipOnClick={false}
      trackWindow={false}
      floating={false}
      gyroscope={false}
      intro={false}
    >
      {children}
    </TiltedCard>
  );
}
