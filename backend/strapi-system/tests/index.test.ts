import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/posthog', () => ({
  capturePostHogEvent: vi.fn(async () => {}),
  shutdownPostHog: vi.fn(async () => {}),
}));

vi.mock('../src/users-permissions-lockdown', () => ({
  lockDownEndUserAuth: vi.fn(async () => {}),
}));

import app from '../src/index';
import { capturePostHogEvent, shutdownPostHog } from '../src/posthog';
import { lockDownEndUserAuth } from '../src/users-permissions-lockdown';

const ARTICLE_UID = 'api::article.article';

type Lifecycle = (event: unknown) => Promise<void>;
type Subscriber = {
  models: string[];
  afterCreate: Lifecycle;
  afterUpdate: Lifecycle;
  afterDelete: Lifecycle;
};
type DocumentMiddleware = (
  context: { uid: string; action: string; params?: Record<string, unknown> },
  next: () => Promise<unknown>
) => Promise<unknown>;
type App = typeof app;

type Version = { id: number; documentId: string; first_published_at?: string | null } | null;

// strapi の偽物。db.lifecycles.subscribe と documents.use に渡されたものを記録し、
// 記事の下書き・公開版の読み取り（documents().findOne）と下書きの行の書き込み（db.query().update）を差し替えられる
const createFakeStrapi = () => {
  const subscribers: Subscriber[] = [];
  const documentMiddlewares: DocumentMiddleware[] = [];
  const findOne = vi.fn(async (_args: { documentId?: string; status: string }): Promise<Version> => null);
  const update = vi.fn(async (_args: unknown): Promise<unknown> => ({}));
  const documents = vi.fn((_uid: string) => ({ findOne }));
  const query = vi.fn((_uid: string) => ({ update }));
  const strapi = {
    db: { lifecycles: { subscribe: vi.fn((s: Subscriber) => subscribers.push(s)) }, query },
    documents: Object.assign(documents, { use: vi.fn((m: DocumentMiddleware) => documentMiddlewares.push(m)) }),
  };
  return { strapi, subscribers, documentMiddlewares, findOne, update, query };
};

const setup = (target: App = app): { subscriber: Subscriber; middleware: DocumentMiddleware } => {
  const fake = createFakeStrapi();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  target.register({ strapi: fake.strapi as any });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  target.bootstrap({ strapi: fake.strapi as any });
  // register は初回の公開日のミドルウェア、PostHog のミドルウェアの順に登録する
  return { subscriber: fake.subscribers[0], middleware: fake.documentMiddlewares[1] };
};

const lifecycleEvent = ({
  data,
  where,
  result,
}: {
  data?: Record<string, unknown>;
  where?: Record<string, unknown>;
  result?: Record<string, unknown>;
}) => ({ params: { data, where }, result });

const capture = vi.mocked(capturePostHogEvent);
const shutdown = vi.mocked(shutdownPostHog);

beforeEach(() => {
  capture.mockClear();
  shutdown.mockClear();
});

