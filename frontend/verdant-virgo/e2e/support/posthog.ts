// PostHog に届くイベントの中身を確かめる検査（e2e/a11y）の補助。外へは出さない。
import { gunzipSync } from "node:zlib";
import type { Page } from "@playwright/test";

/**
 * posthog-js は自動のブラウザ（HeadlessChrome・webdriver）をボットと判定してイベントを捨てるので、普通の Chrome に見せる
 * （e2e/flows/support/fixtures.ts の looksHuman と同じ。送信先は capturePosthog の偽物）
 */
export async function looksHuman(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const ua = navigator.userAgent.replace("HeadlessChrome", "Chrome");
    Object.defineProperty(Navigator.prototype, "userAgent", { get: () => ua });
    Object.defineProperty(Navigator.prototype, "userAgentData", {
      get: () => undefined,
    });
    Object.defineProperty(Navigator.prototype, "webdriver", {
      get: () => false,
    });
  });
}

/** PostHog に送ったイベント（名前と page_path だけ） */
export type Captured = { event: string; cta_id?: string; page_path?: string };

/**
 * PostHog への送信を捕まえて数える（外へは出さない）。posthog-js は gzip か、
 * base64 の data= か、素の JSON で送るので、どれでも読めるようにする。fixture の「解析のホストは止める」より先に効く（page の route）。
 */
export async function capturePosthog(page: Page): Promise<Captured[]> {
  const events: Captured[] = [];
  await page.route(
    (url) => /(^|\.)posthog\.com$/.test(url.hostname),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const body = request.postDataBuffer();
      if (body && /^\/(i\/v0\/)?(e|batch)\/?$/.test(url.pathname)) {
        let text: string;
        // gzip は先頭の 2 バイト（1f 8b）で見分ける（posthog-js 1.438 は compression の印を URL に付けずに gzip で送る）
        if (body[0] === 0x1f && body[1] === 0x8b)
          text = gunzipSync(body).toString("utf8");
        else {
          text = body.toString("utf8");
          if (text.startsWith("data="))
            text = Buffer.from(
              decodeURIComponent(text.slice(5)),
              "base64",
            ).toString("utf8");
        }
        try {
          const parsed = JSON.parse(text) as
            | { event: string; properties?: Record<string, string> }
            | { event: string; properties?: Record<string, string> }[]
            | {
                batch: { event: string; properties?: Record<string, string> }[];
              };
          const list = Array.isArray(parsed)
            ? parsed
            : "batch" in parsed
              ? parsed.batch
              : [parsed];
          for (const item of list)
            events.push({
              event: item.event,
              cta_id: item.properties?.cta_id,
              page_path: item.properties?.page_path,
            });
        } catch {
          // 読めない送信（flags など）は数えない
        }
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: "{}",
      });
    },
  );
  return events;
}
