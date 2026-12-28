// E2E（pnpm e2e）の globalSetup。webServer（E2E の dev サーバー）が起動した後に 1 回だけ動く。
//   1. 開発スタックが動いているかを確かめる（落ちていれば何も作らずに止める）
//   2. テスト用データを作る: 開発の Strapi に記事 4 本（名前は e2e-<実行の ID>- で始める）
//        - adoption … 顕在（explicit）の公開記事。カテゴリは「現場の仕組みとツール」。記事中と記事末に無料相談の CTA が出る
//        - issues   … 潜在の公開記事（企画が無いので潜在に倒れる）。カテゴリは「経営と業務改善」。無料相談の CTA は出ず、無料 DL の CTA が出る
//        - tool     … 配布ファイル（zip）のある公開記事。/tools/ に出る（2026-12-28。dev サーバーは /tools/ と記事のページの有無を
//                       最初に開いたときに決めて持ち続けるので、テストの途中でなくここで作る）
//        - draft    … 公開しない下書き。公開サイトに出てはいけない
//      2026-12-27（ADR-38）: カテゴリは読者の 3 分類になり、CTA の検索意図はカテゴリでなく企画（content-plan）→ キーワードの
//      intent_code から取る（blog/lib/intents.ts）。adoption には intent_code が explicit のキーワードと、それと記事を結ぶ企画を作る
//      dev サーバーは表示のたびに Strapi から取り直す（blog/lib/articles.ts）ので、作った記事はすぐ画面に出る
//   3. 作ったものを環境変数 E2E_SEED でテストに渡し、戻り値の関数（globalTeardown の代わり）で消す。
//      チャットのテストが消せずに残した Chatwoot のコンタクト（訪問者がオンラインの間は消せない）も、ここで消す
import type { FullConfig } from "@playwright/test";
import {
  categoryDocumentId,
  createArticle,
  createIntentPlan,
  deleteArticle,
  deleteIntentPlan,
  deleteLeftoverE2eArticles,
  deleteLeftoverE2ePlans,
  deleteLeftoverE2eUploads,
  deletePendingChatwootContacts,
  deleteUpload,
  publishArticle,
  unreachableServices,
  uploadZip,
} from "./support/devstack";
import { E2E_BASE_URL, RUN_ID, e2eName } from "./support/env";

export interface SeedArticle {
  documentId: string;
  title: string;
  slug: string;
  description: string;
  /** 本文の段落（記事のページに出ることを確かめる） */
  paragraph: string;
  categorySlug: string;
}

export interface Seed {
  runId: string;
  adoption: SeedArticle;
  issues: SeedArticle;
  /** 配布ファイルのある記事。fileName は zip の名前 */
  tool: SeedArticle & { fileName: string };
  draft: SeedArticle;
}

function article(
  label: string,
  categorySlug: string,
  heading: string,
): Omit<SeedArticle, "documentId"> {
  const slug = e2eName(label);
  return {
    title: `E2E ${heading}（${RUN_ID}）`,
    slug,
    // 要約は 80 字まで（一覧のカードと meta description）
    description: `E2E のテスト記事（${label}）。終わったら消す。`,
    paragraph: `E2E の本文の確認用の段落です（${slug}）。`,
    categorySlug,
  };
}

