# 出典（mcp-builder）

このフォルダの `SOURCE.md` 以外のファイルは、上流から**一部だけを、中身を変えずに**写したもの。上流を取り込み直すときは、上流の版を取り直して「上流との差分」の表の行だけを写し直す（外したものは外したまま）。上流のファイルの中身は書き換えない。

| 項目 | 値 |
|---|---|
| 上流 | Anthropic の skills のリポジトリ <https://github.com/anthropics/skills> の `skills/mcp-builder` |
| 版 | コミット `33375500bcea98d610eb30ce10ac4e59b89c390d`（Claude Code の Plugin「document-skills」〈anthropic-plugin-directory〉が 2026-12-09 に取り込んだ版） |
| 写した日 | 2026-12-25 |
| ライセンス | Apache License 2.0（同じフォルダの `LICENSE.txt`。上流のまま同梱する。`SKILL.md` の frontmatter の `license: Complete terms in LICENSE.txt` のとおり） |
| 上流との差分 | 下の「上流との差分」の表（写したのは `SKILL.md`・`LICENSE.txt`・`reference/` の 2 本だけ。中身は変えていない） |
| 写した理由 | `distributable-builder` が配布する Plugin の MCP サーバの原稿を、この手順で書くため（ADR-37）。監視アプリから起動したエージェントは `settingSources: []` でスキルを自動では読まないので、作業場の `.claude/skills/mcp-builder/SKILL.md` を `Read` で読ませる（`.claude/agents/distributable-builder.md` の「Skill の使い方」） |

## 上流との差分

2026-12-25。`distributable-builder` は Bash を持たず、評価も回さず、TypeScript だけで書くので、使う手順と参照だけを写した（skill-creator と同じ方針。リードの指示）。

| ファイル | 上流 | 差分 |
|---|---|---|
| `SKILL.md` | `skills/mcp-builder/SKILL.md` | なし（SHA-256 `0f4592dc…ab295`。本文が参照する `scripts/`・`reference/evaluation.md`・`reference/python_mcp_server.md` はこのフォルダに無い。下の「読み替え」のとおり使わない） |
| `LICENSE.txt` | `skills/mcp-builder/LICENSE.txt` | なし（Apache License 2.0） |
| `reference/mcp_best_practices.md` | 同名 | なし |
| `reference/node_mcp_server.md` | 同名 | なし |
| `reference/python_mcp_server.md` | 同名 | **写さない。** 言語は TypeScript だけ |
| `reference/evaluation.md` | 同名 | **写さない。** 評価の問いを作って `scripts/evaluation.py` で回す手順で、Bash と評価が前提 |
| `scripts/`（`evaluation.py`・`connections.py`・`example_evaluation.xml`・`requirements.txt`） | 同名 | **写さない。** 評価の Python（Anthropic の API と MCP サーバへの接続を行う）で、Bash と pip が前提。`distributable-builder` は Bash を持たない |

## このリポジトリでの読み替え（上流のファイルは変えない）

`distributable-builder` が使うときは、上流の手順のうち次だけを読み替える。正本は `.claude/agents/distributable-builder.md`。

- 言語は **TypeScript**（MCP TypeScript SDK v2）。`reference/python_mcp_server.md` は写していない
- トランスポートは **stdio だけ**。Streamable HTTP・リモートのサーバにしない
- **外部の API に接続しない。** 上流は「外部のサービスにつなぐ MCP サーバ」を前提に書かれているが、配布する Plugin のサーバは通信しない処理（チェックリストの生成・期限の計算など）だけにする。`fetch`・`http`・`net`・`child_process` を使わない（取り決めの 6 節）
- 構造はこのリポジトリの MCP サーバ（`backend/chatwoot-mcp`・`backend/mautic-mcp`。`.claude/CLAUDE.md` の「MCP サーバの共通設計」）に合わせる。ただし `config.ts` の秘密値・`ACCESS_LEVEL`・HTTP の認証は、通信しないサーバには要らない
- `SKILL.md` の評価の段（Phase 4。`scripts/`・`reference/evaluation.md`）は飛ばす（写していない。`distributable-builder` は Bash を持たない）。評価は人が Plugin を自分のクライアントに入れて確かめる
- エージェントは原稿（`plugin/server/src/*.ts`）だけを書く。`package.json`・lockfile・`dist/` は書かない。依存の版は `ops/templates/plugin-server/` に固定し、`dist/server.mjs` に束ねるのは人（端末で。2026-12-25。ユーザーの決定。ADR-37）。zip にするのは builtin `campaign-asset-upload`（`dist/server.mjs` が無いあいだは「束ね待ち」）
