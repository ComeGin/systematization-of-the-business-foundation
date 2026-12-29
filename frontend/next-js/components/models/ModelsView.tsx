"use client";

import Alert from "@cloudscape-design/components/alert";
import Badge from "@cloudscape-design/components/badge";
import Box from "@cloudscape-design/components/box";
import Container from "@cloudscape-design/components/container";
import ContentLayout from "@cloudscape-design/components/content-layout";
import ExpandableSection from "@cloudscape-design/components/expandable-section";
import FormField from "@cloudscape-design/components/form-field";
import Header from "@cloudscape-design/components/header";
import Link from "@cloudscape-design/components/link";
import Select from "@cloudscape-design/components/select";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Table from "@cloudscape-design/components/table";
import type { ModelSettingTarget, ModelSettingsView } from "control-plane";
import { useState } from "react";
import { formatTime, useFollow } from "@/components/common/navigation";
import { InfoLink } from "@/components/layout/tools-context";
import { LIVEKIT_USE_LABEL, LiveKitModelsSection } from "./livekit/LiveKitModelsSection";
import { AvailabilityAlert, choiceText, findOption, modelOptions, saveModel, UNSET } from "./model-select";

type AgentRow = ModelSettingsView["anthropic"]["agents"][number];

const SOURCE_LABEL: Record<AgentRow["source"], string> = {
  agent: "この Agent の選択",
  default: "全体の既定",
  definition: "定義の model",
  sdk: "SDK の既定",
};

const SCOPE_LABEL = (scope: string): string => {
  if (scope === "anthropic:default") return "Anthropic・全体の既定";
  if (scope === "openai:image") return "OpenAI・アイキャッチ画像";
  if (scope === "gemini:music") return "Google・キャンペーンの動画の BGM";
  if (scope.startsWith("livekit:")) {
    const use = scope.slice("livekit:".length);
    return `音声 BI・${LIVEKIT_USE_LABEL[use as keyof typeof LIVEKIT_USE_LABEL] ?? use}`;
  }
  return `Anthropic・${scope.replace(/^anthropic:agent:/, "")}`;
};

/**
 * 実行モデル（2026-11-12）。Anthropic は全体の既定と Agent ごとの上書き、OpenAI はアイキャッチ画像のモデル、
 * Google（Gemini API）はキャンペーンの動画の BGM のモデル（2026-12-27）。
 * 選ぶとすぐ保存し、次の実行から効く（実行中のものは変わらない）。画面の選択は承認済み main の定義の model より優先する。
 */
