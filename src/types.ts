export type Direction = "in" | "out";
/** "admin" messages are the owner's commands. They are never sent to a model. */
export type Source = "twilio" | "console" | "facebook" | "admin";
export type Brain = "auto" | "grok" | "claude" | "haiku" | "openai" | "gemini" | "deepseek" | "muse" | "frozen";

export type Thread = {
  phone: string;
  optedOut: boolean;
  updatedAt: string;
  lastBody: string;
  lastDirection: Direction;
};

export type Message = {
  id: string;
  phone: string;
  direction: Direction;
  body: string;
  source: Source;
  createdAt: string;
};

export type AgentSecrets = {
  AGENT_NAME?: string;
  PUBLIC_URL?: string;
  XAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  GEMINI_API_KEY?: string;
  DEEPSEEK_API_KEY?: string;
  /** Meta Model API key, for Muse. */
  META_API_KEY?: string;
  /** OpenAI-style base URL of your Frozen AI server, ending in /v1. */
  FROZEN_AI_URL?: string;
  FROZEN_AI_KEY?: string;
  FROZEN_AI_MODEL?: string;
  /** Digits only. Keep it a secret: never in code, never in wrangler.toml. */
  ADMIN_CODE?: string;
  /** Comma-separated phones allowed to use the admin code. */
  OWNER_PHONES?: string;
  APPS?: string;
  DAILY_AI_LIMIT?: string;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  /** The public number: strangers texting here get the firewall and sales agent. */
  TWILIO_PHONE_NUMBER?: string;
  /** Your private number: only OWNER_PHONES get answers, as a personal assistant with web search. */
  ASSISTANT_PHONE_NUMBER?: string;
  DAILY_SEARCH_LIMIT?: string;
  /** Facebook app secret. Signs every Messenger webhook. */
  FB_APP_SECRET?: string;
  /** Page access token. Lets the agent reply as the Page. */
  FB_PAGE_TOKEN?: string;
  /** Any long random text. Facebook sends it once to prove the webhook is yours. */
  FB_VERIFY_TOKEN?: string;
  /** Inkbox identity key. Connects the owner's Inkbox line to the assistant. */
  INKBOX_API_KEY?: string;
  CONSOLE_TOKEN?: string;
};
