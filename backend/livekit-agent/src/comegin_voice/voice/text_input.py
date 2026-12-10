"""画面のチャット欄（文字の入力。``lk.chat``）の振り分け（2026-12-10）。

GPT-Live では、文字の入力はライブラリの既定の処理で「すぐ返事して」という commentary として渡り、
裏のモデルに委ねるか（＝ツールを呼ぶか）は声のモデルが決める。本番では委ねられないことがあった
（添付が一度も読まれなかった）。そこで、必ず動かしたい入力だけはコードが受けて処理する。

- 順に処理（``handle(session, event) -> bool``）に渡し、最初に True を返したもので終える。
  - 添付の印［添付: …］のある文: ``attachments/typed.py``
  - 「ブリーフィング」の頼み: ``bi/briefing_typed.py``
- どれも受けなければ、ライブラリの既定の処理に回す。

``room_io.TextInputOptions(text_input_cb=router.on_text_input)`` で使う（``voice/session.py``）。
"""

from __future__ import annotations

import inspect
from collections.abc import Awaitable, Callable, Sequence

from livekit.agents import AgentSession, room_io

#: 1 つの処理。受けたら True
TypedHandler = Callable[[AgentSession, room_io.TextInputEvent], Awaitable[bool]]


async def accept_typed_turn(
    session: AgentSession, text: str, instructions: str
) -> None:
    """既定の処理と同じく利用者の番として文を受け、その場で言う一言は instructions で決める。

    ``_claim_user_turn`` は、ライブラリが text_input_cb での利用を案内しているもの（既定の処理も使う）。
    """
    async with session._claim_user_turn():
        await session.interrupt()
        session.generate_reply(user_input=text, instructions=instructions)


class TextInputRouter:
    """1 セッションに 1 つ。"""

    def __init__(self, handlers: Sequence[TypedHandler]) -> None:
        self._handlers = list(handlers)
        self._default = room_io.TextInputOptions().text_input_cb

    async def on_text_input(
        self, session: AgentSession, event: room_io.TextInputEvent
    ) -> None:
        for handler in self._handlers:
            if await handler(session, event):
                return
        result = self._default(session, event)
        if inspect.isawaitable(result):
            await result
