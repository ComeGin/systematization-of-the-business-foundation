"""チャットの［添付: …］付きの文を受けたら、必ず添付を読む（2026-12-10）。

画面は添付を S3 に送って知らせたあと、チャットに「本文＋［添付: 名前］」の文を送る
（``frontend/next-js/components/voice/chat/attachments.ts``）。既定の文字の入力は、この文を GPT-Live に
「すぐ返事して」という commentary で渡すだけで、裏のモデルに委ねるか（＝読み取りのツールを呼ぶか）は声のモデルが決める。
本番（2026-12-10）では委ねられず、添付は準備まで済んだのに一度も読まれなかった。

そこで印のある文だけは、委ねるかを声のモデルに任せない。

1. 文を会話に入れ、「読んでいる」と一言だけ言わせる（中身は言わせない）。
2. 裏で添付を読む（``AttachmentReader``。準備が済むまで待つ。動画は数分かかる）。
3. 読めた事実を ``append_thinking`` で渡し（500 トークンまで）、``generate_reply`` で伝えさせる。

印の無い文は扱わない（``voice/text_input.py`` の振り分けが次の処理か既定の処理に回す）。声で聞かれたときは、これまでどおり関数ツールが読む。
文の中身・ファイル名はログに出さない。
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import re
import time
from typing import Final

from livekit.agents import AgentSession, room_io
from livekit.plugins.openai.realtime import GPTLiveSession

from comegin_voice.attachments.tools import AttachmentReader
from comegin_voice.voice.text_input import accept_typed_turn

logger = logging.getLogger("comegin_voice.attachments")

#: 画面が付ける印（attachments.ts の attachmentMarker と同じ形）
_MARKER: Final = re.compile(r"［添付: ([^］]+)］")
#: 知らせ（別の stream）より先に文が届くことがあるので、知らせを待つ秒数
_WAIT_NOTICE_S: Final = 15.0
#: 事実の文字数の上限。append_thinking は 500 トークンまで。日本語は 1 文字がおよそ 1 トークン
_MAX_FACTS_CHARS: Final = 420
_MAX_QUESTION_CHARS: Final = 200
_DEFAULT_QUESTION: Final = (
    "このファイルが何についてのものか。主な見出し・数値・結論を短く"
)

_ACK: Final = (
    "ユーザーがチャット欄でファイルを{count}件添付しました。いま読み取っているので少し待ってほしいと、"
    "1 文だけ短く伝えます。中身については、読み取りの結果が届くまで何も言いません。"
)
_REPORT: Final = (
    "添付ファイル「{name}」の読み取りの結果を、いま渡した事実に入れました。{ask}"
    "その事実だけをもとに 1〜3 文で伝えます。事実に無い数値や中身は言いません。"
    "事実が「準備中」「読み取れない」という内容なら、そのことだけを短く伝えます。"
)


def parse_markers(text: str) -> tuple[list[str], str]:
    """文から添付の名前（重なりは 1 つに）と、印を除いた本文を取り出す。"""
    names = list(dict.fromkeys(name.strip() for name in _MARKER.findall(text)))
    question = _MARKER.sub("", text).strip()
    return [name for name in names if name], question


class TypedAttachmentHandler:
    """文字の入力の振り分け（``voice/text_input.py``）に渡す。1 セッションに 1 つ。"""

    def __init__(self, reader: AttachmentReader, *, wait_ready_s: float) -> None:
        self._reader = reader
        self._wait_ready_s = wait_ready_s
        self._tasks: set[asyncio.Task[None]] = set()

    async def handle(
        self, session: AgentSession, event: room_io.TextInputEvent
    ) -> bool:
        """印のある文なら受けて True を返す。無ければ何もせず False。"""
        names, question = parse_markers(event.text)
        if not names:
            return False

        logger.info(
            "添付の印のある文を受けました",
            extra={"files": len(names), "has_question": bool(question)},
        )
        await accept_typed_turn(session, event.text, _ACK.format(count=len(names)))
        for name in names:
            task = asyncio.create_task(self._read_and_report(session, name, question))
            self._tasks.add(task)
            task.add_done_callback(self._tasks.discard)
        return True

    async def _read_and_report(
        self, session: AgentSession, name: str, question: str
    ) -> None:
        try:
            await self._wait_notice(name)
            facts = await self._reader.answer(
                question[:_MAX_QUESTION_CHARS] or _DEFAULT_QUESTION,
                name,
                wait_ready_s=self._wait_ready_s,
            )
            duplex = session.current_agent.duplex_session
            if not isinstance(duplex, GPTLiveSession):
                raise TypeError("GPT-Live のセッションではありません")
            duplex.append_thinking(_clip(facts, _MAX_FACTS_CHARS))
            ask = (
                f"ユーザーの問いは「{question[:_MAX_QUESTION_CHARS]}」です。"
                if question
                else "要点を伝えます。"
            )
            session.generate_reply(instructions=_REPORT.format(name=name, ask=ask))
            logger.info("添付の読み取りの結果を声のモデルに渡しました")
        except asyncio.CancelledError:
            raise
        except Exception:
            # セッションが閉じた後などは渡せない。中身は出さない
            logger.warning("添付の読み取りの結果を渡せませんでした", exc_info=True)

    async def _wait_notice(self, name: str) -> None:
        deadline = time.monotonic() + _WAIT_NOTICE_S
        while name not in self._reader.store.names() and time.monotonic() < deadline:
            await asyncio.sleep(0.5)

    async def aclose(self) -> None:
        tasks = list(self._tasks)
        for task in tasks:
            task.cancel()
        for task in tasks:
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task


def _clip(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[: limit - 1] + "…"
