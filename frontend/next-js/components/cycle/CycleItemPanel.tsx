"use client";

import Alert from "@cloudscape-design/components/alert";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import Checkbox from "@cloudscape-design/components/checkbox";
import Container from "@cloudscape-design/components/container";
import FormField from "@cloudscape-design/components/form-field";
import Header from "@cloudscape-design/components/header";
import KeyValuePairs from "@cloudscape-design/components/key-value-pairs";
import Link from "@cloudscape-design/components/link";
import Modal from "@cloudscape-design/components/modal";
import SpaceBetween from "@cloudscape-design/components/space-between";
import StatusIndicator from "@cloudscape-design/components/status-indicator";
import Textarea from "@cloudscape-design/components/textarea";
import type { CycleView } from "control-plane";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatTime } from "@/components/common/navigation";
import { CYCLE_ITEM_KIND_LABEL, CYCLE_ITEM_STATE_LABEL, CYCLE_ITEM_STATE_TYPE } from "@/components/layout/labels";
import { CommandList } from "./CommandList";
import { executeItem, rejectItem, approveItem } from "./cycle-api";
import { ItemPreview, MEDIA_KIND_LABEL, segmentCountText } from "./ItemPreview";

type Item = CycleView["items"][number];

const ACTION_LABEL = { approve: "OK", reject: "差し戻し", execute: "実行した" } as const;
const REASON_MAX = 500;

/**
 * article・distributable・旧い形の campaign の記事にアイキャッチ画像が無いか（表紙に結ぶまで OK させない。control-plane の service.ts と同じ条件）。
 * 公開済みの記事を紹介する campaign は表紙を持たない
 */
function coverMissing(item: Item): boolean {
  const preview = item.preview;
  if (preview.kind === "campaign" && preview.introduces) return false;
  return (preview.kind === "article" || preview.kind === "distributable" || preview.kind === "campaign") && !preview.coverUrl;
}

/** 配布物で OK を出せない理由（この版のものでない配布ファイル・結ばれていない配布ファイル・公開サイトから無くなる種類。control-plane の service.ts と同じ条件）。無ければ null */
function distributableBlocked(item: Item): string | null {
  const preview = item.preview;
  if (preview.kind !== "distributable") return null;
  if (preview.foreignFiles?.length) {
    return `この版のものでない配布ファイル（${preview.foreignFiles.join("・")}）が下書きにあるため OK を出せない。Strapi で紹介記事の下書きから外し、次の cycle-collect で中身が更新されると OK を出せる。`;
  }
  const unattached = preview.assets.filter((asset) => asset.url === null).map((asset) => asset.name);
  if (unattached.length > 0) {
    return `配布ファイル（${unattached.join("・")}）が紹介記事にまだ結ばれていない。配布ファイルのジョブが結び、次の cycle-collect で中身が更新されると OK を出せる。`;
  }
  if (preview.lostKinds.length > 0) {
    const lost = preview.lostKinds.map((kind) => MEDIA_KIND_LABEL[kind]).join("・");
    return `公開中の記事にある${lost}が下書きに無い。このまま公開すると無くなるため OK を出せない。下書きに入るまで待つか、差し戻す。`;
  }
  return null;
}

/** 支える記事の項目の sourceRef（PRP-YYYY-NNNN#<slug>。control-plane の cycle/support.ts と同じ形） */
const SUPPORT_REF = /^PRP-\d{4}-\d{4}#[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 支える記事で OK を出せない理由（解説記事が未公開・本文にリンクが無い。control-plane の cycle/support.ts の supportBlocked と同じ条件と文言）。無ければ null */
function supportBlocked(item: Item): string | null {
  if (!SUPPORT_REF.test(item.sourceRef)) return null;
  const explainer = item.preview.kind === "article" ? item.preview.explainer : undefined;
  const name = explainer ? `解説記事（${explainer.path}）` : "解説記事";
  if (!explainer?.published) {
    return `${name}がまだ公開されていない。先に解説記事を公開し、⑤ の cycle-collect を動かして中身が更新されてから OK を押す。`;
  }
  if (!explainer.linked) {
    return `本文に${name}へのリンクが無い。Strapi の下書きにリンクを足し、⑤ の cycle-collect を動かして中身が更新されてから OK を押す。`;
  }
  return null;
}

