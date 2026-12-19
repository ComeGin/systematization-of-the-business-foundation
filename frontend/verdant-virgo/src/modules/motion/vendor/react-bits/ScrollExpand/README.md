# ScrollExpand（React Bits）— 動きを CSS へ移した原本

- 出典: https://reactbits.dev/r/ScrollExpand-TS-TW.json（2026-12-19 にレジストリの JSON から `ScrollExpand.tsx` へ写した。依存の追加は無し）
- 割り当て: レイアウトの設計書（`docs/superpowers/specs/2026-12-18-editorial-layout-design.md`）4.7 節で、写真（media の `BleedPhoto`）の動きに割り当てた部品
- **この原本は水和しない（島を作らない。`motion/index.ts` にも出さない）。** 写真の設計書（`docs/superpowers/specs/2026-12-18-site-photos-design.md`）10.1 節と Task 10B の Step 8 が、
  写真の動きを「CSS の scroll-driven animation（`animation-timeline: view()`）・JS も WebGL も使わない」と決めているため。
  原本は requestAnimationFrame とスクロールのイベントで毎フレーム `clip-path` と `transform` を書き換える（Task 10C の後、トップの TBT は 409ms で、島と JS を増やせない）。

## CSS へ移した値（`src/modules/media/components/BleedPhoto.astro` の `<style>`。使うのはこの部品だけなので、部品の中に置いた）

| 原本                                                | 原本の値                                              | BleedPhoto の値                                                                                               | 理由                                                                                                                              |
| --------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 枠が端まで広がる（`clip-path: inset(...) round r`） | 幅 42% → 100%・高さ 58% → 100%・角丸 24px → 0         | 文の側（ぼかしの側）だけ 12% と、上下 6% を切った枠（角丸 24px）→ 切らない枠（角丸 0）                        | 写真はもう片側の画面の端まで出ている（設計書 7 節）。画面の端の側を切ると「はみ出し」が見えなくなるので、文の側と上下だけを広げる |
| 中の写真が縮む（`scale(mediaZoom → 1)`）            | 1.35 → 1                                              | 1.06 → 1（と横へ 3% → 0）                                                                                     | Task 10B の上限（横の視差は 3% 以内）。1.35 は写真の端が大きく切れて、空けた面（文の側）が消える                                  |
| 緩急                                                | `smoothstep(0, 1, p)`                                 | `cubic-bezier(0.42, 0, 0.58, 1)`（ease-in-out。smoothstep とほぼ同じ曲線）                                    | CSS の関数で近い曲線                                                                                                              |
| 進み具合                                            | スクロールの量 ÷（画面の高さ × `scrollDistance` 1.2） | `animation-timeline: view()`・`animation-range: entry 0% cover 50%`（画面に入り始めてから、真ん中に来るまで） | 章の頭は pin で止まるので、原本のような長い track は作らない                                                                      |
| 題・ヒント・幕（title・scrollHint・overlayScrim）   | あり                                                  | 使わない                                                                                                      | 写真の上に文字を置かない（設計書 7 節。4.5:1）                                                                                    |

- `@supports (animation-timeline: view())` の中だけで動かす（対応しないブラウザは最初から最後の形＝切らない枠・等倍）。
- `prefers-reduced-motion: reduce` では動かさない（最後の形のまま）。
- 原本の `ScrollExpand.tsx` は、上流の版を取り直すときの比較のために変えずに置く（冒頭の 4 行だけを足した）。

## CLI で取り直して比べた（2026-12-19。Task 10B の修正 1。レビューの Minor 10）

`ScrollExpand.tsx` は、最初はレジストリの JSON（`https://reactbits.dev/r/ScrollExpand-TS-TW.json`）から手で写した。
修正 1 で shadcn の CLI（4.22.0。`components.json` の `@react-bits` のレジストリ）から取り直して比べた。

```
$ pnpm exec shadcn view @react-bits/ScrollExpand-TS-TW > …/scrollexpand-view.json   → exit 0（files は ScrollExpand/ScrollExpand.tsx の 1 つ。dependencies は空）
$ diff <ここの ScrollExpand.tsx の 'use client' から後> <CLI の files[0].content>   → 差分 0 行
```

- `shadcn add` ではなく `shadcn view` を使った理由: `add` は `components.json` の別名に従って `src/components/` の下へ書き、
  ここ（`src/modules/motion/vendor/react-bits/`）には置かない。`view` は書き込まずに中身だけを出すので、写しと比べるのに使える。
- 上流を取り込み直すときも同じ手順（`view` → 冒頭の 4 行の出典の注記の後に貼る → この節の diff が 0 か、違いを表に足す）。
