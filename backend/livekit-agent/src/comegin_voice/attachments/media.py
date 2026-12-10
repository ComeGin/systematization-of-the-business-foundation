"""ffmpeg で画像を縮める・動画から数枚を切り出す（2026-12-10）。

- 画像: そのまま渡せない形式（BMP・TIFF）と大きいもの（20 MB 超）を、長辺 2048 px の JPEG にする。
- 動画: 長さを ffprobe で測り、等間隔に 6 枚（長辺 1024 px の JPEG）を切り出す。音声は docling が文字起こしする。
どちらも子プロセスで動かし、イベントループを止めない。画像はメモリに返し、ディスクに残さない。
"""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path

logger = logging.getLogger("comegin_voice.attachments")

VIDEO_FRAMES = 6
_STEP_TIMEOUT_S = 120.0


class MediaError(Exception):
    """ffmpeg で処理できなかった。メッセージは利用者にそのまま見せてよい短い文。"""


def ffprobe_path(ffmpeg: str) -> str:
    """ffmpeg と同じ場所の ffprobe（パスの指定が無ければ PATH の ffprobe）。"""
    path = Path(ffmpeg)
    return str(path.with_name("ffprobe")) if path.parent != Path() else "ffprobe"


async def _run(*args: str) -> bytes:
    try:
        process = await asyncio.create_subprocess_exec(
            *args,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
    except FileNotFoundError as error:
        raise MediaError(
            "ffmpeg が見つかりません（FFMPEG_PATH を確かめてください）"
        ) from error
    try:
        stdout, _ = await asyncio.wait_for(process.communicate(), _STEP_TIMEOUT_S)
    except asyncio.TimeoutError as error:
        process.kill()
        await process.wait()
        raise MediaError("ffmpeg の処理が時間切れになりました") from error
    if process.returncode != 0:
        raise MediaError("ffmpeg が読めない内容でした")
    return stdout


async def to_jpeg(ffmpeg: str, source: Path, *, max_side: int = 2048) -> bytes:
    """画像を長辺 max_side px の JPEG にする（小さい画像は拡大しない）。"""
    scale = f"scale='min({max_side},iw)':'min({max_side},ih)':force_original_aspect_ratio=decrease"
    data = await _run(
        ffmpeg,
        "-nostdin",
        "-loglevel",
        "error",
        "-i",
        str(source),
        "-frames:v",
        "1",
        "-vf",
        scale,
        "-f",
        "image2pipe",
        "-c:v",
        "mjpeg",
        "-q:v",
        "3",
        "pipe:1",
    )
    if not data:
        raise MediaError("画像を変換できませんでした")
    return data


async def duration_seconds(ffmpeg: str, source: Path) -> float:
    out = await _run(
        ffprobe_path(ffmpeg),
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        str(source),
    )
    try:
        return max(0.0, float(out.decode().strip()))
    except ValueError as error:
        raise MediaError("動画の長さを読めませんでした") from error


async def sample_frames(
    ffmpeg: str, source: Path, *, count: int = VIDEO_FRAMES
) -> list[tuple[float, bytes]]:
    """動画から等間隔に count 枚を切り出す。戻り値は (秒, JPEG)。1 枚も取れなければ MediaError。"""
    duration = await duration_seconds(ffmpeg, source)
    frames: list[tuple[float, bytes]] = []
    for index in range(count):
        at = duration * (index + 0.5) / count if duration > 0 else 0.0
        try:
            data = await _run(
                ffmpeg,
                "-nostdin",
                "-loglevel",
                "error",
                "-ss",
                f"{at:.2f}",
                "-i",
                str(source),
                "-frames:v",
                "1",
                "-vf",
                "scale='min(1024,iw)':'min(1024,ih)':force_original_aspect_ratio=decrease",
                "-f",
                "image2pipe",
                "-c:v",
                "mjpeg",
                "-q:v",
                "4",
                "pipe:1",
            )
        except MediaError:
            continue
        if data:
            frames.append((at, data))
        if duration <= 0:
            break
    if not frames:
        raise MediaError("動画から画像を切り出せませんでした")
    return frames
