import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 3D を読む前に、ソフトウェア描画（GPU の無い端末）を見分ける（2026-12-17 の Task 4 の修正ラウンド 1）。
// GPU の無い機械では three と glb の読み込みでメインスレッドが約 18 秒止まるので、three を取りに行く前に静止画に決める。
// ブラウザの WebGL は偽物に替える（renderer の文字列を渡す）。結果はページに 1 回だけ確かめるので、各ケースでモジュールを読み直す。

async function importModule() {
  return import("@/modules/atelier/lib/gpu");
}

const UNMASKED_RENDERER_WEBGL = 0x9246;
const RENDERER = 0x1f01;

/** 偽の WebGL の文脈（renderer の文字列と、解放の記録） */
function fakeGl(renderer: string, opts: { debugInfo?: boolean } = {}) {
  const loseContext = vi.fn();
  const gl = {
    RENDERER,
    getExtension: vi.fn((name: string) => {
      if (name === "WEBGL_lose_context") return { loseContext };
      if (name === "WEBGL_debug_renderer_info")
        return opts.debugInfo === false ? null : { UNMASKED_RENDERER_WEBGL };
      return null;
    }),
    getParameter: vi.fn((p: number) =>
      p === UNMASKED_RENDERER_WEBGL
        ? renderer
        : p === RENDERER
          ? "WebKit WebGL"
          : null,
    ),
  };
  return { gl, loseContext };
}

const stubDocument = (
  getContext: (kind: string, attrs?: unknown) => unknown,
) => {
  const createElement = vi.fn(() => ({ getContext: vi.fn(getContext) }));
  vi.stubGlobal("document", { createElement });
  return createElement;
};

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("isSoftwareRenderer", () => {
  describe("正常系", () => {
    it.each([
      "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)",
      "Google SwiftShader",
      "llvmpipe (LLVM 15.0.7, 256 bits)",
      "Mesa/X.org, llvmpipe (LLVM 17.0.6, 256 bits)",
      "Apple Software Renderer",
      "ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)",
    ])("ソフトウェア描画の renderer は true: %s", async (renderer) => {
      const { isSoftwareRenderer } = await importModule();
      expect(isSoftwareRenderer(renderer)).toBe(true);
    });

    it.each([
      "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)",
      "ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)",
      "ANGLE (AMD, AMD Radeon RX 6600 (radeonsi, navi23, LLVM 15.0.7, DRM 3.49, 6.1.0), OpenGL 4.6)",
      "Apple M1",
      "Apple GPU",
      "Adreno (TM) 650",
      "Mali-G78 MP14",
      "Mesa Intel(R) Xe Graphics (TGL GT2)",
    ])(
      "GPU のある端末の renderer は false（誤って静止画にしない）: %s",
      async (renderer) => {
        const { isSoftwareRenderer } = await importModule();
        expect(isSoftwareRenderer(renderer)).toBe(false);
      },
    );
  });

  describe("異常系", () => {
    it("空入力: 空文字・null・undefined は false（分からないときは GPU があるとみなす）", async () => {
      const { isSoftwareRenderer } = await importModule();
      expect(isSoftwareRenderer("")).toBe(false);
      expect(isSoftwareRenderer(null)).toBe(false);
      expect(isSoftwareRenderer(undefined)).toBe(false);
    });

    it("入力: 文字列の途中に software を含む別の語（softwareless など）は false", async () => {
      const { isSoftwareRenderer } = await importModule();
      expect(isSoftwareRenderer("Softwareless GPU 9000")).toBe(false);
    });
  });
});

describe("softwareRendering", () => {
  describe("正常系", () => {
    it("UNMASKED_RENDERER が SwiftShader なら true で、確かめた文脈は loseContext で捨てる", async () => {
      const { gl, loseContext } = fakeGl(
        "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device), SwiftShader driver)",
      );
      stubDocument(() => gl);
      const { softwareRendering } = await importModule();
      expect(softwareRendering()).toBe(true);
      expect(loseContext).toHaveBeenCalledTimes(1);
    });

    it("GPU の renderer なら false で、確かめた文脈は捨てる", async () => {
      const { gl, loseContext } = fakeGl(
        "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)",
      );
      stubDocument(() => gl);
      const { softwareRendering } = await importModule();
      expect(softwareRendering()).toBe(false);
      expect(loseContext).toHaveBeenCalledTimes(1);
    });

    it("failIfMajorPerformanceCaveat: true で文脈を求める（遅い描画しか無ければブラウザが null を返す）", async () => {
      const { gl } = fakeGl("Apple M1");
      const calls: unknown[] = [];
      stubDocument((_kind, attrs) => {
        calls.push(attrs);
        return gl;
      });
      const { softwareRendering } = await importModule();
      softwareRendering();
      expect(calls[0]).toMatchObject({ failIfMajorPerformanceCaveat: true });
    });

    it("WEBGL_debug_renderer_info が無いブラウザでは RENDERER を読む（Firefox は RENDERER に実の名前を出す）", async () => {
      const { gl } = fakeGl("unused", { debugInfo: false });
      gl.getParameter = vi.fn((p: number) =>
        p === RENDERER ? "llvmpipe (LLVM 15.0.7, 256 bits)" : null,
      );
      stubDocument(() => gl);
      const { softwareRendering } = await importModule();
      expect(softwareRendering()).toBe(true);
    });

    it("1 ページで 1 回だけ確かめる（2 回目からは覚えた結果を返し、canvas を作らない）", async () => {
      const { gl } = fakeGl("Apple M1");
      const createElement = stubDocument(() => gl);
      const { softwareRendering } = await importModule();
      expect(softwareRendering()).toBe(false);
      expect(softwareRendering()).toBe(false);
      expect(createElement).toHaveBeenCalledTimes(1);
    });
  });

  describe("異常系", () => {
    it("入力: failIfMajorPerformanceCaveat で文脈が取れない（ソフトウェア描画しか無い）なら true", async () => {
      stubDocument((_kind, attrs) =>
        (attrs as { failIfMajorPerformanceCaveat?: boolean } | undefined)
          ?.failIfMajorPerformanceCaveat
          ? null
          : {},
      );
      const { softwareRendering } = await importModule();
      expect(softwareRendering()).toBe(true);
    });

    it("入力: getContext が例外を投げたら false（分からないときは GPU があるとみなし、3D を試す）", async () => {
      stubDocument(() => {
        throw new Error("blocked");
      });
      const { softwareRendering } = await importModule();
      expect(softwareRendering()).toBe(false);
    });

    it("サーバ: document が無い（ビルド時・テスト）なら false", async () => {
      const { softwareRendering } = await importModule();
      expect(softwareRendering()).toBe(false);
    });
  });
});
