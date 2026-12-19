#!/usr/bin/env node
// 公開サイトの写真を OpenAI の Images API で生成し、選んだ候補を配信用の WebP にする CLI（2026-12-18 の Task 10B。
// 設計書 docs/superpowers/specs/2026-12-18-site-photos-design.md の 7 節）。
//
//   node src/modules/media/tools/generate-photos.mjs --list-models
//       使える gpt-image 系のモデルの id を出す（IMAGE_MODEL を決めるとき）
//   node src/modules/media/tools/generate-photos.mjs --scenes topProblems,topPromises [--candidates 2]
//       場面ごとに候補を生成し、assets-original/generated/<key>-<n>.png に書く（追跡しない）
//   node src/modules/media/tools/generate-photos.mjs --select topProblems=1,topPromises=2
//       選んだ候補を長辺 2000px まで（拡大はしない。1536x1024 の候補は 1536px のまま）の WebP にして src/modules/media/assets/<key>.webp に書く
//       全部の組を先に確かめ（形・場面・候補のファイル）、1 つでも誤りがあれば何も書かずに終了コード 1
//   node src/modules/media/tools/generate-photos.mjs --sheet <名前> --scenes <key>[,<key>…] [--candidates 2]
//       生成済みの候補を 1 枚の一覧（assets-original/generated/_sheet-<名前>.png）に並べる（ユーザーに見せる試し刷り）
//
// 指示の正本は src/modules/media/prompts/（_common.md・<key>.md・scenes.json）。組み立ては lib/photo-prompt.mjs（純粋な関数）。
// - キーは環境変数 OPENAI_API_KEY だけから読む（秘密値のファイルは読まない）。無ければ変数の名前と理由だけを出して終了コード 1。
// - キーの値・エラーの本文は画面に出さない（401 の本文にキーの一部が入りうる。control-plane の openai-image.ts と同じ）。分類と HTTP ステータスだけ。
// - 再試行はしない（maxRetries: 0）。1 枚ごとに課金されるため。失敗した場面は分類と一緒に出して次へ進み、最後に一覧を出して終了コード 2。
//   やり直しは --scenes で失敗した場面だけを指定する。
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

/** 指示の組み立てと失敗の分類（純粋な関数）。--list-models だけのときも分類に使う */
const promptLib = () => import("./lib/photo-prompt.mjs");
/** 引数の読み取りと書き込みの失敗の分類（純粋な関数。2026-12-19 の修正 1） */
const cliLib = () => import("./lib/cli.mjs");

const HERE = dirname(fileURLToPath(import.meta.url));
const MEDIA = resolve(HERE, "..");
const SITE = resolve(MEDIA, "../../..");
const PROMPTS = join(MEDIA, "prompts");
const GENERATED = join(SITE, "assets-original/generated");
const ASSETS = join(MEDIA, "assets");

/**
 * 生成に使うモデル。2026-12-19 に --list-models で確かめた gpt-image 系は次の 8 つ:
 *   gpt-image-2・gpt-image-2-2026-04-21・gpt-image-2.5-flare（と日付つき）・gpt-image-2.5-sunburst（と日付つき）・gpt-image-2.6-flare・gpt-image-2.6-sunburst
 * 版の数が最も大きいのは 2.6。2.6 には無印が無いので、2 つの派生のうち品質重視の sunburst を選んだ。写真の質感を優先する。
 * 根拠（2026-12-19 の修正 1 で確かめた。media の README の「モデル」）: OpenAI の発表「Introducing Images 2.6」（https://openai.com/index/introducing-images-2-6/）が
 * Flare を速さ重視（low で最短 6 秒・品質は低め）、Sunburst を細部重視としている。models.retrieve のメタデータ（id・created・owned_by・shutdown_date）には
 * 品質の区別が無い。control-plane の config.ts の DEFAULT_OPENAI_IMAGE_MODEL も 2.5 で sunburst を選んでいる。
 */
