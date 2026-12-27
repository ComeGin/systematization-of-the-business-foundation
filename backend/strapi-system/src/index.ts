import { AsyncLocalStorage } from 'node:async_hooks';

import type { Core } from '@strapi/strapi';
import type { Event } from '@strapi/database';

import { capturePostHogEvent, shutdownPostHog } from './posthog';
import { lockDownEndUserAuth } from './users-permissions-lockdown';

const POSTHOG_DISTINCT_ID = 'strapi_cms';
const ARTICLE_UID = 'api::article.article';

// Strapi 5 の unpublish は公開版の行を削除し（entries.delete）、記事の削除は下書きと公開版の行を
// 1 行ずつ削除する。どちらも DB のライフサイクルには行ごとの afterDelete として現れるため、そのままでは
// 非公開化が article_deleted になり、削除は article_deleted が 2 件出る。
// Document Service のミドルウェアが unpublish と delete を 1 操作 1 件として送り、その最中の
// afterDelete は送らない。この印がある間は afterDelete を送らず、無いとき（Document Service を通らない
// DB の直接の削除など）だけ保険として送る。印には操作の名前（context.action）を入れる
// （初回の公開日を書く間だけは、下の FIRST_PUBLISHED_AT_SCOPE を入れる）。
const documentOperationScope = new AsyncLocalStorage<string>();

// 初回の公開日を下書きの行に直接書く間の印。この書き込みは公開の準備で記事の編集ではないので、
// その afterUpdate（article_updated）は送らない。
const FIRST_PUBLISHED_AT_SCOPE = 'first_published_at';

const DOCUMENT_OPERATION_EVENTS: Record<string, string> = {
  unpublish: 'article_unpublished',
  delete: 'article_deleted',
};

// 行を置き換えるだけで記事は消えない操作。publish は古い公開版の行を消してから作り直し（公開し直し）、
// discardDraft は古い下書きの行を消してから公開版から作り直す。update（status=published）は内部で publish を呼ぶ。
// どれも afterDelete が出るが article_deleted ではないので、印の中で実行してイベントは送らない
// （公開は afterCreate の article_published が送る）。discardDraft の作り直しの afterCreate も、新しい記事ではないので
// article_created を送らない（下書きを公開版に戻すだけで、公開サイトに出る内容は変わらない）。
const ROW_REPLACING_ACTIONS = new Set(['publish', 'discardDraft', 'update']);

const getArticleProperties = (event: Event) => {
  const data = (event.params.data ?? {}) as Record<string, unknown>;
  const result = (event.result ?? {}) as Record<string, unknown>;
  const where = (event.params.where ?? {}) as Record<string, unknown>;

  return {
    content_type: 'article',
    document_id: result.documentId ?? where.documentId ?? result.id ?? where.id,
    locale: result.locale ?? data.locale,
    $process_person_profile: false,
  };
};

const captureArticleEvent = (eventName: string, event: Event) =>
  capturePostHogEvent(POSTHOG_DISTINCT_ID, eventName, getArticleProperties(event));

type FirstPublishedAtParams = { documentId: string; status?: string; data?: Record<string, unknown> };

// 初回の公開日（first_published_at）は、公開のときに空なら埋め、埋まっていれば変えない。
// publishedAt は公開し直すたびに変わるため、公開サイトは記事の公開日にこの値を使う。
// すでにある記事を公開する操作（publish と、status: 'published' の update）の前に呼ぶ。作成と同時の公開と複製は、
// 下の register のミドルウェアがこの関数を使わずに扱う。
async function fillFirstPublishedAt(strapi: Core.Strapi, params: FirstPublishedAtParams): Promise<void> {
  const { documentId, data } = params;

  // 渡された値はそのまま使う（既存の記事に、今の publishedAt を写して付け直すときに渡す）
  if (data?.first_published_at) {
    return;
  }

  const read = (status: 'draft' | 'published') =>
    strapi.documents(ARTICLE_UID).findOne({ documentId, status, fields: ['first_published_at'] });
  const draft = await read('draft');

  // 下書きに値があり、data で空にもされないなら、そのまま公開版に写る
  if (draft?.first_published_at && data?.first_published_at === undefined) {
    return;
  }

  // 公開版は下書きから作り直されるので、下書きが空なら公開版の値を下書きに写す（写さないと消える）。
  // どちらにも無ければ、今が初回の公開
  const value =
    draft?.first_published_at || (await read('published'))?.first_published_at || new Date().toISOString();

  // update（status: 'published'）は、data を下書きに書いてから内部で公開する（この内部の公開は
  // ミドルウェアを通らない）。data に入れるだけで、下書きと公開版の両方に載る。
  if (data) {
    params.data = { ...data, first_published_at: value };
    return;
  }

  // publish は data を持たず、下書きの行を写して公開版を作るので、公開の前に下書きの行に書く。
  // ドキュメントサービスは通さない（ミドルウェアが入れ子になるのを避ける）。db の更新でも updatedAt は
  // 今の時刻になるが、公開版は下書きの値を写すので、管理画面で「Modified」にはならない。
  if (draft) {
    await documentOperationScope.run(FIRST_PUBLISHED_AT_SCOPE, async () => {
      await strapi.db.query(ARTICLE_UID).update({ where: { id: draft.id }, data: { first_published_at: value } });
    });
  }
}

