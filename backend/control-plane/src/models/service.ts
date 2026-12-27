// 実行モデルの選択（2026-11-12。監視アプリの「実行モデル」の画面）。
// 決まり方:
//   Anthropic（エージェント）: エージェントごとの選択 → 全体の既定 → 定義の model（承認済み main の frontmatter）→ SDK の既定
//   OpenAI（アイキャッチ画像）: 画面の選択 → 環境変数 CONTROL_OPENAI_IMAGE_MODEL（無ければ既定。config.ts）
//   Gemini（キャンペーンの動画の BGM。2026-12-27）: 画面の選択 → 環境変数 CONTROL_MUSIC_MODEL（無ければ既定 lyria-4。config.ts）
//   LiveKit（音声 BI のエージェント。2026-12-10）: 画面の選択 → エージェントの環境変数（GPT_LIVE_MODEL・BACKEND_MODEL・VISION_MODEL）
//     → エージェントの既定。画面の選択はトークンの dispatch の metadata でセッションごとに渡す（app/api/livekit/token）
// 画面の選択は承認済み main の定義より優先する（ユーザーの決定。ADR-18 の例外として、誰が・いつ・何から何へを履歴に残す）。
// 選べるのは各社の API の一覧にあるものだけ（Anthropic は SDK のエイリアスも）。一覧を読めないときは変えさせない
// （打ち間違いのモデル名を入れると、夜の定期実行がすべて失敗するため）。
import type { ControlPlaneConfig } from "../config.js";
import type { LiveKitModelSelection, LiveKitModelUse, ModelChoice, ModelSettingScope, ModelSettingTarget, ModelSettingsView } from "../contract.js";
import { listAgentDefinitions } from "../definitions/agent-catalog.js";
import { AGENT_NAME_PATTERN } from "../definitions/agent-def.js";
import { ControlPlaneInputError } from "../errors.js";
import type { ModelSettingsStore } from "../store/models.js";
import { listAnthropicModels, listGeminiMusicModels, listOpenAiImageModels, listOpenAiModels } from "./available.js";

/** Agent SDK（Claude Code）のエイリアス。SDK の版が決める最新のモデルを指す */
export const ANTHROPIC_ALIASES = ["opus", "sonnet", "haiku"] as const;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:\-]{0,127}$/;
const ACTOR_MAX_LENGTH = 200;

export const DEFAULT_SCOPE: ModelSettingScope = "anthropic:default";
export const IMAGE_SCOPE: ModelSettingScope = "openai:image";
export const MUSIC_SCOPE: ModelSettingScope = "gemini:music";
export const agentScope = (agent: string): ModelSettingScope => `anthropic:agent:${agent}`;
export const livekitScope = (use: LiveKitModelUse): ModelSettingScope => `livekit:${use}`;

/**
 * 音声 BI のエージェントの用途。list は選べる一覧（available.ts の絞り方）。agentEnv・agentDefault は、画面で選んでいないときに
 * エージェントが使う値の出どころ（backend/livekit-agent の config/settings.py と同じにする。監視アプリからは実際の値を読めない）
 */
export const LIVEKIT_USES: readonly { use: LiveKitModelUse; list: "live" | "text"; agentEnv: string; agentDefault: string }[] = [
  { use: "live", list: "live", agentEnv: "GPT_LIVE_MODEL", agentDefault: "gpt-live-1" },
  { use: "backend", list: "text", agentEnv: "BACKEND_MODEL", agentDefault: "gpt-5.6-luna" },
  { use: "vision", list: "text", agentEnv: "VISION_MODEL", agentDefault: "gpt-5.6-luna" },
];

/** 変える対象から scope を決める（ログと保存で同じ形にする） */
export function scopeOf(target: ModelSettingTarget): ModelSettingScope {
  if (target.provider === "openai") return IMAGE_SCOPE;
  if (target.provider === "gemini") return MUSIC_SCOPE;
  if (target.provider === "livekit") return livekitScope(target.use);
  return target.agent === null ? DEFAULT_SCOPE : agentScope(target.agent);
}

