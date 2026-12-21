// 写真の生成の指示の組み立てと、失敗の分類（純粋な関数。2026-12-18 の Task 10B。
// 設計書 docs/superpowers/specs/2026-12-18-site-photos-design.md の 5 節・7 節）。generate-photos.mjs が使う。
// OpenAI の SDK は読まない（エラーはクラスの名前・status・code だけで見分ける）。

/** 章の明るさごとの光（設計書 5 節「光と色」） */
const TONE_LIGHT = {
  night: "室内の暖かい明かりと暗い窓",
  deep: "一つだけ灯る明かり",
  dawn: "窓からの青みの朝の光",
  morning: "斜めの明るい光",
  day: "正午近くのやわらかい光",
};

/**
 * 写真の側（side。写真が画面のどちらに置かれるか）ごとの構図。写真の文の側（反対の側）の端をぼかして地に溶かすので、
 * その側を空いた面にし、被写体は写真の側の 3 分の 1 に寄せる（設計書 5 節「構図」・10.1 節「空ける側は画像の幅の 40% 前後」）
 */
const SIDE_COMPOSITION = {
  right:
    "画面の左 40% 前後を、空いた面（壁・窓・机の奥）にする。被写体は画面の右の 3 分の 1 に置く。",
  left: "画面の右 40% 前後を、空いた面（壁・窓・机の奥）にする。被写体は画面の左の 3 分の 1 に置く。",
};

/** 場面の文に関係なく、必ず最後に足す決まり（設計書 3 節「失敗とみなすこと」・5 節「人」「文字とマーク」） */
const ALWAYS =
  "読める文字・看板・ロゴを入れない（画面・紙・壁の文字も読めないようにぼかす）。顔をはっきり写さない（手元・後ろ姿・肩越し・ぼけた奥の人だけ）。";

/**
 * 共通の前置き（prompts/_common.md）・場面（prompts/<key>.md）・空ける側・光を、この順で 1 つの指示にする。
 * @param {string} common 共通の前置き
 * @param {string} scene 場面の指示
 * @param {{ side: 'left' | 'right', tone: 'night' | 'deep' | 'dawn' | 'morning' | 'day' }} options
 * @returns {string}
 */
export function buildPhotoPrompt(common, scene, { side, tone }) {
  const head = (common ?? "").trim();
  const body = (scene ?? "").trim();
  if (!head) throw new Error("buildPhotoPrompt: 共通の前置きが空です");
  if (!body) throw new Error("buildPhotoPrompt: 場面の指示が空です");
  if (!Object.hasOwn(SIDE_COMPOSITION, side))
    throw new Error(
      `buildPhotoPrompt: side は left か right です（${String(side)}）`,
    );
  if (!Object.hasOwn(TONE_LIGHT, tone))
    throw new Error(
      `buildPhotoPrompt: tone は ${Object.keys(TONE_LIGHT).join("・")} のどれかです（${String(tone)}）`,
    );
  return [
    head,
    `場面: ${body}`,
    `構図: ${SIDE_COMPOSITION[side]}`,
    `光: ${TONE_LIGHT[tone]}。`,
    ALWAYS,
  ].join("\n\n");
}

/** 安全性の審査で断られたことを示す code（400 で返る） */
const REFUSED_CODES = new Set([
  "moderation_blocked",
  "content_policy_violation",
]);

/**
 * OpenAI の SDK のエラーを分類する（本文は読まない。キーの一部が入りうるため）。
 * @param {unknown} error
 * @returns {'refused' | 'auth' | 'rate_limited' | 'timeout' | 'unreachable' | 'other'}
 */
export function classifyImageError(error) {
  if (!error || typeof error !== "object") return "other";
  const name = error.constructor?.name ?? "";
  if (
    name === "APIConnectionTimeoutError" ||
    name === "APIUserAbortError" ||
    error.name === "AbortError" ||
    error.name === "TimeoutError"
  )
    return "timeout";
  if (name === "APIConnectionError") return "unreachable";
  const status = typeof error.status === "number" ? error.status : undefined;
  if (status === 400 && REFUSED_CODES.has(error.code)) return "refused";
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate_limited";
  return "other";
}
