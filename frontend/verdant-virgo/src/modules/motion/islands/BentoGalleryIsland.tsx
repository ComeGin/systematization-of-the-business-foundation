// BentoGallery の island（React Bits の MagicBento ＋ shadcn/ui の Dialog。2026-12-18 の Task 10C。設計書 4.6・4.7・4.8 節）。
// sections/react-bits/BentoGallery.astro からだけ使う。editorial の Gallery の静的な中身（[data-gallery-static]）の上に、スマホでだけ載せる。
//
// 2026-12-18 19:25 のユーザーの指示（「ギャラリーの場合はタイトルのパネルを並べて、タップされたらモーダル表示で」）で作り直した（Step 4c）:
// - 見出しだけのパネルを 2 列に並べる（MagicBento。縁の光・押したときの波は原本。focus-visible でも光る〈原本に足した変更〉）。
// - パネルは button（aria-haspopup="dialog"。base-ui の Dialog.Trigger）。押すと shadcn/ui の Dialog で本文を出す。名前はパネルの見出し（DialogTitle）、
//   開くと中へフォーカス（base-ui）、Esc と閉じるボタンで閉じ、閉じると押したパネルへフォーカスが戻る（base-ui の Trigger）。
// - 本文は HTML に 1 回だけ: モーダルの中身は、静的な中身の [data-gallery-body] の要素を、開いている間だけ移して見せる（閉じたら元の場所へ戻す）。
//   複製しないので、検索エンジンにも読み上げにも本文は 1 回。
// - href のあるパネルはリンク（モーダルを使わない。アトリエの案内）。
// - サーバーと水和の最初の描画では高さ 0 の箱だけ描く（最初の HTML は静的な中身だけ。見出しを 2 回出さない）。スマホと分かってから描き、
//   外側の [data-gallery] に data-gallery-enhanced を付ける（CSS が静的な中身を隠す）。Desktop・JS が無いときは静的な中身のまま（本文はパネルの下にそのまま）。
// - 動きを減らす設定では、光・波を出さない（disableAnimations）。最初に順に現れる動き（intro）・星（canvas）・傾き・磁石は使わない。
// - 色は shadcn/ui の変数（--card・--border など。editorial.css が章の段階に合わせる）。
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { XIcon } from "lucide-react";
import { useReducedMotion } from "@/modules/a11y/client";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import MagicBento from "../vendor/react-bits/MagicBento/MagicBento";
import { readyAttribute, useHydrated } from "../lib/use-hydrated";
import { MOBILE_QUERY, useMedia } from "../lib/use-media";
import type { BentoGalleryItem } from "../lib/types";

export interface BentoGalleryIslandProps {
  items: readonly BentoGalleryItem[];
  label: string;
  level?: "h3" | "h4";
  closeLabel: string;
  className?: string;
}

/** 静的な中身の本文の印（サーバーが付ける。値は空のまま。2026-12-19 の修正 1〈レビューの Minor 8〉で、水和のときに番号を書き込むのをやめた） */
const BODY_ATTR = "data-gallery-body";

// token: 原本の面・文字・罫線の色を shadcn/ui の変数に
const TOKENS = {
  "--mb-surface": "var(--card)",
  "--mb-ink": "var(--card-foreground)",
  "--mb-muted": "var(--muted-foreground)",
  "--mb-shadow": "inset 0 0 0 1px var(--border)",
  "--mb-focus": "var(--ring)",
  gridAutoRows: "minmax(5.5rem, auto)",
} as CSSProperties;

