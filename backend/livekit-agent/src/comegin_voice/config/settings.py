"""環境変数を検証して ``Settings`` にする。

MCP サーバー（``backend/*-mcp/src/config.ts``）と同じ方針で、検証に失敗したら
**変数名と理由だけ**を stderr に出して終了コード 1 で止める。値は出さない（秘密を含むため）。

話者分離のプラグイン（ai-coustics・Krisp）は有償のライセンスが要る。
``AUDIO_ENHANCEMENT`` でそれを選んだのにライセンスやプラグインが無いときも、ここで止める
（セッションが始まってから失敗すると、利用者には「声が届かない」としか見えないため）。
"""

from __future__ import annotations

import importlib.util
import ipaddress
import os
import sys
from collections.abc import Mapping
from pathlib import Path
from typing import Literal
from urllib.parse import urlparse

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    SecretStr,
    ValidationError,
    field_validator,
)

AudioEnhancement = Literal["dtln", "apm", "off", "ai_coustics", "krisp"]


class Settings(BaseModel):
    """エージェントの設定。1 プロセスに 1 つ。作ったあとは変えない（frozen）。"""

    model_config = ConfigDict(frozen=True, extra="forbid")

    # LiveKit（SFU）。開発は backend/livekit-system の --dev（ws://127.0.0.1:7880）、本番は wss://rtc.comegin.com
    livekit_url: str
    livekit_api_key: SecretStr
    livekit_api_secret: SecretStr
    # OpenAI（GPT-Live と、裏の Responses・ビジョン）
    openai_api_key: SecretStr
    # OpenSEO の MCP（local_noauth。ループバックだけ。spec の C6）
    openseo_mcp_url: str = "http://127.0.0.1:3001/mcp"
    openseo_project_domain: str = "comegin.com"
    # dispatch の名前。監視アプリの LIVEKIT_AGENT_NAME と同じ値にする
    agent_name: str = "comegin-seo-bi"
    gpt_live_voice: str = "marin"
    # モデルの既定。監視アプリの「実行モデル」の画面で選ぶと、セッションごとに上書きする（config/job_models.py。2026-12-10）。
    # 既定を変えるときは、監視アプリの表示（backend/control-plane/src/models/service.ts の LIVEKIT_USES）も合わせる
    gpt_live_model: str = "gpt-live-1"
    backend_model: str = "gpt-5.6-luna"
    vision_model: str = "gpt-5.6-luna"
    session_max_minutes: int = Field(default=30, ge=1, le=120)
    max_tool_calls: int = Field(default=40, ge=1, le=200)
    # 画面を読むツール（look_at_shared_screen）を 1 セッションで呼べる回数の上限（vision/tools.py が読む）
    max_vision_calls: int = Field(default=10, ge=1, le=100)
    # 同時に受ける会話の数。これに達したら SFU に「満杯」と伝え、新しい会話を割り当てさせない（agent.py の
    # _session_load）。既定の判定（マシン全体の CPU が 70% 以上で満杯）は、VS Code・MCP・OpenSEO と同居する
    # オンプレでは常に満杯になり、会話が割り当てられない（2026-12-10）
    max_sessions: int = Field(default=2, ge=1, le=8)
    # None なら E-12 を書かない（警告を 1 回出す）
    voice_audit_dir: Path | None = None
    # 既定は DTLN（BVC。無料・プロセス内）。voice/audio_processing.py
    audio_enhancement: AudioEnhancement = "dtln"
    # DTLN の強さ（雑音を抜いた音と元の音の混ぜ具合。0 = 素通し、1 = 抜いた音だけ）。
    # 話し声まで削れる（言葉の頭が欠ける・割り込みが効きにくい）なら下げ、周りの声が残るなら上げる（G-2）
    dtln_strength: float = Field(default=0.5, ge=0.0, le=1.0)
    # チャット欄の添付（attachments/。2026-12-10）。Office・音声・動画・大きい PDF は docling MCP で Markdown にしてから読む。
    # docling MCP を起動するコマンド（stdio。空白で区切る。例: <venv>/bin/python <dir>/launcher.py --transport stdio）。
    # None なら docling を使う添付は「読めない」と返す（画像・小さい PDF・文字は読める）
    docling_mcp_command: str | None = None
    # docling の 1 回の変換の時間の上限（長い動画の文字起こしは数十分かかる）
    docling_timeout_seconds: int = Field(default=1800, ge=60, le=7200)
    # 添付を一時的に置くディレクトリ（docling の子プロセスが同じパスを読む。セッションの終わりに消す）。None なら ~/.cache/comegin/voice-attachments
    attachment_work_dir: Path | None = None
    # 動画から数枚の画像を切り出す・大きい画像を縮める ffmpeg（ffprobe は同じディレクトリのものを使う）
    ffmpeg_path: str = "ffmpeg"
    # 添付を読むバケット（監視アプリの VOICE_ATTACHMENT_BUCKET と同じ。スタックの出力 VoiceAttachmentBucketName）。
    # 届いた URL のホストがこのバケットでなければ読まない（SSRF の対策）。None なら添付を受け付けない
    attachment_bucket: str | None = Field(
        default=None, pattern=r"^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$"
    )

    @field_validator("attachment_work_dir")
    @classmethod
    def _check_attachment_work_dir(cls, value: Path | None) -> Path | None:
        if value is not None and not value.is_absolute():
            raise ValueError("絶対パスにします")
        return value

    @field_validator("livekit_url")
    @classmethod
    def _check_livekit_url(cls, value: str) -> str:
        parsed = urlparse(value)
        if parsed.scheme not in ("ws", "wss") or not parsed.hostname:
            raise ValueError("ws:// か wss:// で始まる URL にします")
        return value

    @field_validator("openseo_mcp_url")
    @classmethod
    def _check_openseo_url(cls, value: str) -> str:
        parsed = urlparse(value)
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            raise ValueError("http:// か https:// で始まる URL にします")
        # OpenSEO は無認証で、Host が localhost 系でないと 403 を返す（spec の C6）。
        # ループバック以外に向けると、無認証の MCP を外へ開く構成を前提にしてしまうので断る。
        if not _is_loopback(parsed.hostname):
            raise ValueError(
                "ループバック（127.0.0.1・localhost・::1）だけを指定できます"
            )
        if not parsed.path.rstrip("/").endswith("/mcp"):
            raise ValueError(
                "パスは /mcp にします（Streamable HTTP の自動判定がパスで決まるため）"
            )
        return value

    @field_validator("openseo_project_domain")
    @classmethod
    def _check_domain(cls, value: str) -> str:
        if "/" in value or ":" in value or " " in value or "." not in value:
            raise ValueError(
                "ドメイン名だけを書きます（例: comegin.com。スキームやパスを付けない）"
            )
        return value.lower()

    @field_validator("agent_name")
    @classmethod
    def _check_agent_name(cls, value: str) -> str:
        if not value.replace("-", "").replace("_", "").isalnum():
            raise ValueError("英数字・ハイフン・アンダースコアだけにします")
        return value

    @field_validator("voice_audit_dir")
    @classmethod
    def _check_audit_dir(cls, value: Path | None) -> Path | None:
        if value is None:
            return None
        if not value.is_absolute():
            raise ValueError(
                "絶対パスにします（監視アプリの作業ツリーの docs/audits/voice）"
            )
        # 打ち間違いで作業ツリーの外に知らないディレクトリを作らないよう、親（docs/audits）は既にあることを求める
        if not value.parent.is_dir():
            raise ValueError("親ディレクトリ（docs/audits）がありません")
        if value.exists() and not value.is_dir():
            raise ValueError("ディレクトリではありません")
        return value


