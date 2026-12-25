// 本番の Strapi の MCP（strapi-prod）の tools/list を読み、create_keyword・update_keyword の入力に audience があるかを表示する（2026-12-25）。
// keyword（E-01）に audience を足したあとの、本番の Strapi の再ビルド・再起動が効いたかの確認に使う（onprem/README.md の「keyword に読者の項目 audience を足したとき」の 3）。
// 参照だけ（tools/list はツールの一覧を返すだけで、Strapi に何も書かない）。トークンは環境変数 STRAPI_PROD_TOKEN から読み、画面に出さない。
// 前からある項目 intent_code も探す。intent_code が見つからなければ、このスクリプトの探し方か MCP の応答の形が想定と違う（audience の有無を判断しない）。
//
// 使い方（オンプレのマシンで。括弧で囲むとトークンが今の端末に残らない）:
//   ( set -a; . ~/.config/comegin/mcp/strapi-prod.env; set +a; node onprem/strapi/check-keyword-audience.mjs )
// 引数で MCP の URL を変えられる（既定 http://127.0.0.1:1338/mcp）。終了コード: 0 = 反映済み、2 = 未反映、1 = 確かめられない。
const url = process.argv[2] ?? "http://127.0.0.1:1338/mcp";
const token = process.env.STRAPI_PROD_TOKEN;
if (!token) {
  console.error("STRAPI_PROD_TOKEN が環境に無い（上の使い方のとおり、strapi-prod の env ファイルを読み込んでから動かす）");
  process.exit(1);
}
const VERSION = "2025-06-18"; // ops/setup/index.mjs の MCP_PROTOCOL_VERSION と同じ
const EXPECTED = ["midsize_owner", "small_owner", "field_staff", "welfare_partner"];
let session = null;
let initialized = false;
const headers = () => ({
  Accept: "application/json, text/event-stream",
  "Content-Type": "application/json",
  Authorization: `Bearer ${token}`,
  ...(session ? { "mcp-session-id": session } : {}),
  ...(initialized ? { "mcp-protocol-version": VERSION } : {}),
});
// 応答は JSON か SSE。SSE は空行で区切られたイベントごとに data 行をつなぐ
const parse = (text, type) => {
  if (!text) return [];
  if (!type.includes("text/event-stream")) return [JSON.parse(text)];
  return text
    .split(/\r?\n\r?\n/)
    .map((ev) => ev.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n"))
    .filter(Boolean)
    .map((d) => JSON.parse(d));
};
const post = (body) => fetch(url, { method: "POST", headers: headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
const rpc = async (id, method, params) => {
  const res = await post({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) });
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}${res.status === 401 ? "（トークンが違うか、失効している）" : ""}`);
  session = res.headers.get("mcp-session-id") ?? session;
  const reply = parse(await res.text(), res.headers.get("content-type") ?? "").find((m) => m.id === id);
  if (!reply) throw new Error(`${method} の応答が無い`);
  if (reply.error) throw new Error(`${method}: ${reply.error.message}`);
  return reply.result;
};
// 入力の定義の中から key を探す（data の下に入れ子になっていても見つける）
const findKey = (node, key, path = "") => {
  if (!node || typeof node !== "object") return null;
  if (node.properties && typeof node.properties === "object" && key in node.properties) return { path: `${path}.properties.${key}`.slice(1), schema: node.properties[key] };
  for (const [k, v] of Object.entries(node)) {
    const hit = findKey(v, key, `${path}.${k}`);
    if (hit) return hit;
  }
  return null;
};
const enumOf = (schema) => schema?.enum ?? schema?.anyOf?.flatMap((s) => s.enum ?? []) ?? schema?.oneOf?.flatMap((s) => s.enum ?? []) ?? [];

let code = 0;
try {
  await rpc(1, "initialize", { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: "comegin-check-keyword-audience", version: "1" } });
  initialized = true;
  await post({ jsonrpc: "2.0", method: "notifications/initialized" });
  const tools = [];
  let cursor;
  let id = 2;
  do {
    const r = await rpc(id++, "tools/list", cursor ? { cursor } : undefined);
    tools.push(...(r?.tools ?? []));
    cursor = r?.nextCursor;
  } while (cursor);
  for (const name of ["create_keyword", "update_keyword"]) {
    const tool = tools.find((t) => t.name === name);
    if (!tool) {
      console.log(`✗ ${name}: ツールが無い（トークンの権限に keyword の作成・更新が無い）`);
      code = Math.max(code, 2);
      continue;
    }
    const control = findKey(tool.inputSchema, "intent_code");
    if (!control) {
      console.log(`? ${name}: 前からある intent_code も見つからない。入力の定義の形が想定と違うので、audience の有無を判断できない`);
      code = 1;
      continue;
    }
    const hit = findKey(tool.inputSchema, "audience");
    if (!hit) {
      console.log(`✗ ${name}: intent_code はあるが audience が無い（本番の Strapi が古い版のまま。再ビルド・再起動の後もこうなら、トークンの権限が項目単位で絞られている）`);
      code = Math.max(code, 2);
      continue;
    }
    const values = enumOf(hit.schema);
    const missing = EXPECTED.filter((v) => !values.includes(v));
    if (values.length && missing.length) {
      console.log(`✗ ${name}: audience はあるが値が足りない（無い値: ${missing.join("・")}。今の値: ${values.join("・")}）`);
      code = Math.max(code, 2);
      continue;
    }
    console.log(`✓ ${name}: audience あり（${hit.path}）値: ${values.length ? values.join("・") : "（列挙の定義なし）"}`);
  }
} catch (e) {
  console.error(`確かめられない: ${e.message}`);
  code = 1;
} finally {
  if (session) await fetch(url, { method: "DELETE", headers: headers() }).catch(() => {});
}
process.exit(code);