const IMAGE_MODEL = "gpt-image-2.6-sunburst";
/** 横長（設計書 10.1 節）。空ける側は画像の幅の 40% 前後 */
const IMAGE_SIZE = "1536x1024";
const IMAGE_QUALITY = "high";
/** 1 回の生成のタイムアウト（high の 1536x1024 は 1 分を超えることがある） */
const GENERATE_TIMEOUT_MS = 180_000;
/** 配信用の WebP の長辺の上限（今の assets/ と同じ）。withoutEnlargement で拡大しないので、生成の 1536x1024 は 1536px のまま */
const WEBP_LONG_EDGE = 2000;
const WEBP_QUALITY = 82;

const KEY_VARIABLE = "OPENAI_API_KEY";

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

/** OpenAI のクライアント。キーが無ければ変数の名前と理由だけを出して終了コード 1（値は読まない・出さない） */
async function createClient() {
  const apiKey = process.env[KEY_VARIABLE];
  if (!apiKey)
    fail(
      `${KEY_VARIABLE}: 設定されていません（OpenAI の Images API の認証に使う。シェルの環境変数で渡す）`,
    );
  const { default: OpenAI } = await import("openai");
  return new OpenAI({ apiKey, maxRetries: 0, timeout: GENERATE_TIMEOUT_MS });
}

async function listModels() {
  const client = await createClient();
  const ids = [];
  try {
    for await (const model of client.models.list()) {
      if (/^gpt-image/.test(model.id)) ids.push(model.id);
    }
  } catch (error) {
    const { classifyImageError } = await promptLib();
    fail(
      `モデルの一覧を取れませんでした: ${classifyImageError(error)}${error?.status ? ` (HTTP ${error.status})` : ""}`,
    );
  }
  ids.sort();
  for (const id of ids) console.log(id);
  if (ids.length === 0) fail("gpt-image 系のモデルが 1 つもありません", 1);
}

async function readScenes() {
  return JSON.parse(await readFile(join(PROMPTS, "scenes.json"), "utf8"));
}

async function generate(keys, candidates) {
  const { buildPhotoPrompt, classifyImageError } = await promptLib();
  const { describeWriteError } = await cliLib();
  const scenes = await readScenes();
  const unknown = keys.filter((key) => !scenes[key]);
  if (unknown.length > 0) fail(`scenes.json に無い場面: ${unknown.join(", ")}`);
  const common = await readFile(join(PROMPTS, "_common.md"), "utf8");
  const client = await createClient();
  await mkdir(GENERATED, { recursive: true });

  const failed = [];
  for (const key of keys) {
    const { tone, side } = scenes[key];
    const scene = await readFile(join(PROMPTS, `${key}.md`), "utf8");
    const prompt = buildPhotoPrompt(common, scene, { side, tone });
    for (let n = 1; n <= candidates; n++) {
      const out = join(GENERATED, `${key}-${n}.png`);
      const started = Date.now();
      let b64;
      try {
        const response = await client.images.generate({
          model: IMAGE_MODEL,
          prompt,
          size: IMAGE_SIZE,
          quality: IMAGE_QUALITY,
          n: 1,
          output_format: "png",
        });
        b64 = response.data?.[0]?.b64_json;
      } catch (error) {
        const kind = classifyImageError(error);
        console.error(
          `${key}-${n}: 失敗 ${kind}${error?.status ? ` (HTTP ${error.status})` : ""}`,
        );
        failed.push(`${key}-${n}（${kind}）`);
        continue;
      }
      if (!b64) {
        console.error(`${key}-${n}: 失敗 no_image（応答に画像が無い）`);
        failed.push(`${key}-${n}（no_image）`);
        continue;
      }
      // 書き込みの失敗（ENOSPC など）は生成の失敗と分ける。出すのは分類と code だけ（パス・本文は出さない）
      try {
        await writeFile(out, Buffer.from(b64, "base64"));
      } catch (error) {
        const kind = describeWriteError(error);
        console.error(`${key}-${n}: 書き込みの失敗 ${kind}`);
        failed.push(`${key}-${n}（${kind}）`);
        continue;
      }
      console.log(
        `${key}-${n}: ${out}（${Math.round((Date.now() - started) / 1000)} 秒）`,
      );
    }
  }
  if (failed.length > 0) {
    console.error(`失敗した候補: ${failed.join(", ")}`);
    process.exit(2);
  }
}

