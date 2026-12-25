// 動画の書き出し（builtin campaign-video-render。2026-12-25）に要るホストの道具の確認。setup の next-js（開発）と next-js-prod（本番）が使う。
// 書き出しは docker の --network none でしか行わない（.superpowers/sdd/2026-12-25-welfare-campaign/contract.md の 6・7 節）。
// どれも任意の機能なので止めない（CONTROL_VIDEO_RENDER_DOCKER=true のときの docker・イメージ・GSAP・docker グループだけ警告、ほかは参考）。秘密値は扱わない。
// prod/index.mjs は ../index.mjs を読み込むので、両方が使うものはここに置く（../index.mjs から prod/index.mjs を読むと循環する）
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** 書き出しのイメージの既定（backend/control-plane/src/config.ts の DEFAULT_VIDEO_RENDER_IMAGE と同じ。hyperframes の版を上げたら合わせる） */
export const DEFAULT_VIDEO_RENDER_IMAGE = "comegin-video-render:0.10.59";
export const VIDEO_RENDER_MANUAL = "setup/manual-steps.md の 7.13（hyperframes の CLI・Chrome・ffmpeg・docker と書き出しのイメージ）";
const UNIT = "comegin-control";
/** 派生のイメージの作り方（リポジトリのルートで。onprem/video-render/Dockerfile。上流の hyperframes-renderer を作った後） */
const DERIVED_BUILD = "docker build --pull=false --network none -t comegin-video-render:0.10.59 onprem/video-render（リポジトリのルートで）";
/** イメージの中の、hyperframes が同梱する GSAP（backend/control-plane/src/builtin/campaign-video-render.ts の GSAP_IN_IMAGE と同じ。hyperframes 0.10.59 は gsap 3.15.0） */
const GSAP_IN_IMAGE = "/usr/local/lib/node_modules/hyperframes/dist/vendor/npm/gsap@3.15.0/dist/gsap.min.js";

/** 動画の書き出しの道具の入れ方（manual-steps の 7.13 の要約。apply の confirm と設定の状況の手順に出す） */
export function videoRenderSteps(problems) {
  return [
    ...problems.map((p) => `いまの状態: ${p}`),
    `手順の全体: ${VIDEO_RENDER_MANUAL}。書き出しは docker の --network none でしか行わない（エージェントが書いた HTML と JS を Chrome で動かすため。localhost の無認証の OpenSEO の /mcp などに届かせない）`,
    "hyperframes の CLI: pnpm add -g hyperframes@<イメージのタグと同じ版>。pnpm 11 は $PNPM_HOME/bin（既定 ~/.local/share/pnpm/bin）に置くので、~/.bashrc などで PATH に $PNPM_HOME/bin を足す（端末を開き直して command -v hyperframes で確かめる）",
    "Chrome: hyperframes browser ensure。ffmpeg と ffprobe: sudo apt install ffmpeg。まとめて hyperframes doctor で確かめる（Chrome・FFmpeg・FFprobe が ✓。whisper・TTS・MusicGen は使わないので ✗ のままでよい）",
    "docker: sudo apt install docker.io（デーモンが動いていること）。書き出しのイメージ（既定 comegin-video-render:<CLI の版>）は 2 段で作る。上流の hyperframes-renderer:<CLI の版> はネットワークのある build が要るので、人が信頼できる見本のプロジェクト（hyperframes の雛形）で 1 回だけ作る: cd \"$(mktemp -d)\" && hyperframes init sample --example blank --non-interactive --skip-skills && hyperframes render --docker sample。続けてリポジトリのルートで、root 以外の uid で書き出せる派生を作る: docker build --pull=false --network none -t comegin-video-render:0.10.59 onprem/video-render（作った後は docker image inspect <イメージ> で確かめる。CLI の版を上げたら両方作り直し、CONTROL_VIDEO_RENDER_IMAGE も合わせる）",
    "監視アプリから書き出させる（CONTROL_VIDEO_RENDER_DOCKER=true）のは任意。**ユニットの User を docker グループに入れることになり、docker グループは root 相当**（監視アプリが乗っ取られるとホストを握られる）。既定（false）のままなら、campaign-video-render は人が端末で実行する docker run のコマンドを結果に出す",
    "（推奨）hyperframes のテレメトリを止める: ~/.bashrc に export HYPERFRAMES_NO_TELEMETRY=1（hyperframes telemetry disable でもよい）。書き出しの中はネットワークなしなので送られないが、端末で doctor やイメージの作成をするときに送られる。止めるかどうかは人が決める",
    "同じコマンドを実行し直す。キャンペーンの動画をまだ作らない（campaign-video-render を使わない）と判断したときだけ、入れずに yes",
  ];
}

