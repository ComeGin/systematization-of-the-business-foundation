// 本番の Strapi の読み取りトークン 2 つの確かめの単体テスト（2026-12-27。公開サイトのビルドが content-plan と keyword を読むようになった）。
//   - frontend/verdant-virgo/setup/index.mjs: prodStrapiNote（SITE_STRAPI_API_TOKEN の権限と、記事の first_published_at の項目）
//   - frontend/next-js/setup/prod/index.mjs: check の items の next-js-prod.strapi-tokens（CONTROL_STRAPI_READ_TOKEN の権限）
// HTTP・git は偽物。実際の Strapi には接続しない。ファイルは一時ディレクトリだけに置く。
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fixGuide } from "../../lib/fix-guides.mjs";
import { fakeCtx, itemsByKey } from "../helpers/fake-ctx.mjs";
import { makeTempDir, removeTempDir } from "../helpers/temp-home.mjs";
import { check } from "../../../frontend/next-js/setup/prod/index.mjs";
import { prodStrapiNote } from "../../../frontend/verdant-virgo/setup/index.mjs";

const URL_BASE = "http://127.0.0.1:1338";
const SITE_TOKEN = "site-read-token-dummy-000000";
const CONTROL_TOKEN = "control-read-token-dummy-000000";
const ARTICLE = { documentId: "a1", publishedAt: "2026-12-01T00:00:00.000Z", first_published_at: null };

