import Anthropic from "@anthropic-ai/sdk";
import type { AgentSecrets, Brain, Message } from "./types";

// Twilio gives up on a webhook after 15 seconds, so every brain gets less than that.
const TIMEOUT_MS = 12_000;
const GROK_MODEL = "grok-4.5";
const CLAUDE_MODEL = "claude-opus-5-6";
const MUSE_MODEL = "muse-spark-1.3";
const MAX_REPLY = 1200;

export const BRAINS: readonly Brain[] = ["grok", "claude", "muse", "frozen"];
export const BRAIN_LABEL: Record<Brain, string> = {
  grok: "Grok",
  claude: "Claude",
  muse: "Muse",
  frozen: "Frozen AI",
};

export type BrainInput = {
  env: AgentSecrets;
  phone: string;
  system: string;
  history: Message[];
  inbound: string;
};
/** `error` is for the logs and the console. Never text it to anyone. */
export type BrainResult = { ok: true; text: string } | { ok: false; error: string };

export function isBrain(value: string): value is Brain {
  return (BRAINS as readonly string[]).includes(value);
}

export function brainReady(brain: Brain, env: AgentSecrets): boolean {
  if (brain === "grok") return Boolean(env.XAI_API_KEY);
  if (brain === "claude") return Boolean(env.ANTHROPIC_API_KEY);
  if (brain === "muse") return Boolean(env.META_API_KEY);
  return Boolean(env.FROZEN_AI_URL && env.FROZEN_AI_KEY);
}

/** Where the admin code switches to: the owner's own model if connected, else Claude. */
export function switchTarget(env: AgentSecrets): Brain | null {
  if (brainReady("frozen", env)) return "frozen";
  if (brainReady("claude", env)) return "claude";
  return null;
}

export async function askBrain(brain: Brain, input: BrainInput): Promise<BrainResult> {
  if (!brainReady(brain, input.env)) {
    return { ok: false, error: `${BRAIN_LABEL[brain]} is not configured.` };
  }
  try {
    const text =
      brain === "grok"
        ? await askGrok(input)
        : brain === "claude"
          ? await askClaude(input)
          : brain === "muse"
            ? await askMuse(input)
            : await askFrozen(input);
    if (!text) return { ok: false, error: `${BRAIN_LABEL[brain]} returned an empty reply.` };
    return { ok: true, text: text.slice(0, MAX_REPLY) };
  } catch (error) {
    return { ok: false, error: `${BRAIN_LABEL[brain]}: ${describe(error)}` };
  }
}

function describe(error: unknown): string {
  if (error instanceof Anthropic.APIConnectionError) return "could not connect or timed out";
  if (error instanceof Anthropic.AuthenticationError) return "the API key was rejected";
  if (error instanceof Anthropic.RateLimitError) return "rate limited";
  if (error instanceof Anthropic.APIError) return `request failed (${error.status})`;
  return error instanceof Error ? error.message : "unexpected error";
}

function turns(history: Message[]): Array<{ role: "user" | "assistant"; content: string }> {
  const recent = history.slice(-16).map((message) => ({
    role: message.direction === "in" ? ("user" as const) : ("assistant" as const),
    content: message.body,
  }));
  // The Claude API requires the first turn to be the user's.
  const first = recent.findIndex((turn) => turn.role === "user");
  return first === -1 ? [] : recent.slice(first);
}

async function askClaude(input: BrainInput): Promise<string> {
  const client = new Anthropic({
    apiKey: input.env.ANTHROPIC_API_KEY,
    timeout: TIMEOUT_MS,
    maxRetries: 0, // a retry could not finish before Twilio hangs up
  });
  const response = await client.beta.messages.create({
    model: CLAUDE_MODEL,
    max_tokens: 4000, // includes thinking; the prompt keeps the reply itself short
    output_config: { effort: "low" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: input.system,
    messages: [...turns(input.history), { role: "user", content: input.inbound }],
  });
  if (response.stop_reason === "refusal") throw new Error("the model declined this message");
  return response.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("")
    .trim();
}

async function askGrok(input: BrainInput): Promise<string> {
  return chatCompletion(
    "https://api.x.ai/v1/chat/completions",
    { Authorization: `Bearer ${input.env.XAI_API_KEY}` },
    {
      model: GROK_MODEL,
      temperature: 0.4,
      max_tokens: 220,
      messages: [
        { role: "system", content: input.system },
        ...turns(input.history),
        { role: "user", content: input.inbound },
      ],
    },
  );
}

async function askMuse(input: BrainInput): Promise<string> {
  return chatCompletion(
    "https://api.meta.ai/v1/chat/completions",
    { Authorization: `Bearer ${input.env.META_API_KEY}` },
    {
      model: MUSE_MODEL,
      max_tokens: 4000, // may include reasoning; the prompt keeps the reply itself short
      messages: [
        { role: "system", content: input.system },
        ...turns(input.history),
        { role: "user", content: input.inbound },
      ],
    },
  );
}

async function askFrozen(input: BrainInput): Promise<string> {
  const key = input.env.FROZEN_AI_KEY ?? "";
  // One vault per texter, so what one person says is never recalled for another.
  const user = `sms-${(await sha256Hex(`${key}\0${input.phone}`)).slice(0, 32)}`;
  // `frozen serve` ignores system messages and reads only the last user message (it keeps
  // its own history), so the rules have to travel inside that message.
  const content = `${input.system}\n\nText message to answer:\n${input.inbound}`;
  return chatCompletion(
    `${(input.env.FROZEN_AI_URL ?? "").replace(/\/+$/, "")}/chat/completions`,
    { Authorization: `Bearer ${key}`, "X-Frozen-User": user, "X-Frozen-Passphrase": key },
    {
      model: input.env.FROZEN_AI_MODEL || "frozen-ai",
      max_tokens: 220,
      messages: [{ role: "user", content }],
    },
  );
}

async function chatCompletion(
  url: string,
  headers: Record<string, string>,
  body: unknown,
): Promise<string> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`request failed (${response.status})`);
  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return payload.choices?.[0]?.message?.content?.trim() ?? "";
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
