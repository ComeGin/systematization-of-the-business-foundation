// 記事から配る zip・PDF と動画の mp4（DD-05 の 1.5.3）。ビルドで Strapi から取得し、dist/files/<hash>/<name> に置く。
// 公開記事の shared.media の zip・PDF（20 MB まで）と、shared.video の mp4（50 MB まで。2026-12-25。ADR-37）が対象。
// 取得に失敗する・上限を超えるとビルドが止まる。Content-Type は dev サーバーの応答だけに効く（配信では cloud/deploy-site.mjs の aws s3 sync が拡張子から付ける）。
import type { APIRoute, GetStaticPaths } from "astro";
import {
  collectDistributionFiles,
  downloadDistributionFile,
  getAllArticles,
  type DistributionFile,
} from "@/modules/blog";

export const getStaticPaths = (async () => {
  const files = collectDistributionFiles(await getAllArticles());
  return files.map((file) => ({ params: { hash: file.hash, name: file.name }, props: { file } }));
}) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) => {
  const file = (props as { file: DistributionFile }).file;
  return new Response(await downloadDistributionFile(file), {
    headers: {
      "Content-Type": file.mime,
    },
  });
};
