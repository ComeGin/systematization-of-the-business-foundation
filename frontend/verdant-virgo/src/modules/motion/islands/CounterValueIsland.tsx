// CounterValue の island（React Bits の Counter。2026-12-18 の Task 10C。設計書 4.7 節）。sections/react-bits/CounterValue.astro からだけ使う。
// - 数字が 1 回だけ回って値に止まる（画面に半分入ったとき。原本の intro）。最終の値は最初の HTML にあり（原本の描画は最初から最終の値）、
//   読み上げは原本の sr-only の 1 回だけ（回る数字は aria-hidden）。動きを減らす設定では回らない（原本）。
// - 書体・大きさ・色は置く場所に従う（fontSize 1em・inherit）。小数の桁は値の文字から決める。
// - 2026-12-19（Task 10C の修正 1）: 最初の HTML（と JS が無いとき・動きを減らす設定のとき）は、最終の値の文字だけにする。
//   原本の Counter は 1 桁ごとに 0〜9 の数字の帯（約 15 要素）を描くので、トップの 2 つで約 115 要素がページに増え、
//   ページを離れるときの入れ替えが重くなっていた（walk.spec:312）。水和の後、動いてよいときだけ Counter に差し替える
//   （useReducedMotion はサーバーと水和の最初の描画で true。差し替えは画面に入って水和した後なので、回る前の数字は同じ値のまま）。
import { useReducedMotion } from "@/modules/a11y/client";
import Counter from "../vendor/react-bits/Counter/Counter";

export interface CounterValueIslandProps {
  value: string;
  /** 単位（数字に密着。読み上げも数字と続けて 1 回） */
  unit?: string;
  unitClassName?: string;
  className?: string;
}

export default function CounterValueIsland({
  value,
  unit,
  unitClassName,
  className,
}: CounterValueIslandProps) {
  const reduced = useReducedMotion();
  const decimals = value.includes(".") ? value.split(".")[1].length : 0;
  if (reduced) {
    // Counter と同じ書式（ja-JP・小数の桁を固定）と、同じ並び（行の高さ 1・数字は等幅・単位は数字に密着）。
    // 外は inline-block（inline-flex にすると単位が別の flex の項目になり、読み上げが「285 万円」と間を空ける。
    // Counter は sr-only の 1 つの文で「285万円」と読む）
    const text = new Intl.NumberFormat("ja-JP", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(Number(value));
    return (
      <span
        className={["inline-block leading-none whitespace-nowrap", className]
          .filter(Boolean)
          .join(" ")}
        style={{ fontVariantNumeric: "tabular-nums" }}
      >
        {text}
        {unit && <span className={unitClassName}>{unit}</span>}
      </span>
    );
  }
  return (
    <Counter
      value={Number(value)}
      decimals={decimals}
      locale="ja-JP"
      fontSize="1em"
      fontWeight="inherit"
      textColor="inherit"
      motionBlur={false}
      duration={0.7}
      suffix={unit ? <span className={unitClassName}>{unit}</span> : undefined}
      className={className}
    />
  );
}
