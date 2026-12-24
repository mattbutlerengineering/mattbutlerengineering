import { describe, it, expect } from "vitest";
import {
  ActionRequestEventSchema,
  FIELD_KINDS,
  FieldDescriptorSchema,
  ResourceCardEventSchema,
} from "./chat-action.js";

describe("ResourceCardEventSchema", () => {
  it("parses a read-mode card event and rejects one without fields", () => {
    const card = {
      type: "resource_card" as const,
      cardId: "c1",
      toolName: "list_tonight_changes",
      title: "Tonight's changes",
      fields: [{ field: "a", kind: "text" as const, label: "A", value: "x" }],
    };
    expect(ResourceCardEventSchema.safeParse(card).success).toBe(true);
    expect(ResourceCardEventSchema.safeParse({ ...card, fields: undefined }).success).toBe(false);
  });
});

describe("FieldDescriptorSchema", () => {
  it("accepts every field kind", () => {
    for (const kind of FIELD_KINDS) {
      expect(
        FieldDescriptorSchema.safeParse({ field: "f", kind, label: "F", value: null }).success
      ).toBe(true);
    }
  });

  it("rejects an unknown kind", () => {
    expect(
      FieldDescriptorSchema.safeParse({ field: "f", kind: "colour", label: "F", value: 1 }).success
    ).toBe(false);
  });

  it("carries min, max and step for number fields", () => {
    const parsed = FieldDescriptorSchema.parse({
      field: "workers",
      kind: "number",
      label: "Test workers",
      value: 4,
      min: 1,
      max: 32,
      step: 1,
    });
    expect(parsed.min).toBe(1);
    expect(parsed.max).toBe(32);
    expect(parsed.step).toBe(1);
  });

  it("carries options and error for select fields", () => {
    const parsed = FieldDescriptorSchema.parse({
      field: "section",
      kind: "select",
      label: "Section",
      value: "patio",
      options: [{ value: "patio", label: "Patio" }],
      error: "Pick a section",
    });
    expect(parsed.options).toEqual([{ value: "patio", label: "Patio" }]);
    expect(parsed.error).toBe("Pick a section");
  });
});

describe("ActionRequestEventSchema", () => {
  const base = {
    type: "action_request" as const,
    actionId: "a1",
    toolName: "create_reservation",
    toolInput: { partySize: 2 },
  };

  it("parses an action_request with no fields", () => {
    expect(ActionRequestEventSchema.safeParse(base).success).toBe(true);
  });

  it("parses an action_request with fields", () => {
    const fields = [{ field: "partySize", kind: "partySize", label: "Party", value: 2 }];
    expect(ActionRequestEventSchema.parse({ ...base, fields }).fields).toEqual(fields);
  });

  it("rejects fields containing an unknown kind", () => {
    const fields = [{ field: "x", kind: "nope", label: "X", value: 1 }];
    expect(ActionRequestEventSchema.safeParse({ ...base, fields }).success).toBe(false);
  });
});
