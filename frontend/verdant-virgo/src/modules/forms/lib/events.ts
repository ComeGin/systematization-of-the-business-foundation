// フォームの計測イベント（01-content-spec.md §6.2）。PostHog に送る（同意が無ければ analytics 側で捨てる）。
// プロパティにメールアドレス・氏名・会社名・相談内容・任意 2 項目の値を入れない。
// 相談の種類（service。?service= の 6 種のどれか）はサイト側の分類なので入れる（2026-12-25。業務提携の相談を PostHog で数えるため。
// cta_clicked の service と同じ名前・同じ値。無ければ入れない）。
import { track } from '@/modules/analytics/client';
import type { CtaId, ServiceInterest } from '@/modules/site-content/cta';
import type { SubmitErrorKind } from './mautic';

// フォームは無料相談（consult）だけ。Mautic のフォームの名前と同じ。
// 無料 DL のフォーム（source_dl）は 2026-10-20 に、配布ファイルのある記事の登録の枠（optin）は 2026-12-29（ADR-40）に公開サイトから消した
export type FormKey = 'consult';

/**
 * serviceOf: 送るときに相談の種類を返す（ブラウザの中で呼ぶ。サーバーの描画では呼ばない）。無い・null なら service を入れない
 */
export function createFormEvents(
  formKey: FormKey,
  formId: number | null,
  ctaId: CtaId,
  serviceOf?: () => ServiceInterest | null,
) {
  const base = () => {
    const service = serviceOf?.() ?? null;
    return {
      form_key: formKey,
      mautic_form_id: formId,
      cta_id: ctaId,
      page_path: location.pathname,
      ...(service ? { service } : {}),
    };
  };
  let started = false;
  return {
    /** いずれかの入力欄に初めてフォーカスしたとき（1 回だけ） */
    started() {
      if (started) return;
      started = true;
      track('form_started', base());
    },
    validationFailed(fields: string[]) {
      track('form_validation_failed', { ...base(), fields });
    },
    submitted() {
      track('form_submitted', base());
    },
    failed(errorKind: SubmitErrorKind | 'duplicate') {
      track('form_submit_failed', { ...base(), error_kind: errorKind });
    },
  };
}

/**
 * 送信の成功を document に知らせるイベントの名前（送り手の正本。設計書 §9）。
 * いまの受け手は無い（アバターは 2026-10-20 の裁定 R20 で、送信の成功では動かなくなった）。送信の成功を拾う部品を足すときは、これを購読する。
 * 受け手からこのファイルを import しない（analytics を引き込み、受け手の island が重くなるため）。値を写して持つ。
 */
export const FORM_SUCCESS_EVENT = 'comegin:form-success';

/** 送信が成功したことを document に出す（forms は受け手を直接呼ばない）。document が無い環境では何もしない */
export function dispatchFormSuccess(formKey: FormKey): void {
  if (typeof document === 'undefined') return;
  document.dispatchEvent(
    new CustomEvent<{ formKey: FormKey }>(FORM_SUCCESS_EVENT, { detail: { formKey } }),
  );
}
