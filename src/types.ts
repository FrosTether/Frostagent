export type Direction = "in" | "out";
export type Source = "twilio" | "console";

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
  GROQ_FREE_API_KEY?: string;
  GEMINI_FREE_API_KEY?: string;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_PHONE_NUMBER?: string;
  CONSOLE_TOKEN?: string;
};