export default {
  /**
   * An asynchronous register function that runs before
   * your application is initialized.
   *
   * This gives you an opportunity to extend code.
   */
  register({ strapi }: { strapi: Core.Strapi }) {
    // 初回の公開日のミドルウェア。公開の操作（管理画面の Publish・MCP・REST のどれでも）の前に値を埋め、
    // 複製（clone）では写される値を空にする。
    strapi.documents.use(async (context, next) => {
      if (context.uid !== ARTICLE_UID) {
        return next();
      }

      const params = context.params as FirstPublishedAtParams;

      if (context.action === 'publish' || (context.action === 'update' && params.status === 'published')) {
        await fillFirstPublishedAt(strapi, params);
      } else if (context.action === 'create' && params.status === 'published') {
        // 作成と同時の公開（REST の POST の既定）は、内部の公開がミドルウェアを通らない。新しい記事なので、
        // 既存の版は読まずに data に入れる
        if (!params.data?.first_published_at) {
          params.data = { ...params.data, first_published_at: new Date().toISOString() };
        }
      } else if (context.action === 'clone') {
        // 複製は元の記事の値を写すので、新しい記事に古い公開日が付かないように空にする
        // （clone は元の値に params.data を重ねる。null も上書きになる）
        params.data = { ...params.data, first_published_at: null };
      }

      return next();
    });

    // 非公開化（BA-05 では承認が要る操作）を通常の更新・削除と区別して送る（DD-04 の 2.4 の穴 1）。
    // あわせて、削除を documentId ごとに 1 件だけ送る。
    strapi.documents.use(async (context, next) => {
      if (context.uid !== ARTICLE_UID) {
        return next();
      }

      if (ROW_REPLACING_ACTIONS.has(context.action)) {
        return documentOperationScope.run(context.action, next);
      }

      const eventName = DOCUMENT_OPERATION_EVENTS[context.action];

      if (!eventName) {
        return next();
      }

      const result = await documentOperationScope.run(context.action, next);
      const operated = result as { documentId?: string; entries?: Array<{ locale?: string | null }> } | null;
      const params = (context.params ?? {}) as { documentId?: string; locale?: string };
      const entries = operated?.entries ?? [];

      // 公開版が無く何も非公開化しなかった呼び出しや、対象が無かった削除は、イベントにしない。
      if (entries.length > 0) {
        await capturePostHogEvent(POSTHOG_DISTINCT_ID, eventName, {
          content_type: 'article',
          document_id: operated?.documentId ?? params.documentId,
          locale: entries[0]?.locale ?? params.locale,
          $process_person_profile: false,
        });
      }

      return result;
    });
  },

  /**
   * An asynchronous bootstrap function that runs before
   * your application gets started.
   *
   * This gives you an opportunity to set up your data model,
   * run jobs, or perform some special logic.
   */
  bootstrap({ strapi }: { strapi: Core.Strapi }) {
    strapi.db.lifecycles.subscribe({
      models: [ARTICLE_UID],
      async afterCreate(event) {
        if (documentOperationScope.getStore() === 'discardDraft') {
          return;
        }

        const data = (event.params.data ?? {}) as Record<string, unknown>;

        await captureArticleEvent(data.publishedAt ? 'article_published' : 'article_created', event);
      },
      async afterUpdate(event) {
        if (documentOperationScope.getStore() === FIRST_PUBLISHED_AT_SCOPE) {
          return;
        }

        const data = (event.params.data ?? {}) as Record<string, unknown>;

        if ('publishedAt' in data && data.publishedAt) {
          await captureArticleEvent('article_published', event);
          return;
        }

        await captureArticleEvent('article_updated', event);
      },
      async afterDelete(event) {
        if (documentOperationScope.getStore()) {
          return;
        }

        await captureArticleEvent('article_deleted', event);
      },
    });

    // エンドユーザーの登録と Public ロールの権限を止める（起動のたびに冪等に。src/users-permissions-lockdown.ts）
    return lockDownEndUserAuth(strapi);
  },

  async destroy() {
    await shutdownPostHog();
  },
};
