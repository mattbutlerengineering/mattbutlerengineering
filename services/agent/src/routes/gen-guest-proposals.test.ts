import { describe, it, expect, vi } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import { createAgentTools } from "./gen-agent-tools.js";
import { describeFields } from "./gen-field-descriptors.js";

const log = { info: vi.fn(), error: vi.fn(), warn: vi.fn() } as unknown as FastifyBaseLogger;
const tools = createAgentTools(log, {} as never, { venueId: "v1" });

function fieldsOf(toolName: string, input: Record<string, unknown>) {
  const schema = (tools[toolName] as { inputSchema?: unknown }).inputSchema;
  return describeFields(toolName, schema, input);
}

describe("guest write tools render as proposal cards", () => {
  it("add_guest offers name, contact and dietary restrictions, prefilled", () => {
    expect(
      fieldsOf("add_guest", {
        name: "Kim Lee",
        phone: "+15555550111",
        dietaryRestrictions: ["vegan"],
      })
    ).toEqual([
      { field: "name", kind: "text", label: "Name", value: "Kim Lee" },
      { field: "phone", kind: "text", label: "Phone", value: "+15555550111" },
      { field: "email", kind: "text", label: "Email", value: undefined },
      {
        field: "dietaryRestrictions",
        kind: "tags",
        label: "Dietary restrictions",
        value: ["vegan"],
      },
    ]);
  });

  it("update_guest offers the guest and each change, never the contact disambiguator", () => {
    const fields = fieldsOf("update_guest", {
      guest: "Ana Lopez",
      contact: "ana@example.com",
      addTags: ["vip"],
      notes: "Window",
    });
    expect(fields?.map((f) => [f.field, f.kind])).toEqual([
      ["guest", "text"],
      ["name", "text"],
      ["phone", "text"],
      ["email", "text"],
      ["addTags", "tags"],
      ["removeTags", "tags"],
      ["dietaryRestrictions", "tags"],
      ["notes", "longText"],
    ]);
    expect(fields?.find((f) => f.field === "addTags")?.value).toEqual(["vip"]);
  });

  it("add_guest_note offers the guest and a long-text note", () => {
    expect(fieldsOf("add_guest_note", { guest: "Ana Lopez", text: "Booth 4" })).toEqual([
      { field: "guest", kind: "text", label: "Guest", value: "Ana Lopez" },
      { field: "text", kind: "longText", label: "Note", value: "Booth 4" },
    ]);
  });

  it("send_win_back shows just the guest", () => {
    expect(fieldsOf("send_win_back", { guest: "Sam Park" })).toEqual([
      { field: "guest", kind: "text", label: "Guest", value: "Sam Park" },
    ]);
  });
});
