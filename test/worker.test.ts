import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createExecutionContextStub } from "./context";
import { getPlatformProxy } from "wrangler";
import worker from "../src/index";
import { inkboxHookToken } from "../src/inkbox";
import type { AgentSecrets } from "../src/types";

// Made-up values. Real codes, keys and phone numbers never go in this repo.
const OWNER = "+15555550199";
const STRANGER = "+15555550100";
const CODE = "/424242424";
const SECRETS: AgentSecrets = {
  XAI_API_KEY: "test-xai",
  ANTHROPIC_API_KEY: "test-claude",
  CONSOLE_TOKEN: "test-console",
  PUBLIC_URL: "https://agent.test",
  TWILIO_AUTH_TOKEN: "test-twilio",
  ADMIN_CODE: "424242424",
  OWNER_PHONES: OWNER,
};

let proxy: Awaited<ReturnType<typeof getPlatformProxy<Cloudflare.Env>>>;
let calls: Array<{ url: string; body: any; headers: Headers }>;

beforeAll(async () => {
  proxy = await getPlatformProxy<Cloudflare.Env>({ persist: false });
});
afterAll(() => proxy.dispose());

beforeEach(async () => {
  const { results } = await proxy.env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'",
  ).all<{ name: string }>();
  for (const { name } of results) await proxy.env.DB.prepare(`DROP TABLE ${name}`).run();

  calls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const raw = init?.body ? String(init.body) : null;
    let body: any = raw;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {} // Twilio's REST API takes a form, not JSON
    calls.push({ url, body, headers: new Headers(init?.headers) });
    if (url.includes("api.anthropic.com")) {
      return Response.json({
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: body.model,
        content: [{ type: "text", text: "from claude" }],
        stop_reason: "end_turn",
        usage: { input_tokens: 1, output_tokens: 1 },
      });
    }
    if (url.includes("frozen.test")) return Response.json({ choices: [{ message: { content: "from frozen" } }] });
    if (url.includes("api.x.ai")) return Response.json({ choices: [{ message: { content: "from grok" } }] });
    if (url.includes("api.openai.com")) return Response.json({ choices: [{ message: { content: "from gpt" } }] });
    if (url.includes("api.deepseek.com")) return Response.json({ choices: [{ message: { content: "from deepseek" } }] });
    if (url.includes("generativelanguage")) return Response.json({ choices: [{ message: { content: "from gemini" } }] });
    if (url.includes("api.twilio.com")) return Response.json({ sid: "SM1" });
    if (url.includes("api.meta.ai")) return Response.json({ choices: [{ message: { content: "from muse" } }] });
    return new Response("ok");
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function send(path: string, init: RequestInit = {}, secrets: AgentSecrets = SECRETS) {
  const ctx = createExecutionContextStub();
  const response = await worker.fetch(new Request(`https://agent.test${path}`, init), { ...proxy.env, ...secrets }, ctx);
  await ctx.settled();
  return response;
}
async function text(phone: string, body: string, secrets: AgentSecrets = SECRETS): Promise<string | null> {
  const response = await send(
    "/api/inbound",
    {
      method: "POST",
      headers: { Authorization: "Bearer test-console" },
      body: JSON.stringify({ phone, body }),
    },
    secrets,
  );
  return ((await response.json()) as { reply: string | null }).reply;
}
async function everythingStored(): Promise<string> {
  const { results } = await proxy.env.DB.prepare("SELECT * FROM messages").all();
  return JSON.stringify(results);
}

describe("brain switch", () => {
  it("starts on Grok and moves to Claude when the owner sends the code", async () => {
    expect(await text(STRANGER, "hi")).toBe("from grok");
    expect(await text(OWNER, CODE)).toContain("Now using Claude");
    expect(await text(STRANGER, "hi again")).toBe("from claude");
    const claude = calls.find((call) => call.url.includes("anthropic"));
    expect(claude?.body).toMatchObject({ model: "claude-opus-5-6", output_config: { effort: "low" } });
    expect(claude?.body.messages[0]).toEqual({ role: "user", content: "hi" });
  });

  it("prefers the owner's own model, with the rules in the message and a vault per phone", async () => {
    const secrets = { ...SECRETS, FROZEN_AI_URL: "https://frozen.test/v1", FROZEN_AI_KEY: "test-frozen" };
    expect(await text(OWNER, CODE, secrets)).toContain("Now using Frozen AI");
    expect(await text(STRANGER, "remember: something", secrets)).toBe("from frozen");
    await text("+15555550101", "hi", secrets);
    const [first, second] = calls.filter((call) => call.url.includes("frozen.test"));
    expect(first.url).toBe("https://frozen.test/v1/chat/completions");
    expect(first.body.messages).toHaveLength(1);
    expect(first.body.messages[0].content).toMatch(/^You are Frostagent[\s\S]*Protect the owner[\s\S]*remember: something$/);
    expect(first.headers.get("X-Frozen-User")).not.toBe(second.headers.get("X-Frozen-User"));
    expect(first.headers.get("X-Frozen-User")).not.toContain("5555550100");
  });

  it("stays on Grok and says so when nothing else is connected", async () => {
    const reply = await text(OWNER, CODE, { ...SECRETS, ANTHROPIC_API_KEY: "" });
    expect(reply).toContain("Still on Grok");
  });

  it("keeps provider errors out of the text", async () => {
    vi.stubGlobal("fetch", async () => new Response("secret detail", { status: 500 }));
    expect(await text(STRANGER, "hi")).toBe("Sorry, I can't answer right now. Please try again in a few minutes.");
  });
});

describe("admin code", () => {
  it("refuses the right code from any other phone", async () => {
    expect(await text(STRANGER, CODE)).toBe("Sorry, I can't help with that by text.");
    expect(await text(STRANGER, "/block +15555550123")).toBe("from grok");
    expect(await text(STRANGER, "hi")).toBe("from grok");
  });

  it("locks out after five wrong codes, even for the right one", async () => {
    for (let i = 0; i < 5; i++) expect(await text(OWNER, `/11111111${i}`)).toContain("can't help");
    expect(await text(OWNER, CODE)).toContain("can't help");
  });

  it("never stores the code or sends it to a model", async () => {
    await text(OWNER, CODE);
    await text(OWNER, `${CODE} please`);
    await text(OWNER, "my code is 424-242-424");
    await text(STRANGER, CODE);
    await text(OWNER, "hello");
    expect(await everythingStored()).not.toMatch(/424242424|424-242-424/);
    expect(JSON.stringify(calls)).not.toMatch(/424242424|424-242-424/);
  });

  it("expires after 15 minutes and on /lock", async () => {
    await text(OWNER, CODE);
    expect(await text(OWNER, "/status")).toContain("Brain: Claude");
    vi.useFakeTimers({ now: Date.now() + 16 * 60_000, toFake: ["Date"] });
    expect(await text(OWNER, "/status")).toBe("from claude");
    await text(OWNER, CODE);
    expect(await text(OWNER, "/lock")).toBe("Admin is locked.");
    expect(await text(OWNER, "/status")).toBe("from claude");
  });

  it("does nothing when no code is configured", async () => {
    expect(await text(OWNER, "/0000", { ...SECRETS, ADMIN_CODE: "" })).toContain("can't help");
  });
});

describe("firewall", () => {
  it("ignores blocked phones", async () => {
    await text(OWNER, CODE);
    expect(await text(OWNER, `/block ${STRANGER}`)).toBe(`${STRANGER} is blocked.`);
    expect(await text(STRANGER, "hi")).toBeNull();
    await text(OWNER, `/unblock ${STRANGER}`);
    expect(await text(STRANGER, "hi")).toBe("from claude");
  });

  it("warns once after 30 texts an hour, then goes quiet without calling a model", async () => {
    for (let i = 0; i < 30; i++) await text(STRANGER, "spam");
    expect(await text(STRANGER, "spam")).toContain("Please wait");
    expect(await text(STRANGER, "spam")).toBeNull();
    expect(calls).toHaveLength(30);
    expect(await text(STRANGER, "STOP")).toContain("opted out");
  }, 20_000); // 33 texts, and build machines are slow

  it("stops calling models at the daily limit", async () => {
    const secrets = { ...SECRETS, DAILY_AI_LIMIT: "2" };
    await text(STRANGER, "1", secrets);
    await text("+15555550101", "2", secrets);
    expect(await text("+15555550102", "3", secrets)).toContain("can't answer right now");
    expect(calls).toHaveLength(2);
  });

  it("keeps the console locked without the token, or when none is set", async () => {
    for (const path of ["/api/status", "/api/threads", `/api/threads/${STRANGER}`]) {
      expect((await send(path)).status).toBe(401);
      expect((await send(path, {}, { ...SECRETS, CONSOLE_TOKEN: "" })).status).toBe(503);
    }
    const command = { method: "POST", body: JSON.stringify({ command: "/status" }) };
    expect((await send("/api/admin", command)).status).toBe(401);
  });

  it("accepts only texts signed by Twilio", async () => {
    const params = { Body: "hi", From: STRANGER };
    const url = "https://agent.test/sms";
    const signed = createHmac("sha1", "test-twilio").update(`${url}Bodyhi`).update(`From${STRANGER}`).digest("base64");
    const post = (signature: string, secrets = SECRETS) =>
      send(
        "/sms",
        { method: "POST", headers: { "X-Twilio-Signature": signature }, body: new URLSearchParams(params) },
        secrets,
      );
    expect((await post("forged")).status).toBe(403);
    expect((await post(signed, { ...SECRETS, TWILIO_AUTH_TOKEN: "" })).status).toBe(503);
    expect(await (await post(signed)).text()).toMatch(/<Message>Finux: Hi, I(&apos;|\')m Frostagent, an automated AI assistant[\s\S]*from grok<\/Message>/);
    expect(await (await post(signed)).text()).toContain("<Message>from grok</Message>"); // introduced once
  });
});

const ALL: AgentSecrets = {
  ...SECRETS,
  OPENAI_API_KEY: "test-openai",
  GEMINI_API_KEY: "test-gemini",
  DEEPSEEK_API_KEY: "test-deepseek",
  META_API_KEY: "test-meta",
};
async function sms(from: string, to: string, body: string, secrets: AgentSecrets) {
  const params = { Body: body, From: from, To: to };
  const url = "https://agent.test/sms";
  const hmac = createHmac("sha1", "test-twilio").update(url);
  for (const key of Object.keys(params).sort()) hmac.update(key + params[key as keyof typeof params]);
  const ctx = createExecutionContextStub();
  const response = await worker.fetch(
    new Request(url, {
      method: "POST",
      headers: { "X-Twilio-Signature": hmac.digest("base64") },
      body: new URLSearchParams(params),
    }),
    { ...proxy.env, ...secrets },
    ctx,
  );
  await ctx.settled();
  return response.text();
}

const answers = (name: string) => calls.filter((call) => call.url.includes(name));

describe("more models", () => {
  it("talks to each provider in its own format, with the right key", async () => {
    await text(OWNER, CODE, ALL);
    for (const [brain, host, reply] of [
      ["gpt", "api.openai.com", "from gpt"],
      ["gemini", "generativelanguage", "from gemini"],
      ["deepseek", "api.deepseek.com", "from deepseek"],
      ["muse", "api.meta.ai", "from muse"],
    ]) {
      expect(await text(OWNER, `/brain ${brain}`, ALL)).toMatch(/^Now using/);
      expect(await text(STRANGER, "hi", ALL)).toBe(reply);
      const call = answers(host).at(-1)!;
      expect(call.headers.get("Authorization")).toMatch(/^Bearer test-/);
      expect(call.body.messages[0].role).toBe("system");
    }
    expect(answers("api.openai.com")[0].body).toMatchObject({ model: "gpt-6.3-astra", max_completion_tokens: 2000 });
    expect(answers("api.deepseek.com")[0].body.model).toBe("deepseek-flash");
  });

  it("changes a model name by text, and only for known models", async () => {
    await text(OWNER, CODE, ALL);
    expect(await text(OWNER, "/model deepseek deepseek-v4-pro", ALL)).toContain("now uses deepseek-v4-pro");
    await text(OWNER, "/brain deepseek", ALL);
    await text(STRANGER, "hi", ALL);
    expect(answers("api.deepseek.com").at(-1)!.body.model).toBe("deepseek-v4-pro");
    expect(await text(OWNER, "/model deepseek reset", ALL)).toContain("built-in");
    expect(await text(OWNER, "/model claude x", ALL)).toContain("Use /model");
    expect(await text(OWNER, "/model deepseek ab c", ALL)).toContain("now uses ab");
    expect(await text(OWNER, "/model deepseek ../../x?", ALL)).toContain("doesn't look");
  });

  it("won't switch to a model with no key", async () => {
    await text(OWNER, CODE);
    expect(await text(OWNER, "/brain deepseek")).toContain("isn't connected");
  });
});

describe("auto governor", () => {
  const auto = async () => {
    await text(OWNER, CODE, ALL);
    await text(OWNER, "/brain auto", ALL);
  };
  it("sends easy messages to the cheapest model and hard ones to the strongest", async () => {
    await auto();
    expect(await text(STRANGER, "hi", ALL)).toBe("from claude"); // Haiku, through the Anthropic key
    expect(calls.at(-1)?.body.model).toBe("claude-haiku-5-5");
    expect(calls.at(-1)?.body.betas).toBeUndefined();
    await text(STRANGER, "Please explain how a mortgage works", ALL);
    expect(calls.at(-1)?.body.model).toBe("claude-opus-5-6");
    expect(calls.at(-1)?.body.tools).toBeUndefined();
  });

  it("prefers the owner's own model for easy messages, and falls back without Claude", async () => {
    const frozen = { ...ALL, FROZEN_AI_URL: "https://frozen.test/v1", FROZEN_AI_KEY: "k" };
    await auto();
    expect(await text(STRANGER, "hi", frozen)).toBe("from frozen");
    const noClaude = { ...ALL, ANTHROPIC_API_KEY: "" };
    expect(await text(STRANGER, "Please explain how a mortgage works", noClaude)).toBe("from gpt");
  });

  it("never lets a stranger trigger a web search, even on the private line's number", async () => {
    const lines: AgentSecrets = { ...ALL, ASSISTANT_PHONE_NUMBER: "+15555550222", TWILIO_ACCOUNT_SID: "ACtest" };
    await auto();
    await sms(STRANGER, "+15555550111", "what's the weather today", lines);
    await sms(STRANGER, "+15555550222", "what's the weather today", lines);
    await sms(OWNER, "+15555550111", "what's the weather today", lines); // owner, but on the public line
    expect(answers("anthropic").length).toBeGreaterThan(0);
    expect(JSON.stringify(calls)).not.toContain("web_search");
  });
});

describe("two lines", () => {
  const PUBLIC_NUMBER = "+15555550111";
  const PRIVATE_NUMBER = "+15555550222";
  const secrets: AgentSecrets = { ...ALL, TWILIO_ACCOUNT_SID: "ACtest", ASSISTANT_PHONE_NUMBER: PRIVATE_NUMBER };
  it("answers the owner on the private line as an assistant, and nobody else", async () => {
    expect(await sms(OWNER, PRIVATE_NUMBER, "hi", secrets)).toContain("<Message>");
    expect(calls.at(-1)?.body.system ?? calls.at(-1)?.body.messages[0].content).toContain("personal AI assistant");
    const before = calls.length;
    expect(await sms(STRANGER, PRIVATE_NUMBER, "hi", secrets)).not.toContain("<Message>");
    expect(calls).toHaveLength(before);
    expect(await everythingStored()).not.toContain(STRANGER);
  });

  it("keeps the public line as the firewall and sales agent", async () => {
    await sms(STRANGER, PUBLIC_NUMBER, "hi", secrets);
    expect(JSON.stringify(calls.at(-1)?.body)).toContain("Protect the owner");
    expect(JSON.stringify(calls.at(-1)?.body)).not.toContain("personal AI assistant");
  });

  it("searches the web for the owner, then sends the answer as a separate text", async () => {
    await text(OWNER, CODE, secrets);
    await text(OWNER, "/brain auto", secrets);
    const reply = await sms(OWNER, PRIVATE_NUMBER, "what's the weather today", secrets);
    expect(reply).not.toContain("<Message>"); // Twilio gets nothing back, the answer follows
    const search = answers("anthropic").at(-1)!;
    expect(search.body.tools).toEqual([{ type: "web_search_20260318", name: "web_search", max_uses: 2 }]);
    const sent = answers("api.twilio.com").at(-1)!;
    expect(sent.headers.get("Authorization")).toBe(`Basic ${btoa("ACtest:test-twilio")}`);
    expect(sent.body).toContain("To=%2B15555550199");
    expect(sent.body).toContain("From=%2B15555550222");
  });

  it("stops searching at its daily limit but still answers", async () => {
    const limited = { ...secrets, DAILY_SEARCH_LIMIT: "1" };
    await text(OWNER, CODE, limited);
    await text(OWNER, "/brain auto", limited);
    await text(OWNER, "weather today", limited);
    await text(OWNER, "news today", limited);
    const searches = answers("anthropic").filter((call) => call.body.tools);
    expect(searches).toHaveLength(1);
    expect(answers("anthropic").at(-1)?.body.tools).toBeUndefined();
  });
});

describe("facebook", () => {
  const FB: AgentSecrets = {
    ...SECRETS,
    META_API_KEY: "test-meta",
    FB_APP_SECRET: "test-app-secret",
    FB_PAGE_TOKEN: "test-page-token",
    FB_VERIFY_TOKEN: "test-verify",
  };
  const event = (mid: string, body: string, extra = {}) => ({
    sender: { id: "12345" },
    message: { mid, text: body, ...extra },
  });
  const post = (events: unknown[], secrets = FB, key = "test-app-secret") => {
    const body = JSON.stringify({ object: "page", entry: [{ messaging: events }] });
    const signature = `sha256=${createHmac("sha256", key).update(body).digest("hex")}`;
    return send("/facebook", { method: "POST", headers: { "X-Hub-Signature-256": signature }, body }, secrets);
  };
  const sent = () => calls.filter((call) => call.url.includes("graph.facebook.com"));

  it("answers with Muse, saying it is automated the first time only", async () => {
    expect((await post([event("m1", "hi")])).status).toBe(200);
    await post([event("m2", "héllo")]);
    expect(sent().map((call) => call.body.message.text)).toEqual([
      "Hi, I'm Frostagent, an automated AI assistant. Reply STOP to opt out.\n\nfrom muse",
      "from muse",
    ]);
    expect(sent()[0].body).toMatchObject({ recipient: { id: "12345" }, messaging_type: "RESPONSE" });
    expect(sent()[0].headers.get("Authorization")).toBe("Bearer test-page-token");
    expect(sent()[0].url).not.toContain("test-page-token");
    expect(calls.some((call) => call.url.includes("api.x.ai"))).toBe(false);
  });

  it("ignores repeats, echoes and attachments", async () => {
    await post([event("m1", "hi")]);
    await post([event("m1", "hi"), event("m2", "own reply", { is_echo: true }), event("m3", "")]);
    expect(sent()).toHaveLength(1);
  });

  it("refuses forged events, and everything until it is set up", async () => {
    expect((await post([event("m1", "hi")], FB, "wrong")).status).toBe(403);
    expect((await post([event("m1", "hi")], SECRETS)).status).toBe(503);
    expect(calls).toHaveLength(0);
  });

  it("verifies the webhook only with the right token", async () => {
    const path = (token: string) => `/facebook?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=987`;
    expect(await (await send(path("test-verify"), {}, FB)).text()).toBe("987");
    expect((await send(path("wrong"), {}, FB)).status).toBe(403);
    expect((await send(path(""), {}, SECRETS)).status).toBe(503);
  });

  it("never unlocks admin, and can be blocked and opted out", async () => {
    await post([event("m1", CODE)]);
    await post([event("m2", "/status")]);
    expect(sent().map((call) => call.body.message.text).join()).not.toMatch(/Admin on|Brain:/);
    expect(await everythingStored()).not.toContain("424242424");
    await post([event("m3", "STOP")]);
    const before = sent().length;
    await post([event("m4", "hi")]);
    await text(OWNER, CODE);
    expect(await text(OWNER, "/block fb:12345")).toBe("fb:12345 is blocked.");
    await post([event("m5", "START")]);
    expect(sent()).toHaveLength(before);
  });
});

describe("public pages", () => {
  it("shows the carrier pages and contact card without a token", async () => {
    for (const path of ["/sms-info", "/privacy", "/terms"]) {
      const response = await send(path, {}, {});
      expect(response.status).toBe(200);
      expect(await response.text()).toMatch(/STOP/);
    }
    expect(await (await send("/privacy", {}, {})).text()).toContain("do not share mobile information");
    expect(await (await send("/terms", {}, {})).text()).toContain("Message and data rates may apply");
    expect(await (await send("/contact.vcf", {}, {})).text()).toMatch(/^BEGIN:VCARD\r\n[\s\S]*END:VCARD\r\n$/);
  });
});

describe("owner app", () => {
  const auth = { Authorization: "Bearer test-console" };
  const say = (body: string, headers: Record<string, string> = auth) =>
    send("/api/assistant", { method: "POST", headers, body: JSON.stringify({ body }) });

  it("can be installed, and shows no chat without the token", async () => {
    expect(await (await send("/me")).text()).toContain("/me.webmanifest");
    const manifest = (await (await send("/me.webmanifest")).json()) as { icons: Array<{ src: string }> };
    for (const { src } of manifest.icons) {
      const bytes = new Uint8Array(await (await send(src)).arrayBuffer());
      expect([...bytes.slice(1, 4)]).toEqual([80, 78, 71]);
    }
    expect((await say("hi", {})).status).toBe(401);
    expect((await send("/api/assistant")).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("answers as the personal assistant, remembers, and runs commands", async () => {
    await say("/brain claude");
    expect(((await (await say("my dog is Rex")).json()) as any).reply).toBe("from claude");
    await say("stop"); // an ordinary word here, not an opt-out
    await say("what is my dog called");
    const sent = JSON.stringify(calls.at(-1)?.body);
    expect(sent).toContain("personal AI assistant");
    expect(sent).toContain("my dog is Rex");
    const { messages } = (await (await send("/api/assistant", { headers: auth })).json()) as { messages: any[] };
    expect(messages).toHaveLength(6);
    const { threads } = (await (await send("/api/threads", { headers: auth })).json()) as { threads: any[] };
    expect(threads).toHaveLength(0);
  });
});

describe("inkbox line", () => {
  const INK = { ...SECRETS, INKBOX_API_KEY: "test-inkbox", OPENAI_API_KEY: "test-openai" };
  let count = 0;
  async function text(content: string | null, options: { from?: string; auth?: string; secrets?: AgentSecrets; message?: object } = {}) {
    const auth = options.auth ?? `Bearer ${await inkboxHookToken("test-inkbox")}`;
    const message = {
      id: `m${++count}`, conversation_id: "c1", remote_number: options.from ?? OWNER,
      content, direction: "inbound", is_group: false, ...options.message,
    };
    const response = await send(
      "/inkbox",
      { method: "POST", headers: { Authorization: auth }, body: JSON.stringify({ event_type: "imessage.received", data: { message } }) },
      options.secrets ?? INK,
    );
    return { status: response.status, replies: calls.filter((call) => call.url.includes("inkbox.ai")).map((call) => call.body) };
  }
  const setBrain = (name: string) =>
    send("/api/admin", { method: "POST", headers: { Authorization: "Bearer test-console" }, body: JSON.stringify({ command: `/brain ${name}` }) });

  it("answers the owner in the same chat, once per message", async () => {
    await setBrain("claude");
    const { replies } = await text("hello", { message: { id: "same" } });
    expect(replies).toEqual([{ conversation_id: "c1", text: "from claude" }]);
    expect((await text("hello", { message: { id: "same" } })).replies).toHaveLength(1);
  });

  it("refuses forgeries and stays silent for everyone but the owner", async () => {
    expect((await text("hi", { auth: "Bearer nope" })).status).toBe(403);
    expect((await text("hi", { secrets: SECRETS })).status).toBe(503);
    await text("hi", { from: STRANGER });
    await text("hi", { message: { is_group: true } });
    await text("hi", { message: { direction: "outbound" } });
    await text("STOP");
    expect(calls).toHaveLength(0);
  });

  it("sends an @tag to that model and says who answered", async () => {
    await setBrain("claude");
    expect((await text("@grok you there?")).replies.at(-1).text).toBe("Grok: from grok");
    expect((await text("@muse animate us")).replies.at(-1).text).toBe("Muse isn't connected yet, so this is Claude: from claude");
  });

  it("moves to the next model when one is down", async () => {
    await setBrain("claude");
    const stub = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input instanceof Request ? input.url : input).includes("anthropic") ? new Response("down", { status: 500 }) : stub(input, init));
    expect((await text("hello")).replies.at(-1).text).toBe("from grok");
  });

  it("keeps commands behind the admin code", async () => {
    expect((await text("/status")).replies.at(-1).text).toContain("locked");
    expect((await text(CODE)).replies.at(-1).text).toContain("Admin on");
    expect((await text("/status")).replies.at(-1).text).toContain("Brain:");
    expect(calls.some((call) => call.url.includes("anthropic"))).toBe(false);
  });

  it("explains itself when sent only a photo", async () => {
    expect((await text(null)).replies.at(-1).text).toContain("can't open photos");
  });
});

describe("sales and apps", () => {
  it("pitches only with saved facts, and only while sales is on", async () => {
    await text(OWNER, CODE);
    expect(await text(OWNER, "/sales on")).toContain("Add what you sell first");
    await text(OWNER, "/sales info CookAIe is a kitchen app.");
    await text(STRANGER, "hi");
    expect(calls.at(-1)?.body.system).not.toContain("CookAIe");
    await text(OWNER, "/sales on");
    await text(STRANGER, "hi");
    expect(calls.at(-1)?.body.system).toContain("CookAIe is a kitchen app.");
  });

  it("reports which apps answer", async () => {
    const response = await send("/api/admin", {
      method: "POST",
      headers: { Authorization: "Bearer test-console" },
      body: JSON.stringify({ command: "/apps" }),
    });
    expect(((await response.json()) as { reply: string }).reply).toContain("CookAIe: up");
  });
});
