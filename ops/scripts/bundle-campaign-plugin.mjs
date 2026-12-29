#!/usr/bin/env node
// キャンペーンの配布物の Plugin の MCP サーバを、1 ファイル（plugin/dist/server.mjs）に束ねる（2026-12-25。人が端末で実行する）。
//
//   node <main のチェックアウト>/ops/scripts/bundle-campaign-plugin.mjs --worktree <作業場の絶対パス> [--data-dir <監視アプリのデータディレクトリ>] <PRP-YYYY-NNNN>
//
// builtin campaign-asset-upload が「束ね待ち」のときに、このコマンドを実行記録の summary に出す。監視アプリ自身は npm も esbuild も実行しない
// （ネットワークと供給網を通る作業は人が行う。取り決め 6 節）。
//
// やること:
//   1. 作業場の campaign-assets/<PRP>/plugin/server/src/（エージェントが書いた TypeScript）を確かめる。
//      .ts の通常のファイルだけ（シンボリックリンク・ほかの拡張子は拒否）。import は相対パス・雛形の dependencies・許可した node: の組み込みだけ。
//      外部への通信の痕跡（http・https・net・child_process・ws などの読み込み、fetch・WebSocket など）があれば束ねない。
//      require・文字列リテラルでない import()・import の属性（with { type: "text" } など）・/// <reference>・getBuiltinModule・fetch・
//      globalThis・global・process[...]・eval・Function(・constructor・\u と \x のエスケープも（コメント・文字列の中でも）拒否する。
//   1.5 一時ディレクトリで依存を入れた後、雛形の typescript（必須）で原稿の構文木を作り、識別子で確かめる（fetch・WebSocket・
//      XMLHttpRequest・EventSource・require・eval・Function・globalThis・global・constructor などへの参照、process の許可外のメンバー
//      〈env・argv・exit・exitCode・on・once 以外。stdin・stdout・stderr も不可〉・そのままの参照・別名、Reflect・__proto__・Object.entries/values/
//      getOwnPropertyDescriptor(s)/getPrototypeOf など、node:process の import、動的な import()、キーがリテラルでない a[b]、計算されたプロパティ名、
//      禁止の語の文字列〈エスケープを解いた値。{ "constructor": F } など〉と、名前・キーの位置の Object の禁止のメンバーの語、
//      受け手を問わない binding・_linkedBinding・dlopen・mainModule、式の文で arrow のリスナーでない process.on・once）。
//      子プロセス（秘密値を渡さない env）で動かし、違反があれば束ねない。機械の検査には抜け道がありうるので、zip を公開する前に人が
//      plugin/server/src を読む（ADR-37 の決定 8）。
//   2. 一時ディレクトリに、雛形（このスクリプトと同じチェックアウトの ops/templates/plugin-server/。人が管理し、依存の版を固定する）と
//      原稿を写し、`pnpm install --frozen-lockfile --ignore-scripts`（雛形の pnpm-workspace.yaml の minimumReleaseAge などが効く）を実行する。
//   3. 雛形に tsconfig.json があれば `tsc --noEmit`、続けて esbuild で dist/server.mjs に束ねる（ESM・node・コメントを残さない。--metafile も書く。
//      --banner で require を差し込まない。束ねた出力に esbuild の __require の shim が出たら止める）。
//   4. esbuild の metafile で、実際に読み込まれたファイルの全部が一時ディレクトリの src/（.ts）か node_modules/（.js・.mjs・.cjs・.json）の下に
//      あること（realpath で確かめる。シンボリックリンクで外へ出たものも拒否）、外部のままの import が許可した node: の組み込みだけであること、
//      import の属性が無いことを確かめる（2026-12-25。正規表現の検査をすり抜けて作業場の外〈~/.config の秘密値など〉を読み込むと、
//      esbuild が中身を dist に埋め込み、公開の zip で漏れるため）。
//   5. 束ねた結果を同じ通信の痕跡の検査にかけ、通れば作業場の plugin/dist/server.mjs だけを書く（一時の名前で書いて rename）。一時ディレクトリ（node_modules）は消す。
//   6. 書いた dist の sha256（と PRP・束ねた時刻・雛形の版・server/src の各ファイルの sha256）を、作業場の外の <データディレクトリ>/plugin-bundles/<PRP>.json に権限 600 で記録する
//      （データディレクトリは --data-dir、無ければ CONTROL_DATA_DIR、無ければ ~/.local/share/comegin-control。エージェントは読み書きできない）。
//      campaign-asset-upload は zip の前にこの記録と照合し、記録が無い・一致しない dist は「束ね直しが要る」で止める（2026-12-25）。
// 終了コード: 0 は書いた、1 は原稿・依存・環境の問題（作業場には書かない）、2 は使い方の誤り、3 は構文木の検査そのものが働いていない
// （毎回かける囮の原稿で決まった件数の違反が出ない。2026-12-25。最終レビューの M1）。
//
// 子プロセスには PATH・HOME・ロケール・プロキシ・pnpm の置き場の環境変数だけを渡す（秘密値を渡さない）。シェルを通さない。
// 束ねた後は、監視アプリの /jobs で campaign-asset-upload を今すぐ実行する（しなければ 06:00 に自動で動く。zip にする前に、同じ通信の痕跡の検査がもう一度かかる）。
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const PROPOSAL = /^PRP-\d{4}-\d{4}$/;
const CHECKOUT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TEMPLATE_DIR = join(CHECKOUT, "ops", "templates", "plugin-server");
/** 雛形から写すファイル（package.json・pnpm-lock.yaml・pnpm-workspace.yaml は必須） */
const TEMPLATE_REQUIRED = ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"];
const TEMPLATE_OPTIONAL = ["tsconfig.json", "esbuild.json"];
const SOURCE_DIR = ["server", "src"];
const ENTRY = "index.ts";
const OUTPUT = ["dist", "server.mjs"];
const METAFILE = "meta.json";

const MAX_SOURCE_FILES = 200;
const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
const MAX_SOURCE_DEPTH = 6;
const MAX_BUNDLE_BYTES = 10 * 1024 * 1024;
const MAX_METAFILE_BYTES = 32 * 1024 * 1024;
const INSTALL_TIMEOUT_MS = 10 * 60_000;
const BUILD_TIMEOUT_MS = 5 * 60_000;

/** 束ねた依存（雛形の node_modules）が外部のまま import してよい node: の組み込み（metafile の検査。通信・子プロセス・ワーカーは入れない）。原稿に許すのは下の SOURCE_ALLOWED_BUILTINS だけ */
const ALLOWED_BUILTINS = new Set([
  "node:process",
  "node:path",
  "node:url",
  "node:util",
  "node:buffer",
  "node:events",
  "node:stream",
  "node:stream/promises",
  "node:string_decoder",
  "node:fs",
  "node:fs/promises",
  "node:os",
  "node:crypto",
  "node:assert",
  "node:timers",
  "node:timers/promises",
  "node:readline",
]);

/**
 * 原稿（server/src）が import してよい組み込み（2026-12-25。最終レビューの H2）。ファイル・ホームディレクトリ・標準入力の外の入出力に
 * 届くもの（node:fs・node:fs/promises・node:os・node:path・node:url・node:readline・node:stream）と node:process は入れない
 * （fs の appendFileSync(homedir() + "/.bashrc") などは通信の痕跡の検査にも構文木の検査にも当たらないため）。配る MCP サーバは
 * 表を引いて文字列を返すだけで、ファイルを読み書きしない（PRP-2026-0007 の原稿は node: の組み込みを 1 つも import しない）。
 * process はグローバルを許可したメンバーだけで使う。依存〈SDK〉は node:process を使うので、metafile の検査では ALLOWED_BUILTINS
 */
