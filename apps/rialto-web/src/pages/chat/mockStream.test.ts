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

  it("proposes a plan with ordered steps for a move request", async () => {
    const lines = await collect(say("Move tonight's 7pm bookings to 8pm"));
    const plan = lines.find((l) => l.type === "plan");
    expect(plan?.planId).toBe("demo-plan");
    expect((plan?.steps as Array<{ id: string; label: string }>).map((s) => s.id)).toEqual([
      "find",
      "move",
      "notify",
    ]);
  });

  it("runs the plan's tools one after another when staff proceed", async () => {
    const lines = await collect(say("Go ahead with the plan."));
    const tools = lines.filter((l) => l.type === "tool_status");
    expect(tools.map((l) => `${l.tool}:${l.status}`)).toEqual([
      "find_bookings:running",
      "find_bookings:complete",
      "move_bookings:running",
      "move_bookings:complete",
      "notify_guests:running",
      "notify_guests:complete",
    ]);
    expect(lines.at(-1)?.type).toBe("text");
  });

  it("acknowledges a cancelled plan without running tools", async () => {
    const lines = await collect(say("Cancel the plan."));
    expect(lines.some((l) => l.type === "tool_status")).toBe(false);
    expect(lines.some((l) => l.type === "text")).toBe(true);
  });

  it("answers the waitlist chip with the waitlist, not the guest citations", async () => {
    const lines = await collect(say("Who is on the waitlist?"));
    expect(lines.some((l) => l.type === "sources")).toBe(false);
    expect(lines.find((l) => l.type === "text")?.content).toMatch(/waiting|waitlist/i);
  });

  it("does not draft a booking for the 'Hold table' chip", async () => {
    const lines = await collect(say("Hold table 12 for them"));
    expect(lines.some((l) => l.type === "action_request")).toBe(false);
  });

  it("drafts a booking for 'this Friday' instead of answering about the screen", async () => {
    const lines = await collect(say("Book a table for this Friday"));
    expect(lines.some((l) => l.type === "action_request")).toBe(true);
  });

  it("reports the changed booking when the change card is confirmed", async () => {
    const lines = await collect({ ...say("Change it"), actionConfirm: { actionId: "demo-2" } });
    expect(lines.find((l) => l.type === "text")?.content).toMatch(/party of 6.*8:00 PM/);
  });

  it("still reports the original booking when the first card is confirmed", async () => {
    const lines = await collect({ ...say("Book"), actionConfirm: { actionId: "demo-1" } });
    expect(lines.find((l) => l.type === "text")?.content).toMatch(/party of 4.*7:00 PM/);
  });

  it("reports the confirmed booking fields after the proposal card was edited", async () => {
    const lines = await collect({
      ...say("Book a table"),
      actionConfirm: {
        actionId: "demo-1",
        toolName: "make_reservation",
        toolInput: {
          guestName: "Jordan Hale",
          partySize: 8,
          date: "2026-12-19",
          time: "18:30",
        },
      },
    });
    expect(lines.find((l) => l.type === "text")?.content).toBe(
      "Booked. Jordan Hale, party of 8, Saturday at 6:30 PM."
    );
  });

  it("reports the confirmed change fields after edits and a revert", async () => {
    const lines = await collect({
      ...say("Change Avery's booking to 6 people at 8"),
      actionConfirm: {
        actionId: "demo-2",
        toolName: "make_reservation",
        toolInput: {
          guestName: "Avery Chen",
          partySize: 2,
          date: "2026-12-18",
          time: "19:00",
        },
      },
    });
    expect(lines.find((l) => l.type === "text")?.content).toBe(
      "Changed. Avery Chen, party of 2, Friday at 7:00 PM."
    );
  });
});
