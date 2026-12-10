"""添付ファイル（マルチモーダルの入力。2026-12-10）。

画面のチャット欄の添付は AWS の S3 に直接置かれ（1 ファイル 5 GiB まで）、読むための署名付き URL が
テキストの stream（topic ``comegin.attachment``）で届く。届いたらすぐに読める形にし（``prepare.py``）、
チャットに［添付: …］付きの文が届いたとき（``typed.py``）と、声で聞かれたとき（関数ツール）に OpenAI のモデルへ渡す。GPT-Live は音声専用なので、画面の読み取り（``vision/``）と同じ形にする。

| ファイル | 役割 |
|---|---|
| ``kinds.py`` | 種類と上限（画面・監視アプリと同じ表） |
| ``fetch.py`` | 署名付き URL から読む（大きいものはファイルへ） |
| ``docling.py`` | docling MCP（stdio）で Office・音声・動画・大きい PDF を Markdown にする |
| ``media.py`` | ffmpeg で画像を縮める・動画から数枚を切り出す |
| ``prepare.py`` | 種類ごとの読み方 |
| ``store.py`` | 知らせの受け取り・準備の開始・セッションの間だけ持つ |
| ``tools.py`` | 読み取りの本体（``AttachmentReader``）と関数ツール read_attached_file |
| ``typed.py`` | チャットの［添付: …］付きの文を受けたら、声のモデルに任せず必ず読んで伝えさせる |
"""

from __future__ import annotations

from pathlib import Path

from comegin_voice.attachments.docling import DoclingClient
from comegin_voice.attachments.prepare import Preparer
from comegin_voice.attachments.store import (
    ATTACHMENT_TOPIC,
    Attachment,
    AttachmentStore,
)
from comegin_voice.attachments.tools import AttachmentReader, build_attachment_tool
from comegin_voice.attachments.typed import TypedAttachmentHandler

__all__ = [
    "ATTACHMENT_TOPIC",
    "Attachment",
    "AttachmentReader",
    "AttachmentStore",
    "DoclingClient",
    "Preparer",
    "TypedAttachmentHandler",
    "build_attachment_tool",
    "default_work_dir",
]


def default_work_dir() -> Path:
    """ATTACHMENT_WORK_DIR が無いときの作業ディレクトリ。

    /tmp は避ける（systemd の PrivateTmp だと、docling の子プロセスとは共有できても運用者が中を見られず、
    再起動で残骸の場所が分からなくなる）。
    """
    return Path.home() / ".cache" / "comegin" / "voice-attachments"
