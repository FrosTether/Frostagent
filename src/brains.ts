import Anthropic from "@anthropic-ai/sdk";
import type { AgentSecrets, Brain, Message } from "./types";

// Twilio gives up on a webhook after 15 seconds, so every brain gets less than that by default.
const TIMEOUT_MS = 12_000;
const MAX_REPLY = 1200;
const OPUS = "claude-opus-5-6";
const HAIKU = "claude-haiku-5-5";

export type Model = Exclude<Brain, "auto">;
type CompatBrain = Exclude<Model, "claude" | "haiku" | "frozen">;

/** Providers that speak the OpenAI chat format. `/model NAME ID` replaces a default by text. */
const COMPAT: Record<
  CompatBrain,
  { url: string; key: keyof AgentSecrets; model: string; body: Record<string, unknown> }
> = {
  grok: {
    url: "https://api.x.ai/v1/chat/completions",
    key: "XAI_API_KEY",
    model: "grok-4.5",
    body: { temperature: 0.4, max_tokens: 220 },
  },
  muse: {
    url: "https://api.meta.ai/v1/chat/completions",
    key: "META_API_KEY",
    model: "muse-spark-1.3",
    body: { max_tokens: 4000 }, // may include reasoning; the prompt keeps the reply short
  },
  openai: {
    url: "https://api.openai.com/v1/chat/completions",
    key: "OPENAI_API_KEY",
    model: "gpt-6.3-astra",
    body: { max_completion_tokens: 2000 },
  },
  gemini: {
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    key: "GEMINI_API_KEY",
    model: "gemini-4-carbon",
    body: { max_tokens: 4000 },
  },
  deepseek: {
    url: "https://api.deepseek.com/chat/completions",
    key: "DEEPSEEK_API_KEY",
    model: "deepseek-flash",
    body: { max_tokens: 1500 },
  },
};

export const BRAINS: readonly Brain[] = [
  "auto",
  "grok",
  "claude",
  "haiku",
  "openai",
  "gemini",
  "deepseek",
  "muse",
  "frozen",
];
export const BRAIN_LABEL: Record<Brain, string> = {
  auto: "Auto",
  grok: "Grok",
  claude: "Claude",
  haiku: "Haiku",
  openai: "GPT",
  gemini: "Gemini",
  deepseek: "DeepSeek",
  muse: "Muse",
  frozen: "Frozen AI",
};
/** Brains whose model name can be changed with /model. */
export const MODEL_NAMES = Object.keys(COMPAT) as CompatBrain[];

export type BrainInput = {
  env: AgentSecrets;
  phone: string;
  system: string;
  history: Message[];
  inbound: string;
  /** Replaces the default model name for this brain. */
  model?: string;
  /** Lets Claude search the web. Only for the owner: every search costs money. */
  search?: boolean;
  timeoutMs?: number;
};
/** `error` is for the logs and the console. Never text it to anyone. */
export type BrainResult = { ok: true; text: string } | { ok: false; error: string };

export function isBrain(value: string): value is Brain {
  return (BRAINS as readonly string[]).includes(value);
}

export function brainReady(brain: Brain, env: AgentSecrets): boolean {
  if (brain === "auto") return BRAINS.some((b) => b !== "auto" && brainReady(b, env));
  if (brain === "claude" || brain === "haiku") return Boolean(env.ANTHROPIC_API_KEY);
  if (brain === "frozen") return Boolean(env.FROZEN_AI_URL && env.FROZEN_AI_KEY);
  return Boolean(env[COMPAT[brain].key]);
}

/** Where the admin code switches to: the owner's own model if connected, else Claude. */
export function switchTarget(env: AgentSecrets): Brain | null {
  if (brainReady("frozen", env)) return "frozen";
  if (brainReady("claude", env)) return "claude";
  return null;
}

// Plain code picks the model, never a model, so nobody can talk their way to the costly one.
const LIVE =
  /\b(today|tonight|tomorrow|latest|news|weather|forecast|scores?|prices?|stocks?|bitcoin|crypto|traffic|near me|open now|who won|right now|current)\b/i;
const HARD =
  /\b(code|script|debug|analy[sz]e|explain|essay|plan|compare|contract|legal|strategy|step[- ]by[- ]step)\b/i;
