// 配布物（Agent 用の Plugin とその紹介記事。E-13 の change.kind は distributable）の識別子と、change.description の先頭の行の読み取り。
// 版（新規か改訂か）と対象の記事は監視アプリがここで読んだ値から決め、エージェントには選ばせない。
import type { CycleItem, CycleItemPreview, Reader } from "../contract.js";
import type { Proposal } from "../definitions/proposal.js";
import type { CycleStore } from "../store/cycles.js";
import { withoutQuery } from "./urls.js";

export type { Reader };

/** 画面と理由の文に出す配布の種類の呼び方 */
export const MEDIA_KIND_LABEL = { zip: "zip", pdf: "PDF", video: "動画" } as const;

/** 配布物の作成（distributable-builder）の対象。新規か、確かめ済みの前の版の記事の改訂か */
export type DistributableTarget =
  | { kind: "new" }
  | {
      kind: "revision";
      documentId: string;
      previousProposalId: string;
      previousVersion: number;
      /** 直す元の Plugin の原稿（campaign-assets/<これ>/plugin/）がある E-13。前の版が Plugin を変えていなければ、それより前の版になる */
      pluginProposalId: string;
    };

/** 確かめ済みの（公開サイトに出た）配布物の 1 つの版 */
export type PublishedVersion = {
  theme: string;
  version: number;
  proposalId: string;
  reader: Reader;
  documentId: string;
  slug: string;
  pluginChanged: boolean;
  confirmedAt: string;
};

/** 旧い形（campaign の項目が記事と Plugin も持つ）で作った 1 件。配布物の版 1 として扱う */
export const LEGACY_BUNDLE = {
  proposalId: "PRP-2026-0007",
  theme: "welfare-annual-compliance",
  version: 1,
  reader: "welfare_partner",
} as const;

const SLUG = "[a-z0-9]+(?:-[a-z0-9]+)*";
const IDENTIFIER = new RegExp(`^distributable:(${SLUG})@v([1-9][0-9]*)$`);
const NOTICE_IDENTIFIER = new RegExp(`^segment:[^#]+#(${SLUG})@v([1-9][0-9]*)$`);
const NOTICE_LINE = /^配布物の提案: (PRP-\d{4}-\d{4})$/;
const INTRODUCED_LINE = new RegExp(`^紹介する記事: /blog/(${SLUG})/$`);
const READER_LINE = /^読者: (midsize_owner|welfare_partner)$/;
const EDITION_LINE = /^版: (新規|改訂)$/;
const PLUGIN_LINE = /^Plugin の変更: (あり|なし)$/;

const linesOf = (text: string): string[] => text.split(/\r?\n/);

/** target.identifier（`distributable:<テーマの slug>@v<版>`）を読む。形が違えば null */
export function parseDistributableIdentifier(identifier: string): { theme: string; version: number } | null {
  const match = IDENTIFIER.exec(identifier);
  if (!match) return null;
  const version = Number(match[2]);
  return Number.isSafeInteger(version) ? { theme: match[1]!, version } : null;
}

/**
 * change.description の先頭の 3 行（読者・版・Plugin の変更の順。行の全体が一致するものだけ）を読む。
 * 形が違う・新規なのに Plugin の変更がなし（配るものが無い）なら null
 */
export function parseDistributableHeader(
  description: string,
): { reader: Reader; edition: "new" | "revision"; pluginChanged: boolean } | null {
  const [readerLine = "", editionLine = "", pluginLine = ""] = linesOf(description);
  const reader = READER_LINE.exec(readerLine)?.[1];
  const edition = EDITION_LINE.exec(editionLine)?.[1];
  const plugin = PLUGIN_LINE.exec(pluginLine)?.[1];
  if (!reader || !edition || !plugin) return null;
  if (edition === "新規" && plugin === "なし") return null;
  return { reader: reader as Reader, edition: edition === "新規" ? "new" : "revision", pluginChanged: plugin === "あり" };
}