/** 次の音声 BI のセッションに渡すモデル（画面で選んだ用途だけ） */
export function resolveLiveKitSelection(store: ModelSettingsStore): LiveKitModelSelection {
  const selection: LiveKitModelSelection = {};
  for (const { use } of LIVEKIT_USES) {
    const model = store.get(livekitScope(use));
    if (model) selection[use] = model;
  }
  return selection;
}

/** エージェントの次の実行で使うモデルと、その出所 */
export function resolveAgentModel(
  store: ModelSettingsStore,
  agent: string,
  definitionModel: string | null,
): { model: string | null; source: ModelSettingsView["anthropic"]["agents"][number]["source"] } {
  const own = store.get(agentScope(agent));
  if (own) return { model: own, source: "agent" };
  const fallback = store.get(DEFAULT_SCOPE);
  if (fallback) return { model: fallback, source: "default" };
  if (definitionModel) return { model: definitionModel, source: "definition" };
  return { model: null, source: "sdk" };
}

/** アイキャッチ画像のモデル。OpenAI の設定（キー）が無ければ null */
export function resolveImageModel(store: ModelSettingsStore, config: ControlPlaneConfig): string | null {
  if (!config.openai) return null;
  return store.get(IMAGE_SCOPE) ?? config.openai.imageModel;
}

/** キャンペーンの動画の BGM のモデル。Gemini の設定（キー）が無ければ null */
export function resolveMusicModel(store: ModelSettingsStore, config: ControlPlaneConfig): string | null {
  if (!config.gemini) return null;
  return store.get(MUSIC_SCOPE) ?? config.gemini.musicModel;
}

export class ModelService {
  constructor(
    private readonly config: ControlPlaneConfig,
    private readonly store: ModelSettingsStore,
  ) {}

  async getView(): Promise<ModelSettingsView> {
    const openaiKey = this.config.openai?.apiKey ?? null;
    const [anthropicModels, openaiModels, musicModels, liveModels, textModels, { definitions }] = await Promise.all([
      listAnthropicModels(this.config.anthropic?.apiKey ?? null),
      listOpenAiImageModels(openaiKey),
      listGeminiMusicModels(this.config.gemini?.apiKey ?? null),
      listOpenAiModels(openaiKey, "live"),
      listOpenAiModels(openaiKey, "text"),
      listAgentDefinitions(this.config.mainCheckout),
    ]);
    const choices = new Map<ModelSettingScope, ModelChoice>(
      this.store.list().map((row) => [row.scope, { model: row.model, actor: row.actor, updatedAt: row.updatedAt }]),
    );
    const imageOverride = choices.get(IMAGE_SCOPE) ?? null;
    const imageFallback = this.config.openai?.imageModel ?? null;
    const musicOverride = choices.get(MUSIC_SCOPE) ?? null;
    const musicFallback = this.config.gemini?.musicModel ?? null;
    return {
      anthropic: {
        configured: this.config.anthropic !== null,
        available: anthropicModels,
        aliases: [...ANTHROPIC_ALIASES],
        default: choices.get(DEFAULT_SCOPE) ?? null,
        agents: definitions.map((definition) => {
          const resolved = resolveAgentModel(this.store, definition.name, definition.model);
          return {
            agent: definition.name,
            definitionModel: definition.model,
            override: choices.get(agentScope(definition.name)) ?? null,
            effective: resolved.model,
            source: resolved.source,
          };
        }),
      },
      openai: {
        configured: this.config.openai !== null,
        available: openaiModels,
        image: {
          override: imageOverride,
          fallback: imageFallback,
          effective: this.config.openai ? (imageOverride?.model ?? imageFallback) : null,
          source: imageOverride ? "screen" : "fallback",
        },
      },
      gemini: {
        configured: this.config.gemini !== null,
        available: musicModels,
        music: {
          override: musicOverride,
          fallback: musicFallback,
          effective: this.config.gemini ? (musicOverride?.model ?? musicFallback) : null,
          source: musicOverride ? "screen" : "fallback",
        },
      },
      livekit: {
        configured: this.config.openai !== null,
        available: { live: liveModels, text: textModels },
        uses: LIVEKIT_USES.map(({ use, agentEnv, agentDefault }) => {
          const override = choices.get(livekitScope(use)) ?? null;
          return { use, override, agentEnv, agentDefault, effective: override?.model ?? null, source: override ? ("screen" as const) : ("agent" as const) };
        }),
      },
      history: this.store.history(),
    };
  }

