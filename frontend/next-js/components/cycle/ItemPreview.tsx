"use client";

import Alert from "@cloudscape-design/components/alert";
import Box from "@cloudscape-design/components/box";
import ExpandableSection from "@cloudscape-design/components/expandable-section";
import KeyValuePairs from "@cloudscape-design/components/key-value-pairs";
import Link from "@cloudscape-design/components/link";
import SpaceBetween from "@cloudscape-design/components/space-between";
import StatusIndicator from "@cloudscape-design/components/status-indicator";
import type { CycleItem, CycleItemPreview } from "control-plane";
import { Markdown } from "@/components/common/Markdown";
import { formatTime } from "@/components/common/navigation";

const PR_STATE_LABEL = { open: "開いている（承認待ち）", approved: "承認済み", merged: "マージ済み", closed: "閉じられた" } as const;

type DistributablePreview = Extract<CycleItemPreview, { kind: "distributable" }>;

const READER_LABEL: Record<DistributablePreview["reader"], string> = {
  midsize_owner: "従業員 21〜100 人の会社の経営者",
  welfare_partner: "障害福祉・介護・児童の事業所の経営・管理側",
};

export const MEDIA_KIND_LABEL: Record<DistributablePreview["lostKinds"][number], string> = { zip: "zip", pdf: "PDF", video: "動画" };

const BUNDLE_LABEL: Record<NonNullable<DistributablePreview["plugin"]>["bundle"], string> = {
  none: "MCP サーバは無い",
  waiting: "MCP サーバの束ねがまだ（束ねのコマンドを人が実行する）",
  ready: "MCP サーバは束ね済み",
};

