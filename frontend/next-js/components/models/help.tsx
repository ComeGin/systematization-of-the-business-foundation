"use client";

import Box from "@cloudscape-design/components/box";
import HelpPanel from "@cloudscape-design/components/help-panel";

export function ModelsHelp() {
  return (
    <HelpPanel header={<h2>実行モデル</h2>}>
      <Box variant="p">
        定期実行と手動の起動で、エージェント（Anthropic）・アイキャッチ画像（OpenAI）・キャンペーンの動画の BGM（Google）が使うモデルを選びます。選ぶとすぐ保存され、次の実行から使われます（実行中のものは変わりません）。音声 BI のエージェント（LiveKit）のモデルも選べ、次に「開始」したセッションから使われます。
      </Box>
      <h3>決まり方</h3>
      <ul>
        <li>Anthropic: Agent ごとの選択 → 全体の既定 → 定義（.claude/agents の model）→ SDK の既定の順</li>
        <li>OpenAI: 画面の選択 → 環境変数 CONTROL_OPENAI_IMAGE_MODEL（無ければ既定）の順</li>
        <li>Google（BGM）: 画面の選択 → 環境変数 CONTROL_MUSIC_MODEL（無ければ既定 lyria-4）の順。1 回の実行の中の一式は、すべて実行を始めたときのモデルで作ります</li>
        <li>LiveKit（音声 BI）: 画面の選択 → エージェントの環境変数（GPT_LIVE_MODEL・BACKEND_MODEL・VISION_MODEL）→ エージェントの既定の順。画面の選択はトークンに入れてエージェントに渡すので、エージェントの再起動は要りません</li>
        <li>画面の選択は、承認済み main の定義より優先します。誰が・いつ・何から何へ変えたかは「変更の履歴」に残ります</li>
      </ul>
      <h3>選べるモデル</h3>
      <ul>
        <li>各社の API（Anthropic の Models API・OpenAI の models.list・Gemini API の models.list）から読んだ一覧です。10 分ごとに読み直します</li>
        <li>Google は、音楽のモデル（lyria- で始まるもの。リアルタイムの音楽のモデルは除く）だけを出します。モデルによって曲の長さ（Lyria 3 Clip は 30 秒）と 1 曲の費用が違います</li>
        <li>OpenAI は、アイキャッチ画像には画像のモデルだけ、音声 BI の声の会話には GPT-Live のモデルだけ、裏の推論と画面・カメラの読み取りには文章のモデルだけを出します</li>
        <li>一覧を読めないときは変えられません（打ち間違いのモデル名で夜の実行がすべて失敗するのを防ぐため）</li>
        <li>Anthropic のエイリアス（sonnet・opus・haiku）は、監視アプリが使う Agent SDK の版が決めるモデルを指します</li>
      </ul>
      <h3>確かめ方</h3>
      <Box variant="p">実際に使ったモデルは、実行記録の詳細の「モデル」に残ります。費用は同じ画面の「費用（USD）」で比べられます。音声 BI で画面の選択が効いたかは、エージェントのログの「画面で選んだモデルで始めます」で確かめます。</Box>
    </HelpPanel>
  );
}
