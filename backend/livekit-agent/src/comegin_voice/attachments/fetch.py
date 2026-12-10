"""添付を S3 の署名付き URL から読む（2026-12-10）。

監視アプリが作った GET の署名付き URL だけを読む（エージェントは AWS の資格情報を持たない）。
大きいものはディスクに流し込み（docling・ffmpeg が読む）、小さいものはメモリに読む。どちらも上限を超えたら止める。
"""

from __future__ import annotations

import asyncio
from pathlib import Path

import aiohttp

_CHUNK = 1024 * 1024
# 全体の時間は決めない（5 GiB は回線しだいで長くかかる）。止まったまま 2 分たったら切る
_TIMEOUT = aiohttp.ClientTimeout(total=None, connect=30, sock_read=120)


class FetchError(Exception):
    """読めなかった（期限切れ・大きすぎる・回線）。メッセージは利用者にそのまま見せてよい短い文。"""


def _check_status(response: aiohttp.ClientResponse) -> None:
    # リダイレクトは追わない（allow_redirects=False）。S3 の署名付き URL の GET は 3xx を返さないので、来たら失敗にする
    if 300 <= response.status < 400:
        raise FetchError(
            f"添付の URL が別の場所に転送されました（{response.status}）。読みません"
        )
    if response.status == 403:
        raise FetchError(
            "添付の URL の期限が切れたか、読む権限がありません。もう一度添付してください"
        )
    if response.status == 404:
        raise FetchError("添付が置き場にありません（1 日たって消えた可能性があります）")
    if response.status >= 400:
        raise FetchError(f"添付を読めませんでした（S3 の応答 {response.status}）")


async def download_to_file(url: str, dest: Path, max_bytes: int) -> int:
    """URL の中身をファイルに書く。書いたバイト数を返す。失敗したら書きかけのファイルを消して FetchError。"""
    total = 0
    try:
        async with (
            aiohttp.ClientSession(timeout=_TIMEOUT) as session,
            session.get(url, allow_redirects=False) as response,
        ):
            _check_status(response)
            with dest.open("wb") as out:
                async for chunk in response.content.iter_chunked(_CHUNK):
                    total += len(chunk)
                    if total > max_bytes:
                        raise FetchError("添付が上限（5 GB）を超えています")
                    # 書き込みでイベントループを止めない（声の処理が同じループで動いている）
                    await asyncio.to_thread(out.write, chunk)
    except FetchError:
        dest.unlink(missing_ok=True)
        raise
    except (aiohttp.ClientError, asyncio.TimeoutError) as error:
        dest.unlink(missing_ok=True)
        raise FetchError(
            f"添付を読む途中で接続が切れました（{type(error).__name__}）"
        ) from error
    except BaseException:
        dest.unlink(missing_ok=True)
        raise
    return total


async def download_bytes(url: str, max_bytes: int, *, head_only: bool = False) -> bytes:
    """URL の中身をメモリに読む。head_only なら先頭の max_bytes だけ（Range）を読み、超えても失敗にしない。"""
    headers = {"Range": f"bytes=0-{max_bytes - 1}"} if head_only else None
    chunks: list[bytes] = []
    total = 0
    try:
        async with (
            aiohttp.ClientSession(timeout=_TIMEOUT) as session,
            session.get(url, headers=headers, allow_redirects=False) as response,
        ):
            _check_status(response)
            async for chunk in response.content.iter_chunked(_CHUNK):
                total += len(chunk)
                if total > max_bytes:
                    if head_only:
                        chunks.append(chunk[: max_bytes - (total - len(chunk))])
                        break
                    raise FetchError("添付が大きすぎます")
                chunks.append(chunk)
    except FetchError:
        raise
    except (aiohttp.ClientError, asyncio.TimeoutError) as error:
        raise FetchError(
            f"添付を読む途中で接続が切れました（{type(error).__name__}）"
        ) from error
    return b"".join(chunks)
