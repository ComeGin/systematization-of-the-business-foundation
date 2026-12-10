"""添付の種類と上限（2026-12-10）。

画面（``frontend/next-js/components/voice/chat/attachments.ts``）と監視アプリ
（``backend/control-plane/src/voice-attachments/rules.ts``）にも同じ表がある。変えるときは 3 か所をそろえる。

読み方は種類で決まる。
- ``image``: そのまま画像として渡す（大きいもの・BMP・TIFF は ffmpeg で JPEG に縮める）
- ``pdf``: 32 MB まではそのまま PDF として渡す。超えたら docling で Markdown にする
- ``text``: 先頭の 2 MB を文字として渡す
- ``document``: docling で Markdown にする（Word・Excel・PowerPoint・HTML・AsciiDoc）
- ``audio``: docling で文字起こしする
- ``video``: docling で文字起こしし、ffmpeg で切り出した数枚の画像も渡す
"""

from __future__ import annotations

from typing import Final, Literal

AttachmentKind = Literal["image", "pdf", "text", "document", "audio", "video"]

#: 1 ファイルの上限（5 GiB）
MAX_FILE_BYTES: Final = 5 * 1024**3
#: そのまま画像として渡す上限（OpenAI の画像の入力の上限より小さくする）
MAX_DIRECT_IMAGE_BYTES: Final = 20 * 1024**2
#: そのまま PDF として渡す上限（OpenAI のファイルの入力の上限）
MAX_DIRECT_PDF_BYTES: Final = 32 * 1024**2
#: 文字のファイルで読む先頭の大きさ
TEXT_HEAD_BYTES: Final = 2 * 1024**2
#: モデルに渡す文字の上限（docling の Markdown・文字のファイル）
MAX_TEXT_CHARS: Final = 60_000

_BY_EXTENSION: Final[dict[str, AttachmentKind]] = {
    ".png": "image",
    ".jpg": "image",
    ".jpeg": "image",
    ".webp": "image",
    ".gif": "image",
    ".bmp": "image",
    ".tif": "image",
    ".tiff": "image",
    ".pdf": "pdf",
    ".txt": "text",
    ".csv": "text",
    ".tsv": "text",
    ".md": "text",
    ".json": "text",
    ".docx": "document",
    ".xlsx": "document",
    ".xlsm": "document",
    ".pptx": "document",
    ".html": "document",
    ".htm": "document",
    ".adoc": "document",
    ".asciidoc": "document",
    ".mp3": "audio",
    ".wav": "audio",
    ".m4a": "audio",
    ".aac": "audio",
    ".ogg": "audio",
    ".flac": "audio",
    ".mp4": "video",
    ".m4v": "video",
    ".mov": "video",
    ".webm": "video",
    ".mkv": "video",
    ".avi": "video",
}

#: そのまま画像として渡せる形式（拡張子 → MIME）。ほかの画像は JPEG にする
DIRECT_IMAGE_MIME: Final[dict[str, str]] = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}

KIND_LABEL: Final[dict[AttachmentKind, str]] = {
    "image": "画像",
    "pdf": "PDF",
    "text": "文字のファイル",
    "document": "文書（Office など）",
    "audio": "音声",
    "video": "動画",
}


def extension_of(name: str) -> str:
    """拡張子（小文字。``.`` を含む）。無ければ空文字。"""
    dot = name.rfind(".")
    if dot <= 0 or dot == len(name) - 1:
        return ""
    return name[dot:].lower()


def classify(name: str) -> AttachmentKind | None:
    """拡張子から種類を決める。受け付けない種類なら None（MIME はブラウザ次第で当てにならないので見ない）。"""
    return _BY_EXTENSION.get(extension_of(name))
