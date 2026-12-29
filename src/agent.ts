import type { AgentSecrets, Message } from "./types";

// Credentials must belong to projects without billing. A model ID alone
// cannot tell us whether the operator upgraded the account.
export function selectRoute(env: AgentSecrets) {
  const groq = env.GROQ_FREE_API_KEY?.trim();
  const gemini = env.GEMINI_FREE_API_KEY?.trim();
  if (groq) return {
    label: "Groq",
    endpoint: "https://api.groq.com/openai/v1/chat/completions",
    model: "openai/gpt-oss-20b",
    key: groq,
  };
  if (gemini) return {
    label: "Gemini",
    endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    model: "gemini-3.1-flash-lite",
    key: gemini,
  };
  return null;
}

export function systemPrompt(agentName: string): string {
  return [
    `You are ${agentName}, an SMS assistant.`,
    "Reply in plain text only. No markdown, no bullet lists, no emoji dumps.",
    "Keep replies short enough for a phone: usually one to three sentences.",
    "Be useful, direct, and friendly.",
    "If you do not know something, say so.",
    "Never claim to be a human.",
  ].join(" ");
}

export async function generateReply(input: {
  env: AgentSecrets;
  agentName: string;
  history: Message[];
  inbound: string;
}): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const route = selectRoute(input.env);
  if (!route) {
    return { ok: false, error: `${input.agentName} has no free model configured yet.` };
  }
  const messages = [
    { role: "system", content: systemPrompt(input.agentName) },
    ...input.history.slice(-6).map((message) => ({
      role: message.direction === "in" ? "user" : "assistant",
      content: message.body.slice(0, 700),
    })),
    { role: "user", content: input.inbound },
  ];

  // One provider per message. Never forward a failed request elsewhere.
  const unavailable = { ok: false as const, error: "AI unavailable right now. Please try later." };
  try {
    const response = await fetch(route.endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8500),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${route.key}`,
      },
      body: JSON.stringify({
        model: route.model,
        max_tokens: 512,
        ...(route.label === "Groq" ? { reasoning_effort: "low", include_reasoning: false } : {}),
        messages,
      }),
    });
    if (response.status === 429) {
      return { ok: false, error: "AI usage limit reached. Please try later." };
    }
    if (!response.ok) return unavailable;
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    const text = payload.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) return unavailable;
    return { ok: true, text: text.trim().slice(0, 1200) };
  } catch {
    return unavailable;
  }
}

export function helpText(agentName: string): string {
  return `${agentName} answers texts with AI. Reply STOP to opt out, START to opt back in.`;
}

export function stopText(agentName: string): string {
  return `You are opted out of ${agentName}. Reply START to resume.`;
}

export function startText(agentName: string): string {
  return `You are opted back in. Text ${agentName} anytime.`;
}
