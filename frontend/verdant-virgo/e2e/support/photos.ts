// 写真の一覧（src/modules/media/lib/photos.ts）の alt を、e2e から読む（2026-12-19 の Task 10B の修正 1。レビューの Minor 3）。
// e2e は photos.ts を import できない（.webp の import を Playwright の読み込みが解けない）。正規表現ではなく TypeScript の構文木から
// `export const PHOTOS = { <key>: { alt: "…" } }` を読むので、字下げ・改行・引用符の種類が変わっても同じ値が取れる。正本は photos.ts だけ。
import { readFileSync } from "node:fs";
import ts from "typescript";

let cache: Map<string, string> | undefined;

function readAlts(): Map<string, string> {
  const path = new URL(
    "../../src/modules/media/lib/photos.ts",
    import.meta.url,
  );
  const source = ts.createSourceFile(
    "photos.ts",
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const alts = new Map<string, string>();
  const nameOf = (name: ts.PropertyName) =>
    ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined;
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "PHOTOS" &&
      node.initializer
    ) {
      let init: ts.Expression = node.initializer;
      while (
        ts.isAsExpression(init) ||
        ts.isSatisfiesExpression(init) ||
        ts.isParenthesizedExpression(init)
      )
        init = init.expression;
      if (!ts.isObjectLiteralExpression(init))
        throw new Error("photos.ts の PHOTOS がオブジェクトの直書きでない");
      for (const entry of init.properties) {
        if (
          !ts.isPropertyAssignment(entry) ||
          !ts.isObjectLiteralExpression(entry.initializer)
        )
          continue;
        const key = nameOf(entry.name);
        for (const field of entry.initializer.properties) {
          if (
            key &&
            ts.isPropertyAssignment(field) &&
            nameOf(field.name) === "alt" &&
            (ts.isStringLiteral(field.initializer) ||
              ts.isNoSubstitutionTemplateLiteral(field.initializer))
          )
            alts.set(key, field.initializer.text);
        }
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (alts.size === 0)
    throw new Error("photos.ts の PHOTOS から alt を 1 つも読めない");
  return alts;
}

/** PHOTOS[key].alt（無ければ投げる） */
export function photoAlt(key: string): string {
  cache ??= readAlts();
  const alt = cache.get(key);
  if (alt === undefined)
    throw new Error(`photos.ts の PHOTOS に ${key} の alt が無い`);
  return alt;
}
