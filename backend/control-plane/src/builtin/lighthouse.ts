// Lighthouse CI の実行（builtin `lighthouse`）。子プロセスの起動と結果の写しは checkout-job.ts の共通部品を使う
// （安全のための設計もそこに書いてある）。
//
// この builtin に固有のこと:
//   - 配信されるのも承認済み main なので、計測の対象としても main が正しい（記事の中身は本番の Strapi から読む）。
//   - env は PATH・HOME・npm_config_ignore_scripts・SITE_URL（設定されていれば）だけ。
//   - 本番の Strapi の公開記事が 0 件なら、ビルドの前に skipped にする（ビルドが記事 0 件で止まるため。2026-12-27）。
//   - 結果の JSON を作業ツリー側の .lighthouse/ に写す。seo-auditor は作業ツリーの中しか読めない。
import { join } from "node:path";
import type { BuiltinHandler, RunResult } from "../context.js";
import { VERDANT_VIRGO_DIR } from "../constants/paths.js";
import {
  childEnv,
  copyResults,
  exists,
  hasNoPublishedArticles,
  logChildFailure,
  NO_PUBLISHED_ARTICLES,
  NO_PUBLISHED_ARTICLES_HINT,
  runPnpmScript,
  withCheckoutBuildLease,
  withChildHome,
} from "./checkout-job.js";

const SCRIPT = "lh";
const RESULT_DIR = ".lighthouse";
/**
 * 写してよいファイル名（結果の JSON と manifest.json だけ。.report.html は写さない）。
 * LHCI の upload.target: filesystem は `<host>-<path>-<日時>.report.json` の名前で出す（lighthouserc.cjs）。
 * seo-auditor は manifest の jsonPath のファイル名で作業ツリーの .report.json を読むので、これを写さないと
 * fetchTime を確かめられず E-12 が invalid_response になり、proposal-writer の検査 8 で起票が止まる（2026-11-16）。
 */
const RESULT_FILE = /^(?:lhr-[\w.-]+|[\w.-]+\.report|manifest)\.json$/;

/** 子プロセスの env。許可リスト。 */
export function lighthouseEnv(home: string, siteUrl: string | null): NodeJS.ProcessEnv {
  return childEnv(home, siteUrl);
}

export const lighthouse: BuiltinHandler = async ({ ctx, runId, signal, timeoutSec }): Promise<RunResult> => {
  const { config } = ctx;
  const cwd = join(config.mainCheckout, VERDANT_VIRGO_DIR);
  if (!(await exists(join(cwd, "node_modules")))) {
    return {
      outcome: "skipped",
      summary: "Lighthouse CI を見送った（dependencies not installed。main のチェックアウトで pnpm install が要る）",
      targetIds: [],
      skipReason: "dependencies not installed",
    };
  }
  // 公開記事が 0 件ならビルドが止まる（DD-05 の 1.2）ので、失敗にせず見送る（2026-12-27）
  if (await hasNoPublishedArticles(config.strapi, signal, "lighthouse", runId)) {
    return {
      outcome: "skipped",
      summary: `Lighthouse CI を見送った（${NO_PUBLISHED_ARTICLES_HINT}）`,
      targetIds: [],
      skipReason: NO_PUBLISHED_ARTICLES,
    };
  }

  return withCheckoutBuildLease(ctx.leases, runId, timeoutSec, async () => {
    const startedAt = Date.now();
    const run = await withChildHome(config.agentHome, "comegin-lighthouse-", (home) =>
      runPnpmScript({ cwd, script: SCRIPT, env: lighthouseEnv(home, config.siteUrl), timeoutSec, signal }),
    );

    if (run.code !== 0) {
      logChildFailure("lighthouse", SCRIPT, run, runId);
      return {
        outcome: "failure",
        summary: run.timedOut ? "Lighthouse CI がタイムアウトした" : `Lighthouse CI が終了コード ${run.code} で失敗した`,
        targetIds: [],
        failureClass: run.timedOut || signal.aborted ? "timeout" : run.code === -1 ? "unreachable" : "invalid_response",
      };
    }

    // 結果を作業ツリー側へ写す（seo-auditor は作業ツリーの中しか読めない）
    const copied = await copyResults(join(cwd, RESULT_DIR), join(config.worktree, VERDANT_VIRGO_DIR, RESULT_DIR), startedAt, {
      accept: RESULT_FILE,
      alwaysFresh: (name) => name === "manifest.json",
    });
    return {
      outcome: copied > 0 ? "success" : "partial",
      summary:
        copied > 0
          ? `Lighthouse CI を main のチェックアウトで実行し、結果の JSON ${copied} 件を作業ツリーに写した`
          : "Lighthouse CI は終了したが、写すべき結果の JSON が見つからなかった",
      targetIds: [],
      failureClass: copied > 0 ? null : "empty_but_ok",
    };
  });
};
