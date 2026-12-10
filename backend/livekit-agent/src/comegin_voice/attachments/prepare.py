"""添付をモデルに渡せる形にする（2026-12-10）。

添付が届いたらすぐに始め（聞かれるまで待たない。動画の文字起こしは数分かかるため）、結果をメモリに持つ。
戻り値は OpenAI Responses の入力の要素（``input_text``・``input_image``・``input_file``）の並び。

| 種類 | 読み方 |
|---|---|
| 画像 | 20 MB までの PNG・JPEG・WebP・GIF はそのまま。ほかは ffmpeg で JPEG に縮める |
| PDF | 32 MB まではそのまま。超えたら docling で Markdown にする |
| 文字 | 先頭の 2 MB を読み、60,000 字まで渡す |
| 文書・音声 | docling で Markdown にする（音声は文字起こし） |
| 動画 | docling の文字起こし＋ ffmpeg で切り出した 6 枚 |

大きいファイルはセッションの作業ディレクトリに一時的に置き、変換が済んだら消す。
"""

from __future__ import annotations

import asyncio
import base64
import contextlib
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from comegin_voice.attachments.docling import DoclingClient, DoclingError
from comegin_voice.attachments.fetch import (
    FetchError,
    download_bytes,
    download_to_file,
)
from comegin_voice.attachments.kinds import (
    DIRECT_IMAGE_MIME,
    MAX_DIRECT_IMAGE_BYTES,
    MAX_DIRECT_PDF_BYTES,
    MAX_FILE_BYTES,
    MAX_TEXT_CHARS,
    TEXT_HEAD_BYTES,
    AttachmentKind,
    extension_of,
)
from comegin_voice.attachments.media import MediaError, sample_frames, to_jpeg


class PrepareError(Exception):
    """読める形にできなかった。メッセージは利用者にそのまま見せてよい短い文。"""


@dataclass(frozen=True)
class Prepared:
    """モデルに渡す入力。how は読み方の説明（モデルへの前置きに使う）。"""

    parts: list[dict[str, Any]]
    how: str


def _image_part(data: bytes, mime: str) -> dict[str, Any]:
    encoded = base64.b64encode(data).decode("ascii")
    return {
        "type": "input_image",
        "image_url": f"data:{mime};base64,{encoded}",
        "detail": "auto",
    }


def _text_part(name: str, body: str, note: str) -> dict[str, Any]:
    truncated = len(body) > MAX_TEXT_CHARS
    text = body[:MAX_TEXT_CHARS]
    suffix = f"（先頭の {MAX_TEXT_CHARS:,} 字だけ）" if truncated else ""
    return {
        "type": "input_text",
        "text": f"添付ファイル「{name}」の{note}{suffix}:\n<<<FILE\n{text}\nFILE>>>",
    }


class Preparer:
    """1 セッションに 1 つ。重い処理（ダウンロード・docling・ffmpeg）は同時に 1 件ずつ。"""

    def __init__(
        self, *, work_dir: Path, docling: DoclingClient | None, ffmpeg: str
    ) -> None:
        self._work_dir = work_dir
        self._docling = docling
        self._ffmpeg = ffmpeg
        self._heavy = asyncio.Semaphore(1)

    async def prepare(
        self, *, name: str, kind: AttachmentKind, size: int, url: str
    ) -> Prepared:
        try:
            return await self._prepare(name=name, kind=kind, size=size, url=url)
        except (FetchError, DoclingError, MediaError) as error:
            raise PrepareError(str(error)) from error

    async def _prepare(
        self, *, name: str, kind: AttachmentKind, size: int, url: str
    ) -> Prepared:
        extension = extension_of(name)
        if (
            kind == "image"
            and extension in DIRECT_IMAGE_MIME
            and size <= MAX_DIRECT_IMAGE_BYTES
        ):
            data = await download_bytes(url, MAX_DIRECT_IMAGE_BYTES)
            return Prepared([_image_part(data, DIRECT_IMAGE_MIME[extension])], "画像")
        if kind == "pdf" and size <= MAX_DIRECT_PDF_BYTES:
            data = await download_bytes(url, MAX_DIRECT_PDF_BYTES)
            encoded = base64.b64encode(data).decode("ascii")
            part = {
                "type": "input_file",
                "filename": name,
                "file_data": f"data:application/pdf;base64,{encoded}",
            }
            return Prepared([part], "PDF")
        if kind == "text":
            data = await download_bytes(url, TEXT_HEAD_BYTES, head_only=True)
            note = "中身" if size <= TEXT_HEAD_BYTES else "中身（先頭の 2 MB）"
            body = data.decode("utf-8", errors="replace")
            return Prepared([_text_part(name, body, note)], "文字のファイル")

        # ここから先はファイルに落として処理する（画像の変換・大きい PDF・文書・音声・動画）
        async with self._heavy:
            path = self._work_dir / f"{uuid.uuid4()}{extension}"
            try:
                await download_to_file(url, path, MAX_FILE_BYTES)
                if kind == "image":
                    data = await to_jpeg(self._ffmpeg, path)
                    return Prepared(
                        [_image_part(data, "image/jpeg")], "画像（JPEG に縮めたもの）"
                    )
                if kind == "video":
                    return await self._video(name, path)
                markdown = await self._markdown(path)
                note = {
                    "pdf": "中身（docling で Markdown にしたもの）",
                    "document": "中身（docling で Markdown にしたもの）",
                    "audio": "文字起こし（docling）",
                }.get(kind, "中身（docling）")
                return Prepared([_text_part(name, markdown, note)], note)
            finally:
                with contextlib.suppress(OSError):
                    path.unlink(missing_ok=True)

    async def _markdown(self, path: Path) -> str:
        if self._docling is None:
            raise PrepareError(
                "この種類は docling で文字にしてから読みますが、docling MCP が設定されていません（DOCLING_MCP_COMMAND）"
            )
        # 切り詰めたことが分かるよう、1 字多く頼む
        return await self._docling.convert(path, max_chars=MAX_TEXT_CHARS + 1)

    async def _video(self, name: str, path: Path) -> Prepared:
        # 文字起こし（docling）と画像の切り出し（ffmpeg）を並べて進める。片方だけでも読めたら渡す
        transcript, frames = await asyncio.gather(
            self._markdown(path),
            sample_frames(self._ffmpeg, path),
            return_exceptions=True,
        )
        parts: list[dict[str, Any]] = []
        notes: list[str] = []
        if isinstance(transcript, str):
            # docling は動画の画面を <!-- image --> の印にする（画面は ffmpeg の切り出しで渡すので、印は除く）
            spoken = "\n".join(
                line
                for line in transcript.splitlines()
                if line.strip() != "<!-- image -->"
            ).strip()
            if spoken:
                parts.append(_text_part(name, spoken, "音声の文字起こし（docling）"))
                notes.append("文字起こし")
            else:
                parts.append(
                    {
                        "type": "input_text",
                        "text": "この動画の音声からは、話し言葉を文字に起こせませんでした（無音・音楽だけなど）。",
                    }
                )
                notes.append("話し言葉なし")
        if isinstance(frames, list):
            for at, data in frames:
                parts.append(
                    {"type": "input_text", "text": f"動画の {at:.0f} 秒あたりの画面:"}
                )
                parts.append(_image_part(data, "image/jpeg"))
            notes.append(f"{len(frames)} 枚の画面")
        if not parts:
            failure = transcript if isinstance(transcript, BaseException) else frames
            raise PrepareError(f"動画を読めませんでした（{failure}）")
        return Prepared(parts, "動画の" + "と".join(notes))
