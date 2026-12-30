import {
  adminStatus,
  containsCode,
  currentBrain,
  dailyLimit,
  isOwner,
  runCommand,
  searchLimit,
  tryUnlock,
} from "./admin";
import {
  assistantPrompt,
  BUSY_TEXT,
  DENIED_TEXT,
  facebookIntro,
  smsIntro,
  helpText,
  SLOW_DOWN_TEXT,
  startText,
  stopText,
  systemPrompt,
} from "./agent";
import { appAsset } from "./app";
import {
  askBrain,
  BRAIN_LABEL,
  brainReady,
  needsSearch,
  routeAuto,
  sha256Hex,
  taggedBrain,
  withBackups,
  type Model,
} from "./brains";
import {
  type FacebookMessage,
  facebookMessages,
  isFacebookContact,
  isValidFacebookSignature,
  sendFacebook,
} from "./facebook";
import { inkboxText, isValidInkboxRequest, sendInkbox, type InkboxText } from "./inkbox";
import { contactCard, publicPage } from "./pages";
import { Store } from "./store";
import {
  commandOf,
  formParams,
  isValidTwilioSignature,
  normalizePhone,
  sendSms,
  signedUrl,
  twimlEmpty,
  twimlMessage,
} from "./twilio";
import type { AgentSecrets, Source } from "./types";
import { consolePage } from "./ui";

type Env = Cloudflare.Env & AgentSecrets;

