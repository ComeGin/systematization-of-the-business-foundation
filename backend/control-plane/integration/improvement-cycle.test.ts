// 結合テスト: 再帰的自己改善の 1 ループ（改善ループの 1 周。spec docs/superpowers/specs/2026-11-09-improvement-cycle-design.md）。
//
// 顧客のシグナル → 観測（E-12）→ 改修案（E-13）→ PR（I-13）→ R2 の承認とマージ → 作用（記事の書き直し・キャンペーン・コードの差分）
// → アイキャッチ画像 → 周の項目（OK 待ち）→ OK（確認項目。キャンペーンは送信の予約）→ 人の実行（公開・マージ・配信）
// → 監視アプリの送信（campaign-send）→ システムの確かめ → 反映 → 周の締め、
// と、配布物（Agent 用の Plugin とその紹介記事。distributable）の新規と改訂 → 配信 → 確かめ → その記事を紹介するメール、
// を、公開の入口（createControlPlane → runNow・getCycle・approveCycleItem・markCycleItemExecuted）だけから通す。
//
// 境界（ユーザーの条件。再帰的自己改善のシステムはオンプレ、成果物の正本はクラウド）:
//   本物     control-plane（エンジン・E-15 の SQLite・builtin・cycle）、git（main のチェックアウトと作業場）、pnpm の子プロセス、
//            開発の Strapi（1337。記事の正本）と Mautic（8000。メールとキャンペーンの正本）・MailHog（8025。開発の Mautic の送信先）
//   差し替え Agent SDK（@anthropic-ai/claude-agent-sdk。台本どおりに動き、エージェントの書き込みはテストが開発の Strapi・Mautic・作業場に行う。
//            書き込みの前に control-plane の PreToolUse のフックを SDK と同じ形で呼ぶ）、OpenAI SDK（openai）、AWS SDK（S3・CloudWatch・SNS）、
//            GitHub（偽の REST API）、公開サイト（S3 ＋ CloudFront の代わりの静的なサーバー）、astro build ＋ Lighthouse CI（偽の `pnpm lh`）
//
// 開発の Strapi・Mautic には it- の名前のデータ（記事・メディア・API トークン・コンタクト・メール・キャンペーン）を作り、テストの後で消す。
// キャンペーンの送信先は開発の email-optin のセグメント（setup が作る。本番と同じ定義）で、it- のコンタクトを 1 件だけ手で入れる。
// 開発の Mautic はキャンペーンの cron を回さないので、公開しただけでは送られない。テストは it- のコンタクトにだけキャンペーンを動かし、
// MailHog に届いたことを確かめる（セグメントにいるほかの開発のコンタクトには送らない）。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { HookJSONOutput, Options } from "@anthropic-ai/claude-agent-sdk";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ControlPlane, CycleView, RunRecord } from "../src/contract.js";
import { BASE_TIME_TOLERANCE_MS } from "../src/cycle/urls.js";
import { ControlPlaneInputError } from "../src/index.js";
import { awsError, aws, resetAws, snsPublishes } from "./helpers/aws-mock.js";
import { callPreToolUse, init, lastQuery, later, resetSdk, result, script, sdk } from "./helpers/agent-sdk.js";
import {
  CTA_AFTER,
  CTA_BEFORE,
  CTA_FILE,
  type CycleProposalOptions,
  PLUGIN_NAME,
  allChecks,
  auditText,
  buildEnvRecord,
  commitAll,
  correlationIdOf,
  currentCycle,
  cycleProposalText,
  distributableDraft,
  itemOf,
  jstYear,
  mondayOfThisWeekJst,
  setScores,
  setupCycleRepos,
  sha256,
} from "./helpers/cycle-fixture.js";
import {
  articleCover,
  articleIds,
  articleZips,
  attachTestCover,
  campaignData,
  createContentPlan,
  createDraftArticle,
  createKeyword,
  createMauticRecord,
  createOptinContact,
  createWriteToken,
  deleteApiToken,
  deleteArticle,
  deleteContentPlan,
  deleteKeyword,
  deleteContact,
  deleteMauticRecord,
  deleteUploadFile,
  emailOptinSegmentId,
  mauticClient,
  mauticIsPublished,
  mauticSegmentName,
  patchMauticEmail,
  publishArticle,
  runMauticCampaignFor,
  strapiReadToken,
  templateEmailData,
  updateContentPlan,
  updateDraftArticle,
} from "./helpers/dev-cms.js";
import { CLOSED_PORT_URL, Cleanup, DEV, RUN_ID, itName } from "./helpers/dev-stack.js";
import { FakeGitHub, GITHUB_TOKEN, githubEnv } from "./helpers/fake-github.js";
import { DUMMY_ANTHROPIC_KEY, type Fixture, Planes, captureLogs, createFixture, e15Bytes, jstToday, waitFinished, writeAt } from "./helpers/fixtures.js";
import { imagePrompts, openai, openaiErrors, resetOpenAi } from "./helpers/openai-mock.js";
import { deleteMail, searchMail, subjectOf } from "../../../integration/tests/helpers/mailhog.ts";
import { itEmail } from "../../../integration/tests/helpers/run-id.ts";
import { PublicSite } from "./helpers/public-site.js";

vi.mock("@aws-sdk/client-s3", () => import("./helpers/aws-mock.js").then((m) => m.s3Module));
vi.mock("@aws-sdk/client-cloudwatch", () => import("./helpers/aws-mock.js").then((m) => m.cloudWatchModule));
vi.mock("@aws-sdk/client-sns", () => import("./helpers/aws-mock.js").then((m) => m.snsModule));
vi.mock("@anthropic-ai/claude-agent-sdk", () => import("./helpers/agent-sdk.js").then((m) => m.sdkModule));
vi.mock("openai", () => import("./helpers/openai-mock.js").then((m) => m.openaiModule));

/** 周の起点（今日を含む週の月曜）。今日の周の ID は currentCycle(ANCHOR) で取る（2027-01-11 からは木曜始まりの周がある） */
const ANCHOR = mondayOfThisWeekJst();
const YEAR = jstYear();
/** 承認した人（監視アプリにログインした R2 のメール） */
const ACTOR = "r2-it@example.com";
/** OpenAI の API キー（SDK はモックなので、どこにも送られない。子プロセス・エージェントに渡っていないことを確かめる） */
const OPENAI_KEY = "sk-it-openai-dummy-key-0000000000";
const AWS_ENV = { AWS_REGION: "ap-northeast-1", RUNLOG_BUCKET: "it-comegin-runlog" };
const DEPLOY_ENV = { CONTROL_DEPLOY_BUCKET: "it-comegin-site", CONTROL_DEPLOY_DISTRIBUTION_ID: "EITCYCLE0001", CONTROL_DEPLOY_AWS_PROFILE: "it-deploy" };
const ALERT_TOPIC = "arn:aws:sns:ap-northeast-1:000000000000:it-comegin-alert";
const LINK_BASE = "http://127.0.0.1:3200";
const ZERO_REFLECTION_SUBJECT = "[ComeGin 改善ループ] 2 ループ続けて反映できなかった";

let fx: Fixture;
let site: PublicSite;
let github: FakeGitHub;
let planes: Planes;
let plane: ControlPlane;
let logs: () => string;
/** テストの間だけの Strapi の書き込みトークン（本番の CONTROL_STRAPI_WRITE_TOKEN と同じ権限） */
let writeToken: { id: number; accessKey: string };
const fileCleanup = new Cleanup();

beforeAll(async () => {
  writeToken = await createWriteToken(itName("cycle-write"));
  fileCleanup.add("Strapi の書き込みトークン", () => deleteApiToken(writeToken.id));
});

afterAll(async () => {
  await fileCleanup.runAll();
});

beforeEach(async () => {
  fx = createFixture("cp-it-cycle-");
  setupCycleRepos(fx);
  site = await PublicSite.start();
  github = await FakeGitHub.start();
  github.installFetch();
  github.compareIn(fx.main);
  planes = new Planes();
  logs = captureLogs();
  resetAws();
  resetSdk();
  resetOpenAi(RUN_ID);
});

afterEach(async () => {
  vi.useRealTimers();
  await planes.stopAll();
  await github.stop();
  await site.stop();
  fx.cleanup();
});

/** 設定の状況（反映 0 件の知らせの SNS）に要るファイル。中身は SNS がモックなので読まれない */
function statusEnv(): Record<string, string> {
  return {
    CONTROL_SETUP_STATUS_ENABLED: "true",
    CONTROL_STATUS_AWS_CREDENTIALS_FILE: writeAt(fx.root, "status/credentials", "[default]\naws_access_key_id = AKIAITFAKE\naws_secret_access_key = it\n"),
    CONTROL_STATUS_GITHUB_TOKEN_FILE: writeAt(fx.root, "status/github-token", "ghp_itStatusFake\n"),
    CONTROL_STATUS_ALERT_TOPIC_ARN: ALERT_TOPIC,
    // 2026-11-12 に必須になった（設定の状況の作業ツリー）。無いと設定の状況が無効になり、反映 0 件の知らせを送らない
    CONTROL_STATUS_WORKTREE: fx.worktree,
    CONTROL_STATUS_LINK_BASE: LINK_BASE,
  };
}

/** 監視アプリ（本番はオンプレ）の control-plane の環境変数。Strapi・Mautic は開発のもの、公開サイト・GitHub は偽物 */
function cycleEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const mautic = mauticClient();
  return fx.env({
    ANTHROPIC_API_KEY: DUMMY_ANTHROPIC_KEY,
    CONTROL_CYCLE_ANCHOR: ANCHOR,
    CONTROL_WORKTREE_SYNC: "false",
    SITE_URL: site.url,
    ...githubEnv(),
    CONTROL_STRAPI_URL: DEV.strapi,
    CONTROL_STRAPI_READ_TOKEN: strapiReadToken(),
    CONTROL_STRAPI_WRITE_TOKEN: writeToken.accessKey,
    OPENAI_API_KEY: OPENAI_KEY,
    // 1 回に作る枚数の上限（設定の最大）。article-cover は表紙の無い下書きを updatedAt の古い順に処理するので、
    // 開発の Strapi に元からある古い下書きが先に枠を取る。runCoverUntilReached で何回か回してテストの記事に届かせる
    CONTROL_COVER_MAX_PER_RUN: "10",
    CONTROL_MAUTIC_URL: DEV.mautic,
    CONTROL_MAUTIC_CLIENT_ID: mautic.id,
    CONTROL_MAUTIC_CLIENT_SECRET: mautic.secret,
    // 送信（監視アプリの campaign-send）。開発では、参照用と同じ API ユーザーの資格情報を使う（本番は送信だけの API ユーザー）
    CONTROL_MAUTIC_PUBLISH_CLIENT_ID: mautic.id,
    CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET: mautic.secret,
    CONTROL_CAMPAIGN_SEND_READY: "yes",
    CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID: String(emailOptinSegmentId()),
    // 送信の時間帯（本番は 8-23）。テストを時刻で止めないように終日にする
    CONTROL_CAMPAIGN_SEND_HOURS: "0-24",
    ...DEPLOY_ENV,
    ...AWS_ENV,
    ...statusEnv(),
    ...extra,
  });
}

function openPlane(extra: Record<string, string> = {}): ControlPlane {
  plane = planes.create(cycleEnv(extra));
  return plane;
}

/** 定期実行の定義を手動で 1 回起動し、確定まで待つ */
async function runJob(jobId: string, timeoutMs = 90_000): Promise<RunRecord> {
  const { runId } = await plane.runNow({ target: { kind: "job", jobId } });
  return waitFinished(plane, runId, timeoutMs);
}

/** 画面の操作が ControlPlaneInputError（画面に出す入力の誤り）で断られることを確かめる */
async function expectInputError(promise: Promise<unknown>, message: RegExp): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ControlPlaneInputError);
  expect((error as Error).message).toMatch(message);
}

type ViewItem = CycleView["items"][number];

/** 項目が state になるまで待つ（「実行した」の後の確かめは非同期） */
async function waitItemState(cycleId: string, itemId: string, state: ViewItem["state"], timeoutMs = 60_000): Promise<ViewItem> {
  return vi.waitFor(
    async () => {
      const item = (await plane.getCycle(cycleId)).items.find((candidate) => candidate.itemId === itemId);
      if (item?.state !== state) throw new Error(`項目が ${state} にならない（今は ${item?.state ?? "無い"}: ${item?.stateReason ?? ""}）`);
      return item;
    },
    { timeout: timeoutMs, interval: 250 },
  );
}

/** article-cover を回す回数の上限（ほかの下書きが連続 3 回の失敗で外れるまで。上限 10 件 × 3 回で外れるので、30 件程度までなら届く） */
const COVER_RUNS_MAX = 12;

/**
 * article-cover を、titles のすべての記事の画像の生成が試みられるまで回す。戻り値は回したすべての実行（最後がテストの記事に届いた実行）。
 * article-cover は表紙の無い下書きを updatedAt の古い順に上限まで処理するため、開発の Strapi に元からある古い下書きが先に枠を取る。
 * それらは OpenAI のモックが断る（画像は上がらない）ので、連続 3 回の失敗で対象から外れ（MAX_CONSECUTIVE_FAILURES。記録は
 * テストの一時ディレクトリの E-15 の kv）、数回でテストの記事に届く。本番でも、生成に失敗し続ける記事は同じく外れる。
 */
