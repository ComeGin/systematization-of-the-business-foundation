// AnimatedIndexList の island（React Bits の AnimatedList。2026-12-18 の Task 10C。設計書 4.7 節）。
// sections/react-bits/AnimatedIndexList.astro からだけ使う（editorial の IndexList の中身）。
// - 原本の「読む一覧」の形（semantics="list"。原本に足した変更）で使う。<ol>／<ul> と <li> のまま、行が順に現れる動きだけ。
//   選ぶ動き（listbox・矢印キー・hover での選択・中のスクロール）は使わない（一覧は読むもので、選ぶものではない）。
// - 罫線はサイトの土台 shadcn/ui の Separator（飾りなので aria-hidden。設計書 4.8 節）。上の罫と、最後の行の下の罫（下の罫は CSS が最後の行でだけ見せる）。
// - 最初の HTML（水和の前・JS が無いとき）は行を隠さない。水和したときにもう画面にある一覧と、動きを減らす設定では動かさない（最初から出ている）。
import { Separator } from "@/components/ui/separator";
import AnimatedList from "../vendor/react-bits/AnimatedList/AnimatedList";
import type { AnimatedIndexItem } from "../lib/types";

export interface AnimatedIndexListIslandProps {
  items: readonly AnimatedIndexItem[];
  ordered?: boolean;
  columns?: 1 | 2;
  level?: "h3" | "h4";
  /** 本文の箱に data-gallery-body を付ける（editorial の Gallery。モーダルがその箱を移して見せる） */
  galleryBody?: boolean;
  className?: string;
}

export default function AnimatedIndexListIsland({ items, ordered = true, columns = 1, level = "h3", galleryBody = false, className }: AnimatedIndexListIslandProps) {
  const Heading = level;
  return (
    <AnimatedList
      semantics="list"
      listAs={ordered ? "ol" : "ul"}
      listProps={{
        className: ["ed-index phrase", className].filter(Boolean).join(" "),
        "data-index-list": "",
        "data-columns": String(columns),
        role: ordered ? undefined : "list",
      }}
      items={items.map((item, i) => ({ id: i, title: item.title }))}
      itemClassName="ed-index__item"
      animation="slide"
      animateOnce
      stagger={0.08}
      renderItem={(_, i) => {
        const item = items[i];
        return (
          <>
            <Separator className="ed-index__rule" aria-hidden="true" />
            <span className="ed-index__no" data-index-no="" aria-hidden="true">
              {item.no}
            </span>
            {/* 実績のロゴ（飾り。社名は見出しにある） */}
            {item.image && <img className="ed-index__image" src={item.image.src} width={item.image.width} height={item.image.height} alt="" loading="lazy" decoding="async" />}
            <Heading className="ed-index__title">{item.href ? <a href={item.href}>{item.title}</a> : item.title}</Heading>
            {item.body.length > 0 && (
              <div className="ed-index__body" {...(galleryBody ? { "data-gallery-body": "" } : {})}>
                {item.body.map((text, j) => (
                  <p key={j}>{text}</p>
                ))}
              </div>
            )}
            <Separator className="ed-index__rule ed-index__rule--end" aria-hidden="true" />
          </>
        );
      }}
    />
  );
}