const BLOG_PATH = new RegExp(`/blog/(${SLUG})/$`);

/** 旧い形の campaign の項目（記事と配布ファイルも持つ。公開済みの記事を紹介する形の introduces が無い） */
export function isLegacyCampaign(preview: CycleItemPreview): boolean {
  return preview.kind === "campaign" && !preview.introduces;
}

/** 公開サイトの記事の URL（/blog/<slug>/。クエリは見ない）の slug。記事の URL でなければ null */
export function linkedSlugOf(url: string): string | null {
  return BLOG_PATH.exec(withoutQuery(url))?.[1] ?? null;
}

/**
 * 確かめ済みの配布物の版。distributable の項目と、旧い形（LEGACY_BUNDLE）の campaign の項目が元。
 * confirmedAt は reflectedAt を先に見る（反映の記録で updatedAt が進むため）
 */
export function publishedVersions(cycles: Pick<CycleStore, "listItemsByKind">): PublishedVersion[] {
  const versions: PublishedVersion[] = [];
  for (const item of cycles.listItemsByKind("distributable", ["confirmed"])) {
    const preview = item.preview;
    if (preview.kind !== "distributable") continue;
    versions.push({
      theme: preview.theme,
      version: preview.version,
      proposalId: item.proposalId ?? item.sourceRef,
      reader: preview.reader,
      documentId: preview.documentId,
      slug: preview.slug,
      pluginChanged: preview.pluginChanged,
      confirmedAt: item.reflectedAt ?? item.updatedAt,
    });
  }
  for (const item of cycles.listItemsByKind("campaign", ["confirmed"])) {
    const preview = item.preview;
    if (item.proposalId !== LEGACY_BUNDLE.proposalId || preview.kind !== "campaign") continue;
    // 旧い形の項目は記事の slug を持たないので、メールのリンク先（/blog/<slug>/）から取る。取れない項目は数えない
    const slug = linkedSlugOf(preview.linkUrl);
    if (!slug) continue;
    versions.push({
      theme: LEGACY_BUNDLE.theme,
      version: LEGACY_BUNDLE.version,
      proposalId: LEGACY_BUNDLE.proposalId,
      reader: LEGACY_BUNDLE.reader,
      documentId: preview.articleDocumentId,
      slug,
      pluginChanged: true,
      confirmedAt: item.reflectedAt ?? item.updatedAt,
    });
  }
  return versions;
}

/** 配布物の項目の版と、その元の E-13 */
export type ItemVersion = { theme: string; version: number; proposalId: string };

/**
 * 項目のテーマと版。中身がまだ無い項目（準備中・中身ができる前に差し戻したもの）は、元の E-13 の識別子から取る。
 * identifiers は proposal_id → target.identifier。読めなければ theme・version は null
 */
function itemVersionOf(item: CycleItem, identifiers: ReadonlyMap<string, string>): ItemVersion | { theme: null; proposalId: string } {
  const proposalId = item.proposalId ?? item.sourceRef;
  const { preview } = item;
  const identifier = preview.kind === "distributable" ? `distributable:${preview.theme}@v${preview.version}` : (identifiers.get(proposalId) ?? "");
  const parsed = parseDistributableIdentifier(identifier);
  return parsed ? { ...parsed, proposalId } : { theme: null, proposalId };
}

/** 差し戻し（rejected）になった配布物の版。同じ版がやり直されて確かめ済みならそちらを優先して除く。unreadable はテーマと版を読めなかった項目の E-13 */
export function rejectedVersions(
  cycles: Pick<CycleStore, "listItemsByKind">,
  identifiers: ReadonlyMap<string, string>,
): { versions: ItemVersion[]; unreadable: string[] } {
  const published = publishedVersions(cycles);
  const versions: ItemVersion[] = [];
  const unreadable: string[] = [];
  for (const item of cycles.listItemsByKind("distributable", ["rejected"])) {
    const found = itemVersionOf(item, identifiers);
    if (found.theme === null) unreadable.push(found.proposalId);
    else if (!published.some((entry) => entry.theme === found.theme && entry.version === found.version)) versions.push(found);
  }
  return { versions, unreadable };
}

