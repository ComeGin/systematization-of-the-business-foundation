// リポジトリルートからの相対パスの断片。読み先・書き先のパスは必ずここから組み立てる。
// （2026-10-11 に MarketingDepartment/WebsiteOperations の下からリポジトリ直下へ移した）

export const PROPOSALS_DIR = "docs/proposals";
export const AUDITS_DIR = "docs/audits";
/**
 * 作業場から外した古い観測（E-12）の置き場。データディレクトリ（CONTROL_DATA_DIR）からの相対で、下は <source>/<audit_id>.md。
 * エージェントの Glob は更新の古い順に 100 件で打ち切られ、溜まると新しい観測が見えなくなる（2026-11-17）ため、builtin backup が
 * S3 に送った後で移す。データディレクトリはエージェントから読めない（hooks.ts）。監視アプリの画面だけが読む
 */
export const AUDIT_ARCHIVE_SUBDIR = "audits-archive";
/**
 * Plugin の MCP サーバの束ねの記録の置き場（2026-12-25。ADR-37 の決定 8）。データディレクトリ（CONTROL_DATA_DIR）からの相対で、下は <proposal_id>.json
 * （proposal_id・dist/server.mjs の sha256・束ねた時刻・雛形の版。ディレクトリ 700・ファイル 600）。人が端末で動かす
 * ops/scripts/bundle-campaign-plugin.mjs が書き、builtin campaign-asset-upload が zip の前に作業場の dist/server.mjs と照合する。
 * データディレクトリはエージェントから読み書きできない（runner/hooks.ts）ので、エージェントが束ねを経ずに dist を書いても配られない。
 * 束ねのスクリプトの BUNDLE_RECORDS_SUBDIR と同じ名前
 */
export const PLUGIN_BUNDLE_RECORDS_SUBDIR = "plugin-bundles";
export const OPS_DIR = "ops";
export const CLOUD_DIR = "cloud";
export const SCHEDULES_DIR = `${OPS_DIR}/schedules`;
/** アイキャッチ画像のプロンプトの雛形（承認済み main の写しから読む。作業ツリーのものは使わない） */
export const COVER_PROMPT_FILE = `${OPS_DIR}/prompts/article-cover.md`;
/** キャンペーンの配布物の原稿の置き場（作業ツリー。`campaign-assets/<proposal_id>/`）。builtin campaign-asset-upload が読む */
export const CAMPAIGN_ASSETS_DIR = "campaign-assets";
/** 配布物の一式の目録（`campaign-assets/<proposal_id>/manifest.yaml`）。起動の時点でこれがあれば、distributable-builder は「続きから」で記事と原稿を作らない（2026-12-25。2026-12-28 に担当を移した） */
export const CAMPAIGN_MANIFEST_FILE = "manifest.yaml";
/** Agent Plugins 1.0.0 の plugin.json のスキーマの写し（承認済み main の写しから読む。作業ツリーのものは使わない。ADR-18） */
export const AGENT_PLUGINS_SCHEMA_FILE = `${OPS_DIR}/schemas/agent-plugins-1.0.0/plugin.schema.json`;
/** Agent Plugins 1.0.0 の mcp.json のスキーマの写し（plugin.json のスキーマと同じく承認済み main の写しから読む。2026-12-25） */
export const AGENT_PLUGINS_MCP_SCHEMA_FILE = `${OPS_DIR}/schemas/agent-plugins-1.0.0/mcp.schema.json`;
/** 承認の確認項目（項目の種類ごと。承認済み main の写しから読む。作業ツリーのものは使わない。spec 5.4） */
export const APPROVAL_CHECKLISTS_FILE = `${OPS_DIR}/approval-checklists.yaml`;
/** 周ごとの差し戻しの要約の書き出し先（作業ツリー。docs/cycles/<周 ID>.md。次の周の proposal-writer と作用のジョブが読む） */
export const CYCLES_DOC_DIR = "docs/cycles";
export const MCP_REGISTRY_FILE = `${OPS_DIR}/mcp-registry.yaml`;
export const VERDANT_VIRGO_DIR = "frontend/verdant-virgo";
export const N8N_WORKFLOWS_DIR = "middleware/n8n/workflows";

export const AGENT_DEFINITIONS_DIR = ".claude/agents";

/** Playwright のブラウザの既定の置き場（実ホームからの相対）。builtin a11y が PLAYWRIGHT_BROWSERS_PATH で明示して渡す */
export const PLAYWRIGHT_BROWSERS_SUBDIR = ".cache/ms-playwright";
