# 出典（skill-creator）

このフォルダの `SOURCE.md` 以外のファイルは、上流から**一部だけを、中身を変えずに**写したもの。上流を取り込み直すときは、上流の版を取り直して「上流との差分」の表の行だけを写し直す（外したものは外したまま）。上流のファイルの中身は書き換えない。

| 項目 | 値 |
|---|---|
| 上流 | Anthropic の skills のリポジトリ <https://github.com/anthropics/skills> の `skills/skill-creator` |
| 版 | コミット `33375500bcea98d610eb30ce10ac4e59b89c390d`（Claude Code の Plugin「document-skills」〈anthropic-plugin-directory〉が 2026-12-09 に取り込んだ版） |
| 写した日 | 2026-12-25 |
| ライセンス | Apache License 2.0（同じフォルダの `LICENSE.txt`。上流のまま同梱する） |
| 上流との差分 | 下の「上流との差分」の表（写したのは `SKILL.md`・`LICENSE.txt` だけ。中身は変えていない） |
| 写した理由 | `distributable-builder` が配布する Plugin の Skill（`skills/<name>/SKILL.md`）を、この手順の書き方で書くため（ADR-37）。監視アプリから起動したエージェントは `settingSources: []` でスキルを自動では読まないので、作業場の `.claude/skills/skill-creator/SKILL.md` を `Read` で読ませる（`.claude/agents/distributable-builder.md` の「Skill の使い方」） |

## 上流との差分

2026-12-25。`distributable-builder` は Bash もサブエージェントも持たず、評価（eval）も回さないので、使う書き方の部分（`SKILL.md`）とライセンスだけを写した。

| ファイル | 上流 | 差分 |
|---|---|---|
| `SKILL.md` | `skills/skill-creator/SKILL.md` | なし（SHA-256 `dcd4803e…2bcf`。本文が参照する `eval-viewer/`・`scripts/`・`agents/`・`assets/`・`references/` はこのフォルダに無い。下の「読み替え」のとおり使わない） |
| `LICENSE.txt` | `skills/skill-creator/LICENSE.txt` | なし（Apache License 2.0） |
| `eval-viewer/`（`generate_review.py`・`viewer.html`） | 同名 | **写さない。** 評価の結果を見る画面（Python で HTML を作り、ローカルのサーバで開く）で、`distributable-builder` は使わない。**2026-12-25 の自動のセキュリティレビューが 2 件の XSS を指摘した**: `generate_review.py` は埋め込む JSON を `</script>` で閉じられる形で `<script>` に入れる、`viewer.html` は属性の中で使う `escapeHtml` が引用符を符号化しない。上流のコードなので書き換えず、写さないことで避けた |
| `scripts/`（`run_eval.py`・`run_loop.py`・`aggregate_benchmark.py`・`generate_report.py`・`improve_description.py`・`package_skill.py`・`quick_validate.py`・`utils.py`・`__init__.py`） | 同名 | **写さない。** 評価・ベンチマーク・説明の自動改善・パッケージの Python で、Bash（`claude -p` の起動を含む）が前提。`distributable-builder` は Bash を持たず、zip にするのは builtin `campaign-asset-upload`、`SKILL.md` の frontmatter の検査も `campaign-asset-upload` が行う |
| `agents/`（`grader.md`・`comparator.md`・`analyzer.md`） | 同名 | **写さない。** 評価のサブエージェントの指示で、`distributable-builder` はサブエージェントを起動しない |
| `assets/eval_review.html` | 同名 | **写さない。** 評価の問いを人が見直す画面の雛形（`eval-viewer` と同じく評価のループ専用） |
| `references/schemas.md` | 同名 | **写さない。** `evals.json`・`grading.json`・`benchmark.json` の形で、評価のループ専用 |

## このリポジトリでの読み替え（上流のファイルは変えない）

`distributable-builder` が使うときは、上流の手順のうち次だけを読み替える。正本は `.claude/agents/distributable-builder.md`。

- 使うのは**書き方の部分だけ**（意図の整理、frontmatter の `name`・`description` の書き方、本文の組み立て、`references/` への分け方、説明が呼び出されやすくなる書き方）
- **評価のループ（テストのプロンプトを走らせる・`eval-viewer`・`scripts/` の Python・`agents/` のサブエージェント）は使わない（写していない。上の表）。** `distributable-builder` は Bash もサブエージェントも持たない。評価は人が Plugin を自分のクライアントに入れて確かめる
- 形は Agent Skills の仕様（<https://agentskills.io/specification>）と Agent Plugins 1.0 の `skills/<name>/SKILL.md` に合わせる。`name` は小文字の英数字とハイフン
- 本文は日本語（読み手は E-13 の `読者:` の行に従う）。個人情報を入力させない一文を必ず入れる（ADR-32 の決定 3）。誰の個人情報かは読み手で変える（福祉は利用者、ICP は従業員・顧客。`distributable-builder` の定義の「読者ごとの表」の「個人情報」の行に従う）
