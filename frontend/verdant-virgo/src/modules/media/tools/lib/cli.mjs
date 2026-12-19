// generate-photos.mjs の引数の読み取りと、書き込みの失敗の分類（純粋な関数。2026-12-19 の Task 10B の修正 1。レビューの Minor 8）。
// ファイル・ネットワーク・環境変数に触らない。単体テストは tests/modules/media/cli.test.ts。

/** "a, b,,c" → ["a", "b", "c"]（空の項目は捨てる） */
export function parseKeys(value) {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * --select の値（"<key>=<n>,<key>=<n>…"）を、書き込みの前に全部確かめて [{ key, n }] にする。
 * 1 組でも形が違う・scenes.json に無い場面・候補の番号が 1〜4 の外・同じ場面が 2 回、のどれかがあれば、誤りを全部並べて Error を投げる
 * （途中まで WebP を書いてから止まらないため）。
 * @param {string | undefined} value
 * @param {readonly string[]} sceneKeys scenes.json のキー
 */
export function parseSelectPairs(value, sceneKeys) {
  const items = parseKeys(value);
  if (items.length === 0)
    throw new Error("--select に組がありません（形は <key>=<n>[,<key>=<n>…]）");
  const known = new Set(sceneKeys);
  const seen = new Set();
  const pairs = [];
  const errors = [];
  for (const item of items) {
    const match = /^([A-Za-z0-9]+)=([1-4])$/.exec(item);
    if (!match) {
      errors.push(`形は <key>=<n>（n は 1〜4）: ${item}`);
      continue;
    }
    const [, key, n] = match;
    if (!known.has(key)) errors.push(`scenes.json に無い場面: ${key}`);
    else if (seen.has(key)) errors.push(`同じ場面が 2 回: ${key}`);
    else {
      seen.add(key);
      pairs.push({ key, n: Number(n) });
    }
  }
  if (errors.length > 0) throw new Error(errors.join("\n"));
  return pairs;
}

/** --sheet に並べる場面。--scenes が無い・空なら Error（空の一覧の画像を作らない） */
export function requireSheetScenes(keys) {
  if (!keys || keys.length === 0)
    throw new Error("--sheet には --scenes <key>[,<key>…] が要ります");
  return keys;
}

/** 書き込みの失敗の code（ENOSPC など）。E と英大文字だけのものだけを返す（ほかの文字列を画面に出さない） */
function errnoCode(error) {
  const code = error && typeof error === "object" ? error.code : undefined;
  return typeof code === "string" && /^E[A-Z]+$/.test(code) ? code : undefined;
}

/**
 * ファイルの書き込みの失敗を分類する（生成の失敗〈classifyImageError〉とは分ける）。
 * 返すのは「分類 (code)」の文字列だけ。エラーの本文（パス・メッセージ）は返さない。
 *   disk_full: ENOSPC・EDQUOT／permission: EACCES・EPERM・EROFS／write: そのほか
 */
export function describeWriteError(error) {
  const code = errnoCode(error);
  let kind = "write";
  if (code === "ENOSPC" || code === "EDQUOT") kind = "disk_full";
  else if (code === "EACCES" || code === "EPERM" || code === "EROFS")
    kind = "permission";
  return code ? `${kind} (${code})` : kind;
}
