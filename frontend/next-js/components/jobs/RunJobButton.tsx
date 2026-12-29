"use client";

import Alert from "@cloudscape-design/components/alert";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import Link from "@cloudscape-design/components/link";
import Modal from "@cloudscape-design/components/modal";
import SpaceBetween from "@cloudscape-design/components/space-between";
import type { JobStatus, ManualRunAccepted } from "control-plane";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useFollow } from "@/components/common/navigation";

type Problem = { type: "error"; text: string } | { type: "skipped"; runId: string };

/**
 * ジョブを、その画面のまま手動で 1 回起動する（2026-12-29。以前の「手動の起動」の画面の代わり）。
 * 押すと確認を出す（campaign-send のように、本番のメールを送るジョブもあるため）。起動した後の経過は RunEvents がページに反映する。
 */
export function RunJobButton({ job, variant = "normal" }: { job: JobStatus; variant?: "normal" | "primary" }) {
  const router = useRouter();
  const follow = useFollow();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const { id, description, kind } = job.definition;

  async function run() {
    setBusy(true);
    setProblem(null);
    try {
      const response = await fetch("/api/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ target: { kind: "job", jobId: id } }),
      });
      const body = (await response.json().catch(() => null)) as (Partial<ManualRunAccepted> & { error?: string }) | null;
      if (!response.ok || !body?.runId) {
        setProblem({ type: "error", text: `起動できませんでした（${body?.error ?? response.status}）` });
        return;
      }
      router.refresh();
      // 見送りでも記録は作られる。理由は実行の詳細に出る
      if (body.accepted) setOpen(false);
      else setProblem({ type: "skipped", runId: body.runId });
    } catch {
      setProblem({ type: "error", text: "サーバーに接続できませんでした" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        variant={variant}
        wrapText={false}
        ariaLabel={`${id} を手動で起動`}
        disabled={job.lastRun?.status === "running"}
        disabledReason="このジョブは実行中です"
        onClick={() => {
          setProblem(null);
          setOpen(true);
        }}
      >
        手動で起動
      </Button>
      <Modal
        visible={open}
        onDismiss={() => (busy ? undefined : setOpen(false))}
        header={`${id} を起動する`}
        footer={
          <Box float="right">
            <SpaceBetween size="xs" direction="horizontal">
              <Button variant="link" disabled={busy} onClick={() => setOpen(false)}>
                {problem?.type === "skipped" ? "閉じる" : "キャンセル"}
              </Button>
              <Button variant="primary" loading={busy} onClick={() => void run()}>
                起動する
              </Button>
            </SpaceBetween>
          </Box>
        }
      >
        <SpaceBetween size="s">
          {problem?.type === "error" ? <Alert type="error">{problem.text}</Alert> : null}
          {problem?.type === "skipped" ? (
            <Alert type="warning">
              起動を見送りました。理由は
              <Link href={`/runs/${problem.runId}`} onFollow={follow}>
                実行の詳細
              </Link>
              にあります。
            </Alert>
          ) : null}
          {description ? <Box>{description}</Box> : null}
          <Box color="text-body-secondary">
            この監視アプリの設定で 1 回起動します。有効・無効（enabled）、先に終わるジョブ（after）、周の何日目かは見ません。
            {kind === "agent" ? "エージェントのジョブは API の費用がかかります。" : null}
          </Box>
        </SpaceBetween>
      </Modal>
    </>
  );
}
