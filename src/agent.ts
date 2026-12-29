import type { Message } from "./types";

const MODEL = "grok-4.5";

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
  apiKey: string | undefined;
  agentName: string;
  history: Message[];
  inbound: string;
}): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  if (!input.apiKey) {
    return {
      ok: false,
      error: `${input.agentName} is online, but the model key is not configured yet.`,
    };
  }

  const messages = [
    { role: "system", content: systemPrompt(input.agentName) },
    ...input.history.slice(-16).map((message) => ({
      role: message.direction === "in" ? "user" : "assistant",
      content: message.body,
    })),
    { role: "user", content: input.inbound },
  ];

  const response = await fetch("https://api.x.ai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${input.apiKey}`,
    },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.4,
      max_tokens: 220,
      messages,
    }),
  });

  if (!response.ok) {
    const detail = await response.text();
    return {
      ok: false,
      error: `The model request failed (${response.status}). ${detail.slice(0, 180)}`,
    };
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = payload.choices?.[0]?.message?.content?.trim();
  if (!text) {
    return { ok: false, error: "The model returned an empty reply." };
  }
  return { ok: true, text: text.slice(0, 1200) };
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
