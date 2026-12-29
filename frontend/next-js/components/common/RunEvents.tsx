"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** 続けて届いた合図（見送りは起動と確定が同時に届く）を 1 回の読み直しにまとめる */
const REFRESH_DELAY_MS = 300;
/** ブラウザが自動でつなぎ直さないとき（起動し直しの途中の 502 など）に、つなぎ直すまでの時間 */
const RECONNECT_MS = 10_000;

/**
 * 実行記録（E-15）が変わったら、開いているページを読み直す（SSE の /api/runs/events。2026-12-29）。
 * 隠れたタブでは接続を閉じる（HTTP/1.1 では同じオリジンへの接続が 6 本までで、タブを多く開くと画面が開かなくなるため）。
 * つながるたびに 1 回読み直し、閉じていたあいだと、描いてからつながるまでの変化を拾う。1 つのページに 1 つだけ置く。
 */
export function RunEvents() {
  const router = useRouter();
  useEffect(() => {
    let source: EventSource | null = null;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

    const refresh = () => {
      refreshTimer ??= setTimeout(() => {
        refreshTimer = undefined;
        router.refresh();
      }, REFRESH_DELAY_MS);
    };
    const disconnect = () => {
      clearTimeout(reconnectTimer);
      source?.close();
      source = null;
    };
    const connect = () => {
      disconnect();
      const next = new EventSource("/api/runs/events");
      next.addEventListener("open", refresh);
      next.addEventListener("runs", refresh);
      next.addEventListener("error", () => {
        // CONNECTING ならブラウザが自分でつなぎ直す
        if (next.readyState === EventSource.CLOSED) reconnectTimer = setTimeout(connect, RECONNECT_MS);
      });
      source = next;
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") connect();
      else disconnect();
    };

    onVisibilityChange();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      clearTimeout(refreshTimer);
      disconnect();
    };
  }, [router]);
  return null;
}
