import { createHmac, timingSafeEqual } from "node:crypto";

// https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks
const GRAPH = "https://graph.facebook.com/v27.0";
const MAX_TEXT = 2000;

/** Facebook senders are stored next to phones, as "fb:" plus the page-scoped id. */
const PREFIX = "fb:";

export type FacebookMessage = { contact: string; mid: string; body: string };

export function isFacebookContact(contact: string): boolean {
  return /^fb:\d+$/.test(contact);
}

export function isValidFacebookSignature(
  appSecret: string,
  signature: string,
  raw: Uint8Array,
): boolean {
  const expected = createHmac("sha256", appSecret).update(raw).digest();
  const actual = Buffer.from(signature.replace(/^sha256=/, ""), "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Keeps only text that a person sent to the Page: no echoes of our own replies, no receipts. */
export function facebookMessages(payload: unknown): FacebookMessage[] {
  const data = payload as {
    object?: string;
    entry?: Array<{
      messaging?: Array<{
        sender?: { id?: string };
        message?: { mid?: string; text?: string; is_echo?: boolean };
      }>;
    }>;
  } | null;
  if (data?.object !== "page") return [];
  return (data.entry ?? [])
    .flatMap((entry) => entry.messaging ?? [])
    .flatMap(({ sender, message }) => {
      const contact = `${PREFIX}${sender?.id ?? ""}`;
      const body = message?.text?.trim() ?? "";
      if (!message?.mid || message.is_echo || !body || !isFacebookContact(contact)) return [];
      return [{ contact, mid: message.mid, body }];
    });
}

export async function sendFacebook(token: string, contact: string, text: string): Promise<void> {
  const response = await fetch(`${GRAPH}/me/messages`, {
    method: "POST",
    // In a header, not the URL, so the token stays out of request logs.
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      recipient: { id: contact.slice(PREFIX.length) },
      messaging_type: "RESPONSE",
      message: { text: text.slice(0, MAX_TEXT) },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (response.ok) return;
  const problem = (await response.json().catch(() => null)) as { error?: { code?: number } } | null;
  throw new Error(`Facebook refused the reply (${response.status}, code ${problem?.error?.code ?? "unknown"})`);
}