export function ModelsView({ initial }: { initial: ModelSettingsView }) {
  const follow = useFollow();
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { anthropic, openai, gemini } = view;
  const anthropicReady = anthropic.configured && anthropic.available.ok;
  const openaiReady = openai.configured && openai.available.ok;
  const geminiReady = gemini.configured && gemini.available.ok;

  async function change(key: string, label: string, target: ModelSettingTarget, value: string) {
    const model = value === UNSET ? null : value;
    setBusy(key);
    setError(null);
    setNotice(null);
    const result = await saveModel(target, model);
    setBusy(null);
    if (!result.ok) {
      setError(`${label} を変えられませんでした: ${result.error}`);
      return;
    }
    setView(result.view);
    const when = target.provider === "livekit" ? "次に「開始」した音声 BI のセッションから使われます（今の会話は変わりません）" : "次の実行から使われます";
    setNotice(`${label} を ${model ?? "選ばない（既定に従う）"} にしました。${when}。`);
  }

  const defaultOptions = modelOptions(anthropic.available, anthropic.aliases, anthropic.default?.model ?? null, "選ばない（各 Agent の定義の model を使う）");
  const agentOptions = (row: AgentRow) =>
    modelOptions(
      anthropic.available,
      anthropic.aliases,
      row.override?.model ?? null,
      anthropic.default ? `全体の既定に従う（${anthropic.default.model}）` : `定義の model に従う（${row.definitionModel ?? "なし"}）`,
    );
  const imageOptions = modelOptions(openai.available, [], openai.image.override?.model ?? null, `選ばない（環境変数・既定: ${openai.image.fallback ?? "なし"}）`);
  const musicOptions = modelOptions(gemini.available, [], gemini.music.override?.model ?? null, `選ばない（環境変数・既定: ${gemini.music.fallback ?? "なし"}）`);

  return (
    <ContentLayout
      header={
        <Header variant="h1" info={<InfoLink />} description="エージェント（Anthropic）・アイキャッチ画像（OpenAI）・キャンペーンの動画の BGM（Google）・音声 BI のエージェント（LiveKit。OpenAI）で使うモデルを選びます。選ぶとすぐ保存され、次の実行（音声 BI は次のセッション）から使われます。">
          実行モデル
        </Header>
      }
    >
      <SpaceBetween size="l">
        {error ? (
          <Alert type="error" dismissible onDismiss={() => setError(null)}>
            {error}
          </Alert>
        ) : null}
        {notice ? (
          <Alert type="success" dismissible onDismiss={() => setNotice(null)}>
            {notice}
          </Alert>
        ) : null}

        <Container header={<Header variant="h2" description="決まり方: Agent ごとの選択 → 全体の既定 → 定義（.claude/agents の model）→ SDK の既定">Anthropic（エージェント）</Header>}>
          <SpaceBetween size="m">
            <AvailabilityAlert provider="Anthropic" configured={anthropic.configured} available={anthropic.available} keyName="ANTHROPIC_API_KEY" />
            <FormField
              label="全体の既定"
              description="Agent ごとに選んでいないものは、すべてこのモデルで動きます。選ばないと、各 Agent の定義の model（今は sonnet）を使います。"
              secondaryControl={anthropic.default ? <Box variant="small" color="text-body-secondary">{choiceText(anthropic.default)}</Box> : undefined}
            >
              <Select
                selectedOption={findOption(defaultOptions, anthropic.default?.model ?? null)}
                options={defaultOptions}
                disabled={!anthropicReady || busy !== null}
                statusType={busy === "anthropic:default" ? "loading" : "finished"}
                filteringType="auto"
                onChange={({ detail }) => void change("anthropic:default", "全体の既定", { provider: "anthropic", agent: null }, detail.selectedOption.value ?? UNSET)}
              />
            </FormField>

            <Table
              variant="embedded"
              header={<Header variant="h3" counter={`(${anthropic.agents.length})`}>Agent ごと</Header>}
              items={anthropic.agents}
              trackBy="agent"
              empty="Agent の定義を読めませんでした"
              wrapLines
              columnDefinitions={[
                {
                  id: "agent",
                  header: "Agent",
                  cell: (row) => (
                    <Link href={`/agents/${encodeURIComponent(row.agent)}`} onFollow={follow}>
                      {row.agent}
                    </Link>
                  ),
                },
                { id: "definition", header: "定義の model", cell: (row) => row.definitionModel ?? "-" },
                {
                  id: "choice",
                  header: "この Agent の選択",
                  minWidth: 280,
                  cell: (row) => {
                    const options = agentOptions(row);
                    return (
                      <SpaceBetween size="xxs">
                        <Select
                          selectedOption={findOption(options, row.override?.model ?? null)}
                          options={options}
                          disabled={!anthropicReady || busy !== null}
                          statusType={busy === `agent:${row.agent}` ? "loading" : "finished"}
                          filteringType="auto"
                          ariaLabel={`${row.agent} のモデル`}
                          onChange={({ detail }) =>
                            void change(`agent:${row.agent}`, row.agent, { provider: "anthropic", agent: row.agent }, detail.selectedOption.value ?? UNSET)
                          }
                        />
                        {row.override ? (
                          <Box variant="small" color="text-body-secondary">
                            {choiceText(row.override)}
                          </Box>
                        ) : null}
                      </SpaceBetween>
                    );
                  },
                },
                {
                  id: "effective",
                  header: "次の実行で使う",
                  cell: (row) => (
                    <SpaceBetween size="xxs" direction="horizontal">
                      <Box variant="code">{row.effective ?? "（SDK の既定）"}</Box>
                      <Badge color={row.source === "agent" || row.source === "default" ? "blue" : "grey"}>{SOURCE_LABEL[row.source]}</Badge>
                    </SpaceBetween>
                  ),
                },
              ]}
            />
            <Box variant="small" color="text-body-secondary">
              エイリアス（sonnet など）は、監視アプリが使う Agent SDK の版が決めるモデルを指します。実際に使ったモデルは、実行記録の詳細の「モデル」に残ります。
            </Box>
          </SpaceBetween>
        </Container>

        <Container header={<Header variant="h2" description="builtin の article-cover が、記事のアイキャッチ画像を作るときに使います">OpenAI（アイキャッチ画像）</Header>}>
          <SpaceBetween size="m">
            <AvailabilityAlert provider="OpenAI" configured={openai.configured} available={openai.available} keyName="OPENAI_API_KEY" />
            <FormField
              label="画像のモデル"
              description="選ばないときは、環境変数 CONTROL_OPENAI_IMAGE_MODEL（無ければ既定）を使います。モデルによって 1 枚あたりの費用が違います。"
              secondaryControl={openai.image.override ? <Box variant="small" color="text-body-secondary">{choiceText(openai.image.override)}</Box> : undefined}
            >
              <Select
                selectedOption={findOption(imageOptions, openai.image.override?.model ?? null)}
                options={imageOptions}
                disabled={!openaiReady || busy !== null}
                statusType={busy === "openai:image" ? "loading" : "finished"}
                filteringType="auto"
                onChange={({ detail }) => void change("openai:image", "アイキャッチ画像のモデル", { provider: "openai", use: "image" }, detail.selectedOption.value ?? UNSET)}
              />
            </FormField>
            <Box>
              次の実行で使う: <Box variant="code">{openai.image.effective ?? "（OPENAI_API_KEY が無いので作らない）"}</Box>{" "}
              <Badge color={openai.image.source === "screen" ? "blue" : "grey"}>{openai.image.source === "screen" ? "画面の選択" : "環境変数・既定"}</Badge>
            </Box>
          </SpaceBetween>
        </Container>

        <Container header={<Header variant="h2" description="builtin の campaign-video-render が、キャンペーンの動画の BGM（instrumental）を作るときに使います">Google（キャンペーンの動画の BGM）</Header>}>
          <SpaceBetween size="m">
            <AvailabilityAlert provider="Google" configured={gemini.configured} available={gemini.available} keyName="GEMINI_API_KEY" />
            <FormField
              label="音楽のモデル"
              description="選ばないときは、環境変数 CONTROL_MUSIC_MODEL（無ければ既定 lyria-4）を使います。BGM は 1 曲ごとに課金され、再試行はしません。モデルによって曲の長さ（Lyria 3 Clip は 30 秒で、90 秒の動画には足りません）と費用が違います。"
              secondaryControl={gemini.music.override ? <Box variant="small" color="text-body-secondary">{choiceText(gemini.music.override)}</Box> : undefined}
            >
              <Select
                selectedOption={findOption(musicOptions, gemini.music.override?.model ?? null)}
                options={musicOptions}
                disabled={!geminiReady || busy !== null}
                statusType={busy === "gemini:music" ? "loading" : "finished"}
                filteringType="auto"
                onChange={({ detail }) => void change("gemini:music", "BGM のモデル", { provider: "gemini", use: "music" }, detail.selectedOption.value ?? UNSET)}
              />
            </FormField>
            <Box>
              次の実行で使う: <Box variant="code">{gemini.music.effective ?? "（GEMINI_API_KEY が無いので BGM を作らない）"}</Box>{" "}
              <Badge color={gemini.music.source === "screen" ? "blue" : "grey"}>{gemini.music.source === "screen" ? "画面の選択" : "環境変数・既定"}</Badge>
            </Box>
            <Box variant="small" color="text-body-secondary">
              既に video/assets/bgm.mp3 がある一式は作り直しません。モデルを変えて作り直すときは、その一式の bgm.mp3 を消してから実行します。
            </Box>
          </SpaceBetween>
        </Container>

        <LiveKitModelsSection livekit={view.livekit} busy={busy} onChange={(key, label, target, value) => void change(key, label, target, value)} />

        <ExpandableSection variant="container" headerText={`変更の履歴（${view.history.length}）`}>
          <Table
            variant="embedded"
            items={view.history}
            empty="まだ変更はありません"
            wrapLines
            columnDefinitions={[
              { id: "at", header: "日時", cell: (row) => formatTime(row.at, "minute") },
              { id: "scope", header: "対象", cell: (row) => SCOPE_LABEL(row.scope) },
              { id: "change", header: "変更", cell: (row) => `${row.previous ?? "（選択なし）"} → ${row.model ?? "（選択なし）"}` },
              { id: "actor", header: "変えた人", cell: (row) => row.actor },
            ]}
          />
        </ExpandableSection>
      </SpaceBetween>
    </ContentLayout>
  );
}