/** 承認をこの画面で行わない種類か（proposal は GitHub の PR、plan は Strapi の plan_state） */
const approvedElsewhere = (item: Item): boolean => item.kind === "proposal" || item.kind === "plan";

/** OK を押せる項目か。承認を別の所で行う種類・配信できない deploy・中身がまだ無い・アイキャッチの無い項目は押させない */
function canApprove(item: Item): boolean {
  if (item.state !== "awaiting_review" || approvedElsewhere(item)) return false;
  if (item.preview.kind === "pending") return false;
  if (item.preview.kind === "deploy" && item.preview.blocked) return false;
  if (coverMissing(item) || distributableBlocked(item) !== null || supportBlocked(item) !== null) return false;
  return true;
}

/** OK を出せない理由（OK 待ちの項目に出す） */
function notApprovableReason(item: Item): string {
  if (coverMissing(item)) {
    return "アイキャッチ画像がまだ無い。表紙に結ぶまで待つ（結んだ後、次の cycle-collect で中身が更新されると OK を出せる）。";
  }
  const blocked = distributableBlocked(item) ?? supportBlocked(item);
  if (blocked !== null) return blocked;
  return "この項目には OK を出せない（中身がまだ無いか、配信の条件を満たしていない）。";
}

/** 「作成中」の項目を作る作用のジョブ（engine.ts の openPreparingItem。kind ごと） */
const PREPARING_JOB: Partial<Record<Item["kind"], string>> = {
  plan: "cycle-content-plan",
  article: "cycle-apply-content",
  campaign: "cycle-campaign",
  distributable: "cycle-distributable",
  code: "cycle-apply-code",
};

/** 「作成中」の項目が、次に何で進むか（cycle-collect が無効なら進まないことも書く） */
function preparingNote(item: Item, collectBlocked: boolean): string {
  const job = SUPPORT_REF.test(item.sourceRef) ? "cycle-support-article" : (PREPARING_JOB[item.kind] ?? "作用のジョブ");
  const flow =
    `${job} が起動したときに作った項目。${job} が終わった後、cycle-collect が次に動いたときに中身を入れて「承認待ち」にする` +
    "（成果物が無い・失敗・見送りなら「確認できなかった」にする）。";
  return collectBlocked
    ? `${flow}いまは cycle-collect が無効なので、このままでは進まない。⑤ 公開・送信の「今すぐ実行」で cycle-collect を動かすか、要らない項目なら差し戻す。${job} の結果は、⑥・③ の段階のジョブの直近の実行で見られる。`
    : `${flow}cycle-collect は毎日の定期実行で動く（急ぐなら ⑤ 公開・送信の「今すぐ実行」）。`;
}

/** campaign の OK の確認の文（設計書 7.5。文言は固定） */
const CAMPAIGN_APPROVE_NOTICE = "OK を押すと、記事の公開と配信の後に、監視アプリがこの内容を送ります（毎日 8:00〜23:00）。送信は取り消せません";
/** 公開済みの記事を紹介する campaign の OK の確認の文（記事の公開と配信を待たない） */
const INTRODUCING_APPROVE_NOTICE = "OK を押すと、監視アプリがこの内容を送ります（毎日 8:00〜23:00）。送信は取り消せません";

/** 手順を出す状態（OK の後）。それ以前は、OK の前に行う手順（アイキャッチを表紙に結ぶ）があるときだけ出す */
const STEP_STATES: ReadonlySet<Item["state"]> = new Set(["approved", "executed", "failed_check", "confirmed"]);
const PRE_APPROVAL_STATES: ReadonlySet<Item["state"]> = new Set(["preparing", "awaiting_review"]);

/**
 * 項目 1 件。概要・根拠のシグナル・中身のプレビュー・確認項目のチェックボックスと OK／差し戻し・
 * OK の後の手順（コマンドはコピーできる）と「実行した」・確かめた結果を出す。
 * 親が key に itemId と updatedAt を渡す（項目の中身が差し替わったら、チェックを入れ直す）。
 */
