// 公開サイトの setup（verdant-virgo）が、登録の枠のフォーム ID（MAUTIC_FORM_ID_OPTIN。任意）を無くても止めずに知らせることの単体テスト。
// 本番の check だけを見る（承認済みの main のチェックアウトは一時ディレクトリ。HTTP は偽物）。
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeCtx } from "../helpers/fake-ctx.mjs";
import { makeTempDir, removeTempDir } from "../helpers/temp-home.mjs";

const site = await import("../../../frontend/verdant-virgo/setup/index.mjs");

const MISSING = "MAUTIC_FORM_ID_OPTIN が無いので、配布ファイルのある記事に登録の枠が出ない（ビルドは止まらない）";

let checkout;
let worktree;
beforeEach(() => {
  checkout = makeTempDir("comegin-checkout-");
  worktree = makeTempDir("comegin-worktree-");
});
afterEach(() => {
  for (const d of [checkout, worktree]) removeTempDir(d);
});

/** 環境変数ファイルに optin の値だけを書いて check する */
async function checked(optin) {
  const dir = join(checkout, "frontend/verdant-virgo");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, ".env.production");
  writeFileSync(file, `SITE_URL=https://comegin.com\nMAUTIC_FORM_ID_CONSULT=1\nMAUTIC_FORM_ID_OPTIN=${optin}\n`);
  chmodSync(file, 0o600);
  return site.check(fakeCtx({ conf: { SITE_BUILD_CHECKOUT: checkout }, overrides: { phase: "apps", REPO: checkout, W: checkout, WORKTREE: worktree } }));
}

describe("verdant-virgo の check（MAUTIC_FORM_ID_OPTIN）", () => {
  describe("正常系", () => {
    it("入力: 数字の ID があれば、枠についての知らせも誤りも出さない", async () => {
      const { notes } = await checked("5");
      expect(notes.join("\n")).not.toContain("MAUTIC_FORM_ID_OPTIN");
    });
  });

  describe("異常系", () => {
    it("空入力: 無ければ「登録の枠が出ない」と知らせ、prod.conf に足りないキーには数えない", async () => {
      const { notes } = await checked("");
      expect(notes.some((n) => n.startsWith(MISSING))).toBe(true);
      expect(notes.find((n) => n.startsWith("prod.conf に無いキー"))).not.toContain("MAUTIC_FORM_ID_OPTIN");
    });

    it("入力: 数字でなければ誤りとして出す", async () => {
      const { notes } = await checked("optin");
      expect(notes).toContain("MAUTIC_FORM_ID_OPTIN が数字だけになっていない");
    });
  });
});