  async set(target: ModelSettingTarget, model: string | null, actor: string): Promise<ModelSettingsView> {
    const who = actor.trim();
    if (!who || who.length > ACTOR_MAX_LENGTH) throw new ControlPlaneInputError("操作した人が不正");
    const value = model === null ? null : model.trim();
    if (value !== null && !MODEL_ID.test(value)) throw new ControlPlaneInputError("モデル名の形が不正（英数字・. _ : - の 128 文字まで）");

    let scope: ModelSettingScope;
    if (target.provider === "anthropic") {
      if (target.agent === null) {
        scope = DEFAULT_SCOPE;
      } else {
        if (!AGENT_NAME_PATTERN.test(target.agent)) throw new ControlPlaneInputError("エージェント名が不正");
        const { definitions } = await listAgentDefinitions(this.config.mainCheckout);
        if (!definitions.some((definition) => definition.name === target.agent)) {
          throw new ControlPlaneInputError(`エージェントの定義が無い: ${target.agent}`);
        }
        scope = agentScope(target.agent);
      }
      if (value !== null) {
        if (!this.config.anthropic) throw new ControlPlaneInputError("ANTHROPIC_API_KEY が無いので選べない");
        const isAlias = (ANTHROPIC_ALIASES as readonly string[]).includes(value);
        if (!isAlias) {
          const available = await listAnthropicModels(this.config.anthropic.apiKey);
          if (!available.ok) throw new ControlPlaneInputError(`選べるモデルの一覧を読めないので変えられない（${available.reason}）`);
          if (!available.models.some((m) => m.id === value)) throw new ControlPlaneInputError(`Anthropic の一覧に無いモデル: ${value}`);
        }
      }
    } else if (target.provider === "livekit") {
      const entry = LIVEKIT_USES.find((candidate) => candidate.use === target.use);
      if (!entry) throw new ControlPlaneInputError("音声 BI のモデルの用途が不正");
      scope = livekitScope(entry.use);
      if (value !== null) {
        // 一覧は監視アプリのキーで読む（エージェントは自分のキーで呼ぶ。同じプロジェクトのキーにしておく）
        if (!this.config.openai) throw new ControlPlaneInputError("OPENAI_API_KEY が無いので選べない（OpenAI の一覧を読めない）");
        const available = await listOpenAiModels(this.config.openai.apiKey, entry.list);
        if (!available.ok) throw new ControlPlaneInputError(`選べるモデルの一覧を読めないので変えられない（${available.reason}）`);
        if (!available.models.some((m) => m.id === value)) {
          throw new ControlPlaneInputError(`OpenAI の${entry.list === "live" ? " GPT-Live の" : "文章の"}モデルの一覧に無い: ${value}`);
        }
      }
    } else if (target.provider === "gemini") {
      scope = MUSIC_SCOPE;
      if (value !== null) {
        if (!this.config.gemini) throw new ControlPlaneInputError("GEMINI_API_KEY が無いので選べない");
        const available = await listGeminiMusicModels(this.config.gemini.apiKey);
        if (!available.ok) throw new ControlPlaneInputError(`選べるモデルの一覧を読めないので変えられない（${available.reason}）`);
        if (!available.models.some((m) => m.id === value)) throw new ControlPlaneInputError(`Gemini の音楽のモデルの一覧に無い: ${value}`);
      }
    } else {
      scope = IMAGE_SCOPE;
      if (value !== null) {
        if (!this.config.openai) throw new ControlPlaneInputError("OPENAI_API_KEY が無いので選べない");
        const available = await listOpenAiImageModels(this.config.openai.apiKey);
        if (!available.ok) throw new ControlPlaneInputError(`選べるモデルの一覧を読めないので変えられない（${available.reason}）`);
        if (!available.models.some((m) => m.id === value)) throw new ControlPlaneInputError(`OpenAI の画像のモデルの一覧に無い: ${value}`);
      }
    }

    this.store.set(scope, value, who);
    return this.getView();
  }
}
