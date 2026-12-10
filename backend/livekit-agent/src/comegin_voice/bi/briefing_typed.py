"""チャット欄に文字で「ブリーフィング」と送られたら、必ず W1 を行う（2026-12-10）。

声で頼まれたときは、声のモデルが裏に委ね、裏のモデルが ``run_briefing``（``briefing_tool.py``）を呼ぶ。
文字の入力は「すぐ返事して」という commentary で渡るため、委ねられずに声のモデルが返事を済ませることがある
（添付で本番に起きた）。そこで文字の頼みだけは、委ねるかを声のモデルに任せず、コードが集計して話させる。

1. 文を会話に入れ、「集計している」と一言だけ言わせる（裏に委ねさせない。数値は言わせない）。
2. ``BriefingRunner.run``（声の経路と同じもの。走っている集計があればその終わりを待つ）。
3. 事実を ``append_thinking`` で渡し（500 トークンまで。事実は 450 文字まで）、``generate_reply`` で 3 点以内で話させる。

ブリーフィングと見なすのは、文の全体が頼みの言い方のときだけ（「ブリーフィング」「ブリーフィングして」
「ブリーフィングをお願いします」など）。「ブリーフィングの 2 点目を詳しく」のような続きの問いで集計し直さないため。
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import re
from typing import Final

from livekit.agents import AgentSession, room_io
from livekit.plugins.openai.realtime import GPTLiveSession

from comegin_voice.voice.text_input import accept_typed_turn

from .briefing import BriefingResult
from .briefing_tool import BriefingRunner

logger = logging.getLogger("comegin_voice.briefing")

_REQUEST: Final = re.compile(
    r"^(?:please)?(?:ブリーフィング|briefing)(?:please)?"
    r"(?:を)?(?:して|始めて|開始|お願い|ください|頼む|教えて)?"
    r"(?:ください|します|ほしい|欲しい|下さい)?$",
    re.IGNORECASE,
)
_STRIP: Final = re.compile(r"[\s。、．，,.!！?？「」『』]+")

_ACK: Final = (
    "ユーザーがチャット欄でブリーフィングを頼みました。こちらで集計を始めたので、裏の分析には委ねません。"
    "少し待ってほしいと 1 文だけ短く伝えます。数値はまだ言いません。"
)
_PRESENT: Final = (
    "いま渡した事実をもとに、ブリーフィングを 3 点以内で話します。計測に問題があればそれを最初に伝えます。"
    "各点は事実、解釈、次の一手の順にし、最後に何を詳しく見たいかを一つだけ尋ねます。事実に無い数値は言いません。"
)
_PARTIAL: Final = "一部の数値は取得できなかったので、取れたものだけで話し、取れなかったことも一言添えます。"
_FAILED: Final = (
    "数値の取得に失敗したことを一度だけ短く伝えます。数値は言いません。"
    "知りたいことを聞いてもらえれば、改めて調べると伝えます。"
)


def is_briefing_request(text: str) -> bool:
    """文の全体がブリーフィングの頼みの言い方か。"""
    return bool(_REQUEST.match(_STRIP.sub("", text)))


class TypedBriefingHandler:
    """文字の入力の振り分け（``voice/text_input.py``）に渡す。1 セッションに 1 つ。"""

    def __init__(self, runner: BriefingRunner) -> None:
        self._runner = runner
        self._tasks: set[asyncio.Task[None]] = set()

    async def handle(
        self, session: AgentSession, event: room_io.TextInputEvent
    ) -> bool:
        """ブリーフィングの頼みなら受けて True を返す。違えば何もせず False。"""
        if not is_briefing_request(event.text):
            return False
        logger.info("文字でブリーフィングを頼まれました")
        await accept_typed_turn(session, event.text, _ACK)
        task = asyncio.create_task(self._run_and_present(session))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return True

    async def _run_and_present(self, session: AgentSession) -> None:
        try:
            result = await self._runner.run()
            session.generate_reply(instructions=self._present(session, result))
            logger.info("ブリーフィングの事実を声のモデルに渡しました")
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning("ブリーフィングの事実を渡せませんでした", exc_info=True)

    def _present(self, session: AgentSession, result: BriefingResult | None) -> str:
        """事実を黙って渡し、話し方の指示を返す。渡せなければ失敗として伝えさせる。"""
        if result is None or result.outcome == "failed" or not result.facts:
            return _FAILED
        try:
            duplex = session.current_agent.duplex_session
            if not isinstance(duplex, GPTLiveSession):
                raise TypeError("GPT-Live のセッションではありません")
            duplex.append_thinking(result.facts)
        except Exception:
            logger.warning("ブリーフィングの事実を渡せませんでした", exc_info=True)
            return _FAILED
        return _PRESENT + (_PARTIAL if result.outcome == "partial" else "")

    async def aclose(self) -> None:
        tasks = list(self._tasks)
        for task in tasks:
            task.cancel()
        for task in tasks:
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task
