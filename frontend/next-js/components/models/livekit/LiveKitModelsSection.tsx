"use client";

// 実行モデルの画面の「音声 BI のエージェント（LiveKit）」の欄（2026-12-10）。
// backend/livekit-agent（LiveKit Agents。セルフホスト）が使う OpenAI のモデルを、用途ごとに選ぶ:
//   live    … 声で話す GPT-Live（openai.realtime.GPTLiveModel の model）
//   backend … 裏の Responses（OpenSEO のツールを呼ぶ・問いの要約。GPTLiveModel の responses_options.model）
//   vision  … 画面共有・カメラの 1 枚を読む（vision のツール）
// 選んだ値はトークンの dispatch の metadata でセッションごとに渡す（app/api/livekit/token）。エージェントの再起動は要らない。
// 選んでいない用途は、エージェントの環境変数（無ければ既定）のまま。
import Badge from "@cloudscape-design/components/badge";
import Box from "@cloudscape-design/components/box";
import Container from "@cloudscape-design/components/container";
import Header from "@cloudscape-design/components/header";
import Select from "@cloudscape-design/components/select";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Table from "@cloudscape-design/components/table";
import type { LiveKitModelUse, ModelSettingTarget, ModelSettingsView } from "control-plane";
import { AvailabilityAlert, choiceText, findOption, modelOptions, UNSET } from "../model-select";

type LiveKitView = ModelSettingsView["livekit"];
type UseRow = LiveKitView["uses"][number];

/** 用途の名前（画面と履歴で使う） */
export const LIVEKIT_USE_LABEL: Record<LiveKitModelUse, string> = {
  live: "声の会話（GPT-Live）",
  backend: "裏の推論（Responses）",
  vision: "画面・カメラの読み取り",
};

const USE_DESCRIPTION: Record<LiveKitModelUse, string> = {
  live: "利用者と声でやり取りするモデル。割り込み（barge-in）の受け方や声の自然さが変わります。",
  backend: "OpenSEO のツールを呼んで数字を読み、答えを組み立てるモデル。会話の要約にも使います。",
  vision: "「画面に映っている〜は？」と聞いたときに、画面共有・カメラの 1 枚を読むモデル。",
};

interface Props {
  livekit: LiveKitView;
  /** 保存中の項目の key（ModelsView と共有。どれかを保存している間はすべて触れない） */
  busy: string | null;
  onChange: (key: string, label: string, target: ModelSettingTarget, value: string) => void;
}

export function LiveKitModelsSection({ livekit, busy, onChange }: Props) {
  const ready = livekit.configured && (livekit.available.live.ok || livekit.available.text.ok);
  const optionsFor = (row: UseRow) =>
    modelOptions(
      row.use === "live" ? livekit.available.live : livekit.available.text,
      [],
      row.override?.model ?? null,
      `選ばない（エージェントの ${row.agentEnv}・既定: ${row.agentDefault}）`,
    );

  return (
    <Container
      header={
        <Header
          variant="h2"
          description="音声 BI（/voice）のエージェントが使う OpenAI のモデル。次に「開始」したセッションから効き、エージェントの再起動は要りません。決まり方: 画面の選択 → エージェントの環境変数 → エージェントの既定"
        >
          LiveKit（音声 BI のエージェント）
        </Header>
      }
    >
      <SpaceBetween size="m">
        {/* 2 つの一覧の両方を読めないときだけ全体の案内を出す（片方だけなら、その行に理由を出す） */}
        <AvailabilityAlert provider="OpenAI" configured={livekit.configured} available={ready ? { ok: true, reason: null, models: [] } : livekit.available.live} keyName="OPENAI_API_KEY" />
        <Table
          variant="embedded"
          items={livekit.uses}
          trackBy="use"
          wrapLines
          columnDefinitions={[
            {
              id: "use",
              header: "用途",
              cell: (row) => (
                <SpaceBetween size="xxs">
                  <Box fontWeight="bold">{LIVEKIT_USE_LABEL[row.use]}</Box>
                  <Box variant="small" color="text-body-secondary">
                    {USE_DESCRIPTION[row.use]}
                  </Box>
                </SpaceBetween>
              ),
            },
            {
              id: "choice",
              header: "画面の選択",
              minWidth: 280,
              cell: (row) => {
                const options = optionsFor(row);
                const list = row.use === "live" ? livekit.available.live : livekit.available.text;
                const key = `livekit:${row.use}`;
                return (
                  <SpaceBetween size="xxs">
                    <Select
                      selectedOption={findOption(options, row.override?.model ?? null)}
                      options={options}
                      disabled={!ready || !list.ok || busy !== null}
                      statusType={busy === key ? "loading" : "finished"}
                      filteringType="auto"
                      // 表（Table）のセルの中では、開いた一覧がセルと表のスクロール枠に切られて見えづらい。画面全体の上に重ねて出す
                      expandToViewport
                      ariaLabel={`${LIVEKIT_USE_LABEL[row.use]} のモデル`}
                      onChange={({ detail }) =>
                        onChange(key, `音声 BI の${LIVEKIT_USE_LABEL[row.use]}のモデル`, { provider: "livekit", use: row.use }, detail.selectedOption.value ?? UNSET)
                      }
                    />
                    {!list.ok && livekit.configured ? (
                      <Box variant="small" color="text-status-warning">
                        {list.reason}
                      </Box>
                    ) : null}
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
              header: "次のセッションで使う",
              cell: (row) => (
                <SpaceBetween size="xxs" direction="horizontal">
                  <Box variant="code">{row.effective ?? `${row.agentEnv} か ${row.agentDefault}`}</Box>
                  <Badge color={row.source === "screen" ? "blue" : "grey"}>{row.source === "screen" ? "画面の選択" : "エージェントの設定"}</Badge>
                </SpaceBetween>
              ),
            },
          ]}
        />
        <Box variant="small" color="text-body-secondary">
          一覧は監視アプリの OPENAI_API_KEY で読みます。エージェントは自分の OPENAI_API_KEY で呼ぶので、同じ OpenAI のプロジェクトのキーにしておきます（違うと、一覧にあっても呼べないことがあります）。モデル名の形が合わないときは、エージェントはその用途だけ自分の設定で動きます（OpenAI が呼び出しを断るモデルだと、そのセッションは始まりません。その場合は「選ばない」に戻します）。声の会話のモデルを変えると、1 分あたりの費用も変わります。
        </Box>
      </SpaceBetween>
    </Container>
  );
}
