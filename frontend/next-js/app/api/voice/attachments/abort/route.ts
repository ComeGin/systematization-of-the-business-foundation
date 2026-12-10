import type { NextRequest } from "next/server";
import * as z from "zod";
import { withControlPlane } from "@/lib/api";

// 添付を送るのをやめる（マルチパートの途中の部品を消す。2026-12-10）。消し損ねても S3 のライフサイクルが 1 日で消す
const Body = z.object({ key: z.string().min(1).max(256), uploadId: z.string().min(1).max(1024).nullable() }).strict();

export async function POST(request: NextRequest) {
  return withControlPlane(request, async (plane) => {
    const body = Body.safeParse(await request.json().catch(() => null));
    if (!body.success) return Response.json({ error: "invalid body" }, { status: 400 });
    await plane.abortVoiceAttachmentUpload(body.data.key, body.data.uploadId);
    return Response.json({ ok: true });
  });
}
