// 実行記録（E-15）の変化をブラウザに知らせる SSE（Server-Sent Events）の本文を作る（2026-12-29）。
// 送るのは「変わった」という合図だけで、記録の中身は載せない。ブラウザは合図を受けてページを読み直し、そのときにログインを確かめ直す。
import type { ControlPlane } from "control-plane";

/** 何も起きなくても送る間隔。途中のプロキシ（ngrok など）に、無通信として切られないため */
const KEEP_ALIVE_MS = 25_000;

/**
 * ブラウザが自動でつなぎ直すまでの時間。Node が使い終わった接続を切るまで（keepAliveTimeout の既定 5 秒）より長くする。
 * 短いと、停止のために流れを閉じても、ブラウザが同じ接続でつなぎ直し続け、サーバーが止まらない（2026-12-29 に Chromium で確認）
 */
const RECONNECT_MS = 10_000;

interface RunStreams {
  /** 開いている流れを閉じる関数 */
  open: Set<() => void>;
  /** 停止の合図を受けたか。受けた後の流れは、開いてすぐ閉じる */
  stopping: boolean;
}

declare global {
  /** Route Handler の読み込みが複数になりうるため globalThis に置く（lib/control-plane.ts と同じ理由） */
  var __comeginRunStreams: RunStreams | undefined;
}

/**
 * 流れの一覧。最初の 1 回だけ、停止の合図ですべて閉じるようにする。
 * next start は停止のとき、開いている接続が終わるのを待つ。流れは自分では終わらないので、閉じないと systemd の打ち切り（60 秒）まで止まらない
 */
function runStreams(): RunStreams {
  if (!globalThis.__comeginRunStreams) {
    const streams: RunStreams = { open: new Set(), stopping: false };
    globalThis.__comeginRunStreams = streams;
    const stop = () => {
      streams.stopping = true;
      for (const close of [...streams.open]) close();
    };
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
  }
  return globalThis.__comeginRunStreams;
}

export function runEventStream(plane: Pick<ControlPlane, "subscribeRuns">, signal: AbortSignal): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let close = () => {};
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const streams = runStreams();
      const send = (text: string) => controller.enqueue(encoder.encode(text));
      const unsubscribe = plane.subscribeRuns(() => send("event: runs\ndata: changed\n\n"));
      const timer = setInterval(() => send(": keep-alive\n\n"), KEEP_ALIVE_MS);
      let closed = false;
      close = () => {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        unsubscribe();
        streams.open.delete(close);
        signal.removeEventListener("abort", close);
        try {
          controller.close();
        } catch {
          // ブラウザが先に切ったときは、もう閉じている
        }
      };
      streams.open.add(close);
      signal.addEventListener("abort", close);
      send(`retry: ${RECONNECT_MS}\n\n`);
      if (signal.aborted || streams.stopping) close();
    },
    cancel() {
      close();
    },
  });
}
