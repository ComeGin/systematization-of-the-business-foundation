// チャット欄の添付（2026-12-10）。
// ファイルの中身は LiveKit を通さず、監視アプリのサーバーが作る署名付き URL で AWS の S3 に直接送る（1 ファイル 5 GB まで。
// 64 MB を超えたらマルチパートで 4 本ずつ並べて送る）。送り終えたら、エージェントが読む URL と表示名を
// LiveKit のテキストの stream（topic comegin.attachment）でエージェントに知らせる。
// 受け手は backend/livekit-agent の src/comegin_voice/attachments/。種類と上限は backend/control-plane の
// src/voice-attachments/rules.ts と同じにする（3 か所）。

/** エージェントに添付を知らせる stream の topic（エージェントの ATTACHMENT_TOPIC と同じ） */
export const ATTACHMENT_TOPIC = "comegin.attachment";

/** 1 ファイルの上限（5 GiB） */
export const MAX_ATTACHMENT_BYTES = 5 * 1024 ** 3;

/** 1 回に送れる件数（エージェントは最新の 5 件までを持つ） */
export const MAX_ATTACHMENTS = 5;

/** マルチパートで同時に送る部品の数 */
const PART_CONCURRENCY = 4;

const ALLOWED_EXTENSIONS = [
  ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tif", ".tiff",
  ".pdf",
  ".txt", ".csv", ".tsv", ".md", ".json",
  ".docx", ".xlsx", ".xlsm", ".pptx", ".html", ".htm", ".adoc", ".asciidoc",
  ".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac",
  ".mp4", ".m4v", ".mov", ".webm", ".mkv", ".avi",
];

/** 選べる種類（input の accept） */
export const ATTACHMENT_ACCEPT = ALLOWED_EXTENSIONS.join(",");

/** 送れないファイルなら理由を返す（送れるなら null） */
export function attachmentProblem(file: File): string | null {
  const name = file.name.toLowerCase();
  if (!ALLOWED_EXTENSIONS.some((extension) => name.endsWith(extension))) {
    return "送れない種類です（画像・PDF・Office〈docx・xlsx・pptx〉・テキスト・音声・動画など。古い .doc・.xls は不可）";
  }
  if (file.size === 0) return "空のファイルです";
  if (file.size > MAX_ATTACHMENT_BYTES) return "5 GB を超えています";
  return null;
}

/** チャットに付ける添付の印。エージェント（裏のモデル）はこれを見て添付を読むツールを呼ぶ（bi/analyst.py の指示） */
export function attachmentMarker(files: readonly File[]): string {
  return files.map((file) => `［添付: ${file.name}］`).join(" ");
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

type Upload =
  | { mode: "single"; key: string; url: string }
  | { mode: "multipart"; key: string; uploadId: string; partSize: number; partUrls: string[] };

/** エージェントに知らせる内容（attachments/store.py の _parse_notice が読む形） */
export interface AttachmentNotice {
  version: 1;
  key: string;
  name: string;
  mimeType: string;
  size: number;
  url: string;
  expiresAt: string;
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || json === null) throw new Error(json?.error ?? `送信の準備に失敗しました（${response.status}）`);
  return json;
}

/** 署名付き URL に PUT する。fetch は送信の進み具合を取れないので XMLHttpRequest を使う。戻り値は ETag */
function put(url: string, body: Blob, signal: AbortSignal, onLoaded: (loaded: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("中止しました", "AbortError"));
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.upload.onprogress = (event) => onLoaded(event.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onLoaded(body.size);
        // ETag はバケットの CORS の ExposedHeaders で見えるようにしてある（cloud/stacks/voice-attachments.yaml）
        resolve(xhr.getResponseHeader("ETag") ?? "");
      } else reject(new Error(`S3 への送信に失敗しました（${xhr.status}）`));
    };
    xhr.onerror = () => reject(new Error("S3 に届きませんでした（回線か、バケットの CORS の設定を確かめてください）"));
    xhr.onabort = () => reject(new DOMException("中止しました", "AbortError"));
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

/**
 * 1 ファイルを S3 に送り、エージェントに知らせる内容を返す。途中で失敗・中止したらマルチパートを中断してから投げ直す。
 * onProgress には送り終えたバイト数を渡す。
 */
export async function uploadAttachment(
  file: File,
  room: string,
  signal: AbortSignal,
  onProgress: (sent: number) => void,
): Promise<AttachmentNotice> {
  const upload = await postJson<Upload>("/api/voice/attachments", { room, name: file.name, size: file.size });
  const uploadId = upload.mode === "multipart" ? upload.uploadId : null;
  try {
    let parts: { partNumber: number; etag: string }[] = [];
    if (upload.mode === "single") {
      await put(upload.url, file, signal, onProgress);
    } else {
      const { partUrls, partSize } = upload;
      // 1 本が失敗したら、ほかの部品の送信も止める（無駄に送り続けない）
      const local = new AbortController();
      signal.addEventListener("abort", () => local.abort(), { once: true });
      const loaded = new Array<number>(partUrls.length).fill(0);
      const report = () => onProgress(loaded.reduce((sum, value) => sum + value, 0));
      const collected: { partNumber: number; etag: string }[] = [];
      let next = 0;
      // 部品を 4 本ずつ並べて送る（1 本ずつより速く、ブラウザの同時接続の上限〈6〉に収まる）
      const worker = async () => {
        while (next < partUrls.length) {
          const index = next++;
          const blob = file.slice(index * partSize, Math.min(file.size, (index + 1) * partSize));
          const etag = await put(partUrls[index], blob, local.signal, (value) => {
            loaded[index] = value;
            report();
          });
          if (!etag) throw new Error("S3 が ETag を返しませんでした（バケットの CORS の ExposedHeaders を確かめてください）");
          collected.push({ partNumber: index + 1, etag });
        }
      };
      await Promise.all(Array.from({ length: Math.min(PART_CONCURRENCY, partUrls.length) }, worker)).catch((error: unknown) => {
        local.abort();
        throw error;
      });
      parts = collected.sort((a, b) => a.partNumber - b.partNumber);
    }
    const ready = await postJson<{ key: string; size: number; downloadUrl: string; expiresAt: string }>(
      "/api/voice/attachments/complete",
      { key: upload.key, uploadId, parts },
    );
    return {
      version: 1,
      key: ready.key,
      name: file.name,
      mimeType: file.type,
      size: ready.size,
      url: ready.downloadUrl,
      expiresAt: ready.expiresAt,
    };
  } catch (error) {
    // 途中の部品を残さない（残っても S3 のライフサイクルが 1 日で消す）
    void postJson("/api/voice/attachments/abort", { key: upload.key, uploadId }).catch(() => undefined);
    throw error;
  }
}
