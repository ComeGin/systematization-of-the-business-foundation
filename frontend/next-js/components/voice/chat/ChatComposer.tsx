"use client";

import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import FileInput from "@cloudscape-design/components/file-input";
import FileTokenGroup from "@cloudscape-design/components/file-token-group";
import ProgressBar from "@cloudscape-design/components/progress-bar";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Textarea from "@cloudscape-design/components/textarea";
import { useRoomContext } from "@livekit/components-react";
import { useRef, useState } from "react";
import { ATTACHMENT_ACCEPT, ATTACHMENT_TOPIC, attachmentMarker, attachmentProblem, formatFileSize, MAX_ATTACHMENTS, uploadAttachment } from "./attachments";

/** 1 回に送れる文字数（エージェントの指示を長文で上書きされないように） */
export const MAX_CHAT_CHARS = 500;

/** Safari は変換の確定の Enter で isComposing が false のまま keyCode 229 を出す */
const IME_KEY_CODE = 229;

interface Props {
  disabled: boolean;
  /** チャット（topic lk.chat）に文を送る（useSessionMessages の send） */
  send: (text: string) => Promise<unknown>;
  isSending: boolean;
}

interface Progress {
  /** 送っているファイルの順番（0 から） */
  index: number;
  sent: number;
  total: number;
}

/**
 * チャットの入力欄（2026-12-10）。
 * - Enter で送り、Shift+Enter で改行する。日本語の変換中の Enter（確定）では送らない。
 * - 「添付」でファイルを選べる（画像・PDF・Office・テキスト・音声・動画など。1 ファイル 5 GB・1 回 5 件まで）。
 *   中身は AWS の S3 に直接送り（attachments.ts）、読む URL をエージェントに知らせてから、チャットの文に［添付: 名前］の印を付ける。
 *   エージェントは聞かれたときに添付を読む（GPT-Live は音声専用のため別のモデルが読む。Office・音声・動画は docling で文字にしてから）。
 */
export function ChatComposer({ disabled, send, isSending }: Props) {
  const room = useRoomContext();
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const problems = files.map(attachmentProblem);
  const hasProblem = problems.some((problem) => problem !== null);
  const uploading = progress !== null;
  const busy = isSending || uploading;
  const canSend = !disabled && !busy && !hasProblem && (draft.trim().length > 0 || files.length > 0);
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);

  async function submit() {
    if (!canSend) return;
    setError(null);
    const text = draft.trim();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      // 先にファイルを送ってエージェントに知らせ、そのあとで印付きの文を送る（印を見たエージェントが、まだ届いていない添付を探さないように）
      let done = 0;
      for (const [index, file] of files.entries()) {
        setProgress({ index, sent: done, total: totalBytes });
        const notice = await uploadAttachment(file, room.name, controller.signal, (sent) =>
          setProgress({ index, sent: done + sent, total: totalBytes }),
        );
        done += file.size;
        await room.localParticipant.sendText(JSON.stringify(notice), { topic: ATTACHMENT_TOPIC });
      }
      const marker = attachmentMarker(files);
      // draft は MAX_CHAT_CHARS までに抑えてある。印（ファイル名）はその外に付く
      await send([text, marker].filter(Boolean).join("\n"));
      setDraft("");
      setFiles([]);
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") setError("添付の送信を止めました。");
      else setError(`送れませんでした。${caught instanceof Error ? caught.message : "接続を確かめて、もう一度送ってください。"}`);
    } finally {
      abortRef.current = null;
      setProgress(null);
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <SpaceBetween size="xs">
        <Textarea
          value={draft}
          onChange={({ detail }) => setDraft(detail.value.slice(0, MAX_CHAT_CHARS))}
          onKeyDown={(event) => {
            const { detail } = event;
            // Enter だけなら送る。Shift+Enter は改行（Textarea の既定のまま）。変換中の Enter は確定なので送らない
            if (detail.key !== "Enter" || detail.shiftKey || detail.isComposing || detail.keyCode === IME_KEY_CODE) return;
            if (detail.ctrlKey || detail.altKey || detail.metaKey) return;
            // Cloudscape のキーのイベントは取り消せる（元の keydown の preventDefault まで伝わる）。改行を入れずに送る
            event.preventDefault();
            void submit();
          }}
          placeholder={disabled ? "接続すると送れます" : "文字で質問する（例: 先月と比べてクリックが落ちたページは？）"}
          disabled={disabled}
          rows={2}
          ariaLabel="チャットの入力"
        />
        {files.length > 0 ? (
          <FileTokenGroup
            items={files.map((file, index) => ({
              file,
              loading: progress !== null && progress.index === index,
              errorText: problems[index],
            }))}
            onDismiss={({ detail }) => {
              if (uploading) return;
              setFiles((current) => current.filter((_, index) => index !== detail.fileIndex));
            }}
            showFileSize
            alignment="horizontal"
            i18nStrings={{
              removeFileAriaLabel: (_, name) => `${name} を外す`,
              errorIconAriaLabel: "エラー",
              formatFileSize,
              limitShowMore: "すべて表示",
              limitShowFewer: "少なく表示",
            }}
          />
        ) : null}
        {progress ? (
          <ProgressBar
            value={progress.total > 0 ? Math.floor((progress.sent / progress.total) * 100) : 0}
            label={`添付を送っています（${progress.index + 1} / ${files.length} 件目）`}
            description={`${formatFileSize(progress.sent)} / ${formatFileSize(progress.total)}`}
            additionalInfo="送り終えると、エージェントが読み取りの準備を始めます（動画や大きいファイルは数分かかります）"
          />
        ) : null}
        <SpaceBetween size="xs" direction="horizontal" alignItems="center">
          <FileInput
            value={files}
            multiple
            accept={ATTACHMENT_ACCEPT}
            // FileInput には disabled が無いので、送っている間は選び直しを受けない
            onChange={({ detail }) => {
              if (!uploading) setFiles(detail.value.slice(0, MAX_ATTACHMENTS));
            }}
            ariaLabel="ファイルを添付"
          >
            添付
          </FileInput>
          <Button formAction="submit" variant="primary" disabled={!canSend} loading={busy}>
            送る
          </Button>
          {uploading ? (
            <Button formAction="none" onClick={() => abortRef.current?.abort()}>
              送信を止める
            </Button>
          ) : null}
          <Box variant="small" color="text-body-secondary">
            Enter で送信・Shift+Enter で改行。添付は画像・PDF・Office・テキスト・音声・動画（1 ファイル 5 GB・{MAX_ATTACHMENTS} 件まで）
          </Box>
        </SpaceBetween>
        {error ? <Box color="text-status-error">{error}</Box> : null}
      </SpaceBetween>
    </form>
  );
}
