// Mautic（本番。ECS の mautic-web。https://mkt.comegin.com）の初期設定。setup/lib/core.mjs の契約に従う。--target prod だけ。
//
// 開発のモジュール（../index.mjs）の API の ensure* を、接続先（ctx.mauticBase）を差し替えてそのまま使う
// （カスタム項目 5 つ〈同意の 3 つと、無料相談の従業員数・IT の担当部署〉・フォーム consult・その自動返信と社内通知・セグメント mql と email-optin。定義の正本は開発のモジュールの定数）。
// 使うのは REST API（/api/*・/oauth/v2/token。本番の ALB の機械向けのルール 202 を通る）だけで、AWS には書き込まない。
// AWS から読むのは、ECS の台数と、自動配信の送信の前提（SES のメールの種類・ses-feedback のスタックの出力と Secret に値があるか）だけ。
//
// 人が行うもの（止まって案内する）。本番は ECS の中で動き、config/local.php は EFS にあるので、開発のように PHP で書き換えない:
//   - インストール（/installer。admin-auth の内側）と、設定の画面での確認（API・Webhook・CORS・メール。下の settingsSteps）
//   - 初期設定用の API 認証情報（管理者のロール。MAUTIC_SETUP_CLIENT_ID・SECRET。エージェント用の mcp-prod の認証情報とは別）
//   - 自動配信の送信の前提（docs/superpowers/specs/2026-12-24-campaign-auto-send-design.md の 6.2 の 0 番・7.3・7.8〜7.10）:
//     クリックの追跡を戻す（申告）・SES のメールの種類を MARKETING にする・ses-feedback の API 認証情報を Secret に入れる・
//     送信の API 認証情報（CONTROL_MAUTIC_PUBLISH_CLIENT_*）を作る。AWS で確かめられるものは prod の状態
//     （SES_PROD_MAIL_TYPE_MARKETING・MAUTIC_PROD_SES_FEEDBACK_DONE）に置き、監視アプリの設定（next-js-prod）が読む
// 作ったフォーム consult の ID は prod の状態（MAUTIC_FORM_ID_CONSULT）に置く。公開サイトの本番のビルド（setup/frontend.mjs）がそれを読む。
// ECS の台数は順番があるので、2 か所で読み取りだけで確かめる（cloud/README.md の 4.10・4.11）:
//   - 最初に mautic-web の DesiredCount（親のパラメータ）が 1 か。0 ならインストールの画面が開かないので、上げる手順を案内して止まる
//   - 最後に mautic-cron の DesiredCount が 1 か。cron はインストールが終わるまで待つので、初期設定の後に上げる（2 つ動くとメールが二重になるので 1 に固定）
import { AwsUnavailable, awsJson, isAwsUnavailable, notRunningNote, notRunningSteps, outputOf, raiseCountSteps, REGION, requireMainStack, secretHasValue, serviceCounts, settleAwsUnavailable } from "../../../../../cloud/setup/aws.mjs";
import { apiEnabled, ensureAutoReply, ensureContactFields, ensureForms, ensureSegment, ensureStaffNotice, fetchToken, FORMS, OPTIN_RETIRED_KEY, RESUBSCRIBE_MESSAGE, retireOptinForm, SEGMENTS, UNSUBSCRIBE_MESSAGE } from "../index.mjs";

export const meta = { id: "mautic-prod", title: "Mautic（本番。項目・フォーム consult・自動返信・社内通知・セグメント）", targets: ["prod"], phases: ["apps"], after: [] };

const DEFAULT_BASE_URL = "https://mkt.comegin.com";
// オンプレの n8n の Webhook の受け口（WireGuard のアドレス。cloud/template.yaml の OnpremPeerAddress）。変えたら prod.conf の ONPREM_WEBHOOK_HOST
const DEFAULT_ONPREM_WEBHOOK_HOST = "10.99.0.2";
const yes = (v) => /^(yes|true|1)$/i.test(String(v ?? "").trim());

