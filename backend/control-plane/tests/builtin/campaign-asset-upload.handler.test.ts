// builtin campaign-asset-upload のハンドラ全体（outcome・summary・kv・targetIds）の単体テスト。
// Strapi（integrations/strapi の StrapiClient）は差し替え、実 Strapi に繋がない。作業場・main のチェックアウト・データディレクトリは一時ディレクトリ。
// PDF の配布物はここでは使わない（ハンドラは実 Chromium の印刷を使うため。PDF の作り方は campaign-asset-upload.test.ts で偽物を渡して確かめる）。
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BuiltinInput } from "../../src/context.js";
import { IntegrationError } from "../../src/integrations/http.js";
import { StrapiRequestError } from "../../src/integrations/strapi.js";
import { makeConfig, makeCtx, tempDir } from "../helpers/runner.js";
import {
  ARTICLE,
  JPEG,
  MP4,
  PNG,
  PRP,
  ZIP_FILE,
  manifestYaml,
  pluginJson,
  skillOnlyPluginFiles,
  validPluginFiles,
  writeBundleRecord,
  writeFiles,
  writeMainSchemas,
} from "./helpers/campaign-assets.js";

// ---------- Strapi の差し替え ----------

const strapi = vi.hoisted(() => {
  let nextId = 100;
  return {
    resetIds: () => {
      nextId = 100;
    },
    constructed: [] as unknown[][],
    uploadFile: vi.fn(async (_file: { name: string; mime: string; data: Uint8Array; alternativeText?: string }, _signal: AbortSignal) => ({
      id: nextId++,
      url: "/uploads/x",
    })),
    attachArticleFile: vi.fn(async (_documentId: string, _fileId: number, _signal: AbortSignal) => {}),
    setArticleCover: vi.fn(async (_documentId: string, _fileId: number, _signal: AbortSignal) => {}),
    attachArticleVideo: vi.fn(async (_documentId: string, _video: unknown, _signal: AbortSignal) => {}),
  };
});
vi.mock("../../src/integrations/strapi.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/integrations/strapi.js")>()),
  StrapiClient: class {
    constructor(...args: unknown[]) {
      strapi.constructed.push(args);
    }
    uploadFile = strapi.uploadFile;
    attachArticleFile = strapi.attachArticleFile;
    setArticleCover = strapi.setArticleCover;
    attachArticleVideo = strapi.attachArticleVideo;
  },
}));

const { campaignAssetUpload, DONE_KEY_PREFIX, FILE_KEY_PREFIX, ATTACHED_KEY_PREFIX } = await import("../../src/builtin/campaign-asset-upload.js");

// ---------- 作業場 ----------

const RUN_ID = "01K6PZ3T8Q4M2N7R9S5V1W3X6Y";
const STRAPI = { baseUrl: "https://cms.example.test", readToken: "read_TOKEN", writeToken: "write_TOKEN" };
const OTHER = "PRP-2026-0008";

let work: { dir: string; cleanup: () => void };
const worktree = () => join(work.dir, "worktree");
const mainCheckout = () => join(work.dir, "main");
const dataDir = () => join(work.dir, "data");
const proposalDir = (id = PRP) => join(worktree(), "campaign-assets", id);

beforeEach(() => {
  work = tempDir("cp-asset-handler-");
  strapi.resetIds();
  strapi.constructed.length = 0;
  for (const fn of [strapi.uploadFile, strapi.attachArticleFile, strapi.setArticleCover, strapi.attachArticleVideo]) fn.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  writeMainSchemas(mainCheckout());
});
afterEach(() => work.cleanup());

function input(configOverrides: Parameters<typeof makeConfig>[0] = {}, signal = new AbortController().signal) {
  const ctx = makeCtx(makeConfig({ worktree: worktree(), mainCheckout: mainCheckout(), dataDir: dataDir(), strapi: STRAPI, ...configOverrides }));
  const built: BuiltinInput = { ctx, runId: RUN_ID, signal, timeoutSec: 600, job: null };
  return { built, kv: ctx.kv };
}

/** cover だけの一式 */
function coverOnly(id = PRP) {
  writeFiles(proposalDir(id), { "manifest.yaml": manifestYaml({ proposalId: id, cover: true }), "cover.png": PNG });
}

/** cover・動画・MCP サーバ付きの zip の一式（束ねの記録も置く） */
function fullSet() {
  writeFiles(proposalDir(), {
    "manifest.yaml": manifestYaml({ files: [ZIP_FILE], cover: true, video: true }),
    "cover.png": PNG,
    "video.mp4": MP4,
    "poster.jpg": JPEG,
    "transcript.md": "# 書き起こし\n本文\n",
  });
  writeFiles(join(proposalDir(), "plugin"), validPluginFiles());
  writeBundleRecord(dataDir(), validPluginFiles());
}