const HOURLY_TEXTS = 30; // per phone
const OWNER_THREAD = "owner"; // not a phone number, so no text can land in it
type Line = "public" | "assistant";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" || request.method === "HEAD") {
      const page = publicPage(url.pathname);
      if (page) return html(page);
      const asset = appAsset(url.pathname, env.AGENT_NAME || "Frostagent");
      if (asset) return asset;
      if (url.pathname === "/contact.vcf") {
        return new Response(contactCard(url.origin), {
          headers: {
            "Content-Type": "text/vcard; charset=utf-8",
            "Content-Disposition": 'attachment; filename="Finux.vcf"',
          },
        });
      }
    }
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
          assistantLine: Boolean(env.ASSISTANT_PHONE_NUMBER),
        });
      }
      if (request.method === "GET" && url.pathname === "/api/threads") {
        const denied = await requireConsole(request, env);
        if (denied) return denied;
        return json({ threads: (await store.listThreads()).filter((thread) => thread.phone !== OWNER_THREAD) });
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
      if (url.pathname === "/api/assistant" && (request.method === "GET" || request.method === "POST")) {
        const denied = await requireConsole(request, env);
        if (denied) return denied;
        if (request.method === "GET") return json({ messages: await store.listMessages(OWNER_THREAD) });
        const payload = (await request.json()) as { body?: string };
        const body = (payload.body ?? "").trim();
        if (!body) return json({ error: "Type a message first." }, 400);
        return json({ reply: await answerOwner(store, env, agentName, body) });
      }
      if (request.method === "POST" && url.pathname === "/api/admin") {
        const denied = await requireConsole(request, env);
        if (denied) return denied;
        const payload = (await request.json()) as { command?: string };
        const reply = await runCommand(store, env, "console", payload.command ?? "");
        return json({ reply });
      }
      if (request.method === "POST" && url.pathname === "/sms") {
        return handleTwilio(request, env, ctx, store, agentName);
      }
      if (request.method === "POST" && url.pathname === "/inkbox") {
        return handleInkbox(request, env, ctx, store, agentName);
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
  ctx: ExecutionContext,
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

  // Two numbers, two jobs. The private one answers only the owner, so strangers can't spend on it.
  const ours = normalizePhone(params.To ?? "");
  const assistantNumber = normalizePhone(env.ASSISTANT_PHONE_NUMBER ?? "");
  const line: Line = assistantNumber && ours === assistantNumber ? "assistant" : "public";
  if (line === "assistant" && !isOwner(env, phone)) return twiml(twimlEmpty());

  // A web search outlasts Twilio's 15 seconds, so the answer goes out as a separate text.
  const background =
    line === "assistant" &&
    needsSearch(body) &&
    Boolean(env.TWILIO_ACCOUNT_SID) &&
    brainReady("claude", env);
  const isNew = line === "public" && commandOf(body) === null && !(await store.getThread(phone));
  const run = handleInbound({ store, env, agentName, phone, body, source: "twilio", line, patient: background });
  if (background) {
    ctx.waitUntil(
      run
        .then(async ({ reply }) => {
          if (!reply) return;
          await sendSms({
            accountSid: env.TWILIO_ACCOUNT_SID ?? "",
            authToken: env.TWILIO_AUTH_TOKEN ?? "",
            from: params.To ?? "",
            to: params.From ?? "",
            body: reply,
          });
        })
        .catch((error) => {
          const detail = error instanceof Error ? error.message : "unexpected error";
          console.error(JSON.stringify({ event: "background_reply_failed", message: detail }));
        }),
    );
    return twiml(twimlEmpty());
  }
  const result = await run;

  if (!result.reply) return twiml(twimlEmpty());
  return twiml(twimlMessage(isNew ? `${smsIntro(agentName)}\n\n${result.reply}` : result.reply));
}

async function handleInkbox(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  store: Store,
  agentName: string,
): Promise<Response> {
  if (!env.INKBOX_API_KEY || !env.OWNER_PHONES) {
    return new Response("Inkbox is not configured", { status: 503 });
  }
  const authorization = request.headers.get("Authorization") ?? "";
  if (!(await isValidInkboxRequest(env.INKBOX_API_KEY, authorization))) {
    return new Response("Forbidden", { status: 403 });
  }
  const text = inkboxText(await request.json());
  // This line is the owner's private assistant, so anyone else gets silence.
  if (!text || !isOwner(env, text.phone)) return new Response("Ignored");
  // The model can be slow, so it runs after this response.
  ctx.waitUntil(answerInkbox(text, env, store, agentName));
  return new Response("OK");
}

async function answerInkbox(text: InkboxText, env: Env, store: Store, agentName: string): Promise<void> {
  try {
    // Inkbox may deliver an event twice.
    if (!(await store.claimFacebookMessage(`inkbox:${text.id}`))) return;
    const reply = await inkboxReply(text, env, store, agentName);
    if (reply) await sendInkbox(env.INKBOX_API_KEY ?? "", text.conversation, reply);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unexpected error";
    console.error(JSON.stringify({ event: "inkbox_failed", message: detail }));
  }
}

async function inkboxReply(
  { phone, body }: InkboxText,
  env: Env,
  store: Store,
  agentName: string,
): Promise<string | null> {
  if (!body) return "I can't open photos or voice notes here yet. Type it out and I'll answer.";
  if (commandOf(body) === "stop") return null;
  // A sender's number can be faked, so commands still need the admin code here.
  if (containsCode(env, phone, body)) return (await tryUnlock(store, env, phone, body)) ?? DENIED_TEXT;
  if (body.startsWith("/")) {
    return (await store.isAdmin(phone))
      ? runCommand(store, env, phone, body)
      : "Commands are locked here. Send your admin code first, or use the app.";
  }
  // Cloudflare stops work 30 seconds after the response, and sending takes a moment too.
  return askOwnerBrains(store, env, agentName, body, 23_000);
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
  line?: Line;
  /** True when the answer can take a while because nobody is waiting on the line. */
  patient?: boolean;
}): Promise<{ reply: string | null; optedOut: boolean }> {
  const { store, env, agentName, phone, body, source, line = "public", patient = false } = input;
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

  const reply = await answer({ store, env, agentName, phone, body, source, line, patient });
  await store.addMessage({ phone, direction: "out", body: reply, source });
  return { reply, optedOut: false };
}

