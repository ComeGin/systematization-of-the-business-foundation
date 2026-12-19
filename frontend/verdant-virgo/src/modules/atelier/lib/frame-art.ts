// 展示の壁の額に貼る絵（2D の canvas）を描く（設計書 §9.1）。島（実行時）と書き出しの道具（tools/capture-stills.mjs）が同じ関数を使う。
// 文字の正本は site-content/cases.ts（社名と導入事例の見出し）。額の板 frame_NN は縦横比 480:630 なので、絵も同じ縦横比。
// 2026-12-19（Task 12）: 額を 3 枠にして大きくしたので、絵も 640×840 に上げ、ロゴ（media の case-logos）を上に描く。
// ロゴは第三者のもの: 縦横比のまま、傾けない・光らせない・色を変えない。ロゴの無い件（エグニティー）は社名の文字だけ。
// 日本語は単語の区切りが無いので、1 文字ずつ幅を測って折り返す。

export interface FrameArt {
  title: string;
  body: string;
  /** ロゴの画像の URL（無ければ null） */
  logo?: string | null;
}

const W = 640;
const H = 840;
const PAD = 56;
/** ロゴを置く枠の高さ（幅は W - PAD * 2。縦横比のまま収める） */
const LOGO_H = 220;
const PAPER = "#f4f1ea";
const INK = "#1d2433";
const MUTED = "#4a5263";
const ACCENT = "#0f6fd6";

function wrap(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  let line = "";
  for (const ch of [...text]) {
    const next = line + ch;
    if (ctx.measureText(next).width > maxWidth && line) {
      // 句読点・閉じ括弧は行頭に置かない（前の行に残す）
      if (/[、。，．）」』・]/.test(ch)) {
        lines.push(next);
        line = "";
        continue;
      }
      lines.push(line);
      line = ch;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * 額 1 枚ぶんの絵。fontFamily は描く側のページの文字（実行時はサイトの和文の書体）。
 * logo は読み込み済みのロゴの画像（renderFrameArt が読む）。無ければ社名と見出しだけ
 */
export function drawFrameArt(
  art: FrameArt,
  fontFamily = '"Noto Sans JP", sans-serif',
  logo: (CanvasImageSource & { width: number; height: number }) | null = null,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);
  // 上の細い線（額の中の台紙らしさ）
  ctx.fillStyle = ACCENT;
  ctx.fillRect(PAD, PAD, 72, 8);
  let y = PAD + 44;
  if (logo && logo.width > 0 && logo.height > 0) {
    const boxW = W - PAD * 2;
    const scale = Math.min(boxW / logo.width, LOGO_H / logo.height);
    const w = logo.width * scale;
    const h = logo.height * scale;
    ctx.drawImage(logo, PAD, y + (LOGO_H - h) / 2, w, h);
    y += LOGO_H + 36;
  }
  ctx.textBaseline = "top";
  ctx.fillStyle = INK;
  ctx.font = `700 52px ${fontFamily}`;
  for (const line of wrap(ctx, art.title, W - PAD * 2)) {
    ctx.fillText(line, PAD, y);
    y += 70;
  }
  y += 20;
  ctx.fillStyle = MUTED;
  ctx.font = `400 32px ${fontFamily}`;
  for (const line of wrap(ctx, art.body, W - PAD * 2)) {
    if (y > H - PAD - 40) break;
    ctx.fillText(line, PAD, y);
    y += 52;
  }
  return canvas;
}

/** ロゴを読み込んでから描く。ロゴが読めなくても、社名と見出しの額は描く（額を無地にしない） */
export async function renderFrameArt(
  art: FrameArt,
  fontFamily?: string,
): Promise<HTMLCanvasElement> {
  if (!art.logo) return drawFrameArt(art, fontFamily);
  const img = new Image();
  img.decoding = "async";
  img.src = art.logo;
  try {
    await img.decode();
    // SVG は naturalWidth が 0 のことがある（width・height の属性が無いとき）。原本は width・height を持つ
    return drawFrameArt(art, fontFamily, img.naturalWidth > 0 ? img : null);
  } catch {
    return drawFrameArt(art, fontFamily);
  }
}
