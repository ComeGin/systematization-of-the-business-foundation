"use client";

// 実行モデルの画面の共通の部品（Select の選択肢・保存・一覧を読めないときの案内）。
// Anthropic・OpenAI の欄（ModelsView.tsx）と、音声 BI のエージェントの欄（livekit/LiveKitModelsSection.tsx）で使う
import Alert from "@cloudscape-design/components/alert";
import type { SelectProps } from "@cloudscape-design/components/select";
import type { AvailableModels, ModelChoice, ModelSettingTarget, ModelSettingsView } from "control-plane";
import { formatTime } from "@/components/common/navigation";

/** 選択を外す（定義・全体の既定・環境変数に従う）ときの Select の値 */
export const UNSET = "__unset__";

/** 一覧（とエイリアス）から Select の選択肢を作る。今の値が一覧に無ければ（読めない・終了したモデル）先頭に残す */
export function modelOptions(available: AvailableModels, aliases: string[], current: string | null, unsetLabel: string): SelectProps.Options {
  const listed = new Set([...aliases, ...available.models.map((m) => m.id)]);
  const options: SelectProps.Options = [{ value: UNSET, label: unsetLabel }];
  const extra: SelectProps.Option[] = current && !listed.has(current) ? [{ value: current, label: current, description: "一覧に無い（今の値）", disabled: true }] : [];
  return [
    ...options,
    ...extra,
    ...(aliases.length ? [{ label: "エイリアス（SDK の版が決める最新）", options: aliases.map((alias) => ({ value: alias, label: alias })) }] : []),
    ...(available.models.length
      ? [
          {
            label: "モデル（API の一覧）",
            options: available.models.map((m) => ({
              value: m.id,
              label: m.displayName === m.id ? m.id : `${m.displayName}`,
              description: m.displayName === m.id ? undefined : m.id,
              tags: m.createdAt ? [m.createdAt.slice(0, 10)] : undefined,
            })),
          },
        ]
      : []),
  ];
}

export function findOption(options: SelectProps.Options, value: string | null): SelectProps.Option | null {
  const wanted = value ?? UNSET;
  for (const entry of options) {
    if ("options" in entry && entry.options) {
      const hit = entry.options.find((option) => option.value === wanted);
      if (hit) return hit;
    } else if ((entry as SelectProps.Option).value === wanted) {
      return entry as SelectProps.Option;
    }
  }
  return null;
}

export function choiceText(choice: ModelChoice | null): string {
  return choice ? `${choice.actor}・${formatTime(choice.updatedAt, "minute")}` : "";
}

/** 保存する。本文は対象（provider と agent か use）に model を足した形（app/api/models/route.ts の SetModelBody） */
export async function saveModel(target: ModelSettingTarget, model: string | null): Promise<{ ok: true; view: ModelSettingsView } | { ok: false; error: string }> {
  const body = { ...target, model };
  try {
    const response = await fetch("/api/models", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = (await response.json().catch(() => null)) as (ModelSettingsView & { error?: string }) | null;
    if (!response.ok || !json) return { ok: false, error: json?.error ?? `失敗しました（${response.status}）` };
    return { ok: true, view: json };
  } catch {
    return { ok: false, error: "サーバーに接続できませんでした" };
  }
}

export function AvailabilityAlert({ provider, configured, available, keyName }: { provider: string; configured: boolean; available: AvailableModels; keyName: string }) {
  if (!configured) return <Alert type="warning">{keyName} が無いので、{provider} のモデルは選べません（設定スクリプトの prod.conf に書いて起動し直す）。</Alert>;
  if (!available.ok) return <Alert type="warning" header="選べるモデルの一覧を読めない">{available.reason}。一覧を読めるまで、モデルは変えられません（今の値はそのまま使われます）。</Alert>;
  return null;
}