describe('bootstrap: 記事のライフサイクルの購読', () => {
  describe('正常系', () => {
    it('api::article.article だけを購読する', () => {
      const { subscriber } = setup();

      expect(subscriber.models).toEqual([ARTICLE_UID]);
    });

    it('publishedAt の無い作成は article_created を送る', async () => {
      const { subscriber } = setup();

      await subscriber.afterCreate(
        lifecycleEvent({ data: { title: 't' }, result: { id: 1, documentId: 'doc1', locale: 'ja-JP' } })
      );

      expect(capture).toHaveBeenCalledTimes(1);
      expect(capture).toHaveBeenCalledWith('strapi_cms', 'article_created', {
        content_type: 'article',
        document_id: 'doc1',
        locale: 'ja-JP',
        $process_person_profile: false,
      });
    });

    it('publishedAt 付きの作成（公開版の行の作成）は article_published を送る', async () => {
      const { subscriber } = setup();

      await subscriber.afterCreate(
        lifecycleEvent({ data: { publishedAt: '2026-10-05T00:00:00Z' }, result: { documentId: 'doc1' } })
      );

      expect(capture).toHaveBeenCalledWith('strapi_cms', 'article_published', expect.any(Object));
    });

    it('publishedAt を値ありで更新すると article_published を送る', async () => {
      const { subscriber } = setup();

      await subscriber.afterUpdate(
        lifecycleEvent({ data: { publishedAt: '2026-10-05T00:00:00Z' }, result: { documentId: 'doc1' } })
      );

      expect(capture).toHaveBeenCalledTimes(1);
      expect(capture).toHaveBeenCalledWith('strapi_cms', 'article_published', expect.any(Object));
    });

    it('publishedAt を null にする更新は article_updated として送る', async () => {
      const { subscriber } = setup();

      await subscriber.afterUpdate(lifecycleEvent({ data: { publishedAt: null }, result: { documentId: 'doc1' } }));

      expect(capture).toHaveBeenCalledWith('strapi_cms', 'article_updated', expect.any(Object));
    });

    it('publishedAt を含まない更新は article_updated を送る', async () => {
      const { subscriber } = setup();

      await subscriber.afterUpdate(lifecycleEvent({ data: { title: 'new' }, result: { documentId: 'doc1' } }));

      expect(capture).toHaveBeenCalledTimes(1);
      expect(capture).toHaveBeenCalledWith('strapi_cms', 'article_updated', expect.any(Object));
    });

    it('空入力: publishedAt が空文字の作成・更新は公開として扱わない', async () => {
      const { subscriber } = setup();

      await subscriber.afterCreate(lifecycleEvent({ data: { publishedAt: '' }, result: { documentId: 'doc1' } }));
      await subscriber.afterUpdate(lifecycleEvent({ data: { publishedAt: '' }, result: { documentId: 'doc1' } }));

      expect(capture.mock.calls.map(([, name]) => name)).toEqual(['article_created', 'article_updated']);
    });

    it('どのイベントも $process_person_profile: false を付け、person を作らない', async () => {
      const { subscriber } = setup();

      await subscriber.afterCreate(lifecycleEvent({ result: { documentId: 'a' } }));
      await subscriber.afterUpdate(lifecycleEvent({ result: { documentId: 'a' } }));
      await subscriber.afterDelete(lifecycleEvent({ result: { documentId: 'a' } }));

      expect(capture).toHaveBeenCalledTimes(3);
      for (const [, , properties] of capture.mock.calls) {
        expect(properties).toMatchObject({ $process_person_profile: false });
      }
    });

    it('記事の本文・タイトルなどの値はイベントに載せない', async () => {
      const { subscriber } = setup();

      await subscriber.afterCreate(
        lifecycleEvent({
          data: { title: '社外秘のタイトル', blocks: [{ body: '本文' }] },
          result: { documentId: 'doc1', title: '社外秘のタイトル' },
        })
      );

      expect(Object.keys(capture.mock.calls[0][2]).sort()).toEqual(
        ['$process_person_profile', 'content_type', 'document_id', 'locale'].sort()
      );
    });
  });

  describe('異常系', () => {
    it('サーバ: PostHog への送信が失敗したときは、その例外を Strapi のライフサイクルへ返す', async () => {
      // 実際の capturePostHogEvent は flush の失敗を握りつぶすため、ここまで届くのは想定外の失敗だけ
      // （失敗を握りつぶすことの確認は、このファイルの末尾の「PostHog の送信の失敗」で行う）
      const { subscriber } = setup();
      const error = new Error('unexpected');
      capture.mockRejectedValueOnce(error);

      await expect(subscriber.afterCreate(lifecycleEvent({ result: { documentId: 'a' } }))).rejects.toBe(error);
    });
  });
});

describe('bootstrap: エンドユーザーの認証を止める', () => {
  describe('正常系', () => {
    it('起動のたびに lockDownEndUserAuth を strapi で呼び、その完了を bootstrap の戻り値で待たせる', async () => {
      const lockDown = vi.mocked(lockDownEndUserAuth);
      lockDown.mockClear();
      const fake = createFakeStrapi();

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await app.bootstrap({ strapi: fake.strapi as any });

      expect(lockDown).toHaveBeenCalledTimes(1);
      expect(lockDown).toHaveBeenCalledWith(fake.strapi);
      // 記事の購読はその前に済んでいる
      expect(fake.subscribers).toHaveLength(1);
    });
  });

  describe('異常系', () => {
    it('サーバ: 止める処理が失敗（DB の例外）したら bootstrap も失敗させる（開いたまま起動しない）', async () => {
      const error = new Error('db failure');
      vi.mocked(lockDownEndUserAuth).mockRejectedValueOnce(error);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await expect(app.bootstrap({ strapi: createFakeStrapi().strapi as any })).rejects.toBe(error);
    });
  });
});