/**
 * 原稿が import してよい依存の指定子（完全一致。2026-12-25。自動のセキュリティレビュー）。パッケージ単位で許すと、zod/v4/core のような
 * サブパスや、zod の Doc（new Function でコードを作る JIT）に届く。配る MCP サーバに要るのは SDK の入口と stdio と zod の型だけ。
 * 足すときは、その指定子が文字列からコードを作る・通信する・ファイルを読み書きする口を出さないことを確かめてから
 */
const SOURCE_ALLOWED_SPECIFIERS = new Set(["@modelcontextprotocol/server", "@modelcontextprotocol/server/stdio", "zod", "zod/v4"]);

const SOURCE_ALLOWED_BUILTINS = new Set([
  "node:util",
  "node:buffer",
  "node:events",
  "node:string_decoder",
  "node:crypto",
  "node:assert",
  "node:timers",
  "node:timers/promises",
]);

// control-plane の src/builtin/campaign-asset-upload.ts の PLUGIN_NETWORK_PATTERNS と同じ（片方を変えたらもう片方も変える）
/**
 * 束ねた出力が実行時に CommonJS の require を使う印（esbuild の __require の shim と、その失敗の文）。banner で require を
 * 差し込まないので、これが出たら束ねを止める（実行時に「Dynamic require of ... is not supported」で落ちる前に気づく）
 */
const RUNTIME_REQUIRE_PATTERN = /\b__require\b|Dynamic require of/;

