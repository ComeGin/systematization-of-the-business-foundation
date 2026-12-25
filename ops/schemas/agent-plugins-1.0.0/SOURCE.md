# Agent Plugins 1.0.0 のスキーマ（plugin.json・mcp.json）

| ファイル | 取得元 | 取得日 |
|---|---|---|
| `plugin.schema.json` | https://agent-plugins.org/schemas/1.0.0/plugin.schema.json | 2026-11-09 |
| `mcp.schema.json` | https://agent-plugins.org/schemas/1.0.0/mcp.schema.json | 2026-12-25 |

- どちらも取得したものをそのまま置いた写し（JSON Schema 2020-12。書き換えていない）
- 仕様: https://agent-plugins.org/specification （Agentic AI Foundation〈Linux Foundation〉）
- ライセンス: スキーマのファイルには記載が無い（2026-12-25 に `mcp.schema.json` を取得したときも同じ）。仕様の側の条件は取得元で確かめること
- 2026-12-25 の時点で、仕様のページは 1.1.0（`schemas/1.1.0/…`。`displayName`・`privacyPolicyUrl`・`termsOfServiceUrl`、MCP のサーバごとの `extensions` が増えた）を示している。この基盤は 1.0.0 のまま（配布する Plugin の `$schema` も 1.0.0）。上げるときは 2 つを一緒に取り直し、このフォルダを `agent-plugins-1.1.0/` として作り直す

## 使い道

- `plugin.schema.json`: builtin `campaign-asset-upload`（`backend/control-plane/src/builtin/campaign-asset-upload.ts`）が、配布する Plugin の `plugin.json` を検証するのに使う。
- `mcp.schema.json`: 配布する Plugin の `mcp.json`（`${PLUGIN_ROOT}/dist/server.mjs` を stdio で起動する形）を検証するのに使う（2026-12-25。最初の利用は PRP-2026-0007 の Plugin の手作業の検証）。

読み先は**承認済みの `main` のチェックアウト**（ADR-18）で、作業ツリーのものは使わない。スキーマを更新するときは、取得元を取り直し、取得日を書き換えて PR を通す。
