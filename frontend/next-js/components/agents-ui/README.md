# agents-ui（LiveKit Agents UI の取り込み）

音声 BI（`/`・`/voice`）のエージェントの姿に使う **AgentAudioVisualizerAura** を、LiveKit の Agents UI
（[livekit/components-js の packages/shadcn](https://github.com/livekit/components-js/tree/main/packages/shadcn)。Apache-2.0）から
2026-12-10 に取り込んだもの。Agents UI は npm のパッケージではなく shadcn のレジストリ（ソースを写して使う形）なので、ここに置く。

## shadcn の CLI を使わない理由

`pnpm dlx shadcn@latest add @agents-ui/agent-audio-visualizer-aura` は Tailwind と shadcn の初期化（`globals.css`・`lib/utils.ts`・`components.json`）を前提にする。
監視アプリの見た目は Cloudscape で、Tailwind の preflight（リセットの CSS）を入れると Cloudscape のグローバルスタイルとぶつかる。
そこで、ソースを写して **Tailwind のクラスの部分だけ**を `style` に置き換えた。

## 上流との差分

| ファイル | 上流 | 差分 |
|---|---|---|
| `agent-audio-visualizer-aura.tsx` | `components/agents-ui/agent-audio-visualizer-aura.tsx` | `cva`・`cn` の大きさ（`aspect-square h-[…] gap-[…]`）を `SIZE_STYLE` の `style` に置き換えた。`className` の代わりに `style` を受ける。import を相対に。上流の `hexToRgb` の未使用の `catch (error)` を `catch` に（lint） |
| `react-shader-toy.tsx` | `components/agents-ui/react-shader-toy.tsx` | なし（MIT の表記も上流のまま） |
| `use-agent-audio-visualizer-aura.ts` | `hooks/agents-ui/use-agent-audio-visualizer-aura.ts` | import を相対に。`speed` を effect の中の `setSpeed` から、状態で決まる値（`speedForState`）を描画の中で導く形に（lint の `react-hooks/set-state-in-effect`。値は上流と同じ） |
| `use-agent-motion.ts` | `hooks/agents-ui/use-agent-motion.ts` | なし |

依存は `motion`（`motion/react` の `animate`・`useMotionValue`）。`pnpm-workspace.yaml` の `minimumReleaseAge`（7 日）で 15 系がまだ入らないため、2026-12-10 は 14.14.0 に固定した。

## 更新するとき

上流の 4 ファイルを取り直し、上の表の差分だけを当て直す。シェーダー（`shaderSource`）と、状態ごとの値（大きさ・振幅・周波数・明るさ・速さ）は上流のものから変えない。
