// shadcn/ui の Table の class（table.tsx の原本のまま）。React の table.tsx と、Astro で使う astro/Table.astro の両方がここから読む
// （2026-12-18 の Task 10C の Step 5。設計書 4.8 節）。React の Table を Astro から静的に描くと、中身が <astro-static-slot> に包まれ、
// <table> の中に置けない要素になる（ブラウザが表の外へ出す）ため、Astro の部品は astro/Table.astro を使う。
export const TABLE_CLASSES = {
  container: "relative w-full overflow-x-auto",
  table: "w-full caption-bottom text-sm",
  header: "[&_tr]:border-b",
  body: "[&_tr:last-child]:border-0",
  footer: "border-t bg-muted/50 font-medium [&>tr]:last:border-b-0",
  row: "border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
  head: "h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0",
  cell: "p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0",
  caption: "mt-4 text-sm text-muted-foreground",
} as const;

export type TablePart = Exclude<keyof typeof TABLE_CLASSES, "container">;
