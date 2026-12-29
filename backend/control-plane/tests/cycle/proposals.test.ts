import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PROPOSALS_DIR } from "../../src/constants/paths.js";
import { readProposalText } from "../../src/cycle/proposals.js";

let checkout: string;

beforeEach(() => {
  checkout = mkdtempSync(join(tmpdir(), "proposals-"));
  mkdirSync(join(checkout, PROPOSALS_DIR), { recursive: true });
});

afterEach(() => {
  rmSync(checkout, { recursive: true, force: true });
});

const put = (name: string, text: string) => writeFileSync(join(checkout, PROPOSALS_DIR, name), text);

describe("readProposalText", () => {
  describe("正常系", () => {
    it("frontmatter と本文を含むファイルの全文を、そのまま返す", async () => {
      const text = "---\r\nproposal_id: PRP-2026-0001\r\n---\r\n\r\n# 説明\r\n";
      put("PRP-2026-0001.md", text);
      await expect(readProposalText(checkout, "PRP-2026-0001")).resolves.toBe(text);
    });
  });

  describe("異常系", () => {
    it("空入力: ID が空なら null", async () => {
      put(".md", "読ませない");
      await expect(readProposalText(checkout, "")).resolves.toBeNull();
    });

    it.each([
      ["拡張子を付けた名前", "PRP-2026-0001.md"],
      ["提案でないファイル", "_template"],
      ["置き場の外を指す", "../../outside"],
      ["ID の後ろにパスを足す", "PRP-2026-0001/../_template"],
      ["連番の桁が違う", "PRP-2026-1"],
      ["末尾の改行", "PRP-2026-0001\n"],
    ])("入力: 形の違う ID（%s）は、ファイルがあっても null", async (_label, proposalId) => {
      put("PRP-2026-0001.md", "本文");
      put("_template.md", "テンプレート");
      writeFileSync(join(checkout, "outside.md"), "置き場の外");
      await expect(readProposalText(checkout, proposalId)).resolves.toBeNull();
    });

    it("サーバ: ファイルが無ければ null", async () => {
      await expect(readProposalText(checkout, "PRP-2026-0002")).resolves.toBeNull();
    });

    it("サーバ: 無い以外の読み込みの失敗は、例外のまま投げる", async () => {
      mkdirSync(join(checkout, PROPOSALS_DIR, "PRP-2026-0003.md"));
      await expect(readProposalText(checkout, "PRP-2026-0003")).rejects.toMatchObject({ code: "EISDIR" });
    });
  });
});
