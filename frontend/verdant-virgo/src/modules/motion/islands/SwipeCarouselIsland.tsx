// SwipeCarousel の island（React Bits の Carousel ＋ GradualBlur。2026-12-18 の Task 10C。設計書 4.6・4.7 節）。
// sections/react-bits/SwipeCarousel.astro からだけ使う。スマホ（幅 767px 以下）で、下の scroll-snap の静的な一覧（editorial の Swipe）の上に載せる。
// - サーバーと水和の最初の描画では高さ 0 の箱だけ描く（最初の HTML は静的な一覧だけ。同じ文を 2 回出さない。箱は client:visible が見張る相手）。スマホと分かってから描き、
//   外側の [data-swipe] に data-swipe-enhanced を付ける（CSS が静的な一覧を隠す）。Desktop・JS が無いときは静的な一覧のまま。
// - 自動送りはしない（autoplay を切る）。位置は「2 / 6」、前後のボタンは 44×44px（原本に足した変更。vendor の印 // a11y:）。
// - 領域は role="region"・aria-label（見出しと同じ言葉）・tabindex="0"・矢印キーで送る（原本のまま）。中のリンクは Tab で届き、見切れたカードのリンクに来たらそのカードへ送る。
// - 動きを減らす設定では、ボタン・キーで送るときに滑らせない（原本が matchMedia を見る）。
// - 端の 1 枚の見切れに GradualBlur（右端。飾りなので aria-hidden・pointer-events: none。原本のまま）。
// - 形と操作はサイトの土台 shadcn/ui に乗せる（設計書 4.8 節）。罫線の一覧の 1 枚は Card、前後のボタンは buttonVariants（outline。44×44px）。
// - 2026-12-19（Task 10C の修正 1。レビューの Important 1）: 1 枚の中身を props（データ）で受けて描くのをやめた（本文が島の props に JSON で入り、HTML に 2〜3 回出ていた）。
//   いつも静的な一覧の li（[data-swipe-item]）の中身を移して見せる（AdoptedSlide）。
// - 色は shadcn/ui の変数（--card・--border など。editorial.css が章の段階〈--tone-*〉に合わせる）。Carousel の原本の色の変数もそれに向ける。
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { cn } from "cn";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import Carousel from "../vendor/react-bits/Carousel/Carousel";
import GradualBlur from "../vendor/react-bits/GradualBlur/GradualBlur";
import { readyAttribute, useHydrated } from "../lib/use-hydrated";
import { waitForBandReady, type BandReadyResult } from "../lib/band-ready";
import { MOBILE_QUERY, useMedia } from "../lib/use-media";

export interface SwipeCarouselIslandProps {
  /** 枚数。count 枚の枠に、静的な一覧の li（[data-swipe-item]）の中身を移す（下の AdoptedSlide） */
  count: number;
  /** 移した中身を Card で包む（罫線の一覧など、中身が箱を持たないとき） */
  card?: boolean;
  label: string;
  className?: string;
}

// token: 原本の色（dark・light の固定値）を shadcn/ui の変数に置き換える（面と枠は Card が持つので、原本の面・縁は透明）
const TOKENS = {
  "--carousel-tile": "transparent",
  "--carousel-tile-edge": "transparent",
  "--carousel-tile-highlight": "transparent",
  "--carousel-tile-shadow": "none",
  "--carousel-ink": "var(--card-foreground)",
  "--carousel-muted": "var(--muted-foreground)",
  "--carousel-faint": "var(--border)",
  "--carousel-soft": "var(--muted-foreground)",
  "--carousel-badge": "transparent",
  "--carousel-hover": "none",
  "--carousel-press": "none",
} as CSSProperties;

/** 帯の中の island の水和を待つ上限（帯が画面に入ってから。過ぎたら静的な帯のまま。lib/band-ready.ts） */
const BAND_READY_TIMEOUT_MS = 5_000;

/**
 * 静的な一覧の index 番目の li の中身を、そのまま移して見せる 1 枚（2026-12-18 19:25。Task 10C の Step 4c）。
 * 料金・リンク・計測の印（data-cta-*）・sr-only の付いたカード（ServiceCard・IconCard）を、データから描き直さず、HTML にも 2 回出さないため。
 * 箱が消えるとき（Desktop の幅に替わった・ページを移る）は、中身を元の li へ戻す（React 19 の ref の後片付け）
 */
