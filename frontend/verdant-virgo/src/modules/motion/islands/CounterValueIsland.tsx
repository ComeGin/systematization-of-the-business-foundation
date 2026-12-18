// CounterValue の island（React Bits の Counter。2026-12-18 の Task 10C。設計書 4.7 節）。sections/react-bits/CounterValue.astro からだけ使う。
// - 数字が 1 回だけ回って値に止まる（画面に半分入ったとき。原本の intro）。最終の値は最初の HTML にあり（原本の描画は最初から最終の値）、
//   読み上げは原本の sr-only の 1 回だけ（回る数字は aria-hidden）。動きを減らす設定では回らない（原本）。
// - 書体・大きさ・色は置く場所に従う（fontSize 1em・inherit）。小数の桁は値の文字から決める。
import Counter from "../vendor/react-bits/Counter/Counter";

export interface CounterValueIslandProps {
  value: string;
  /** 単位（数字に密着。読み上げも数字と続けて 1 回） */
  unit?: string;
  unitClassName?: string;
  className?: string;
}

export default function CounterValueIsland({ value, unit, unitClassName, className }: CounterValueIslandProps) {
  const decimals = value.includes(".") ? value.split(".")[1].length : 0;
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
