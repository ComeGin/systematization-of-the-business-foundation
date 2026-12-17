// SpriteSheet（motion/techniques/sprite-sheet。2026-12-18 の Task 9C）の絵の連なりを作る。
// Blender で焼いた 24 枚の PNG（tools/render-frames.py の出力。hi_00.png 〜 hi_23.png。512×512・透過）を、
// 1 枚ずつ CELL px に縮めて横 1 列に並べ、透過の WebP 1 枚にする（CSS の steps() で 1 枚ずつ送る）。
// 使い方（frontend/verdant-virgo で）: node scripts/make-sprite-sheet.mjs --frames <PNG のフォルダ>
//   出力: src/modules/motion/techniques/sprite-sheet/assets/tea-turn.webp（上書き）と、0 枚目だけの tea-0.webp（上書き）
//   tea-0.webp は最初の HTML で出す小さな絵（2026-12-18 の修正ラウンド 1）。連なり（約 86KB）は近づいて動かせるときだけ読む
// 元の PNG はリポジトリに置かない（約 2.6MB。必要なら render-frames.py で焼き直す）。
import { readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = resolve(root, "src/modules/motion/techniques/sprite-sheet/assets/tea-turn.webp");
const FIRST = resolve(root, "src/modules/motion/techniques/sprite-sheet/assets/tea-0.webp");
/** 1 枚の大きさ（px）。画面では 160px（2 倍の密度）で出す */
const CELL = 320;
/** 枚数（machine.ts の FRAME_COUNT と同じ） */
const FRAMES = 24;

const at = process.argv.indexOf("--frames");
if (at < 0 || !process.argv[at + 1]) {
  console.error("使い方: node scripts/make-sprite-sheet.mjs --frames <PNG のフォルダ>");
  process.exit(1);
}
const dir = resolve(process.argv[at + 1]);
const files = readdirSync(dir)
  .filter((name) => /^hi_\d{2}\.png$/.test(name))
  .sort();
if (files.length !== FRAMES) {
  console.error(`hi_00.png 〜 hi_${FRAMES - 1}.png の ${FRAMES} 枚が要る（見つかったのは ${files.length} 枚）`);
  process.exit(1);
}

const cells = await Promise.all(
  files.map((name) => sharp(join(dir, name)).resize(CELL, CELL).png().toBuffer()),
);
const info = await sharp({
  create: { width: CELL * FRAMES, height: CELL, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
})
  .composite(cells.map((input, i) => ({ input, left: i * CELL, top: 0 })))
  .webp({ quality: 70, alphaQuality: 80, effort: 6 })
  .toFile(OUT);
console.log(`${OUT}（${info.width}×${info.height}、${Math.round(info.size / 1024)}KB）`);
const first = await sharp(cells[0]).webp({ quality: 70, alphaQuality: 80, effort: 6 }).toFile(FIRST);
console.log(`${FIRST}（${first.width}×${first.height}、${Math.round(first.size / 1024)}KB）`);
