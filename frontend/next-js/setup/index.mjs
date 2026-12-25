// 監視アプリ（next-js + control-plane）の設定。環境変数ファイル → pnpm install → Google ログインの設定の確認。
// 音声 BI（/voice）の LIVEKIT_* は、開発の SFU（backend/livekit-system）の値を空の項目だけに書く（2026-11-21）。
// キャンペーンの動画（campaign-video-render。2026-12-25）の GEMINI_API_KEY・CONTROL_MUSIC_MODEL・CONTROL_VIDEO_* は dev.conf にあれば写す（空でよい。警告だけ）。
// 書き出しの道具（hyperframes・Chrome・ffmpeg・docker とイメージ）は ./video-tools.mjs で確かめ、警告だけにする（本番の next-js-prod と同じ）。
// 出典: frontend/next-js/README.md（起動・環境変数）、dev/init-env.sh（BETTER_AUTH_SECRET の生成。冪等）、
//       frontend/next-js/lib/auth.ts（Google だけ。hd・email_verified・許可リスト CONTROL_ADMIN_EMAILS の 3 段。ADR-23）、
//       node_modules/better-auth の dist/api/routes/sign-in.mjs（POST /api/auth/sign-in/social が Google の認可 URL を返す）・
//       dist/api/middlewares/origin-check.mjs（Origin は BETTER_AUTH_URL と同じオリジンでないと 403）。
// 監視アプリの起動（127.0.0.1:3200）は常駐なので、ここでは行わない。ログインは人がブラウザで Google を通して行う（ユーザーはそのとき作られる）。
// 要求は常に手元（127.0.0.1:3200）へ送り、Origin だけを BETTER_AUTH_URL（開発では ngrok の URL のこともある）のオリジンにする。
import { existsSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { videoRenderSteps, videoToolFindings } from "./video-tools.mjs";

export const meta = { id: "next-js", title: "監視アプリ（環境変数・導入・Google ログイン）", targets: ["dev"], after: ["control-plane", "chatwoot-mcp", "mautic-mcp"] };

export const LOCAL_URL = "http://127.0.0.1:3200";
export const DEFAULT_HOSTED_DOMAIN = "comegin.com";
const REGISTRY = "ops/mcp-registry.yaml";

// 設定（~/.config/comegin/setup/dev.conf）にあれば環境変数ファイルに書く任意の値。
// CONTROL_SCHEDULER_ENABLED は開発で誤って定期実行しないよう、触らない（dev/init-env.sh が false にする）
const OPTIONAL_KEYS = [
  "ANTHROPIC_API_KEY", "SITE_URL", "CONTROL_DATA_DIR", "CONTROL_AGENT_HOME",
  "GITHUB_TOKEN", "GITHUB_REPOSITORY", "GITHUB_BASE_BRANCH", "I13_ISSUE_NUMBER", "I13_REVIEWER",
  "AWS_REGION", "AWS_PROFILE", "RUNLOG_BUCKET", "HEARTBEAT_NAMESPACE",
  // 音声 BI のチャット欄の添付（2026-12-10）。開発でも置き場は AWS の S3（本番と同じバケットでよい。キーはルームごとで、1 日で消える）
  "VOICE_ATTACHMENT_BUCKET", "VOICE_ATTACHMENT_PREFIX",
  "MISWRITE_CHATWOOT_BASE_URL", "MISWRITE_CHATWOOT_ACCOUNT_ID", "MISWRITE_CHATWOOT_API_TOKEN", "MISWRITE_AGENT_USER_ID",
  "GOOGLE_HOSTED_DOMAIN",
  // 自動配信（campaign-send。2026-12-24）。dev.conf に書いたものだけ写す
  "CONTROL_MAUTIC_PUBLISH_CLIENT_ID", "CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET", "CONTROL_CAMPAIGN_SEND_READY", "CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID",
  // キャンペーンの動画（campaign-video-render。2026-12-25）。BGM の Gemini（Lyria）と書き出しの方式。開発ではキーが空でよい（BGM が作られず skipped）
  "GEMINI_API_KEY", "CONTROL_MUSIC_MODEL", "CONTROL_VIDEO_RENDER_DOCKER", "CONTROL_VIDEO_RENDER_IMAGE", "CONTROL_VIDEO_MAX_BITRATE",
];
// 「1 つでも設定したら全部必須」のグループ（backend/control-plane の .env.example）
export const GROUPS = {
  "I-13 の起票": ["GITHUB_TOKEN", "GITHUB_REPOSITORY", "I13_ISSUE_NUMBER", "I13_REVIEWER"],
  "S3 への写し": ["AWS_REGION", "RUNLOG_BUCKET"],
  "誤った書き込みの突き合わせ": ["MISWRITE_CHATWOOT_BASE_URL", "MISWRITE_CHATWOOT_ACCOUNT_ID", "MISWRITE_CHATWOOT_API_TOKEN", "MISWRITE_AGENT_USER_ID"],
  // 改善の周（2026-11-09）。どれも「全部空か、全部ある」（backend/control-plane/src/config.ts の groupIssues）
  "本番の Strapi": ["CONTROL_STRAPI_URL", "CONTROL_STRAPI_READ_TOKEN"],
  "配信": ["CONTROL_DEPLOY_BUCKET", "CONTROL_DEPLOY_DISTRIBUTION_ID", "CONTROL_DEPLOY_AWS_PROFILE"],
  "Mautic の読み取り": ["CONTROL_MAUTIC_URL", "CONTROL_MAUTIC_CLIENT_ID", "CONTROL_MAUTIC_CLIENT_SECRET"],
  "Mautic の送信": ["CONTROL_MAUTIC_PUBLISH_CLIENT_ID", "CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET"],
  // 音声 BI（/voice。2026-11-21）。SFU の URL と、トークンに署名する鍵の組。LIVEKIT_AGENT_NAME は既定（comegin-seo-bi）があるので入れない
  "音声 BI": ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"],
};

// 開発の SFU（backend/livekit-system の livekit-server --dev。127.0.0.1:7880）。鍵は --dev の公開の固定値（devkey / secret）で、秘密ではない。
// エージェント（backend/livekit-agent の setup）と同じく、dev.conf の LIVEKIT_* は読まない（prod.conf だけのキー。setup/setup.conf.example）。
// 環境変数ファイルで空の項目だけ書く
export const DEV_LIVEKIT = {
  LIVEKIT_URL: "ws://127.0.0.1:7880",
  LIVEKIT_API_KEY: "devkey",
  LIVEKIT_API_SECRET: "secret",
  LIVEKIT_AGENT_NAME: "comegin-seo-bi",
};

/** 書き出しの方式を決める環境変数（./video-tools.mjs が conf として読む） */
const VIDEO_KEYS = ["CONTROL_VIDEO_RENDER_DOCKER", "CONTROL_VIDEO_RENDER_IMAGE"];
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k]).map((k) => [k, obj[k]]));

