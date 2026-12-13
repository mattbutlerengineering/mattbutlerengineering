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

  it("falls back to a plain text reply that names what the agent can do", async () => {
    const lines = await collect(say("hello"));
    expect(lines).toHaveLength(1);
    expect(lines[0]?.type).toBe("text");
  });

  it("proposes a change with a previous value on the changed fields only", async () => {
    const lines = await collect(say("Change Avery's booking to 6 people at 8"));
    const request = lines.find((l) => l.type === "action_request");
    const fields = request?.fields as Array<{ field: string; previous?: unknown }>;
    expect(fields.filter((f) => f.previous !== undefined).map((f) => f.field)).toEqual([
      "partySize",
      "time",
    ]);
  });

  it("answers with numbered citations and the sources they point to", async () => {
    const lines = await collect(say("Who is Avery Chen?"));
    const text = lines.find((l) => l.type === "text");
    expect(text?.content).toMatch(/\[\^1\]/);
    const sources = lines.find((l) => l.type === "sources")?.sources as Array<{
      label: string;
      href?: string;
    }>;
    expect(sources[0]?.label).toBe("Reservation for Avery Chen");
    expect(sources[0]?.href).toMatch(/^\//);
    expect(sources.some((source) => source.href === undefined)).toBe(true);
  });

  it("offers follow-up suggestions after a lookup", async () => {
    const lines = await collect(say("How many covers do we have tonight?"));
    const event = lines.find((l) => l.type === "suggestions");
    expect(Array.isArray(event?.items)).toBe(true);
    expect((event?.items as string[]).length).toBeGreaterThanOrEqual(1);
    expect((event?.items as string[]).length).toBeLessThanOrEqual(3);
  });

  it("offers follow-up suggestions after a confirmed booking", async () => {
    const lines = await collect({ ...say("Book a table"), actionConfirm: { actionId: "demo-1" } });
    expect(lines.some((l) => l.type === "suggestions")).toBe(true);
  });

  it("asks a clarifying question with options when asked to", async () => {
    const lines = await collect(say("Ask me which service to book"));
    const question = lines.find((l) => l.type === "question");
    expect(question?.prompt).toEqual(expect.any(String));
    expect((question?.options as Array<{ value: string }>).length).toBeGreaterThanOrEqual(2);
    expect(question?.allowOther).toBe(true);
  });

  it("acknowledges the answer to the question", async () => {
    const lines = await collect(say("Dinner"));
    expect(lines.some((l) => l.type === "question")).toBe(false);
    expect(lines.find((l) => l.type === "text")?.content).toMatch(/dinner/i);
  });
});