/**
 * 差し戻した一式（作業場の campaign-assets/<PRP>/）の E-13。動画の書き出しとアップロードの対象から外す
 * （処理すると、却下したファイルが、同じ記事を直す次の版の下書きに混ざる）。
 * 項目の種類は distributable（旧い一式の LEGACY_BUNDLE だけ campaign）。項目が複数あれば最も新しいもので決める。
 * 項目が無い E-13 は入れない（やり直しでは人が項目の行を消すため）
 */
export function rejectedBundles(cycles: Pick<CycleStore, "listItemsByKind">): Set<string> {
  const latest = new Map<string, CycleItem["state"]>();
  // 一覧は作成順なので、後のもので上書きする
  for (const kind of ["distributable", "campaign"] as const) {
    for (const item of cycles.listItemsByKind(kind)) {
      const proposalId = item.proposalId ?? item.sourceRef;
      if ((proposalId === LEGACY_BUNDLE.proposalId) === (kind === "campaign")) latest.set(proposalId, item.state);
    }
  }
  return new Set([...latest].filter(([, state]) => state === "rejected").map(([proposalId]) => proposalId));
}

/**
 * 同じテーマに、確かめ済みでも差し戻しでもない配布物の項目（proposalId 自身のものは除く）があれば、起動しない理由。無ければ null。
 * 改訂はどれも同じ記事の下書きを直すので、2 つを同時に進めると、人が確かめていない直しまで公開されうる。
 * テーマを読めない項目があるときも、同じテーマでないと言えないので起動しない
 */
export function inProgressReason(
  cycles: Pick<CycleStore, "listItemsByKind">,
  theme: string,
  proposalId: string,
  identifiers: ReadonlyMap<string, string>,
): string | null {
  for (const item of cycles.listItemsByKind("distributable")) {
    if (item.state === "confirmed" || item.state === "rejected") continue;
    const found = itemVersionOf(item, identifiers);
    if (found.proposalId === proposalId) continue;
    if (found.theme === null) return `作業中の配布物 ${found.proposalId} のテーマを読めないので、同じテーマでないことを確かめられない（${item.state}）`;
    if (found.theme === theme) return `同じテーマの配布物 ${theme}@v${found.version}（${found.proposalId}）が作業中（${item.state}）。確かめ済みか差し戻しになってから起動する`;
  }
  return null;
}

/** 版が最も大きいもの。無ければ null */
export const latestOf = (versions: PublishedVersion[]): PublishedVersion | null =>
  versions.reduce<PublishedVersion | null>((max, entry) => (max === null || entry.version > max.version ? entry : max), null);

/**
 * distributable の E-13 の対象を決める。起動できないときは理由（skip）。
 * 新規は @v1 で同じテーマの確かめ済みの版が無いとき、改訂は確かめ済みの最大の版より大きい番号のときだけ
 * （却下・差し戻しになった版の番号は使わずに飛ばすので、続きの番号とは限らない）。
 * 改訂では、直す元の Plugin の版（Plugin を変えた最大の版）もここで決める。
 */