describe('bootstrap: イベントのプロパティの取り出し', () => {
  describe('正常系', () => {
    it('result に documentId が無ければ where.documentId を使う', async () => {
      const { subscriber } = setup();

      await subscriber.afterUpdate(lifecycleEvent({ where: { documentId: 'from-where' }, result: {} }));

      expect(capture.mock.calls[0][2]).toMatchObject({ document_id: 'from-where' });
    });

    it('documentId がどちらにも無ければ result.id、次に where.id を使う', async () => {
      const { subscriber } = setup();

      await subscriber.afterUpdate(lifecycleEvent({ where: { id: 9 }, result: { id: 7 } }));
      await subscriber.afterDelete(lifecycleEvent({ where: { id: 9 } }));

      expect(capture.mock.calls[0][2]).toMatchObject({ document_id: 7 });
      expect(capture.mock.calls[1][2]).toMatchObject({ document_id: 9 });
    });

    it('result に locale が無ければ data.locale を使う', async () => {
      const { subscriber } = setup();

      await subscriber.afterCreate(lifecycleEvent({ data: { locale: 'en' }, result: { documentId: 'd' } }));

      expect(capture.mock.calls[0][2]).toMatchObject({ locale: 'en' });
    });

    it('空入力: params.data と result が無くても例外にならない', async () => {
      const { subscriber } = setup();

      await subscriber.afterCreate({ params: {} });

      expect(capture).toHaveBeenCalledWith('strapi_cms', 'article_created', {
        content_type: 'article',
        document_id: undefined,
        locale: undefined,
        $process_person_profile: false,
      });
    });

    it('空入力: params の data・where と result が空オブジェクトの更新・削除も document_id なしで送る', async () => {
      const { subscriber } = setup();

      await subscriber.afterUpdate(lifecycleEvent({ data: {}, where: {}, result: {} }));
      await subscriber.afterDelete({ params: {} });

      expect(capture.mock.calls.map(([, name, properties]) => [name, properties.document_id])).toEqual([
        ['article_updated', undefined],
        ['article_deleted', undefined],
      ]);
    });
  });
});

describe('bootstrap: afterDelete', () => {
  describe('正常系', () => {
    it('Document Service を通らない削除では article_deleted を送る（保険）', async () => {
      const { subscriber } = setup();

      await subscriber.afterDelete(lifecycleEvent({ result: { documentId: 'doc1', locale: 'ja-JP' } }));

      expect(capture).toHaveBeenCalledWith('strapi_cms', 'article_deleted', {
        content_type: 'article',
        document_id: 'doc1',
        locale: 'ja-JP',
        $process_person_profile: false,
      });
    });
  });
});