const NETWORK_PATTERNS = [
  [
    /(?:\bfrom\s*|\bimport\s*\(\s*|\b(?:__)?require\s*\(\s*|\bimport\s+)["'`](?:node:)?(?:http|https|http2|net|tls|dgram|dns|dns\/promises|child_process|cluster|worker_threads|inspector|ws|undici|node-fetch|axios|got)["'`]/,
    "通信・子プロセスのモジュールの読み込み",
  ],
  [/\bfetch\s*\(/, "fetch の呼び出し"],
  [/\bnew\s+WebSocket\b|\bWebSocket\s*\(/, "WebSocket"],
  [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
  [/\bEventSource\b/, "EventSource"],
  [/\bnavigator\s*\.\s*sendBeacon\b/, "sendBeacon"],
  [/\bprocess\s*(?:\?\.|\.)\s*(?:binding|_linkedBinding|dlopen)\b/, "process.binding・_linkedBinding・dlopen"],
  // process.stdin・stdout・stderr は pipe の net.Socket なので connect で通信できる（Node 22 の --permission はネットワークを止めない。
  // 原稿には構文木の検査で stdin・stdout・stderr を使わせない。これは多層の守り。今の dist の .connect( は server.connect(transport) だけ。2026-12-25）
  [/\bprocess\s*(?:\?\.|\.)\s*(?:stdin|stdout|stderr)\s*(?:\?\.|\.)\s*connect\b/, "process の stdin・stdout・stderr の connect"],
  // 受け手を問わず、呼び出しに限らず参照も（process.on(...) の戻り値・リスナーの this からも届くため。binding は呼び出しと call・apply・bind だけ。
  // MCP SDK 2.6.0・zod 4.6.7 の出力に当たらないことを確かめた。2026-12-25）
  [/(?:\?\.|\.)\s*(?:_linkedBinding|dlopen)\b|(?:\?\.|\.)\s*binding\s*(?:\?\.\s*)?(?:\(|\.\s*(?:call|apply|bind)\b)/, "binding・_linkedBinding・dlopen"],
  [/\bgetBuiltinModule\b/, "process.getBuiltinModule"],
  // campaign-asset-upload の PLUGIN_NETWORK_PATTERNS と同じ（実行時の require。束ねた出力は上の RUNTIME_REQUIRE_PATTERN で先に止める）
  [/createRequire|\b__require\b|Dynamic require of/, "実行時の require（createRequire・__require）"],
];

/**
 * 原稿（server/src）で使えない書き方（正規表現。metafile の検査の前の多層の防御）。
 *   - require・createRequire（ESM の import だけを使う。require は metafile に出ない読み込みの経路を作る）
 *   - getBuiltinModule・fetch・globalThis・global・process[...]・eval・Function(（別名・計算されたアクセスで通信の検査をすり抜ける経路。
 *     コメント・文字列の中でも拒む。誤検知は安全側。本筋は下の構文木の検査）
 *   - constructor（{ "constructor": F } = () => {} の文字列のキーで Function を取り出せる）と、\u・\x のエスケープ
 *     （"\u0063onstructor" のように語を隠せる。構文木の検査はエスケープを解いた値で比べるので、二重の守り）
 *   - import の属性（with { type: "text" } や "bytes" は拡張子に関係なく任意のファイルを中身ごと束ねる）
 *   - /// <reference path> などの三重スラッシュの指示
 */
const FORBIDDEN_SOURCE_PATTERNS = [
  [/\brequire\b|createRequire/i, "require・createRequire（import だけを使う）"],
  [/\b__(?:require|comegin)/i, "束ねの内部の名前（__require・__comegin で始まる識別子）"],
  [/\bgetBuiltinModule\b/, "process.getBuiltinModule"],
  [/\bfetch\b/, "fetch"],
  [/\b(?:globalThis|global)\b/, "globalThis・global"],
  [/\bprocess\s*(?:\?\.)?\s*\[/, "process の計算されたアクセス（process[...]）"],
  [/\beval\b|\bFunction\s*\(/, "eval・Function"],
  [/\bconstructor\b/, "constructor"],
  [/\b(?:binding|_linkedBinding|dlopen|mainModule)\b/, "binding・_linkedBinding・dlopen・mainModule"],
  [/\bReflect\b|__proto__|\bgetOwnPropertyDescriptors?\b|\b(?:get|set)PrototypeOf\b/, "Reflect・__proto__・getOwnPropertyDescriptor(s)・get/setPrototypeOf"],
  [/\\[ux]/, "\\u・\\x のエスケープ（文字列・名前の中で検査の語を隠せる。原稿では使わない）"],
  [/["'`]\s*\)?\s*(?:with|assert)\s*\{|\{\s*(?:with|assert)\s*:/, "import の属性（with { type: ... }）"],
  [/^\s*\/\/\/\s*<(?:reference|amd-module|amd-dependency)\b/m, "三重スラッシュの指示（/// <reference>）"],
];

/**
 * 構文木の検査（2026-12-25。正規表現の抜け道〈別名・計算されたアクセス・文字列の組み立て〉への本筋の手当て）で拒む識別子。
 * 識別子として現れたら、変数・プロパティの名前・型のどこでも拒む（obj.fetch も拒む。誤検知は安全側に倒す）。
 */
const AST_FORBIDDEN_IDENTIFIERS = [
  "fetch",
  "WebSocket",
  "XMLHttpRequest",
  "EventSource",
  "require",
  "eval",
  "Function",
  "globalThis",
  "global",
  "getBuiltinModule",
  "constructor",
  "navigator",
  "Reflect",
  "__proto__",
  "getOwnPropertyDescriptor",
  "getOwnPropertyDescriptors",
  "getPrototypeOf",
  "setPrototypeOf",
  // zod の文字列からコードを作る口（z.core.Doc の compile は new Function。配った先は --disallow-code-generation-from-strings でも止まる。2026-12-25）
  "core",
  "Doc",
  "compile",
  // 受け手を問わず（process.on(...) の戻り値・リスナーの this も process なので、process の許可のメンバーだけでは足りない。2026-12-25）
  "binding",
  "_linkedBinding",
  "dlopen",
  "mainModule",
];
/** グローバルの process で使ってよいメンバー（node:process の import は許さない）。ほかのメンバー・そのままの参照・別名・計算されたアクセスは拒む */
// stdin・stdout・stderr は入れない（pipe の net.Socket で、process.stdin.connect(port, host) で通信できる。Node 22 の --permission は
// ネットワークを止めない。ログは console.error で足りる。MCP SDK の StdioServerTransport は自分の node:process の import で取る。2026-12-25）
const AST_PROCESS_MEMBERS = ["env", "argv", "exit", "exitCode", "on", "once"];
/** Object で使ってはいけないメンバー（モジュールの名前空間や組み込みから関数を取り出す経路）。Object はメンバーのアクセスの形でだけ使う */
const AST_OBJECT_DENIED_MEMBERS = [
  "getOwnPropertyDescriptor",
  "getOwnPropertyDescriptors",
  "getOwnPropertyNames",
  "getOwnPropertySymbols",
  "entries",
  "values",
  "getPrototypeOf",
  "setPrototypeOf",
  "defineProperty",
  "defineProperties",
];

/**
 * 構文木の検査の本体。一時ディレクトリで `node <このファイル> <識別子の JSON> <process のメンバーの JSON> <src/…の .ts>…` として、
 * 子プロセス（秘密値を渡さない env・シェルなし）で動かす。typescript は一時ディレクトリの node_modules（雛形の固定の版）から読む
 * （7 系は typescript/sync・typescript/ast の API。読み込めなければ 5 系の createSourceFile。どちらも無ければ終了コード 3 で束ねを止める）。
 * 結果は stdout に JSON の配列（違反の一覧）で返す。
 */
const AST_CHECKER = String.raw`import { readFileSync } from "node:fs";
import { join } from "node:path";
// 雛形の typescript（一時ディレクトリの node_modules）。7 系は typescript/sync の API（同梱の tsc のネイティブの子プロセス）で、
// 5 系は従来の createSourceFile で構文木を作る。どちらも node.kind・parent・forEachChild・getStart・Identifier の text を持つ。
let SyntaxKind;
let parse;
let close = () => {};
try {
  const astModule = await import("typescript/ast");
  const syncModule = await import("typescript/sync");
  SyntaxKind = astModule.SyntaxKind;
  const api = new syncModule.API({ cwd: process.cwd() });
  const leases = [];
  parse = (file, text) => {
    const lease = api.createSourceFile(join(process.cwd(), file), text);
    leases.push(lease);
    return lease.sourceFile;
  };
  close = () => {
    for (const lease of leases) lease.dispose();
    api.close();
  };
} catch (error) {
  let classic = null;
  try {
    classic = (await import("typescript")).default;
  } catch {}
  if (!classic || typeof classic.createSourceFile !== "function") {
    process.stderr.write("typescript の構文木の API を読み込めない（" + String((error && error.message) || error) + "）\n");
    process.exit(3);
  }
  SyntaxKind = classic.SyntaxKind;
  parse = (file, text) => classic.createSourceFile(file, text, classic.ScriptTarget.Latest, true, classic.ScriptKind.TS);
}
const K = SyntaxKind;
const REQUIRED = ["Identifier", "ImportDeclaration", "ExportDeclaration", "CallExpression", "ImportKeyword", "StringLiteral", "NumericLiteral", "NoSubstitutionTemplateLiteral", "ElementAccessExpression", "PropertyAccessExpression", "ComputedPropertyName", "SourceFile", "BindingElement", "PropertyAssignment", "ShorthandPropertyAssignment", "TemplateHead", "TemplateMiddle", "TemplateTail", "ExpressionStatement", "ArrowFunction"];
for (const name of REQUIRED) {
  if (typeof K[name] !== "number") {
    process.stderr.write("typescript の SyntaxKind に " + name + " が無い\n");
    process.exit(3);
  }
}
// 7 系の構文木はノードを読むたびに包み直すことがあるので、ノードの同一性は位置と種類で比べる
const keyOf = (node) => node.kind + ":" + node.pos + ":" + node.end;
const same = (a, b) => Boolean(a && b) && keyOf(a) === keyOf(b);
const kindOf = (names) => new Set(names.map((name) => K[name]).filter((value) => typeof value === "number"));
const NAME_PARENTS = kindOf(["PropertyAssignment", "PropertySignature", "PropertyDeclaration", "MethodDeclaration", "MethodSignature"]);
const KEY_LITERALS = kindOf(["StringLiteral", "NumericLiteral", "NoSubstitutionTemplateLiteral"]);
// 文字列の値を持つノード（text はエスケープを解いた後の値。"\u0063onstructor" も "constructor" として比べる）
const STRING_VALUES = kindOf(["StringLiteral", "NoSubstitutionTemplateLiteral", "TemplateHead", "TemplateMiddle", "TemplateTail"]);
// 名前・キーの位置（分割の束縛の propertyName、オブジェクトのリテラル〈代入の分割も同じ形〉・クラス・型のメンバーの name）
const KEY_NAME_PARENTS = kindOf(["PropertyAssignment", "ShorthandPropertyAssignment", "PropertySignature", "PropertyDeclaration", "MethodDeclaration", "MethodSignature", "GetAccessor", "SetAccessor"]);
const isKeyName = (node) => {
  const parent = node.parent;
  if (!parent) return false;
  if (parent.kind === K.BindingElement) return same(parent.propertyName, node);
  return KEY_NAME_PARENTS.has(parent.kind) && same(parent.name, node);
};
const FORBIDDEN = new Set(JSON.parse(process.argv[2]));
const PROCESS_MEMBERS = new Set(JSON.parse(process.argv[3]));
const OBJECT_DENIED = new Set(JSON.parse(process.argv[4]));
const files = process.argv.slice(5);
const problems = [];
let visited = 0;
for (const file of files) {
  const text = readFileSync(file, "utf8");
  const sf = parse(file, text);
  if (!sf || sf.kind !== K.SourceFile) {
    problems.push(file + ": 構文木を作れない");
    continue;
  }
  const report = (node, what) => {
    let line = "?";
    try {
      line = String(sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1);
    } catch {}
    problems.push(file + ":" + line + ": " + what);
  };
  // process・Object は「メンバーのアクセスの左側」としてだけ使える（別名・引数・分割代入・計算されたアクセスは拒む）
  const checkGuarded = (node) => {
    const parent = node.parent;
    if (parent && parent.kind === K.PropertyAccessExpression && same(parent.expression, node)) {
      const member = parent.name && parent.name.text;
      if (node.text === "process" && !PROCESS_MEMBERS.has(member)) report(node, "process." + member + " は使えない");
      // process.on・once は process を返し、function のリスナーの this も process になる。式の文として単独で呼び、
      // リスナーがその場の arrow function のときだけ許す（戻り値を使う・チェーンする・function 式や識別子のリスナーは拒む）
      if (node.text === "process" && (member === "on" || member === "once")) {
        const call = parent.parent;
        const args = call && call.kind === K.CallExpression && same(call.expression, parent) ? call.arguments : null;
        const alone = Boolean(call && call.parent && call.parent.kind === K.ExpressionStatement);
        const arrow = Boolean(args && args.length === 2 && args[1] && args[1].kind === K.ArrowFunction);
        if (!args || !alone || !arrow) {
          report(node, "process." + member + " は「process." + member + '("名前", () => { … });」の形（式の文として単独で呼び、リスナーはその場の arrow function）でだけ使える');
        }
      }
      if (node.text === "Object" && OBJECT_DENIED.has(member)) report(node, "Object." + member + " は使えない");
      return;
    }
    if (parent && parent.kind === K.PropertyAccessExpression && same(parent.name, node)) return;
    if (parent && NAME_PARENTS.has(parent.kind) && same(parent.name, node)) return;
    report(node, node.text + " をそのまま使っている（別名への代入・引数・分割代入・計算されたアクセスなど）");
  };
  const visit = (node) => {
    visited++;
    if (node.kind === K.ImportDeclaration || node.kind === K.ExportDeclaration) {
      if (node.attributes || node.assertClause) report(node, "import の属性");
      const spec = node.moduleSpecifier && node.moduleSpecifier.kind === K.StringLiteral ? node.moduleSpecifier.text : null;
      if (spec === "node:process" || spec === "process") report(node, spec + " は import できない（グローバルの process を許可したメンバーだけで使う）");
    }
    if (node.kind === K.CallExpression && node.expression && node.expression.kind === K.ImportKeyword) {
      report(node, "動的な import() は使えない（静的な import だけ）");
    }
    if (node.kind === K.ComputedPropertyName) report(node, "計算されたプロパティ名（[式]）は使えない");
    // 文字列のキーでの取り出し（{ "constructor": F } = () => {}・({ "constructor": F } = fn)・{ "getOwnPropertyDescriptor": g } = …）。
    // 禁止の語は値がどこに出ても拒む。Object の禁止のメンバーの語（values など）は普通の文字列で誤検知するので、名前・キーの位置だけ
    if (STRING_VALUES.has(node.kind) && typeof node.text === "string") {
      if (FORBIDDEN.has(node.text)) report(node, "文字列 \"" + node.text + "\"（禁止の語。名前・キー・値のどこでも使えない）");
      else if (OBJECT_DENIED.has(node.text) && isKeyName(node)) report(node, "文字列のキー \"" + node.text + "\"（Object の禁止のメンバーの名前）");
    }
    if (node.kind === K.Identifier && OBJECT_DENIED.has(node.text) && node.parent && node.parent.kind === K.BindingElement && same(node.parent.propertyName, node)) {
      report(node, "分割の束縛で " + node.text + " を取り出している（Object の禁止のメンバーの名前）");
    }
    if (node.kind === K.Identifier) {
      if (FORBIDDEN.has(node.text)) report(node, node.text + " への参照");
      else if (node.text === "process" || node.text === "Object") checkGuarded(node);
    }
    if (node.kind === K.ElementAccessExpression) {
      const arg = node.argumentExpression;
      if (!arg || !KEY_LITERALS.has(arg.kind)) report(node, "計算されたアクセス（a[b] のキーが文字列・数値のリテラルでない）は使えない。表は Map の get で引く");
      else if (FORBIDDEN.has(arg.text) || arg.text === "process" || OBJECT_DENIED.has(arg.text)) report(node, "[\"" + arg.text + "\"] へのアクセス");
      else if (node.expression && node.expression.kind === K.Identifier && (node.expression.text === "process" || node.expression.text === "Object")) {
        report(node, node.expression.text + "[...] は使えない");
      }
    }
    node.forEachChild(visit);
  };
  visit(sf);
}
close();
if (files.length > 0 && visited === 0) {
  process.stderr.write("構文木をたどれなかった\n");
  process.exit(3);
}
process.stdout.write(JSON.stringify({ problems, visited }));
`;

/** 束ねた出力の、文字列リテラルでない import()（変数・式・${} のあるテンプレート） */
const DYNAMIC_IMPORT_PATTERN = /\bimport\s*\(\s*(?:[^"'`\s]|`[^`]*\$\{)/;

/** metafile で読み込みを許す種類（CSS の @import・url() や require.resolve は使わせない） */
const ALLOWED_IMPORT_KINDS = new Set(["entry-point", "import-statement", "require-call", "dynamic-import"]);
/** node_modules の中で読み込みを許す拡張子（file・text・dataurl・binary の loader に当たるものを入れない） */
const NODE_MODULES_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".json"]);
/** 組み込みの名前（node: なし）。依存が node: を付けずに書いたものを node: 付きとして扱うため */
const BUILTIN_NAMES = new Set(builtinModules.filter((name) => !name.startsWith("node:")));

/** esbuild.json で変えてよい項目（JSON だけ。雛形のコードは実行しない） */
const DEFAULT_ESBUILD = { target: "node22", minify: false };

class BundleError extends Error {}
/** 構文木の検査そのものが働いていない（囮の原稿で決まった違反が出ない）。終了コード 3 */
class CheckerSelfTestError extends BundleError {}

/**
 * 構文木の検査の陽性の対照（2026-12-25。最終レビューの M1）。毎回この囮も検査にかけ、行ごとに 1 件以上・合わせて
 * AST_DECOY_EXPECTED 件の違反が出なければ止める（typescript の API の変化などで検査が黙って何も見なくなるのを防ぐ）。
 * 検査の文言・規則を変えて件数が変わったときは、この件数も合わせて変える
 */
const AST_DECOY_SOURCE = ['fetch;', 'process["env"];', '({ "constructor": f } = g);', "Object.entries(x);", ""].join("\n");
const AST_DECOY_LINES = 4;
const AST_DECOY_EXPECTED = 5;

/**
 * 束ねの記録の置き場（2026-12-25。作業場の外）。監視アプリのデータディレクトリ（CONTROL_DATA_DIR。未設定なら
 * ~/.local/share/comegin-control。backend/control-plane/src/config.ts の resolveDataDir と同じ）の下の plugin-bundles/<PRP>.json。
 * データディレクトリはエージェントから読み書きできない（runner/hooks.ts）。campaign-asset-upload は zip の前に、作業場の
 * dist/server.mjs の sha256 がこの記録と一致するかを確かめる（エージェントが束ねを経ずに dist を書いても配らない）。
 * backend/control-plane/src/constants/paths.ts の PLUGIN_BUNDLE_RECORDS_SUBDIR と同じ名前
 */
const BUNDLE_RECORDS_SUBDIR = "plugin-bundles";

function expandHome(value) {
  return value === "~" ? homedir() : value.startsWith("~/") ? join(homedir(), value.slice(2)) : value;
}

/** データディレクトリ（--data-dir、無ければ CONTROL_DATA_DIR、無ければ ~/.local/share/comegin-control） */
function resolveDataDir(explicit) {
  const raw = explicit ?? process.env.CONTROL_DATA_DIR?.trim();
  const value = raw ? expandHome(raw) : join(homedir(), ".local/share/comegin-control");
  if (!isAbsolute(value)) usage("--data-dir（CONTROL_DATA_DIR）は絶対パスにする");
  return resolve(value);
}

/** path か、その一番近い実在の親の realpath（まだ無いディレクトリの行き先を確かめる） */
async function realpathOfNearest(path) {
  let current = path;
  const rest = [];
  for (;;) {
    try {
      return join(await realpath(current), ...rest.reverse());
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      const parent = dirname(current);
      if (parent === current) throw error;
      rest.push(current.slice(parent.length + 1));
      current = parent;
    }
  }
}

const isWithin = (root, target) => target === root || target.startsWith(root + sep);
const sha256Of = (data) => createHash("sha256").update(data).digest("hex");

/** 束ねの記録を書く（ディレクトリは 700・ファイルは 600。一時の名前で書いて rename。作業場の中なら止める） */
async function writeBundleRecord(dataDir, realWorktree, proposalId, bundle, template, sources) {
  if (isWithin(realWorktree, await realpathOfNearest(dataDir))) {
    throw new BundleError("データディレクトリが作業場の中にある（束ねの記録はエージェントが書けない所に置く）");
  }
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const recordsDir = join(dataDir, BUNDLE_RECORDS_SUBDIR);
  const recordsKind = await kindOf(recordsDir);
  if (recordsKind === null) await mkdir(recordsDir, { mode: 0o700 });
  else if (recordsKind !== "dir") throw new BundleError(`${BUNDLE_RECORDS_SUBDIR} がディレクトリでない（シンボリックリンクなど）`);
  if (isWithin(realWorktree, await realpath(recordsDir))) throw new BundleError("束ねの記録の置き場が作業場の中にある");
  const record = {
    proposal_id: proposalId,
    sha256: sha256Of(bundle),
    bytes: bundle.length,
    bundled_at: new Date().toISOString(),
    template: template.record,
    // 束ねた原稿（plugin/ からの相対パスごとの sha256。2026-12-25。最終レビューの H1）。campaign-asset-upload は zip の server/src の
    // .ts の集合とハッシュがこれと完全に一致しなければ zip にしない（束ねた後に原稿を無害なものに戻して、人が読む原稿と配る dist を食い違わせない）
    sources: Object.fromEntries(
      [...sources.entries()].map(([rel, data]) => [`${SOURCE_DIR.join("/")}/${rel}`, sha256Of(data)]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
  };
  const target = join(recordsDir, `${proposalId}.json`);
  const temporary = join(recordsDir, `.${proposalId}.${process.pid}.tmp`);
  await writeFile(temporary, JSON.stringify(record, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  try {
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  return { target, record };
}

function usage(message) {
  if (message) console.error(`エラー: ${message}`);
  console.error("使い方: node ops/scripts/bundle-campaign-plugin.mjs --worktree <作業場の絶対パス> [--data-dir <監視アプリのデータディレクトリ>] <PRP-YYYY-NNNN>");
  process.exit(2);
}

function parseArgs(argv) {
  let worktree = null;
  let dataDir;
  let proposalId = null;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") usage();
    else if (arg === "--worktree") worktree = argv[++index] ?? usage("--worktree の値が無い");
    else if (arg.startsWith("--worktree=")) worktree = arg.slice("--worktree=".length);
    else if (arg === "--data-dir") dataDir = argv[++index] ?? usage("--data-dir の値が無い");
    else if (arg.startsWith("--data-dir=")) dataDir = arg.slice("--data-dir=".length);
    else if (arg.startsWith("-")) usage(`知らないオプション ${arg}`);
    else if (proposalId === null) proposalId = arg;
    else usage("引数が多すぎる");
  }
  if (!worktree || !isAbsolute(worktree)) usage("--worktree に作業場の絶対パスを渡す");
  if (!proposalId || !PROPOSAL.test(proposalId)) usage("PRP-YYYY-NNNN の形の proposal_id を渡す");
  return { worktree: resolve(worktree), dataDir: resolveDataDir(dataDir), proposalId };
}

async function kindOf(path) {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink()) return "symlink";
    if (info.isFile()) return "file";
    if (info.isDirectory()) return "dir";
    return "other";
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/** 通常のファイルを読む（シンボリックリンクは開かない） */
async function readRegular(path, label, maxBytes) {
  let handle;
  try {
    handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  } catch (error) {
    if (error.code === "ENOENT") throw new BundleError(`${label} が無い`);
    if (error.code === "ELOOP") throw new BundleError(`${label} がシンボリックリンク`);
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new BundleError(`${label} が通常のファイルでない`);
    if (info.size > maxBytes) throw new BundleError(`${label} が大きすぎる`);
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

function networkTracesIn(text) {
  return NETWORK_PATTERNS.filter(([pattern]) => pattern.test(text)).map(([, label]) => label);
}

/** 原稿で使えない書き方の一覧（require・import の属性・三重スラッシュ・文字列リテラルでない import()） */
function forbiddenConstructsIn(text) {
  const found = FORBIDDEN_SOURCE_PATTERNS.filter(([pattern]) => pattern.test(text)).map(([, label]) => label);
  // 動的な import() は全面的に使えない（文字列リテラルでも。原稿で使う必要が無い）
  if (/\bimport\s*\(/.test(text)) found.push("動的な import()");
  return found;
}

/** TypeScript の import・export from・import()・require の指定子 */
function specifiersOf(text) {
  const found = [];
  // 節の形（import { … } from）に頼らず、from・import の直後の文字列をすべて拾う（波括弧の中のコメントなどで取りこぼさない）
  const patterns = [
    /\bfrom\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) for (const match of text.matchAll(pattern)) found.push(match[1]);
  return found;
}

/** 雛形の dependencies の名前（@scope/name か name）。サブパス（@modelcontextprotocol/server/stdio）も許す */
function packageNameOf(specifier) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

/** server/src を読み、確かめて、{ 相対パス: 中身 } を返す */
async function collectSources(sourceRoot, allowedPackages) {
  const sources = new Map();
  let total = 0;
  const problems = [];
  const visit = async (abs, rel, depth) => {
    if (depth > MAX_SOURCE_DEPTH) {
      problems.push(`${rel}: ディレクトリが深すぎる`);
      return;
    }
    const entries = await readdir(abs, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const childRel = rel === "" ? entry.name : `${rel}/${entry.name}`;
      const childAbs = join(abs, entry.name);
      if (entry.isSymbolicLink()) problems.push(`${childRel}: シンボリックリンクは使えない`);
      else if (entry.isDirectory()) await visit(childAbs, childRel, depth + 1);
      else if (!entry.isFile()) problems.push(`${childRel}: 通常のファイルでない`);
      else if (extname(entry.name) !== ".ts" || entry.name.endsWith(".d.ts")) problems.push(`${childRel}: .ts 以外のファイルは置けない`);
      else {
        if (sources.size >= MAX_SOURCE_FILES) throw new BundleError(`server/src のファイルが ${MAX_SOURCE_FILES} 個を超えている`);
        const data = await readRegular(childAbs, childRel, MAX_SOURCE_BYTES);
        total += data.length;
        if (total > MAX_SOURCE_BYTES) throw new BundleError("server/src の合計が 2 MB を超えている");
        let text;
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(data);
        } catch {
          problems.push(`${childRel}: UTF-8 でない`);
          continue;
        }
        const traces = networkTracesIn(text);
        if (traces.length > 0) problems.push(`${childRel}: 外部への通信の痕跡がある（${traces.join("・")}）`);
        const forbidden = forbiddenConstructsIn(text);
        if (forbidden.length > 0) problems.push(`${childRel}: 使えない書き方がある（${forbidden.join("・")}）`);
        for (const specifier of specifiersOf(text)) {
          if (specifier.startsWith("./") || specifier.startsWith("../")) {
            const target = resolve(dirname(join(sourceRoot, childRel)), specifier);
            if (target !== sourceRoot && !target.startsWith(sourceRoot + sep)) problems.push(`${childRel}: ${specifier} が server/src の外を指している`);
            else if (!/\.(?:js|ts)$/.test(specifier) && extname(specifier) !== "") problems.push(`${childRel}: ${specifier} は .ts の原稿ではない（.js か .ts で書く）`);
          } else if (specifier.startsWith("/") || specifier.startsWith(".") || (/^[a-z][a-z0-9+.-]*:/i.test(specifier) && !specifier.startsWith("node:"))) {
            problems.push(`${childRel}: ${specifier} は使えない（絶対パス・URL の形の指定子）`);
          } else if (specifier.startsWith("node:")) {
            if (!SOURCE_ALLOWED_BUILTINS.has(specifier)) problems.push(`${childRel}: ${specifier} は使えない（許可した node: の組み込みだけ。process はグローバルを許可したメンバーだけで使う）`);
          } else if (!allowedPackages.has(packageNameOf(specifier)) || !SOURCE_ALLOWED_SPECIFIERS.has(specifier)) {
            problems.push(`${childRel}: ${specifier} は使えない（${[...SOURCE_ALLOWED_SPECIFIERS].join("・")} と、許可した node: の組み込みだけ）`);
          }
        }
        sources.set(childRel, data);
      }
    }
  };
  await visit(sourceRoot, "", 0);
  if (!sources.has(ENTRY)) problems.push(`入口の server/src/${ENTRY} が無い`);
  if (problems.length > 0) throw new BundleError(`原稿に問題がある:\n  - ${problems.slice(0, 20).join("\n  - ")}`);
  return sources;
}

/** 子プロセスの env（許可リスト。秘密値を渡さない） */
function childEnv() {
  // 依存の実体を一時ディレクトリの node_modules に置かせる（全体の仮想ストアに置くと metafile の境界の検査で止まる）
  const env = { npm_config_ignore_scripts: "true", npm_config_enable_global_virtual_store: "false", CI: "true" };
  const names = [
    "PATH",
    "HOME",
    "LANG",
    "LC_ALL",
    "TMPDIR",
    "PNPM_HOME",
    "XDG_CACHE_HOME",
    "XDG_DATA_HOME",
    "XDG_CONFIG_HOME",
    "XDG_STATE_HOME",
    "http_proxy",
    "https_proxy",
    "no_proxy",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
  ];
  for (const name of names) if (process.env[name]) env[name] = process.env[name];
  return env;
}

function run(command, args, cwd, timeoutMs) {
  return new Promise((resolvePromise, reject) => {
    console.error(`$ ${command} ${args.join(" ")}`);
    const child = spawn(command, args, { cwd, env: childEnv(), stdio: ["ignore", "inherit", "inherit"] });
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new BundleError(`${command} ${args[0] ?? ""} が ${Math.round(timeoutMs / 1000)} 秒で終わらなかった`));
    }, timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(new BundleError(`${command} を起動できなかった（${error.code ?? error.message}）`));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolvePromise();
      else reject(new BundleError(`${command} ${args[0] ?? ""} が終了コード ${code} で失敗した`));
    });
  });
}

/** 子プロセスを動かし、stdout を受け取る（1 MB まで。stderr はそのまま端末へ） */
function runCapture(command, args, cwd, timeoutMs) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd, env: childEnv(), stdio: ["ignore", "pipe", "inherit"] });
    const chunks = [];
    let size = 0;
    child.stdout.on("data", (chunk) => {
      size += chunk.length;
      if (size <= 1024 * 1024) chunks.push(chunk);
    });
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new BundleError("構文木の検査が " + Math.round(timeoutMs / 1000) + " 秒で終わらなかった"));
    }, timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(new BundleError("構文木の検査を起動できなかった（" + (error.code ?? error.message) + "）"));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new BundleError("構文木の検査が終了コード " + code + " で失敗した（雛形の typescript を確かめる）"));
      else if (size > 1024 * 1024) reject(new BundleError("構文木の検査の出力が大きすぎる"));
      else resolvePromise(Buffer.concat(chunks).toString("utf8"));
    });
  });
}

/** 原稿を構文木で確かめる（一時ディレクトリの typescript で。違反があれば BundleError。束ね〈tsc・esbuild〉の前に行う） */
async function checkSourcesWithAst(work, sources) {
  const checker = join(work, ".comegin-ast-check.mjs");
  await writeFile(checker, AST_CHECKER, { flag: "wx" });
  const files = [...sources.keys()].map((rel) => "src/" + rel);
  console.error("$ node .comegin-ast-check.mjs（構文木の検査。" + files.length + " ファイル）");
  const output = await runCapture(
    process.execPath,
    [checker, JSON.stringify(AST_FORBIDDEN_IDENTIFIERS), JSON.stringify(AST_PROCESS_MEMBERS), JSON.stringify(AST_OBJECT_DENIED_MEMBERS), ...files],
    work,
    BUILD_TIMEOUT_MS,
  );
  let problems;
  try {
    const result = JSON.parse(output);
    problems = result.problems;
    if (!Array.isArray(problems) || !(result.visited > 0)) throw new Error("形が違う");
    console.error("構文木の検査: " + result.visited + " ノード");
  } catch {
    throw new BundleError("構文木の検査の結果を読めない（検査なしでは進めない）");
  }
  if (problems.length > 0) {
    throw new BundleError("原稿の構文木の検査に通らない。作業場には書かなかった:\n  - " + problems.slice(0, 20).map(String).join("\n  - "));
  }
  // 陽性の対照: 囮の原稿（src の外。tsc・esbuild は読まない）で決まった違反が出るか
  await mkdir(join(work, ".comegin-decoy"));
  await writeFile(join(work, ".comegin-decoy", "decoy.ts"), AST_DECOY_SOURCE, { flag: "wx" });
  const decoyOutput = await runCapture(
    process.execPath,
    [checker, JSON.stringify(AST_FORBIDDEN_IDENTIFIERS), JSON.stringify(AST_PROCESS_MEMBERS), JSON.stringify(AST_OBJECT_DENIED_MEMBERS), ".comegin-decoy/decoy.ts"],
    work,
    BUILD_TIMEOUT_MS,
  );
  let decoyProblems;
  try {
    decoyProblems = JSON.parse(decoyOutput).problems;
    if (!Array.isArray(decoyProblems)) throw new Error("形が違う");
  } catch {
    throw new CheckerSelfTestError("構文木の検査の陽性の対照（囮）の結果を読めない（検査が働いているか分からないので進めない）");
  }
  const decoyLines = new Set(decoyProblems.map((problem) => /^\.comegin-decoy\/decoy\.ts:(\d+):/.exec(String(problem))?.[1]).filter(Boolean));
  if (decoyProblems.length !== AST_DECOY_EXPECTED || decoyLines.size !== AST_DECOY_LINES) {
    throw new CheckerSelfTestError(
      `構文木の検査の陽性の対照（囮）で決まった違反が出ない（${decoyProblems.length} 件・${decoyLines.size} 行。期待は ${AST_DECOY_EXPECTED} 件・${AST_DECOY_LINES} 行）。検査が働いていないので進めない`,
    );
  }
  console.error(`構文木の検査の陽性の対照: 囮で ${decoyProblems.length} 件の違反（期待どおり）`);
}

async function readTemplate() {
  if ((await kindOf(TEMPLATE_DIR)) !== "dir") {
    throw new BundleError(`雛形 ${relative(CHECKOUT, TEMPLATE_DIR)} が無い（人が用意する。依存の版を固定した package.json・pnpm-lock.yaml・pnpm-workspace.yaml）`);
  }
  const files = new Map();
  for (const name of [...TEMPLATE_REQUIRED, ...TEMPLATE_OPTIONAL]) {
    const path = join(TEMPLATE_DIR, name);
    const kind = await kindOf(path);
    if (kind === null && TEMPLATE_OPTIONAL.includes(name)) continue;
    files.set(name, await readRegular(path, `雛形の ${name}`, 4 * 1024 * 1024));
  }
  const pkg = JSON.parse(files.get("package.json").toString("utf8"));
  const dependencies = Object.keys(pkg.dependencies ?? {});
  const devDependencies = Object.keys(pkg.devDependencies ?? {});
  if (![...dependencies, ...devDependencies].includes("esbuild")) throw new BundleError("雛形の package.json に esbuild が無い");
  // 構文木の検査に使う。無ければ検査なしで進めず止める（2026-12-25）
  if (![...dependencies, ...devDependencies].includes("typescript")) throw new BundleError("雛形の package.json に typescript が無い（原稿の構文木の検査に要る）");
  const esbuild = { ...DEFAULT_ESBUILD };
  if (files.has("esbuild.json")) {
    const raw = JSON.parse(files.get("esbuild.json").toString("utf8"));
    for (const [key, value] of Object.entries(raw)) {
      if (key === "target" && typeof value === "string" && /^node\d{2}$/.test(value)) esbuild.target = value;
      else if (key === "minify" && typeof value === "boolean") esbuild.minify = value;
      else throw new BundleError(`雛形の esbuild.json の ${key} は使えない（target〈node22 など〉と minify〈true/false〉だけ）`);
    }
  }
  const lockfile = files.get("pnpm-lock.yaml");
  return {
    files,
    // 束ねの記録に残す雛形の版（package.json・ロックファイルの sha256 と、固定した依存の版）
    record: {
      package_json_sha256: sha256Of(files.get("package.json")),
      lockfile_sha256: lockfile ? sha256Of(lockfile) : null,
      dependencies: { ...(pkg.dependencies ?? {}) },
      devDependencies: { ...(pkg.devDependencies ?? {}) },
    },
    allowedPackages: new Set(dependencies.filter((name) => name !== "esbuild" && name !== "typescript")),
    hasTsconfig: files.has("tsconfig.json"),
    esbuild,
  };
}

/**
 * esbuild の metafile で、束ねに入ったファイルの境界を確かめる（2026-12-25。パストラバーサル対策の本体）。
 *   - inputs の全キーを、esbuild の作業ディレクトリ（work）基準で realpath に直し、realpath(work)/src（原稿として写した .ts だけ）か
 *     realpath(work)/node_modules（.js・.mjs・.cjs・.json）の下になければ止める。シンボリックリンクで外へ出たものも realpath で潰す。
 *     名前空間の付いたキー（file 以外）や実体の無いキーも止める。
 *   - 各 input の imports: external のものは許可した node: の組み込みだけ（node_modules の中の、node: なしの組み込み名は node: 付きとして扱う）。
 *     import の属性（with）と、許していない種類（CSS の @import・url()・require.resolve）は止める。
 * 違反の一覧を返す（空なら通過）。
 */
async function boundaryProblemsIn(work, meta, sources) {
  const root = await realpath(work);
  const srcRoot = join(root, "src");
  const modulesRoot = join(root, "node_modules");
  const problems = [];
  const inputs = meta && typeof meta === "object" && meta.inputs && typeof meta.inputs === "object" ? meta.inputs : null;
  if (!inputs || Object.keys(inputs).length === 0) return ["metafile に inputs が無い"];
  let sawEntry = false;
  for (const [key, input] of Object.entries(inputs)) {
    let real;
    try {
      real = await realpath(resolve(root, key));
    } catch {
      problems.push(`${key}: 実体のファイルが無い（名前空間の付いた読み込みなど）`);
      continue;
    }
    let where = null;
    if (real.startsWith(srcRoot + sep)) {
      const rel = relative(srcRoot, real).split(sep).join("/");
      if (!sources.has(rel) || extname(real) !== ".ts" || real.endsWith(".d.ts")) problems.push(`${key}: 写した原稿（.ts）ではない`);
      else if (rel === ENTRY) sawEntry = true;
      where = "src";
    } else if (real.startsWith(modulesRoot + sep)) {
      if (!NODE_MODULES_EXTENSIONS.has(extname(real))) problems.push(`${key}: node_modules の中の ${extname(real) || "拡張子なし"} のファイルは束ねない`);
      where = "node_modules";
    } else {
      problems.push(`${key}: 一時ディレクトリの src・node_modules の外のファイルを読み込んでいる`);
    }
    if (input?.with && Object.keys(input.with).length > 0) problems.push(`${key}: import の属性付きで読み込まれている`);
    for (const item of Array.isArray(input?.imports) ? input.imports : []) {
      if (!ALLOWED_IMPORT_KINDS.has(item?.kind)) problems.push(`${key}: ${item?.kind ?? "不明"} の読み込みは使えない`);
      if (item?.with && Object.keys(item.with).length > 0) problems.push(`${key}: ${item.path} を import の属性付きで読み込んでいる`);
      if (item?.external) {
        const specifier = String(item.path ?? "");
        const normalized = where === "node_modules" && BUILTIN_NAMES.has(specifier) ? `node:${specifier}` : specifier;
        if (!ALLOWED_BUILTINS.has(normalized)) problems.push(`${key}: 外部のままの ${specifier} は使えない（許可した node: の組み込みだけ）`);
      }
    }
  }
  if (!sawEntry) problems.push(`metafile に入口の src/${ENTRY} が無い`);
  return problems;
}

/**
 * 束ねに入った依存のパッケージ（名前@版）。metafile の inputs の node_modules の下のファイルから、そのパッケージの package.json を読む。
 * 依存の dist に同梱された別のパッケージ（SDK の中の ajv など）は、ここでは見えない。
 */
async function bundledPackages(work, meta) {
  const root = await realpath(work);
  const found = new Set();
  for (const key of Object.keys(meta.inputs ?? {})) {
    let real;
    try {
      real = await realpath(resolve(root, key));
    } catch {
      continue;
    }
    const marker = `${sep}node_modules${sep}`;
    const at = real.lastIndexOf(marker);
    if (at < 0) continue;
    const parts = real.slice(at + marker.length).split(sep);
    const nameParts = parts[0]?.startsWith("@") ? parts.slice(0, 2) : parts.slice(0, 1);
    const packageRoot = join(real.slice(0, at + marker.length), ...nameParts);
    try {
      const pkg = JSON.parse((await readRegular(join(packageRoot, "package.json"), "package.json", 1024 * 1024)).toString("utf8"));
      if (typeof pkg.name === "string" && typeof pkg.version === "string") found.add(`${pkg.name}@${pkg.version}`);
    } catch {
      found.add(`${nameParts.join("/")}@(版を読めない)`);
    }
  }
  return [...found].sort();
}

/**
 * plugin/THIRD_PARTY_LICENSES.md（人か Plugin の作り手が書く。依存のライセンスの本文）に、束ねに入ったパッケージが「## 名前@版」の見出しで
 * 全部あるかを確かめ、足りなければ警告する（束ねは止めない。zip を配る前に人が足す）。依存の dist に同梱されたものは人が確かめる。
 */
async function warnMissingLicenses(pluginDir, packages) {
  const path = join(pluginDir, "THIRD_PARTY_LICENSES.md");
  let text = null;
  try {
    text = (await readRegular(path, "plugin/THIRD_PARTY_LICENSES.md", 4 * 1024 * 1024)).toString("utf8");
  } catch (error) {
    if (!(error instanceof BundleError)) throw error;
  }
  if (text === null) {
    console.error(`警告: plugin/THIRD_PARTY_LICENSES.md が無い。束ねに入った依存（${packages.join("・")}）のライセンスの本文を、zip を配る前に書く`);
    return;
  }
  const headings = new Set([...text.matchAll(/^##\s+(\S+@\S+)\s*$/gm)].map((match) => match[1]));
  const missing = packages.filter((name) => !headings.has(name));
  if (missing.length > 0) console.error(`警告: plugin/THIRD_PARTY_LICENSES.md に見出し（## 名前@版）の無い依存がある: ${missing.join("・")}。zip を配る前に足す`);
  else console.error(`第三者のライセンス: 束ねに入った依存 ${packages.length} 件は plugin/THIRD_PARTY_LICENSES.md にある（依存の dist に同梱されたものは人が確かめる）`);
}

/** 作業場の plugin/dist/server.mjs に書く（dist がシンボリックリンク・ファイルなら止める。一時の名前で書いて rename） */
async function writeBundle(pluginDir, expectedReal, data) {
  if ((await realpath(pluginDir)) !== expectedReal) throw new BundleError("plugin までの途中にシンボリックリンクがある");
  const distDir = join(pluginDir, OUTPUT[0]);
  const distKind = await kindOf(distDir);
  if (distKind === null) await mkdir(distDir);
  else if (distKind !== "dir") throw new BundleError("plugin/dist がディレクトリでない（シンボリックリンクなど）");
  const target = join(distDir, OUTPUT[1]);
  const targetKind = await kindOf(target);
  if (targetKind !== null && targetKind !== "file" && targetKind !== "symlink") throw new BundleError("plugin/dist/server.mjs の置き場が通常のファイルでない");
  const temporary = join(distDir, `.server.mjs.${process.pid}.tmp`);
  await writeFile(temporary, data, { flag: "wx", mode: 0o644 });
  try {
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  // 書いた後にも、dist と書いたファイルが期待した場所（作業場の plugin/dist の中）にあるか（2026-12-25。最終レビューの L1）
  if ((await realpath(distDir)) !== join(expectedReal, OUTPUT[0]) || (await realpath(target)) !== join(expectedReal, ...OUTPUT)) {
    throw new BundleError("書いた plugin/dist/server.mjs が期待した場所に無い（途中がすり替えられた）。束ねの記録は書かなかった");
  }
  return target;
}

async function main() {
  const { worktree, dataDir, proposalId } = parseArgs(process.argv.slice(2));
  const pluginDir = join(worktree, "campaign-assets", proposalId, "plugin");
  if ((await kindOf(join(worktree, "campaign-assets", proposalId))) !== "dir") throw new BundleError(`campaign-assets/${proposalId} が作業場に無い`);
  if ((await kindOf(pluginDir)) !== "dir") throw new BundleError(`campaign-assets/${proposalId}/plugin がディレクトリとして無い`);
  const sourceRoot = join(pluginDir, ...SOURCE_DIR);
  if ((await kindOf(sourceRoot)) !== "dir") throw new BundleError("plugin/server/src がディレクトリとして無い");
  // 途中のディレクトリ（campaign-assets・<PRP>・plugin・server）がシンボリックリンクで作業場の外を指していないか
  const realWorktree = await realpath(worktree);
  if ((await realpath(sourceRoot)) !== join(realWorktree, "campaign-assets", proposalId, "plugin", ...SOURCE_DIR)) {
    throw new BundleError("plugin/server/src までの途中にシンボリックリンクがある（作業場の中の実際のディレクトリだけを使う）");
  }
  // 束ねの記録の置き場は作業場の外（束ねて dist を書く前に確かめる。書く直前にも writeBundleRecord がもう一度確かめる）
  if (isWithin(realWorktree, await realpathOfNearest(dataDir))) {
    throw new BundleError("データディレクトリが作業場の中にある（束ねの記録はエージェントが書けない所に置く）");
  }

  const template = await readTemplate();
  const sources = await collectSources(sourceRoot, template.allowedPackages);
  console.error(`原稿: ${sources.size} ファイル（${proposalId}）。雛形: ${relative(CHECKOUT, TEMPLATE_DIR)}`);

  const work = await mkdtemp(join(tmpdir(), "comegin-plugin-bundle-"));
  try {
    for (const [name, data] of template.files) await writeFile(join(work, name), data, { flag: "wx" });
    for (const [rel, data] of sources) {
      const path = join(work, "src", ...rel.split("/"));
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, data, { flag: "wx" });
    }
    await run("pnpm", ["install", "--frozen-lockfile", "--ignore-scripts"], work, INSTALL_TIMEOUT_MS);
    // 束ね（tsc・esbuild が原稿の import をたどる）より前に、構文木で原稿を確かめる
    await checkSourcesWithAst(work, sources);
    if (template.hasTsconfig) await run("pnpm", ["exec", "tsc", "--noEmit", "-p", "tsconfig.json"], work, BUILD_TIMEOUT_MS);
    const esbuildArgs = [
      "exec",
      "esbuild",
      `src/${ENTRY}`,
      "--bundle",
      "--platform=node",
      "--format=esm",
      `--target=${template.esbuild.target}`,
      `--outfile=${OUTPUT.join("/")}`,
      "--legal-comments=none",
      "--charset=utf8",
      "--log-level=warning",
      `--metafile=${METAFILE}`,
      // 既定で .txt を中身ごと読む text の loader と CSS を無効にする（file・dataurl・binary は既定で無い。境界は metafile で確かめる）
      "--loader:.txt=empty",
      "--loader:.css=empty",
      "--resolve-extensions=.ts,.mjs,.js,.cjs,.json",
      // --banner で createRequire の require を差し込まない（2026-12-25。原稿の自由な識別子が束ねた出力の同じスコープで banner の
      // require に解決され、任意の組み込みを読めてしまうため）。束ねた依存（MCP SDK 2.6.0・zod）は実行時に require を使わない。
      // 使う依存が入ったときは esbuild が __require の shim を出すので、下の検査で束ねを止める
      ...(template.esbuild.minify ? ["--minify"] : []),
    ];
    await run("pnpm", esbuildArgs, work, BUILD_TIMEOUT_MS);

    let meta;
    try {
      meta = JSON.parse((await readRegular(join(work, METAFILE), "esbuild の metafile", MAX_METAFILE_BYTES)).toString("utf8"));
    } catch (error) {
      if (error instanceof BundleError) throw error;
      throw new BundleError("esbuild の metafile を JSON として読めない");
    }
    const boundary = await boundaryProblemsIn(work, meta, sources);
    if (boundary.length > 0) {
      throw new BundleError(`束ねに入ったファイルが境界の外にある。作業場には書かなかった:\n  - ${boundary.slice(0, 20).join("\n  - ")}`);
    }

    const bundle = await readRegular(join(work, ...OUTPUT), "束ねた dist/server.mjs", MAX_BUNDLE_BYTES);
    const bundleText = bundle.toString("utf8");
    if (RUNTIME_REQUIRE_PATTERN.test(bundleText)) {
      throw new BundleError("束ねた dist/server.mjs が実行時に require を使う（esbuild の __require の shim がある）。ESM だけの依存にするか、雛形の依存を見直す。作業場には書かなかった");
    }
    // 束ねた出力に残った、文字列リテラルでない import()（変数・テンプレートの式。2026-12-25。最終レビューの M2）。
    // 原稿の import() は構文木で拒んでいるので、ここに当たるのは依存のもの。MCP SDK 2.6.0・zod 4.6.7 の出力には無い
    if (DYNAMIC_IMPORT_PATTERN.test(bundleText)) {
      throw new BundleError("束ねた dist/server.mjs に文字列リテラルでない import() がある（実行時に任意のモジュールを読める）。依存を見直す。作業場には書かなかった");
    }
    const traces = networkTracesIn(bundleText);
    if (traces.length > 0) {
      throw new BundleError(`束ねた dist/server.mjs に外部への通信の痕跡がある（${traces.join("・")}）。依存か原稿を見直す。作業場には書かなかった`);
    }
    await warnMissingLicenses(pluginDir, await bundledPackages(work, meta));
    const target = await writeBundle(pluginDir, join(realWorktree, "campaign-assets", proposalId, "plugin"), bundle);
    console.log(`書いた: ${target}（${Math.round(bundle.length / 1024)} KB）`);
    // 作業場の外に sha256 を記録する（campaign-asset-upload が zip の前に照合する。記録が無い・一致しない dist は配らない）
    const { target: recordPath, record } = await writeBundleRecord(dataDir, realWorktree, proposalId, bundle, template, sources);
    console.log(`束ねの記録: ${recordPath}（sha256 ${record.sha256.slice(0, 12)}…。権限 600）`);
    console.log("次に、監視アプリの /jobs で campaign-asset-upload を今すぐ実行する（しなければ 06:00 に自動で動く）。");
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

main().catch((error) => {
  if (error instanceof CheckerSelfTestError) {
    console.error(`エラー: ${error.message}`);
    process.exit(3);
  }
  if (error instanceof BundleError) {
    console.error(`エラー: ${error.message}`);
    process.exit(1);
  }
  console.error(`エラー: 想定外の失敗（${error?.code ?? error?.message ?? String(error)}）`);
  process.exit(1);
});
