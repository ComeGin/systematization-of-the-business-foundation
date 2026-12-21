// shadcn/ui の Tooltip（base-nova）の class（tooltip.tsx の原本のまま。2026-12-20 の U4 で `pnpm dlx shadcn@latest add tooltip` から取り込んだ）。
// React の tooltip.tsx と、Astro で描く吹き出し（editorial の LoopOrbit のスマホの吹き出し）の両方がここから読む（card-classes.ts と同じ形）。
// surface は見た目（地・角・余白・文字）、behavior は Base UI の Popup が開くときの動きと重なり（Astro の静的な吹き出しは使わない）。
export const TOOLTIP_CLASSES = {
  content: {
    surface:
      "inline-flex w-fit max-w-xs items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs text-background",
    behavior:
      "z-50 origin-(--transform-origin) has-data-[slot=kbd]:pr-1.5 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 **:data-[slot=kbd]:relative **:data-[slot=kbd]:isolate **:data-[slot=kbd]:z-50 **:data-[slot=kbd]:rounded-sm data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
  },
  arrow: {
    surface: "size-2.5 rotate-45 rounded-[2px] bg-foreground fill-foreground",
    behavior:
      "z-50 translate-y-[calc(-50%-2px)] data-[side=bottom]:top-1 data-[side=inline-end]:top-1/2! data-[side=inline-end]:-left-1 data-[side=inline-end]:-translate-y-1/2 data-[side=inline-start]:top-1/2! data-[side=inline-start]:-right-1 data-[side=inline-start]:-translate-y-1/2 data-[side=left]:top-1/2! data-[side=left]:-right-1 data-[side=left]:-translate-y-1/2 data-[side=right]:top-1/2! data-[side=right]:-left-1 data-[side=right]:-translate-y-1/2 data-[side=top]:-bottom-2.5",
  },
} as const;
