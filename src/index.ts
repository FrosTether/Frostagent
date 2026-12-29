import {
  generateReply,
  selectRoute,
  helpText,
  startText,
  stopText,
} from "./agent";
import { Store } from "./store";
import {
  commandOf,
  formParams,
  isValidTwilioSignature,
  normalizePhone,
  signedUrl,
  twimlEmpty,
  twimlMessage,
} from "./twilio";
import type { AgentSecrets, Source } from "./types";
import { consolePage } from "./ui";

type Env = Cloudflare.Env & AgentSecrets;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const store = new Store(env.DB);
    await store.ready();
    const agentName = env.AGENT_NAME?.trim() || "Frostagent";

    try {
      if (request.method === "GET" && url.pathname === "/") {
        return html(consolePage(agentName));
      }
      if (request.method === "GET" && url.pathname === "/health") {
        return json({ ok: true, agent: agentName });
      }
      if (request.method === "GET" && url.pathname === "/favicon.ico") {
        return new Response(null, { status: 204 });
      }
      if (request.method === "GET" && url.pathname === "/api/status") {
        const denied = requireConsole(request, env);
        if (denied) return denied;
        const route = selectRoute(env);
        return json({
          agent: agentName,
          ai: Boolean(route),
          provider: route?.label ?? null,
          twilio: Boolean(env.TWILIO_AUTH_TOKEN && env.TWILIO_PHONE_NUMBER),
        });
      }
      if (request.method === "GET" && url.pathname === "/api/threads") {
        const denied = requireConsole(request, env);
        if (denied) return denied;
        return json({ threads: await store.listThreads() });
      }
      if (request.method === "GET" && url.pathname.startsWith("/api/threads/")) {
        const denied = requireConsole(request, env);
        if (denied) return denied;
        const phone = normalizePhone(decodeURIComponent(url.pathname.slice("/api/threads/".length)));
        if (!phone) return json({ error: "Phone number is required." }, 400);
        return json({
          thread: await store.getThread(phone),
          messages: await store.listMessages(phone),
        });
      }
      if (request.method === "POST" && url.pathname === "/api/inbound") {
        const denied = requireConsole(request, env);
        if (denied) return denied;
        const payload = (await request.json()) as { phone?: string; body?: string };
        const phone = normalizePhone(payload.phone ?? "");
        const body = (payload.body ?? "").trim();
        if (!phone || !body) return json({ error: "Phone and message are required." }, 400);
        const result = await handleInbound({
          store,
          env,
          agentName,
          phone,
          body,
          source: "console",
        });
        return json(result);
      }
      if (request.method === "POST" && url.pathname === "/sms") {
        return handleTwilio(request, env, store, agentName);
      }
      return json({ error: "Not found" }, 404);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected error";
      console.error(JSON.stringify({ event: "request_failed", path: url.pathname, message }));
      return json({ error: message }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

async function handleTwilio(
  request: Request,
  env: Env,
  store: Store,
  agentName: string,
): Promise<Response> {
  const form = await request.formData();
  const params = formParams(form);

  if (env.TWILIO_AUTH_TOKEN) {
    const valid = isValidTwilioSignature({
      authToken: env.TWILIO_AUTH_TOKEN,
      signature: request.headers.get("X-Twilio-Signature") ?? "",
      url: signedUrl(request, env.PUBLIC_URL),
      params,
    });
    if (!valid) return new Response("Forbidden", { status: 403 });
  }

  const phone = normalizePhone(params.From ?? "");
  const body = (params.Body ?? "").trim();
  if (!phone || !body) {
    return twiml(twimlEmpty());
  }

  const result = await handleInbound({
    store,
    env,
    agentName,
    phone,
    body,
    source: "twilio",
  });

  if (!result.reply) return twiml(twimlEmpty());
  return twiml(twimlMessage(result.reply));
}

async function handleInbound(input: {
  store: Store;
  env: Env;
  agentName: string;
  phone: string;
  body: string;
  source: Source;
}): Promise<{ reply: string | null; optedOut: boolean }> {
  const { store, env, agentName, phone, body, source } = input;
  await store.addMessage({ phone, direction: "in", body, source });

  const command = commandOf(body);
  if (command === "stop") {
    await store.setOptOut(phone, true);
    const reply = stopText(agentName);
    await store.addMessage({ phone, direction: "out", body: reply, source });
    return { reply, optedOut: true };
  }
  if (command === "start") {
    await store.setOptOut(phone, false);
    const reply = startText(agentName);
    await store.addMessage({ phone, direction: "out", body: reply, source });
    return { reply, optedOut: false };
  }
  if (command === "help") {
    const reply = helpText(agentName);
    await store.addMessage({ phone, direction: "out", body: reply, source });
    const thread = await store.getThread(phone);
    return { reply, optedOut: Boolean(thread?.optedOut) };
  }

  const thread = await store.getThread(phone);
  if (thread?.optedOut) {
    return { reply: null, optedOut: true };
  }

  const history = await store.listMessages(phone);
  const generated = await generateReply({
    env,
    agentName,
    history: history.slice(0, -1),
    inbound: body,
  });
  const reply = generated.ok ? generated.text : generated.error;
  await store.addMessage({ phone, direction: "out", body: reply, source });
  return { reply, optedOut: false };
}

function requireConsole(request: Request, env: Env): Response | null {
  const token = env.CONSOLE_TOKEN?.trim();
  if (!token) return null;
  const header = request.headers.get("Authorization") ?? "";
  if (header === `Bearer ${token}`) return null;
  return json({ error: "Console token required." }, 401);
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function html(body: string): Response {
  return new Response(body, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

function twiml(body: string): Response {
  return new Response(body, {
    headers: { "Content-Type": "text/xml; charset=utf-8" },
  });
}
