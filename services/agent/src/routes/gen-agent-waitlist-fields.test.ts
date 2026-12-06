import { describe, it, expect, vi } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import { createWaitlistTools } from "./gen-agent-waitlist-tools.js";
import { describeFields } from "./gen-field-descriptors.js";

const log = {
  info: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
} as unknown as FastifyBaseLogger;
const tools = createWaitlistTools(log, {} as never, { venueId: "v1" });

function fieldsFor(toolName: string, input: Record<string, unknown>) {
  const schema = (tools[toolName] as { inputSchema?: unknown }).inputSchema;
  return describeFields(toolName, schema, input);
}

describe("waitlist proposal field descriptors", () => {
  it("add_to_waitlist offers name, party size and phone, prefilled", () => {
    expect(
      fieldsFor("add_to_waitlist", { guestName: "Park", partySize: 3, guestPhone: "+15555550199" })
    ).toEqual([
      { field: "guestName", kind: "text", label: "Guest", value: "Park" },
      { field: "partySize", kind: "partySize", label: "Party size", value: 3 },
      { field: "guestPhone", kind: "text", label: "Phone", value: "+15555550199" },
    ]);
  });

  it.each(["notify_waitlist_party", "remove_from_waitlist"])(
    "%s shows the named party",
    (toolName) => {
      expect(fieldsFor(toolName, { guestName: "Lopez", partySize: 2 })).toEqual([
        { field: "guestName", kind: "text", label: "Guest", value: "Lopez" },
        { field: "partySize", kind: "partySize", label: "Party size", value: 2 },
      ]);
    }
  );

  it("seat_waitlist_party shows the party and the table", () => {
    expect(fieldsFor("seat_waitlist_party", { guestName: "Lopez", table: "Patio 2" })).toEqual([
      { field: "guestName", kind: "text", label: "Guest", value: "Lopez" },
      { field: "partySize", kind: "partySize", label: "Party size", value: undefined },
      { field: "table", kind: "text", label: "Table", value: "Patio 2" },
    ]);
  });
});