const json = (status, body = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const unreachable = () => Object.assign(new Error("本番の Strapi: 接続できない（ECONNREFUSED）"), { status: 0 });

/**
 * 本番の Strapi の偽物。answers は型（articles・content-plans・keywords）→ 返す状態コードか Error（投げる）。
 * 指定の無い型は 200。Strapi 以外への HTTP は「接続できない」にする
 */
function strapi(answers = {}, { article = ARTICLE, total = 3 } = {}) {
  const calls = [];
  const http = async (label, url, opts = {}) => {
    if (!url.startsWith(`${URL_BASE}/api/`)) throw unreachable();
    calls.push({ url, opts });
    const type = url.slice(`${URL_BASE}/api/`.length).split("?")[0];
    const answer = answers[type] ?? 200;
    if (answer instanceof Error) throw answer;
    if (answer !== 200) return json(answer, { error: { status: answer } });
    return json(200, type === "articles" ? { data: total ? [article] : [], meta: { pagination: { total } } } : { data: [], meta: { pagination: { total: 0 } } });
  };
  const typesOf = () => calls.map((c) => c.url.slice(`${URL_BASE}/api/`.length).split("?")[0]);
  return { http, calls, typesOf };
}

describe("prodStrapiNote（公開サイトのビルドのトークン SITE_STRAPI_API_TOKEN）", () => {
  const env = { STRAPI_URL: `${URL_BASE}/`, STRAPI_API_TOKEN: SITE_TOKEN };
  const note = (fake, e = env) => prodStrapiNote(fakeCtx({ overrides: { http: fake.http } }), e);

  describe("正常系", () => {
    it("入力: 記事・企画・キーワードが読め、記事に first_published_at のキーがあれば（値は null）ビルドできる。読み取りトークンで GET だけを送る", async () => {
      const fake = strapi();
      const r = await note(fake);
      expect(r).toEqual({ ok: true, text: "本番の Strapi の公開記事 3 件（ビルドできる）" });
      expect(fake.typesOf()).toEqual(["articles", "content-plans", "keywords"]);
      expect(fake.calls[1].url).toBe(`${URL_BASE}/api/content-plans?pagination[pageSize]=1`);
      expect(fake.calls.every((c) => c.opts.headers.Authorization === `Bearer ${SITE_TOKEN}` && c.opts.method === undefined)).toBe(true);
    });
  });

  describe("異常系", () => {
    it("空入力: URL かトークンが無ければ HTTP を呼ばずに ok:false", async () => {
      const fake = strapi();
      expect((await note(fake, {})).ok).toBe(false);
      expect((await note(fake, { STRAPI_URL: URL_BASE })).ok).toBe(false);
      expect(fake.calls).toHaveLength(0);
    });

    it.each([
      ["content-plans", 401],
      ["content-plans", 403],
      ["keywords", 401],
      ["keywords", 403],
    ])("サーバ: %s が %i なら、content-plan と keyword の find が無いと直し方を返す（トークンの値は含めない）", async (type, status) => {
      const r = await note(strapi({ [type]: status }));
      expect(r).toEqual({ ok: false, text: "SITE_STRAPI_API_TOKEN に content-plan と keyword の find が無い（ビルドは止まる。onprem/README.md）" });
      expect(r.text).not.toContain(SITE_TOKEN);
    });

    it("サーバ: 企画が 500 なら、状態コードを示して ok:false", async () => {
      const r = await note(strapi({ "content-plans": 500 }));
      expect(r.ok).toBe(false);
      expect(r.text).toContain("HTTP 500");
    });

    it("サーバ: 企画を読む途中で届かなくなったら ok:false（届かない）", async () => {
      const r = await note(strapi({ "content-plans": unreachable() }));
      expect(r.ok).toBe(false);
      expect(r.text).toContain("届かない");
    });

    it("サーバ: 記事の応答に first_published_at のキーが無ければ、足す前の版としてビルドし直しを案内する", async () => {
      const r = await note(strapi({}, { article: { documentId: "a1", publishedAt: ARTICLE.publishedAt } }));
      expect(r).toEqual({ ok: false, text: "本番の Strapi が first_published_at を足す前の版（onprem/README.md の手順でビルドし直す）" });
    });

    it("入力: 公開記事が 0 件なら、今までどおり 0 件を返し、ほかは確かめない", async () => {
      const fake = strapi({}, { total: 0 });
      const r = await note(fake);
      expect(r.text).toContain("公開記事が 0 件");
      expect(fake.typesOf()).toEqual(["articles"]);
    });
  });
});

describe("next-js-prod の check（監視アプリの読み取りトークン CONTROL_STRAPI_READ_TOKEN）", () => {
  let dir;
  beforeEach(() => {
    dir = makeTempDir("comegin-strapi-read-");
  });
  afterEach(() => removeTempDir(dir));

  /** 承認済みの main のチェックアウトの体裁と、git だけが動く偽の run。周のジョブは 1 本も有効でない */
  async function checked(fake, conf = {}) {
    const checkout = join(dir, "checkout");
    const worktree = join(dir, "worktree");
    mkdirSync(join(checkout, "frontend/next-js"), { recursive: true });
    mkdirSync(worktree, { recursive: true });
    writeFileSync(join(checkout, "frontend/next-js/package.json"), "{}\n");
    const run = async (cmd, args) => {
      if (cmd === "git") return args.includes("rev-parse") ? "abcdef1234567890\n" : "1000\n";
      throw new Error(`${cmd} が使えない（偽）`);
    };
    const ctx = fakeCtx({
      conf: { CONTROL_MAIN_CHECKOUT: checkout, CONTROL_STRAPI_READ_TOKEN: CONTROL_TOKEN, CONTROL_STRAPI_WRITE_TOKEN: "control-write-token-dummy-000000", ...conf },
      overrides: { phase: "operate", WORKTREE: worktree, run, http: fake.http },
    });
    const result = await check(ctx);
    return { result, item: itemsByKey(result)["next-js-prod.strapi-tokens"] };
  }

  describe("正常系", () => {
    it("入力: 企画とキーワードが読めれば strapi-tokens は ok。読み取りトークンで GET する", async () => {
      const fake = strapi();
      const { item } = await checked(fake);
      expect(item).toMatchObject({ level: "ok", step: "P14" });
      expect(fake.typesOf()).toEqual(["content-plans", "keywords"]);
      expect(fake.calls[0].url).toBe(`${URL_BASE}/api/content-plans?pagination[pageSize]=1`);
      expect(fake.calls.every((c) => c.opts.headers.Authorization === `Bearer ${CONTROL_TOKEN}` && c.opts.method === undefined)).toBe(true);
    });

    it("空入力: 読み取りトークンが無ければ Strapi を呼ばない", async () => {
      const fake = strapi();
      const { item } = await checked(fake, { CONTROL_STRAPI_READ_TOKEN: "", CONTROL_STRAPI_WRITE_TOKEN: "" });
      expect(item.level).toBe("warn");
      expect(fake.calls).toHaveLength(0);
    });
  });

  describe("異常系", () => {
    it.each([
      ["content-plans", 401],
      ["content-plans", 403],
      ["keywords", 403],
    ])("サーバ: %s が %i なら action（止まる id は strapi-tokens）で、直し方に content-plan と keyword の find を足す手順が出る", async (type, status) => {
      const { result, item } = await checked(strapi({ [type]: status }));
      expect(item).toMatchObject({
        level: "action",
        stopId: "next-js-prod:strapi-tokens",
        evidence: "CONTROL_STRAPI_READ_TOKEN に content-plan と keyword の find が無い（夜の published-article-check のビルドが止まる）",
      });
      expect(result.ok).toBe(false);
      expect(result.notes).toContain(item.evidence);
      expect(fixGuide(item).steps.join("\n")).toContain("Content-plan と Keyword の find");
      expect(JSON.stringify(result)).not.toContain(CONTROL_TOKEN);
    });

    it.each([
      ["届かない", unreachable()],
      ["HTTP 500", 500],
    ])("サーバ: %s ときは unknown で、止まる id も「!」も付けない", async (label, answer) => {
      const { result, item } = await checked(strapi({ "content-plans": answer }));
      expect(item.level).toBe("unknown");
      expect(item.stopId).toBeUndefined();
      expect(item.evidence).toContain("確かめられない");
      expect(item.evidence).toContain(label === "届かない" ? "接続できない" : "HTTP 500");
      expect(result.notes.some((n) => n.startsWith("!") && n.includes("content-plan"))).toBe(false);
    });

    it("入力: CONTROL_STRAPI_URL が開発の Strapi（:1337）なら、呼ばずに URL の誤りだけを出す", async () => {
      const fake = strapi();
      const { item } = await checked(fake, { CONTROL_STRAPI_URL: "http://127.0.0.1:1337" });
      expect(item.level).toBe("action");
      expect(item.evidence).toContain("開発の Strapi");
      expect(fake.calls).toHaveLength(0);
    });
  });
});