const uploadedNames = () => strapi.uploadFile.mock.calls.map(([file]) => file.name);

describe("campaignAssetUpload", () => {
  describe("正常系", () => {
    it("入力: cover・動画・zip をすべて上げて結べたら success・done の印・targetIds", async () => {
      fullSet();
      const { built, kv } = input();
      const result = await campaignAssetUpload(built);
      expect(result.outcome).toBe("success");
      expect(result.failureClass).toBeNull();
      expect(uploadedNames()).toEqual(["welfare-annual-compliance.zip", "prp-2026-0007-cover.png", "prp-2026-0007-video.mp4", "prp-2026-0007-poster.jpg"]);
      expect(strapi.uploadFile.mock.calls.map(([file]) => [file.mime, file.alternativeText])).toEqual([
        ["application/zip", undefined],
        ["image/png", "年次の点検の表紙"],
        ["video/mp4", undefined],
        ["image/jpeg", "年次の点検の動画"],
      ]);
      expect(result.targetIds).toEqual([`asset:${PRP}:100`, `asset-media:${PRP}:cover:101`, `asset-media:${PRP}:video:102`, `asset-media:${PRP}:poster:103`]);
      expect(strapi.attachArticleFile).toHaveBeenCalledWith(ARTICLE, 100, expect.anything());
      expect(strapi.setArticleCover).toHaveBeenCalledWith(ARTICLE, 101, expect.anything());
      expect(strapi.attachArticleVideo).toHaveBeenCalledWith(
        ARTICLE,
        { fileId: 102, posterId: 103, title: "年次の点検の動画", description: "3 分で分かる", transcript: "# 書き起こし\n本文", durationSeconds: 90 },
        expect.anything(),
      );
      expect(kv.get(`${DONE_KEY_PREFIX}${PRP}`)).toBe("1");
      expect(kv.get(`${FILE_KEY_PREFIX}${PRP}:cover.png`)).toBe("101");
      expect(kv.get(`${ATTACHED_KEY_PREFIX}${PRP}:video.mp4`)).toBe("1");
      // 公開の前に人が zip の中の原稿を読む案内
      expect(result.summary).toContain("人が Strapi に上げた zip を開き、中の server/src と skills/ を読んで");
      // 書き込みトークンで作る（値は結果に出さない）
      expect(strapi.constructed[0]).toEqual([STRAPI.baseUrl, STRAPI.readToken, STRAPI.writeToken]);
      expect(result.summary).not.toContain("write_TOKEN");
    });

    it("入力: done の印がある一式は 2 回目に何もしない", async () => {
      coverOnly();
      const { built } = input();
      expect((await campaignAssetUpload(built)).outcome).toBe("success");
      strapi.uploadFile.mockClear();
      const again = await campaignAssetUpload(built);
      expect(again).toMatchObject({ outcome: "success", summary: "アップロードする配布物の原稿は無かった", targetIds: [] });
      expect(strapi.uploadFile).not.toHaveBeenCalled();
    });

    it("入力: 上げた後に結べず止まったやり直しは、上げ直さず結ぶだけ（kv の file: の印）", async () => {
      coverOnly();
      const { built, kv } = input();
      kv.set(`${FILE_KEY_PREFIX}${PRP}:cover.png`, "77");
      const result = await campaignAssetUpload(built);
      expect(strapi.uploadFile).not.toHaveBeenCalled();
      expect(strapi.setArticleCover).toHaveBeenCalledWith(ARTICLE, 77, expect.anything());
      expect(result.outcome).toBe("success");
    });

    it("入力: 動画の書き出し待ちだけなら skipped（理由つき・何も上げない）", async () => {
      writeFiles(proposalDir(), { "manifest.yaml": manifestYaml({ video: true }), "transcript.md": "本文" });
      const { built, kv } = input();
      const result = await campaignAssetUpload(built);
      expect(result).toMatchObject({ outcome: "skipped", skipReason: "人の作業待ち（動画の書き出し待ち 1・束ね待ち 0）", targetIds: [] });
      expect(result.summary).toContain("video.mp4・poster.jpg がまだ無いので動画は次回に回した");
      expect(strapi.uploadFile).not.toHaveBeenCalled();
      expect(kv.get(`${DONE_KEY_PREFIX}${PRP}`)).toBeNull();
    });

    it("入力: 束ね待ち（server/src はあるが dist が無い）だけなら skipped で、束ねのコマンドを summary に出す", async () => {
      writeFiles(proposalDir(), { "manifest.yaml": manifestYaml({ files: [ZIP_FILE] }) });
      const files = validPluginFiles() as Record<string, string | Uint8Array>;
      delete files["dist/server.mjs"];
      writeFiles(join(proposalDir(), "plugin"), files);
      const { built } = input();
      const result = await campaignAssetUpload(built);
      expect(result).toMatchObject({ outcome: "skipped", skipReason: "人の作業待ち（動画の書き出し待ち 0・束ね待ち 1）", targetIds: [] });
      expect(result.summary).toContain(
        `plugin/dist/server.mjs がまだ無い（MCP サーバの束ね待ち）。zip は次回に回した。人が端末で実行するコマンド: node ${mainCheckout()}/ops/scripts/bundle-campaign-plugin.mjs --worktree ${worktree()} --data-dir ${dataDir()} ${PRP}`,
      );
      expect(strapi.uploadFile).not.toHaveBeenCalled();
    });

    it("入力: 束ねの記録が無い dist は束ね直し待ち（skipped・コマンドを出す）", async () => {
      writeFiles(proposalDir(), { "manifest.yaml": manifestYaml({ files: [ZIP_FILE] }) });
      writeFiles(join(proposalDir(), "plugin"), validPluginFiles());
      const result = await campaignAssetUpload(input().built);
      expect(result.outcome).toBe("skipped");
      expect(result.summary).toContain("束ねの記録が無い（束ねのスクリプトを経ていない dist）。束ね直しが要る。zip は次回に回した");
      expect(strapi.uploadFile).not.toHaveBeenCalled();
    });

    it("入力: 束ねた後に原稿を書き換えた一式も束ね直し待ち", async () => {
      fullSet();
      writeFiles(join(proposalDir(), "plugin"), { "server/src/index.ts": "export const changed = 1;\n" });
      const result = await campaignAssetUpload(input().built);
      // cover・動画は進み、zip だけ次回（一部だけ上げたので partial）
      expect(result.outcome).toBe("partial");
      expect(result.failureClass).toBeNull();
      expect(result.summary).toMatch(/束ねた後に原稿が書き換えられた。束ね直しが要る/);
      expect(uploadedNames()).not.toContain("welfare-annual-compliance.zip");
    });

    it("入力: 動画の書き出し待ちで cover だけ上げたら partial（failureClass は null・done にしない）", async () => {
      writeFiles(proposalDir(), { "manifest.yaml": manifestYaml({ cover: true, video: true }), "cover.png": PNG });
      const { built, kv } = input();
      const result = await campaignAssetUpload(built);
      expect(result).toMatchObject({ outcome: "partial", failureClass: null, targetIds: [`asset-media:${PRP}:cover:100`] });
      expect(strapi.setArticleCover).toHaveBeenCalledWith(ARTICLE, 100, expect.anything());
      expect(strapi.attachArticleVideo).not.toHaveBeenCalled();
      expect(kv.get(`${DONE_KEY_PREFIX}${PRP}`)).toBeNull();
      expect(result.summary).toContain("完了 0・失敗 0・PDF を見送った 0・動画の書き出し待ち 1・束ね待ち 0（対象 1 件）");
    });

    it("入力: Skill だけの zip（MCP サーバなし）は記録が無くても上げられ、skills/ を読む案内を出す", async () => {
      writeFiles(proposalDir(), { "manifest.yaml": manifestYaml({ files: [ZIP_FILE] }) });
      writeFiles(join(proposalDir(), "plugin"), skillOnlyPluginFiles());
      const result = await campaignAssetUpload(input().built);
      expect(result.outcome).toBe("success");
      expect(result.summary).toContain("人が Strapi に上げた zip を開き、中の skills/ を読む");
    });

    it("入力: plugin.json のスキーマが main に無いとき、zip のある一式だけ失敗し、cover だけの一式は進む（partial）", async () => {
      work.cleanup();
      work = tempDir("cp-asset-handler-");
      writeMainSchemas(mainCheckout(), { plugin: false, mcp: true });
      fullSet();
      coverOnly(OTHER);
      const result = await campaignAssetUpload(input().built);
      expect(result.outcome).toBe("partial");
      expect(result.failureClass).toBe("invalid_response");
      expect(result.summary).toContain(`${PRP}: plugin/ が検証に通らない（plugin.json のスキーマ（ops/schemas/agent-plugins-1.0.0/plugin.schema.json）が main のチェックアウトに無いので`);
      expect(uploadedNames()).toEqual(["prp-2026-0008-cover.png"]);
    });

    it("入力: mcp.json のスキーマだけが main に無いとき、mcp.json の無い Skill だけの zip は進む", async () => {
      work.cleanup();
      work = tempDir("cp-asset-handler-");
      writeMainSchemas(mainCheckout(), { plugin: true, mcp: false });
      // PRP-2026-0007 は mcp.json のある一式（失敗する）、PRP-2026-0008 は Skill だけの一式（進む）
      fullSet();
      writeFiles(proposalDir(OTHER), { "manifest.yaml": manifestYaml({ proposalId: OTHER, files: [ZIP_FILE] }) });
      writeFiles(join(proposalDir(OTHER), "plugin"), skillOnlyPluginFiles());
      const result = await campaignAssetUpload(input().built);
      expect(result.outcome).toBe("partial");
      expect(result.summary).toContain(`${PRP}: plugin/ が検証に通らない（mcp.json のスキーマ（ops/schemas/agent-plugins-1.0.0/mcp.schema.json）が main のチェックアウトに無いので`);
      expect(uploadedNames()).toEqual(["welfare-annual-compliance.zip"]);
      expect(result.targetIds).toEqual([`asset:${OTHER}:100`]);
    });

    it("空入力: 作業場に campaign-assets/ が無ければ success（何もしない）", async () => {
      expect(await campaignAssetUpload(input().built)).toMatchObject({ outcome: "success", summary: "アップロードする配布物の原稿は無かった" });
    });

    it("空入力: Strapi の設定・書き込みトークンが無ければ skipped", async () => {
      coverOnly();
      expect(await campaignAssetUpload(input({ strapi: null }).built)).toMatchObject({
        outcome: "skipped",
        skipReason: "CONTROL_STRAPI_URL・CONTROL_STRAPI_READ_TOKEN が無い",
      });
      expect(await campaignAssetUpload(input({ strapi: { ...STRAPI, writeToken: null } }).built)).toMatchObject({
        outcome: "skipped",
        skipReason: "CONTROL_STRAPI_WRITE_TOKEN が無い（アップロードできない）",
      });
      expect(strapi.uploadFile).not.toHaveBeenCalled();
    });
  });

  describe("異常系", () => {
    it("入力: manifest の proposal_id がディレクトリ名と違えば failure（invalid_response）", async () => {
      writeFiles(proposalDir(), { "manifest.yaml": manifestYaml({ proposalId: OTHER, cover: true }), "cover.png": PNG });
      const result = await campaignAssetUpload(input().built);
      expect(result).toMatchObject({ outcome: "failure", failureClass: "invalid_response", targetIds: [] });
      expect(result.summary).toContain(`${PRP}: manifest の proposal_id がディレクトリ名と違う`);
    });

    it("入力: plugin.json の extensions は検証に通らず、その一式は 1 つも上げない", async () => {
      fullSet();
      writeFiles(join(proposalDir(), "plugin"), { "plugin.json": pluginJson({ extensions: { x: {} } }) });
      const result = await campaignAssetUpload(input().built);
      expect(result).toMatchObject({ outcome: "failure", failureClass: "invalid_response" });
      expect(result.summary).toContain("plugin.json の extensions は書けない");
      expect(strapi.uploadFile).not.toHaveBeenCalled();
    });

    it("入力: cover.png が PNG でなければ失敗し、上げない", async () => {
      writeFiles(proposalDir(), { "manifest.yaml": manifestYaml({ cover: true }), "cover.png": JPEG });
      const result = await campaignAssetUpload(input().built);
      expect(result).toMatchObject({ outcome: "failure", failureClass: "invalid_response" });
      expect(result.summary).toContain("cover.png が PNG でない。アップロードしなかった");
      expect(strapi.uploadFile).not.toHaveBeenCalled();
    });

    it("入力: main のスキーマが JSON でなければ failure（invalid_response）", async () => {
      coverOnly();
      writeFiles(join(mainCheckout(), "ops", "schemas", "agent-plugins-1.0.0"), { "mcp.schema.json": "{" });
      expect(await campaignAssetUpload(input().built)).toMatchObject({ outcome: "failure", summary: "mcp.json のスキーマを読めなかった", failureClass: "invalid_response" });
    });

    it("サーバ: アップロードが 5xx（unreachable）なら failure で、done にしない", async () => {
      coverOnly();
      strapi.uploadFile.mockRejectedValueOnce(new IntegrationError("unreachable", "HTTP 503"));
      const { built, kv } = input();
      const result = await campaignAssetUpload(built);
      expect(result).toMatchObject({ outcome: "failure", failureClass: "unreachable", targetIds: [] });
      expect(result.summary).toContain("cover.png のアップロードに失敗した（unreachable）");
      expect(kv.get(`${FILE_KEY_PREFIX}${PRP}:cover.png`)).toBeNull();
    });

    it("サーバ: 403（permission_denied）なら残りの一式も止める", async () => {
      coverOnly();
      coverOnly(OTHER);
      strapi.uploadFile.mockRejectedValueOnce(new IntegrationError("permission_denied", "HTTP 403"));
      const result = await campaignAssetUpload(input().built);
      expect(result).toMatchObject({ outcome: "failure", failureClass: "permission_denied" });
      expect(strapi.uploadFile).toHaveBeenCalledTimes(1);
    });

    it("サーバ: 上げた後に cover を結べなければ、印は file: だけ残して failure の分類を返す（partial）", async () => {
      coverOnly();
      strapi.setArticleCover.mockRejectedValueOnce(new IntegrationError("invalid_response", "HTTP 400"));
      const { built, kv } = input();
      const result = await campaignAssetUpload(built);
      expect(result).toMatchObject({ outcome: "partial", failureClass: "invalid_response", targetIds: [`asset-media:${PRP}:cover:100`] });
      expect(result.summary).toContain("cover.png を記事の cover に結べなかった（invalid_response）。アップロードは済んでいる");
      // Strapi の理由が無い失敗では、理由の文を足さない
      expect(result.summary).not.toContain("Strapi の理由");
      expect(kv.get(`${FILE_KEY_PREFIX}${PRP}:cover.png`)).toBe("100");
      expect(kv.get(`${ATTACHED_KEY_PREFIX}${PRP}:cover.png`)).toBeNull();
      expect(kv.get(`${DONE_KEY_PREFIX}${PRP}`)).toBeNull();
    });

    it("サーバ: 動画のブロックを足せず Strapi が理由を付けたら（400）、summary にその理由を残す", async () => {
      fullSet();
      strapi.attachArticleVideo.mockRejectedValueOnce(
        new StrapiRequestError(
          "invalid_response",
          "動画の添付: invalid_response (HTTP 400)。Strapi の理由: ValidationError: Invalid key __component at blocks",
          "ValidationError: Invalid key __component at blocks",
        ),
      );
      const { built, kv } = input();
      const result = await campaignAssetUpload(built);
      expect(result).toMatchObject({ outcome: "partial", failureClass: "invalid_response" });
      expect(result.summary).toContain(
        "video.mp4 を記事に結べなかった（invalid_response）。アップロードは済んでいる。Strapi の理由: ValidationError: Invalid key __component at blocks",
      );
      expect(kv.get(`${ATTACHED_KEY_PREFIX}${PRP}:video.mp4`)).toBeNull();
    });

    it("サーバ: アップロードで Strapi が理由を付けたら、summary にその理由を残す", async () => {
      coverOnly();
      strapi.uploadFile.mockRejectedValueOnce(
        new StrapiRequestError("invalid_response", "ファイルのアップロード: invalid_response (HTTP 400)。Strapi の理由: ValidationError: File too large", "ValidationError: File too large"),
      );
      const result = await campaignAssetUpload(input().built);
      expect(result.summary).toContain("cover.png のアップロードに失敗した（invalid_response）。Strapi の理由: ValidationError: File too large");
    });

    it("サーバ: 動画のブロックを足せなければ（401）、印を付けず auth_failed", async () => {
      fullSet();
      strapi.attachArticleVideo.mockRejectedValueOnce(new IntegrationError("auth_failed", "HTTP 401"));
      const { built, kv } = input();
      const result = await campaignAssetUpload(built);
      expect(result).toMatchObject({ outcome: "partial", failureClass: "auth_failed" });
      expect(kv.get(`${ATTACHED_KEY_PREFIX}${PRP}:video.mp4`)).toBeNull();
      expect(kv.get(`${DONE_KEY_PREFIX}${PRP}`)).toBeNull();
    });

    it("サーバ: 停止要求のときは残りを次回に回す（partial）", async () => {
      coverOnly();
      const controller = new AbortController();
      strapi.uploadFile.mockImplementationOnce(async () => {
        controller.abort();
        return { id: 5, url: "/u" };
      });
      const result = await campaignAssetUpload(input({}, controller.signal).built);
      expect(result.outcome).toBe("partial");
      expect(result.summary).toContain("停止要求かタイムアウトで残りは次回に回した");
      expect(strapi.setArticleCover).not.toHaveBeenCalled();
    });
  });
});
