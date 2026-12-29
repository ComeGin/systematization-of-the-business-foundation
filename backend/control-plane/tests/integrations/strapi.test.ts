// 本番の Strapi の REST（src/integrations/strapi.ts）の単体テスト。2026-12-25 の変更（shared.video の populate・
// 同じファイルのブロックを二重に足さない・attachArticleVideo・uploadFile の代替テキストと大きさに応じたタイムアウト）を中心に、
// 読み取りと書き込みの主な挙動を確かめる。global fetch のモックで差し替える（実 Strapi には繋がない）。
// 2026-12-27: 書き戻すブロックの __component を先頭のキーにすること（本番の GET の応答はメディアのキーが先）と、
// 失敗の応答の Strapi の理由（StrapiRequestError）を足した。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntegrationError } from "../../src/integrations/http.js";
import { type ArticleVideoBlock, StrapiClient, StrapiRequestError } from "../../src/integrations/strapi.js";

const BASE = "https://cms.example.test";
const READ = "strapi_read_TOKEN";
const WRITE = "strapi_write_TOKEN";

let fetchMock: ReturnType<typeof vi.fn>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const calls = () => fetchMock.mock.calls as [string, RequestInit][];
const signal = () => new AbortController().signal;
const client = (writeToken: string | null = WRITE) => new StrapiClient(BASE, READ, writeToken);

/** 下書き 1 本の応答（blocks は populate 済みの形） */
function draftResponse(blocks: Record<string, unknown>[] = []) {
  return json({
    data: {
      documentId: "doc1",
      slug: "welfare",
      title: "題名",
      description: "説明",
      publishedAt: null,
      updatedAt: "2026-12-25T00:00:00.000Z",
      cover: null,
      blocks,
    },
  });
}

const VIDEO: ArticleVideoBlock = {
  fileId: 31,
  posterId: 32,
  title: "動画の題名",
  description: "動画の説明",
  transcript: "# 書き起こし\n本文",
  durationSeconds: 88,
};

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.restoreAllMocks());

describe("StrapiClient.getArticle", () => {
  describe("正常系", () => {
    it("入力: 下書きを読み取りトークンで読み、populate に cover・shared.media・shared.video の file と poster が入る", async () => {
      fetchMock.mockResolvedValue(draftResponse());
      const article = await client().getArticle("doc1", "draft", signal());
      expect(article).toMatchObject({ documentId: "doc1", slug: "welfare", cover: null, blocks: [] });
      const [url, init] = calls()[0]!;
      expect(url.startsWith(`${BASE}/api/articles/doc1?status=draft&`)).toBe(true);
      const query = decodeURIComponent(url);
      expect(query).toContain("populate[cover]=true");
      expect(query).toContain("populate[blocks][on][shared.media][populate][file]=true");
      expect(query).toContain("populate[blocks][on][shared.video][populate][file]=true");
      expect(query).toContain("populate[blocks][on][shared.video][populate][poster]=true");
      expect(init.headers).toMatchObject({ Authorization: `Bearer ${READ}` });
    });

    it("入力: documentId は URL の中でエスケープする", async () => {
      fetchMock.mockResolvedValue(draftResponse());
      await client().getArticle("a/b?c", "published", signal());
      expect(calls()[0]![0]).toContain("/api/articles/a%2Fb%3Fc?status=published&");
    });

    it("空入力: 404 なら null", async () => {
      fetchMock.mockResolvedValue(json({ error: {} }, 404));
      expect(await client().getArticle("doc1", "draft", signal())).toBeNull();
    });
  });

  describe("異常系", () => {
    it("サーバ: data が記事の形でなければ invalid_response", async () => {
      fetchMock.mockResolvedValue(json({ data: [] }));
      await expect(client().getArticle("doc1", "draft", signal())).rejects.toMatchObject({ failureClass: "invalid_response" });
    });

    it("サーバ: 403 なら permission_denied（トークンは文言に出さない）", async () => {
      fetchMock.mockResolvedValue(json({}, 403));
      const error = await client().getArticle("doc1", "draft", signal()).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(IntegrationError);
      expect(error).toMatchObject({ failureClass: "permission_denied" });
      expect(String((error as Error).message)).not.toContain(READ);
    });
  });
});

