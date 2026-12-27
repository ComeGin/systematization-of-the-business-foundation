// 記事の検索意図（01-content-spec.md §4.8。2026-12-27）。企画（content-plan）→ キーワードの intent_code から取る。
// - 1 回のビルドで 1 度だけ取得し、記事の documentId → 検索意図の表にする。
// - 取得できなければビルドを止める（黙って全記事を潜在に倒すと、顕在の記事の無料相談が消えたまま配信されるため）。
//   Strapi は find の権限が無いリレーションを、エラーにせず応答からキーごと落とすので、キーが無いときも止める
//   （null は「企画に記事・キーワードが結ばれていない」で、正常）。
import { strapiGet, StrapiBuildError } from './strapi';
import type { SearchIntent } from './types';

const PAGE_SIZE = 100;
const PERMISSION_HINT = 'content-plan と keyword の find（onprem/README.md）';

const INTENT_BY_CODE: Record<string, SearchIntent> = {
  latent: 'latent',
  semi_explicit: 'semi',
  explicit: 'explicit',
};

const QUERY = new URLSearchParams([
  ['status', 'published'],
  ['pagination[pageSize]', String(PAGE_SIZE)],
  ['fields[0]', 'documentId'],
  ['fields[1]', 'updatedAt'],
  ['populate[article][fields][0]', 'documentId'],
  ['populate[keyword][fields][0]', 'intent_code'],
]).toString();

interface ContentPlanRow {
  updatedAt?: string | null;
  article?: { documentId?: string } | null;
  keyword?: { intent_code?: string | null } | null;
}

interface ListResponse {
  data: ContentPlanRow[];
  meta: { pagination: { page: number; pageCount: number } };
}

/** 企画の応答に、リレーションのキーそのものが無い（権限が無いか、populate が効いていない） */
function missingRelation(relation: 'article' | 'keyword'): StrapiBuildError {
  const needed = relation === 'article' ? `article の find と ${PERMISSION_HINT}` : PERMISSION_HINT;
  return new StrapiBuildError(
    `企画（content-plan）の応答に ${relation} がありません。STRAPI_API_TOKEN に ${needed} の権限があるかを確かめてください。`,
  );
}

async function fetchIntents(): Promise<Map<string, SearchIntent>> {
  const latest = new Map<string, { intent: SearchIntent; updatedAt: number }>();
  for (let page = 1; ; page++) {
    const response = await strapiGet<ListResponse>(`content-plans?${QUERY}&${encodeURIComponent('pagination[page]')}=${page}`, {
      permissionHint: PERMISSION_HINT,
    });
    if (!Array.isArray(response.data) || !response.meta?.pagination) {
      throw new StrapiBuildError('企画（content-plan）の一覧の応答の形が想定と違います。');
    }
    for (const plan of response.data) {
      if (plan.article === undefined) throw missingRelation('article');
      const documentId = plan.article?.documentId;
      if (!documentId) continue;
      if (plan.keyword === undefined) throw missingRelation('keyword');
      const updatedAt = Date.parse(plan.updatedAt ?? '') || 0;
      const current = latest.get(documentId);
      if (current) {
        console.warn(`[blog] 記事（documentId: ${documentId}）に企画が 2 つ以上あります。updatedAt の新しい方の検索意図を使います。`);
        if (current.updatedAt >= updatedAt) continue;
      }
      latest.set(documentId, { intent: INTENT_BY_CODE[plan.keyword?.intent_code ?? ''] ?? 'latent', updatedAt });
    }
    if (page >= response.meta.pagination.pageCount) break;
  }
  return new Map([...latest].map(([documentId, { intent }]) => [documentId, intent]));
}

let cache: Promise<Map<string, SearchIntent>> | null = null;

/** 記事の documentId → 検索意図。ビルドでは 1 回のビルドで 1 度だけ取得する */
export function fetchIntentByArticle(): Promise<Map<string, SearchIntent>> {
  // dev サーバーでは表示のたびに取り直す（getAllArticles と同じ）
  if (import.meta.env.DEV) return fetchIntents();
  cache ??= fetchIntents();
  return cache;
}
