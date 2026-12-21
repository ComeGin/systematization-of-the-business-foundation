// Cal.com の名前空間の購読（cal("on")）を、文書ごとに 1 回だけにする（2026-12-17 のレビューの指摘 2）。
// ClientRouter のもとでは文書（window）が残るので、完了画面 → 他のページ → 完了画面と移ると、予約枠の island が
// 同じ文書の中で 2 回目のマウントをする。Cal の購読は名前空間に足すだけで、こちらから外せない（後始末で外せない）。
// 毎回 cal("on") すると、予約の完了（booking_scheduled）が 2 回・3 回送られる。
// そこで購読は名前空間につき 1 回にし、届いた通知を「いまマウントしている予約枠」の受け取り口へ渡す。

type CalApi = (...args: unknown[]) => void;

/** 予約枠 1 つ分の受け取り口 */
export interface CalListeners {
  /** どの通知でも呼ぶ（linkFailed・linkReady・bookerReady など。枠が動いているかの判定に使う） */
  onAny(event: CustomEvent<{ type?: string }>): void;
  /** 予約の完了（bookingSuccessfulV2） */
  onBooked(): void;
}

/**
 * 購読を済ませた名前空間の名前（同じ名前空間には 2 回 on しない）。API の関数ではなく名前で覚える
 * （embed.js が読み込まれると、Cal.ns の中の関数が本物に置き換わることがあるため）
 */
const subscribed = new Set<string>();
let current: CalListeners | null = null;

/**
 * いまの予約枠の受け取り口を listeners にする（購読がまだなら 1 回だけ cal("on") する）。
 * 戻り値で受け取り口を外す（後から別の予約枠が受け取り口になっていたら、そちらは外さない）。
 */
export function listenCal(
  cal: CalApi,
  listeners: CalListeners,
  namespace = "consult",
): () => void {
  current = listeners;
  if (!subscribed.has(namespace)) {
    subscribed.add(namespace);
    cal("on", {
      action: "*",
      callback: (event: CustomEvent<{ type?: string }>) => current?.onAny(event),
    });
    // 予約の完了。氏名・メールアドレス・日時は受け取っても渡さない（§6.2）
    cal("on", {
      action: "bookingSuccessfulV2",
      callback: () => current?.onBooked(),
    });
  }
  return () => {
    if (current === listeners) current = null;
  };
}
