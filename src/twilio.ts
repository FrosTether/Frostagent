import { createHmac, timingSafeEqual } from "node:crypto";

export function xmlEscape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function twimlMessage(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${xmlEscape(body)}</Message></Response>`;
}

export function twimlEmpty(): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response></Response>`;
}

export function formParams(form: FormData): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [key, value] of form.entries()) {
    if (typeof value === "string") params[key] = value;
  }
  return params;
}

export function signedUrl(request: Request, publicUrl: string | undefined): string {
  const incoming = new URL(request.url);
  if (!publicUrl) return incoming.toString();
  const base = publicUrl.replace(/\/$/, "");
  return `${base}${incoming.pathname}${incoming.search}`;
}

export function isValidTwilioSignature(input: {
  authToken: string;
  signature: string;
  url: string;
  params: Record<string, string>;
}): boolean {
  // Twilio signs the URL followed by every form field, sorted by name, as name + value.
  // https://www.twilio.com/docs/usage/security#validating-requests
  const signed = Object.keys(input.params)
    .sort()
    .reduce((text, name) => text + name + input.params[name], input.url);
  const expected = createHmac("sha1", input.authToken).update(signed, "utf8").digest();
  const actual = Buffer.from(input.signature, "base64");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Sends a text through Twilio's REST API, for replies that take longer than a webhook may. */
export async function sendSms(input: {
  accountSid: string;
  authToken: string;
  from: string;
  to: string;
  body: string;
}): Promise<void> {
  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(input.accountSid)}/Messages.json`,
    {
      method: "POST",
      headers: { Authorization: `Basic ${btoa(`${input.accountSid}:${input.authToken}`)}` },
      body: new URLSearchParams({ From: input.from, To: input.to, Body: input.body.slice(0, 1500) }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) throw new Error(`Twilio refused the text (${response.status})`);
}

export function normalizePhone(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("+")) return `+${trimmed.slice(1).replace(/\D/g, "")}`;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return digits ? `+${digits}` : "";
}

export function commandOf(body: string): "stop" | "start" | "help" | null {
  const word = body.trim().toUpperCase();
  if (["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"].includes(word)) {
    return "stop";
  }
  if (["START", "UNSTOP", "YES"].includes(word)) return "start";
  if (word === "HELP" || word === "INFO") return "help";
  return null;
}