async function runCoverUntilReached(titles: string[]): Promise<RunRecord[]> {
  const runs: RunRecord[] = [];
  for (let i = 0; i < COVER_RUNS_MAX; i++) {
    runs.push(await runJob("article-cover"));
    if (titles.every((title) => imagePrompts().some((prompt) => prompt.includes(title)))) return runs;
  }
  throw new Error(`article-cover を ${COVER_RUNS_MAX} 回回してもテストの記事に届かない（最後の要約: ${runs.at(-1)?.summary ?? ""}）`);
}

/** 台本の 1 手で起きた例外（開発の Strapi・Mautic の失敗など）を、実行の後でテストの失敗として出すための入れ物 */
function stepRecorder() {
  const errors: unknown[] = [];
  const guards: { tool: string; output: HookJSONOutput }[] = [];
  return {
    errors,
    guards,
    /** 台本の手。例外は握って errors に残す（エージェントの失敗にせず、テストの失敗として出す） */
    step: (fn: (options: Options) => Promise<void>) => async (options: Options) => {
      try {
        await fn(options);
      } catch (error) {
        errors.push(error);
      }
    },
    /** エージェントがツールを呼ぶ前に、control-plane の PreToolUse のフックを SDK と同じ形で呼ぶ */
    guard: async (options: Options, tool: string, input: Record<string, unknown>): Promise<HookJSONOutput> => {
      const output = await callPreToolUse(options, tool, input);
      guards.push({ tool, output });
      return output;
    },
    assertClean(): void {
      if (errors.length > 0) throw errors[0];
    },
  };
}

/** 承認済み main の E-13（R2 が PR を承認してマージした後の版） */
function approveInMain(options: CycleProposalOptions, prNumber: number): string {
  writeAt(
    fx.main,
    `docs/proposals/${options.id}.md`,
    cycleProposalText({ ...options, state: "approved", diffRef: `PR #${prNumber}`, approvedBy: { prNumber, decidedAt: new Date().toISOString() } }),
  );
  return commitAll(fx.main, `add: ${options.id} を承認（PR #${prNumber}）`);
}

/** 公開済みの記事を紹介する email_campaign の change.description（1 行目が読者、2 行目が紹介する記事。after はその後の行） */
const introducing = (slug: string, ...after: string[]): string => ["読者: welfare_partner", `紹介する記事: /blog/${slug}/`, ...after].join("\n");

/** 紹介する記事を、開発の Strapi に表紙つきで公開しておく（表紙が無いと article-cover の対象になる）。後片付けは local に足す */
async function publishIntroducedArticle(local: Cleanup, label: string, title: string): Promise<{ documentId: string; slug: string }> {
  const slug = `${RUN_ID}-${label}`;
  const documentId = await createDraftArticle({ title, slug, description: "紹介する記事", body: "本文" });
  local.add(`記事 ${documentId}`, () => deleteArticle(documentId));
  const coverId = await attachTestCover(documentId, writeToken.accessKey);
  local.add(`メディア ${coverId}`, () => deleteUploadFile(coverId));
  await publishArticle(documentId);
  return { documentId, slug };
}

/** campaign-planner が作るメールとキャンペーン（どちらも未公開）を開発の Mautic に作る。guard は作成の前に呼ぶフック */
async function createCampaignRecords(
  local: Cleanup,
  input: { proposalId: string; slug: string; label: string; subject: string },
  guard: (resource: "emails" | "campaigns", data: Record<string, unknown>) => Promise<unknown> = async () => undefined,
): Promise<{ email: number; campaign: number }> {
  const linkUrl = `${site.url}/blog/${input.slug}/?utm_source=mautic&utm_medium=email&utm_campaign=${input.proposalId}`;
  const emailData = templateEmailData({
    name: itName(`${input.label}-email`),
    subject: input.subject,
    html: `<p>記事を公開しました。</p><p><a href="${linkUrl}">記事を読む</a></p><p>{unsubscribe_text}</p><p><a href="{resubscribe_url}">配信を再開する</a></p>`,
  });
  await guard("emails", emailData);
  const email = await createMauticRecord("emails", emailData);
  local.add(`メール ${email}`, () => deleteMauticRecord("emails", email));
  const record = campaignData({ name: itName(`${input.label}-campaign`), segmentId: emailOptinSegmentId(), emailId: email });
  await guard("campaigns", record);
  const campaign = await createMauticRecord("campaigns", record);
  local.add(`キャンペーン ${campaign}`, () => deleteMauticRecord("campaigns", campaign));
  return { email, campaign };
}

/**
 * メールのヘッダーの encoded-word（RFC 2047。=?UTF-8?B?…?= と =?UTF-8?Q?…?=）を戻す。日本語の件名は MailHog の API ではこの形のまま。
 * 隣り合う encoded-word は、文字が語の境目で切れていることがあるので、バイト列をつないでから UTF-8 として読む
 */
function decodeMimeWords(value: string): string {
  const word = /=\?[^?]+\?([BbQq])\?([^?]*)\?=/g;
  return value.replace(/(?:=\?[^?]+\?[BbQq]\?[^?]*\?=\s*)+/g, (run) => {
    const bytes: Buffer[] = [];
    for (const [, encoding, text] of run.matchAll(word)) {
      bytes.push(
        encoding!.toUpperCase() === "B"
          ? Buffer.from(text!, "base64")
          : Buffer.from(text!.replace(/_/g, " ").replace(/=([0-9A-Fa-f]{2})/g, (_m, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))), "latin1"),
      );
    }
    return Buffer.concat(bytes).toString("utf8");
  });
}

const EVIDENCE = [{ auditId: `AUD-${jstToday().auditKey}-seo-0001`, source: "seo", summary: "記事の CTR が 1.2%（同じ順位帯の中央値 2.8%）" }];