/** 1 枚のパネル。モーダルを開いている間だけ、番号 index の本文をモーダルの中へ移す */
function GalleryPanel({
  item,
  getBody,
  level,
  closeLabel,
}: {
  item: BentoGalleryItem;
  /** この項目の本文（静的な中身の [data-gallery-body]）を返す。水和したときに順に集めて覚えておいたもの */
  getBody: () => HTMLElement | undefined;
  level: "h3" | "h4";
  closeLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const Heading = level;
  // React 19 の ref の後片付け: モーダルの中身の箱ができたら本文を移し、箱が消えるとき元の場所（目印のコメント）へ戻す
  const adopt = useCallback((slot: HTMLDivElement | null) => {
    if (!slot) return undefined;
    const body = getBody();
    if (!body) return undefined;
    const mark = document.createComment("gallery-body");
    body.before(mark);
    slot.append(body);
    return () => {
      mark.replaceWith(body);
    };
  }, [getBody]);
  if (item.href) {
    return (
      <Card className="ed-bento-card">
        <CardHeader>
          <CardTitle className="ed-bento-card__title">
            <Heading>
              <a href={item.href} className="ed-bento-panel">
                {item.title}
              </a>
            </Heading>
          </CardTitle>
        </CardHeader>
      </Card>
    );
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Card className="ed-bento-card">
        <CardHeader>
          <CardTitle className="ed-bento-card__title">
            <Heading>
              <DialogTrigger className="ed-bento-panel" aria-haspopup="dialog">
                {item.title}
              </DialogTrigger>
            </Heading>
          </CardTitle>
        </CardHeader>
      </Card>
      <DialogContent showCloseButton={false} className="ed-gallery-dialog">
        <DialogHeader>
          <DialogTitle className="ed-gallery-dialog__title">
            {item.title}
          </DialogTitle>
        </DialogHeader>
        <div ref={adopt} className="ed-gallery-dialog__body" />
        {/* a11y: 原本の閉じるボタン（sr-only の文字が英語の Close）の代わりに、日本語の名前と 44×44px の大きさ */}
        <DialogClose
          render={
            <Button
              variant="ghost"
              size="icon-lg"
              className="ed-gallery-dialog__close"
            />
          }
        >
          <XIcon aria-hidden="true" />
          <span className="sr-only">{closeLabel}</span>
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}

export default function BentoGalleryIsland({
  items,
  label,
  level = "h3",
  closeLabel,
  className,
}: BentoGalleryIslandProps) {
  const reduced = useReducedMotion();
  const hydrated = useHydrated();
  const mobile = useMedia(MOBILE_QUERY);
  const rootRef = useRef<HTMLDivElement>(null);
  // 静的な中身の本文（items のうち href の無いものと同じ順）。水和したときに集めて覚える（属性は書き換えない。移した後も同じ要素を引ける）
  const bodiesRef = useRef<HTMLElement[]>([]);
  const on = mobile && items.length > 0;

  useEffect(() => {
    const host = rootRef.current?.closest<HTMLElement>("[data-gallery]");
    if (!host || !on) return undefined;
    // 本文を順に集めて覚える（モーダルのないリンクのパネルは数えない。静的な中身の本文の順 ＝ items のうち href の無いものの順）
    bodiesRef.current = [
      ...host.querySelectorAll<HTMLElement>(
        `[data-gallery-static] [${BODY_ATTR}]`,
      ),
    ];
    host.dataset.galleryEnhanced = "";
    return () => {
      delete host.dataset.galleryEnhanced;
    };
  }, [on, items]);

  // 項目ごとの本文の引き方（href の無い項目の何番目か。リンクのパネルは本文を持たない）
  const bodyGetters = useMemo(() => {
    let n = 0;
    return items.map((item) => {
      if (item.href) return () => undefined;
      const order = n++;
      return () => bodiesRef.current[order];
    });
  }, [items]);

  // 水和の目印（client:visible は island の子を見張るので、描かないときも高さ 0 の箱を置く）
  if (!on) return <div ref={rootRef} data-rb="bento" />;
  return (
    <div
      ref={rootRef}
      data-rb="bento"
      {...readyAttribute(hydrated)}
      className={["ed-gallery__panels", className].filter(Boolean).join(" ")}
    >
      <MagicBento
        asList
        ariaLabel={label}
        columns={2}
        gap={12}
        radius={4}
        theme="light"
        textAutoHide={false}
        enableStars={false}
        enableTilt={false}
        enableMagnetism={false}
        intro={false}
        disableAnimations={reduced}
        style={TOKENS}
        items={items.map((item, i) => ({
          id: i,
          content: (
            <GalleryPanel
              item={item}
              getBody={bodyGetters[i]}
              level={level}
              closeLabel={closeLabel}
            />
          ),
        }))}
      />
    </div>
  );
}
