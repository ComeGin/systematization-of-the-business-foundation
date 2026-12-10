"""画面のチャット欄から添付の知らせを受け、読み取りの準備をしてセッションの間だけ持つ（2026-12-10）。

監視アプリ（``frontend/next-js/components/voice/chat``）はファイルの中身を AWS の S3 に直接送り（1 ファイル 5 GiB まで）、
読むための署名付き URL と表示名を、LiveKit のテキストの stream（topic ``comegin.attachment``）でここに知らせる。
ファイルの中身は SFU を通らない。

- 知らせを受けたらすぐに準備（ダウンロード・docling・ffmpeg。``prepare.py``）を始める。聞かれたときに待たせないため。
- 持つのはメモリだけ（最新の 5 件）。大きいファイルの一時ファイルは作業ディレクトリに置き、準備が済んだら消す。
  セッションの終わりに作業ディレクトリごと消す。S3 の本体は 1 日で S3 が消す。
- ログ・E-12 には中身も表示名も URL も書かない（種類と大きさだけ）。
- URL は設定した 1 つのバケット（``VOICE_ATTACHMENT_BUCKET``）の仮想ホスト形式の https で、パスがキーそのもの・
  署名付き（X-Amz-Signature）のものだけ、キーはこのルームのものだけを受ける。ほかの AWS のホストや他人のバケット、
  ほかのルームの添付を読ませない（SSRF の対策。取得の側でもリダイレクトを追わない。``fetch.py``）。
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import re
import shutil
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Final, Literal
from urllib.parse import unquote, urlparse

from livekit import rtc

from comegin_voice.attachments.kinds import (
    KIND_LABEL,
    MAX_FILE_BYTES,
    AttachmentKind,
    classify,
)
from comegin_voice.attachments.prepare import Prepared, PrepareError, Preparer

logger = logging.getLogger("comegin_voice.attachments")

#: 画面と同じ値にする（frontend/next-js/components/voice/chat/attachments.ts の ATTACHMENT_TOPIC）
ATTACHMENT_TOPIC: Final = "comegin.attachment"
MAX_FILES: Final = 5
_MAX_NOTICE_CHARS: Final = 16_384
_KEY_PATTERN: Final = re.compile(
    r"^[a-z0-9][a-z0-9-]*/(?P<room>voice-[0-9a-f-]{36})/[0-9a-f-]{36}\.[a-z0-9]{1,10}$"
)

Status = Literal["preparing", "ready", "failed"]


@dataclass
class Attachment:
    """受け取った 1 件。prepared は準備が済むまで None。"""

    name: str
    kind: AttachmentKind
    size: int
    received_at: float
    status: Status = "preparing"
    prepared: Prepared | None = field(default=None, repr=False)
    error: str | None = None
    task: asyncio.Task[None] | None = field(default=None, repr=False)

    @property
    def label(self) -> str:
        return KIND_LABEL[self.kind]


@dataclass(frozen=True)
class _Notice:
    key: str
    name: str
    size: int
    url: str


def _bucket_hosts(bucket: str) -> re.Pattern[str]:
    """このバケットの S3 の仮想ホスト形式のホスト名（リージョンありと無し）だけに合う正規表現。"""
    return re.compile(rf"^{re.escape(bucket)}\.s3(?:\.[a-z0-9-]+)?\.amazonaws\.com$")


def _parse_notice(
    text: str, room_name: str, bucket_host: re.Pattern[str]
) -> _Notice | None:
    """画面からの知らせを確かめる。形が違う・別のルームのキー・このバケット以外の URL なら None。"""
    if len(text) > _MAX_NOTICE_CHARS:
        return None
    try:
        data = json.loads(text)
    except ValueError:
        return None
    if not isinstance(data, dict) or data.get("version") != 1:
        return None
    key, name, size, url = (
        data.get("key"),
        data.get("name"),
        data.get("size"),
        data.get("url"),
    )
    if not (
        isinstance(key, str)
        and isinstance(name, str)
        and isinstance(url, str)
        and isinstance(size, int)
    ):
        return None
    match = _KEY_PATTERN.match(key)
    if match is None or match.group("room") != room_name:
        return None
    parsed = urlparse(url)
    # ホストはこのバケットそのもの（接尾辞の一致にしない。*.amazonaws.com の別のサービスや他人のバケットを通さない）。
    # ポート・利用者名の付いた URL も通さない
    if (
        parsed.scheme != "https"
        or parsed.port is not None
        or parsed.username is not None
        or not bucket_host.match(parsed.hostname or "")
    ):
        return None
    # パスはキーそのもの（監視アプリの署名付き URL は仮想ホスト形式で /<key>）。署名付きであること
    if unquote(parsed.path) != "/" + key or "X-Amz-Signature=" not in parsed.query:
        return None
    name = name.strip()[:200] or "添付ファイル"
    if not 0 < size <= MAX_FILE_BYTES:
        return None
    return _Notice(key=key, name=name, size=size, url=url)


class AttachmentStore:
    """1 セッションに 1 つ。``aclose`` で受け取りをやめ、準備を止め、一時ファイルを消す。"""

    def __init__(
        self,
        room: rtc.Room,
        preparer: Preparer,
        work_dir: Path,
        bucket: str | None,
    ) -> None:
        self._room = room
        # None なら添付の知らせをすべて断る（読む先のバケットを決められないため）
        self._bucket_host = _bucket_hosts(bucket) if bucket else None
        self._preparer = preparer
        self._work_dir = work_dir
        self._files: OrderedDict[str, Attachment] = OrderedDict()
        self._readers: set[asyncio.Task[None]] = set()
        room.register_text_stream_handler(ATTACHMENT_TOPIC, self._on_stream)

    def find(self, name: str) -> Attachment | None:
        """名前で探す（完全一致 → 部分一致の順。新しいものを優先）。空なら最後に届いたもの。"""
        files = list(reversed(self._files.values()))
        wanted = name.strip().lower()
        if not files:
            return None
        if not wanted:
            return files[0]
        for attachment in files:
            if attachment.name.lower() == wanted:
                return attachment
        for attachment in files:
            if wanted in attachment.name.lower():
                return attachment
        return None

    def names(self) -> list[str]:
        return [attachment.name for attachment in self._files.values()]

    def _on_stream(
        self, reader: rtc.TextStreamReader, participant_identity: str
    ) -> None:
        # ハンドラーは同期の関数。読むのは別のタスクで行い、失敗はそのタスクの中で捕まえる
        task = asyncio.create_task(self._receive(reader))
        self._readers.add(task)
        task.add_done_callback(self._readers.discard)

    async def _receive(self, reader: rtc.TextStreamReader) -> None:
        try:
            text = await reader.read_all()
        except Exception:
            logger.warning("添付の知らせを読めませんでした", exc_info=True)
            return
        if self._bucket_host is None:
            logger.warning(
                "添付の知らせを捨てました（VOICE_ATTACHMENT_BUCKET が未設定）"
            )
            return
        notice = _parse_notice(text, self._room.name, self._bucket_host)
        if notice is None:
            logger.warning("形の違う添付の知らせを捨てました")
            return
        kind = classify(notice.name)
        if kind is None:
            logger.warning("受け付けない種類の添付の知らせを捨てました")
            return
        if notice.key in self._files:
            return
        attachment = Attachment(
            name=notice.name, kind=kind, size=notice.size, received_at=time.monotonic()
        )
        self._files[notice.key] = attachment
        while len(self._files) > MAX_FILES:
            _, dropped = self._files.popitem(last=False)
            if dropped.task is not None:
                dropped.task.cancel()
        attachment.task = asyncio.create_task(self._prepare(attachment, notice.url))
        # 表示名・URL はログに出さない
        logger.info("添付を受け取りました", extra={"kind": kind, "bytes": notice.size})

    async def _prepare(self, attachment: Attachment, url: str) -> None:
        started = time.monotonic()
        try:
            attachment.prepared = await self._preparer.prepare(
                name=attachment.name,
                kind=attachment.kind,
                size=attachment.size,
                url=url,
            )
            attachment.status = "ready"
        except asyncio.CancelledError:
            attachment.status = "failed"
            attachment.error = "準備を取りやめました"
            raise
        except PrepareError as error:
            attachment.status = "failed"
            attachment.error = str(error)
        except Exception as error:
            logger.warning("添付の準備で想定外の失敗", exc_info=True)
            attachment.status = "failed"
            attachment.error = f"読み取りの準備に失敗しました（{type(error).__name__}）"
        logger.info(
            "添付の準備が終わりました",
            extra={
                "kind": attachment.kind,
                "status": attachment.status,
                "elapsed_s": int(time.monotonic() - started),
            },
        )

    async def aclose(self) -> None:
        with contextlib.suppress(Exception):
            self._room.unregister_text_stream_handler(ATTACHMENT_TOPIC)
        tasks = list(self._readers)
        tasks += [a.task for a in self._files.values() if a.task is not None]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        self._files.clear()
        await asyncio.to_thread(shutil.rmtree, self._work_dir, True)