export function resolveDistributableTarget(proposal: Proposal, versions: PublishedVersion[]): DistributableTarget | { skip: string } {
  const identifier = proposal.target.identifier;
  const parsed = parseDistributableIdentifier(identifier);
  if (!parsed) return { skip: `識別子 ${identifier} が distributable:<テーマの slug>@v<版> の形でない` };
  const header = parseDistributableHeader(proposal.change.description);
  if (!header) return { skip: `${identifier}: change.description の先頭の 3 行（読者・版・Plugin の変更）を読めない` };

  const sameTheme = versions.filter((entry) => entry.theme === parsed.theme);
  const latest = latestOf(sameTheme);
  if (header.edition === "new") {
    if (parsed.version === 1 && latest === null) return { kind: "new" };
  } else if (parsed.version >= 2 && latest !== null && parsed.version > latest.version) {
    const plugin = latestOf(sameTheme.filter((entry) => entry.pluginChanged));
    if (plugin === null) return { skip: `${identifier}: 直す元にする Plugin（Plugin を変えた確かめ済みの版）が無い` };
    return {
      kind: "revision",
      documentId: latest.documentId,
      previousProposalId: latest.proposalId,
      previousVersion: latest.version,
      pluginProposalId: plugin.proposalId,
    };
  }
  const edition = header.edition === "new" ? "新規" : "改訂";
  const confirmed = latest === null ? "確かめ済みの版は無い" : `確かめ済みの最大の版は ${latest.version}`;
  return { skip: `${identifier}（版: ${edition}）は起動できない（${confirmed}。新規は @v1、改訂は確かめ済みの最大の版より大きい番号だけ）` };
}

/** change.description の 2 行目の `紹介する記事: /blog/<slug>/` の slug。無ければ null（公開サイトの中の記事だけを受け付ける） */
export function introducedSlugOf(description: string): string | null {
  return INTRODUCED_LINE.exec(linesOf(description)[1] ?? "")?.[1] ?? null;
}

/** change.description の 3 行目の `配布物の提案: <PRP>` の PRP（改訂のお知らせだけが持つ）。無ければ null */
export function noticeProposalIdOf(description: string): string | null {
  return NOTICE_LINE.exec(linesOf(description)[2] ?? "")?.[1] ?? null;
}

/**
 * 改訂のお知らせ（`segment:<alias>#<テーマの slug>@v<版>` の email_campaign）が、確かめ済みの版を指し、先頭の 3 行がその版と合っているか。
 * 指していなければ起動しない理由。版の付かない識別子（ふつうのメール）と、合っているお知らせは null。
 * 起動してから campaign-planner が止まると、その E-13 は選び直されず、お知らせの約束が抜け落ちるため、起動の前に見る。
 */
export function checkRevisionNotice(proposal: Proposal, versions: PublishedVersion[]): string | null {
  const identifier = proposal.target.identifier;
  // slug に @ は入らないので、# の後ろに @ があれば版を付けるつもりのもの。形が違ってもふつうのメールとみなさない
  if (!/#.*@/.test(identifier)) return null;
  const match = NOTICE_IDENTIFIER.exec(identifier);
  if (!match) return `識別子 ${identifier} が segment:<alias>#<テーマの slug>@v<版> の形でない`;
  const proposalId = noticeProposalIdOf(proposal.change.description);
  if (proposalId === null) return `${identifier}: change.description の 3 行目に配布物の提案の行（配布物の提案: PRP-YYYY-NNNN）が無い`;
  const theme = match[1]!;
  const version = Number(match[2]);
  const same = versions.filter((entry) => entry.theme === theme && entry.version === version);
  if (same.length === 0) return `${identifier}: 配布物の ${theme}@v${version} は確かめ済みでない`;
  const found = same.find((entry) => entry.proposalId === proposalId);
  if (!found) {
    return `${identifier}: 3 行目の ${proposalId} は ${theme}@v${version} の提案でない（${same.map((entry) => entry.proposalId).join("・")}）`;
  }
  if (!found.pluginChanged) return `${identifier}: ${proposalId} は Plugin を変えていない版なので、お知らせの対象でない`;
  const { description } = proposal.change;
  if (READER_LINE.exec(linesOf(description)[0] ?? "")?.[1] !== found.reader) {
    return `${identifier}: 1 行目の読者が、${proposalId} の読者（${found.reader}）と違う`;
  }
  if (introducedSlugOf(description) !== found.slug) return `${identifier}: 2 行目の紹介する記事が、${proposalId} の紹介記事（/blog/${found.slug}/）と違う`;
  return null;
}