function AdoptedSlide({ index, card }: { index: number; card: boolean }) {
  const adopt = useCallback(
    (slot: HTMLDivElement | null) => {
      if (!slot) return undefined;
      const item = slot.closest("[data-swipe]")?.querySelectorAll<HTMLElement>("[data-swipe-track] [data-swipe-item]")[index];
      if (!item) return undefined;
      const nodes = [...item.childNodes];
      slot.append(...nodes);
      return () => {
        item.append(...nodes);
      };
    },
    [index],
  );
  // 罫線の一覧の行（番号・見出し・本文）は箱を持たないので、Card（shadcn/ui）で包む。2026-12-19 の修正 1 の前に、データから描いていた 1 枚と同じ形
  if (card)
    return (
      <Card className="ed-swipe-card ed-swipe-card--adopted" data-carousel-fit="">
        <div ref={adopt} className="ed-swipe-adopted ed-swipe-card__inner" />
      </Card>
    );
  return <div ref={adopt} className="ed-swipe-adopted" data-carousel-fit="" />;
}

export default function SwipeCarouselIsland({ count, card = false, label, className }: SwipeCarouselIslandProps) {
  const hydrated = useHydrated();
  const mobile = useMedia(MOBILE_QUERY);
  const rootRef = useRef<HTMLDivElement>(null);
  // 静的な一覧の中の island（Tilt3dList など）が水和を終えてから中身を移す（2026-12-19。Task 10B の修正 1）。
  // 前は astro:hydrate を待っていたが、それは React の水和が済む前に来ることがあり、移した中身が水和していない古い写しになった
  // （スマホのサービスのカードが傾かない）。帯の中の包みの根（[data-rb]）がすべて data-rb-ready になるのを待つ（lib/band-ready.ts）。
  // 待つのはスマホのときだけ。上限（帯が画面に入ってから 5 秒）を過ぎたら static にして、静的な帯のまま見せる（空の Carousel を出さない）。
  // ページを去る（astro:before-swap）・島が外れるときは、待つのをやめる。動きを減らす設定・JS が無いときの振る舞いは変えない
  // （JS が無ければ島が動かず静的な帯。動きを減らす設定でも Carousel は載り、滑らせないだけ）。
  const [band, setBand] = useState<"waiting" | BandReadyResult>("waiting");
  useEffect(() => {
    if (!mobile || band !== "waiting") return undefined;
    const track = rootRef.current?.closest<HTMLElement>("[data-swipe]")?.querySelector<HTMLElement>("[data-swipe-track]");
    if (!track) {
      setBand("static");
      return undefined;
    }
    return waitForBandReady(track, { timeoutMs: BAND_READY_TIMEOUT_MS, onDone: setBand });
  }, [mobile, band]);
  const hostReady = band === "ready";
  const on = mobile && count > 0 && hostReady;

  useEffect(() => {
    const host = rootRef.current?.closest<HTMLElement>("[data-swipe]");
    if (!host || !on) return undefined;
    host.dataset.swipeEnhanced = "";
    return () => {
      delete host.dataset.swipeEnhanced;
    };
  }, [on]);

  // 水和の目印（client:visible は island の子を見張るので、描かないときも高さ 0 の箱を置く）
  if (!on) return <div ref={rootRef} data-rb="swipe" />;
  return (
    <div ref={rootRef} data-rb="swipe" {...readyAttribute(hydrated)} className={["ed-swipe__carousel", className].filter(Boolean).join(" ")}>
      <Carousel
        items={Array.from({ length: count }, (_, i) => <AdoptedSlide key={i} index={i} card={card} />)}
        effect="slide"
        // 2026-12-18（Task 10C の Step 5）: 1 枚を画面の幅の約 85% にする（設計書 4.6 節）。帯は親の幅いっぱい（baseWidth 100%）、両脇の見切れは 8px
        baseWidth="100%"
        peek={8}
        gap={12}
        radius={4}
        frame={false}
        indicator="counter"
        arrows
        autoplay={false}
        loop={false}
        draggable
        fitContent
        theme="light"
        ariaLabel={label}
        prevLabel="前へ"
        nextLabel="次へ"
        arrowClassName={cn(buttonVariants({ variant: "outline", size: "icon-lg" }), "ed-swipe__button size-11")}
        style={TOKENS}
      />
      {/* 端の 1 枚の見切れ（右端）。カードの帯の高さだけ（下の位置とボタンの列にはかけない） */}
      {/* 2026-12-18 19:25（Step 4c。見本 2 回目への判断）: ぼかしを弱めた（幅 1.75rem → 1rem・強さ 1.5 → 0.75・層 4 → 3）。端のカードの文が暗く沈まないように */}
      <GradualBlur position="right" target="parent" width="1rem" strength={0.75} layers={3} zIndex={20} style={{ bottom: "auto", height: "calc(100% - 4.25rem)" }} />
    </div>
  );
}
