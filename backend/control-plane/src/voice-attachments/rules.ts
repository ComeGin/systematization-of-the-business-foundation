// 音声 BI のチャット欄の添付の決まり（2026-12-10）。
// 画面（frontend/next-js/components/voice/chat/attachments.ts）とエージェント（backend/livekit-agent の attachments/kinds.py）にも
// 同じ表がある。種類・上限を変えるときは 3 か所をそろえる。

/** 1 ファイルの上限（5 GiB。S3 の 1 回の PUT の上限と同じ。大きいものはマルチパートで送る） */
export const VOICE_ATTACHMENT_MAX_BYTES = 5 * 1024 ** 3;

/** これ以下は 1 回の PUT、超えたらマルチパート（部品の大きさも同じ） */
export const VOICE_ATTACHMENT_PART_BYTES = 64 * 1024 ** 2;

/** 署名付き URL の有効期間（5 GiB を遅い回線で送り、長い動画を変換し終えるまでの余裕。資格情報が一時的なものなら、その期限が先に来る） */
export const VOICE_ATTACHMENT_URL_TTL_SEC = 6 * 60 * 60;

/** ルーム名（app/api/livekit/token が作る voice-<uuid>） */
export const VOICE_ROOM_PATTERN = /^voice-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * 受け付ける拡張子。エージェントが直接モデルに渡すもの（画像・PDF・文字）と、docling MCP で Markdown にしてから渡すもの
 * （Office・HTML・音声・動画）がある。古い形式（.doc・.xls・.ppt）は docling が読めないので受けない。
 */
export const VOICE_ATTACHMENT_EXTENSIONS = [
  // 画像（.bmp・.tif・.tiff はエージェントが ffmpeg で JPEG にしてから渡す）
  ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tif", ".tiff",
  // PDF（32 MB を超えると docling で文字にする）
  ".pdf",
  // 文字
  ".txt", ".csv", ".tsv", ".md", ".json",
  // docling で Markdown にする
  ".docx", ".xlsx", ".xlsm", ".pptx", ".html", ".htm", ".adoc", ".asciidoc",
  // 音声（docling の文字起こし）
  ".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac",
  // 動画（docling の文字起こし＋ ffmpeg で切り出した数枚の画像）
  ".mp4", ".m4v", ".mov", ".webm", ".mkv", ".avi",
] as const;

/** ファイル名の拡張子（小文字。無ければ ""） */
export function extensionOf(name: string): string {
  const match = /\.[A-Za-z0-9]{1,10}$/.exec(name.trim());
  return match ? match[0].toLowerCase() : "";
}

export function isAllowedExtension(extension: string): boolean {
  return (VOICE_ATTACHMENT_EXTENSIONS as readonly string[]).includes(extension);
}
