# キャンペーンの Plugin の MCP サーバの雛形（plugin-server）

キャンペーンの配布物（`campaign-assets/<PRP>/plugin/`）に同梱する MCP サーバを、1 ファイル（`plugin/dist/server.mjs`）に束ねるための雛形（2026-12-25）。
エージェント（`distributable-builder`）は `plugin/server/src/` の TypeScript だけを書き、依存の宣言・版・ロックファイルは**この雛形が持つ**（エージェントに依存を選ばせない。供給網の入口を人が管理する 1 か所にまとめるため）。

## 置いてあるもの

| ファイル | 中身 |
|---|---|
| `package.json` | `private: true`。依存は MCP TypeScript SDK v2（`@modelcontextprotocol/server`）と `zod` だけ。束ねと型の検査に `esbuild`・`typescript`・`@types/node`。版は `^` なしで固定。`preinstall`・`postinstall`・`prepare` などのインストールのフックは置かない |
| `pnpm-lock.yaml` | 上の版で作ったロックファイル。束ねるときは `--frozen-lockfile` で入れるので、これと違う版は入らない |
| `pnpm-workspace.yaml` | リポジトリの MCP サーバと同じ供給網の対策（`minimumReleaseAge` 7 日・`trustPolicy: no-downgrade`・`blockExoticSubdeps`）。`allowBuilds` で esbuild のビルドのスクリプトを動かさない |
| `tsconfig.json` | `src/**/*.ts` の型の検査だけ（`noEmit`）。束ねのスクリプトはこれがあれば `tsc --noEmit` を先に通す。`typescript` は**必須**（2026-12-25。束ねのスクリプトが原稿の構文木の検査に使う〈7 系は `typescript/sync`・`typescript/ast` の API〉。無ければ束ねない） |
| `esbuild.json` | 束ねのスクリプトが読むのは `target`（`node22` など）と `minify`（真偽）だけ。ほかの項目を書くと束ねが止まる |

`node_modules` は置かない（束ねのたびに一時ディレクトリに入れて、終われば消す）。

## 束ね方

人が端末で実行する（監視アプリは npm も esbuild も実行しない）。

```bash
node <CONTROL_MAIN_CHECKOUT>/ops/scripts/bundle-campaign-plugin.mjs --worktree <CONTROL_WORKTREE> --data-dir <監視アプリのデータディレクトリ> <PRP-YYYY-NNNN>
# 例: node /home/kamegin/ComeGin/main-checkout/ops/scripts/bundle-campaign-plugin.mjs --worktree /home/kamegin/ComeGin/agent-worktree --data-dir /home/kamegin/.local/share/comegin-control PRP-2026-0007
```

3 つの値の中身と確かめ方は `onprem/README.md` の「Plugin の MCP サーバの束ね」の表にある（main のチェックアウト・エージェントの作業場・監視アプリのデータディレクトリ。データディレクトリは監視アプリと同じ所にする）。

スクリプトは、原稿（`plugin/server/src/`）の検査（`.ts` だけ・import は相対パスとこの雛形の `dependencies` と許可した `node:` の組み込みだけ・通信の痕跡が無いこと）→ 一時ディレクトリにこの雛形と原稿を写す → `pnpm install --frozen-lockfile --ignore-scripts` → 原稿の構文木の検査（この雛形の `typescript`）→ `tsc --noEmit` → esbuild → metafile の境界の検査と束ねた結果の通信の痕跡の検査、の順に進み、通ったときだけ作業場の `plugin/dist/server.mjs` を書き、その sha256 を作業場の外の `<データディレクトリ>/plugin-bundles/<PRP>.json`（700・600）に記録する。データディレクトリは `--data-dir`、無ければ `CONTROL_DATA_DIR`、無ければ `~/.local/share/comegin-control`（監視アプリと同じ所にする。`campaign-asset-upload` の summary に出るコマンドには監視アプリの値が入っている）。`campaign-asset-upload` は記録と一致しない dist を zip にしない（2026-12-25）。
束ねた後は、監視アプリの `/jobs` で `campaign-asset-upload` を今すぐ実行する（しなければ 06:00 に自動で動く）。

## 依存の更新（人が行う）

依存の版はエージェントもスクリプトも変えない。上げるときは人が次の順で行う。

1. 新しい版が公開から 7 日以上たっていることを確かめる（`minimumReleaseAge`。満たさないと入らない）。
2. scratchpad などの一時ディレクトリにこのフォルダの `package.json`・`pnpm-workspace.yaml`・`tsconfig.json` と、束ねる原稿の `src/` を写し、`package.json` の版を書き換えて `pnpm install --ignore-scripts` でロックファイルを作り直す。
3. `pnpm exec tsc --noEmit -p tsconfig.json` を通し、束ねて **`node --disallow-code-generation-from-strings dist/server.mjs`**（配る `mcp.json` と同じフラグ）で stdio で起動し、`tools/list` と各ツールを 1 回ずつ呼んで確かめる。新しい版の依存が実行時に `eval`・`new Function` を要るようになっていたら、このフラグで壊れるので上げない（2026-12-25 の MCP SDK 2.6.0・zod 4.6.7 は、elicitation を使わなければフラグ付きで動く。zod はフラグを検知して JIT を使わない）。
4. `package.json` と `pnpm-lock.yaml` をこのフォルダに写し、PR を通す（束ねのスクリプトは**承認済みの main のチェックアウト**の雛形を読む）。

`@types/node` は 24 系にしている（22 系の最新〈22.20.8〉は依存の `undici-types@6.21.0` が `trustPolicy: no-downgrade` に止められるため。2026-12-25）。

## 版（2026-12-25）

| パッケージ | 版 |
|---|---|
| `@modelcontextprotocol/server` | 2.6.0 |
| `zod` | 4.6.7 |
| `esbuild` | 0.28.2 |
| `typescript` | 7.1.2 |
| `@types/node` | 24.19.5 |
