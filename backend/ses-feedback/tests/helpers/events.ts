// EventBridge が SQS に入れる、SES のイベントの形の本文を作る
export function sesEvent(
  eventType: string,
  detail: Record<string, unknown>,
  headers: Array<{ name: string; value: string }> = [],
  source = "aws.ses",
): string {
  return JSON.stringify({
    source,
    "detail-type": `Email ${eventType}`,
    detail: { eventType, mail: { headers }, ...detail },
  });
}

export const bounce = (addresses: string[], bounceType = "Permanent") => ({
  bounce: { bounceType, bouncedRecipients: addresses.map((emailAddress) => ({ emailAddress })) },
});

export const complaint = (addresses: string[]) => ({
  complaint: { complainedRecipients: addresses.map((emailAddress) => ({ emailAddress })) },
});
