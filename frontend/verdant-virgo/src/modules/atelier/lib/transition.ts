// Tips から下層ページへ移るときの待ち合わせ（spec §9 の 3）。three・DOM に依存しない。
// トップの島は、カメラが移り先の静止画と同じ位置・角度に着いてから移る（page-transition の Router の navigate）。
// 以前ここにあった行き先の静止画への受け渡し（atelier:vt・writeVt・readVt）は、2026-12-16 の ClientRouter への移行でやめた（Task 3）。

/**
 * カメラが飛ぶのを待つ。飛ぶのが終わるか、maxMs が来るか、早い方で解決する（失敗しても投げない）。
 * 飛んでいる間に遅い端末の判定で描画が止まると、飛ぶのは終わらない。そのときも、押した「見る」の行き先へ必ず移る（最終レビュー I-2）。
 */
export function afterFlight(flight: Promise<unknown>, maxMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, maxMs);
    const finish = () => {
      clearTimeout(timer);
      resolve();
    };
    flight.then(finish, finish);
  });
}
