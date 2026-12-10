// 音声 BI のチャット欄の添付の署名付き URL（2026-12-10。cloud/stacks/voice-attachments.yaml のバケット）。
// - ブラウザは PUT の署名付き URL で S3 に直接送る（監視アプリのサーバーを通さない。5 GiB まで）。64 MiB を超えたらマルチパート。
// - 送り終えたら、エージェントが読む GET の署名付き URL を返す。エージェントは AWS の資格情報を持たない。
// - キーは attachments/<ルーム名>/<UUID><拡張子>。ファイル名はキーに入れない（個人情報が入りうる。表示名は画面がエージェントに直接渡す）。
// - 監視アプリはオブジェクトの中身を読まない。消すのは S3 のライフサイクル（1 日）。
import { randomUUID } from "node:crypto";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  UploadPartCommand,
  type S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type {
  VoiceAttachmentCompleteRequest,
  VoiceAttachmentReady,
  VoiceAttachmentUpload,
  VoiceAttachmentUploadRequest,
} from "../contract.js";
import { ControlPlaneInputError } from "../errors.js";
import {
  VOICE_ATTACHMENT_MAX_BYTES,
  VOICE_ATTACHMENT_PART_BYTES,
  VOICE_ATTACHMENT_URL_TTL_SEC,
  VOICE_ROOM_PATTERN,
  extensionOf,
  isAllowedExtension,
} from "./rules.js";

export interface VoiceAttachmentConfig {
  bucket: string;
  /** キーの接頭辞（voice-attachments.yaml の AttachmentKeyPrefix と同じ。既定 attachments/） */
  prefix: string;
}

/** S3 のマルチパートの部品の数の上限 */
const MAX_PARTS = 10_000;
const UPLOAD_ID_PATTERN = /^[\w.\-~]{1,1024}$/;
const ETAG_PATTERN = /^"?[0-9a-fA-F]{32}(-\d+)?"?$/;

export class VoiceAttachmentService {
  constructor(
    private readonly s3: S3Client,
    private readonly config: VoiceAttachmentConfig,
  ) {}

  /** 送り方（1 回の PUT かマルチパートか）と、その署名付き URL を返す */
  async createUpload(request: VoiceAttachmentUploadRequest): Promise<VoiceAttachmentUpload> {
    if (!VOICE_ROOM_PATTERN.test(request.room)) throw new ControlPlaneInputError("ルーム名の形が違います");
    const extension = extensionOf(request.name);
    if (!isAllowedExtension(extension)) throw new ControlPlaneInputError(`送れない種類です（${extension || "拡張子なし"}）`);
    if (!Number.isSafeInteger(request.size) || request.size <= 0) throw new ControlPlaneInputError("大きさが不正です");
    if (request.size > VOICE_ATTACHMENT_MAX_BYTES) throw new ControlPlaneInputError("5 GB を超えています");

    const key = `${this.config.prefix}${request.room}/${randomUUID()}${extension}`;
    const expiresIn = VOICE_ATTACHMENT_URL_TTL_SEC;

    if (request.size <= VOICE_ATTACHMENT_PART_BYTES) {
      const url = await getSignedUrl(this.s3, new PutObjectCommand({ Bucket: this.config.bucket, Key: key }), { expiresIn });
      return { mode: "single", key, url };
    }

    const partCount = Math.ceil(request.size / VOICE_ATTACHMENT_PART_BYTES);
    if (partCount > MAX_PARTS) throw new ControlPlaneInputError("部品の数が多すぎます");
    const created = await this.s3.send(new CreateMultipartUploadCommand({ Bucket: this.config.bucket, Key: key }));
    if (!created.UploadId) throw new Error("S3 がマルチパートの ID を返しませんでした");
    const uploadId = created.UploadId;
    const partUrls = await Promise.all(
      Array.from({ length: partCount }, (_, index) =>
        getSignedUrl(
          this.s3,
          new UploadPartCommand({ Bucket: this.config.bucket, Key: key, UploadId: uploadId, PartNumber: index + 1 }),
          { expiresIn },
        ),
      ),
    );
    return { mode: "multipart", key, uploadId, partSize: VOICE_ATTACHMENT_PART_BYTES, partUrls };
  }

  /** 送り終えた添付を確かめ（マルチパートなら完了させ）、エージェントが読む GET の署名付き URL を返す */
  async completeUpload(request: VoiceAttachmentCompleteRequest): Promise<VoiceAttachmentReady> {
    const key = this.checkKey(request.key);
    if (request.uploadId !== null) {
      if (!UPLOAD_ID_PATTERN.test(request.uploadId)) throw new ControlPlaneInputError("マルチパートの ID の形が違います");
      if (request.parts.length === 0 || request.parts.length > MAX_PARTS) throw new ControlPlaneInputError("部品の数が不正です");
      const parts = [...request.parts].sort((a, b) => a.partNumber - b.partNumber);
      parts.forEach((part, index) => {
        if (part.partNumber !== index + 1) throw new ControlPlaneInputError("部品の番号が飛んでいます");
        if (!ETAG_PATTERN.test(part.etag)) throw new ControlPlaneInputError("部品の ETag の形が違います");
      });
      await this.s3.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.config.bucket,
          Key: key,
          UploadId: request.uploadId,
          MultipartUpload: { Parts: parts.map((part) => ({ PartNumber: part.partNumber, ETag: part.etag })) },
        }),
      );
    }

    // 実際に置かれた大きさで上限を確かめる（画面の申告を信じない）
    const head = await this.s3.send(new HeadObjectCommand({ Bucket: this.config.bucket, Key: key }));
    const size = head.ContentLength ?? 0;
    if (size <= 0 || size > VOICE_ATTACHMENT_MAX_BYTES) throw new ControlPlaneInputError("置かれた添付の大きさが上限を超えています");

    const downloadUrl = await getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.config.bucket, Key: key }), {
      expiresIn: VOICE_ATTACHMENT_URL_TTL_SEC,
    });
    return { key, size, downloadUrl, expiresAt: new Date(Date.now() + VOICE_ATTACHMENT_URL_TTL_SEC * 1000).toISOString() };
  }

  /** マルチパートを中断する（途中の部品を消す。1 回の PUT のときは何もしない） */
  async abortUpload(key: string, uploadId: string | null): Promise<void> {
    const checked = this.checkKey(key);
    if (uploadId === null) return;
    if (!UPLOAD_ID_PATTERN.test(uploadId)) throw new ControlPlaneInputError("マルチパートの ID の形が違います");
    await this.s3.send(new AbortMultipartUploadCommand({ Bucket: this.config.bucket, Key: checked, UploadId: uploadId }));
  }

  /** このサービスが作った形のキーだけを通す（ほかのキーの URL を作らせない） */
  private checkKey(key: string): string {
    const rest = key.startsWith(this.config.prefix) ? key.slice(this.config.prefix.length) : null;
    const match = rest === null ? null : /^(voice-[0-9a-f-]{36})\/[0-9a-f-]{36}(\.[a-z0-9]{1,10})$/.exec(rest);
    const [, room, extension] = match ?? [];
    if (room === undefined || extension === undefined || !VOICE_ROOM_PATTERN.test(room) || !isAllowedExtension(extension)) {
      throw new ControlPlaneInputError("添付のキーの形が違います");
    }
    return key;
  }
}
