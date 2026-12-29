import {
  BRAIN_LABEL,
  BRAINS,
  brainReady,
  isBrain,
  MODEL_NAMES,
  sha256Hex,
  switchTarget,
} from "./brains";
import type { Store } from "./store";
import { isFacebookContact } from "./facebook";
import { normalizePhone } from "./twilio";
import type { AgentSecrets, Brain } from "./types";

export const ADMIN_MINUTES = 15;
const MAX_FAILURES = 5;
const MAX_SALES_INFO = 2000;

export const ADMIN_HELP =
  "Commands: /status, /apps, /brain auto|grok|claude|haiku|gpt|gemini|deepseek|muse|frozen, /model NAME ID, /sales on|off, /sales info TEXT, /block NUMBER, /unblock NUMBER, /lock";

/** Admin codes are never stored and never sent to a model, even when mistyped. */
export function containsCode(env: AgentSecrets, phone: string, body: string): boolean {
  if (/^\s*\/\s*(\d[\s-]*){4,}/.test(body)) return true;
  // Checked for owner phones only, so strangers can't use the difference to test guesses.
  const code = adminCode(env);
  return code !== "" && ownerPhones(env).includes(phone) && body.replace(/\D/g, "").includes(code);
}

/** Codes shorter than 6 digits are too easy to guess, so they count as not set. */
function adminCode(env: AgentSecrets): string {
  const digits = (env.ADMIN_CODE ?? "").replace(/\D/g, "");
  return digits.length >= 6 ? digits : "";
}

export function isOwner(env: AgentSecrets, phone: string): boolean {
  return ownerPhones(env).includes(phone);
}

function ownerPhones(env: AgentSecrets): string[] {
  return (env.OWNER_PHONES ?? "").split(",").map(normalizePhone).filter(Boolean);
}

export async function currentBrain(store: Store): Promise<Brain> {
  const saved = (await store.getSetting("brain")) ?? "";
  return isBrain(saved) ? saved : "grok";
}

/** Checks an admin code. Needs an owner phone AND the right code. Returns null when refused. */
export async function tryUnlock(
  store: Store,
  env: AgentSecrets,
  phone: string,
  body: string,
): Promise<string | null> {
  const expected = adminCode(env);
  const since = minutesFromNow(-ADMIN_MINUTES);
  const allowed =
    expected !== "" &&
    ownerPhones(env).includes(phone) &&
    (await store.countEvents(phone, "denied", since)) < MAX_FAILURES &&
    // Comparing hashes keeps the timing independent of how many digits matched.
    (await sha256Hex(body.replace(/\D/g, ""))) === (await sha256Hex(expected));

  if (!allowed) {
    await store.logEvent(phone, "denied");
    return null;
  }

  await store.setAdminUntil(phone, minutesFromNow(ADMIN_MINUTES));
  await store.logEvent(phone, "unlock");
  const target = switchTarget(env);
  if (!target) {
    const brain = BRAIN_LABEL[await currentBrain(store)];
    return `Admin on for ${ADMIN_MINUTES} minutes. Still on ${brain}: no other model is connected yet. ${ADMIN_HELP}`;
  }
  await store.setSetting("brain", target);
  return `Admin on for ${ADMIN_MINUTES} minutes. Now using ${BRAIN_LABEL[target]}. ${ADMIN_HELP}`;
}

