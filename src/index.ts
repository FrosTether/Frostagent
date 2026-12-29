import {
  adminStatus,
  containsCode,
  currentBrain,
  dailyLimit,
  runCommand,
  tryUnlock,
} from "./admin";
import {
  BUSY_TEXT,
  DENIED_TEXT,
  facebookIntro,
  helpText,
  SLOW_DOWN_TEXT,
  startText,
  stopText,
  systemPrompt,
} from "./agent";
import { askBrain, sha256Hex } from "./brains";
import {
  type FacebookMessage,
  facebookMessages,
  isFacebookContact,
  isValidFacebookSignature,
  sendFacebook,
} from "./facebook";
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

const HOURLY_TEXTS = 30; // per phone

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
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
        const denied = await requireConsole(request, env);
        if (denied) return denied;
        return json({
          agent: agentName,
          ...(await adminStatus(store, env)),
          twilio: Boolean(env.TWILIO_AUTH_TOKEN && env.TWILIO_PHONE_NUMBER),
          facebook: facebookReady(env) && Boolean(env.META_API_KEY),
        });
      }
      if (request.method === "GET" && url.pathname === "/api/threads") {
        const denied = await requireConsole(request, env);
        if (denied) return denied;
        return json({ threads: await store.listThreads() });
      }
      if (request.method === "GET" && url.pathname.startsWith("/api/threads/")) {
        const denied = await requireConsole(request, env);
        if (denied) return denied;
        const id = decodeURIComponent(url.pathname.slice("/api/threads/".length));
        const phone = isFacebookContact(id) ? id : normalizePhone(id);
        if (!phone) return json({ error: "Phone number is required." }, 400);
        return json({
          thread: await store.getThread(phone),
          messages: await store.listMessages(phone),
        });
      }
      if (request.method === "POST" && url.pathname === "/api/inbound") {
        const denied = await requireConsole(request, env);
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
      if (request.method === "POST" && url.pathname === "/api/admin") {
        const denied = await requireConsole(request, env);
        if (denied) return denied;
        const payload = (await request.json()) as { command?: string };
        const reply = await runCommand(store, env, "console", payload.command ?? "");
        return json({ reply });
      }
      if (request.method === "POST" && url.pathname === "/sms") {
        return handleTwilio(request, env, store, agentName);
      }
      if (request.method === "GET" && url.pathname === "/facebook") {
        return verifyFacebook(url, env);
      }
      if (request.method === "POST" && url.pathname === "/facebook") {
        return handleFacebook(request, env, ctx, store, agentName);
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

  // Without the token a forged text can't be told from a real one, so refuse them all.
  if (!env.TWILIO_AUTH_TOKEN) return new Response("Twilio is not configured", { status: 503 });
  const valid = isValidTwilioSignature({
    authToken: env.TWILIO_AUTH_TOKEN,
    signature: request.headers.get("X-Twilio-Signature") ?? "",
    url: signedUrl(request, env.PUBLIC_URL),
    params,
  });
  if (!valid) return new Response("Forbidden", { status: 403 });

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

function facebookReady(env: Env): boolean {
  return Boolean(env.FB_APP_SECRET && env.FB_PAGE_TOKEN && env.FB_VERIFY_TOKEN);
}

async function verifyFacebook(url: URL, env: Env): Promise<Response> {
  if (!facebookReady(env)) return new Response("Facebook is not configured", { status: 503 });
  const token = url.searchParams.get("hub.verify_token") ?? "";
  const matches = (await sha256Hex(token)) === (await sha256Hex(env.FB_VERIFY_TOKEN ?? ""));
  if (url.searchParams.get("hub.mode") !== "subscribe" || !matches) {
    return new Response("Forbidden", { status: 403 });
  }
  return new Response(url.searchParams.get("hub.challenge") ?? "");
}

async function handleFacebook(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  store: Store,
  agentName: string,
): Promise<Response> {
  if (!facebookReady(env)) return new Response("Facebook is not configured", { status: 503 });
  const raw = new Uint8Array(await request.arrayBuffer());
  const signature = request.headers.get("X-Hub-Signature-256") ?? "";
  if (!isValidFacebookSignature(env.FB_APP_SECRET ?? "", signature, raw)) {
    return new Response("Forbidden", { status: 403 });
  }
  const messages = facebookMessages(JSON.parse(new TextDecoder().decode(raw)));
  // Facebook wants an answer within 5 seconds, so the model runs after this response.
  ctx.waitUntil(
    Promise.all(messages.map((message) => answerFacebook(message, env, store, agentName))),
  );
  return new Response("EVENT_RECEIVED");
}

async function answerFacebook(
  message: FacebookMessage,
  env: Env,
  store: Store,
  agentName: string,
): Promise<void> {
  try {
    if (!(await store.claimFacebookMessage(message.mid))) return;
    const isNew = !(await store.getThread(message.contact));
    const { reply } = await handleInbound({
      store,
      env,
      agentName,
      phone: message.contact,
      body: message.body,
      source: "facebook",
    });
    if (!reply) return;
    const text = isNew ? `${facebookIntro(agentName)}\n\n${reply}` : reply;
    await sendFacebook(env.FB_PAGE_TOKEN ?? "", message.contact, text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unexpected error";
    console.error(JSON.stringify({ event: "facebook_failed", message: detail }));
  }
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
  if (await store.isBlocked(phone)) return { reply: null, optedOut: false };

  const isCode = containsCode(env, phone, body);
  const isCommand = !isCode && body.startsWith("/") && (await store.isAdmin(phone));
  await store.addMessage({
    phone,
    direction: "in",
    body: isCode ? "/••••" : body,
    source: isCode || isCommand ? "admin" : source,
  });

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

  if (isCommand) {
    const reply = await runCommand(store, env, phone, body);
    await store.addMessage({ phone, direction: "out", body: reply, source: "admin" });
    return { reply, optedOut: false };
  }

  const recent = await store.countInbound(phone, new Date(Date.now() - 3_600_000).toISOString());
  if (recent > HOURLY_TEXTS) {
    // Say so once, then stay quiet so a flood costs nothing.
    if (recent > HOURLY_TEXTS + 1) return { reply: null, optedOut: false };
    await store.addMessage({ phone, direction: "out", body: SLOW_DOWN_TEXT, source });
    return { reply: SLOW_DOWN_TEXT, optedOut: false };
  }

  if (isCode) {
    const reply = (await tryUnlock(store, env, phone, body)) ?? DENIED_TEXT;
    await store.addMessage({ phone, direction: "out", body: reply, source: "admin" });
    return { reply, optedOut: false };
  }

  const thread = await store.getThread(phone);
  if (thread?.optedOut) {
    return { reply: null, optedOut: true };
  }

  const reply = await answer({ store, env, agentName, phone, body, source });
  await store.addMessage({ phone, direction: "out", body: reply, source });
  return { reply, optedOut: false };
}

async function answer(input: {
  store: Store;
  env: Env;
  agentName: string;
  phone: string;
  body: string;
  source: Source;
}): Promise<string> {
  const { store, env, agentName, phone, body, source } = input;
  const facebook = source === "facebook";
  if (!(await store.claimAiCall(dailyLimit(env)))) {
    console.warn(JSON.stringify({ event: "daily_ai_limit_reached" }));
    return BUSY_TEXT;
  }
  const history = (await store.listMessages(phone)).slice(0, -1);
  const salesInfo =
    (await store.getSetting("sales")) === "on" ? await store.getSetting("sales_info") : null;
  const result = await askBrain(facebook ? "muse" : await currentBrain(store), {
    env,
    phone,
    system: systemPrompt(agentName, salesInfo ?? "", facebook ? "Facebook Messenger" : "SMS"),
    history: history.filter((message) => message.source !== "admin"),
    inbound: body,
  });
  if (result.ok) return result.text;
  console.error(JSON.stringify({ event: "brain_failed", message: result.error }));
  return BUSY_TEXT;
}

async function requireConsole(request: Request, env: Env): Promise<Response | null> {
  const token = env.CONSOLE_TOKEN?.trim();
  // No token set means nobody gets in, because these routes expose private texts.
  if (!token) return json({ error: "Set CONSOLE_TOKEN to use the console." }, 503);
  const header = request.headers.get("Authorization") ?? "";
  if ((await sha256Hex(header)) === (await sha256Hex(`Bearer ${token}`))) return null;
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