/**
 * 動画の書き出し（builtin campaign-video-render。2026-12-25）に要るホストの道具を確かめる。止めない（任意の機能。check と apply で同じ）。
 * 方式（control-plane-dev の決定。取り決めの 7 節）: CONTROL_VIDEO_RENDER_DOCKER=true のときだけ、監視アプリが docker run --rm --network none --cap-drop ALL で
 * イメージ（既定 comegin-video-render:0.10.59。onprem/video-render の派生）を動かす。false（既定）・docker 無し・イメージ無しなら書き出さず、人が端末で実行するコマンドを結果に出す。
 * そのため警告（warns）にするのは true のときの docker・イメージ・ユニットの User の docker グループ・ユニットの PATH だけ。
 * false のときの docker・イメージと、イメージを作る道具（hyperframes の CLI・doctor〈Chrome・FFmpeg・FFprobe〉）は参考（hints。止めず、yes も待たない）。
 * 返す: warns（警告の文）・hints（参考の文）・notes（通ったことの文）。秘密値は扱わない
 */
export async function videoToolFindings(ctx) {
  const c = ctx.conf;
  const image = c.CONTROL_VIDEO_RENDER_IMAGE || DEFAULT_VIDEO_RENDER_IMAGE;
  const dockerMode = c.CONTROL_VIDEO_RENDER_DOCKER === "true";
  const warns = [];
  const hints = [];
  const notes = [];
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  const asUser = uid === undefined || gid === undefined ? [] : ["--user", `${uid}:${gid}`];
  const quiet = { HYPERFRAMES_NO_TELEMETRY: "1" }; // setup が呼ぶときは送らない（人の端末の設定は変えない）
  const out = async (cmd, args, opts = {}) => {
    try {
      return (await ctx.run(cmd, args, { timeoutMs: 30_000, ...opts })).trim();
    } catch {
      return null;
    }
  };

  // docker とイメージ。true なら警告、false なら参考（人が端末で実行するコマンドも同じイメージを docker run --network none で動かす）
  const dockerIssue = (text) => (dockerMode ? warns : hints).push(dockerMode ? text : `${text}（CONTROL_VIDEO_RENDER_DOCKER が false なので、人が端末で書き出すときに要る）`);
  if (!(await ctx.commandExists("docker"))) dockerIssue("docker が無い（書き出しは docker の --network none でしか行わない。sudo apt install docker.io）");
  else if ((await out("docker", ["version", "--format", "{{.Server.Version}}"])) === null) dockerIssue("docker のデーモンに届かない（止まっているか、この端末のユーザーが docker を使えない）");
  else if ((await out("docker", ["image", "inspect", "--format", "{{.Id}}", image])) === null) dockerIssue(`書き出しのイメージ ${image} が無い（人が 1 回作る。信頼できる見本のプロジェクトで hyperframes render --docker を 1 回〈上流の hyperframes-renderer〉→ ${DERIVED_BUILD}。${VIDEO_RENDER_MANUAL}）`);
  // イメージの中に hyperframes が同梱する GSAP があるか（無いと hyperframes が CDN に書き換え、ネットワークなしでは動かない）。
  // パスと取り出し方は backend/control-plane/src/builtin/campaign-video-render.ts の GSAP_IN_IMAGE と同じ（hyperframes の版を上げたら合わせる）
  // campaign-video-render と同じく、この端末の uid:gid・読み取り専用のルートで動かして確かめる
  else if ((await out("docker", ["run", "--rm", "--pull", "never", "--network", "none", ...asUser, "--read-only", "--entrypoint", "cat", image, GSAP_IN_IMAGE], { timeoutMs: 60_000 })) === null) dockerIssue(`書き出しのイメージ ${image} の中に GSAP（${GSAP_IN_IMAGE}）が無い（hyperframes の版とイメージが合っていない。CLI の版でイメージを作り直す。${VIDEO_RENDER_MANUAL}）`);
  // 上流のイメージは Chrome を 0700 の /root の下に置く。root 以外の uid から読めなければ、派生（onprem/video-render）でない
  else if ((await out("docker", ["run", "--rm", "--pull", "never", "--network", "none", ...asUser, "--read-only", "--entrypoint", "sh", image, "-c", "test -x /root && test -r /root/.cache && test -x /root/.cache"], { timeoutMs: 60_000 })) === null) dockerIssue(`書き出しのイメージ ${image} の /root を root 以外の uid から読めない（上流の hyperframes-renderer のままで、書き出しの Chrome を起動できない。${DERIVED_BUILD} で派生を作り、CONTROL_VIDEO_RENDER_IMAGE をそれにする）`);
  else notes.push(`書き出しのイメージ ${image} があり、中に GSAP があって、root 以外の uid から Chrome の置き場を読める`);

  // 監視アプリから書き出させるとき: ユニットの User が docker を使えて、ユニットの PATH に docker がある
  if (dockerMode) {
    const show = async (prop) => (await out("systemctl", ["show", "-p", prop, "--value", UNIT], { timeoutMs: 10_000 })) ?? "";
    const user = (await show("User")) || "root";
    const unitPath = (await show("Environment")).split(/\s+/).find((e) => e.startsWith("PATH="))?.slice(5);
    const groups = (await out("id", ["-nG", user])) ?? "";
    if (user !== "root" && !groups.split(/\s+/).includes("docker")) warns.push(`CONTROL_VIDEO_RENDER_DOCKER=true なのに、ユニット ${UNIT} の User（${user}）が docker グループに入っていない（入れると root 相当になる。入れないなら false に戻す）`);
    if (unitPath && (await out("sh", ["-c", "command -v docker"], { env: { PATH: unitPath }, inheritEnv: false })) === null) warns.push(`ユニット ${UNIT} の PATH（Environment=PATH）に docker が無い（onprem/systemd/comegin-control.service の PATH に docker の場所を足す）`);
  }

  // イメージを作る道具（参考）。pnpm 11 は $PNPM_HOME/bin に置くので、PATH に無いだけのことが多い
  const cliVersion = (await ctx.commandExists("hyperframes")) ? await out("hyperframes", ["--version"], { env: quiet }) : null;
  if (!cliVersion) {
    const pnpmBin = join(process.env.PNPM_HOME || join(homedir(), ".local/share/pnpm"), "bin");
    hints.push(existsSync(join(pnpmBin, "hyperframes"))
      ? `hyperframes の CLI が PATH に無い（${pnpmBin} にはある。pnpm 11 は $PNPM_HOME/bin を PATH に足す。イメージを作るときに要る）`
      : "hyperframes の CLI が無い（pnpm add -g hyperframes@<イメージのタグの版>。イメージを作るときに要る）");
  } else {
    const version = cliVersion.match(/\d+\.\d+\.\d+/)?.[0];
    notes.push(`hyperframes の CLI ${version ?? cliVersion}`);
    const tag = image.match(/:(\d+\.\d+\.\d+)(?:-arm64)?(?:@|$)/)?.[1];
    if (version && tag && version !== tag) hints.push(`hyperframes の CLI の版（${version}）が書き出しのイメージ ${image} の版と違う（render --docker が作るのは CLI の版のイメージ。版をそろえるか、CONTROL_VIDEO_RENDER_IMAGE を合わせる）`);
    // Chrome・ffmpeg・ffprobe などは doctor にまとめて聞く（任意〈optional〉の項目は見ない。whisper・TTS・MusicGen は使わない）
    const text = await out("hyperframes", ["doctor", "--json"], { env: quiet, timeoutMs: 120_000 });
    let doctor = null;
    try {
      doctor = text ? JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) : null;
    } catch {
      doctor = null;
    }
    if (!doctor?.checks) hints.push("hyperframes doctor の結果を読めない（端末で hyperframes doctor を実行して見る）");
    else {
      const failed = doctor.checks.filter((k) => k.ok === false && !k.optional);
      for (const k of failed) hints.push(`hyperframes doctor の ${k.name} が ✗（${String(k.detail ?? "").slice(0, 160)}${k.hint ? `。${String(k.hint).slice(0, 160)}` : ""}）`);
      if (!failed.length) notes.push("hyperframes doctor の必須の項目（Chrome・FFmpeg・FFprobe など）は ✓");
    }
  }
  if (process.env.HYPERFRAMES_NO_TELEMETRY !== "1") hints.push("（推奨）この端末では HYPERFRAMES_NO_TELEMETRY=1 が無い。hyperframes を端末で使うと利用の記録が送られる。止めるかどうかは人が決める（setup/manual-steps.md の 7.13）");
  return { warns, hints, notes };
}