/** Plain code, not a model, decides what a command does, so no text can talk its way in. */
export async function runCommand(
  store: Store,
  env: AgentSecrets,
  actor: string,
  input: string,
): Promise<string> {
  const [, name = "", rest = ""] = /^\/?\s*(\S*)\s*([\s\S]*)$/.exec(input.trim()) ?? [];
  const command = name.toLowerCase();
  const argument = rest.trim();
  await store.logEvent(actor, `command:${command.slice(0, 20)}`);

  switch (command) {
    case "status": {
      const status = await adminStatus(store, env);
      return [
        `Brain: ${BRAIN_LABEL[status.brain]}${status.ready[status.brain] ? "" : " (not connected)"}.`,
        `Connected: ${BRAINS.filter((b) => b !== "auto" && status.ready[b]).map((b) => BRAIN_LABEL[b]).join(", ") || "none"}.`,
        `Sales: ${status.sales ? "on" : "off"}.`,
        `Blocked: ${status.blocked.length}.`,
        `AI replies today: ${status.aiToday} of ${status.aiLimit}.`,
      ].join(" ");
    }
    case "apps":
      return checkApps(env.APPS ?? "");
    case "brain": {
      const brain = argument.toLowerCase().replace(/^gpt$/, "openai");
      if (!isBrain(brain)) return `Use /brain with: ${BRAINS.join(", ")} (gpt for OpenAI).`;
      if (!brainReady(brain, env)) return `${BRAIN_LABEL[brain]} isn't connected yet. Nothing changed.`;
      await store.setSetting("brain", brain);
      return `Now using ${BRAIN_LABEL[brain]}.`;
    }
    case "model": {
      const [rawName = "", id = ""] = argument.split(/\s+/);
      const name = rawName.toLowerCase().replace(/^gpt$/, "openai");
      if (!(MODEL_NAMES as string[]).includes(name)) {
        return `Use /model ${MODEL_NAMES.join("|")} MODEL_ID, or /model NAME reset.`;
      }
      if (id === "reset" || id === "") {
        await store.setSetting(`model:${name}`, "");
        return `${BRAIN_LABEL[name as keyof typeof BRAIN_LABEL]} is back on its built-in model.`;
      }
      if (!/^[\w.:/-]{2,80}$/.test(id)) return "That doesn't look like a model ID.";
      await store.setSetting(`model:${name}`, id);
      return `${BRAIN_LABEL[name as keyof typeof BRAIN_LABEL]} now uses ${id}.`;
    }
    case "sales": {
      const info = /^info\s+([\s\S]+)$/i.exec(argument)?.[1]?.trim();
      if (info) {
        if (info.length > MAX_SALES_INFO) return `Keep sales info under ${MAX_SALES_INFO} characters.`;
        await store.setSetting("sales_info", info);
        return "Sales info saved.";
      }
      if (/^on$/i.test(argument)) {
        if (!(await store.getSetting("sales_info"))) {
          return "Add what you sell first: /sales info TEXT, with real prices and links.";
        }
        await store.setSetting("sales", "on");
        return "Sales is on.";
      }
      if (/^off$/i.test(argument)) {
        await store.setSetting("sales", "off");
        return "Sales is off.";
      }
      return "Use /sales on, /sales off or /sales info TEXT.";
    }
    case "block":
    case "unblock": {
      const phone = isFacebookContact(argument) ? argument : normalizePhone(argument);
      if (phone.length < 8) return `Use /${command} with a full phone number, or an fb: id from the inbox.`;
      await store.setBlocked(phone, command === "block");
      return `${phone} is ${command === "block" ? "blocked" : "unblocked"}.`;
    }
    case "lock":
      await store.setAdminUntil(actor, "");
      return "Admin is locked.";
    default:
      return ADMIN_HELP;
  }
}

export async function adminStatus(store: Store, env: AgentSecrets) {
  return {
    brain: await currentBrain(store),
    ready: Object.fromEntries(BRAINS.map((b) => [b, brainReady(b, env)])) as Record<Brain, boolean>,
    sales: (await store.getSetting("sales")) === "on",
    salesInfo: (await store.getSetting("sales_info")) ?? "",
    blocked: await store.listBlocked(),
    aiToday: await store.aiCallsToday(),
    aiLimit: dailyLimit(env),
  };
}

export function searchLimit(env: AgentSecrets): number {
  const value = Number(env.DAILY_SEARCH_LIMIT);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 30;
}

export function dailyLimit(env: AgentSecrets): number {
  const value = Number(env.DAILY_AI_LIMIT);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 300;
}

/** APPS is "Name=https://url, Name=https://url". Only reads each page; changes nothing. */
async function checkApps(apps: string): Promise<string> {
  const list = apps
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => /^[^=]+=https:\/\//.test(entry))
    .map((entry) => ({ name: entry.slice(0, entry.indexOf("=")), url: entry.slice(entry.indexOf("=") + 1) }));
  if (!list.length) return "No apps are listed. Set APPS in wrangler.toml.";
  const results = await Promise.all(
    list.map(async ({ name, url }) => {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
        await response.body?.cancel();
        return `${name}: ${response.ok ? "up" : `error ${response.status}`}`;
      } catch {
        return `${name}: no answer`;
      }
    }),
  );
  return results.join(". ") + ".";
}

function minutesFromNow(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}