export function CycleItemPanel({ item, collectBlocked = false }: { item: Item; collectBlocked?: boolean }) {
  const router = useRouter();
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<keyof typeof ACTION_LABEL | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [approveConfirmOpen, setApproveConfirmOpen] = useState(false);
  const [reason, setReason] = useState("");

  const approvable = canApprove(item);
  const allChecked = item.checklist.length > 0 && item.checklist.every((entry) => checked.has(entry.id));
  // 準備中（作用のジョブが止まった・中身を作れない）の項目も差し戻せる。中身の無い項目は「実行した」を押させない
  // 企画の差し戻しは Strapi で行う。画面で閉じられるのは、解説記事の企画ができなかったテーマだけ（control-plane の service.ts と同じ条件）
  const planned = item.preview.kind === "plan" && item.preview.plans.some((plan) => plan.role === "explainer");
  const rejectable =
    item.kind !== "proposal" &&
    !planned &&
    (item.state === "preparing" || item.state === "awaiting_review" || item.state === "approved" || item.state === "failed_check");
  // キャンペーンは OK が送信の予約で、監視アプリ（campaign-send）が送る。「実行した」は出さない（control-plane も拒む）
  const executable =
    !approvedElsewhere(item) &&
    item.kind !== "campaign" &&
    item.preview.kind !== "pending" &&
    (item.state === "approved" || item.state === "failed_check");
  // OK 済みのキャンペーンの予約中の表示は ItemPreview が出す（理由の欄を 2 回出さない）
  const reservation = item.kind === "campaign" && item.state === "approved";
  const stateLabel = reservation ? "OK 済み（送信の予約中）" : CYCLE_ITEM_STATE_LABEL[item.state];
  const preApprovalSteps = item.kind !== "proposal" && PRE_APPROVAL_STATES.has(item.state) && item.steps.length > 0;
  // 長さは UTF-16 の .length で数える（API の zod・control-plane の service.ts と同じ）
  const trimmedReason = reason.trim();
  const reasonValid = trimmedReason.length >= 1 && trimmedReason.length <= REASON_MAX;

  /** 失敗は画面に出し、画面を読み直す（項目が更新されていたときに、新しい中身を見せるため） */
  async function run<T>(action: keyof typeof ACTION_LABEL, call: () => Promise<{ ok: true; body: T } | { ok: false; error: string }>) {
    setBusy(action);
    setError(null);
    setNotice(null);
    try {
      const result = await call();
      if (!result.ok) {
        setError(`${ACTION_LABEL[action]}できませんでした: ${result.error}`);
        router.refresh();
        return null;
      }
      router.refresh();
      return result.body;
    } finally {
      setBusy(null);
    }
  }

  async function approve() {
    // 確認項目の id は定義の順に送る（control-plane が過不足なく一致するかを検査する）。updatedAt は受け取ったまま送る
    const body = await run("approve", () =>
      approveItem(item.itemId, item.checklist.filter((entry) => checked.has(entry.id)).map((entry) => entry.id), item.updatedAt),
    );
    if (body !== null) setApproveConfirmOpen(false);
  }

  /** キャンペーンの OK は、送ることの確認を出してから送る（OK は送信の予約で、取り消せない送信につながる） */
  function onApprove() {
    if (item.kind === "campaign") setApproveConfirmOpen(true);
    else void approve();
  }

  async function reject() {
    const body = await run("reject", () => rejectItem(item.itemId, trimmedReason));
    if (body !== null) {
      setRejectOpen(false);
      setReason("");
    }
  }

  async function execute() {
    const body = await run("execute", () => executeItem(item.itemId));
    if (body && !body.accepted) setNotice("確認は始められなかった（すでに確認中か、いまは受け付けられない）。しばらくしてから画面を確かめる");
  }

  return (
    <Container
      header={
        <Header
          variant="h2"
          description={`${CYCLE_ITEM_KIND_LABEL[item.kind]} ・ ${SUPPORT_REF.test(item.sourceRef) ? `${item.proposalId} の支える記事` : item.sourceRef}`}
          actions={<StatusIndicator type={CYCLE_ITEM_STATE_TYPE[item.state]}>{stateLabel}</StatusIndicator>}
        >
          {item.title}
        </Header>
      }
    >
      <SpaceBetween size="l">
        {/* モーダルを開いている間のエラーは、モーダルの中だけに出す（2 回出さない） */}
        {error && !approveConfirmOpen && !rejectOpen ? (
          <Alert type="error" dismissible onDismiss={() => setError(null)}>
            {error}
          </Alert>
        ) : null}
        {notice ? (
          <Alert type="info" dismissible onDismiss={() => setNotice(null)}>
            {notice}
          </Alert>
        ) : null}
        {item.stateReason && !reservation ? (
          <Alert type={item.state === "failed_check" ? "error" : "info"} header={CYCLE_ITEM_STATE_LABEL[item.state]}>
            {item.stateReason}
          </Alert>
        ) : null}

        {item.state === "preparing" ? (
          <Alert type={collectBlocked ? "warning" : "info"} header="作成中（次に進むまで）">
            {preparingNote(item, collectBlocked)}
          </Alert>
        ) : null}

        <Box>
          <Box variant="awsui-key-label">概要（何を・なぜ）</Box>
          <span style={{ whiteSpace: "pre-wrap" }}>{item.summary}</span>
        </Box>

        <Box>
          <Box variant="awsui-key-label">根拠のシグナル</Box>
          {item.evidence.length === 0 ? (
            <span>なし</span>
          ) : (
            <ul style={{ margin: 0, paddingInlineStart: 18 }}>
              {item.evidence.map((entry, index) => (
                <li key={`${index}-${entry.auditId}`}>
                  <Box variant="code">{entry.auditId}</Box> {entry.summary}
                </li>
              ))}
            </ul>
          )}
        </Box>

        {item.strapiAdminUrl ? (
          <Box>
            <Box variant="awsui-key-label">Strapi の記事</Box>
            {/* 本番の Strapi はオンプレの 127.0.0.1 だけに開くので、この機械のブラウザから開く */}
            <Link href={item.strapiAdminUrl} external externalIconAriaLabel="（新しいタブで開く）">
              Strapi の管理画面で記事を開く
            </Link>
          </Box>
        ) : null}

        <div>
          <Box variant="awsui-key-label">中身</Box>
          <ItemPreview preview={item.preview} item={item} />
        </div>

        {item.state === "awaiting_review" && !approvedElsewhere(item) ? (
          <SpaceBetween size="s">
            <Box variant="awsui-key-label">確認項目（すべて入れると OK を押せる）</Box>
            {item.checklist.length === 0 ? (
              <Alert type="warning">確認項目を読めないため、OK は出せない（周の上の警告を確かめる）</Alert>
            ) : (
              <SpaceBetween size="xs">
                {item.checklist.map((entry) => (
                  <Checkbox
                    key={entry.id}
                    checked={checked.has(entry.id)}
                    onChange={({ detail }) =>
                      setChecked((current) => {
                        const next = new Set(current);
                        if (detail.checked) next.add(entry.id);
                        else next.delete(entry.id);
                        return next;
                      })
                    }
                  >
                    {entry.label}
                  </Checkbox>
                ))}
              </SpaceBetween>
            )}
            {!approvable ? (
              <Box variant="small" color="text-body-secondary">
                {notApprovableReason(item)}
              </Box>
            ) : null}
          </SpaceBetween>
        ) : null}

        {preApprovalSteps ? (
          <div>
            <Box variant="awsui-key-label">OK の前に行う手順</Box>
            <CommandList steps={item.steps} />
          </div>
        ) : null}

        {STEP_STATES.has(item.state) && item.kind !== "plan" ? (
          <div>
            <Box variant="awsui-key-label">手順（上から順に行う。コマンドはコピーして自分の端末で実行する）</Box>
            <CommandList steps={item.steps} />
          </div>
        ) : null}

        {item.state === "rejected" && item.kind !== "proposal" && item.steps.length > 0 ? (
          <div>
            <Box variant="awsui-key-label">差し戻した後に行う手順</Box>
            <CommandList steps={item.steps} />
          </div>
        ) : null}

        {approvable || rejectable || executable ? (
          <SpaceBetween size="xs" direction="horizontal">
            {approvable ? (
              <Button variant="primary" disabled={!allChecked || busy !== null} loading={busy === "approve" && !approveConfirmOpen} onClick={onApprove}>
                OK
              </Button>
            ) : null}
            {executable ? (
              <Button variant="primary" disabled={busy !== null} loading={busy === "execute"} onClick={() => void execute()}>
                実行した
              </Button>
            ) : null}
            {rejectable ? (
              <Button disabled={busy !== null} onClick={() => setRejectOpen(true)}>
                差し戻す
              </Button>
            ) : null}
          </SpaceBetween>
        ) : null}

        {item.approvals.length > 0 ? (
          <KeyValuePairs
            columns={1}
            items={[
              {
                label: "操作の記録",
                value: (
                  <ul style={{ margin: 0, paddingInlineStart: 18 }}>
                    {item.approvals.map((approval, index) => (
                      <li key={`${index}-${approval.at}`}>
                        {formatTime(approval.at)} {ACTION_LABEL[approval.action]}（{approval.actor}）
                        {approval.reason ? ` 理由: ${approval.reason}` : ""}
                      </li>
                    ))}
                  </ul>
                ),
              },
            ]}
          />
        ) : null}
      </SpaceBetween>

      <Modal
        visible={approveConfirmOpen}
        onDismiss={() => (busy === null ? setApproveConfirmOpen(false) : undefined)}
        header="キャンペーンの送信を予約する"
        footer={
          <Box float="right">
            <SpaceBetween size="xs" direction="horizontal">
              <Button variant="link" disabled={busy !== null} onClick={() => setApproveConfirmOpen(false)}>
                キャンセル
              </Button>
              <Button variant="primary" disabled={!allChecked} loading={busy === "approve"} onClick={() => void approve()}>
                OK
              </Button>
            </SpaceBetween>
          </Box>
        }
      >
        <SpaceBetween size="s">
          {error && approveConfirmOpen ? <Alert type="error">{error}</Alert> : null}
          <Box variant="p">
            {item.preview.kind === "campaign" && item.preview.introduces ? INTRODUCING_APPROVE_NOTICE : CAMPAIGN_APPROVE_NOTICE}
          </Box>
          {item.preview.kind === "campaign" ? (
            <KeyValuePairs
              columns={1}
              items={[{ label: "送信先のセグメント", value: `${item.preview.segmentName}（${segmentCountText(item.preview.segmentCount)}）` }]}
            />
          ) : null}
          {item.preview.kind === "campaign" && item.preview.segmentCount === 0 ? (
            <Box variant="p">送信先が 0 件です。1 件以上になるまで送りません。</Box>
          ) : null}
        </SpaceBetween>
      </Modal>

      <Modal
        visible={rejectOpen}
        onDismiss={() => (busy === null ? setRejectOpen(false) : undefined)}
        header="差し戻す"
        footer={
          <Box float="right">
            <SpaceBetween size="xs" direction="horizontal">
              <Button variant="link" disabled={busy !== null} onClick={() => setRejectOpen(false)}>
                キャンセル
              </Button>
              <Button variant="primary" disabled={!reasonValid} loading={busy === "reject"} onClick={() => void reject()}>
                差し戻す
              </Button>
            </SpaceBetween>
          </Box>
        }
      >
        <SpaceBetween size="s">
          {error && rejectOpen ? <Alert type="error">{error}</Alert> : null}
          <FormField
            label="理由"
            description={`1〜${REASON_MAX} 文字。次の周の改修案が読む。個人情報（氏名・メールアドレス）を書かない`}
            constraintText={`${trimmedReason.length} / ${REASON_MAX}`}
          >
            <Textarea value={reason} onChange={({ detail }) => setReason(detail.value)} rows={5} />
          </FormField>
        </SpaceBetween>
      </Modal>
    </Container>
  );
}
