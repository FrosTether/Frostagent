import { describe, expect, it } from "vitest";
import { commandOf, normalizePhone, twimlMessage, xmlEscape } from "../src/twilio";
import { helpText, startText, stopText, systemPrompt } from "../src/agent";

describe("phone helpers", () => {
  it("normalizes US numbers", () => {
    expect(normalizePhone("(555) 555-0100")).toBe("+15555550100");
    expect(normalizePhone("+1 555 555 0100")).toBe("+15555550100");
  });
});

describe("SMS commands", () => {
  it("recognizes opt-out, opt-in, and help", () => {
    expect(commandOf("STOP")).toBe("stop");
    expect(commandOf("start")).toBe("start");
    expect(commandOf("Help")).toBe("help");
    expect(commandOf("what's the weather?")).toBeNull();
  });
});

describe("TwiML", () => {
  it("escapes reply text", () => {
    expect(xmlEscape(`Tom & "Jerry" <3`)).toBe("Tom &amp; &quot;Jerry&quot; &lt;3");
    expect(twimlMessage("A & B")).toContain("<Message>A &amp; B</Message>");
  });
});

describe("agent copy", () => {
  it("keeps SMS replies short and named", () => {
    expect(systemPrompt("Frostagent")).toContain("Frostagent");
    expect(helpText("Frostagent")).toContain("STOP");
    expect(stopText("Frostagent")).toContain("opted out");
    expect(startText("Frostagent")).toContain("STOP to opt out");
  });
});
