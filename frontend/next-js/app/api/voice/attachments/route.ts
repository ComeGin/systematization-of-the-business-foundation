import type { NextRequest } from "next/server";
import * as z from "zod";
import { withControlPlane } from "@/lib/api";

// 音声 BI のチャット欄の添付を送り始める（2026-12-10）。S3 に直接 PUT する署名付き URL を返す（中身はこのサーバーを通らない）。
// 種類・大きさ（5 GiB まで）・ルーム名の形は control-plane が確かめ、合わなければ ControlPlaneInputError（400）にする。
// 置き場（VOICE_ATTACHMENT_BUCKET）が無いときも 400 で理由を返す（画面がそのまま出す）
const Body = z
  .object({
    room: z.string().min(1).max(64),
    name: z.string().min(1).max(255),
    size: z.number().int().positive(),
  })
  .strict();

export async function POST(request: NextRequest) {
  return withControlPlane(request, async (plane) => {
    const body = Body.safeParse(await request.json().catch(() => null));
    if (!body.success) return Response.json({ error: "invalid body" }, { status: 400 });
    return Response.json(await plane.createVoiceAttachmentUpload(body.data));
  });
}
