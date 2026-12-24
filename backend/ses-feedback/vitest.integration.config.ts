import { defineConfig } from "vitest/config";

// 結合テストの設定（単体テストは vitest.config.ts）。開発の Mautic（127.0.0.1:8000）を本物として使う。
// SES・SQS・Secrets Manager は使わず、SQS のメッセージの形の値をテストの中で作る
// - 同じ開発の Mautic を使うので、ファイルは 1 つずつ順に走らせる
export default defineConfig({
  test: {
    include: ["integration/**/*.test.ts"],
    environment: "node",
    globalSetup: ["integration/global-setup.ts"],
    fileParallelism: false,
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