/** Cheapest first. Your own model costs nothing to run, so it leads. */
const EASY_ORDER: Model[] = ["frozen", "haiku", "deepseek", "gemini", "muse", "grok", "openai", "claude"];
const HARD_ORDER: Model[] = ["claude", "openai", "gemini", "deepseek", "muse", "grok", "frozen", "haiku"];

export function needsSearch(body: string): boolean {
  return LIVE.test(body);
}

export type Route = { brain: Model; search: boolean };

export function routeAuto(env: AgentSecrets, body: string, canSearch: boolean): Route | null {
  if (canSearch && needsSearch(body) && brainReady("claude", env)) {
    return { brain: "claude", search: true };
  }
  const easy = body.length <= 160 && !HARD.test(body);
  const brain = (easy ? EASY_ORDER : HARD_ORDER).find((b) => brainReady(b, env));
  return brain ? { brain, search: false } : null;
}

/** Who steps in when the chosen model fails. The owner picked this order. */
const BACKUP_ORDER: Model[] = ["claude", "grok", "gemini", "muse", "openai", "deepseek", "haiku", "frozen"];

export function withBackups(first: Model, env: AgentSecrets): Model[] {
  return [first, ...BACKUP_ORDER.filter((b) => b !== first && brainReady(b, env))];
}

const TAGS: Record<string, Model> = {
  grok: "grok", claude: "claude", haiku: "haiku", gemini: "gemini", muse: "muse", deepseek: "deepseek",
  frozen: "frozen", gpt: "openai", chatgpt: "openai", openai: "openai",
};

/** "@grok what's up" asks Grok for that one message. */
export function taggedBrain(body: string): Model | null {
  for (const [, tag] of body.matchAll(/(?:^|\s)@([a-z]+)\b/gi)) {
    const brain = TAGS[(tag ?? "").toLowerCase()];
    if (brain) return brain;
  }
  return null;
}

export async function askBrain(brain: Model, input: BrainInput): Promise<BrainResult> {
  if (!brainReady(brain, input.env)) {
    return { ok: false, error: `${BRAIN_LABEL[brain]} is not configured.` };
  }
  try {
    const text =
      brain === "claude"
        ? await askClaude(input, OPUS, true)
        : brain === "haiku"
          ? await askClaude(input, HAIKU, false)
          : brain === "frozen"
            ? await askFrozen(input)
            : await askCompat(brain, input);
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

async function askClaude(input: BrainInput, model: string, fallbacks: boolean): Promise<string> {
  const client = new Anthropic({
    apiKey: input.env.ANTHROPIC_API_KEY,
    timeout: input.timeoutMs ?? TIMEOUT_MS,
    maxRetries: 0, // a retry could not finish before Twilio hangs up
  });
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...turns(input.history),
    { role: "user", content: input.inbound },
  ];
  for (let round = 0; round < 3; round++) {
    const response = await client.beta.messages.create({
      model,
      max_tokens: 4000, // includes thinking; the prompt keeps the reply itself short
      output_config: { effort: "low" },
      // Only the big models have server-side fallback.
      ...(fallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      ...(input.search ? { tools: [{ type: "web_search_20260318" as const, name: "web_search", max_uses: 2 }] } : {}),
      system: input.system,
      messages,
    });
    if (response.stop_reason === "refusal") throw new Error("the model declined this message");
    // A long search can stop mid-way. Handing the turn back lets it carry on.
    if (response.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: response.content });
      continue;
    }
    return response.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("")
      .trim();
  }
  throw new Error("the search took too long");
}

async function askCompat(brain: CompatBrain, input: BrainInput): Promise<string> {
  const provider = COMPAT[brain];
  return chatCompletion(
    provider.url,
    { Authorization: `Bearer ${input.env[provider.key]}` },
    {
      model: input.model || provider.model,
      ...provider.body,
      messages: [
        { role: "system", content: input.system },
        ...turns(input.history),
        { role: "user", content: input.inbound },
      ],
    },
    input.timeoutMs,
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
    input.timeoutMs,
  );
}

async function chatCompletion(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeoutMs = TIMEOUT_MS,
): Promise<string> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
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
