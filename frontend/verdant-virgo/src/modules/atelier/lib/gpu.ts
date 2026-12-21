// ソフトウェア描画（GPU の無い端末）を、three を読む前に見分ける（2026-12-17 の Task 4 の修正ラウンド 1）。
// GPU の無い機械（SwiftShader・llvmpipe など）では、three と glb の読み込みと最初の描画でメインスレッドが約 18 秒止まる
// （検証用の VM で /about/ を開いた実測）。速さの判定（quality.ts）は読み込んだ後にしか測れないので、その前に静止画に決める。
// - 小さな canvas で failIfMajorPerformanceCaveat: true の文脈を求める。取れなければソフトウェア描画しか無い
// - 取れたら UNMASKED_RENDERER（無ければ RENDERER）の文字列を見る。判定に使う語は 4 つに限る（GPU のある端末を誤って静止画にしない）
// - 確かめた文脈は WEBGL_lose_context で捨てる（ブラウザの文脈の数の上限を使わない）。結果はページに 1 回だけ確かめる

/** ソフトウェア描画の renderer に現れる語。増やすときは GPU の名前に含まれないことを単体テストで確かめる */
const SOFTWARE_RENDERER =
  /swiftshader|llvmpipe|\bsoftware\b|microsoft basic render/i;

/** renderer の文字列がソフトウェア描画か。分からない（空）ときは false（GPU があるとみなす） */
export function isSoftwareRenderer(
  renderer: string | null | undefined,
): boolean {
  return !!renderer && SOFTWARE_RENDERER.test(renderer);
}

type ProbeGl = {
  RENDERER?: number;
  getExtension?: (name: string) => unknown;
  getParameter?: (p: number) => unknown;
};

let software: boolean | null = null;

/** この端末の WebGL がソフトウェア描画か。ブラウザの外（ビルド時）と、確かめられないときは false（覚えない／3D を試す） */
export function softwareRendering(): boolean {
  if (typeof document === "undefined") return false;
  if (software !== null) return software;
  let gl: ProbeGl | null = null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    gl = canvas.getContext("webgl", {
      failIfMajorPerformanceCaveat: true,
    }) as ProbeGl | null;
    if (!gl) {
      software = true;
      return software;
    }
    const info = gl.getExtension?.("WEBGL_debug_renderer_info") as
      { UNMASKED_RENDERER_WEBGL: number } | null | undefined;
    const renderer = info
      ? gl.getParameter?.(info.UNMASKED_RENDERER_WEBGL)
      : gl.RENDERER !== undefined
        ? gl.getParameter?.(gl.RENDERER)
        : null;
    software = isSoftwareRenderer(
      typeof renderer === "string" ? renderer : null,
    );
  } catch {
    software = false;
  } finally {
    try {
      (
        gl?.getExtension?.("WEBGL_lose_context") as
          { loseContext(): void } | null | undefined
      )?.loseContext();
    } catch {
      // 解放できなくても結果は変えない
    }
  }
  return software;
}