describe("改善ループの 1 周（結合）", () => {
  describe("正常系", () => {
    it(
      "シグナル → E-12 → E-13 → PR の承認 → 下書き・差分・キャンペーン → アイキャッチ → OK（送信の予約）→ 公開・マージ・配信 → 監視アプリの送信 → 反映 3 件で周を閉じる",
      async () => {
        const local = new Cleanup();
        try {
          const today = jstToday();
          const seoAudit = `AUD-${today.auditKey}-seo-0001`;
          const conversationAudit = `AUD-${today.auditKey}-conversations-0001`;
          const ids = { content: `PRP-${YEAR}-0001`, campaign: `PRP-${YEAR}-0002`, code: `PRP-${YEAR}-0003` };

          // 書き直した後の記事 A のタイトル（アイキャッチのプロンプトに入る）
          const titleA = `${RUN_ID} 介護記録の電子化で二重入力をなくす`;

          // ---- 前提: 公開サイトにある記事（シグナルの対象）と、キャンペーンの送信先（開発の Strapi・Mautic） ----
          const slugA = `${RUN_ID}-rewrite`;
          const articleA = await createDraftArticle({ title: `${RUN_ID} 介護記録の電子化`, slug: slugA, description: "介護記録の電子化の手順", body: "旧版の本文" });
          local.add(`記事 ${articleA}`, () => deleteArticle(articleA));
          await publishArticle(articleA);
          // キャンペーンが紹介する記事（公開済み。公開サイトにはまだ配信されていない）
          const { documentId: articleC, slug: slugC } = await publishIntroducedArticle(local, "campaign", `${RUN_ID} 運営指導に備える記録の電子化（1 次資料のまとめ）`);
          // 送信先は開発の email-optin のセグメント（setup が作る）。お知らせを希望した it- のコンタクトを 1 件だけ手で入れる（件数を 1 以上にする）
          const segmentId = emailOptinSegmentId();
          const segmentName = await mauticSegmentName(segmentId);
          const optinEmail = itEmail("cycle-optin");
          const optinContact = await createOptinContact(optinEmail, segmentId);
          local.add(`コンタクト ${optinContact}`, () => deleteContact(optinContact));
          // MailHog に届いたメールは、途中で落ちても宛先から引いて消す
          local.add("MailHog のメール", async () => {
            for (const message of await searchMail("to", optinEmail)) await deleteMail(message.ID);
          });

          openPlane();

          // ---- 周を開く（cycle-open） ----
          const opened = await runJob("cycle-open");
          expect(opened).toMatchObject({ outcome: "success", builtin: "cycle-open", trigger: "manual" });
          const cycleId = opened.targetIds[0]!;
          expect(cycleId).toBe(currentCycle(ANCHOR).cycleId);
          expect(opened.summary).toContain("作業場の合わせは無効");

          // ---- ① データ取得: 観測エージェントがシグナルを E-12 にする（GSC の実績と、Chatwoot の問い合わせ） ----
          const observeSeo = stepRecorder();
          script([
            init(),
            observeSeo.step(async (options) => {
              const runId = correlationIdOf(lastQuery().prompt);
              const path = `docs/audits/seo/${seoAudit}.md`;
              const body = auditText({ auditId: seoAudit, source: "seo", createdBy: "agent/seo-auditor", correlationId: runId, body: `/blog/${slugA}/ の CTR が低い` });
              await observeSeo.guard(options, "Write", { file_path: join(fx.worktree, path), content: body });
              writeAt(fx.worktree, path, body);
            }),
            result(`SUMMARY: GSC の実績を E-12 にした（1 件）\nTARGET_IDS: ${seoAudit}`),
          ]);
          const seoRun = await runJob("daily-observe-seo");
          observeSeo.assertClean();
          expect(seoRun).toMatchObject({ outcome: "success", agentName: "seo-auditor" });

          const observeConversations = stepRecorder();
          script([
            init(),
            observeConversations.step(async (options) => {
              const runId = correlationIdOf(lastQuery().prompt);
              const path = `docs/audits/conversations/${conversationAudit}.md`;
              const body = auditText({
                auditId: conversationAudit,
                source: "conversations",
                createdBy: "agent/conversation-triage",
                correlationId: runId,
                body: "記録の電子化と運営指導の準備についての問い合わせが 7 件",
              });
              await observeConversations.guard(options, "Write", { file_path: join(fx.worktree, path), content: body });
              writeAt(fx.worktree, path, body);
            }),
            result(`SUMMARY: 未解決の会話を集計して E-12 にした（1 件）\nTARGET_IDS: ${conversationAudit}`),
          ]);
          const conversationRun = await runJob("daily-observe-conversations");
          observeConversations.assertClean();
          expect(conversationRun.outcome).toBe("success");

          // 実行と、その実行が書いた E-12 が結びつく（画面の「この実行が書いた観測」）
          const [seoObservations] = await plane.listRunObservations([seoRun.runId]);
          expect(seoObservations!.written.map((o) => o.auditId)).toEqual([seoAudit]);

          // ---- ② 解析と改修案: proposal-writer が E-13 を 3 件（記事の書き直し・キャンペーン・コード）起票し、I-13 が PR にする ----
          const proposals: Record<keyof typeof ids, CycleProposalOptions> = {
            content: {
              id: ids.content,
              kind: "content_rewrite",
              entity: "E-04",
              identifier: `documentId=${articleA}`,
              description: "記事の導入で読み手の課題（記録の二重入力）を先に示し、title と description を検索意図に合わせる",
              evidence: [{ auditId: seoAudit, source: "seo", summary: "記事の CTR が 1.2%（同じ順位帯の中央値 2.8%）" }],
            },
            campaign: {
              id: ids.campaign,
              kind: "email_campaign",
              entity: "E-09",
              identifier: `segment:email-optin#${slugC}`,
              description: introducing(slugC, "", "運営指導に備える記録の電子化の 1 次資料のまとめを、メールで案内する"),
              evidence: [{ auditId: conversationAudit, source: "conversations", summary: "記録の電子化についての問い合わせが 7 件" }],
              metric: "MA-form-submissions",
            },
            code: {
              id: ids.code,
              kind: "accessibility",
              entity: "E-05",
              identifier: "url_path=/",
              description: "CTA のリンクに目的の分かる名前を付ける",
              evidence: [{ auditId: seoAudit, source: "seo", summary: "CTA のクリック率が低い" }],
              metric: "LH-accessibility",
            },
          };
          const propose = stepRecorder();
          script([
            init(),
            propose.step(async (options) => {
              for (const proposal of Object.values(proposals)) {
                const path = `docs/proposals/${proposal.id}.md`;
                const text = cycleProposalText(proposal);
                await propose.guard(options, "Write", { file_path: join(fx.worktree, path), content: text });
                writeAt(fx.worktree, path, text);
              }
            }),
            result(`SUMMARY: 起票前チェック 16 項目を通した改善提案を 3 件起票した\nTARGET_IDS: ${Object.values(ids).join(",")}`),
          ]);
          const proposeRun = await runJob("daily-propose");
          propose.assertClean();
          expect(proposeRun).toMatchObject({ outcome: "success", agentName: "proposal-writer" });

          const i13 = await runJob("daily-i13-file");
          expect(i13.outcome).toBe("success");
          const prOf = (id: string) => {
            const pull = github.pulls.find((candidate) => candidate.head.endsWith(id));
            if (!pull) throw new Error(`${id} の PR が無い`);
            return pull.number;
          };

          // 周の項目に改修案が並ぶ（PR のリンク付き。OK は GitHub の PR で行う）
          const collected1 = await runJob("cycle-collect");
          expect(collected1.outcome).toBe("success");
          let view = await plane.getCycle(cycleId);
          for (const id of Object.values(ids)) {
            const item = itemOf(view, "proposal", id);
            expect(item).toMatchObject({ state: "awaiting_review", stage: "propose" });
            expect(item.preview).toEqual({ kind: "proposal", prNumber: prOf(id), prState: "open", prUrl: `https://github.com/kamegin4-aws/it-fake-repo/pull/${prOf(id)}` });
          }

          // R2 が PR を承認してマージする（承認済みの E-13 が main に入る）
          for (const proposal of Object.values(proposals)) {
            const number = prOf(proposal.id);
            github.approvePull(number);
            github.mergePull(number, approveInMain(proposal, number));
          }
          expect((await runJob("cycle-collect")).outcome).toBe("success");
          view = await plane.getCycle(cycleId);
          for (const id of Object.values(ids)) expect(itemOf(view, "proposal", id).state).toBe("confirmed");

          // ---- ③ 下書き・差分: 作用のジョブが承認済みの E-13 を 1 件ずつ受け取る（選ぶのはエンジン） ----
          // 記事の書き直し（content-writer。本番の Strapi には下書きまで）
          const content = stepRecorder();
          script([
            init(),
            content.step(async () => {
              await updateDraftArticle(articleA, {
                title: titleA,
                description: "記録の二重入力をなくす電子化の手順と、運営指導への備え",
                body: "## 二重入力が起きる理由\n\n新しい本文",
              });
            }),
            result(`SUMMARY: ${ids.content} の仕様で記事の下書きを書き直した\nCREATED: article=${articleA}\nTARGET_IDS: ${ids.content}`),
          ]);
          const contentRun = await runJob("cycle-apply-content");
          content.assertClean();
          expect(contentRun).toMatchObject({ outcome: "success", trigger: "proposal", agentName: "content-writer" });
          expect(lastQuery().prompt).toContain(`PRP: ${ids.content}`);
          expect(lastQuery().prompt).toContain(`SITE_URL: ${site.url}`);

          // キャンペーン（campaign-planner。公開済みの記事を紹介する、未公開のメールとキャンペーン）
          const campaign = stepRecorder();
          const created: { email?: number; campaign?: number } = {};
          const articleUrlC = `${site.url}/blog/${slugC}/`;
          script([
            init(),
            campaign.step(async (options) => {
              const records = await createCampaignRecords(
                local,
                { proposalId: ids.campaign, slug: slugC, label: "cycle", subject: "運営指導に備える記録の電子化" },
                (resource, data) => campaign.guard(options, "mcp__mautic-prod__mautic_create_record", { resource, data }),
              );
              created.email = records.email;
              created.campaign = records.campaign;
            }),
            // 結果の文は、作ったものの id が分かってから組み立てる
            later(() =>
              result(
                `SUMMARY: ${ids.campaign} のメールとキャンペーンを未公開で作った\n` +
                  `CREATED: email=${created.email}\nCREATED: campaign=${created.campaign}\nTARGET_IDS: ${ids.campaign}`,
              ),
            ),
          ]);
          const campaignRun = await runJob("cycle-campaign");
          campaign.assertClean();
          expect(campaignRun).toMatchObject({ outcome: "success", trigger: "proposal", agentName: "campaign-planner" });
          // エージェントの作成は、未公開・template のメールと email.send だけのキャンペーンなので、どちらもフックを通る
          expect(campaign.guards.map((g) => [g.tool, g.output])).toEqual([
            ["mcp__mautic-prod__mautic_create_record", {}],
            ["mcp__mautic-prod__mautic_create_record", {}],
          ]);

          // コードの差分（design-implementer。作業場の frontend/verdant-virgo/src に未コミットの差分を作る）
          const code = stepRecorder();
          script([
            init(),
            code.step(async (options) => {
              await code.guard(options, "Edit", { file_path: join(fx.worktree, CTA_FILE), old_string: CTA_BEFORE, new_string: CTA_AFTER });
              writeAt(fx.worktree, CTA_FILE, CTA_AFTER);
            }),
            result(`SUMMARY: ${ids.code} の仕様で CTA に名前を付けた\nCREATED: files=${CTA_FILE}\nTARGET_IDS: ${ids.code}`),
          ]);
          const codeRun = await runJob("cycle-apply-code");
          code.assertClean();
          expect(codeRun).toMatchObject({ outcome: "success", trigger: "proposal", agentName: "design-implementer" });
          for (const recorder of [observeSeo, observeConversations, propose, code]) {
            for (const { output } of recorder.guards) expect(output).toEqual({});
          }

          // アイキャッチ画像（article-cover。OpenAI で作り、Strapi に上げて下書きの cover に結ぶ）
          const coverRuns = await runCoverUntilReached([titleA]);
          // テストの記事に届いた実行では、テストの記事は結べる。同じ実行でほかの下書き（モックが断る）を試みていれば partial になる
          expect(["success", "partial"]).toContain(coverRuns.at(-1)!.outcome);
          // テストの記事の生成は 1 回だけ（結べた記事は表紙の無い下書きの一覧から消える。紹介する記事は表紙があるので対象にならない）
          expect(imagePrompts().filter((prompt) => prompt.includes(RUN_ID))).toHaveLength(1);
          // OpenAI のキーは control-plane だけが持ち、再試行しない（1 回ごとに課金されるため）
          expect(openai.clients.every((client) => client.apiKey === OPENAI_KEY && client.maxRetries === 0)).toBe(true);
          const coverFile = await articleCover(articleA, "draft");
          expect(coverFile, `${articleA} の下書きに cover が結ばれていない`).not.toBeNull();
          local.add(`メディア ${coverFile!.id}`, () => deleteUploadFile(coverFile!.id));

          // ---- 周の項目が OK 待ちになる（シグナル → E-12 → E-13 → 下書き・差分のつながりが見える） ----
          expect((await runJob("cycle-collect")).outcome).toBe("success");
          view = await plane.getCycle(cycleId);
          expect(view.reason).toBeNull();
          const article = itemOf(view, "article", ids.content);
          expect(article).toMatchObject({ state: "awaiting_review", stage: "draft", proposalId: ids.content });
          expect(article.evidence).toEqual([{ auditId: seoAudit, summary: "記事の CTR が 1.2%（同じ順位帯の中央値 2.8%）" }]);
          expect(article.preview).toMatchObject({ kind: "article", documentId: articleA, slug: slugA, titleText: titleA });
          expect(article.preview.kind === "article" && article.preview.coverUrl).toBeTruthy();
          const campaignItem = itemOf(view, "campaign", ids.campaign);
          expect(campaignItem).toMatchObject({ state: "awaiting_review", stage: "draft" });
          expect(campaignItem.evidence.map((e) => e.auditId)).toEqual([conversationAudit]);
          expect(campaignItem.preview).toMatchObject({
            kind: "campaign",
            introduces: true,
            articleDocumentId: articleC,
            linkUrl: `${articleUrlC}?utm_source=mautic&utm_medium=email&utm_campaign=${ids.campaign}`,
            emailId: created.email,
            emailSubject: "運営指導に備える記録の電子化",
            campaignId: created.campaign,
            segmentName,
            // 表紙と配布ファイルは、紹介する記事の側の項目が確かめる
            assets: [],
            coverUrl: null,
          });
          // 送信先の件数（手で入れた it- のコンタクトを含む）と、OK のときの指紋（送る直前に比べる）
          const campaignPreview = campaignItem.preview.kind === "campaign" ? campaignItem.preview : null;
          expect(campaignPreview!.segmentCount).toBeGreaterThan(0);
          expect(campaignPreview!.fingerprint).toEqual(expect.any(String));
          const codeItem = itemOf(view, "code", ids.code);
          expect(codeItem).toMatchObject({ state: "awaiting_review", stage: "evaluate" });
          expect(codeItem.preview).toMatchObject({ kind: "code", proposalId: ids.code, files: [CTA_FILE] });
          expect(codeItem.preview.kind === "code" && codeItem.preview.diffStat).toContain("Cta.astro");
          expect(view.summary).toEqual({ proposals: 3, reflected: 0, awaiting: 3, rejected: 0, stuck: 0, keywordReflected: 0 });
          // 周の要約は作業場の docs/cycles に書き出す（次の周の proposal-writer が読む）
          expect(existsSync(join(fx.worktree, "docs/cycles", `${cycleId}.md`))).toBe(true);

          // ---- ④ 承認: 確認項目（法務など）をすべて入れて OK ----
          for (const item of [article, campaignItem, codeItem]) {
            expect(item.checklist.length).toBeGreaterThan(0);
            view = await plane.approveCycleItem(item.itemId, allChecks(item), ACTOR, item.updatedAt);
            const approved = view.items.find((candidate) => candidate.itemId === item.itemId)!;
            expect(approved.state).toBe("approved");
            expect(approved.approvals).toEqual([expect.objectContaining({ action: "approve", actor: ACTOR, checked: allChecks(item) })]);
          }

          // ---- ⑤ 公開の手順の表示と、人の実行（キャンペーンの送信は監視アプリ） ----
          // 記事: 画面の手順（Strapi の管理画面で公開する）のとおりに公開 →「実行した」→ システムが Strapi の公開版を確かめる
          const articleSteps = itemOf(view, "article", ids.content).steps.map((s) => s.text).join("\n");
          expect(articleSteps).toContain(`${DEV.strapi}/admin/content-manager/collection-types/api::article.article/${articleA}`);
          await publishArticle(articleA);
          expect(await plane.markCycleItemExecuted(article.itemId, ACTOR)).toEqual({ accepted: true });
          await waitItemState(cycleId, article.itemId, "confirmed");

          // コード: 画面の手順（ブランチ・コミット・PR）→ R2 がレビューしてマージ（main に入る）→「実行した」→ PR のマージを確かめる
          const codeCommands = itemOf(view, "code", ids.code).steps.map((s) => s.command ?? "").join("\n");
          const branch = `13-feature-${ids.code}`;
          expect(codeCommands).toContain(`git switch -c ${branch} origin/main`);
          expect(codeCommands).toContain(`gh pr create --base main --head ${branch}`);
          writeAt(fx.main, CTA_FILE, CTA_AFTER);
          const mergeSha = commitAll(fx.main, `mod: ${ids.code} CTA に名前を付ける`);
          const codePr = github.addPull({ head: branch, base: "main", title: `mod: ${ids.code}`, body: "改善ループの code の項目", state: "open" });
          github.approvePull(codePr);
          github.mergePull(codePr, mergeSha);
          await plane.markCycleItemExecuted(codeItem.itemId, ACTOR);
          await waitItemState(cycleId, codeItem.itemId, "confirmed");

          // キャンペーン: OK は送信の予約。記事は公開済みなので、手順は監視アプリの送信を待つことだけで、人は Mautic で公開しない。「実行した」も無い
          const campaignSteps = itemOf(view, "campaign", ids.campaign).steps.map((s) => s.text);
          expect(campaignSteps).toEqual([expect.stringMatching(/監視アプリが送る（Mautic では操作しない）/)]);
          await expectInputError(plane.markCycleItemExecuted(campaignItem.itemId, ACTOR), /キャンペーンは監視アプリが送る/);
          // 配信の前の campaign-send は、条件 2（紹介する記事が公開サイトに出ていない）で待ち、何も公開しない
          const early = await runJob("campaign-send");
          expect(early).toMatchObject({ outcome: "success", builtin: "campaign-send", targetIds: [] });
          expect(early.summary).toContain("待ち 1 件: 条件 2");
          const reserved = itemOf(await plane.getCycle(cycleId), "campaign", ids.campaign);
          expect(reserved.state).toBe("approved");
          expect(reserved.stateReason).toMatch(/^送信の予約中。そろっていない条件: 2 紹介する記事（/);
          expect(reserved.campaignSend).toBeNull();
          expect(await mauticIsPublished("emails", created.email!)).toBe(false);
          expect(await mauticIsPublished("campaigns", created.campaign!)).toBe(false);

          // ---- ⑦ ビルドと配信: 公開とマージを検知して、本番の値でビルドと計測を行い、配信の項目にする ----
          const check = await runJob("published-article-check", 240_000);
          expect(check).toMatchObject({ outcome: "success", builtin: "published-article-check" });
          view = await plane.getCycle(cycleId);
          const deploy = itemOf(view, "deploy");
          expect(deploy.state).toBe("awaiting_review");
          expect(deploy.preview).toMatchObject({ kind: "deploy", commitSha: mergeSha, blocked: null, lighthouse: { seo: 1, accessibility: 1 } });
          const deployPreview = deploy.preview.kind === "deploy" ? deploy.preview : null;
          expect(deployPreview!.changes).toEqual(expect.arrayContaining([`${site.url}/blog/${slugA}/`, articleUrlC]));
          expect(deployPreview!.distPath.startsWith(join(fx.dataDir, "deploy"))).toBe(true);
          // ビルドには読み取りトークンだけを渡す（書き込みトークン・GitHub・OpenAI・Anthropic・Mautic の秘密値を渡さない）
          const buildEnv = buildEnvRecord(fx);
          expect(buildEnv).toMatchObject({ strapiUrl: DEV.strapi, siteUrl: site.url, buildTarget: "production", commit: mergeSha, strapiTokenSha256: sha256(strapiReadToken()) });
          for (const secret of [writeToken.accessKey, GITHUB_TOKEN, OPENAI_KEY, DUMMY_ANTHROPIC_KEY, mauticClient().secret]) {
            expect(buildEnv.valueHashes).not.toContain(sha256(secret));
          }

          // 配信の OK → 手順（aws のコマンド）→ 人が配信 →「実行した」→ 公開サイトのビルドの印と記事の URL を確かめる
          view = await plane.approveCycleItem(deploy.itemId, allChecks(deploy), ACTOR, deploy.updatedAt);
          const deployCommands = itemOf(view, "deploy").steps.map((s) => s.command).filter((c): c is string => c !== null);
          expect(deployCommands.some((c) => c.includes(`aws s3 sync "${deployPreview!.distPath}/" s3://it-comegin-site`) && c.includes("--delete"))).toBe(true);
          expect(deployCommands.some((c) => c.includes("aws cloudfront create-invalidation --distribution-id EITCYCLE0001"))).toBe(true);
          site.deploy(deployPreview!.distPath);
          expect(site.buildCommit()).toBe(mergeSha);
          await plane.markCycleItemExecuted(deploy.itemId, ACTOR);
          await waitItemState(cycleId, deploy.itemId, "confirmed");

          // キャンペーン: 配信を確かめた直後に送信の判定が走り、条件がそろったので監視アプリが Mautic でメール、キャンペーンの順に公開する
          // （送信の開始）→ 確かめて confirmed（反映済み）
          const sentCampaign = await waitItemState(cycleId, campaignItem.itemId, "confirmed");
          expect(sentCampaign.reflectedAt).not.toBeNull();
          expect(sentCampaign.campaignSend).toMatchObject({ segmentName, sentAt: expect.any(String) });
          expect(sentCampaign.campaignSend!.segmentCount).toBeGreaterThan(0);
          expect(await mauticIsPublished("emails", created.email!)).toBe(true);
          expect(await mauticIsPublished("campaigns", created.campaign!)).toBe(true);
          expect(logs()).toContain(`配信の確認の後の campaign-send: 送った 1 件（${ids.campaign}）`);
          // 手動の campaign-send は、送った項目を 2 度送らない
          const again = await runJob("campaign-send");
          expect(again).toMatchObject({ outcome: "success", targetIds: [] });
          expect(again.summary).toBe("送れる項目は無い");
          // 開発の Mautic の cron の代わりに it- のコンタクトにだけキャンペーンを動かすと、MailHog に届く（送信先は example.com で配送されない）
          runMauticCampaignFor(created.campaign!, optinContact);
          const delivered = await vi.waitFor(
            async () => {
              const found = (await searchMail("to", optinEmail)).filter((message) => decodeMimeWords(subjectOf(message)) === "運営指導に備える記録の電子化");
              if (found.length === 0) throw new Error("MailHog にキャンペーンのメールがまだ届かない");
              return found;
            },
            { timeout: 30_000, interval: 500 },
          );
          expect(delivered).toHaveLength(1);

          // 確かめた配信に含まれた記事とコードを、反映済みにする（コードは PR のマージのコミットが配信のコミットに含まれるか）
          expect((await runJob("cycle-collect")).outcome).toBe("success");
          view = await plane.getCycle(cycleId);
          // 反映の時刻は、その配信を確かめた時刻（deploy の項目の updatedAt）
          const confirmedDeploy = itemOf(view, "deploy");
          expect(itemOf(view, "article", ids.content).reflectedAt).toBe(confirmedDeploy.updatedAt);
          expect(itemOf(view, "code", ids.code).reflectedAt).toBe(confirmedDeploy.updatedAt);
          // 反映を確かめた項目には、E-13 の applied_at を記録する手順が出る（記録は配信した人。ADR-16）
          expect(itemOf(view, "article", ids.content).steps.some((s) => s.text.includes(`docs/proposals/${ids.content}.md の applied_at`))).toBe(true);

          // ---- 周のまとめ: シグナル由来の改修案 3 件がすべて反映された ----
          view = await plane.getCycle(cycleId);
          expect(view.summary).toEqual({ proposals: 3, reflected: 3, awaiting: 0, rejected: 0, stuck: 0, keywordReflected: 0 });
          expect(view.stages.map((s) => [s.stage, s.status])).toEqual([
            ["collect", "done"],
            ["propose", "done"],
            ["draft", "done"],
            ["review", "done"],
            ["publish", "done"],
            ["evaluate", "done"],
            ["deploy", "done"],
          ]);
          expect(view.stages.find((s) => s.stage === "deploy")!.jobIds).toEqual(["published-article-check"]);

          // ---- 周の締め（期間が終わった後の cycle-close）: 反映 3 件なので知らせは出さない ----
          vi.useFakeTimers({ toFake: ["Date"] });
          vi.setSystemTime(new Date(Date.parse(view.cycle!.endsAt) + 5 * 60_000));
          const closed = await runJob("cycle-close");
          vi.useRealTimers();
          expect(closed).toMatchObject({ outcome: "success", builtin: "cycle-close" });
          expect(closed.summary).toContain(`${cycleId} を閉じた（反映 E-13 由来 3・キーワード由来 0`);
          const row = (await plane.listCycles()).find((candidate) => candidate.cycleId === cycleId)!;
          expect(row.closedAt).not.toBeNull();
          expect(row.close).toMatchObject({ reflectedFromProposals: 3, reflectedFromKeywords: 0 });
          expect(snsPublishes()).toEqual([]);

          // E-15・ログに秘密値が残らない
          for (const text of [e15Bytes(fx), logs()]) {
            for (const secret of [writeToken.accessKey, strapiReadToken(), OPENAI_KEY, GITHUB_TOKEN, mauticClient().secret]) expect(text).not.toContain(secret);
          }
        } finally {
          await local.runAll();
        }
      },
      600_000,
    );
  });

  describe("異常系", () => {
    /** 承認済み main の config_change（人が手で行う作業。cycle-collect が manual の項目にする。開発の Strapi を使わずに OK 待ちの項目を作れる） */
    async function manualItem(): Promise<{ cycleId: string; item: ViewItem }> {
      writeAt(
        fx.main,
        `docs/proposals/PRP-${YEAR}-0101.md`,
        cycleProposalText({
          id: `PRP-${YEAR}-0101`,
          kind: "config_change",
          identifier: "ga4:key_event=generate_lead",
          description: "GA4 のキーイベントに generate_lead を足す",
          evidence: EVIDENCE,
          state: "approved",
          diffRef: "PR #91",
          approvedBy: { prNumber: 91, decidedAt: new Date().toISOString() },
        }),
      );
      openPlane();
      const collected = await runJob("cycle-collect");
      const cycleId = collected.targetIds[0]!;
      return { cycleId, item: itemOf(await plane.getCycle(cycleId), "manual", `PRP-${YEAR}-0101`) };
    }

    /** 直前の周を、反映 0 件のまま開いておく（知らせは 0 件が 2 周続いたときだけ。閉じるのは、次に動く cycle-collect か cycle-close） */
    async function openPreviousCycle(): Promise<string> {
      const { startsAt } = currentCycle(ANCHOR);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(Date.parse(startsAt) - 60 * 60_000));
      const previous = await plane.startCycle(ACTOR);
      vi.useRealTimers();
      expect(previous.cycle).toMatchObject({ endsAt: startsAt, closedAt: null });
      return previous.cycle!.cycleId;
    }

    /** 承認済み main の E-13（作用のジョブが受け取る） */
    function approvedProposal(id: string, kind: CycleProposalOptions["kind"], identifier = "url_path=/", description = `${kind} の改修`): void {
      writeAt(
        fx.main,
        `docs/proposals/${id}.md`,
        cycleProposalText({ id, kind, identifier, description, evidence: EVIDENCE, state: "approved", diffRef: "PR #92", approvedBy: { prNumber: 92, decidedAt: new Date().toISOString() } }),
      );
    }

    /** 作用のジョブを、台本どおりの結果で 1 回動かす */
    async function runAction(jobId: string, resultText: string): Promise<RunRecord> {
      script([init(), result(resultText)]);
      return runJob(jobId);
    }

    /** 公開済みの記事の一覧から配信の項目を作る（開発の Strapi の公開済みの記事を読むだけ。書き込まない） */
    async function deployItem(): Promise<{ cycleId: string; item: ViewItem; check: RunRecord }> {
      openPlane();
      const check = await runJob("published-article-check", 240_000);
      expect(check.outcome).toBe("success");
      const view = await plane.getCycle();
      return { cycleId: view.cycle!.cycleId, item: itemOf(view, "deploy"), check };
    }

    it("入力: 周の ID・項目の ID・操作した人が不正なら ControlPlaneInputError で断り、何も作らない", async () => {
      openPlane();
      await expectInputError(plane.getCycle("2026-11-16"), /周の ID が不正/);
      await expectInputError(plane.approveCycleItem("not-a-ulid", [], ACTOR, "x"), /項目の ID が不正/);
      await expectInputError(plane.approveCycleItem("01K6PZ3T8Q4M2N7R9S5V1W3X6Y", [], ACTOR, "x"), /項目が見つからない/);
      await expectInputError(plane.markCycleItemExecuted("01K6PZ3T8Q4M2N7R9S5V1W3X6Y", "   "), /操作した人が空/);
      await expectInputError(plane.startCycle(""), /操作した人が空/);
      expect(await plane.listCycles()).toEqual([]);
      // 開いていない周は、画面に理由だけを出す
      const { cycleId } = currentCycle(ANCHOR);
      expect(await plane.getCycle(cycleId)).toMatchObject({ cycle: null, reason: `${cycleId} はまだ開かれていない`, items: [] });
    });

    it("入力: 確認項目の不足・重複・定義に無い id、画面で見た後に更新された項目では OK できず、OK 待ちのまま承認の記録も残らない", async () => {
      const { cycleId, item } = await manualItem();
      const checks = allChecks(item);
      expect(checks).toEqual(["change-done", "rollback-ready"]);
      await expectInputError(plane.approveCycleItem(item.itemId, checks.slice(1), ACTOR, item.updatedAt), /確認項目が足りない（残り 1 件）/);
      await expectInputError(plane.approveCycleItem(item.itemId, [...checks, checks[0]!], ACTOR, item.updatedAt), /確認項目の id が重複している/);
      await expectInputError(plane.approveCycleItem(item.itemId, [...checks, "legal-ok"], ACTOR, item.updatedAt), /定義に無い確認項目/);
      await expectInputError(plane.approveCycleItem(item.itemId, checks, ACTOR, "2000-01-01T00:00:00.000+09:00"), /項目が更新された/);
      await expectInputError(plane.approveCycleItem(item.itemId, checks, ACTOR, ""), /expectedUpdatedAt/);
      const after = itemOf(await plane.getCycle(cycleId), "manual");
      expect(after).toMatchObject({ state: "awaiting_review", approvals: [] });
    });

    it("入力: 改修案（proposal）の項目は、画面から OK・差し戻し・「実行した」ができない（GitHub の PR で進む）", async () => {
      const id = `PRP-${YEAR}-0102`;
      writeAt(fx.worktree, `docs/proposals/${id}.md`, cycleProposalText({ id, kind: "technical_seo", identifier: "url_path=/", description: "canonical を直す", evidence: EVIDENCE, diffRef: "PR #1" }));
      github.addPull({ number: 1, head: `13-feature-proposal-${id}`, base: "main", title: "t", body: "b", state: "open" });
      openPlane();
      const collected = await runJob("cycle-collect");
      const item = itemOf(await plane.getCycle(collected.targetIds[0]), "proposal", id);
      expect(item).toMatchObject({ state: "awaiting_review", checklist: [] });
      expect(item.preview).toMatchObject({ kind: "proposal", prNumber: 1, prState: "open" });
      await expectInputError(plane.approveCycleItem(item.itemId, [], ACTOR, item.updatedAt), /GitHub の PR で行う/);
      await expectInputError(plane.rejectCycleItem(item.itemId, "不要", ACTOR), /GitHub の PR で行う/);
      await expectInputError(plane.markCycleItemExecuted(item.itemId, ACTOR), /GitHub の PR の承認とマージで進む/);
    });

    it("入力: OK 待ちに「実行した」は押せない。差し戻しの理由は空・501 文字を拒み、メール・電話番号を伏せ字にして docs/cycles に書き出す", async () => {
      const { cycleId, item } = await manualItem();
      await expectInputError(plane.markCycleItemExecuted(item.itemId, ACTOR), /「実行した」を押せる状態ではない/);
      await expectInputError(plane.rejectCycleItem(item.itemId, "   ", ACTOR), /差し戻しの理由が空/);
      await expectInputError(plane.rejectCycleItem(item.itemId, "あ".repeat(501), ACTOR), /500 文字まで/);

      const view = await plane.rejectCycleItem(item.itemId, "担当 r2-it@example.com（090-1234-5678）と相談し、今回は見送る", ACTOR);
      const rejected = itemOf(view, "manual");
      expect(rejected.state).toBe("rejected");
      expect(rejected.stateReason).toBe("担当 [redacted:email]（[redacted:phone]）と相談し、今回は見送る");
      expect(rejected.approvals).toEqual([expect.objectContaining({ action: "reject", actor: ACTOR, reason: rejected.stateReason })]);
      // 差し戻した後は、OK も「実行した」もできない
      await expectInputError(plane.approveCycleItem(item.itemId, allChecks(item), ACTOR, rejected.updatedAt), /OK を押せる状態ではない/);

      expect((await runJob("cycle-collect")).outcome).toBe("success");
      const doc = readFileSync(join(fx.worktree, "docs/cycles", `${cycleId}.md`), "utf8");
      expect(doc).toContain("[redacted:email]");
      expect(doc).not.toContain("r2-it@example.com");
      expect(doc).not.toContain("090-1234-5678");
    });

    it("入力: アイキャッチ画像がまだ無い記事の項目は OK できない（表紙に結ぶまで待つ）", async () => {
      const id = `PRP-${YEAR}-0103`;
      const documentId = await createDraftArticle({ title: `${RUN_ID} 表紙の無い記事`, slug: `${RUN_ID}-nocover`, description: "表紙の無い記事", body: "本文" });
      try {
        approvedProposal(id, "content_rewrite", `documentId=${documentId}`);
        openPlane();
        expect(await runAction("cycle-apply-content", `SUMMARY: 下書きを作った\nCREATED: article=${documentId}\nTARGET_IDS: ${id}`)).toMatchObject({ outcome: "success", trigger: "proposal" });
        const collected = await runJob("cycle-collect");
        const item = itemOf(await plane.getCycle(collected.targetIds[0]), "article", id);
        expect(item).toMatchObject({ state: "awaiting_review", preview: { kind: "article", documentId, coverUrl: null } });
        await expectInputError(plane.approveCycleItem(item.itemId, allChecks(item), ACTOR, item.updatedAt), /アイキャッチ画像がまだ無い/);
      } finally {
        await deleteArticle(documentId);
      }
    });

    it("入力: campaign-planner がメールを公開状態で作る・セグメントを作る・記事を作る・記事を公開する・email-optin 以外に送るキャンペーンを作る呼び出しは、PreToolUse のフックが拒否する", async () => {
      const id = `PRP-${YEAR}-0104`;
      const local = new Cleanup();
      try {
        const { slug } = await publishIntroducedArticle(local, "guard", `${RUN_ID} 守りの記事`);
        approvedProposal(id, "email_campaign", `segment:email-optin#${slug}`, introducing(slug));
        openPlane();
        const recorder = stepRecorder();
        script([
          init(),
          recorder.step(async (options) => {
            await recorder.guard(options, "mcp__mautic-prod__mautic_create_record", {
              resource: "emails",
              data: { ...templateEmailData({ name: "it", subject: "s", html: "<p>b</p>" }), isPublished: true },
            });
            await recorder.guard(options, "mcp__mautic-prod__mautic_create_record", { resource: "segments", data: { name: "it", isPublished: false } });
            await recorder.guard(options, "mcp__mautic-prod__mautic_create_record", { resource: "emails", data: { ...templateEmailData({ name: "it", subject: "s", html: "<p>b</p>" }), emailType: "list", lists: [1] } });
            await recorder.guard(options, "mcp__strapi-prod__create_article", { data: { title: "t" } });
            await recorder.guard(options, "mcp__strapi-prod__publish_article", { documentId: "abc" });
            // 送信先が email-optin（CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID）でないキャンペーン
            await recorder.guard(options, "mcp__mautic-prod__mautic_create_record", {
              resource: "campaigns",
              data: campaignData({ name: "it", segmentId: emailOptinSegmentId() + 100_000, emailId: 1 }),
            });
          }),
          result(`SUMMARY: 守りに止められたため止めた\nTARGET_IDS: ${id}`),
        ]);
        const run = await runJob("cycle-campaign");
        recorder.assertClean();
        expect(run).toMatchObject({ trigger: "proposal", agentName: "campaign-planner" });
        const decisions = recorder.guards.map(({ output }) => (output as { hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } }).hookSpecificOutput);
        expect(decisions.map((d) => d?.permissionDecision)).toEqual(["deny", "deny", "deny", "deny", "deny", "deny"]);
        expect(decisions[0]!.permissionDecisionReason).toMatch(/isPublished false/);
        expect(decisions[1]!.permissionDecisionReason).toMatch(/only emails and campaigns/);
        expect(decisions[2]!.permissionDecisionReason).toMatch(/emailType template/);
        expect(decisions[3]!.permissionDecisionReason).toMatch(/does not create or update Strapi articles/);
        expect(decisions[4]!.permissionDecisionReason).toMatch(/publishing or deleting/);
        expect(decisions[5]!.permissionDecisionReason).toMatch(/キャンペーンの送信先は email-optin のセグメントだけ/);
      } finally {
        await local.runAll();
      }
    });

    it("入力: 紹介する記事の行が無い・紹介する記事が公開されていない email_campaign は、エージェントを起動せずに理由を出して見送り、項目も作らない", async () => {
      const [noLine, notPublished] = [`PRP-${YEAR}-0112`, `PRP-${YEAR}-0113`];
      approvedProposal(noLine, "email_campaign", "segment:email-optin#it-slug");
      approvedProposal(notPublished, "email_campaign", "segment:email-optin#it-slug", introducing(`${RUN_ID}-missing`));
      openPlane();
      const { runId, accepted } = await plane.runNow({ target: { kind: "job", jobId: "cycle-campaign" } });
      expect(accepted).toBe(false);
      const skipped = await waitFinished(plane, runId);
      expect(skipped.outcome).toBe("skipped");
      expect(skipped.skipReason).toContain(`${noLine}: change.description の 2 行目に紹介する記事の行`);
      expect(skipped.skipReason).toContain(`${notPublished}: 紹介する記事（/blog/${RUN_ID}-missing/）が公開されていない`);
      expect(sdk.query).not.toHaveBeenCalled();
      expect((await plane.startCycle(ACTOR)).items).toEqual([]);
    });

    it("入力: 承認済みで未着手の E-13 が無ければ、作用のジョブはエージェントを起動せずに見送る", async () => {
      openPlane();
      const { runId, accepted } = await plane.runNow({ target: { kind: "job", jobId: "cycle-apply-content" } });
      expect(accepted).toBe(false);
      expect(await waitFinished(plane, runId)).toMatchObject({ outcome: "skipped", skipReason: "承認済みで未着手の E-13 が無い" });
      expect(sdk.query).not.toHaveBeenCalled();
    });

    it("サーバ: 作用のジョブのエージェントが異常終了すると、準備中の項目は確かめられなかった（failed_check）になり、差し戻すと同じ E-13 は選び直されない", async () => {
      const id = `PRP-${YEAR}-0105`;
      approvedProposal(id, "content_rewrite");
      openPlane();
      script([init()], { throwAfter: new Error("it: claude の子プロセスが異常終了した") });
      const failed = await runJob("cycle-apply-content");
      expect(failed).toMatchObject({ outcome: "failure", trigger: "proposal" });

      const collected = await runJob("cycle-collect");
      const item = itemOf(await plane.getCycle(collected.targetIds[0]), "article", id);
      expect(item.state).toBe("failed_check");
      expect(item.stateReason).toMatch(/作用のジョブが「失敗」で終わった/);
      await expectInputError(plane.markCycleItemExecuted(item.itemId, ACTOR), /中身がまだ無い項目/);
      expect(itemOf(await plane.rejectCycleItem(item.itemId, "作り直さない", ACTOR), "article", id).state).toBe("rejected");

      const { runId, accepted } = await plane.runNow({ target: { kind: "job", jobId: "cycle-apply-content" } });
      expect(accepted).toBe(false);
      expect(await waitFinished(plane, runId)).toMatchObject({ outcome: "skipped", skipReason: "承認済みで未着手の E-13 が無い" });
      expect(sdk.query).toHaveBeenCalledTimes(1);
    });

    it("サーバ: Strapi に届かないと、cycle-collect は partial（unreachable）で記事の項目は準備中のまま。ほかの項目は集める", async () => {
      const id = `PRP-${YEAR}-0106`;
      approvedProposal(id, "content_rewrite");
      writeAt(
        fx.main,
        `docs/proposals/PRP-${YEAR}-0107.md`,
        cycleProposalText({ id: `PRP-${YEAR}-0107`, kind: "config_change", identifier: "x", description: "設定を変える", evidence: EVIDENCE, state: "approved", approvedBy: { prNumber: 93, decidedAt: new Date().toISOString() } }),
      );
      openPlane({ CONTROL_STRAPI_URL: CLOSED_PORT_URL });
      expect((await runAction("cycle-apply-content", `SUMMARY: 下書きを作った\nCREATED: article=itNoSuchDocument01\nTARGET_IDS: ${id}`)).outcome).toBe("success");

      const collected = await runJob("cycle-collect", 120_000);
      expect(collected).toMatchObject({ outcome: "partial", failureClass: "unreachable" });
      const view = await plane.getCycle(collected.targetIds[0]);
      expect(itemOf(view, "article", id)).toMatchObject({ state: "preparing", preview: { kind: "pending" } });
      expect(itemOf(view, "manual", `PRP-${YEAR}-0107`).state).toBe("awaiting_review");
    });

    it("サーバ: Mautic に届かないと、キャンペーンの項目は準備中のまま（cycle-collect は partial）", async () => {
      const id = `PRP-${YEAR}-0108`;
      const local = new Cleanup();
      try {
        const { slug } = await publishIntroducedArticle(local, "nomautic", `${RUN_ID} キャンペーンの記事`);
        approvedProposal(id, "email_campaign", `segment:email-optin#${slug}`, introducing(slug));
        openPlane({ CONTROL_MAUTIC_URL: CLOSED_PORT_URL });
        const run = await runAction("cycle-campaign", `SUMMARY: 未公開で作った\nCREATED: email=999999\nCREATED: campaign=999999\nTARGET_IDS: ${id}`);
        expect(run.outcome).toBe("success");
        const collected = await runJob("cycle-collect", 120_000);
        expect(collected).toMatchObject({ outcome: "partial", failureClass: "unreachable" });
        expect(itemOf(await plane.getCycle(collected.targetIds[0]), "campaign", id)).toMatchObject({ state: "preparing", preview: { kind: "pending" } });
      } finally {
        await local.runAll();
      }
    });

    it("サーバ: OK の後に Mautic でメールの件名が変わると、campaign-send は送らずに確かめられなかった（failed_check）にし、次の cycle-collect が中身を作り直して OK 待ちに戻す", async () => {
      const id = `PRP-${YEAR}-0111`;
      const local = new Cleanup();
      try {
        const { slug } = await publishIntroducedArticle(local, "fingerprint", `${RUN_ID} 指紋の記事`);
        const { email: emailId, campaign: campaignId } = await createCampaignRecords(local, { proposalId: id, slug, label: "fp", subject: "OK のときの件名" });

        approvedProposal(id, "email_campaign", `segment:email-optin#${slug}`, introducing(slug));
        openPlane();
        const run = await runAction("cycle-campaign", `SUMMARY: 未公開で作った\nCREATED: email=${emailId}\nCREATED: campaign=${campaignId}\nTARGET_IDS: ${id}`);
        expect(run.outcome).toBe("success");
        const collected = await runJob("cycle-collect");
        const cycleId = collected.targetIds[0]!;
        const item = itemOf(await plane.getCycle(cycleId), "campaign", id);
        expect(item).toMatchObject({ state: "awaiting_review", preview: { kind: "campaign", emailId, campaignId, emailSubject: "OK のときの件名" } });
        const approvedFingerprint = item.preview.kind === "campaign" ? item.preview.fingerprint : null;
        expect(approvedFingerprint).toEqual(expect.any(String));
        await plane.approveCycleItem(item.itemId, allChecks(item), ACTOR, item.updatedAt);

        // OK の後に、人が Mautic でメールの件名を直した（OK した内容と違うものが送られうる）
        await patchMauticEmail(emailId, { subject: "OK の後に変えた件名" });
        const send = await runJob("campaign-send");
        expect(send).toMatchObject({ outcome: "partial", targetIds: [] });
        expect(send.summary).toContain("失敗 1 件");
        const failed = itemOf(await plane.getCycle(cycleId), "campaign", id);
        expect(failed.state).toBe("failed_check");
        expect(failed.stateReason).toBe("OK の後にメール・キャンペーン・セグメントのどれかが変わった");
        expect(await mauticIsPublished("emails", emailId)).toBe(false);
        expect(await mauticIsPublished("campaigns", campaignId)).toBe(false);

        // 次の cycle-collect が、今の Mautic の中身と指紋で作り直して OK 待ちに戻す（人はもう一度中身を見て OK を押す）
        expect((await runJob("cycle-collect")).outcome).toBe("success");
        const rebuilt = itemOf(await plane.getCycle(cycleId), "campaign", id);
        expect(rebuilt).toMatchObject({ state: "awaiting_review", stateReason: "作り直した（OK をやり直す）", preview: { kind: "campaign", emailSubject: "OK の後に変えた件名" } });
        const rebuiltFingerprint = rebuilt.preview.kind === "campaign" ? rebuilt.preview.fingerprint : null;
        expect(rebuiltFingerprint).toEqual(expect.any(String));
        expect(rebuiltFingerprint).not.toBe(approvedFingerprint);
      } finally {
        await local.runAll();
      }
    });

    it("サーバ: GitHub が 5xx を返すあいだは改修案の項目を作らず（partial）、戻れば次の cycle-collect で作る", async () => {
      const id = `PRP-${YEAR}-0109`;
      writeAt(fx.worktree, `docs/proposals/${id}.md`, cycleProposalText({ id, kind: "technical_seo", identifier: "url_path=/", description: "canonical を直す", evidence: EVIDENCE, diffRef: "PR #1" }));
      github.addPull({ number: 1, head: `13-feature-proposal-${id}`, base: "main", title: "t", body: "b", state: "open" });
      github.fail((request) => request.method === "GET" && request.path === "/pulls/1", { status: 502 });
      openPlane();
      const failed = await runJob("cycle-collect", 120_000);
      expect(failed.outcome).toBe("partial");
      expect(failed.failureClass).not.toBeNull();
      expect((await plane.getCycle(failed.targetIds[0])).items.filter((item) => item.kind === "proposal")).toEqual([]);

      github.clearFaults();
      expect((await runJob("cycle-collect")).outcome).toBe("success");
      expect(itemOf(await plane.getCycle(failed.targetIds[0]), "proposal", id).preview).toMatchObject({ prNumber: 1, prState: "open" });
    });

    it("サーバ: 公開サイトが配信の前・前のビルドのまま・障害のあいだは配信を確かめられず（failed_check）、配信し直して押し直すと確かめられる", async () => {
      const { cycleId, item } = await deployItem();
      const preview = item.preview.kind === "deploy" ? item.preview : null;
      await plane.approveCycleItem(item.itemId, allChecks(item), ACTOR, item.updatedAt);

      // 配信の前（何も置いていない）
      await plane.markCycleItemExecuted(item.itemId, ACTOR);
      expect((await waitItemState(cycleId, item.itemId, "failed_check")).stateReason).toMatch(/_build\.json を読めなかった/);

      // 前のビルドのまま（ビルドの印のコミットが違う）
      const stale = join(fx.root, "stale-dist");
      writeAt(stale, "_build.json", JSON.stringify({ commit: "0".repeat(40) }));
      site.deploy(stale);
      await plane.markCycleItemExecuted(item.itemId, ACTOR);
      expect((await waitItemState(cycleId, item.itemId, "failed_check")).stateReason).toMatch(/0000000）が項目のコミット/);

      // 公開サイトの障害（503）
      site.deploy(preview!.distPath);
      site.fail(503);
      await plane.markCycleItemExecuted(item.itemId, ACTOR);
      expect((await waitItemState(cycleId, item.itemId, "failed_check")).stateReason).toMatch(/_build\.json を読めなかった/);
      // failed_check の配信の項目には、差し戻さずに押し直す案内が出る
      expect(itemOf(await plane.getCycle(cycleId), "deploy").steps[0]!.text).toMatch(/差し戻さずに（failed_check のまま）/);

      // 戻った後に押し直すと確かめられる
      site.fail(null);
      await plane.markCycleItemExecuted(item.itemId, ACTOR);
      await waitItemState(cycleId, item.itemId, "confirmed");
      expect(itemOf(await plane.getCycle(cycleId), "deploy").approvals.map((a) => a.action)).toEqual(["approve", "execute", "execute", "execute", "execute"]);
    });

    it("サーバ: Lighthouse の SEO が 1.0 未満なら、配信の項目は配信できない（OK を拒み、配信のコマンドを出さない）", async () => {
      setScores(fx, { performance: 0.9, accessibility: 1, "best-practices": 1, seo: 0.92 });
      const { item, check } = await deployItem();
      expect(check.summary).toContain("SEO 0.92。配信を止める");
      expect(item).toMatchObject({ state: "awaiting_review", steps: [] });
      expect(item.preview).toMatchObject({ kind: "deploy", blocked: "SEO が 0.92（1.0 未満）のため、配信の手順を出さない", lighthouse: { seo: 0.92 } });
      await expectInputError(plane.approveCycleItem(item.itemId, allChecks(item), ACTOR, item.updatedAt), /配信できない項目は承認できない/);
      // OK できないので、配信のコマンド（aws s3 sync）は画面に出ない
      expect(itemOf(await plane.getCycle(), "deploy")).toMatchObject({ state: "awaiting_review", approvals: [], steps: [] });
    });

    it("サーバ: OpenAI が 429 を返すと、article-cover は rate_limited で失敗し、Strapi に画像を上げない（再試行もしない）", async () => {
      const title = `${RUN_ID} 生成に失敗する記事`;
      const documentId = await createDraftArticle({ title, slug: `${RUN_ID}-ratelimit`, description: "生成に失敗する記事", body: "本文" });
      try {
        openai.generate.mockImplementation(async () => {
          throw new openaiErrors.APIError(429, "Rate limit reached");
        });
        openPlane();
        const runs = await runCoverUntilReached([title]);
        // どの実行も、生成が 1 枚も成功しないので failure（rate_limited）
        for (const run of runs) expect(run).toMatchObject({ outcome: "failure", failureClass: "rate_limited" });
        expect(runs.at(-1)!.summary).toMatch(/結んだ 0・結び待ち 0/);
        expect(openai.clients.every((client) => client.maxRetries === 0)).toBe(true);
        expect(await articleCover(documentId, "draft")).toBeNull();
        expect(e15Bytes(fx)).not.toContain("Rate limit reached");
      } finally {
        await deleteArticle(documentId);
      }
    });

    it("サーバ: 反映 0 件の周が 2 つ続くと、cycle-close が止まった場所を SNS で知らせて閉じる（1 つ目は知らせない。期間の途中では閉じない）", async () => {
      const id = `PRP-${YEAR}-0110`;
      writeAt(fx.worktree, `docs/proposals/${id}.md`, cycleProposalText({ id, kind: "technical_seo", identifier: "url_path=/", description: "canonical を直す", evidence: EVIDENCE }));
      openPlane();
      const previousId = await openPreviousCycle();
      const collected = await runJob("cycle-collect");
      const cycleId = collected.targetIds[0]!;
      expect(itemOf(await plane.getCycle(cycleId), "proposal", id).state).toBe("awaiting_review");
      // 1 つ目の 0 件の周は、cycle-collect が知らせずに閉じる
      expect((await plane.listCycles()).find((row) => row.cycleId === previousId)!.closedAt).not.toBeNull();
      expect(snsPublishes()).toEqual([]);

      // 期間の途中: 手で起動しても閉じない（閉じると取り消せない）
      expect(await runJob("cycle-close")).toMatchObject({ outcome: "skipped" });
      expect((await plane.listCycles())[0]).toMatchObject({ cycleId, closedAt: null });

      const view = await plane.getCycle(cycleId);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(Date.parse(view.cycle!.endsAt) + 5 * 60_000));
      const closed = await runJob("cycle-close");
      vi.useRealTimers();
      expect(closed.outcome).toBe("success");
      expect(closed.summary).toContain("反映 0 件の知らせを送った");
      expect(snsPublishes()).toEqual([
        expect.objectContaining({
          TopicArn: ALERT_TOPIC,
          Subject: ZERO_REFLECTION_SUBJECT,
          Message: expect.stringMatching(new RegExp(`PR が承認されていない: 1[\\s\\S]*画面: ${LINK_BASE}/cycle/${cycleId}`)),
        }),
      ]);
      const row = (await plane.listCycles()).find((candidate) => candidate.cycleId === cycleId)!;
      expect(row.closedAt).not.toBeNull();
      expect(row.close).toEqual({
        reflectedFromProposals: 0,
        reflectedFromKeywords: 0,
        stuck: { no_proposal: 0, pr_not_approved: 1, awaiting_review: 0, not_executed: 0, not_deployed: 0 },
      });
    });

    it("サーバ: 反映 0 件の知らせを SNS に送れなくても周は閉じ、送れなかったことを要約に残す", async () => {
      aws.snsSend.mockImplementation(async () => {
        throw awsError("AuthorizationErrorException", 403);
      });
      openPlane();
      await openPreviousCycle();
      const view = await plane.startCycle(ACTOR);
      const cycleId = view.cycle!.cycleId;
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(Date.parse(view.cycle!.endsAt) + 5 * 60_000));
      const closed = await runJob("cycle-close");
      vi.useRealTimers();
      expect(closed.outcome).toBe("success");
      expect(closed.summary).toMatch(/反映 0 件の知らせを送れなかった/);
      expect(aws.snsSend).toHaveBeenCalledTimes(1);
      const row = (await plane.listCycles()).find((candidate) => candidate.cycleId === cycleId)!;
      expect(row.closedAt).not.toBeNull();
      expect(row.close?.stuck.no_proposal).toBe(1);
    });
  });

  describe("配布物（distributable）と、公開済みの記事を紹介するキャンペーン", () => {
    /** テーマの slug。新規の紹介記事の slug はこれと同じだけが許される（フック）。開発の Strapi でぶつからないよう、実行ごとに変える */
    const THEME = `${RUN_ID}-dist`;
    const SUPPORT = { slug: `${RUN_ID}-support`, query: `${RUN_ID} 年次の点検 記録 項目`, question: "年次の点検では何を記録するか" };
    const EXPLAINER = { query: `${RUN_ID} 年次の点検 チェックリスト`, question: "年次の点検では何を確かめるか" };
    const V1 = `PRP-${YEAR}-0201`;
    const V2 = `PRP-${YEAR}-0202`;

    interface DistributableRun {
      run: RunRecord;
      /** エージェントに渡ったプロンプト（PRP: と REVISION: の行を含む） */
      prompt: string;
      /** エージェントの書き込みの前に呼んだ PreToolUse のフックの結果 */
      guards: HookJSONOutput[];
      documentId: string;
    }

    /** distributable の E-13 を承認する。description の先頭の 3 行を監視アプリが読む */
    function approveDistributable(id: string, version: number, edition: "新規" | "改訂", plugin: "あり" | "なし", support?: typeof SUPPORT): void {
      approveInMain(
        {
          id,
          kind: "distributable",
          entity: "E-04",
          identifier: `distributable:${THEME}@v${version}`,
          description: `読者: welfare_partner\n版: ${edition}\nPlugin の変更: ${plugin}\n\n年次の点検の Plugin と紹介記事`,
          explainer: version === 1 ? EXPLAINER : undefined,
          support,
          evidence: EVIDENCE,
        },
        200 + version,
      );
    }

    /** Keyword と、起案したままの企画（plan_state: drafted）を作る。戻り値は企画の documentId */
    async function draftPlan(local: Cleanup, query: string): Promise<string> {
      const keywordId = await createKeyword(query);
      local.add(`Keyword ${keywordId}`, () => deleteKeyword(keywordId));
      const planId = await createContentPlan({ title: `${query} の企画`, outline: "## 確かめること\n\n- 点検の項目", keywordId });
      local.add(`企画 ${planId}`, () => deleteContentPlan(planId));
      return planId;
    }

    const decidePlan = (planId: string, query: string, planState: "approved" | "sent_back", articleId?: string) =>
      updateContentPlan(planId, { title: `${query} の企画`, planState, articleId });

    /**
     * cycle-distributable を 1 回動かす。エージェント（モック）の代わりに、article が開発の Strapi の下書きを作り（直し）、
     * draft の原稿を作業場に書く。どちらの前にも、SDK と同じ形で PreToolUse のフックを呼ぶ
     */
    async function runDistributable(
      id: string,
      article: (guard: (tool: string, input: Record<string, unknown>) => Promise<unknown>) => Promise<string>,
      draft: Omit<Parameters<typeof distributableDraft>[0], "proposalId" | "documentId">,
    ): Promise<DistributableRun> {
      const recorder = stepRecorder();
      let documentId = "";
      script([
        init(),
        recorder.step(async (options) => {
          documentId = await article((tool, input) => recorder.guard(options, tool, input));
          for (const [path, body] of Object.entries(distributableDraft({ proposalId: id, documentId, ...draft }))) {
            await recorder.guard(options, "Write", { file_path: join(fx.worktree, path) });
            const file = join(fx.worktree, path);
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(file, body);
          }
        }),
        later(() => result(`SUMMARY: ${id} の配布物の原稿と紹介記事の下書きを作った\nCREATED: article=${documentId}\nTARGET_IDS: ${id}`)),
      ]);
      const run = await runJob("cycle-distributable");
      recorder.assertClean();
      return { run, prompt: lastQuery().prompt, guards: recorder.guards.map(({ output }) => output), documentId };
    }

    /** 版 1 の紹介記事の下書きと、Plugin・表紙の原稿を作る（解説記事の企画は承認済みにしておく） */
    async function draftV1(local: Cleanup, support?: typeof SUPPORT): Promise<DistributableRun & { slug: string }> {
      const slug = THEME;
      approveDistributable(V1, 1, "新規", "あり", support);
      const planId = await draftPlan(local, EXPLAINER.query);
      await decidePlan(planId, EXPLAINER.query, "approved");
      const drafted = await runDistributable(
        V1,
        async (guard) => {
          const input = { title: `${RUN_ID} 年次の点検の Plugin`, slug, description: "年次の点検を進める Plugin の紹介" };
          await guard("mcp__strapi-prod__create_article", { data: input });
          const documentId = await createDraftArticle({ ...input, body: "## 使い方\n\n版 1 の本文" });
          local.add(`記事 ${documentId}`, () => deleteArticle(documentId));
          // 記事を企画に結ぶ
          await guard("mcp__strapi-prod__update_content-plan", { documentId: planId, data: { title_draft: "題", plan_state: "approved", article: documentId } });
          await decidePlan(planId, EXPLAINER.query, "approved", documentId);
          return documentId;
        },
        { zip: true, cover: true },
      );
      return { ...drafted, slug };
    }

    /** 版 2（Plugin の変更: なし）: 公開済みの記事の下書きの題・説明文・本文を書き直し、draft の原稿だけを作る */
    async function draftV2(documentId: string, draft: Parameters<typeof runDistributable>[2]): Promise<DistributableRun> {
      approveDistributable(V2, 2, "改訂", "なし");
      return runDistributable(
        V2,
        async (guard) => {
          const input = { title: `${RUN_ID} 年次の点検の Plugin（2 版）`, description: "改定に合わせて直した紹介" };
          const body = "## 使い方\n\n版 2 の本文";
          await guard("mcp__strapi-prod__update_article", { documentId, data: { ...input, blocks: [{ __component: "shared.rich-text", body }] } });
          await updateDraftArticle(documentId, { ...input, body });
          return documentId;
        },
        draft,
      );
    }

    /** campaign-asset-upload を動かす。上げたファイル（zip・表紙）は、成否を確かめる前に後片付けに足す */
    async function uploadAssets(local: Cleanup): Promise<RunRecord> {
      const run = await runJob("campaign-asset-upload");
      for (const target of run.targetIds) {
        const fileId = Number(/^asset(?:-media)?:.*:(\d+)$/.exec(target)?.[1]);
        if (Number.isInteger(fileId)) local.add(`メディア ${fileId}`, () => deleteUploadFile(fileId));
      }
      return run;
    }

    /** cycle-collect の後の、今の周の項目 */
    async function collectItem(kind: ViewItem["kind"], id: string): Promise<ViewItem> {
      expect(await runJob("cycle-collect")).toMatchObject({ outcome: "success" });
      return itemOf(await plane.getCycle(), kind, id);
    }

    const approve = (item: ViewItem): Promise<CycleView> => plane.approveCycleItem(item.itemId, allChecks(item), ACTOR, item.updatedAt);

    /** 人が Strapi で公開して「実行した」を押し、公開版の確かめが終わって配信を待つまで。公開した後の時刻（ミリ秒）を返す */
    async function publishAndWaitForDeploy(item: ViewItem, documentId: string): Promise<number> {
      await publishArticle(documentId);
      const publishedAt = Date.now();
      await plane.markCycleItemExecuted(item.itemId, ACTOR);
      await vi.waitFor(
        async () => {
          const current = (await plane.getCycle(item.cycleId)).items.find((candidate) => candidate.itemId === item.itemId);
          expect(current).toMatchObject({ state: "executed", stateReason: "公開は確かめた。この版を含む配信（deploy の項目）を待っている" });
        },
        { timeout: 60_000, interval: 250 },
      );
      return publishedAt;
    }

    /** ビルドと計測 → 配信の OK → 人の配信 →「実行した」→ 配信の確かめ */
    async function deploySite(): Promise<void> {
      expect(await runJob("published-article-check", 240_000)).toMatchObject({ outcome: "success" });
      const view = await plane.getCycle();
      const deploy = view.items.find((item) => item.kind === "deploy" && item.state === "awaiting_review");
      if (deploy?.preview.kind !== "deploy") throw new Error("OK 待ちの配信の項目が無い");
      await approve(deploy);
      site.deploy(deploy.preview.distPath);
      await plane.markCycleItemExecuted(deploy.itemId, ACTOR);
      await waitItemState(deploy.cycleId, deploy.itemId, "confirmed");
    }

    /** 起票のエージェント（proposal-writer）のプロンプトに渡る DIST: の行 */
    async function distLines(): Promise<string[]> {
      script([init(), result("SUMMARY: 起票するものは無い")]);
      await runJob("daily-propose");
      return lastQuery().prompt.split("\n").filter((line) => line.startsWith("DIST: "));
    }

    const distLine = (version: number, id: string, slug: string, pluginChanged: "yes" | "no") =>
      expect.stringMatching(
        new RegExp(`^DIST: theme=${THEME} version=${version} proposal_id=${id} reader=welfare_partner article_path=/blog/${slug}/ plugin_changed=${pluginChanged} confirmed_at=\\S+$`),
      );

    /** 版 1 を確かめ済みにする。zipUrl は公開サイトの zip の URL */
    async function releaseV1(local: Cleanup): Promise<{ documentId: string; slug: string; zipUrl: string; publishedAt: number }> {
      const { documentId, slug } = await draftV1(local);
      await uploadAssets(local);
      const item = await collectItem("distributable", V1);
      await approve(item);
      const publishedAt = await publishAndWaitForDeploy(item, documentId);
      await deploySite();
      await waitItemState(item.cycleId, item.itemId, "confirmed");
      const zipUrl = item.preview.kind === "distributable" ? item.preview.assets[0]?.url : null;
      if (!zipUrl) throw new Error("版 1 の zip の URL が無い");
      return { documentId, slug, zipUrl, publishedAt };
    }

    /**
     * 版 1 の公開から、公開と配信の時刻の比べ方の許容幅（BASE_TIME_TOLERANCE_MS）より長く空ける。
     * 続けて版 2 の下書きを書くと、版 1 の配信が版 2 も含むと数えられる（本番の改訂では、日単位で空く）
     */
    async function waitPastTolerance(publishedAt: number): Promise<void> {
      await vi.waitFor(() => expect(Date.now() - publishedAt).toBeGreaterThan(BASE_TIME_TOLERANCE_MS + 1_000), {
        timeout: BASE_TIME_TOLERANCE_MS + 10_000,
        interval: 200,
      });
    }

    it(
      "正常系: distributable の v1 が、下書き → アップロード → OK → 公開 → 配信 → 確かめ済みになり、DIST: の行に出る",
      async () => {
        const local = new Cleanup();
        try {
          openPlane();
          // 下書き: 紹介記事の下書きと、作業場の campaign-assets/<PRP>/ の原稿
          const { run, prompt, guards, documentId, slug } = await draftV1(local);
          expect(run).toMatchObject({ outcome: "success", trigger: "proposal", agentName: "distributable-builder" });
          expect(prompt).toContain(`PRP: ${V1}`);
          expect(prompt).toMatch(/\nPLAN: document_id=[a-z0-9]+\n/);
          expect(prompt).not.toContain("REVISION:");
          for (const output of guards) expect(output).toEqual({});

          // アップロードの前は、表紙も配布ファイルも記事に結ばれていないので OK できない（配布ファイルだけが無いときは下の異常系）
          const before = await collectItem("distributable", V1);
          expect(before).toMatchObject({ state: "awaiting_review", preview: { assets: [{ url: null }, { url: null }] } });
          await expectInputError(approve(before), /^アイキャッチ画像がまだ無い/);

          // アップロード: 検証を通った zip と表紙を Strapi に上げ、下書きに結ぶ
          const upload = await uploadAssets(local);
          expect(upload).toMatchObject({ outcome: "success", builtin: "campaign-asset-upload" });
          expect(upload.summary).toContain("完了 1・失敗 0");
          expect(await articleZips(documentId, "draft")).toHaveLength(1);
          expect(await articleCover(documentId, "draft")).not.toBeNull();

          // OK: 画面に版・読者・Plugin の要約・配布ファイルが出る
          const item = await collectItem("distributable", V1);
          expect(item).toMatchObject({ state: "awaiting_review", stage: "draft", proposalId: V1 });
          expect(item.preview).toMatchObject({
            kind: "distributable",
            documentId,
            slug,
            theme: THEME,
            version: 1,
            reader: "welfare_partner",
            pluginChanged: true,
            lostKinds: [],
            foreignFiles: [],
            assets: [{ name: `${PLUGIN_NAME}.zip`, url: expect.stringMatching(new RegExp(`^${site.url}/files/[0-9a-f]{16}/${PLUGIN_NAME}\\.zip$`)) }],
            plugin: { name: PLUGIN_NAME, version: "1.0.0", skills: ["annual-check"], mcpTools: [], bundle: "none" },
          });
          await approve(item);

          // 公開: 公開版を確かめても、配信を確かめるまでは確かめ済みにならず、起票にも渡らない
          await publishAndWaitForDeploy(item, documentId);
          expect(await distLines()).toEqual([]);

          // 配信: 記事と zip が公開サイトに出たことを確かめて、確かめ済みになる
          await deploySite();
          await waitItemState(item.cycleId, item.itemId, "confirmed");
          const zipUrl = item.preview.kind === "distributable" ? item.preview.assets[0]!.url! : "";
          const zip = await fetch(zipUrl);
          expect(zip.status).toBe(200);
          expect(Buffer.from(await zip.arrayBuffer()).subarray(0, 2).toString("latin1")).toBe("PK");
          expect(await distLines()).toEqual([distLine(1, V1, slug, "yes")]);
          expect((await collectItem("distributable", V1)).reflectedAt).not.toBeNull();
        } finally {
          await local.runAll();
        }
      },
      300_000,
    );

    it(
      "正常系: 承認したテーマの企画を起案し、人が Strapi で承認するまで Plugin も記事も作らない",
      async () => {
        const local = new Cleanup();
        try {
          openPlane();
          approveDistributable(V1, 1, "新規", "あり", SUPPORT);
          // 企画の前の夜は、配布物を作らない
          expect((await runJob("cycle-distributable")).skipReason).toContain(`（${EXPLAINER.query}）がまだ無い`);

          const recorder = stepRecorder();
          const plans = { explainer: "", support: "" };
          const keyword = (phrase: string) => ({ data: { phrase, adoption_status: "adopted", intent_code: "latent", audience: "welfare_partner" } });
          script([
            init(),
            recorder.step(async (options) => {
              await recorder.guard(options, "mcp__strapi-prod__create_keyword", keyword(EXPLAINER.query));
              await recorder.guard(options, "mcp__strapi-prod__create_keyword", keyword("E-13 に無い語"));
              await recorder.guard(options, "mcp__strapi-prod__create_content-plan", { data: { title_draft: "題", outline: "構成", plan_state: "drafted", assignee_role: "R2", keyword: "k1" } });
              plans.explainer = await draftPlan(local, EXPLAINER.query);
              plans.support = await draftPlan(local, SUPPORT.query);
            }),
            later(() => result(`SUMMARY: 企画を 2 件起案した\nTARGET_IDS: ${plans.explainer},${plans.support}`)),
          ]);
          const run = await runJob("cycle-content-plan");
          recorder.assertClean();
          expect(run).toMatchObject({ outcome: "success", trigger: "proposal", agentName: "content-planner" });
          expect(lastQuery().prompt).toContain(`PRP: ${V1}\nTHEME_PLANS: [{"role":"explainer","slug":"${THEME}",`);
          expect(recorder.guards.map(({ output }) => Object.keys(output))).toEqual([[], ["hookSpecificOutput"], []]);

          // 承認待ちの間は、配布物も支える記事も作らず、企画も作り直さない
          expect(await collectItem("plan", V1)).toMatchObject({
            state: "awaiting_review",
            preview: { kind: "plan", plans: [{ role: "explainer", documentId: plans.explainer, state: "waiting", monthlyVolume: 90 }, { role: "support", documentId: plans.support }] },
          });
          expect((await runJob("cycle-distributable")).skipReason).toContain("が承認待ち");
          expect((await runJob("cycle-content-plan")).outcome).toBe("skipped");

          // 解説記事だけを承認し、支える記事を差し戻す: テーマは進み、支える記事は書かない
          await decidePlan(plans.explainer, EXPLAINER.query, "approved");
          await decidePlan(plans.support, SUPPORT.query, "sent_back");
          expect((await collectItem("plan", V1)).state).toBe("confirmed");
          script([init(), result("SUMMARY: 何も作らずに止まった")]);
          await runJob("cycle-distributable");
          expect(lastQuery().prompt).toContain(`PRP: ${V1}\nPLAN: document_id=${plans.explainer}\n`);
          expect((await runJob("cycle-support-article")).skipReason).toBe("支える記事を作れる E-13 が無い");
        } finally {
          await local.runAll();
        }
      },
      300_000,
    );

    it(
      "正常系: 支える記事は解説記事の下書きができてから 1 本だけ作られ、解説記事を公開するまで OK できない",
      async () => {
        const local = new Cleanup();
        try {
          openPlane();
          // 配布物がまだ無い夜は見送り、待っている E-13 を残す
          approveDistributable(V1, 1, "新規", "あり", SUPPORT);
          const waiting = await runJob("cycle-support-article");
          expect(waiting.outcome).toBe("skipped");
          expect(waiting.skipReason).toContain(`${V1}（配布物の項目がまだ無い）`);

          // 配布物と解説記事の下書き。支える記事が付いた E-13 でも、配布物の作り方は変わらない
          const explainer = await draftV1(local, SUPPORT);
          expect(explainer.run.outcome).toBe("success");

          // 支える記事の企画を人が承認するまで見送る
          const planId = await draftPlan(local, SUPPORT.query);
          expect((await runJob("cycle-support-article")).skipReason).toContain(`（支える記事の企画（${SUPPORT.query}）が承認待ち`);
          await decidePlan(planId, SUPPORT.query, "approved");

          // 同じ夜の続き: 監視アプリが 1 件選んで SUPPORT: の行で渡す。Web は読めて、書けるのは渡した slug の下書きだけ
          const recorder = stepRecorder();
          let documentId = "";
          const article = { title: `${RUN_ID} 年次の点検で記録する項目`, slug: SUPPORT.slug, description: "年次の点検で記録する項目" };
          script([
            init(),
            recorder.step(async (options) => {
              await recorder.guard(options, "WebSearch", { query: SUPPORT.query });
              await recorder.guard(options, "mcp__strapi-prod__update_article", { documentId: explainer.documentId, data: { title: "書き換え" } });
              await recorder.guard(options, "mcp__strapi-prod__create_article", { data: { ...article, slug: `${SUPPORT.slug}-2` } });
              await recorder.guard(options, "mcp__strapi-prod__create_article", { data: article });
              documentId = await createDraftArticle({ ...article, body: `## 記録する項目\n\n[点検の Plugin の使い方](/blog/${THEME}/)も参照してください。` });
              local.add(`記事 ${documentId}`, () => deleteArticle(documentId));
            }),
            later(() => result(`SUMMARY: 支える記事の下書きを 1 本作った\nCREATED: article=${documentId}\nTARGET_IDS: ${V1},${documentId}`)),
          ]);
          const run = await runJob("cycle-support-article");
          recorder.assertClean();
          expect(run).toMatchObject({ outcome: "success", trigger: "proposal", agentName: "content-writer" });
          expect(run.targetIds.slice(0, 2)).toEqual([V1, `support:${SUPPORT.slug}`]);
          expect(lastQuery().prompt).toContain(`PRP: ${V1}\nSUPPORT: slug=${SUPPORT.slug} plan_id=${planId} explainer=/blog/${THEME}/`);
          expect(recorder.guards.map(({ output }) => Object.keys(output))).toEqual([[], ["hookSpecificOutput"], ["hookSpecificOutput"], []]);

          // もう一度動かしても、同じ記事を作らない
          expect((await runJob("cycle-support-article")).outcome).toBe("skipped");

          // 解説記事が公開される前は OK できない（アイキャッチは先に付けておく）
          const coverId = await attachTestCover(documentId, writeToken.accessKey);
          local.add(`メディア ${coverId}`, () => deleteUploadFile(coverId));
          const supportItem = async (): Promise<ViewItem> => {
            expect(await runJob("cycle-collect")).toMatchObject({ outcome: "success" });
            const items = (await plane.getCycle()).items.filter((item) => item.sourceRef === `${V1}#${SUPPORT.slug}`);
            expect(items).toHaveLength(1);
            return items[0]!;
          };
          const before = await supportItem();
          expect(before).toMatchObject({
            kind: "article",
            state: "awaiting_review",
            preview: { documentId, explainer: { path: `/blog/${THEME}/`, published: false, linked: true } },
          });
          await expectInputError(approve(before), /がまだ公開されていない/);

          // 人が解説記事を公開すると OK でき、支える記事も公開できる
          await publishArticle(explainer.documentId);
          const ready = await supportItem();
          expect(ready.preview).toMatchObject({ explainer: { published: true, linked: true } });
          await approve(ready);
          await publishArticle(documentId);
          await plane.markCycleItemExecuted(ready.itemId, ACTOR);
          // 記事の項目は、公開を確かめた時点で確かめ済みになる（配信を待つのは配布物の項目だけ）
          await waitItemState(ready.cycleId, ready.itemId, "confirmed");
        } finally {
          await local.runAll();
        }
      },
      300_000,
    );

    it(
      "正常系: v2（Plugin の変更: なし）は carry_over で zip が残り、公開しただけでは executed のまま、配信を確かめると confirmed",
      async () => {
        const local = new Cleanup();
        try {
          openPlane();
          const { documentId, slug, zipUrl, publishedAt } = await releaseV1(local);
          await waitPastTolerance(publishedAt);

          // 改訂の対象は、監視アプリが確かめ済みの版 1 から決めて渡す
          const { run, prompt, guards } = await draftV2(documentId, { carryOver: ["zip"] });
          expect(run).toMatchObject({ outcome: "success", trigger: "proposal" });
          expect(prompt).toContain(`PRP: ${V2}\nREVISION: document_id=${documentId} previous_proposal_id=${V1} previous_version=1 plugin_proposal_id=${V1}`);
          for (const output of guards) expect(output).toEqual({});
          // 本文の書き直しで下書きの zip は外れ、carry_over で公開版の zip が戻る
          const published = await articleZips(documentId, "published");
          expect(published).toHaveLength(1);
          expect(await articleZips(documentId, "draft")).toEqual([]);
          expect(await uploadAssets(local)).toMatchObject({ outcome: "success", targetIds: [] });
          expect((await articleZips(documentId, "draft")).map((file) => file.id)).toEqual(published.map((file) => file.id));

          const item = await collectItem("distributable", V2);
          expect(item).toMatchObject({
            state: "awaiting_review",
            preview: { kind: "distributable", version: 2, pluginChanged: false, lostKinds: [], foreignFiles: [], assets: [{ name: `${PLUGIN_NAME}.zip`, url: zipUrl }], plugin: null },
          });
          await approve(item);

          // 記事の URL は版 1 の配信で既に 200 を返すが、版 2 を含む配信を確かめるまでは executed のまま（cycle-collect が確かめ直しても同じ）
          await publishAndWaitForDeploy(item, documentId);
          expect((await fetch(`${site.url}/blog/${slug}/`)).status).toBe(200);
          expect((await collectItem("distributable", V2)).state).toBe("executed");
          expect(await distLines()).toEqual([distLine(1, V1, slug, "yes")]);

          await deploySite();
          await waitItemState(item.cycleId, item.itemId, "confirmed");
          expect((await fetch(zipUrl)).status).toBe(200);
          expect(await distLines()).toEqual([distLine(1, V1, slug, "yes"), distLine(2, V2, slug, "no")]);
        } finally {
          await local.runAll();
        }
      },
      300_000,
    );

    it(
      "正常系: その記事を紹介する email_campaign が、記事を作らずに送信まで進む",
      async () => {
        const id = `PRP-${YEAR}-0203`;
        const local = new Cleanup();
        try {
          openPlane();
          const { documentId, slug } = await releaseV1(local);
          const segmentId = emailOptinSegmentId();
          const contact = await createOptinContact(itEmail("notice-optin"), segmentId);
          local.add(`コンタクト ${contact}`, () => deleteContact(contact));
          const articlesBefore = await articleIds();

          approveInMain(
            {
              id,
              kind: "email_campaign",
              entity: "E-09",
              identifier: `segment:email-optin#${THEME}@v1`,
              description: introducing(slug, `配布物の提案: ${V1}`, "", "年次の点検の Plugin を配り始めたことを知らせる"),
              evidence: EVIDENCE,
            },
            203,
          );
          const recorder = stepRecorder();
          let created = { email: 0, campaign: 0 };
          script([
            init(),
            recorder.step(async (options) => {
              await recorder.guard(options, "mcp__strapi-prod__create_article", { data: { title: "t" } });
              created = await createCampaignRecords(local, { proposalId: id, slug, label: "notice", subject: "年次の点検の Plugin を公開しました" }, (resource, data) =>
                recorder.guard(options, "mcp__mautic-prod__mautic_create_record", { resource, data }),
              );
            }),
            later(() => result(`SUMMARY: メールとキャンペーンを未公開で作った\nCREATED: email=${created.email}\nCREATED: campaign=${created.campaign}\nTARGET_IDS: ${id}`)),
          ]);
          expect(await runJob("cycle-campaign")).toMatchObject({ outcome: "success", trigger: "proposal", agentName: "campaign-planner" });
          recorder.assertClean();
          // 記事は作れない（フックが拒む）。メールとキャンペーンの未公開の作成だけが通る
          expect(recorder.guards.map(({ output }) => Object.keys(output))).toEqual([["hookSpecificOutput"], [], []]);

          const item = await collectItem("campaign", id);
          expect(item).toMatchObject({
            state: "awaiting_review",
            preview: { kind: "campaign", introduces: true, articleDocumentId: documentId, emailId: created.email, campaignId: created.campaign, assets: [], coverUrl: null },
          });
          // 確認項目はメールの分だけ（記事と Plugin は配布物の項目で OK 済み）
          expect(allChecks(item)).toEqual(["anti-spam-law", "consented-recipients", "premiums-labeling", "email-facts-sourced", "link-utm"]);
          await approve(item);

          // 記事は配信済みなので、配信を待たずに送信できる
          const send = await runJob("campaign-send");
          expect(send).toMatchObject({ outcome: "success", targetIds: [`sent:email-optin:${item.itemId}`] });
          await waitItemState(item.cycleId, item.itemId, "confirmed");
          expect(await mauticIsPublished("emails", created.email)).toBe(true);
          expect(await mauticIsPublished("campaigns", created.campaign)).toBe(true);
          expect(await articleIds()).toEqual(articlesBefore);
        } finally {
          await local.runAll();
        }
      },
      300_000,
    );

    it(
      "正常系: PRP-2026-0007 の形（紹介する記事の行なし・下書きの記事つき）が、送信まで進む",
      async () => {
        const id = "PRP-2026-0007";
        const local = new Cleanup();
        try {
          const contact = await createOptinContact(itEmail("legacy-optin"), emailOptinSegmentId());
          local.add(`コンタクト ${contact}`, () => deleteContact(contact));
          const slug = `${RUN_ID}-legacy`;
          const documentId = await createDraftArticle({ title: `${RUN_ID} 旧い形の記事`, slug, description: "旧い形の記事", body: "本文" });
          local.add(`記事 ${documentId}`, () => deleteArticle(documentId));
          const coverId = await attachTestCover(documentId, writeToken.accessKey);
          local.add(`メディア ${coverId}`, () => deleteUploadFile(coverId));
          const created = await createCampaignRecords(local, { proposalId: id, slug, label: "legacy", subject: "旧い形のお知らせ" });

          openPlane();
          approveInMain(
            { id, kind: "email_campaign", entity: "E-09", identifier: `segment:email-optin#${slug}`, description: "福祉の事業所向けの 1 次資料のまとめと Plugin を記事にし、メールで案内する", evidence: EVIDENCE },
            207,
          );
          script([
            init(),
            result(`SUMMARY: 一式を未公開で作った\nCREATED: article=${documentId}\nCREATED: email=${created.email}\nCREATED: campaign=${created.campaign}\nTARGET_IDS: ${id}`),
          ]);
          expect(await runJob("cycle-campaign")).toMatchObject({ outcome: "success", trigger: "proposal" });

          // 記事と Plugin も同じ項目で OK するので、配布物の確認項目も出る
          const item = await collectItem("campaign", id);
          expect(item).toMatchObject({ state: "awaiting_review", preview: { kind: "campaign", articleDocumentId: documentId, emailId: created.email } });
          expect(item.preview).not.toHaveProperty("introduces");
          expect(allChecks(item)).toEqual(expect.arrayContaining(["anti-spam-law", "zip-opened", "cover-ai-safe"]));
          const view = await approve(item);
          expect(itemOf(view, "campaign", id).steps.map((step) => step.text.slice(0, 1))).toEqual(["①", "②"]);

          // 記事の公開 → 配信 → 配信の確かめの直後に、監視アプリが送る
          await publishArticle(documentId);
          await deploySite();
          await waitItemState(item.cycleId, item.itemId, "confirmed");
          expect(await mauticIsPublished("emails", created.email)).toBe(true);
          expect(await mauticIsPublished("campaigns", created.campaign)).toBe(true);
          // 配布物の版 1 として、次の改訂の元になる
          expect(await distLines()).toEqual([
            expect.stringMatching(new RegExp(`^DIST: theme=welfare-annual-compliance version=1 proposal_id=${id} reader=welfare_partner article_path=/blog/${slug}/ plugin_changed=yes `)),
          ]);
        } finally {
          await local.runAll();
        }
      },
      300_000,
    );

    it(
      "異常系: 表紙があっても、zip が紹介記事に結ばれていなければ OK できない",
      async () => {
        const local = new Cleanup();
        try {
          openPlane();
          const { documentId } = await draftV1(local);
          const coverId = await attachTestCover(documentId, writeToken.accessKey);
          local.add(`メディア ${coverId}`, () => deleteUploadFile(coverId));

          const item = await collectItem("distributable", V1);
          expect(item).toMatchObject({ state: "awaiting_review", preview: { kind: "distributable", coverUrl: expect.any(String) } });
          await expectInputError(approve(item), new RegExp(`紹介記事に結ばれていない配布ファイルがある（.*${PLUGIN_NAME}\\.zip`));
          expect(itemOf(await plane.getCycle(), "distributable", V1)).toMatchObject({ state: "awaiting_review", approvals: [] });
        } finally {
          await local.runAll();
        }
      },
      120_000,
    );

    it(
      "異常系: v2 で carry_over を書き忘れると OK できない",
      async () => {
        const local = new Cleanup();
        try {
          openPlane();
          const { documentId } = await releaseV1(local);
          // 表紙だけを作り直し、公開中の zip を残す指定（carry_over）を書き忘れた
          expect((await draftV2(documentId, { cover: true })).run.outcome).toBe("success");
          expect(await uploadAssets(local)).toMatchObject({ outcome: "success" });

          const item = await collectItem("distributable", V2);
          expect(item).toMatchObject({ state: "awaiting_review", preview: { kind: "distributable", version: 2, lostKinds: ["zip"], assets: [] } });
          await expectInputError(approve(item), /公開中の記事にあるzipが下書きに無い（公開すると公開サイトから無くなる）/);
          expect(itemOf(await plane.getCycle(), "distributable", V2)).toMatchObject({ state: "awaiting_review", approvals: [] });
          // 公開中の版の zip は残っている
          expect(await articleZips(documentId, "published")).toHaveLength(1);
        } finally {
          await local.runAll();
        }
      },
      300_000,
    );
  });
});
