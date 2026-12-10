"""監視アプリの「実行モデル」の画面で選んだモデルを、そのセッションだけ設定に当てる（2026-12-10）。

監視アプリ（``frontend/next-js`` の ``app/api/livekit/token``）は、トークンの dispatch の metadata に
``{"models": {"live"?: str, "backend"?: str, "vision"?: str}}`` を入れる。エージェントは
``ctx.job.metadata`` を読み、入っている用途だけ ``Settings`` を差し替えた写しを作る
（``Settings`` は frozen。プロセスの設定は変えない。次のセッションは次の metadata で決まる）。

- live    … GPT-Live の声のモデル（``openai.realtime.GPTLiveModel`` の ``model``）
- backend … 裏の Responses（``responses_options.model``。問いの要約にも使う）
- vision  … 画面共有・カメラの 1 枚を読むモデル

監視アプリは OpenAI の一覧で確かめてから保存するが、ここでも**形だけ**は確かめる（トークンを作れる者なら
metadata を書けるため）。形が合わない用途は使わず、その用途だけ環境変数・既定のまま動く（会話は止めない）。
読めない metadata も同じく、すべて環境変数・既定のまま。
"""

from __future__ import annotations

import json
import logging
import re
from typing import Final

from comegin_voice.config.settings import Settings

logger = logging.getLogger("comegin-voice.config")

_MODEL_ID: Final = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:\-]{0,127}$")
# 監視アプリの一覧の絞り方（backend/control-plane/src/models/available.ts）と同じ形
_LIVE_MODEL: Final = re.compile(r"^gpt-live")
_TEXT_MODEL: Final = re.compile(r"^(gpt-|chatgpt-|o\d)")
_NOT_TEXT_MODEL: Final = re.compile(
    r"(image|audio|realtime|live|tts|transcribe|whisper|embedding|moderation|search|dall-e|davinci|babbage|instruct|sora)"
)

# 用途 → (Settings の項目, 形の確かめ方)
_USES: Final[dict[str, str]] = {
    "live": "gpt_live_model",
    "backend": "backend_model",
    "vision": "vision_model",
}


def _acceptable(use: str, model: str) -> bool:
    if not _MODEL_ID.match(model):
        return False
    if use == "live":
        return bool(_LIVE_MODEL.match(model))
    return bool(_TEXT_MODEL.match(model)) and not _NOT_TEXT_MODEL.search(model)


def apply_job_models(
    settings: Settings, metadata: str
) -> tuple[Settings, dict[str, str]]:
    """dispatch の metadata にあるモデルを当てた設定の写しと、当てた用途の一覧を返す。

    Args:
        settings: プロセスの設定（環境変数から読んだもの）。変えない。
        metadata: ``ctx.job.metadata``（空文字なら何もしない）。

    Returns:
        (このセッションで使う設定, {用途: 当てたモデル})。何も当てなければ元の設定と空の dict。
    """
    if not metadata.strip():
        return settings, {}
    try:
        payload = json.loads(metadata)
    except ValueError:
        logger.warning(
            "dispatch の metadata を JSON として読めないため、モデルは環境変数・既定のまま始めます"
        )
        return settings, {}
    models = payload.get("models") if isinstance(payload, dict) else None
    if not isinstance(models, dict):
        return settings, {}

    update: dict[str, str] = {}
    applied: dict[str, str] = {}
    for use, value in models.items():
        field = _USES.get(use)
        if field is None:
            logger.warning(
                "知らない用途のモデルは使いません", extra={"use": str(use)[:32]}
            )
            continue
        if not isinstance(value, str) or not _acceptable(use, value.strip()):
            logger.warning(
                "形が合わないモデルは使いません（この用途は環境変数・既定のまま）",
                extra={"use": use},
            )
            continue
        update[field] = value.strip()
        applied[use] = value.strip()
    if not update:
        return settings, {}
    return settings.model_copy(update=update), applied