# Settings の項目 → 環境変数の名前
_ENV_NAMES: dict[str, str] = {
    "livekit_url": "LIVEKIT_URL",
    "livekit_api_key": "LIVEKIT_API_KEY",
    "livekit_api_secret": "LIVEKIT_API_SECRET",
    "openai_api_key": "OPENAI_API_KEY",
    "openseo_mcp_url": "OPENSEO_MCP_URL",
    "openseo_project_domain": "OPENSEO_PROJECT_DOMAIN",
    "agent_name": "LIVEKIT_AGENT_NAME",
    "gpt_live_voice": "GPT_LIVE_VOICE",
    "gpt_live_model": "GPT_LIVE_MODEL",
    "backend_model": "BACKEND_MODEL",
    "vision_model": "VISION_MODEL",
    "session_max_minutes": "SESSION_MAX_MINUTES",
    "max_tool_calls": "MAX_TOOL_CALLS",
    "max_vision_calls": "MAX_VISION_CALLS",
    "max_sessions": "VOICE_MAX_SESSIONS",
    "voice_audit_dir": "VOICE_AUDIT_DIR",
    "audio_enhancement": "AUDIO_ENHANCEMENT",
    "dtln_strength": "DTLN_STRENGTH",
    "docling_mcp_command": "DOCLING_MCP_COMMAND",
    "docling_timeout_seconds": "DOCLING_TIMEOUT_SECONDS",
    "attachment_work_dir": "ATTACHMENT_WORK_DIR",
    "ffmpeg_path": "FFMPEG_PATH",
    "attachment_bucket": "VOICE_ATTACHMENT_BUCKET",
}
_REQUIRED = frozenset(
    {"livekit_url", "livekit_api_key", "livekit_api_secret", "openai_api_key"}
)

