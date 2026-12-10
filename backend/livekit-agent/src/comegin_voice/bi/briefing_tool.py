"""W1（ブリーフィング）を言葉で起動する（2026-12-10）。

以前は接続した直後に自動で集計して話していた。いまは接続直後はあいさつとキーワードの案内だけにし、
ユーザーが「ブリーフィング」と言ったときだけ集計する（声のモデルが裏に委ね、裏のモデルがこのツールを呼ぶ）。

- 集計はこれまでどおりコード（``briefing.run_briefing``）が行い、ツールは日本語の事実（数値に result_id 付き）を返す。
  モデルに数値を作らせない（D1）。画面のカードも ``run_briefing`` が送る。
- 同時に 2 本は走らせない。走っている間にまた呼ばれたら、同じ集計の終わりを待つ。終わった後に呼ばれたら、新しく集計し直す
  （OpenSEO の呼び出しは 1 回に 8 本。1 セッションの上限 ``max_tool_calls`` に数える）。
- 最後に返せた結果を ``result`` に持つ（E-12 の「ブリーフィング（W1）」に書く。返せなかったものは書かない）。
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import Callable
from datetime import date

from livekit.agents import FunctionTool, function_tool

from comegin_voice.openseo.client import OpenSeoClient
from comegin_voice.visual_output.cards import CardSink

from .briefing import BriefingResult, run_briefing
from .state import BiSessionState

logger = logging.getLogger("comegin_voice.briefing")

TOOL_NAME = "run_briefing"

_FAILED = "ブリーフィングの集計に失敗しました。数値は取得できていないので、数値を話さないでください。"
_PARTIAL = "（一部の数値は取得できませんでした。取れたものだけで話し、取れなかったことも一言添えてください）\n"


class BriefingRunner:
    """1 セッションに 1 つ。W1 の集計を 1 本ずつ動かし、終了時に止める。"""

    def __init__(
        self,
        client: OpenSeoClient,
        state: BiSessionState,
        sink: CardSink,
        *,
        today: Callable[[], date],
    ) -> None:
        self._client = client
        self._state = state
        self._sink = sink
        self._today = today
        self._task: asyncio.Task[BriefingResult | None] | None = None
        self.result: BriefingResult | None = None

    async def run(self) -> BriefingResult | None:
        """集計して結果を返す（走っている集計があれば、その終わりを待つ）。失敗は None。"""
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._collect())
        # 呼んだ側（ツール）が取り消されても集計そのものは止めない（終了時は stop が止める）
        result = await asyncio.shield(self._task)
        if result is not None:
            self.result = result
        return result

    async def _collect(self) -> BriefingResult | None:
        try:
            return await run_briefing(
                self._client, self._state, self._sink, today=self._today()
            )
        except asyncio.CancelledError:
            raise
        except Exception:
            # run_briefing は失敗を outcome で返す約束。それでも漏れた例外は、ここで失敗に変える
            logger.exception("ブリーフィングで想定外の失敗がありました")
            return None

    async def stop(self) -> None:
        """走っている集計を止め、止まるまで待つ（終了時のコールバックの先頭で呼ぶ）。"""
        task = self._task
        if task is None:
            return
        if not task.done():
            task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await task


def build_briefing_tool(runner: BriefingRunner) -> FunctionTool:
    """関数ツール run_briefing を作る。OpenSEO のプロジェクトが決まっているときだけ渡す。"""

    @function_tool(name=TOOL_NAME)
    async def run_briefing_tool() -> str:
        """ブリーフィング（Search Console と GA4 の最近の要点）を集計して、事実を返す。
        ユーザーが「ブリーフィング」「要点を教えて」「最近どう？」のように、全体のまとめを求めたときに 1 回だけ呼ぶ。
        個別の問い（特定のページ・語・期間）には使わず、ほかのツールで答える。
        返る事実の数値には result_id が付いている。計測の健全性に問題があれば先頭に書かれている。
        """
        logger.info("ブリーフィングを始めます")
        result = await runner.run()
        if result is None or result.outcome == "failed" or not result.facts:
            return _FAILED
        return (_PARTIAL if result.outcome == "partial" else "") + result.facts

    return run_briefing_tool
