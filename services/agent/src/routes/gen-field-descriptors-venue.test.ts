import { describe, it, expect, vi } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import { createAgentTools } from "./gen-agent-tools.js";
import { describeFields } from "./gen-field-descriptors.js";

const log = {
  info: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
  fatal: vi.fn(),
  trace: vi.fn(),
  child: vi.fn(),
  silent: vi.fn(),
  level: "info",
} as unknown as FastifyBaseLogger;

const tools = createAgentTools(log, {} as never, { venueId: "v1" });
const schemaOf = (name: string) => (tools[name] as { inputSchema?: unknown }).inputSchema;
const fieldsOf = (name: string, input: unknown) =>
  describeFields(name, schemaOf(name), input) ?? [];
const kinds = (name: string, input: unknown) =>
  Object.fromEntries(fieldsOf(name, input).map((f) => [f.field, f.kind]));

describe("venue settings and floor plan field descriptors", () => {
  it("update_venue_settings: numbers, text and booleans, each prefilled", () => {
    const input = { maxPartySize: 10, phone: "555-0100", requirePhone: true };
    expect(kinds("update_venue_settings", input)).toEqual({
      maxPartySize: "partySize",
      phone: "text",
      defaultReservationDuration: "number",
      requirePhone: "boolean",
      requireEmail: "boolean",
      confirmationEmailEnabled: "boolean",
      reminderEmailEnabled: "boolean",
    });
    const fields = fieldsOf("update_venue_settings", input);
    expect(fields.find((f) => f.field === "maxPartySize")?.value).toBe(10);
    expect(fields.find((f) => f.field === "requirePhone")?.value).toBe(true);
  });

  it("update_venue_settings: a field the proposal does not name has no value, so it is not overwritten", () => {
    const fields = fieldsOf("update_venue_settings", { maxPartySize: 10 });
    expect(fields.find((f) => f.field === "phone")?.value).toBeUndefined();
  });

  it("update_venue_profile: name, a type select, cuisines as tags, website, description", () => {
    const input = { type: "bar", cuisines: ["Italian"] };
    expect(kinds("update_venue_profile", input)).toEqual({
      name: "text",
      type: "select",
      cuisines: "tags",
      website: "text",
      description: "longText",
    });
    const type = fieldsOf("update_venue_profile", input).find((f) => f.field === "type");
    expect(type?.options?.map((o) => o.value)).toEqual(["fine_dining", "casual", "bar", "cafe"]);
  });

  it("activate_floor_plan: the plan name is shown as text", () => {
    expect(kinds("activate_floor_plan", { floorPlan: "Patio" })).toEqual({ floorPlan: "text" });
    expect(fieldsOf("activate_floor_plan", { floorPlan: "Patio" })[0]?.value).toBe("Patio");
  });
});
