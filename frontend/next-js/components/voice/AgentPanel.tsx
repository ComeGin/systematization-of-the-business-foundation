"use client";

import Alert from "@cloudscape-design/components/alert";
import Box from "@cloudscape-design/components/box";
import SpaceBetween from "@cloudscape-design/components/space-between";
import StatusIndicator, { type StatusIndicatorProps } from "@cloudscape-design/components/status-indicator";
import { type AgentState, useAgent } from "@livekit/components-react";
import { useSyncExternalStore } from "react";
import { AgentAudioVisualizerAura } from "@/components/agents-ui/agent-audio-visualizer-aura";

const STATE_LABEL: Record<AgentState, { text: string; type: StatusIndicatorProps.Type }> = {
  disconnected: { text: "未接続", type: "stopped" },
  connecting: { text: "接続しています", type: "in-progress" },
  "pre-connect-buffering": { text: "エージェントを待っています（話し始めて大丈夫です）", type: "pending" },
  initializing: { text: "準備しています", type: "in-progress" },
  idle: { text: "待機中", type: "info" },
  listening: { text: "聞いています", type: "success" },
  thinking: { text: "考えています", type: "loading" },
  speaking: { text: "話しています", type: "info" },
  failed: { text: "エージェントに接続できません", type: "error" },
};

/** Aura の色。Cloudscape の主色（ボタン・リンクの青）に合わせる。シェーダーに渡すので CSS 変数ではなく 16 進で持つ */
const AURA_COLOR = "#0972D3";

// Aura は既定で <html> の dark クラス（shadcn の決まり）を見るが、Cloudscape は applyMode で <body> に awsui-dark-mode を付ける。
// 監視アプリは今はライトだけだが、ダークにしたときに Aura だけ取り残されないよう、Cloudscape の印を見て themeMode を渡す
function subscribeBodyClass(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

function useCloudscapeThemeMode(): "dark" | "light" {
  return useSyncExternalStore(
    subscribeBodyClass,
    () => (document.body.classList.contains("awsui-dark-mode") ? "dark" : "light"),
    () => "light",
  );
}

/**
 * エージェントの姿（Agents UI の Aura）と状態（聞いている・考えている・話している）。
 * Aura はエージェントの声の大きさと状態で形と速さが変わる。動きは OS の「視差効果を減らす」に従って抑える（motion="auto"）。
 * 形だけでは状態が伝わらないので、状態は StatusIndicator の文字でも出す（Aura は支援技術から隠す）。
 */
export function AgentPanel() {
  const agent = useAgent();
  const label = STATE_LABEL[agent.state];
  const themeMode = useCloudscapeThemeMode();

  return (
    <SpaceBetween size="s">
      <div style={{ display: "flex", justifyContent: "center", alignItems: "center", minHeight: 240 }} aria-hidden="true">
        <AgentAudioVisualizerAura size="lg" state={agent.state} audioTrack={agent.microphoneTrack} color={AURA_COLOR} colorShift={0.1} themeMode={themeMode} />
      </div>
      <Box textAlign="center">
        <StatusIndicator type={label.type}>{label.text}</StatusIndicator>
      </Box>
      {agent.state === "failed" ? (
        <Alert type="warning" header="エージェントが部屋に入りませんでした">
          オンプレのエージェント（comegin-livekit-agent）が動いているか、SFU に接続できているかを確かめてください。
          {agent.failureReasons.length > 0 ? `（${agent.failureReasons.join("・")}）` : null}
        </Alert>
      ) : null}
    </SpaceBetween>
  );
}
