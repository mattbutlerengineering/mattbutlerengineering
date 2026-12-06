import { describe, it, expect } from "vitest";
import { z } from "zod";
import { describeFields, fieldErrorsOf, type FieldConfigs } from "./gen-field-descriptors.js";

const schema = z.object({
  guestName: z.string(),
  partySize: z.number(),
  status: z.enum(["AVAILABLE", "DIRTY"]),
  notes: z.string().optional(),
  venueId: z.string().optional(),
});

const CONFIGS: FieldConfigs = {
  demo: {
    guestName: { label: "Guest" },
    partySize: { kind: "partySize", label: "Party size" },
    status: { label: "Status", options: { AVAILABLE: "Available", DIRTY: "Dirty" } },
    notes: { kind: "longText", label: "Notes" },
  },
};

describe("describeFields", () => {
  it("derives one descriptor per configured field, with value, and never venueId", () => {
    const fields = describeFields("demo", schema, { guestName: "Smith", partySize: 4 }, CONFIGS);
    expect(fields).toEqual([
      { field: "guestName", kind: "text", label: "Guest", value: "Smith" },
      { field: "partySize", kind: "partySize", label: "Party size", value: 4 },
      {
        field: "status",
        kind: "select",
        label: "Status",
        value: undefined,
        options: [
          { value: "AVAILABLE", label: "Available" },
          { value: "DIRTY", label: "Dirty" },
        ],
      },
      { field: "notes", kind: "longText", label: "Notes", value: undefined },
    ]);
  });

  it("returns undefined for a tool with no configuration (keeps the current path)", () => {
    expect(describeFields("other", schema, {}, CONFIGS)).toBeUndefined();
  });

  it("attaches errors to their field", () => {
    const fields = describeFields("demo", schema, {}, CONFIGS, { partySize: "Too few" });
    expect(fields?.find((f) => f.field === "partySize")?.error).toBe("Too few");
  });
});

describe("fieldErrorsOf", () => {
  it("maps zod issues to the first message per top-level field", () => {
    const parsed = schema.safeParse({ guestName: 3, partySize: "x", status: "DIRTY" });
    if (parsed.success) throw new Error("expected failure");
    expect(Object.keys(fieldErrorsOf(parsed.error)).sort()).toEqual(["guestName", "partySize"]);
  });
});
