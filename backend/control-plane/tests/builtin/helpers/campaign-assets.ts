// campaign-asset-upload のテストの共有部品（一時ディレクトリに置く plugin/・manifest・束ねの記録・main のスキーマの写し）。
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PluginSnapshot } from "../../../src/builtin/campaign-asset-upload.js";

export const PRP = "PRP-2026-0007";
export const ARTICLE = "o2rltuxq34ygc45osjusb40y";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..");
const SCHEMA_DIR = join(REPO, "ops", "schemas", "agent-plugins-1.0.0");
/** リポジトリの Agent Plugins 1.0.0 のスキーマ（main の写しと同じもの） */
export const PLUGIN_SCHEMA = JSON.parse(readFileSync(join(SCHEMA_DIR, "plugin.schema.json"), "utf8")) as object;
export const MCP_SCHEMA = JSON.parse(readFileSync(join(SCHEMA_DIR, "mcp.schema.json"), "utf8")) as object;
export const SCHEMAS = { plugin: PLUGIN_SCHEMA, mcp: MCP_SCHEMA };

export const PLUGIN_SCHEMA_URL = "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";
export const MCP_SCHEMA_URL = "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json";
export const FIXED_ARGS = [
  "--disallow-code-generation-from-strings",
  "--permission",
  "--allow-fs-read=${PLUGIN_ROOT}/dist/server.mjs",
  "${PLUGIN_ROOT}/dist/server.mjs",
];

export const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
export const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
export const MP4 = Uint8Array.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]);

export const DIST = 'import { McpServer } from "x";\nconsole.error("起動した");\nserver.connect(transport);\n';
export const SOURCE = 'import { McpServer } from "@modelcontextprotocol/server";\nconsole.error("起動した");\n';

export const mcpJson = (overrides: Record<string, unknown> = {}, server: Record<string, unknown> = {}) =>
  JSON.stringify({
    $schema: MCP_SCHEMA_URL,
    mcpServers: { "welfare-kit": { type: "stdio", command: "node", args: FIXED_ARGS, ...server } },
    ...overrides,
  });

export const pluginJson = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({ $schema: PLUGIN_SCHEMA_URL, name: "welfare-kit", version: "1.0.0", description: "福祉の事業所の年次の点検", license: "MIT", ...overrides });

export const SKILL_MD = "---\nname: annual-check\ndescription: 年次の点検の手順\n---\n\n# 年次の点検\n";

/** 検証を通る plugin/ の中身（MCP サーバ付き） */
export function validPluginFiles(): Record<string, string | Uint8Array> {
  return {
    "plugin.json": pluginJson(),
    "mcp.json": mcpJson(),
    LICENSE: "MIT License\n",
    "README.md": "# 使い方\n",
    "skills/annual-check/SKILL.md": SKILL_MD,
    "skills/annual-check/references/law.md": "# 根拠\n",
    "dist/server.mjs": DIST,
    "server/src/index.ts": SOURCE,
  };
}

/** Skill だけの plugin/（MCP サーバなし） */
export function skillOnlyPluginFiles(): Record<string, string | Uint8Array> {
  return {
    "plugin.json": pluginJson(),
    LICENSE: "MIT License\n",
    "skills/annual-check/SKILL.md": SKILL_MD,
  };
}

const bytesOf = (value: string | Uint8Array): Uint8Array => (typeof value === "string" ? new TextEncoder().encode(value) : value);

/** メモリの上のスナップショット（readPluginSnapshot を通さない関数のテスト用） */
export function snapshotOf(files: Record<string, string | Uint8Array>, problems: string[] = []): PluginSnapshot {
  return { files: new Map(Object.entries(files).map(([rel, value]) => [rel, bytesOf(value)])), problems };
}

export const sha256 = (value: string | Uint8Array): string => createHash("sha256").update(bytesOf(value)).digest("hex");

/** root の下にファイルを置く（途中のディレクトリも作る） */
export function writeFiles(root: string, files: Record<string, string | Uint8Array>): void {
  for (const [rel, value] of Object.entries(files)) {
    const path = join(root, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytesOf(value));
  }
}

/** 束ねの記録（<dataDir>/plugin-bundles/<PRP>.json）を書く */
export function writeBundleRecord(
  dataDir: string,
  files: Record<string, string | Uint8Array>,
  overrides: Record<string, unknown> = {},
  proposalId = PRP,
): void {
  const sources = Object.fromEntries(
    Object.entries(files)
      .filter(([rel]) => rel.startsWith("server/src/"))
      .map(([rel, value]) => [rel, sha256(value)]),
  );
  const record = {
    proposal_id: proposalId,
    sha256: sha256(files["dist/server.mjs"] ?? ""),
    bytes: bytesOf(files["dist/server.mjs"] ?? "").length,
    bundled_at: "2026-12-25T12:00:00.000Z",
    sources,
    ...overrides,
  };
  writeFiles(join(dataDir, "plugin-bundles"), { [`${proposalId}.json`]: JSON.stringify(record) });
}

/** main のチェックアウトの写しにスキーマを置く（which で片方だけにできる） */
export function writeMainSchemas(mainCheckout: string, which: { plugin?: boolean; mcp?: boolean } = {}): void {
  const dir = join(mainCheckout, "ops", "schemas", "agent-plugins-1.0.0");
  if (which.plugin ?? true) writeFiles(dir, { "plugin.schema.json": JSON.stringify(PLUGIN_SCHEMA) });
  if (which.mcp ?? true) writeFiles(dir, { "mcp.schema.json": JSON.stringify(MCP_SCHEMA) });
}

/** manifest.yaml の本文 */
export function manifestYaml(options: {
  proposalId?: string;
  files?: { name: string; format: "zip" | "pdf"; source: string }[];
  cover?: boolean;
  video?: boolean;
  carryOver?: readonly string[];
}): string {
  const lines = [`proposal_id: ${options.proposalId ?? PRP}`, `article_document_id: ${ARTICLE}`];
  const files = options.files ?? [];
  if (files.length === 0) lines.push("files: []");
  else {
    lines.push("files:");
    for (const file of files) {
      lines.push(`  - name: ${file.name}`, "    description: 配布物", `    format: ${file.format}`, `    source: ${file.source}`);
    }
  }
  if (options.carryOver) lines.push(`carry_over: [${options.carryOver.join(", ")}]`);
  if (options.cover) lines.push("cover:", "  source: cover.png", "  alt: 年次の点検の表紙");
  if (options.video) {
    lines.push(
      "video:",
      "  source: video.mp4",
      "  poster: poster.jpg",
      "  transcript: transcript.md",
      "  title: 年次の点検の動画",
      "  description: 3 分で分かる",
      "  duration_seconds: 90",
    );
  }
  return `${lines.join("\n")}\n`;
}

export const ZIP_FILE = { name: "welfare-annual-compliance", format: "zip" as const, source: "plugin/" };
export const PDF_FILE = { name: "welfare-summary", format: "pdf" as const, source: "summary.md" };