async function select(value) {
  const { parseSelectPairs, describeWriteError } = await cliLib();
  const scenes = await readScenes();
  // 書く前に全部の組を確かめる（形・場面・候補のファイル）。1 つでも誤りがあれば何も書かない
  let pairs;
  try {
    pairs = parseSelectPairs(value, Object.keys(scenes));
  } catch (error) {
    fail(`--select の誤り:\n${error.message}`);
  }
  const missing = pairs
    .map(({ key, n }) => join(GENERATED, `${key}-${n}.png`))
    .filter((src) => !existsSync(src));
  if (missing.length > 0)
    fail(`候補がありません（何も書いていません）:\n${missing.join("\n")}`);
  const sharp = (await import("sharp")).default;
  for (const { key, n } of pairs) {
    const src = join(GENERATED, `${key}-${n}.png`);
    const out = join(ASSETS, `${key}.webp`);
    try {
      await sharp(src)
        .resize({
          width: WEBP_LONG_EDGE,
          height: WEBP_LONG_EDGE,
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({ quality: WEBP_QUALITY })
        .toFile(out);
    } catch (error) {
      fail(`${key}: 変換・書き込みの失敗 ${describeWriteError(error)}`);
    }
    console.log(`${key}: ${out}`);
  }
}

/** 候補を 1 枚の一覧に並べる（1 行に 1 場面。候補を横に。左上に「<key>-<n>」の札） */
async function sheet(name, keys, candidates) {
  const { requireSheetScenes } = await cliLib();
  try {
    requireSheetScenes(keys);
  } catch (error) {
    fail(error.message);
  }
  const missing = keys
    .flatMap((key) =>
      Array.from({ length: candidates }, (_, i) =>
        join(GENERATED, `${key}-${i + 1}.png`),
      ),
    )
    .filter((src) => !existsSync(src));
  if (missing.length > 0) fail(`候補がありません:\n${missing.join("\n")}`);
  const sharp = (await import("sharp")).default;
  const cellW = 768;
  const cellH = 512;
  const gap = 16;
  const labelH = 40;
  const width = gap + candidates * (cellW + gap);
  const height = gap + keys.length * (cellH + labelH + gap);
  const layers = [];
  keys.forEach((key, row) => {
    for (let n = 1; n <= candidates; n++) {
      const src = join(GENERATED, `${key}-${n}.png`);
      const left = gap + (n - 1) * (cellW + gap);
      const top = gap + row * (cellH + labelH + gap);
      const label = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${cellW}" height="${labelH}"><text x="0" y="28" font-family="sans-serif" font-size="24" fill="#0b1f3a">${key}-${n}</text></svg>`,
      );
      layers.push({ input: label, left, top });
      layers.push({
        input: src,
        left,
        top: top + labelH,
        resize: { width: cellW, height: cellH },
      });
    }
  });
  // resize は composite の入力に直接書けないので、先に縮めた Buffer にする
  const inputs = await Promise.all(
    layers.map(async (layer) =>
      layer.resize
        ? {
            input: await sharp(layer.input)
              .resize(layer.resize)
              .png()
              .toBuffer(),
            left: layer.left,
            top: layer.top,
          }
        : layer,
    ),
  );
  const out = join(GENERATED, `_sheet-${name}.png`);
  await sharp({ create: { width, height, channels: 3, background: "#f5f3ee" } })
    .composite(inputs)
    .png()
    .toFile(out);
  console.log(out);
}

async function main() {
  const { values } = parseArgs({
    options: {
      "list-models": { type: "boolean" },
      scenes: { type: "string" },
      candidates: { type: "string" },
      select: { type: "string" },
      sheet: { type: "string" },
    },
  });
  const candidates = Number(values.candidates ?? 2);
  if (!Number.isInteger(candidates) || candidates < 1 || candidates > 4)
    fail("--candidates は 1〜4");

  const { parseKeys } = await cliLib();
  if (values["list-models"]) return listModels();
  if (values.select !== undefined) return select(values.select);
  if (values.sheet !== undefined)
    return sheet(values.sheet, parseKeys(values.scenes), candidates);
  if (values.scenes) return generate(parseKeys(values.scenes), candidates);
  fail(
    "使い方: --list-models | --scenes <key>[,<key>…] [--candidates 2] | --select <key>=<n>[,…] | --sheet <名前> --scenes <key>[,…]",
  );
}

await main();