const dirOf = (ctx) => join(ctx.W, "frontend/next-js");
const planeDirOf = (ctx) => join(ctx.W, "backend/control-plane");
const envPathOf = (ctx) => join(dirOf(ctx), ".env");

/** ブラウザで開く URL（= BETTER_AUTH_URL）。末尾の / は落とす。以前の既定（localhost:3000。以前は Umami と衝突していた）は 3200 とみなす */
export function publicUrlOf(env) {
  const raw = (env.BETTER_AUTH_URL || LOCAL_URL).replace(/\/+$/, "");
  return raw === "http://localhost:3000" ? LOCAL_URL : raw;
}

/** Google の資格情報。監視アプリ専用（CONTROL_GOOGLE_*）を優先し、無ければ admin-auth と共用の GOOGLE_* を使う */
function googleFromConf(ctx) {
  const id = ctx.conf.CONTROL_GOOGLE_CLIENT_ID || ctx.conf.GOOGLE_CLIENT_ID;
  const secret = ctx.conf.CONTROL_GOOGLE_CLIENT_SECRET || ctx.conf.GOOGLE_CLIENT_SECRET;
  return id && secret ? { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret } : null;
}

async function ensureTooling(ctx) {
  let v;
  try {
    v = (await ctx.run("pnpm", ["--version"])).trim();
  } catch {
    throw new Error("pnpm が使えない。pnpm 11 以上を入れる（corepack enable && corepack prepare pnpm@latest --activate など）");
  }
  // pnpm-workspace.yaml の minimumReleaseAge などは pnpm 11 未満では効かない（黙って無効になる）
  if (Number(v.split(".")[0]) < 11) throw new Error(`pnpm ${v} は古い。pnpm 11 以上が要る（供給網対策の設定が pnpm 11 未満では効かない）`);
}

