// 起票（proposal-writer）と観測（analytics-reporter）に渡す、確かめ済みの配布物の版の行（配布物の設計書 6.2。2026-12-28）。
// - エージェントは周の項目を読めないので、監視アプリがプロンプトの末尾に 1 件 1 行で渡す（組み立ては engine.ts。SENT: の行と同じ）。
// - 最新の版だけにせず、すべての版を出す（お知らせしていない @v2 の後に本文だけの @v3 が確かめ済みになっても、お知らせが抜けないように）。
// - 行に入れる値は形を確かめたものだけ。合わない項目は飛ばす（例外を投げない。起動を止めない）。
import type { EngineContext } from "../context.js";
import { logLine } from "../log.js";
import { toIsoJst } from "../time.js";
import { parseDistributableIdentifier, publishedVersions, rejectedVersions, type PublishedVersion, type Reader } from "./distributable.js";

const PROPOSAL_ID = /^PRP-\d{4}-\d{4}$/;
const ARTICLE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const READERS: readonly Reader[] = ["midsize_owner", "welfare_partner"];

const isWellFormed = (entry: PublishedVersion): boolean =>
  parseDistributableIdentifier(`distributable:${entry.theme}@v${entry.version}`) !== null &&
  PROPOSAL_ID.test(entry.proposalId) &&
  READERS.includes(entry.reader) &&
  ARTICLE_SLUG.test(entry.slug) &&
  !Number.isNaN(Date.parse(entry.confirmedAt));

/** 飛ばした版は起票に使われず、お知らせも抜ける。気づけるように件数と提案の ID を残す（ID の形の合わないものは、値をログに出さず件数だけ） */
function warnSkipped(proposalIds: string[]): void {
  if (proposalIds.length === 0) return;
  const ids = proposalIds.filter((id) => PROPOSAL_ID.test(id));
  logLine("WARN", "dist-lines", `形の合わない配布物の版を ${proposalIds.length} 件飛ばした${ids.length > 0 ? `（${ids.join("・")}）` : ""}`);
}

/** 確かめ済みの配布物の版の DIST: の行。確かめ済みになった時刻の古い順。無ければ空 */
export function distributableLines(ctx: Pick<EngineContext, "cycles">): string[] {
  const all = publishedVersions(ctx.cycles);
  warnSkipped(all.filter((entry) => !isWellFormed(entry)).map((entry) => entry.proposalId));
  return all
    .filter(isWellFormed)
    .map((entry) => ({ entry, at: Date.parse(entry.confirmedAt) }))
    .sort((a, b) => a.at - b.at || a.entry.version - b.entry.version)
    .map(
      ({ entry, at }) =>
        `DIST: theme=${entry.theme} version=${entry.version} proposal_id=${entry.proposalId} reader=${entry.reader}` +
        ` article_path=/blog/${entry.slug}/ plugin_changed=${entry.pluginChanged ? "yes" : "no"} confirmed_at=${toIsoJst(new Date(at))}`,
    );
}

/**
 * 差し戻した配布物の版の DIST-REJECTED: の行（proposal-writer だけに渡す）。/cycle の差し戻しは E-13 に書かれず approved のままなので、
 * この行が無いと「まだ確かめていない版がある」と読んで、そのテーマの改訂が起票されなくなる。
 * identifiers は proposal_id → target.identifier（中身ができる前に差し戻した項目のテーマと版を取る）
 */
export function rejectedDistributableLines(ctx: Pick<EngineContext, "cycles">, identifiers: ReadonlyMap<string, string>): string[] {
  const { versions, unreadable } = rejectedVersions(ctx.cycles, identifiers);
  const usable = versions.filter((entry) => PROPOSAL_ID.test(entry.proposalId));
  warnSkipped([...unreadable, ...versions.filter((entry) => !usable.includes(entry)).map((entry) => entry.proposalId)]);
  return usable.map((entry) => `DIST-REJECTED: theme=${entry.theme} version=${entry.version} proposal_id=${entry.proposalId}`);
}
