import * as z from "zod/v4";

const EnvSchema = z.object({
  // スキームは url() の protocol で検査する。末尾の / は除く（パスを足して使う）
  MAUTIC_BASE_URL: z
    .url({ protocol: /^https?$/, error: "http または https の URL にしてください" })
    .transform((value) => value.replace(/\/+$/, "")),
  MAUTIC_CLIENT_ID: z.string().min(1),
  MAUTIC_CLIENT_SECRET: z.string().min(1),
});

export type Config = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = EnvSchema.safeParse(env);
  if (!result.success) {
    // 値そのもの（シークレット）は出力せず、変数名と理由だけを表示する
    const issues = result.error.issues.map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`);
    console.error(`[config] 環境変数が不正です:\n${issues.join("\n")}`);
    process.exit(1);
  }
  return result.data;
}
