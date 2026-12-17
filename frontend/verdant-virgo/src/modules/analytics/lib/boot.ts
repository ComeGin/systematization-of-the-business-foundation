// 計測の起動（全ページ）。同意済みなら GA4・PostHog・CTA の表示の観測を始め、同意の変化に追従する。
// 文書ごとに 1 回だけ起動する（AnalyticsHead のモジュールの <script>。ページ移動〈ClientRouter〉では実行し直さない）。
// ページビューは自前で送らない（GA4 の「ブラウザの履歴の変更」・PostHog の history_change が、Router の pushState を 1 回の移動につき 1 回数える）。
import { getConsent, onConsentChange, type ConsentState } from '@/modules/consent/client';
import { onPage } from '@/modules/page-transition/client';
import { grantGa4, revokeGa4 } from './ga4';
import { grantPosthog, revokePosthog } from './posthog';
import { installCtaClickTracking, resetCtaViews, startCtaViewTracking, stopCtaViewTracking } from './cta-tracking';

function apply(state: ConsentState): void {
  if (state === 'granted') {
    grantGa4();
    void grantPosthog();
    startCtaViewTracking();
  } else {
    revokeGa4();
    revokePosthog();
    stopCtaViewTracking();
  }
}

export function bootAnalytics(): void {
  installCtaClickTracking();
  if (getConsent() === 'granted') apply('granted');
  onConsentChange(apply);
  // ページ移動のたびに CTA の表示の観測を作り直す（<body> が入れ替わり、MutationObserver・IntersectionObserver が古い要素を見たままになるため）。
  // 起動は手が空くのを待つので、最初のページの page-load の後に登録することがある。onPage はそのときもすぐ setup を呼ぶ。
  // setup は先に観測を止めてから作り直す（start は観測中なら何もしないので、残っていると新しいページの CTA を見ない）
  onPage(() => {
    stopCtaViewTracking();
    resetCtaViews();
    if (getConsent() === 'granted') startCtaViewTracking();
    return () => stopCtaViewTracking();
  });
}