export default async function globalSetup(_config: FullConfig) {
  const down = await unreachableServices();
  if (down.length > 0) {
    throw new Error(
      `開発スタックの一部が動いていない: ${down.join("、")}。node setup/setup.mjs --target dev --check で状態を確かめてから実行する`,
    );
  }
  // 前回の実行が途中で止まって残したコンタクトがあれば、先に消す
  await deletePendingChatwootContacts();
  // 同じく、前回の実行が残した企画・キーワードと記事があれば先に消す（記事が残るとビルドのページが増え、目次などの検査を乱す。
  // 企画は記事を指すので先に消す）
  const leftoverPlans = await deleteLeftoverE2ePlans();
  if (leftoverPlans > 0)
    console.log(
      `前の回が残した E2E の企画とキーワードを ${leftoverPlans} 件消した`,
    );
  const leftovers = await deleteLeftoverE2eArticles();
  if (leftovers > 0)
    console.log(`前の回が残した E2E の記事を ${leftovers} 件消した`);
  // 記事に付けた zip（記事を消してもファイルは残る）
  const leftoverUploads = await deleteLeftoverE2eUploads();
  if (leftoverUploads > 0)
    console.log(`前の回が残した E2E の zip を ${leftoverUploads} 件消した`);

  // 後片付け（作った順の逆に消す。企画は記事より先）
  const cleanups: (() => Promise<void>)[] = [];
  const make = async (
    spec: Omit<SeedArticle, "documentId">,
    publish: boolean,
    intentCode?: "latent" | "semi_explicit" | "explicit",
    fileId?: number,
  ): Promise<SeedArticle> => {
    const documentId = await createArticle({
      title: spec.title,
      slug: spec.slug,
      description: spec.description,
      category: await categoryDocumentId(spec.categorySlug),
      // 見出し（h2）を 1 つ入れる。記事中の CTA は最初の h2 の直前に入る（blog/[slug].astro）
      blocks: [
        {
          __component: "shared.rich-text",
          body: `${spec.paragraph}\n\n## E2E の見出し\n\n見出しの後の段落です。`,
        },
        ...(fileId ? [{ __component: "shared.media", file: fileId }] : []),
      ],
    });
    cleanups.push(() => deleteArticle(documentId));
    if (publish) await publishArticle(documentId);
    if (intentCode) {
      const plan = await createIntentPlan({
        name: spec.slug,
        intentCode,
        articleDocumentId: documentId,
      });
      cleanups.push(() => deleteIntentPlan(plan));
    }
    return { ...spec, documentId };
  };

  const teardown = async () => {
    const failures: string[] = [];
    for (const cleanup of cleanups.reverse()) {
      await cleanup().catch((error: unknown) => failures.push(String(error)));
    }
    // チャットのテストが、訪問者がオンラインの間で消せずに残したコンタクト（support/devstack.ts）
    await deletePendingChatwootContacts().catch((error: unknown) =>
      failures.push(String(error)),
    );
    if (failures.length > 0)
      throw new Error(
        `E2E のテストデータを消せなかった（手で消す）:\n${failures.join("\n")}`,
      );
  };

  try {
    const fileName = `${e2eName("tool")}.zip`;
    const fileId = await uploadZip(fileName);
    cleanups.push(() => deleteUpload(fileId));
    const seed: Seed = {
      runId: RUN_ID,
      // 一覧の並び（新しい順）を変えないよう、最初に公開する
      tool: {
        ...(await make(
          article("tool", "practice", "配布ファイルのある記事"),
          true,
          undefined,
          fileId,
        )),
        fileName,
      },
      adoption: await make(
        article("adoption", "practice", "顕在の記事"),
        true,
        "explicit",
      ),
      issues: await make(article("issues", "management", "潜在の記事"), true),
      draft: await make(
        article("draft", "practice", "公開しない下書き"),
        false,
      ),
    };
    process.env.E2E_SEED = JSON.stringify(seed);
    await warmUp(seed);
  } catch (error) {
    await teardown().catch(() => {});
    throw error;
  }
  return teardown;
}

/**
 * E2E が開くページを 1 回ずつ開いておく。dev サーバーはページを初めて開くときにその場で変換するため、
 * 冷えた状態の最初の遷移だけが十数秒かかり、最初に流れるテストの待ちを超える（2026-10-25 の実行で確認）
 */
async function warmUp(seed: Seed) {
  const paths = [
    "/",
    "/blog/",
    `/blog/category/${seed.adoption.categorySlug}/`,
    `/blog/${seed.adoption.slug}/`,
    `/blog/${seed.issues.slug}/`,
    "/tools/",
    `/blog/${seed.tool.slug}/`,
    "/services/",
    "/services/consulting/",
    "/pricing/",
    "/about/",
    "/contact/",
    "/contact/thanks/",
  ];
  for (const path of paths) {
    await fetch(`${E2E_BASE_URL}${path}`, {
      signal: AbortSignal.timeout(120_000),
    }).catch(() => {});
  }
}
