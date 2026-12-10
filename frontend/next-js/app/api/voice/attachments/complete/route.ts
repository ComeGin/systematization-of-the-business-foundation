import type { NextRequest } from "next/server";
import * as z from "zod";
import { withControlPlane } from "@/lib/api";

// 送り終えた添付を確かめ（マルチパートなら完了させ）、エージェントが読む GET の署名付き URL を返す（2026-12-10）
const Body = z
  .object({
    key: z.string().min(1).max(256),
    uploadId: z.string().min(1).max(1024).nullable(),
    parts: z.array(z.object({ partNumber: z.number().int().min(1).max(10_000), etag: z.string().min(1).max(80) }).strict()).max(10_000),
  })
  .strict();

export async function POST(request: NextRequest) {
  return withControlPlane(request, async (plane) => {
    const body = Body.safeParse(await request.json().catch(() => null));
    if (!body.success) return Response.json({ error: "invalid body" }, { status: 400 });
    return Response.json(await plane.completeVoiceAttachmentUpload(body.data));
  });
}
