// shadcn/ui の Card の class（card.tsx の原本のまま）。React の card.tsx と、Astro で使う astro/Card.astro の両方がここから読む
// （2026-12-18 の Task 10C の Step 5。設計書 4.8 節）。静的なカードを React で描くと中身が <astro-static-slot> に包まれるので、
// Astro の部品（marketing-ui のカード）は astro/Card.astro を使う。class を写し間違えないよう、正本をこの 1 つにした。
export const CARD_CLASSES = {
  card: "group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-border [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl",
  header:
    "group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)",
  title: "font-heading text-base leading-snug font-medium group-data-[size=sm]/card:text-sm",
  description: "text-sm text-muted-foreground",
  action: "col-start-2 row-span-2 row-start-1 self-start justify-self-end",
  content: "px-(--card-spacing)",
  footer: "flex items-center rounded-b-xl border-t bg-muted/50 p-(--card-spacing)",
} as const;

export type CardPart = keyof typeof CARD_CLASSES;
