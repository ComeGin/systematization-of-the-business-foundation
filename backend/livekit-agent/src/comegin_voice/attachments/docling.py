"""docling MCP で添付を Markdown にする（2026-12-10）。

OpenAI のモデルが直接読めない添付（Word・Excel・PowerPoint・HTML・音声・動画・大きい PDF）を、
docling MCP の ``convert_document_into_docling_document`` → ``export_docling_document_to_markdown`` で Markdown にする。

- docling MCP は stdio の子プロセスとして、初めて要るときに 1 つだけ起こし、セッションの終わりに止める
  （モデルの読み込みが重いので、セッションの中では使い回す。使わないセッションでは起こさない）。
- MCP のセッションは anyio のスコープを持つので、起こすのも閉じるのも同じタスク（_run）で行う。変換の頼みはキューで渡す。
- 子プロセスには秘密の値を渡さない（MCP の SDK が既定で渡す PATH・HOME などと、``DOCLING_`` で始まる変数・HF_HOME などのモデルの置き場だけ）。
- 子プロセスの stderr（docling のログ）は作業ディレクトリの docling-stderr.log に書く（エージェントのログを埋めない）。
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import shlex
from pathlib import Path
from typing import Any

from mcp import ClientSession
from mcp.client.stdio import StdioServerParameters, stdio_client

logger = logging.getLogger("comegin_voice.attachments")

_CONVERT_TOOL = "convert_document_into_docling_document"
_EXPORT_TOOL = "export_docling_document_to_markdown"
# 子プロセスに渡してよい環境変数（docling の調整と、Hugging Face のモデルの置き場・オフライン指定）。
# HF_TOKEN などの秘密は渡さない
_PASS_PREFIX = "DOCLING_"
_PASS_NAMES = frozenset(
    {"HF_HOME", "HF_HUB_CACHE", "HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE"}
)


class DoclingError(Exception):
    """docling で変換できなかった。メッセージは利用者にそのまま見せてよい短い文。"""


def _structured(result: Any) -> dict[str, Any]:
    """ツールの結果を dict にする（structuredContent が無ければ本文の JSON を読む）。"""
    structured = getattr(result, "structured_content", None)
    if isinstance(structured, dict):
        return structured
    for part in getattr(result, "content", None) or []:
        text = getattr(part, "text", None)
        if not text:
            continue
        with contextlib.suppress(ValueError):
            parsed = json.loads(text)
            if isinstance(parsed, dict):
                return parsed
    return {}


def _error_text(result: Any) -> str:
    texts = [
        getattr(part, "text", "") for part in getattr(result, "content", None) or []
    ]
    return " ".join(t for t in texts if t).strip()[:200]


class DoclingClient:
    """1 セッションに 1 つ。``convert`` は同時に 1 件ずつ（docling の子プロセスは 1 つ）。"""

    def __init__(self, command: str, *, work_dir: Path, timeout_s: float) -> None:
        parts = shlex.split(command)
        if not parts:
            raise ValueError("DOCLING_MCP_COMMAND が空です")
        # 既定はローカルで変換する（docling-mcp の既定は Docling Serve への remote で、URL が無いと失敗する）。
        # 変換結果のキャッシュ（中身を含む）はセッションの作業ディレクトリに置き、セッションの終わりに消す。
        # スレッド数は絞る（同じ機械で声の処理〈DTLN・VAD〉が動いている）。エージェントの環境変数の DOCLING_* が優先する
        env = {
            "DOCLING_MCP_CONVERSION_MODE": "local",
            "CACHE_DIR": str(work_dir / "docling-cache"),
            "OMP_NUM_THREADS": "4",
            "TOKENIZERS_PARALLELISM": "false",
        }
        env.update(
            {
                k: v
                for k, v in os.environ.items()
                if k.startswith(_PASS_PREFIX) or k in _PASS_NAMES
            }
        )
        self._params = StdioServerParameters(command=parts[0], args=parts[1:], env=env)
        self._work_dir = work_dir
        self._timeout_s = timeout_s
        self._queue: asyncio.Queue[tuple[Path, int, asyncio.Future[str]] | None] = (
            asyncio.Queue()
        )
        self._task: asyncio.Task[None] | None = None

    async def convert(self, path: Path, *, max_chars: int) -> str:
        """ファイルを Markdown にする（max_chars 字まで）。失敗したら DoclingError。"""
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._run(), name="docling-mcp")
        future: asyncio.Future[str] = asyncio.get_running_loop().create_future()
        await self._queue.put((path, max_chars, future))
        return await future

    async def _run(self) -> None:
        pending: asyncio.Future[str] | None = None
        try:
            self._work_dir.mkdir(parents=True, exist_ok=True)
            with (self._work_dir / "docling-stderr.log").open("a") as errlog:
                async with (
                    stdio_client(self._params, errlog=errlog) as streams,
                    ClientSession(
                        streams[0], streams[1], read_timeout_seconds=self._timeout_s
                    ) as session,
                ):
                    await session.initialize()
                    logger.info("docling MCP を起動しました")
                    while True:
                        item = await self._queue.get()
                        if item is None:
                            return
                        path, max_chars, pending = item
                        if pending.done():
                            continue
                        try:
                            markdown = await self._convert_once(
                                session, path, max_chars
                            )
                        except DoclingError as error:
                            if not pending.done():
                                pending.set_exception(error)
                        else:
                            if not pending.done():
                                pending.set_result(markdown)
                        pending = None
        except asyncio.CancelledError:
            raise
        except Exception as error:
            # 起動の失敗（コマンドが無い・docling が入っていない）と、変換中に子プロセスが落ちたとき
            logger.warning(
                "docling MCP が使えません", extra={"error": type(error).__name__}
            )
            failure = DoclingError(
                f"docling を起動できませんでした（{type(error).__name__}）。DOCLING_MCP_COMMAND を確かめてください"
            )
            if pending is not None and not pending.done():
                pending.set_exception(failure)
            while not self._queue.empty():
                queued = self._queue.get_nowait()
                if queued is not None and not queued[2].done():
                    queued[2].set_exception(failure)

    async def _convert_once(
        self, session: ClientSession, path: Path, max_chars: int
    ) -> str:
        started = asyncio.get_running_loop().time()
        try:
            converted = await session.call_tool(_CONVERT_TOOL, {"source": str(path)})
        except Exception as error:
            raise DoclingError(
                f"docling の変換に失敗しました（{type(error).__name__}）"
            ) from error
        if converted.is_error:
            raise DoclingError(
                f"docling が変換できない内容でした（{_error_text(converted) or '理由なし'}）"
            )
        key = _structured(converted).get("document_key")
        if not isinstance(key, str) or not key:
            raise DoclingError("docling の応答に document_key がありません")
        try:
            exported = await session.call_tool(
                _EXPORT_TOOL, {"document_key": key, "max_size": max_chars}
            )
        except Exception as error:
            raise DoclingError(
                f"docling の書き出しに失敗しました（{type(error).__name__}）"
            ) from error
        markdown = _structured(exported).get("markdown")
        if exported.is_error or not isinstance(markdown, str):
            raise DoclingError("docling が Markdown を返しませんでした")
        logger.info(
            "docling で変換しました",
            extra={
                "elapsed_s": int(asyncio.get_running_loop().time() - started),
                "chars": len(markdown),
            },
        )
        return markdown

    async def aclose(self) -> None:
        task = self._task
        if task is None or task.done():
            return
        # 変換中なら待たずに止める（子プロセスは stdio_client が片付ける）
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await task