/** The owner's app chat. The console token already proved who is asking. */
async function answerOwner(store: Store, env: Env, agentName: string, body: string): Promise<string> {
  if (body.startsWith("/")) {
    // Commands stay out of the saved chat, in case one is the admin code.
    return runCommand(store, env, "console", body);
  }
  return askOwnerBrains(store, env, agentName, body, 60_000);
}

/** One chat with the owner, whether it arrives from the app or by text. */
async function askOwnerBrains(
  store: Store,
  env: Env,
  agentName: string,
  body: string,
  budgetMs: number,
): Promise<string> {
  const phone = OWNER_THREAD;
  await store.addMessage({ phone, direction: "in", body, source: "console" });
  const reply = await answer({
    store, env, agentName, phone, body, source: "console", line: "assistant", patient: true, budgetMs,
  });
  await store.addMessage({ phone, direction: "out", body: reply, source: "console" });
  return reply;
}

async function answer(input: {
  store: Store;
  env: Env;
  agentName: string;
  phone: string;
  body: string;
  source: Source;
  line: Line;
  patient: boolean;
  /** Longest the owner's answer may take, backups included. */
  budgetMs?: number;
}): Promise<string> {
  const { store, env, agentName, phone, body, source, line, patient, budgetMs } = input;
  const started = Date.now();
  const facebook = source === "facebook";
  const canSearch = line === "assistant" || source === "console";
  const setting = facebook ? "muse" : await currentBrain(store);
  let brain: Model | null;
  let search = false;
  const tagged = budgetMs ? taggedBrain(body) : null;
  if (tagged) {
    brain = tagged;
    search = tagged === "claude" && needsSearch(body);
  } else if (setting === "auto") {
    const route = routeAuto(env, body, canSearch);
    brain = route?.brain ?? null;
    search = route?.search ?? false;
  } else {
    brain = setting;
    search = canSearch && setting === "claude" && needsSearch(body);
  }
  if (!brain) return BUSY_TEXT;
  if (!(await store.claimAiCall(dailyLimit(env)))) {
    console.warn(JSON.stringify({ event: "daily_ai_limit_reached" }));
    return BUSY_TEXT;
  }
  const history = (await store.listMessages(phone)).slice(0, -1);
  const salesInfo =
    (await store.getSetting("sales")) === "on" ? await store.getSetting("sales_info") : null;
  // Searches cost the most, so they have their own, smaller daily limit.
  if (search && !(await store.claimAiCall(searchLimit(env), `search:${new Date().toISOString().slice(0, 10)}`))) {
    search = false;
  }
  const question = {
    env,
    phone,
    system:
      line === "assistant"
        ? assistantPrompt(agentName)
        : systemPrompt(agentName, salesInfo ?? "", facebook ? "Facebook Messenger" : "SMS"),
    history: history.filter((message) => message.source !== "admin"),
    inbound: body,
  };
  // The owner's messages move on to the next model when one fails. Everyone else gets one try.
  for (const candidate of budgetMs ? withBackups(brain, env) : [brain]) {
    const first = candidate === brain;
    const searching = search && first;
    let timeoutMs = searching ? (source === "console" ? 60_000 : patient ? 25_000 : 12_000) : undefined;
    if (budgetMs) {
      const left = budgetMs - (Date.now() - started);
      if (left < 2000) break;
      // Leave the backups enough time to answer.
      timeoutMs = Math.min(left, first ? budgetMs * (searching ? 0.75 : 0.5) : 8000);
    }
    const result = await askBrain(candidate, {
      ...question,
      model: (await store.getSetting(`model:${candidate}`)) || undefined,
      search: searching,
      timeoutMs,
    });
    if (result.ok) {
      if (!tagged) return result.text;
      return first
        ? `${BRAIN_LABEL[candidate]}: ${result.text}`
        : `${BRAIN_LABEL[tagged]} ${brainReady(tagged, env) ? "didn't answer" : "isn't connected yet"}, so this is ${BRAIN_LABEL[candidate]}: ${result.text}`;
    }
    console.error(JSON.stringify({ event: "brain_failed", message: result.error }));
  }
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