/** 手元の監視アプリが動いているか（/login が 200）。down = 起動していない */
export async function probe(ctx) {
  let res;
  try {
    // 開発サーバーは初回の要求でコンパイルするため、待ちを長めにする
    res = await ctx.http("監視アプリ", `${LOCAL_URL}/login`, { raw: true, timeoutMs: 90_000, headers: { Accept: "text/html" } });
  } catch (e) {
    if (e.status === 0) return "down";
    throw e;
  }
  await res.body?.cancel();
  if (res.status === 200 || (res.status >= 300 && res.status < 400)) return "up";
  throw new Error(`監視アプリの /login が HTTP ${res.status} を返した。dev サーバーのログを見る（control-plane の設定不正は画面に出るが、ログイン用 DB を開けないと 500 になる）`);
}

/**
 * 起動中の監視アプリが Google ログインを始められるか。POST /api/auth/sign-in/social が返す Google の認可 URL を読み、
 * hd（Workspace のドメイン）とリダイレクト URI（<BETTER_AUTH_URL>/api/auth/callback/google）を確かめる。ログインそのものはしない
 */
export async function verifyGoogle(ctx, publicUrl, domain) {
  let body;
  try {
    body = await ctx.http("監視アプリの Google ログインの確認", `${LOCAL_URL}/api/auth/sign-in/social`, {
      method: "POST",
      headers: { Origin: new URL(publicUrl).origin },
      json: { provider: "google", callbackURL: "/", disableRedirect: true },
    });
  } catch (e) {
    if (e.status === 403) throw new Error(`監視アプリが ${new URL(publicUrl).origin} を信頼していない。起動中の dev サーバーが古い BETTER_AUTH_URL を持っている可能性がある（dev サーバーを起動し直す）`);
    if (e.status === 404 || e.status === 400) return { ok: false, reason: "起動中の dev サーバーが Google の資格情報を読み込んでいない（環境変数を書いた後に dev サーバーを起動し直していない）" };
    throw e;
  }
  if (typeof body?.url !== "string") return { ok: false, reason: "応答に Google の認可 URL が無い" };
  const url = new URL(body.url);
  const redirect = url.searchParams.get("redirect_uri");
  const expected = `${publicUrl}/api/auth/callback/google`;
  if (url.hostname !== "accounts.google.com") return { ok: false, reason: `認可 URL が Google ではない（${url.hostname}）` };
  if (url.searchParams.get("hd") !== domain) return { ok: false, reason: `認可 URL の hd が ${domain} ではない` };
  if (redirect !== expected) return { ok: false, reason: `リダイレクト URI が ${redirect}（期待: ${expected}。BETTER_AUTH_URL とブラウザで開く URL をそろえ、dev サーバーを起動し直す）` };
  return { ok: true, redirect };
}

export function validateGroups(values) {
  for (const [label, keys] of Object.entries(GROUPS)) {
    const set = keys.filter((k) => values[k]);
    if (set.length > 0 && set.length < keys.length) {
      throw new Error(`${label} の設定が中途半端。1 つでも設定したら全部要る（足りないキー: ${keys.filter((k) => !values[k]).join("・")}）。設定ファイルに足すか、全部消す`);
    }
  }
}