describe("StrapiClient.uploadFile", () => {
  describe("正常系", () => {
    it("入力: 書き込みトークンで POST /api/upload に multipart の files を送り、id と url を返す（再試行しない）", async () => {
      fetchMock.mockResolvedValue(json([{ id: 7, url: "/uploads/a.png", mime: "image/png" }]));
      const uploaded = await client().uploadFile({ name: "a.png", mime: "image/png", data: new Uint8Array([1, 2, 3]) }, signal());
      expect(uploaded).toEqual({ id: 7, url: "/uploads/a.png" });
      const [url, init] = calls()[0]!;
      expect(url).toBe(`${BASE}/api/upload`);
      expect(init.method).toBe("POST");
      expect(init.headers).toMatchObject({ Authorization: `Bearer ${WRITE}` });
      const form = init.body as FormData;
      const file = form.get("files") as File;
      expect(file.name).toBe("a.png");
      expect(file.type).toBe("image/png");
      expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    });

    it("入力: 代替テキストがあれば fileInfo に alternativeText として入れる", async () => {
      fetchMock.mockResolvedValue(json([{ id: 8, url: "/uploads/cover.png" }]));
      await client().uploadFile({ name: "cover.png", mime: "image/png", data: new Uint8Array([1]), alternativeText: "木と紙の模型" }, signal());
      const form = calls()[0]![1].body as FormData;
      expect(JSON.parse(String(form.get("fileInfo")))).toEqual({ alternativeText: "木と紙の模型" });
    });

    it("空入力: 代替テキストが無ければ fileInfo を送らない", async () => {
      fetchMock.mockResolvedValue(json([{ id: 9, url: "/uploads/x.zip" }]));
      await client().uploadFile({ name: "x.zip", mime: "application/zip", data: new Uint8Array([1]) }, signal());
      expect((calls()[0]![1].body as FormData).has("fileInfo")).toBe(false);
    });

    it.each([
      ["0 バイト", 0, 60_000],
      ["1 バイト（1 MB に切り上げ）", 1, 64_000],
      ["ちょうど 1 MB", 1024 * 1024, 64_000],
      ["1 MB と 1 バイト", 1024 * 1024 + 1, 68_000],
      ["50 MB（動画の上限）", 50 * 1024 * 1024, 260_000],
    ])("入力: タイムアウトは 60 秒 + 1 MB あたり 4 秒（%s → %i ms）", async (_label, size, expected) => {
      const timeout = vi.spyOn(AbortSignal, "timeout");
      fetchMock.mockResolvedValue(json([{ id: 1, url: "/u" }]));
      await client().uploadFile({ name: "v.mp4", mime: "video/mp4", data: new Uint8Array(size) }, signal());
      expect(timeout).toHaveBeenCalledWith(expected);
    });
  });

  describe("異常系", () => {
    it("空入力: 書き込みトークンが無ければ送らずに auth_failed", async () => {
      await expect(client(null).uploadFile({ name: "a.png", mime: "image/png", data: new Uint8Array([1]) }, signal())).rejects.toMatchObject({
        failureClass: "auth_failed",
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("サーバ: 403 なら permission_denied で、1 回しか送らない（二重にアップロードしない）", async () => {
      fetchMock.mockResolvedValue(json({}, 403));
      await expect(client().uploadFile({ name: "a.png", mime: "image/png", data: new Uint8Array([1]) }, signal())).rejects.toMatchObject({
        failureClass: "permission_denied",
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("サーバ: 403 に Strapi の理由が付いていれば、分類は permission_denied のまま理由を残す", async () => {
      fetchMock.mockResolvedValue(json({ data: null, error: { status: 403, name: "ForbiddenError", message: "Forbidden" } }, 403));
      const error = await client().uploadFile({ name: "a.png", mime: "image/png", data: new Uint8Array([1]) }, signal()).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(StrapiRequestError);
      expect(error).toMatchObject({ failureClass: "permission_denied", reason: "ForbiddenError: Forbidden" });
      expect(String((error as Error).message)).toBe("ファイルのアップロード: permission_denied (HTTP 403)。Strapi の理由: ForbiddenError: Forbidden");
    });

    it("サーバ: 接続できなくても再試行しない（budget 0）", async () => {
      fetchMock.mockRejectedValue(new TypeError("fetch failed"));
      await expect(client().uploadFile({ name: "a.png", mime: "image/png", data: new Uint8Array([1]) }, signal())).rejects.toMatchObject({
        failureClass: "unreachable",
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["配列でない", { id: 1, url: "/u" }],
      ["空の配列", []],
      ["id が数でない", [{ id: "1", url: "/u" }]],
    ])("サーバ: 結果が %s なら invalid_response", async (_label, body) => {
      fetchMock.mockResolvedValue(json(body));
      await expect(client().uploadFile({ name: "a.png", mime: "image/png", data: new Uint8Array([1]) }, signal())).rejects.toMatchObject({
        failureClass: "invalid_response",
      });
    });
  });
});

describe("StrapiClient.setArticleCover", () => {
  describe("正常系", () => {
    it("入力: 下書きに PUT で cover のファイル id を書く", async () => {
      fetchMock.mockResolvedValue(json({ data: {} }));
      await client().setArticleCover("doc1", 12, signal());
      const [url, init] = calls()[0]!;
      expect(url).toBe(`${BASE}/api/articles/doc1?status=draft`);
      expect(init.method).toBe("PUT");
      expect(init.headers).toMatchObject({ Authorization: `Bearer ${WRITE}`, "Content-Type": "application/json" });
      expect(JSON.parse(String(init.body))).toEqual({ data: { cover: 12 } });
    });
  });

  describe("異常系", () => {
    it("空入力: 書き込みトークンが無ければ送らずに auth_failed", async () => {
      await expect(client(null).setArticleCover("doc1", 12, signal())).rejects.toMatchObject({ failureClass: "auth_failed" });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("サーバ: 403 なら permission_denied", async () => {
      fetchMock.mockResolvedValue(json({}, 403));
      await expect(client().setArticleCover("doc1", 12, signal())).rejects.toMatchObject({ failureClass: "permission_denied" });
    });
  });
});

describe("StrapiClient.attachArticleVideo", () => {
  describe("正常系", () => {
    it("入力: 下書きを読み、既存の blocks を書き戻せる形（id を捨て、メディアはファイルの id）にして、末尾に shared.video を足して PUT する", async () => {
      // 本番の Strapi 5.53 の GET の応答と同じく、メディアのキーが __component より前にある順で返す（2026-12-27）
      fetchMock.mockResolvedValueOnce(
        draftResponse([
          { id: 1, body: "本文", __component: "shared.rich-text" },
          { id: 2, file: { id: 5, url: "/uploads/a.zip", mime: "application/zip" }, __component: "shared.media" },
          { id: 3, files: [{ id: 6, url: "/a.png" }, { id: 7, url: "/b.png" }], __component: "shared.slider" },
        ]),
      );
      fetchMock.mockResolvedValueOnce(json({ data: {} }));
      await client().attachArticleVideo("doc1", VIDEO, signal());
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(calls()[0]![0]).toContain("/api/articles/doc1?status=draft&");
      expect(calls()[0]![1].headers).toMatchObject({ Authorization: `Bearer ${READ}` });
      const [url, init] = calls()[1]!;
      expect(url).toBe(`${BASE}/api/articles/doc1?status=draft`);
      expect(init.method).toBe("PUT");
      expect(JSON.parse(String(init.body))).toEqual({
        data: {
          blocks: [
            { __component: "shared.rich-text", body: "本文" },
            { __component: "shared.media", file: 5 },
            { __component: "shared.slider", files: [6, 7] },
            {
              __component: "shared.video",
              file: 31,
              poster: 32,
              title: "動画の題名",
              description: "動画の説明",
              transcript: "# 書き起こし\n本文",
              duration_seconds: 88,
            },
          ],
        },
      });
    });

    it("入力: 書き戻すブロックはどれも __component が先頭のキー（Strapi 5.53 はメディアのキーの後の __component を Invalid key で弾く）", async () => {
      fetchMock.mockResolvedValueOnce(
        draftResponse([
          { id: 1, body: "本文", __component: "shared.rich-text" },
          { id: 2, file: { id: 5, url: "/uploads/a.zip", mime: "application/zip" }, __component: "shared.media" },
          { id: 3, files: [{ id: 6, url: "/a.png" }], __component: "shared.slider" },
          { id: 4, file: { id: 40, url: "/old.mp4", mime: "video/mp4" }, poster: { id: 41, url: "/old.jpg", mime: "image/jpeg" }, title: "古い", __component: "shared.video" },
        ]),
      );
      fetchMock.mockResolvedValueOnce(json({ data: {} }));
      await client().attachArticleVideo("doc1", VIDEO, signal());
      const blocks = JSON.parse(String(calls()[1]![1].body)).data.blocks as Record<string, unknown>[];
      expect(blocks).toHaveLength(5);
      for (const block of blocks) expect(Object.keys(block)[0]).toBe("__component");
      // 先頭に移しても、ほかのキーの順と値は変えない
      expect(Object.keys(blocks[1]!)).toEqual(["__component", "file"]);
      expect(Object.keys(blocks[3]!)).toEqual(["__component", "file", "poster", "title"]);
    });

    it("入力: 既存の shared.video（populate 済みの file・poster）も、書き戻すときはファイルの id にする（落とさない）", async () => {
      fetchMock.mockResolvedValueOnce(
        draftResponse([
          { id: 4, __component: "shared.video", file: { id: 40, url: "/old.mp4", mime: "video/mp4" }, poster: { id: 41, url: "/old.jpg", mime: "image/jpeg" }, title: "古い", duration_seconds: 10 },
        ]),
      );
      fetchMock.mockResolvedValueOnce(json({ data: {} }));
      await client().attachArticleVideo("doc1", VIDEO, signal());
      const blocks = JSON.parse(String(calls()[1]![1].body)).data.blocks;
      expect(blocks[0]).toEqual({ __component: "shared.video", file: 40, poster: 41, title: "古い", duration_seconds: 10 });
      expect(blocks[1]).toMatchObject({ __component: "shared.video", file: 31 });
    });

    it("入力: 同じ動画のファイルの shared.video が既にあれば、PUT しない（やり直しで二重にしない）", async () => {
      fetchMock.mockResolvedValueOnce(draftResponse([{ id: 4, __component: "shared.video", file: { id: 31, url: "/v.mp4" }, poster: { id: 32, url: "/p.jpg" } }]));
      await client().attachArticleVideo("doc1", VIDEO, signal());
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("入力: 同じファイル id でも種類が違うブロック（shared.media）なら、二重とみなさず足す", async () => {
      fetchMock.mockResolvedValueOnce(draftResponse([{ id: 2, __component: "shared.media", file: { id: 31, url: "/x" } }]));
      fetchMock.mockResolvedValueOnce(json({ data: {} }));
      await client().attachArticleVideo("doc1", VIDEO, signal());
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(JSON.parse(String(calls()[1]![1].body)).data.blocks).toHaveLength(2);
    });

    it("空入力: blocks が無い下書きなら、shared.video だけの blocks を PUT する", async () => {
      fetchMock.mockResolvedValueOnce(draftResponse([]));
      fetchMock.mockResolvedValueOnce(json({ data: {} }));
      await client().attachArticleVideo("doc1", VIDEO, signal());
      expect(JSON.parse(String(calls()[1]![1].body)).data.blocks).toEqual([expect.objectContaining({ __component: "shared.video", file: 31, poster: 32 })]);
    });
  });

  describe("異常系", () => {
    it("空入力: 書き込みトークンが無ければ、下書きを読む前に auth_failed", async () => {
      await expect(client(null).attachArticleVideo("doc1", VIDEO, signal())).rejects.toMatchObject({ failureClass: "auth_failed" });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("サーバ: 下書きが無い（404）なら invalid_response で、PUT しない", async () => {
      fetchMock.mockResolvedValueOnce(json({}, 404));
      const error = await client().attachArticleVideo("doc1", VIDEO, signal()).catch((e: unknown) => e);
      expect(error).toMatchObject({ failureClass: "invalid_response" });
      expect(String((error as Error).message)).toContain("動画の添付の先の下書きが見つからない");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("サーバ: PUT が 403 なら permission_denied", async () => {
      fetchMock.mockResolvedValueOnce(draftResponse([]));
      fetchMock.mockResolvedValueOnce(json({}, 403));
      await expect(client().attachArticleVideo("doc1", VIDEO, signal())).rejects.toMatchObject({ failureClass: "permission_denied" });
    });

    it("サーバ: PUT が 400 で Strapi が理由を付けたら、StrapiRequestError（invalid_response）に name と message だけを残す", async () => {
      fetchMock.mockResolvedValueOnce(draftResponse([]));
      fetchMock.mockResolvedValueOnce(
        json(
          {
            data: null,
            error: { status: 400, name: "ValidationError", message: "Invalid key __component at blocks", details: { key: "__component", path: "blocks", source: "body" } },
          },
          400,
        ),
      );
      const error = await client().attachArticleVideo("doc1", VIDEO, signal()).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(StrapiRequestError);
      expect(error).toBeInstanceOf(IntegrationError);
      expect(error).toMatchObject({ failureClass: "invalid_response", reason: "ValidationError: Invalid key __component at blocks" });
      expect(String((error as Error).message)).toBe("動画の添付: invalid_response (HTTP 400)。Strapi の理由: ValidationError: Invalid key __component at blocks");
      // details（送った値の場所など）は載せない
      expect(String((error as Error).message)).not.toContain("source");
    });

    it("サーバ: Strapi の理由の改行・制御文字は空白に潰し、200 文字で切る", async () => {
      fetchMock.mockResolvedValueOnce(draftResponse([]));
      fetchMock.mockResolvedValueOnce(json({ error: { name: "ValidationError", message: `1 行目\n2 行目\t${"あ".repeat(300)}` } }, 400));
      const error = (await client().attachArticleVideo("doc1", VIDEO, signal()).catch((e: unknown) => e)) as StrapiRequestError;
      expect(error.reason.startsWith("ValidationError: 1 行目 2 行目 あ")).toBe(true);
      expect(error.reason).not.toMatch(/[\n\t]/);
      expect(error.reason).toHaveLength(201);
      expect(error.reason.endsWith("…")).toBe(true);
    });

    it("サーバ: 失敗の本文に error が無ければ、理由の無い IntegrationError のまま", async () => {
      fetchMock.mockResolvedValueOnce(draftResponse([]));
      fetchMock.mockResolvedValueOnce(json({ message: "Bad Request" }, 400));
      const error = await client().attachArticleVideo("doc1", VIDEO, signal()).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(IntegrationError);
      expect(error).not.toBeInstanceOf(StrapiRequestError);
      expect(String((error as Error).message)).toBe("動画の添付: invalid_response (HTTP 400)");
    });
  });
});

describe("StrapiClient.attachArticleFile", () => {
  describe("正常系", () => {
    it("入力: 末尾に shared.media（file）を足して PUT する", async () => {
      fetchMock.mockResolvedValueOnce(draftResponse([{ id: 1, __component: "shared.rich-text", body: "本文" }]));
      fetchMock.mockResolvedValueOnce(json({ data: {} }));
      await client().attachArticleFile("doc1", 55, signal());
      expect(JSON.parse(String(calls()[1]![1].body)).data.blocks).toEqual([
        { __component: "shared.rich-text", body: "本文" },
        { __component: "shared.media", file: 55 },
      ]);
    });

    it("入力: 同じファイルの shared.media が既にあれば PUT しない", async () => {
      fetchMock.mockResolvedValueOnce(draftResponse([{ id: 2, __component: "shared.media", file: { id: 55, url: "/a.zip" } }]));
      await client().attachArticleFile("doc1", 55, signal());
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("入力: 動画のファイル（shared.video の file）と同じ id でも、shared.media は足す", async () => {
      fetchMock.mockResolvedValueOnce(draftResponse([{ id: 4, __component: "shared.video", file: { id: 55, url: "/v.mp4" }, poster: { id: 56, url: "/p.jpg" } }]));
      fetchMock.mockResolvedValueOnce(json({ data: {} }));
      await client().attachArticleFile("doc1", 55, signal());
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe("異常系", () => {
    it("空入力: 書き込みトークンが無ければ auth_failed", async () => {
      await expect(client(null).attachArticleFile("doc1", 55, signal())).rejects.toMatchObject({ failureClass: "auth_failed" });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("サーバ: 下書きが無ければ invalid_response（配布ファイルの添付の先）", async () => {
      fetchMock.mockResolvedValueOnce(json({}, 404));
      await expect(client().attachArticleFile("doc1", 55, signal())).rejects.toThrow(/配布ファイルの添付の先の下書きが見つからない/);
    });
  });
});

describe("StrapiClient の blocks への追加（下書きの読み方）", () => {
  describe("異常系", () => {
    it.each([
      ["data が無い", null],
      ["blocks が無い", { data: { documentId: "doc1", updatedAt: "2026-12-25T00:00:00.000Z" } }],
      ["blocks が配列でない", { data: { documentId: "doc1", updatedAt: "2026-12-25T00:00:00.000Z", blocks: {} } }],
    ])("サーバ: 下書きの 200 の応答に%sなら、本文を失わないよう書き込まずに invalid_response", async (_label, body) => {
      const attach = [
        () => client().attachArticleFile("doc1", 55, signal()),
        () => client().attachArticleVideo("doc1", VIDEO, signal()),
      ];
      for (const run of attach) {
        fetchMock.mockReset();
        fetchMock.mockImplementation(async () => json(body));
        await expect(run()).rejects.toMatchObject({ failureClass: "invalid_response" });
        expect(calls().filter(([, init]) => init.method === "PUT")).toEqual([]);
      }
    });
  });
});

describe("StrapiClient.carryOverBlocks", () => {
  // 本番の GET の応答の形（メディアのキーが __component より先。メディアは url と mime を持つオブジェクト）
  const media = (id: number, mime: string) => ({ id, documentId: `m${id}`, url: `/uploads/${id}`, mime, name: `f${id}` });
  const textBlock = { id: 1, body: "改訂した本文", __component: "shared.rich-text" };
  const zip = { id: 11, file: media(21, "application/zip"), __component: "shared.media" };
  const pdf = { id: 12, file: media(22, "application/pdf"), __component: "shared.media" };
  const image = { id: 13, file: media(23, "image/png"), __component: "shared.media" };
  const video = {
    id: 14,
    title: "動画",
    description: "説明",
    transcript: "本文",
    duration_seconds: 88,
    file: media(31, "video/mp4"),
    poster: media(32, "image/jpeg"),
    __component: "shared.video",
  };

  /** status ごとの GET と PUT を返す fetch。published が null なら 404 */
  function serve(published: Record<string, unknown>[] | null, draft: Record<string, unknown>[]) {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") return json({ data: {} });
      if (url.includes("status=published")) return published === null ? json({ error: {} }, 404) : draftResponse(published);
      return draftResponse(draft);
    });
  }
  const puts = () => calls().filter(([, init]) => init?.method === "PUT");
  const putBlocks = () => (JSON.parse(puts()[0]![1].body as string) as { data: { blocks: Record<string, unknown>[] } }).data.blocks;

  describe("正常系", () => {
    it("入力: 公開版の zip と動画を下書きに写し、PUT の blocks の各要素の先頭のキーが __component", async () => {
      serve([textBlock, zip, pdf, video], [textBlock]);
      expect(await client().carryOverBlocks("doc1", ["zip", "video"], signal())).toEqual([]);
      expect(puts()).toHaveLength(1);
      expect(puts()[0]![0]).toBe(`${BASE}/api/articles/doc1?status=draft`);
      expect(puts()[0]![1].headers).toMatchObject({ Authorization: `Bearer ${WRITE}` });
      expect(putBlocks()).toEqual([
        { __component: "shared.rich-text", body: "改訂した本文" },
        { __component: "shared.media", file: 21 },
        { __component: "shared.video", title: "動画", description: "説明", transcript: "本文", duration_seconds: 88, file: 31, poster: 32 },
      ]);
      for (const block of putBlocks()) expect(Object.keys(block)[0]).toBe("__component");
    });

    it("入力: 同じ呼び出しを 2 回してもブロックは増えない（下書きに同じファイルがあれば足さない）", async () => {
      serve([zip, video], [textBlock, zip, video]);
      expect(await client().carryOverBlocks("doc1", ["zip", "video"], signal())).toEqual([]);
      expect(puts()).toHaveLength(0);
    });

    it("入力: 途中まで入っている下書きには、無い分だけ足す", async () => {
      serve([zip, video], [textBlock, zip]);
      await client().carryOverBlocks("doc1", ["zip", "video"], signal());
      expect(putBlocks().map((block) => block.__component)).toEqual(["shared.rich-text", "shared.media", "shared.video"]);
    });

    it("入力: 公開版に zip が 2 つあれば、公開版の並びのまま両方を写す", async () => {
      const second = { id: 15, file: media(24, "application/zip"), __component: "shared.media" };
      serve([second, textBlock, zip], [textBlock]);
      expect(await client().carryOverBlocks("doc1", ["zip"], signal())).toEqual([]);
      expect(puts()).toHaveLength(1);
      expect(putBlocks().map((block) => block.file)).toEqual([undefined, 24, 21]);
    });

    it("空入力: kinds が空なら何もしない", async () => {
      serve([zip], [textBlock]);
      expect(await client().carryOverBlocks("doc1", [], signal())).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("異常系", () => {
    it("入力: 公開版に無い種類を返し、あるものは足す（画像の shared.media は zip・pdf に数えない）", async () => {
      serve([zip, image, { __component: "shared.video", title: "ファイル無し", file: null }], [textBlock]);
      expect(await client().carryOverBlocks("doc1", ["zip", "pdf", "video"], signal())).toEqual(["pdf", "video"]);
      expect(putBlocks().map((block) => block.file)).toEqual([undefined, 21]);
    });

    it("空入力: 公開版が無い（404）なら、全部の種類を返して PUT しない", async () => {
      serve(null, [textBlock]);
      expect(await client().carryOverBlocks("doc1", ["zip", "video"], signal())).toEqual(["zip", "video"]);
      expect(puts()).toHaveLength(0);
    });

    it("サーバ: 公開版の読み取りが 403 なら例外にし、PUT しない", async () => {
      fetchMock.mockImplementation(async (url: string) => (url.includes("status=published") ? json({}, 403) : draftResponse([textBlock])));
      await expect(client().carryOverBlocks("doc1", ["zip"], signal())).rejects.toMatchObject({ failureClass: "permission_denied" });
      expect(puts()).toHaveLength(0);
    });

    it("サーバ: 下書きが見つからなければ invalid_response", async () => {
      fetchMock.mockImplementation(async (url: string) => (url.includes("status=published") ? draftResponse([zip]) : json({ error: {} }, 404)));
      await expect(client().carryOverBlocks("doc1", ["zip"], signal())).rejects.toThrow(/引き継ぎの先の下書きが見つからない/);
    });

    /** 片方の status だけ、200 の本文を差し替える */
    function serveRaw(status: "draft" | "published", body: () => Response) {
      fetchMock.mockImplementation(async (url: string) => (url.includes(`status=${status}`) ? body() : draftResponse([zip])));
    }
    const noBlocks = () => json({ data: { documentId: "doc1", updatedAt: "2026-12-25T00:00:00.000Z" } });

    it.each<["draft" | "published", string, () => Response]>([
      ["draft", "data が無い", () => json(null)],
      ["published", "data が無い", () => json(null)],
      ["draft", "blocks が配列でない", noBlocks],
      ["published", "blocks が配列でない", noBlocks],
    ])("サーバ: %s の 200 の応答の %s なら invalid_response で、PUT しない", async (status, _label, body) => {
      serveRaw(status, body);
      await expect(client().carryOverBlocks("doc1", ["zip"], signal())).rejects.toMatchObject({ failureClass: "invalid_response" });
      expect(puts()).toHaveLength(0);
    });

    it("入力: getArticle のほかの使い手の動きは変えない（data が無ければ null・blocks が配列でなければ空）", async () => {
      fetchMock.mockResolvedValueOnce(json(null));
      expect(await client().getArticle("doc1", "draft", signal())).toBeNull();
      fetchMock.mockResolvedValueOnce(noBlocks());
      expect(await client().getArticle("doc1", "draft", signal())).toMatchObject({ blocks: [] });
    });

    it("サーバ: 書き込みトークンが無ければ auth_failed で、読み取りもしない", async () => {
      await expect(client(null).carryOverBlocks("doc1", ["zip"], signal())).rejects.toMatchObject({ failureClass: "auth_failed" });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});

describe("StrapiClient.listDraftArticlesWithoutCover", () => {
  const page = (data: Record<string, unknown>[]) => json({ data, meta: { pagination: { page: 1, pageCount: 1 } } });

  describe("正常系", () => {
    it("入力: 公開版に cover がある下書きだけ hasPublishedCover が true", async () => {
      fetchMock
        .mockResolvedValueOnce(
          page([
            { documentId: "new", slug: "n", title: "新", description: null, updatedAt: "2026-12-01T00:00:00Z" },
            { documentId: "inherit", slug: "i", title: "引", description: null, updatedAt: "2026-12-02T00:00:00Z" },
            { documentId: "bare", slug: "b", title: "空", description: null, updatedAt: "2026-12-03T00:00:00Z" },
          ]),
        )
        .mockResolvedValueOnce(page([{ documentId: "inherit" }, { documentId: "bare" }]))
        .mockResolvedValueOnce(page([{ documentId: "bare" }]));
      const drafts = await client().listDraftArticlesWithoutCover(signal());
      expect(drafts.map((d) => [d.documentId, d.hasPublishedCover])).toEqual([
        ["new", false],
        ["inherit", true],
        ["bare", false],
      ]);
    });

    it("空入力: 下書きが無ければ空の配列", async () => {
      // Response の本文は 1 回しか読めないので、呼ぶたびに作る（一覧・公開版・公開版の cover なしの 3 回）
      fetchMock.mockImplementation(async () => page([]));
      expect(await client().listDraftArticlesWithoutCover(signal())).toEqual([]);
    });
  });

  describe("異常系", () => {
    it("サーバ: pagination が無ければ invalid_response", async () => {
      fetchMock.mockResolvedValue(json({ data: [] }));
      await expect(client().listDraftArticlesWithoutCover(signal())).rejects.toMatchObject({ failureClass: "invalid_response" });
    });
  });
});

describe("StrapiClient.listContentPlans", () => {
  const row = (overrides: Record<string, unknown> = {}) => ({
    documentId: "p1",
    title_draft: "題",
    outline: "構成",
    plan_state: "approved",
    updatedAt: "2026-12-29T00:00:00.000Z",
    keyword: { documentId: "k1", phrase: "加算 要件", monthly_volume: 320 },
    article: null,
    ...overrides,
  });
  const page = (data: Record<string, unknown>[]) => json({ data, meta: { pagination: { page: 1, pageCount: 1 } } });

  describe("正常系", () => {
    it("入力: 語句で絞り、下書きの記事も見える status=draft で読んで、語句・検索ボリューム・結ばれた記事を返す", async () => {
      fetchMock.mockResolvedValue(page([row(), row({ documentId: "p2", keyword: { phrase: "加算 要件" }, article: { documentId: "a1", slug: "care" } })]));
      expect(await client().listContentPlans(["加算 要件"], signal())).toEqual([
        { documentId: "p1", phrase: "加算 要件", monthlyVolume: 320, titleDraft: "題", outline: "構成", planState: "approved", articleDocumentId: null, articleSlug: null, updatedAt: "2026-12-29T00:00:00.000Z" },
        { documentId: "p2", phrase: "加算 要件", monthlyVolume: null, titleDraft: "題", outline: "構成", planState: "approved", articleDocumentId: "a1", articleSlug: "care", updatedAt: "2026-12-29T00:00:00.000Z" },
      ]);
      const url = calls()[0]![0];
      expect(url).toContain(`${BASE}/api/content-plans?status=draft&`);
      expect(url).toContain(`filters[keyword][phrase][$in][0]=${encodeURIComponent("加算 要件")}`);
    });

    it("空入力: 語句が無ければ Strapi を読まない", async () => {
      expect(await client().listContentPlans([], signal())).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("入力: 語句が 20 を超えたら、要求を分けて全部読む", async () => {
      fetchMock.mockImplementation(async () => page([row()]));
      expect(await client().listContentPlans(Array.from({ length: 21 }, (_, index) => `語 ${index}`), signal())).toHaveLength(2);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe("異常系", () => {
    it.each([
      ["article のキーが無い（トークンに article の find が無い）", { article: undefined }],
      ["keyword のキーが無い（トークンに keyword の find が無い）", { keyword: undefined }],
      ["plan_state が無い", { plan_state: null }],
      ["keyword に phrase が無い", { keyword: { documentId: "k1" } }],
    ])("サーバ: %s応答は、企画が無い・記事が無いと読まずに invalid_response", async (_label, overrides) => {
      fetchMock.mockResolvedValue(page([row(overrides)]));
      await expect(client().listContentPlans(["加算 要件"], signal())).rejects.toMatchObject({ failureClass: "invalid_response" });
    });
  });
});