const baseOf = (ctx) => String(ctx.conf.MAUTIC_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");

// 初期設定（ensure*）が最後まで済むと、作ったものの ID などがこの 6 つとして状態に入る。
// 済んだ後は、初期設定用の API 認証情報（MAUTIC_SETUP_CLIENT_*）を prod.conf と画面から消す決まり（setup/00-setup-overview.md の P15。
// cloud の段階 operate が残りを警告する）。消した後に「無い」で止めると P15 と矛盾するので、6 つがそろっていれば初期設定を飛ばす。
// 作り直したいとき（画面でフォームを消したなど）は、初期設定用の認証情報を作り直して prod.conf に書けば、ensure* が名前で探して直す。
// 定義を足したとき（2026-11-09 の社内通知の MAUTIC_FORM_ACTION_ID_CONSULT_NOTICE、2026-12-24 のセグメントの MAUTIC_SEGMENT_ID_EMAIL_OPTIN）や、作ったものを変えるとき（2026-12-29 の登録の枠の廃止と自動返信の再開のリンクの OPTIN_RETIRED_KEY。ADR-40）は、そのキーが状態に無いので、認証情報の作り直しだけを案内して止まる（manualSetupClient）。
const LISTED_KEYS = [...FORMS.map((f) => f.stateKey), ...SEGMENTS.map((s) => s.stateKey)];
const SETUP_RESULT_KEYS = [...LISTED_KEYS, "MAUTIC_EMAIL_ID_CONSULT_AUTO_REPLY", "MAUTIC_FORM_ACTION_ID_CONSULT_NOTICE", OPTIN_RETIRED_KEY];
const setupFinished = (ctx) => SETUP_RESULT_KEYS.every((key) => ctx.state.has(key));

/** 未認証で /api を叩いて状態を見る。未インストールは /installer への 302、API が無効は 403 api_disabled、有効は 401、それ以外（ALB の 502・503 など）は abnormal */
async function apiState(ctx) {
  const res = await fetch(`${baseOf(ctx)}/api/contacts?limit=1`, { headers: { Accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res) return "unreachable";
  if (res.status >= 300 && res.status < 400) return /installer/.test(res.headers.get("location") ?? "") ? "not-installed" : "redirect";
  const enabled = await apiEnabled({ ...ctx, mauticBase: baseOf(ctx) });
  return enabled === true ? "enabled" : enabled === false ? "disabled" : "abnormal";
}

function settingsSteps(ctx) {
  const webhookHost = ctx.value("ONPREM_WEBHOOK_HOST") || DEFAULT_ONPREM_WEBHOOK_HOST;
  const site = ctx.value("PUBLIC_SITE_URL") || "https://comegin.com";
  return [
    `${baseOf(ctx)}/installer を開いてインストールする（admin-auth の Google ログインの内側。DB の値は環境変数から入っている。管理者のパスワードは人が決め、Secrets Manager に置かない。cloud/README.md の 4.10）`,
    "設定 > システム設定 の Site URL が https:// で始まることを確かめる（派生イメージが trusted_proxies を書くので、インストールの時点で https になる見込み）",
    "設定 > API 設定 で「API を有効」を はい にする（Basic 認証は いいえ のまま。cloud/README.md の 4.13）",
    `設定 > Webhook 設定 で、キューモードを「コマンドで処理」（command_process）、私設アドレスの許可に ${webhookHost} だけ（範囲で許可しない）、失敗での自動停止は無効にしない`,
    `設定 > システム設定 > CORS 設定 で「ドメインを制限する」を はい のまま、許可するドメインに ${site} だけを入れる`,
    "設定 > メール設定 で SES の SMTP（email-smtp.ap-northeast-1.amazonaws.com・587・STARTTLS。認証情報は Secrets Manager の comegin/prod/mautic/SMTP_USERNAME・SMTP_PASSWORD）と、送信元（SES で検証済みのドメインのアドレス）を設定する",
    "設定 > API 認証情報 で、初期設定用（管理者が作る。名前 comegin-prod-setup）と、エージェント用（エージェント専用のロールのユーザー。mcp-prod）・参照専用（mcp-prod-ro）を OAuth 2 で作る。初期設定用の Public Key と Secret Key を prod.conf の MAUTIC_SETUP_CLIENT_ID=・MAUTIC_SETUP_CLIENT_SECRET= に書く（初期設定が終わったら、画面で消してよい）",
    "~/.config/comegin/setup/prod.conf に MAUTIC_PROD_SETTINGS_DONE=yes を書き、同じコマンドを実行し直す（設定は EFS の config/local.php にあり、外から確かめられないため申告制）",
  ];
}

/**
 * 夜間の停止（2026-11-25。mautic-web は 0 時〜7 時 50 分に 0 台）に合わせたメールの設定（cloud/README.md の 4.11）。画面で行い、申告する。
 * - 配信停止の文言（{unsubscribe_text}）: 配信停止のリンクに加え、夜間は止まっていることと、メールの返信でも受け付けることを書く
 *   （campaign-planner のメールは本文にこのトークンを必ず入れる。control-plane のフックが検査する）
 * クリックの計測のリンク（Disable trackable urls）は、2026-12-24 の決定で No に戻した（下の trackableUrlSteps）
 */
export const NIGHT_UNSUBSCRIBE_TEXT =
  '配信の停止は<a href="|URL|">こちら</a>から。0時から8時まではシステムを停止しているため、8時以降に開くか、kamegin4@comegin.com まで「配信停止」とご返信ください。';

function nightEmailSteps(ctx) {
  return [
    `${baseOf(ctx)}/s/config/edit を管理者で開き（右上の歯車 → Configuration → 左の Email Settings）、見出し Unsubscribe Settings の「Text for the {unsubscribe_text} token」の中身を消して、次の文に置き換える: ${NIGHT_UNSUBSCRIBE_TEXT}`,
    "右上の Save（または Save & Close）で保存する",
    "~/.config/comegin/setup/prod.conf に MAUTIC_PROD_NIGHT_EMAIL_DONE=yes を書き、同じコマンドを実行し直す（設定は EFS の config/local.php にあり、外から確かめられないため申告制）",
  ];
}

/**
 * 配信停止・再開のリンクを開いた後の画面の文（ADR-40。リンクはキャンペーンのメールの末尾と、無料相談の自動返信にある）。未設定だと上流の既定の英語が出る。
 * 配信停止の文言と同じく、設定は EFS の config/local.php にあるので画面で行い、申告する
 */
const CONFIRMATION_MESSAGES = [
  { id: "unsubscribe-message", confKey: "MAUTIC_PROD_UNSUBSCRIBE_MESSAGE_DONE", when: "配信の停止の後", field: "Unsubscribed confirmation message", text: UNSUBSCRIBE_MESSAGE },
  { id: "resubscribe-message", confKey: "MAUTIC_PROD_RESUBSCRIBE_MESSAGE_DONE", when: "配信の再開の後", field: "Resubscribed confirmation message", text: RESUBSCRIBE_MESSAGE },
];

function confirmationMessageSteps(ctx, def) {
  return [
    `${baseOf(ctx)}/s/config/edit を管理者で開き（右上の歯車 → Configuration → 左の Email Settings）、見出し Unsubscribe Settings の「${def.field}」の中身を消して、次の文に置き換える: ${def.text}`,
    "右上の Save（または Save & Close）で保存する",
    `~/.config/comegin/setup/prod.conf に ${def.confKey}=yes を書き、同じコマンドを実行し直す（設定は EFS の config/local.php にあり、外から確かめられないため申告制）`,
  ];
}

/**
 * クリックの追跡を戻す（設計書 7.8。2026-12-24 のユーザーの決定）。自動配信の効果を Mautic のクリックで数えるため、
 * 夜間（0 時〜7 時 50 分）にメールのリンクが 503 になることは受け入れる
 */
function trackableUrlSteps(ctx) {
  return [
    `${baseOf(ctx)}/s/config/edit を管理者で開き（右上の歯車 → Configuration → 左の Email Settings）、見出し Message Settings の「Disable trackable urls」を No にする（メールのリンクを Mautic の /r/ で中継し、クリックを数える）`,
    "右上の Save（または Save & Close）で保存する",
    "0 時〜7 時 50 分は Mautic が止まっているので、そのあいだはメールのリンクが 503 になる（2026-12-24 の決定で受け入れる）",
    SEND_READY_RESET_STEP,
    "~/.config/comegin/setup/prod.conf に MAUTIC_PROD_TRACKABLE_URLS_DONE=yes を書き、同じコマンドを実行し直す（設定は EFS の config/local.php にあり、外から確かめられないため申告制）",
  ];
}

// ---------------------------------------------------------------------------
// 自動配信の送信の前提（SES のメールの種類・ses-feedback・送信の API 認証情報）
// ---------------------------------------------------------------------------

/**
 * 送信の前提で止まったときの案内（trackable-urls・ses-mail-type・ses-feedback に共通）。apply は初めに送信の前提の状態を空にしているが、
 * 監視アプリの環境ファイルの CONTROL_CAMPAIGN_SEND_READY は next-js-prod（operate）が書くので、ここで止まると前の yes が残り送れる状態が続く
 */
const SEND_READY_RESET_STEP =
  "前に送信できる状態だった（監視アプリの CONTROL_CAMPAIGN_SEND_READY=yes）なら、直すまで送らないように、続けて node setup/setup.mjs --target prod --phase operate --only next-js-prod を実行し、sudo systemctl restart comegin-control で監視アプリを起動し直す（この setup はここで送信の前提の状態を空にしているが、監視アプリの環境ファイルは operate の next-js-prod が書き直す）";

/** SES のアカウントのメールの種類（MARKETING か TRANSACTIONAL。アカウントの詳細が無ければ undefined）。読めなければ AwsUnavailable */
async function sesMailType(ctx) {
  const account = await awsJson(ctx, ["sesv2", "get-account", "--region", REGION]);
  if (!account) throw new AwsUnavailable("SES のアカウントの情報を読めなかった");
  return account.Details?.MailType;
}

const mailTypeSteps = () => [
  `メールの種類を変える: aws sesv2 put-account-details --region ${REGION} --mail-type MARKETING --website-url https://comegin.com --contact-language JA（--production-access-enabled は付けない。渡した値で上書きされるので、追加の連絡先を登録しているなら --additional-contact-email-addresses も付ける。審査がやり直しになることがある。コンソールで変える場所は確かめていない。cloud/README.md の 4.9.2）`,
  `確かめる: aws sesv2 get-account --region ${REGION} --query 'Details.MailType' --output text（MARKETING になれば済み）`,
  SEND_READY_RESET_STEP,
  "同じコマンドを実行し直す",
];

// cloud/stacks/secrets.yaml の comegin/prod/ses-feedback/*
const SES_FEEDBACK_SECRETS = ["ses-feedback/MAUTIC_CLIENT_ID", "ses-feedback/MAUTIC_CLIENT_SECRET"];

/**
 * ses-feedback に足りないもの（名前の一覧。そろっていれば空）。Secret の値は読まない。DescribeSecret の版の有無だけで足りる
 * （PutSecretValue は空の値を受け付けない。設定の状況の主体〈StatusReaderPolicy〉には値を読む権限が無い）
 */
async function sesFeedbackMissing(ctx, main) {
  const missing = outputOf(main, "SesFeedbackFunctionName") ? [] : ["スタックの出力 SesFeedbackFunctionName"];
  for (const name of SES_FEEDBACK_SECRETS) if (!(await secretHasValue(ctx, name))) missing.push(`Secret comegin/prod/${name} の値`);
  return missing;
}

const sesFeedbackSteps = (ctx) => [
  "スタックの出力か Secret が無ければ、先に node cloud/deploy.mjs でデプロイする（cloud/README.md の 4.9.9 の手順 1）",
  `${baseOf(ctx)}/s/credentials（設定 > API 認証情報）を管理者で開き、New で OAuth 2 の認証情報を作る（名前 ses-feedback。Redirect URI は https://localhost。ses-feedback 専用にし、ほかと共有しない。4.9.9 の手順 2）`,
  `Public Key と Secret Key を Secret ${SES_FEEDBACK_SECRETS.map((n) => `comegin/prod/${n}`).join("・")} に入れる（値をシェルの履歴に残さないコマンドは 4.9.9 の手順 3）`,
  "8 時〜24 時に、バウンスが Mautic の「連絡しない」になることを確かめる（4.9.9 の手順 4）",
  SEND_READY_RESET_STEP,
  "同じコマンドを実行し直す",
];

const PUBLISH_CLIENT_KEYS = ["CONTROL_MAUTIC_PUBLISH_CLIENT_ID", "CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET"];
const OTHER_CLIENT_ID_KEYS = ["MAUTIC_CLIENT_ID", "MAUTIC_RO_CLIENT_ID", "MAUTIC_SETUP_CLIENT_ID", "N8N_MAUTIC_CLIENT_ID", "CONTROL_MAUTIC_CLIENT_ID"];

/** 送信の API 認証情報（設計書 7.3）の欠けか重複を 1 文で返す（無ければ null）。値は出さず、変数の名前だけ */
function publishClientProblem(ctx) {
  const missing = PUBLISH_CLIENT_KEYS.filter((k) => !ctx.value(k));
  if (missing.length) return `送信の API 認証情報が prod.conf に無い（${missing.join("・")}）`;
  const id = ctx.value("CONTROL_MAUTIC_PUBLISH_CLIENT_ID");
  const same = OTHER_CLIENT_ID_KEYS.filter((k) => ctx.value(k) === id);
  return same.length ? `CONTROL_MAUTIC_PUBLISH_CLIENT_ID が ${same.join("・")} と同じ（送信の API 認証情報は専用に作る）` : null;
}

const publishClientSteps = (ctx) => [
  `${baseOf(ctx)}/s/credentials（設定 > API 認証情報）を管理者で開き、New で OAuth 2 の認証情報を作る（名前 control-plane-publish。Redirect URI は https://localhost。client_credentials では使わない）`,
  "ほかの認証情報（エージェント・mautic-prod-ro・初期設定・n8n・control-plane の参照用・ses-feedback）と共有しない。この認証情報は監視アプリの campaign-send だけが使い、エージェントには渡さない",
  "Public Key と Secret Key を ~/.config/comegin/setup/prod.conf の CONTROL_MAUTIC_PUBLISH_CLIENT_ID=・CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET= に書く（エディタで。chmod 600）",
  "同じコマンドを実行し直す",
];

export async function check(ctx) {
  const notes = [];
  let ok = true;
  const mark = (cond, good, bad) => {
    notes.push(cond ? good : bad);
    if (!cond) ok = false;
  };
  const down = []; // AWS に問い合わせられなかったもの（認証の失効・障害）。最後に settleAwsUnavailable で ● か ? かを決める
  const fromAws = async (label, read) => {
    try {
      await read();
    } catch (e) {
      const note = `${label}を確かめられない（${e.message.split("\n")[0]}）`;
      if (isAwsUnavailable(e)) down.push(note);
      else mark(false, "", note);
    }
  };
  let main = null;
  let mainDown = false; // 本番スタックを読めなかった原因が AWS の側（認証の失効・障害）か
  await fromAws("ECS の台数", async () => {
    main = await requireMainStack(ctx).catch((e) => {
      mainDown = isAwsUnavailable(e);
      throw e;
    });
    for (const [svc, param] of [["mautic-web", "MauticWebDesiredCount"], ["mautic-cron", "MauticCronDesiredCount"]]) {
      const c = await serviceCounts(ctx, main, svc, param);
      mark(c.desiredParam === 1, `comegin-prod-${svc}: DesiredCount 1（動いているタスク ${c.running}）`, `comegin-prod-${svc} の DesiredCount が ${c.desiredParam}（${svc === "mautic-web" ? "インストールの前に" : "初期設定の後に"} ${param}=1 にする。cloud/README.md の 4.11）`);
      if (c.desiredParam === 1 && c.running === 0) notes.push(`! ${notRunningNote(c)}`);
    }
  });
  const state = await apiState(ctx);
  const describe = { enabled: "インストール済みで API は有効", disabled: "API が無効（設定 > API 設定）", "not-installed": "未インストール（/installer）", redirect: "API が認証の内側に落ちている（ALB のルール 202 を確かめる）", abnormal: "API の応答が異常（mautic-web が止まっているか、ALB の 502・503。台数とアラームを見る）", unreachable: `${baseOf(ctx)} に届かない` };
  mark(state === "enabled", `本番の Mautic: ${describe[state]}`, `本番の Mautic: ${describe[state]}`);
  mark(yes(ctx.value("MAUTIC_PROD_SETTINGS_DONE")), "画面の設定（Webhook・CORS・メール・API 認証情報）は済みと申告されている", "画面の設定が済んだと申告されていない（MAUTIC_PROD_SETTINGS_DONE=yes）");
  const id = ctx.conf.MAUTIC_SETUP_CLIENT_ID;
  const secret = ctx.conf.MAUTIC_SETUP_CLIENT_SECRET;
  if (!id || !secret) {
    const missing = SETUP_RESULT_KEYS.filter((key) => !ctx.state.has(key));
    mark(setupFinished(ctx), "初期設定は済み（初期設定用の API 認証情報は prod.conf から消してある。P15 のとおり。やり直すときだけ書き直す）", ctx.state.has("MAUTIC_FORM_ID_CONSULT") ? `初期設定の変えた定義がまだ（${missing.join("・")} が状態に無い）。初期設定用の API 認証情報を作り直して prod.conf に書き、apply する` : "MAUTIC_SETUP_CLIENT_ID・MAUTIC_SETUP_CLIENT_SECRET が prod.conf に無い");
  } else if (state === "enabled") mark(Boolean(await fetchToken({ ...ctx, mauticBase: baseOf(ctx) }, id, secret)), "初期設定用の API 認証情報でトークンを取れる", "初期設定用の API 認証情報でトークンを取れない");
  mark(yes(ctx.value("MAUTIC_PROD_NIGHT_EMAIL_DONE")), "配信停止の文言は夜間の停止に合わせたと申告されている", "配信停止の文言を夜間の停止に合わせたと申告されていない（MAUTIC_PROD_NIGHT_EMAIL_DONE=yes。cloud/README.md の 4.11）");
  for (const { confKey, when } of CONFIRMATION_MESSAGES)
    mark(yes(ctx.value(confKey)), `${when}の文は日本語にしたと申告されている`, `${when}の文を日本語にしたと申告されていない（${confKey}=yes。設定していないと英語の文が出る）`);
  for (const key of LISTED_KEYS) mark(ctx.state.has(key), `${key} は状態にある（${ctx.state.get(key)}）`, `${key} がまだ状態に無い（apply で作る）`);
  mark(yes(ctx.value("MAUTIC_PROD_TRACKABLE_URLS_DONE")), "クリックの追跡（Disable trackable urls を No）は戻したと申告されている", "クリックの追跡を戻したと申告されていない（MAUTIC_PROD_TRACKABLE_URLS_DONE=yes。cloud/README.md の 4.11）");
  // 監視アプリは状態を見て送信を許すので、実物がそろっていても状態に yes が無ければ欠け。実物が崩れているのに yes が残るのも欠け（消すのは apply）
  const markRecorded = (key, done, good, pending, bad) => {
    const recorded = ctx.state.get(key) === "yes";
    if (done) mark(recorded, good, `${pending}、状態に未記録（${key}。apply で置く）`);
    else mark(false, "", recorded ? `${bad}。状態の ${key}=yes は古い（apply で消す）` : bad);
  };
  await fromAws("SES のメールの種類", async () => {
    const type = await sesMailType(ctx);
    markRecorded("SES_PROD_MAIL_TYPE_MARKETING", type === "MARKETING", "SES のメールの種類は MARKETING", "SES のメールの種類は MARKETING だが", `SES のメールの種類が ${type ?? "未設定"}（MARKETING にする。cloud/README.md の 4.9.2）`);
  });
  if (main) {
    await fromAws("ses-feedback", async () => {
      const missing = await sesFeedbackMissing(ctx, main);
      markRecorded("MAUTIC_PROD_SES_FEEDBACK_DONE", missing.length === 0, "ses-feedback はデプロイ済みで、Mautic の API 認証情報の Secret に値がある", "ses-feedback はそろっているが", `ses-feedback がまだ（${missing.join("・")} が無い。cloud/README.md の 4.9.9）`);
    });
  } else {
    const note = "ses-feedback のスタックの出力が読めない";
    if (mainDown) down.push(note);
    else mark(false, "", note);
  }
  const publishProblem = publishClientProblem(ctx);
  mark(!publishProblem, "送信の API 認証情報（CONTROL_MAUTIC_PUBLISH_CLIENT_*）は prod.conf にあり、ほかの用途と別", publishProblem);
  return settleAwsUnavailable({ ok, notes }, down.join("／") || null);
}

export async function apply(ctx) {
  // 送信の前提の済みは、まず空にして、下で確かめられたときだけ yes を置き直す。どこで止まっても（手作業・AWS を読めない）古い yes が残らない。
  // 監視アプリの設定はこの状態を見て送信を許すので、止まっている間は送れない側にする
  for (const key of ["SES_PROD_MAIL_TYPE_MARKETING", "MAUTIC_PROD_SES_FEEDBACK_DONE"]) if (ctx.state.has(key)) ctx.state.set(key, "");
  const main = await requireMainStack(ctx);
  const web = await serviceCounts(ctx, main, "mautic-web", "MauticWebDesiredCount");
  if (web.desiredParam < 1) {
    ctx.manual("ecs-web", "本番の Mautic（mautic-web）を起動する（DesiredCount が 0。インストールの画面が開かない）", raiseCountSteps([web.param], [
      "前提: cloud/README.md の 4.6 の SMTP の Secret（mautic/SMTP_USERNAME・SMTP_PASSWORD）に値を入れてある。mautic-cron は 0 のまま（インストールが終わってから上げる）",
      "移行の RunTask は要らない（公式の entrypoint が、インストール済みなら起動のたびに移行する。cloud/README.md の 4.10）",
    ]));
  }
  if (web.running === 0) await ctx.confirm("not-running-web", notRunningNote(web), notRunningSteps(web));

  const state = await apiState(ctx);
  if (state === "abnormal") throw new Error(`本番の Mautic（${baseOf(ctx)}/api）の応答が異常。mautic-web の DesiredCount・タスク数のアラーム・ALB のターゲットの状態を見る（cloud/README.md の 4.11）`);
  if (state === "unreachable") throw new Error(`本番の Mautic（${baseOf(ctx)}）に届かない。mautic-web の DesiredCount とアラームを見る（cloud/README.md の 4.11）`);
  if (state === "redirect") throw new Error("本番の Mautic の /api が認証の内側に落ちている。edge.yaml のルール 202 と、MktHost が合っているかを確かめる");
  const id = ctx.conf.MAUTIC_SETUP_CLIENT_ID;
  const secret = ctx.conf.MAUTIC_SETUP_CLIENT_SECRET;
  const settingsDone = state === "enabled" && yes(ctx.value("MAUTIC_PROD_SETTINGS_DONE"));
  const hasSetupClient = Boolean(id && secret);
  if (settingsDone && !hasSetupClient && setupFinished(ctx)) {
    // P15 で初期設定用の値を消した後。初期設定は済んでいるので、cron の台数だけを確かめる
    ctx.log("初期設定は済み（フォーム consult・自動返信・社内通知・セグメント mql と email-optin の ID は状態にあり、登録の枠は非公開にしてある）。初期設定用の API 認証情報が prod.conf に無いので、初期設定は飛ばす（やり直すときは作り直して書く）");
  } else {
    if (settingsDone && !hasSetupClient && ctx.state.has("MAUTIC_FORM_ID_CONSULT")) {
      // インストールと初期設定は済んでいて、P15 で認証情報を消した後に定義を足した（社内通知など）。画面の設定はやり直さない
      const missing = SETUP_RESULT_KEYS.filter((key) => !ctx.state.has(key));
      ctx.manual("setup-client", `本番の Mautic の初期設定に、変えた定義を反映する（${missing.join("・")} が状態に無い）`, [
        `${baseOf(ctx)}/s/credentials（設定 > API 認証情報）を管理者で開き、New で OAuth 2 の認証情報を作る（名前 comegin-prod-setup。Redirect URI は https://localhost。client_credentials では使わない）`,
        "Public Key と Secret Key を ~/.config/comegin/setup/prod.conf の MAUTIC_SETUP_CLIENT_ID=・MAUTIC_SETUP_CLIENT_SECRET= に書く（chmod 600）",
        "node setup/setup.mjs --target prod --only mautic-prod を実行し直す（作り済みのものは名前で見つけ、足りないもの・定義と違うものだけを直す）",
        "終わったら、P15 のとおり prod.conf の 2 行を消し、画面の comegin-prod-setup も消す（setup/00-setup-overview.md の P15）",
      ]);
    }
    if (!settingsDone || !hasSetupClient) {
      ctx.manual("settings", "本番の Mautic をインストールし、画面で設定して、初期設定用の API 認証情報を prod.conf に書く", settingsSteps(ctx));
    }

    const c = { ...ctx, mauticBase: baseOf(ctx) };
    const token = await fetchToken(c, id, secret);
    if (!token) throw new Error("初期設定用の API 認証情報でトークンを取れない。MAUTIC_SETUP_CLIENT_ID・MAUTIC_SETUP_CLIENT_SECRET と、認証情報が管理者のロールで作られているかを確かめる");
    ctx.log("本番の Mautic に初期設定用の API 認証情報で認証できた");
    await ensureContactFields(c, token);
    await ensureForms(c, token);
    await ensureAutoReply(c, token);
    await retireOptinForm(c, token);
    await ensureStaffNotice(c, token);
    await ensureSegment(c, token);
    ctx.log("フォーム consult とセグメント mql・email-optin の ID を prod の状態に置いた（MAUTIC_FORM_ID_CONSULT は node setup/frontend.mjs --target prod の .env.production が読む）");
    ctx.log("Mautic から n8n（I-11）への Webhook は、オンプレの本番の n8n の provision（n8n-prod）が作る（宛先 http://10.99.0.2:5680/webhook/mautic-event）");
  }

  const cron = await serviceCounts(ctx, main, "mautic-cron", "MauticCronDesiredCount");
  if (cron.desiredParam !== 1) {
    ctx.manual("ecs-cron", `本番の Mautic の cron（mautic-cron）を起動する（DesiredCount が ${cron.desiredParam}。キャンペーン・セグメント・Webhook のキューが動かない）`, raiseCountSteps([cron.param], [
      "インストールと初期設定は済んだので、cron を上げる（1 に固定。2 つ動くとキャンペーンとメールが二重になる。cloud/README.md の 4.11）",
    ]));
  }
  if (cron.running === 0) await ctx.confirm("not-running-cron", notRunningNote(cron), notRunningSteps(cron));

  // 最後に置く（manual は止まるので、ほかの確認を先に済ませる）
  if (!yes(ctx.value("MAUTIC_PROD_NIGHT_EMAIL_DONE"))) {
    ctx.manual("night-email", "本番の Mautic の配信停止の文言を夜間の停止（0 時〜7 時 50 分）に合わせる", nightEmailSteps(ctx));
  }

  // 自動配信の送信の前提。確かめられたものだけを状態に置く（状態は apply の初めに空にしてある）
  if (!yes(ctx.value("MAUTIC_PROD_TRACKABLE_URLS_DONE"))) {
    ctx.manual("trackable-urls", "メールのリンクのクリックの追跡を戻す", trackableUrlSteps(ctx));
  }
  const mailType = await sesMailType(ctx);
  if (mailType !== "MARKETING") ctx.manual("ses-mail-type", `SES のメールの種類を MARKETING にする（今は ${mailType ?? "未設定"}）`, mailTypeSteps());
  ctx.state.set("SES_PROD_MAIL_TYPE_MARKETING", "yes");
  const missing = await sesFeedbackMissing(ctx, main);
  if (missing.length) ctx.manual("ses-feedback", `ses-feedback（バウンスと苦情を Mautic の配信停止に返す）を用意する（${missing.join("・")} が無い）`, sesFeedbackSteps(ctx));
  ctx.state.set("MAUTIC_PROD_SES_FEEDBACK_DONE", "yes");
  const publishProblem = publishClientProblem(ctx);
  if (publishProblem) ctx.manual("publish-client", `本番の Mautic の送信の API 認証情報を用意する（${publishProblem}）`, publishClientSteps(ctx));

  // 停止・再開の後の文。自動配信の送信の前提ではないので、送信の前提の状態を置いた後に確かめる（ここで止まっても送信は止まらない）
  for (const def of CONFIRMATION_MESSAGES) {
    if (!yes(ctx.value(def.confKey))) ctx.manual(def.id, `本番の Mautic の${def.when}に出る文を日本語にする`, confirmationMessageSteps(ctx, def));
  }
}