function List({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <span>{empty}</span>;
  return (
    <ul style={{ margin: 0, paddingInlineStart: 18 }}>
      {items.map((item, index) => (
        <li key={`${index}-${item}`} style={{ overflowWrap: "anywhere" }}>
          {item}
        </li>
      ))}
    </ul>
  );
}

function Cover({
  url,
  pendingFileId,
  bindWhen = "OK の後の手順で結ぶ",
}: {
  url: string | null;
  pendingFileId: number | null | undefined;
  /** 表紙にいつ結ぶか（配布物は結ぶまで OK できないので OK の前） */
  bindWhen?: string;
}) {
  return (
    <SpaceBetween size="xxs">
      {url ? (
        // 本番の Strapi のメディア（下書きの表紙）。next/image のドメイン設定は持たないため、そのまま出す
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="アイキャッチ画像（確認用）" style={{ maxWidth: "100%", maxHeight: 240, objectFit: "contain" }} />
      ) : (
        <span>なし</span>
      )}
      {pendingFileId != null ? (
        <Box variant="small" color="text-status-warning">
          アップロード済みで、まだ記事の表紙に結べていない画像がある（ファイル ID {pendingFileId}）。{bindWhen}
        </Box>
      ) : null}
    </SpaceBetween>
  );
}

function TextBox({ children }: { children: string }) {
  return (
    <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", border: "1px solid rgba(128,128,128,0.45)", borderRadius: 4, padding: 8 }}>
      {children}
    </div>
  );
}

/** セグメントの件数。-1 は件数を読めなかった（不明）。送り先の個人情報は、件数とセグメント名のほかは出さない */
export function segmentCountText(count: number): string {
  return count < 0 ? "件数は不明" : `${count} 件`;
}

/**
 * メールの差出人。fromName・fromAddress はこの欄を足す前の項目では欠ける（undefined は null と同じに扱う）。
 * Mautic で空（""）なら Mautic の既定の差出人になる
 */
function senderText(name: string | null | undefined, address: string | null | undefined): string {
  if (name && address) return `${name} <${address}>`;
  if (address) return address;
  if (name) return `${name}（アドレスは Mautic の既定）`;
  return "Mautic の既定の差出人";
}

type PlanEntry = Extract<CycleItemPreview, { kind: "plan" }>["plans"][number];

const PLAN_ROLE_LABEL: Record<PlanEntry["role"], string> = { explainer: "解説記事", support: "支える記事" };
const PLAN_STATE_LABEL: Record<PlanEntry["state"], string> = {
  waiting: "承認待ち",
  approved: "承認済み",
  sent_back: "差し戻し（書かない）",
  used: "承認済み（記事あり）",
};

type ItemState = Pick<CycleItem, "state" | "stateReason" | "campaignSend">;

/**
 * OK 済みのキャンペーンの「送信の予約中」。理由（campaign-send が書く、そろっていない条件など）があれば出す。
 * introduces（公開済みの記事を紹介する形）は、記事の公開と配信を待たない
 */
function Reservation({ stateReason, introduces }: { stateReason: string | null; introduces: boolean }) {
  const header = introduces ? "送信の予約中（監視アプリが送る）" : "送信の予約中（記事の公開と配信の後に、監視アプリが送る）";
  const waiting = introduces
    ? "まだ送信の条件を確かめていない。campaign-send の実行のとき（毎日 8:00〜23:00）に確かめる。"
    : "まだ送信の条件を確かめていない。配信を確かめた直後と、campaign-send の実行のとき（毎日 8:00〜23:00）に確かめる。";
  return (
    <Alert type="warning" header={header}>
      <span style={{ whiteSpace: "pre-wrap" }}>{stateReason ?? waiting}</span>
    </Alert>
  );
}

/** 配布ファイルの一覧（URL が無いものは、記事にまだ結ばれていない） */
function Assets({ assets }: { assets: DistributablePreview["assets"] }) {
  return <List items={assets.map((asset) => `${asset.name}（${asset.url ?? "記事にまだ結ばれていない"}）`)} empty="なし" />;
}

/** 配る Plugin の要約（原稿から読んだもの） */
function PluginSummary({ plugin }: { plugin: DistributablePreview["plugin"] }) {
  if (!plugin) return <span>原稿が無いか、読めない</span>;
  return (
    <SpaceBetween size="xxs">
      <span>
        {plugin.name}（版 {plugin.version}）
      </span>
      <span>Skill: {plugin.skills.join("・") || "なし"}</span>
      <span style={{ overflowWrap: "anywhere" }}>MCP のツール: {plugin.mcpTools.join("・") || "なし"}</span>
      <span>{BUNDLE_LABEL[plugin.bundle]}</span>
    </SpaceBetween>
  );
}

/** 監視アプリが送った記録（送った時刻・送信先・件数・送信数） */
function SentRecord({ sent }: { sent: NonNullable<CycleItem["campaignSend"]> }) {
  return (
    <KeyValuePairs
      columns={3}
      items={[
        { label: "送った時刻", value: formatTime(sent.sentAt) },
        { label: "送信先", value: `${sent.segmentName || "-"}（OK のとき ${segmentCountText(sent.segmentCount)}）` },
        { label: "送信数（Mautic）", value: sent.sentCount === null ? "まだ確かめていない" : `${sent.sentCount} 件` },
      ]}
    />
  );
}

/** 項目の中身の確認用の表示。種類ごとに違う。item（状態・理由・送った記録）は campaign の予約中・送った後の表示に使う */
export function ItemPreview({ preview, item }: { preview: CycleItemPreview; item?: ItemState }) {
  switch (preview.kind) {
    case "pending":
      return <StatusIndicator type="loading">作成中（中身はまだ無い）</StatusIndicator>;

    case "plan":
      return (
        <SpaceBetween size="m">
          <Box variant="small" color="text-body-secondary">
            OK はここでは押さない。Strapi で構成・数字・出典を確かめ、使う企画の plan_state を approved、使わない企画を sent_back にして保存する。承認した企画の記事は次の夜に作られる。この画面の表示は毎朝の
            cycle-collect で更新される。
          </Box>
          {preview.plans.map((plan) => (
            <SpaceBetween key={plan.documentId} size="xs">
              <KeyValuePairs
                columns={2}
                items={[
                  { label: PLAN_ROLE_LABEL[plan.role], value: plan.titleDraft },
                  { label: "状態", value: PLAN_STATE_LABEL[plan.state] },
                  { label: "狙う語句", value: `${plan.query}（月間検索数 ${plan.monthlyVolume ?? "不明"}）` },
                  {
                    label: "承認する所",
                    value: (
                      <Link href={plan.adminUrl} external externalIconAriaLabel="（新しいタブで開く）">
                        Strapi で企画を開く
                      </Link>
                    ),
                  },
                ]}
              />
              <ExpandableSection headerText={`${PLAN_ROLE_LABEL[plan.role]}の構成案`} defaultExpanded>
                <Markdown>{plan.outline}</Markdown>
              </ExpandableSection>
            </SpaceBetween>
          ))}
        </SpaceBetween>
      );

    case "distributable":
      return (
        <SpaceBetween size="m">
          {preview.foreignFiles?.length ? (
            <Alert type="error" header="この版のものでない配布ファイルが下書きにある">
              {preview.foreignFiles.join("・")}
              は、この版が上げたものでも、いま公開している記事にあるものでもない（差し戻した版の残りなど）。このまま公開すると一緒に配られるので、Strapi
              で紹介記事の下書きからそのファイルのブロックを外す。次の cycle-collect で中身が更新されると OK を出せる。
            </Alert>
          ) : null}
          {preview.lostKinds.length > 0 ? (
            <Alert type="error" header="このまま公開すると、公開サイトから無くなるものがある">
              いま公開している記事にある{preview.lostKinds.map((kind) => MEDIA_KIND_LABEL[kind]).join("・")}が、下書きに無い。下書きに入るまで OK は出せない。直せないときは差し戻す。
            </Alert>
          ) : null}
          <KeyValuePairs
            columns={2}
            items={[
              { label: "タイトル", value: preview.titleText },
              { label: "slug", value: <Box variant="code">{preview.slug}</Box> },
              {
                label: "テーマと版",
                value: `${preview.theme}（版 ${preview.version}・Plugin の変更 ${preview.pluginChanged ? "あり" : "なし"}）`,
              },
              { label: "読み手", value: READER_LABEL[preview.reader] },
              { label: `description（${[...preview.description].length} 文字）`, value: preview.description || "なし" },
              { label: "アイキャッチ画像", value: <Cover url={preview.coverUrl} pendingFileId={preview.coverPendingFileId} bindWhen="OK の前に結ぶ" /> },
              { label: "配布ファイル", value: <Assets assets={preview.assets} /> },
              { label: "配る Plugin", value: <PluginSummary plugin={preview.plugin} /> },
            ]}
          />
          <ExpandableSection headerText="紹介記事の本文">
            <Markdown>{preview.bodyMarkdown}</Markdown>
          </ExpandableSection>
        </SpaceBetween>
      );

    case "article":
      return (
        <SpaceBetween size="m">
          <KeyValuePairs
            columns={2}
            items={[
              { label: "タイトル", value: preview.titleText },
              { label: "slug", value: <Box variant="code">{preview.slug}</Box> },
              { label: `description（${[...preview.description].length} 文字）`, value: preview.description || "なし" },
              { label: "アイキャッチ画像", value: <Cover url={preview.coverUrl} pendingFileId={preview.coverPendingFileId} /> },
              // 支える記事だけが持つ。両方そろうまで OK できない
              ...(preview.explainer
                ? [
                    {
                      label: "解説記事",
                      value: `${preview.explainer.path}（${preview.explainer.published ? "公開済み" : "未公開"}・リンク${preview.explainer.linked ? "あり" : "なし"}）`,
                    },
                  ]
                : []),
            ]}
          />
          <ExpandableSection headerText="本文" defaultExpanded>
            <Markdown>{preview.bodyMarkdown}</Markdown>
          </ExpandableSection>
        </SpaceBetween>
      );

    case "campaign":
      return (
        <SpaceBetween size="m">
          {item?.state === "approved" ? <Reservation stateReason={item.stateReason} introduces={preview.introduces === true} /> : null}
          {item?.campaignSend ? <SentRecord sent={item.campaignSend} /> : null}
          <KeyValuePairs
            columns={2}
            items={[
              { label: "メールのリンク先", value: <span style={{ overflowWrap: "anywhere" }}>{preview.linkUrl}</span> },
              { label: "送信先のセグメント", value: `${preview.segmentName}（${segmentCountText(preview.segmentCount)}）` },
              { label: "差出人", value: senderText(preview.fromName, preview.fromAddress) },
              { label: "件名", value: preview.emailSubject },
              // 公開済みの記事を紹介する形は、配布ファイルを持たない
              ...(preview.introduces ? [] : [{ label: "配布ファイル", value: <Assets assets={preview.assets} /> }]),
            ]}
          />
          {preview.coverPendingFileId != null ? (
            <Box variant="small" color="text-status-warning">
              キャンペーンの記事の表紙に結べていない画像がある（ファイル ID {preview.coverPendingFileId}）。OK の後の手順で結ぶ
            </Box>
          ) : null}
          <ExpandableSection headerText="メールの本文" defaultExpanded>
            <TextBox>{preview.emailBody}</TextBox>
          </ExpandableSection>
        </SpaceBetween>
      );

    case "code":
      return (
        <SpaceBetween size="m">
          <KeyValuePairs
            columns={2}
            items={[
              { label: "改修案", value: preview.proposalId },
              { label: "変更したファイル", value: <List items={preview.files} empty="なし" /> },
            ]}
          />
          <ExpandableSection headerText="差分の要約" defaultExpanded>
            <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0 }}>{preview.diffStat}</pre>
          </ExpandableSection>
        </SpaceBetween>
      );

    case "deploy": {
      const { lighthouse } = preview;
      return (
        <SpaceBetween size="m">
          {preview.blocked ? (
            <Alert type="error" header="この配信は OK を出せない">
              {preview.blocked}
            </Alert>
          ) : null}
          <KeyValuePairs
            columns={3}
            items={[
              { label: "コミット", value: <Box variant="code">{preview.commitSha}</Box> },
              { label: "dist の置き場", value: <span style={{ overflowWrap: "anywhere" }}>{preview.distPath}</span> },
              {
                label: "Lighthouse（0〜1）",
                value: `性能 ${lighthouse.performance}・a11y ${lighthouse.accessibility}・ベストプラクティス ${lighthouse.bestPractices}・SEO ${lighthouse.seo}`,
              },
            ]}
          />
          <Box>
            <Box variant="awsui-key-label">含まれる変更</Box>
            <List items={preview.changes} empty="なし" />
          </Box>
        </SpaceBetween>
      );
    }

    case "proposal":
      return (
        <SpaceBetween size="xxs">
          <KeyValuePairs
            columns={3}
            items={[
              { label: "PR", value: preview.prNumber === null ? "まだ作られていない（daily-i13-file が起票する）" : `#${preview.prNumber}` },
              {
                label: "PR のリンク",
                value: preview.prUrl ? (
                  <Link href={preview.prUrl} external target="_blank" rel="noopener noreferrer" externalIconAriaLabel="（新しいタブで開く）">
                    GitHub で PR を開く
                  </Link>
                ) : (
                  "-"
                ),
              },
              { label: "PR の状態", value: preview.prState ? PR_STATE_LABEL[preview.prState] : "-" },
            ]}
          />
          <Box variant="small" color="text-body-secondary">
            OK はここでは押さない。GitHub の PR で E-13 の承認の欄（approval.state）を approved に書き換えてからマージし、main のチェックアウトを更新すると、次の段階に進む。
          </Box>
        </SpaceBetween>
      );

    case "manual":
      return <span style={{ whiteSpace: "pre-wrap" }}>{preview.description}</span>;
  }
}
