// 基準 D の例外: テスト対象そのものが SQL（スキーマと PRAGMA user_version）のため、node:sqlite は差し替えず
// :memory: の実 SQLite で確かめる。
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { migrate } from "../../src/store/migrations.js";

function userVersion(db: DatabaseSync): number {
  return (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
}

function tables(db: DatabaseSync): string[] {
  return (
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]
  ).map((row) => row.name);
}

/** 版 3 までの cycle_items（distributable を足す前の CHECK） */
const CYCLE_ITEMS_V3 = `
  CREATE TABLE cycle_items (
    item_id TEXT PRIMARY KEY,
    cycle_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('article', 'campaign', 'code', 'deploy', 'proposal', 'manual')),
    stage TEXT NOT NULL CHECK (stage IN ('collect', 'propose', 'draft', 'review', 'publish', 'evaluate', 'deploy')),
    source_ref TEXT NOT NULL,
    proposal_id TEXT,
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    evidence_json TEXT NOT NULL DEFAULT '[]',
    preview_json TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('preparing', 'awaiting_review', 'approved', 'executed', 'confirmed', 'rejected', 'failed_check')),
    state_reason TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    reflected_at TEXT,
    UNIQUE (kind, source_ref)
  );
  CREATE INDEX cycle_items_cycle ON cycle_items (cycle_id, item_id);
`;

function insertItem(db: DatabaseSync, itemId: string, kind: string, sourceRef: string): void {
  db.prepare(
    `INSERT INTO cycle_items (item_id, cycle_id, kind, stage, source_ref, proposal_id, title, summary, evidence_json, preview_json,
       state, state_reason, created_at, updated_at, reflected_at)
     VALUES (?, 'C-2026-12-28', ?, 'draft', ?, 'PRP-2026-0001', '題', '要約', '[]', '{"kind":"pending"}', 'confirmed', '理由', 'c', 'u', 'r')`,
  ).run(itemId, kind, sourceRef);
}

const allItems = (db: DatabaseSync) => db.prepare("SELECT * FROM cycle_items ORDER BY item_id").all();

describe("migrate", () => {
  describe("正常系", () => {
    it("版 3 の DB は、周の項目の行と索引を保ったまま distributable・plan の項目が入るようになる", () => {
      const db = new DatabaseSync(":memory:");
      db.exec(CYCLE_ITEMS_V3);
      db.exec("PRAGMA user_version = 3");
      insertItem(db, "a", "campaign", "PRP-2026-0001");
      insertItem(db, "b", "manual", "PRP-2026-0002");
      const before = allItems(db);

      migrate(db);

      expect(userVersion(db)).toBe(5);
      expect(allItems(db)).toEqual(before);
      expect(tables(db)).toEqual(["cycle_items"]);
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'cycle_items_cycle'").get()).toEqual({
        name: "cycle_items_cycle",
      });
      expect(() => insertItem(db, "c", "distributable", "PRP-2026-0003")).not.toThrow();
      expect(() => insertItem(db, "e", "plan", "PRP-2026-0003")).not.toThrow();
      expect(() => insertItem(db, "d", "campaign", "PRP-2026-0001")).toThrow(/UNIQUE/);
    });

    it("空入力: 空の DB に 9 つのテーブルを作り、user_version を進める", () => {
      const db = new DatabaseSync(":memory:");
      migrate(db);
      expect(tables(db)).toEqual([
        "cycle_approvals",
        "cycle_items",
        "cycles",
        "kv",
        "leases",
        "miswrite_candidates",
        "model_setting_changes",
        "model_settings",
        "runs"
      ]);
      expect(userVersion(db)).toBeGreaterThanOrEqual(1);
    });

    it("2 回目以降は何もしない（冪等）。データも残る", () => {
      const db = new DatabaseSync(":memory:");
      migrate(db);
      const version = userVersion(db);
      db.prepare("INSERT INTO kv (key, value, updated_at) VALUES ('k', 'v', 't')").run();
      expect(() => migrate(db)).not.toThrow();
      expect(() => migrate(db)).not.toThrow();
      expect(userVersion(db)).toBe(version);
      expect(db.prepare("SELECT value FROM kv WHERE key = 'k'").get()).toEqual({ value: "v" });
    });

    it("CHECK 制約の範囲内の trigger_kind・status・outcome は入る", () => {
      const db = new DatabaseSync(":memory:");
      migrate(db);
      const insert = db.prepare(
        "INSERT INTO runs (run_id, trigger_kind, status, started_at, outcome) VALUES (?, ?, ?, '2026-10-05T00:00:00+09:00', ?)",
      );
      expect(() => insert.run("a", "schedule", "running", null)).not.toThrow();
      expect(() => insert.run("b", "proposal", "finished", "skipped")).not.toThrow();
    });
  });

  describe("異常系", () => {
    it("入力: 周の項目の kind は CHECK 制約で縛ったまま", () => {
      const db = new DatabaseSync(":memory:");
      migrate(db);
      expect(() => insertItem(db, "a", "video", "PRP-2026-0001")).toThrow(/CHECK/);
    });

    it("入力: コードより新しい版の DB は開かずに例外にする（版番号を含める）", () => {
      const db = new DatabaseSync(":memory:");
      migrate(db);
      const newer = userVersion(db) + 1;
      db.exec(`PRAGMA user_version = ${newer}`);
      expect(() => migrate(db)).toThrow(new RegExp(`（${newer}）`));
    });

    it("サーバ: 途中で失敗した版は ROLLBACK され、作りかけのテーブルも user_version も残らない", () => {
      const db = new DatabaseSync(":memory:");
      // 版 1 の途中（kv の CREATE）で衝突させる
      db.exec("CREATE TABLE kv (x INTEGER)");
      expect(() => migrate(db)).toThrow();
      expect(userVersion(db)).toBe(0);
      expect(tables(db)).toEqual(["kv"]);
      // 失敗のあともトランザクションは残っていない（次の BEGIN が通る）
      expect(() => db.exec("BEGIN IMMEDIATE; ROLLBACK;")).not.toThrow();
    });

    it("サーバ: 閉じた DB は例外にする", () => {
      const db = new DatabaseSync(":memory:");
      db.close();
      expect(() => migrate(db)).toThrow();
    });

    it("入力: CHECK 制約で trigger_kind・status・outcome の値を縛る", () => {
      const db = new DatabaseSync(":memory:");
      migrate(db);
      const insert = (trigger: string, status: string, outcome: string | null) =>
        db
          .prepare(
            "INSERT INTO runs (run_id, trigger_kind, status, started_at, outcome) VALUES (?, ?, ?, '2026-10-05T00:00:00+09:00', ?)",
          )
          .run(`${trigger}-${status}-${outcome}`, trigger, status, outcome);
      expect(() => insert("schedule", "running", null)).not.toThrow();
      expect(() => insert("cron", "running", null)).toThrow(/CHECK/);
      expect(() => insert("manual", "done", null)).toThrow(/CHECK/);
      expect(() => insert("proposal", "finished", "error")).toThrow(/CHECK/);
      expect(() => insert("proposal", "finished", "skipped")).not.toThrow();
    });

    it("空入力: runs の必須の列（trigger_kind・status・started_at）が無ければ NOT NULL で入らない", () => {
      const db = new DatabaseSync(":memory:");
      migrate(db);
      expect(() => db.prepare("INSERT INTO runs (run_id) VALUES ('x')").run()).toThrow(/NOT NULL/);
    });
  });
});