# pydantic のエラーの種類 → 日本語の理由（値は含めない）
_REASONS: dict[str, str] = {
    "int_parsing": "整数ではありません",
    "int_from_float": "整数ではありません",
    "float_parsing": "数ではありません",
    "finite_number": "数ではありません",
    "greater_than_equal": "小さすぎます",
    "less_than_equal": "大きすぎます",
    "literal_error": "選べる値ではありません",
    "path_type": "パスとして読めません",
    "missing": "未設定です",
}

# 話者分離のプラグインと、そのライセンスの環境変数（spec の U3）
_ENHANCEMENT_REQUIREMENTS: dict[str, tuple[str, tuple[str, ...], str]] = {
    # 選んだ値: (import するモジュール, 必須の環境変数, 入れ方)
    "ai_coustics": (
        "livekit.plugins.ai_coustics",
        ("AI_COUSTICS_API_KEY",),
        "uv sync --extra ai-coustics",
    ),
    "krisp": (
        "livekit.plugins.krisp",
        ("KRISP_VIVA_SDK_LICENSE_KEY", "KRISP_VIVA_FILTER_MODEL_PATH"),
        "uv sync --extra krisp",
    ),
}


def _is_loopback(hostname: str) -> bool:
    if hostname == "localhost":
        return True
    try:
        return ipaddress.ip_address(hostname).is_loopback
    except ValueError:
        return False


def _reason(error_type: str, message: str) -> str:
    if error_type == "value_error":
        # field_validator が投げた日本語の理由。pydantic が付ける接頭辞だけ外す
        return message.removeprefix("Value error, ")
    if error_type == "literal_error":
        return "次のいずれかにします: dtln, apm, off, ai_coustics, krisp"
    return _REASONS.get(error_type, "形が正しくありません")


def _check_enhancement(
    settings: Settings, env: Mapping[str, str]
) -> list[tuple[str, str]]:
    requirement = _ENHANCEMENT_REQUIREMENTS.get(settings.audio_enhancement)
    if requirement is None:
        return []
    module, variables, install = requirement
    errors: list[tuple[str, str]] = []
    try:
        found = importlib.util.find_spec(module) is not None
    except ModuleNotFoundError:
        found = False
    if not found:
        errors.append(
            ("AUDIO_ENHANCEMENT", f"プラグインが入っていません（{install} で入れます）")
        )
    for name in variables:
        if not env.get(name, "").strip():
            errors.append(
                (name, f"AUDIO_ENHANCEMENT={settings.audio_enhancement} では必須です")
            )
    model_path = env.get("KRISP_VIVA_FILTER_MODEL_PATH", "").strip()
    if settings.audio_enhancement == "krisp" and model_path:
        if not model_path.endswith(".kef"):
            errors.append(
                ("KRISP_VIVA_FILTER_MODEL_PATH", ".kef のファイルを指定します")
            )
        elif not Path(model_path).is_file():
            errors.append(("KRISP_VIVA_FILTER_MODEL_PATH", "ファイルがありません"))
    return errors


def _fail(errors: list[tuple[str, str]]) -> None:
    print("設定に誤りがあるため起動を止めます（値は表示しません）", file=sys.stderr)
    for name, reason in errors:
        print(f"  - {name}: {reason}", file=sys.stderr)
    raise SystemExit(1)


def load_settings(environ: Mapping[str, str] | None = None) -> Settings:
    """環境変数から ``Settings`` を作る。失敗したら変数名と理由だけを stderr に出して終了する。

    Args:
        environ: 読む環境変数。省略時は ``os.environ``。
    """
    env = os.environ if environ is None else environ
    raw: dict[str, str] = {}
    errors: list[tuple[str, str]] = []
    for field, name in _ENV_NAMES.items():
        value = env.get(name, "").strip()
        if not value:
            # 空は「未設定」と同じに扱い、既定値を使う
            if field in _REQUIRED:
                errors.append((name, "未設定です"))
            continue
        raw[field] = value

    settings: Settings | None = None
    try:
        settings = Settings.model_validate(raw)
    except ValidationError as exc:
        for err in exc.errors(
            include_url=False, include_input=False, include_context=False
        ):
            field = str(err["loc"][0]) if err["loc"] else ""
            name = _ENV_NAMES.get(field, field)
            if field in _REQUIRED and field not in raw:
                continue  # 未設定はすでに数えた
            errors.append((name, _reason(err["type"], err["msg"])))

    if settings is not None:
        errors.extend(_check_enhancement(settings, env))
    if errors or settings is None:
        _fail(errors)
    assert settings is not None
    return settings
