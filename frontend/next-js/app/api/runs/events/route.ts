import type { NextRequest } from "next/server";
import { withControlPlane } from "@/lib/api";
import { runEventStream } from "@/lib/run-events";

/** 実行記録（E-15）が変わった合図（SSE）。中身は載せない（lib/run-events.ts） */
export async function GET(request: NextRequest) {
  return withControlPlane(
    request,
    async (plane) =>
      new Response(runEventStream(plane, request.signal), {
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          // no-transform が無いと next start の gzip がまとめて送ろうとして、合図がすぐに届かない
          "cache-control": "no-cache, no-transform",
          "x-accel-buffering": "no",
        },
      }),
  );
}
