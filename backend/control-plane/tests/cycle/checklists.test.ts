import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { APPROVAL_CHECKLISTS_FILE } from "../../src/constants/paths.js";
import type { CycleItemPreview } from "../../src/contract.js";
import { checklistFor, loadChecklists } from "../../src/cycle/checklists.js";
import { tempDir, writeAt } from "../helpers/runner.js";
import { repositoryRoot } from "../helpers/store.js";

const yaml = (kinds: string[]) => kinds.map((kind) => `${kind}:\n  - id: checked-${kind}\n    label: 確かめた\n`).join("") + "deploy: []\nproposal: []\n";

let mainCheckout: string;
let cleanup: () => void;
beforeEach(() => {
  ({ dir: mainCheckout, cleanup } = tempDir("cp-cycle-checklists-"));
});
afterEach(() => cleanup());

describe("loadChecklists の distributable", () => {
  describe("正常系", () => {
    it("distributable の確認項目を読む", async () => {
      writeAt(mainCheckout, APPROVAL_CHECKLISTS_FILE, yaml(["article", "campaign", "distributable", "code", "manual"]));
      expect((await loadChecklists(mainCheckout)).distributable).toEqual([{ id: "checked-distributable", label: "確かめた" }]);
    });

    const useRealDefinition = () =>
      writeAt(mainCheckout, APPROVAL_CHECKLISTS_FILE, readFileSync(join(repositoryRoot()!, APPROVAL_CHECKLISTS_FILE), "utf8"));

    it.skipIf(!repositoryRoot())("実在の定義: distributable は Plugin と 1 次資料の項目と、article の項目を同じ id と文言で持ち、zip-opened を足す", async () => {
      useRealDefinition();
      const { article, distributable } = await loadChecklists(mainCheckout);
      expect(distributable.map((entry) => entry.id)).toEqual([
        "primary-sources",
        "no-legal-assertion",
        "plugin-no-sensitive-data",
        "plugin-license-clean",
        ...article.map((entry) => entry.id),
        "zip-opened",
      ]);
      for (const entry of article) expect(distributable).toContainEqual(entry);
    });

    it.skipIf(!repositoryRoot())("実在の定義: campaign はメールの項目だけ。旧い形には distributable の項目（id が重ならないもの）を足す", async () => {
      useRealDefinition();
      const checklists = await loadChecklists(mainCheckout);
      const own = ["anti-spam-law", "consented-recipients", "premiums-labeling", "email-facts-sourced", "link-utm"];
      expect(checklists.campaign.map((entry) => entry.id)).toEqual(own);
      const preview = { kind: "campaign", introduces: true } as CycleItemPreview;
      expect(checklistFor({ kind: "campaign", preview }, checklists)).toEqual(checklists.campaign);
      const legacy = checklistFor({ kind: "campaign", preview: { kind: "campaign" } as CycleItemPreview }, checklists);
      expect(legacy.map((entry) => entry.id)).toEqual([
        ...own,
        "primary-sources",
        "no-legal-assertion",
        "plugin-no-sensitive-data",
        "plugin-license-clean",
        "facts-sourced",
        "quotation-copyright",
        "cover-ai-safe",
        "description-fit",
        "zip-opened",
      ]);
    });
  });

  describe("異常系", () => {
    it("空入力: distributable が無い定義は読み込みの誤り", async () => {
      writeAt(mainCheckout, APPROVAL_CHECKLISTS_FILE, yaml(["article", "campaign", "code", "manual"]));
      await expect(loadChecklists(mainCheckout)).rejects.toThrow("確認項目が空（distributable）");
    });
  });
});