describe('register: Document Service のミドルウェア', () => {
  describe('正常系', () => {
    it('記事以外の操作はそのまま next に渡し、何も送らない', async () => {
      const { middleware } = setup();
      const next = vi.fn(async () => ({ documentId: 'x', entries: [{}] }));

      const result = await middleware({ uid: 'api::category.category', action: 'delete' }, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ documentId: 'x', entries: [{}] });
      expect(capture).not.toHaveBeenCalled();
    });

    it('記事でも unpublish・delete 以外の操作は何も送らない', async () => {
      const { middleware } = setup();
      const next = vi.fn(async () => ({ documentId: 'x', entries: [{}] }));

      await middleware({ uid: ARTICLE_UID, action: 'update' }, next);
      await middleware({ uid: ARTICLE_UID, action: 'publish' }, next);

      expect(next).toHaveBeenCalledTimes(2);
      expect(capture).not.toHaveBeenCalled();
    });

    it('unpublish は article_unpublished を 1 件送り、その最中の afterDelete は送らない', async () => {
      const { subscriber, middleware } = setup();
      const operated = { documentId: 'doc1', entries: [{ locale: 'ja-JP' }] };
      const next = vi.fn(async () => {
        // 公開版の行の削除が DB のライフサイクルに afterDelete として現れる
        await subscriber.afterDelete(lifecycleEvent({ result: { documentId: 'doc1' } }));
        return operated;
      });

      const result = await middleware({ uid: ARTICLE_UID, action: 'unpublish', params: {} }, next);

      expect(result).toBe(operated);
      expect(capture).toHaveBeenCalledTimes(1);
      expect(capture).toHaveBeenCalledWith('strapi_cms', 'article_unpublished', {
        content_type: 'article',
        document_id: 'doc1',
        locale: 'ja-JP',
        $process_person_profile: false,
      });
    });

    it('delete は下書きと公開版の 2 行の afterDelete があっても article_deleted を 1 件だけ送る', async () => {
      const { subscriber, middleware } = setup();
      const next = vi.fn(async () => {
        await subscriber.afterDelete(lifecycleEvent({ result: { documentId: 'doc1' } }));
        await subscriber.afterDelete(lifecycleEvent({ result: { documentId: 'doc1' } }));
        return { documentId: 'doc1', entries: [{ locale: 'ja-JP' }, { locale: 'ja-JP' }] };
      });

      await middleware({ uid: ARTICLE_UID, action: 'delete', params: {} }, next);

      expect(capture).toHaveBeenCalledTimes(1);
      expect(capture).toHaveBeenCalledWith('strapi_cms', 'article_deleted', expect.any(Object));
    });

    it.each(['publish', 'discardDraft', 'update'])(
      '%s の最中の afterDelete（古い版の行の置き換え）は article_deleted にせず、ミドルウェアも何も送らない',
      async (action) => {
        const { subscriber, middleware } = setup();
        const operated = { documentId: 'doc1', entries: [{ locale: 'ja-JP' }] };
        const next = vi.fn(async () => {
          await subscriber.afterDelete(lifecycleEvent({ result: { documentId: 'doc1' } }));
          return operated;
        });

        const result = await middleware({ uid: ARTICLE_UID, action, params: {} }, next);

        expect(result).toBe(operated);
        expect(next).toHaveBeenCalledTimes(1);
        expect(capture).not.toHaveBeenCalled();
      }
    );

    it('discardDraft の最中の作成（公開版から下書きを作り直す行）は article_created を送らない', async () => {
      const { subscriber, middleware } = setup();
      const next = vi.fn(async () => {
        await subscriber.afterDelete(lifecycleEvent({ result: { documentId: 'doc1' } }));
        await subscriber.afterCreate(lifecycleEvent({ data: { publishedAt: null }, result: { documentId: 'doc1' } }));
        return { documentId: 'doc1', entries: [{}] };
      });

      await middleware({ uid: ARTICLE_UID, action: 'discardDraft', params: {} }, next);

      expect(capture).not.toHaveBeenCalled();
    });

    it('discardDraft が終わった後の作成は、再び article_created を送る（印が残らない）', async () => {
      const { subscriber, middleware } = setup();

      await middleware({ uid: ARTICLE_UID, action: 'discardDraft' }, async () => ({ entries: [] }));
      await subscriber.afterCreate(lifecycleEvent({ result: { documentId: 'doc2' } }));

      expect(capture.mock.calls.map(([, name]) => name)).toEqual(['article_created']);
    });

    it('公開し直し（publish）は古い公開版の削除を送らず、新しい公開版の作成の article_published だけを送る', async () => {
      const { subscriber, middleware } = setup();
      const next = vi.fn(async () => {
        await subscriber.afterDelete(lifecycleEvent({ result: { documentId: 'doc1' } }));
        await subscriber.afterCreate(
          lifecycleEvent({ data: { publishedAt: '2026-10-07T00:00:00Z' }, result: { documentId: 'doc1' } })
        );
        return { documentId: 'doc1', entries: [{}] };
      });

      await middleware({ uid: ARTICLE_UID, action: 'publish', params: {} }, next);

      expect(capture.mock.calls.map(([, name]) => name)).toEqual(['article_published']);
    });

    it('ミドルウェアの操作が終わった後の afterDelete は再び送る', async () => {
      const { subscriber, middleware } = setup();

      await middleware({ uid: ARTICLE_UID, action: 'delete' }, async () => ({ documentId: 'a', entries: [] }));
      await subscriber.afterDelete(lifecycleEvent({ result: { documentId: 'b' } }));

      expect(capture).toHaveBeenCalledTimes(1);
      expect(capture).toHaveBeenCalledWith('strapi_cms', 'article_deleted', expect.objectContaining({ document_id: 'b' }));
    });

    it('空入力: 対象が無かった（entries が空の）操作はイベントにしない', async () => {
      const { middleware } = setup();
      const operated = { documentId: 'doc1', entries: [] };

      const result = await middleware({ uid: ARTICLE_UID, action: 'unpublish' }, async () => operated);

      expect(result).toBe(operated);
      expect(capture).not.toHaveBeenCalled();
    });

    it('空入力: 結果が null の操作はイベントにしない', async () => {
      const { middleware } = setup();

      const result = await middleware({ uid: ARTICLE_UID, action: 'delete' }, async () => null);

      expect(result).toBeNull();
      expect(capture).not.toHaveBeenCalled();
    });

    it('空入力: 結果が空オブジェクト（entries が無い）の操作はイベントにしない', async () => {
      const { middleware } = setup();

      const result = await middleware({ uid: ARTICLE_UID, action: 'delete' }, async () => ({}));

      expect(result).toEqual({});
      expect(capture).not.toHaveBeenCalled();
    });

    it('空入力: uid と action が空文字の操作はそのまま next に渡し、何も送らない', async () => {
      const { middleware } = setup();
      const next = vi.fn(async () => ({ entries: [{}] }));

      await middleware({ uid: '', action: '' }, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(capture).not.toHaveBeenCalled();
    });

    it('結果に documentId・locale が無ければ params の値を使う', async () => {
      const { middleware } = setup();

      await middleware(
        { uid: ARTICLE_UID, action: 'delete', params: { documentId: 'from-params', locale: 'en' } },
        async () => ({ entries: [{ locale: null }] })
      );

      expect(capture).toHaveBeenCalledWith('strapi_cms', 'article_deleted', {
        content_type: 'article',
        document_id: 'from-params',
        locale: 'en',
        $process_person_profile: false,
      });
    });

    it('空入力: params が無く結果にも documentId が無いときは document_id なしで送る', async () => {
      const { middleware } = setup();

      await middleware({ uid: ARTICLE_UID, action: 'unpublish' }, async () => ({ entries: [{}] }));

      expect(capture).toHaveBeenCalledWith('strapi_cms', 'article_unpublished', {
        content_type: 'article',
        document_id: undefined,
        locale: undefined,
        $process_person_profile: false,
      });
    });
  });

  describe('異常系', () => {
    it('サーバ: next が失敗（DB の例外）したときはイベントを送らずに例外をそのまま返す', async () => {
      const { middleware } = setup();
      const error = new Error('db failure');

      await expect(
        middleware({ uid: ARTICLE_UID, action: 'delete' }, async () => {
          throw error;
        })
      ).rejects.toBe(error);
      expect(capture).not.toHaveBeenCalled();
    });

    it('サーバ: next が途中で失敗しても、その後の afterDelete は再び送る（印が残らない）', async () => {
      const { subscriber, middleware } = setup();

      await expect(
        middleware({ uid: ARTICLE_UID, action: 'delete' }, async () => {
          // 1 行目の削除の後で 2 行目の削除が失敗した
          await subscriber.afterDelete(lifecycleEvent({ result: { documentId: 'doc1' } }));
          throw Object.assign(new Error('connection terminated unexpectedly'), { code: '57P01' });
        })
      ).rejects.toThrow('connection terminated unexpectedly');
      await subscriber.afterDelete(lifecycleEvent({ result: { documentId: 'other' } }));

      expect(capture).toHaveBeenCalledTimes(1);
      expect(capture).toHaveBeenCalledWith('strapi_cms', 'article_deleted', expect.objectContaining({ document_id: 'other' }));
    });

    it('サーバ: PostHog への送信が失敗したときは、その例外を Document Service へ返す', async () => {
      // 実際の capturePostHogEvent は flush の失敗を握りつぶす（このファイルの末尾で確認する）
      const { middleware } = setup();
      const error = new Error('unexpected');
      capture.mockRejectedValueOnce(error);

      await expect(
        middleware({ uid: ARTICLE_UID, action: 'unpublish' }, async () => ({ documentId: 'd', entries: [{}] }))
      ).rejects.toBe(error);
    });
  });
});