function googleClientSteps(publicUrl) {
  return [
    "Google Cloud Console（comegin.com の Workspace の管理者）で、Google Auth Platform → Branding が未設定なら Get started（Audience は Internal）",
    "Google Auth Platform → Clients → Create Client。Application type は Web application、Name は comegin-control-dev",
    `Authorized redirect URIs → Add URI に ${publicUrl}/api/auth/callback/google を入れて Create`,
    "表示されたクライアント ID とシークレットを ~/.config/comegin/setup/dev.conf に CONTROL_GOOGLE_CLIENT_ID=… と CONTROL_GOOGLE_CLIENT_SECRET=… として書く（chmod 600）。admin-auth と同じクライアントを使うなら、そのクライアントにこのリダイレクト URI を足し、GOOGLE_CLIENT_ID・GOOGLE_CLIENT_SECRET に書いてもよい",
    "同じコマンドを実行し直す（手順は setup/manual-steps.md の 7.2 にもある）",
  ];
}

export async function check(ctx) {
  const dir = dirOf(ctx);
  const notes = [];
  let ok = true;
  const mark = (cond, good, bad) => {
    notes.push(cond ? good : bad);
    if (!cond) ok = false;
  };
  mark(existsSync(join(planeDirOf(ctx), "dist/index.js")), "control-plane のビルド済み（dist/）", "control-plane が未ビルド（control-plane モジュール）");
  mark(existsSync(join(dir, "node_modules")), "依存は導入済み", "依存が未導入（pnpm install）");

  const envPath = envPathOf(ctx);
  if (!existsSync(envPath)) {
    notes.push("環境変数ファイル（.env）がまだ無い");
    return { ok: false, notes };
  }
  mark((statSync(envPath).mode & 0o077) === 0, "環境変数ファイルの権限は 600 系", "環境変数ファイルがほかのユーザーにも読める（chmod 600）");
  const env = ctx.readEnvFile(envPath); // 表示するのはキー名と URL だけ。秘密値は出さない
  const need = ["BETTER_AUTH_SECRET", "CONTROL_MAIN_CHECKOUT", "CONTROL_WORKTREE", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "CONTROL_ADMIN_EMAILS"];
  const missing = need.filter((k) => !env[k]);
  mark(missing.length === 0, `環境変数ファイルに ${need.join("・")} がある`, `環境変数ファイルに無いキー: ${missing.join("・")}`);
  if (!env.ANTHROPIC_API_KEY) notes.push("ANTHROPIC_API_KEY が空（エージェントの起動は skipped になる。画面からの手動の指示も動かない）");
  if (env.CONTROL_WORKTREE_SYNC !== "false") {
    notes.push("CONTROL_WORKTREE_SYNC が false でない（開発では false にする。cycle-open を手で起動すると作業場を origin/main に合わせうる。名前のあるブランチにいる作業場は合わせない）");
  }
  try {
    validateGroups(env);
  } catch (e) {
    mark(false, "", e.message);
  }
  // 音声 BI は任意の機能。無ければ /voice が「環境変数が設定されていません」を出すだけ（止めない）
  const livekitMissing = Object.keys(DEV_LIVEKIT).filter((k) => !env[k]);
  if (livekitMissing.length) notes.push(`音声 BI（/voice）の環境変数が無い: ${livekitMissing.join("・")}（このモジュールを apply すると開発の SFU の値が入る）`);
  else notes.push(`音声 BI（/voice）の SFU: ${env.LIVEKIT_URL}（開発の SFU は cd backend/livekit-system && docker compose up -d）`);
  // キャンペーンの動画（任意の機能。止めない）。キーの値は出さない
  if (!env.GEMINI_API_KEY) notes.push("! GEMINI_API_KEY が空（キャンペーンの動画の BGM が作られず、campaign-video-render は skipped になる。開発では空でよい）");
  else if (!env.GEMINI_API_KEY.startsWith("AIza")) notes.push("! GEMINI_API_KEY が AIza で始まらない（Gemini API のキーの形ではない可能性がある）");
  const videoTools = await videoToolFindings({ ...ctx, conf: { ...ctx.conf, ...pick(env, VIDEO_KEYS) } });
  for (const w of videoTools.warns) notes.push(`! 動画の書き出し: ${w}`);
  for (const h of videoTools.hints) notes.push(`! 動画の書き出し（参考）: ${h}`);
  notes.push(...videoTools.notes);

  const publicUrl = publicUrlOf(env);
  notes.push(`ブラウザで開く URL（BETTER_AUTH_URL）: ${publicUrl}`);
  const state = await probe(ctx).catch((e) => {
    mark(false, "", e.message);
    return null;
  });
  if (state === "down") mark(false, "", `監視アプリが起動していない（${LOCAL_URL}）。cd ${dir} && pnpm dev`);
  else if (state === "up") notes.push(`監視アプリは起動している（${LOCAL_URL}）`);
  if (state === "up" && env.GOOGLE_CLIENT_ID) {
    const r = await verifyGoogle(ctx, publicUrl, env.GOOGLE_HOSTED_DOMAIN || DEFAULT_HOSTED_DOMAIN).catch((e) => ({ ok: false, reason: e.message }));
    mark(r.ok, `Google ログインを始められる（リダイレクト URI ${r.redirect}）`, `Google ログインの確認: ${r.reason}`);
  }
  return { ok, notes };
}

