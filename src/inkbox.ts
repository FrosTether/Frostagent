import { sha256Hex } from "./brains";
import { normalizePhone } from "./twilio";

const API = "https://inkbox.ai/api/v1";

export type InkboxText = { id: string; conversation: string; phone: string; body: string };

/**
 * Inkbox sends this back with every event, which proves the event is real.
 * It comes from the API key, so there is no second secret to set up.
 */
export function inkboxHookToken(apiKey: string): Promise<string> {
  return sha256Hex(`frostagent-inkbox-webhook\0${apiKey.trim()}`);
}

export async function isValidInkboxRequest(apiKey: string, authorization: string): Promise<boolean> {
  // Comparing hashes keeps the timing independent of how much of the token matched.
  return (await sha256Hex(authorization)) === (await sha256Hex(`Bearer ${await inkboxHookToken(apiKey)}`));
}

/** A new one-to-one text, or null for receipts, reactions, group chats and our own messages. */
export function inkboxText(payload: unknown): InkboxText | null {
  const event = payload as {
    event_type?: string;
    data?: {
      message?: {
        id?: string;
        conversation_id?: string;
        remote_number?: string;
        content?: string | null;
        direction?: string;
        is_group?: boolean;
      } | null;
    };
  } | null;
  const message = event?.data?.message;
  if (event?.event_type !== "imessage.received" || !message) return null;
  if (message.direction !== "inbound" || message.is_group) return null;
  if (!message.id || !message.conversation_id) return null;
  return {
    id: message.id,
    conversation: message.conversation_id,
    phone: normalizePhone(message.remote_number ?? ""),
    body: (message.content ?? "").trim(),
  };
}

export async function sendInkbox(apiKey: string, conversation: string, text: string): Promise<void> {
  const response = await fetch(`${API}/imessage/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": apiKey.trim() },
    body: JSON.stringify({ conversation_id: conversation, text }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`Inkbox refused the message (${response.status})`);
}