describe('first_published_at', () => {
  const NOW = '2026-12-27T03:00:00.000Z';
  const FIRST = '2026-10-01T00:00:00.000Z';

  // 下書きと公開版の中身を決めて、初回の公開日のミドルウェアを取り出す
  const setupFirstPublished = ({ draft, published }: { draft?: Version; published?: Version } = {}) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    const fake = createFakeStrapi();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    app.register({ strapi: fake.strapi as any });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    app.bootstrap({ strapi: fake.strapi as any });
    fake.findOne.mockImplementation(async ({ status }) =>
      status === 'draft'
        ? draft === undefined
          ? { id: 10, documentId: 'doc1', first_published_at: null }
          : draft
        : (published ?? null)
    );
    return { ...fake, middleware: fake.documentMiddlewares[0], subscriber: fake.subscribers[0] };
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  const publishContext = () => ({ uid: ARTICLE_UID, action: 'publish', params: { documentId: 'doc1' } });
  const updateContext = (params: Record<string, unknown>) => ({
    uid: ARTICLE_UID,
    action: 'update',
    params: { documentId: 'doc1', ...params },
  });

  describe('正常系', () => {
    it('publish で下書きも公開版も空なら、下書きに今の時刻を書く', async () => {
      const { middleware, findOne, query, update } = setupFirstPublished();
      const next = vi.fn(async () => {
        // 公開（next）の時点で下書きに書き終わっている
        expect(update).toHaveBeenCalledTimes(1);
        return 'result';
      });

      await expect(middleware(publishContext(), next)).resolves.toBe('result');

      expect(findOne.mock.calls.map(([args]) => args)).toEqual([
        { documentId: 'doc1', status: 'draft', fields: ['first_published_at'] },
        { documentId: 'doc1', status: 'published', fields: ['first_published_at'] },
      ]);
      expect(query).toHaveBeenCalledWith(ARTICLE_UID);
      expect(update).toHaveBeenCalledWith({ where: { id: 10 }, data: { first_published_at: NOW } });
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('publish で下書きが空で公開版に値があれば、公開版の値を下書きに写す', async () => {
      const { middleware, update } = setupFirstPublished({
        published: { id: 11, documentId: 'doc1', first_published_at: FIRST },
      });
      const next = vi.fn(async () => {
        expect(update).toHaveBeenCalledTimes(1);
        return null;
      });

      await middleware(publishContext(), next);

      expect(update).toHaveBeenCalledWith({ where: { id: 10 }, data: { first_published_at: FIRST } });
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('publish で下書きに値があれば書かない', async () => {
      const { middleware, update } = setupFirstPublished({
        draft: { id: 10, documentId: 'doc1', first_published_at: FIRST },
      });

      await middleware(publishContext(), async () => null);

      expect(update).not.toHaveBeenCalled();
    });

    it('下書きへの書き込みで起きる afterUpdate は送らず、その後の更新は article_updated を送る', async () => {
      const { middleware, subscriber, update } = setupFirstPublished();
      update.mockImplementationOnce(async () => {
        // db の更新は DB のライフサイクルに afterUpdate として現れる
        await subscriber.afterUpdate(
          lifecycleEvent({ data: { first_published_at: NOW }, result: { documentId: 'doc1' } })
        );
        return {};
      });

      await middleware(publishContext(), async () => null);

      expect(capture).not.toHaveBeenCalled();

      await subscriber.afterUpdate(lifecycleEvent({ data: { title: 'new' }, result: { documentId: 'doc1' } }));

      expect(capture.mock.calls.map(([, name]) => name)).toEqual(['article_updated']);
    });

    it("update（status: 'published'）で空なら data に入れる", async () => {
      const { middleware, update } = setupFirstPublished();
      const context = updateContext({ status: 'published', data: { title: 't' } });

      await middleware(context, async () => null);

      expect(context.params).toMatchObject({ data: { title: 't', first_published_at: NOW } });
      expect(update).not.toHaveBeenCalled();
    });

    it("update（status: 'published'）で下書きが空で公開版に値があれば、公開版の値を data に入れる", async () => {
      const { middleware, update } = setupFirstPublished({
        published: { id: 11, documentId: 'doc1', first_published_at: FIRST },
      });
      const context = updateContext({ status: 'published', data: { title: 't' } });

      await middleware(context, async () => null);

      expect(context.params).toMatchObject({ data: { title: 't', first_published_at: FIRST } });
      expect(update).not.toHaveBeenCalled();
    });

    it("update（status: 'published'）で下書きに値があれば data に足さない", async () => {
      const { middleware, update } = setupFirstPublished({
        draft: { id: 10, documentId: 'doc1', first_published_at: FIRST },
      });
      const context = updateContext({ status: 'published', data: { title: 't' } });

      await middleware(context, async () => null);

      expect(context.params).not.toHaveProperty('data.first_published_at');
      expect(update).not.toHaveBeenCalled();
    });

    it("update（status: 'published'）で data に無く下書きに値があれば、公開版が空でも上書きも削除もしない（バックフィルの後の公開）", async () => {
      // バックフィルは下書きの行にだけ値を入れるので、公開版はまだ空
      const { middleware, findOne, update } = setupFirstPublished({
        draft: { id: 10, documentId: 'doc1', first_published_at: FIRST },
        published: { id: 11, documentId: 'doc1', first_published_at: null },
      });
      const context = updateContext({ status: 'published', data: { title: 't' } });
      const next = vi.fn(async () => null);

      await middleware(context, next);

      expect(context.params).toEqual({ documentId: 'doc1', status: 'published', data: { title: 't' } });
      expect(findOne.mock.calls.map(([args]) => args.status)).toEqual(['draft']);
      expect(update).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
    });

    it("空入力: update（status: 'published'）の data で空にしても、下書きの値を保つ", async () => {
      const { middleware } = setupFirstPublished({
        draft: { id: 10, documentId: 'doc1', first_published_at: FIRST },
      });

      for (const empty of [null, '']) {
        const context = updateContext({ status: 'published', data: { first_published_at: empty } });

        await middleware(context, async () => null);

        expect(context.params).toMatchObject({ data: { first_published_at: FIRST } });
      }
    });

    it("create（status: 'published'）は既存の版を読まずに、data に今の時刻を入れる", async () => {
      const { middleware, findOne, update } = setupFirstPublished();
      const context = { uid: ARTICLE_UID, action: 'create', params: { status: 'published', data: { title: 't' } } };
      const next = vi.fn(async () => 'created');

      await expect(middleware(context, next)).resolves.toBe('created');

      expect(context.params.data).toEqual({ title: 't', first_published_at: NOW });
      expect(findOne).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    });

    it("create（status: 'published'）で data.first_published_at が渡されていれば変えない", async () => {
      const { middleware } = setupFirstPublished();
      const context = {
        uid: ARTICLE_UID,
        action: 'create',
        params: { status: 'published', data: { first_published_at: FIRST } },
      };

      await middleware(context, async () => null);

      expect(context.params.data).toEqual({ first_published_at: FIRST });
    });

    it('create（下書き）では data に足さない', async () => {
      const { middleware } = setupFirstPublished();
      const noStatus = { uid: ARTICLE_UID, action: 'create', params: { data: { title: 't' } } };
      const draft = { uid: ARTICLE_UID, action: 'create', params: { status: 'draft', data: { title: 't' } } };

      await middleware(noStatus, async () => null);
      await middleware(draft, async () => null);

      expect(noStatus.params.data).toEqual({ title: 't' });
      expect(draft.params.data).toEqual({ title: 't' });
    });

    it('clone は写される値を null にし、渡された他の項目は残す', async () => {
      const { middleware, findOne } = setupFirstPublished();
      const submitted = { title: 'copy', first_published_at: FIRST };
      const context = { uid: ARTICLE_UID, action: 'clone', params: { documentId: 'doc1', data: submitted } };
      const next = vi.fn(async () => null);

      await middleware(context, next);

      expect(context.params.data).toEqual({ title: 'copy', first_published_at: null });
      // 呼び出し元のオブジェクトは書き換えない
      expect(submitted.first_published_at).toBe(FIRST);
      expect(findOne).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('空入力: data の無い clone にも first_published_at: null を入れる', async () => {
      const { middleware } = setupFirstPublished();
      const context = { uid: ARTICLE_UID, action: 'clone', params: { documentId: 'doc1' } };

      await middleware(context, async () => null);

      expect(context.params).toMatchObject({ data: { first_published_at: null } });
    });

    it("update（status: 'published'）で data.first_published_at が渡されていれば変えない", async () => {
      const { middleware, findOne, update } = setupFirstPublished();
      const context = updateContext({ status: 'published', data: { first_published_at: FIRST } });
      const next = vi.fn(async () => null);

      await middleware(context, next);

      expect(context.params).toMatchObject({ data: { first_published_at: FIRST } });
      expect(findOne).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
    });

    it("空入力: update（status: 'published'）の data.first_published_at が null なら今の時刻を入れる", async () => {
      const { middleware } = setupFirstPublished();
      const context = updateContext({ status: 'published', data: { first_published_at: null } });

      await middleware(context, async () => null);

      expect(context.params).toMatchObject({ data: { first_published_at: NOW } });
    });

    it('discardDraft・update（status 無し）では呼ばない', async () => {
      const { middleware, findOne, update } = setupFirstPublished();
      const context = updateContext({ data: { title: 't' } });
      const next = vi.fn(async () => null);

      await middleware({ uid: ARTICLE_UID, action: 'discardDraft', params: { documentId: 'doc1' } }, next);
      await middleware(context, next);
      await middleware(updateContext({ status: 'draft', data: {} }), next);

      expect(findOne).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(context.params).not.toHaveProperty('data.first_published_at');
      expect(next).toHaveBeenCalledTimes(3);
    });

    it('記事以外の uid では呼ばない', async () => {
      const { middleware, findOne, update } = setupFirstPublished();
      const next = vi.fn(async () => null);
      const uid = 'api::category.category';
      const create = { uid, action: 'create', params: { status: 'published', data: { name: 'c' } } };
      const clone = { uid, action: 'clone', params: { documentId: 'c', data: { name: 'c' } } };

      await middleware({ uid, action: 'publish', params: { documentId: 'c' } }, next);
      await middleware(create, next);
      await middleware(clone, next);

      expect(create.params.data).toEqual({ name: 'c' });
      expect(clone.params.data).toEqual({ name: 'c' });
      expect(findOne).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(3);
    });
  });

  describe('異常系', () => {
    it('入力: 存在しない documentId の publish は何も書かずに next に渡す', async () => {
      const { middleware, update } = setupFirstPublished({ draft: null });
      const next = vi.fn(async () => null);

      await middleware(publishContext(), next);

      expect(update).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('サーバ: 下書きの読み取りが失敗（DB の例外）したら公開せずに例外を返す', async () => {
      const { middleware, findOne } = setupFirstPublished();
      const error = new Error('db failure');
      findOne.mockRejectedValueOnce(error);
      const next = vi.fn(async () => null);

      await expect(middleware(publishContext(), next)).rejects.toBe(error);
      expect(next).not.toHaveBeenCalled();
    });

    it('サーバ: 公開版の読み取りが失敗（DB の例外）したら、今の時刻で上書きせずに例外を返す', async () => {
      const { middleware, findOne, update } = setupFirstPublished();
      const error = new Error('db failure');
      findOne.mockImplementation(async ({ status }) => {
        if (status === 'published') {
          throw error;
        }
        return { id: 10, documentId: 'doc1', first_published_at: null };
      });
      const next = vi.fn(async () => null);

      await expect(middleware(publishContext(), next)).rejects.toBe(error);
      expect(update).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });

    it("サーバ: create（status: 'published'）の失敗（DB の例外）はそのまま返す", async () => {
      const { middleware, findOne, update } = setupFirstPublished();
      const error = new Error('db failure');
      const context = { uid: ARTICLE_UID, action: 'create', params: { status: 'published', data: {} } };
      const next = vi.fn(async () => {
        // 失敗する作成（next）にも、初回の公開日を入れた data が渡っている
        expect(context.params.data).toEqual({ first_published_at: NOW });
        throw error;
      });

      await expect(middleware(context, next)).rejects.toBe(error);
      expect(next).toHaveBeenCalledTimes(1);
      expect(findOne).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    });

    it('サーバ: 下書きへの書き込みが失敗したら公開せずに例外を返し、印を残さない', async () => {
      const { middleware, subscriber, update } = setupFirstPublished();
      const error = new Error('db failure');
      update.mockRejectedValueOnce(error);
      const next = vi.fn(async () => null);

      await expect(middleware(publishContext(), next)).rejects.toBe(error);
      await subscriber.afterUpdate(lifecycleEvent({ result: { documentId: 'doc1' } }));

      expect(next).not.toHaveBeenCalled();
      expect(capture.mock.calls.map(([, name]) => name)).toEqual(['article_updated']);
    });
  });
});

describe('destroy', () => {
  describe('正常系', () => {
    it('PostHog のクライアントを shutdown する', async () => {
      await app.destroy();

      expect(shutdown).toHaveBeenCalledTimes(1);
    });
  });

  describe('異常系', () => {
    it('サーバ: shutdown が失敗したときは例外をそのまま返す', async () => {
      const error = new Error('network down');
      shutdown.mockRejectedValueOnce(error);

      await expect(app.destroy()).rejects.toBe(error);
    });
  });
});

// ここだけは src/posthog を偽物にせず、posthog-node だけを偽物にして、送信の失敗が記事の操作を止めないことを確かめる。
// vi.doUnmock・vi.doMock は以後の import にだけ効くため、上のテストが使う app（静的 import 済み）には影響しない
describe('bootstrap・register: PostHog の送信の失敗', () => {
  const loadAppWithFailingPostHog = async (flush: () => Promise<void>) => {
    class FailingPostHog {
      capture() {}
      captureException() {}
      flush = flush;
      async shutdown() {}
    }
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('POSTHOG_PROJECT_TOKEN', 'phc_test_token');
    vi.stubEnv('POSTHOG_HOST', 'https://posthog.example.test');
    vi.doUnmock('../src/posthog');
    vi.doMock('posthog-node', () => ({ PostHog: FailingPostHog }));
    vi.resetModules();
    return (await import('../src/index')).default;
  };

  describe('異常系', () => {
    it('サーバ: flush が 503 で失敗しても afterCreate は例外を出さない（記事の保存を止めない）', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const realApp = await loadAppWithFailingPostHog(async () => {
        throw new Error('503 Service Unavailable');
      });
      const { subscriber } = setup(realApp);

      await expect(subscriber.afterCreate(lifecycleEvent({ result: { documentId: 'a' } }))).resolves.toBeUndefined();
      // 本物の src/posthog を通ったこと（偽物の capturePostHogEvent ではログは出ない）
      expect(errorSpy).toHaveBeenCalledWith('PostHog flush failed', expect.any(Error));
      expect(capture).not.toHaveBeenCalled();
    });

    it('サーバ: flush が通信失敗でも unpublish の結果をそのまま返す', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const realApp = await loadAppWithFailingPostHog(async () => {
        throw new TypeError('fetch failed');
      });
      const { middleware } = setup(realApp);
      const operated = { documentId: 'doc1', entries: [{ locale: 'ja-JP' }] };

      await expect(middleware({ uid: ARTICLE_UID, action: 'unpublish' }, async () => operated)).resolves.toBe(operated);
      expect(errorSpy).toHaveBeenCalledWith('PostHog flush failed', expect.any(TypeError));
    });

    it('サーバ: flush が終わらなくても 5 秒で afterUpdate が終わる', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const realApp = await loadAppWithFailingPostHog(() => new Promise(() => {}));
      const { subscriber } = setup(realApp);
      vi.useFakeTimers();

      try {
        const pending = subscriber.afterUpdate(lifecycleEvent({ result: { documentId: 'a' } }));
        await vi.advanceTimersByTimeAsync(5000);

        await expect(pending).resolves.toBeUndefined();
        expect(errorSpy).toHaveBeenCalledWith('PostHog flush timed out after 5000ms');
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