export async function apply(ctx) {
  const dir = dirOf(ctx);
  const envPath = envPathOf(ctx);

  if (!existsSync(join(planeDirOf(ctx), "dist/index.js"))) {
    throw new Error("control-plane が未ビルド（dist/ が無い）。先に control-plane モジュールを実行する: node setup/setup.mjs --target dev --only control-plane");
  }
  await ensureTooling(ctx);

  // 1. 環境変数ファイル。BETTER_AUTH_SECRET の生成と既定値は既存の dev/init-env.sh に任せる（冪等。値は表示しない）
  await ctx.run("bash", ["dev/init-env.sh"], { cwd: dir });
  const env = ctx.readEnvFile(envPath);

  const main = env.CONTROL_MAIN_CHECKOUT || ctx.value("CONTROL_MAIN_CHECKOUT");
  if (!main) {
    throw new Error(
      "CONTROL_MAIN_CHECKOUT が無い。承認済み main の別チェックアウト（絶対パス）が要る。エージェント定義と ops/ はここから読む（ADR-18）。" +
        "例: git fetch origin && git worktree add --detach ~/ComeGin/main-checkout origin/main を人が実行し（ローカルの main ではなく origin/main。ローカルの main は遅れていることがある）、~/.config/comegin/setup/dev.conf に CONTROL_MAIN_CHECKOUT=<そのパス> と書いて再実行する（setup/manual-steps.md の 6 節）",
    );
  }
  if (!main.startsWith("/")) throw new Error("CONTROL_MAIN_CHECKOUT は絶対パスにする");
  if (!existsSync(join(main, REGISTRY))) {
    // よくある原因: ローカルの main（遅れていることがある）から作った。git の状態は人が変える（setup は git を書き換えない）
    throw new Error(
      `CONTROL_MAIN_CHECKOUT（${main}）に ${REGISTRY} が無い。古いコミット（ローカルの main など）を指していないか確かめる。` +
        `直し方: git fetch origin && git -C ${main} checkout --detach origin/main を人が実行してから、続きから実行する（setup/manual-steps.md の 6 節）`,
    );
  }
  const worktree = env.CONTROL_WORKTREE || ctx.value("CONTROL_WORKTREE") || ctx.REPO;
  // 承認済みの main の別チェックアウトの作り方（setup/manual-steps.md の 6 節）。2 つの確認で共通
  const separateCheckoutSteps = (fix) => [
    `人が自分の端末で、別のチェックアウトを作る（setup は git を書き換えない）: git -C ${ctx.REPO} fetch origin && git -C ${ctx.REPO} worktree add --detach ~/ComeGin/main-checkout origin/main（既にあれば git -C ~/ComeGin/main-checkout checkout --detach origin/main）`,
    fix,
    "同じコマンドを実行し直す（setup/manual-steps.md の 6 節）。分離が働かないのを承知で、このまま進めると判断したときだけ yes",
  ];
  if (realpathSync(main) === realpathSync(worktree)) {
    await ctx.confirm(
      "main-checkout-same",
      "CONTROL_MAIN_CHECKOUT と CONTROL_WORKTREE が同じ場所。作業ツリーで書き換えた定義が次の実行に効いてしまう（ADR-18 の分離が働かない）。別のチェックアウトにする",
      separateCheckoutSteps(`~/.config/comegin/setup/dev.conf の CONTROL_MAIN_CHECKOUT を上のチェックアウトの絶対パスにする。CONTROL_WORKTREE を書いているなら、それとは別の場所にする（書いていなければ開発のリポジトリ ${ctx.REPO} が使われる）`),
    );
  }
  // 開発のリポジトリ（ctx.REPO）・main のチェックアウト・エージェント専用の作業場（CONTROL_WORKTREE。本番は 3 本目を使う。setup/manual-steps.md の 6.2）は互いに別の場所。
  // 開発では CONTROL_WORKTREE が開発のリポジトリ自身でもよい（既定。定期実行は動かさない）ので、そこは確かめない
  if (realpathSync(main) !== realpathSync(worktree) && realpathSync(main) === realpathSync(ctx.REPO)) {
    await ctx.confirm(
      "main-checkout-repo",
      "CONTROL_MAIN_CHECKOUT が開発のリポジトリ（作業ツリー）と同じ場所。承認済み main の別チェックアウトにする（ADR-18）",
      separateCheckoutSteps("~/.config/comegin/setup/dev.conf の CONTROL_MAIN_CHECKOUT を上のチェックアウトの絶対パスにする（エディタで）"),
    );
  }

  // 開発の作業場の既定は開発のリポジトリそのものなので、cycle-open を手で起動しても origin/main に合わせない（Ruling 34）。
  // 空のときだけ書く（設定で true を明示したとき・既に値があるときはそのまま）
  const values = { CONTROL_MAIN_CHECKOUT: main, CONTROL_WORKTREE: worktree, CONTROL_WORKTREE_SYNC: ctx.conf.CONTROL_WORKTREE_SYNC || "false" };
  for (const k of OPTIONAL_KEYS) if (ctx.conf[k]) values[k] = ctx.conf[k];
  // 音声 BI（/voice）。開発の SFU の固定値。既に値がある項目は変えない（writeEnvFile の onlyIfEmpty）
  Object.assign(values, DEV_LIVEKIT);
  // 誤った書き込みの突き合わせ: 設定に無ければ、chatwoot モジュールの状態（エージェント専用ユーザー）から全部そろうときだけ埋める
  const miswrite = {
    MISWRITE_CHATWOOT_BASE_URL: ctx.conf.CHATWOOT_BASE_URL || "http://127.0.0.1:3100",
    MISWRITE_CHATWOOT_ACCOUNT_ID: ctx.state.get("CHATWOOT_ACCOUNT_ID"),
    MISWRITE_CHATWOOT_API_TOKEN: ctx.state.get("CHATWOOT_AGENT_TOKEN"),
    MISWRITE_AGENT_USER_ID: ctx.state.get("CHATWOOT_AGENT_USER_ID"),
  };
  if (Object.values(miswrite).every(Boolean)) {
    for (const [k, v] of Object.entries(miswrite)) values[k] ??= String(v);
  }
  // ログインを許すメール。環境変数ファイルで空なら管理者のメールアドレス（設定で明示したときは下の override で書き換える）
  values.CONTROL_ADMIN_EMAILS = ctx.require("ADMIN_EMAIL", "~/.config/comegin/setup/dev.conf に ADMIN_EMAIL=<管理者のメールアドレス> を書く");
  validateGroups({ ...env, ...values });
  // 送信の認証情報は CONTROL_MAUTIC_URL（読み取りの組と共用）が要る。無いまま書くと監視アプリが起動時に例外にするので書かない
  const publishWithoutUrl = !env.CONTROL_MAUTIC_URL && GROUPS["Mautic の送信"].some((k) => values[k]);
  if (publishWithoutUrl) for (const k of GROUPS["Mautic の送信"]) delete values[k];

  const changed = ctx.writeEnvFile(envPath, values, { template: join(dir, ".env.example") });
  // 設定で明示した値は、既にある値より優先して書き換える（ブラウザで開く URL・Google の資格情報・許可リスト）
  const override = { ...(googleFromConf(ctx) ?? {}) };
  if (ctx.conf.CONTROL_ADMIN_EMAILS) override.CONTROL_ADMIN_EMAILS = ctx.conf.CONTROL_ADMIN_EMAILS;
  if (ctx.conf.CONTROL_PUBLIC_URL) override.BETTER_AUTH_URL = ctx.conf.CONTROL_PUBLIC_URL.replace(/\/+$/, "");
  // email-optin のセグメントの ID は、開発の Mautic を作り直すと変わるので毎回写し直す（mautic モジュールの状態。dev.conf の指定が優先）
  const segment = ctx.conf.CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID || ctx.state.get("MAUTIC_SEGMENT_ID_EMAIL_OPTIN");
  if (segment) override.CONTROL_MAUTIC_EMAIL_OPTIN_SEGMENT_ID = String(segment);
  changed.push(...ctx.writeEnvFile(envPath, override, { onlyIfEmpty: false }));
  ctx.log(`${envPath} を用意した（600。今回書いたキー: ${changed.join("・") || "なし"}）`);

  if (publishWithoutUrl)
    await ctx.confirm("mautic-publish-url", "CONTROL_MAUTIC_URL が無いので、Mautic の送信の認証情報を書いていない（campaign-send は送らない）", [
      `${envPath} に CONTROL_MAUTIC_URL・CONTROL_MAUTIC_CLIENT_ID・CONTROL_MAUTIC_CLIENT_SECRET（開発の Mautic の読み取りの組。3 つで 1 組）をエディタで書く`,
      "同じコマンドを実行し直す（送信の認証情報が dev.conf から写る）。開発で送信を使わないと判断したときだけ、書かずに yes",
    ]);
  const written = ctx.readEnvFile(envPath);
  const publicUrl = publicUrlOf(written);
  const domain = written.GOOGLE_HOSTED_DOMAIN || DEFAULT_HOSTED_DOMAIN;
  if (!written.ANTHROPIC_API_KEY)
    await ctx.confirm("anthropic-key", "ANTHROPIC_API_KEY が空。エージェントの起動は skipped になる", [
      "Claude Console（https://platform.claude.com）→ Settings → API keys → Create Key で開発用のキーを作る（名前は例 comegin-dev-control。表示は作ったときだけ）",
      "~/.config/comegin/setup/dev.conf にエディタで ANTHROPIC_API_KEY=<キー> を書く（chmod 600。echo で書かない）",
      "同じコマンドを実行し直す（環境変数ファイルに写る。dev サーバーが動いていれば起動し直す）。setup/manual-steps.md の 7.3",
      "開発でエージェントを動かさない（skipped のままでよい）と判断したときだけ、書かずに yes",
    ]);
  // キャンペーンの動画（任意の機能。2026-12-25）。キーと道具がそろわなければ手順を出して yes を待つ（本番の next-js-prod と同じ流儀）
  const videoWarns = [];
  if (!written.GEMINI_API_KEY) videoWarns.push("GEMINI_API_KEY が空。BGM が作られず、campaign-video-render は skipped になる");
  else if (!written.GEMINI_API_KEY.startsWith("AIza")) videoWarns.push("GEMINI_API_KEY が AIza で始まらない（Gemini API のキーの形ではない可能性がある）");
  const videoTools = await videoToolFindings({ ...ctx, conf: { ...ctx.conf, ...pick(written, VIDEO_KEYS) } });
  for (const h of videoTools.hints) ctx.log(`! 動画の書き出し（参考）: ${h}`);
  for (const n of videoTools.notes) ctx.log(n);
  if (videoWarns.length || videoTools.warns.length)
    await ctx.confirm("video-render-optional", `キャンペーンの動画（campaign-video-render）の準備がそろっていない: ${[...videoWarns, ...videoTools.warns].join("／")}`, [
      "Gemini API のキー: Google AI Studio で作り、~/.config/comegin/setup/dev.conf にエディタで GEMINI_API_KEY=<キー> を書く（chmod 600。echo で書かない）。setup/manual-steps.md の 7.12",
      ...(videoTools.warns.length ? videoRenderSteps(videoTools.warns).slice(0, -1) : []),
      "同じコマンドを実行し直す。開発でキャンペーンの動画を作らない（skipped のままでよい）と判断したときだけ、入れずに yes",
    ]);
  const outside = written.CONTROL_ADMIN_EMAILS.split(",").map((s) => s.trim()).filter((s) => s && !s.toLowerCase().endsWith(`@${domain}`));
  if (outside.length)
    await ctx.confirm("admin-emails-domain", `許可リストに ${domain} 以外のメールがある（${outside.length} 件）。Google の hd の検査で通らない`, [
      `~/.config/comegin/setup/dev.conf の CONTROL_ADMIN_EMAILS（無ければ ADMIN_EMAIL）を、@${domain} のアドレスだけのカンマ区切りにする（エディタで）`,
      `ほかのドメインの人を入れたいなら、GOOGLE_HOSTED_DOMAIN（今は ${domain}）を変えることになる。Workspace の外の人を入れない設計（ADR-23）なので、変える前に人が判断する`,
      "同じコマンドを実行し直す（設定で明示した CONTROL_ADMIN_EMAILS は環境変数ファイルに上書きされる）。そのアドレスがログインできないのを承知で進めるときだけ yes",
    ]);

  // 2. 依存の導入（control-plane は link: で dist/ を読む）
  ctx.log("pnpm install（lockfile 固定）");
  await ctx.run("pnpm", ["install", "--frozen-lockfile"], { cwd: dir });

  // 3. Google ログイン。資格情報（OAuth クライアント）は人が Google Cloud Console で作る
  if (!written.GOOGLE_CLIENT_ID || !written.GOOGLE_CLIENT_SECRET) {
    ctx.manual("google-client", "監視アプリの Google ログイン用の OAuth クライアントを作る", googleClientSteps(publicUrl));
  }

  const startSteps = (why) => [
    `${why}: 別のターミナルで cd ${dir} && pnpm dev（127.0.0.1:3200 にだけ開く。常駐させるのでこのスクリプトは起動しない。動いていれば Ctrl+C で止めてから起動し直す）`,
    "初回は画面のコンパイルに時間がかかる。Ready と出たら次へ",
    "同じコマンドを実行し直す（環境変数や依存は済んでいるので飛ばされる）",
  ];
  if ((await probe(ctx)) === "down") ctx.manual("start-app", `監視アプリを起動する（${LOCAL_URL}）`, startSteps("起動する"));
  const google = await verifyGoogle(ctx, publicUrl, domain);
  if (!google.ok) {
    if (changed.length > 0) ctx.manual("restart-app", "監視アプリを起動し直す（環境変数を書き換えたため）", startSteps(`起動し直す（${google.reason}）`));
    throw new Error(`監視アプリの Google ログインを始められない: ${google.reason}`);
  }
  ctx.log(`Google ログインを始められることを確かめた（hd ${domain}、リダイレクト URI ${google.redirect}）`);
  if (changed.length > 0) ctx.log("環境変数を書き換えた。起動中の dev サーバーが古い値で動いていないか、ログインで確かめる（おかしければ起動し直す）");
  ctx.log(`ログイン: ${publicUrl}/login を開き「Google でログイン」。通るのは ${domain} のアカウントで、CONTROL_ADMIN_EMAILS にあるメールだけ（ユーザーは初回のログインで作られる）`);
  ctx.log("定期実行は CONTROL_SCHEDULER_ENABLED=false のまま（手動の起動・ハートビート・写しの再送は動く）");
}
