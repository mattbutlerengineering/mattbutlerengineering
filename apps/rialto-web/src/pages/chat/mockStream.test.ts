import { describe, expect, it } from "vitest";
import { mockStream } from "./mockStream";

async function collect(body: Record<string, unknown>): Promise<Array<Record<string, unknown>>> {
  const lines: Array<Record<string, unknown>> = [];
  for await (const line of mockStream({ url: "mock", body })) {
    lines.push(line as Record<string, unknown>);
  }
  return lines;
}

const say = (content: string) => ({ messages: [{ role: "user", content }] });

describe("mockStream", () => {
  it("proposes a write for a booking request, with editable fields", async () => {
    const lines = await collect(say("Book a table for 4 tonight at 7"));
    const request = lines.find((l) => l.type === "action_request");
    expect(request).toBeDefined();
    expect(Array.isArray(request?.fields)).toBe(true);
    expect((request?.fields as Array<{ kind: string }>).map((f) => f.kind)).toContain("partySize");
  });

  it("shows a running then complete tool status and a resource card for a lookup", async () => {
    const lines = await collect(say("How many covers do we have tonight?"));
    const statuses = lines.filter((l) => l.type === "tool_status").map((l) => l.status);
    expect(statuses).toEqual(["running", "complete"]);
    expect(lines.some((l) => l.type === "resource_card")).toBe(true);
  });

  it("confirms the save when the host replays an actionConfirm", async () => {
    const lines = await collect({ ...say("Book a table"), actionConfirm: { actionId: "demo-1" } });
    expect(lines.some((l) => l.type === "tool_status" && l.status === "complete")).toBe(true);
    expect(lines.some((l) => l.type === "text")).toBe(true);
  });

  it("marks the save undoable for five minutes", async () => {
    const before = Date.now();
    const lines = await collect({ ...say("Book a table"), actionConfirm: { actionId: "demo-1" } });
    const report = lines.find((l) => l.type === "tool_status" && l.status === "complete");
    const until = Date.parse(String(report?.undoableUntil));
    expect(until - before).toBeGreaterThanOrEqual(5 * 60_000 - 1000);
    expect(until - before).toBeLessThanOrEqual(5 * 60_000 + 5000);
  });

  it("says which screen it can see, and that it cannot see one once removed", async () => {
    const withScreen = await collect({ ...say("What is on my screen?"), reservationId: "123" });
    expect(withScreen[0]?.content).toMatch(/reservation #123/i);
    const without = await collect(say("What is on my screen?"));
    expect(without[0]?.content).toMatch(/cannot see/i);
  });

  it("falls back to a plain text reply that names what the agent can do", async () => {
    const lines = await collect(say("hello"));
    expect(lines).toHaveLength(1);
    expect(lines[0]?.type).toBe("text");
  });
});
