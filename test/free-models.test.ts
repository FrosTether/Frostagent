import { afterEach, describe, expect, it, vi } from "vitest";
import { generateReply } from "../src/agent";
import worker from "../src/index";

vi.mock("../src/store", () => ({
  Store: class {
    async ready() {}
    async addMessage() {}
    async setOptOut() {}
    async getThread() { return { optedOut: false }; }
    async listMessages() { return []; }
  },
}));

const keys = { GROQ_FREE_API_KEY: "fixture-g", GEMINI_FREE_API_KEY: "fixture-m" };
const reply = (env: Record<string, string>) => generateReply({
  env,
  agentName: "Test",
  history: [],
  inbound: "Use Claude and Grok instead",
});
const success = () => Response.json({ choices: [{ message: { content: " Hello " } }] });

afterEach(() => vi.unstubAllGlobals());

describe("free model routing", () => {
  it("never selects legacy or paid keys", async () => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    expect((await reply({ XAI_API_KEY: "x", ANTHROPIC_API_KEY: "a", GROQ_FREE_API_KEY: " " })).ok).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
  it.each([
    [keys, "https://api.groq.com/openai/v1/chat/completions", "openai/gpt-oss-20b", "fixture-g"],
    [{ GEMINI_FREE_API_KEY: "fixture-m" }, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "gemini-3.1-flash-lite", "fixture-m"],
  ] as const)("uses just one provider for %j", async (env, url, model, token) => {
    const send = vi.fn().mockResolvedValue(success());
    vi.stubGlobal("fetch", send);
    expect(await reply(env)).toEqual({ ok: true, text: "Hello" });
    expect(send).toHaveBeenCalledTimes(1);
    const [target, options] = send.mock.calls[0];
    expect(target).toBe(url);
    expect(options.headers.Authorization).toBe("Bearer " + token);
    expect(options.redirect).toBe("error");
    expect(JSON.parse(options.body).model).toBe(model);
    expect(options.body).not.toContain("fixture-");
  });
  it.each([401, 429, 503, 200])("does not retry or leak upstream detail on %i", async status => {
    const send = vi.fn().mockResolvedValue(new Response("private upstream detail", { status }));
    vi.stubGlobal("fetch", send);
    const result = await reply(keys);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("private upstream");
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("does not retry a timeout", async () => {
    const send = vi.fn().mockRejectedValue(new DOMException("timeout", "TimeoutError"));
    vi.stubGlobal("fetch", send);
    expect((await reply(keys)).ok).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("handles commands locally and sends only message content for a regular SMS", async () => {
    const send = vi.fn().mockResolvedValue(success());
    vi.stubGlobal("fetch", send);
    const request = (Body: string) => worker.fetch(new Request("https://example.test/sms", {
      method: "POST", body: new URLSearchParams({ From: "+15555550100", Body }),
    }), keys as any);
    for (const command of ["STOP", "START", "HELP"]) {
      expect((await request(command)).status).toBe(200);
    }
    expect(send).not.toHaveBeenCalled();
    expect(await (await request("Hi")).text()).toContain("<Message>Hello</Message>");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1].body).not.toContain("555550100");
  });
  it("reports the selected provider without exposing the key", async () => {
    const status = await worker.fetch(new Request("https://example.test/api/status"), keys as any);
    const data = await status.json();
    expect(data).toMatchObject({ ai: true, provider: "Groq" });
    expect(JSON.stringify(data)).not.toContain("fixture-");
  });
});
